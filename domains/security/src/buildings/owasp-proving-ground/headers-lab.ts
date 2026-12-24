import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { parseHsts, preloadEligible, scriptRuns, sendsCookie, upgrades, type SameSite } from './browser';
import { linesPanel } from './panels';

/**
 * Lab: a bookshop answers with no security headers and a `SameSite=None`
 * session cookie. One template prints reviews without encoding them, and the
 * fix for it ships next week. The learner picks the CSP, the cookie
 * attribute and the HSTS header, and decides whether the store finder gets a
 * certificate first. A small browser model then plays five situations.
 */

const SITE = 'shop.example';
const STORES = 'stores.shop.example';
const NONCE = 'R4nd0mEXAMPLE';
/** Days between two visits of the same customer. */
export const RETURN_AFTER = 30;

export const CSP: Record<string, string | null> = {
  none: null,
  'unsafe-inline': "script-src 'self' 'unsafe-inline'",
  self: "script-src 'self'",
  nonce: `script-src 'self' 'nonce-${NONCE}'`,
};

export const HSTS: Record<string, string | null> = {
  none: null,
  short: 'max-age=300',
  year: 'max-age=31536000',
  'year-sub': 'max-age=31536000; includeSubDomains',
  preload: 'max-age=63072000; includeSubDomains; preload',
};

export interface HeaderConfig {
  csp: string;
  sameSite: SameSite;
  hsts: string;
  storesHttps: boolean;
}

function configFrom(config: Record<string, unknown>): HeaderConfig {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.find((candidate) => candidate === value) ?? fallback;
  return {
    csp: pick(config.csp, Object.keys(CSP), 'none'),
    sameSite: pick<SameSite>(config.samesite, ['None', 'Lax', 'Strict'], 'None'),
    hsts: pick(config.hsts, Object.keys(HSTS), 'none'),
    storesHttps: config['stores-https'] === true,
  };
}

export interface BrowserRun {
  injectedRuns: boolean;
  appFileRuns: boolean;
  ownInlineRuns: boolean;
  forgedWithCookie: boolean;
  bankWithCookie: boolean;
  returnUpgraded: boolean;
  firstVisitUpgraded: boolean;
  storesUpgraded: boolean;
  storesOpens: boolean;
}

export function runBrowser(config: HeaderConfig): BrowserRun {
  const csp = CSP[config.csp] ?? null;
  const hsts = parseHsts(HSTS[config.hsts] ?? null);
  const storesUpgraded = upgrades(hsts, SITE, STORES, 0);
  return {
    injectedRuns: scriptRuns(csp, { source: 'inline' }),
    appFileRuns: scriptRuns(csp, { source: 'self' }),
    ownInlineRuns: scriptRuns(csp, { source: 'inline', ...(config.csp === 'nonce' ? { nonce: NONCE } : {}) }),
    forgedWithCookie: sendsCookie(config.sameSite, { method: 'POST', crossSite: true, topLevel: true }),
    bankWithCookie: sendsCookie(config.sameSite, { method: 'GET', crossSite: true, topLevel: true }),
    returnUpgraded: upgrades(hsts, SITE, SITE, RETURN_AFTER),
    firstVisitUpgraded: upgrades(hsts, SITE, SITE, null),
    storesUpgraded,
    storesOpens: !storesUpgraded || config.storesHttps,
  };
}

const ran = (yes: boolean) => (yes ? L('runs', 'chạy') : L('blocked', 'bị chặn'));

