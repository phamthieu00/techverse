import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import {
  age,
  APP,
  APP_PORT,
  backoffSeconds,
  cloneNodes,
  CLUSTER_IP,
  DNS_IP,
  EXIT_SIGKILL,
  formatMem,
  NAMESPACE,
  podName,
  schedule,
  SERVICE_DNS,
  table,
  templateHash,
  terminalPanel,
  yamlPanel,
  type Decision,
  type PodShape,
} from './kube';
import { CLUSTER, CPU_REQUEST_M, deploymentYaml, NO_TOLERATIONS, POD_LABELS, REPLICAS, serviceYaml } from './story';

/**
 * The lab: deploy three replicas of checkout-api and its Service onto the
 * cluster from `story.ts`, run a two-minute load test, then curl the Service
 * by its DNS name from a debug pod. The learner picks the memory request and
 * limit, the Service selector and its targetPort; the scheduler, the kubelet's
 * OOM kills and back-off, the endpoints and the curl all follow from `kube.ts`.
 *
 * Simplified: the working set climbs linearly from 180Mi to 420Mi under load
 * and every replica behaves the same; the kernel OOM killer fires the moment
 * the cgroup reaches its limit (no page-cache reclaim first); a container in
 * back-off is the only thing that takes a pod out of the endpoints here.
 */

export type Mem = '256Mi' | '512Mi' | '1Gi';
export type Selector = 'app: checkout' | 'app: checkout-api';
export type TargetPort = '80' | '3000';

export interface LabSettings {
  memRequest: Mem;
  memLimit: Mem;
  selector: Selector;
  targetPort: TargetPort;
}

const MEMS = ['256Mi', '512Mi', '1Gi'] as const;

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function labSettings(config: LabConfig): LabSettings {
  return {
    memRequest: pick(config.memRequest, MEMS, '1Gi'),
    memLimit: pick(config.memLimit, MEMS, '1Gi'),
    selector: pick(config.selector, ['app: checkout', 'app: checkout-api'] as const, 'app: checkout'),
    targetPort: pick(config.targetPort, ['80', '3000'] as const, '80'),
  };
}

function mi(mem: Mem): number {
  return mem === '1Gi' ? 1024 : Number(mem.replace('Mi', ''));
}

/** What checkout-api's container uses, as `kubectl top` reports the working set. */
export const IDLE_MI = 180;
export const PEAK_MI = 420;
/** MiB per second the working set grows while the load test runs. */
const CLIMB_MI_PER_S = 12;
/** Seconds from container start to listening. */
const STARTUP_S = 3;
export const LOAD_S = 120;

export interface ContainerRun {
  restarts: number;
  /** Seconds into the load test at which the kernel OOM-killed the container. */
  kills: number[];
  /** State when the load test ends. */
  final: 'Running' | 'CrashLoopBackOff';
  peakMi: number;
}

/** The kubelet's view of one container through the load test: OOM kill, back-off, start again. */
export function loadTest(limitMi: number): ContainerRun {
  if (limitMi >= PEAK_MI) return { restarts: 0, kills: [], final: 'Running', peakMi: PEAK_MI };
  const kills: number[] = [];
  let start = 0;
  let final: ContainerRun['final'] = 'Running';
  for (;;) {
    const oomAt = start + STARTUP_S + Math.ceil((limitMi - IDLE_MI) / CLIMB_MI_PER_S);
    if (oomAt >= LOAD_S) break;
    kills.push(oomAt);
    start = oomAt + backoffSeconds(kills.length);
    if (start >= LOAD_S) {
      final = 'CrashLoopBackOff';
      break;
    }
  }
  return { restarts: kills.length, kills, final, peakMi: limitMi };
}

