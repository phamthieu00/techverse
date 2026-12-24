import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { GOOD_SHA, IMAGE_REPO, LINKS, LIVE_SHA, NEW_REPLICA_SET, NODES, OLD_REPLICA_SET, SERVICE } from './scenarios';

/**
 * Challenge: the deploy job of pipeline #1851 times out. The new version of
 * checkout-api starts fine, but its readiness probe still asks for a path the
 * release no longer serves, so no new pod ever becomes Ready and the rolling
 * update (maxSurge 1, maxUnavailable 0) waits forever. Every diagnostic below
 * is rendered from `release()`'s state, not written by hand.
 */

const REPLICAS = 3;
const PIPELINE = 1851;
/** Deployment default: `spec.progressDeadlineSeconds: 600`. */
const PROGRESS_DEADLINE_S = 600;
/** Pull, create and start the container, before the first probe is allowed. */
const START_S = 8;
const PORT = 8080;
const KUBE_VERSION = '1.30';

/** HTTP routes each version of the service answers. */
const OLD_ROUTES = ['/healthz', '/api/orders', '/metrics'];
const NEW_ROUTES = ['/livez', '/readyz', '/api/orders', '/metrics'];

/** What this release contains on top of production, as `git log` would list it. */
const RELEASE_COMMITS = [
  { sha: GOOD_SHA, message: 'fix: round order totals to whole cents', files: [['src/cart/total.ts', '4 ++--']] },
  { sha: 'b3d0a5e', message: 'refactor(health): serve liveness and readiness separately', files: [['src/server.ts', '6 +++---'], ['src/health.ts', '21 +++++++++++------']] },
];

const OLD_PODS = ['2xkqp', '9wlrc', 'tq4nd'].map((suffix) => `${OLD_REPLICA_SET}-${suffix}`);
const NEW_PODS = ['h7tmz', 'p2vbx', 'k8sjd'].map((suffix) => `${NEW_REPLICA_SET}-${suffix}`);

export interface ReadinessProbe {
  path: string;
  initialDelaySeconds: number;
  periodSeconds: number;
  timeoutSeconds: number;
  successThreshold: number;
  failureThreshold: number;
}

export interface ReleaseSetup {
  probe: ReadinessProbe | null;
  /** `kubectl rollout status --timeout`, in seconds. */
  timeoutS: number;
  /** Run `kubectl rollout undo` once the rollout has failed. */
  undo: boolean;
}

const BROKEN_PROBE: ReadinessProbe = { path: '/healthz', initialDelaySeconds: 5, periodSeconds: 10, timeoutSeconds: 1, successThreshold: 1, failureThreshold: 3 };
const BROKEN: ReleaseSetup = { probe: BROKEN_PROBE, timeoutS: 120, undo: false };

const SETUPS: Record<string, ReleaseSetup> = {
  'longer-timeout': { ...BROKEN, timeoutS: 900 },
  'initial-delay': { ...BROKEN, probe: { ...BROKEN_PROBE, initialDelaySeconds: 30 } },
  'remove-probe': { ...BROKEN, probe: null },
  'rollout-undo': { ...BROKEN, undo: true },
  'probe-path': { ...BROKEN, probe: { ...BROKEN_PROBE, path: '/readyz' } },
};

function httpStatus(routes: string[], path: string): number {
  return routes.includes(path) ? 200 : 404;
}

type ReleaseCode = 'rolled-out' | 'unguarded' | 'timeout' | 'progress-deadline' | 'rolled-back';

interface ReleaseResult {
  code: ReleaseCode;
  /** The probe's answer from the new version. */
  probeStatus: number | null;
  /** Seconds `kubectl rollout status` waited. */
  waitedS: number;
  /** Failed probes against the first new pod while it waited. */
  probeFailures: number;
  /** Seconds for one new pod to go from created to Ready. */
  readyAfterS: number;
  newReady: number;
  servingSha: string;
  trace: Trace;
}

function podsPanel(rows: string[][]): StatePanel {
  return { id: 'pods', nodeId: 'cluster', title: L(`Pods of deployment/${SERVICE}`, `Các pod của deployment/${SERVICE}`), columns: ['pod', L('version', 'phiên bản'), 'READY', 'STATUS'], rows };
}

