import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts } from '../../text';
import { CALLBACK, CLIENT_ID, cookieSent, httpPacket, oauthStage, setCookie, type Cookie } from './oauth';

/**
 * Challenge: the login moved to `response_mode=form_post`, so the callback is
 * now a cross-site POST. The cookie that holds the login transaction is
 * SameSite=Lax, which browsers attach to cross-site GET navigations only, so
 * the app finds no stored `state` and refuses every login.
 */

type FixId = 'skip-state' | 'longer-cookie' | 'strict' | 'all-none' | 'txn-none';

interface World {
  responseMode: 'query' | 'form_post';
  txn: Cookie;
  session: Cookie;
  stateCheck: boolean;
}

const LOGIN_SECONDS = 25;
const STATE = 'Qk3vN8sT';

const BROKEN: World = {
  responseMode: 'form_post',
  txn: { name: '__Host-login_txn', sameSite: 'Lax', secure: true, maxAge: 600 },
  session: { name: '__Host-session', sameSite: 'Lax', secure: true, maxAge: 28_800 },
  stateCheck: true,
};

const FIXES: Record<FixId, World> = {
  'skip-state': { ...BROKEN, stateCheck: false },
  'longer-cookie': { ...BROKEN, txn: { ...BROKEN.txn, maxAge: 3600 } },
  strict: { ...BROKEN, txn: { ...BROKEN.txn, sameSite: 'Strict' } },
  'all-none': { ...BROKEN, txn: { ...BROKEN.txn, sameSite: 'None' }, session: { ...BROKEN.session, sameSite: 'None' } },
  'txn-none': { ...BROKEN, txn: { ...BROKEN.txn, sameSite: 'None' } },
};

interface Result {
  txnSent: boolean;
  /** The cookie holds `state` and the PKCE verifier, so without it one check or the other fails. */
  login: 'ok' | 'state-missing' | 'verifier-missing';
  /** A form on another site can act with the victim's shop session. */
  crossSitePost: boolean;
}

function play(world: World): Result {
  const method = world.responseMode === 'form_post' ? 'POST' : 'GET';
  const txnSent = cookieSent(world.txn, { method, crossSite: true, age: LOGIN_SECONDS });
  return {
    txnSent,
    login: txnSent ? 'ok' : world.stateCheck ? 'state-missing' : 'verifier-missing',
    crossSitePost: cookieSent(world.session, { method: 'POST', crossSite: true, age: 60 }),
  };
}

