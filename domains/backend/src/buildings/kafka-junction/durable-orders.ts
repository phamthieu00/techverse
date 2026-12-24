import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { join, say } from '../../text';
import { terminal } from './kafka';

/**
 * The checkout service publishes order events to partition `orders-0`
 * (replication factor 3: brokers 1, 2, 3; broker 1 leads). During the replay:
 *
 * - at 10 s broker 3 is shut down for a rolling restart and leaves the ISR;
 * - at 16 s the response to record 6 is lost on the network, so the producer
 *   retries a write the leader already has;
 * - at 20 s broker 1 loses power just after appending record 7, before
 *   broker 2 has fetched it;
 * - at 29 s the controller makes broker 2 leader (the only in-sync replica);
 * - at 75 s broker 3 is back, has caught up and rejoins the ISR.
 *
 * The learner chooses the producer's `acks`, the topic's
 * `min.insync.replicas` and `enable.idempotence`.
 *
 * Simplified: one partition; replication to in-sync followers is treated as
 * instant except in the crash case; the broker checks `min.insync.replicas`
 * before appending; `delivery.timeout.ms` is the default 120 s and retries are
 * unlimited (the default since Kafka 2.1). Unclean leader election stays off
 * (the default), so only an in-sync replica can become leader.
 */

export type Acks = '0' | '1' | 'all';

export interface ProducerSettings {
  acks: Acks;
  minIsr: 1 | 2 | 3;
  idempotence: boolean;
}

type Broker = 1 | 2 | 3;

const TOPIC_PARTITION = 'orders-0';
const CLIENT = 'checkout-orders';
const DELIVERY_TIMEOUT_S = 120;
const B3_DOWN = 10;
const B1_CRASH = 20.05;
const ELECTION = 29;
const B3_BACK = 75;
const END = 210;
const LOST_RESPONSE = 6;
const CRASH_RECORD = 7;

const CREATED = [0, 2, 4, 12, 14, 16, 20, 30, 35, 40, 80];
export const RECORDS = CREATED.map((at, index) => ({ n: index + 1, key: `ord-${1001 + index}`, at }));
type OrderRecord = (typeof RECORDS)[number];

/** Who leads and who is in sync at a moment. */
function cluster(at: number): { leader: Broker | undefined; isr: Broker[] } {
  if (at < B3_DOWN) return { leader: 1, isr: [1, 2, 3] };
  if (at < B1_CRASH) return { leader: 1, isr: [1, 2] };
  if (at < ELECTION) return { leader: undefined, isr: [] };
  if (at < B3_BACK) return { leader: 2, isr: [2] };
  return { leader: 2, isr: [2, 3] };
}
const CHANGES = [B3_DOWN, B1_CRASH, ELECTION, B3_BACK];
const nextChange = (at: number) => CHANGES.find((change) => change > at);

interface Append {
  record: OrderRecord;
  at: number;
  brokers: Broker[];
}

type ProducerEvent =
  | { kind: 'send'; at: number; record: OrderRecord; leader: Broker; retry: boolean }
  | { kind: 'append'; at: number; record: OrderRecord; leader: Broker; brokers: Broker[]; duplicate: boolean }
  | { kind: 'dedup'; at: number; record: OrderRecord; leader: Broker }
  | { kind: 'reject'; at: number; record: OrderRecord; leader: Broker; isr: number }
  | { kind: 'ack'; at: number; record: OrderRecord; leader: Broker; copies: number }
  | { kind: 'response-lost'; at: number; record: OrderRecord; leader: Broker }
  | { kind: 'no-response'; at: number; record: OrderRecord; leader: Broker }
  | { kind: 'expire'; at: number; record: OrderRecord }
  | { kind: 'cluster'; at: number; what: 'b3-down' | 'b1-crash' | 'election' | 'b3-back' };

export interface ProducerRun {
  settings: ProducerSettings;
  configError: boolean;
  events: ProducerEvent[];
  appends: Append[];
  acked: number;
  lost: number;
  singleCopy: number;
  expired: number;
  duplicates: number;
  producerLog: string[];
}

