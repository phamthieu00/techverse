import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet,type PacketLayer, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * One API request at the gate: TLS termination, then authentication (a bearer
 * JWT), then authorization (role-based), and only then the service. Two runs
 * of the same topology with the same valid token: an action the caller's role
 * grants (200), and one it does not (403, and never 401).
 */

const HOST = 'api.example.com';
const CLIENT_IP = '203.0.113.25';
const ISSUER = 'https://auth.example.com/';
const AUDIENCE = 'https://api.example.com';
const SUBJECT = 'user_8f3a21';
const ROLE = 'support';
const TENANT = 'acme';
const KEY_ID = '2026-11-a';
/** Unix seconds: issued 08:00:00 UTC, valid for 15 minutes, checked at 08:04:10. */
const ISSUED_AT = 1798012800;
const EXPIRES_AT = ISSUED_AT + 900;
const NOW = ISSUED_AT + 250;
/** base64url of {"alg":"RS256","typ":"JWT","kid":"2026-11-a"}. */
const TOKEN_HEADER = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IjIwMjYtMTEtYSJ9';
const BEARER = `Bearer ${TOKEN_HEADER.slice(0, 24)}…`;
const REQUEST_ID = 'req_7c1e42a9';

const ROLE_PERMISSIONS: Record<string, string[]> = {
  support: ['orders:read', 'tickets:write'],
  finance: ['orders:read', 'orders:refund'],
};

// Simulated one-way latencies, in milliseconds.
const NET_CLIENT = 14;
const NET_INTERNAL = 1;

interface Call {
  method: 'GET' | 'POST';
  path: string;
  /** The route template the gateway matched. */
  route: string;
  /** The permission that route requires. */
  permission: string;
  resource: string;
}

const READ_ORDER: Call = { method: 'GET', path: '/orders/1042', route: 'GET /orders/{id}', permission: 'orders:read', resource: 'orders/1042' };
const REFUND_ORDER: Call = { method: 'POST', path: '/orders/1042/refund', route: 'POST /orders/{id}/refund', permission: 'orders:refund', resource: 'orders/1042' };

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Client app', 'Ứng dụng client'), caption: CLIENT_IP, position: { x: 0, y: 140 } },
  { id: 'gateway', kind: 'loadbalancer', label: same('API gateway'), caption: `${HOST}:443 · TLS`, position: { x: 220, y: 140 } },
  { id: 'authn', kind: 'service', label: L('Authentication', 'Xác thực'), caption: L('JWT verifier', 'bộ kiểm tra JWT'), position: { x: 440, y: 0 } },
  { id: 'authz', kind: 'service', label: L('Authorization', 'Phân quyền'), caption: 'policy engine · RBAC', position: { x: 440, y: 280 } },
  { id: 'service', kind: 'server', label: L('Orders service', 'Service đơn hàng'), caption: 'orders-svc:8080', position: { x: 660, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'client-gateway', a: 'client', b: 'gateway', label: 'HTTPS' },
  { id: 'gateway-authn', a: 'gateway', b: 'authn', label: L('verify token', 'kiểm tra token'), logical: true },
  { id: 'gateway-authz', a: 'gateway', b: 'authz', label: L('decide', 'quyết định'), logical: true },
  { id: 'gateway-service', a: 'gateway', b: 'service', label: 'HTTP', logical: true },
];

const LANES = ['client', 'gateway', 'authn', 'authz', 'service'];

// --- State panels -------------------------------------------------------------

type PanelRow = [label: Label, value: Label, changed?: boolean];

const IDENTITY = L(`${SUBJECT} (role ${ROLE})`, `${SUBJECT} (vai trò ${ROLE})`);
const TLS_ENDS = L('1.3, terminated', '1.3, kết thúc tại đây');

function panel(id: string, nodeId: string, title: LocalizedText, rows: PanelRow[]): StatePanel {
  return { id, nodeId, title, rows: rows.map(([label, value, changed]) => ({ label, value, changed: changed ?? false })) };
}

const contextPanel = (rows: PanelRow[]) => panel('request-context', 'gateway', L(`Request ${REQUEST_ID} at the gateway`, `Yêu cầu ${REQUEST_ID} tại gateway`), rows);
const tokenPanel = (rows: PanelRow[]) => panel('token-checks', 'authn', L('Token checks', 'Các bước kiểm tra token'), rows);

