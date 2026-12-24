import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, join, say } from '../../text';
import { percentText } from '../microservice-district/services';
import { LOST_ZONE, ZONES, loadShards, replayQuorum, zoneOf, type PairResult, type PartitionKey, type Quorum, type QuorumRun, type ShardLoad, type Workload } from './store';

/**
 * Design the order-status store of a marketplace: turn the requirements into
 * numbers, pick a partition key and a shard count, then N, W and R.
 *
 * Every shard is a group of N nodes and each node holds one copy of one shard,
 * so nodes = shards × N. The load comes from `loadShards`, the behaviour under
 * a zone failure from `replayQuorum`.
 */

export const ORDERS_PER_DAY = 12_000_000;
const EVENTS_PER_ORDER = 6;
const LOOKUPS_PER_ORDER = 20;
const EVENT_BYTES = 1_000;
const PEAK_FACTOR = 5;
const RETENTION_DAYS = 90;
const SECONDS_PER_DAY = 86_400;

export const NODE_WRITES = 1_000;
export const NODE_READS = 4_000;
export const NODE_BYTES = 1_400_000_000_000;
export const NODE_BUDGET = 18;

export const estimate = {
  averageWrites: (ORDERS_PER_DAY * EVENTS_PER_ORDER) / SECONDS_PER_DAY,
  averageReads: (ORDERS_PER_DAY * LOOKUPS_PER_ORDER) / SECONDS_PER_DAY,
  peakWrites: ((ORDERS_PER_DAY * EVENTS_PER_ORDER) / SECONDS_PER_DAY) * PEAK_FACTOR,
  peakReads: ((ORDERS_PER_DAY * LOOKUPS_PER_ORDER) / SECONDS_PER_DAY) * PEAK_FACTOR,
  bytes: ORDERS_PER_DAY * EVENTS_PER_ORDER * EVENT_BYTES * RETENTION_DAYS,
};

const WORKLOAD: Workload = {
  writes: estimate.peakWrites,
  reads: estimate.peakReads,
  bytes: estimate.bytes,
  merchants: 3_000,
  topPeak: 0.3,
  topAverage: 0.12,
  buckets: 16,
};

export interface StoreDesign extends Quorum {
  key: PartitionKey;
  shards: number;
}

/** What one node can run out of. */
export type Limit = 'writes' | 'reads' | 'disk';
const LIMITS: Limit[] = ['writes', 'reads', 'disk'];

export interface NodeLoad extends ShardLoad {
  /** Reads per second on one of the shard's nodes, in the worse of the two halves. */
  nodeReads: number;
  over: Limit[];
}

export interface StoreRun {
  design: StoreDesign;
  quorum: QuorumRun;
  shards: NodeLoad[];
  hottest: NodeLoad;
  nodes: number;
}

export function runDesign(design: StoreDesign): StoreRun {
  const quorum = replayQuorum({ n: design.n, r: design.r, w: design.w }, design.shards);
  const shards = loadShards(design.key, design.shards, WORKLOAD).map((load): NodeLoad => {
    const lost = Array.from({ length: design.n }, (_, copy) => zoneOf(load.shard, copy)).filter((zone) => zone === LOST_ZONE).length;
    // Each read is served by R of the live copies. A shard that refuses reads carries no extra load.
    const perNode = (alive: number) => (alive >= design.r ? (load.reads * design.r) / alive : 0);
    const nodeReads = Math.max(perNode(design.n), perNode(design.n - lost));
    const exceeded: Record<Limit, boolean> = { writes: load.writes > NODE_WRITES, reads: nodeReads > NODE_READS, disk: load.bytes > NODE_BYTES };
    const over = LIMITS.filter((limit) => exceeded[limit]);
    return { ...load, nodeReads, over };
  });
  const pressure = (load: NodeLoad) => Math.max(load.writes / NODE_WRITES, load.nodeReads / NODE_READS, load.bytes / NODE_BYTES);
  const hottest = shards.reduce((worst, load) => (pressure(load) > pressure(worst) ? load : worst), shards[0] as NodeLoad);
  return { design, quorum, shards, hottest, nodes: design.shards * design.n };
}