function traceOf(world: World, id: string): Trace {
  const r = play(world);
  const stage = oauthStage(['browser', 'client', 'idp', 'attacker']);
  const nodes = stage.nodes.map((node) => (node.id === 'idp' ? { ...node, caption: 'shop.idp.example' } : node));
  const t = traceBuilder({ id, title: L('A login after the change', 'Một lần đăng nhập sau thay đổi'), ...stage, nodes });
  t.phase(L('An ordinary login', 'Một lần đăng nhập bình thường'));
  t.hop('client', 'browser', { title: L('302, and a transaction cookie', '302, kèm một cookie giao dịch'), detail: L('The app stores `state`, `nonce` and the PKCE verifier in an encrypted cookie and sends the browser to log in.', 'Ứng dụng cất `state`, `nonce` và PKCE verifier trong một cookie đã mã hoá rồi đưa trình duyệt đi đăng nhập.'), packet: httpPacket('login', '302 Found', [['Set-Cookie', setCookie(world.txn, '…').slice(12)]]) });
  t.hop('browser', 'idp', { title: same('GET /authorize'), detail: L('Linh signs in. This part works for everybody.', 'Linh đăng nhập. Đoạn này chạy tốt với mọi người.') });
  t.hop('idp', 'browser', { wait: LOGIN_SECONDS * 1000, title: world.responseMode === 'form_post' ? L('A page that posts itself to the callback', 'Một trang tự POST sang callback') : L('302 to the callback', '302 sang callback'), detail: L('The code is in the form body, not in the URL.', 'Code nằm trong thân form, không nằm trong URL.') });
  t.hop('browser', 'client', {
    status: r.login === 'ok' ? 'delivered' : 'error',
    title: same('POST /callback'),
    detail: L('The request comes from a page of `shop.idp.example`, a different site from the shop. The browser decides cookie by cookie what may come along.', 'Request xuất phát từ một trang của `shop.idp.example`, một site khác với shop. Trình duyệt quyết định từng cookie một xem cái nào được đi kèm.'),
    state: [facts('cookies', 'browser', L('Cookies on this request', 'Cookie trong request này'), [[world.txn.name, r.txnSent ? L('sent', 'được gửi') : L('withheld', 'bị giữ lại'), true], ['SameSite', world.txn.sameSite], [L('method', 'phương thức'), 'POST, cross-site']])],
  });
  t.local('client', {
    status: r.login === 'ok' ? 'success' : 'error',
    title: r.login === 'ok' ? L('Login completed', 'Đăng nhập xong') : r.login === 'state-missing' ? L('400: state mismatch', '400: state mismatch') : L('400: no code_verifier to send', '400: không có code_verifier để gửi'),
    detail:
      r.login === 'ok'
        ? L('The posted `state` equals the one in the transaction cookie, and the verifier from the same cookie redeems the code.', '`state` được POST tới bằng với cái trong cookie giao dịch, và verifier trong cùng cookie đó đổi được code.')
        : r.login === 'state-missing'
          ? L('The app compares the posted `state` with the one in its transaction cookie, and there is no cookie.', 'Ứng dụng so `state` được POST tới với cái trong cookie giao dịch, và chẳng có cookie nào.')
          : L('Nothing is compared any more, so the app goes on to redeem the code. The PKCE verifier was in the same cookie, and without it the token endpoint answers `invalid_grant`.', 'Không còn gì được so sánh, nên ứng dụng đi tiếp tới bước đổi code. PKCE verifier nằm trong chính cookie đó, và thiếu nó thì token endpoint trả về `invalid_grant`.'),
  });
  t.phase(L('What another site can do', 'Site khác làm được gì'));
  t.hop('attacker', 'browser', { status: r.crossSitePost ? 'error' : 'success', title: L('Post a form to the shop', 'POST một form sang shop'), detail: r.crossSitePost ? L('The session cookie now travels with requests from any site. One protection against CSRF is gone from every form of the shop.', 'Cookie phiên giờ đi kèm request từ mọi site. Một lớp chống CSRF đã biến mất khỏi mọi form của shop.') : L('The session cookie stays behind, so the forged form arrives anonymous.', 'Cookie phiên ở lại, nên form giả mạo tới nơi mà không mang danh tính nào.') });
  const ok = r.login === 'ok' && !r.crossSitePost;
  return t.build({ ok, code: r.login !== 'ok' ? r.login : ok ? 'logged-in' : 'weakened', summary: ok ? L('Logins complete, and other sites gained nothing.', 'Đăng nhập hoàn tất, và các site khác không được thêm gì.') : r.login !== 'ok' ? L('The callback arrives without the transaction cookie, so every login is refused.', 'Callback tới mà không có cookie giao dịch, nên mọi lần đăng nhập đều bị từ chối.') : L('Logins complete, but a protection was traded for it.', 'Đăng nhập hoàn tất, nhưng phải đánh đổi một lớp bảo vệ.') }, { login: r.login, crossSitePost: r.crossSitePost });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'skip-state': L('The error message changes and the logins still fail: the PKCE verifier sits in the same missing cookie, so the code cannot be redeemed. If it could, the app would now accept callbacks for logins this browser never started. The check was reporting the fault, not causing it.', 'Thông báo lỗi thay đổi còn đăng nhập vẫn hỏng: PKCE verifier nằm trong chính cookie bị thiếu, nên không đổi được code. Mà nếu đổi được, ứng dụng giờ sẽ nhận cả callback của những lần đăng nhập mà trình duyệt này chưa hề bắt đầu. Bước kiểm tra chỉ báo lỗi, không gây ra lỗi.'),
  'longer-cookie': L('The cookie was 25 seconds old with a limit of 600. It had not expired; the browser chose not to send it. Look at what kind of request the callback is now.', 'Cookie mới 25 giây tuổi trong khi giới hạn là 600. Nó chưa hết hạn; trình duyệt chọn không gửi nó. Hãy xem callback giờ là loại request nào.'),
  strict: L('Strict sends the cookie in fewer cases than Lax, not more: it is withheld on every cross-site request, GET included. The old redirect callback would have failed too.', 'Strict gửi cookie trong ít trường hợp hơn Lax chứ không phải nhiều hơn: nó bị giữ lại ở mọi request cross-site, kể cả GET. Callback kiểu redirect cũ cũng sẽ hỏng.'),
  'all-none': L('Logins work, but the shop session now travels with a form posted from any site. Only the short-lived transaction cookie has to cross sites; the session does not.', 'Đăng nhập chạy, nhưng phiên của shop giờ đi kèm mọi form được POST từ bất kỳ site nào. Chỉ cookie giao dịch sống ngắn mới cần đi xuyên site; cookie phiên thì không.'),
  'txn-none': L('Right. The one cookie that must arrive with a cross-site POST says so, lives ten minutes and is encrypted. The session cookie keeps its protection, and `state` is compared again.', 'Đúng. Chỉ cookie duy nhất phải tới cùng một POST cross-site được khai báo như vậy, nó sống mười phút và được mã hoá. Cookie phiên giữ nguyên lớp bảo vệ, và `state` lại được so sánh.'),
};