const NODES: TraceNode[] = [
  { id: 'kubectl', kind: 'client', label: L('Your shell', 'Shell của bạn'), caption: 'kubectl apply', position: { x: 0, y: 0 } },
  { id: 'scheduler', kind: 'process', label: same('kube-scheduler'), caption: L('via kube-apiserver', 'qua kube-apiserver'), position: { x: 220, y: 0 } },
  { id: 'worker-a', kind: 'server', label: same('worker-a'), caption: '10.244.1.0/24', position: { x: 460, y: -120 } },
  { id: 'worker-b', kind: 'server', label: same('worker-b'), caption: '10.244.2.0/24', position: { x: 460, y: 0 } },
  { id: 'worker-c', kind: 'server', label: same('worker-c'), caption: 'dedicated=batch:NoSchedule', position: { x: 460, y: 120 } },
  { id: 'service', kind: 'loadbalancer', label: L(`Service ${APP}`, `Service ${APP}`), caption: `ClusterIP ${CLUSTER_IP}:80`, position: { x: 700, y: 0 } },
  { id: 'coredns', kind: 'dns', label: same('CoreDNS'), caption: DNS_IP, position: { x: 940, y: -120 } },
  { id: 'curl', kind: 'client', label: L('Debug pod', 'Pod debug'), caption: 'curlimages/curl', position: { x: 940, y: 0 } },
];

const WORKERS = ['worker-a', 'worker-b', 'worker-c'];

const LINKS: TraceLink[] = [
  { id: 'kubectl-scheduler', a: 'kubectl', b: 'scheduler', label: 'API server', logical: true },
  ...WORKERS.map((worker) => ({ id: `scheduler-${worker}`, a: 'scheduler', b: worker, label: 'bind', logical: true })),
  ...WORKERS.map((worker) => ({ id: `service-${worker}`, a: 'service', b: worker, label: 'DNAT' })),
  { id: 'curl-coredns', a: 'curl', b: 'coredns', label: 'UDP 53' },
  { id: 'curl-service', a: 'curl', b: 'service', label: 'TCP 80' },
];

interface Replica {
  name: string;
  node?: string;
  ip?: string;
  decision: Decision;
  run?: ContainerRun;
}

function dnsPacket(): Packet {
  return {
    id: 'dns',
    summary: `${DNS_IP}.53: A? ${SERVICE_DNS}. → A ${CLUSTER_IP}`,
    tone: 'dns',
    layers: [
      {
        name: 'DNS',
        fields: [
          { name: 'Question', value: `${SERVICE_DNS}. IN A` },
          { name: 'Answer', value: `${SERVICE_DNS}. 30 IN A ${CLUSTER_IP}`, note: L('CoreDNS answers from the Service object itself. The record exists as long as the Service does, with or without endpoints.', 'CoreDNS trả lời dựa trên chính đối tượng Service. Bản ghi tồn tại chừng nào Service còn, dù có endpoint hay không.') },
          { name: 'search', value: `${NAMESPACE}.svc.cluster.local svc.cluster.local cluster.local`, note: L('From the pod\'s /etc/resolv.conf, so a pod in the same namespace can just say `checkout-api`.', 'Lấy từ /etc/resolv.conf của pod, nên một pod cùng namespace chỉ cần gọi `checkout-api`.') },
        ],
      },
    ],
  };
}

function podsPanel(replicas: Replica[]): StatePanel {
  const rows = replicas.map((replica) => {
    const run = replica.run;
    const restarts = run && run.restarts > 0 ? `${run.restarts} (${age(LOAD_S - (run.kills[run.kills.length - 1] ?? 0))} ago)` : '0';
    const status = !replica.node ? 'Pending' : run?.final ?? 'Running';
    const ready = replica.node && status === 'Running' ? '1/1' : '0/1';
    return [replica.name, ready, status, restarts, '2m40s', replica.ip ?? '<none>', replica.node ?? '<none>'];
  });
  return terminalPanel('kubectl', `kubectl get pods -n ${NAMESPACE} -l app=${APP} -o wide`, table([['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', 'IP', 'NODE'], ...rows]), 'pods');
}