export function designVerdict(run: StoreRun) {
  const { quorum } = run;
  const fresh = quorum.stale === 0 && quorum.freshReads > 0;
  const survives = quorum.refusedWrites === 0 && quorum.refusedReads === 0;
  const fits = run.shards.every((shard) => shard.over.length === 0);
  const budget = run.nodes <= NODE_BUDGET;
  return { ok: fresh && survives && fits && budget, fresh, survives, fits, budget, code: !fits ? 'hot-shard' : !survives ? 'unavailable' : !fresh ? 'stale-reads' : !budget ? 'over-budget' : 'sound' };
}

// --- Trace ---------------------------------------------------------------------------------

const ZONE_NODE = { 'az-a': 'zone-a', 'az-b': 'zone-b', 'az-c': 'zone-c' } as const;

const LINKS: TraceLink[] = [
  { id: 'app-api', a: 'app', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-a', a: 'api', b: 'zone-a', logical: true },
  { id: 'api-b', a: 'api', b: 'zone-b', logical: true },
  { id: 'api-c', a: 'api', b: 'zone-c', logical: true },
];

const rate = (value: number) => `${Math.round(value)}/s`;
const terabytes = (bytes: number) => `${(bytes / 1e12).toFixed(2)} TB`;
const terabyteText = (bytes: number): LocalizedText => decimal(Math.round(bytes / 1e10) / 100);
const ms = (value: number): LocalizedText => decimal(value);

const KEY_NAME: Record<PartitionKey, string> = {
  merchant: 'hash(merchant_id)',
  day: 'range(created_at)',
  order: 'hash(order_id)',
  'merchant-bucket': 'hash(merchant_id, order_id % 16)',
};

const KEY_DETAIL: Record<PartitionKey, LocalizedText> = {
  merchant: L(
    'All orders of one merchant hash to one shard. A merchant’s dashboard reads a single shard, and so does everything the biggest merchant does: at the peak it makes 30 % of the orders, and adding shards never splits a single key.',
    'Mọi đơn của một merchant băm về cùng một shard. Dashboard của merchant chỉ đọc một shard, nhưng mọi việc của merchant lớn nhất cũng dồn vào một shard: lúc đỉnh nó tạo ra 30 % số đơn, và thêm shard không bao giờ tách được một key duy nhất.',
  ),
  day: L(
    'Each shard owns a range of dates. Reading a period is one ordered scan, but every new event is dated today, so the newest shard takes all the writes while the others only hold history.',
    'Mỗi shard giữ một khoảng ngày. Đọc một giai đoạn chỉ là một lượt quét có thứ tự, nhưng sự kiện mới nào cũng mang ngày hôm nay, nên shard mới nhất nhận mọi lượt ghi còn các shard khác chỉ giữ lịch sử.',
  ),
  order: L(
    'Every order hashes on its own, so load and data spread almost evenly. The price: a merchant’s dashboard has to ask every shard and merge the answers (scatter-gather), or read from a separate index.',
    'Mỗi đơn được băm riêng, nên tải và dữ liệu trải gần như đều. Cái giá: dashboard của một merchant phải hỏi mọi shard rồi gộp câu trả lời (scatter-gather), hoặc đọc từ một index riêng.',
  ),
  'merchant-bucket': L(
    'Each merchant is salted into 16 buckets that hash separately. The biggest merchant spreads over several shards, and a dashboard asks at most 16 buckets. Sixteen buckets do not land perfectly evenly, so the hottest shard sits well above the average.',
    'Mỗi merchant được chia (salt) thành 16 bucket, băm độc lập với nhau. Merchant lớn nhất trải ra nhiều shard, và một dashboard hỏi nhiều nhất 16 bucket. Mười sáu bucket không rơi đều tuyệt đối, nên shard nóng nhất vẫn cao hơn trung bình khá nhiều.',
  ),
};

function nodesFor({ n, shards }: StoreDesign, shard: number): TraceNode[] {
  const copies = (zone: string) => Array.from({ length: n }, (_, copy) => copy).filter((copy) => zoneOf(shard, copy) === zone).length;
  const caption = (zone: string) => {
    const count = copies(zone);
    return count === 0 ? L('no copy of this shard', 'không có bản sao của shard này') : L(count === 1 ? '1 copy' : `${count} copies`, `${count} bản sao`);
  };
  return [
    { id: 'app', kind: 'client', label: L('Courier and customer apps', 'Ứng dụng tài xế và khách'), caption: say('{rate} writes at peak', '{rate} lượt ghi lúc đỉnh', { rate: rate(estimate.peakWrites) }), position: { x: 0, y: 130 } },
    { id: 'api', kind: 'service', label: same('status-api'), caption: L(`coordinator · ${shards} shard${shards === 1 ? '' : 's'}`, `coordinator · ${shards} shard`), position: { x: 230, y: 130 } },
    ...ZONES.map((zone, i): TraceNode => ({ id: ZONE_NODE[zone], kind: 'database', label: say('Store, {zone}', 'Kho, {zone}', { zone }), caption: caption(zone), position: { x: 500, y: i * 130 } })),
  ];
}

function estimatePanel(): StatePanel {
  const mbit = (perSecond: number) => `${Math.round((perSecond * EVENT_BYTES * 8) / 1e6)} Mbit/s`;
  return {
    id: 'estimate',
    title: L('Back of the envelope', 'Ước lượng nhanh (back of the envelope)'),
    columns: [L('quantity', 'đại lượng'), L('arithmetic', 'phép tính'), L('result', 'kết quả')],
    rows: [
      [L('writes, average', 'lượt ghi, trung bình'), L('12M × 6 / 86,400', '12 triệu × 6 / 86.400'), rate(estimate.averageWrites)],
      [L('writes, peak', 'lượt ghi, lúc đỉnh'), `× ${PEAK_FACTOR}`, rate(estimate.peakWrites)],
      [L('reads, average', 'lượt đọc, trung bình'), L('12M × 20 / 86,400', '12 triệu × 20 / 86.400'), rate(estimate.averageReads)],
      [L('reads, peak', 'lượt đọc, lúc đỉnh'), `× ${PEAK_FACTOR}`, rate(estimate.peakReads)],
      [L('data, one copy', 'dữ liệu, một bản sao'), L('72M/day × 1 KB × 90 days', '72 triệu/ngày × 1 KB × 90 ngày'), terabytes(estimate.bytes)],
      [L('bandwidth in, peak', 'băng thông vào, lúc đỉnh'), L('1 KB per write', '1 KB mỗi lượt ghi'), mbit(estimate.peakWrites)],
      [L('bandwidth out, peak', 'băng thông ra, lúc đỉnh'), L('1 KB per read', '1 KB mỗi lượt đọc'), mbit(estimate.peakReads)],
      [L('shards for writes', 'số shard cho lượt ghi'), `${rate(estimate.peakWrites)} / ${rate(NODE_WRITES)}`, `>= ${Math.ceil(estimate.peakWrites / NODE_WRITES)}`],
      [L('shards for data', 'số shard cho dữ liệu'),`${terabytes(estimate.bytes)} / ${terabytes(NODE_BYTES)}`, `>= ${Math.ceil(estimate.bytes / NODE_BYTES)}`],
    ],
  };
}

const LIMIT_NAME: Record<Limit, LocalizedText> = { writes: L('writes', 'lượt ghi'), reads: L('reads', 'lượt đọc'), disk: L('disk', 'ổ đĩa') };

function shardPanel(run: StoreRun): StatePanel {
  const overText = (over: Limit[]): Label => (over.length === 0 ? '-' : L(over.map((limit) => LIMIT_NAME[limit].en).join(', '), over.map((limit) => LIMIT_NAME[limit].vi).join(', ')));
  return {
    id: 'shards',
    title: say('Shards at the peak, partitioned by {key}', 'Các shard lúc đỉnh, phân mảnh theo {key}', { key: KEY_NAME[run.design.key] }),
    columns: ['shard', L('writes', 'lượt ghi'), L('reads per node', 'lượt đọc mỗi node'), L('data per node', 'dữ liệu mỗi node'), L('over the limit', 'vượt giới hạn')],
    rows: run.shards.map((shard) => [String(shard.shard), rate(shard.writes), rate(shard.nodeReads), terabytes(shard.bytes), overText(shard.over)]),
  };
}

function replicaPanel(pair: PairResult): StatePanel {
  return {
    id: 'replicas',
    title: say('ord-{id} · copies of shard {shard}', 'ord-{id} · các bản sao của shard {shard}', { id: 7_000_000 + pair.index, shard: pair.shard }),
    columns: [L('copy', 'bản sao'), 'zone', L('stored the write at', 'lưu lượt ghi lúc'), L('looked up for the read at', 'tra cho lượt đọc lúc'), L('answer', 'trả lời')],
    rows: pair.replicas.map((replica) => [
      String(replica.copy + 1),
      replica.zone,
      `${replica.storedAt} ms`,
      replica.asked ? `${replica.readAt} ms` : L('not asked', 'không được hỏi'),
      !replica.asked ? '-' : replica.storedAt <= replica.readAt ? 'v2 out_for_delivery' : 'v1 picked_up',
    ]),
  };
}

function countsPanel(run: QuorumRun): StatePanel {
  const half = (lost: boolean) => run.pairs.filter((pair) => pair.zoneLost === lost);
  const count = (lost: boolean, test: (pair: PairResult) => boolean) => String(half(lost).filter(test).length);
  const row = (label: Label, test: (pair: PairResult) => boolean) => [label, count(false, test), count(true, test)];
  return {
    id: 'counts',
    title: say('{n} write-then-read pairs in each half', 'Mỗi nửa {n} cặp ghi rồi đọc', { n: digits(run.half) }),
    columns: ['', L('all zones up', 'mọi zone đều chạy'), say('{zone} lost', 'mất {zone}', { zone: LOST_ZONE })],
    rows: [
      row(L('writes acknowledged', 'lượt ghi được xác nhận'), (pair) => pair.ackedAt !== undefined),
      row(L('writes refused', 'lượt ghi bị từ chối'), (pair) => pair.ackedAt === undefined),
      row(L('reads refused', 'lượt đọc bị từ chối'), (pair) => pair.readRefused),
      row(L('reads that missed an acknowledged write', 'lượt đọc bỏ sót một lượt ghi đã xác nhận'), (pair) => pair.stale),
    ],
  };
}

function resultPanel(run: StoreRun): StatePanel {
  const verdict = designVerdict(run);
  const { quorum, hottest } = run;
  return {
    id: 'result',
    title: L('The design against the requirements', 'Thiết kế đối chiếu với yêu cầu'),
    rows: [
      { label: L('stale reads', 'lượt đọc cũ'), value: String(quorum.stale), changed: !verdict.fresh },
      { label: L('refused operations', 'thao tác bị từ chối'), value: String(quorum.refusedWrites + quorum.refusedReads), changed: !verdict.survives },
      { label: say('hottest shard: writes (max {max})', 'shard nóng nhất: lượt ghi (tối đa {max})', { max: rate(NODE_WRITES) }), value: rate(hottest.writes), changed: hottest.over.includes('writes') },
      { label: say('hottest shard: reads per node (max {max})', 'shard nóng nhất: lượt đọc mỗi node (tối đa {max})', { max: rate(NODE_READS) }), value: rate(hottest.nodeReads), changed: hottest.over.includes('reads') },
      { label: say('hottest shard: data (max {max})', 'shard nóng nhất: dữ liệu (tối đa {max})', { max: terabytes(NODE_BYTES) }), value: terabytes(hottest.bytes), changed: hottest.over.includes('disk') },
      { label: say('nodes (max {max})', 'số node (tối đa {max})', { max: NODE_BUDGET }), value: String(run.nodes), changed: !verdict.budget },
      { label: L('write acknowledged after, mean', 'lượt ghi được xác nhận sau, trung bình'), value: `${quorum.meanAckMs} ms` },
      { label: L('write acknowledged after, slowest 1%', 'lượt ghi được xác nhận sau, 1 % chậm nhất'),value: `${quorum.slowAckMs} ms` },
    ],
  };
}

/** The most instructive pair of the first half: a stale read, else a late replica that did no harm, else the first pair. */
function examplePair(run: QuorumRun): PairResult {
  const before = run.pairs.filter((pair) => !pair.zoneLost);
  return before.find((pair) => pair.stale) ?? before.find((pair) => pair.replicas.some((replica) => replica.asked && replica.storedAt > replica.readAt)) ?? (before[0] as PairResult);
}

export function designTrace(run: StoreRun, id: string): Trace {
  const { design, quorum, hottest } = run;
  const { n, w, r } = design;
  const pair = examplePair(quorum);
  const t = traceBuilder({ id, title: L('An order-status store, from requirements to nodes', 'Kho trạng thái đơn hàng, từ yêu cầu tới số node'), nodes: nodesFor(design, pair.shard), links: LINKS, lanes: ['app', 'api', 'zone-a', 'zone-b', 'zone-c'] });
  const verdict = designVerdict(run);

  t.phase(L('1 · Numbers', '1 · Con số'));
  t.local('api', {
    title: say('{w} writes/s and {r} reads/s at the peak', '{w} lượt ghi/giây và {r} lượt đọc/giây lúc đỉnh', { w: digits(estimate.peakWrites), r: digits(estimate.peakReads) }),
    detail: say(
      'Averages come from dividing by 86,400 seconds, but nodes have to survive the peak, five times higher. One copy of 90 days is {tb} TB. A node takes 1,000 durable writes a second and 1.4 TB (70 % of a 2 TB disk), so both the writes and the data ask for at least five shards.',
      'Con số trung bình có được bằng cách chia cho 86.400 giây, nhưng các node phải chịu được lúc đỉnh, cao gấp năm lần. Một bản sao của 90 ngày là {tb} TB. Mỗi node nhận được 1.000 lượt ghi bền mỗi giây và 1,4 TB (70 % của ổ 2 TB), nên cả lượng ghi lẫn dữ liệu đều đòi ít nhất năm shard.',
      { tb: terabyteText(estimate.bytes) },
    ),
    state: [estimatePanel()],
  });

  t.phase(L('2 · Partitions', '2 · Phân mảnh'));
  t.local('api', {
    status: verdict.fits ? 'success' : 'error',
    title: same(`${KEY_NAME[design.key]} · ${design.shards} shards × ${n} copies = ${run.nodes} nodes`),
    detail: join(
      KEY_DETAIL[design.key],
      hottest.over.length > 0
        ? say('Shard {s} is over a node’s limits: {w} writes/s, {r} reads/s per node, {tb} TB.', 'Shard {s} vượt giới hạn của một node: {w} lượt ghi/giây, {r} lượt đọc/giây mỗi node, {tb} TB.', { s: hottest.shard, w: digits(hottest.writes), r: digits(hottest.nodeReads), tb: terabyteText(hottest.bytes) })
        : say('The hottest shard takes {w} writes/s, within one node’s limit.', 'Shard nóng nhất nhận {w} lượt ghi/giây, trong giới hạn của một node.', { w: digits(hottest.writes) }),
      n > 1 ? L('Copies do not add write capacity: every copy performs every write of its shard.', 'Thêm bản sao không tăng khả năng ghi: bản sao nào cũng phải thực hiện mọi lượt ghi của shard.') : undefined,
    ),
    state: [shardPanel(run)],
  });

  t.phase(L('3 · One write, one read', '3 · Một lượt ghi, một lượt đọc'));
  t.hop('app', 'api', {
    title: same(`PUT /orders/ord-${7_000_000 + pair.index}/status`),
    detail: say('A courier marks the order `out_for_delivery` (version 2). The coordinator sends the write to every copy at once (N = {n}) and answers as soon as W = {w} have stored it.', 'Một tài xế đánh dấu đơn là `out_for_delivery` (phiên bản 2). Coordinator gửi lượt ghi tới mọi bản sao cùng lúc (N = {n}) và trả lời ngay khi đủ W = {w} bản đã lưu xong.', { n, w }),
  });
  if (pair.ackedAt === undefined) {
    t.hop('api', 'app', {
      status: 'error',
      duration: 1,
      title: same(`503 · need ${w} replica acks, ${pair.alive} replicas exist`),
      detail: L('W is larger than the number of copies, so no write can ever be acknowledged, even with every zone healthy.', 'W lớn hơn số bản sao, nên không lượt ghi nào có thể được xác nhận, kể cả khi mọi zone đều khoẻ.'),
    });
  } else {
    for (const replica of pair.replicas) {
      t.hop('api', ZONE_NODE[replica.zone], {
        duration: 1,
        status: replica.storedAt > 30 ? 'info' : 'delivered',
        title: say('copy {c} stores v2 at {ms} ms', 'bản sao {c} lưu v2 ở {ms} ms', { c: replica.copy + 1, ms: ms(replica.storedAt) }),
        detail: replica.storedAt > 30 ? L('This copy is busy with a compaction and stores the write late. It still answers reads at once, from what it has.', 'Bản sao này đang bận compaction nên lưu lượt ghi trễ. Nó vẫn trả lời lượt đọc ngay lập tức, bằng những gì nó đang có.') : L('Stored and acknowledged.', 'Đã lưu và đã xác nhận.'),
      });
    }
    t.hop('api', 'app', {
      duration: 2,
      status: 'success',
      title: say('200 OK · W = {w} reached at {ms} ms', '200 OK · đủ W = {w} ở {ms} ms', { w, ms: ms(pair.ackedAt) }),
      detail: L('From this moment the system has promised that the write happened. Whether the next reader sees it depends on which copies that reader asks.', 'Từ thời điểm này hệ thống đã hứa rằng lượt ghi đã xảy ra. Người đọc kế tiếp có thấy nó hay không tuỳ vào việc họ hỏi những bản sao nào.'),
    });
    t.hop('app', 'api', { duration: 2, title: say('GET …/status at {ms} ms', 'GET …/status ở {ms} ms', { ms: ms(pair.readStart) }), detail: say('The customer opens the tracking page. The coordinator asks the quickest copies (R = {r}) and returns the newest version it hears.', 'Khách mở trang theo dõi đơn. Coordinator hỏi các bản sao nhanh nhất (R = {r}) và trả về phiên bản mới nhất nó nhận được.', { r }) });
    t.hop('api', 'app', {
      duration: 2,
      status: pair.readRefused || pair.stale ? 'error' : 'success',
      title: pair.readRefused ? same(`503 · need ${r} replies, ${pair.alive} replicas exist`) : same(pair.stale ? 'status: picked_up (v1)' : 'status: out_for_delivery (v2)'),
      detail: pair.readRefused
        ? L('R is larger than the number of copies, so no read can ever be answered.', 'R lớn hơn số bản sao, nên không lượt đọc nào có thể được trả lời.')
        : pair.stale
          ? say('A stale read. The copies it asked (R = {r}) and the copies that had acknowledged the write (W = {w}) have none in common here, so nobody it asked had the new version yet.', 'Một lượt đọc cũ. Ở đây các bản sao được hỏi (R = {r}) và các bản sao đã xác nhận lượt ghi (W = {w}) không có bản nào chung, nên không bản nào được hỏi đã có phiên bản mới.', { r, w })
          : r + w > n
            ? say('Fresh, and not by luck: R + W = {sum} is more than N = {n}, so the copies asked always include one that acknowledged the write.', 'Đọc được bản mới, và không phải nhờ may: R + W = {sum} lớn hơn N = {n}, nên trong các bản sao được hỏi luôn có ít nhất một bản đã xác nhận lượt ghi.', { sum: r + w, n })
            : L('Fresh this time, because the copies it asked happened to have the write already.', 'Lần này đọc được bản mới, vì các bản được hỏi tình cờ đã có lượt ghi.'),
      state: [replicaPanel(pair)],
    });
  }

  t.phase(say('4 · {zone} is lost', '4 · Mất {zone}', { zone: LOST_ZONE }));
  const refused = quorum.pairs.find((item) => item.zoneLost && (item.ackedAt === undefined || item.readRefused));
  t.local('zone-b', {
    wait: 1_000,
    status: 'error',
    title: say('Every node in {zone} goes dark', 'Mọi node trong {zone} tắt ngấm', { zone: LOST_ZONE }),
    detail: say('Copies are placed round the three zones, starting one zone further for each shard. With N = {n}, a shard loses {most} of its copies at worst.', 'Các bản sao được đặt vòng quanh ba zone, mỗi shard bắt đầu lệch đi một zone. Với N = {n}, một shard mất nhiều nhất {most} bản sao.', { n, most: Math.ceil(n / ZONES.length) }),
  });
  t.local('api', {
    status: refused ? 'error' : 'success',
    title: refused
      ? same(refused.ackedAt === undefined ? `503 · shard ${refused.shard}: need ${w} acks, replicas alive: ${refused.alive}` : `503 · shard ${refused.shard}: need ${r} replies, replicas alive: ${refused.alive}`)
      : L('Nobody notices', 'Không ai nhận ra'),
    detail: refused
      ? say('{writes} writes and {reads} reads were refused in all. Refusing is the consistent choice: answering with fewer copies would break the promise W and R make.', 'Tổng cộng {writes} lượt ghi và {reads} lượt đọc bị từ chối. Từ chối là lựa chọn nhất quán: trả lời với ít bản sao hơn sẽ phá vỡ lời hứa của W và R.', { writes: digits(quorum.refusedWrites), reads: digits(quorum.refusedReads) })
      : L('Every shard still has enough live copies for both quorums.', 'Shard nào cũng còn đủ bản sao sống cho cả hai quorum.'),
    state: [countsPanel(quorum)],
  });

  const total = quorum.half * 2;
  const summary = join(
    say('N = {n}, W = {w}, R = {r}: {stale} of {total} reads missed an acknowledged write ({pct}), {refused} operations refused.', 'N = {n}, W = {w}, R = {r}: {stale} trên {total} lượt đọc bỏ sót một lượt ghi đã xác nhận ({pct}), {refused} thao tác bị từ chối.', { n, w, r, stale: digits(quorum.stale), total: digits(total), pct: percentText(quorum.stale / total), refused: digits(quorum.refusedWrites + quorum.refusedReads) }),
    say('Hottest shard: {hot} writes/s and {tb} TB. {nodes} nodes.', 'Shard nóng nhất: {hot} lượt ghi/giây và {tb} TB. {nodes} node.', { hot: digits(hottest.writes), tb: terabyteText(hottest.bytes), nodes: run.nodes }),
    verdict.ok
      ? say('The price of this design: writes wait for the second-quickest copy ({ack} ms on average), and {query}.', 'Cái giá của thiết kế này: lượt ghi phải chờ bản sao nhanh thứ hai (trung bình {ack} ms), và {query}.', {
          ack: ms(quorum.meanAckMs),
          query: design.key === 'order' ? L('a merchant dashboard has to ask every shard', 'dashboard của merchant phải hỏi mọi shard') : L('a merchant dashboard has to merge 16 buckets', 'dashboard của merchant phải gộp 16 bucket'),
        })
      : undefined,
  );
  t.phase(L('5 · Result', '5 · Kết quả'));
  t.local('api', { wait: 1_000, status: verdict.ok ? 'success' : 'error', title: L('The design review', 'Buổi duyệt thiết kế'), detail: summary, state: [resultPanel(run)] });

  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    {
      stale: quorum.stale,
      refusedWrites: quorum.refusedWrites,
      refusedReads: quorum.refusedReads,
      freshReads: quorum.freshReads,
      hottestShard: hottest.shard,
      hottestWrites: Math.round(hottest.writes),
      hottestReads: Math.round(hottest.nodeReads),
      hottestTb: Math.round(hottest.bytes / 1e10) / 100,
      overloaded: run.shards.filter((shard) => shard.over.length > 0).length,
      nodes: run.nodes,
    },
  );
}

