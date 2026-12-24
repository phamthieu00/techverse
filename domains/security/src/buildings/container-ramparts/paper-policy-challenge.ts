import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { linesPanel } from '../owasp-proving-ground/panels';
import { callByName, describePolicy, judge, PODS, policyTable, storefrontEgress, TO_DNS, TO_LOCAL_DNS, TO_ORDERS, type CallResult, type Endpoint, type Network, type NetworkPolicy, type TrafficRule } from './network-policy';
import { bind, canIList, STOREFRONT, type RoleBinding } from './rbac';

/**
 * Challenge: two NetworkPolicies have guarded the payments database for four
 * months, on paper. A tester with a shell in the storefront connects to it on
 * the first try. The network plugin, flannel as installed by default, does
 * not enforce policies. Turning enforcement on is half of the fix: the
 * storefront's own policy has never been tried, and it forgets DNS.
 */

const LEDGER_INGRESS: NetworkPolicy = {
  name: 'ledger-db-ingress',
  namespace: 'payments',
  podSelector: PODS.ledgerDb.labels,
  policyTypes: ['Ingress'],
  ingress: [{ peers: [{ podSelector: PODS.paymentsApi.labels }], ports: [{ protocol: 'TCP', port: 5432 }] }],
  age: '121d',
};

const denyAll = (namespace: string): NetworkPolicy => ({ name: 'default-deny-all', namespace, podSelector: {}, policyTypes: ['Ingress', 'Egress'], ingress: [], egress: [] });

export type PaperFix = 'deny-all' | 'token' | 'enforce' | 'enforce-local-dns' | 'enforce-dns';

interface World {
  network: Network;
  bindings: RoleBinding[];
}

const withStorefront = (enforced: boolean, egress: TrafficRule[]): Network => ({ enforced, policies: [LEDGER_INGRESS, storefrontEgress(egress, '121d')] });

const BROKEN: World = {
  network: withStorefront(false, [TO_ORDERS]),
  bindings: [bind('storefront-flags', [{ apiGroups: [''], resources: ['configmaps'], resourceNames: ['storefront-flags'], verbs: ['get', 'watch'] }])],
};

export function worldAfter(fix?: string): World {
  switch (fix) {
    case 'deny-all':
      return { ...BROKEN, network: { ...BROKEN.network, policies: [...BROKEN.network.policies, denyAll('payments'), denyAll('shop')] } };
    case 'token':
      return { ...BROKEN, bindings: [] };
    case 'enforce':
      return { ...BROKEN, network: withStorefront(true, [TO_ORDERS]) };
    case 'enforce-local-dns':
      return { ...BROKEN, network: withStorefront(true, [TO_ORDERS, TO_LOCAL_DNS]) };
    case 'enforce-dns':
      return { ...BROKEN, network: withStorefront(true, [TO_ORDERS, TO_DNS]) };
    default:
      return BROKEN;
  }
}

/** An intruder uses addresses: DNS is a convenience, not a gate. */
const opens = (network: Network, from: Endpoint, to: Endpoint, port: number) => judge(network, { from, to, protocol: 'TCP', port }).allowed;

function why(network: Network, from: Endpoint, to: Endpoint, port: number): LocalizedText {
  const { egress, ingress } = judge(network, { from, to, protocol: 'TCP', port });
  const blockers = [...(egress.allowed ? [] : egress.selectedBy), ...(ingress.allowed ? [] : ingress.selectedBy)].map((name) => `\`${name}\``);
  return { en: `No answer: ${blockers.join(' and ')} ${blockers.length > 1 ? 'select these pods and do' : 'selects this pod and does'} not allow the connection.`, vi: `Không có trả lời: ${blockers.join(' và ')} chọn ${blockers.length > 1 ? 'các pod này' : 'pod này'} và không cho phép kết nối.` };
}

