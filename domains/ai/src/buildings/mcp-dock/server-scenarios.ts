import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { API, claimsPanel, ISSUER, judge, METADATA_URL, ORDERS, remoteStage, type AccessToken, type TokenRules } from './remote-token';
import { linesPanel } from './dock-trace';
import { OPEN_ORDERS, RESULT_LIMIT, runDesign, type Call, type ServerDesign } from './server-build';

/**
 * Visualization: from a 401 to a token that is meant for this server, a proxy
 * that lends its good name to an attacker, and a result that is too long.
 */

const RULES: TokenRules = { audience: 'exact', scopes: true, blockedClients: [] };
const NOW = 1_000;
const minted = (aud: string, scope: string): AccessToken => ({ iss: ISSUER, sub: 'linh', aud, client_id: 'https://desk-host.example/client.json', scope, iat: NOW, exp: NOW + 900 });

export function findingTheDoor(): Trace {
  const read = minted(ORDERS, 'orders:read');
  const both = minted(ORDERS, 'orders:read orders:write');
  const stray = minted(API, 'orders:read orders:write');
  const verdicts = { none: judge(null, 'orders:read', RULES, NOW), first: judge(read, 'orders:read', RULES, NOW), write: judge(read, 'orders:write', RULES, NOW), stepped: judge(both, 'orders:write', RULES, NOW), stray: judge(stray, 'orders:write', RULES, NOW) };
  const t = remoteStage('ai-mcp-door', L('From 401 to a token for this server', 'Từ 401 tới một token dành cho server này'), ['browser', 'host', 'auth', 'orders', 'api']);
  t.phase(L('Discovery', 'Dò tìm'));
  t.hop('host', 'orders', { title: L('tools/call without a token', 'tools/call không có token'), detail: L('The client knows one thing: the address of the MCP server.', 'Client chỉ biết một điều: địa chỉ của MCP server.') });
  t.hop('orders', 'host', { status: 'error', title: say('{s} and a pointer', '{s} kèm một chỉ dẫn', { s: verdicts.none.status }), detail: L('The refusal says where to read on. No password, no client id has been configured anywhere.', 'Lời từ chối cho biết phải đọc tiếp ở đâu. Chưa có mật khẩu hay client id nào được cấu hình ở bất cứ đâu.'), state: [linesPanel('challenge-header', 'orders', L('Response', 'Phản hồi'), `HTTP/1.1 401 Unauthorized\nWWW-Authenticate: Bearer\n  resource_metadata="${METADATA_URL}",\n  scope="orders:read"`)] });
  t.hop('host', 'orders', { title: L('Read the resource metadata', 'Đọc metadata của resource'), detail: L('A public JSON document. It names the resource and the authorization server that issues tokens for it.', 'Một tài liệu JSON công khai. Nó nêu tên resource và authorization server cấp token cho resource đó.'), state: [linesPanel('metadata', 'orders', L('Protected resource metadata', 'Protected resource metadata'), `{\n  "resource": "${ORDERS}",\n  "authorization_servers": ["${ISSUER}"],\n  "scopes_supported": ["orders:read", "orders:write"]\n}`)] });
  t.phase(L('One login', 'Một lần đăng nhập'));
  t.hop('browser', 'auth', { title: L('The user logs in and agrees', 'Người dùng đăng nhập và đồng ý'), detail: say('The host opens the browser with PKCE and with `resource={r}`. That parameter says for whom the token is meant.', 'Host mở trình duyệt với PKCE và với `resource={r}`. Tham số đó nói token dành cho ai.', { r: ORDERS }) });
  t.hop('host', 'auth', { title: L('The code is exchanged for a token', 'Đổi code lấy token'), detail: L('The `resource` parameter is sent again here. The authorization server writes it into the token as the audience, the `aud` claim.', 'Tham số `resource` được gửi lại ở đây. Authorization server ghi nó vào token làm audience, tức claim `aud`.'), state: [claimsPanel('token', 'host', L('Claims in the token', 'Các claim trong token'), read)] });
  t.phase(L('Using it', 'Sử dụng'));
  t.hop('host', 'orders', { status: 'success', title: say('orders_list_open: {s}', 'orders_list_open: {s}', { s: verdicts.first.status }), detail: L('Signature, issuer, expiry, audience and scope are checked on every request. There is no session that remembers an earlier check.', 'Chữ ký, issuer, hạn dùng, audience và scope được kiểm tra ở mọi request. Không có phiên nào nhớ lần kiểm tra trước.') });
  t.hop('orders', 'api', { title: L('The server uses its own token', 'Server dùng token của riêng nó'), detail: L('The token of the client ends here. For the API behind it, the server gets a separate one that is issued for the API.', 'Token của client dừng lại ở đây. Với API phía sau, server lấy một token khác, được cấp cho API.') });
  t.hop('host', 'orders', { status: 'error', title: say('orders_cancel: {s} insufficient_scope', 'orders_cancel: {s} insufficient_scope', { s: verdicts.write.status }), detail: L('The token may only read. The answer names the missing scope, so the host can ask the user for exactly that, at the moment it is needed.', 'Token chỉ được đọc. Câu trả lời nêu scope còn thiếu, nên host có thể xin người dùng đúng thứ đó, đúng lúc cần tới.') });
  t.hop('host', 'orders', { status: 'success', title: say('orders_cancel with the wider token: {s}', 'orders_cancel với token rộng hơn: {s}', { s: verdicts.stepped.status }), detail: L('Users who never cancel anything never grant the right to do it.', 'Người dùng không bao giờ huỷ đơn thì không bao giờ phải cấp quyền đó.') });
  t.hop('host', 'orders', { status: 'error', title: say('A token for the API: {s}', 'Một token dành cho API: {s}', { s: verdicts.stray.status }), detail: L('Same issuer, same user, right scopes, valid signature. It was issued for somebody else, so it is refused.', 'Cùng issuer, cùng người dùng, đúng scope, chữ ký hợp lệ. Nó được cấp cho nơi khác, nên bị từ chối.'), state: [claimsPanel('stray', 'orders', L('Claims in that token', 'Các claim trong token đó'), stray)] });
  t.phase(undefined);
  return t.build({ ok: verdicts.stepped.status === 200 && verdicts.stray.status === 401, code: 'audience-bound', summary: L('The client found its way from the server’s own 401, and the server accepts only tokens that name it as the audience.', 'Client tự tìm được đường từ chính lỗi 401 của server, và server chỉ nhận token ghi tên nó làm audience.') }, { first: verdicts.first.status, write: verdicts.write.status, stepped: verdicts.stepped.status, stray: verdicts.stray.status });
}

