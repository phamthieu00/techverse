import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { scriptRuns } from './browser';
import { linesPanel } from './panels';
import {
  ALLOWED_HOSTS,
  addressKind,
  BOUND_WHERE,
  concatenatedWhere,
  doubleQuotes,
  encodeHtml,
  LINH_ACCOUNT,
  METADATA_IP,
  PARTNER_HOST,
  PARTNER_IP,
  preview,
  runWhere,
  safeHref,
  scriptElements,
  type QueryResult,
} from './server';

/**
 * Three places where untrusted text meets something that interprets it: the
 * SQL parser, the browser's HTML parser, and an HTTP client that turns a name
 * into a connection. Every query result, script element and socket below is
 * computed by the toy models in `server.ts` and `browser.ts`.
 */

const accounts = (result: QueryResult) => new Set(result.rows.map((row) => row.accountId)).size;

// --- SQL injection -------------------------------------------------------------------------

const CLASSIC = "' OR '1'='1";
const NUMERIC = '50231 OR 1=1';

export function sqlInjection(): Trace {
  const t = traceBuilder({
    id: 'security-owasp-sql',
    title: L('One search box, two ways to build the query', 'Một ô tìm kiếm, hai cách dựng truy vấn'),
    nodes: [
      { id: 'browser', kind: 'client', label: L('Linh\'s browser', 'Trình duyệt của Linh'), caption: L(`account ${LINH_ACCOUNT}`, `tài khoản ${LINH_ACCOUNT}`), position: { x: 0, y: 120 } },
      { id: 'api', kind: 'server', label: L('Billing API', 'Billing API'), caption: 'billing.example.com', position: { x: 300, y: 120 } },
      { id: 'db', kind: 'database', label: L('Postgres', 'Postgres'), caption: 'billing-db:5432', position: { x: 600, y: 120 } },
    ],
    links: [
      { id: 'browser-api', a: 'browser', b: 'api', label: 'HTTPS' },
      { id: 'api-db', a: 'api', b: 'db', label: 'SQL' },
    ],
    lanes: ['browser', 'api', 'db'],
  });
  const select = (where: string) => `SELECT * FROM invoices WHERE ${where}`;
  const resultPanel = (id: string, result: QueryResult) => ({
    id,
    nodeId: 'db',
    title: L('Rows returned', 'Các dòng trả về'),
    columns: ['number', 'account_id', 'customer'],
    rows: result.rows.length > 0 ? result.rows.map((row) => [row.number, String(row.accountId), row.customer]) : [['(0 rows)', '', '']],
  });

  // An innocent name breaks the concatenated query.
  const innocent = "O'Brien";
  const broken = runWhere(concatenatedWhere(innocent));
  t.phase(L('String building: a customer called O\'Brien', 'Nối chuỗi: một khách hàng tên O\'Brien'));
  t.hop('browser', 'api', { title: same(`GET /api/invoices?customer=${innocent}`), detail: L('Linh searches her own invoices for a customer. Nothing about this input is hostile.', 'Linh tìm một khách hàng trong các hoá đơn của chính mình. Đầu vào này không có gì ác ý.') });
  t.local('api', {
    title: L('The query text is glued together', 'Câu truy vấn được ghép từ các mẩu chuỗi'),
    detail: L('The code writes a quote, the input, and another quote. It assumes that the input contains no quote of its own.', 'Đoạn mã viết một dấu nháy, rồi đầu vào, rồi một dấu nháy nữa. Nó giả định rằng đầu vào không tự chứa dấu nháy nào.'),
    state: [linesPanel('concat-code', 'api', L('Before: string building', 'Trước: nối chuỗi'), ['const sql = "SELECT * FROM invoices WHERE account_id = " + session.accountId', '  + " AND customer = \'" + req.query.customer + "\'";', 'await db.query(sql);'])],
  });
  t.hop('api', 'db', { title: same(select(concatenatedWhere(innocent))), detail: L('The database receives one string. It has no way to know which characters came from the user.', 'Database nhận được một chuỗi duy nhất. Nó không có cách nào biết ký tự nào đến từ người dùng.') });
  t.hop('db', 'api', { status: 'error', title: same(broken.error ?? ''), detail: L('The apostrophe in the name closed the string literal, and the parser tried to read `Brien` as SQL. A 500 for customers with an apostrophe is often the first visible sign of an injection flaw.', 'Dấu nháy trong tên đã đóng chuỗi literal, và bộ phân tích cú pháp cố đọc `Brien` như SQL. Lỗi 500 với những khách hàng có dấu nháy trong tên thường là dấu hiệu đầu tiên của một lỗ hổng injection.') });

  // The same mechanism, with an input that stays valid SQL.
  const injected = runWhere(concatenatedWhere(CLASSIC));
  t.phase(L('String building: input that is also SQL', 'Nối chuỗi: đầu vào cũng là SQL'));
  t.hop('browser', 'api', { title: same(`GET /api/invoices?customer=${CLASSIC}`), detail: L('The textbook example. The quote closes the literal, and the rest is written so that the statement still parses.', 'Ví dụ kinh điển trong sách giáo khoa. Dấu nháy đóng literal, và phần còn lại được viết sao cho câu lệnh vẫn đúng cú pháp.') });
  t.hop('api', 'db', { title: same(select(concatenatedWhere(CLASSIC))), detail: L('Same code, same concatenation.', 'Vẫn đoạn mã ấy, vẫn phép nối chuỗi ấy.') });
  t.local('db', {
    status: 'error',
    title: L('The input changed the structure of the query', 'Đầu vào đã thay đổi cấu trúc câu truy vấn'),
    detail: L('`AND` binds tighter than `OR`, so the condition is now true for every row. The account filter is still there, and it no longer decides anything.', '`AND` có độ ưu tiên cao hơn `OR`, nên điều kiện giờ đúng với mọi dòng. Bộ lọc theo tài khoản vẫn nằm đó, chỉ là nó không còn quyết định gì nữa.'),
    state: [linesPanel('parsed', 'db', L('How the parser groups it', 'Bộ phân tích cú pháp nhóm nó thế nào'), [`(account_id = ${LINH_ACCOUNT} AND customer = '')`, 'OR', "('1' = '1')"]), resultPanel('concat-rows', injected)],
  });
  t.hop('db', 'api', { status: 'error', title: { en: `${injected.rows.length} rows from ${accounts(injected)} accounts`, vi: `${injected.rows.length} dòng từ ${accounts(injected)} tài khoản` }, detail: L('Linh sees the invoices of other companies. A WAF may catch this particular text; it cannot make the query safe.', 'Linh nhìn thấy hoá đơn của các công ty khác. WAF có thể bắt được đúng đoạn văn bản này; nó không thể làm cho câu truy vấn trở nên an toàn.') });

  // Escaping by hand: right in one position, useless in the next.
  const escaped = runWhere(`account_id = ${LINH_ACCOUNT} AND customer = '${doubleQuotes(CLASSIC)}'`);
  const numeric = runWhere(`account_id = ${LINH_ACCOUNT} AND id = ${doubleQuotes(NUMERIC)}`);
  t.phase(L('Escaping by hand', 'Tự escape bằng tay'));
  t.local('api', {
    title: { en: `Doubling quotes: ${escaped.rows.length} rows here`, vi: `Nhân đôi dấu nháy: ở đây ${escaped.rows.length} dòng` },
    detail: L('A helper that turns `\'` into `\'\'` repairs this one search box, because the value sits between quotes.', 'Một hàm phụ đổi `\'` thành `\'\'` sửa được riêng ô tìm kiếm này, vì giá trị nằm giữa hai dấu nháy.'),
    state: [linesPanel('escaped', 'api', L('Quoted position', 'Vị trí nằm trong dấu nháy'), [select(`account_id = ${LINH_ACCOUNT} AND customer = '${doubleQuotes(CLASSIC)}'`)])],
  });
  t.hop('api', 'db', { title: same(select(`account_id = ${LINH_ACCOUNT} AND id = ${doubleQuotes(NUMERIC)}`)), detail: L('Another endpoint compares a number, so its value is not between quotes. There is no quote to double, and the helper returns the input unchanged.', 'Một endpoint khác so sánh một con số, nên giá trị của nó không nằm trong dấu nháy. Không có dấu nháy nào để nhân đôi, và hàm phụ trả lại nguyên đầu vào.') });
  t.hop('db', 'api', { status: 'error', title: { en: `${numeric.rows.length} rows from ${accounts(numeric)} accounts`, vi: `${numeric.rows.length} dòng từ ${accounts(numeric)} tài khoản` }, detail: L('Escaping depends on the position, the database and its settings, and on nobody ever forgetting the call. Data is still being mixed into code.', 'Việc escape phụ thuộc vào vị trí, vào loại database và cấu hình của nó, và vào việc không ai được quên gọi hàm. Dữ liệu vẫn đang bị trộn vào mã.') });

  // Bound parameters.
  const boundBrien = runWhere(BOUND_WHERE, [LINH_ACCOUNT, innocent]);
  const boundClassic = runWhere(BOUND_WHERE, [LINH_ACCOUNT, CLASSIC]);
  t.phase(L('Bound parameters', 'Tham số được bind'));
  t.hop('api', 'db', {
    title: same(`Parse: ${select(BOUND_WHERE)}`),
    detail: L('The query text is a constant. The database parses it first and fixes its structure before it sees any value.', 'Nội dung truy vấn là một hằng số. Database phân tích nó trước và chốt cấu trúc trước khi nhìn thấy bất kỳ giá trị nào.'),
    state: [linesPanel('bound-code', 'api', L('After: placeholders', 'Sau: dùng placeholder'), ["const sql = 'SELECT * FROM invoices WHERE account_id = $1 AND customer = $2';", 'await db.query(sql, [session.accountId, req.query.customer]);'])],
  });
  t.hop('api', 'db', { title: same(`Bind: $1 = ${LINH_ACCOUNT}, $2 = ${CLASSIC}`), detail: L('The value travels in a separate message, with its length. It is compared as text and never parsed as SQL, so nothing needs escaping.', 'Giá trị đi trong một message riêng, kèm độ dài của nó. Nó được so sánh như văn bản và không bao giờ bị phân tích như SQL, nên không cần escape gì cả.') });
  t.hop('db', 'api', { status: 'success', title: { en: `${boundClassic.rows.length} rows: no customer has that name`, vi: `${boundClassic.rows.length} dòng: không khách hàng nào có tên đó` }, detail: L('The same characters are now just an odd name.', 'Vẫn những ký tự ấy, giờ chỉ là một cái tên kỳ lạ.'), state: [resultPanel('bound-rows', boundClassic)] });
  t.hop('api', 'db', { title: same(`Bind: $1 = ${LINH_ACCOUNT}, $2 = ${innocent}`), detail: L('And the customer who broke the first version works too.', 'Và khách hàng từng làm hỏng phiên bản đầu tiên giờ cũng tìm được.') });
  t.hop('db', 'api', { status: 'success', title: { en: `${boundBrien.rows.length} row: ${boundBrien.rows[0]?.number ?? ''}`, vi: `${boundBrien.rows.length} dòng: ${boundBrien.rows[0]?.number ?? ''}` }, detail: L('The security fix and the bug fix are the same change.', 'Bản sửa bảo mật và bản sửa lỗi là cùng một thay đổi.'), state: [resultPanel('bound-brien', boundBrien)] });
  return t.build(
    { ok: true, code: 'bound', summary: L('Concatenation let the input rewrite the query, escaping by hand covered one position and missed the next, and bound parameters kept data as data everywhere.', 'Nối chuỗi để đầu vào viết lại câu truy vấn, tự escape chỉ che được một vị trí và bỏ sót vị trí kế tiếp, còn tham số được bind giữ dữ liệu là dữ liệu ở mọi nơi.') },
    { 'concat-error': broken.error ?? '', 'concat-rows': injected.rows.length, 'escaped-rows': escaped.rows.length, 'numeric-rows': numeric.rows.length, 'bound-rows': boundClassic.rows.length, 'bound-brien': boundBrien.rows.length },
  );
}