export function runLab(s: LabSettings): Trace {
  const requestMi = mi(s.memRequest);
  const limitMi = mi(s.memLimit);
  const yaml = deploymentYaml({ memRequest: s.memRequest, memLimit: s.memLimit });
  const replicaSet = `${APP}-${templateHash(yaml)}`;
  const targetPort = Number(s.targetPort);
  const t = traceBuilder({ id: 'k8s-schedule-lab', title: L('Deploy checkout-api and reach it through its Service', 'Triển khai checkout-api và gọi nó qua Service'), nodes: NODES, links: LINKS, lanes: ['kubectl', 'scheduler', ...WORKERS, 'service', 'coredns', 'curl'] });

  // --- Apply ----------------------------------------------------------------------------
  t.phase(same('kubectl apply'));
  const rejected = requestMi > limitMi;
  const applyOut = rejected
    ? [`service/${APP} created`, `The Deployment "${APP}" is invalid: spec.template.spec.containers[0].resources.requests: Invalid value: "${s.memRequest}": must be less than or equal to memory limit of ${s.memLimit}`]
    : [`deployment.apps/${APP} created`, `service/${APP} created`];
  t.hop('kubectl', 'scheduler', {
    duration: 120,
    status: rejected ? 'error' : 'delivered',
    title: same('kubectl apply -f checkout-api.yaml'),
    detail: rejected
      ? L(`The API server validates the pod template and refuses it: a request is what the scheduler reserves, a limit is the ceiling, and a container cannot be promised more than it is allowed to use. Nothing was created for the Deployment; the Service, a separate object, was.`, `API server kiểm tra pod template và từ chối: request là phần scheduler giữ chỗ, limit là mức trần, và một container không thể được hứa nhiều hơn mức nó được phép dùng. Không có gì được tạo cho Deployment; còn Service, một đối tượng riêng, thì vẫn được tạo.`)
      : L(`Accepted. The deployment controller creates ReplicaSet \`${replicaSet}\`, which creates ${REPLICAS} pods with \`requests: {cpu: ${CPU_REQUEST_M}m, memory: ${s.memRequest}}\` and \`limits: {memory: ${s.memLimit}}\`.`, `Được chấp nhận. Deployment controller tạo ReplicaSet \`${replicaSet}\`, ReplicaSet tạo ${REPLICAS} pod với \`requests: {cpu: ${CPU_REQUEST_M}m, memory: ${s.memRequest}}\` và \`limits: {memory: ${s.memLimit}}\`.`),
    state: [yamlPanel('kubectl', L('Deployment', 'Deployment'), yaml), yamlPanel('kubectl', L('Service', 'Service'), serviceYaml(s.selector, targetPort), 'service-yaml'), terminalPanel('kubectl', 'kubectl apply -f checkout-api.yaml', applyOut, 'apply')],
  });

  // --- Schedule -------------------------------------------------------------------------
  const nodes = cloneNodes(CLUSTER);
  const shape: PodShape = { requests: { cpuM: CPU_REQUEST_M, memMi: requestMi }, tolerations: NO_TOLERATIONS };
  const replicas: Replica[] = [];
  if (!rejected) {
    t.phase(L('Schedule', 'Lập lịch'));
    const ipNext: Record<string, number> = {};
    for (let i = 0; i < REPLICAS; i += 1) {
      const decision = schedule(nodes, shape);
      const name = podName(replicaSet, String(i + 1));
      const node = decision.node;
      const nodeInfo = CLUSTER.find((candidate) => candidate.name === node);
      const host = node ? (ipNext[node] ?? 14) : 0;
      if (node) ipNext[node] = host + 1;
      const replica: Replica = node && nodeInfo ? { name, node, ip: `10.244.${nodeInfo.cidr}.${host}`, decision } : { name, decision };
      replicas.push(replica);
      const free = nodes.map((candidate) => `${candidate.name} ${formatMem(candidate.allocatable.memMi - candidate.requested.memMi)}`).join(' · ');
      if (node) {
        t.hop('scheduler', node, {
          duration: 60,
          title: L(`${name} → ${node}`, `${name} → ${node}`),
          detail: L(`\`worker-c\` is filtered out by its taint. Of the nodes with ${s.memRequest} unrequested, \`${node}\` scores highest (least allocated). Unrequested memory now: ${free}.`, `\`worker-c\` bị loại vì taint. Trong số các node còn ${s.memRequest} chưa bị request, \`${node}\` có điểm cao nhất (còn trống nhiều nhất). Bộ nhớ chưa bị request lúc này: ${free}.`),
        });
      } else {
        t.local('scheduler', {
          duration: 60,
          status: 'error',
          title: L(`${name}: FailedScheduling`, `${name}: FailedScheduling`),
          detail: L(`No node can promise another ${s.memRequest}. The pod stays \`Pending\`; the event reads: \`${decision.message ?? ''}\``, `Không node nào còn hứa được thêm ${s.memRequest}. Pod ở lại \`Pending\`; event ghi: \`${decision.message ?? ''}\``),
          state: [terminalPanel('scheduler', `kubectl get events -n ${NAMESPACE} --field-selector involvedObject.name=${name}`, table([['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'], ['12s', 'Warning', 'FailedScheduling', `pod/${name}`, decision.message ?? '']]), 'events')],
        });
      }
    }
  }

  // --- Load test ------------------------------------------------------------------------
  const placed = replicas.filter((replica) => replica.node);
  if (placed.length > 0) {
    t.phase(L('Two minutes of load', 'Hai phút tải'));
    const run = loadTest(limitMi);
    for (const replica of placed) replica.run = run;
    for (const node of [...new Set(placed.map((replica) => replica.node ?? ''))]) {
      const here = placed.filter((replica) => replica.node === node);
      const oom = run.restarts > 0;
      t.local(node, {
        duration: 1500,
        status: oom ? 'error' : 'success',
        title: oom ? L(`OOMKilled ×${run.restarts} per container`, `OOMKilled ×${run.restarts} mỗi container`) : L(`Peak working set ${PEAK_MI}Mi`, `Working set đỉnh ${PEAK_MI}Mi`),
        detail: oom
          ? L(
              `Under load the working set climbs past ${s.memLimit}, the memory limit enforced by the container's cgroup. The kernel's OOM killer sends SIGKILL, the runtime reports exit code ${EXIT_SIGKILL} (128 + 9) with reason \`OOMKilled\`, and the kubelet restarts it after ${run.kills.map((_, index) => `${backoffSeconds(index + 1)}s`).join(', ')}. While it waits, the pod shows \`CrashLoopBackOff\`: that is not a cause, only the kubelet saying "I am waiting before the next restart".`,
              `Khi có tải, working set vượt ${s.memLimit}, tức limit bộ nhớ mà cgroup của container áp đặt. OOM killer của kernel gửi SIGKILL, runtime báo exit code ${EXIT_SIGKILL} (128 + 9) với lý do \`OOMKilled\`, và kubelet khởi động lại nó sau ${run.kills.map((_, index) => `${backoffSeconds(index + 1)}s`).join(', ')}. Trong lúc chờ, pod hiện \`CrashLoopBackOff\`: đó không phải nguyên nhân, chỉ là kubelet báo "tôi đang chờ trước lần khởi động lại tiếp theo".`,
            )
          : L(
              `The working set peaks at ${PEAK_MI}Mi, below the ${s.memLimit} limit. ${PEAK_MI <= requestMi ? `It also stays within the ${s.memRequest} request, so the scheduler's bookkeeping matches reality.` : `But it is above the ${s.memRequest} request: the node has promised this memory to nobody, and under node memory pressure the kubelet evicts pods that exceed their requests first.`}`,
              `Working set đạt đỉnh ${PEAK_MI}Mi, dưới limit ${s.memLimit}. ${PEAK_MI <= requestMi ? `Nó cũng nằm trong request ${s.memRequest}, nên sổ sách của scheduler khớp với thực tế.` : `Nhưng nó vượt request ${s.memRequest}: node chưa hề hứa phần bộ nhớ này cho ai, và khi node thiếu bộ nhớ, kubelet sẽ evict trước những pod dùng vượt request.`}`,
            ),
        state: oom
          ? [terminalPanel(node, `kubectl describe pod ${here[0]?.name ?? ''} -n ${NAMESPACE}`, ['    State:          Waiting', '      Reason:       CrashLoopBackOff', '    Last State:     Terminated', '      Reason:       OOMKilled', `      Exit Code:    ${EXIT_SIGKILL}`, `    Restart Count:  ${run.restarts}`, '    Limits:', `      memory:  ${s.memLimit}`, '    Requests:', `      cpu:     ${CPU_REQUEST_M}m`, `      memory:  ${s.memRequest}`].slice(run.final === 'Running' ? 2 : 0))]
          : [terminalPanel(node, `kubectl top pod -n ${NAMESPACE} -l app=${APP}`, table([['NAME', 'CPU(cores)', 'MEMORY(bytes)'], ...here.map((replica) => [replica.name, '612m', `${PEAK_MI}Mi`])]))],
      });
    }
    t.annotate({ state: [podsPanel(replicas)] });
  }

  // --- Reach it -------------------------------------------------------------------------
  t.phase(L('From another pod', 'Từ một pod khác'));
  const selected = s.selector.split(': ')[1] === POD_LABELS.app;
  const ready = placed.filter((replica) => replica.run?.final === 'Running');
  const endpoints = selected ? ready.map((replica) => `${replica.ip ?? ''}:${targetPort}`) : [];
  t.hop('curl', 'coredns', {
    duration: 30,
    status: 'success',
    title: L(`Resolve ${SERVICE_DNS}`, `Phân giải ${SERVICE_DNS}`),
    detail: L(`Every Service gets a DNS name \`<service>.<namespace>.svc.cluster.local\` pointing at its ClusterIP, \`${CLUSTER_IP}\`. This works even when nothing behind it does.`, `Mỗi Service có một tên DNS \`<service>.<namespace>.svc.cluster.local\` trỏ tới ClusterIP của nó, \`${CLUSTER_IP}\`. Việc này vẫn chạy kể cả khi chẳng có gì phía sau hoạt động.`),
    packet: dnsPacket(),
  });
  const endpointsPanel = terminalPanel('service', `kubectl get endpoints ${APP} -n ${NAMESPACE}`, table([['NAME', 'ENDPOINTS', 'AGE'], [APP, endpoints.length === 0 ? '<none>' : endpoints.join(','), '2m40s']]), 'endpoints');
  const curlCmd = `curl -sS http://${SERVICE_DNS}/health`;
  const refused = `curl: (7) Failed to connect to ${SERVICE_DNS} port 80 after 2 ms: Couldn't connect to server`;
  let curlOut: string;
  if (endpoints.length === 0) {
    curlOut = refused;
    t.hop('curl', 'service', {
      duration: 30,
      status: 'dropped',
      title: L('TCP to ClusterIP: rejected', 'TCP tới ClusterIP: bị từ chối'),
      detail: selected
        ? L('The selector matches, but no matching pod is Ready, so the Service has no endpoints. kube-proxy installs a REJECT rule for a Service without endpoints, and curl fails at once.', 'Selector khớp, nhưng không pod nào Ready, nên Service không có endpoint. kube-proxy cài một quy tắc REJECT cho Service không có endpoint, và curl thất bại ngay.')
        : L(`The selector \`${s.selector}\` matches no pod: the pods are labelled \`app: ${APP}\`. A selector must match every key and value exactly, so the endpoints list is empty, kube-proxy installs a REJECT rule, and curl fails at once. Nothing warns you: an empty Service is perfectly valid.`, `Selector \`${s.selector}\` không khớp pod nào: các pod mang nhãn \`app: ${APP}\`. Selector phải khớp chính xác từng key và value, nên danh sách endpoint rỗng, kube-proxy cài quy tắc REJECT, và curl thất bại ngay. Không có gì cảnh báo bạn: một Service rỗng là hoàn toàn hợp lệ.`),
      state: [endpointsPanel, terminalPanel('curl', curlCmd, [curlOut], 'curl')],
    });
  } else {
    const target = ready[0];
    const worker = target?.node ?? 'worker-a';
    t.hop('curl', 'service', {
      duration: 20,
      title: L(`SYN to ${CLUSTER_IP}:80`, `SYN tới ${CLUSTER_IP}:80`),
      detail: L(`No process listens on the ClusterIP. kube-proxy's rules on the client's node pick one of ${endpoints.length} endpoint(s) and rewrite the destination to it: \`${target?.ip ?? ''}:${targetPort}\`.`, `Không có tiến trình nào lắng nghe trên ClusterIP. Quy tắc của kube-proxy trên node của client chọn một trong ${endpoints.length} endpoint và đổi đích đến thành nó: \`${target?.ip ?? ''}:${targetPort}\`.`),
      state: [endpointsPanel],
    });
    if (targetPort !== APP_PORT) {
      curlOut = refused;
      t.hop('service', worker, {
        duration: 30,
        status: 'dropped',
        title: L(`${target?.ip ?? ''}:${targetPort}: RST`, `${target?.ip ?? ''}:${targetPort}: RST`),
        detail: L(`The Service listens on port 80 and forwards to \`targetPort: ${targetPort}\`, but the container listens on ${APP_PORT}. The pod's kernel answers RST. \`targetPort\` is the container's port; \`port\` is what clients dial.`, `Service lắng nghe ở cổng 80 và chuyển tiếp tới \`targetPort: ${targetPort}\`, nhưng container lắng nghe ở ${APP_PORT}. Kernel của pod trả về RST. \`targetPort\` là cổng của container; \`port\` là cổng client gọi tới.`),
        state: [terminalPanel('curl', curlCmd, [curlOut], 'curl')],
      });
    } else {
      curlOut = '{"status":"ok"}';
      t.hop('service', worker, {
        duration: 40,
        status: 'success',
        title: same('GET /health → 200'),
        detail: L(`Delivered to \`${target?.name ?? ''}\` on \`${worker}\`. Each new connection may land on a different endpoint.`, `Được chuyển tới \`${target?.name ?? ''}\` trên \`${worker}\`. Mỗi kết nối mới có thể rơi vào một endpoint khác.`),
        state: [terminalPanel('curl', curlCmd, [curlOut], 'curl')],
      });
    }
  }

  const run = placed[0]?.run;
  const facts = {
    rejected,
    scheduled: placed.length,
    pending: replicas.length - placed.length,
    restarts: run?.restarts ?? 0,
    ran: placed.length > 0,
    peakMi: run?.peakMi ?? 0,
    requestMi,
    endpoints: endpoints.length,
    curl: curlOut,
  };
  const checks = labChecks(facts);
  const ok = checks.every((check) => check.passed);
  return t.build(
    {
      ok,
      code: ok ? 'all-good' : rejected ? 'rejected' : 'not-yet',
      summary: {
        en: checks.map((check) => `${check.label.en}: ${check.passed ? 'yes' : 'no'}`).join(' · '),
        vi: checks.map((check) => `${check.label.vi}: ${check.passed ? 'có' : 'không'}`).join(' · '),
      },
    },
    facts,
  );
}

