import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { AUDIENCE, NOW } from './token-lab';

/**
 * Challenge: after a release, the finance team's refunds fail with 403. The
 * gateway authenticates every caller correctly; the bug is in authorization,
 * where the refund route now requires a permission that no role grants. The
 * scenario is a small RBAC gateway simulated in full, so every diagnostic is
 * computed from the same state that produces the failure.
 */

const ISSUER = 'https://auth.example.com/';
const HOST = 'api.example.com';

interface Route {
  method: 'GET' | 'POST' | 'DELETE';
  template: string;
  pattern: RegExp;
  permission: string;
}

interface User {
  sub: string;
  name: string;
  roles: string[];
}

interface World {
  roles: Record<string, string[]>;
  routes: Route[];
  users: Record<'finance' | 'support', User>;
  /** When the current tokens were issued, and for how long they live, in seconds. */
  issuedAt: number;
  ttl: number;
  /** Extra headers the back-office app sends. */
  clientHeaders: Record<string, string>;
}

function brokenWorld(): World {
  return {
    roles: {
      support: ['orders:read', 'tickets:write'],
      finance: ['orders:read', 'orders:refund'],
      admin: ['*'],
    },
    routes: [
      { method: 'GET', template: '/orders/{id}', pattern: /^\/orders\/\d+$/, permission: 'orders:read' },
      // This morning's release regenerated the route table from the OpenAPI spec.
      { method: 'POST', template: '/orders/{id}/refund', pattern: /^\/orders\/\d+\/refund$/, permission: 'order:refund' },
      { method: 'DELETE', template: '/orders/{id}', pattern: /^\/orders\/\d+$/, permission: 'orders:delete' },
    ],
    users: {
      finance: { sub: 'user_2b77e0', name: 'Linh', roles: ['finance'] },
      support: { sub: 'user_8f3a21', name: 'Minh', roles: ['support'] },
    },
    issuedAt: NOW - 250,
    ttl: 900,
    clientHeaders: {},
  };
}

export type RefundFix = 'relogin' | 'longer-tokens' | 'role-header' | 'grant-admin' | 'fix-route';

function applyFix(fix: string | undefined): World {
  const world = brokenWorld();
  switch (fix) {
    case 'relogin':
      return { ...world, issuedAt: NOW - 5 };
    case 'longer-tokens':
      return { ...world, issuedAt: NOW - 5, ttl: 3600 };
    case 'role-header':
      return { ...world, clientHeaders: { 'X-User-Role': 'admin' } };
    case 'grant-admin':
      return { ...world, users: { ...world.users, finance: { ...world.users.finance, roles: ['finance', 'admin'] } } };
    case 'fix-route':
      return { ...world, routes: world.routes.map((route) => (route.template.endsWith('/refund') ? { ...route, permission: 'orders:refund' } : route)) };
    default:
      return world;
  }
}

// --- One request through the gateway -----------------------------------------------

interface Probe {
  id: string;
  who: 'finance' | 'support';
  method: Route['method'];
  path: string;
  want: 200 | 403;
  label: LocalizedText;
}

const PROBES: Probe[] = [
  { id: 'finance-read', who: 'finance', method: 'GET', path: '/orders/1042', want: 200, label: L('Finance reads order 1042', 'Finance đọc đơn hàng 1042') },
  { id: 'finance-refund', who: 'finance', method: 'POST', path: '/orders/1042/refund', want: 200, label: L('Finance refunds order 1042', 'Finance hoàn tiền đơn hàng 1042') },
  { id: 'support-refund', who: 'support', method: 'POST', path: '/orders/1042/refund', want: 403, label: L('Support tries to refund', 'Support thử hoàn tiền') },
  { id: 'finance-delete', who: 'finance', method: 'DELETE', path: '/orders/1042', want: 403, label: L('Finance tries to delete the order', 'Finance thử xoá đơn hàng') },
];

interface Outcome {
  probe: Probe;
  user: User;
  status: 200 | 401 | 403 | 404;
  route?: Route;
  granted: string[];
  matchedBy?: string;
  stripped: string[];
  requestId: string;
}

