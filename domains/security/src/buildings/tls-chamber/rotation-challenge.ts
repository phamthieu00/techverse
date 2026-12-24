import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import {
  activeIssuer,
  at,
  CAS,
  curlAlert,
  dn,
  forgedLeaf,
  goLogTime,
  iso,
  leafAt,
  opensslTime,
  short,
  spiffeId,
  verifyClient,
  type CaId,
  type ClientAuth,
  type Leaf,
  type VerifierConfig,
  type VerifyResult,
  type Workload,
} from './pki';

/**
 * Challenge: yesterday the platform team switched the cluster's issuer from
 * intermediate G3 to G4, well ahead of G3's expiry. Since then, callers whose
 * certificates were renewed by G4 cannot reach payments-api, while callers
 * that have not renewed yet are fine. payments-api builds its `ClientCAs`
 * pool from the `ca.crt` of its own cert-manager secret, which is whichever
 * intermediate signed its own certificate: it pins an intermediate without
 * anyone having decided to.
 */

export const NOW = at(2026, 12, 23, 10, 0);
/** After the next rotation to G5 (2027-06-20) and after G3 expires (2027-06-30). */
export const LATER = at(2027, 7, 10, 10, 0);

const PAYMENTS: Workload = { name: 'payments-api', namespace: 'payments', firstIssued: at(2026, 11, 2) };
const ORDERS: Workload = { name: 'orders', namespace: 'orders', firstIssued: at(2026, 10, 23, 18, 0) };
const BILLING: Workload = { name: 'billing', namespace: 'billing', firstIssued: at(2026, 11, 5) };

const ALLOWED = [spiffeId('orders', 'orders'), spiffeId('checkout', 'checkout'), spiffeId('billing', 'billing')];
const HOST = 'payments-api.payments.svc:8443';
const ROOT_BUNDLE = '/etc/ssl/internal/root.pem';

const POD_IP: Record<string, string> = { orders: '10.42.3.17', billing: '10.42.5.9', forged: '10.42.9.250' };

export type RotationFix = 'renew-server' | 'add-g4' | 'reissue-g3' | 'require-any' | 'trust-root';

interface Setup {
  clientAuth: ClientAuth;
  issuerAt: (when: number) => CaId;
  /** The ClientCAs pool payments-api loads at `time`. */
  pool: (time: number) => CaId[];
  /** Forced renewals (`cmctl renew`) per workload. */
  renewals: Partial<Record<string, number[]>>;
}

const ownCaCrt = (renewals: number[] = [], issuerAt: (when: number) => CaId = activeIssuer) => (time: number): CaId[] => [leafAt(PAYMENTS, time, issuerAt, renewals).issuer];
const pinnedG3 = (when: number): CaId => (when >= at(2026, 12, 22, 14, 0) ? 'g3' : activeIssuer(when));

export function setupFor(fix?: string): Setup {
  const broken: Setup = { clientAuth: 'RequireAndVerifyClientCert', issuerAt: activeIssuer, pool: ownCaCrt(), renewals: {} };
  switch (fix) {
    case 'renew-server':
      return { ...broken, pool: ownCaCrt([NOW]), renewals: { 'payments-api': [NOW] } };
    case 'add-g4':
      return { ...broken, pool: () => ['g3', 'g4'] };
    case 'reissue-g3':
      return { ...broken, issuerAt: pinnedG3, pool: ownCaCrt([], pinnedG3), renewals: { orders: [NOW] } };
    case 'require-any':
      return { ...broken, clientAuth: 'RequireAnyClientCert' };
    case 'trust-root':
      return { ...broken, pool: () => ['root-r1'] };
    default:
      return broken;
  }
}

interface Probe {
  id: string;
  node: 'orders' | 'billing' | 'forged';
  time: number;
  want: 'accepted' | 'rejected';
  label: LocalizedText;
  leaf: (setup: Setup) => Leaf;
}

const callerLeaf = (workload: Workload, time: number) => (setup: Setup) => leafAt(workload, time, setup.issuerAt, setup.renewals[workload.name] ?? []);

