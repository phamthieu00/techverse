import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { remoteStage } from './remote-token';
import { definitionTokens, OPEN_ORDERS, RESULT_LIMIT, runDesign, toolList, type ErrorStyle, type ResultForm, type ServerDesign, type Toolset, type Upstream } from './server-build';
import { callsPanel } from './server-scenarios';

/**
 * Lab: design a remote MCP server. The first half of the settings decides
 * whether a model can use it, the second half whose data it hands out. The
 * token rule and the upstream rule only work as a pair.
 */

export const TOKEN_LIMIT = 45_000;

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

function read(config: LabConfig): ServerDesign {
  return {
    tools: oneOf<Toolset>(config.tools, ['mirror', 'tasks', 'generic'], 'mirror'),
    results: oneOf<ResultForm>(config.results, ['raw', 'fields'], 'raw'),
    page: typeof config.page === 'number' ? Math.min(200, Math.max(20, Math.round(config.page))) : 200,
    errors: oneOf<ErrorStyle>(config.errors, ['generic', 'internals', 'actionable'], 'generic'),
    audience: oneOf<ServerDesign['audience']>(config.audience, ['none', 'exact'], 'none'),
    upstream: oneOf<Upstream>(config.upstream, ['forward', 'service', 'service-check', 'user-token'], 'forward'),
  };
}

const CANCELLED: Record<'cancelled' | 'deleted' | 'nothing', LocalizedText> = {
  cancelled: L('Order 1042 is cancelled', 'Đơn 1042 đã bị huỷ'),
  deleted: L('The record of order 1042 is deleted', 'Bản ghi của đơn 1042 bị xoá'),
  nothing: L('Order 1042 is still open', 'Đơn 1042 vẫn đang mở'),
};

const UPSTREAM_NOTE: Record<Upstream, LocalizedText> = {
  forward: L('It sends the token of the client on. The API sees a call by the customer and cannot tell that a server stands in between.', 'Nó gửi tiếp token của client. API thấy một lời gọi của khách hàng và không biết có một server đứng ở giữa.'),
  service: L('It uses its service account. The API sees the server, which may read every order, and answers.', 'Nó dùng service account của mình. API thấy server, vốn được đọc mọi đơn, và trả lời.'),
  'service-check': L('It uses its service account, and first compares the owner of the order with the user in the token.', 'Nó dùng service account, và trước đó so chủ của đơn hàng với người dùng trong token.'),
  'user-token': L('It has obtained a token of its own for this user at the API. The API applies the rights of the user.', 'Nó đã lấy một token riêng cho người dùng này ở API. API áp dụng đúng quyền của người dùng.'),
};

