import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { API, CALLBACK, CHALLENGE, CLIENT_ID, hostileCallback, httpPacket, ISSUER, oauthStage, redeemCode, redirectAllowed, stepUpGap, VERIFIER, type LoginContext, type RedirectRule, type StepUpRule } from './oauth';

/**
 * Three runs of the same deployment: a login with the authorization code flow
 * and PKCE, a crafted login link against a server that matches redirect URIs
 * by prefix, and a refund that asks for a fresher, stronger login.
 */

export function codeFlow(): Trace {
  const t = traceBuilder({ id: 'security-oidc-login', title: L('Authorization code flow with PKCE', 'Luồng authorization code với PKCE'), ...oauthStage(['browser', 'client', 'idp', 'api']) });
  t.phase(L('Front channel: through the browser', 'Kênh trước: đi qua trình duyệt'));
  t.hop('browser', 'client', { title: same('GET /login'), detail: L('Linh presses Sign in. The app never sees her password; it only starts a transaction.', 'Linh bấm Đăng nhập. Ứng dụng không bao giờ thấy mật khẩu của cô; nó chỉ mở một giao dịch đăng nhập.') });
  t.local('client', {
    title: L('Create three one-time values', 'Tạo ba giá trị dùng một lần'),
    detail: L(
      '`code_verifier` stays with the client. Its SHA-256 hash, the `code_challenge`, travels in the URL. `state` ties the callback to this browser and `nonce` ties the ID token to this login.',
      '`code_verifier` ở lại client. Mã băm SHA-256 của nó, `code_challenge`, đi trong URL. `state` gắn callback với trình duyệt này, còn `nonce` gắn ID token với lần đăng nhập này.',
    ),
    state: [facts('txn', 'client', L('Login transaction', 'Giao dịch đăng nhập'), [['code_verifier', VERIFIER, true], ['code_challenge', CHALLENGE, true], ['state', 'af0ifjsldkj', true], ['nonce', 'n-0S6_WzA2Mj', true]])],
  });
  t.hop('client', 'browser', { title: L('302 to the authorization endpoint', '302 tới authorization endpoint'), detail: L('Everything in this URL can be read by the browser, its extensions and its history, so it holds no secret.', 'Mọi thứ trong URL này đều đọc được từ trình duyệt, extension và lịch sử duyệt web, nên nó không chứa bí mật nào.') });
  t.hop('browser', 'idp', {
    title: same('GET /authorize'),
    detail: L('The server compares `redirect_uri` with the registered value, character by character, before it shows anything.', 'Server so `redirect_uri` với giá trị đã đăng ký, từng ký tự một, trước khi hiển thị bất cứ thứ gì.'),
    packet: httpPacket('authorize', 'GET /authorize', [['response_type', 'code'], ['client_id', CLIENT_ID], ['redirect_uri', CALLBACK], ['scope', 'openid orders:read'], ['state', 'af0ifjsldkj'], ['nonce', 'n-0S6_WzA2Mj'], ['code_challenge', CHALLENGE], ['code_challenge_method', 'S256']]),
  });
  t.local('idp', { title: L('Linh signs in with a passkey', 'Linh đăng nhập bằng passkey'), detail: L("The passkey's signature covers the origin the browser is really on, so a copy of this page on another domain gets nothing it can use.", 'Chữ ký của passkey bao gồm origin mà trình duyệt đang thật sự truy cập, nên một bản sao của trang này trên tên miền khác không lấy được gì dùng được.'), duration: 4000 });
  t.hop('idp', 'browser', { title: L('302 back with a code', '302 quay về kèm code'), detail: L('The code is a claim ticket: short-lived, single use, and bound to the client, the redirect URI and the `code_challenge`.', 'Code là một tấm phiếu nhận đồ: sống ngắn, dùng một lần, và gắn với client, redirect URI cùng `code_challenge`.'), packet: httpPacket('callback', '302 Found', [['Location', `${CALLBACK}?code=SplxlOBeZQQYbYS6WxSbIA&state=af0ifjsldkj&iss=${encodeURIComponent(ISSUER)}`]]) });
  t.hop('browser', 'client', { title: same('GET /callback?code=…&state=…'), detail: L('The app compares `state` with the stored value and `iss` with the server it started from, then uses the code.', 'Ứng dụng so `state` với giá trị đã lưu và `iss` với server mà nó đã bắt đầu, rồi mới dùng code.') });
  t.phase(L('Back channel: server to server', 'Kênh sau: server gọi server'));
  const result = redeemCode('S256', VERIFIER);
  t.hop('client', 'idp', { title: same('POST /token'), detail: L('Now the verifier is revealed, over a connection nobody else can read. The server hashes it and compares.', 'Giờ verifier mới lộ diện, trên một kết nối mà không ai khác đọc được. Server băm nó rồi so sánh.'), packet: httpPacket('token', 'POST /token', [['grant_type', 'authorization_code'], ['code', 'SplxlOBeZQQYbYS6WxSbIA'], ['redirect_uri', CALLBACK], ['client_id', CLIENT_ID], ['code_verifier', VERIFIER]]) });
  t.hop('idp', 'client', {
    title: L('200: two tokens with two jobs', '200: hai token với hai nhiệm vụ'),
    detail: L('The ID token tells the **client** who logged in. The access token lets the client call the **API**. Neither replaces the other.', 'ID token cho **client** biết ai vừa đăng nhập. Access token cho phép client gọi **API**. Không cái nào thay được cái nào.'),
    state: [
      { id: 'tokens', nodeId: 'client', title: L('What the client received', 'Client nhận được gì'), columns: [L('Token', 'Token'), 'aud', L('Read by', 'Bên đọc')], rows: [['id_token', CLIENT_ID, L('the client', 'client')], ['access_token', API, L('the API', 'API')], ['refresh_token', ISSUER, L('the authorization server', 'authorization server')]] },
    ],
  });
  t.hop('client', 'api', { status: 'success', title: same('GET /orders → 200'), detail: L('`Authorization: Bearer <access_token>`. The API checks signature, `iss`, `aud`, `exp` and scope, as in the token verifier lab.', '`Authorization: Bearer <access_token>`. API kiểm tra chữ ký, `iss`, `aud`, `exp` và scope, như trong bài lab bộ kiểm tra token.') });
  return t.build({ ok: result === 'tokens', code: 'logged-in', summary: L('The code crossed the browser, the tokens did not, and only the client that started the login could redeem the code.', 'Code đi qua trình duyệt, token thì không, và chỉ client đã bắt đầu lần đăng nhập mới đổi được code.') });
}

