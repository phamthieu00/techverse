import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, join, say } from '../../text';
import { describeGroup, describeState, logClock, terminal, uuidFrom } from './kafka';

/**
 * The `ledger-writer` group reads `payments` (6 partitions) and writes each
 * event to the ledger. Its handler retries any exception every 5 s, forever.
 * At 14:00 the checkout-v2 canary starts sending a few events whose `amount`
 * is a string, which the consumer can never deserialize.
 *
 * The model steps one second at a time through the hour that follows:
 * members poll, process, get stuck on a poison record, exceed
 * `max.poll.interval.ms` and leave, get restarted by their liveness probe and
 * rejoin. Rebalances are eager (the `RangeAssignor` is first in the default
 * `partition.assignment.strategy`): nobody processes while one is in
 * progress, and it cannot complete while a member that is still in the group
 * fails to rejoin, which a member stuck in its handler never does.
 *
 * Simplified: each member processes up to 150 records a second; a rebalance
 * takes 5 s once every remaining member has rejoined; offsets are committed
 * after every poll, so redelivery after a rebalance is ignored; partitions
 * receive 4 records a second each.
 */

export type StormFix = 'session-timeout' | 'poll-interval' | 'scale-out' | 'skip-offset' | 'dlt';

const GROUP = 'ledger-writer';
const TOPIC = 'payments';
const PARTITIONS = 6;
const RATE = 4;
const CAPACITY = 150;
export const HOUR = 3_600;
const REBALANCE_S = 5;
const RESTART_S = 45;
const LIVENESS_S = 600;
const RETRY_BACKOFF_S = 5;
/** Three attempts with 200, 400 and 800 ms backoff, then a produce to the DLT. */
const DLT_COST_S = 2;
export const LAG_LIMIT = 1_000;
const BASE_OFFSETS = [1_881_402, 1_879_930, 1_883_511, 1_882_040, 1_880_877, 1_881_765];
const FIRST_GENERATION = 4_211;
const COORDINATOR = 'kafka-2:9092 (2)';

interface Poison {
  partition: number;
  offset: number;
  event: string;
  order: string;
}
export const POISON: Poison[] = [
  { partition: 3, offset: (BASE_OFFSETS[3] ?? 0) + 7, event: 'evt-7731', order: 'ord-90417' },
  { partition: 1, offset: (BASE_OFFSETS[1] ?? 0) + 6_000, event: 'evt-9046', order: 'ord-91552' },
];
const arrival = (poison: Poison) => (poison.offset - (BASE_OFFSETS[poison.partition] ?? 0)) / RATE;
const logEnd = (partition: number, t: number) => (BASE_OFFSETS[partition] ?? 0) + Math.floor(RATE * t);

interface Variant {
  maxPollS: number;
  sessionS: number;
  pods: number;
  dlt: boolean;
  skipFirst: boolean;
}

const BASE: Variant = { maxPollS: 300, sessionS: 45, pods: 3, dlt: false, skipFirst: false };

function variantFor(fix?: StormFix): Variant {
  switch (fix) {
    case 'session-timeout':
      return { ...BASE, sessionS: 120 };
    case 'poll-interval':
      return { ...BASE, maxPollS: 3_600 };
    case 'scale-out':
      return { ...BASE, pods: 6 };
    case 'skip-offset':
      return { ...BASE, skipFirst: true };
    case 'dlt':
      return { ...BASE, dlt: true };
    default:
      return BASE;
  }
}

interface Member {
  id: string;
  short: string;
  pod: number;
  seq: number;
  inGroup: boolean;
  stuck: boolean;
  lastPoll: number;
  stuckAt: number;
  stuckOn?: Poison;
  expireAt?: number;
}

interface Pod {
  name: string;
  member?: Member;
  restartAt?: number;
  restarts: number;
  lastRestart?: number;
}

export type StormEvent =
  | { kind: 'poison'; at: number; poison: Poison }
  | { kind: 'stuck'; at: number; member: Member; poison: Poison }
  | { kind: 'dlt'; at: number; member: Member; poison: Poison }
  | { kind: 'skipped'; at: number; member: Member; poison: Poison }
  | { kind: 'poll-timeout'; at: number; member: Member; retries: number }
  | { kind: 'restart'; at: number; member: Member; pod: Pod; inGroup: boolean }
  | { kind: 'session-expired'; at: number; member: Member }
  | { kind: 'join'; at: number; member: Member }
  | { kind: 'rebalance'; at: number; generation: number; reason: string }
  | { kind: 'stable'; at: number; generation: number; members: { member: Member; partitions: number[] }[] };

export interface StormRun {
  variant: Variant;
  events: StormEvent[];
  pods: Pod[];
  committed: number[];
  pollTimeouts: number;
  rebalances: number;
  maxLag: number;
  maxLagPartition: number;
  stalledPartitionSeconds: number;
  deadLettered: number;
  dropped: number;
  endState: 'Stable' | 'PreparingRebalance' | 'Empty';
  generation: number;
  assignment: Map<string, number[]>;
  members: Member[];
}

const POD_SUFFIX = ['4xkzp', 'h7q2m', 'tn9wd', 'b3rcl', 'm8vfj', 'zq61s'];

function range(members: Member[]): Map<string, number[]> {
  const sorted = [...members].sort((a, b) => a.seq - b.seq);
  const out = new Map<string, number[]>();
  if (sorted.length === 0) return out;
  const each = Math.floor(PARTITIONS / sorted.length);
  const extra = PARTITIONS % sorted.length;
  let next = 0;
  sorted.forEach((member, index) => {
    const count = each + (index < extra ? 1 : 0);
    out.set(member.id, Array.from({ length: count }, (_, i) => next + i));
    next += count;
  });
  return out;
}

const memo = new Map<string, StormRun>();

