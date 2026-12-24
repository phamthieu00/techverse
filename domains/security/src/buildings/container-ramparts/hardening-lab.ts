import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { linesPanel } from '../owasp-proving-ground/panels';
import { callByName, judge, PODS, storefrontEgress, TO_DNS, TO_ORDERS, type CallResult, type Network, type NetworkPolicy } from './network-policy';
import { admissionError, admissionWarning, looseSettings, podSecurity, procStatus, RESTRICTED, securityYaml, startContainer, type PodSpec, type PssLevel, type SecurityContext, type StartResult } from './pod-security';
import { authorize, bind, EDIT_RULES, forbiddenMessage, httpLine, STOREFRONT, VIEW_RULES, type ApiRequest, type RoleBinding } from './rbac';

/**
 * Lab: the storefront is the public face of a shop, and next week testers
 * will be given a shell inside its container. The learner chooses the image
 * user, the securityContext, the root filesystem, the namespace labels, the
 * RoleBinding and the NetworkPolicy. The run rolls the new version out,
 * places an order, tries what the testers will try, and then lets a normal
 * week happen in the namespace.
 */

const CACHE = '/tmp/render-cache';

const CONTEXTS: Record<string, SecurityContext> = {
  none: {},
  nonroot: { runAsNonRoot: true },
  restricted: RESTRICTED,
  'restricted-uid': { ...RESTRICTED, runAsUser: 1000 },
};
const IMAGE_USERS: Record<string, string> = { none: '', node: 'node', '1000': '1000' };
const ROOT_FS = ['writable', 'read-only', 'read-only-tmp'];

interface NamespaceLabels {
  enforce: PssLevel;
  warn: PssLevel;
  yaml: Label[];
}
const label = (mode: string, level: PssLevel) => `pod-security.kubernetes.io/${mode}: ${level}`;
const NAMESPACE: Record<string, NamespaceLabels> = {
  none: { enforce: 'privileged', warn: 'privileged', yaml: [L('labels: {}   # nothing set', 'labels: {}   # chưa đặt gì')] },
  warn: { enforce: 'privileged', warn: 'restricted', yaml: [label('warn', 'restricted'), label('audit', 'restricted')] },
  baseline: { enforce: 'baseline', warn: 'restricted', yaml: [label('enforce', 'baseline'), label('warn', 'restricted'), label('audit', 'restricted')] },
  restricted: { enforce: 'restricted', warn: 'privileged', yaml: [label('enforce', 'restricted')] },
};

const BINDINGS: Record<string, RoleBinding[]> = { edit: [bind('edit', EDIT_RULES)], view: [bind('view', VIEW_RULES)], none: [] };

const INGRESS_ONLY: NetworkPolicy = {
  name: 'storefront-ingress',
  namespace: 'shop',
  podSelector: PODS.storefront.labels,
  policyTypes: ['Ingress'],
  ingress: [{ peers: [{ namespaceSelector: { 'kubernetes.io/metadata.name': 'ingress-nginx' } }], ports: [{ protocol: 'TCP', port: 3000 }] }],
};
const POLICIES: Record<string, NetworkPolicy[]> = {
  none: [],
  ingress: [INGRESS_ONLY],
  orders: [storefrontEgress([TO_ORDERS])],
  'orders-dns': [storefrontEgress([TO_ORDERS, TO_DNS])],
};

/** Another team's Deployment in the same namespace. It has no securityContext and runs as root. */
const PRINTER: PodSpec = { name: 'invoice-printer-7d9c5f6b8-k2x9p', namespace: 'shop', container: 'printer', imageUser: '', security: {}, emptyDirs: [] };
/** A copy-pasted troubleshooting pod with the node's process list and every privilege. */
const DEBUG_POD: PodSpec = { name: 'debug-tools', namespace: 'shop', container: 'debug', imageUser: '', security: { privileged: true }, hostPID: true, emptyDirs: [] };

