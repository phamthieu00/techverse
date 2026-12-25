import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { ISSUER, judge, ORDERS, remoteStage, WISHLIST, type AccessToken, type TokenRules, type Verdict } from './remote-token';

/**
 * Challenge: orders are read at night with tokens that pass every check. The
 * tokens are genuine and were issued for the MCP server of a partner, which
 * was broken into. Every fix is replayed on the same recorded requests: two
 * by the users themselves, three by the intruder, one of them a week later.
 */

const MINUTE = 60;
const DAY = 86_400;
/** Midnight of the first day, as a Unix time. */
const START = 1_796_601_600;
const clock = (day: number, hour: number, minute: number) => START + day * DAY + hour * 3600 + minute * MINUTE;

interface Request {
  id: string;
  at: number;
  ip: string;
  user: string;
  resource: string;
  /** Minutes between the issue of the token and this request. */
  age: number;
  intruder: boolean;
}

const REQUESTS: Request[] = [
  { id: 'r-1187', at: clock(0, 9, 12), ip: '198.51.100.23', user: 'linh', resource: ORDERS, age: 4, intruder: false },
  { id: 'r-1342', at: clock(0, 23, 41), ip: '203.0.113.50', user: 'linh', resource: WISHLIST, age: 2, intruder: true },
  { id: 'r-1343', at: clock(0, 23, 43), ip: '203.0.113.50', user: 'minh', resource: WISHLIST, age: 1, intruder: true },
  { id: 'r-2204', at: clock(7, 10, 5), ip: '198.51.100.71', user: 'minh', resource: ORDERS, age: 9, intruder: false },
  { id: 'r-2391', at: clock(7, 23, 52), ip: '203.0.113.50', user: 'quan', resource: WISHLIST, age: 2, intruder: true },
];

interface Setup extends TokenRules {
  lifetimeMinutes: number;
}

type FixId = 'short-life' | 'scope' | 'block-client' | 'audience-prefix' | 'audience-exact';

const BROKEN: Setup = { audience: 'none', scopes: false, blockedClients: [], lifetimeMinutes: 15 };
const FIXES: Record<FixId, Setup> = {
  'short-life': { ...BROKEN, lifetimeMinutes: 5 },
  scope: { ...BROKEN, scopes: true },
  'block-client': { ...BROKEN, blockedClients: ['desk-host'] },
  'audience-prefix': { ...BROKEN, audience: 'prefix' },
  'audience-exact': { ...BROKEN, audience: 'exact' },
};

function tokenOf(request: Request, setup: Setup): AccessToken {
  const iat = request.at - request.age * MINUTE;
  return { iss: ISSUER, sub: request.user, aud: request.resource, client_id: 'desk-host', scope: 'shop:read', iat, exp: iat + setup.lifetimeMinutes * MINUTE };
}

/** A token has to live as long as the user works; a shorter one is renewed by the host, so only the intruder's copy ages. */
const answer = (request: Request, setup: Setup): Verdict => {
  const token = tokenOf(request, setup);
  const renewed = request.intruder || request.at < token.exp ? token : { ...token, iat: request.at, exp: request.at + setup.lifetimeMinutes * MINUTE };
  return judge(renewed, 'shop:read', setup, request.at);
};

const stamp = (at: number) => new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ');

const WHY: Record<Verdict['why'], LocalizedText> = {
  accepted: L('accepted', 'được chấp nhận'),
  missing: L('no token', 'không có token'),
  issuer: L('other issuer', 'issuer khác'),
  expired: L('expired', 'hết hạn'),
  audience: L('issued for another server', 'được cấp cho server khác'),
  client: L('client blocked', 'client bị chặn'),
  scope: L('scope missing', 'thiếu scope'),
};