function policyPanel(call: Call, allowed: boolean): StatePanel {
  return panel('policy', 'authz', L('Policy: roles and their permissions', 'Chính sách: vai trò và quyền tương ứng'), [
    ...Object.entries(ROLE_PERMISSIONS).map(([role, permissions]): PanelRow => [L(`role ${role}`, `vai trò ${role}`), permissions.join(', '), role === ROLE && allowed]),
    [L('caller', 'người gọi'), L(`${SUBJECT} → role ${ROLE}`, `${SUBJECT} → vai trò ${ROLE}`)],
    [L('required', 'quyền cần có'), call.permission, true],
    [L('decision', 'quyết định'), allowed ? 'ALLOW' : L('DENY (no grant)', 'DENY (không có quyền được cấp)'), true],
  ]);
}

// --- Packets ------------------------------------------------------------------

const tlsLayer = (record: string): PacketLayer => ({
  name: 'TLS',
  summary: `TLS 1.3, ${record}`,
  fields: [
    { name: 'Version', value: 'TLS 1.3' },
    { name: 'SNI', value: HOST },
    { name: 'Cipher suite', value: 'TLS_AES_128_GCM_SHA256' },
    { name: 'Record', value: record },
  ],
});

function httpsRequest(id: string, call: Call): Packet {
  return {
    id,
    summary: `TLS 1.3 Application Data (${call.method} ${call.path})`,
    tone: 'tls',
    layers: [
      tlsLayer('Application Data'),
      {
        name: 'HTTP (encrypted)',
        summary: `${call.method} ${call.path}`,
        fields: [
          { name: 'Request', value: `${call.method} ${call.path} HTTP/1.1` },
          { name: 'Host', value: HOST },
          { name: 'Authorization', value: BEARER, note: L('The access token. It is only ever sent inside TLS, because anyone who can read it can use it.', 'Access token. Nó chỉ được gửi bên trong TLS, vì ai đọc được nó thì cũng dùng được nó.') },
        ],
      },
    ],
  };
}

function tokenPacket(id: string): Packet {
  return {
    id,
    summary: `${BEARER} (JWT, RS256, kid ${KEY_ID})`,
    tone: 'control',
    layers: [
      {
        name: 'JWT header',
        summary: `{"alg":"RS256","typ":"JWT","kid":"${KEY_ID}"}`,
        fields: [
          { name: 'alg', value: 'RS256', note: L('RSA signature with SHA-256. The verifier accepts only the algorithms on its own list, never whatever the token asks for.', 'Chữ ký RSA với SHA-256. Bộ kiểm tra chỉ chấp nhận các thuật toán trong danh sách của chính nó, không bao giờ theo yêu cầu của token.') },
          { name: 'typ', value: 'JWT' },
          { name: 'kid', value: KEY_ID, note: L('Which of the issuer\'s keys signed this token.', 'Khoá nào của issuer đã ký token này.') },
        ],
      },
      {
        name: 'JWT payload',
        summary: `sub=${SUBJECT}, roles=[${ROLE}]`,
        fields: [
          { name: 'iss', value: ISSUER, note: L('Issuer: who created and signed the token.', 'Issuer: bên đã tạo và ký token.') },
          { name: 'sub', value: SUBJECT, note: L('Subject: who the token is about.', 'Subject: token này nói về ai.') },
          { name: 'aud', value: AUDIENCE, note: L('Audience: which API the token is meant for.', 'Audience: token này dành cho API nào.') },
          { name: 'iat', value: String(ISSUED_AT) },
          { name: 'exp', value: String(EXPIRES_AT), note: L('Expiry, in Unix seconds: 15 minutes after it was issued.', 'Thời điểm hết hạn, tính bằng giây Unix: 15 phút sau khi được phát hành.') },
          { name: 'roles', value: `["${ROLE}"]` },
          { name: 'tenant', value: TENANT },
        ],
      },
      {
        name: 'JWT signature',
        summary: 'RS256, 256 bytes',
        fields: [
          { name: 'Algorithm', value: 'RSASSA-PKCS1-v1_5 + SHA-256' },
          { name: 'Signed data', value: 'base64url(header) + "." + base64url(payload)' },
          { name: 'Length', value: '256 bytes (342 base64url characters)' },
        ],
      },
    ],
  };
}