const PROBES: Probe[] = [
  { id: 'orders-now', node: 'orders', time: NOW, want: 'accepted', label: L('orders, renewed after the rotation', 'orders, đã gia hạn sau khi xoay vòng'), leaf: callerLeaf(ORDERS, NOW) },
  { id: 'billing-now', node: 'billing', time: NOW, want: 'accepted', label: L('billing, not renewed yet', 'billing, chưa gia hạn'), leaf: callerLeaf(BILLING, NOW) },
  { id: 'forged-now', node: 'forged', time: NOW, want: 'rejected', label: L('A self-signed certificate claiming to be orders', 'Một chứng chỉ tự ký mạo danh orders'), leaf: () => forgedLeaf(spiffeId('orders', 'orders'), NOW) },
  { id: 'orders-later', node: 'orders', time: LATER, want: 'accepted', label: L('orders in July, after the rotation to G5', 'orders vào tháng 7, sau khi xoay sang G5'), leaf: callerLeaf(ORDERS, LATER) },
  { id: 'billing-later', node: 'billing', time: LATER, want: 'accepted', label: L('billing in July, after G3 has expired', 'billing vào tháng 7, khi G3 đã hết hạn'), leaf: callerLeaf(BILLING, LATER) },
];

function verify(setup: Setup, probe: Probe): { leaf: Leaf; result: VerifyResult; config: VerifierConfig } {
  const leaf = probe.leaf(setup);
  const config: VerifierConfig = { clientAuth: setup.clientAuth, pool: setup.pool(probe.time), allowed: ALLOWED };
  return { leaf, result: verifyClient(config, leaf, probe.time), config };
}

function chainPanel(result: VerifyResult, config: VerifierConfig): StatePanel {
  return {
    id: 'chain',
    nodeId: 'payments',
    title: L('Chain built from the client certificate', 'Chuỗi dựng từ chứng chỉ client'),
    columns: [L('depth', 'độ sâu'), L('certificate', 'chứng chỉ'), L('issuer', 'bên cấp'), L('not after', 'hết hạn'), L('verdict', 'kết luận')],
    rows: [
      ...result.chain.map((link) => [String(link.depth), link.subject, link.issuer, iso(link.notAfter), link.verdict]),
      ['', config.clientAuth === 'RequireAnyClientCert' ? L('ClientCAs: (not used)', 'ClientCAs: (không dùng)') : `ClientCAs: ${config.pool.map((id) => CAS[id].cn).join(', ')}`, '', '', config.clientAuth],
    ],
  };
}

export const CODE_TITLE: Record<VerifyResult['code'], LocalizedText> = {
  ok: L('verified', 'đã xác minh'),
  'unknown-authority': same('x509: certificate signed by unknown authority'),
  expired: same('x509: certificate has expired'),
  'bad-usage': same('x509: incompatible key usage'),
  revoked: L('certificate revoked', 'chứng chỉ bị thu hồi'),
  forbidden: L('403: identity not allowed', '403: danh tính không được phép'),
};

function reply(result: VerifyResult): string {
  if (!result.handshake) return `TLS alert ${result.alert} (${result.alert === 48 ? 'unknown_ca' : result.alert === 45 ? 'certificate_expired' : 'bad_certificate'})`;
  return result.accepted ? '201 Created' : '403 Forbidden';
}