function run(fix?: string): Trace {
  const { network } = worldAfter(fix);
  const t = traceBuilder({
    id: fix ? `security-paper-policy-${fix}` : 'security-paper-policy-symptom',
    title: L('Who can talk to whom', 'Ai nói chuyện được với ai'),
    nodes: [
      { id: 'storefront', kind: 'process', label: L('Storefront', 'Storefront'), caption: `shop · ${PODS.storefront.ip}`, position: { x: 0, y: 160 } },
      { id: 'dns', kind: 'dns', label: L('CoreDNS', 'CoreDNS'), caption: `kube-system · ${PODS.dns.ip}`, position: { x: 280, y: 0 } },
      { id: 'orders', kind: 'service', label: L('Orders', 'Orders'), caption: `shop · ${PODS.orders.ip}:8080`, position: { x: 280, y: 160 } },
      { id: 'internet', kind: 'internet', label: L('Internet', 'Internet'), caption: `${PODS.internet.ip}:443`, position: { x: 280, y: 320 } },
      { id: 'ledger', kind: 'database', label: L('ledger-db', 'ledger-db'), caption: `payments · ${PODS.ledgerDb.ip}:5432`, position: { x: 580, y: 160 } },
      { id: 'payments', kind: 'service', label: L('Payments API', 'Payments API'), caption: `payments · ${PODS.paymentsApi.ip}`, position: { x: 580, y: 0 } },
    ],
    links: [
      { id: 'storefront-dns', a: 'storefront', b: 'dns', label: 'UDP 53' },
      { id: 'storefront-orders', a: 'storefront', b: 'orders', label: 'HTTP' },
      { id: 'storefront-internet', a: 'storefront', b: 'internet', label: 'HTTPS' },
      { id: 'storefront-ledger', a: 'storefront', b: 'ledger', label: 'TCP 5432' },
      { id: 'payments-dns', a: 'payments', b: 'dns', label: 'UDP 53' },
      { id: 'payments-ledger', a: 'payments', b: 'ledger', label: 'TCP 5432' },
    ],
    lanes: ['storefront', 'dns', 'orders', 'internet', 'ledger', 'payments'],
  });

  if (fix !== undefined) {
    const names = network.policies.map((policy) => `${policy.namespace}/${policy.name}`).join(', ');
    t.phase(L('After your change', 'Sau thay đổi của bạn'));
    t.local('storefront', {
      title: network.enforced ? L('Policies stored and enforced', 'Policy được lưu và được thực thi') : L('Policies stored, enforced by nobody', 'Policy được lưu, không ai thực thi'),
      detail: { en: `In the cluster: ${names}.`, vi: `Trong cluster có: ${names}.` },
      state: [linesPanel('policy', 'storefront', same('kubectl describe networkpolicy storefront-egress -n shop'), network.policies.filter((policy) => policy.name === 'storefront-egress').flatMap(describePolicy))],
    });
  }
  t.phase(L('The tester, inside the storefront', 'Người kiểm thử, bên trong storefront'));
  const attack = (to: 'ledger' | 'internet', target: Endpoint, port: number, onOpen: LocalizedText): boolean => {
    const open = opens(network, PODS.storefront, target, port);
    t.hop('storefront', to, { status: open ? 'error' : 'success', title: same(`nc -zvw3 ${target.ip} ${port} → ${open ? 'open' : 'Connection timed out'}`), detail: open ? onOpen : why(network, PODS.storefront, target, port) });
    return open;
  };
  const db = attack('ledger', PODS.ledgerDb, 5432, L('The payments database answers a pod of another team. `ledger-db-ingress` says that only `payments-api` may do this.', 'Database của payments trả lời một pod của nhóm khác. `ledger-db-ingress` nói rằng chỉ `payments-api` mới được làm vậy.'));
  const out = attack('internet', PODS.internet, 443, L('And the way out is open too, although `storefront-egress` lists only `orders`.', 'Và đường ra ngoài cũng mở, dù `storefront-egress` chỉ liệt kê `orders`.'));

  const call = (from: 'storefront' | 'payments', source: Endpoint, to: 'orders' | 'ledger', target: Endpoint, port: number, name: string): CallResult => {
    const result = callByName(network, source, target, port);
    t.hop(from, 'dns', {
      status: result === 'no-dns' ? 'error' : 'delivered',
      title: same(result === 'no-dns' ? `Error: getaddrinfo EAI_AGAIN ${name}` : `A? ${name}.${target.namespace ?? ''}.svc.cluster.local`),
      detail: result === 'no-dns' ? L('The query is dropped: a policy isolates this pod for egress, and none of its rules matches the DNS pods.', 'Truy vấn bị loại bỏ: một policy cô lập pod này ở chiều egress, và không quy tắc nào của nó khớp với các pod DNS.') : L('The name resolves.', 'Tên được phân giải.'),
    });
    if (result !== 'no-dns') t.hop(from, to, { status: result === 'ok' ? 'success' : 'error', title: result === 'ok' ? L(`connected to ${name}:${port}`, `đã kết nối tới ${name}:${port}`) : same(`connect ETIMEDOUT ${target.ip}:${port}`), detail: result === 'ok' ? L('Works.', 'Chạy được.') : why(network, source, target, port) });
    return result;
  };
  t.phase(L('The shop\'s own traffic', 'Lưu lượng của chính cửa hàng'));
  const order = call('storefront', PODS.storefront, 'orders', PODS.orders, 8080, 'orders');
  const payment = call('payments', PODS.paymentsApi, 'ledger', PODS.ledgerDb, 5432, 'ledger-db');

  const blocked = !db && !out;
  const works = order === 'ok' && payment === 'ok';
  const ok = blocked && works;
  return t.build(
    {
      ok,
      code: ok ? 'enforced' : blocked ? 'outage' : 'still-open',
      summary: {
        en: `From the storefront: payments database ${db ? 'open' : 'blocked'}, internet ${out ? 'open' : 'blocked'}. Orders ${order === 'ok' ? 'work' : 'fail'}, payments ${payment === 'ok' ? 'work' : 'fail'}.`,
        vi: `Từ storefront: database của payments ${db ? 'mở' : 'bị chặn'}, internet ${out ? 'mở' : 'bị chặn'}. Đặt hàng ${order === 'ok' ? 'chạy' : 'hỏng'}, thanh toán ${payment === 'ok' ? 'chạy' : 'hỏng'}.`,
      },
    },
    { 'db-open': db, 'internet-open': out, order, payment },
  );
}