export function runStorm(fix?: StormFix): StormRun {
  const key = fix ?? 'none';
  const cached = memo.get(key);
  if (cached) return cached;
  const variant = variantFor(fix);

  let seq = 0;
  const allMembers: Member[] = [];
  const newMember = (pod: number, at: number): Member => {
    const s = seq;
    seq += 1;
    const short = `${GROUP}-${pod}`;
    const member: Member = { id: `${short}-${uuidFrom(1_000 + s)}`, short, pod, seq: s, inGroup: true, stuck: false, lastPoll: at, stuckAt: -1 };
    allMembers.push(member);
    return member;
  };
  const pods: Pod[] = Array.from({ length: variant.pods }, (_, i) => ({ name: `${GROUP}-6d8f9c7b54-${POD_SUFFIX[i] ?? `p${i}`}`, restarts: 0 }));
  pods.forEach((pod, i) => {
    pod.member = newMember(i, 0);
  });

  const events: StormEvent[] = [];
  const committed = [...BASE_OFFSETS];
  const handled = new Set<string>();
  const skipped = new Set<string>(variant.skipFirst && POISON[0] ? [POISON[0].event] : []);
  let generation = FIRST_GENERATION;
  let rebalancing = false;
  let rebalanceStart = 0;
  let assignment = range(pods.flatMap((pod) => (pod.member ? [pod.member] : [])));
  let pollTimeouts = 0;
  let rebalances = 0;
  let maxLag = 0;
  let maxLagPartition = 0;
  let stalled = 0;
  let deadLettered = 0;
  let dropped = 0;
  const inGroup = () => allMembers.filter((member) => member.inGroup);

  for (const poison of POISON) events.push({ kind: 'poison', at: arrival(poison), poison });

  const request = (at: number, reason: string) => {
    if (rebalancing) return;
    rebalancing = true;
    rebalanceStart = at;
    events.push({ kind: 'rebalance', at, generation, reason });
  };

  for (let t = 1; t <= HOUR; t += 1) {
    // Restarted containers come back and join as new members.
    for (const [index, pod] of pods.entries()) {
      if (pod.restartAt === t) {
        pod.restartAt = undefined;
        const member = newMember(index, t);
        pod.member = member;
        events.push({ kind: 'join', at: t, member });
        request(t, `Adding new member ${member.id} with group instance id None; client reason: need to re-join with the given member-id: ${member.id}`);
      }
    }
    // A member whose process died without a LeaveGroup is removed after session.timeout.ms.
    for (const member of allMembers) {
      if (member.inGroup && member.expireAt === t) {
        member.inGroup = false;
        events.push({ kind: 'session-expired', at: t, member });
        request(t, `removing member ${member.id} on heartbeat expiration`);
      }
    }
    // The liveness probe restarts a container whose poll loop has been silent for too long.
    for (const pod of pods) {
      const member = pod.member;
      if (!member || !member.stuck || t - member.lastPoll < LIVENESS_S) continue;
      events.push({ kind: 'restart', at: t, member, pod, inGroup: member.inGroup });
      if (member.inGroup) member.expireAt = t + variant.sessionS;
      pod.member = undefined;
      pod.restartAt = t + RESTART_S;
      pod.restarts += 1;
      pod.lastRestart = t;
    }
    // The client leaves on its own once poll() has not been called for max.poll.interval.ms.
    for (const member of inGroup()) {
      if (!member.stuck || member.expireAt !== undefined || t - member.lastPoll < variant.maxPollS) continue;
      member.inGroup = false;
      pollTimeouts += 1;
      events.push({ kind: 'poll-timeout', at: t, member, retries: Math.floor((t - member.stuckAt) / RETRY_BACKOFF_S) });
      request(t, `Removing member ${member.id} on LeaveGroup; client reason: consumer poll timeout has expired.`);
    }
    // A rebalance completes once every member still in the group has rejoined.
    if (rebalancing && t - rebalanceStart >= REBALANCE_S && !inGroup().some((member) => member.stuck)) {
      rebalancing = false;
      generation += 1;
      rebalances += 1;
      assignment = range(inGroup());
      events.push({ kind: 'stable', at: t, generation, members: inGroup().map((member) => ({ member, partitions: assignment.get(member.id) ?? [] })) });
    }
    // Processing.
    if (!rebalancing) {
      for (const member of inGroup()) {
        if (member.stuck) continue;
        member.lastPoll = t;
        let budget = CAPACITY;
        for (const partition of assignment.get(member.id) ?? []) {
          while (budget > 0 && !member.stuck) {
            const end = logEnd(partition, t);
            const current = committed[partition] ?? 0;
            if (current >= end) break;
            const poison = POISON.find((p) => p.partition === partition && p.offset >= current && p.offset < end && !handled.has(p.event));
            const limit = poison ? poison.offset : end;
            const n = Math.min(budget, limit - current);
            committed[partition] = current + n;
            budget -= n;
            if (!poison || committed[partition] !== poison.offset || budget <= 0) {
              if (!poison) break;
              continue;
            }
            if (skipped.has(poison.event)) {
              handled.add(poison.event);
              committed[partition] = poison.offset + 1;
              dropped += 1;
              events.push({ kind: 'skipped', at: t, member, poison });
            } else if (variant.dlt) {
              handled.add(poison.event);
              committed[partition] = poison.offset + 1;
              budget -= DLT_COST_S * CAPACITY;
              deadLettered += 1;
              events.push({ kind: 'dlt', at: t, member, poison });
            } else {
              member.stuck = true;
              member.stuckAt = t;
              member.stuckOn = poison;
              events.push({ kind: 'stuck', at: t, member, poison });
            }
          }
          if (member.stuck) break;
        }
      }
    } else {
      // Members that are not stuck keep calling poll() to rejoin.
      for (const member of inGroup()) if (!member.stuck) member.lastPoll = t;
    }
    for (let p = 0; p < PARTITIONS; p += 1) {
      const lag = logEnd(p, t) - (committed[p] ?? 0);
      if (lag > maxLag) {
        maxLag = lag;
        maxLagPartition = p;
      }
      if (lag > 2 * RATE) stalled += 1;
    }
  }

  const members = inGroup();
  const run: StormRun = {
    variant,
    events: events.sort((a, b) => a.at - b.at),
    pods,
    committed,
    pollTimeouts,
    rebalances,
    maxLag,
    maxLagPartition,
    stalledPartitionSeconds: stalled,
    deadLettered,
    dropped,
    endState: rebalancing ? 'PreparingRebalance' : members.length === 0 ? 'Empty' : 'Stable',
    generation,
    assignment,
    members,
  };
  memo.set(key, run);
  return run;
}