// --- Lab -----------------------------------------------------------------------------------

const KEYS: PartitionKey[] = ['merchant', 'day', 'order', 'merchant-bucket'];

export function readDesign(config: LabConfig): StoreDesign {
  const whole = (value: unknown, min: number, max: number, fallback: number) => {
    const number = Math.round(Number(value));
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  };
  return {
    key: KEYS.find((key) => key === config.key) ?? 'merchant',
    shards: whole(config.shards, 1, 12, 4),
    n: whole(config.n, 1, 5, 3),
    w: whole(config.w, 1, 5, 1),
    r: whole(config.r, 1, 5, 1),
  };
}

export const sizeTheStoreLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Design the store so that a read never misses an acknowledged write, nothing is refused when a whole zone is lost, no node is overloaded at the peak, and it all fits in 18 nodes.',
    'Thiết kế kho dữ liệu sao cho không lượt đọc nào bỏ sót một lượt ghi đã được xác nhận, không thao tác nào bị từ chối khi mất trọn một zone, không node nào quá tải lúc đỉnh, và tất cả gói gọn trong 18 node.',
  ),
  brief: L(
    'A marketplace takes **12 million orders a day**. Each order writes 6 status events of about 1 KB and is looked up 20 times. The flash-sale peak is **5×** the average, and at that moment one merchant makes 30 % of all orders (12 % over the whole period). Events are kept for 90 days. You have nodes in three availability zones; one node sustains 1,000 durable writes and 4,000 reads a second and should hold at most 1.4 TB. Work out the numbers first, then choose how to partition, and how many copies N each shard keeps, how many must acknowledge a write (`W`) and how many a read asks (`R`). The store is Dynamo-style: any copy can take a write, and `W` and `R` play the role of Cassandra’s consistency levels. The replay runs 2,000 write-then-read pairs with every zone up and 2,000 more after `az-b` is lost.',
    'Một sàn thương mại nhận **12 triệu đơn mỗi ngày**. Mỗi đơn ghi 6 sự kiện trạng thái, mỗi sự kiện khoảng 1 KB, và được tra cứu 20 lần. Lúc đỉnh của flash sale, tải gấp **5 lần** trung bình, và khi đó một merchant chiếm 30 % tổng số đơn (12 % nếu tính cả giai đoạn). Sự kiện được giữ 90 ngày. Bạn có các node ở ba availability zone; mỗi node chịu được 1.000 lượt ghi bền và 4.000 lượt đọc mỗi giây, và chỉ nên chứa tối đa 1,4 TB. Hãy tính ra các con số trước, rồi chọn cách phân mảnh, số bản sao N mà mỗi shard giữ, số bản phải xác nhận một lượt ghi (`W`) và số bản mà một lượt đọc hỏi tới (`R`). Kho này theo kiểu Dynamo: bản sao nào cũng nhận được lượt ghi, còn `W` và `R` đóng vai trò của consistency level trong Cassandra. Kịch bản phát lại chạy 2.000 cặp ghi rồi đọc khi mọi zone đều sống và thêm 2.000 cặp nữa sau khi mất `az-b`.',
  ),
  params: [
    {
      id: 'key',
      kind: 'select',
      label: L('Partition by', 'Phân mảnh theo'),
      options: [
        { value: 'merchant', label: L('Hash of the merchant id', 'Hash của mã merchant') },
        { value: 'day', label: L('Range of the creation date', 'Khoảng ngày tạo (range)') },
        { value: 'order', label: L('Hash of the order id', 'Hash của mã đơn') },
        { value: 'merchant-bucket', label: L('Hash of the merchant id plus one of 16 buckets', 'Hash của mã merchant cộng một trong 16 bucket') },
      ],
      default: 'merchant',
    },
    { id: 'shards', kind: 'number', label: L('Shards', 'Số shard'), help: L('Nodes = shards × copies.', 'Số node = số shard × số bản sao.'), min: 1, max: 12, step: 1, default: 4 },
    { id: 'n', kind: 'number', label: L('N: copies of each shard', 'N: số bản sao của mỗi shard'), help: L('Copies are spread round three zones.', 'Các bản sao được rải vòng quanh ba zone.'), min: 1, max: 5, step: 1, default: 3 },
    { id: 'w', kind: 'number', label: L('W: copies that must acknowledge a write', 'W: số bản sao phải xác nhận một lượt ghi'), min: 1, max: 5, step: 1, default: 1 },
    { id: 'r', kind: 'number', label: L('R: copies a read asks', 'R: số bản sao mà một lượt đọc hỏi tới'), min: 1, max: 5, step: 1, default: 1 },
  ],
  simulate(config) {
    return designTrace(runDesign(readDesign(config)), 'backend-sda-size-the-store');
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const number = (name: string) => Number(facts[name] ?? 0);
    const refused = number('refusedWrites') + number('refusedReads');
    return [
      {
        id: 'fresh',
        label: L('A read never misses a write that was already acknowledged', 'Không lượt đọc nào bỏ sót một lượt ghi đã được xác nhận'),
        passed: number('stale') === 0 && number('freshReads') > 0,
        detail: say('{n} stale reads in 4,000 pairs', '{n} lượt đọc cũ trong 4.000 cặp', { n: digits(number('stale')) }),
      },
      {
        id: 'survives',
        label: L('No read or write is refused, even after `az-b` is lost', 'Không lượt đọc hay ghi nào bị từ chối, kể cả sau khi mất `az-b`'),
        passed: refused === 0,
        detail: say('{w} writes and {r} reads refused', '{w} lượt ghi và {r} lượt đọc bị từ chối', { w: digits(number('refusedWrites')), r: digits(number('refusedReads')) }),
      },
      {
        id: 'fits',
        label: L('Every shard fits its nodes at the peak: 1,000 writes/s, 4,000 reads/s and 1.4 TB per node', 'Lúc đỉnh, shard nào cũng vừa sức các node của nó: 1.000 lượt ghi/giây, 4.000 lượt đọc/giây và 1,4 TB mỗi node'),
        passed: number('overloaded') === 0,
        detail: say('hottest: shard {s} with {w} writes/s, {r} reads/s per node, {tb} TB; {n} shards over a limit', 'nóng nhất: shard {s} với {w} lượt ghi/giây, {r} lượt đọc/giây mỗi node, {tb} TB; {n} shard vượt giới hạn', { s: number('hottestShard'), w: digits(number('hottestWrites')), r: digits(number('hottestReads')), tb: decimal(number('hottestTb')), n: number('overloaded') }),
      },
      {
        id: 'budget',
        label: say('At most {n} nodes', 'Tối đa {n} node', { n: NODE_BUDGET }),
        passed: number('nodes') <= NODE_BUDGET,
        detail: say('{n} nodes', '{n} node', { n: number('nodes') }),
      },
    ];
  },
};
