import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, join, say } from '../../text';
import { describeGroup, terminal, uuidFrom } from './kafka';

/**
 * One partition, one crash, three commit strategies. `worker-a` polls three
 * payment events from `payments-3`, writes two of them to the ledger and is
 * OOM-killed before the third. The group coordinator notices after
 * `session.timeout.ms` and gives the partition to `worker-b`, which resumes
 * from whatever offset was committed.
 *
 * Simplified: one partition and one poll; the database calls are shown as
 * single statements; the 45 s session timeout is the Kafka 3.x default.
 */

export type CommitPolicy = 'commit-first' | 'commit-after' | 'idempotent';

const GROUP = 'ledger-writer';
const TOPIC = 'payments';
const PARTITION = 3;
const SESSION_TIMEOUT_MS = 45_000;

interface PaymentEvent {
  offset: number;
  event: string;
  order: string;
  amount: number;
}

const EVENTS: PaymentEvent[] = [
  { offset: 40, event: 'evt-5101', order: 'ord-88213', amount: 125_000 },
  { offset: 41, event: 'evt-5102', order: 'ord-88214', amount: 89_000 },
  { offset: 42, event: 'evt-5103', order: 'ord-88219', amount: 410_000 },
];
const LOG_END = 43;
const START = 40;

const WORKERS = {
  'worker-a': { id: `ledger-writer-a-${uuidFrom(11)}`, host: '/10.0.3.21', client: 'ledger-writer-a' },
  'worker-b': { id: `ledger-writer-b-${uuidFrom(12)}`, host: '/10.0.3.22', client: 'ledger-writer-b' },
} as const;
type Worker = keyof typeof WORKERS;

