import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { applyBatch, CDC_LANES, CDC_LINKS, cdcNodes, CHANGES, compare, eventsPanel, logBatches, pollingBatches, reduceBatch, replicaPanel, sourceAt, visible, type ApplyPlan, type Batch, type Deletes, type Reduce, type ReplicaRow, type Write } from './cdc';
import { comparisonPanel } from './cdc-scenarios';

/**
 * Keep a replica of `orders` in the warehouse through a morning with a hard
 * delete, a transaction that commits late, two versions of one row in one
 * batch, and a crash after which old changes arrive again. A report reads the
 * replica after every batch, so going back in time counts as a failure even
 * if the replica recovers later.
 */
interface Settings extends ApplyPlan {
  capture: 'poll' | 'log';
  snapshot: boolean;
}

const LAST_LSN = CHANGES[CHANGES.length - 1].lsn;
const list = (ids: Iterable<number>) => [...new Set(ids)].sort((a, b) => a - b).join(', ');

function mergeSql(settings: Settings): string[] {
  const order = settings.reduce === 'lsn' ? 'lsn' : 'updated_at';
  const source = settings.reduce === 'none' ? ['  SELECT * FROM batch'] : ['  SELECT * FROM (', '    SELECT b.*, ROW_NUMBER() OVER (PARTITION BY order_id', `                                   ORDER BY ${order} DESC) AS rn`, '    FROM batch b', '  ) x WHERE rn = 1'];
  if (settings.write === 'append') return ['INSERT INTO orders_replica', ...source, "  -- op = 'd' is skipped: there is no row to insert"];
  const guard = settings.write === 'merge-guard' ? ' AND s.lsn > t.lsn' : '';
  const deletes: Record<Deletes, string[]> = {
    ignore: [`WHEN MATCHED${guard} AND s.op <> 'd' THEN UPDATE SET …`],
    hard: [`WHEN MATCHED${guard} AND s.op = 'd' THEN DELETE`, `WHEN MATCHED${guard} THEN UPDATE SET …`],
    soft: [`WHEN MATCHED${guard} THEN UPDATE SET …, is_deleted = (s.op = 'd')`],
  };
  return ['MERGE INTO orders_replica t USING (', ...source, ') s ON t.order_id = s.order_id', ...deletes[settings.deletes], settings.deletes === 'soft' ? 'WHEN NOT MATCHED THEN INSERT …' : "WHEN NOT MATCHED AND s.op <> 'd' THEN INSERT …"];
}

