import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { terminal } from './redis';

/**
 * One Redis primary with two replicas in three zones, watched by Sentinels.
 * The same two minutes happen in every run: a replica restarts for a patch,
 * one Sentinel loses its own link to the primary, the network between the
 * zones stalls for three seconds, and finally zone A, with the primary and
 * one application pod in it, is cut off for a minute.
 *
 * Simplified: writes come at a steady rate, replication lag is counted in
 * whole seconds, and an election takes one second once enough Sentinels agree.
 */

export interface Setup {
  sentinels: 1 | 2 | 3 | 5;
  quorum: number;
  downAfterMs: number;
  /** `min-replicas-to-write` and `min-replicas-max-lag`. */
  minReplicas: number;
  maxLag: number;
  /** Clients ask the Sentinels for the primary instead of using a fixed address. */
  discovers: boolean;
}

/** Sentinels per zone A, B, C. */
const PLACEMENT: Record<Setup['sentinels'], [number, number, number]> = { 1: [1, 0, 0], 2: [1, 1, 0], 3: [1, 1, 1], 5: [2, 2, 1] };

export const RATE = 50;
const EVENTS = {
  patch: { at: 2, seconds: 8 },
  link: { at: 12, seconds: 20 },
  stall: { at: 34, seconds: 3 },
  cut: { at: 42, seconds: 60 },
};
const ELECTION_S = 1;
/** Replicas acknowledge once a second, so a stall shows up as one second more. */
const STALL_LAG = EVENTS.stall.seconds + 1;

export interface Verdict {
  majority: number;
  /** Sentinels that can still talk to each other while zone A is cut off. */
  reachable: number;
  failover: boolean;
  /** Seconds after the cut until the pods in zone B can write again. */
  recoverySeconds: number;
  /** Seconds during which the isolated primary keeps accepting writes. */
  isolatedSeconds: number;
  lostWrites: number;
  /** Failovers although the primary was healthy. */
  falseAlarms: ('link' | 'stall')[];
  /** Seconds of refused writes while the primary was healthy. */
  refusedSeconds: number;
  /** Clients with a fixed address keep talking to the demoted primary. */
  stranded: boolean;
}

export function judge(setup: Setup): Verdict {
  const [inA] = PLACEMENT[setup.sentinels];
  const majority = Math.floor(setup.sentinels / 2) + 1;
  const reachable = setup.sentinels - inA;
  const failover = reachable >= Math.max(setup.quorum, majority);
  const downAfter = setup.downAfterMs / 1000;
  const canElect = setup.sentinels >= Math.max(setup.quorum, majority);
  const falseAlarms: Verdict['falseAlarms'] = [];
  // One Sentinel alone sees the primary down: enough only for a quorum of one.
  if (setup.quorum === 1 && setup.sentinels > 1 && downAfter < EVENTS.link.seconds) falseAlarms.push('link');
  if (canElect && failover && downAfter <= EVENTS.stall.seconds) falseAlarms.push('stall');

  const fenced = setup.minReplicas > 0;
  const isolatedSeconds = fenced ? Math.min(EVENTS.cut.seconds, setup.maxLag + 1) : EVENTS.cut.seconds;
  const refusedPatch = setup.minReplicas >= 2 ? Math.max(0, EVENTS.patch.seconds - setup.maxLag) : 0;
  const refusedStall = fenced ? Math.max(0, STALL_LAG - setup.maxLag) : 0;
  const stranded = failover && !setup.discovers;
  return {
    majority,
    reachable,
    failover,
    recoverySeconds: failover && setup.discovers ? Math.ceil(downAfter) + ELECTION_S : EVENTS.cut.seconds,
    isolatedSeconds,
    lostWrites: failover ? isolatedSeconds * RATE : 0,
    falseAlarms,
    refusedSeconds: refusedPatch + refusedStall,
    stranded,
  };
}