export function craftedLink(rule: RedirectRule): Trace {
  const t = traceBuilder({ id: `security-oauth-crafted-${rule}`, title: L('A crafted login link', 'Một đường link đăng nhập được dựng sẵn'), ...oauthStage(['browser', 'idp', 'attacker', 'api']) });
  const target = hostileCallback(rule);
  const requested = target ?? 'https://shop.example.evil.example/callback';
  t.phase(L('The lure', 'Mồi nhử'));
  t.local('attacker', { title: L('Prepare a verifier and a challenge', 'Chuẩn bị verifier và challenge'), detail: L('The attacker starts the login, so the attacker chooses the PKCE pair. PKCE binds the code to whoever started; here that is the wrong person.', 'Kẻ tấn công là bên bắt đầu lần đăng nhập, nên chính họ chọn cặp PKCE. PKCE gắn code với bên bắt đầu; ở đây đó là nhầm người.') });
  t.hop('attacker', 'browser', { title: L('A link to the real login page', 'Link tới trang đăng nhập thật'), detail: L('The host is genuine, the certificate is genuine, the `client_id` is genuine. Only one parameter is not.', 'Host là thật, chứng chỉ là thật, `client_id` là thật. Chỉ một tham số là không.') });
  t.hop('browser', 'idp', { title: same('GET /authorize'), detail: L('Linh is already signed in, so the server may not even show a page.', 'Linh đã đăng nhập sẵn, nên có khi server còn chẳng hiện trang nào.'), packet: httpPacket('crafted', 'GET /authorize', [['client_id', CLIENT_ID], ['redirect_uri', requested, L('Not the registered callback.', 'Không phải callback đã đăng ký.')], ['code_challenge', 'chosen-by-attacker'], ['code_challenge_method', 'S256']]) });
  t.phase(L('The decision', 'Quyết định'));
  t.local('idp', {
    status: target ? 'error' : 'success',
    title: L('Is this redirect URI allowed?', 'Redirect URI này có được phép không?'),
    detail: target
      ? L('The rule is "starts with `https://shop.example`". So does a host name that merely begins with those characters.', 'Luật là "bắt đầu bằng `https://shop.example`". Một host chỉ tình cờ mở đầu bằng các ký tự đó cũng thoả.')
      : L('The strings differ, so the server stops here. It shows an error on its own page and does **not** redirect.', 'Hai chuỗi khác nhau, nên server dừng tại đây. Nó báo lỗi trên trang của chính mình và **không** chuyển hướng.'),
    state: [facts('match', 'idp', L('Redirect URI check', 'Kiểm tra redirect URI'), [[L('registered', 'đã đăng ký'), CALLBACK], [L('requested', 'được yêu cầu'), requested], [L('rule', 'luật'), rule], [L('allowed', 'cho phép'), String(redirectAllowed(rule, requested)), true]])],
  });
  if (!target) {
    t.hop('idp', 'browser', { status: 'success', title: same('400 invalid redirect_uri'), detail: L('No code was issued. Redirecting with an error would itself make the server an open redirector.', 'Không có code nào được cấp. Chuyển hướng kèm lỗi cũng sẽ biến chính server thành một open redirector.') });
    return t.build({ ok: true, code: 'refused', summary: L('Exact matching stopped the attack before a code existed.', 'So khớp chính xác đã chặn đòn tấn công trước khi có code nào tồn tại.') });
  }
  t.hop('idp', 'browser', { status: 'error', title: L("302 to the attacker's host", '302 tới host của kẻ tấn công'), detail: L('A valid code for Linh is now in a URL on `evil.example`.', 'Một code hợp lệ của Linh giờ nằm trong URL trên `evil.example`.') });
  t.hop('browser', 'attacker', { status: 'error', title: same('GET /callback?code=…'), detail: L('Linh sees a blank page or a quick redirect back to the shop.', 'Linh thấy một trang trắng hoặc bị chuyển nhanh về lại shop.') });
  const redeemed = redeemCode('S256', VERIFIER);
  t.hop('attacker', 'idp', { status: 'error', title: same('POST /token → 200'), detail: L('The verifier matches the challenge, because the same person made both. `shop-web` is a public client, so nothing else is asked.', 'Verifier khớp với challenge, vì cùng một người tạo ra cả hai. `shop-web` là public client, nên không ai hỏi thêm gì.') });
  t.hop('attacker', 'api', { status: 'error', title: same('GET /orders → 200'), detail: L("The API sees a genuine access token of Linh's and has no reason to refuse it.", 'API thấy một access token thật của Linh và không có lý do gì để từ chối.') });
  return t.build({ ok: false, code: redeemed === 'tokens' ? 'account-taken' : 'refused', summary: L('PKCE was on and did its job, yet the account is lost. Only exact redirect URI matching closes this door.', 'PKCE đã bật và làm đúng việc của nó, vậy mà tài khoản vẫn mất. Chỉ so khớp redirect URI chính xác mới đóng được cánh cửa này.') });
}