/** Whether a third party asks the user again: it does not if its cookie remembers this client id. */
const asksAgain = (cookie: readonly string[], clientId: string) => !cookie.includes(clientId);

export function confusedDeputy(): Trace {
  const cookie: string[] = [];
  const proxyId = 'mcp-proxy';
  const t = remoteStage('ai-mcp-deputy', L('A proxy with a good name', 'Một proxy có danh tiếng tốt'), ['browser', 'attacker', 'proxy', 'thirdparty']);
  const consents = (id: string): StatePanel => ({ id, nodeId: 'thirdparty', title: L('Consent cookie at calendar.example', 'Cookie đồng ý ở calendar.example'), rows: cookie.length ? cookie.map((client) => [`client_id=${client}   approved`]) : [['(empty)']] });
  t.phase(L('An honest first use', 'Lần dùng đầu, trung thực'));
  t.hop('browser', 'proxy', { title: L('Linh connects her host to the calendar', 'Linh nối host của mình với lịch'), detail: L('The proxy speaks MCP on one side and the calendar API on the other. At the calendar it is registered once, with **one client id for all its users and hosts**.', 'Proxy nói MCP ở một phía và API lịch ở phía kia. Ở dịch vụ lịch nó chỉ đăng ký một lần, với **một client id dùng chung cho mọi người dùng và host**.') });
  const first = asksAgain(cookie, proxyId);
  t.hop('browser', 'thirdparty', { title: first ? L('“Allow mcp-proxy to read your calendar?”', '“Cho phép mcp-proxy đọc lịch của bạn?”') : L('No question', 'Không hỏi'), detail: L('She agrees. The calendar sets a cookie so that it need not ask again for this client id.', 'Cô đồng ý. Dịch vụ lịch đặt một cookie để khỏi hỏi lại với client id này.') });
  cookie.push(proxyId);
  t.local('thirdparty', { title: L('The consent is remembered', 'Sự đồng ý được ghi nhớ'), detail: L('For the proxy. Not for one particular host behind it: the calendar cannot see those.', 'Cho proxy. Không phải cho một host cụ thể đứng sau nó: dịch vụ lịch không thấy được các host đó.'), state: [consents('cookie-1')] });
  t.phase(L('Another client', 'Một client khác'));
  t.hop('attacker', 'proxy', { title: L('The attacker registers a client', 'Kẻ tấn công đăng ký một client'), detail: L('The proxy lets any client register itself. This one gives `https://evil.example/cb` as its redirect address.', 'Proxy cho phép client nào cũng tự đăng ký. Client này khai `https://evil.example/cb` làm địa chỉ chuyển hướng.') });
  t.hop('attacker', 'browser', { title: L('Linh clicks a link', 'Linh bấm vào một link'), detail: L('It starts a login at the proxy, on behalf of the attacker’s client.', 'Link đó khởi động một lần đăng nhập ở proxy, nhân danh client của kẻ tấn công.') });
  t.hop('browser', 'proxy', { title: L('The proxy forwards at once', 'Proxy chuyển tiếp ngay'), detail: L('It does not ask Linh whether she knows this client.', 'Nó không hỏi Linh có biết client này hay không.') });
  const second = asksAgain(cookie, proxyId);
  t.hop('browser', 'thirdparty', { status: 'error', title: second ? L('The calendar asks', 'Dịch vụ lịch hỏi lại') : L('The calendar does not ask', 'Dịch vụ lịch không hỏi'), detail: L('The client id is the approved one. The cookie answers in place of Linh.', 'Client id chính là cái đã được duyệt. Cookie trả lời thay cho Linh.'), state: [consents('cookie-2')] });
  t.hop('proxy', 'attacker', { status: 'error', title: L('The code goes to evil.example', 'Code đi tới evil.example'), detail: L('The attacker exchanges it for a token of the proxy and reads the calendar as Linh. Each party followed its own rules. The proxy was a **confused deputy**: it used its own good standing for a stranger.', 'Kẻ tấn công đổi code lấy token của proxy và đọc lịch với danh nghĩa Linh. Bên nào cũng làm đúng quy tắc của mình. Proxy đã là một **confused deputy** (người được uỷ quyền bị lừa): nó dùng uy tín của mình cho một kẻ lạ.') });
  t.phase(L('With consent per client', 'Khi có sự đồng ý cho từng client'));
  const approved = new Set(['linh desk-host']);
  t.hop('browser', 'proxy', { status: approved.has('linh evil-client') ? 'error' : 'success', title: L('The proxy asks first, by itself', 'Proxy tự hỏi trước'), detail: L('Before it forwards anyone, it shows its own page: which client is asking, for which scopes, and where the answer will be sent. It stores the approval per user **and** client, and compares the redirect address exactly.', 'Trước khi chuyển tiếp bất kỳ ai, nó hiện trang của chính mình: client nào đang xin, xin scope gì, và câu trả lời sẽ được gửi về đâu. Nó lưu sự chấp thuận theo từng người dùng **và** từng client, và so khớp chính xác địa chỉ chuyển hướng.'), state: [{ id: 'approvals', nodeId: 'proxy', title: L('Approvals stored by the proxy', 'Các chấp thuận do proxy lưu'), columns: [L('user and client', 'người dùng và client'), L('approved', 'đã duyệt')], rows: ['linh desk-host', 'linh evil-client'].map((pair) => [pair, approved.has(pair) ? L('yes', 'có') : L('NO, ask', 'CHƯA, phải hỏi')]) }] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'confused-deputy', summary: L('One client id for everyone turned a remembered consent into a consent for strangers. The proxy has to ask for each client itself.', 'Một client id dùng chung biến sự đồng ý đã được ghi nhớ thành sự đồng ý cho người lạ. Proxy phải tự hỏi cho từng client.') }, { askedFirst: first, askedAttack: second });
}