// --- Trace ----------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'app-a', kind: 'server', label: L('App pod, zone A', 'Pod ứng dụng, vùng A'), caption: L('cut off with the primary', 'bị cô lập cùng primary'), position: { x: 0, y: 0 } },
  { id: 'redis-a', kind: 'cache', label: same('redis-a'), caption: '192.0.2.11', position: { x: 300, y: 0 } },
  { id: 'sentinels', kind: 'service', label: L('Sentinels', 'Các Sentinel'), caption: L('port 26379', 'cổng 26379'), position: { x: 300, y: 200 } },
  { id: 'redis-b', kind: 'cache', label: same('redis-b'), caption: '192.0.2.12', position: { x: 600, y: 60 } },
  { id: 'redis-c', kind: 'cache', label: same('redis-c'), caption: '192.0.2.13', position: { x: 600, y: 320 } },
  { id: 'app-b', kind: 'server', label: L('App pod, zone B', 'Pod ứng dụng, vùng B'), caption: L('with the majority', 'ở phía đa số'), position: { x: 0, y: 320 } },
];
const LINKS: TraceLink[] = [
  { id: 'appa-a', a: 'app-a', b: 'redis-a', label: 'RESP' },
  { id: 'a-b', a: 'redis-a', b: 'redis-b', label: L('replication', 'replication') },
  { id: 'a-c', a: 'redis-a', b: 'redis-c', label: L('replication', 'replication') },
  { id: 's-a', a: 'sentinels', b: 'redis-a', label: 'PING', logical: true },
  { id: 's-b', a: 'sentinels', b: 'redis-b', label: 'PING', logical: true },
  { id: 's-c', a: 'sentinels', b: 'redis-c', label: 'PING', logical: true },
  { id: 'appb-a', a: 'app-b', b: 'redis-a', label: 'RESP' },
  { id: 'appb-b', a: 'app-b', b: 'redis-b', label: 'RESP' },
  { id: 'appb-s', a: 'app-b', b: 'sentinels', label: L('who is primary?', 'ai là primary?'), logical: true },
];

const stage = (id: string, title: LocalizedText) => traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: ['app-a', 'redis-a', 'sentinels', 'redis-b', 'redis-c', 'app-b'] });

function rolesPanel(rows: [string, string, string][]): StatePanel {
  return { id: 'roles', nodeId: 'sentinels', title: L('Who holds what', 'Ai đang giữ gì'), columns: ['node', 'role', L('state', 'trạng thái')], rows: rows.map((row) => [...row]) };
}

const NOREPLICAS = '(error) NOREPLICAS Not enough good replicas to write.';