function permissionsOf(world: World, user: User): string[] {
  return [...new Set(user.roles.flatMap((role) => world.roles[role] ?? []))];
}

function handle(world: World, probe: Probe, index: number): Outcome {
  const user = world.users[probe.who];
  const requestId = `req_${(0x51a0 + index * 0x1d3).toString(16)}`;
  const stripped = Object.keys(world.clientHeaders).filter((name) => name.toLowerCase().startsWith('x-user-'));
  const base = { probe, user, stripped, requestId, granted: permissionsOf(world, user) };
  if (!(NOW < world.issuedAt + world.ttl)) return { ...base, status: 401 };
  const route = world.routes.find((candidate) => candidate.method === probe.method && candidate.pattern.test(probe.path));
  if (!route) return { ...base, status: 404 };
  const matchedBy = base.granted.find((permission) => permission === route.permission || permission === '*');
  return { ...base, route, status: matchedBy ? 200 : 403, ...(matchedBy ? { matchedBy } : {}) };
}

function runAll(world: World): Outcome[] {
  return PROBES.map((probe, index) => handle(world, probe, index));
}

// --- Trace ------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Back-office app', 'Ứng dụng back-office'), caption: 'admin.example.com', position: { x: 0, y: 140 } },
  { id: 'gateway', kind: 'loadbalancer', label: same('API gateway'), caption: `${HOST}:443`, position: { x: 220, y: 140 } },
  { id: 'authz', kind: 'service', label: L('Policy engine', 'Policy engine'), caption: 'RBAC', position: { x: 440, y: 0 } },
  { id: 'service', kind: 'server', label: L('Orders service', 'Service đơn hàng'), caption: 'orders-svc:8080', position: { x: 440, y: 280 } },
];

const LINKS: TraceLink[] = [
  { id: 'client-gateway', a: 'client', b: 'gateway', label: 'HTTPS' },
  { id: 'gateway-authz', a: 'gateway', b: 'authz', label: L('decide', 'quyết định'), logical: true },
  { id: 'gateway-service', a: 'gateway', b: 'service', label: 'HTTP', logical: true },
];

function decisionPanel(world: World, outcome: Outcome): StatePanel {
  return {
    id: 'decision',
    nodeId: 'authz',
    title: L('Policy decision', 'Quyết định của chính sách'),
    rows: [
      { label: 'subject', value: `${outcome.user.sub} roles=${JSON.stringify(outcome.user.roles)}` },
      { label: 'route', value: `${outcome.probe.method} ${outcome.route?.template ?? '?'}` },
      { label: L('requires', 'quyền cần có'), value: outcome.route?.permission ?? '—', changed: true },
      { label: L('granted', 'quyền được cấp'), value: permissionsOf(world, outcome.user).join(', ') },
      { label: L('decision', 'quyết định'), value: outcome.status === 200 ? `ALLOW (${outcome.matchedBy})` : L('DENY (no grant)', 'DENY (không có quyền được cấp)'), changed: true },
    ],
  };
}

const STATUS_LINE: Record<Outcome['status'], string> = { 200: '200 OK', 401: '401 Unauthorized', 403: '403 Forbidden', 404: '404 Not Found' };

