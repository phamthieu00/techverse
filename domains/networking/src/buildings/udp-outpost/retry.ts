import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabConfig, type LabDefinition, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * A deterministic model of application-level reliability over UDP: a fleet of
 * kiosks reports its end-of-day sales to a ledger service at the same moment,
 * just as the ledger restarts. Each kiosk retries on its own timer; the ledger
 * has a bounded receive buffer and a fixed service rate.
 *
 * Simplified on purpose: one request per kiosk, a 1 ms clock, a fixed one-way
 * latency, a receive buffer counted in datagrams rather than bytes, and loss
 * decided by a seeded hash of (kiosk, attempt) so that every run is identical.
 */

export interface RetryPolicy {
  /** How long the kiosk waits for a reply before it sends again, in ms (the first interval). */
  timeout: number;
  /** Total attempts, the first one included. */
  attempts: number;
  /** Double the interval after every attempt, up to `FLEET.cap`. */
  backoff: boolean;
  /** Pick each interval uniformly between half and all of it. */
  jitter: boolean;
  /** Every attempt carries the same request ID, and the ledger remembers the IDs it has applied. */
  dedupe: boolean;
}

export const FLEET = {
  kiosks: 200,
  /** The ledger restarts at 0 and binds its socket again at this time (ms). */
  outage: 400,
  oneWay: 10,
  /** Datagrams the ledger's socket can queue (in reality `SO_RCVBUF` bytes; see `net.core.rmem_default`). */
  buffer: 64,
  /** Datagrams the ledger processes per millisecond. */
  servicePerMs: 1,
  /** A sale must be confirmed within this time (ms). */
  deadline: 10_000,
  /** Largest retry interval with backoff (ms). */
  cap: 5_000,
  requestLoss: 0.01,
  replyLoss: 0.02,
  seed: 0x5eed_0dd5,
} as const;

/** A uniform number in [0, 1) from a seed and a few keys: a stateless, seeded hash. */
export function hashUnit(seed: number, ...keys: number[]): number {
  let h = seed >>> 0;
  for (const key of keys) {
    h = Math.imul(h ^ key, 0x9e3779b1) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
  }
  return (h >>> 0) / 2 ** 32;
}

/** The wait after attempt `attempt` (1-based) of `kiosk`, before it sends again. */
export function retryInterval(policy: RetryPolicy, kiosk: number, attempt: number): number {
  const base = policy.backoff ? Math.min(FLEET.cap, policy.timeout * 2 ** (attempt - 1)) : policy.timeout;
  if (!policy.jitter) return base;
  return Math.max(1, Math.round(base * (0.5 + 0.5 * hashUnit(FLEET.seed, kiosk, attempt, 3))));
}

export const requestLost = (kiosk: number, attempt: number) => hashUnit(FLEET.seed, kiosk, attempt, 1) < FLEET.requestLoss;
export const replyLost = (kiosk: number, attempt: number) => hashUnit(FLEET.seed, kiosk, attempt, 2) < FLEET.replyLoss;

export interface Bucket {
  from: number;
  sent: number;
  noPort: number;
  overflow: number;
  processed: number;
  duplicates: number;
  confirmed: number;
}

export interface RetryRun {
  policy: RetryPolicy;
  confirmed: number;
  /** Ledger rows written: one per sale is right, more is a double charge. */
  ledgerRows: number;
  /** Sales written more than once, and the extra rows. */
  duplicateSales: number;
  duplicateRows: number;
  /** Datagrams the kernel dropped because the socket queue was full (`UdpRcvbufErrors`). */
  rcvbufErrors: number;
  /** Datagrams that arrived while nothing was bound to the port (`UdpNoPorts`). */
  noPorts: number;
  /** Datagrams that reached the ledger's queue (`UdpInDatagrams`). */
  inDatagrams: number;
  sent: number;
  dedupeHits: number;
  peakQueue: number;
  /** When the last kiosk got its confirmation, or `null` if some never did. */
  lastConfirmed: number | null;
  buckets: Bucket[];
}

/** Report windows: 100 ms while the restart and the first waves play out, 500 ms after that. */
export const bucketStart = (time: number) => (time < 1000 ? Math.floor(time / 100) * 100 : Math.floor(time / 500) * 500);
const bucketEnd = (from: number) => from + (from < 1000 ? 100 : 500);