/** The minute in which zone A is cut off, step by step. */
export function playCut(t: TraceBuilder, setup: Setup, verdict: Verdict): void {
  const at = (seconds: number) => Math.max(0, seconds * 1000 - t.now);
  const cut = EVENTS.cut.at;
  const healed = cut + EVENTS.cut.seconds;
  t.phase(L('Zone A is cut off', 'Vùng A bị cô lập'));
  t.local('redis-a', { wait: at(cut), status: 'error', title: L('The link to zones B and C is gone', 'Mất đường nối tới vùng B và C'), detail: L('Nothing has crashed. The primary still runs, and the pod in its zone still reaches it.', 'Không có gì bị sập. Primary vẫn chạy, và pod trong cùng vùng vẫn tới được nó.') });
  t.hop('app-a', 'redis-a', { title: same('SET stock:42 17'), detail: L('To this pod, everything looks normal.', 'Với pod này, mọi thứ trông vẫn bình thường.') });

  type Event = { at: number; node?: string; play: () => void };
  const events: Event[] = [];
  const step = (seconds: number, input: StepInput): StepInput => ({ ...input, wait: at(seconds) });
  events.push({ at: cut + 1, play: () => t.hop('redis-a', 'app-a', step(cut + 1, { status: verdict.failover ? 'dropped' : 'success', title: same('OK'), detail: L('Redis answers before any replica has the write. No replica will ever get this one from here while the cut lasts.', 'Redis trả lời trước khi có replica nào nhận được lượt ghi. Chừng nào còn bị cắt, không replica nào nhận được nó từ đây.') })) });
  if (setup.minReplicas > 0) {
    events.push({
      at: cut + verdict.isolatedSeconds,
      play: () =>
        t.hop(
          'redis-a',
          'app-a',
          step(cut + verdict.isolatedSeconds, {
            status: 'error',
            title: same('NOREPLICAS'),
            detail: say('No replica has acknowledged for more than {l} s, so the primary refuses writes. It cannot know about the failover, but it stops making promises.', 'Không replica nào xác nhận suốt hơn {l} giây, nên primary từ chối ghi. Nó không thể biết về failover, nhưng nó ngừng hứa hẹn.', { l: setup.maxLag }),
            state: [terminal('noreplicas', 'app-a', same('redis-cli'), 'SET stock:42 9', [NOREPLICAS])],
          }),
        ),
    });
  }
  const down = cut + setup.downAfterMs / 1000;
  events.push({
    at: down,
    play: () => {
      t.local('sentinels', step(down, { title: same('+sdown master orders 192.0.2.11 6379'), detail: say('After {ms} ms without a valid answer, each Sentinel outside zone A considers the primary down, for itself.', 'Sau {ms} ms không có câu trả lời hợp lệ, mỗi Sentinel ngoài vùng A tự coi primary là đã ngừng.', { ms: digits(setup.downAfterMs) }) }));
      t.local('sentinels', {
        status: verdict.failover ? 'success' : 'error',
        title: verdict.failover ? say('Quorum and majority: {r} of {n}', 'Đủ quorum và đa số: {r} trên {n}', { r: verdict.reachable, n: setup.sentinels }) : say('No failover: {r} of {n} Sentinels', 'Không failover: {r} trên {n} Sentinel', { r: verdict.reachable, n: setup.sentinels }),
        detail: verdict.failover
          ? say('{q} must agree that it is down (`+odown`), and a majority, {m}, must vote for the one that carries out the failover.', 'Cần {q} Sentinel đồng ý rằng nó đã ngừng (`+odown`), và đa số, tức {m}, phải bầu cho Sentinel thực hiện failover.', { q: setup.quorum, m: verdict.majority })
          : say('The quorum is {q} and the majority of {n} is {m}. The Sentinels outside zone A cannot reach both numbers, so nobody may act.', 'Quorum là {q} và đa số của {n} là {m}. Các Sentinel ngoài vùng A không đạt được cả hai con số, nên không ai được phép hành động.', { q: setup.quorum, n: setup.sentinels, m: verdict.majority }),
      });
      if (!verdict.failover) return;
      t.hop('sentinels', 'redis-b', { duration: ELECTION_S * 1000, status: 'success', title: same('REPLICAOF NO ONE'), detail: L('redis-b becomes primary, redis-c follows it. `+switch-master orders 192.0.2.11 6379 192.0.2.12 6379` is published.', 'redis-b trở thành primary, redis-c đi theo nó. `+switch-master orders 192.0.2.11 6379 192.0.2.12 6379` được phát đi.'), state: [rolesPanel([['redis-a', 'master', 'isolated'], ['redis-b', 'master', 'new'], ['redis-c', 'slave', 'of redis-b']])] });
      if (setup.discovers) {
        t.hop('app-b', 'sentinels', { title: same('SENTINEL GET-MASTER-ADDR-BY-NAME orders'), detail: L('The client’s connection broke, so it asks the Sentinels where the primary is now.', 'Kết nối của client đã đứt, nên nó hỏi các Sentinel xem primary giờ ở đâu.') });
        t.hop('app-b', 'redis-b', { status: 'success', title: same('SET stock:42 16'), detail: say('Zone B writes again, {s} s after the cut.', 'Vùng B ghi lại được, {s} giây sau khi bị cắt.', { s: verdict.recoverySeconds }) });
      } else {
        t.hop('app-b', 'redis-a', { status: 'dropped', title: L('Still dialling 192.0.2.11', 'Vẫn gọi tới 192.0.2.11'), detail: L('The address is fixed in the configuration. The failover has happened, and this pod does not know.', 'Địa chỉ được ghi cứng trong cấu hình. Failover đã xảy ra, còn pod này không hay biết.') });
      }
    },
  });
  events.sort((a, b) => a.at - b.at).filter((event) => event.at < healed).forEach((event) => event.play());

  t.phase(L('The link is back', 'Có lại đường nối'));
  if (verdict.failover) {
    t.hop('sentinels', 'redis-a', { wait: at(healed), title: same('REPLICAOF 192.0.2.12 6379'), detail: L('The old primary is told that it is a replica now.', 'Primary cũ được báo rằng giờ nó là replica.') });
    t.local('redis-a', {
      status: 'error',
      title: say('{n} acknowledged writes are gone', 'Mất {n} lượt ghi đã được xác nhận', { n: digits(verdict.lostWrites) }),
      detail: say('It throws its data away and copies redis-b. Everything it accepted during the cut, {s} s at {r} writes a second, existed only here.', 'Nó bỏ dữ liệu của mình và chép lại từ redis-b. Mọi thứ nó đã nhận trong lúc bị cắt, {s} giây với {r} lượt ghi mỗi giây, chỉ tồn tại ở đây.', { s: verdict.isolatedSeconds, r: RATE }),
      state: [rolesPanel([['redis-a', 'slave', 'full resync'], ['redis-b', 'master', 'serving'], ['redis-c', 'slave', 'of redis-b']])],
    });
  } else {
    t.local('redis-a', { wait: at(healed), title: L('Still the primary', 'Vẫn là primary'), detail: L('The replicas catch up. Nothing is lost, but zone B could not write for a whole minute.', 'Các replica đuổi kịp. Không mất gì, nhưng vùng B không ghi được suốt cả phút.') });
  }
}