function probeStep(t: TraceBuilder, setup: Setup, probe: Probe): VerifyResult {
  const { leaf, result, config } = verify(setup, probe);
  const good = (result.accepted ? 'accepted' : 'rejected') === probe.want;
  t.hop(probe.node, 'payments', {
    duration: 2,
    title: same(`Certificate: ${leaf.spiffe}`),
    detail: {
      en: `${probe.label.en}. The client sends its leaf, issued by ${CAS[leaf.issuer].cn}${leaf.chain.length > 0 ? `, followed by ${leaf.chain.map((id) => CAS[id].cn).join(', ')}` : ', and nothing else'}.`,
      vi: `${probe.label.vi}. Client gửi chứng chỉ lá do ${CAS[leaf.issuer].cn} cấp${leaf.chain.length > 0 ? `, kèm theo ${leaf.chain.map((id) => CAS[id].cn).join(', ')}` : ', và không gửi gì khác'}.`,
    },
  });
  t.local('payments', {
    status: good ? 'success' : 'error',
    title: result.handshake
      ? result.accepted
        ? L('verified, allowed', 'đã xác minh, được phép')
        : L('verified, not allowed', 'đã xác minh, không được phép')
      : CODE_TITLE[result.code],
    detail: result.handshake
      ? result.accepted
        ? probe.want === 'accepted'
          ? L('The chain reaches an anchor in `ClientCAs` and the SPIFFE ID is on the allow-list.', 'Chuỗi chạm tới một anchor trong `ClientCAs` và SPIFFE ID nằm trong allow-list.')
          : L('Nothing checked who signed this certificate. The handler sees the SPIFFE ID the attacker typed and lets it charge cards.', 'Không có gì kiểm tra ai đã ký chứng chỉ này. Handler thấy SPIFFE ID mà kẻ tấn công tự gõ và cho nó trừ tiền thẻ.')
        : L('The handshake succeeds but the SPIFFE ID is not allowed on this route.', 'Bắt tay thành công nhưng SPIFFE ID không được phép trên route này.')
      : { en: `\`${result.error}\``, vi: `\`${result.error}\`` },
    state: [chainPanel(result, config)],
  });
  t.hop('payments', probe.node, { duration: 2, status: good ? 'delivered' : 'error', title: same(reply(result)), detail: good ? L('As it should be.', 'Đúng như mong đợi.') : probe.want === 'accepted' ? L('A legitimate caller is turned away.', 'Một bên gọi hợp lệ bị từ chối.') : L('A forged identity gets in.', 'Một danh tính giả mạo lọt vào.') });
  return result;
}

function run(fix?: string): Trace {
  const setup = setupFor(fix);
  const t = traceBuilder({
    id: fix ? `security-mtls-rotation-${fix}` : 'security-mtls-rotation-broken',
    title: L('Callers of payments-api across an intermediate rotation', 'Các bên gọi payments-api qua một lần xoay chứng chỉ trung gian'),
    nodes: [
      { id: 'orders', kind: 'service', label: L('orders', 'orders'), caption: POD_IP.orders, position: { x: 0, y: 0 } },
      { id: 'billing', kind: 'service', label: L('billing', 'billing'), caption: POD_IP.billing, position: { x: 0, y: 140 } },
      { id: 'forged', kind: 'user', label: L('Forged client', 'Client giả mạo'), caption: L(`${POD_IP.forged} · self-signed`, `${POD_IP.forged} · tự ký`), position: { x: 0, y: 280 } },
      { id: 'payments', kind: 'server', label: L('payments-api', 'payments-api'), caption: `Go · ${HOST}`, position: { x: 340, y: 140 } },
    ],
    links: [
      { id: 'orders-payments', a: 'orders', b: 'payments', label: 'mTLS' },
      { id: 'billing-payments', a: 'billing', b: 'payments', label: 'mTLS' },
      { id: 'forged-payments', a: 'forged', b: 'payments', label: 'mTLS' },
    ],
    lanes: ['orders', 'billing', 'forged', 'payments'],
  });
  const facts: Record<string, string | number | boolean> = {};
  let phase = -1;
  for (const probe of PROBES) {
    if (probe.time !== phase) {
      phase = probe.time;
      t.phase({ en: `${short(probe.time)} UTC`, vi: `${short(probe.time)} UTC` });
    }
    const result = probeStep(t, setup, probe);
    facts[probe.id] = result.accepted ? 'accepted' : 'rejected';
    facts[`${probe.id}-code`] = result.code;
  }
  const wrong = PROBES.filter((probe) => facts[probe.id] !== probe.want);
  const ok = wrong.length === 0;
  return t.build(
    {
      ok,
      code: ok ? 'fixed' : 'not-fixed',
      summary: {
        en: ok ? 'Every legitimate caller is accepted today and after the next rotation, and the forged certificate is rejected.' : `Wrong outcome for: ${wrong.map((probe) => probe.label.en).join('; ')}.`,
        vi: ok ? 'Mọi bên gọi hợp lệ đều được chấp nhận hôm nay và sau lần xoay vòng tiếp theo, còn chứng chỉ giả mạo bị từ chối.' : `Sai kết quả với: ${wrong.map((probe) => probe.label.vi).join('; ')}.`,
      },
    },
    facts,
  );
}

