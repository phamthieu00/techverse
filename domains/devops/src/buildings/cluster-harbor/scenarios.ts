import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { age, APP, APP_PORT, cloneNodes, formatMem, NAMESPACE, podName, schedule, table, templateHash, terminalPanel, yamlPanel, type ClusterNode, type Decision, type PodShape } from './kube';
import { CLUSTER, CPU_REQUEST_M, deploymentYaml, NO_TOLERATIONS, REPLICAS } from './story';

/**
 * The control loop, three ways, on the cluster from `story.ts`: a Deployment
 * applied from nothing, a pod deleted out from under its ReplicaSet, and a
 * scale-up the scheduler cannot place. Every pod name, node choice and event
 * message comes from `kube.ts`.
 */

const NODES: TraceNode[] = [
  { id: 'kubectl', kind: 'client', label: L('Your shell', 'Shell của bạn'), caption: 'kubectl', position: { x: 0, y: 0 } },
  { id: 'apiserver', kind: 'server', label: same('kube-apiserver'), caption: 'https://10.0.0.10:6443', position: { x: 220, y: 0 } },
  { id: 'etcd', kind: 'database', label: same('etcd'), caption: '/registry/…', position: { x: 220, y: 170 } },
  { id: 'controllers', kind: 'process', label: same('kube-controller-manager'), caption: 'deployment · replicaset · endpointslice', position: { x: 460, y: -90 } },
  { id: 'scheduler', kind: 'process', label: same('kube-scheduler'), caption: 'default-scheduler', position: { x: 460, y: 60 } },
  { id: 'kubelet', kind: 'server', label: L('kubelet on each worker', 'kubelet trên mỗi worker'), caption: 'worker-a · worker-b · worker-c', position: { x: 460, y: 210 } },
];

const LINKS: TraceLink[] = [
  { id: 'kubectl-apiserver', a: 'kubectl', b: 'apiserver', label: 'HTTPS' },
  { id: 'apiserver-etcd', a: 'apiserver', b: 'etcd', label: 'gRPC' },
  { id: 'apiserver-controllers', a: 'apiserver', b: 'controllers', label: 'watch', logical: true },
  { id: 'apiserver-scheduler', a: 'apiserver', b: 'scheduler', label: 'watch', logical: true },
  { id: 'apiserver-kubelet', a: 'apiserver', b: 'kubelet', label: 'watch', logical: true },
];

const LANES = ['kubectl', 'apiserver', 'etcd', 'controllers', 'scheduler', 'kubelet'];

const MEM_REQUEST = 512;
const SHAPE: PodShape = { requests: { cpuM: CPU_REQUEST_M, memMi: MEM_REQUEST }, tolerations: NO_TOLERATIONS };
const YAML = deploymentYaml({ memRequest: formatMem(MEM_REQUEST), memLimit: formatMem(MEM_REQUEST) });
export const REPLICA_SET = `${APP}-${templateHash(YAML)}`;

interface Pod {
  name: string;
  node?: string;
  ip?: string;
  decision: Decision;
}

/** Hands out pod IPs from each node's /24, the way the CNI's IPAM would. */
class Ipam {
  private next = new Map<string, number>();
  constructor(private readonly nodes: ClusterNode[]) {}
  allocate(node: string): string {
    const cidr = this.nodes.find((candidate) => candidate.name === node)?.cidr ?? 0;
    const host = this.next.get(node) ?? 14;
    this.next.set(node, host + 1);
    return `10.244.${cidr}.${host}`;
  }
}

function createPods(nodes: ClusterNode[], ipam: Ipam, seeds: string[]): Pod[] {
  return seeds.map((seed) => {
    const decision = schedule(nodes, SHAPE);
    const name = podName(REPLICA_SET, seed);
    return decision.node ? { name, node: decision.node, ip: ipam.allocate(decision.node), decision } : { name, decision };
  });
}