const BASE: Setup = { sentinels: 3, quorum: 2, downAfterMs: 5_000, minReplicas: 0, maxLag: 10, discovers: true };

function cutScenario(id: string, title: LocalizedText, setup: Setup): Trace {
  const verdict = judge(setup);
  const t = stage(`backend-redis-${id}`, title);
  playCut(t, setup, verdict);
  const ok = verdict.lostWrites <= 400;
  return t.build(
    {
      ok,
      code: ok ? 'fenced' : 'split-brain',
      summary: ok
        ? say('The old primary stopped by itself after {s} s. {n} writes were lost instead of thousands. Asynchronous replication cannot promise zero.', 'Primary cũ tự dừng sau {s} giây. Mất {n} lượt ghi thay vì hàng nghìn. Replication bất đồng bộ không thể hứa con số 0.', { s: verdict.isolatedSeconds, n: digits(verdict.lostWrites) })
        : say('For almost a minute there were two primaries, and {n} writes that were answered with OK have disappeared.', 'Suốt gần một phút có hai primary, và {n} lượt ghi đã được trả lời OK nay biến mất.', { n: digits(verdict.lostWrites) }),
    },
    { lostWrites: verdict.lostWrites, failover: verdict.failover, recoverySeconds: verdict.recoverySeconds },
  );
}

export const splitBrain = (): Trace => cutScenario('split-brain', L('Two primaries for a minute', 'Hai primary trong một phút'), BASE);
export const fencedPrimary = (): Trace => cutScenario('fenced', L('The old primary stops by itself', 'Primary cũ tự dừng lại'), { ...BASE, minReplicas: 1, maxLag: 5 });

/** The primary dies between its answer and the next packet to the replicas. */
export function crashAfterOk(): Trace {
  const t = stage('backend-redis-crash', L('OK, and then a crash', 'OK, rồi sập'));
  t.phase(L('Normal operation', 'Hoạt động bình thường'));
  t.hop('app-b', 'redis-a', { title: same('INCR orders:count'), detail: L('Order number 1041.', 'Đơn hàng số 1041.') });
  t.hop('redis-a', 'app-b', { status: 'success', title: same('(integer) 1041'), detail: L('Answered at once.', 'Trả lời ngay.') });
  t.hop('redis-a', 'redis-b', { title: L('Replication stream', 'Luồng replication'), detail: L('The write follows a moment later. Both replicas now hold 1041.', 'Lượt ghi theo sau một nhịp. Cả hai replica giờ đều có 1041.'), state: [rolesPanel([['redis-a', 'master', 'orders:count 1041'], ['redis-b', 'slave', 'orders:count 1041'], ['redis-c', 'slave', 'orders:count 1041']])] });
  t.phase(L('The crash', 'Cú sập'));
  t.hop('app-b', 'redis-a', { title: same('INCR orders:count'), detail: L('Order number 1042.', 'Đơn hàng số 1042.') });
  t.hop('redis-a', 'app-b', { status: 'success', title: same('(integer) 1042'), detail: L('The customer sees order number 1042.', 'Khách nhìn thấy mã đơn 1042.') });
  t.local('redis-a', { status: 'error', title: L('The host loses power', 'Máy chủ mất điện'), detail: L('The replication stream still had the write in its buffer.', 'Lượt ghi vẫn còn nằm trong bộ đệm của luồng replication.') });
  t.phase(L('Failover', 'Failover'));
  t.local('sentinels', { wait: BASE.downAfterMs, title: same('+sdown, +odown'), detail: say('{q} of 3 Sentinels agree after {ms} ms, and a majority elects a leader.', '{q} trên 3 Sentinel đồng ý sau {ms} ms, và đa số bầu ra một leader.', { q: BASE.quorum, ms: digits(BASE.downAfterMs) }) });
  t.hop('sentinels', 'redis-b', { duration: 1_000, status: 'success', title: same('REPLICAOF NO ONE'), detail: L('Among the replicas, the one with the best priority wins, then the one that has received the most data.', 'Trong các replica, máy có độ ưu tiên tốt nhất thắng, rồi tới máy đã nhận nhiều dữ liệu nhất.'), state: [rolesPanel([['redis-a', 'down', '-'], ['redis-b', 'master', 'orders:count 1041'], ['redis-c', 'slave', 'orders:count 1041']])] });
  t.phase(L('Afterwards', 'Sau đó'));
  t.hop('app-b', 'redis-b', { title: same('INCR orders:count'), detail: L('The next customer.', 'Khách kế tiếp.') });
  t.hop('redis-b', 'app-b', { status: 'error', title: same('(integer) 1042'), detail: L('The same number a second time.', 'Cùng một con số, lần thứ hai.') });
  return t.build({ ok: false, code: 'lost-write', summary: L('The failover worked as designed, and one acknowledged write is gone. Two customers have order number 1042.', 'Failover chạy đúng thiết kế, và một lượt ghi đã xác nhận biến mất. Hai khách cùng có mã đơn 1042.') }, { lostWrites: 1, failover: true });
}