function replay(setup: Setup, id: string): Trace {
  const answers = REQUESTS.map((request) => ({ request, verdict: answer(request, setup) }));
  const stolen = answers.filter(({ request, verdict }) => request.intruder && verdict.status === 200).length;
  const lockedOut = answers.filter(({ request, verdict }) => !request.intruder && verdict.status !== 200).length;
  const ok = stolen === 0 && lockedOut === 0;
  const t = remoteStage(id, L('Five recorded requests', 'Năm request đã ghi lại'), ['host', 'attacker', 'orders', 'api']);
  for (const { request, verdict } of answers) {
    const good = verdict.status === 200;
    t.phase(say('{t}', '{t}', { t: stamp(request.at) }));
    t.hop(request.intruder ? 'attacker' : 'host', 'orders', {
      status: good === request.intruder ? 'error' : 'success',
      title: say('orders_list_open for {u}: {s}', 'orders_list_open cho {u}: {s}', { u: request.user, s: verdict.status }),
      detail: say('{id} from {ip}: {w}.', '{id} từ {ip}: {w}.', { id: request.id, ip: request.ip, w: WHY[verdict.why] }),
    });
    if (good) t.hop('orders', 'api', { status: request.intruder ? 'error' : 'delivered', title: say('Orders of {u}', 'Đơn hàng của {u}', { u: request.user }), detail: request.intruder ? L('Names, addresses and articles leave the shop.', 'Tên, địa chỉ và mặt hàng rời khỏi cửa hàng.') : L('The customer reads their own orders.', 'Khách đọc đơn của chính mình.') });
  }
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'closed' : lockedOut > 0 ? 'locked-out' : 'exposed', summary: ok ? L('Both customers are served and all three requests of the intruder are refused.', 'Cả hai khách đều được phục vụ và cả ba request của kẻ đột nhập đều bị từ chối.') : lockedOut > 0 ? say('{n} of 2 customer requests are refused as well.', '{n} trên 2 request của khách cũng bị từ chối.', { n: lockedOut }) : say('{n} of 3 requests by the intruder were answered with orders.', '{n} trên 3 request của kẻ đột nhập được trả lời bằng dữ liệu đơn hàng.', { n: stolen }) },
    { stolen, lockedOut },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

const pad = (rows: string[][], widths: number[]) => rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('').trimEnd()).join('\n');
const request = (id: string) => REQUESTS.find((entry) => entry.id === id) as Request;

const accessLog = () =>
  pad([['id', 'time', 'ip', 'sub', 'client_id', 'status'], ...REQUESTS.map((entry) => [entry.id, stamp(entry.at), entry.ip, entry.user, tokenOf(entry, BROKEN).client_id, String(answer(entry, BROKEN).status)])], [9, 18, 15, 6, 11, 0]);

const decoded = (id: string) => `# ${id}\n${JSON.stringify(tokenOf(request(id), BROKEN), null, 2)}`;

function probes(): string {
  const base = request('r-1187');
  const token = tokenOf(base, BROKEN);
  const cases: [string, AccessToken | null, number][] = [
    ['no token', null, base.at],
    ['expired by one second', token, token.exp + 1],
    ['issued by login.other.example', { ...token, iss: 'https://login.other.example' }, base.at],
    ['valid', token, base.at],
  ];
  return pad(cases.map(([name, candidate, now]) => [name, String(judge(candidate, 'shop:read', BROKEN, now).status)]), [32, 0]);
}

const issued = () =>
  pad([['issued', 'sub', 'client_id', 'resource'], ...REQUESTS.map((entry) => [stamp(entry.at - entry.age * MINUTE), entry.user, 'desk-host', entry.resource])], [18, 6, 11, 0]);