const memo = new Map<string, ProducerRun>();

export function runProducer(settings: ProducerSettings): ProducerRun {
  const memoKey = `${settings.acks}/${settings.minIsr}/${settings.idempotence}`;
  const cached = memo.get(memoKey);
  if (cached) return cached;

  const events: ProducerEvent[] = [
    { kind: 'cluster', at: B3_DOWN, what: 'b3-down' },
    { kind: 'cluster', at: B1_CRASH, what: 'b1-crash' },
    { kind: 'cluster', at: ELECTION, what: 'election' },
    { kind: 'cluster', at: B3_BACK, what: 'b3-back' },
  ];
  const appends: Append[] = [];
  const producerLog: string[] = [];
  let correlation = 4410;
  const ackedRecords: { record: OrderRecord; copies: number }[] = [];
  let expired = 0;
  const configError = settings.idempotence && settings.acks !== 'all';

  if (configError) {
    producerLog.push('org.apache.kafka.common.config.ConfigException: Must set acks to all in order to use the idempotent producer. Otherwise we cannot guarantee idempotence.');
    producerLog.push('\tat org.apache.kafka.clients.producer.ProducerConfig.postProcessAndValidateIdempotenceConfigs(ProducerConfig.java)');
    expired = RECORDS.length;
  } else {
    for (const record of RECORDS) {
      let at = record.at;
      let retry = false;
      let done = false;
      while (!done) {
        if (at > record.at + DELIVERY_TIMEOUT_S) {
          events.push({ kind: 'expire', at: record.at + DELIVERY_TIMEOUT_S, record });
          producerLog.push(`ERROR order ${record.key} not published: org.apache.kafka.common.errors.TimeoutException: Expiring 1 record(s) for ${TOPIC_PARTITION}:${DELIVERY_TIMEOUT_S * 1000} ms has passed since batch creation`);
          expired += 1;
          break;
        }
        const { leader, isr } = cluster(at);
        if (leader === undefined) {
          // Waiting records retry a few milliseconds apart once the cluster changes.
          at = (nextChange(at) ?? END) + record.n * 0.01;
          continue;
        }
        events.push({ kind: 'send', at, record, leader, retry });
        correlation += 1;
        if (settings.acks === 'all' && isr.length < settings.minIsr) {
          events.push({ kind: 'reject', at: at + 0.002, record, leader, isr: isr.length });
          producerLog.push(`WARN [Producer clientId=${CLIENT}] Got error produce response with correlation id ${correlation} on topic-partition ${TOPIC_PARTITION}, retrying (2147483646 attempts left). Error: NOT_ENOUGH_REPLICAS`);
          at = (nextChange(at) ?? END + DELIVERY_TIMEOUT_S) + record.n * 0.01;
          retry = true;
          continue;
        }
        const crash = record.n === CRASH_RECORD && leader === 1;
        const already = appends.some((append) => append.record.n === record.n && append.brokers.includes(leader));
        if (already && settings.idempotence) {
          events.push({ kind: 'dedup', at: at + 0.002, record, leader });
        } else {
          const brokers = crash ? [1 as Broker] : isr;
          appends.push({ record, at: at + 0.001, brokers });
          events.push({ kind: 'append', at: at + 0.001, record, leader, brokers, duplicate: already });
        }
        if (settings.acks === '0') {
          ackedRecords.push({ record, copies: 0 });
          done = true;
          continue;
        }
        if (crash && settings.acks === 'all') {
          // The leader dies before any follower has the record: no response, the producer retries elsewhere.
          events.push({ kind: 'no-response', at: B1_CRASH, record, leader });
          producerLog.push(`WARN [Producer clientId=${CLIENT}] Got error produce response with correlation id ${correlation} on topic-partition ${TOPIC_PARTITION}, retrying (2147483646 attempts left). Error: NETWORK_EXCEPTION. Error Message: Disconnected from node 1`);
          at = B1_CRASH;
          retry = true;
          continue;
        }
        if (record.n === LOST_RESPONSE && !retry) {
          events.push({ kind: 'response-lost', at: at + 0.003, record, leader });
          producerLog.push(`WARN [Producer clientId=${CLIENT}] Got error produce response with correlation id ${correlation} on topic-partition ${TOPIC_PARTITION}, retrying (2147483646 attempts left). Error: NETWORK_EXCEPTION. Error Message: Disconnected from node ${leader}`);
          at += 0.1;
          retry = true;
          continue;
        }
        const copies = settings.acks === '1' ? 1 : isr.length;
        events.push({ kind: 'ack', at: at + 0.003, record, leader, copies });
        ackedRecords.push({ record, copies });
        done = true;
      }
    }
  }

  const finalLog = logOf(appends, 2, END);
  const lost = ackedRecords.filter(({ record }) => !finalLog.some((entry) => entry.n === record.n)).length;
  const run: ProducerRun = {
    settings,
    configError,
    events: events.sort((a, b) => a.at - b.at),
    appends,
    acked: ackedRecords.length,
    lost,
    singleCopy: ackedRecords.filter(({ copies }) => copies < 2).length,
    expired,
    duplicates: finalLog.length - new Set(finalLog.map((entry) => entry.n)).size,
    producerLog,
  };
  memo.set(memoKey, run);
  return run;
}

