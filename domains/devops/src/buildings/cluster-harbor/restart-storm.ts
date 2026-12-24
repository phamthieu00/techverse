import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { age, APP, APP_PORT, backoffSeconds, EXIT_SIGTERM, NAMESPACE, podName, shell, table, templateHash, terminalPanel } from './kube';

/**
 * Challenge: every night at 02:00 the `nightly-report` CronJob saturates
 * Postgres, and every night checkout-api goes down for a quarter of an hour.
 * The liveness probe points at `/healthz`, which waits for a database
 * connection; while the database is slow the probe times out, the kubelet
 * kills healthy processes, and the restarts line up into CrashLoopBackOff on
 * all three pods at once. A second test at 02:30 freezes one pod's event loop:
 * the right fix must still restart that one.
 *
 * Everything is simulated second by second in `night()`. The container image
 * runs node under tini, so a SIGTERM from the kubelet ends the container with
 * exit code 143.
 */

const REPLICAS = 3;
/** Seconds from 02:00:00. */
const START = -120;
const REPORT_END = 18 * 60;
/** The on-call engineer starts looking at about 02:10; see `SNAPSHOT`. */
const LOOK_FROM = 10 * 60;
const HANG_AT = 30 * 60;
const END = 35 * 60;
const HUNG_POD = 1;
/** Seconds between container start and the server listening. */
const BOOT_S = 4;
const READINESS = { path: '/readyz', initialDelayS: 5, periodS: 5, timeoutS: 1, failureThreshold: 3 };
const LIVENESS_PERIOD_S = 10;
const LIVENESS_DELAY_S = 10;
const LIVENESS_THRESHOLD = 3;
const PROBE_OFFSETS = [3, 6, 9];
const NODES_OF = ['worker-a', 'worker-b', 'worker-a'];
const IPS = ['10.244.1.23', '10.244.2.31', '10.244.1.24'];
const POOL_MAX = 10;

export type ProbePath = '/healthz' | '/livez';

export interface Night {
  liveness?: { path: ProbePath; timeoutS: number };
  memLimit: '512Mi' | '1Gi';
  /** Set by `kubectl rollout restart`: a new pod template, so a new ReplicaSet and new pods. */
  restartedAt?: string;
}

const CURRENT: Night = { liveness: { path: '/healthz', timeoutS: 1 }, memLimit: '512Mi' };

/** What GET on the container answers, in milliseconds, or null when it never answers. */
function latency(path: ProbePath | '/readyz', t: number, hung: boolean): number | null {
  if (hung) return null;
  if (path === '/healthz') return t >= 0 && t < REPORT_END ? 3400 + ((t * 37) % 90) : 9;
  return 2;
}

interface PodNight {
  name: string;
  ip: string;
  node: string;
  kills: number[];
  failures: { at: number; ms: number | null }[];
  running: boolean[];
  ready: boolean[];
  starts: number[];
  hungKilledAt?: number;
}

interface NightResult {
  replicaSet: string;
  pods: PodNight[];
  restartsDuringReport: number;
  outageSeconds: number;
  /** Seconds from the freeze to the kubelet restarting the frozen pod, or -1 if it never did. */
  hungRecovery: number;
}

function templateOf(night: Night): string {
  return JSON.stringify({ liveness: night.liveness ?? null, memLimit: night.memLimit, restartedAt: night.restartedAt ?? null });
}

/** The kubelet's probe loop for one pod, one second at a time. */
function simulatePod(night: Night, index: number, replicaSet: string): PodNight {
  const pod: PodNight = { name: podName(replicaSet, String(index + 1)), ip: IPS[index] ?? '10.244.1.99', node: NODES_OF[index] ?? 'worker-a', kills: [], failures: [], running: [], ready: [], starts: [] };
  let running = true;
  let start = -3 * 86400;
  let restartAt = 0;
  let fails = 0;
  let nextProbe = START + (PROBE_OFFSETS[index] ?? 3);
  let backoffCount = 0;
  let hungSince: number | undefined;
  for (let t = START; t <= END; t += 1) {
    if (!running && t >= restartAt) {
      running = true;
      start = t;
      pod.starts.push(t);
      fails = 0;
      nextProbe = t + LIVENESS_DELAY_S;
      hungSince = undefined;
    }
    if (running && index === HUNG_POD && t === HANG_AT) hungSince = t;
    const hung = hungSince !== undefined;
    if (running && night.liveness && t === nextProbe) {
      nextProbe += LIVENESS_PERIOD_S;
      const ms = t - start < BOOT_S ? null : latency(night.liveness.path, t, hung);
      if (ms === null || ms > night.liveness.timeoutS * 1000) {
        fails += 1;
        pod.failures.push({ at: t, ms });
      } else {
        fails = 0;
      }
      if (fails >= LIVENESS_THRESHOLD) {
        running = false;
        pod.kills.push(t);
        if (hung) pod.hungKilledAt = t;
        // The kubelet forgets the back-off once a container has run cleanly for 10 minutes.
        backoffCount = t - start >= 600 ? 1 : backoffCount + 1;
        restartAt = t + 1 + backoffSeconds(backoffCount);
      }
    }
    const readyNow = running && t >= start + READINESS.initialDelayS && !(hungSince !== undefined && t >= hungSince + READINESS.periodS * READINESS.failureThreshold);
    pod.running.push(running);
    pod.ready.push(readyNow);
  }
  return pod;
}