function traceFor(world: World, id: string, title: LocalizedText): { trace: Trace; outcomes: Outcome[] } {
  const t = traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: ['client', 'gateway', 'authz', 'service'] });
  const outcomes = runAll(world);
  outcomes.forEach((outcome, index) => {
    const { probe, user } = outcome;
    t.phase(probe.label);
    t.hop('client', 'gateway', {
      duration: 14,
      wait: index === 0 ? 0 : 300,
      title: same(`${probe.method} ${probe.path}`),
      detail: { en: `${user.name} (${user.roles.join(', ')}) sends the request with a bearer token.`, vi: `${user.name} (${user.roles.join(', ')}) gửi yêu cầu kèm bearer token.` },
      packet: {
        id: `${probe.id}-request`,
        summary: `${probe.method} ${probe.path} HTTP/1.1`,
        tone: 'http',
        layers: [
          {
            name: 'HTTP',
            fields: [
              { name: 'Request', value: `${probe.method} ${probe.path} HTTP/1.1` },
              { name: 'Host', value: HOST },
              { name: 'Authorization', value: `Bearer <token of ${user.sub}>` },
              ...Object.entries(world.clientHeaders).map(([name, value]) => ({ name, value })),
            ],
          },
        ],
      },
    });
    const exp = world.issuedAt + world.ttl;
    t.local('gateway', {
      status: outcome.status === 401 ? 'error' : 'info',
      title: L('Edge and authentication', 'Biên và xác thực'),
      detail: outcome.status === 401
        ? L('The token has expired, so the request stops here with 401.', 'Token đã hết hạn, nên yêu cầu dừng tại đây với 401.')
        : {
            en: `${outcome.stripped.length > 0 ? `The gateway strips ${outcome.stripped.join(', ')}: identity headers from clients are never trusted. ` : ''}The RS256 signature, exp, iss and aud all check out, so the caller is authenticated as ${user.sub}.`,
            vi: `${outcome.stripped.length > 0 ? `Gateway xoá ${outcome.stripped.join(', ')}: header danh tính từ client không bao giờ được tin. ` : ''}Chữ ký RS256, exp, iss và aud đều hợp lệ, nên người gọi được xác thực là ${user.sub}.`,
          },
      state: [
        {
          id: 'authn',
          nodeId: 'gateway',
          title: L('Authentication', 'Xác thực'),
          rows: [
            { label: 'sub', value: user.sub },
            { label: L('roles (from token)', 'vai trò (từ token)'), value: JSON.stringify(user.roles) },
            { label: 'exp', value: L(`${exp} (${exp - NOW} s left)`, `${exp} (còn ${exp - NOW} s)`) },
            { label: L('stripped headers', 'header bị xoá'), value: outcome.stripped.join(', ') || '—', changed: outcome.stripped.length > 0 },
          ],
        },
      ],
    });
    if (outcome.status === 401 || !outcome.route) {
      t.hop('gateway', 'client', { duration: 14, title: same(STATUS_LINE[outcome.status]), detail: L('The request is refused before authorization.', 'Yêu cầu bị từ chối trước bước phân quyền.') });
      return;
    }
    t.hop('gateway', 'authz', {
      duration: 1,
      title: L('May they do this?', 'Có được phép làm việc này?'),
      detail: { en: `The route ${probe.method} ${outcome.route.template} is mapped to the permission it requires.`, vi: `Route ${probe.method} ${outcome.route.template} được ánh xạ tới quyền mà nó yêu cầu.` },
    });
    t.local('authz', {
      status: outcome.status === 200 ? 'success' : 'error',
      title: outcome.status === 200 ? L('Allow', 'Cho phép') : L('Deny', 'Từ chối'),
      detail: L('The engine expands the caller\'s roles into permissions and looks for the one the route requires. Anything not granted is denied.', 'Engine mở các vai trò của người gọi thành danh sách quyền rồi tìm quyền mà route yêu cầu. Thứ gì không được cấp thì bị từ chối.'),
      state: [decisionPanel(world, outcome)],
    });
    t.hop('authz', 'gateway', { duration: 1, title: same(outcome.status === 200 ? 'allow' : 'deny'), detail: L('The gateway enforces the decision.', 'Gateway thực thi quyết định.') });
    if (outcome.status === 200) {
      t.hop('gateway', 'service', { duration: 6, title: L('Forwarded', 'Chuyển tiếp'), detail: L('The handler runs.', 'Handler xử lý yêu cầu.') });
      t.hop('service', 'gateway', { duration: 6, title: same('200 OK'), detail: L('The service answers.', 'Service trả lời.') });
    }
    t.hop('gateway', 'client', {
      duration: 14,
      title: same(STATUS_LINE[outcome.status]),
      detail: outcome.status === 200
        ? L('Done.', 'Xong.')
        : L('Authenticated but not allowed: 403. Logging in again cannot change this answer; only a change in permissions can.', 'Đã xác thực nhưng không được phép: 403. Đăng nhập lại không thể đổi câu trả lời này; chỉ thay đổi về quyền mới làm được.'),
      packet: {
        id: `${probe.id}-response`,
        summary: `HTTP/1.1 ${STATUS_LINE[outcome.status]}`,
        tone: 'http',
        layers: [{ name: 'HTTP', fields: [{ name: 'Status', value: STATUS_LINE[outcome.status] }, { name: 'X-Request-Id', value: outcome.requestId }] }],
      },
    });
  });
  const wrong = outcomes.filter((outcome) => outcome.status !== outcome.probe.want);
  const ok = wrong.length === 0;
  const facts: Record<string, number> = Object.fromEntries(outcomes.map((outcome) => [outcome.probe.id, outcome.status]));
  return {
    outcomes,
    trace: t.build(
      {
        ok,
        code: ok ? 'refunds-restored' : 'not-fixed',
        summary: {
          en: outcomes.map((outcome) => `${outcome.probe.label.en}: ${outcome.status}${outcome.status === outcome.probe.want ? '' : ` (want ${outcome.probe.want})`}`).join(' · '),
          vi: outcomes.map((outcome) => `${outcome.probe.label.vi}: ${outcome.status}${outcome.status === outcome.probe.want ? '' : ` (cần ${outcome.probe.want})`}`).join(' · '),
        },
      },
      facts,
    ),
  };
}