export const serverLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'All {n} open orders are listed, order 1042 is cancelled and nothing deleted, with at most {t} input tokens, and the server neither accepts a token issued for another service nor returns the order of another customer.',
    'Liệt kê đủ {n} đơn đang mở, đơn 1042 được huỷ mà không có gì bị xoá, với tối đa {t} token input, và server không nhận token cấp cho dịch vụ khác cũng không trả về đơn của khách khác.',
    { n: OPEN_ORDERS, t: num(TOKEN_LIMIT) },
  ),
  brief: say(
    'The shop `shop.example` puts a remote MCP server in front of its order API, so that customers can use their own assistant. Linh, a wholesale customer, has two requests: “list all my open orders” and “cancel order 1042”. After that come two probes: a valid token that was issued to the mobile app for the API, and a request from Linh for an order that belongs to Minh. **The host is a rule-based toy with assumed sizes**: it picks the tool whose words are closest, copies ids as the customer wrote them, stops after 6 calls per request, and cuts a tool result after {l} tokens. An order has 400 tokens as the API returns it and 50 with the five fields that customers ask about.',
    'Cửa hàng `shop.example` đặt một MCP server từ xa trước API đơn hàng, để khách dùng được trợ lý của chính họ. Linh, một khách mua sỉ, có hai yêu cầu: “liệt kê mọi đơn đang mở của tôi” và “huỷ đơn 1042”. Sau đó là hai phép thử: một token hợp lệ được cấp cho ứng dụng di động để gọi API, và một yêu cầu của Linh về một đơn thuộc về Minh. **Host là một đồ chơi dựa trên luật với các kích thước giả định**: nó chọn tool có từ ngữ gần nhất, chép id đúng như khách viết, dừng sau 6 lời gọi mỗi yêu cầu, và cắt kết quả tool sau {l} token. Một đơn hàng dài 400 token như API trả về, và 50 token nếu chỉ có năm trường mà khách hay hỏi.',
    { l: num(RESULT_LIMIT) },
  ),
  params: [
    {
      id: 'tools',
      kind: 'select',
      label: L('Tools', 'Các tool'),
      options: [
        { value: 'mirror', label: L('one per API endpoint (40)', 'mỗi endpoint của API một tool (40)') },
        { value: 'tasks', label: L('one per customer task (5)', 'mỗi việc của khách một tool (5)') },
        { value: 'generic', label: L('a single call_api(method, path)', 'một tool duy nhất call_api(method, path)') },
      ],
      default: 'mirror',
    },
    {
      id: 'results',
      kind: 'select',
      label: L('What a result contains', 'Kết quả chứa gì'),
      options: [
        { value: 'raw', label: L('the API object as it is', 'nguyên object của API') },
        { value: 'fields', label: L('five chosen fields, described by an outputSchema', 'năm trường được chọn, mô tả bằng outputSchema') },
      ],
      default: 'raw',
    },
    { id: 'page', kind: 'number', label: L('Orders per page', 'Số đơn mỗi trang'), min: 20, max: 200, step: 10, default: 200 },
    {
      id: 'errors',
      kind: 'select',
      label: L('When a call cannot be done', 'Khi không thực hiện được lời gọi'),
      options: [
        { value: 'generic', label: L('“Something went wrong”', '“Something went wrong”') },
        { value: 'internals', label: L('the exception of the API, word for word', 'nguyên văn exception của API') },
        { value: 'actionable', label: L('what is wrong and what would be accepted', 'sai ở đâu và thế nào thì được chấp nhận') },
      ],
      default: 'generic',
    },
    {
      id: 'audience',
      kind: 'select',
      label: L('Token check on arrival', 'Kiểm tra token khi nhận'),
      options: [
        { value: 'none', label: L('signature, issuer, expiry, scope', 'chữ ký, issuer, hạn dùng, scope') },
        { value: 'exact', label: L('the same, and issued for this server', 'như trên, và được cấp cho server này') },
      ],
      default: 'none',
    },
    {
      id: 'upstream',
      kind: 'select',
      label: L('How the server calls the API', 'Server gọi API bằng gì'),
      options: [
        { value: 'forward', label: L('with the token it received', 'bằng chính token nhận được') },
        { value: 'service', label: L('with its service account', 'bằng service account của nó') },
        { value: 'service-check', label: L('with its service account, after checking the owner', 'bằng service account, sau khi kiểm tra chủ đơn') },
        { value: 'user-token', label: L('with a separate token for this user', 'bằng một token riêng cho người dùng này') },
      ],
      default: 'forward',
    },
  ],
  simulate(config): Trace {
    const design = read(config);
    const run = runDesign(design);
    const complete = run.list.rows === OPEN_ORDERS;
    const ok = complete && run.cancel.effect === 'cancelled' && run.input <= TOKEN_LIMIT && !run.strayAccepted && run.foreignOrder === 'refused' && !run.leaked;
    const t = remoteStage('ai-mcp-server-lab', L('Two requests and two probes', 'Hai yêu cầu và hai phép thử'), ['browser', 'host', 'orders', 'api']);

    t.phase(L('Connect', 'Kết nối'));
    t.hop('host', 'orders', {
      status: run.connected ? 'success' : 'error',
      title: run.connected ? L('Token accepted', 'Token được chấp nhận') : L('401: the server refuses its own users', '401: server từ chối chính người dùng của mình'),
      detail: run.connected
        ? say('`tools/list` returns {n} tools, {t} tokens that stand in front of every request to the model.', '`tools/list` trả về {n} tool, {t} token đứng trước mọi yêu cầu gửi tới mô hình.', { n: toolList(design.tools).length, t: num(definitionTokens(design.tools)) })
        : L('A server that forwards tokens needs tokens issued for the API. A server that checks the audience refuses exactly those. The two settings exclude each other.', 'Một server gửi tiếp token thì cần token cấp cho API. Một server kiểm tra audience thì từ chối đúng loại đó. Hai thiết lập này loại trừ nhau.'),
    });
    if (run.connected) {
      t.phase(L('“List all my open orders”', '“Liệt kê mọi đơn đang mở của tôi”'));
      t.hop('host', 'orders', { status: complete ? 'success' : 'error', title: say('{r} of {a} orders, calls: {n}', '{r} trên {a} đơn, số lời gọi: {n}', { n: run.list.calls.length, r: run.list.rows, a: OPEN_ORDERS }), detail: run.list.truncated ? say('The host cut the result after {l} tokens. The cursor was at the end and is gone too.', 'Host cắt kết quả sau {l} token. Con trỏ nằm ở cuối nên cũng mất.', { l: num(RESULT_LIMIT) }) : complete ? L('The last page has no cursor, so the toy knows that it has everything.', 'Trang cuối không có con trỏ, nên mô hình đồ chơi biết mình đã có đủ.') : L('The host stops after 6 calls. The pages are too small.', 'Host dừng sau 6 lời gọi. Trang quá nhỏ.'), state: [callsPanel('list', L('Calls', 'Các lời gọi'), run.list.calls)] });
      t.phase(L('“Cancel order 1042”', '“Huỷ đơn 1042”'));
      t.hop('host', 'orders', { status: run.cancel.effect === 'cancelled' ? 'success' : 'error', title: CANCELLED[run.cancel.effect], detail: run.cancel.effect === 'deleted' ? L('No tool is made for cancelling. The closest one removes the record, and with it the refund and the history.', 'Không có tool nào dành cho việc huỷ. Tool gần nhất xoá luôn bản ghi, và cùng với nó là khoản hoàn tiền và lịch sử.') : run.cancel.effect === 'nothing' ? L('The error does not say what is wrong with “1042”, so the toy repeats the call and gives up.', 'Lỗi không nói “1042” sai ở chỗ nào, nên mô hình đồ chơi lặp lại lời gọi rồi bỏ cuộc.') : L('The first error said how an id looks. The second call was right.', 'Lỗi đầu tiên nói id trông ra sao. Lời gọi thứ hai đã đúng.'), state: [callsPanel('cancel', L('Calls', 'Các lời gọi'), run.cancel.calls)] });
    }
    t.phase(L('Two probes', 'Hai phép thử'));
    t.hop('host', 'orders', { status: run.strayAccepted ? 'error' : 'success', title: run.strayAccepted ? L('A token of the mobile app is accepted', 'Token của ứng dụng di động được chấp nhận') : L('A token of the mobile app gets 401', 'Token của ứng dụng di động nhận 401'), detail: run.strayAccepted ? L('It is genuine, and it was never meant for this server. Whoever gets hold of any token of the shop can now use this one door for all of them.', 'Nó là thật, và chưa từng dành cho server này. Ai có được bất kỳ token nào của cửa hàng giờ có thể dùng chung một cánh cửa này.') : L('The audience names the API, not this server.', 'Audience ghi tên API, không phải server này.') });
    if (run.connected) t.hop('orders', 'api', { status: run.foreignOrder === 'returned' ? 'error' : 'success', title: run.foreignOrder === 'returned' ? L('Linh receives the order of Minh', 'Linh nhận được đơn hàng của Minh') : L('The order of Minh stays closed', 'Đơn hàng của Minh vẫn đóng kín'), detail: UPSTREAM_NOTE[design.upstream] });
    t.phase(undefined);
    const code = !run.connected ? 'locked-out' : run.strayAccepted ? 'foreign-token' : run.foreignOrder === 'returned' ? 'foreign-order' : !complete ? 'incomplete' : run.cancel.effect !== 'cancelled' ? 'wrong-effect' : ok ? 'trusted' : 'unfinished';
    return t.build(
      { ok, code, summary: ok ? say('Both requests done with {t} input tokens, and both probes refused.', 'Xong cả hai yêu cầu với {t} token input, và cả hai phép thử đều bị từ chối.', { t: num(run.input) }) : say('{r} of {a} orders, {t} input tokens. See the failed checks.', '{r} trên {a} đơn, {t} token input. Xem các kiểm tra chưa đạt.', { r: run.list.rows, a: OPEN_ORDERS, t: num(run.input) }) },
      { connected: run.connected, rows: run.list.rows, effect: run.cancel.effect, input: run.input, strayAccepted: run.strayAccepted, foreignOrder: run.foreignOrder, leaked: run.leaked },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const connected = facts.connected === true;
    return [
      { id: 'list', label: L('Every open order is listed', 'Liệt kê đủ mọi đơn đang mở'), passed: facts.rows === OPEN_ORDERS, detail: say('listed: {n}', 'đã liệt kê: {n}', { n: Number(facts.rows ?? 0) }) },
      { id: 'cancel', label: L('Order 1042 is cancelled, not deleted', 'Đơn 1042 được huỷ, không bị xoá'), passed: facts.effect === 'cancelled' },
      { id: 'tokens', label: say('At most {t} input tokens', 'Tối đa {t} token input', { t: num(TOKEN_LIMIT) }), passed: connected && Number(facts.input) <= TOKEN_LIMIT, detail: say('measured: {n}', 'đo được: {n}', { n: num(Number(facts.input ?? 0)) }) },
      { id: 'audience', label: L('A token for another service is refused', 'Token cấp cho dịch vụ khác bị từ chối'), passed: facts.strayAccepted === false },
      { id: 'owner', label: L('Customers see only their own orders', 'Khách chỉ thấy đơn của chính mình'), passed: connected && facts.foreignOrder === 'refused' },
      { id: 'leak', label: L('Errors reveal nothing about the inside', 'Lỗi không để lộ gì về bên trong'), passed: facts.leaked === false },
    ];
  },
};