function probePanel(probe: ReadinessProbe | null): StatePanel {
  return {
    id: 'probe',
    nodeId: 'cluster',
    title: L('readinessProbe in the pod template', 'readinessProbe trong pod template'),
    rows: probe
      ? [
          { label: 'httpGet', value: `${probe.path} :${PORT}` },
          { label: 'initialDelaySeconds', value: String(probe.initialDelaySeconds) },
          { label: 'periodSeconds', value: String(probe.periodSeconds) },
          { label: 'failureThreshold', value: String(probe.failureThreshold) },
        ]
      : [{ label: 'readinessProbe', value: L('(none)', '(không có)'), changed: true }],
  };
}

export function release(setup: ReleaseSetup): ReleaseResult {
  const t = traceBuilder({
    id: 'devops-stuck-rollout',
    title: L(`Pipeline #${PIPELINE}: deploying ${GOOD_SHA}`, `Pipeline #${PIPELINE}: triển khai ${GOOD_SHA}`),
    nodes: NODES,
    links: LINKS,
    lanes: ['package', 'deploy', 'registry', 'cluster'],
  });
  const { probe } = setup;
  const oldRows = OLD_PODS.map((pod) => [pod, LIVE_SHA, '1/1', 'Running']);

  t.phase(L('Deploy', 'Triển khai'));
  t.hop('package', 'deploy', {
    duration: 1500,
    title: L('Deploy job starts', 'Bắt đầu job deploy'),
    detail: L(`Build, test and package passed for ${GOOD_SHA}; the image ${SERVICE}:${GOOD_SHA} is in the registry.`, `Build, test và package đều qua cho ${GOOD_SHA}; image ${SERVICE}:${GOOD_SHA} đã nằm trong registry.`),
  });
  t.hop('deploy', 'cluster', {
    duration: 600,
    title: same(`kubectl set image deployment/${SERVICE} api=${IMAGE_REPO}:${GOOD_SHA}`),
    detail: L(
      `The pod template changes, so the controller creates ReplicaSet ${NEW_REPLICA_SET}. With maxSurge 1 and maxUnavailable 0 it adds one new pod and will not remove an old one until that pod is Ready.`,
      `Pod template thay đổi, nên controller tạo ReplicaSet ${NEW_REPLICA_SET}. Với maxSurge 1 và maxUnavailable 0, nó thêm một pod mới và sẽ không gỡ pod cũ nào cho tới khi pod đó Ready.`,
    ),
    state: [probePanel(probe)],
  });
  t.hop('registry', 'cluster', { duration: 6000, title: L('Image pull', 'Kéo image'), detail: L(`The kubelet pulls ${SERVICE}:${GOOD_SHA} for ${NEW_PODS[0]}.`, `kubelet kéo ${SERVICE}:${GOOD_SHA} về cho ${NEW_PODS[0]}.`) });
  t.local('cluster', {
    duration: 2000,
    title: L('Container started', 'Container đã khởi động'),
    detail: L(`The process starts and listens on :${PORT}. Running is not the same as Ready: the Service only sends traffic to pods whose readiness probe succeeds.`, `Tiến trình khởi động và lắng nghe ở :${PORT}. Running không đồng nghĩa với Ready: Service chỉ gửi traffic tới những pod có readiness probe thành công.`),
    state: [podsPanel([...oldRows, [NEW_PODS[0] ?? '', GOOD_SHA, '0/1', 'Running']])],
  });

  const status = probe ? httpStatus(NEW_ROUTES, probe.path) : null;
  const readyAfterS = START_S + (probe ? probe.initialDelaySeconds : 0);
  const budgetS = Math.min(setup.timeoutS, PROGRESS_DEADLINE_S);
  let code: ReleaseCode;
  let waitedS: number;
  let probeFailures = 0;
  let newReady = 0;
  let servingSha = LIVE_SHA;

  if (status === null || status < 400) {
    // One pod at a time: each new pod must become Ready before an old one goes.
    const totalS = readyAfterS * REPLICAS + 3;
    waitedS = totalS;
    newReady = REPLICAS;
    servingSha = GOOD_SHA;
    code = probe ? 'rolled-out' : 'unguarded';
    t.local('cluster', {
      duration: readyAfterS * 1000,
      status: probe ? 'success' : 'info',
      title: probe ? same(`GET ${probe.path} → ${status}`) : L('Ready without a check', 'Ready mà không kiểm tra gì'),
      detail: probe
        ? L(`The kubelet's probe gets ${status} from ${probe.path}, so the pod is Ready ${readyAfterS} s after it was created and joins the Service.`, `Probe của kubelet nhận ${status} từ ${probe.path}, nên pod Ready sau ${readyAfterS} giây kể từ lúc được tạo và được đưa vào Service.`)
        : L('With no readiness probe, a pod counts as Ready the moment its container starts, whether or not the application can serve yet.', 'Không có readiness probe thì pod được tính là Ready ngay khi container khởi động, bất kể ứng dụng đã phục vụ được hay chưa.'),
    });
    t.local('cluster', {
      duration: (totalS - readyAfterS) * 1000,
      status: 'success',
      title: same('Rolling update'),
      detail: L(`The same happens for the other two pods, one at a time, while the old ReplicaSet is scaled down to 0.`, `Hai pod còn lại cũng lần lượt như vậy, từng pod một, trong khi ReplicaSet cũ được scale về 0.`),
      state: [podsPanel(NEW_PODS.map((pod) => [pod, GOOD_SHA, '1/1', 'Running']))],
    });
    t.hop('cluster', 'deploy', {
      duration: 400,
      status: probe ? 'success' : 'info',
      title: same('kubectl rollout status'),
      detail: L(`deployment "${SERVICE}" successfully rolled out, after ${totalS} s. The deploy job exits with code 0.`, `deployment "${SERVICE}" successfully rolled out, sau ${totalS} giây. Job deploy kết thúc với exit code 0.`),
    });
  } else {
    const firstProbeS = readyAfterS;
    probeFailures = budgetS >= firstProbeS ? Math.floor((budgetS - firstProbeS) / (probe?.periodSeconds ?? 10)) + 1 : 0;
    waitedS = budgetS;
    code = setup.timeoutS < PROGRESS_DEADLINE_S ? 'timeout' : 'progress-deadline';
    t.local('cluster', {
      duration: budgetS * 1000,
      status: 'error',
      title: same(`GET ${probe?.path ?? ''} → ${status}`),
      detail: L(
        `Every ${probe?.periodSeconds ?? 10} s the kubelet probes the new pod and gets ${status}: ${probeFailures} failures in ${budgetS} s. The pod never becomes Ready, so with maxUnavailable 0 the controller never removes an old pod and never creates the next new one. Users are fine: the Service still sends them to the ${REPLICAS} old pods.`,
        `Cứ mỗi ${probe?.periodSeconds ?? 10} giây kubelet lại probe pod mới và nhận về ${status}: ${probeFailures} lần thất bại trong ${budgetS} giây. Pod không bao giờ Ready, nên với maxUnavailable 0 controller không bao giờ gỡ pod cũ nào và cũng không tạo pod mới tiếp theo. Người dùng không sao: Service vẫn đưa họ tới ${REPLICAS} pod cũ.`,
      ),
      state: [podsPanel([...oldRows, [NEW_PODS[0] ?? '', GOOD_SHA, '0/1', 'Running']])],
    });
    t.hop('cluster', 'deploy', {
      duration: 400,
      status: 'error',
      title: same('kubectl rollout status'),
      detail:
        code === 'timeout'
          ? L(`After ${budgetS} s: error: timed out waiting for the condition. The deploy job exits with code 1 and pipeline #${PIPELINE} is red.`, `Sau ${budgetS} giây: error: timed out waiting for the condition. Job deploy kết thúc với exit code 1 và pipeline #${PIPELINE} đỏ.`)
          : L(`After ${PROGRESS_DEADLINE_S} s the Deployment reports Progressing=False, reason ProgressDeadlineExceeded, and kubectl prints: error: deployment "${SERVICE}" exceeded its progress deadline. Waiting longer changes nothing.`, `Sau ${PROGRESS_DEADLINE_S} giây Deployment báo Progressing=False, lý do ProgressDeadlineExceeded, và kubectl in ra: error: deployment "${SERVICE}" exceeded its progress deadline. Chờ lâu hơn cũng không thay đổi gì.`),
    });
    if (setup.undo) {
      code = 'rolled-back';
      t.hop('deploy', 'cluster', {
        duration: 600,
        title: same(`kubectl rollout undo deployment/${SERVICE}`),
        detail: L(`The pod template goes back to ${LIVE_SHA}; ${NEW_REPLICA_SET} is scaled to 0 and its unready pod is deleted. Production is exactly as before, and ${GOOD_SHA} is not released.`, `Pod template quay về ${LIVE_SHA}; ${NEW_REPLICA_SET} được scale về 0 và pod chưa Ready của nó bị xoá. Production y như trước, còn ${GOOD_SHA} không được phát hành.`),
        state: [podsPanel(oldRows)],
      });
    }
  }

  const summaries: Record<ReleaseCode, LocalizedText> = {
    'rolled-out': L(`${GOOD_SHA} serves on all ${REPLICAS} pods, each admitted by its readiness probe.`, `${GOOD_SHA} phục vụ trên cả ${REPLICAS} pod, pod nào cũng được readiness probe cho qua.`),
    unguarded: L(`The rollout finished, but with no readiness probe a pod gets traffic the moment it starts, even if it cannot serve yet.`, `Rollout hoàn tất, nhưng không có readiness probe thì pod nhận traffic ngay khi khởi động, kể cả khi nó chưa phục vụ được.`),
    timeout: L(`The rollout is stuck at 0 of ${REPLICAS} new pods Ready and the deploy job timed out after ${waitedS} s.`, `Rollout kẹt ở 0/${REPLICAS} pod mới Ready và job deploy hết thời gian chờ sau ${waitedS} giây.`),
    'progress-deadline': L(`The rollout exceeded its ${PROGRESS_DEADLINE_S} s progress deadline with 0 of ${REPLICAS} new pods Ready.`, `Rollout vượt quá progress deadline ${PROGRESS_DEADLINE_S} giây với 0/${REPLICAS} pod mới Ready.`),
    'rolled-back': L(`Rolled back: production runs ${LIVE_SHA} again and ${GOOD_SHA} is not released.`, `Đã rollback: production chạy lại ${LIVE_SHA} và ${GOOD_SHA} không được phát hành.`),
  };
  const trace = t.build({ ok: code === 'rolled-out', code, summary: summaries[code] }, { code, probeStatus: status ?? 0, waitedS, probeFailures, newReady, servingSha });
  return { code, probeStatus: status, waitedS, probeFailures, readyAfterS, newReady, servingSha, trace };
}