const NODES: TraceNode[] = [
  { id: 'worker-a', kind: 'service', label: same('worker-a'), caption: 'enable.auto.commit=false', position: { x: 0, y: 0 } },
  { id: 'kafka', kind: 'queue', label: L('Kafka: payments-3', 'Kafka: payments-3'), caption: 'leader kafka-2 · coordinator kafka-2', position: { x: 300, y: 120 } },
  { id: 'worker-b', kind: 'service', label: same('worker-b'), caption: 'enable.auto.commit=false', position: { x: 0, y: 240 } },
  { id: 'db', kind: 'database', label: L('Ledger database', 'Cơ sở dữ liệu sổ cái'), caption: 'postgres · ledger', position: { x: 600, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'a-kafka', a: 'worker-a', b: 'kafka', label: 'Kafka protocol', logical: true },
  { id: 'b-kafka', a: 'worker-b', b: 'kafka', label: 'Kafka protocol', logical: true },
  { id: 'a-db', a: 'worker-a', b: 'db', label: 'SQL', logical: true },
  { id: 'b-db', a: 'worker-b', b: 'db', label: 'SQL', logical: true },
];

interface LedgerRow {
  event: PaymentEvent;
  by: Worker;
}

function ledgerPanel(rows: LedgerRow[]): StatePanel {
  const seen = new Map<string, number>();
  return {
    id: 'ledger',
    nodeId: 'db',
    title: L('ledger table', 'Bảng ledger'),
    columns: ['event_id', 'order_id', 'amount', L('written by', 'ghi bởi')],
    rows:
      rows.length === 0
        ? [[L('(empty)', '(trống)'), '', '', '']]
        : rows.map((row) => {
            const n = (seen.get(row.event.event) ?? 0) + 1;
            seen.set(row.event.event, n);
            return [row.event.event, row.event.order, String(row.event.amount), n > 1 ? say('{who} (DUPLICATE)', '{who} (TRÙNG)', { who: row.by }) : row.by];
          }),
  };
}

function groupPanel(committed: number, owner: Worker | undefined): StatePanel {
  const worker = owner ? WORKERS[owner] : undefined;
  return terminal(
    'describe',
    'kafka',
    L('Consumer group offsets', 'Offset của consumer group'),
    `kafka-consumer-groups --bootstrap-server kafka-1:9092 --describe --group ${GROUP}`,
    describeGroup(
      GROUP,
      [{ topic: TOPIC, partition: PARTITION, current: committed, logEnd: LOG_END, ...(worker ? { consumerId: worker.id, host: worker.host, clientId: worker.client } : {}) }],
      owner ? 'Stable' : 'Empty',
    ),
  );
}

function logPanel(committed: number, position: number): StatePanel {
  return {
    id: 'partition-log',
    nodeId: 'kafka',
    title: L('payments-3 log', 'Log của payments-3'),
    columns: ['offset', 'key', 'value', ''],
    rows: EVENTS.map((event) => [
      String(event.offset),
      event.order,
      `{"event_id":"${event.event}","amount":${event.amount}}`,
      event.offset === committed || event.offset === position
        ? join(event.offset === committed && L('← committed', '← đã commit'), event.offset === position && L('← next fetch', '← lần fetch tiếp theo'))
        : '',
    ]),
  };
}

const SQL_PLAIN = (event: PaymentEvent) => `INSERT INTO ledger (event_id, order_id, amount) VALUES ('${event.event}', '${event.order}', ${event.amount})`;
const SQL_IDEMPOTENT = (event: PaymentEvent) => `${SQL_PLAIN(event)} ON CONFLICT (event_id) DO NOTHING`;

const INTRO: Record<CommitPolicy, LocalizedText> = {
  'commit-first': L(
    'The handler calls `commitSync()` as soon as `poll()` returns, then writes each event to the ledger. The committed offset is the **next** offset to read, so committing 43 says “everything up to 42 is done” before any of it is.',
    'Handler gọi `commitSync()` ngay khi `poll()` trả về, rồi mới ghi từng sự kiện vào sổ cái. Offset được commit là offset **kế tiếp** cần đọc, nên commit 43 nghĩa là tuyên bố “mọi thứ tới 42 đã xong” trước khi bất cứ việc gì thực sự xong.',
  ),
  'commit-after': L(
    'The handler writes every event to the ledger first and calls `commitSync()` only after the whole batch. The ledger table has no unique key on `event_id`.',
    'Handler ghi mọi sự kiện vào sổ cái trước và chỉ gọi `commitSync()` sau khi xong cả batch. Bảng ledger không có khoá unique trên `event_id`.',
  ),
  idempotent: L(
    'The handler still commits after processing, but `ledger.event_id` is a primary key and every write is `INSERT … ON CONFLICT (event_id) DO NOTHING`. A redelivered event finds its row already there and changes nothing.',
    'Handler vẫn commit sau khi xử lý, nhưng `ledger.event_id` là khoá chính và mọi lượt ghi đều là `INSERT … ON CONFLICT (event_id) DO NOTHING`. Một sự kiện bị giao lại sẽ thấy dòng của nó đã có sẵn và không thay đổi gì.',
  ),
};

export function commitTrace(policy: CommitPolicy): Trace {
  const t = traceBuilder({
    id: `backend-kafka-${policy}`,
    title: L('A consumer crashes mid-batch', 'Một consumer sập giữa batch'),
    nodes: NODES,
    links: LINKS,
    lanes: ['worker-a', 'kafka', 'worker-b', 'db'],
  });
  const ledger: LedgerRow[] = [];
  let committed = START;
  const sql = policy === 'idempotent' ? SQL_IDEMPOTENT : SQL_PLAIN;
  const link = (worker: Worker) => worker;

  const write = (worker: Worker, event: PaymentEvent) => {
    const exists = ledger.some((row) => row.event.event === event.event);
    const inserts = !(exists && policy === 'idempotent');
    t.hop(link(worker), 'db', {
      duration: 4,
      title: same(policy === 'idempotent' ? `INSERT … ${event.event} ON CONFLICT DO NOTHING` : `INSERT INTO ledger … '${event.event}'`),
      detail: say('{worker} records offset {offset}: `{sql}`.', '{worker} ghi nhận offset {offset}: `{sql}`.', { worker, offset: event.offset, sql: sql(event) }),
    });
    if (inserts) ledger.push({ event, by: worker });
    const duplicate = exists && inserts;
    t.hop('db', link(worker), {
      duration: 2,
      status: duplicate ? 'error' : 'success',
      title: same(inserts ? 'INSERT 0 1' : 'INSERT 0 0'),
      detail: duplicate
        ? say('A second row for `{event}`: order {order} is now credited twice ({amount} counted again). Nothing in the database could tell this was a redelivery.', 'Dòng thứ hai cho `{event}`: đơn {order} giờ được ghi có hai lần ({amount} bị tính thêm lần nữa). Không gì trong cơ sở dữ liệu biết được đây là một lần giao lại.', { event: event.event, order: event.order, amount: digits(event.amount) })
        : inserts
          ? say('One row inserted for `{event}`.', 'Đã chèn một dòng cho `{event}`.', { event: event.event })
          : say('`{event}` is already in the ledger, so the conflict clause skips it: zero rows inserted, and the redelivery is harmless.', '`{event}` đã có trong sổ cái, nên mệnh đề conflict bỏ qua nó: không dòng nào được chèn, và lần giao lại vô hại.', { event: event.event }),
      state: [ledgerPanel(ledger)],
    });
  };

  const commit = (worker: Worker, offset: number, detail: LocalizedText) => {
    t.hop(link(worker), 'kafka', { duration: 3, title: same(`commitSync({${TOPIC}-${PARTITION}: ${offset}})`), detail });
    committed = offset;
    t.local('kafka', {
      title: say('Committed offset is now {offset}', 'Offset đã commit giờ là {offset}', { offset }),
      detail: L('The coordinator stores it in the internal `__consumer_offsets` topic. Whoever owns the partition next starts reading here.', 'Coordinator lưu nó vào topic nội bộ `__consumer_offsets`. Ai sở hữu partition tiếp theo sẽ bắt đầu đọc từ đây.'),
      state: [groupPanel(committed, worker), logPanel(committed, offset)],
    });
  };

  t.phase(L('Setup', 'Thiết lập'));
  t.local('kafka', {
    title: L('Three payment events wait in payments-3', 'Ba sự kiện thanh toán đang chờ trong payments-3'),
    detail: INTRO[policy],
    state: [logPanel(committed, START), groupPanel(committed, 'worker-a')],
  });

  t.phase(L('worker-a takes a batch', 'worker-a nhận một batch'));
  t.hop('worker-a', 'kafka', { duration: 2, title: same('poll(Duration.ofMillis(500))'), detail: say('A fetch for `{topic}-{p}` from offset {start}, the committed position.', 'Một lượt fetch cho `{topic}-{p}` từ offset {start}, vị trí đã commit.', { topic: TOPIC, p: PARTITION, start: START }) });
  t.hop('kafka', 'worker-a', { duration: 2, status: 'success', title: same('3 records · offsets 40–42'), detail: L('Reading does not remove anything from the log. Only the committed offset records how far the group got.', 'Việc đọc không xoá gì khỏi log. Chỉ có offset đã commit ghi lại group đã đi tới đâu.') });

  if (policy === 'commit-first') {
    commit('worker-a', LOG_END, L('Committed before any work is done: offset 43 means 40, 41 and 42 are all “processed”.', 'Commit trước khi làm bất cứ việc gì: offset 43 nghĩa là 40, 41 và 42 đều đã “được xử lý”.'));
  }
  write('worker-a', EVENTS[0] as PaymentEvent);
  write('worker-a', EVENTS[1] as PaymentEvent);

  t.local('worker-a', {
    wait: 5,
    status: 'error',
    title: same('OOMKilled · exit code 137'),
    detail:
      policy === 'commit-first'
        ? L('The pod is killed before it handles offset 42. Its offset was committed already.', 'Pod bị kill trước khi kịp xử lý offset 42. Offset của nó đã được commit từ trước.')
        : L('The pod is killed before it handles offset 42, and so before its `commitSync()`. Two rows are in the ledger, but the committed offset still says 40.', 'Pod bị kill trước khi kịp xử lý offset 42, tức là cũng trước lệnh `commitSync()`. Sổ cái đã có hai dòng, nhưng offset đã commit vẫn là 40.'),
  });

  t.phase(L('Rebalance', 'Rebalance'));
  t.local('kafka', {
    wait: SESSION_TIMEOUT_MS,
    title: say('worker-a expired after session.timeout.ms = {ms}', 'worker-a hết hạn sau session.timeout.ms = {ms}', { ms: digits(SESSION_TIMEOUT_MS) }),
    detail: L(
      'A SIGKILL sends no LeaveGroup, so the coordinator only notices when heartbeats have been missing for the whole session timeout. It starts a rebalance and assigns `payments-3` to worker-b. For those 45 seconds nobody read the partition.',
      'SIGKILL không gửi LeaveGroup, nên coordinator chỉ phát hiện khi heartbeat vắng mặt trọn một khoảng session timeout. Nó khởi động rebalance và giao `payments-3` cho worker-b. Suốt 45 giây đó không ai đọc partition này.',
    ),
    state: [groupPanel(committed, 'worker-b')],
  });
  t.hop('worker-b', 'kafka', { duration: 2, title: same(`OffsetFetch ${GROUP} ${TOPIC}-${PARTITION}`), detail: L('The new owner asks where to start.', 'Chủ mới hỏi nên bắt đầu từ đâu.') });
  t.hop('kafka', 'worker-b', {
    duration: 2,
    status: policy === 'commit-first' ? 'error' : 'success',
    title: say('committed offset: {offset}', 'offset đã commit: {offset}', { offset: committed }),
    detail:
      policy === 'commit-first'
        ? L('Offset 43: worker-b will never see offset 42.', 'Offset 43: worker-b sẽ không bao giờ thấy offset 42.')
        : L('Offset 40: worker-b will read 40 and 41 again, though worker-a already wrote them.', 'Offset 40: worker-b sẽ đọc lại 40 và 41, dù worker-a đã ghi chúng rồi.'),
    state: [logPanel(committed, committed)],
  });

  if (committed === LOG_END) {
    t.hop('worker-b', 'kafka', { duration: 2, title: same('poll(Duration.ofMillis(500))'), detail: L('A fetch from offset 43.', 'Một lượt fetch từ offset 43.') });
    t.hop('kafka', 'worker-b', { duration: 2, status: 'dropped', title: same('0 records'), detail: L('Nothing new: `evt-5103` sits in the log, behind the committed offset, and no consumer in this group will read it again.', 'Không có gì mới: `evt-5103` vẫn nằm trong log, phía sau offset đã commit, và không consumer nào trong group này sẽ đọc lại nó.') });
  } else {
    t.hop('worker-b', 'kafka', { duration: 2, title: same('poll(Duration.ofMillis(500))'), detail: L('A fetch from offset 40.', 'Một lượt fetch từ offset 40.') });
    t.hop('kafka', 'worker-b', { duration: 2, status: 'success', title: same('3 records · offsets 40–42'), detail: L('The same three records worker-a received.', 'Đúng ba record mà worker-a đã nhận.') });
    for (const event of EVENTS) write('worker-b', event);
    commit('worker-b', LOG_END, L('All three are handled, so worker-b commits 43.', 'Cả ba đã được xử lý, nên worker-b commit 43.'));
  }

  const lost = EVENTS.filter((event) => !ledger.some((row) => row.event.event === event.event)).length;
  const duplicates = ledger.length - (EVENTS.length - lost);
  const ok = lost === 0 && duplicates === 0;
  const summary =
    policy === 'commit-first'
      ? L('At-most-once: committing before processing means a crash loses whatever was not finished. `evt-5103` (410,000) never reaches the ledger, and consumer lag reads 0, so no dashboard notices.', 'At-most-once: commit trước khi xử lý nghĩa là một lần sập sẽ làm mất mọi thứ chưa xong. `evt-5103` (410.000) không bao giờ vào sổ cái, và consumer lag hiển thị 0, nên không dashboard nào nhận ra.')
      : policy === 'commit-after'
        ? L('At-least-once: committing after processing means nothing is lost, but everything since the last commit is delivered again. Two payments are now counted twice. This is Kafka’s normal behaviour, not a bug: the consumer must cope with it.', 'At-least-once: commit sau khi xử lý nghĩa là không mất gì, nhưng mọi thứ kể từ lần commit cuối sẽ được giao lại. Hai khoản thanh toán giờ bị tính hai lần. Đây là hành vi bình thường của Kafka, không phải lỗi: consumer phải tự xử lý được nó.')
        : L('At-least-once delivery plus an idempotent write gives exactly one effect per event. The redelivered events hit the primary key and are skipped. The same idea works for side effects that are not inserts: record the event id in a `processed_events` table in the same database transaction as the effect.', 'Giao at-least-once cộng với lượt ghi idempotent cho đúng một tác động cho mỗi sự kiện. Các sự kiện bị giao lại đụng phải khoá chính và bị bỏ qua. Cùng ý tưởng ấy áp dụng cho các tác động không phải insert: ghi event id vào bảng `processed_events` trong cùng transaction cơ sở dữ liệu với tác động đó.');

  t.phase(L('Result', 'Kết quả'));
  t.local('db', {
    wait: 1,
    status: ok ? 'success' : 'error',
    title: say('{rows} ledger rows for {events} events', '{rows} dòng sổ cái cho {events} sự kiện', { rows: ledger.length, events: EVENTS.length }),
    detail: summary,
    state: [ledgerPanel(ledger), groupPanel(committed, 'worker-b')],
  });
  return t.build({ ok, code: lost > 0 ? 'lost' : duplicates > 0 ? 'duplicated' : 'exactly-one-effect', summary }, { lost, duplicates, committed, ledgerRows: ledger.length });
}

export const commitFirst = () => commitTrace('commit-first');
export const commitAfter = () => commitTrace('commit-after');
export const idempotentConsumer = () => commitTrace('idempotent');