type Event = { kind: 'send' | 'arrive' | 'reply' | 'expire'; kiosk: number; attempt: number };

export function runFleet(policy: RetryPolicy): RetryRun {
  const { kiosks, outage, oneWay, buffer, servicePerMs, deadline } = FLEET;
  const end = deadline + 2 * oneWay + FLEET.cap;
  const events = new Map<number, Event[]>();
  const at = (time: number, event: Event) => {
    const list = events.get(time);
    if (list) list.push(event);
    else events.set(time, [event]);
  };
  const confirmedAt: (number | null)[] = Array.from({ length: kiosks }, () => null);
  const ledger = new Array<number>(kiosks).fill(0);
  const applied = new Set<number>();
  const queue: Event[] = [];
  const buckets = new Map<number, Bucket>();
  const bucket = (time: number): Bucket => {
    const from = bucketStart(time);
    let found = buckets.get(from);
    if (!found) {
      found = { from, sent: 0, noPort: 0, overflow: 0, processed: 0, duplicates: 0, confirmed: 0 };
      buckets.set(from, found);
    }
    return found;
  };
  let sent = 0;
  let rcvbufErrors = 0;
  let noPorts = 0;
  let inDatagrams = 0;
  let dedupeHits = 0;
  let peakQueue = 0;
  const attempts = Math.max(1, Math.round(policy.attempts));

  for (let kiosk = 0; kiosk < kiosks; kiosk += 1) at(0, { kind: 'send', kiosk, attempt: 1 });

  for (let time = 0; time <= end; time += 1) {
    for (const event of events.get(time) ?? []) {
      switch (event.kind) {
        case 'send': {
          if (confirmedAt[event.kiosk] !== null) break;
          sent += 1;
          bucket(time).sent += 1;
          if (!requestLost(event.kiosk, event.attempt)) at(time + oneWay, { ...event, kind: 'arrive' });
          at(time + retryInterval(policy, event.kiosk, event.attempt), { ...event, kind: 'expire' });
          break;
        }
        case 'expire':
          if (confirmedAt[event.kiosk] === null && event.attempt < attempts) at(time, { kind: 'send', kiosk: event.kiosk, attempt: event.attempt + 1 });
          break;
        case 'arrive':
          if (time < outage) {
            noPorts += 1;
            bucket(time).noPort += 1;
          } else if (queue.length >= buffer) {
            rcvbufErrors += 1;
            bucket(time).overflow += 1;
          } else {
            inDatagrams += 1;
            queue.push(event);
            peakQueue = Math.max(peakQueue, queue.length);
          }
          break;
        case 'reply':
          if (confirmedAt[event.kiosk] === null && time <= deadline) {
            confirmedAt[event.kiosk] = time;
            bucket(time).confirmed += 1;
          }
          break;
      }
    }
    for (let served = 0; served < servicePerMs && queue.length > 0; served += 1) {
      const request = queue.shift();
      if (!request) break;
      bucket(time).processed += 1;
      if (policy.dedupe && applied.has(request.kiosk)) {
        dedupeHits += 1;
      } else {
        ledger[request.kiosk] = (ledger[request.kiosk] ?? 0) + 1;
        if ((ledger[request.kiosk] ?? 0) > 1) bucket(time).duplicates += 1;
        applied.add(request.kiosk);
      }
      if (!replyLost(request.kiosk, request.attempt)) at(time + oneWay, { ...request, kind: 'reply' });
    }
  }

  const confirmed = confirmedAt.filter((value) => value !== null).length;
  const duplicateSales = ledger.filter((rows) => rows > 1).length;
  const ledgerRows = ledger.reduce((sum, rows) => sum + rows, 0);
  return {
    policy,
    confirmed,
    ledgerRows,
    duplicateSales,
    duplicateRows: ledger.reduce((sum, rows) => sum + Math.max(0, rows - 1), 0),
    rcvbufErrors,
    noPorts,
    inDatagrams,
    sent,
    dedupeHits,
    peakQueue,
    lastConfirmed: confirmed === kiosks ? Math.max(...confirmedAt.map((value) => value ?? 0)) : null,
    buckets: [...buckets.values()].sort((a, b) => a.from - b.from),
  };
}