/** A broker's log at a moment. Broker 3 copies the leader's log when it comes back. */
function logOf(appends: Append[], broker: Broker, at: number): OrderRecord[] {
  if (broker === 1 && at >= B1_CRASH) return [];
  return appends
    .filter((append) => append.at <= at && (append.brokers.includes(broker) || (broker === 3 && at >= B3_BACK && append.brokers.includes(2))))
    .sort((a, b) => a.at - b.at)
    .map((append) => append.record);
}

// --- Trace ---------------------------------------------------------------------------------

const BROKERS: Broker[] = [1, 2, 3];
const NODES: TraceNode[] = [
  { id: 'checkout', kind: 'service', label: L('Checkout service', 'Dịch vụ checkout'), caption: `client.id=${CLIENT}`, position: { x: 0, y: 120 } },
  ...BROKERS.map((b): TraceNode => ({ id: `b${b}`, kind: 'queue', label: same(`kafka-${b}`), caption: `broker.id=${b} · ${TOPIC_PARTITION}`, position: { x: 320, y: (b - 1) * 120 } })),
];
const LINKS: TraceLink[] = [
  ...BROKERS.map((b): TraceLink => ({ id: `checkout-b${b}`, a: 'checkout', b: `b${b}`, label: 'Produce', logical: true })),
  { id: 'b1-b2', a: 'b1', b: 'b2', label: 'Fetch', logical: true },
  { id: 'b1-b3', a: 'b1', b: 'b3', label: 'Fetch', logical: true },
  { id: 'b2-b3', a: 'b2', b: 'b3', label: 'Fetch', logical: true },
];

function partitionPanel(run: ProducerRun, at: number): StatePanel {
  const { leader, isr } = cluster(at);
  const show = (b: Broker): Label => {
    if (b === 1 && at >= B1_CRASH) return L('(down: power loss)', '(ngừng: mất điện)');
    if (b === 3 && at >= B3_DOWN && at < B3_BACK) return say('(restarting) {log}', '(đang khởi động lại) {log}', { log: logOf(run.appends, 3, at).map((r) => `r${r.n}`).join(' ') });
    const entries = logOf(run.appends, b, at);
    return entries.length === 0 ? L('(empty)', '(trống)') : entries.map((r) => `r${r.n}`).join(' ');
  };
  return {
    id: 'partition',
    title: say('{tp}: replicas 1,2,3', '{tp}: replica 1,2,3', { tp: TOPIC_PARTITION }),
    rows: [
      { label: 'Leader', value: leader === undefined ? L('none (election in progress)', 'chưa có (đang bầu leader)') : String(leader), changed: leader !== 1 },
      { label: 'Isr', value: isr.length === 0 ? L('(none)', '(không có)') : isr.join(','), changed: isr.length < 3 },
      { label: 'min.insync.replicas', value: String(run.settings.minIsr) },
      ...BROKERS.map((b) => ({ label: say('kafka-{b} log', 'log của kafka-{b}', { b }), value: show(b) })),
    ],
  };
}