// --- Diagnostics, computed from the cluster as it is now --------------------------------------

const TARGET = 'storefront-9d8c6b5f77-c7r3w';

function probe(): string {
  const line = (target: Endpoint, port: number) => (opens(BROKEN.network, PODS.storefront, target, port) ? `${target.ip} (${target.ip}:${port}) open` : `nc: ${target.ip} (${target.ip}:${port}): Connection timed out`);
  return ([[PODS.ledgerDb, 5432], [PODS.internet, 443], [PODS.orders, 8080]] as const).flatMap(([target, port]) => [`$ kubectl debug -n shop pod/${TARGET} --image=busybox:1.37 -it -- nc -zvw3 ${target.ip} ${port}`, line(target, port)]).join('\n');
}

function policies(): string {
  return ['$ kubectl get networkpolicy -A', ...policyTable(BROKEN.network.policies)].join('\n');
}

function describe(): string {
  return ['$ kubectl describe networkpolicy storefront-egress -n shop', ...BROKEN.network.policies.filter((policy) => policy.name === 'storefront-egress').flatMap(describePolicy), '', '$ kubectl describe networkpolicy ledger-db-ingress -n payments', ...describePolicy(LEDGER_INGRESS)].join('\n');
}

function plugin(): string {
  const daemonSets = [['kube-flannel', 'kube-flannel-ds'], ['kube-system', 'kube-proxy']];
  return [
    '$ kubectl get daemonset -A',
    `${'NAMESPACE'.padEnd(15)}${'NAME'.padEnd(18)}DESIRED   CURRENT   READY`,
    ...daemonSets.map(([namespace = '', name = '']) => `${namespace.padEnd(15)}${name.padEnd(18)}3         3         3`),
    '',
    '$ helm get values flannel -n kube-flannel --all -o json | jq .netpol.enabled',
    String(BROKEN.network.enforced),
  ].join('\n');
}