// --- Diagnostics, computed from the broken setup ----------------------------------------------

const BROKEN = setupFor();
const nowProbes = PROBES.filter((probe) => probe.time === NOW);

function handshakeLogs(): string {
  const lines = nowProbes
    .map((probe, index) => ({ probe, index, ...verify(BROKEN, probe) }))
    .filter((entry) => !entry.result.handshake)
    .map((entry) => `${goLogTime(NOW - 7 + entry.index * 3, 12 + entry.index * 17)} http: TLS handshake error from ${POD_IP[entry.probe.node] ?? '10.42.0.1'}:${48210 + entry.index * 731}: ${entry.result.error}`);
  return [`$ kubectl logs -n payments deploy/payments-api --since=1h | grep 'TLS handshake error' | tail -n 3`, ...(lines.length > 0 ? lines : ['(no output)'])].join('\n');
}

function curlFromOrders(): string {
  const probe = nowProbes[0];
  if (!probe) return '';
  const { result } = verify(BROKEN, probe);
  const command = `$ kubectl exec -n orders deploy/orders -- curl -sS --cacert ${ROOT_BUNDLE} --cert /etc/tls/tls.crt --key /etc/tls/tls.key -X POST https://${HOST}/v1/charges -d '{"order":"A-10422","amount":4200}'`;
  if (!result.handshake) return [command, curlAlert(result.alert), 'command terminated with exit code 56'].join('\n');
  return [command, result.accepted ? '{"charge":"ch_81Q2","status":"pending"}' : '{"error":"forbidden"}'].join('\n');
}

function callerCerts(): string {
  const out = ['$ for ns in orders billing; do kubectl get secret -n $ns $ns-tls -o jsonpath=\'{.data.tls\\.crt}\' | base64 -d | openssl x509 -noout -issuer -enddate -ext subjectAltName; done'];
  for (const workload of [ORDERS, BILLING]) {
    const leaf = leafAt(workload, NOW, BROKEN.issuerAt);
    out.push(`issuer=${dn(CAS[leaf.issuer].cn)}`, `notAfter=${opensslTime(leaf.notAfter)}`, 'X509v3 Subject Alternative Name: critical', `    URI:${leaf.spiffe}`);
  }
  return out.join('\n');
}

function clientCa(): string {
  const pool = BROKEN.pool(NOW);
  return [
    `$ kubectl get deploy -n payments payments-api -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="CLIENT_CA_FILE")].value}'`,
    '/etc/payments/tls/ca.crt',
    `$ kubectl get secret -n payments payments-api-tls -o jsonpath='{.data.ca\\.crt}' | base64 -d | openssl crl2pkcs7 -nocrl -certfile /dev/stdin | openssl pkcs7 -print_certs -noout`,
    ...pool.flatMap((id) => [`subject=${dn(CAS[id].cn)}`, `issuer=${dn(CAS[CAS[id].issuer].cn)}`, '']),
  ]
    .join('\n')
    .trimEnd();
}

function certificates(): string {
  const rows = [PAYMENTS, ORDERS, BILLING].map((workload) => {
    const leaf = leafAt(workload, NOW, BROKEN.issuerAt);
    return `${workload.namespace.padEnd(10)}${`${workload.name}-tls`.padEnd(18)}True    ${iso(leaf.notBefore)}   ${iso(leaf.renewalTime)}`;
  });
  return [
    `$ kubectl get certificate -A -o custom-columns='NAMESPACE:.metadata.namespace,NAME:.metadata.name,READY:.status.conditions[0].status,NOT_BEFORE:.status.notBefore,RENEWAL:.status.renewalTime'`,
    'NAMESPACE NAME              READY   NOT_BEFORE             RENEWAL',
    ...rows,
  ].join('\n');
}