export function stormVerdict(run: StormRun) {
  const ok = run.pollTimeouts === 0 && run.maxLag < LAG_LIMIT && run.dropped === 0;
  return { ok, code: ok ? 'draining' : run.dropped > 0 && run.maxLag < LAG_LIMIT ? 'dropped' : run.pollTimeouts > 0 ? 'rebalance-storm' : 'stalled' };
}

// --- Diagnostics (always the system as it is now) ------------------------------------------

const stamp = (seconds: number) => `2026-12-23 ${logClock(seconds)}`;
const host = (pod: number) => `/10.0.3.${21 + pod}`;

function partitionRows(run: StormRun) {
  return Array.from({ length: PARTITIONS }, (_, partition) => {
    const owner = run.endState === 'Stable' ? run.members.find((member) => (run.assignment.get(member.id) ?? []).includes(partition)) : undefined;
    return {
      topic: TOPIC,
      partition,
      current: run.committed[partition],
      logEnd: logEnd(partition, HOUR),
      ...(owner ? { consumerId: owner.id, host: host(owner.pod), clientId: owner.short } : {}),
    };
  });
}

function describeOutput(run: StormRun): string {
  return [`$ kafka-consumer-groups --bootstrap-server kafka-1:9092 --describe --group ${GROUP}`, ...describeGroup(GROUP, partitionRows(run), run.endState)].join('\n');
}

function stateOutput(run: StormRun): string {
  const stable = run.events.filter((event): event is Extract<StormEvent, { kind: 'stable' }> => event.kind === 'stable');
  const lines = [`$ kafka-consumer-groups --bootstrap-server kafka-1:9092 --describe --group ${GROUP} --state`, ...describeState(GROUP, COORDINATOR, run.endState === 'Stable' ? 'range' : '', run.endState, run.members.length)];
  lines.push(`$ grep -c 'Stabilized group ${GROUP} generation' /var/log/kafka/server.log`);
  lines.push(String(stable.length));
  return lines.join('\n');
}

function coordinatorLog(run: StormRun): string {
  const lines = run.events.flatMap((event) => {
    if (event.kind === 'rebalance') {
      return [`[${stamp(event.at)}] INFO [GroupCoordinator 2]: Preparing to rebalance group ${GROUP} in state PreparingRebalance with old generation ${event.generation} (__consumer_offsets-17) (reason: ${event.reason}) (kafka.coordinator.group.GroupCoordinator)`];
    }
    if (event.kind === 'stable') {
      return [`[${stamp(event.at)}] INFO [GroupCoordinator 2]: Stabilized group ${GROUP} generation ${event.generation} (__consumer_offsets-17) with ${event.members.length} members (kafka.coordinator.group.GroupCoordinator)`];
    }
    return [];
  });
  return [
    `$ grep -c 'Preparing to rebalance group ${GROUP}' /var/log/kafka/server.log`,
    String(lines.filter((line) => line.includes('Preparing to rebalance')).length),
    `$ grep -E '(Preparing to rebalance|Stabilized) group ${GROUP}' /var/log/kafka/server.log | tail -n 6`,
    ...(lines.length > 0 ? lines.slice(-6) : ['(no output)']),
  ].join('\n');
}

function appLog(run: StormRun): string {
  const stuckEvents = run.events.filter((event): event is Extract<StormEvent, { kind: 'stuck' }> => event.kind === 'stuck');
  const timedOut = (member: Member) => run.events.some((event) => event.kind === 'poll-timeout' && event.member === member);
  // The most recent member that went all the way to a poll timeout, else the most recent stuck one.
  const stuck = [...stuckEvents].reverse().find((event) => timedOut(event.member)) ?? stuckEvents[stuckEvents.length - 1];
  const lines: string[] = [];
  if (stuck) {
    const { member, poison } = stuck;
    const timeout = run.events.find((event): event is Extract<StormEvent, { kind: 'poll-timeout' }> => event.kind === 'poll-timeout' && event.member === member);
    const until = timeout?.at ?? HOUR;
    const attempts = Math.floor((until - stuck.at) / RETRY_BACKOFF_S);
    const podState = run.pods[member.pod];
    // Logs of a container that has been restarted since live under --previous.
    const podName = `${podState?.name ?? member.short}${podState?.lastRestart !== undefined && podState.lastRestart > stuck.at ? ' --previous' : ''}`;
    lines.push(`$ kubectl logs ${podName} --since=1h | grep -E 'ERROR|Exception|^\\s+at \\[' | sed -E 's/^[0-9-]+ [0-9:,]+ //' | sort | uniq -c`);
    lines.push(`${String(attempts).padStart(7)} ERROR [${member.short}] c.s.ledger.PaymentHandler - ${TOPIC}-${poison.partition}@${poison.offset} failed, retrying in ${RETRY_BACKOFF_S * 1000} ms`);
    lines.push(`${String(attempts).padStart(7)} com.fasterxml.jackson.databind.exc.InvalidFormatException: Cannot deserialize value of type \`long\` from String "12.50": not a valid \`long\` value`);
    lines.push(`${String(attempts).padStart(7)}  at [Source: (byte[])"{"event_id":"${poison.event}","order_id":"${poison.order}","amount":"12.50","currency":"USD"}"; line: 1, column: 58] (through reference chain: com.shop.ledger.PaymentEvent["amount"])`);
    lines.push(`$ kubectl logs ${podName} --since=1h | grep -E 'poll timeout' | tail -n 2`);
    if (timeout) {
      lines.push(`${stamp(timeout.at)} WARN  [Consumer clientId=${member.short}, groupId=${GROUP}] consumer poll timeout has expired. This means the time between subsequent calls to poll() was longer than the configured max.poll.interval.ms, which typically implies that the poll loop is spending too much time processing messages. You can address this either by increasing max.poll.interval.ms or by reducing the maximum size of batches returned in poll() with max.poll.records.`);
      lines.push(`${stamp(timeout.at)} INFO  [Consumer clientId=${member.short}, groupId=${GROUP}] Member ${member.id} sending LeaveGroup request to coordinator kafka-2:9092 (id: 2147483645 rack: null) due to consumer poll timeout has expired.`);
    } else {
      lines.push('(no output)');
    }
  } else {
    lines.push(`$ kubectl logs deploy/${GROUP} --since=1h | grep -E 'ERROR|Exception'`, '(no output)');
  }
  return lines.join('\n');
}