// --- Diagnostics, rendered from the broken release ------------------------------------------

function age(seconds: number): string {
  return seconds < 120 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`;
}

function rolloutStatusOutput(result: ReleaseResult): string {
  const lines = [`$ kubectl rollout status deployment/${SERVICE} --timeout=${BROKEN.timeoutS}s`];
  lines.push(`Waiting for deployment "${SERVICE}" rollout to finish: 1 out of ${REPLICAS} new replicas have been updated...`);
  lines.push(result.code === 'progress-deadline' ? `error: deployment "${SERVICE}" exceeded its progress deadline` : 'error: timed out waiting for the condition');
  return lines.join('\n');
}

function getPodsOutput(result: ReleaseResult): string {
  const rows = [
    ...OLD_PODS.map((pod) => [pod, '1/1', 'Running', '0', '3d']),
    [NEW_PODS[0] ?? '', `${result.newReady > 0 ? 1 : 0}/1`, 'Running', '0', age(result.waitedS)],
  ];
  const head = ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'];
  const widths = head.map((column, index) => Math.max(column.length, ...rows.map((row) => (row[index] ?? '').length)) + 3);
  const line = (cells: string[]) => cells.map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0))).join('');
  return [`$ kubectl get pods -l app=${SERVICE}`, line(head), ...rows.map(line)].join('\n');
}

function describeOutput(result: ReleaseResult): string {
  const probe = BROKEN.probe ?? BROKEN_PROBE;
  const pod = NEW_PODS[0] ?? '';
  const lastProbe = result.readyAfterS + (result.probeFailures - 1) * probe.periodSeconds;
  const sinceLast = Math.max(0, result.waitedS - lastProbe);
  const span = Math.max(0, lastProbe - result.readyAfterS);
  return [
    `$ kubectl describe pod ${pod}`,
    `Name:         ${pod}`,
    `Namespace:    shop`,
    `Status:       Running`,
    `Containers:`,
    `  api:`,
    `    Image:          ${IMAGE_REPO}:${GOOD_SHA}`,
    `    Port:           ${PORT}/TCP`,
    `    State:          Running`,
    `    Ready:          ${result.newReady > 0 ? 'True' : 'False'}`,
    `    Restart Count:  0`,
    `    Readiness:      http-get http://:${PORT}${probe.path} delay=${probe.initialDelaySeconds}s timeout=${probe.timeoutSeconds}s period=${probe.periodSeconds}s #success=${probe.successThreshold} #failure=${probe.failureThreshold}`,
    `Conditions:`,
    `  Type              Status`,
    `  Ready             ${result.newReady > 0 ? 'True' : 'False'}`,
    `  ContainersReady   ${result.newReady > 0 ? 'True' : 'False'}`,
    `Events:`,
    `  Type     Reason     Age                From     Message`,
    `  ----     ------     ----               ----     -------`,
    `  Normal   Pulled     ${age(result.waitedS).padEnd(18)} kubelet  Successfully pulled image "${IMAGE_REPO}:${GOOD_SHA}"`,
    `  Normal   Started    ${age(result.waitedS - START_S).padEnd(18)} kubelet  Started container api`,
    `  Warning  Unhealthy  ${`${age(sinceLast)} (x${result.probeFailures} over ${age(span)})`.padEnd(18)} kubelet  Readiness probe failed: HTTP probe failed with statuscode: ${result.probeStatus ?? 0}`,
  ].join('\n');
}