function clusterIssuer(): string {
  const id = activeIssuer(NOW);
  const ca = CAS[id];
  return [
    `$ kubectl get clusterissuer internal-ca -o jsonpath='{.spec.ca.secretName}'`,
    `issuing-ca-${id}`,
    `$ kubectl get secret -n cert-manager issuing-ca-${id} -o jsonpath='{.data.tls\\.crt}' | base64 -d | openssl x509 -noout -subject -issuer -dates`,
    `subject=${dn(ca.cn)}`,
    `issuer=${dn(CAS[ca.issuer].cn)}`,
    `notBefore=${opensslTime(ca.notBefore)}`,
    `notAfter=${opensslTime(ca.notAfter)}`,
  ].join('\n');
}

const FEEDBACK: Record<RotationFix, LocalizedText> = {
  'renew-server': L(
    'Renewing payments-api swaps the `ca.crt` in its secret from G3 to G4, so orders gets in and billing, still on a G3 certificate until January, is locked out instead. The pool still follows whichever intermediate signed the server\'s own certificate, so every future rotation repeats this outage in a different direction.',
    'Gia hạn payments-api đổi `ca.crt` trong secret của nó từ G3 sang G4, nên orders vào được còn billing, vẫn dùng chứng chỉ G3 tới tháng 1, lại bị chặn. Pool vẫn đi theo chứng chỉ trung gian nào đã ký chứng chỉ của chính server, nên mỗi lần xoay vòng sau này sẽ lặp lại sự cố, chỉ khác chiều.',
  ),
  'add-g4': L(
    'Both G3 and G4 callers work today. In July the issuer moves to G5 and every caller that renews is rejected again, because a pool of intermediates has to be edited before each rotation. Trust the thing that does not rotate.',
    'Bên gọi dùng G3 lẫn G4 đều chạy được hôm nay. Tới tháng 7, issuer chuyển sang G5 và mọi bên gọi vừa gia hạn lại bị từ chối, vì một pool gồm các chứng chỉ trung gian phải được sửa trước mỗi lần xoay vòng. Hãy tin thứ không bị xoay vòng.',
  ),
  'reissue-g3': L(
    'Rolling the issuer back to G3 works until G3 expires on 2027-06-30. After that every certificate in the fleet chains to an expired intermediate and every call fails with `certificate has expired`. The rotation was done early on purpose; undoing it only moves the outage to a worse day.',
    'Quay issuer về G3 chạy được tới khi G3 hết hạn vào 2027-06-30. Sau đó mọi chứng chỉ trong hệ thống đều nối tới một chứng chỉ trung gian đã hết hạn và mọi lời gọi thất bại với `certificate has expired`. Việc xoay vòng được làm sớm là có chủ đích; đảo ngược nó chỉ dời sự cố sang một ngày tệ hơn.',
  ),
  'require-any': L(
    '`RequireAnyClientCert` asks for a certificate and never verifies it. Every caller gets in, including a self-signed certificate made with one `openssl req -x509` command that claims to be orders. The SPIFFE ID check is only meaningful after the chain check proves our CA wrote that ID.',
    '`RequireAnyClientCert` đòi một chứng chỉ nhưng không bao giờ kiểm tra nó. Mọi bên gọi đều vào được, kể cả một chứng chỉ tự ký tạo bằng một lệnh `openssl req -x509` mạo danh orders. Việc kiểm tra SPIFFE ID chỉ có ý nghĩa sau khi bước kiểm tra chuỗi chứng minh CA của ta đã ghi ID đó.',
  ),
  'trust-root': L(
    'The pool now holds Example Root CA R1, which signs every intermediate and stays the same for years. Callers already send their intermediate in `tls.crt`, so G3, G4 and later G5 certificates all chain to it, and the forged certificate does not. Rotating an intermediate no longer touches any verifier.',
    'Pool giờ chứa Example Root CA R1, CA ký mọi chứng chỉ trung gian và giữ nguyên trong nhiều năm. Các bên gọi vốn đã gửi chứng chỉ trung gian của mình trong `tls.crt`, nên chứng chỉ G3, G4 và sau này G5 đều nối được tới nó, còn chứng chỉ giả mạo thì không. Xoay vòng chứng chỉ trung gian không còn động tới bất kỳ bên kiểm tra nào.',
  ),
};