function schedulerPanel(pod: Pod): StatePanel {
  return {
    id: 'scheduler',
    nodeId: 'scheduler',
    title: L(`Scheduling ${pod.name}`, `Lập lịch cho ${pod.name}`),
    columns: ['NODE', L('FILTER', 'LỌC'), L('SCORE', 'ĐIỂM')],
    rows: CLUSTER.map((node) => {
      const reasons = pod.decision.filtered[node.name] ?? [];
      const score = pod.decision.scores[node.name];
      return [node.name + (pod.node === node.name ? '  ←' : ''), reasons.length === 0 ? L('pass', 'qua') : reasons.join(', '), score === undefined ? '-' : String(score)];
    }),
  };
}

function nodesPanel(nodes: ClusterNode[]): StatePanel {
  return {
    id: 'nodes',
    nodeId: 'scheduler',
    title: L('Memory requested on each node', 'Bộ nhớ đã request trên mỗi node'),
    columns: ['NODE', 'ALLOCATABLE', L('REQUESTED', 'ĐÃ REQUEST'), L('FREE', 'CÒN TRỐNG')],
    rows: nodes.map((node) => [node.name, formatMem(node.allocatable.memMi), formatMem(node.requested.memMi), formatMem(node.allocatable.memMi - node.requested.memMi)]),
  };
}

function getPodsWide(pods: Pod[], ages: Record<string, number>): string[] {
  return table([
    ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', 'IP', 'NODE'],
    ...pods.map((pod) => [pod.name, pod.node ? '1/1' : '0/1', pod.node ? 'Running' : 'Pending', '0', age(ages[pod.name] ?? 0), pod.ip ?? '<none>', pod.node ?? '<none>']),
  ]);
}

function endpointsLine(pods: Pod[], serviceAge: string): string[] {
  const ready = pods.filter((pod) => pod.ip).map((pod) => `${pod.ip}:${APP_PORT}`);
  return table([
    ['NAME', 'ENDPOINTS', 'AGE'],
    [APP, ready.length === 0 ? '<none>' : ready.join(','), serviceAge],
  ]);
}

function newCluster() {
  const nodes = cloneNodes(CLUSTER);
  return { nodes, ipam: new Ipam(nodes) };
}

const SEEDS = ['1', '2', '3', '4', '5', '6', '7'];

// --- 1. kubectl apply ----------------------------------------------------------------------------