const CLUSTER_TEXT: Record<'b3-down' | 'b1-crash' | 'election' | 'b3-back', { node: string; title: LocalizedText; detail: LocalizedText }> = {
  'b3-down': {
    node: 'b3',
    title: L('kafka-3 shuts down for a rolling restart', 'kafka-3 tắt để rolling restart'),
    detail: L('A controlled shutdown: kafka-3 leaves the ISR, which is now `1,2`. With replication factor 3, one broker away is routine.', 'Một lần tắt có kiểm soát: kafka-3 rời ISR, giờ ISR là `1,2`. Với replication factor 3, vắng một broker là chuyện thường ngày.'),
  },
  'b1-crash': {
    node: 'b1',
    title: L('kafka-1 loses power', 'kafka-1 mất điện'),
    detail: L('The leader dies without warning. Anything it appended that kafka-2 had not fetched yet exists nowhere else. Kafka does not `fsync` each write by default: it relies on replicas for durability.', 'Leader chết không báo trước. Thứ gì nó đã append mà kafka-2 chưa fetch thì không tồn tại ở đâu khác. Mặc định Kafka không `fsync` từng lượt ghi: nó dựa vào các replica để bảo đảm độ bền.'),
  },
  election: {
    node: 'b2',
    title: L('kafka-2 is elected leader', 'kafka-2 được bầu làm leader'),
    detail: L('The controller picks an in-sync replica. The ISR is now `2` alone: kafka-1 is down and kafka-3 is still restarting. When kafka-1 comes back it truncates its log to match the new leader, so whatever only it had is gone for good.', 'Controller chọn một replica đang đồng bộ. ISR giờ chỉ còn `2`: kafka-1 đã chết và kafka-3 vẫn đang khởi động lại. Khi kafka-1 quay lại, nó sẽ cắt log cho khớp với leader mới, nên thứ gì chỉ mình nó có sẽ mất vĩnh viễn.'),
  },
  'b3-back': {
    node: 'b3',
    title: L('kafka-3 catches up and rejoins the ISR', 'kafka-3 bắt kịp và vào lại ISR'),
    detail: L('kafka-3 fetched everything it missed from kafka-2. The ISR is `2,3`.', 'kafka-3 đã fetch mọi thứ nó bỏ lỡ từ kafka-2. ISR là `2,3`.'),
  },
};