// --- Diagnostics --------------------------------------------------------------------

function curl(world: World, probeId: string): string {
  const index = PROBES.findIndex((probe) => probe.id === probeId);
  const probe = PROBES[index];
  if (!probe) return '';
  const outcome = handle(world, probe, index);
  const body = outcome.status === 200
    ? probe.method === 'GET' ? '{"id":1042,"tenant":"acme","status":"delivered","total":1250000}' : '{"id":1042,"refund":"issued"}'
    : `{"error":"${STATUS_LINE[outcome.status].slice(4).toLowerCase().replace(' ', '_')}","request_id":"${outcome.requestId}"}`;
  return [
    `$ curl -si -X ${probe.method} https://${HOST}${probe.path} -H "Authorization: Bearer $${probe.who.toUpperCase()}_TOKEN"`,
    `HTTP/1.1 ${STATUS_LINE[outcome.status]}`,
    'content-type: application/json',
    `x-request-id: ${outcome.requestId}`,
    '',
    body,
  ].join('\n');
}

function decodeToken(world: World): string {
  const user = world.users.finance;
  const payload = { iss: ISSUER, sub: user.sub, aud: AUDIENCE, iat: world.issuedAt, exp: world.issuedAt + world.ttl, roles: user.roles, tenant: 'acme' };
  return ['$ jwt decode $FINANCE_TOKEN', 'Header:  {"alg":"RS256","typ":"JWT","kid":"2026-11-a"}', `Payload: ${JSON.stringify(payload, null, 2)}`, `Signature: valid (RS256, kid 2026-11-a)`, `Expires in: ${payload.exp - NOW} s`].join('\n');
}

function decisionLog(world: World): string {
  const lines = runAll(world).map((outcome) => {
    const decision = outcome.status === 200 ? 'ALLOW' : outcome.status === 403 ? 'DENY' : 'n/a';
    return `${outcome.requestId}  sub=${outcome.user.sub}  roles=${outcome.user.roles.join(',')}  route="${outcome.probe.method} ${outcome.route?.template ?? '?'}"  requires=${outcome.route?.permission ?? '-'}  decision=${decision}${outcome.status === 403 ? '  reason=no_grant' : ''}`;
  });
  return ['$ policyctl log --last 4', ...lines].join('\n');
}