// --- Shared trace pieces -----------------------------------------------------------------

export const LEDGER_PORT = 9300;
const KIOSK_PORT = 41007;

function saleRequest(id: string, attempt: number, kiosk = '0042'): Packet {
  return {
    id: `sale-${attempt}`,
    summary: `10.40.0.42.${KIOSK_PORT} > 10.0.5.20.${LEDGER_PORT}: UDP, length 64`,
    tone: 'udp',
    layers: [
      {
        name: 'UDP',
        fields: [
          { name: 'Source port', value: String(KIOSK_PORT) },
          { name: 'Destination port', value: String(LEDGER_PORT) },
          { name: 'Length', value: '72', note: L('8 bytes of header plus 64 bytes of payload. UDP adds nothing else: no sequence number, no acknowledgement.', '8 byte header cộng 64 byte payload. UDP không thêm gì khác: không số thứ tự, không xác nhận.') },
          { name: 'Checksum', value: '0x3b1e' },
        ],
      },
      {
        name: 'Sale report',
        fields: [
          { name: 'Request ID', value: id, note: L('Generated once per sale and reused by every retry. It is what lets the ledger recognise a repeat.', 'Được tạo một lần cho mỗi giao dịch và dùng lại ở mọi lần gửi lại. Nhờ nó ledger mới nhận ra một yêu cầu lặp.') },
          { name: 'Kiosk', value: kiosk },
          { name: 'Attempt', value: String(attempt) },
          { name: 'Total', value: '1834.50' },
        ],
      },
    ],
  };
}

function saleReply(id: string): Packet {
  return {
    id: `reply-${id}`,
    summary: `10.0.5.20.${LEDGER_PORT} > 10.40.0.42.${KIOSK_PORT}: UDP, length 24`,
    tone: 'udp',
    layers: [
      { name: 'UDP', fields: [{ name: 'Source port', value: String(LEDGER_PORT) }, { name: 'Destination port', value: String(KIOSK_PORT) }, { name: 'Length', value: '32' }] },
      { name: 'Sale ack', fields: [{ name: 'Request ID', value: id }, { name: 'Status', value: 'RECORDED' }] },
    ],
  };
}

const NODES = (kiosks: boolean): TraceNode[] => [
  { id: 'kiosk', kind: 'client', label: kiosks ? L('200 kiosks', '200 kiosk') : L('Kiosk 0042', 'Kiosk 0042'), caption: kiosks ? '10.40.0.0/16' : '10.40.0.42', position: { x: 0, y: 150 } },
  { id: 'wan', kind: 'internet', label: L('Store WAN', 'Mạng WAN cửa hàng'), caption: 'MPLS · 10 ms', position: { x: 260, y: 150 } },
  { id: 'ledger', kind: 'server', label: L('Ledger', 'Ledger'), caption: `10.0.5.20:${LEDGER_PORT}`, position: { x: 520, y: 150 } },
];

const LINKS: TraceLink[] = [
  { id: 'kiosk-wan', a: 'kiosk', b: 'wan' },
  { id: 'wan-ledger', a: 'wan', b: 'ledger' },
];

// --- Visualization: one kiosk, a lost request, a lost reply ------------------------------

export const SINGLE_POLICY: RetryPolicy = { timeout: 200, attempts: 5, backoff: true, jitter: true, dedupe: true };
const SALE_ID = '7f3a9c21';