function applyStory(): Trace {
  const { nodes, ipam } = newCluster();
  const t = traceBuilder({ id: 'k8s-apply', title: L('kubectl apply, all the way to Ready', 'kubectl apply, cho tới khi Ready'), nodes: NODES, links: LINKS, lanes: LANES });

  t.phase(L('Declare', 'Khai báo'));
  t.hop('kubectl', 'apiserver', {
    duration: 120,
    title: same('kubectl apply -f checkout-api.yaml'),
    detail: L(
      'kubectl sends the Deployment and the Service to the API server. Authentication, authorization and admission (defaults, quotas, policies) run, and the objects are validated against their schema. Nothing has been started yet: you have only written down what you want.',
      'kubectl gửi Deployment và Service tới API server. Xác thực, phân quyền và admission (giá trị mặc định, quota, policy) lần lượt chạy, rồi đối tượng được kiểm tra theo schema. Chưa có gì được khởi động: bạn mới chỉ ghi lại điều mình muốn.',
    ),
    state: [yamlPanel('kubectl', L('checkout-api.yaml (Deployment)', 'checkout-api.yaml (Deployment)'), YAML), terminalPanel('kubectl', 'kubectl apply -f checkout-api.yaml', [`deployment.apps/${APP} created`, `service/${APP} created`], 'apply')],
  });
  t.hop('apiserver', 'etcd', {
    duration: 40,
    title: L('Persist the desired state', 'Lưu trạng thái mong muốn'),
    detail: L(`Stored under \`/registry/deployments/${NAMESPACE}/${APP}\`. etcd is the only place cluster state lives; every other component reads and writes it through the API server.`, `Được lưu dưới \`/registry/deployments/${NAMESPACE}/${APP}\`. etcd là nơi duy nhất chứa trạng thái cluster; mọi thành phần khác đọc và ghi nó qua API server.`),
  });

  t.phase(L('Controllers reconcile', 'Controller đối chiếu'));
  t.hop('apiserver', 'controllers', {
    duration: 60,
    title: L('Deployment controller: ADDED', 'Deployment controller: ADDED'),
    detail: L(
      `The deployment controller is watching Deployments. It hashes the pod template (\`pod-template-hash=${REPLICA_SET.slice(APP.length + 1)}\`), finds no ReplicaSet with that hash, and creates \`${REPLICA_SET}\` with \`replicas: ${REPLICAS}\`.`,
      `Deployment controller đang watch các Deployment. Nó băm pod template (\`pod-template-hash=${REPLICA_SET.slice(APP.length + 1)}\`), không thấy ReplicaSet nào mang hash đó, nên tạo \`${REPLICA_SET}\` với \`replicas: ${REPLICAS}\`.`,
    ),
  });
  const pods = createPods(nodes, ipam, SEEDS.slice(0, REPLICAS));
  t.hop('controllers', 'apiserver', {
    duration: 60,
    title: L(`ReplicaSet controller: 0 of ${REPLICAS}, create ${REPLICAS} pods`, `ReplicaSet controller: 0 trên ${REPLICAS}, tạo ${REPLICAS} pod`),
    detail: L(
      'The ReplicaSet controller compares what exists (pods matching its selector) with what is wanted and closes the gap. It creates pods with `generateName`, so the API server adds the random suffix. The pods have no `nodeName`: they are `Pending` until the scheduler binds them.',
      'ReplicaSet controller so sánh những gì đang có (các pod khớp selector của nó) với những gì cần có và lấp khoảng trống. Nó tạo pod bằng `generateName`, nên API server thêm phần hậu tố ngẫu nhiên. Các pod chưa có `nodeName`: chúng ở trạng thái `Pending` cho tới khi scheduler bind chúng.',
    ),
    state: [terminalPanel('controllers', `kubectl get pods -n ${NAMESPACE}`, table([['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'], ...pods.map((pod) => [pod.name, '0/1', 'Pending', '0', '0s'])]))],
  });

  t.phase(L('Schedule', 'Lập lịch'));
  const shadow = cloneNodes(CLUSTER);
  for (const pod of pods) {
    schedule(shadow, SHAPE);
    t.hop('apiserver', 'scheduler', {
      duration: 40,
      title: L(`Filter and score for ${pod.name}`, `Lọc và chấm điểm cho ${pod.name}`),
      detail: L(
        `Filter: \`worker-c\` carries \`dedicated=batch:NoSchedule\` and the pod has no toleration. The others must have ${MEM_REQUEST}Mi of memory and ${CPU_REQUEST_M}m of CPU left unrequested; actual usage does not matter. Score: the node that stays least allocated wins. Picked: \`${pod.node ?? 'none'}\`.`,
        `Lọc: \`worker-c\` mang taint \`dedicated=batch:NoSchedule\` mà pod không có toleration. Các node còn lại phải còn ${MEM_REQUEST}Mi bộ nhớ và ${CPU_REQUEST_M}m CPU chưa bị request; mức dùng thực tế không quan trọng. Chấm điểm: node còn trống nhiều nhất thắng. Được chọn: \`${pod.node ?? 'không có'}\`.`,
      ),
      state: [schedulerPanel(pod), nodesPanel(shadow)],
    });
  }
  t.hop('scheduler', 'apiserver', {
    duration: 40,
    title: L('POST …/pods/<name>/binding ×3', 'POST …/pods/<name>/binding ×3'),
    detail: L('Binding sets `spec.nodeName`. The scheduler never talks to a node; it only writes this one field.', 'Binding đặt giá trị `spec.nodeName`. Scheduler không bao giờ nói chuyện với node; nó chỉ ghi đúng trường này.'),
  });

  t.phase(L('Run', 'Chạy'));
  t.hop('apiserver', 'kubelet', {
    duration: 4200,
    title: L('Each kubelet sees a pod bound to its node', 'Mỗi kubelet thấy một pod được bind vào node của nó'),
    detail: L(
      'The kubelet watches pods whose `spec.nodeName` is its own node. It asks the container runtime (containerd) to pull the image, the CNI plugin gives the pod an IP, and the container starts. The pod is `Running` but not yet `Ready`.',
      'kubelet watch các pod có `spec.nodeName` là chính node của nó. Nó yêu cầu container runtime (containerd) kéo image, plugin CNI cấp IP cho pod, rồi container khởi động. Pod ở trạng thái `Running` nhưng chưa `Ready`.',
    ),
  });
  t.hop('kubelet', 'apiserver', {
    duration: 3000,
    status: 'success',
    title: L('Readiness passes, status written back', 'Readiness đạt, trạng thái được ghi lại'),
    detail: L('The kubelet reports `Ready=True` and the pod IP in the pod\'s status. Status flows up through the API server too.', 'kubelet báo `Ready=True` cùng IP của pod vào status của pod. Trạng thái cũng đi lên qua API server.'),
  });
  t.hop('apiserver', 'controllers', {
    duration: 60,
    status: 'success',
    title: L('EndpointSlice controller adds the addresses', 'EndpointSlice controller thêm các địa chỉ'),
    detail: L(`The Service selects \`app: ${APP}\`. Only Ready pods become serving endpoints, so traffic starts only now. kube-proxy on every node watches the slices and programs the rules for ClusterIP.`, `Service chọn \`app: ${APP}\`. Chỉ pod Ready mới trở thành endpoint phục vụ, nên traffic chỉ bắt đầu từ lúc này. kube-proxy trên mỗi node watch các slice và cài quy tắc cho ClusterIP.`),
    state: [terminalPanel('controllers', `kubectl get endpoints ${APP} -n ${NAMESPACE}`, endpointsLine(pods, '9s'))],
  });
  const ages = Object.fromEntries(pods.map((pod) => [pod.name, 11]));
  t.hop('kubectl', 'apiserver', {
    duration: 80,
    status: 'success',
    title: same(`kubectl get pods -n ${NAMESPACE} -o wide`),
    detail: L('Current state now matches desired state. The controllers keep watching, so the loop is never "done": any difference later starts it again.', 'Trạng thái hiện tại giờ đã khớp với trạng thái mong muốn. Các controller vẫn tiếp tục watch, nên vòng lặp không bao giờ "xong": bất kỳ khác biệt nào về sau lại khởi động nó.'),
    state: [terminalPanel('kubectl', `kubectl get pods -n ${NAMESPACE} -o wide`, getPodsWide(pods, ages))],
  });

  const placed = pods.filter((pod) => pod.node).length;
  return t.build(
    { ok: placed === REPLICAS, code: 'reconciled', summary: L(`${placed} of ${REPLICAS} pods Running and Ready on ${[...new Set(pods.map((pod) => pod.node))].join(' and ')}, behind one Service.`, `${placed} trên ${REPLICAS} pod Running và Ready trên ${[...new Set(pods.map((pod) => pod.node))].join(' và ')}, đứng sau một Service.`) },
    { placed, replicaSet: REPLICA_SET },
  );
}