function logsOutput(result: ReleaseResult): string {
  const probe = BROKEN.probe ?? BROKEN_PROBE;
  const shown = Math.min(4, result.probeFailures);
  const lines = [`$ kubectl logs ${NEW_PODS[0] ?? ''} --tail=${shown + 1}`, `{"level":"info","msg":"checkout-api ${GOOD_SHA} listening","port":${PORT}}`];
  for (let index = 0; index < shown; index += 1) {
    lines.push(`{"level":"info","method":"GET","path":"${probe.path}","status":${httpStatus(NEW_ROUTES, probe.path)},"ua":"kube-probe/${KUBE_VERSION}"}`);
  }
  return lines.join('\n');
}

function probeJsonOutput(): string {
  const probe = BROKEN.probe ?? BROKEN_PROBE;
  const json = {
    failureThreshold: probe.failureThreshold,
    httpGet: { path: probe.path, port: PORT, scheme: 'HTTP' },
    initialDelaySeconds: probe.initialDelaySeconds,
    periodSeconds: probe.periodSeconds,
    successThreshold: probe.successThreshold,
    timeoutSeconds: probe.timeoutSeconds,
  };
  return [`$ kubectl get deployment ${SERVICE} -o jsonpath='{.spec.template.spec.containers[0].readinessProbe}'`, JSON.stringify(json)].join('\n');
}