export const stateMismatch: ChallengeDefinition = {
  brief: L(
    'The shop signs in through a hosted identity provider on **another site**, `shop.idp.example`. Yesterday the security team asked for authorization codes to disappear from URLs and access logs, so the app switched to `response_mode=form_post`. Since the release nobody can log in: they authenticate, return to the shop and see "state mismatch". People who were already logged in notice nothing. The identity provider reports only successful logins.',
    'Shop đăng nhập qua một identity provider thuê ngoài nằm ở **site khác**, `shop.idp.example`. Hôm qua đội bảo mật yêu cầu authorization code không được xuất hiện trong URL và access log nữa, nên ứng dụng chuyển sang `response_mode=form_post`. Từ bản phát hành đó không ai đăng nhập được: họ xác thực xong, quay về shop và thấy "state mismatch". Người đã đăng nhập từ trước không nhận ra gì. Identity provider thì chỉ báo toàn đăng nhập thành công.',
  ),
  objective: L('Logins complete with `form_post`, the `state` check stays, and no other site can act with the shop session.', 'Đăng nhập hoàn tất với `form_post`, bước kiểm tra `state` được giữ, và không site nào khác hành động được bằng phiên của shop.'),
  symptom: () => traceOf(BROKEN, 'security-state-mismatch-symptom'),
  diagnostics: [
    { id: 'login-headers', label: L('What /login sets', '/login đặt những gì'), command: 'curl -si https://shop.example/login | grep -iE "^(HTTP|location|set-cookie)"', run: () => ['HTTP/2 302', `location: https://shop.idp.example/authorize?response_type=code&response_mode=${BROKEN.responseMode}&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(CALLBACK)}&state=${STATE}&code_challenge_method=S256&…`, setCookie(BROKEN.txn, 'eyJhbGciOiJkaXIi…').toLowerCase().replace('__host', '__Host')].join('\n') },
    { id: 'callback-har', label: L('The callback request in a HAR capture', 'Request callback trong bản ghi HAR'), command: "jq '.log.entries[] | select(.request.url | endswith(\"/callback\")) | .request' login.har", run: () => {
      const r = play(BROKEN);
      const cookies = r.txnSent ? [{ name: BROKEN.txn.name }] : [];
      return JSON.stringify({ method: BROKEN.responseMode === 'form_post' ? 'POST' : 'GET', url: CALLBACK, headers: [{ name: 'Origin', value: 'https://shop.idp.example' }, { name: 'Sec-Fetch-Site', value: 'cross-site' }, { name: 'Sec-Fetch-Mode', value: 'navigate' }], cookies, postData: { params: [{ name: 'code', value: '…' }, { name: 'state', value: STATE }] } }, null, 2);
    } },
    { id: 'app-log', label: L('Application log', 'Log của ứng dụng'), command: 'kubectl logs deploy/shop-web --since=5m | grep callback', run: () => [1, 2, 3].map((n) => `10:0${n}:14 WARN callback error="${play(BROKEN).login === 'ok' ? 'none' : 'state mismatch'}" received_state=${STATE.slice(0, 7)}${n} stored_state=${play(BROKEN).txnSent ? STATE.slice(0, 7) + n : 'null'} iss=ok`).join('\n') },
    { id: 'idp-log', label: L('Sign-in log of the identity provider', 'Log đăng nhập của identity provider'), command: 'idp logs list --client shop-web --since 10m', run: () => ['TIME      RESULT   USER   MFA       RESPONSE_MODE  SECONDS', ...[1, 2, 3].map((n) => `10:0${n}:13  success  linh   passkey   ${BROKEN.responseMode}      ${LOGIN_SECONDS}`)].join('\n') },
    { id: 'cookie-matrix', label: L('How a test browser treats each setting', 'Trình duyệt thử nghiệm xử lý từng thiết lập ra sao'), command: 'node scripts/cookie-matrix.mjs --age 25', run: () => ['SameSite  cross-site GET  cross-site POST', ...(['Strict', 'Lax', 'None'] as const).map((sameSite) => {
      const cell = (method: 'GET' | 'POST') => (cookieSent({ ...BROKEN.txn, sameSite }, { method, crossSite: true, age: LOGIN_SECONDS }) ? 'sent' : 'withheld');
      return `${sameSite.padEnd(8)}  ${cell('GET').padEnd(14)}  ${cell('POST')}`;
    })].join('\n') },
  ],
  fixes: [
    { id: 'skip-state', label: L('Skip the `state` check: PKCE already protects the code', 'Bỏ bước kiểm tra `state`: PKCE đã bảo vệ code rồi') },
    { id: 'longer-cookie', label: L('Raise the transaction cookie to `Max-Age=3600`', 'Tăng cookie giao dịch lên `Max-Age=3600`') },
    { id: 'strict', label: L('Set the transaction cookie to `SameSite=Strict`', 'Đặt cookie giao dịch thành `SameSite=Strict`') },
    { id: 'all-none', label: L('Set `SameSite=None; Secure` on all cookies of the shop', 'Đặt `SameSite=None; Secure` cho mọi cookie của shop') },
    { id: 'txn-none', label: L('Set `SameSite=None; Secure` on the transaction cookie only', 'Chỉ đặt `SameSite=None; Secure` cho cookie giao dịch') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-state-mismatch-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-state-mismatch-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('The app log prints two values. One of them is not wrong, it is absent. Where does the app keep it?', 'Log ứng dụng in ra hai giá trị. Một cái không sai, mà là vắng mặt. Ứng dụng cất nó ở đâu?'),
    L('Compare the HAR with the `Set-Cookie` line of /login. The cookie was set. Why did the browser leave it at home on this request, when it used to bring it along?', 'So bản HAR với dòng `Set-Cookie` của /login. Cookie đã được đặt. Vì sao trình duyệt lại để nó ở nhà trong request này, trong khi trước đây vẫn mang theo?'),
    L('`SameSite=Lax` covers top-level cross-site navigations with safe methods. The callback used to be a GET. Which cookies really have to survive a cross-site POST?', '`SameSite=Lax` cho phép điều hướng cấp cao nhất từ site khác với phương thức an toàn. Callback trước đây là GET. Những cookie nào thật sự cần sống sót qua một POST cross-site?'),
  ],
  solution: L(
    'With `response_mode=form_post` the identity provider returns a page that submits a form to the callback, which makes the callback a cross-site **POST**. A `SameSite=Lax` cookie is attached to cross-site top-level navigations only for safe methods such as GET, so the transaction cookie stayed behind and the app had no `state` to compare. The transaction cookie alone needs `SameSite=None; Secure`; it is short-lived, encrypted and single use, and the session cookie stays Lax. A trap while testing: a cookie with **no** SameSite attribute may pass in Chrome during its first two minutes, so a quick manual test can succeed where slower users fail. If the provider were on the same site as the shop (`login.shop.example`), the POST would not be cross-site and nothing would have broken.',
    'Với `response_mode=form_post`, identity provider trả về một trang tự submit form sang callback, nên callback trở thành một **POST** cross-site. Cookie `SameSite=Lax` chỉ đi kèm điều hướng cấp cao nhất từ site khác khi phương thức an toàn như GET, nên cookie giao dịch bị giữ lại và ứng dụng không có `state` để so. Chỉ riêng cookie giao dịch cần `SameSite=None; Secure`; nó sống ngắn, được mã hoá và dùng một lần, còn cookie phiên vẫn để Lax. Một cái bẫy khi thử: cookie **không** có thuộc tính SameSite có thể lọt qua trên Chrome trong hai phút đầu, nên một lần thử tay nhanh có thể thành công trong khi người dùng chậm hơn thì thất bại. Nếu provider cùng site với shop (`login.shop.example`), POST đó sẽ không phải cross-site và chẳng có gì hỏng.',
  ),
};