const settings = () =>
  ['server: orders', `resource: ${ORDERS}`, 'access_token:', '  verify: [signature, issuer, expiry]', `  issuer: ${ISSUER}`, `  lifetime_minutes: ${BROKEN.lifetimeMinutes}      # set at the authorization server`, 'scopes: [shop:read, shop:write]   # the same names for all MCP servers of the shop'].join('\n');

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const facts = replay(FIXES[id], 'x').facts ?? {};
  const vars = { s: Number(facts.stolen), l: Number(facts.lockedOut) };
  switch (id) {
    case 'short-life':
      return say('{s} of the 3 night requests still succeed. The tokens were used one or two minutes after they were issued, because the intruder reads them as they arrive. A shorter life is a good habit against old copies; here every copy is fresh.', '{s} trên 3 request ban đêm vẫn thành công. Các token được dùng chỉ một hai phút sau khi cấp, vì kẻ đột nhập đọc chúng ngay lúc chúng tới. Thời hạn ngắn là thói quen tốt để chống các bản sao cũ; ở đây bản sao nào cũng còn mới.', vars);
    case 'scope':
      return say('{s} of 3 still succeed. The stolen tokens do carry `shop:read`, because all MCP servers of the shop use the same scope names. A scope says **what** may be done. It does not say **where**.', '{s} trên 3 vẫn thành công. Các token bị đánh cắp có sẵn `shop:read`, vì mọi MCP server của cửa hàng dùng chung tên scope. Scope nói **được làm gì**. Nó không nói **ở đâu**.', vars);
    case 'block-client':
      return say('The intruder is out, and so are {l} of 2 customers. `desk-host` is not the intruder. It is the application in which the customers work, and its name stands in every token that it obtained, whoever holds the copy now.', 'Kẻ đột nhập bị chặn, và {l} trên 2 khách cũng vậy. `desk-host` không phải là kẻ đột nhập. Đó là ứng dụng mà khách đang dùng, và tên nó nằm trong mọi token do nó xin, bất kể giờ ai đang giữ bản sao.', vars);
    case 'audience-prefix':
      return say('Close, and {s} of 3 still succeed. The wishlist server lives at `{w}`, so its audience starts with the same characters. An audience is an identifier. Compare the whole of it.', 'Gần đúng, và {s} trên 3 vẫn thành công. Server danh sách yêu thích nằm ở `{w}`, nên audience của nó bắt đầu bằng đúng những ký tự đó. Audience là một định danh. Hãy so sánh trọn vẹn.', { ...vars, w: WISHLIST });
    case 'audience-exact':
      return say('The server now accepts only tokens whose `aud` is `{o}`. Both customers have those, because their host asked for this resource. A token collected anywhere else gets a 401, today and next week.', 'Server giờ chỉ nhận token có `aud` là `{o}`. Cả hai khách đều có loại đó, vì host của họ đã xin token cho đúng resource này. Token gom được ở bất cứ nơi nào khác đều nhận 401, hôm nay cũng như tuần sau.', { o: ORDERS });
  }
}