/** The quiet part of the two minutes: patch, broken link, stall. Used by the lab. */
export function playCalm(t: TraceBuilder, setup: Setup, verdict: Verdict): void {
  const at = (seconds: number) => Math.max(0, seconds * 1000 - t.now);
  t.phase(L('An ordinary day', 'Một ngày bình thường'));
  const patchBlocked = setup.minReplicas >= 2 && setup.maxLag < EVENTS.patch.seconds;
  t.local('redis-c', {
    wait: at(EVENTS.patch.at),
    status: patchBlocked ? 'error' : 'info',
    title: say('redis-c restarts for {s} s', 'redis-c khởi động lại trong {s} giây', { s: EVENTS.patch.seconds }),
    detail: patchBlocked ? L('`min-replicas-to-write 2` is no longer met, so the healthy primary refuses writes because of a planned restart.', '`min-replicas-to-write 2` không còn được đáp ứng, nên một primary khoẻ mạnh từ chối ghi chỉ vì một lần khởi động lại theo kế hoạch.') : L('A planned patch. The primary and redis-b carry on.', 'Một bản vá theo kế hoạch. Primary và redis-b vẫn chạy.'),
  });
  if (setup.sentinels > 1) {
    const alarm = verdict.falseAlarms.includes('link');
    t.local('sentinels', {
      wait: at(EVENTS.link.at),
      status: alarm ? 'error' : 'info',
      title: L('One Sentinel cannot see the primary', 'Một Sentinel không thấy primary'),
      detail: alarm
        ? L('Its own cable is bad. With a quorum of 1 its opinion is enough to start a failover, and the others vote for it. A healthy primary is demoted.', 'Chính dây mạng của nó bị lỗi. Với quorum bằng 1, ý kiến của nó đủ để khởi động failover, và các Sentinel khác bỏ phiếu cho nó. Một primary khoẻ mạnh bị hạ xuống.')
        : L('Its own cable is bad. The others still see the primary, so nothing happens.', 'Chính dây mạng của nó bị lỗi. Các Sentinel khác vẫn thấy primary, nên không có gì xảy ra.'),
    });
  }
  const stallAlarm = verdict.falseAlarms.includes('stall');
  const stallRefused = setup.minReplicas > 0 && setup.maxLag < STALL_LAG;
  t.local('redis-a', {
    wait: at(EVENTS.stall.at),
    status: stallAlarm || stallRefused ? 'error' : 'info',
    title: say('The network stalls for {s} s', 'Mạng khựng lại {s} giây', { s: EVENTS.stall.seconds }),
    detail: stallAlarm
      ? say('`down-after-milliseconds` is {ms}, so the pause counts as a death. A failover follows, with its lost writes and broken connections.', '`down-after-milliseconds` là {ms}, nên quãng khựng bị coi là đã chết. Kéo theo là một failover, với các lượt ghi bị mất và kết nối bị đứt.', { ms: digits(setup.downAfterMs) })
      : stallRefused
        ? say('The last acknowledgement is {l} s old, more than `min-replicas-max-lag {m}`: `NOREPLICAS` for a moment, although everybody is alive.', 'Lần xác nhận gần nhất đã cũ {l} giây, vượt `min-replicas-max-lag {m}`: `NOREPLICAS` trong chốc lát, dù mọi máy đều còn sống.', { l: STALL_LAG, m: setup.maxLag })
        : L('Everybody waits, and everybody is still there afterwards.', 'Mọi bên cùng chờ, và sau đó mọi bên vẫn còn đó.'),
  });
}

export const labStage = () => stage('backend-redis-sentinel-lab', L('Two minutes in three zones', 'Hai phút ở ba vùng'));