// --- Stored XSS and output encoding ---------------------------------------------------------

const REVIEW = 'Great book <script>alert(1)</script>';
const WEBSITE = 'javascript:alert(1)';
const NONCE = 'R4nd0mEXAMPLE';

export function outputEncoding(): Trace {
  const t = traceBuilder({
    id: 'security-owasp-xss',
    title: L('A review, rendered in two places', 'Một bài đánh giá, hiển thị ở hai chỗ'),
    nodes: [
      { id: 'author', kind: 'user', label: L('Reviewer', 'Người viết đánh giá'), caption: L('any registered account', 'bất kỳ tài khoản nào đã đăng ký'), position: { x: 0, y: 120 } },
      { id: 'shop', kind: 'server', label: L('Shop', 'Cửa hàng'), caption: 'shop.example', position: { x: 300, y: 120 } },
      { id: 'reader', kind: 'client', label: L('Another customer\'s browser', 'Trình duyệt của khách hàng khác'), caption: L('logged in at shop.example', 'đã đăng nhập tại shop.example'), position: { x: 600, y: 120 } },
    ],
    links: [
      { id: 'author-shop', a: 'author', b: 'shop', label: 'HTTPS' },
      { id: 'shop-reader', a: 'shop', b: 'reader', label: 'HTTPS' },
    ],
    lanes: ['author', 'shop', 'reader'],
  });
  const page = (body: string) => `<p class="review">${body}</p>`;
  const link = (href: string) => `<a href="${href}">Website</a>`;

  t.phase(L('Store', 'Lưu'));
  t.hop('author', 'shop', {
    title: same('POST /api/reviews'),
    detail: L('A review and a link to the reviewer\'s website. The shop stores both exactly as typed, and that is fine: `<` is a legitimate character in a review. The harm happens at output, so the defence belongs there.', 'Một bài đánh giá và một link tới website của người viết. Cửa hàng lưu cả hai y nguyên như đã gõ, và như vậy là ổn: `<` là ký tự hợp lệ trong một bài đánh giá. Tác hại xảy ra lúc hiển thị, nên phòng thủ phải nằm ở đó.'),
    state: [{ id: 'review', nodeId: 'shop', title: L('Stored review', 'Bài đánh giá đã lưu'), rows: [{ label: 'text', value: REVIEW }, { label: 'website', value: WEBSITE }] }],
  });

  const raw = scriptElements(page(REVIEW));
  t.phase(L('Raw output', 'Hiển thị thô'));
  t.hop('shop', 'reader', {
    title: same(page(REVIEW)),
    detail: L('The template inserts the text without encoding: `dangerouslySetInnerHTML`, `v-html`, `|safe`, or a string pasted into `innerHTML` all do this. (A `<script>` set through `innerHTML` does not run, but other markup with event handlers does.)', 'Template chèn văn bản mà không mã hoá: `dangerouslySetInnerHTML`, `v-html`, `|safe`, hay một chuỗi gán vào `innerHTML` đều làm việc này. (Thẻ `<script>` gán qua `innerHTML` không chạy, nhưng các thẻ khác có event handler thì có.)'),
    state: [linesPanel('raw-code', 'shop', L('Before', 'Trước'), ['<p class="review">{{ review.text | safe }}</p>'])],
  });
  t.local('reader', {
    status: 'error',
    title: { en: `${raw.length} script element created`, vi: `${raw.length} phần tử script được tạo ra` },
    detail: L('The HTML parser cannot tell the reviewer\'s characters from the shop\'s. The script runs with the origin `https://shop.example`, so it can do whatever this customer can do on the site. `HttpOnly` keeps it from reading the session cookie, not from using it.', 'Bộ phân tích HTML không phân biệt được ký tự của người viết đánh giá với ký tự của cửa hàng. Script chạy với origin `https://shop.example`, nên nó làm được mọi thứ mà khách hàng này làm được trên trang. `HttpOnly` ngăn nó đọc cookie phiên, chứ không ngăn nó dùng cookie đó.'),
    state: [{ id: 'dom-raw', nodeId: 'reader', title: L('What the browser built', 'Trình duyệt đã dựng gì'), rows: [{ label: 'p.review', value: 'Great book' }, { label: 'script', value: raw[0] ?? L('(none)', '(không có)'), changed: true }] }],
  });

  const encoded = page(encodeHtml(REVIEW));
  t.phase(L('Encoded for HTML', 'Mã hoá cho HTML'));
  t.hop('shop', 'reader', {
    title: same(encoded),
    detail: L('Encoding replaces `&`, `<`, `>`, `"` and `\'` with entities. React, Vue, Angular, Jinja2 with autoescape and Go\'s `html/template` do it by default; the work is mostly not switching it off.', 'Mã hoá thay `&`, `<`, `>`, `"` và `\'` bằng các entity. React, Vue, Angular, Jinja2 có bật autoescape và `html/template` của Go làm việc này mặc định; việc của bạn chủ yếu là đừng tắt nó đi.'),
    state: [linesPanel('encoded-code', 'shop', L('After', 'Sau'), ['<p class="review">{{ review.text }}</p>'])],
  });
  t.local('reader', {
    status: 'success',
    title: { en: `${scriptElements(encoded).length} script elements: the text is shown as typed`, vi: `${scriptElements(encoded).length} phần tử script: văn bản hiện ra đúng như đã gõ` },
    detail: L('The reader sees the characters `<script>` on the page. Nothing was removed or rejected.', 'Người đọc thấy các ký tự `<script>` trên trang. Không có gì bị xoá hay bị từ chối.'),
  });

  const encodedHref = encodeHtml(WEBSITE);
  t.phase(L('The same encoding, in a link', 'Cùng cách mã hoá ấy, trong một link'));
  t.hop('shop', 'reader', {
    status: 'error',
    title: same(link(encodedHref)),
    detail: { en: `HTML encoding left the value ${encodedHref === WEBSITE ? 'unchanged' : 'different'}: it contains none of the five characters. Inside \`href\` the browser goes on to interpret the text as a URL, and a \`javascript:\` URL runs code in the page when clicked.`, vi: `Mã hoá HTML ${encodedHref === WEBSITE ? 'để nguyên' : 'đã thay đổi'} giá trị này: nó không chứa ký tự nào trong năm ký tự kia. Bên trong \`href\`, trình duyệt còn diễn giải văn bản như một URL, và một URL \`javascript:\` sẽ chạy mã trong trang khi được bấm.` },
  });
  t.local('shop', {
    status: 'success',
    title: { en: `Scheme allow-list: ${safeHref(WEBSITE) === null ? 'link dropped' : 'link kept'}`, vi: `Allow-list scheme: ${safeHref(WEBSITE) === null ? 'bỏ link' : 'giữ link'}` },
    detail: L('A URL needs a check of its own: parse it, accept `https:` and `http:` only, and then encode it for the attribute. Each context has its own rule, and a value that crosses two contexts needs both.', 'Một URL cần bước kiểm tra riêng: phân tích nó, chỉ nhận `https:` và `http:`, rồi mới mã hoá cho thuộc tính. Mỗi ngữ cảnh có quy tắc riêng, và một giá trị đi qua hai ngữ cảnh thì cần cả hai.'),
    state: [linesPanel('href-code', 'shop', L('Check, then encode', 'Kiểm tra, rồi mã hoá'), ["const { protocol } = new URL(review.website, 'https://shop.example');", "const href = ['https:', 'http:'].includes(protocol) ? review.website : null;"])],
  });

  const csp = `script-src 'self' 'nonce-${NONCE}'`;
  const blocked = !scriptRuns(csp, { source: 'inline' });
  t.phase(L('Second layer: CSP', 'Lớp thứ hai: CSP'));
  t.hop('shop', 'reader', { title: same(`Content-Security-Policy: ${csp}`), detail: L('Suppose one old template still outputs reviews raw. The page now also says which scripts it meant to include: its own files, and inline scripts that carry this response\'s random nonce.', 'Giả sử một template cũ nào đó vẫn xuất bài đánh giá ở dạng thô. Giờ trang còn nói rõ nó định đưa vào những script nào: các file của chính nó, và các script inline mang nonce ngẫu nhiên của response này.') });
  t.local('reader', {
    status: blocked ? 'success' : 'error',
    title: blocked ? L('Injected script blocked', 'Script bị chèn đã bị chặn') : L('Injected script ran', 'Script bị chèn đã chạy'),
    detail: L('The reviewer cannot know the nonce, so the script element exists but does not run. CSP limits the damage of a missed encoding; it does not replace encoding, and the markup itself is still injected.', 'Người viết đánh giá không thể biết nonce, nên phần tử script có tồn tại nhưng không chạy. CSP hạn chế thiệt hại của một chỗ quên mã hoá; nó không thay được việc mã hoá, và bản thân đoạn markup vẫn bị chèn vào.'),
    state: [{ id: 'violation', nodeId: 'reader', title: L('Violation report', 'Báo cáo vi phạm'), rows: [{ label: 'blockedURL', value: 'inline' }, { label: 'effectiveDirective', value: 'script-src-elem' }, { label: 'disposition', value: 'enforce' }] }],
  });
  return t.build(
    { ok: true, code: 'encoded', summary: L('Raw output turned a review into code. Encoding for HTML fixed the text, a scheme check fixed the link, and CSP stopped what a forgotten template would still let through.', 'Hiển thị thô đã biến một bài đánh giá thành mã. Mã hoá cho HTML sửa phần văn bản, kiểm tra scheme sửa phần link, và CSP chặn thứ mà một template bị bỏ quên vẫn để lọt.') },
    { 'raw-scripts': raw.length, 'encoded-scripts': scriptElements(encoded).length, 'href-unchanged': encodedHref === WEBSITE, 'csp-blocked': blocked },
  );
}