export const intermediateRotation: ChallengeDefinition = {
  brief: L(
    `Services in the cluster call each other over mTLS with certificates from cert-manager's \`internal-ca\` ClusterIssuer, which is backed by an intermediate under an offline root. Yesterday at 14:00 the platform team switched the issuer from intermediate G3 to G4, six months before G3 expires, exactly as the runbook says. This morning \`orders\` cannot create charges on \`payments-api\`; \`billing\` still can. payments-api is a Go service with \`ClientAuth: tls.RequireAndVerifyClientCert\` and a handler that allows only the SPIFFE IDs of orders, checkout and billing. The security team replays a self-signed certificate claiming to be orders after every change, and it must stay rejected.`,
    `Các dịch vụ trong cluster gọi nhau qua mTLS bằng chứng chỉ từ ClusterIssuer \`internal-ca\` của cert-manager, được hậu thuẫn bởi một chứng chỉ trung gian nằm dưới một root offline. Hôm qua lúc 14:00, nhóm platform chuyển issuer từ chứng chỉ trung gian G3 sang G4, sáu tháng trước khi G3 hết hạn, đúng như runbook. Sáng nay \`orders\` không tạo được charge trên \`payments-api\`; \`billing\` thì vẫn được. payments-api là một dịch vụ Go với \`ClientAuth: tls.RequireAndVerifyClientCert\` và một handler chỉ cho phép SPIFFE ID của orders, checkout và billing. Nhóm bảo mật phát lại một chứng chỉ tự ký mạo danh orders sau mỗi thay đổi, và nó phải tiếp tục bị từ chối.`,
  ),
  objective: L(
    'orders and billing can call payments-api today and after the next rotation to G5 in June, and the self-signed certificate is still rejected.',
    'orders và billing gọi được payments-api hôm nay và sau lần xoay sang G5 vào tháng 6, còn chứng chỉ tự ký vẫn bị từ chối.',
  ),
  symptom: () => run(),
  diagnostics: [
    { id: 'logs', label: L('Handshake errors on payments-api', 'Lỗi bắt tay trên payments-api'), command: "kubectl logs -n payments deploy/payments-api | grep 'TLS handshake error'", run: handshakeLogs },
    { id: 'curl', label: L('Call payments-api from the orders pod', 'Gọi payments-api từ pod orders'), command: `kubectl exec -n orders deploy/orders -- curl --cert … https://${HOST}/v1/charges`, run: curlFromOrders },
    { id: 'caller-certs', label: L('Issuer of each caller\'s certificate', 'Bên cấp chứng chỉ của từng bên gọi'), command: 'openssl x509 -noout -issuer -enddate -ext subjectAltName', run: callerCerts },
    { id: 'client-ca', label: L('What payments-api trusts for client certificates', 'payments-api tin gì đối với chứng chỉ client'), command: 'kubectl get secret -n payments payments-api-tls … | openssl pkcs7 -print_certs', run: clientCa },
    { id: 'certificates', label: L('cert-manager Certificates and their renewal times', 'Các Certificate của cert-manager và thời điểm gia hạn'), command: 'kubectl get certificate -A -o custom-columns=…', run: certificates },
    { id: 'issuer', label: L('The intermediate behind the ClusterIssuer', 'Chứng chỉ trung gian phía sau ClusterIssuer'), command: 'kubectl get clusterissuer internal-ca -o jsonpath=…', run: clusterIssuer },
  ],
  fixes: [
    { id: 'renew-server', label: L('Run `cmctl renew -n payments payments-api-tls` and restart payments-api', 'Chạy `cmctl renew -n payments payments-api-tls` rồi khởi động lại payments-api') },
    { id: 'add-g4', label: L('Point `CLIENT_CA_FILE` at a ConfigMap containing G3 and G4', 'Trỏ `CLIENT_CA_FILE` tới một ConfigMap chứa G3 và G4') },
    { id: 'reissue-g3', label: L('Switch `internal-ca` back to `issuing-ca-g3` and renew orders', 'Chuyển `internal-ca` về lại `issuing-ca-g3` và gia hạn orders') },
    { id: 'require-any', label: L('Use `tls.RequireAnyClientCert` and keep the SPIFFE ID allow-list', 'Dùng `tls.RequireAnyClientCert` và giữ allow-list SPIFFE ID') },
    { id: 'trust-root', label: L(`Point \`CLIENT_CA_FILE\` at the trust-manager bundle \`${ROOT_BUNDLE}\`, which holds only Root CA R1`, `Trỏ \`CLIENT_CA_FILE\` tới bundle của trust-manager \`${ROOT_BUNDLE}\`, chỉ chứa Root CA R1`) },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as RotationFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the issuer of the caller that fails with the issuer of the caller that works. What changed for one and not the other?', 'So sánh bên cấp chứng chỉ của bên gọi bị lỗi với bên gọi vẫn chạy. Điều gì đã đổi với bên này mà không đổi với bên kia?'),
    L('Look at where `CLIENT_CA_FILE` points. In a cert-manager secret, `ca.crt` is the CA that signed that secret\'s own certificate. What happens to that file when payments-api itself renews?', 'Xem `CLIENT_CA_FILE` trỏ tới đâu. Trong secret của cert-manager, `ca.crt` là CA đã ký chính chứng chỉ của secret đó. Điều gì xảy ra với file đó khi chính payments-api gia hạn?'),
    L('Which certificate in the hierarchy does not change when an intermediate rotates? A verifier should trust that, and let the client send the rest of the chain.', 'Chứng chỉ nào trong hệ thống phân cấp không đổi khi chứng chỉ trung gian xoay vòng? Bên kiểm tra nên tin chứng chỉ đó, và để client gửi phần còn lại của chuỗi.'),
  ],
  solution: L(
    `payments-api built its \`ClientCAs\` pool from \`ca.crt\` in its own cert-manager secret. For a CA issuer, that field holds the CA that signed the secret's certificate, so the pool was "whichever intermediate signed payments-api last", which was G3. Go treats every certificate in the pool as a trust anchor, so this worked for years and quietly pinned an intermediate. When the issuer moved to G4, orders renewed first, sent a leaf plus G4, and Go could not reach an anchor: \`x509: certificate signed by unknown authority\`, alert 48. Renewing the server only flips which callers fail; adding G4 by hand fails again at G5; rolling back to G3 fails when G3 expires; \`RequireAnyClientCert\` accepts a forged certificate. The fix is to trust the root, distributed separately from the issuing CA (trust-manager's \`Bundle\` exists for exactly this), and verify the chain the client sends. Intermediates can then rotate without touching a single verifier.`,
    `payments-api dựng pool \`ClientCAs\` từ \`ca.crt\` trong secret cert-manager của chính nó. Với CA issuer, trường đó chứa CA đã ký chứng chỉ của secret, nên pool là "chứng chỉ trung gian nào ký cho payments-api lần gần nhất", tức là G3. Go coi mọi chứng chỉ trong pool là trust anchor, nên cách này chạy suốt nhiều năm và âm thầm pin một chứng chỉ trung gian. Khi issuer chuyển sang G4, orders gia hạn trước, gửi chứng chỉ lá kèm G4, và Go không tìm được anchor: \`x509: certificate signed by unknown authority\`, alert 48. Gia hạn server chỉ đổi bên gọi nào bị lỗi; thêm G4 bằng tay sẽ lỗi lại ở G5; quay về G3 sẽ lỗi khi G3 hết hạn; \`RequireAnyClientCert\` chấp nhận chứng chỉ giả mạo. Cách sửa là tin root, được phân phối tách biệt khỏi CA cấp phát (\`Bundle\` của trust-manager sinh ra đúng cho việc này), và kiểm tra chuỗi mà client gửi. Khi đó chứng chỉ trung gian có thể xoay vòng mà không phải động tới bất kỳ bên kiểm tra nào.`,
  ),
};