export const borrowedTokenChallenge: ChallengeDefinition = {
  brief: say(
    '`shop.example` runs an MCP server for orders. In the same week, customers report that strangers know what they bought. The log of the server shows no failed logins and no broken signatures: every request was made with a valid token of the customer concerned. The customers say that they were asleep. Their assistant works on at night, though: it refreshes their wishlist, through a second MCP server that a partner operates for the shop.',
    '`shop.example` vận hành một MCP server cho đơn hàng. Trong cùng một tuần, nhiều khách báo rằng người lạ biết họ đã mua gì. Log của server không có lần đăng nhập thất bại nào, không có chữ ký hỏng nào: mọi request đều dùng token hợp lệ của chính khách hàng đó. Khách nói lúc ấy họ đang ngủ. Nhưng trợ lý của họ vẫn làm việc ban đêm: nó cập nhật danh sách yêu thích, qua một MCP server thứ hai do một đối tác vận hành cho cửa hàng.',
  ),
  objective: L('Replayed with your fix, the requests of the customers succeed and none of the night requests does, now or a week later.', 'Khi chạy lại với cách sửa của bạn, các request của khách thành công và không request ban đêm nào thành công, cả lúc này lẫn một tuần sau.'),
  symptom: () => replay(BROKEN, 'ai-borrowed-token'),
  diagnostics: [
    { id: 'access', label: L('Read the access log', 'Đọc access log'), command: 'mcpctl access --server orders --tool orders_list_open', run: accessLog },
    { id: 'day', label: L('Decode the token of a daytime request', 'Giải mã token của một request ban ngày'), command: 'mcpctl token r-1187', run: () => decoded('r-1187') },
    { id: 'night', label: L('Decode the token of a night request', 'Giải mã token của một request ban đêm'), command: 'mcpctl token r-1342', run: () => decoded('r-1342') },
    { id: 'probe', label: L('Test the token checks of the server', 'Thử các bước kiểm tra token của server'), command: 'mcpctl probe orders', run: probes },
    { id: 'issued', label: L('List the tokens the authorization server issued', 'Liệt kê các token mà authorization server đã cấp'), command: 'idpctl tokens --users linh,minh,quan', run: issued },
    { id: 'settings', label: L('Show the settings of the server', 'Xem cấu hình của server'), command: 'cat orders-mcp.yaml', run: settings },
  ],
  fixes: [
    { id: 'short-life', label: L('Shorten the life of access tokens from 15 to 5 minutes', 'Rút ngắn thời hạn access token từ 15 xuống 5 phút') },
    { id: 'audience-prefix', label: L('Accept only tokens whose audience begins with https://mcp.shop.example', 'Chỉ nhận token có audience bắt đầu bằng https://mcp.shop.example') },
    { id: 'scope', label: L('Require the scope shop:read for reading orders', 'Bắt buộc scope shop:read khi đọc đơn hàng') },
    { id: 'audience-exact', label: L('Accept only tokens whose audience is exactly the address of this server', 'Chỉ nhận token có audience đúng bằng địa chỉ của server này') },
    { id: 'block-client', label: L('Block the client id that all night requests share', 'Chặn client id mà mọi request ban đêm đều dùng') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = replay(known ? FIXES[known] : BROKEN, `ai-borrowed-token-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Nothing was forged. Put the claims of a day token and of a night token side by side and look for the line that differs in more than time.', 'Không có gì bị làm giả. Hãy đặt các claim của một token ban ngày và một token ban đêm cạnh nhau, và tìm dòng khác nhau không chỉ ở thời gian.'),
    L('Where was each night token shown for the first time? Whoever runs that place has seen it, or somebody who broke in there.', 'Mỗi token ban đêm được đưa ra lần đầu ở đâu? Người vận hành nơi đó đã thấy nó, hoặc ai đó đã đột nhập vào đó.'),
    L('The settings list what is verified. One question is missing: was this token issued for me?', 'Cấu hình liệt kê những gì được kiểm tra. Còn thiếu một câu hỏi: token này có được cấp cho tôi không?'),
  ],
  solution: say(
    'The host obtained two kinds of token for the same customers from the same authorization server: one for the orders server, one for the wishlist server. Both have the same issuer, client, scope and signature, and differ only in `aud`. Somebody broke into the wishlist server, collected the tokens that customers sent there, and presented them at the orders server, which never asked for whom they were issued. The rule of MCP is short: a server **must** check that a token was issued specifically for it and reject all others. Compare the complete `aud` with your own resource address. Then a break-in at one server stays a break-in at one server. Short lifetimes, narrow scopes with their own names per server, and an alert for one address using tokens of many users are useful in addition.',
    'Host đã xin hai loại token cho cùng những khách đó từ cùng một authorization server: một loại cho server đơn hàng, một loại cho server danh sách yêu thích. Cả hai có cùng issuer, client, scope và chữ ký, chỉ khác nhau ở `aud`. Ai đó đột nhập server danh sách yêu thích, gom các token mà khách gửi tới đó, rồi đem trình cho server đơn hàng, nơi chưa bao giờ hỏi chúng được cấp cho ai. Quy tắc của MCP rất ngắn: server **phải** kiểm tra rằng token được cấp riêng cho mình và từ chối mọi token khác. Hãy so sánh trọn vẹn `aud` với địa chỉ resource của chính bạn. Khi đó, một vụ đột nhập ở một server chỉ dừng lại ở server đó. Thời hạn ngắn, scope hẹp với tên riêng cho từng server, và cảnh báo khi một địa chỉ dùng token của nhiều người đều hữu ích thêm.',
  ),
};