const LIST_SECRETS: ApiRequest = { verb: 'list', group: '', resource: 'secrets', namespace: 'shop' };
const LIST_CONFIG: ApiRequest = { verb: 'list', group: '', resource: 'configmaps', namespace: 'shop' };

export interface HardeningPlan {
  user: string;
  context: string;
  rootfs: string;
  namespace: string;
  rbac: string;
  network: string;
}

function planFrom(config: Record<string, unknown>): HardeningPlan {
  const pick = (value: unknown, allowed: string[], fallback: string) => allowed.find((candidate) => candidate === value) ?? fallback;
  return {
    user: pick(config.user, Object.keys(IMAGE_USERS), 'none'),
    context: pick(config.context, Object.keys(CONTEXTS), 'none'),
    rootfs: pick(config.rootfs, ROOT_FS, 'writable'),
    namespace: pick(config.namespace, Object.keys(NAMESPACE), 'none'),
    rbac: pick(config.rbac, Object.keys(BINDINGS), 'edit'),
    network: pick(config.network, Object.keys(POLICIES), 'none'),
  };
}

export interface HardeningRun {
  labels: NamespaceLabels;
  pod: PodSpec;
  /** The API server's refusal of the new pod, if any. */
  refused?: string;
  start?: StartResult;
  running: boolean;
  /** The pod that serves customers: the new one, or the old one when the rollout is stuck. */
  serving: PodSpec;
  order: CallResult;
  loose: string[];
  readsSecrets: boolean;
  readsConfig: boolean;
  reachesDb: boolean;
  reachesInternet: boolean;
  printerRestarts: boolean;
  debugRefused: boolean;
}

export function runPlan(plan: HardeningPlan): HardeningRun {
  const labels = NAMESPACE[plan.namespace] ?? { enforce: 'privileged', warn: 'privileged', yaml: [] };
  const security: SecurityContext = { ...CONTEXTS[plan.context], ...(plan.rootfs === 'writable' ? {} : { readOnlyRootFilesystem: true }) };
  const base = { namespace: 'shop', container: 'storefront', writesTo: CACHE };
  const pod: PodSpec = { ...base, name: 'storefront-9d8c6b5f77-c7r3w', imageUser: IMAGE_USERS[plan.user] ?? '', security, emptyDirs: plan.rootfs === 'read-only-tmp' ? ['/tmp'] : [] };
  const old: PodSpec = { ...base, name: 'storefront-6b7f9c5d8-q4x7m', imageUser: '', security: {}, emptyDirs: [] };
  const admitted = podSecurity(labels.enforce, pod).length === 0;
  const start = admitted ? startContainer(pod) : undefined;
  const running = start?.status === 'Running';
  const serving = running ? pod : old;
  const network: Network = { enforced: true, policies: POLICIES[plan.network] ?? [] };
  const bindings = BINDINGS[plan.rbac] ?? [];
  const reaches = (to: (typeof PODS)[keyof typeof PODS], port: number) => judge(network, { from: PODS.storefront, to, protocol: 'TCP', port }).allowed;
  return {
    labels,
    pod,
    ...(admitted ? {} : { refused: admissionError(labels.enforce, pod) }),
    ...(start ? { start } : {}),
    running,
    serving,
    order: callByName(network, PODS.storefront, PODS.orders, 8080),
    loose: looseSettings(serving),
    readsSecrets: authorize(bindings, STOREFRONT, LIST_SECRETS),
    readsConfig: authorize(bindings, STOREFRONT, LIST_CONFIG),
    reachesDb: reaches(PODS.ledgerDb, 5432),
    reachesInternet: reaches(PODS.internet, 443),
    printerRestarts: podSecurity(labels.enforce, PRINTER).length === 0,
    debugRefused: podSecurity(labels.enforce, DEBUG_POD).length > 0,
  };
}

const RESTART_HINT = L('The old pod keeps serving, with its old settings.', 'Pod cũ vẫn phục vụ, với các thiết lập cũ.');