// --- 2. A pod is deleted -------------------------------------------------------------------------

function selfHealStory(): Trace {
  const { nodes, ipam } = newCluster();
  const pods = createPods(nodes, ipam, SEEDS.slice(0, REPLICAS));
  const t = traceBuilder({ id: 'k8s-self-heal', title: L('Delete a pod and watch it come back', 'Xoá một pod và xem nó quay lại'), nodes: NODES, links: LINKS, lanes: LANES });
  const ages = Object.fromEntries(pods.map((pod) => [pod.name, 3 * 86400]));
  const victim = pods[0];
  if (!victim?.node) throw new Error('first pod was not placed');

  t.phase(L('Before', 'Trước đó'));
  t.hop('kubectl', 'apiserver', {
    duration: 80,
    title: same(`kubectl get pods -n ${NAMESPACE} -o wide`),
    detail: L(`Three pods of \`${REPLICA_SET}\`, up for three days.`, `Ba pod của \`${REPLICA_SET}\`, đã chạy ba ngày.`),
    state: [terminalPanel('kubectl', `kubectl get pods -n ${NAMESPACE} -o wide`, getPodsWide(pods, ages))],
  });

  t.phase(L('Delete', 'Xoá'));
  t.hop('kubectl', 'apiserver', {
    duration: 60,
    title: same(`kubectl delete pod ${victim.name} -n ${NAMESPACE}`),
    detail: L(
      'The API server does not remove the pod at once: it sets `deletionTimestamp` and a 30 second grace period (`terminationGracePeriodSeconds`). The pod shows as `Terminating`.',
      'API server không xoá pod ngay: nó đặt `deletionTimestamp` cùng thời gian ân hạn 30 giây (`terminationGracePeriodSeconds`). Pod hiện là `Terminating`.',
    ),
    state: [terminalPanel('kubectl', `kubectl delete pod ${victim.name} -n ${NAMESPACE}`, [`pod "${victim.name}" deleted`])],
  });
  const remaining = pods.slice(1);
  t.hop('apiserver', 'controllers', {
    duration: 40,
    title: L('Endpoints shrink first', 'Endpoint bị rút trước tiên'),
    detail: L(`A terminating pod is no longer a serving endpoint, so \`${victim.ip ?? ''}\` leaves the Service while the process is still shutting down. Your app should finish in-flight requests on SIGTERM.`, `Pod đang dừng không còn là endpoint phục vụ, nên \`${victim.ip ?? ''}\` rời khỏi Service trong khi tiến trình vẫn đang tắt. Ứng dụng của bạn nên xử lý xong các request dở dang khi nhận SIGTERM.`),
    state: [terminalPanel('controllers', `kubectl get endpoints ${APP} -n ${NAMESPACE}`, endpointsLine(remaining, '3d'))],
  });
  t.hop('apiserver', 'kubelet', {
    duration: 1200,
    title: L(`kubelet on ${victim.node}: SIGTERM`, `kubelet trên ${victim.node}: SIGTERM`),
    detail: L('The kubelet runs any `preStop` hook, sends SIGTERM to the container and waits up to the grace period before SIGKILL. The process exits, and the pod object is removed.', 'kubelet chạy hook `preStop` nếu có, gửi SIGTERM tới container và chờ tối đa hết thời gian ân hạn trước khi gửi SIGKILL. Tiến trình thoát, và đối tượng pod bị xoá.'),
  });

  t.phase(L('Reconcile', 'Đối chiếu'));
  // Give the victim's requests back, then let the ReplicaSet controller replace it.
  const freed = nodes.find((node) => node.name === victim.node);
  if (freed) freed.requested.memMi -= MEM_REQUEST;
  if (freed) freed.requested.cpuM -= CPU_REQUEST_M;
  const [replacement] = createPods(nodes, ipam, ['replacement']);
  if (!replacement) throw new Error('no replacement');
  t.hop('apiserver', 'controllers', {
    duration: 40,
    title: L(`ReplicaSet controller: 2 of ${REPLICAS}`, `ReplicaSet controller: 2 trên ${REPLICAS}`),
    detail: L(
      'Terminating pods do not count towards `replicas`. The controller sees two and creates one more from the same template. It does not "restart" the old pod: the replacement has a new name, a new UID and, usually, a new IP.',
      'Pod đang dừng không được tính vào `replicas`. Controller thấy còn hai và tạo thêm một pod từ cùng template. Nó không "khởi động lại" pod cũ: pod thay thế có tên mới, UID mới và thường là IP mới.',
    ),
  });
  t.hop('apiserver', 'scheduler', {
    duration: 40,
    title: L(`Filter and score for ${replacement.name}`, `Lọc và chấm điểm cho ${replacement.name}`),
    detail: L(`The scheduler starts from scratch for the new pod. Picked: \`${replacement.node ?? 'none'}\`.`, `Scheduler tính lại từ đầu cho pod mới. Được chọn: \`${replacement.node ?? 'không có'}\`.`),
    state: [schedulerPanel(replacement)],
  });
  t.hop('apiserver', 'kubelet', {
    duration: 3500,
    status: 'success',
    title: L('Start, pass readiness, rejoin the Service', 'Khởi động, qua readiness, quay lại Service'),
    detail: L('The image is already cached on the node, so the start is quick. Once Ready, the new IP is added to the endpoints.', 'Image đã có sẵn trong cache của node, nên khởi động nhanh. Khi đã Ready, IP mới được thêm vào endpoint.'),
  });
  const after = [...remaining, replacement];
  const afterAges = { ...ages, [replacement.name]: 9 };
  t.hop('kubectl', 'apiserver', {
    duration: 80,
    status: 'success',
    title: same(`kubectl get pods -n ${NAMESPACE} -o wide`),
    detail: L('Back to three. This is the whole reason to run a Deployment rather than a bare pod: nobody owns a bare pod, so nothing would have replaced it.', 'Lại đủ ba. Đây chính là lý do chạy Deployment thay vì một pod trần: không ai sở hữu pod trần, nên sẽ chẳng có gì thay thế nó.'),
    state: [terminalPanel('kubectl', `kubectl get pods -n ${NAMESPACE} -o wide`, getPodsWide(after, afterAges)), terminalPanel('controllers', `kubectl get endpoints ${APP} -n ${NAMESPACE}`, endpointsLine(after, '3d'), 'endpoints')],
  });
  return t.build(
    { ok: true, code: 'healed', summary: L(`${victim.name} was replaced by ${replacement.name} on ${replacement.node ?? '?'} (${replacement.ip ?? '?'}).`, `${victim.name} được thay bằng ${replacement.name} trên ${replacement.node ?? '?'} (${replacement.ip ?? '?'}).`) },
    { replacement: replacement.name, node: replacement.node ?? 'none' },
  );
}