export function retryScenario(): Trace {
  const t = traceBuilder({ id: 'udp-retry', title: L('Retry with backoff, deduplicate on the server', 'Gửi lại có backoff, khử trùng lặp ở máy chủ'), nodes: NODES(false), links: LINKS, lanes: ['kiosk', 'wan', 'ledger'] });
  const kiosk = 42;
  const first = retryInterval(SINGLE_POLICY, kiosk, 1);
  const second = retryInterval(SINGLE_POLICY, kiosk, 2);
  const table = (rows: Label[][]): StatePanel => ({ id: 'applied', nodeId: 'ledger', title: L('Applied request IDs', 'Các request ID đã áp dụng'), columns: ['request id', L('result', 'kết quả'), L('kept for', 'giữ trong')], rows });

  t.phase(L('Attempt 1: the request is lost', 'Lần 1: yêu cầu bị mất'));
  t.hop('kiosk', 'wan', { title: L('Sale report', 'Báo cáo doanh thu'), detail: say('Kiosk 0042 sends its sale with request ID `{id}` and starts a {ms} ms timer. `sendto()` returned success, which only means the datagram left the socket.', 'Kiosk 0042 gửi giao dịch với request ID `{id}` và bật bộ hẹn giờ {ms} ms. `sendto()` trả về thành công, nghĩa là datagram chỉ mới rời khỏi socket.', { id: SALE_ID, ms: first }), packet: saleRequest(SALE_ID, 1), duration: FLEET.oneWay });
  t.local('wan', { title: L('Dropped on the way', 'Bị bỏ dọc đường'), detail: L('A congested link drops the datagram. Nobody tells the kiosk: UDP has no acknowledgement and routers do not report congestion drops.', 'Một đường truyền nghẽn bỏ datagram. Không ai báo cho kiosk: UDP không có xác nhận và router không báo về những gói bị bỏ do nghẽn.'), status: 'dropped' });
  t.local('kiosk', { title: say('Timer fires after {ms} ms', 'Hết giờ sau {ms} ms', { ms: first }), detail: say('No reply. The interval was {base} ms with jitter applied: {ms} ms. The next interval doubles to about {next} ms, so a struggling server sees fewer retries, not more.', 'Không có phản hồi. Khoảng chờ là {base} ms có áp jitter: {ms} ms. Khoảng chờ kế tiếp tăng gấp đôi, khoảng {next} ms, để máy chủ đang quá tải nhận ít lần gửi lại hơn chứ không phải nhiều hơn.', { base: SINGLE_POLICY.timeout, ms: first, next: second }), wait: Math.max(0, first - t.now), status: 'error' });
  const secondSent = t.now;

  t.phase(L('Attempt 2: applied, but the reply is lost', 'Lần 2: đã áp dụng, nhưng phản hồi bị mất'));
  t.hop('kiosk', 'wan', { title: L('Sale report, again', 'Báo cáo doanh thu, lần nữa'), detail: say('Same request ID `{id}`, attempt 2. The payload is identical apart from the attempt counter.', 'Vẫn request ID `{id}`, lần thứ 2. Payload giống hệt, chỉ khác bộ đếm lần gửi.', { id: SALE_ID }), packet: saleRequest(SALE_ID, 2), duration: FLEET.oneWay / 2 });
  t.hop('wan', 'ledger', { title: L('Sale report', 'Báo cáo doanh thu'), detail: L('It reaches the ledger.', 'Nó tới được ledger.'), packet: saleRequest(SALE_ID, 2), duration: FLEET.oneWay / 2 });
  t.local('ledger', { title: L('Apply and remember', 'Áp dụng và ghi nhớ'), detail: say('`{id}` is new: the ledger writes one row and stores the ID with its result in the same transaction, so a crash cannot apply the sale without remembering it.', '`{id}` là ID mới: ledger ghi một dòng và lưu ID cùng kết quả trong cùng một transaction, để một lần sập không thể áp dụng giao dịch mà quên ghi nhớ.', { id: SALE_ID }), state: [table([[SALE_ID, 'RECORDED', '24 h']])] });
  t.hop('ledger', 'wan', { title: L('Ack', 'Ack'), detail: L('The ledger answers to the source address and port of the request.', 'Ledger trả lời về đúng địa chỉ và cổng nguồn của yêu cầu.'), packet: saleReply(SALE_ID), duration: FLEET.oneWay / 2 });
  t.local('wan', { title: L('The reply is dropped', 'Phản hồi bị bỏ'), detail: L('This time the reply is lost. The sale is recorded, but from the kiosk’s side this looks exactly like attempt 1.', 'Lần này phản hồi bị mất. Giao dịch đã được ghi, nhưng từ phía kiosk thì trông y hệt lần 1.'), status: 'dropped' });
  t.local('kiosk', { title: say('Timer fires after {ms} ms', 'Hết giờ sau {ms} ms', { ms: second }), detail: L('The kiosk cannot know whether the request or the reply was lost. Retrying is only safe because the request carries an ID the ledger can recognise.', 'Kiosk không thể biết yêu cầu hay phản hồi đã mất. Gửi lại chỉ an toàn vì yêu cầu mang một ID mà ledger nhận ra được.'), wait: Math.max(0, secondSent + second - t.now), status: 'error' });

  t.phase(L('Attempt 3: a duplicate, answered from memory', 'Lần 3: bản trùng, trả lời từ bộ nhớ'));
  t.hop('kiosk', 'wan', { title: L('Sale report, third time', 'Báo cáo doanh thu, lần ba'), detail: say('Request ID `{id}`, attempt 3.', 'Request ID `{id}`, lần thứ 3.', { id: SALE_ID }), packet: saleRequest(SALE_ID, 3), duration: FLEET.oneWay / 2 });
  t.hop('wan', 'ledger', { title: L('Sale report', 'Báo cáo doanh thu'), detail: L('It arrives.', 'Nó tới nơi.'), packet: saleRequest(SALE_ID, 3), duration: FLEET.oneWay / 2 });
  t.local('ledger', { title: L('Already applied', 'Đã áp dụng rồi'), detail: say('`{id}` is in the table. The ledger writes nothing and re-sends the stored result. Without this table the customer would have been charged twice.', '`{id}` đã có trong bảng. Ledger không ghi gì và gửi lại kết quả đã lưu. Không có bảng này, khách hàng đã bị tính tiền hai lần.', { id: SALE_ID }), state: [table([[SALE_ID, L('RECORDED (replayed)', 'RECORDED (phát lại)'), '24 h']])], status: 'success' });
  t.hop('ledger', 'wan', { title: L('Ack', 'Ack'), detail: L('The same answer as before.', 'Vẫn câu trả lời như trước.'), packet: saleReply(SALE_ID), duration: FLEET.oneWay / 2 });
  t.hop('wan', 'kiosk', { title: L('Ack', 'Ack'), detail: L('Delivered.', 'Đã tới.'), packet: saleReply(SALE_ID), duration: FLEET.oneWay / 2 });
  t.local('kiosk', { title: L('Confirmed', 'Đã xác nhận'), detail: L('Three datagrams sent, one row in the ledger. Reliability came from three things the application added: a timer, a retry schedule and an idempotent request.', 'Ba datagram được gửi, một dòng trong ledger. Độ tin cậy đến từ ba thứ ứng dụng tự thêm vào: bộ hẹn giờ, lịch gửi lại và một yêu cầu idempotent.'), status: 'success' });
  return t.build({ ok: true, code: 'exactly-once', summary: L('Confirmed on attempt 3 with exactly one ledger row.', 'Xác nhận ở lần 3 với đúng một dòng trong ledger.') }, { attempts: 3, rows: 1 });
}