function decisionRequest(id: string, call: Call): Packet {
  return {
    id,
    summary: `may ${SUBJECT} do ${call.permission} on ${call.resource}?`,
    tone: 'control',
    layers: [
      {
        name: 'Decision request',
        summary: `${call.permission} on ${call.resource}`,
        fields: [
          { name: 'subject', value: SUBJECT },
          { name: 'roles', value: `["${ROLE}"]`, note: L('Taken from the verified token, never from a header or a parameter the client controls.', 'Lấy từ token đã xác minh, không bao giờ từ header hay tham số mà client kiểm soát.') },
          { name: 'action', value: call.permission, note: L(`The permission that the route ${call.route} requires.`, `Quyền mà route ${call.route} yêu cầu.`) },
          { name: 'resource', value: call.resource },
          { name: 'tenant', value: TENANT },
        ],
      },
    ],
  };
}

// --- Shared opening: TLS, authentication, and the question for authorization ---

interface Wording {
  request: LocalizedText;
  authenticated: LocalizedText;
  question: LocalizedText;
}

function authenticate(t: TraceBuilder, prefix: string, call: Call, wording: Wording): void {
  t.phase(same('TLS'));
  t.hop('client', 'gateway', {
    duration: NET_CLIENT,
    title: L('HTTPS request', 'Yêu cầu HTTPS'),
    detail: wording.request,
    packet: httpsRequest(`${prefix}-request`, call),
  });
  t.local('gateway', {
    title: L('TLS termination', 'Kết thúc TLS'),
    detail: L(
      `The gateway holds the certificate and private key for ${HOST}, so the encrypted session ends here and the request becomes readable. It also deletes any X-User-* headers the client sent: identity headers may only be set by the gateway itself.`,
      `Gateway giữ chứng chỉ và khoá riêng của ${HOST}, nên phiên mã hoá kết thúc tại đây và yêu cầu trở nên đọc được. Nó cũng xoá mọi header X-User-* do client gửi lên: header danh tính chỉ được phép do chính gateway đặt.`,
    ),
    state: [
      contextPanel([
        ['route', call.route, true],
        ['TLS', TLS_ENDS, true],
        [L('X-User-* from client', 'X-User-* từ client'), L('stripped', 'đã xoá'), true],
        [L('identity', 'danh tính'), L('unknown', 'chưa biết')],
        [L('decision', 'quyết định'), '—'],
      ]),
    ],
  });

  t.phase(L('Authentication', 'Xác thực'));
  t.hop('gateway', 'authn', {
    duration: NET_INTERNAL,
    title: L('Who is calling?', 'Ai đang gọi?'),
    detail: L(
      'The gateway hands the bearer token to the authentication step. A bearer token works like cash, whoever holds it can spend it, so everything now depends on checking it properly.',
      'Gateway trao bearer token cho bước xác thực. Bearer token giống như tiền mặt, ai cầm thì người đó tiêu được, nên giờ mọi thứ phụ thuộc vào việc kiểm tra nó cho đúng.',
    ),
    packet: tokenPacket(`${prefix}-token`),
  });
  t.local('authn', {
    title: L('Verify the signature', 'Kiểm tra chữ ký'),
    detail: L(
      `The verifier finds key ${KEY_ID} in its cached copy of the issuer's public keys and checks the RS256 signature over header and payload. Until this passes, every claim in the token is just text that an attacker could have typed.`,
      `Bộ kiểm tra tìm khoá ${KEY_ID} trong bản cache các khoá công khai của issuer rồi kiểm tra chữ ký RS256 trên phần header và payload. Trước khi bước này qua, mọi claim trong token chỉ là đoạn văn bản mà kẻ tấn công có thể tự gõ ra.`,
    ),
    state: [
      tokenPanel([
        ['alg', 'RS256 ✓ (allow-list)', true],
        ['kid', `${KEY_ID} ✓ (JWKS cache)`, true],
        [L('signature', 'chữ ký'), L('valid ✓', 'hợp lệ ✓'), true],
        ['exp', '—'],
        ['iss', '—'],
        ['aud', '—'],
      ]),
    ],
  });
  t.local('authn', {
    title: L('Validate the claims', 'Kiểm tra các claim'),
    detail: L(
      'Now the claims can be trusted, so they are checked: the token has not expired, it was issued by the identity provider this API trusts, and its audience is this API rather than some other service. All three must hold.',
      'Giờ các claim đã tin được nên chúng được kiểm tra: token chưa hết hạn, do đúng identity provider mà API này tin tưởng phát hành, và audience là chính API này chứ không phải một service khác. Cả ba điều kiện đều phải thoả.',
    ),
    state: [
      tokenPanel([
        ['alg', 'RS256 ✓ (allow-list)'],
        ['kid', `${KEY_ID} ✓ (JWKS cache)`],
        [L('signature', 'chữ ký'), L('valid ✓', 'hợp lệ ✓')],
        ['exp', L(`${EXPIRES_AT} > now ${NOW} ✓ (${EXPIRES_AT - NOW} s left)`, `${EXPIRES_AT} > hiện tại ${NOW} ✓ (còn ${EXPIRES_AT - NOW} s)`), true],
        ['iss', `${ISSUER} ✓`, true],
        ['aud', `${AUDIENCE} ✓`, true],
      ]),
    ],
  });
  t.hop('authn', 'gateway', {
    duration: NET_INTERNAL,
    title: L('Authenticated', 'Đã xác thực'),
    detail: wording.authenticated,
    packet: {
      id: `${prefix}-identity`,
      summary: `authenticated: sub=${SUBJECT} roles=[${ROLE}]`,
      tone: 'control',
      layers: [
        {
          name: 'Verified identity',
          summary: `${SUBJECT} (${ROLE})`,
          fields: [
            { name: 'authenticated', value: 'true' },
            { name: 'sub', value: SUBJECT },
            { name: 'roles', value: `["${ROLE}"]` },
            { name: 'tenant', value: TENANT },
          ],
        },
      ],
    },
    state: [
      contextPanel([
        ['route', call.route],
        ['TLS', TLS_ENDS],
        [L('identity', 'danh tính'), IDENTITY, true],
        [L('decision', 'quyết định'), '—'],
      ]),
    ],
  });

  t.phase(L('Authorization', 'Phân quyền'));
  t.hop('gateway', 'authz', {
    duration: NET_INTERNAL,
    title: L('May they do this?', 'Có được phép làm việc này?'),
    detail: wording.question,
    packet: decisionRequest(`${prefix}-decision-request`, call),
  });
}