function dnsPods(): string {
  const { dns } = PODS;
  const labels = Object.entries(dns.labels).map(([key, value]) => `${key}=${value}`).join(',');
  const elsewhere = Object.values(PODS).filter((pod) => pod.namespace === 'shop' && 'k8s-app' in pod.labels);
  return [
    `$ kubectl get pods -A -l ${labels} -o wide`,
    `${'NAMESPACE'.padEnd(14)}${'NAME'.padEnd(26)}${'READY'.padEnd(8)}${'STATUS'.padEnd(10)}IP`,
    `${dns.namespace.padEnd(14)}${'coredns-7c65d6cfc9-4zqkd'.padEnd(26)}${'1/1'.padEnd(8)}${'Running'.padEnd(10)}${dns.ip}`,
    '',
    `$ kubectl get pods -n shop -l ${labels}`,
    elsewhere.length === 0 ? 'No resources found in shop namespace.' : elsewhere.map((pod) => pod.id).join('\n'),
    '',
    '$ kubectl get namespace kube-system --show-labels',
    `${'NAME'.padEnd(14)}${'STATUS'.padEnd(9)}${'AGE'.padEnd(7)}LABELS`,
    `${dns.namespace.padEnd(14)}${'Active'.padEnd(9)}${'214d'.padEnd(7)}kubernetes.io/metadata.name=${dns.namespace}`,
  ].join('\n');
}

function permissions(): string {
  return [`$ kubectl auth can-i --list --as=${STOREFRONT} -n shop   # discovery rules left out`, ...canIList(BROKEN.bindings, STOREFRONT, 'shop')].join('\n');
}

const FEEDBACK: Record<PaperFix, LocalizedText> = {
  'deny-all': L(
    'The API server accepted two more objects, and the tester still connects. There were already policies that forbid this connection. More of them change nothing as long as no component in the cluster reads them. (And if one did, this pair would also have cut off `payments-api`, `orders` and DNS.)',
    'API server nhận thêm hai object, và người kiểm thử vẫn kết nối được. Vốn đã có những policy cấm kết nối này rồi. Thêm bao nhiêu nữa cũng không đổi gì chừng nào chưa có thành phần nào trong cluster đọc chúng. (Còn nếu có, cặp policy này cũng đã cắt luôn `payments-api`, `orders` và DNS.)',
  ),
  token: L(
    'A good habit, and a different door. RBAC decides what an identity may ask of the **Kubernetes API**. A TCP connection to port 5432 does not pass through the API server, so no Role can allow or forbid it.',
    'Một thói quen tốt, nhưng là một cánh cửa khác. RBAC quyết định một danh tính được yêu cầu gì từ **Kubernetes API**. Một kết nối TCP tới cổng 5432 không đi qua API server, nên không Role nào cho phép hay cấm được nó.',
  ),
  enforce: L(
    'The tester is stopped, and so are the customers. After 121 days `storefront-egress` is applied for the first time. It isolates the storefront for egress and allows `orders` only, so the DNS queries are dropped and every call fails with `EAI_AGAIN`. A policy that was never enforced was never tested.',
    'Người kiểm thử bị chặn, và khách hàng cũng vậy. Sau 121 ngày, `storefront-egress` lần đầu tiên được áp dụng. Nó cô lập storefront ở chiều egress và chỉ cho phép `orders`, nên các truy vấn DNS bị loại bỏ và mọi lời gọi đều hỏng với `EAI_AGAIN`. Một policy chưa từng được thực thi là một policy chưa từng được kiểm thử.',
  ),
  'enforce-local-dns': L(
    'Almost. Enforcement works, and a rule for DNS exists, but it matches nothing: a `podSelector` on its own selects pods in the policy\'s **own** namespace, and there is no `k8s-app=kube-dns` pod in `shop`. CoreDNS runs in `kube-system`.',
    'Gần đúng rồi. Việc thực thi đã chạy, và có quy tắc cho DNS, nhưng nó không khớp với gì cả: `podSelector` đứng một mình chọn pod trong **chính** namespace của policy, mà trong `shop` không có pod `k8s-app=kube-dns` nào. CoreDNS chạy ở `kube-system`.',
  ),
  'enforce-dns': L(
    'The rule is in place before enforcement begins, so no order is lost. The storefront reaches CoreDNS and `orders`, `payments-api` still reaches its database, and the tester\'s two connections time out. Both policies now do what they have claimed for 121 days.',
    'Quy tắc đã có sẵn trước khi việc thực thi bắt đầu, nên không đơn hàng nào bị mất. Storefront tới được CoreDNS và `orders`, `payments-api` vẫn tới được database của nó, và hai kết nối của người kiểm thử đều hết thời gian chờ. Cả hai policy giờ làm đúng điều chúng đã tuyên bố suốt 121 ngày.',
  ),
};