// --- Lab ---------------------------------------------------------------------------------

export function labPolicy(config: LabConfig): RetryPolicy {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  return {
    timeout: number(config.timeout, 50, 20, 2000),
    attempts: number(config.attempts, 10, 1, 10),
    backoff: config.backoff === true,
    jitter: config.jitter === true,
    dedupe: config.dedupe === true,
  };
}

const seconds = (ms: number) => (ms / 1000).toFixed(1);

export function fleetTrace(run: RetryRun): Trace {
  const t = traceBuilder({ id: 'udp-retry-lab', title: L('Retry storm lab', 'Phòng lab bão gửi lại'), nodes: NODES(true), links: LINKS, lanes: ['kiosk', 'wan', 'ledger'] });
  const { policy } = run;
  t.phase(L('21:00: every kiosk reports at once', '21:00: mọi kiosk cùng báo cáo'));
  t.hop('kiosk', 'wan', { title: L('200 sale reports', '200 báo cáo doanh thu'), detail: say('All {n} kiosks send at the same millisecond. Policy: interval {timeout} ms, {attempts} attempts, backoff {backoff}, jitter {jitter}, request IDs {dedupe}.', 'Cả {n} kiosk gửi trong cùng một mili giây. Chính sách: khoảng chờ {timeout} ms, {attempts} lần thử, backoff {backoff}, jitter {jitter}, request ID {dedupe}.', {
    n: FLEET.kiosks,
    timeout: policy.timeout,
    attempts: policy.attempts,
    backoff: policy.backoff ? L('on', 'bật') : L('off', 'tắt'),
    jitter: policy.jitter ? L('on', 'bật') : L('off', 'tắt'),
    dedupe: policy.dedupe ? L('on', 'bật') : L('off', 'tắt'),
  }), packet: saleRequest('…', 1), duration: FLEET.oneWay / 2 });
  t.hop('wan', 'ledger', { title: L('Into a restart', 'Gặp lúc khởi động lại'), detail: say('The ledger is restarting and binds its port again at {ms} ms. Until then the kernel answers each datagram with ICMP port unreachable and counts it in `UdpNoPorts`; the kiosks use unconnected sockets, so they never see those errors.', 'Ledger đang khởi động lại và bind lại cổng ở mốc {ms} ms. Trước đó kernel trả lời mỗi datagram bằng ICMP port unreachable và đếm vào `UdpNoPorts`; các kiosk dùng socket chưa connect nên không bao giờ thấy các lỗi đó.', { ms: FLEET.outage }), packet: saleRequest('…', 1), duration: FLEET.oneWay / 2, status: 'dropped' });

  t.phase(L('What the ledger saw', 'Những gì ledger thấy'));
  for (const bucket of run.buckets) {
    if (bucket.sent + bucket.noPort + bucket.overflow + bucket.processed + bucket.confirmed === 0) continue;
    const wait = Math.max(0, bucket.from - t.now);
    const bad = bucket.overflow > 0 || bucket.duplicates > 0;
    t.local('ledger', {
      title: say('{from}–{to} s', '{from}–{to} s', { from: seconds(bucket.from), to: seconds(bucketEnd(bucket.from)) }),
      detail: say('Kiosks sent {sent} datagrams. {noPort} hit the closed port, {overflow} were dropped because the socket queue was full, {processed} were processed ({dup} of them wrote a sale a second time). {confirmed} kiosks got their confirmation.', 'Các kiosk gửi {sent} datagram. {noPort} gặp cổng đang đóng, {overflow} bị bỏ vì hàng đợi socket đầy, {processed} được xử lý ({dup} trong số đó ghi một giao dịch lần thứ hai). {confirmed} kiosk nhận được xác nhận.', {
        sent: bucket.sent,
        noPort: bucket.noPort,
        overflow: bucket.overflow,
        processed: bucket.processed,
        dup: bucket.duplicates,
        confirmed: bucket.confirmed,
      }),
      wait,
      duration: 1,
      status: bad ? 'error' : 'info',
      state: [{ id: 'window', nodeId: 'ledger', title: L('This window', 'Khoảng thời gian này'), columns: [L('sent', 'đã gửi'), 'NoPorts', 'RcvbufErrors', L('processed', 'đã xử lý'), L('dup rows', 'dòng thừa'), L('confirmed', 'đã xác nhận')], rows: [[bucket.sent, bucket.noPort, bucket.overflow, bucket.processed, bucket.duplicates, bucket.confirmed].map(String)] }],
    });
  }

  t.phase(L('Totals', 'Tổng kết'));
  const ok = run.confirmed === FLEET.kiosks && run.duplicateRows === 0 && run.rcvbufErrors === 0;
  t.local('ledger', {
    title: L('nstat on the ledger', 'nstat trên ledger'),
    detail: say('{sent} datagrams for {n} sales: {ratio}× the minimum. The deepest the socket queue got was {peak} of {buffer}.', '{sent} datagram cho {n} giao dịch: gấp {ratio} lần mức tối thiểu. Hàng đợi socket sâu nhất là {peak} trên {buffer}.', { sent: run.sent, n: FLEET.kiosks, ratio: (run.sent / FLEET.kiosks).toFixed(1), peak: run.peakQueue, buffer: FLEET.buffer }),
    wait: 1,
    status: ok ? 'success' : 'error',
    state: [
      { id: 'nstat', nodeId: 'ledger', title: L('`nstat -az | grep ^Udp`', '`nstat -az | grep ^Udp`'), columns: ['counter', 'value'], rows: [['UdpInDatagrams', String(run.inDatagrams)], ['UdpNoPorts', String(run.noPorts)], ['UdpInErrors', String(run.rcvbufErrors)], ['UdpRcvbufErrors', String(run.rcvbufErrors)]] },
      { id: 'ledger-rows', nodeId: 'ledger', title: L('Ledger', 'Ledger'), columns: ['', L('value', 'giá trị')], rows: [[L('sales confirmed', 'giao dịch được xác nhận'), `${run.confirmed} / ${FLEET.kiosks}`], [L('rows written', 'số dòng đã ghi'), String(run.ledgerRows)], [L('sales charged twice or more', 'giao dịch bị tính tiền từ hai lần trở lên'), String(run.duplicateSales)], [L('retries answered from the ID table', 'lần gửi lại được trả lời từ bảng ID'), String(run.dedupeHits)]] },
    ],
  });
  const code = ok ? 'all-recorded' : run.confirmed < FLEET.kiosks ? 'unconfirmed' : run.duplicateRows > 0 ? 'duplicates' : 'overflow';
  return t.build(
    {
      ok,
      code,
      summary: ok
        ? say('All {n} sales confirmed by {s} s, one row each, and the receive buffer never overflowed.', 'Cả {n} giao dịch được xác nhận trước {s} s, mỗi giao dịch một dòng, và bộ đệm nhận không lần nào tràn.', { n: FLEET.kiosks, s: seconds(run.lastConfirmed ?? 0) })
        : say('{confirmed} of {n} confirmed, {dup} extra rows, {overflow} datagrams dropped at the socket.', '{confirmed}/{n} được xác nhận, {dup} dòng thừa, {overflow} datagram bị bỏ tại socket.', { confirmed: run.confirmed, n: FLEET.kiosks, dup: run.duplicateRows, overflow: run.rcvbufErrors }),
    },
    { confirmed: run.confirmed, duplicateRows: run.duplicateRows, duplicateSales: run.duplicateSales, rcvbufErrors: run.rcvbufErrors, sent: run.sent, peakQueue: run.peakQueue, lastConfirmed: run.lastConfirmed ?? -1 },
  );
}