// --- Scenario 1: authenticated and authorized ---------------------------------

export function requestAllowed(): Trace {
  const call = READ_ORDER;
  const t = traceBuilder({
    id: 'security-request-gate-allowed',
    title: L('Request at the gate: 200 OK', 'Yêu cầu trước cổng: 200 OK'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  authenticate(t, 'allowed', call, {
    request: L(
      `The client sends ${call.method} ${call.path} inside a TLS 1.3 session, with its access token in the Authorization header. On the wire the whole request, token included, is ciphertext.`,
      `Client gửi ${call.method} ${call.path} bên trong một phiên TLS 1.3, kèm access token trong header Authorization. Trên đường truyền, toàn bộ yêu cầu, kể cả token, đều là bản mã.`,
    ),
    authenticated: L(
      `The question "who are you?" is settled: this is ${SUBJECT}, with the role ${ROLE}. Authentication ends here; it says nothing yet about whether this user may read order 1042.`,
      `Câu hỏi "bạn là ai?" đã có lời đáp: đây là ${SUBJECT}, với vai trò ${ROLE}. Xác thực dừng ở đây; nó chưa nói gì về việc người dùng này có được đọc đơn hàng 1042 hay không.`,
    ),
    question: L(
      `The gateway asks the policy engine a precise question: may this subject perform this action on this resource? The route ${call.route} is mapped to the permission ${call.permission}.`,
      `Gateway hỏi policy engine một câu chính xác: chủ thể này có được thực hiện hành động này trên tài nguyên này không? Route ${call.route} được ánh xạ tới quyền ${call.permission}.`,
    ),
  });

  t.local('authz', {
    title: L('Policy evaluation', 'Đánh giá chính sách'),
    detail: L(
      `The engine expands the role ${ROLE} into its permissions and finds ${call.permission} among them, so the decision is allow. The default is deny: access exists only where a rule grants it.`,
      `Engine mở vai trò ${ROLE} ra thành các quyền của nó và thấy ${call.permission} trong đó, nên quyết định là cho phép. Mặc định là từ chối: quyền truy cập chỉ tồn tại ở nơi có luật cấp cho.`,
    ),
    state: [policyPanel(call, true)],
  });
  t.hop('authz', 'gateway', {
    duration: NET_INTERNAL,
    title: L('Allow', 'Cho phép'),
    detail: L(
      "The decision comes back as allow, and the gateway writes it to the audit log with the subject, the action and the resource. The policy engine only decides; enforcing the decision is the gateway's job.",
      'Quyết định trả về là cho phép, và gateway ghi nó vào audit log cùng chủ thể, hành động và tài nguyên. Policy engine chỉ ra quyết định; thực thi quyết định là việc của gateway.',
    ),
    packet: {
      id: 'allowed-decision',
      summary: `allow: ${call.permission} on ${call.resource}`,
      tone: 'control',
      layers: [
        {
          name: 'Decision',
          summary: 'allow',
          fields: [
            { name: 'decision', value: 'allow' },
            { name: 'matched', value: `role ${ROLE} → ${call.permission}` },
          ],
        },
      ],
    },
    state: [
      contextPanel([
        ['route', call.route],
        [L('identity', 'danh tính'), IDENTITY],
        [L('decision', 'quyết định'), 'allow', true],
      ]),
    ],
  });

  t.phase(same('Service'));
  t.hop('gateway', 'service', {
    duration: 2,
    title: L('Forwarded with identity', 'Chuyển tiếp kèm danh tính'),
    detail: L(
      'Only now is the request forwarded, with the verified identity attached in headers that the gateway set itself. The service can trust them because the network lets nothing but the gateway reach it.',
      'Đến lúc này yêu cầu mới được chuyển tiếp, kèm danh tính đã xác minh trong các header do chính gateway đặt. Service tin được các header này vì mạng không cho thứ gì ngoài gateway chạm tới nó.',
    ),
    packet: {
      id: 'allowed-forwarded',
      summary: `${call.method} ${call.path} HTTP/1.1 (X-User-Id: ${SUBJECT})`,
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: `${call.method} ${call.path}`,
          fields: [
            { name: 'Request', value: `${call.method} ${call.path} HTTP/1.1` },
            { name: 'X-User-Id', value: SUBJECT, note: L('Set by the gateway from the verified token; a client-supplied value was stripped at the edge.', 'Do gateway đặt từ token đã xác minh; giá trị do client gửi lên đã bị xoá ngay tại biên.') },
            { name: 'X-User-Roles', value: ROLE },
            { name: 'X-Tenant-Id', value: TENANT },
            { name: 'X-Request-Id', value: REQUEST_ID },
          ],
        },
      ],
    },
  });
  t.local('service', {
    duration: 6,
    title: L('Handler runs', 'Handler xử lý'),
    detail: L(
      "The service loads order 1042, scoping the query to the tenant from the verified identity rather than to anything in the URL. The gateway checked the kind of action; the service still checks that this particular order belongs to the caller's tenant.",
      'Service nạp đơn hàng 1042, giới hạn truy vấn theo tenant lấy từ danh tính đã xác minh chứ không theo bất cứ thứ gì trong URL. Gateway đã kiểm tra loại hành động; service vẫn phải kiểm tra rằng đúng đơn hàng này thuộc về tenant của người gọi.',
    ),
    state: [
      panel('orders-query', 'service', L('Query run by the handler', 'Truy vấn do handler chạy'), [
        ['SQL', 'SELECT … FROM orders WHERE id = $1 AND tenant_id = $2'],
        ['$1, $2', `1042, '${TENANT}'`, true],
        [L('rows', 'số dòng'), '1'],
      ]),
    ],
  });
  t.hop('service', 'gateway', {
    duration: 2,
    title: same('200 OK'),
    detail: L(
      'The service returns the order as JSON. It never had to verify a signature or load a policy: those concerns were handled once, at the gate, for every service behind it.',
      'Service trả về đơn hàng dưới dạng JSON. Nó không hề phải kiểm tra chữ ký hay nạp chính sách nào: những việc đó đã được xử lý một lần, ngay tại cổng, cho mọi service phía sau.',
    ),
    packet: {
      id: 'allowed-service-response',
      summary: 'HTTP/1.1 200 OK (application/json)',
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: '200 OK',
          fields: [
            { name: 'Status', value: '200 OK' },
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Body', value: '{"id":1042,"status":"paid","total":1890000}' },
          ],
        },
      ],
    },
  });
  t.hop('gateway', 'client', {
    duration: NET_CLIENT,
    status: 'success',
    title: L('Encrypted response', 'Phản hồi được mã hoá'),
    detail: L(
      'The gateway encrypts the response in the same TLS session and the client receives 200 OK. Three independent checks passed in a fixed order: transport, identity, permission.',
      'Gateway mã hoá phản hồi trong cùng phiên TLS và client nhận 200 OK. Ba lớp kiểm tra độc lập đã qua theo một thứ tự cố định: đường truyền, danh tính, quyền hạn.',
    ),
    packet: {
      id: 'allowed-response',
      summary: 'TLS 1.3 Application Data (HTTP/1.1 200 OK)',
      tone: 'tls',
      layers: [
        tlsLayer('Application Data'),
        {
          name: 'HTTP (encrypted)',
          summary: '200 OK',
          fields: [
            { name: 'Status', value: '200 OK' },
            { name: 'Content-Type', value: 'application/json' },
            { name: 'X-Request-Id', value: REQUEST_ID },
          ],
        },
      ],
    },
  });

  return t.build(
    {
      ok: true,
      code: 'authorized',
      summary: L(
        `The token proved who the caller was and the role ${ROLE} granted ${call.permission}, so the request reached the service and returned 200 OK. Authentication and authorization each answered its own question.`,
        `Token chứng minh được người gọi là ai và vai trò ${ROLE} cấp quyền ${call.permission}, nên yêu cầu tới được service và trả về 200 OK. Xác thực và phân quyền, mỗi bước trả lời đúng câu hỏi của riêng mình.`,
      ),
    },
    { httpStatus: 200, authenticated: true, authorized: true, reachedService: true },
  );
}