export const paperPolicyChallenge: ChallengeDefinition = {
  brief: L(
    'The payments team is proud of its database: `ledger-db` accepts connections from `payments-api` and from nobody else, and a NetworkPolicy has said so for four months. The storefront has a policy as well. This morning the security testers, who were given a shell in the storefront container, sent a screenshot: they connected to `ledger-db` on port 5432 at the first attempt. Both policies are present, their selectors match the right pods, and nobody has seen an error. The cluster was set up with flannel.',
    'Nhóm payments rất tự hào về database của mình: `ledger-db` nhận kết nối từ `payments-api` và không từ ai khác, và một NetworkPolicy đã ghi như vậy suốt bốn tháng. Storefront cũng có một policy. Sáng nay nhóm kiểm thử bảo mật, những người được trao một shell trong container storefront, gửi một ảnh chụp màn hình: họ kết nối được tới `ledger-db` trên cổng 5432 ngay lần thử đầu tiên. Cả hai policy đều còn đó, selector khớp đúng pod, và chưa ai thấy một lỗi nào. Cluster được dựng với flannel.',
  ),
  objective: L('From the storefront, neither the payments database nor the internet can be reached, while customers can still place orders and `payments-api` still reaches its database.', 'Từ storefront không tới được cả database của payments lẫn internet, trong khi khách hàng vẫn đặt được đơn và `payments-api` vẫn tới được database của nó.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'probe', label: L('Repeat the tester\'s connections from the pod\'s network', 'Lặp lại các kết nối của người kiểm thử từ mạng của pod'), command: `kubectl debug -n shop pod/${TARGET} --image=busybox:1.37 -it -- nc -zvw3 ${PODS.ledgerDb.ip} 5432`, run: probe },
    { id: 'policies', label: L('Every NetworkPolicy in the cluster', 'Mọi NetworkPolicy trong cluster'), command: 'kubectl get networkpolicy -A', run: policies },
    { id: 'describe', label: L('How Kubernetes reads the two policies', 'Kubernetes hiểu hai policy này thế nào'), command: 'kubectl describe networkpolicy storefront-egress -n shop', run: describe },
    { id: 'plugin', label: L('The network plugin on the nodes', 'Network plugin trên các node'), command: 'helm get values flannel -n kube-flannel --all -o json | jq .netpol.enabled', run: plugin },
    { id: 'dns', label: L('Where the DNS pods live', 'Các pod DNS nằm ở đâu'), command: 'kubectl get pods -A -l k8s-app=kube-dns -o wide', run: dnsPods },
    { id: 'rbac', label: L('What the storefront may ask the API', 'Storefront được yêu cầu gì từ API'), command: `kubectl auth can-i --list --as=${STOREFRONT} -n shop`, run: permissions },
  ],
  fixes: [
    { id: 'deny-all', label: L('Add a `default-deny-all` policy with an empty `podSelector` to `payments` and `shop`', 'Thêm policy `default-deny-all` với `podSelector` rỗng vào `payments` và `shop`') },
    { id: 'token', label: L('Delete the storefront\'s RoleBinding and set `automountServiceAccountToken: false`', 'Xoá RoleBinding của storefront và đặt `automountServiceAccountToken: false`') },
    { id: 'enforce', label: L('Turn on flannel\'s policy controller: `helm upgrade flannel flannel/flannel -n kube-flannel --reuse-values --set netpol.enabled=true`', 'Bật policy controller của flannel: `helm upgrade flannel flannel/flannel -n kube-flannel --reuse-values --set netpol.enabled=true`') },
    { id: 'enforce-local-dns', label: L('First allow port 53 (UDP and TCP) in `storefront-egress` to `podSelector: {k8s-app: kube-dns}`, then set `netpol.enabled=true`', 'Trước tiên cho phép cổng 53 (UDP và TCP) trong `storefront-egress` tới `podSelector: {k8s-app: kube-dns}`, rồi đặt `netpol.enabled=true`') },
    { id: 'enforce-dns', label: L('First allow port 53 (UDP and TCP) in `storefront-egress` to one peer with `namespaceSelector: {kubernetes.io/metadata.name: kube-system}` and `podSelector: {k8s-app: kube-dns}`, then set `netpol.enabled=true`', 'Trước tiên cho phép cổng 53 (UDP và TCP) trong `storefront-egress` tới một peer có cả `namespaceSelector: {kubernetes.io/metadata.name: kube-system}` lẫn `podSelector: {k8s-app: kube-dns}`, rồi đặt `netpol.enabled=true`') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as PaperFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Read the two policies as if they worked. Do they forbid what the tester did? If so, ask who is supposed to carry them out.', 'Hãy đọc hai policy như thể chúng có hiệu lực. Chúng có cấm việc người kiểm thử đã làm không? Nếu có, hãy hỏi ai là bên phải thực hiện chúng.'),
    L('The API server only stores a NetworkPolicy. The network plugin on each node has to implement it, and not every plugin does so by default.', 'API server chỉ lưu NetworkPolicy. Network plugin trên từng node mới phải thực thi nó, và không phải plugin nào cũng làm vậy theo mặc định.'),
    L('On the day enforcement starts, every old policy applies for the first time. Follow one order from its first packet: what does the storefront need before it can call `orders`, and in which namespace does that live?', 'Vào ngày việc thực thi bắt đầu, mọi policy cũ đều được áp dụng lần đầu tiên. Hãy lần theo một đơn hàng từ gói tin đầu tiên: storefront cần gì trước khi gọi được `orders`, và thứ đó nằm ở namespace nào?'),
  ],
  solution: L(
    'Nothing was wrong with `ledger-db-ingress`. It was never executed. A NetworkPolicy is a request to the **network plugin**, and flannel only moves packets between nodes unless you switch on its optional policy controller. The API server cannot know this, so it accepts the object without a word, and `kubectl describe` explains what it would do if it were enforced. Other set-ups have the same trap: on Amazon EKS, the VPC CNI enforces policies only after you enable it. The second half of the problem was hidden behind the first. `storefront-egress` isolates the storefront and allows `orders`, but a call to a Service starts with a DNS query to a pod in `kube-system`. So the order matters: first add the DNS rule, for UDP **and** TCP, with `namespaceSelector` and `podSelector` in the **same** peer (a dash between them would mean "or"), then turn on enforcement. Afterwards, keep a test that must fail: a job that tries to reach `ledger-db` from `shop` every night and raises an alarm if it connects. And give the database a second lock, its own password and TLS, because the network should never be the only one.',
    '`ledger-db-ingress` không có gì sai. Nó chỉ chưa bao giờ được thực thi. NetworkPolicy là một yêu cầu gửi tới **network plugin**, mà flannel chỉ chuyển gói tin giữa các node, trừ khi bạn bật policy controller tuỳ chọn của nó. API server không thể biết điều này, nên nó nhận object mà không nói một lời, và `kubectl describe` thì giải thích policy sẽ làm gì nếu được thực thi. Các cách cài đặt khác cũng có cùng cái bẫy: trên Amazon EKS, VPC CNI chỉ thực thi policy sau khi bạn bật tính năng đó. Nửa sau của vấn đề nấp phía sau nửa đầu. `storefront-egress` cô lập storefront và cho phép `orders`, nhưng một lời gọi tới Service bắt đầu bằng truy vấn DNS tới một pod trong `kube-system`. Vì vậy thứ tự rất quan trọng: trước tiên thêm quy tắc DNS, cho cả UDP **lẫn** TCP, với `namespaceSelector` và `podSelector` trong **cùng** một peer (thêm một dấu gạch đầu dòng giữa chúng sẽ thành "hoặc"), rồi mới bật thực thi. Sau đó, hãy giữ một bài kiểm thử bắt buộc phải thất bại: một job đêm nào cũng thử tới `ledger-db` từ `shop` và báo động nếu kết nối được. Và hãy cho database một ổ khoá thứ hai, mật khẩu riêng và TLS, vì mạng không bao giờ nên là ổ khoá duy nhất.',
  ),
};