export const browserHeadersLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Choose the headers so that an injected script does not run, a form on another site cannot act as the customer, and a returning visitor never goes out over plain HTTP, without breaking the shop, the way back from the bank, or the store finder.',
    'Chọn các header sao cho một script bị chèn không chạy được, một form trên trang khác không thể hành động thay khách hàng, và khách quay lại không bao giờ đi ra ngoài bằng HTTP thuần, mà không làm hỏng cửa hàng, đường quay về từ ngân hàng, hay trang tìm cửa hàng.',
  ),
  brief: L(
    `The bookshop at \`https://${SITE}\` sends no security headers, and its session cookie says \`SameSite=None\` because of a partner widget that no longer exists. One review template prints text without encoding it; the fix is scheduled for next week, so you want a second layer now. The product page loads \`/static/app.js\` and also has one small inline script of its own that fills the cart. Customers pay at their bank and come back through a link. They look up opening hours in the store finder at \`http://${STORES}\`, which another team runs and which listens on port 80 only. Choose the headers; each run plays the same five situations in one customer's browser.`,
    `Hiệu sách tại \`https://${SITE}\` không gửi security header nào, và cookie phiên của nó ghi \`SameSite=None\` vì một widget của đối tác nay đã không còn. Có một template in bài đánh giá ra mà không mã hoá; bản sửa được lên lịch tuần sau, nên bạn muốn có lớp thứ hai ngay bây giờ. Trang sản phẩm nạp \`/static/app.js\` và còn có một script inline nhỏ của chính nó để điền giỏ hàng. Khách hàng thanh toán tại ngân hàng rồi quay về qua một link. Họ tra giờ mở cửa trên trang tìm cửa hàng tại \`http://${STORES}\`, do một nhóm khác vận hành và chỉ lắng nghe trên cổng 80. Hãy chọn các header; mỗi lần chạy phát lại cùng năm tình huống trong trình duyệt của một khách hàng.`,
  ),
  params: [
    {
      id: 'csp',
      kind: 'select',
      label: L('Content-Security-Policy', 'Content-Security-Policy'),
      help: L('The nonce is random for every response, and the shop\'s template adds it to its own inline script.', 'Nonce là ngẫu nhiên cho từng response, và template của cửa hàng thêm nó vào script inline của chính mình.'),
      options: [
        { value: 'none', label: L('No header', 'Không có header') },
        { value: 'unsafe-inline', label: same(CSP['unsafe-inline'] ?? '') },
        { value: 'self', label: same(CSP.self ?? '') },
        { value: 'nonce', label: same("script-src 'self' 'nonce-{random}'") },
      ],
      default: 'none',
    },
    {
      id: 'samesite',
      kind: 'select',
      label: L('SameSite on the session cookie', 'SameSite trên cookie phiên'),
      help: L('When may the browser attach the cookie to a request that another site started?', 'Khi nào trình duyệt được đính cookie vào một yêu cầu do trang khác khởi tạo?'),
      options: [
        { value: 'None', label: L('None: always', 'None: luôn luôn') },
        { value: 'Lax', label: L('Lax: only when the user navigates here with GET', 'Lax: chỉ khi người dùng điều hướng tới đây bằng GET') },
        { value: 'Strict', label: L('Strict: never', 'Strict: không bao giờ') },
      ],
      default: 'None',
    },
    {
      id: 'hsts',
      kind: 'select',
      label: L('Strict-Transport-Security', 'Strict-Transport-Security'),
      help: L(`max-age is in seconds. The header is sent by ${SITE}.`, `max-age tính bằng giây. Header do ${SITE} gửi.`),
      options: [{ value: 'none', label: L('No header', 'Không có header') }, ...['short', 'year', 'year-sub', 'preload'].map((value) => ({ value, label: same(HSTS[value] ?? '') }))],
      default: 'none',
    },
    {
      id: 'stores-https',
      kind: 'toggle',
      label: L(`Give ${STORES} a certificate first`, `Cấp chứng chỉ cho ${STORES} trước`),
      help: L('The other team adds HTTPS on port 443 before you change any header.', 'Nhóm kia bật HTTPS trên cổng 443 trước khi bạn đổi bất kỳ header nào.'),
      default: false,
    },
  ],
  simulate(raw) {
    const config = configFrom(raw);
    const run = runBrowser(config);
    const csp = CSP[config.csp] ?? null;
    const hsts = HSTS[config.hsts] ?? null;
    const policy = parseHsts(hsts);
    const t = traceBuilder({
      id: 'security-browser-headers',
      title: L('One customer, five situations', 'Một khách hàng, năm tình huống'),
      nodes: [
        { id: 'browser', kind: 'client', label: L('Customer\'s browser', 'Trình duyệt của khách hàng'), caption: L(`logged in at ${SITE}`, `đã đăng nhập tại ${SITE}`), position: { x: 0, y: 160 } },
        { id: 'shop', kind: 'server', label: L('Bookshop', 'Hiệu sách'), caption: `https://${SITE}`, position: { x: 340, y: 160 } },
        { id: 'other', kind: 'internet', label: L('Another site', 'Một trang khác'), caption: 'https://quiz.example', position: { x: 0, y: 0 } },
        { id: 'bank', kind: 'service', label: L('Bank payment page', 'Trang thanh toán của ngân hàng'), caption: 'https://pay.bank.example', position: { x: 340, y: 0 } },
        { id: 'stores', kind: 'server', label: L('Store finder', 'Trang tìm cửa hàng'), caption: `${STORES} · ${config.storesHttps ? ':80 :443' : ':80'}`, position: { x: 340, y: 320 } },
      ],
      links: [
        { id: 'browser-shop', a: 'browser', b: 'shop', label: 'HTTPS' },
        { id: 'browser-other', a: 'browser', b: 'other', label: 'HTTPS' },
        { id: 'browser-bank', a: 'browser', b: 'bank', label: 'HTTPS' },
        { id: 'browser-stores', a: 'browser', b: 'stores', label: 'HTTP' },
      ],
    });

    t.phase(L('1 · A product page with a hostile review', '1 · Trang sản phẩm có một bài đánh giá ác ý'));
    t.hop('shop', 'browser', {
      title: same('200 OK · GET /books/42'),
      detail: L('The page, with the headers you chose. The browser applies them; the server only states them.', 'Trang web, kèm các header bạn đã chọn. Trình duyệt là bên thực thi; server chỉ nêu ra.'),
      state: [
        {
          id: 'headers',
          nodeId: 'shop',
          title: L('Response headers', 'Các header của response'),
          rows: [
            { label: 'Content-Security-Policy', value: csp ?? L('(not sent)', '(không gửi)'), changed: csp !== null },
            { label: 'Set-Cookie', value: `__Host-session=…; Path=/; Secure; HttpOnly; SameSite=${config.sameSite}`, changed: config.sameSite !== 'None' },
            { label: 'Strict-Transport-Security', value: hsts ?? L('(not sent)', '(không gửi)'), changed: hsts !== null },
          ],
        },
      ],
    });
    t.local('browser', {
      status: run.injectedRuns || !run.ownInlineRuns ? 'error' : 'success',
      title: run.injectedRuns ? L('The review\'s script runs', 'Script trong bài đánh giá chạy') : run.ownInlineRuns ? L('Only the shop\'s scripts run', 'Chỉ script của cửa hàng chạy') : L('Every inline script is blocked, the shop\'s too', 'Mọi script inline đều bị chặn, kể cả của cửa hàng'),
      detail: run.injectedRuns
        ? csp === null
          ? L('Without a policy, a script is a script. The browser runs whatever the page contains.', 'Không có policy thì script nào cũng là script. Trình duyệt chạy mọi thứ có trong trang.')
          : L('`\'unsafe-inline\'` allows every inline script, and the injected one is inline. The policy looks strict and stops nothing here.', '`\'unsafe-inline\'` cho phép mọi script inline, mà script bị chèn cũng là inline. Policy trông có vẻ chặt nhưng ở đây không chặn được gì.')
        : run.ownInlineRuns
          ? L('The shop\'s inline script carries the nonce of this response. The review cannot know it, so its script is blocked.', 'Script inline của cửa hàng mang nonce của response này. Bài đánh giá không thể biết nonce, nên script của nó bị chặn.')
          : L('`\'self\'` covers files from this origin, not inline code. The cart stays empty until the inline script is moved into a file or given a nonce.', '`\'self\'` chỉ áp dụng cho file từ origin này, không áp dụng cho mã inline. Giỏ hàng sẽ trống cho tới khi script inline được chuyển vào một file hoặc được gắn nonce.'),
      state: [
        {
          id: 'scripts',
          nodeId: 'browser',
          title: L('Scripts on the page', 'Các script trên trang'),
          columns: ['script', L('from', 'nguồn'), L('result', 'kết quả')],
          rows: [
            ['/static/app.js', L('shop file', 'file của cửa hàng'), ran(run.appFileRuns)],
            [config.csp === 'nonce' ? '<script nonce="…">fillCart()</script>' : '<script>fillCart()</script>', L('shop template', 'template của cửa hàng'), ran(run.ownInlineRuns)],
            ['<script>alert(1)</script>', L('review text', 'nội dung bài đánh giá'), ran(run.injectedRuns)],
          ],
        },
      ],
    });

    t.phase(L('2 · A form on another site', '2 · Một form trên trang khác'));
    t.hop('other', 'browser', {
      title: same('200 OK · /which-book-are-you'),
      detail: L('The customer opens a quiz in another tab. Its page contains a hidden form addressed to the shop and submits it by script.', 'Khách hàng mở một trang đố vui ở tab khác. Trang này chứa một form ẩn trỏ tới cửa hàng và tự gửi form bằng script.'),
      state: [linesPanel('form', 'other', L('The hidden form', 'Form ẩn'), [`<form action="https://${SITE}/account/email" method="post">`, '  <input name="email" value="someone-else@quiz.example">', '</form>'])],
    });
    t.hop('browser', 'shop', {
      title: same(`POST /account/email · Cookie: ${run.forgedWithCookie ? '__Host-session=…' : '(none)'}`),
      detail: run.forgedWithCookie
        ? L('The browser attaches the cookie because of where the request **goes**, not where it came from. The other site never sees the cookie and does not need to.', 'Trình duyệt đính cookie dựa vào nơi yêu cầu **đi tới**, không phải nơi nó xuất phát. Trang kia không hề thấy cookie và cũng không cần thấy.')
        : { en: `\`SameSite=${config.sameSite}\`: this POST was started by another site, so the cookie stays behind.`, vi: `\`SameSite=${config.sameSite}\`: POST này do một trang khác khởi tạo, nên cookie ở lại.` },
    });
    t.hop('shop', 'browser', {
      status: run.forgedWithCookie ? 'error' : 'success',
      title: same(run.forgedWithCookie ? '302 Found · /account?email=changed' : '302 Found · /login'),
      detail: run.forgedWithCookie
        ? L('To the shop this is an ordinary request from a logged-in customer. The account now belongs to whoever receives the password-reset mail.', 'Với cửa hàng, đây là một yêu cầu bình thường của khách đã đăng nhập. Tài khoản giờ thuộc về người nhận được e-mail đặt lại mật khẩu.')
        : L('An anonymous POST changes nothing.', 'Một POST ẩn danh không thay đổi được gì.'),
    });

    t.phase(L('3 · Back from the bank', '3 · Quay về từ ngân hàng'));
    t.hop('bank', 'browser', { title: same(`302 Found · Location: https://${SITE}/checkout/return?order=8812`), detail: L('The payment succeeded, and the bank sends the customer back.', 'Thanh toán thành công, và ngân hàng đưa khách hàng quay lại.') });
    t.hop('browser', 'shop', {
      title: same(`GET /checkout/return?order=8812 · Cookie: ${run.bankWithCookie ? '__Host-session=…' : '(none)'}`),
      detail: run.bankWithCookie
        ? L('A cross-site request too, but the user is navigating, and with a safe method.', 'Đây cũng là yêu cầu cross-site, nhưng người dùng đang điều hướng, và bằng một phương thức an toàn.')
        : L('`Strict` makes no exception for navigation: any request that starts on another site arrives without the cookie.', '`Strict` không có ngoại lệ cho việc điều hướng: mọi yêu cầu bắt đầu từ trang khác đều tới nơi mà không có cookie.'),
    });
    t.hop('shop', 'browser', {
      status: run.bankWithCookie ? 'success' : 'error',
      title: run.bankWithCookie ? L('200 OK · Order 8812 confirmed', '200 OK · Đơn hàng 8812 đã được xác nhận') : same('302 Found · /login'),
      detail: run.bankWithCookie ? L('The customer sees the confirmation.', 'Khách hàng thấy trang xác nhận.') : L('The customer has paid and is looking at a login form. Support will hear about it.', 'Khách hàng đã trả tiền và đang nhìn vào một form đăng nhập. Bộ phận hỗ trợ sẽ sớm nhận được cuộc gọi.'),
    });

    t.phase({ en: `4 · ${RETURN_AFTER} days later, on café Wi-Fi`, vi: `4 · ${RETURN_AFTER} ngày sau, trên Wi-Fi quán cà phê` });
    t.local('browser', {
      status: run.returnUpgraded ? 'success' : 'error',
      title: run.returnUpgraded ? same(`http://${SITE}/ → https://${SITE}/ · 307 Internal Redirect`) : L('No valid HSTS policy for this host', 'Không có policy HSTS còn hiệu lực cho host này'),
      detail: run.returnUpgraded
        ? run.firstVisitUpgraded
          ? L('The customer follows an old `http://` link. The domain is on the preload list inside the browser, so even a browser that has never been here would upgrade it.', 'Khách hàng bấm vào một link `http://` cũ. Tên miền nằm trong preload list có sẵn trong trình duyệt, nên cả trình duyệt chưa từng ghé trang cũng sẽ nâng cấp nó.')
          : L('The customer follows an old `http://` link. The browser remembers the policy and rewrites the URL before any packet leaves. A browser that has never been here would still send the first request in plaintext.', 'Khách hàng bấm vào một link `http://` cũ. Trình duyệt nhớ policy và viết lại URL trước khi có gói tin nào rời máy. Một trình duyệt chưa từng ghé trang vẫn sẽ gửi yêu cầu đầu tiên ở dạng rõ.')
        : policy
          ? { en: `The policy was good for ${policy.maxAge} seconds, and the last visit was ${RETURN_AFTER} days ago. It has expired.`, vi: `Policy có hiệu lực ${policy.maxAge} giây, mà lần ghé gần nhất là ${RETURN_AFTER} ngày trước. Nó đã hết hạn.` }
          : L('The site never told the browser to insist on HTTPS.', 'Trang chưa bao giờ bảo trình duyệt phải dùng HTTPS.'),
    });
    t.hop('browser', 'shop', {
      status: run.returnUpgraded ? 'success' : 'error',
      title: run.returnUpgraded ? same(`GET https://${SITE}/`) : L(`GET http://${SITE}/ · plaintext, port 80`, `GET http://${SITE}/ · dạng rõ, cổng 80`),
      detail: run.returnUpgraded
        ? L('Only TLS leaves the laptop.', 'Chỉ có TLS rời khỏi laptop.')
        : L('The redirect to HTTPS would come from the server, but this request is readable and changeable on the way. Someone on the same Wi-Fi can answer it instead and keep the customer on HTTP.', 'Lệnh chuyển hướng sang HTTPS phải do server trả về, nhưng yêu cầu này đọc được và sửa được trên đường đi. Một người cùng mạng Wi-Fi có thể trả lời thay và giữ khách hàng ở lại HTTP.'),
    });

    t.phase(L('5 · The store finder', '5 · Trang tìm cửa hàng'));
    t.hop('browser', 'stores', {
      status: run.storesOpens ? 'success' : 'error',
      title: same(run.storesUpgraded ? `https://${STORES}/ → ${run.storesOpens ? '200 OK' : 'ERR_CONNECTION_REFUSED'}` : `http://${STORES}/ → 200 OK`),
      detail: run.storesUpgraded
        ? run.storesOpens
          ? L('`includeSubDomains` upgrades this host too, and it is ready: it has a certificate and listens on 443.', '`includeSubDomains` nâng cấp cả host này, và nó đã sẵn sàng: có chứng chỉ và lắng nghe trên cổng 443.')
          : policy && preloadEligible(policy)
            ? L('`includeSubDomains` covers this host, which has nothing on port 443. The rule now ships inside browsers, there is no button to bypass it, and leaving the preload list takes months.', '`includeSubDomains` bao trùm cả host này, mà nó không có gì trên cổng 443. Quy tắc giờ nằm sẵn trong trình duyệt, không có nút nào để bỏ qua, và rút khỏi preload list mất nhiều tháng.')
            : L('`includeSubDomains` covers this host, which has nothing on port 443. There is no button to bypass HSTS. Removing the header does not help either: each browser keeps the policy until it visits the shop again and receives a new one, or until `max-age` runs out.', '`includeSubDomains` bao trùm cả host này, mà nó không có gì trên cổng 443. Không có nút nào để bỏ qua HSTS. Gỡ header đi cũng không giúp gì: mỗi trình duyệt giữ policy cho tới khi ghé lại cửa hàng và nhận policy mới, hoặc cho tới khi `max-age` hết hạn.')
        : L('No policy covers this subdomain, so it opens as before, in plaintext. That is a debt to pay, not a state to keep.', 'Không policy nào bao trùm subdomain này, nên nó mở như trước, ở dạng rõ. Đó là một món nợ cần trả, không phải trạng thái nên giữ.'),
    });

    const ok = !run.injectedRuns && run.appFileRuns && run.ownInlineRuns && !run.forgedWithCookie && run.bankWithCookie && run.returnUpgraded && run.storesOpens;
    const mark = (good: boolean) => (good ? '✓' : '✗');
    return t.build(
      {
        ok,
        code: ok ? 'hardened' : 'not-yet',
        summary: {
          en: `Injected script ${mark(!run.injectedRuns)} · shop scripts ${mark(run.appFileRuns && run.ownInlineRuns)} · forged form ${mark(!run.forgedWithCookie)} · back from the bank ${mark(run.bankWithCookie)} · HTTPS after ${RETURN_AFTER} days ${mark(run.returnUpgraded)} · store finder ${mark(run.storesOpens)}`,
          vi: `Script bị chèn ${mark(!run.injectedRuns)} · script của cửa hàng ${mark(run.appFileRuns && run.ownInlineRuns)} · form giả mạo ${mark(!run.forgedWithCookie)} · quay về từ ngân hàng ${mark(run.bankWithCookie)} · HTTPS sau ${RETURN_AFTER} ngày ${mark(run.returnUpgraded)} · trang tìm cửa hàng ${mark(run.storesOpens)}`,
        },
      },
      { ...run },
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const is = (id: keyof BrowserRun) => facts[id] === true;
    const check = (id: string, label: LocalizedText, passed: boolean, detail: LocalizedText): LabCheckResult => ({ id, label, passed, detail });
    const ownRun = is('appFileRuns') && is('ownInlineRuns');
    return [
      check('injected', L('The script inside the review does not run', 'Script trong bài đánh giá không chạy'), !is('injectedRuns'), is('injectedRuns') ? L('it ran', 'nó đã chạy') : L('blocked by the policy', 'bị policy chặn')),
      check('own-scripts', L('The shop\'s own scripts run', 'Các script của chính cửa hàng chạy được'), ownRun, ownRun ? L('file and inline script', 'cả file lẫn script inline') : L('the inline script was blocked', 'script inline đã bị chặn')),
      check('forged-form', L('A form on another site cannot act as the customer', 'Form trên trang khác không hành động thay khách hàng được'), !is('forgedWithCookie'), is('forgedWithCookie') ? L('the POST carried the session cookie', 'POST mang theo cookie phiên') : L('the POST arrived without a session', 'POST tới nơi mà không có phiên')),
      check('bank-return', L('A customer coming back from the bank is still logged in', 'Khách quay về từ ngân hàng vẫn đang đăng nhập'), is('bankWithCookie'), is('bankWithCookie') ? L('cookie sent', 'có gửi cookie') : L('sent to the login page', 'bị đưa tới trang đăng nhập')),
      check('returning', { en: `After ${RETURN_AFTER} days, an \`http://\` link is upgraded inside the browser`, vi: `Sau ${RETURN_AFTER} ngày, link \`http://\` được nâng cấp ngay trong trình duyệt` }, is('returnUpgraded'), is('returnUpgraded') ? L('nothing left in plaintext', 'không có gì đi ra ở dạng rõ') : L('the first request went out in plaintext', 'yêu cầu đầu tiên đi ra ở dạng rõ')),
      check('stores', L('The store finder still opens', 'Trang tìm cửa hàng vẫn mở được'), is('storesOpens'), is('storesOpens') ? L('reachable', 'truy cập được') : L('forced to HTTPS, and nothing listens on 443', 'bị ép dùng HTTPS, mà không có gì lắng nghe trên 443')),
    ];
  },
};
