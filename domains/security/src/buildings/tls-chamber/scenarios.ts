import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type Trace } from '@techverse/lab-engine';
import { at, CAS, DAY, dn, iso, serialFor, span, spiffeId, verifyClient, type Leaf, type VerifierConfig } from './pki';

/**
 * One call to payments-api over mTLS, seen from the server: what it checks in
 * the client certificate, in order, after the handshake has delivered it.
 * Three runs: a caller that is accepted, a stolen certificate that is
 * revoked, and a perfectly valid certificate for a service that is simply not
 * allowed on this route.
 */

const NOW = at(2026, 12, 23, 10, 0);
const HOST = 'payments-api.payments.svc:8443';
const ALLOWED = [spiffeId('orders', 'orders'), spiffeId('checkout', 'checkout'), spiffeId('billing', 'billing')];
const CRL_THIS = at(2026, 12, 23, 4, 0);
const CRL_NEXT = CRL_THIS + DAY;

type Kind = 'accepted' | 'revoked' | 'forbidden';

function leafFor(namespace: string, issued: number): Leaf {
  return {
    workload: namespace,
    namespace,
    spiffe: spiffeId(namespace, namespace),
    issuer: 'g4',
    chain: ['g4'],
    serial: serialFor(namespace, issued),
    notBefore: issued,
    notAfter: issued + DAY,
    eku: ['serverAuth', 'clientAuth'],
  };
}

const ORDERS_LEAF = leafFor('orders', at(2026, 12, 23, 1, 30));
/** The orders certificate whose key was pasted into a CI log at 03:10. */
const LEAKED_LEAF = leafFor('orders', at(2026, 12, 22, 21, 30));
const REPORTS_LEAF = leafFor('reports', at(2026, 12, 23, 2, 15));

const CASES: Record<Kind, { leaf: Leaf; caller: { label: LocalizedText; caption: string; kind: 'service' | 'user' } }> = {
  accepted: { leaf: ORDERS_LEAF, caller: { label: L('orders', 'orders'), caption: '10.42.3.17', kind: 'service' } },
  revoked: { leaf: LEAKED_LEAF, caller: { label: L('Attacker with the leaked key', 'Kẻ tấn công giữ khoá bị lộ'), caption: '10.42.9.250', kind: 'user' } },
  forbidden: { leaf: REPORTS_LEAF, caller: { label: L('reports', 'reports'), caption: '10.42.6.40', kind: 'service' } },
};

const CONFIG: VerifierConfig = { clientAuth: 'RequireAndVerifyClientCert', pool: ['root-r1'], revoked: [LEAKED_LEAF.serial, serialFor('ci-runner', 1)], allowed: ALLOWED };

function certPacket(id: string, leaf: Leaf): Packet {
  return {
    id,
    summary: `TLSv1.3 Certificate, CertificateVerify, Finished · ${leaf.spiffe}`,
    tone: 'tls',
    layers: [
      {
        name: 'TLS 1.3 (client flight, encrypted)',
        fields: [
          { name: 'Certificate[0]', value: `URI:${leaf.spiffe}`, note: L('The leaf. Its subject is empty; the identity is the SPIFFE ID in the SAN.', 'Chứng chỉ lá. Subject để trống; danh tính là SPIFFE ID trong SAN.') },
          { name: 'Certificate[0] issuer', value: CAS[leaf.issuer].cn },
          { name: 'Certificate[1]', value: CAS.g4.cn, note: L('The client sends its intermediate, so the server only needs to trust the root.', 'Client gửi kèm chứng chỉ trung gian, nên server chỉ cần tin root.') },
          { name: 'CertificateVerify', value: 'ecdsa_secp256r1_sha256', note: L('A signature over the handshake so far: proof that the client holds the private key, not just a copy of the certificate.', 'Chữ ký trên toàn bộ phần bắt tay đến lúc đó: bằng chứng client giữ private key, chứ không chỉ một bản sao chứng chỉ.') },
        ],
      },
    ],
  };
}