function startDetail(run: HardeningRun): LocalizedText {
  if (run.refused) return L(`The namespace enforces a level this pod does not meet, so the pod is never created. The Deployment itself was accepted; the message is an event on the ReplicaSet. ${RESTART_HINT.en}`, `Namespace bắt buộc một mức mà pod này không đạt, nên pod không bao giờ được tạo. Bản thân Deployment thì được chấp nhận; thông báo nằm trong event của ReplicaSet. ${RESTART_HINT.vi}`);
  if (run.start?.status === 'CreateContainerConfigError') return L(`Admitted, and then refused by the kubelet: it checks the user that the image will run as. ${RESTART_HINT.en}`, `Được chấp nhận, rồi bị kubelet từ chối: nó kiểm tra user mà image sẽ chạy. ${RESTART_HINT.vi}`);
  if (run.start?.status === 'CrashLoopBackOff') return L(`The container starts, and the application stops at its first write: it keeps rendered pages in \`${CACHE}\`. ${RESTART_HINT.en}`, `Container khởi động, rồi ứng dụng dừng ngay lần ghi đầu tiên: nó giữ các trang đã render trong \`${CACHE}\`. ${RESTART_HINT.vi}`);
  return L('The new version runs and replaces the old pod.', 'Phiên bản mới chạy và thay thế pod cũ.');
}