function simulate(settings: Settings): Trace {
  const t = traceBuilder({ id: 'cdc-replica-lab', title: L('A morning of changes', 'Một buổi sáng đầy thay đổi'), nodes: cdcNodes(settings.capture), links: CDC_LINKS, lanes: CDC_LANES });
  const batches: Batch[] = settings.capture === 'poll' ? pollingBatches(settings.snapshot) : logBatches(settings.snapshot);
  t.phase(L('Set up', 'Thiết lập'));
  t.local('warehouse', {
    title: L('The statement run for every batch', 'Câu lệnh chạy cho mỗi batch'),
    detail: L('A report reads `orders_replica` after each batch.', 'Một báo cáo đọc `orders_replica` sau mỗi batch.'),
    state: [{ id: 'sql', nodeId: 'warehouse', title: same('SQL'), columns: ['apply.sql'], rows: mergeSql(settings).map((line) => [line]) }],
  });
  let target: ReplicaRow[] = [];
  let conflict: number | undefined;
  const regressed: number[] = [];
  const gone = new Set<number>();
  t.phase(L('Batches', 'Các batch'));
  for (const batch of batches) {
    t.hop('capture', 'topic', {
      title: L(`Batch ${batch.id}: ${batch.events.length} changes`, `Batch ${batch.id}: ${batch.events.length} thay đổi`),
      detail: batch.replay
        ? L('The capture process crashed and started again from an older position. Part of this has been delivered before.', 'Tiến trình capture bị sập và chạy lại từ một vị trí cũ hơn. Một phần trong số này đã được giao trước đó.')
        : batch.id === 'initial'
          ? L('A full read of the table, before any change is captured.', 'Một lần đọc toàn bảng, trước khi bắt bất kỳ thay đổi nào.')
          : L('New changes.', 'Các thay đổi mới.'),
      state: [eventsPanel(batch.events, 'topic')],
    });
    if (conflict !== undefined) continue;
    const before = visible(target).length;
    const applied = applyBatch(target, batch.events, settings, gone);
    if (applied.conflict !== undefined) {
      conflict = applied.conflict;
      t.hop('topic', 'warehouse', { status: 'error', title: L('MERGE fails', 'MERGE thất bại'), detail: L(`\`ERROR: MERGE command cannot affect row a second time\`. The batch holds two changes of order ${conflict}, and MERGE will not choose between them. The job retries the same batch and fails the same way; nothing after it is applied.`, `\`ERROR: MERGE command cannot affect row a second time\`. Batch chứa hai thay đổi của đơn ${conflict}, và MERGE không chọn giúp bạn. Job thử lại đúng batch đó và lại thất bại y như vậy; không gì sau nó được áp dụng.`), state: [replicaPanel(target)] });
      continue;
    }
    target = applied.target;
    regressed.push(...applied.regressed);
    batch.events.filter((entry) => entry.op === 'd').forEach((entry) => gone.add(entry.order_id));
    const dropped = batch.events.length - reduceBatch(batch.events, settings.reduce).length;
    t.hop('topic', 'warehouse', {
      status: applied.regressed.length > 0 ? 'error' : 'delivered',
      title: L(`${before} to ${visible(target).length} visible rows`, `Từ ${before} tới ${visible(target).length} dòng hiển thị`),
      detail:
        applied.regressed.length > 0
          ? L(`The report now shows an older state of order ${list(applied.regressed)}: an old change overwrote or revived it.`, `Báo cáo giờ hiện trạng thái cũ hơn của đơn ${list(applied.regressed)}: một thay đổi cũ đã ghi đè hoặc làm nó sống lại.`)
          : L(`${dropped} older versions dropped inside the batch, ${applied.refused} changes refused by the guard.`, `Bỏ ${dropped} phiên bản cũ hơn trong batch, điều kiện chặn từ chối ${applied.refused} thay đổi.`),
      state: [replicaPanel(target)],
    });
  }
  t.phase(L('Compare', 'So sánh'));
  const result = compare(target, sourceAt(LAST_LSN));
  const wrong = result.missing.length + result.stale.length + result.ghosts.length + result.duplicates;
  const ok = wrong === 0 && conflict === undefined && regressed.length === 0;
  t.local('warehouse', { status: ok ? 'success' : 'error', title: ok ? L('The replica equals the source', 'Bản sao bằng nguồn') : L('Differences', 'Các khác biệt'), detail: L(`The source has ${sourceAt(LAST_LSN).size} orders now.`, `Lúc này nguồn có ${sourceAt(LAST_LSN).size} đơn hàng.`), state: [comparisonPanel(result)] });
  t.phase(undefined);
  return t.build(
    {
      ok,
      code: conflict !== undefined ? 'stopped' : ok ? 'in-sync' : wrong === 0 ? 'went-back' : 'drifted',
      summary: ok
        ? L('Late commits, deletes and a replay, and every report saw a true and never older state.', 'Commit muộn, lệnh xoá và một lần phát lại, vậy mà báo cáo nào cũng thấy trạng thái đúng và không bao giờ cũ đi.')
        : conflict !== undefined
          ? L('The apply job is stuck on one batch.', 'Job áp dụng bị kẹt ở một batch.')
          : wrong === 0
            ? L('The replica ends up right, but reports saw it move backwards on the way.', 'Bản sao cuối cùng đúng, nhưng trên đường đi các báo cáo đã thấy nó lùi lại.')
            : L(`${wrong} differences between the replica and the source.`, `${wrong} khác biệt giữa bản sao và nguồn.`),
    },
    { stopped: conflict !== undefined, missing: list(result.missing), stale: list(result.stale), ghosts: list(result.ghosts), duplicates: result.duplicates, regressed: list(regressed) },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const replicaLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Keep a replica of the orders table that ends up equal to the source and never shows an older state on the way.', 'Giữ một bản sao của bảng orders sao cho cuối cùng nó bằng nguồn và trên đường đi không bao giờ hiện một trạng thái cũ hơn.'),
  brief: L(
    'The warehouse needs a copy of `orders`, a few minutes behind at most. The table has a primary key and an `updated_at` column that the application fills with `now()`. Rows are really deleted when a customer asks for it, and a nightly import runs inside one long transaction. During the run the capture process crashes once and repeats changes it had already sent. A report reads the copy after every batch. Choose how changes are captured and how a batch is applied.',
    'Kho dữ liệu cần một bản sao của `orders`, chậm nhất là vài phút. Bảng có khoá chính và một cột `updated_at` được ứng dụng ghi bằng `now()`. Dòng bị xoá thật khi khách hàng yêu cầu, và một lượt import chạy trong một transaction dài. Trong lúc chạy, tiến trình capture bị sập một lần và lặp lại những thay đổi đã gửi. Một báo cáo đọc bản sao sau mỗi batch. Hãy chọn cách bắt thay đổi và cách áp dụng một batch.',
  ),
  params: [
    { id: 'capture', kind: 'select', label: L('How changes are captured', 'Cách bắt thay đổi'), options: [{ value: 'poll', label: L('poll the table: updated_at > last maximum', 'poll bảng: updated_at > giá trị lớn nhất lần trước') }, { value: 'log', label: L('read the WAL through a replication slot', 'đọc WAL qua một replication slot') }], default: 'poll' },
    { id: 'snapshot', kind: 'toggle', label: L('Begin with a full snapshot of the table', 'Bắt đầu bằng một snapshot toàn bảng'), help: L('In Debezium: `snapshot.mode=initial`, the default, against `no_data`.', 'Trong Debezium: `snapshot.mode=initial`, giá trị mặc định, so với `no_data`.'), default: true },
    { id: 'reduce', kind: 'select', label: L('Several changes of one key in a batch', 'Nhiều thay đổi của cùng một khoá trong batch'), options: [{ value: 'none', label: L('pass them all on', 'chuyển tiếp tất cả') }, { value: 'updated_at', label: L('keep the one with the latest updated_at', 'giữ thay đổi có updated_at mới nhất') }, { value: 'lsn', label: L('keep the one with the highest LSN', 'giữ thay đổi có LSN cao nhất') }], default: 'none' },
    { id: 'write', kind: 'select', label: L('How a batch is written', 'Cách ghi một batch'), help: L('Polling has no LSN; there `updated_at` takes its place in the guard.', 'Polling không có LSN; khi đó `updated_at` thay vai trò của nó trong điều kiện chặn.'), options: [{ value: 'append', label: L('INSERT every change', 'INSERT mọi thay đổi') }, { value: 'merge', label: L('MERGE on order_id', 'MERGE theo order_id') }, { value: 'merge-guard', label: L('MERGE on order_id, only if s.lsn > t.lsn', 'MERGE theo order_id, chỉ khi s.lsn > t.lsn') }], default: 'merge' },
    { id: 'deletes', kind: 'select', label: L('What a delete does to the replica', 'Một lệnh xoá làm gì với bản sao'), options: [{ value: 'ignore', label: L('nothing', 'không gì cả') }, { value: 'hard', label: L('removes the row', 'xoá dòng') }, { value: 'soft', label: L('sets is_deleted and keeps the LSN; readers use a view without those rows', 'đặt is_deleted và giữ LSN; người đọc dùng một view không có các dòng đó') }], default: 'ignore' },
  ],
  simulate(config: LabConfig) {
    return simulate({
      capture: pick(config.capture, ['poll', 'log'], 'poll'),
      snapshot: config.snapshot !== false,
      reduce: pick<Reduce>(config.reduce, ['none', 'updated_at', 'lsn'], 'none'),
      write: pick<Write>(config.write, ['append', 'merge', 'merge-guard'], 'merge'),
      deletes: pick<Deletes>(config.deletes, ['ignore', 'hard', 'soft'], 'ignore'),
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const text = (name: string) => String(facts[name] ?? '');
    const orders = (name: string) => (text(name) === '' ? {} : { detail: L(`orders ${text(name)}`, `đơn ${text(name)}`) });
    return [
      { id: 'running', label: L('Every batch is applied', 'Mọi batch đều được áp dụng'), passed: facts.stopped === false },
      { id: 'complete', label: L('Every order of the source is in the replica', 'Mọi đơn ở nguồn đều có trong bản sao'), passed: text('missing') === '', ...orders('missing') },
      { id: 'current', label: L('Every order has its current status and amount, once', 'Mỗi đơn có trạng thái và số tiền hiện tại, đúng một lần'), passed: text('stale') === '' && facts.duplicates === 0, ...(facts.duplicates ? { detail: L(`${text('duplicates')} extra rows`, `thừa ${text('duplicates')} dòng`) } : orders('stale')) },
      { id: 'deleted', label: L('Orders deleted at the source are gone for readers', 'Đơn đã xoá ở nguồn không còn hiện với người đọc'), passed: text('ghosts') === '', ...orders('ghosts') },
      { id: 'forward', label: L('No report ever saw an older state than the one before', 'Không báo cáo nào thấy trạng thái cũ hơn lần trước'), passed: text('regressed') === '' && facts.stopped === false, ...orders('regressed') },
    ];
  },
};