function recordOutput(run: StormRun): string {
  const stuck = run.events.find((event): event is Extract<StormEvent, { kind: 'stuck' }> => event.kind === 'stuck');
  const poison = stuck?.poison ?? POISON[0];
  if (!poison) return '(no output)';
  return [
    `$ kafka-console-consumer --bootstrap-server kafka-1:9092 --topic ${TOPIC} --partition ${poison.partition} --offset ${poison.offset - 1} --max-messages 2 --property print.offset=true --property print.headers=true --property print.key=true`,
    `Offset:${poison.offset - 1}\tproducer:checkout-v1,content-type:application/json\tord-9041${poison.partition}\t{"event_id":"evt-77${poison.partition}0","order_id":"ord-9041${poison.partition}","amount":4599,"currency":"USD"}`,
    `Offset:${poison.offset}\tproducer:checkout-v2,content-type:application/json\t${poison.order}\t{"event_id":"${poison.event}","order_id":"${poison.order}","amount":"12.50","currency":"USD"}`,
    'Processed a total of 2 messages',
  ].join('\n');
}

function configOutput(run: StormRun): string {
  const { variant } = run;
  return [
    `$ kubectl logs ${run.pods[0]?.name ?? GROUP} | sed -n '/ConsumerConfig values:/,/^$/p' | grep -E 'auto.commit|group|heartbeat|max.poll|assignment|session'`,
    '\tenable.auto.commit = false',
    `\tgroup.id = ${GROUP}`,
    '\tgroup.instance.id = null',
    '\theartbeat.interval.ms = 3000',
    `\tmax.poll.interval.ms = ${variant.maxPollS * 1000}`,
    '\tmax.poll.records = 500',
    '\tpartition.assignment.strategy = [class org.apache.kafka.clients.consumer.RangeAssignor, class org.apache.kafka.clients.consumer.CooperativeStickyAssignor]',
    `\tsession.timeout.ms = ${variant.sessionS * 1000}`,
    "$ grep -A2 '^  retry:' config/application.yaml",
    '  retry:',
    '    max-attempts: -1        # retry until it succeeds',
    `    backoff-ms: ${RETRY_BACKOFF_S * 1000}`,
  ].join('\n');
}