function labChecks(facts: Record<string, string | number | boolean>): LabCheckResult[] {
  const ran = facts.ran === true;
  const curl = String(facts.curl ?? '');
  const note: LocalizedText = facts.rejected === true ? L('The Deployment was rejected by the API server.', 'Deployment bị API server từ chối.') : L(`${String(facts.scheduled)} scheduled, ${String(facts.pending)} Pending.`, `${String(facts.scheduled)} pod được lập lịch, ${String(facts.pending)} pod Pending.`);
  return [
    { id: 'scheduled', label: L(`All ${REPLICAS} replicas are scheduled and \`Running\``, `Cả ${REPLICAS} replica đều được lập lịch và \`Running\``), passed: facts.scheduled === REPLICAS, detail: note },
    { id: 'no-restarts', label: L('No container restarts during the load test', 'Không container nào khởi động lại trong lúc chạy tải'), passed: ran && facts.restarts === 0, detail: L(`Restarts per container: ${String(facts.restarts)}.`, `Số lần khởi động lại mỗi container: ${String(facts.restarts)}.`) },
    { id: 'within-request', label: L('Peak memory stays within the memory request', 'Bộ nhớ đỉnh nằm trong mức memory request'), passed: ran && Number(facts.peakMi) <= Number(facts.requestMi), detail: L(`Peak ${String(facts.peakMi)}Mi, request ${formatMem(Number(facts.requestMi))}.`, `Đỉnh ${String(facts.peakMi)}Mi, request ${formatMem(Number(facts.requestMi))}.`) },
    { id: 'endpoints', label: L(`\`kubectl get endpoints ${APP}\` lists ${REPLICAS} pod addresses`, `\`kubectl get endpoints ${APP}\` liệt kê ${REPLICAS} địa chỉ pod`), passed: facts.endpoints === REPLICAS, detail: L(`Endpoints: ${String(facts.endpoints)}.`, `Số endpoint: ${String(facts.endpoints)}.`) },
    { id: 'served', label: L(`\`curl http://${SERVICE_DNS}/health\` returns \`{"status":"ok"}\``, `\`curl http://${SERVICE_DNS}/health\` trả về \`{"status":"ok"}\``), passed: curl === '{"status":"ok"}', detail: L(`curl printed: ${curl}`, `curl in ra: ${curl}`) },
  ];
}

