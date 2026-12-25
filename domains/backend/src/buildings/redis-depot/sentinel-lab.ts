import { L, same } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { terminal } from './redis';
import { judge, labStage, playCalm, playCut, RATE, type Setup } from './sentinel';

/** Lab: tune Sentinel and the primary's own fence against one bad day. */

export const LIMITS = { recovery: 15, lost: 400 };

function read(config: LabConfig): Setup {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const count = Number(config.sentinels);
  return {
    sentinels: count === 1 || count === 3 || count === 5 ? count : 2,
    quorum: number(config.quorum, 1, 1, 5),
    downAfterMs: number(config.downAfter, 30_000, 1_000, 60_000),
    minReplicas: number(config.minReplicas, 0, 0, 2),
    maxLag: number(config.maxLag, 10, 1, 30),
    discovers: config.client === 'sentinel',
  };
}

export const sentinelLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `When zone A is cut off, the other pods write again within ${LIMITS.recovery} s and at most ${LIMITS.lost} acknowledged writes are lost. On the ordinary part of the day nothing fails over and no write is refused.`,
    `Khi vùng A bị cô lập, các pod khác ghi lại được trong ${LIMITS.recovery} giây và mất tối đa ${LIMITS.lost} lượt ghi đã xác nhận. Trong phần bình thường của ngày, không có failover nào và không lượt ghi nào bị từ chối.`,
  ),
  brief: L(
    `One primary in zone A, replicas in B and C, and an application pod in A and in B, each writing ${RATE} times a second. Every run plays the same day: a replica restarts for 8 seconds, one Sentinel loses its own link to the primary for 20 seconds, the network between the zones stalls for 3 seconds, and at last zone A is cut off for a whole minute while its primary keeps running. Sentinels are placed one per zone (with 2: A and B; with 5: two in A, two in B, one in C). Decide how many there are, when they act, when the primary stops accepting writes on its own, and how the clients find it.`,
    `Một primary ở vùng A, replica ở B và C, và một pod ứng dụng ở A cùng một pod ở B, mỗi pod ghi ${RATE} lần mỗi giây. Mỗi lần chạy phát lại cùng một ngày: một replica khởi động lại trong 8 giây, một Sentinel mất đường nối của chính nó tới primary trong 20 giây, mạng giữa các vùng khựng lại 3 giây, và cuối cùng vùng A bị cô lập trọn một phút trong khi primary của nó vẫn chạy. Sentinel được đặt mỗi vùng một cái (với 2: A và B; với 5: hai ở A, hai ở B, một ở C). Hãy quyết định có bao nhiêu Sentinel, khi nào chúng hành động, khi nào primary tự ngừng nhận ghi, và client tìm ra nó bằng cách nào.`,
  ),
  params: [
    { id: 'sentinels', kind: 'select', label: L('Number of Sentinels', 'Số Sentinel'), options: ['1', '2', '3', '5'].map((value) => ({ value, label: same(value) })), default: '2' },
    { id: 'quorum', kind: 'number', label: same('quorum'), min: 1, max: 5, step: 1, default: 1 },
    { id: 'downAfter', kind: 'number', label: same('down-after-milliseconds'), min: 1_000, max: 60_000, step: 1_000, unit: 'ms', default: 30_000 },
    { id: 'minReplicas', kind: 'number', label: same('min-replicas-to-write'), min: 0, max: 2, step: 1, default: 0 },
    { id: 'maxLag', kind: 'number', label: same('min-replicas-max-lag'), min: 1, max: 30, step: 1, unit: 's', default: 10 },
    { id: 'client', kind: 'select', label: L('How clients find the primary', 'Client tìm primary bằng cách nào'), options: [{ value: 'fixed', label: L('a fixed address, 192.0.2.11', 'địa chỉ cố định, 192.0.2.11') }, { value: 'sentinel', label: L('they ask the Sentinels', 'hỏi các Sentinel') }], default: 'fixed' },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const verdict = judge(setup);
    const t = labStage();
    t.phase(L('Configuration', 'Cấu hình'));
    t.local('sentinels', {
      title: L('Load the configuration', 'Nạp cấu hình'),
      detail: say('{n} Sentinels. A failover needs {q} that agree and the votes of {m}.', '{n} Sentinel. Một failover cần {q} Sentinel đồng ý và phiếu của {m}.', { n: setup.sentinels, q: setup.quorum, m: Math.max(verdict.majority, setup.quorum) }),
      state: [
        terminal('sentinel-conf', 'sentinels', same('sentinel.conf'), 'cat sentinel.conf', [`sentinel monitor orders 192.0.2.11 6379 ${setup.quorum}`, `sentinel down-after-milliseconds orders ${setup.downAfterMs}`]),
        terminal('redis-conf', 'redis-a', same('redis.conf'), 'grep min-replicas redis.conf', [`min-replicas-to-write ${setup.minReplicas}`, `min-replicas-max-lag ${setup.maxLag}`]),
      ],
    });
    playCalm(t, setup, verdict);
    playCut(t, setup, verdict);
    const ok = verdict.failover && !verdict.stranded && verdict.recoverySeconds <= LIMITS.recovery && verdict.lostWrites <= LIMITS.lost && verdict.falseAlarms.length === 0 && verdict.refusedSeconds === 0;
    const summary = say('Zone B waited {r} s, {l} acknowledged writes were lost, {f} needless failovers, {b} s of refused writes on a healthy primary.', 'Vùng B chờ {r} giây, mất {l} lượt ghi đã xác nhận, {f} lần failover không cần thiết, {b} giây từ chối ghi trên một primary khoẻ mạnh.', {
      r: verdict.recoverySeconds,
      l: digits(verdict.lostWrites),
      f: verdict.falseAlarms.length,
      b: verdict.refusedSeconds,
    });
    t.phase(L('Result', 'Kết quả'));
    t.local('app-b', { status: ok ? 'success' : 'error', title: L('The day in numbers', 'Ngày hôm đó qua các con số'), detail: summary });
    return t.build(
      { ok, code: ok ? 'survived' : !verdict.failover ? 'no-failover' : verdict.stranded ? 'stranded' : 'too-costly', summary },
      { failover: verdict.failover, stranded: verdict.stranded, recovery: verdict.recoverySeconds, lost: verdict.lostWrites, falseAlarms: verdict.falseAlarms.length, refused: verdict.refusedSeconds },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const num = (id: string) => Number(facts[id] ?? 0);
    return [
      { id: 'failover', label: L('A replica is promoted when zone A is cut off', 'Một replica được đưa lên khi vùng A bị cô lập'), passed: facts.failover === true },
      { id: 'recovery', label: say('Zone B writes again within {s} s', 'Vùng B ghi lại được trong {s} giây', { s: LIMITS.recovery }), passed: facts.failover === true && facts.stranded !== true && num('recovery') <= LIMITS.recovery, detail: say('{s} s', '{s} giây', { s: num('recovery') }) },
      // Without a failover nothing is lost, but only because nobody took over.
      { id: 'lost', label: say('At most {n} acknowledged writes are lost', 'Mất tối đa {n} lượt ghi đã xác nhận', { n: LIMITS.lost }), passed: facts.failover === true && num('lost') <= LIMITS.lost, detail: say('{n} lost', 'mất {n}', { n: digits(num('lost')) }) },
      { id: 'calm', label: L('No failover while the primary is healthy', 'Không failover khi primary còn khoẻ'), passed: num('falseAlarms') === 0 },
      { id: 'writable', label: L('A healthy primary never refuses a write', 'Primary khoẻ mạnh không bao giờ từ chối ghi'), passed: num('refused') === 0, detail: say('{n} s refused', 'từ chối {n} giây', { n: num('refused') }) },
    ];
  },
};