function ago(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`;
}

function podsOutput(run: StormRun): string {
  const rows = run.pods.map((pod) => [pod.name, '1/1', 'Running', pod.restarts > 0 && pod.lastRestart !== undefined ? `${pod.restarts} (${ago(HOUR - pod.lastRestart)} ago)` : '0', '6h']);
  const widths = [0, 1, 2, 3].map((col) => Math.max(['NAME', 'READY', 'STATUS', 'RESTARTS'][col]?.length ?? 0, ...rows.map((row) => row[col]?.length ?? 0)) + 3);
  const line = (cells: string[]) => cells.map((cell, i) => (i < 4 ? cell.padEnd(widths[i] ?? 0) : cell)).join('');
  return [`$ kubectl get pods -l app=${GROUP}`, line(['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE']), ...rows.map(line)].join('\n');
}

// --- Trace ---------------------------------------------------------------------------------

function lagPanel(run: StormRun): StatePanel {
  return terminal('lag', 'kafka', L('Consumer group at 15:00', 'Consumer group lúc 15:00'), `kafka-consumer-groups --bootstrap-server kafka-1:9092 --describe --group ${GROUP}`, describeGroup(GROUP, partitionRows(run), run.endState));
}

export function stormTrace(run: StormRun, id: string): Trace {
  const podIds = run.pods.map((_, i) => `pod-${i}`);
  const nodes: TraceNode[] = [
    { id: 'checkout', kind: 'service', label: L('Checkout (v2 canary)', 'Checkout (canary v2)'), caption: 'producer', position: { x: 0, y: 160 } },
    { id: 'kafka', kind: 'queue', label: L('Kafka: payments', 'Kafka: payments'), caption: L('6 partitions · coordinator kafka-2', '6 partition · coordinator kafka-2'), position: { x: 280, y: 160 } },
    ...podIds.map((pod, i): TraceNode => ({ id: pod, kind: 'service', label: same(`${GROUP}-${i}`), caption: run.pods[i]?.name ?? pod, position: { x: 560, y: i * (360 / Math.max(1, podIds.length - 1)) } })),
  ];
  const links: TraceLink[] = [
    { id: 'checkout-kafka', a: 'checkout', b: 'kafka', label: 'Produce', logical: true },
    ...podIds.map((pod): TraceLink => ({ id: `${pod}-kafka`, a: pod, b: 'kafka', label: 'Fetch / group', logical: true })),
  ];
  const t = traceBuilder({ id, title: L('The ledger stops moving', 'Sổ cái ngừng chạy'), nodes, links, lanes: ['checkout', 'kafka', ...podIds] });
  const wait = (at: number) => Math.max(0, Math.round(at * 1000) - t.now);
  const pod = (member: Member) => `pod-${member.pod}`;

  t.phase(L('14:00', '14:00'));
  t.local('kafka', {
    title: say('{group}: {pods} members, generation {gen}', '{group}: {pods} member, generation {gen}', { group: GROUP, pods: run.pods.length, gen: FIRST_GENERATION }),
    detail: L('Each member owns some of the six partitions of `payments` and writes every event to the ledger. Lag is zero.', 'Mỗi member sở hữu một phần trong sáu partition của `payments` và ghi từng sự kiện vào sổ cái. Lag bằng không.'),
  });

  for (const event of run.events) {
    if (event.kind !== 'poison' && event.kind !== 'rebalance' && event.kind !== 'stable') t.phase(say('{clock}', '{clock}', { clock: logClock(event.at).slice(0, 5) }));
    switch (event.kind) {
      case 'poison':
        t.hop('checkout', 'kafka', {
          wait: wait(event.at),
          duration: 2,
          title: same(`${TOPIC}-${event.poison.partition}@${event.poison.offset} {"amount":"12.50"}`),
          detail: say('The canary publishes `{event}` with `amount` as a decimal string; the schema says a `long` in cents. Kafka does not look inside values, so it is appended like any other record.', 'Canary publish `{event}` với `amount` là một chuỗi thập phân; schema quy định `long` tính bằng cent. Kafka không nhìn vào bên trong value, nên nó được append như mọi record khác.', { event: event.poison.event }),
        });
        break;
      case 'stuck':
        t.hop('kafka', pod(event.member), { wait: wait(event.at), duration: 2, title: same(`poll() → ${TOPIC}-${event.poison.partition}@${event.poison.offset}`), detail: say('{member} reaches the bad record.', '{member} chạm tới record hỏng.', { member: event.member.short }) });
        t.local(pod(event.member), {
          status: 'error',
          title: same('InvalidFormatException · retrying in 5000 ms'),
          detail: say('The handler catches the exception, sleeps 5 s and tries again, forever. It will fail the same way every time, and while it loops the poll thread never calls `poll()`, so the member’s other partitions stop too. Heartbeats still flow from the background thread.', 'Handler bắt exception, ngủ 5 giây rồi thử lại, mãi mãi. Lần nào nó cũng thất bại y như vậy, và trong lúc lặp, luồng poll không bao giờ gọi `poll()`, nên các partition khác của member cũng dừng theo. Heartbeat vẫn được gửi từ luồng nền.'),
        });
        break;
      case 'dlt':
        t.hop('kafka', pod(event.member), { wait: wait(event.at), duration: 2, title: same(`poll() → ${TOPIC}-${event.poison.partition}@${event.poison.offset}`), detail: say('{member} reaches the bad record.', '{member} chạm tới record hỏng.', { member: event.member.short }) });
        t.hop(pod(event.member), 'kafka', {
          duration: 2,
          status: 'success',
          title: same(`produce ${TOPIC}.DLT · commit ${event.poison.offset + 1}`),
          detail: L('A deserialization error is not retriable, so after the bounded attempts the record is published to `payments.DLT` with headers carrying the original topic, partition, offset and exception, and the offset is committed. The partition keeps moving; an alert on the DLT pages a human.', 'Lỗi deserialize không retry được, nên sau số lần thử có giới hạn, record được publish vào `payments.DLT` kèm header mang topic, partition, offset gốc và exception, rồi offset được commit. Partition tiếp tục chạy; một cảnh báo trên DLT gọi người xử lý.'),
        });
        break;
      case 'skipped':
        t.local(pod(event.member), {
          wait: wait(event.at),
          status: 'error',
          title: say('{event} skipped by the offset reset', '{event} bị bỏ qua do reset offset', { event: event.poison.event }),
          detail: say('The group starts after offset {offset}: the payment for `{order}` is never written to the ledger, and nothing records that it was skipped.', 'Group bắt đầu sau offset {offset}: khoản thanh toán của `{order}` không bao giờ được ghi vào sổ cái, và không có gì ghi nhận rằng nó đã bị bỏ qua.', { offset: event.poison.offset, order: event.poison.order }),
        });
        break;
      case 'poll-timeout':
        t.hop(pod(event.member), 'kafka', {
          wait: wait(event.at),
          duration: 2,
          status: 'error',
          title: same('LeaveGroup: consumer poll timeout has expired'),
          detail: say('{retries} retries later, {ms} ms have passed since the last `poll()`. The client gives up its membership and its partitions. The process itself is still stuck in the retry loop.', 'Sau {retries} lần retry, đã {ms} ms trôi qua kể từ lần `poll()` cuối. Client từ bỏ tư cách member và các partition của nó. Bản thân tiến trình vẫn kẹt trong vòng retry.', { retries: event.retries, ms: digits(run.variant.maxPollS * 1000) }),
        });
        break;
      case 'restart':
        t.local(pod(event.member), {
          wait: wait(event.at),
          status: 'error',
          title: L('Liveness probe failed: container restarted', 'Liveness probe thất bại: container bị khởi động lại'),
          detail: join(
            say('`/health` reports the last poll was {s} s ago. Kubernetes kills the container; the retry loop never let the shutdown hook close the consumer.', '`/health` báo lần poll cuối cách đây {s} giây. Kubernetes kill container; vòng retry không để shutdown hook kịp đóng consumer.', { s: LIVENESS_S }),
            event.inGroup ? say('No LeaveGroup is sent, so the coordinator will wait `session.timeout.ms` ({ms} ms) before removing the member.', 'Không có LeaveGroup nào được gửi, nên coordinator sẽ chờ `session.timeout.ms` ({ms} ms) rồi mới gỡ member.', { ms: digits(run.variant.sessionS * 1000) }) : undefined,
          ),
        });
        break;
      case 'session-expired':
        t.local('kafka', { wait: wait(event.at), status: 'error', title: L('Member removed on heartbeat expiration', 'Member bị gỡ do hết hạn heartbeat'), detail: say('{member} has sent no heartbeat for `session.timeout.ms`.', '{member} không gửi heartbeat nào trong suốt `session.timeout.ms`.', { member: event.member.short }) });
        break;
      case 'join':
        t.hop(pod(event.member), 'kafka', { wait: wait(event.at), duration: 2, title: same('JoinGroup'), detail: say('The restarted container joins as a new member, {id}. A join triggers a rebalance.', 'Container vừa khởi động lại tham gia với tư cách member mới, {id}. Một lần join sẽ kích hoạt rebalance.', { id: event.member.id }) });
        break;
      case 'rebalance':
        t.local('kafka', {
          wait: wait(event.at),
          status: 'error',
          title: say('Preparing to rebalance (generation {gen})', 'Chuẩn bị rebalance (generation {gen})', { gen: event.generation }),
          detail: L('With the eager protocol every member revokes all of its partitions and must call `poll()` to rejoin. Nobody processes anything until every member still in the group has rejoined.', 'Với giao thức eager, mọi member thu hồi toàn bộ partition của mình và phải gọi `poll()` để tham gia lại. Không ai xử lý gì cho tới khi mọi member còn trong group đã tham gia lại.'),
        });
        break;
      case 'stable': {
        const assignment = event.members.map(({ member, partitions }) => ({ label: member.short, value: partitions.length > 0 ? partitions.map((p) => `${TOPIC}-${p}`).join(', ') : L('(none)', '(không có)') }));
        const stalledFor = (() => {
          const start = [...run.events].reverse().find((other) => other.kind === 'rebalance' && other.at <= event.at);
          return start ? event.at - start.at : 0;
        })();
        t.local('kafka', {
          wait: wait(event.at),
          status: event.members.length === 0 ? 'error' : 'info',
          title: say('Stabilized: generation {gen}, {n} member(s)', 'Đã ổn định: generation {gen}, {n} member', { gen: event.generation, n: event.members.length }),
          detail: say('The group was frozen for {s} s. Range assignment spreads the six partitions over the members in order.', 'Group đã đóng băng suốt {s} giây. Range assignment chia sáu partition cho các member theo thứ tự.', { s: stalledFor }),
          state: [{ id: 'assignment', nodeId: 'kafka', title: L('Assignment', 'Phân công'), rows: assignment.length > 0 ? assignment : [{ label: L('(no members)', '(không có member)'), value: '' }] }],
        });
        break;
      }
    }
  }

  const verdict = stormVerdict(run);
  const summary = verdict.ok
    ? say('The hour ends with every partition draining: max lag {lag}, no poll timeouts, {dlt} record(s) parked in `payments.DLT` for someone to fix and replay.', 'Giờ đó kết thúc với mọi partition đều đang chạy: lag tối đa {lag}, không có poll timeout nào, {dlt} record được gửi vào `payments.DLT` chờ người sửa và phát lại.', { lag: digits(run.maxLag), dlt: run.deadLettered })
    : join(
        say('After an hour: {rebalances} rebalances, {timeouts} poll timeouts, max lag {lag} on `payments-{p}`. Partitions sat idle for {stalled} partition-seconds in total.', 'Sau một giờ: {rebalances} lần rebalance, {timeouts} lần poll timeout, lag tối đa {lag} trên `payments-{p}`. Tổng cộng các partition nằm im {stalled} partition-giây.', {
          rebalances: run.rebalances,
          timeouts: run.pollTimeouts,
          lag: digits(run.maxLag),
          p: run.maxLagPartition,
          stalled: digits(run.stalledPartitionSeconds),
        }),
        run.dropped > 0 ? say('{n} payment(s) were dropped silently.', '{n} khoản thanh toán bị bỏ mất mà không ai hay.', { n: run.dropped }) : undefined,
      );
  t.phase(L('15:00', '15:00'));
  t.local('kafka', { wait: wait(HOUR), status: verdict.ok ? 'success' : 'error', title: L('One hour later', 'Một giờ sau'), detail: summary, state: [lagPanel(run)] });
  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    { pollTimeouts: run.pollTimeouts, rebalances: run.rebalances, maxLag: run.maxLag, maxLagPartition: run.maxLagPartition, deadLettered: run.deadLettered, dropped: run.dropped, stalledPartitionSeconds: run.stalledPartitionSeconds },
  );
}

// --- Challenge -----------------------------------------------------------------------------

const FEEDBACK: Record<StormFix, (run: StormRun) => LocalizedText> = {
  'session-timeout': (run) =>
    say(
      '`session.timeout.ms` governs heartbeats, and heartbeats come from the consumer’s background thread, which was never the problem. The member is removed because `poll()` was not called for `max.poll.interval.ms`. The hour replays the same: {rebalances} rebalances, {timeouts} poll timeouts, max lag {lag}.',
      '`session.timeout.ms` quản heartbeat, mà heartbeat đến từ luồng nền của consumer, thứ chưa bao giờ là vấn đề. Member bị gỡ vì `poll()` không được gọi trong `max.poll.interval.ms`. Giờ đó phát lại y hệt: {rebalances} lần rebalance, {timeouts} lần poll timeout, lag tối đa {lag}.',
      { rebalances: run.rebalances, timeouts: run.pollTimeouts, lag: digits(run.maxLag) },
    ),
  'poll-interval': (run) =>
    say(
      'No member is kicked for a poll timeout any more, but the bad record is still there: whoever owns `payments-3` loops on it until the liveness probe restarts the pod. Worse, `max.poll.interval.ms` is also the rebalance timeout, so each rebalance now waits for the stuck member far longer, and the whole group freezes. Max lag {lag}; {rebalances} rebalances. A longer timeout hides a handler that never finishes.',
      'Không member nào bị đá vì poll timeout nữa, nhưng record hỏng vẫn còn đó: ai sở hữu `payments-3` cũng lặp trên nó cho tới khi liveness probe khởi động lại pod. Tệ hơn, `max.poll.interval.ms` còn là rebalance timeout, nên mỗi lần rebalance giờ phải chờ member bị kẹt lâu hơn nhiều, và cả group đóng băng. Lag tối đa {lag}; {rebalances} lần rebalance. Timeout dài hơn chỉ che đi một handler không bao giờ chạy xong.',
      { lag: digits(run.maxLag), rebalances: run.rebalances },
    ),
  'scale-out': (run) =>
    say(
      'Six pods for six partitions means each member has one partition, but the poison record moves from member to member exactly as before: each new owner of `payments-3` gets stuck, times out and hands it on. More members only means more joins and more rebalances: {rebalances} in the hour, {timeouts} poll timeouts, max lag {lag}.',
      'Sáu pod cho sáu partition nghĩa là mỗi member giữ một partition, nhưng record độc vẫn chuyền từ member này sang member khác y như trước: mỗi chủ mới của `payments-3` lại bị kẹt, timeout rồi chuyền đi. Nhiều member hơn chỉ có nghĩa là nhiều lần join và nhiều lần rebalance hơn: {rebalances} lần trong giờ đó, {timeouts} lần poll timeout, lag tối đa {lag}.',
      { rebalances: run.rebalances, timeouts: run.pollTimeouts, lag: digits(run.maxLag) },
    ),
  'skip-offset': (run) =>
    say(
      '`kafka-consumer-groups --reset-offsets` only runs on an inactive group (`Assignments can only be reset if the group \'ledger-writer\' is inactive`), so you scale to zero, move `payments-3` past the record and scale back. That drops a real payment without a trace, and the canary is still sending: the next bad record, on `payments-1`, starts the storm again. {rebalances} rebalances, max lag {lag}, {dropped} payment lost.',
      '`kafka-consumer-groups --reset-offsets` chỉ chạy trên group không hoạt động (`Assignments can only be reset if the group \'ledger-writer\' is inactive`), nên bạn scale về 0, dời `payments-3` qua record ấy rồi scale lại. Làm vậy là bỏ mất một khoản thanh toán thật mà không để lại dấu vết, và canary vẫn đang gửi: record hỏng kế tiếp, trên `payments-1`, lại khởi động cơn bão. {rebalances} lần rebalance, lag tối đa {lag}, {dropped} khoản thanh toán bị mất.',
      { rebalances: run.rebalances, lag: digits(run.maxLag), dropped: run.dropped },
    ),
  dlt: (run) =>
    say(
      'The handler now separates retriable errors (bounded retries with backoff) from ones that will never succeed. Bad records go to `payments.DLT` with their origin in headers and the offset is committed, so `poll()` keeps being called. {dlt} records parked, no poll timeouts, max lag {lag}. Fix the canary, then replay the DLT through the same idempotent handler.',
      'Giờ handler tách lỗi retry được (retry có giới hạn, có backoff) khỏi lỗi sẽ không bao giờ thành công. Record hỏng đi vào `payments.DLT` kèm nguồn gốc trong header và offset được commit, nên `poll()` vẫn tiếp tục được gọi. {dlt} record được gửi đi, không có poll timeout, lag tối đa {lag}. Sửa canary, rồi phát lại DLT qua chính handler idempotent ấy.',
      { dlt: run.deadLettered, lag: digits(run.maxLag) },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as StormFix[];

export const poisonStorm: ChallengeDefinition = {
  brief: L(
    'Since 14:00 the finance dashboard shows the ledger falling behind, and the `ledger-writer` pods keep restarting. Nothing in `ledger-writer` was deployed today. Checkout started a v2 canary at 14:00 on a small share of traffic. Lag alerts fire on one partition after another, then on all of them at once.',
    'Từ 14:00, dashboard tài chính cho thấy sổ cái tụt lại phía sau, và các pod `ledger-writer` liên tục khởi động lại. Hôm nay không có gì được deploy cho `ledger-writer`. Lúc 14:00, checkout bắt đầu một canary v2 trên một phần nhỏ lưu lượng. Cảnh báo lag nổ trên hết partition này đến partition khác, rồi trên tất cả cùng lúc.',
  ),
  objective: L(
    'Over the next hour: lag stays under 1,000 on every partition, no member is kicked for a poll timeout, and no payment event is dropped without a record.',
    'Trong giờ kế tiếp: lag dưới 1.000 trên mọi partition, không member nào bị đá vì poll timeout, và không sự kiện thanh toán nào bị bỏ mà không để lại dấu vết.',
  ),
  symptom: () => stormTrace(runStorm(), 'backend-kafka-poison-storm'),
  diagnostics: [
    { id: 'describe', label: L('Group offsets and lag', 'Offset và lag của group'), command: `kafka-consumer-groups --describe --group ${GROUP}`, run: () => describeOutput(runStorm()) },
    { id: 'state', label: L('Group state', 'Trạng thái group'), command: `kafka-consumer-groups --describe --group ${GROUP} --state`, run: () => stateOutput(runStorm()) },
    { id: 'coordinator-log', label: L('Coordinator log: rebalances', 'Log coordinator: các lần rebalance'), command: "grep 'Preparing to rebalance' /var/log/kafka/server.log", run: () => coordinatorLog(runStorm()) },
    { id: 'app-log', label: L('Consumer log: errors', 'Log consumer: lỗi'), command: `kubectl logs … | grep -E 'ERROR|WARN'`, run: () => appLog(runStorm()) },
    { id: 'record', label: L('Read the record at the stuck offset', 'Đọc record tại offset bị kẹt'), command: 'kafka-console-consumer --partition … --offset …', run: () => recordOutput(runStorm()) },
    { id: 'config', label: L('Consumer and retry settings', 'Thiết lập consumer và retry'), command: "sed -n '/ConsumerConfig values:/,/^$/p'", run: () => configOutput(runStorm()) },
    { id: 'pods', label: L('Pod restarts', 'Số lần pod khởi động lại'), command: `kubectl get pods -l app=${GROUP}`, run: () => podsOutput(runStorm()) },
  ],
  fixes: [
    { id: 'session-timeout', label: L('Raise `session.timeout.ms` from 45 s to 120 s so members are not dropped so quickly', 'Tăng `session.timeout.ms` từ 45 giây lên 120 giây để member không bị loại nhanh như vậy') },
    { id: 'poll-interval', label: L('Raise `max.poll.interval.ms` from 5 minutes to 1 hour', 'Tăng `max.poll.interval.ms` từ 5 phút lên 1 giờ') },
    { id: 'scale-out', label: L('Scale `ledger-writer` from 3 to 6 pods, one per partition', 'Scale `ledger-writer` từ 3 lên 6 pod, mỗi partition một pod') },
    { id: 'skip-offset', label: L('Scale to zero, `--reset-offsets` past the bad record on `payments-3`, scale back', 'Scale về 0, `--reset-offsets` qua record hỏng trên `payments-3`, rồi scale lại') },
    { id: 'dlt', label: L('Bound the retries, send non-retriable records to `payments.DLT` with their origin in headers, commit and move on', 'Giới hạn số lần retry, gửi record không retry được vào `payments.DLT` kèm nguồn gốc trong header, commit rồi đi tiếp') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const run = runStorm(fix);
    const trace = stormTrace(run, `backend-kafka-poison-storm-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](run) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The consumer log repeats one exception for one offset. Read that record with `kafka-console-consumer`: will retrying it ever succeed?', 'Log consumer lặp đi lặp lại một exception cho cùng một offset. Đọc record đó bằng `kafka-console-consumer`: retry nó liệu có bao giờ thành công?'),
    L('A member that never returns from its handler never calls `poll()`. What does the client do after `max.poll.interval.ms`, and where do its partitions go next?', 'Một member không bao giờ thoát khỏi handler thì không bao giờ gọi `poll()`. Client làm gì sau `max.poll.interval.ms`, và các partition của nó đi đâu tiếp theo?'),
    L('Retry what can succeed later (a timeout, a deadlock). Something that can never succeed has to leave the partition, without being lost.', 'Hãy retry thứ có thể thành công về sau (timeout, deadlock). Thứ không bao giờ thành công phải rời khỏi partition, mà không bị mất.'),
  ],
  solution: L(
    'The checkout-v2 canary publishes some payment events with `amount` as a string. `ledger-writer` cannot deserialize them and retries every 5 s without limit, so the member that owns the partition never calls `poll()` again. After `max.poll.interval.ms` (300,000 ms) the client leaves the group, the partition moves to another member, and that member gets stuck on the same record. Every leave and every restarted pod that rejoins triggers an eager rebalance, which freezes all partitions and cannot finish while a stuck member is still in the group. That is the storm: lag climbs everywhere, not only on the partition with the bad record. Heartbeats were fine all along, so `session.timeout.ms` changes nothing; a longer `max.poll.interval.ms` also lengthens every rebalance; more pods move the record around faster; skipping the offset loses a payment and the next bad record starts it again. The fix is in the handler: classify errors, retry the retriable ones a bounded number of times, publish the rest to a dead-letter topic with the original topic, partition, offset and exception in headers, commit, and alert on the DLT. Then fix the producer (a schema registry with compatibility checks would have rejected the change) and replay the DLT. Sending a record to the DLT does break per-key ordering for that order, which is acceptable here because the ledger write is idempotent.',
    'Canary checkout-v2 publish một số sự kiện thanh toán với `amount` là chuỗi. `ledger-writer` không deserialize được chúng và retry mỗi 5 giây không giới hạn, nên member sở hữu partition đó không bao giờ gọi `poll()` nữa. Sau `max.poll.interval.ms` (300.000 ms), client rời group, partition chuyển sang member khác, và member ấy kẹt trên đúng record đó. Mỗi lần rời đi và mỗi pod khởi động lại rồi tham gia lại đều kích hoạt một lần rebalance eager, làm đóng băng mọi partition và không thể kết thúc khi còn member bị kẹt trong group. Đó chính là cơn bão: lag tăng ở khắp nơi, không chỉ trên partition có record hỏng. Heartbeat vẫn ổn từ đầu tới cuối, nên `session.timeout.ms` không thay đổi gì; `max.poll.interval.ms` dài hơn còn kéo dài mọi lần rebalance; thêm pod chỉ chuyền record đi nhanh hơn; bỏ qua offset làm mất một khoản thanh toán và record hỏng kế tiếp lại khởi động mọi thứ. Cách sửa nằm ở handler: phân loại lỗi, retry lỗi retry được với số lần có giới hạn, publish phần còn lại vào một dead-letter topic kèm topic, partition, offset gốc và exception trong header, commit, và đặt cảnh báo trên DLT. Sau đó sửa producer (một schema registry có kiểm tra tương thích đã có thể chặn thay đổi này) và phát lại DLT. Gửi một record vào DLT đúng là phá thứ tự theo key cho đơn hàng đó, điều chấp nhận được ở đây vì lượt ghi sổ cái là idempotent.',
  ),
};