function scenario(kind: Kind): Trace {
  const { leaf, caller } = CASES[kind];
  const result = verifyClient(CONFIG, leaf, NOW);
  const t = traceBuilder({
    id: `security-mtls-${kind}`,
    title: L('What payments-api checks in a client certificate', 'payments-api kiểm tra gì trong chứng chỉ client'),
    nodes: [
      { id: 'caller', kind: caller.kind, label: caller.label, caption: caller.caption, position: { x: 0, y: 120 } },
      { id: 'payments', kind: 'server', label: L('payments-api', 'payments-api'), caption: `Go · ${HOST}`, position: { x: 340, y: 120 } },
      { id: 'pki', kind: 'storage', label: L('CRL distribution point', 'Điểm phân phối CRL'), caption: 'pki.internal.example', position: { x: 340, y: 0 } },
    ],
    links: [
      { id: 'caller-payments', a: 'caller', b: 'payments', label: 'mTLS' },
      { id: 'pki-payments', a: 'pki', b: 'payments', label: 'HTTP', logical: true },
    ],
    lanes: ['caller', 'payments', 'pki'],
  });

  t.phase(L('Before the call', 'Trước lời gọi'));
  t.hop('payments', 'pki', { duration: 4, title: same('GET /crl/g4.crl'), detail: L('A background loop refreshes the CRL of each issuing intermediate every hour. A CRL is signed by the CA, so it can be fetched over plain HTTP.', 'Một vòng lặp nền làm mới CRL của mỗi chứng chỉ trung gian cấp phát sau mỗi giờ. CRL được CA ký, nên tải qua HTTP thường cũng được.') });
  t.hop('pki', 'payments', {
    duration: 4,
    title: L(`CRL #4127 · ${CONFIG.revoked?.length ?? 0} serials`, `CRL #4127 · ${CONFIG.revoked?.length ?? 0} serial`),
    detail: kind === 'revoked'
      ? { en: `The key of an orders certificate was pasted into a CI log at 03:10. Security revoked serial \`${LEAKED_LEAF.serial}\` at 03:40, and this CRL, published at 04:00, lists it.`, vi: `Khoá của một chứng chỉ orders bị dán vào log CI lúc 03:10. Nhóm bảo mật thu hồi serial \`${LEAKED_LEAF.serial}\` lúc 03:40, và CRL này, phát hành lúc 04:00, có liệt kê nó.` }
      : L('The current CRL, published at 04:00 and valid until 04:00 tomorrow.', 'CRL hiện hành, phát hành lúc 04:00 và có hiệu lực tới 04:00 ngày mai.'),
    state: [
      {
        id: 'crl',
        nodeId: 'payments',
        title: L('Cached CRL', 'CRL đã cache'),
        rows: [
          { label: 'Issuer', value: dn(CAS.g4.cn) },
          { label: 'Last Update', value: iso(CRL_THIS) },
          { label: 'Next Update', value: iso(CRL_NEXT) },
          { label: 'CRL Number', value: '4127' },
          ...(CONFIG.revoked ?? []).map((serial, index) => ({ label: `Revoked ${index + 1}`, value: serial, changed: serial === LEAKED_LEAF.serial })),
        ],
      },
    ],
  });

  t.phase(L('The client certificate arrives', 'Chứng chỉ client tới nơi'));
  t.local('caller', {
    title: L('Mounted credentials', 'Thông tin xác thực được mount'),
    detail: kind === 'revoked'
      ? L('A copy of the orders key and certificate, taken from the CI log. To the server, it is byte for byte the real thing.', 'Một bản sao khoá và chứng chỉ của orders, lấy từ log CI. Với server, nó giống hệt thứ thật từng byte.')
      : L('cert-manager wrote the Secret: `tls.crt` holds the leaf followed by the intermediate, `tls.key` the private key, readable only by the service user.', 'cert-manager ghi Secret: `tls.crt` chứa chứng chỉ lá rồi tới chứng chỉ trung gian, `tls.key` chứa private key, chỉ user của dịch vụ đọc được.'),
    state: [
      {
        id: 'files',
        nodeId: 'caller',
        title: L('Files', 'Các file'),
        columns: ['file', L('content', 'nội dung')],
        rows: [
          ['/etc/tls/tls.crt', L(`URI:${leaf.spiffe}, then ${CAS.g4.cn}`, `URI:${leaf.spiffe}, rồi tới ${CAS.g4.cn}`)],
          ['/etc/tls/tls.key', L('EC P-256 private key · -rw------- 1 65532', 'private key EC P-256 · -rw------- 1 65532')],
          ['notAfter', iso(leaf.notAfter)],
          ['serial', leaf.serial],
        ],
      },
    ],
  });
  t.hop('caller', 'payments', {
    duration: 3,
    title: same('Certificate · CertificateVerify'),
    detail: L('The server asked for a certificate in its `CertificateRequest`, and the client answers inside the encrypted handshake. The message flow itself is covered in the TLS Lighthouse on the Networking island; this trace is about what the server does next.', 'Server đã yêu cầu chứng chỉ trong `CertificateRequest`, và client trả lời bên trong phần bắt tay đã mã hoá. Bản thân luồng thông điệp được trình bày ở TLS Lighthouse trên đảo Networking; trace này nói về việc server làm gì tiếp theo.'),
    packet: certPacket(`${kind}-cert`, leaf),
  });

  t.phase(L('Checks on payments-api', 'Các bước kiểm tra trên payments-api'));
  t.local('payments', {
    status: 'success',
    title: L('chain → Example Root CA R1', 'chuỗi → Example Root CA R1'),
    detail: L('`ClientCAs` holds only the root, from the trust-manager bundle. The client sent the intermediate, so the chain is complete. Note what this proves: our CA issued the certificate. Not that this caller may do anything.', '`ClientCAs` chỉ chứa root, lấy từ bundle của trust-manager. Client đã gửi chứng chỉ trung gian, nên chuỗi đầy đủ. Hãy để ý điều này chứng minh gì: CA của ta đã cấp chứng chỉ. Chứ không phải bên gọi này được phép làm gì.'),
    state: [
      {
        id: 'chain',
        nodeId: 'payments',
        title: L('Chain', 'Chuỗi'),
        columns: [L('depth', 'độ sâu'), L('certificate', 'chứng chỉ'), L('issuer', 'bên cấp'), L('not after', 'hết hạn'), L('verdict', 'kết luận')],
        rows: result.chain.map((link) => [String(link.depth), link.subject, link.issuer, iso(link.notAfter), link.verdict]),
      },
    ],
  });
  t.local('payments', {
    status: 'success',
    title: L('dates · ExtKeyUsage clientAuth', 'thời hạn · ExtKeyUsage clientAuth'),
    detail: { en: `Valid from ${iso(leaf.notBefore)} to ${iso(leaf.notAfter)}, and the leaf carries the \`clientAuth\` extended key usage, which Go requires of a client certificate by default. With a 24-hour lifetime, this certificate stops working on its own in ${span(leaf.notAfter - NOW)}, revoked or not.`, vi: `Có hiệu lực từ ${iso(leaf.notBefore)} tới ${iso(leaf.notAfter)}, và chứng chỉ lá mang extended key usage \`clientAuth\`, thứ Go mặc định bắt buộc với chứng chỉ client. Với thời hạn 24 giờ, chứng chỉ này tự hết hiệu lực sau ${span(leaf.notAfter - NOW)}, dù có bị thu hồi hay không.` },
  });
  const revoked = result.code === 'revoked';
  t.local('payments', {
    status: revoked ? 'error' : 'success',
    title: revoked ? L(`serial ${leaf.serial} is revoked`, `serial ${leaf.serial} đã bị thu hồi`) : L('serial not on the CRL', 'serial không có trong CRL'),
    detail: revoked
      ? L('`VerifyConnection` finds the serial on the cached CRL and returns an error; Go sends a `bad_certificate` alert. Everything else about this certificate was valid: only revocation, and a CRL refreshed within the hour, stops it.', '`VerifyConnection` thấy serial trong CRL đã cache và trả về lỗi; Go gửi alert `bad_certificate`. Mọi thứ khác của chứng chỉ này đều hợp lệ: chỉ có việc thu hồi, cùng một CRL được làm mới trong vòng một giờ, mới chặn được nó.')
      : L('`VerifyConnection` looks the serial up in the cached CRL of its issuer.', '`VerifyConnection` tra serial trong CRL đã cache của bên cấp.'),
  });
  if (revoked) {
    t.hop('payments', 'caller', { duration: 3, status: 'error', title: same('alert 42 bad_certificate'), detail: { en: `Server log: \`http: TLS handshake error from ${caller.caption}:52814: ${result.error}\``, vi: `Log của server: \`http: TLS handshake error from ${caller.caption}:52814: ${result.error}\`` } });
    return t.build({ ok: true, code: 'revoked', summary: L('A stolen but otherwise valid certificate is rejected because the CRL lists its serial.', 'Một chứng chỉ bị đánh cắp nhưng hợp lệ mọi mặt khác bị từ chối vì CRL liệt kê serial của nó.') });
  }
  t.local('payments', {
    status: result.accepted ? 'success' : 'error',
    title: result.accepted ? L(`${leaf.spiffe} allowed`, `${leaf.spiffe} được phép`) : L(`${leaf.spiffe} not allowed`, `${leaf.spiffe} không được phép`),
    detail: result.accepted
      ? L('The handler reads the URI SAN from `r.TLS.PeerCertificates[0].URIs` and finds it on the allow-list for `POST /v1/charges`.', 'Handler đọc URI SAN từ `r.TLS.PeerCertificates[0].URIs` và thấy nó trong allow-list của `POST /v1/charges`.')
      : L('The handshake succeeded: the certificate is genuine, current and unrevoked. But the CA signs certificates for every service in the cluster, so trusting the CA is not authorization. The handler checks the SPIFFE ID and reports is not on the list.', 'Bắt tay đã thành công: chứng chỉ là thật, còn hạn và chưa bị thu hồi. Nhưng CA ký chứng chỉ cho mọi dịch vụ trong cluster, nên tin CA không phải là phân quyền. Handler kiểm tra SPIFFE ID và reports không có trong danh sách.'),
    state: [{ id: 'allow', nodeId: 'payments', title: L('Allowed on POST /v1/charges', 'Được phép trên POST /v1/charges'), columns: ['SPIFFE ID', L('match', 'khớp')], rows: ALLOWED.map((id) => [id, id === leaf.spiffe ? L('yes', 'có') : '']) }],
  });

  t.phase(L('The request', 'Yêu cầu'));
  t.hop('caller', 'payments', { duration: 2, title: same('POST /v1/charges'), detail: L('The HTTP request, on the connection that is now authenticated at both ends.', 'Yêu cầu HTTP, trên kết nối giờ đã được xác thực ở cả hai đầu.') });
  t.hop('payments', 'caller', {
    duration: 2,
    status: result.accepted ? 'delivered' : 'error',
    title: same(result.accepted ? '201 Created' : '403 Forbidden'),
    detail: result.accepted ? L('The charge is created.', 'Charge được tạo.') : { en: `Body: \`{"error":"${leaf.spiffe} may not POST /v1/charges"}\`. A 403, not a TLS error: the caller is known, just not allowed.`, vi: `Body: \`{"error":"${leaf.spiffe} may not POST /v1/charges"}\`. Một lỗi 403, không phải lỗi TLS: bên gọi đã được nhận diện, chỉ là không được phép.` },
  });
  return t.build({
    ok: true,
    code: result.accepted ? 'accepted' : 'forbidden',
    summary: result.accepted
      ? L('Chain, dates, usage and revocation pass, and the SPIFFE ID is allowed: 201.', 'Chuỗi, thời hạn, mục đích sử dụng và thu hồi đều đạt, và SPIFFE ID được phép: 201.')
      : L('A valid certificate from our own CA, for a service that is not allowed here: 403.', 'Một chứng chỉ hợp lệ từ chính CA của ta, cho một dịch vụ không được phép ở đây: 403.'),
  });
}

export const acceptedCall = () => scenario('accepted');
export const revokedCall = () => scenario('revoked');
export const forbiddenCall = () => scenario('forbidden');