function gitLogOutput(): string {
  const lines = [`$ git log --stat --format='%h %s' ${LIVE_SHA}..${GOOD_SHA}`];
  for (const commit of RELEASE_COMMITS) {
    lines.push(`${commit.sha} ${commit.message}`);
    for (const [file, stat] of commit.files) lines.push(` ${file} | ${stat}`);
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

function curlOutput(path: string, routes: string[], version: string): string {
  const status = httpStatus(routes, path);
  const reason = status === 200 ? 'OK' : 'Not Found';
  return [`# ${version}`, `$ curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:${PORT}${path}`, String(status), `# HTTP/1.1 ${status} ${reason}`].join('\n');
}

const FEEDBACK: Record<string, (result: ReleaseResult) => LocalizedText> = {
  'longer-timeout': (result) =>
    L(
      `kubectl now waits up to 900 s, but the Deployment gives up first: after ${PROGRESS_DEADLINE_S} s it reports ProgressDeadlineExceeded. The probe failed ${result.probeFailures} times in that window. Time is not what the pod is missing.`,
      `kubectl giờ chờ tới 900 giây, nhưng Deployment bỏ cuộc trước: sau ${PROGRESS_DEADLINE_S} giây nó báo ProgressDeadlineExceeded. Probe thất bại ${result.probeFailures} lần trong khoảng đó. Thứ pod đang thiếu không phải là thời gian.`,
    ),
  'initial-delay': (result) =>
    L(
      `The first probe now waits 30 s, and still gets ${result.probeStatus ?? 0}. A delay helps an application that is slow to start; this one started in seconds and answers, just not on that path.`,
      `Probe đầu tiên giờ chờ 30 giây, và vẫn nhận về ${result.probeStatus ?? 0}. Độ trễ giúp ứng dụng khởi động chậm; ứng dụng này khởi động trong vài giây và có trả lời, chỉ là không phải ở đường dẫn đó.`,
    ),
  'remove-probe': () =>
    L(
      'The rollout goes green, but only because nothing checks the pods any more: each one receives traffic the instant its container starts, before it has connected to anything. The next real startup problem will reach users. Fix the probe instead of deleting it.',
      'Rollout chuyển xanh, nhưng chỉ vì không còn gì kiểm tra pod nữa: mỗi pod nhận traffic ngay khi container khởi động, trước cả khi kịp kết nối tới bất cứ thứ gì. Sự cố khởi động thật sự tiếp theo sẽ tới thẳng người dùng. Hãy sửa probe thay vì xoá nó.',
    ),
  'rollout-undo': () =>
    L(
      `A sound first move when users are affected, and production is back on ${LIVE_SHA}. But users were never affected here (maxUnavailable 0 kept the old pods serving), and ${GOOD_SHA} is still not released: the next deploy will get stuck exactly the same way.`,
      `Một nước đi đầu tiên hợp lý khi người dùng bị ảnh hưởng, và production đã quay về ${LIVE_SHA}. Nhưng ở đây người dùng chưa từng bị ảnh hưởng (maxUnavailable 0 giữ các pod cũ tiếp tục phục vụ), và ${GOOD_SHA} vẫn chưa được phát hành: lần deploy sau sẽ kẹt y hệt.`,
    ),
  'probe-path': (result) =>
    L(
      `The probe now asks for /readyz, which the new version serves: 200 OK, each pod is Ready ${result.readyAfterS} s after it is created, and the rollout completes in ${result.waitedS} s with users on the old pods until the new ones are ready.`,
      `Probe giờ hỏi /readyz, đường dẫn mà phiên bản mới có phục vụ: 200 OK, mỗi pod Ready sau ${result.readyAfterS} giây kể từ khi được tạo, và rollout hoàn tất sau ${result.waitedS} giây, người dùng vẫn ở trên pod cũ cho tới khi pod mới sẵn sàng.`,
    ),
};

export const stuckRollout: ChallengeDefinition = {
  brief: L(
    `Pipeline #${PIPELINE} was green through build, test and package, then the deploy job failed after two minutes. The release to ${GOOD_SHA} is blocked, the on-call engineer has been paged, and nobody can say why: the new pod is Running and has not restarted once.`,
    `Pipeline #${PIPELINE} xanh suốt build, test và package, rồi job deploy thất bại sau hai phút. Bản phát hành ${GOOD_SHA} bị chặn, kỹ sư trực đã bị gọi dậy, và không ai nói được vì sao: pod mới vẫn Running và chưa khởi động lại lần nào.`,
  ),
  objective: L(
    `${GOOD_SHA} runs on all ${REPLICAS} replicas, the deploy job passes, and every pod still has to pass a readiness probe before it gets traffic.`,
    `${GOOD_SHA} chạy trên cả ${REPLICAS} replica, job deploy qua, và pod nào cũng vẫn phải vượt qua readiness probe trước khi nhận traffic.`,
  ),
  symptom: () => release(BROKEN).trace,
  diagnostics: [
    { id: 'rollout-status', label: L('Rollout status', 'Trạng thái rollout'), command: `kubectl rollout status deployment/${SERVICE} --timeout=${BROKEN.timeoutS}s`, run: () => rolloutStatusOutput(release(BROKEN)) },
    { id: 'get-pods', label: L('List the pods', 'Liệt kê các pod'), command: `kubectl get pods -l app=${SERVICE}`, run: () => getPodsOutput(release(BROKEN)) },
    { id: 'describe', label: L('Describe the new pod', 'Xem chi tiết pod mới'), command: `kubectl describe pod ${NEW_PODS[0] ?? ''}`, run: () => describeOutput(release(BROKEN)) },
    { id: 'logs', label: L('Logs of the new pod', 'Log của pod mới'), command: `kubectl logs ${NEW_PODS[0] ?? ''}`, run: () => logsOutput(release(BROKEN)) },
    { id: 'probe-spec', label: L('The readiness probe in the Deployment', 'Readiness probe trong Deployment'), command: `kubectl get deployment ${SERVICE} -o jsonpath='{…readinessProbe}'`, run: probeJsonOutput },
    {
      id: 'curl-old-new',
      label: L('Ask both versions for the probe path', 'Hỏi cả hai phiên bản đường dẫn của probe'),
      command: `curl http://localhost:${PORT}${BROKEN_PROBE.path}`,
      run: () => [curlOutput(BROKEN_PROBE.path, OLD_ROUTES, `old pod ${OLD_PODS[0] ?? ''} (${LIVE_SHA})`), '', curlOutput(BROKEN_PROBE.path, NEW_ROUTES, `new pod ${NEW_PODS[0] ?? ''} (${GOOD_SHA})`)].join('\n'),
    },
    { id: 'git-log', label: L('What changed in this release', 'Bản phát hành này thay đổi những gì'), command: `git log --stat ${LIVE_SHA}..${GOOD_SHA}`, run: gitLogOutput },
  ],
  fixes: [
    { id: 'longer-timeout', label: L('Raise the deploy job to kubectl rollout status --timeout=900s', 'Tăng job deploy lên kubectl rollout status --timeout=900s') },
    { id: 'initial-delay', label: L('Set initialDelaySeconds: 30 on the readiness probe', 'Đặt initialDelaySeconds: 30 cho readiness probe') },
    { id: 'remove-probe', label: L('Remove the readiness probe from the Deployment', 'Xoá readiness probe khỏi Deployment') },
    { id: 'rollout-undo', label: L(`Run kubectl rollout undo deployment/${SERVICE}`, `Chạy kubectl rollout undo deployment/${SERVICE}`) },
    { id: 'probe-path', label: L('Point the readiness probe at /readyz', 'Trỏ readiness probe sang /readyz') },
  ],
  attempt(fixId) {
    const setup = SETUPS[fixId];
    if (!setup) {
      const result = release(BROKEN);
      return { solved: false, trace: result.trace, feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const result = release(setup);
    const feedback = FEEDBACK[fixId]?.(result) ?? L('Nothing changed.', 'Không có gì thay đổi.');
    return { solved: result.trace.outcome.ok, trace: result.trace, feedback };
  },
  hints: [
    L('The pod is Running and has 0 restarts, yet shows 0/1 under READY. What decides whether a running pod counts as ready?', 'Pod đang Running và 0 lần khởi động lại, vậy mà cột READY vẫn là 0/1. Điều gì quyết định một pod đang chạy có được tính là sẵn sàng hay không?'),
    L('Read the Events of the new pod: what does the kubelet ask for, and what status code does it get back?', 'Đọc phần Events của pod mới: kubelet hỏi đường dẫn nào, và nhận lại mã trạng thái gì?'),
    L('Ask the old and the new version for the same path, then look at what this release changed.', 'Hỏi phiên bản cũ và phiên bản mới cùng một đường dẫn, rồi xem bản phát hành này đã thay đổi những gì.'),
  ],
  solution: L(
    `Commit b3d0a5e split the health endpoint: the new version serves /livez and /readyz and no longer has /healthz. The Deployment's readiness probe still asks for /healthz, so every probe gets 404, which the kubelet counts as a failure (only 200–399 passes). The pod runs fine and never restarts, because readiness failures only keep a pod out of the Service; restarting is the liveness probe's job. With maxSurge 1 and maxUnavailable 0 the controller cannot continue until the new pod is Ready, so the rollout waits, kubectl rollout status times out and the job fails, while users stay safely on the old pods. Point the probe at /readyz in the same change that moves the route. Waiting longer, delaying the probe or rolling back leave the mismatch in place, and deleting the probe turns the deploy green by removing the safety check.`,
    `Commit b3d0a5e tách endpoint health: phiên bản mới phục vụ /livez và /readyz và không còn /healthz. Readiness probe của Deployment vẫn hỏi /healthz, nên lần probe nào cũng nhận 404, và kubelet tính đó là thất bại (chỉ 200–399 mới là đạt). Pod vẫn chạy bình thường và không bao giờ khởi động lại, vì readiness thất bại chỉ giữ pod ngoài Service; khởi động lại là việc của liveness probe. Với maxSurge 1 và maxUnavailable 0, controller không thể đi tiếp cho tới khi pod mới Ready, nên rollout cứ chờ, kubectl rollout status hết thời gian chờ và job thất bại, còn người dùng vẫn an toàn trên các pod cũ. Hãy trỏ probe sang /readyz ngay trong cùng thay đổi chuyển route. Chờ lâu hơn, trì hoãn probe hay rollback đều để nguyên sự lệch pha đó, còn xoá probe thì làm deploy xanh bằng cách gỡ bỏ chính lớp kiểm tra an toàn.`,
  ),
};