export function night(n: Night): NightResult {
  const replicaSet = `${APP}-${templateHash(templateOf(n))}`;
  const pods = Array.from({ length: REPLICAS }, (_, index) => simulatePod(n, index, replicaSet));
  const restartsDuringReport = pods.reduce((sum, pod) => sum + pod.kills.filter((at) => at >= 0 && at < REPORT_END + 120).length, 0);
  let outageSeconds = 0;
  for (let t = 0; t < REPORT_END + 120; t += 1) {
    if (pods.every((pod) => !pod.ready[t - START])) outageSeconds += 1;
  }
  const hung = pods[HUNG_POD]?.hungKilledAt;
  return { replicaSet, pods, restartsDuringReport, outageSeconds, hungRecovery: hung === undefined ? -1 : hung - HANG_AT };
}

// --- Printing ------------------------------------------------------------------------------------

function clock(t: number): string {
  const s = 2 * 3600 + t;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function stamp(t: number): string {
  return `Thu, 24 Dec 2026 ${clock(t)} +0000`;
}

/** pino with `timestamp: pino.stdTimeFunctions.isoTime`. */
function iso(t: number): string {
  return `2026-12-24T${clock(t)}.000Z`;
}

function at(pod: PodNight, t: number): { running: boolean; ready: boolean } {
  return { running: pod.running[t - START] ?? false, ready: pod.ready[t - START] ?? false };
}

/** When the diagnostics are taken: the first moment after LOOK_FROM when one pod is serving again and others are backing off. */
const SNAPSHOT = ((): number => {
  const result = night(CURRENT);
  for (let t = LOOK_FROM; t < REPORT_END; t += 1) {
    const running = result.pods.filter((pod) => at(pod, t).running).length;
    const ready = result.pods.filter((pod) => at(pod, t).ready).length;
    if (ready > 0 && running < REPLICAS) return t;
  }
  return LOOK_FROM;
})();
const SNAPSHOT_HHMM = clock(SNAPSHOT).slice(0, 5);

function restartsCell(pod: PodNight, t: number): string {
  const kills = pod.kills.filter((kill) => kill <= t);
  const last = kills[kills.length - 1];
  // kubectl counts from the last termination's finishedAt, one second after the kill.
  return last === undefined ? '0' : `${kills.length} (${age(t - last - 1)} ago)`;
}

function getPods(n: Night, result: NightResult, t: number): string[] {
  // The current pods were created three days ago; any fix changes the template and rolls out new pods the day before.
  const podAge = n === CURRENT ? '3d' : '16h';
  return table([
    ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'],
    ...result.pods.map((pod) => {
      const now = at(pod, t);
      return [pod.name, now.ready ? '1/1' : '0/1', now.running ? 'Running' : 'CrashLoopBackOff', restartsCell(pod, t), podAge];
    }),
  ]);
}

function probeLine(night: Night): string {
  return night.liveness ? `http-get http://:${APP_PORT}${night.liveness.path} delay=${LIVENESS_DELAY_S}s timeout=${night.liveness.timeoutS}s period=${LIVENESS_PERIOD_S}s #success=1 #failure=${LIVENESS_THRESHOLD}` : '(none)';
}

function aggregated(times: number[], t: number): string {
  const first = times[0];
  const last = times[times.length - 1];
  if (first === undefined || last === undefined) return '-';
  return times.length === 1 ? age(t - last) : `${age(t - last)} (x${times.length} over ${age(t - first)})`;
}

function describe(night: Night, result: NightResult, t: number): string[] {
  const pod = result.pods[0];
  if (!pod) return ['Error from server (NotFound): pods not found'];
  const now = at(pod, t);
  const kills = pod.kills.filter((kill) => kill <= t);
  const lastKill = kills[kills.length - 1];
  const lastStart = [...pod.starts].reverse().find((s) => s <= t);
  const failures = pod.failures.filter((failure) => failure.at <= t);
  const lines = [
    `Name:             ${pod.name}`,
    `Namespace:        ${NAMESPACE}`,
    `Node:             ${pod.node}/10.0.1.${pod.node === 'worker-a' ? 11 : 12}`,
    `IP:               ${pod.ip}`,
    'Containers:',
    '  api:',
    `    Image:          registry.example.com/shop/${APP}:1.4.3`,
    ...(now.running
      ? ['    State:          Running', `      Started:      ${lastStart === undefined ? 'Mon, 21 Dec 2026 09:14:02 +0000' : stamp(lastStart)}`]
      : ['    State:          Waiting', '      Reason:       CrashLoopBackOff']),
    ...(lastKill === undefined
      ? []
      : ['    Last State:     Terminated', '      Reason:       Error', `      Exit Code:    ${EXIT_SIGTERM}`, `      Finished:     ${stamp(lastKill + 1)}`]),
    `    Ready:          ${now.ready ? 'True' : 'False'}`,
    `    Restart Count:  ${kills.length}`,
    '    Limits:',
    `      memory:  ${night.memLimit}`,
    '    Requests:',
    '      cpu:      250m',
    '      memory:   512Mi',
    `    Liveness:   ${probeLine(night)}`,
    `    Readiness:  http-get http://:${APP_PORT}${READINESS.path} delay=${READINESS.initialDelayS}s timeout=${READINESS.timeoutS}s period=${READINESS.periodS}s #success=1 #failure=${READINESS.failureThreshold}`,
    'Events:',
  ];
  const rows: string[][] = [['  Type', 'Reason', 'Age', 'From', 'Message'], ['  ----', '------', '----', '----', '-------']];
  if (failures.length > 0 && night.liveness) {
    const timeouts = failures.filter((failure) => failure.ms !== null).map((failure) => failure.at);
    if (timeouts.length > 0) rows.push(['  Warning', 'Unhealthy', aggregated(timeouts, t), 'kubelet', `Liveness probe failed: Get "http://${pod.ip}:${APP_PORT}${night.liveness.path}": context deadline exceeded (Client.Timeout exceeded while awaiting headers)`]);
  }
  if (kills.length > 0) rows.push(['  Normal', 'Killing', aggregated(kills, t), 'kubelet', 'Container api failed liveness probe, will be restarted']);
  const backoffs = kills.slice(1);
  if (backoffs.length > 0) rows.push(['  Warning', 'BackOff', aggregated(backoffs.map((kill) => kill + 2), t), 'kubelet', `Back-off restarting failed container api in pod ${pod.name}_${NAMESPACE}(6b1f0c2e-8a4d-4c1e-9f57-2d3a1e7c9b40)`]);
  if (rows.length === 2) rows.push(['  ', '', '', '', '<none>']);
  return [...lines, ...table(rows, 2)];
}

function topLines(result: NightResult): string[] {
  return table([['NAME', 'CPU(cores)', 'MEMORY(bytes)'], ...result.pods.map((pod, index) => [pod.name, `${31 + index * 6}m`, `${228 + index * 4}Mi`])]);
}

function previousLogs(night: Night, result: NightResult, t: number): string[] {
  const pod = result.pods[0];
  const kills = pod?.kills.filter((kill) => kill <= t) ?? [];
  const lastKill = kills[kills.length - 1];
  if (!pod || lastKill === undefined) return [`Error from server (BadRequest): previous terminated container "api" in pod "${pod?.name ?? APP}" not found`];
  const startedAt = [...pod.starts].reverse().find((s) => s < lastKill) ?? lastKill - 40;
  const lines = [`{"level":30,"time":"${iso(startedAt)}","msg":"Server listening at http://0.0.0.0:${APP_PORT}"}`];
  for (let probe = startedAt + LIVENESS_DELAY_S; probe <= lastKill; probe += LIVENESS_PERIOD_S) {
    const ms = latency(night.liveness?.path ?? '/livez', probe, false);
    if (probe >= 0 && probe < REPORT_END) lines.push(`{"level":40,"time":"${iso(probe)}","msg":"pg pool exhausted, waiting for a client","totalCount":${POOL_MAX},"idleCount":0,"waitingCount":${14 + (probe % 7)}}`);
    lines.push(`{"level":30,"time":"${iso(probe + Math.round((ms ?? 0) / 1000))}","req":{"method":"GET","url":"${night.liveness?.path ?? '/livez'}","userAgent":"kube-probe/1.31"},"res":{"statusCode":200},"responseTime":${ms ?? 0}}`);
  }
  return lines;
}

const TIMING_CMD = (ip: string) => `kubectl run probe-check -n ${NAMESPACE} --rm -i --restart=Never --image=curlimages/curl -- sh -c 'for p in healthz livez readyz; do curl -s -o /dev/null -w "%{http_code} %{time_total}s  /$p\\n" http://${ip}:${APP_PORT}/$p; done'`;

/** Times the three endpoints of the first pod that is running at `t`, as curl's `-w` prints them. */
function probeTiming(result: NightResult, t: number): string {
  const pod = result.pods.find((candidate) => at(candidate, t).running);
  if (!pod) return shell(TIMING_CMD(IPS[0] ?? ''), ['000 0.001s  /healthz', '000 0.001s  /livez', '000 0.001s  /readyz', 'pod "probe-check" deleted', 'pod shop/probe-check terminated (Error)']);
  const health = latency('/healthz', t, false) ?? 0;
  const live = latency('/livez', t, false) ?? 0;
  return shell(TIMING_CMD(pod.ip), [`200 ${(health / 1000).toFixed(3)}s  /healthz`, `200 ${(live / 1000).toFixed(3)}s  /livez`, `200 ${(live / 1000).toFixed(3)}s  /readyz`, 'pod "probe-check" deleted']);
}

function endpointsLines(result: NightResult, t: number): string[] {
  const ready = result.pods.filter((pod) => at(pod, t).ready).map((pod) => `${pod.ip}:${APP_PORT}`);
  return table([['NAME', 'ENDPOINTS', 'AGE'], [APP, ready.length === 0 ? '<none>' : ready.join(','), '214d']]);
}

function cronLines(t: number): string[] {
  const active = t >= 0 && t < REPORT_END ? 1 : 0;
  return table([
    ['NAME', 'SCHEDULE', 'TIMEZONE', 'SUSPEND', 'ACTIVE', 'LAST SCHEDULE', 'AGE'],
    ['nightly-report', '0 2 * * *', '<none>', 'False', String(active), age(t), '41d'],
  ]);
}

// --- The trace -----------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Shoppers', 'Khách mua hàng'), caption: 'shop.example.com', position: { x: 0, y: 0 } },
  { id: 'svc', kind: 'loadbalancer', label: L(`Service ${APP}`, `Service ${APP}`), caption: 'ClusterIP 10.96.142.37', position: { x: 220, y: 0 } },
  { id: 'api', kind: 'service', label: L(`${APP} pods`, `Các pod ${APP}`), caption: `×${REPLICAS} · :${APP_PORT}`, position: { x: 440, y: 0 } },
  { id: 'kubelet', kind: 'server', label: L('kubelets', 'kubelet'), caption: 'worker-a · worker-b', position: { x: 440, y: 160 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: 'postgres.shop.svc:5432', position: { x: 680, y: 0 } },
  { id: 'cron', kind: 'process', label: L('CronJob nightly-report', 'CronJob nightly-report'), caption: '0 2 * * *', position: { x: 680, y: 160 } },
];

const LINKS: TraceLink[] = [
  { id: 'users-svc', a: 'users', b: 'svc', label: 'HTTPS' },
  { id: 'svc-api', a: 'svc', b: 'api', label: 'TCP 3000' },
  { id: 'kubelet-api', a: 'kubelet', b: 'api', label: L('probes', 'probe') },
  { id: 'api-db', a: 'api', b: 'db', label: 'pg pool' },
  { id: 'cron-db', a: 'cron', b: 'db', label: 'SQL' },
];

function playNight(t: ReturnType<typeof traceBuilder>, n: Night, result: NightResult): void {
  t.phase(L('02:00 · the nightly report', '02:00 · báo cáo hằng đêm'));
  t.hop('cron', 'db', {
    duration: 600,
    title: L('nightly-report starts', 'nightly-report bắt đầu'),
    detail: L(`The CronJob runs its aggregation queries until ${clock(REPORT_END)}. Postgres is saturated: every query checkout-api sends takes many times longer than usual.`, `CronJob chạy các truy vấn tổng hợp tới ${clock(REPORT_END)}. Postgres bị quá tải: mọi truy vấn checkout-api gửi tới đều chậm gấp nhiều lần bình thường.`),
    state: [terminalPanel('cron', `kubectl get cronjob nightly-report -n ${NAMESPACE}`, cronLines(SNAPSHOT))],
  });
  const slow = latency('/healthz', 60, false) ?? 0;
  t.hop('api', 'db', {
    duration: 400,
    status: 'info',
    title: L(`/healthz waits ${(slow / 1000).toFixed(1)}s for a connection`, `/healthz chờ ${(slow / 1000).toFixed(1)}s để có kết nối`),
    detail: L(`\`/healthz\` takes a client from the pool (max ${POOL_MAX}) and runs \`SELECT 1\`. All ${POOL_MAX} clients are busy with slow checkout queries, so it queues. \`/livez\` and \`/readyz\` touch nothing outside the process and still answer in ${latency('/livez', 60, false) ?? 0}ms.`, `\`/healthz\` lấy một client từ pool (tối đa ${POOL_MAX}) rồi chạy \`SELECT 1\`. Cả ${POOL_MAX} client đều bận với các truy vấn checkout chậm, nên nó phải xếp hàng. \`/livez\` và \`/readyz\` không chạm tới gì ngoài tiến trình và vẫn trả lời trong ${latency('/livez', 60, false) ?? 0}ms.`),
  });

  const firstKills = result.pods.map((pod) => pod.kills.find((kill) => kill >= 0)).filter((kill): kill is number => kill !== undefined);
  if (!n.liveness) {
    t.hop('kubelet', 'api', {
      duration: 300,
      status: 'success',
      title: L('No liveness probe', 'Không có liveness probe'),
      detail: L('Nothing restarts the containers. Readiness probes `/readyz` and keeps passing; the pods stay in the Service and answer slowly until the report ends.', 'Không có gì khởi động lại container. Readiness probe gọi `/readyz` và vẫn đạt; các pod ở lại trong Service và trả lời chậm cho tới khi báo cáo kết thúc.'),
    });
  } else if (firstKills.length === 0) {
    t.hop('kubelet', 'api', {
      duration: 300,
      status: 'success',
      title: L(`Liveness ${n.liveness.path}: passing`, `Liveness ${n.liveness.path}: đạt`),
      detail: L(`\`${n.liveness.path}\` answers within ${n.liveness.timeoutS}s, so the kubelet leaves the processes alone. Checkout is slow while the report runs, but it is up.`, `\`${n.liveness.path}\` trả lời trong vòng ${n.liveness.timeoutS}s, nên kubelet để yên các tiến trình. Checkout chậm trong lúc báo cáo chạy, nhưng vẫn hoạt động.`),
    });
  } else {
    t.hop('kubelet', 'api', {
      duration: 300,
      status: 'error',
      title: L(`Liveness ${n.liveness.path}: ${LIVENESS_THRESHOLD} timeouts in a row`, `Liveness ${n.liveness.path}: ${LIVENESS_THRESHOLD} lần timeout liên tiếp`),
      detail: L(
        `The probe gives up after \`timeoutSeconds: ${n.liveness.timeoutS}\`; the handler would have answered 200 after ${(slow / 1000).toFixed(1)}s. After ${LIVENESS_THRESHOLD} failures ${LIVENESS_PERIOD_S}s apart the kubelet kills the container. All three pods share the same database, so all three fail together: first kills at ${firstKills.map(clock).join(', ')}.`,
        `Probe bỏ cuộc sau \`timeoutSeconds: ${n.liveness.timeoutS}\`; handler lẽ ra sẽ trả 200 sau ${(slow / 1000).toFixed(1)}s. Sau ${LIVENESS_THRESHOLD} lần thất bại cách nhau ${LIVENESS_PERIOD_S}s, kubelet giết container. Cả ba pod dùng chung một cơ sở dữ liệu, nên cả ba cùng thất bại: các lần giết đầu tiên lúc ${firstKills.map(clock).join(', ')}.`,
      ),
      state: [terminalPanel('kubelet', `kubectl describe pod ${result.pods[0]?.name ?? ''} -n ${NAMESPACE}`, describe(n, result, SNAPSHOT).slice(-5))],
    });
    t.local('api', {
      duration: 900,
      status: 'error',
      title: L(`${result.restartsDuringReport} restarts, exit code ${EXIT_SIGTERM}`, `${result.restartsDuringReport} lần khởi động lại, exit code ${EXIT_SIGTERM}`),
      detail: L(
        `Each kill is a SIGTERM (exit code ${EXIT_SIGTERM} = 128 + 15, reason \`Error\`), not an OOM kill. A fresh container boots in ${BOOT_S}s, meets the same slow database, and fails its probe again; the kubelet's back-off grows 10s, 20s, 40s… and the pods sit in \`CrashLoopBackOff\` between attempts. Killing a process cannot make the database faster.`,
        `Mỗi lần giết là một SIGTERM (exit code ${EXIT_SIGTERM} = 128 + 15, lý do \`Error\`), không phải OOM kill. Container mới khởi động trong ${BOOT_S}s, gặp lại đúng cơ sở dữ liệu chậm đó và lại trượt probe; back-off của kubelet tăng dần 10s, 20s, 40s… và các pod nằm ở \`CrashLoopBackOff\` giữa các lần thử. Giết tiến trình không thể làm cơ sở dữ liệu nhanh hơn.`,
      ),
      state: [terminalPanel('api', `kubectl get pods -n ${NAMESPACE} -l app=${APP}   # ${clock(SNAPSHOT)}`, getPods(n, result, SNAPSHOT))],
    });
  }
  t.hop('users', 'svc', {
    duration: 300,
    status: result.outageSeconds > 0 ? 'error' : 'success',
    title: result.outageSeconds > 0 ? L(`${result.outageSeconds}s with no endpoints`, `${result.outageSeconds}s không có endpoint`) : L('Always at least one endpoint', 'Luôn còn ít nhất một endpoint'),
    detail:
      result.outageSeconds > 0
        ? L(`A restarting pod is not Ready, so it leaves the Service. With all three cycling, there were ${result.outageSeconds} seconds between 02:00 and 02:20 when no pod was Ready and every checkout failed with 503.`, `Pod đang khởi động lại thì không Ready, nên nó rời khỏi Service. Khi cả ba cùng xoay vòng, có ${result.outageSeconds} giây trong khoảng 02:00 tới 02:20 không có pod nào Ready và mọi lượt thanh toán đều thất bại với 503.`)
        : L('Checkout was slow during the report, but at no point did the Service run out of Ready pods.', 'Checkout chậm trong lúc báo cáo chạy, nhưng không lúc nào Service hết pod Ready.'),
    state: [terminalPanel('svc', `kubectl get endpoints ${APP} -n ${NAMESPACE}   # ${clock(SNAPSHOT)}`, endpointsLines(result, SNAPSHOT))],
  });

  t.phase(L('02:30 · a frozen event loop', '02:30 · event loop bị treo'));
  const hungPod = result.pods[HUNG_POD];
  t.hop('kubelet', 'api', {
    duration: 600,
    status: result.hungRecovery >= 0 && result.hungRecovery <= 60 ? 'success' : 'error',
    title: L(`${hungPod?.name ?? ''} stops answering`, `${hungPod?.name ?? ''} ngừng trả lời`),
    detail:
      result.hungRecovery >= 0
        ? L(`A request with a pathological regex blocks the event loop for good. Readiness takes the pod out of the Service after 15s, and liveness restarts it ${result.hungRecovery}s after the freeze.`, `Một request với regex bệnh lý làm event loop bị chặn vĩnh viễn. Readiness đưa pod ra khỏi Service sau 15s, và liveness khởi động lại nó ${result.hungRecovery}s sau khi bị treo.`)
        : L('A request with a pathological regex blocks the event loop for good. Readiness takes the pod out of the Service, but nothing restarts it: the process is alive and useless, and the Deployment runs on two pods until a human notices.', 'Một request với regex bệnh lý làm event loop bị chặn vĩnh viễn. Readiness đưa pod ra khỏi Service, nhưng không gì khởi động lại nó: tiến trình còn sống mà vô dụng, và Deployment chạy với hai pod cho tới khi có người để ý.'),
  });
}

function finish(t: ReturnType<typeof traceBuilder>, result: NightResult): Trace {
  const ok = result.restartsDuringReport === 0 && result.hungRecovery >= 0 && result.hungRecovery <= 60;
  return t.build(
    {
      ok,
      code: ok ? 'probes-right' : result.restartsDuringReport > 0 ? 'restart-storm' : 'hung-pod-kept',
      summary: ok
        ? L(`No restarts during the report and the frozen pod was restarted after ${result.hungRecovery}s.`, `Không có lần khởi động lại nào trong lúc báo cáo chạy và pod bị treo được khởi động lại sau ${result.hungRecovery}s.`)
        : result.restartsDuringReport > 0
          ? L(`${result.restartsDuringReport} liveness restarts during the report and ${result.outageSeconds}s with no Ready pod.`, `${result.restartsDuringReport} lần khởi động lại do liveness trong lúc báo cáo chạy và ${result.outageSeconds}s không có pod nào Ready.`)
          : L('No restarts during the report, but the frozen pod was never restarted.', 'Không có lần khởi động lại nào trong lúc báo cáo chạy, nhưng pod bị treo không bao giờ được khởi động lại.'),
    },
    { restarts: result.restartsDuringReport, outageSeconds: result.outageSeconds, hungRecovery: result.hungRecovery },
  );
}

function builder(id: string) {
  return traceBuilder({ id, title: L('The 2 a.m. restart storm', 'Cơn bão restart lúc 2 giờ sáng'), nodes: NODES, links: LINKS, lanes: ['users', 'svc', 'api', 'kubelet', 'db', 'cron'] });
}

// --- Fixes ---------------------------------------------------------------------------------------

type Fix = 'memory' | 'rollout-restart' | 'timeout' | 'remove-liveness' | 'livez';

const FIXES: Record<Fix, { night: Night; command: string }> = {
  memory: { night: { ...CURRENT, memLimit: '1Gi' }, command: `kubectl set resources deployment/${APP} -n ${NAMESPACE} -c api --limits=memory=1Gi` },
  'rollout-restart': { night: { ...CURRENT, restartedAt: '2026-12-24T09:12:40Z' }, command: `kubectl rollout restart deployment/${APP} -n ${NAMESPACE}` },
  timeout: { night: { ...CURRENT, liveness: { path: '/healthz', timeoutS: 3 } }, command: `kubectl patch deployment ${APP} -n ${NAMESPACE} --type=json -p '[{"op":"replace","path":"/spec/template/spec/containers/0/livenessProbe/timeoutSeconds","value":3}]'` },
  'remove-liveness': { night: { memLimit: CURRENT.memLimit }, command: `kubectl patch deployment ${APP} -n ${NAMESPACE} --type=json -p '[{"op":"remove","path":"/spec/template/spec/containers/0/livenessProbe"}]'` },
  livez: { night: { ...CURRENT, liveness: { path: '/livez', timeoutS: 1 } }, command: `kubectl patch deployment ${APP} -n ${NAMESPACE} --type=json -p '[{"op":"replace","path":"/spec/template/spec/containers/0/livenessProbe/httpGet/path","value":"/livez"}]'` },
};

const FIX_IDS = Object.keys(FIXES) as Fix[];

function feedbackFor(fix: Fix, result: NightResult): LocalizedText {
  const slow = ((latency('/healthz', 60, false) ?? 0) / 1000).toFixed(1);
  switch (fix) {
    case 'memory':
      return L(
        `Still ${result.restartsDuringReport} restarts. Nothing here was about memory: \`Last State\` says reason \`Error\` with exit code ${EXIT_SIGTERM} (SIGTERM from the kubelet), and the events say "failed liveness probe". An OOM kill reads reason \`OOMKilled\`, exit code 137, and \`kubectl top\` shows about 230Mi of a 512Mi limit.`,
        `Vẫn ${result.restartsDuringReport} lần khởi động lại. Chuyện này không liên quan gì tới bộ nhớ: \`Last State\` ghi lý do \`Error\` với exit code ${EXIT_SIGTERM} (SIGTERM từ kubelet), và event ghi "failed liveness probe". Một lần OOM kill sẽ ghi lý do \`OOMKilled\`, exit code 137, và \`kubectl top\` cho thấy khoảng 230Mi trên limit 512Mi.`,
      );
    case 'rollout-restart':
      return L(
        `The rollout replaced every pod (new ReplicaSet \`${result.replicaSet}\`), but the new pods carry the same probe. At 02:00 the report ran again and they restarted ${result.restartsDuringReport} times. Restarting is what the kubelet was already doing; it is the problem, not the cure.`,
        `Lượt rollout đã thay mọi pod (ReplicaSet mới \`${result.replicaSet}\`), nhưng pod mới mang đúng probe cũ. Lúc 02:00 báo cáo lại chạy và chúng khởi động lại ${result.restartsDuringReport} lần. Khởi động lại chính là việc kubelet vẫn đang làm; nó là vấn đề, không phải cách chữa.`,
      );
    case 'timeout':
      return L(
        `\`/healthz\` waits ${slow}s for a pool client while the report runs, which is still over 3s: ${result.restartsDuringReport} restarts. A bigger number would only move the line until the next slower night, and the probe would still be measuring the database. A liveness probe should fail only when restarting this container would help.`,
        `Trong lúc báo cáo chạy, \`/healthz\` chờ ${slow}s để có client từ pool, vẫn vượt 3s: ${result.restartsDuringReport} lần khởi động lại. Tăng con số lên nữa chỉ dời vạch tới đêm nào đó chậm hơn, và probe vẫn đang đo cơ sở dữ liệu. Liveness probe chỉ nên thất bại khi khởi động lại container này thực sự có ích.`,
      );
    case 'remove-liveness':
      return L(
        'The night was quiet: no restarts. But at 02:30 the frozen pod was never restarted. Readiness took it out of the Service, so it served nothing and nobody restarted it; you lost a third of capacity silently. Without a liveness probe the kubelet only restarts a container whose process exits.',
        'Đêm trôi qua êm: không có lần khởi động lại nào. Nhưng lúc 02:30 pod bị treo không bao giờ được khởi động lại. Readiness đưa nó ra khỏi Service, nên nó không phục vụ gì và cũng chẳng ai khởi động lại nó; bạn mất một phần ba công suất mà không hay biết. Không có liveness probe, kubelet chỉ khởi động lại container khi tiến trình thoát.',
      );
    case 'livez':
      return L(
        `Fixed. \`/livez\` answers as long as the event loop runs, so the slow database no longer restarts anything (0 restarts, checkout slow but up), and the frozen pod at 02:30 fails it and is restarted after ${result.hungRecovery}s. Keep dependency checks out of liveness; if you want traffic withheld while the database is down, that belongs in readiness, and only when another pod could serve instead.`,
        `Đã sửa xong. \`/livez\` trả lời chừng nào event loop còn chạy, nên cơ sở dữ liệu chậm không còn làm khởi động lại thứ gì (0 lần, checkout chậm nhưng vẫn chạy), còn pod bị treo lúc 02:30 thì trượt probe và được khởi động lại sau ${result.hungRecovery}s. Đừng đưa kiểm tra phụ thuộc vào liveness; nếu muốn ngừng nhận traffic khi cơ sở dữ liệu sập, việc đó thuộc về readiness, và chỉ khi có pod khác phục vụ thay được.`,
      );
  }
}

function attemptFix(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const { night: n, command } = FIXES[fix];
  const result = night(n);
  const t = builder(`k8s-restart-storm-${fix}`);
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  t.local('api', {
    duration: 600,
    title: same(command.length > 90 ? `${command.slice(0, 87)}…` : command),
    detail: L(`The Deployment's pod template changes, so it rolls out new ReplicaSet \`${result.replicaSet}\`. Then the next night runs.`, `Pod template của Deployment thay đổi, nên nó rollout ReplicaSet mới \`${result.replicaSet}\`. Rồi đêm tiếp theo diễn ra.`),
    state: [terminalPanel('api', command, [`deployment.apps/${APP} ${fix === 'rollout-restart' ? 'restarted' : fix === 'memory' ? 'resource requirements updated' : 'patched'}`])],
  });
  playNight(t, n, result);
  return { trace: finish(t, result), feedback: feedbackFor(fix, result) };
}

function symptom(): Trace {
  const result = night(CURRENT);
  const t = builder('k8s-restart-storm');
  playNight(t, CURRENT, result);
  return finish(t, result);
}

// --- Diagnostics: all read the last night, as it stood at SNAPSHOT -----------------------------------

function tonight(): NightResult {
  return night(CURRENT);
}

export const restartStorm: ChallengeDefinition = {
  brief: L(
    'Every night since the 1.4.x releases, checkout fails for a quarter of an hour around 02:00. The on-call engineer is paged with `KubePodCrashLooping` for all three checkout-api pods, and by 02:20 everything is green again on its own. The pods have `requests.memory: 512Mi` and `limits.memory: 512Mi`, a liveness probe on `/healthz` and a readiness probe on `/readyz`. The current theory in the incident channel is "memory leak, raise the limit".',
    'Từ các bản phát hành 1.4.x, đêm nào checkout cũng hỏng khoảng mười lăm phút quanh 02:00. Kỹ sư trực bị gọi dậy bởi cảnh báo `KubePodCrashLooping` cho cả ba pod checkout-api, và tới 02:20 mọi thứ tự xanh trở lại. Pod có `requests.memory: 512Mi` và `limits.memory: 512Mi`, một liveness probe vào `/healthz` và một readiness probe vào `/readyz`. Giả thuyết hiện tại trong kênh sự cố là "rò rỉ bộ nhớ, tăng limit lên".',
  ),
  objective: L(
    'No checkout-api container restarts while the nightly report runs, and a pod whose process hangs is still restarted within a minute.',
    'Không container checkout-api nào khởi động lại trong lúc báo cáo hằng đêm chạy, và một pod có tiến trình bị treo vẫn được khởi động lại trong vòng một phút.',
  ),
  symptom,
  diagnostics: [
    { id: 'pods', label: L(`The pods at ${SNAPSHOT_HHMM}`, `Các pod lúc ${SNAPSHOT_HHMM}`), command: `kubectl get pods -n ${NAMESPACE} -l app=${APP}`, run: () => shell(`kubectl get pods -n ${NAMESPACE} -l app=${APP}`, getPods(CURRENT, tonight(), SNAPSHOT)) },
    {
      id: 'describe',
      label: L('Why the first pod last stopped', 'Vì sao pod đầu tiên dừng lần gần nhất'),
      command: `kubectl describe pod <first pod> -n ${NAMESPACE}`,
      run: () => {
        const result = tonight();
        return shell(`kubectl describe pod ${result.pods[0]?.name ?? ''} -n ${NAMESPACE}`, describe(CURRENT, result, SNAPSHOT));
      },
    },
    { id: 'top', label: L('Memory actually used', 'Bộ nhớ thực sự đang dùng'), command: `kubectl top pod -n ${NAMESPACE} -l app=${APP}`, run: () => shell(`kubectl top pod -n ${NAMESPACE} -l app=${APP}`, topLines(tonight())) },
    {
      id: 'logs',
      label: L('Logs of the container that was killed', 'Log của container đã bị giết'),
      command: `kubectl logs <first pod> -n ${NAMESPACE} --previous`,
      run: () => {
        const result = tonight();
        return shell(`kubectl logs ${result.pods[0]?.name ?? ''} -n ${NAMESPACE} --previous`, previousLogs(CURRENT, result, SNAPSHOT));
      },
    },
    {
      id: 'timing',
      label: L('Time the health endpoints from a debug pod', 'Đo thời gian các endpoint health từ một pod debug'),
      command: TIMING_CMD('<running pod IP>'),
      run: () => probeTiming(tonight(), SNAPSHOT),
    },
    { id: 'endpoints', label: L('What the Service can send traffic to', 'Service có thể gửi traffic tới đâu'), command: `kubectl get endpoints ${APP} -n ${NAMESPACE}`, run: () => shell(`kubectl get endpoints ${APP} -n ${NAMESPACE}`, endpointsLines(tonight(), SNAPSHOT)) },
    { id: 'cron', label: L('What else runs at 02:00', 'Còn gì chạy lúc 02:00'), command: `kubectl get cronjob -n ${NAMESPACE}`, run: () => shell(`kubectl get cronjob -n ${NAMESPACE}`, cronLines(SNAPSHOT)) },
  ],
  fixes: [
    { id: 'memory', label: L('Raise `limits.memory` to `1Gi`', 'Tăng `limits.memory` lên `1Gi`') },
    { id: 'rollout-restart', label: same(`kubectl rollout restart deployment/${APP}`) },
    { id: 'timeout', label: L('Raise the liveness probe\'s `timeoutSeconds` from 1 to 3', 'Tăng `timeoutSeconds` của liveness probe từ 1 lên 3') },
    { id: 'remove-liveness', label: L('Remove the liveness probe; readiness is enough', 'Bỏ liveness probe; readiness là đủ') },
    { id: 'livez', label: L('Point the liveness probe at `/livez`, which checks only the process', 'Trỏ liveness probe sang `/livez`, endpoint chỉ kiểm tra chính tiến trình') },
  ],
  attempt(fixId) {
    if (!FIX_IDS.includes(fixId as Fix)) return { solved: false, trace: symptom(), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { trace, feedback } = attemptFix(fixId as Fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Read `Last State` in `kubectl describe pod`. Which reason and exit code does an OOM kill leave, and which does this one show?', 'Hãy đọc `Last State` trong `kubectl describe pod`. Một lần OOM kill để lại lý do và exit code nào, còn ở đây là gì?'),
    L(`The probe times out after 1s. How long does \`/healthz\` take at ${SNAPSHOT_HHMM}, and what is it waiting for?`, `Probe hết thời gian chờ sau 1s. Lúc ${SNAPSHOT_HHMM}, \`/healthz\` mất bao lâu, và nó đang chờ điều gì?`),
    L('Ask what each probe is for: would restarting this container make the database faster? Which endpoint only tells you the process itself is stuck?', 'Hãy tự hỏi mỗi probe dùng để làm gì: khởi động lại container này có làm cơ sở dữ liệu nhanh hơn không? Endpoint nào chỉ cho biết chính tiến trình đang bị kẹt?'),
  ],
  solution: L(
    `The liveness probe calls \`/healthz\`, and \`/healthz\` borrows a Postgres connection to run \`SELECT 1\`. At 02:00 the \`nightly-report\` CronJob saturates the database, the pool of ${POOL_MAX} is always busy, and \`/healthz\` takes about 3.4s to answer 200. The probe's \`timeoutSeconds: 1\` turns that into a failure; after three in a row the kubelet sends SIGTERM (exit code ${EXIT_SIGTERM}, reason \`Error\`) to a perfectly healthy process. The new container meets the same database, fails again, and the kubelet's growing back-off shows up as \`CrashLoopBackOff\`. Because all replicas share the dependency they fail together, the Service loses every endpoint and checkout returns 503 until the report ends. Memory is a red herring (\`kubectl top\` shows ~230Mi of 512Mi, and an OOM kill would read \`OOMKilled\`, exit code 137). A rollout restart changes nothing, a longer timeout only moves the threshold, and removing liveness leaves a frozen process running forever. Point liveness at \`/livez\`, which only proves the event loop is alive: restarts then happen exactly when a restart helps.`,
    `Liveness probe gọi \`/healthz\`, và \`/healthz\` mượn một kết nối Postgres để chạy \`SELECT 1\`. Lúc 02:00, CronJob \`nightly-report\` làm cơ sở dữ liệu quá tải, pool ${POOL_MAX} kết nối lúc nào cũng bận, và \`/healthz\` mất khoảng 3.4s mới trả 200. \`timeoutSeconds: 1\` của probe biến điều đó thành thất bại; sau ba lần liên tiếp, kubelet gửi SIGTERM (exit code ${EXIT_SIGTERM}, lý do \`Error\`) tới một tiến trình hoàn toàn khoẻ mạnh. Container mới gặp lại đúng cơ sở dữ liệu đó, lại thất bại, và back-off ngày càng dài của kubelet hiện ra thành \`CrashLoopBackOff\`. Vì mọi replica dùng chung phụ thuộc này nên chúng cùng hỏng, Service mất hết endpoint và checkout trả 503 cho tới khi báo cáo xong. Bộ nhớ là manh mối giả (\`kubectl top\` cho thấy ~230Mi trên 512Mi, và OOM kill sẽ ghi \`OOMKilled\`, exit code 137). Rollout restart không thay đổi gì, tăng timeout chỉ dời ngưỡng, còn bỏ liveness thì để một tiến trình bị treo chạy mãi. Hãy trỏ liveness sang \`/livez\`, endpoint chỉ chứng minh event loop còn sống: khi đó việc khởi động lại chỉ xảy ra đúng lúc nó có ích.`,
  ),
};