const REFUND_RULE: StepUpRule = { acr: 'phr', maxAge: 300 };

export function stepUp(): Trace {
  const t = traceBuilder({ id: 'security-oauth-step-up', title: L('A refund asks for a fresher login', 'Hoàn tiền đòi một lần đăng nhập mới hơn'), ...oauthStage(['browser', 'client', 'idp', 'api']) });
  const logins: LoginContext[] = [{ age: 9000, acr: 'aal2' }, { age: 20, acr: 'phr' }];
  const panel = (login: LoginContext) => facts('step-up', 'api', L('Refund policy', 'Chính sách hoàn tiền'), [[L('needs', 'cần'), `acr=${REFUND_RULE.acr}, max_age=${REFUND_RULE.maxAge}`], [L('token says', 'token cho biết'), `acr=${login.acr}, now-auth_time=${login.age}s`, true], [L('gap', 'còn thiếu'), stepUpGap(login, REFUND_RULE), true]]);
  const [morning, fresh] = logins as [LoginContext, LoginContext];
  t.phase(L('The ordinary session', 'Phiên bình thường'));
  t.hop('browser', 'client', { title: L('Press Refund', 'Bấm Hoàn tiền'), detail: L('Linh signed in 2.5 hours ago with a password and a code from her phone. Reading orders has worked all morning.', 'Linh đăng nhập 2,5 giờ trước bằng mật khẩu và mã từ điện thoại. Cả buổi sáng việc đọc đơn hàng vẫn chạy tốt.') });
  t.hop('client', 'api', { title: same('POST /orders/1042/refund'), detail: L('The access token is valid and has the scope `orders:refund`.', 'Access token hợp lệ và có scope `orders:refund`.') });
  t.local('api', { status: 'error', title: L('Valid, but not enough', 'Hợp lệ, nhưng chưa đủ'), detail: L('Moving money needs a phishing-resistant factor used in the last five minutes.', 'Chuyển tiền cần một yếu tố chống phishing được dùng trong năm phút gần nhất.'), state: [panel(morning)] });
  t.hop('api', 'client', { status: 'dropped', title: same('401 insufficient_user_authentication'), detail: L('RFC 9470 defines this error. It is a 401, not a 403, because authenticating again **can** help.', 'RFC 9470 định nghĩa lỗi này. Nó là 401 chứ không phải 403, vì đăng nhập lại **có** thể giúp được.'), packet: httpPacket('challenge', '401 Unauthorized', [['WWW-Authenticate', `Bearer error="insufficient_user_authentication", acr_values="${REFUND_RULE.acr}", max_age="${REFUND_RULE.maxAge}"`]]) });
  t.phase(L('Step up', 'Nâng mức xác thực'));
  t.hop('client', 'browser', { title: L('302 with acr_values and max_age', '302 kèm acr_values và max_age'), detail: L('An ordinary authorization request, with the two demands of the API copied into it.', 'Một authorization request bình thường, chép thêm hai yêu cầu của API vào.') });
  t.hop('browser', 'idp', { title: same('GET /authorize?acr_values=phr&max_age=300'), detail: L('The single sign-on session is older than 300 seconds, so the server must ask again.', 'Phiên đăng nhập một lần đã cũ hơn 300 giây, nên server buộc phải hỏi lại.') });
  t.local('idp', { title: L('Passkey, with a fingerprint', 'Passkey, kèm vân tay'), detail: L('Two factors in one gesture: the device that holds the key, and the person who unlocks it.', 'Hai yếu tố trong một cử chỉ: thiết bị giữ khoá, và người mở khoá thiết bị.'), duration: 3000 });
  t.hop('idp', 'client', { title: L('A new access token', 'Một access token mới'), detail: L('The code exchange is not drawn here. The token now carries `acr=phr` and a new `auth_time`.', 'Bước đổi code không vẽ ở đây. Token giờ mang `acr=phr` và một `auth_time` mới.') });
  t.hop('client', 'api', { status: stepUpGap(fresh, REFUND_RULE) === 'none' ? 'success' : 'error', title: same('POST /orders/1042/refund → 201'), detail: L('The client must check the claims it gets back: `acr_values` is a request, and a server may ignore it.', 'Client phải kiểm tra các claim nhận về: `acr_values` chỉ là một lời đề nghị, và server có thể bỏ qua.'), state: [panel(fresh)] });
  return t.build({ ok: stepUpGap(morning, REFUND_RULE) !== 'none' && stepUpGap(fresh, REFUND_RULE) === 'none', code: 'stepped-up', summary: say('A stolen session can read orders but cannot refund: that needs a passkey used within {s} seconds.', 'Phiên bị đánh cắp đọc được đơn hàng nhưng không hoàn tiền được: việc đó cần passkey vừa dùng trong vòng {s} giây.', { s: REFUND_RULE.maxAge }) });
}