const onOff = (value: boolean): LocalizedText => (value ? L('on', 'bật') : L('off', 'tắt'));

export const retryLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Every one of the 200 sales is confirmed within 10 seconds, no sale is written twice, and the ledger’s socket never drops a datagram because its queue is full.',
    'Cả 200 giao dịch đều được xác nhận trong 10 giây, không giao dịch nào bị ghi hai lần, và socket của ledger không bao giờ bỏ datagram vì hàng đợi đầy.',
  ),
  brief: L(
    'At 21:00 all 200 kiosks of a retail chain report their daily total to the ledger over UDP port 9300, at the same millisecond. Tonight the ledger is being restarted and its port is closed for the first 400 ms. After that it processes one datagram per millisecond and its socket can queue 64; anything more is dropped by the kernel and counted as `UdpRcvbufErrors`. The store WAN loses about 1% of requests and 2% of replies. Each kiosk waits one interval for a reply and then sends again. Choose the retry policy. Simplifications: the receive buffer is counted in datagrams rather than bytes, latency is a fixed 10 ms each way, and loss is decided by a seeded hash so every run is identical.',
    'Lúc 21:00, cả 200 kiosk của một chuỗi bán lẻ cùng báo doanh thu trong ngày tới ledger qua cổng UDP 9300, trong cùng một mili giây. Tối nay ledger đang được khởi động lại và cổng của nó đóng trong 400 ms đầu. Sau đó nó xử lý một datagram mỗi mili giây và socket xếp hàng được 64; vượt quá là kernel bỏ và đếm vào `UdpRcvbufErrors`. Mạng WAN của cửa hàng làm mất khoảng 1% yêu cầu và 2% phản hồi. Mỗi kiosk chờ phản hồi trong một khoảng rồi gửi lại. Hãy chọn chính sách gửi lại. Đơn giản hoá: bộ đệm nhận được đếm bằng số datagram thay vì byte, độ trễ cố định 10 ms mỗi chiều, và việc mất gói do một hàm băm có seed quyết định nên mọi lần chạy đều giống nhau.',
  ),
  params: [
    { id: 'timeout', kind: 'number', label: L('First retry interval', 'Khoảng chờ trước lần gửi lại đầu'), help: L('How long a kiosk waits for the ack before it sends again. The round trip is 20 ms when the ledger is idle, longer when its queue is full.', 'Kiosk chờ ack bao lâu trước khi gửi lại. Một vòng đi về mất 20 ms khi ledger rảnh, lâu hơn khi hàng đợi của nó đầy.'), min: 20, max: 2000, step: 10, unit: 'ms', default: 50 },
    { id: 'attempts', kind: 'number', label: L('Attempts, the first one included', 'Số lần thử, tính cả lần đầu'), min: 1, max: 10, step: 1, default: 10 },
    { id: 'backoff', kind: 'toggle', label: L('Exponential backoff (double the interval each time, up to 5 s)', 'Exponential backoff (gấp đôi khoảng chờ mỗi lần, tối đa 5 s)'), default: false },
    { id: 'jitter', kind: 'toggle', label: L('Jitter (each interval drawn between 50% and 100%)', 'Jitter (mỗi khoảng chờ lấy ngẫu nhiên từ 50% tới 100%)'), default: false },
    { id: 'dedupe', kind: 'toggle', label: L('Request ID on every attempt, deduplicated by the ledger', 'Request ID trên mọi lần gửi, ledger khử trùng lặp'), help: L('The ledger stores applied IDs with their result and answers a repeat from that table instead of writing again.', 'Ledger lưu các ID đã áp dụng cùng kết quả và trả lời yêu cầu lặp từ bảng đó thay vì ghi lại.'), default: false },
  ],
  simulate(config) {
    return fleetTrace(runFleet(labPolicy(config)));
  },
  evaluate(trace, config) {
    const facts = trace.facts ?? {};
    const policy = labPolicy(config);
    const confirmed = Number(facts.confirmed);
    return [
      {
        id: 'confirmed',
        label: L('All 200 sales are confirmed within 10 s', 'Cả 200 giao dịch được xác nhận trong 10 s'),
        passed: confirmed === FLEET.kiosks,
        detail: confirmed === FLEET.kiosks
          ? say('The last confirmation arrived at {s} s.', 'Xác nhận cuối cùng tới lúc {s} s.', { s: seconds(Number(facts.lastConfirmed)) })
          : say('{n} kiosks gave up or ran out of time. With {attempts} attempts, backoff {backoff}, how long does a kiosk keep trying, and is that longer than the 400 ms outage plus the queue?', '{n} kiosk bỏ cuộc hoặc hết giờ. Với {attempts} lần thử, backoff {backoff}, một kiosk cố gắng trong bao lâu, và thế có dài hơn 400 ms gián đoạn cộng thời gian xếp hàng không?', { n: FLEET.kiosks - confirmed, attempts: policy.attempts, backoff: onOff(policy.backoff) }),
      },
      {
        id: 'exactly-once',
        label: L('No sale is written twice', 'Không giao dịch nào bị ghi hai lần'),
        passed: Number(facts.duplicateRows) === 0,
        detail: say('{sales} sales were written more than once ({rows} extra rows). A retry after a lost reply, or after an interval shorter than the queueing delay, applies the sale again unless the ledger recognises it.', '{sales} giao dịch bị ghi nhiều hơn một lần ({rows} dòng thừa). Một lần gửi lại sau khi mất phản hồi, hoặc sau một khoảng chờ ngắn hơn độ trễ xếp hàng, sẽ áp dụng giao dịch thêm lần nữa trừ khi ledger nhận ra nó.', { sales: Number(facts.duplicateSales), rows: Number(facts.duplicateRows) }),
      },
      {
        id: 'no-overflow',
        label: L('`UdpRcvbufErrors` stays at 0 on the ledger', '`UdpRcvbufErrors` trên ledger giữ ở 0'),
        passed: Number(facts.rcvbufErrors) === 0,
        detail: say('{n} datagrams were dropped at the socket; the queue peaked at {peak} of {buffer}. Kiosks that retry on the same schedule arrive together, and a full queue makes everyone retry again.', '{n} datagram bị bỏ tại socket; hàng đợi đạt đỉnh {peak} trên {buffer}. Các kiosk gửi lại theo cùng một lịch sẽ đến cùng lúc, và hàng đợi đầy lại khiến tất cả gửi lại lần nữa.', { n: Number(facts.rcvbufErrors), peak: Number(facts.peakQueue), buffer: FLEET.buffer }),
      },
    ];
  },
};