function rolesTable(world: World): string {
  return ['$ policyctl roles list', 'ROLE      PERMISSIONS', ...Object.entries(world.roles).map(([role, permissions]) => `${role.padEnd(10)}${permissions.join(', ')}`)].join('\n');
}

function routesTable(world: World): string {
  return ['$ policyctl routes list', 'METHOD  ROUTE                  REQUIRES', ...world.routes.map((route) => `${route.method.padEnd(8)}${route.template.padEnd(23)}${route.permission}`)].join('\n');
}

const FEEDBACK: Record<RefundFix, LocalizedText> = {
  relogin: L('A fresh token carries exactly the same roles, and the old one was not expired anyway. The answer was 403, not 401: authentication was never the problem.', 'Token mới mang đúng những vai trò như cũ, và token cũ vốn chưa hết hạn. Câu trả lời là 403 chứ không phải 401: xác thực chưa bao giờ là vấn đề.'),
  'longer-tokens': L('Longer-lived tokens only widen the window in which a stolen token is useful. Every request was already authenticated; the refund is denied by the policy.', 'Token sống lâu hơn chỉ nới rộng khoảng thời gian một token bị đánh cắp còn dùng được. Mọi yêu cầu vốn đã được xác thực; việc hoàn tiền bị chính sách từ chối.'),
  'role-header': L('The gateway strips every X-User-* header that a client sends, exactly so that this cannot work. Roles come only from the verified token.', 'Gateway xoá mọi header X-User-* mà client gửi lên, chính là để cách này không thể có tác dụng. Vai trò chỉ đến từ token đã xác minh.'),
  'grant-admin': L('Refunds work again, but only because admin\'s wildcard * matches anything, including the misspelt permission. Finance can now delete orders too: the bug is hidden, not fixed, and least privilege is gone.', 'Hoàn tiền chạy lại được, nhưng chỉ vì dấu * của admin khớp với mọi thứ, kể cả quyền bị viết sai. Giờ finance còn xoá được đơn hàng: lỗi bị che đi chứ không được sửa, và nguyên tắc đặc quyền tối thiểu không còn.'),
  'fix-route': L('The refund route requires orders:refund again, which the finance role grants and the support role does not. Finance refunds, support is still refused, and nobody gained a permission.', 'Route hoàn tiền lại yêu cầu orders:refund, quyền mà vai trò finance có còn support thì không. Finance hoàn tiền được, support vẫn bị từ chối, và không ai được thêm quyền nào.'),
};