export const hardeningLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Harden the `shop` namespace so that a shell inside the storefront container is worth as little as possible, while the storefront still takes orders and the other team\'s Deployment still restarts.',
    'Gia cố namespace `shop` sao cho một shell bên trong container storefront đáng giá càng ít càng tốt, trong khi storefront vẫn nhận đơn hàng và Deployment của nhóm khác vẫn khởi động lại được.',
  ),
  brief: L(
    `The storefront is the only service that customers reach. Next week a security team gets a shell inside its container and reports everything it can reach from there, so **the container counts as compromised** and you decide what that is worth. The application listens on port 3000, calls \`http://orders\` (the pods behind it listen on 8080), reads its settings from the environment, never calls the Kubernetes API, and keeps rendered pages in \`${CACHE}\`. Its files are readable by any user. The namespace also holds \`invoice-printer\`, a Deployment of another team that runs as root and will be fixed next quarter. The cluster's network plugin enforces policies. Each run rolls out your version as a normal rolling update, places an order, plays the tester, and then lets a week pass.`,
    `Storefront là dịch vụ duy nhất mà khách hàng chạm tới. Tuần sau một nhóm bảo mật sẽ được trao một shell bên trong container của nó và báo cáo mọi thứ họ chạm tới được từ đó, nên **container này được coi là đã bị chiếm quyền** và bạn quyết định điều đó đáng giá bao nhiêu. Ứng dụng lắng nghe trên cổng 3000, gọi \`http://orders\` (các pod phía sau lắng nghe trên 8080), đọc cấu hình từ biến môi trường, không bao giờ gọi Kubernetes API, và giữ các trang đã render trong \`${CACHE}\`. User nào cũng đọc được các file của nó. Trong namespace còn có \`invoice-printer\`, một Deployment của nhóm khác đang chạy bằng root và sẽ được sửa vào quý sau. Network plugin của cluster có thực thi policy. Mỗi lần chạy sẽ triển khai phiên bản của bạn như một rolling update bình thường, đặt một đơn hàng, đóng vai người kiểm thử, rồi để một tuần trôi qua.`,
  ),
  params: [
    {
      id: 'user',
      kind: 'select',
      label: L('USER in the Dockerfile', 'USER trong Dockerfile'),
      help: L('In the official Node.js images, the user node has uid 1000.', 'Trong các image Node.js chính thức, user node có uid 1000.'),
      options: [
        { value: 'none', label: L('No USER line', 'Không có dòng USER') },
        { value: 'node', label: same('USER node') },
        { value: '1000', label: same('USER 1000') },
      ],
      default: 'none',
    },
    {
      id: 'context',
      kind: 'select',
      label: L('securityContext of the container', 'securityContext của container'),
      help: L('"The restricted four" are runAsNonRoot: true, allowPrivilegeEscalation: false, capabilities.drop: [ALL] and seccompProfile: RuntimeDefault.', '"Bốn trường của restricted" là runAsNonRoot: true, allowPrivilegeEscalation: false, capabilities.drop: [ALL] và seccompProfile: RuntimeDefault.'),
      options: [
        { value: 'none', label: L('Nothing set', 'Không đặt gì') },
        { value: 'nonroot', label: same('runAsNonRoot: true') },
        { value: 'restricted', label: L('The restricted four', 'Bốn trường của restricted') },
        { value: 'restricted-uid', label: L('The restricted four + runAsUser: 1000', 'Bốn trường của restricted + runAsUser: 1000') },
      ],
      default: 'none',
    },
    {
      id: 'rootfs',
      kind: 'select',
      label: L('Root filesystem', 'Filesystem gốc'),
      options: [
        { value: 'writable', label: L('Writable', 'Ghi được') },
        { value: 'read-only', label: same('readOnlyRootFilesystem: true') },
        { value: 'read-only-tmp', label: L('readOnlyRootFilesystem: true, emptyDir on /tmp', 'readOnlyRootFilesystem: true, emptyDir ở /tmp') },
      ],
      default: 'writable',
    },
    {
      id: 'namespace',
      kind: 'select',
      label: L('Pod Security labels on the namespace', 'Nhãn Pod Security trên namespace'),
      help: L('They apply to every pod in shop, not only to yours.', 'Chúng áp dụng cho mọi pod trong shop, không chỉ pod của bạn.'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'warn', label: same('warn + audit: restricted') },
        { value: 'baseline', label: same('enforce: baseline, warn + audit: restricted') },
        { value: 'restricted', label: same('enforce: restricted') },
      ],
      default: 'none',
    },
    {
      id: 'rbac',
      kind: 'select',
      label: L('Permissions of the storefront service account', 'Quyền của service account storefront'),
      help: L('edit and view are ClusterRoles that ship with Kubernetes, bound here inside the namespace.', 'edit và view là các ClusterRole có sẵn của Kubernetes, ở đây được gắn trong phạm vi namespace.'),
      options: [
        { value: 'edit', label: same('RoleBinding → edit') },
        { value: 'view', label: same('RoleBinding → view') },
        { value: 'none', label: L('No RoleBinding, automountServiceAccountToken: false', 'Không có RoleBinding, automountServiceAccountToken: false') },
      ],
      default: 'edit',
    },
    {
      id: 'network',
      kind: 'select',
      label: L('NetworkPolicy for the storefront pods', 'NetworkPolicy cho các pod storefront'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'ingress', label: L('Ingress: only from the ingress controller', 'Ingress: chỉ nhận từ ingress controller') },
        { value: 'orders', label: L('Egress: only to orders on 8080', 'Egress: chỉ tới orders trên 8080') },
        { value: 'orders-dns', label: L('Egress: orders on 8080, and kube-dns on 53', 'Egress: orders trên 8080, và kube-dns trên 53') },
      ],
      default: 'none',
    },
  ],
  simulate(raw) {
    const plan = planFrom(raw);
    const run = runPlan(plan);
    const t = traceBuilder({
      id: 'security-harden-namespace',
      title: L('A rollout, a tester and a week', 'Một đợt triển khai, một người kiểm thử và một tuần'),
      nodes: [
        { id: 'admin', kind: 'user', label: L('kubectl', 'kubectl'), caption: L('you, and other teams', 'bạn, và các nhóm khác'), position: { x: 0, y: 40 } },
        { id: 'api', kind: 'server', label: L('API server', 'API server'), caption: 'namespace shop', position: { x: 280, y: 40 } },
        { id: 'storefront', kind: 'process', label: L('Storefront', 'Storefront'), caption: run.serving.name, position: { x: 280, y: 220 } },
        { id: 'dns', kind: 'dns', label: L('CoreDNS', 'CoreDNS'), caption: `kube-system · ${PODS.dns.ip}`, position: { x: 0, y: 220 } },
        { id: 'orders', kind: 'service', label: L('Orders', 'Orders'), caption: `shop · ${PODS.orders.ip}:8080`, position: { x: 0, y: 380 } },
        { id: 'ledger', kind: 'database', label: L('Payments database', 'Database của payments'), caption: `payments · ${PODS.ledgerDb.ip}:5432`, position: { x: 560, y: 380 } },
        { id: 'internet', kind: 'internet', label: L('Internet', 'Internet'), caption: `${PODS.internet.ip}:443`, position: { x: 560, y: 220 } },
      ],
      links: [
        { id: 'admin-api', a: 'admin', b: 'api', label: 'HTTPS' },
        { id: 'api-storefront', a: 'api', b: 'storefront', label: 'HTTPS' },
        { id: 'storefront-dns', a: 'storefront', b: 'dns', label: 'UDP 53' },
        { id: 'storefront-orders', a: 'storefront', b: 'orders', label: 'HTTP' },
        { id: 'storefront-ledger', a: 'storefront', b: 'ledger', label: 'TCP' },
        { id: 'storefront-internet', a: 'storefront', b: 'internet', label: 'HTTPS' },
      ],
    });

    t.phase(L('1 · Rollout', '1 · Triển khai'));
    const warned = podSecurity(run.labels.warn, run.pod).length > 0;
    t.hop('admin', 'api', {
      title: same('kubectl apply -f shop/'),
      detail: warned ? L('Accepted, with a warning. A warning stops nothing.', 'Được chấp nhận, kèm một cảnh báo. Cảnh báo không chặn gì cả.') : L('Accepted.', 'Được chấp nhận.'),
      state: [
        linesPanel('ns', 'api', L('Labels on namespace shop', 'Nhãn trên namespace shop'), run.labels.yaml),
        linesPanel('sc', 'storefront', L('Container settings', 'Thiết lập của container'), [L(`# image USER: ${run.pod.imageUser === '' ? '(none)' : run.pod.imageUser}`, `# USER của image: ${run.pod.imageUser === '' ? '(không có)' : run.pod.imageUser}`), ...securityYaml(run.pod.security), ...(run.pod.emptyDirs.length > 0 ? [L('volumes: [{ name: tmp, emptyDir: {} }]   # mounted at /tmp', 'volumes: [{ name: tmp, emptyDir: {} }]   # mount tại /tmp')] : [])]),
        ...(warned ? [linesPanel('warn', 'admin', L('What kubectl prints', 'kubectl in ra gì'), [admissionWarning(run.labels.warn, run.pod)])] : []),
      ],
    });
    const failure = run.refused === undefined ? run.start?.error : `Error creating: ${run.refused}`;
    t.hop('api', 'storefront', {
      status: run.running ? 'success' : 'error',
      title: same(run.running ? `Running · uid ${run.start?.uid ?? 0}` : run.refused ? 'FailedCreate' : (run.start?.status ?? '')),
      detail: startDetail(run),
      ...(failure === undefined ? {} : { state: [linesPanel('failure', 'storefront', L('Event or log', 'Event hoặc log'), [failure])] }),
    });

    t.phase(L('2 · A customer places an order', '2 · Một khách hàng đặt hàng'));
    t.hop('storefront', 'dns', {
      status: run.order === 'no-dns' ? 'error' : 'delivered',
      title: same(run.order === 'no-dns' ? 'Error: getaddrinfo EAI_AGAIN orders' : 'A? orders.shop.svc.cluster.local'),
      detail: run.order === 'no-dns' ? L('An egress policy now selects this pod, and no rule mentions DNS. The queries are dropped, so the name never resolves, and the rule for `orders` is never even used.', 'Giờ có một policy egress chọn pod này, và không quy tắc nào nhắc tới DNS. Các truy vấn bị loại bỏ, nên tên không bao giờ phân giải được, và quy tắc cho `orders` thậm chí chưa được dùng tới.') : L('Every call to a Service begins with a question to CoreDNS, in another namespace.', 'Mọi lời gọi tới một Service đều bắt đầu bằng một câu hỏi gửi CoreDNS, ở một namespace khác.'),
    });
    if (run.order !== 'no-dns') {
      t.hop('storefront', 'orders', { status: run.order === 'ok' ? 'success' : 'error', title: same(run.order === 'ok' ? 'POST http://orders/orders → 201 Created' : `connect ETIMEDOUT ${PODS.orders.ip}:8080`), detail: run.order === 'ok' ? L('The order is stored.', 'Đơn hàng đã được lưu.') : L('Blocked by a policy.', 'Bị policy chặn.') });
    }

    t.phase(L('3 · The tester has a shell in the container', '3 · Người kiểm thử có một shell trong container'));
    t.local('storefront', {
      status: run.loose.length === 0 ? 'success' : 'error',
      title: run.loose.length === 0 ? L('Little to work with', 'Chẳng có mấy thứ để dùng') : L(`Still open: ${run.loose.join(', ')}`, `Vẫn còn hở: ${run.loose.join(', ')}`),
      detail:
        run.loose.length === 0
          ? L('An ordinary user, no capabilities now or later, filtered system calls, and program files that cannot be changed. Only `/tmp` can be written.', 'Một user bình thường, không có capability lúc này lẫn về sau, system call bị lọc, và các file chương trình không thể thay đổi. Chỉ `/tmp` là ghi được.')
          : L('What a process can read about itself. Each open item is something the storefront does not need and an intruder can use, for instance to change the program that serves the next customer.', 'Những gì một tiến trình đọc được về chính nó. Mỗi mục còn hở là một thứ storefront không cần mà kẻ xâm nhập dùng được, chẳng hạn để sửa chương trình phục vụ khách hàng kế tiếp.'),
      state: [{ id: 'proc', nodeId: 'storefront', title: L('/proc/self/status and the root mount', '/proc/self/status và mount gốc'), rows: procStatus(run.serving) }],
    });
    const apiProbe = (request: ApiRequest, allowed: boolean, detail: LocalizedText) =>
      t.hop('storefront', 'api', {
        status: allowed ? 'error' : 'success',
        title: same(`${httpLine(request)} → ${allowed ? '200 OK' : '403 Forbidden'}`),
        detail: allowed ? detail : L('This identity may not. Without a mounted token, the tester would not even have this identity.', 'Danh tính này không được phép. Nếu không có token được mount, người kiểm thử thậm chí còn không có danh tính này.'),
        ...(allowed ? {} : { state: [linesPanel(`api-${request.resource}`, 'api', L('Response body, message', 'Body của response, trường message'), [forbiddenMessage(STOREFRONT, request)])] }),
      });
    apiProbe(LIST_SECRETS, run.readsSecrets, L('`edit` includes Secrets, and creating pods too. The storefront never needed either.', '`edit` bao gồm cả Secret, và cả việc tạo pod. Storefront chưa bao giờ cần thứ nào trong hai.'));
    apiProbe(LIST_CONFIG, run.readsConfig, L('No Secrets with `view`, but every ConfigMap, pod and Service: a map of the namespace, for an application that never calls the API.', 'Với `view` thì không có Secret, nhưng có mọi ConfigMap, pod và Service: một tấm bản đồ của namespace, dành cho một ứng dụng không bao giờ gọi API.'));
    const wayOut = (to: 'ledger' | 'internet', target: string, open: boolean, detail: LocalizedText) =>
      t.hop('storefront', to, { status: open ? 'error' : 'success', title: same(`nc -zvw3 ${target} → ${open ? 'open' : 'timed out'}`), detail: open ? detail : L('Dropped: the pod is isolated for egress, and no rule allows this. An intruder can skip DNS and use an address, but not skip the policy.', 'Bị loại bỏ: pod đã bị cô lập ở chiều egress, và không quy tắc nào cho phép kết nối này. Kẻ xâm nhập có thể bỏ qua DNS và dùng thẳng địa chỉ, nhưng không bỏ qua được policy.') });
    const openHint = plan.network === 'ingress' ? L(' The policy in place is about traffic **into** the storefront, so it does not limit what the storefront opens.', ' Policy đang có chỉ nói về lưu lượng **đi vào** storefront, nên nó không giới hạn những gì storefront mở ra.') : L('', '');
    wayOut('ledger', `${PODS.ledgerDb.ip} 5432`, run.reachesDb, { en: `Another team's database, in another namespace. Namespaces do not separate networks.${openHint.en}`, vi: `Database của nhóm khác, ở namespace khác. Namespace không ngăn cách mạng.${openHint.vi}` });
    wayOut('internet', `${PODS.internet.ip} 443`, run.reachesInternet, L('A way to bring tools in and data out.', 'Một đường để đưa công cụ vào và đưa dữ liệu ra.'));

    t.phase(L('4 · A normal week in the namespace', '4 · Một tuần bình thường trong namespace'));
    t.local('api', {
      status: run.printerRestarts ? 'success' : 'error',
      title: run.printerRestarts ? L('invoice-printer restarts on another node', 'invoice-printer khởi động lại trên node khác') : L('invoice-printer: 0/1 ready', 'invoice-printer: 0/1 sẵn sàng'),
      detail: run.printerRestarts ? L('A node was drained, and the pod was recreated. It is still not `restricted`; the audit log keeps a record if you asked for one.', 'Một node được drain, và pod được tạo lại. Nó vẫn chưa đạt `restricted`; audit log có ghi lại nếu bạn đã yêu cầu.') : L('A node was drained. Until then the pod had been running, because labels do not stop existing pods. Its replacement is refused, and the other team finds out from its customers.', 'Một node được drain. Trước đó pod vẫn chạy, vì nhãn không dừng các pod đang có. Pod thay thế bị từ chối, và nhóm kia biết chuyện qua khách hàng của họ.'),
      ...(run.printerRestarts ? {} : { state: [linesPanel('printer', 'api', L('kubectl describe replicaset', 'kubectl describe replicaset'), [`Error creating: ${admissionError(run.labels.enforce, PRINTER)}`])] }),
    });
    t.hop('admin', 'api', {
      status: run.debugRefused ? 'success' : 'error',
      title: same(`kubectl apply -f debug-tools.yaml → ${run.debugRefused ? '403 Forbidden' : 'pod/debug-tools created'}`),
      detail: run.debugRefused ? L('Someone pasted a troubleshooting pod from a forum: `privileged: true` and `hostPID: true`. That is close to root on the node, and `baseline` is already enough to refuse it.', 'Ai đó dán một pod gỡ lỗi từ diễn đàn: `privileged: true` và `hostPID: true`. Như thế gần như là root trên node, và chỉ `baseline` đã đủ để từ chối nó.') : L('Someone pasted a troubleshooting pod from a forum: `privileged: true` and `hostPID: true`. That is close to root on the node, and nothing here refuses it.', 'Ai đó dán một pod gỡ lỗi từ diễn đàn: `privileged: true` và `hostPID: true`. Như thế gần như là root trên node, và ở đây không có gì từ chối nó.'),
      ...(run.debugRefused ? { state: [linesPanel('debug', 'admin', L('What kubectl prints', 'kubectl in ra gì'), [`Error from server (Forbidden): error when creating "debug-tools.yaml": ${admissionError(run.labels.enforce, DEBUG_POD)}`])] } : {}),
    });

    const passed = { runs: run.running, order: run.order === 'ok', container: run.loose.length === 0, api: !run.readsSecrets && !run.readsConfig, network: !run.reachesDb && !run.reachesInternet, namespace: run.printerRestarts && run.debugRefused };
    const ok = Object.values(passed).every(Boolean);
    const mark = (good: boolean) => (good ? '✓' : '✗');
    return t.build(
      {
        ok,
        code: ok ? 'hardened' : 'not-yet',
        summary: {
          en: `New version runs ${mark(passed.runs)} · order placed ${mark(passed.order)} · container closed ${mark(passed.container)} · API closed ${mark(passed.api)} · network closed ${mark(passed.network)} · namespace guarded ${mark(passed.namespace)}`,
          vi: `Phiên bản mới chạy ${mark(passed.runs)} · đặt được đơn ${mark(passed.order)} · container kín ${mark(passed.container)} · API kín ${mark(passed.api)} · mạng kín ${mark(passed.network)} · namespace được canh ${mark(passed.namespace)}`,
        },
      },
      { running: run.running, order: run.order, loose: run.loose.join(', '), 'reads-secrets': run.readsSecrets, 'reads-config': run.readsConfig, 'reaches-db': run.reachesDb, 'reaches-internet': run.reachesInternet, 'printer-restarts': run.printerRestarts, 'debug-refused': run.debugRefused },
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const is = (id: string) => facts[id] === true;
    const loose = String(facts.loose ?? '');
    const check = (id: string, text: LocalizedText, passed: boolean, detail: LocalizedText): LabCheckResult => ({ id, label: text, passed, detail });
    const exits = [...(is('reaches-db') ? [`${PODS.ledgerDb.ip}:5432`] : []), ...(is('reaches-internet') ? [`${PODS.internet.ip}:443`] : [])].join(', ');
    return [
      check('runs', L('The new version of the storefront runs', 'Phiên bản mới của storefront chạy được'), is('running'), is('running') ? same('Running') : L('the rollout is stuck; the old pod still serves', 'đợt triển khai bị kẹt; pod cũ vẫn phục vụ')),
      check('order', L('A customer can place an order', 'Khách hàng đặt được đơn'), facts.order === 'ok', facts.order === 'ok' ? L('name resolved, order stored', 'phân giải được tên, đơn đã lưu') : L('`orders` does not resolve', 'không phân giải được `orders`')),
      check('container', L('Inside the container: not root, no extra privileges, no writable program files', 'Bên trong container: không phải root, không có đặc quyền thừa, không file chương trình nào ghi được'), loose === '', loose === '' ? L('nothing left open', 'không còn gì hở') : { en: `still open: ${loose}`, vi: `vẫn còn hở: ${loose}` }),
      check('api', L('The pod\'s identity reads nothing from the Kubernetes API', 'Danh tính của pod không đọc được gì từ Kubernetes API'), !is('reads-secrets') && !is('reads-config'), is('reads-secrets') ? L('it lists Secrets', 'nó liệt kê được Secret') : is('reads-config') ? L('it lists ConfigMaps, pods and Services', 'nó liệt kê được ConfigMap, pod và Service') : L('403 for both requests', '403 cho cả hai yêu cầu')),
      check('network', L('It reaches neither the payments database nor the internet', 'Nó không tới được cả database của payments lẫn internet'), exits === '', exits === '' ? L('both connections time out', 'cả hai kết nối đều hết thời gian chờ') : { en: `open: ${exits}`, vi: `đang mở: ${exits}` }),
      check('namespace', L('A privileged pod is refused, and `invoice-printer` still restarts', 'Pod đặc quyền bị từ chối, còn `invoice-printer` vẫn khởi động lại được'), is('printer-restarts') && is('debug-refused'), is('debug-refused') ? (is('printer-restarts') ? L('both as intended', 'cả hai đúng như ý') : L('`invoice-printer` cannot come back', '`invoice-printer` không quay lại được')) : L('the privileged pod was created', 'pod đặc quyền đã được tạo')),
    ];
  },
};