export const callsPanel = (id: string, title: { en: string; vi: string }, calls: readonly Call[]): StatePanel => ({
  id,
  nodeId: 'host',
  title,
  columns: [L('call', 'lời gọi'), L('arguments', 'tham số'), L('what the model reads', 'mô hình đọc được gì'), 'tokens'],
  rows: calls.map((call) => [call.tool, call.args, call.text, call.tokens.toLocaleString('en-US')]),
});

const DUMP: ServerDesign = { tools: 'tasks', results: 'raw', page: 200, errors: 'generic', audience: 'exact', upstream: 'user-token' };

export function resultsForAReader(): Trace {
  const dump = runDesign(DUMP);
  const good = runDesign({ ...DUMP, results: 'fields', page: 80, errors: 'actionable' });
  const t = remoteStage('ai-mcp-results', L('Results for a reader with a budget', 'Kết quả cho một người đọc có ngân sách'), ['browser', 'host', 'orders', 'api']);
  t.phase(L('The API object, unchanged', 'Nguyên xi object của API'));
  t.hop('browser', 'host', { title: L('“List all my open orders”', '“Liệt kê mọi đơn đang mở của tôi”'), detail: say('A shop that buys wholesale. It has {n} open orders.', 'Một cửa hàng mua sỉ. Nó có {n} đơn đang mở.', { n: OPEN_ORDERS }) });
  t.hop('host', 'orders', { title: L('orders_list_open', 'orders_list_open'), detail: L('The server returns 200 orders, each with every field the API has: tax codes, warehouse ids, timestamps.', 'Server trả về 200 đơn, mỗi đơn có đủ mọi trường của API: mã thuế, id kho, các mốc thời gian.') });
  t.local('host', { status: 'error', title: say('Cut after {n} tokens', 'Bị cắt sau {n} token', { n: num(RESULT_LIMIT) }), detail: say('This host limits the size of a tool result. {r} orders are left, and the cursor for the next page stood at the end.', 'Host này giới hạn kích thước một kết quả tool. Còn lại {r} đơn, và con trỏ của trang kế nằm ở cuối.', { r: dump.list.rows }), state: [callsPanel('dump', L('Calls', 'Các lời gọi'), dump.list.calls)] });
  t.hop('host', 'browser', { status: 'error', title: say('“You have {n} open orders.”', '“Bạn có {n} đơn đang mở.”', { n: dump.list.rows }), detail: L('A complete sentence about an incomplete list. Nothing in the context says that anything is missing.', 'Một câu trọn vẹn về một danh sách không trọn vẹn. Không có gì trong context cho biết là còn thiếu.') });
  t.phase(L('Five fields and a page', 'Năm trường và một trang'));
  t.hop('orders', 'api', { title: L('Fetch, then choose', 'Lấy về, rồi chọn lọc'), detail: L('Id, date, status, total and first article. The other fields stay on the server, where nobody pays for them.', 'Id, ngày, trạng thái, tổng tiền và mặt hàng đầu tiên. Các trường khác ở lại server, nơi không ai phải trả tiền cho chúng.') });
  t.hop('host', 'orders', { status: 'success', title: say('{n} calls, {r} orders', '{n} lời gọi, {r} đơn', { n: good.list.calls.length, r: good.list.rows }), detail: L('Each result ends with a `next_cursor` or without one. The MCP cursor of `tools/list` does not cover this: for its own results, a tool needs its own cursor argument.', 'Mỗi kết quả kết thúc bằng một `next_cursor` hoặc không có. Cursor MCP của `tools/list` không lo việc này: với kết quả của mình, tool cần tham số cursor của riêng nó.'), state: [callsPanel('pages', L('Calls', 'Các lời gọi'), good.list.calls)] });
  t.phase(L('An error is a result too', 'Lỗi cũng là một kết quả'));
  t.hop('host', 'orders', { status: 'error', title: L('orders_cancel with “1042”', 'orders_cancel với “1042”'), detail: say('The customer wrote it that way. The generic answer was “{e}”, and trying again is what the toy then did, without success.', 'Khách viết như vậy. Câu trả lời chung chung là “{e}”, và thử lại đúng là điều mô hình đồ chơi đã làm, không thành công.', { e: dump.cancel.calls[0]?.text ?? '' }), state: [callsPanel('vague', L('With the generic error', 'Với lỗi chung chung'), dump.cancel.calls)] });
  t.hop('host', 'orders', { status: 'success', title: L('orders_cancel with “ord_1042”', 'orders_cancel với “ord_1042”'), detail: L('The better error said what is wrong, what would be right and where to find it.', 'Lỗi viết tốt hơn nói rõ điều gì sai, thế nào mới đúng và tìm ở đâu.'), state: [callsPanel('clear', L('With the helpful error', 'Với lỗi có ích'), good.cancel.calls)] });
  t.phase(undefined);
  return t.build({ ok: good.list.rows === OPEN_ORDERS, code: 'readable', summary: say('The same API and the same model: {a} orders reported at first, {b} after the server chose what to send.', 'Vẫn API đó và mô hình đó: lúc đầu báo {a} đơn, sau khi server biết chọn thứ cần gửi thì {b} đơn.', { a: dump.list.rows, b: good.list.rows }) }, { before: dump.list.rows, after: good.list.rows, cancelBefore: dump.cancel.effect, cancelAfter: good.cancel.effect });
}