export const refundForbidden: ChallengeDefinition = {
  brief: L(
    'Since this morning\'s release, the finance team cannot issue refunds: the back-office app shows "You do not have permission to do this". They have logged out and back in several times. Reading orders still works, and nobody changed the finance role.',
    'Từ bản phát hành sáng nay, nhóm finance không hoàn tiền được nữa: ứng dụng back-office báo "Bạn không có quyền thực hiện thao tác này". Họ đã đăng xuất rồi đăng nhập lại nhiều lần. Đọc đơn hàng vẫn được, và không ai sửa vai trò finance.',
  ),
  objective: L('Finance can refund again, support still cannot, and no one gains a permission they did not have.', 'Finance hoàn tiền được trở lại, support vẫn không được, và không ai có thêm quyền mà trước đó họ không có.'),
  symptom: () => traceFor(brokenWorld(), 'security-refund-forbidden', L('Refunds denied', 'Hoàn tiền bị từ chối')).trace,
  diagnostics: [
    { id: 'curl-refund', label: L('Try the refund as finance', 'Thử hoàn tiền với tư cách finance'), command: `curl -si -X POST https://${HOST}/orders/1042/refund -H "Authorization: Bearer $FINANCE_TOKEN"`, run: () => curl(brokenWorld(), 'finance-refund') },
    { id: 'curl-read', label: L('Read the order as finance', 'Đọc đơn hàng với tư cách finance'), command: `curl -si https://${HOST}/orders/1042 -H "Authorization: Bearer $FINANCE_TOKEN"`, run: () => curl(brokenWorld(), 'finance-read') },
    { id: 'jwt-decode', label: L('Decode the finance user\'s token', 'Giải mã token của người dùng finance'), command: 'jwt decode $FINANCE_TOKEN', run: () => decodeToken(brokenWorld()) },
    { id: 'decision-log', label: L('Recent policy decisions', 'Các quyết định gần đây của chính sách'), command: 'policyctl log --last 4', run: () => decisionLog(brokenWorld()) },
    { id: 'roles', label: L('Roles and their permissions', 'Các vai trò và quyền của chúng'), command: 'policyctl roles list', run: () => rolesTable(brokenWorld()) },
    { id: 'routes', label: L('Routes and the permission each requires', 'Các route và quyền mà mỗi route yêu cầu'), command: 'policyctl routes list', run: () => routesTable(brokenWorld()) },
  ],
  fixes: [
    { id: 'relogin', label: L('Revoke the finance users\' sessions so they get fresh tokens', 'Thu hồi session của người dùng finance để họ nhận token mới') },
    { id: 'longer-tokens', label: L('Raise the access-token lifetime from 15 to 60 minutes', 'Tăng thời hạn access token từ 15 lên 60 phút') },
    { id: 'role-header', label: L('Have the back-office app send X-User-Role: admin for refunds', 'Cho ứng dụng back-office gửi X-User-Role: admin khi hoàn tiền') },
    { id: 'grant-admin', label: L('Add the finance users to the admin role', 'Thêm người dùng finance vào vai trò admin') },
    { id: 'fix-route', label: L('Make the refund route require orders:refund', 'Cho route hoàn tiền yêu cầu orders:refund') },
  ],
  attempt(fixId) {
    const { trace } = traceFor(applyFix(fixId), `security-refund-forbidden-${fixId}`, L('Refunds after the change', 'Hoàn tiền sau khi thay đổi'));
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as RefundFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The app gets 403, not 401. Which of the two steps at the gate has already succeeded, and what does that rule out?', 'Ứng dụng nhận 403 chứ không phải 401. Bước nào trong hai bước ở cổng đã thành công, và điều đó loại trừ được những gì?'),
    L('The policy decision log shows exactly which permission each request required. Compare it with what the finance role grants.', 'Nhật ký quyết định của chính sách cho thấy chính xác mỗi yêu cầu cần quyền gì. Hãy so sánh với những gì vai trò finance được cấp.'),
    L('Read the two permission names character by character. The engine compares strings exactly and denies by default.', 'Đọc từng ký tự của hai tên quyền. Engine so sánh chuỗi chính xác tuyệt đối và mặc định là từ chối.'),
  ],
  solution: L(
    'The release regenerated the route table, and the refund route came out requiring `order:refund` (singular), a permission that no role grants. The policy engine is default deny, so every refund was refused with **403**, and the app turned that into "no permission". 403 means authentication had already succeeded, which is why logging in again or extending token lifetimes changed nothing, and identity headers from the client are stripped at the edge. Granting admin "worked" only because its wildcard matched the typo, while handing finance every other permission too. The fix is in the policy data: the route must require `orders:refund`. A test that runs each role against each route catches this class of bug before release.',
    'Bản phát hành đã sinh lại bảng route, và route hoàn tiền giờ yêu cầu `order:refund` (số ít), một quyền mà không vai trò nào được cấp. Policy engine mặc định từ chối, nên mọi yêu cầu hoàn tiền đều nhận **403**, và ứng dụng diễn giải nó thành "không có quyền". 403 nghĩa là xác thực đã thành công, nên đăng nhập lại hay kéo dài thời hạn token đều không thay đổi gì, còn header danh tính từ client thì bị xoá ngay tại biên. Cấp quyền admin "có tác dụng" chỉ vì dấu * của nó khớp luôn với chỗ viết sai, đồng thời trao cho finance mọi quyền khác. Cách sửa nằm ở dữ liệu chính sách: route phải yêu cầu `orders:refund`. Một bài test chạy từng vai trò qua từng route sẽ bắt được loại lỗi này trước khi phát hành.',
  ),
};