// --- Scenario 2: authenticated, but not authorized ----------------------------

export function requestForbidden(): Trace {
  const call = REFUND_ORDER;
  const t = traceBuilder({
    id: 'security-request-gate-forbidden',
    title: L('Request at the gate: 403 Forbidden', 'Yêu cầu trước cổng: 403 Forbidden'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  authenticate(t, 'forbidden', call, {
    request: L(
      `The same user, with the same valid token, now sends ${call.method} ${call.path}. Transport security is exactly as before: the request is encrypted all the way from the client to the gateway.`,
      `Vẫn người dùng ấy, vẫn token hợp lệ ấy, giờ gửi ${call.method} ${call.path}. Phần bảo mật đường truyền y như trước: yêu cầu được mã hoá suốt chặng từ client tới gateway.`,
    ),
    authenticated: L(
      `The token is genuine and current, so the caller is authenticated as ${SUBJECT} with the role ${ROLE}. Had the token been missing, expired or forged, the request would end right here with 401 Unauthorized.`,
      `Token là thật và còn hạn, nên người gọi được xác thực là ${SUBJECT} với vai trò ${ROLE}. Nếu token bị thiếu, hết hạn hoặc giả mạo, yêu cầu đã kết thúc ngay tại đây với 401 Unauthorized.`,
    ),
    question: L(
      `The gateway asks the same kind of question as before, but about a different action: the route ${call.route} is mapped to the permission ${call.permission}. Who the caller is has not changed; what they are asking for has.`,
      `Gateway hỏi cùng kiểu câu hỏi như trước, nhưng về một hành động khác: route ${call.route} được ánh xạ tới quyền ${call.permission}. Người gọi vẫn là người đó; điều họ yêu cầu thì đã khác.`,
    ),
  });

  t.local('authz', {
    status: 'error',
    title: L('Policy evaluation: deny', 'Đánh giá chính sách: từ chối'),
    detail: L(
      `The role ${ROLE} grants orders:read and tickets:write, but refunds belong to the role finance. No rule grants ${call.permission} to this user, and under default deny the absence of a grant is the decision.`,
      `Vai trò ${ROLE} cấp orders:read và tickets:write, còn việc hoàn tiền thuộc về vai trò finance. Không luật nào cấp ${call.permission} cho người dùng này, và với nguyên tắc mặc định từ chối, không được cấp tức là bị từ chối.`,
    ),
    state: [policyPanel(call, false)],
  });
  t.hop('authz', 'gateway', {
    duration: NET_INTERNAL,
    status: 'error',
    title: L('Deny', 'Từ chối'),
    detail: L(
      'The decision comes back as deny, together with the permission that was missing. The policy engine only decides; it is the gateway that must now refuse to go any further.',
      'Quyết định trả về là từ chối, kèm theo quyền còn thiếu. Policy engine chỉ ra quyết định; chính gateway mới là bên phải dừng yêu cầu lại.',
    ),
    packet: {
      id: 'forbidden-decision',
      summary: `deny: ${call.permission} on ${call.resource}`,
      tone: 'control',
      layers: [
        {
          name: 'Decision',
          summary: 'deny',
          fields: [
            { name: 'decision', value: 'deny' },
            { name: 'reason', value: `no role of ${SUBJECT} grants ${call.permission}` },
            { name: 'missing', value: call.permission },
          ],
        },
      ],
    },
    state: [
      contextPanel([
        ['route', call.route],
        [L('identity', 'danh tính'), IDENTITY],
        [L('decision', 'quyết định'), 'deny', true],
      ]),
    ],
  });
  t.local('gateway', {
    title: L('Stopped at the gate', 'Dừng lại ở cổng'),
    detail: L(
      'The gateway does not forward the request, so the orders service never learns that it existed. The denial goes into the audit log: repeated 403s from one account are a signal worth alerting on.',
      'Gateway không chuyển tiếp yêu cầu, nên service đơn hàng không bao giờ biết nó từng tồn tại. Lần từ chối này được ghi vào audit log: nhiều lỗi 403 liên tiếp từ một tài khoản là tín hiệu đáng để cảnh báo.',
    ),
    state: [
      panel('audit-log', 'gateway', L('Audit log entry', 'Dòng audit log'), [
        ['request', REQUEST_ID],
        ['subject', SUBJECT],
        ['action', call.permission],
        ['resource', call.resource],
        ['decision', 'deny', true],
        ['upstream', 'not called', true],
      ]),
    ],
  });
  t.hop('gateway', 'client', {
    duration: NET_CLIENT,
    status: 'error',
    title: same('403 Forbidden'),
    detail: L(
      'The client receives 403: we know who you are, and you may not do this. That is different from 401, which means we do not know who you are; logging in again or refreshing the token fixes a 401 but can never fix a 403.',
      'Client nhận 403: chúng tôi biết bạn là ai, và bạn không được làm việc này. Điều đó khác với 401, vốn nghĩa là chúng tôi không biết bạn là ai; đăng nhập lại hay làm mới token sửa được 401 nhưng không bao giờ sửa được 403.',
    ),
    packet: {
      id: 'forbidden-response',
      summary: 'TLS 1.3 Application Data (HTTP/1.1 403 Forbidden)',
      tone: 'tls',
      layers: [
        tlsLayer('Application Data'),
        {
          name: 'HTTP (encrypted)',
          summary: '403 Forbidden',
          fields: [
            { name: 'Status', value: '403 Forbidden', note: L('Authenticated, but not permitted. A 401 would instead ask the client to authenticate.', 'Đã xác thực nhưng không được phép. Còn 401 thì yêu cầu client xác thực.') },
            { name: 'WWW-Authenticate', value: 'Bearer error="insufficient_scope"', note: L('The error code RFC 6750 defines for a valid token that lacks the required privileges.', 'Mã lỗi mà RFC 6750 định nghĩa cho token hợp lệ nhưng thiếu đặc quyền cần có.') },
            { name: 'Content-Type', value: 'application/problem+json' },
            { name: 'Body', value: `{"title":"Forbidden","detail":"missing permission ${call.permission}"}` },
            { name: 'X-Request-Id', value: REQUEST_ID },
          ],
        },
      ],
    },
  });

  return t.build(
    {
      ok: false,
      code: 'forbidden',
      summary: L(
        `The token was valid, so this is not a 401: the caller is known. But the role ${ROLE} does not grant ${call.permission}, so the gateway answered 403 Forbidden and the service was never called.`,
        `Token hợp lệ nên đây không phải 401: hệ thống biết người gọi là ai. Nhưng vai trò ${ROLE} không cấp quyền ${call.permission}, nên gateway trả về 403 Forbidden và service không hề được gọi.`,
      ),
    },
    { httpStatus: 403, authenticated: true, authorized: false, reachedService: false },
  );
}