function clock(at: number): string {
  const ms = Math.round(at * 1000);
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(s / 60))}:${two(s % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

/** The offset a record got in a broker's log: its last copy, if it was written twice. */
function offsetOf(appends: Append[], broker: Broker, at: number, n: number): number {
  const entries = logOf(appends, broker, at);
  for (let i = entries.length - 1; i >= 0; i -= 1) if (entries[i]?.n === n) return i;
  return -1;
}

export function producerVerdict(run: ProducerRun) {
  const loss = run.lost === 0;
  const copies = run.singleCopy === 0;
  const writable = run.expired === 0;
  const dups = run.duplicates === 0;
  const ok = loss && copies && writable && dups;
  return { ok, code: run.configError ? 'config-error' : !loss ? 'acked-loss' : !writable ? 'unavailable' : !copies ? 'single-copy' : !dups ? 'duplicates' : 'durable' };
}

export function producerTrace(run: ProducerRun, id: string): Trace {
  const t = traceBuilder({ id, title: L('Order events through a broker failure', 'Sự kiện đơn hàng qua một sự cố broker'), nodes: NODES, links: LINKS, lanes: ['checkout', 'b1', 'b2', 'b3'] });
  const wait = (at: number) => Math.max(0, Math.round(at * 1000) - t.now);
  const { acks, minIsr, idempotence } = run.settings;

  t.phase(L('Setup', 'Thiết lập'));
  t.local('checkout', {
    title: same(`acks=${acks} · min.insync.replicas=${minIsr} · enable.idempotence=${idempotence}`),
    detail: join(
      say('Eleven order events go to `{tp}`, replication factor 3, kafka-1 leading. `delivery.timeout.ms` is 120,000 and retries are unlimited.', 'Mười một sự kiện đơn hàng đi vào `{tp}`, replication factor 3, kafka-1 làm leader. `delivery.timeout.ms` là 120.000 và retry không giới hạn.', { tp: TOPIC_PARTITION }),
      acks !== 'all' ? L('`min.insync.replicas` only applies to `acks=all`; with this `acks` the broker ignores it.', '`min.insync.replicas` chỉ áp dụng cho `acks=all`; với `acks` này broker bỏ qua nó.') : undefined,
    ),
    state: [partitionPanel(run, 0)],
  });

  if (run.configError) {
    t.local('checkout', {
      status: 'error',
      title: same('ConfigException'),
      detail: L('The producer refuses to start: `Must set acks to all in order to use the idempotent producer. Otherwise we cannot guarantee idempotence.` The broker can only deduplicate retries it acknowledged through the ISR. No order is published.', 'Producer từ chối khởi động: `Must set acks to all in order to use the idempotent producer. Otherwise we cannot guarantee idempotence.` Broker chỉ khử trùng được những lần retry mà nó đã xác nhận qua ISR. Không đơn hàng nào được publish.'),
    });
  }

  let lastPhase = -1;
  for (const event of run.events) {
    const section = event.at < B3_DOWN ? 0 : event.at < B1_CRASH ? 1 : event.at < B3_BACK ? 2 : 3;
    if (section !== lastPhase) {
      t.phase([L('All three in sync', 'Cả ba đồng bộ'), L('kafka-3 restarting', 'kafka-3 đang khởi động lại'), L('Leader failure', 'Leader gặp sự cố'), L('Recovery', 'Phục hồi')][section]);
      lastPhase = section;
    }
    if (event.kind === 'cluster') {
      if (run.configError) continue;
      const text = CLUSTER_TEXT[event.what];
      t.local(text.node, { wait: wait(event.at), status: event.what === 'b1-crash' ? 'error' : 'info', title: text.title, detail: text.detail, state: [partitionPanel(run, event.at + 0.001)] });
      continue;
    }
    if (event.kind === 'expire') {
      t.local('checkout', {
        wait: wait(event.at),
        status: 'error',
        title: same('TimeoutException: Expiring 1 record(s)'),
        detail: say('`{key}` has been retried for 120 s without the ISR ever reaching {min} brokers. The send callback gets the exception and the order event is not published.', '`{key}` đã được retry suốt 120 giây mà ISR chưa lần nào đủ {min} broker. Callback của send nhận exception và sự kiện đơn hàng không được publish.', { key: event.record.key, min: minIsr }),
      });
      continue;
    }
    const leader = `b${event.leader}`;
    const { record } = event;
    switch (event.kind) {
      case 'send':
        t.hop('checkout', leader, {
          wait: wait(event.at),
          duration: 1,
          title: same(`${event.retry ? 'retry ' : ''}ProduceRequest r${record.n} key=${record.key}`),
          detail: say('At {clock} the producer sends record {n} to the partition leader, kafka-{leader}, with `acks={acks}`.', 'Lúc {clock} producer gửi record {n} tới leader của partition, kafka-{leader}, với `acks={acks}`.', { clock: clock(event.at), n: record.n, leader: event.leader, acks }),
        });
        break;
      case 'append':
        t.local(leader, {
          wait: wait(event.at),
          status: event.duplicate ? 'error' : 'info',
          title: say('append r{n}{dup}', 'append r{n}{dup}', { n: record.n, dup: event.duplicate ? L(' (again)', ' (lần nữa)') : '' }),
          detail: event.duplicate
            ? say('The leader already has r{n}, but without the idempotent producer it cannot tell a retry from a new record. A second copy goes into the log: every consumer will see `{key}` twice.', 'Leader đã có r{n}, nhưng không có idempotent producer thì nó không phân biệt được lần retry với một record mới. Bản thứ hai đi vào log: mọi consumer sẽ thấy `{key}` hai lần.', { n: record.n, key: record.key })
            : event.brokers.length === 1 && event.leader === 1 && event.at < B1_CRASH && cluster(event.at).isr.length > 1
              ? say('kafka-1 writes r{n} to its log. kafka-2 has not fetched it yet.', 'kafka-1 ghi r{n} vào log của nó. kafka-2 chưa kịp fetch.', { n: record.n })
              : say('The record is written on kafka-{brokers} (the ISR).', 'Record được ghi trên kafka-{brokers} (ISR).', { brokers: event.brokers.join(', kafka-') }),
          state: [partitionPanel(run, event.at)],
        });
        break;
      case 'dedup':
        t.local(leader, {
          wait: wait(event.at),
          status: 'success',
          title: L('duplicate sequence: not appended', 'trùng sequence: không append'),
          detail: say('The idempotent producer tags each batch with a producer id and sequence number. kafka-{leader} has already appended this sequence for r{n}, so it acknowledges the retry without writing it again: the log keeps one copy.', 'Idempotent producer gắn cho mỗi batch một producer id và một số sequence. kafka-{leader} đã append sequence này cho r{n} rồi, nên nó xác nhận lần retry mà không ghi lại: log chỉ giữ một bản.', { leader: event.leader, n: record.n }),
        });
        break;
      case 'reject':
        t.hop(leader, 'checkout', {
          wait: wait(event.at),
          duration: 1,
          status: 'error',
          title: same('NOT_ENOUGH_REPLICAS'),
          detail: say('The ISR has {isr} broker(s) and the topic requires {min}: `Messages are rejected since there are fewer in-sync replicas than required.` Nothing is appended. The error is retriable, so the producer keeps retrying until the ISR grows or `delivery.timeout.ms` runs out.', 'ISR có {isr} broker và topic yêu cầu {min}: `Messages are rejected since there are fewer in-sync replicas than required.` Không gì được append. Lỗi này retry được, nên producer tiếp tục retry cho tới khi ISR đủ lớn hoặc hết `delivery.timeout.ms`.', { isr: event.isr, min: minIsr }),
        });
        break;
      case 'response-lost':
        t.hop(leader, 'checkout', {
          wait: wait(event.at),
          duration: 1,
          status: 'dropped',
          title: same(`ack r${record.n} (lost)`),
          detail: L('The write succeeded, but the connection drops before the response arrives. The producer sees `NETWORK_EXCEPTION` and, as it should, retries.', 'Lượt ghi đã thành công, nhưng kết nối rớt trước khi phản hồi tới nơi. Producer thấy `NETWORK_EXCEPTION` và, đúng như cần làm, retry.'),
        });
        break;
      case 'no-response':
        t.local('checkout', {
          wait: wait(event.at),
          status: 'info',
          title: same('NETWORK_EXCEPTION: Disconnected from node 1'),
          detail: say('With `acks=all` kafka-1 was waiting for kafka-2 before answering, so r{n} was never acknowledged. The producer retries once a new leader is known.', 'Với `acks=all`, kafka-1 đang chờ kafka-2 trước khi trả lời, nên r{n} chưa bao giờ được xác nhận. Producer sẽ retry ngay khi biết leader mới.', { n: record.n }),
        });
        break;
      case 'ack': {
        const risky = event.copies < 2;
        t.hop(leader, 'checkout', {
          wait: wait(event.at),
          duration: 1,
          status: risky ? 'delivered' : 'success',
          title: same(`ack r${record.n} offset=${offsetOf(run.appends, event.leader, event.at, record.n)}`),
          detail:
            acks === '1'
              ? L('With `acks=1` the leader answers as soon as it has written the record itself, before any follower has it.', 'Với `acks=1`, leader trả lời ngay khi chính nó đã ghi record, trước khi bất kỳ follower nào có nó.')
              : say('With `acks=all` the leader answers once every broker in the ISR has the record: {copies} cop{plural}.', 'Với `acks=all`, leader trả lời khi mọi broker trong ISR đã có record: {copies} bản.', { copies: event.copies, plural: event.copies === 1 ? 'y' : 'ies' }),
        });
        if (record.n === CRASH_RECORD && acks === '1') {
          t.annotate({ status: 'error' });
        }
        break;
      }
    }
    if (acks === '0' && event.kind === 'append') {
      t.local('checkout', { duration: 1, title: say('r{n} counted as sent', 'r{n} được tính là đã gửi', { n: record.n }), detail: L('With `acks=0` the producer does not wait for any answer. The callback reports success with offset -1 as soon as the request is written to the socket.', 'Với `acks=0`, producer không chờ bất kỳ câu trả lời nào. Callback báo thành công với offset -1 ngay khi request được ghi vào socket.') });
    }
  }

  const verdict = producerVerdict(run);
  const summary = run.configError
    ? L('The producer never started, so no order was published.', 'Producer chưa bao giờ khởi động, nên không đơn hàng nào được publish.')
    : say(
        '{acked} of {all} orders reported as published; {lost} of them are missing from the log afterwards. {single} were acknowledged while only one broker (or none) had them. {expired} failed with TimeoutException. {dups} duplicate(s) in the log.',
        '{acked} trên {all} đơn hàng được báo là đã publish; {lost} trong số đó không còn trong log sau sự cố. {single} được xác nhận khi chỉ một broker (hoặc không broker nào) có chúng. {expired} thất bại với TimeoutException. {dups} bản trùng trong log.',
        { acked: run.acked, all: RECORDS.length, lost: run.lost, single: run.singleCopy, expired: run.expired, dups: run.duplicates },
      );
  t.phase(L('Result', 'Kết quả'));
  t.local('b2', {
    wait: wait(END),
    status: verdict.ok ? 'success' : 'error',
    title: L('The log after the incident', 'Log sau sự cố'),
    detail: summary,
    state: [
      partitionPanel(run, END),
      terminal('producer-log', 'checkout', L('Producer log', 'Log của producer'), "kubectl logs deploy/checkout | grep -E 'WARN|ERROR'", run.producerLog),
    ],
  });
  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    { acked: run.acked, lost: run.lost, singleCopy: run.singleCopy, expired: run.expired, duplicates: run.duplicates, configError: run.configError },
  );
}

// --- Lab -----------------------------------------------------------------------------------

const ACKS: Acks[] = ['0', '1', 'all'];

function readConfig(config: LabConfig): ProducerSettings {
  const minIsr = Number(config.minIsr);
  return {
    acks: ACKS.find((value) => value === config.acks) ?? '1',
    minIsr: minIsr === 2 ? 2 : minIsr === 3 ? 3 : 1,
    idempotence: config.idempotence === true,
  };
}

export const durableOrdersLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Survive a rolling restart plus a leader power loss without losing an acknowledged order, without ever acknowledging an order held by a single broker, without rejecting orders for good, and without duplicates.',
    'Vượt qua một lần rolling restart cộng một lần leader mất điện mà không mất đơn hàng nào đã được xác nhận, không bao giờ xác nhận một đơn chỉ nằm trên một broker, không từ chối hẳn đơn nào, và không có bản trùng.',
  ),
  brief: L(
    'The checkout service publishes order events to `orders` (replication factor 3). Its producer config was copied from a 2019 service and sets `acks=1` and `enable.idempotence=false` explicitly, overriding the safer defaults of Kafka 3.0+. The replay: kafka-3 is restarted at 00:10; at 00:16 a response is lost and the producer retries; at 00:20 the leader, kafka-1, loses power right after appending a record kafka-2 had not fetched; kafka-2 takes over at 00:29; kafka-3 is back in sync at 01:15. Choose the producer’s `acks`, the topic’s `min.insync.replicas` and whether the producer is idempotent.',
    'Dịch vụ checkout publish sự kiện đơn hàng vào `orders` (replication factor 3). Cấu hình producer của nó được chép từ một dịch vụ năm 2019 và đặt tường minh `acks=1` cùng `enable.idempotence=false`, đè lên các giá trị mặc định an toàn hơn của Kafka 3.0+. Kịch bản phát lại: kafka-3 được khởi động lại lúc 00:10; lúc 00:16 một phản hồi bị mất và producer retry; lúc 00:20 leader kafka-1 mất điện ngay sau khi append một record mà kafka-2 chưa fetch; kafka-2 tiếp quản lúc 00:29; kafka-3 đồng bộ trở lại lúc 01:15. Hãy chọn `acks` của producer, `min.insync.replicas` của topic và việc producer có idempotent hay không.',
  ),
  params: [
    {
      id: 'acks',
      kind: 'select',
      label: L('Producer `acks`', '`acks` của producer'),
      options: [
        { value: '0', label: L('`acks=0`: fire and forget', '`acks=0`: gửi rồi quên') },
        { value: '1', label: L('`acks=1`: the leader has written it', '`acks=1`: leader đã ghi') },
        { value: 'all', label: L('`acks=all`: every in-sync replica has it', '`acks=all`: mọi replica đang đồng bộ đều đã có') },
      ],
      default: '1',
    },
    {
      id: 'minIsr',
      kind: 'select',
      label: L('Topic `min.insync.replicas`', '`min.insync.replicas` của topic'),
      options: [
        { value: '1', label: L('1 (the broker default)', '1 (mặc định của broker)') },
        { value: '2', label: same('2') },
        { value: '3', label: L('3 (equal to the replication factor)', '3 (bằng replication factor)') },
      ],
      default: '1',
    },
    {
      id: 'idempotence',
      kind: 'toggle',
      label: L('`enable.idempotence=true`', '`enable.idempotence=true`'),
      help: L('The broker deduplicates retries by producer id and sequence number.', 'Broker khử trùng các lần retry theo producer id và số sequence.'),
      default: false,
    },
  ],
  simulate(config) {
    return producerTrace(runProducer(readConfig(config)), 'backend-kafka-durable-orders');
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const lost = Number(facts.lost ?? 0);
    const single = Number(facts.singleCopy ?? 0);
    const expired = Number(facts.expired ?? 0);
    const dups = Number(facts.duplicates ?? 0);
    return [
      { id: 'no-loss', label: L('No order the producer reported as published is missing afterwards', 'Không đơn hàng nào producer đã báo là publish bị thiếu sau sự cố'), passed: lost === 0, detail: say('{n} lost', '{n} bị mất', { n: lost }) },
      { id: 'two-copies', label: L('Every acknowledged order was on at least 2 brokers when it was acknowledged', 'Mọi đơn đã xác nhận đều nằm trên ít nhất 2 broker tại thời điểm xác nhận'), passed: single === 0, detail: say('{n} acknowledged with one copy or none', '{n} được xác nhận khi chỉ có một bản hoặc không bản nào', { n: single }) },
      { id: 'writable', label: L('Every order is published within `delivery.timeout.ms`', 'Mọi đơn hàng đều được publish trong `delivery.timeout.ms`'), passed: expired === 0, detail: say('{n} failed', '{n} thất bại', { n: expired }) },
      { id: 'no-duplicates', label: L('No order appears twice in the log', 'Không đơn hàng nào xuất hiện hai lần trong log'), passed: dups === 0, detail: say('{n} duplicate(s)', '{n} bản trùng', { n: dups }) },
    ];
  },
};