const memOptions = MEMS.map((value) => ({ value, label: same(value) }));

export const scheduleAndServeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `All ${REPLICAS} replicas of checkout-api run on the shared workers through a two-minute load test without a restart, with memory requests that match what they really use, and another pod reaches them at \`http://${SERVICE_DNS}\`.`,
    `Cả ${REPLICAS} replica của checkout-api chạy trên các worker dùng chung suốt hai phút chạy tải mà không khởi động lại lần nào, với memory request khớp mức dùng thực tế, và một pod khác gọi được chúng tại \`http://${SERVICE_DNS}\`.`,
  ),
  brief: L(
    `The cluster has three workers. \`worker-a\` and \`worker-b\` already have most of their memory requested by other teams; \`worker-c\` is tainted \`dedicated=batch:NoSchedule\` for the nightly jobs and must stay that way. Under load, one checkout-api container uses up to ${PEAK_MI}Mi (it idles at ${IDLE_MI}Mi). The container listens on port ${APP_PORT}; its pods are labelled \`app: ${APP}\` and \`tier: web\`. Choose the memory request and limit, then the Service's selector and \`targetPort\`. The lab applies both objects, runs the load test and curls the Service from a debug pod.`,
    `Cluster có ba worker. \`worker-a\` và \`worker-b\` đã bị các nhóm khác request gần hết bộ nhớ; \`worker-c\` mang taint \`dedicated=batch:NoSchedule\` dành cho job chạy đêm và phải giữ nguyên như vậy. Khi có tải, một container checkout-api dùng tới ${PEAK_MI}Mi (lúc rảnh là ${IDLE_MI}Mi). Container lắng nghe ở cổng ${APP_PORT}; pod mang nhãn \`app: ${APP}\` và \`tier: web\`. Hãy chọn memory request và limit, rồi selector và \`targetPort\` của Service. Bài lab sẽ apply cả hai đối tượng, chạy tải và curl Service từ một pod debug.`,
  ),
  params: [
    { id: 'memRequest', kind: 'select', label: L('Deployment: `resources.requests.memory`', 'Deployment: `resources.requests.memory`'), help: L('What the scheduler reserves on a node for each pod.', 'Phần scheduler giữ chỗ trên node cho mỗi pod.'), options: memOptions, default: '1Gi' },
    { id: 'memLimit', kind: 'select', label: L('Deployment: `resources.limits.memory`', 'Deployment: `resources.limits.memory`'), help: L('The ceiling the kernel enforces for the container.', 'Mức trần mà kernel áp đặt cho container.'), options: memOptions, default: '1Gi' },
    {
      id: 'selector',
      kind: 'select',
      label: L('Service: `spec.selector`', 'Service: `spec.selector`'),
      options: [
        { value: 'app: checkout', label: same('app: checkout') },
        { value: 'app: checkout-api', label: same('app: checkout-api') },
      ],
      default: 'app: checkout',
    },
    {
      id: 'targetPort',
      kind: 'select',
      label: L('Service: `port: 80`, `targetPort`', 'Service: `port: 80`, `targetPort`'),
      options: [
        { value: '80', label: same('targetPort: 80') },
        { value: '3000', label: same('targetPort: 3000') },
      ],
      default: '80',
    },
  ],
  simulate: (config) => runLab(labSettings(config)),
  evaluate: (trace) => labChecks(trace.facts ?? {}),
};