// --- 3. Scale beyond what fits -------------------------------------------------------------------

function pendingStory(): Trace {
  const { nodes, ipam } = newCluster();
  const first = createPods(nodes, ipam, SEEDS.slice(0, REPLICAS));
  const t = traceBuilder({ id: 'k8s-pending', title: L('Scale to five replicas', 'Scale lên năm replica'), nodes: NODES, links: LINKS, lanes: LANES });

  t.phase(L('Scale', 'Scale'));
  t.hop('kubectl', 'apiserver', {
    duration: 60,
    title: same(`kubectl scale deployment ${APP} -n ${NAMESPACE} --replicas=5`),
    detail: L('Black Friday is coming. `replicas` on the Deployment goes from 3 to 5, and the deployment controller passes it down to the ReplicaSet.', 'Black Friday sắp tới. `replicas` của Deployment tăng từ 3 lên 5, và deployment controller truyền con số đó xuống ReplicaSet.'),
    state: [terminalPanel('kubectl', `kubectl scale deployment ${APP} -n ${NAMESPACE} --replicas=5`, [`deployment.apps/${APP} scaled`])],
  });
  const extra = createPods(nodes, ipam, SEEDS.slice(REPLICAS, 5));
  t.hop('controllers', 'apiserver', {
    duration: 40,
    title: L('ReplicaSet controller: 3 of 5, create 2 pods', 'ReplicaSet controller: 3 trên 5, tạo 2 pod'),
    detail: L('Two new pods, both unbound.', 'Hai pod mới, cả hai đều chưa được bind.'),
  });

  t.phase(L('Schedule', 'Lập lịch'));
  const shadow = cloneNodes(CLUSTER);
  for (let i = 0; i < REPLICAS; i += 1) schedule(shadow, SHAPE);
  for (const pod of extra) {
    schedule(shadow, SHAPE);
    t.hop('apiserver', 'scheduler', {
      duration: 40,
      status: pod.node ? 'delivered' : 'error',
      title: pod.node ? L(`${pod.name} → ${pod.node}`, `${pod.name} → ${pod.node}`) : L(`${pod.name}: FailedScheduling`, `${pod.name}: FailedScheduling`),
      detail: pod.node
        ? L(`\`${pod.node}\` still has ${MEM_REQUEST}Mi of memory unrequested.`, `\`${pod.node}\` vẫn còn ${MEM_REQUEST}Mi bộ nhớ chưa bị request.`)
        : L(
            `No node passes the filter. The scheduler counts requests, not usage: the workers may be half idle, but their memory is already promised to other pods. \`worker-c\` has room but is tainted for batch jobs. The pod stays \`Pending\` and the scheduler retries whenever the cluster changes.`,
            `Không node nào qua được bước lọc. Scheduler tính theo request, không theo mức dùng: các worker có thể đang rảnh một nửa, nhưng bộ nhớ của chúng đã được hứa cho pod khác. \`worker-c\` còn chỗ nhưng mang taint dành cho batch job. Pod ở lại \`Pending\` và scheduler thử lại mỗi khi cluster thay đổi.`,
          ),
      state: [schedulerPanel(pod), nodesPanel(shadow)],
    });
  }
  const pending = extra.filter((pod) => !pod.node);
  const stuck = pending[0];
  t.hop('kubectl', 'apiserver', {
    duration: 80,
    status: pending.length > 0 ? 'error' : 'success',
    title: same(`kubectl get pods -n ${NAMESPACE} -o wide`),
    detail: L(`${pending.length} pod(s) \`Pending\` with no node and no IP. They take no traffic and use nothing; they simply wait.`, `${pending.length} pod \`Pending\`, không có node và không có IP. Chúng không nhận traffic và không dùng tài nguyên gì; chúng chỉ chờ.`),
    state: [terminalPanel('kubectl', `kubectl get pods -n ${NAMESPACE} -o wide`, getPodsWide([...first, ...extra], { ...Object.fromEntries(first.map((pod) => [pod.name, 3 * 86400])), ...Object.fromEntries(extra.map((pod) => [pod.name, 41])) }))],
  });
  if (stuck?.decision.message) {
    t.hop('kubectl', 'apiserver', {
      duration: 80,
      status: 'error',
      title: same(`kubectl describe pod ${stuck.name} -n ${NAMESPACE}`),
      detail: L(
        'The Events section says exactly why. Read it per node: one node was rejected by its taint, the others because their requests are already promised (a node can lack both CPU and memory, so the counts can add up to more than three). Fixes that work: free requests (right-size other workloads), add a node (or let the cluster autoscaler do it), or lower this pod\'s request only if it really uses less. Adding a toleration would push shop traffic onto the batch node, which the taint exists to prevent.',
        'Phần Events nói rõ lý do. Hãy đọc theo từng node: một node bị loại vì taint, các node còn lại vì request của chúng đã được hứa hết (một node có thể thiếu cả CPU lẫn bộ nhớ, nên tổng các con số có thể lớn hơn ba). Cách sửa đúng: giải phóng request (đặt lại kích cỡ cho workload khác), thêm node (hoặc để cluster autoscaler làm), hoặc giảm request của pod này chỉ khi nó thực sự dùng ít hơn. Thêm toleration sẽ đẩy traffic của shop lên node batch, đúng điều mà taint đó tồn tại để ngăn.',
      ),
      state: [terminalPanel('kubectl', `kubectl describe pod ${stuck.name} -n ${NAMESPACE}`, ['Events:', ...table([['  Type', 'Reason', 'Age', 'From', 'Message'], ['  ----', '------', '----', '----', '-------'], ['  Warning', 'FailedScheduling', '41s', 'default-scheduler', stuck.decision.message]], 2)])],
    });
  }
  const placed = [...first, ...extra].filter((pod) => pod.node).length;
  return t.build(
    { ok: pending.length === 0, code: pending.length === 0 ? 'scaled' : 'pending', summary: L(`${placed} of 5 replicas Running; ${pending.length} Pending: ${stuck?.decision.message ?? ''}`, `${placed} trên 5 replica Running; ${pending.length} Pending: ${stuck?.decision.message ?? ''}`) },
    { placed, pending: pending.length, message: stuck?.decision.message ?? '' },
  );
}

export const applyDeployment = () => applyStory();
export const deletePod = () => selfHealStory();
export const scaleBeyondFit = () => pendingStory();