// --- SSRF: a preview service that fetches URLs ----------------------------------------------

const ROLE_PATH = '/latest/meta-data/iam/security-credentials/';
const REBINDING_HOST = 'cdn.attacker.example';

/** Vietnamese keeps the range names and translates only "public". */
function addressKindVi(ip: string): string {
  const kind = addressKind(ip);
  return kind === 'public' ? 'công khai' : kind;
}

export function ssrfGuard(): Trace {
  const t = traceBuilder({
    id: 'security-owasp-ssrf',
    title: L('Where does the preview service connect?', 'Dịch vụ xem trước kết nối tới đâu?'),
    nodes: [
      { id: 'user', kind: 'user', label: L('User', 'Người dùng'), caption: L('pastes an image URL', 'dán một URL ảnh'), position: { x: 0, y: 140 } },
      { id: 'app', kind: 'server', label: L('Preview service', 'Dịch vụ xem trước'), caption: 'EC2 · 10.0.3.21', position: { x: 280, y: 140 } },
      { id: 'dns', kind: 'dns', label: L('DNS resolver', 'DNS resolver'), caption: '10.0.0.2', position: { x: 280, y: 320 } },
      { id: 'partner', kind: 'internet', label: L('Partner image host', 'Host ảnh của đối tác'), caption: `${PARTNER_HOST} · ${PARTNER_IP}`, position: { x: 580, y: 40 } },
      { id: 'imds', kind: 'service', label: L('Instance metadata', 'Metadata của instance'), caption: METADATA_IP, position: { x: 580, y: 240 } },
    ],
    links: [
      { id: 'user-app', a: 'user', b: 'app', label: 'HTTPS' },
      { id: 'app-dns', a: 'app', b: 'dns', label: 'UDP 53' },
      { id: 'app-partner', a: 'app', b: 'partner', label: 'HTTPS' },
      { id: 'app-imds', a: 'app', b: 'imds', label: 'HTTP, link-local' },
    ],
    lanes: ['user', 'app', 'dns', 'partner', 'imds'],
  });
  const submit = (url: string, detail: LocalizedText) => t.hop('user', 'app', { title: same(`POST /api/previews {"url":"${url}"}`), detail });

  const normal = preview('none', PARTNER_HOST);
  t.phase(L('The feature, working', 'Tính năng, khi chạy đúng'));
  submit(`https://${PARTNER_HOST}/p/1.jpg`, L('The service fetches an image so that the user does not have to upload it.', 'Dịch vụ tải ảnh về để người dùng khỏi phải tự upload.'));
  t.hop('app', 'dns', { title: same(`A? ${PARTNER_HOST}`), detail: { en: `The answer is \`${normal.lookups[0] ?? ''}\`, a ${addressKind(normal.lookups[0] ?? '')} address.`, vi: `Câu trả lời là \`${normal.lookups[0] ?? ''}\`, một địa chỉ ${addressKindVi(normal.lookups[0] ?? '')}.` } });
  t.hop('app', 'partner', { status: 'success', title: same('GET /p/1.jpg → 200 OK · image/jpeg'), detail: L('The request comes **from the server**: from its network position and with its network access. That is the point of the feature, and also the risk.', 'Yêu cầu xuất phát **từ server**: từ vị trí mạng của nó và với quyền truy cập mạng của nó. Đó là mục đích của tính năng, và cũng là rủi ro.') });

  const naked = preview('none', METADATA_IP);
  t.phase(L('No check: an address only the server can reach', 'Không kiểm tra: một địa chỉ chỉ server chạm tới được'));
  submit(`http://${METADATA_IP}${ROLE_PATH}`, L('The user names the link-local metadata address. From outside it leads nowhere; from the instance it answers.', 'Người dùng đưa vào địa chỉ metadata link-local. Từ bên ngoài nó không dẫn tới đâu cả; từ chính instance thì nó trả lời.'));
  t.hop('app', 'imds', { status: 'error', title: same(`GET ${ROLE_PATH} → ${naked.status} · preview-service-role`), detail: L('With IMDSv1 enabled, a plain `GET` is enough. The reply names the instance role, and the next path would return its temporary credentials. This is **server-side request forgery**: the user borrows the server\'s position.', 'Khi IMDSv1 còn bật, một `GET` đơn thuần là đủ. Câu trả lời nêu tên role của instance, và path kế tiếp sẽ trả về credential tạm thời của role đó. Đây là **server-side request forgery**: người dùng mượn vị trí của server.') });

  const rebound = preview('check-then-connect', REBINDING_HOST);
  t.phase(L('Check the name, then connect to the name', 'Kiểm tra tên, rồi kết nối theo tên'));
  submit(`http://${REBINDING_HOST}${ROLE_PATH}`, L('The service now refuses internal addresses. This name belongs to someone who also controls its DNS server.', 'Giờ dịch vụ từ chối các địa chỉ nội bộ. Tên miền này thuộc về một người cũng điều khiển luôn DNS server của nó.'));
  t.hop('app', 'dns', { status: 'info', title: { en: `Lookup 1, by the check: ${rebound.lookups[0] ?? ''}`, vi: `Lần tra 1, do bước kiểm tra: ${rebound.lookups[0] ?? ''}` }, detail: { en: `A ${addressKind(rebound.lookups[0] ?? '')} address, so the check passes.`, vi: `Một địa chỉ ${addressKindVi(rebound.lookups[0] ?? '')}, nên bước kiểm tra cho qua.` } });
  t.hop('app', 'dns', { status: 'error', title: { en: `Lookup 2, by the HTTP client: ${rebound.lookups[1] ?? ''}`, vi: `Lần tra 2, do HTTP client: ${rebound.lookups[1] ?? ''}` }, detail: L('The code passes the **name** to the HTTP client, which resolves it again, and a record with a TTL of 0 may answer differently. The address that was checked is not the address that is used.', 'Đoạn mã đưa **tên** cho HTTP client, và client tra lại lần nữa; một bản ghi có TTL bằng 0 có thể trả lời khác đi. Địa chỉ đã kiểm tra không phải là địa chỉ được dùng.') });
  t.hop('app', 'imds', { status: 'error', title: { en: `Connected to ${rebound.connected ?? ''}`, vi: `Đã kết nối tới ${rebound.connected ?? ''}` }, detail: L('A time-of-check to time-of-use gap. An HTTP redirect to an internal address opens the same gap when the client follows it by itself.', 'Một khoảng hở giữa lúc kiểm tra và lúc sử dụng (TOCTOU). Một HTTP redirect tới địa chỉ nội bộ cũng mở ra đúng khoảng hở đó khi client tự động đi theo.') });

  const literal = preview('pinned', METADATA_IP);
  const pinned = preview('pinned', PARTNER_HOST);
  const pinnedRebound = preview('pinned', REBINDING_HOST);
  t.phase(L('Resolve once, check, connect to that address', 'Tra một lần, kiểm tra, kết nối đúng địa chỉ đó'));
  t.local('app', {
    status: literal.refusedBecause ? 'success' : 'error',
    title: { en: `${METADATA_IP}: ${literal.refusedBecause ? 'refused, link-local' : 'fetched'}`, vi: `${METADATA_IP}: ${literal.refusedBecause ? 'từ chối, link-local' : 'đã tải'}` },
    detail: L('The check runs on the address the socket is about to use, and refuses loopback, private, link-local and other non-public ranges, for IPv4 and IPv6.', 'Bước kiểm tra chạy trên chính địa chỉ mà socket sắp dùng, và từ chối các dải loopback, private, link-local cùng các dải không công khai khác, cả IPv4 lẫn IPv6.'),
    state: [
      {
        id: 'pinned',
        nodeId: 'app',
        title: L('Address checked and address used', 'Địa chỉ đã kiểm tra và địa chỉ được dùng'),
        columns: ['host', L('checked', 'đã kiểm tra'), L('connected', 'đã kết nối'), L('lookups', 'số lần phân giải')],
        rows: [
          [REBINDING_HOST, rebound.checked ?? '—', rebound.connected ?? '—', L(`${rebound.lookups.length} (check, then connect)`, `${rebound.lookups.length} (kiểm tra, rồi kết nối)`)],
          [REBINDING_HOST, pinnedRebound.checked ?? '—', pinnedRebound.connected ?? '—', L(`${pinnedRebound.lookups.length} (pinned)`, `${pinnedRebound.lookups.length} (đã ghim)`)],
          [PARTNER_HOST, pinned.checked ?? '—', pinned.connected ?? '—', L(`${pinned.lookups.length} (pinned)`, `${pinned.lookups.length} (đã ghim)`)],
          [METADATA_IP, literal.checked ?? '—', literal.connected ?? L('refused', 'bị từ chối'), L(`${literal.lookups.length} (pinned)`, `${literal.lookups.length} (đã ghim)`)],
        ],
      },
    ],
  });
  t.hop('app', 'partner', { status: 'success', title: same(`connect ${pinned.connected ?? ''}:443 · SNI ${PARTNER_HOST}`), detail: L('The hostname is still used for `Host`, SNI and certificate verification. Redirects are switched off, or every hop goes through the same check.', 'Hostname vẫn được dùng cho `Host`, SNI và việc kiểm tra chứng chỉ. Redirect bị tắt, hoặc mỗi chặng đều phải qua đúng bước kiểm tra này.') });

  const listed = preview('allow-list', REBINDING_HOST);
  t.phase(L('Allow-list, when the destinations are known', 'Allow-list, khi biết trước các đích đến'));
  t.local('app', {
    status: listed.refusedBecause === 'host-not-allowed' ? 'success' : 'error',
    title: { en: `${REBINDING_HOST}: not on the list, no lookup`, vi: `${REBINDING_HOST}: không có trong danh sách, không tra DNS` },
    detail: L('If images only ever come from partners, name the partners and compare the whole hostname exactly. This is the strongest option and the simplest to reason about. Keep the pinning as well.', 'Nếu ảnh chỉ đến từ các đối tác, hãy liệt kê các đối tác và so khớp chính xác toàn bộ hostname. Đây là lựa chọn mạnh nhất và dễ suy luận nhất. Vẫn giữ việc ghim địa chỉ.'),
    state: [{ id: 'allow', nodeId: 'app', title: L('Allowed hosts', 'Các host được phép'), rows: ALLOWED_HOSTS.map((host, index) => ({ label: String(index + 1), value: host })) }],
  });

  const v2 = preview('none', METADATA_IP, true);
  t.phase(L('Second layer: IMDSv2 required', 'Lớp thứ hai: bắt buộc IMDSv2'));
  t.hop('app', 'imds', { title: same(`GET ${ROLE_PATH}`), detail: L('Suppose another service still has the first version of the code.', 'Giả sử một dịch vụ khác vẫn còn chạy phiên bản mã đầu tiên.') });
  t.hop('imds', 'app', { status: v2.status === 401 ? 'success' : 'error', title: same(`${v2.status} Unauthorized`), detail: L('With `HttpTokens=required`, the service wants a token obtained by a `PUT` with a special header, which a feature that only issues `GET` requests cannot send. It protects the metadata service only: internal admin pages and databases still depend on the check in the code and on egress rules.', 'Với `HttpTokens=required`, dịch vụ này đòi một token lấy được bằng một `PUT` kèm header đặc biệt, thứ mà một tính năng chỉ biết gửi `GET` không gửi được. Nó chỉ bảo vệ dịch vụ metadata: các trang quản trị nội bộ và database vẫn phụ thuộc vào bước kiểm tra trong mã và vào luật egress.') });
  return t.build(
    { ok: true, code: 'pinned', summary: L('Checking a name is not checking a connection. The service ended up resolving once, checking that address, connecting to it, and naming its partners; IMDSv2 covers what slips past.', 'Kiểm tra một cái tên không phải là kiểm tra một kết nối. Cuối cùng dịch vụ tra DNS một lần, kiểm tra địa chỉ đó, kết nối đúng tới nó, và liệt kê các đối tác; IMDSv2 đỡ phần lọt qua.') },
    { 'naked-status': naked.status ?? 0, 'rebound-checked': rebound.checked ?? '', 'rebound-connected': rebound.connected ?? '', 'pinned-connected': pinnedRebound.connected ?? '', 'literal-refused': literal.refusedBecause ?? '', 'allow-list-refused': listed.refusedBecause ?? '', 'imdsv2-status': v2.status ?? 0 },
  );
}
