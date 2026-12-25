import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { canRead, featureWorks, QUESTIONS_PER_CHARACTER, requestsFor, SHOP, visitorTextIsParsed, type DbUser, type Handling } from './oracle';

/**
 * Challenge: vouchers are redeemed by people who never received them. There is
 * no error, no unusual page and no blocked request; only the statistics of the
 * database and one busy visitor say where the codes went.
 */

const STRANGER = '203.0.113.90';
const VOUCHERS = 40;
const VOUCHER_LENGTH = 12;
export const NIGHT_REQUESTS = requestsFor(VOUCHERS * VOUCHER_LENGTH);
const BLOCKED_BY_FILTER = 6;

export type QuietFix = 'filter-rule' | 'generic-errors' | 'timeout' | 'read-only-user' | 'bind-sort' | 'allow-list';

export interface ProductPage {
  sort: Handling;
  dbUser: DbUser;
  filterRules: 'standard' | 'strict';
  timeoutMs: number;
  errorPage: 'detailed' | 'generic';
}

export function pageAfter(fix?: string): ProductPage {
  const now: ProductPage = { sort: 'escape', dbUser: 'owner', filterRules: 'standard', timeoutMs: 0, errorPage: 'detailed' };
  switch (fix) {
    case 'filter-rule':
      return { ...now, filterRules: 'strict' };
    case 'generic-errors':
      return { ...now, errorPage: 'generic' };
    case 'timeout':
      return { ...now, timeoutMs: 1000 };
    case 'read-only-user':
      return { ...now, dbUser: 'read-only' };
    case 'bind-sort':
      return { ...now, sort: 'parameter' };
    case 'allow-list':
      return { ...now, sort: 'allow-list' };
    default:
      return now;
  }
}

/** Filter, error page and timeout appear nowhere in here, because the answer is the order of a list. */
export const inspectPage = (page: ProductPage) => ({
  vouchersLeak: visitorTextIsParsed(page.sort, 'identifier') && canRead(page.dbUser, 'vouchers'),
  sortWorks: featureWorks(page.sort, 'identifier'),
});

const CODE: Record<Handling, string> = {
  concat: 'db.query(`SELECT id, name, price FROM products ORDER BY ${req.query.sort}`)',
  escape: 'db.query(`SELECT id, name, price FROM products ORDER BY ${escapeQuotes(req.query.sort)}`)',
  parameter: "db.query('SELECT id, name, price FROM products ORDER BY $1', [req.query.sort])",
  'allow-list': 'db.query(`SELECT id, name, price FROM products ORDER BY ${SORT_COLUMNS.get(req.query.sort) ?? "name"}`)',
};

function run(fix?: string): Trace {
  const page = pageAfter(fix);
  const found = inspectPage(page);
  const t = traceBuilder({
    id: fix ? `hacking-quiet-night-${fix}` : 'hacking-quiet-night',
    title: L('A night in the product list', 'Một đêm trong danh sách sản phẩm'),
    nodes: [
      { id: 'stranger', kind: 'user', label: L('Busy visitor', 'Vị khách bận rộn'), caption: STRANGER, position: { x: 0, y: 0 } },
      { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), position: { x: 0, y: 220 } },
      { id: 'app', kind: 'service', label: L('Product list', 'Danh sách sản phẩm'), caption: SHOP, position: { x: 320, y: 110 } },
      { id: 'db', kind: 'database', label: L('Database', 'Cơ sở dữ liệu'), position: { x: 640, y: 110 } },
    ],
    links: [
      { id: 'stranger-app', a: 'stranger', b: 'app', label: 'HTTPS' },
      { id: 'customer-app', a: 'customer', b: 'app', label: 'HTTPS' },
      { id: 'app-db', a: 'app', b: 'db', label: 'SQL' },
    ],
    lanes: ['stranger', 'customer', 'app', 'db'],
  });
  t.phase(L('At night', 'Ban đêm'));
  t.hop('stranger', 'app', { title: same('GET /products?sort=…'), detail: L('A request for the list of products, like thousands of others.', 'Một request xin danh sách sản phẩm, giống hàng nghìn request khác.') });
  if (fix) t.local('app', { title: L('The changed page', 'Trang đã được sửa'), detail: L('This is how the list is put together from now on.', 'Từ giờ danh sách được ghép như thế này.'), state: [{ id: 'code', nodeId: 'app', title: L('The query', 'Câu truy vấn'), rows: [[CODE[page.sort]]] }] });
  if (found.vouchersLeak) {
    t.hop('app', 'stranger', { status: 'error', title: L('200 OK, twelve products', '200 OK, mười hai sản phẩm'), detail: L('The page is complete and correct. The visitor only looks at which product comes first.', 'Trang đầy đủ và chính xác. Vị khách chỉ nhìn xem sản phẩm nào đứng đầu.') });
    t.local('stranger', { status: 'error', title: { en: `${NIGHT_REQUESTS} requests later: ${VOUCHERS} voucher codes`, vi: `Sau ${NIGHT_REQUESTS} request: ${VOUCHERS} mã voucher` }, detail: L('In the morning they are redeemed, before the customers have opened their e-mail.', 'Sáng ra chúng bị đem đi dùng, trước khi khách hàng kịp mở e-mail.') });
  } else {
    t.hop('app', 'stranger', { status: 'success', title: L('200 OK, always in the same order', '200 OK, lúc nào cũng cùng một thứ tự'), detail: L('Whatever the visitor writes there, the answer does not depend on it.', 'Khách viết gì vào đó thì câu trả lời cũng không phụ thuộc vào nó.') });
  }
  t.phase(L('In the daytime', 'Ban ngày'));
  t.hop('customer', 'app', { title: same('GET /products?sort=price'), detail: L('Somebody wants to see the cheapest products first.', 'Có người muốn xem sản phẩm rẻ nhất trước.') });
  t.hop('app', 'customer', found.sortWorks ? { status: 'success', title: L('Sorted by price', 'Đã sắp theo giá'), detail: L('The list does what it is there for.', 'Danh sách làm đúng việc của nó.') } : { status: 'error', title: L('Not sorted at all', 'Không hề được sắp xếp'), detail: L('The database sorts by the constant text "price", which is the same for every row.', 'Cơ sở dữ liệu sắp theo hằng chuỗi "price", vốn giống nhau ở mọi dòng.') });

  const ok = !found.vouchersLeak && found.sortWorks;
  const mark = (good: boolean) => (good ? '✓' : '✗');
  return t.build({ ok, code: ok ? 'silent' : found.vouchersLeak ? 'leaking' : 'sorting-broken', summary: { en: `Vouchers stay secret ${mark(!found.vouchersLeak)} · the list can be sorted ${mark(found.sortWorks)}`, vi: `Voucher vẫn được giữ kín ${mark(!found.vouchersLeak)} · danh sách sắp xếp được ${mark(found.sortWorks)}` } }, { ...found });
}

// --- Diagnostics, computed from the page as it stands -------------------------

const now = pageAfter();
const leaking = inspectPage(now).vouchersLeak;
const strange = leaking ? NIGHT_REQUESTS : 0;

function visitors(): string {
  const rows = [
    ['ADDRESS', 'REQUESTS', 'PAGE', '200', '4xx/5xx', 'BYTES'],
    [STRANGER, String(strange + BLOCKED_BY_FILTER), '/products', String(strange), String(BLOCKED_BY_FILTER), 'all 18412'],
    ['198.51.100.23', '61', '/products', '61', '0', '18412 to 18420'],
    ['192.0.2.140', '44', '/order-status', '43', '1', '2210 to 2304'],
  ];
  return rows.map((row) => [row[0]!.padEnd(15), row[1]!.padEnd(9), row[2]!.padEnd(14), row[3]!.padEnd(6), row[4]!.padEnd(8), row[5]!].join(' ')).join('\n');
}

const errors = () => ['level   count', 'ERROR       0', 'WARNING     2   (checkpoints are occurring too frequently)'].join('\n');

function statements(): string {
  const parsed = visitorTextIsParsed(now.sort, 'identifier');
  return [
    ' calls | mean_ms | rows/call | query',
    '-------+---------+-----------+------------------------------------------------------------',
    '  9120 |     0.8 |        12 | SELECT id, name, price FROM products ORDER BY name',
    ...(parsed ? [`${String(strange).padStart(6)} |     1.9 |        12 | SELECT id, name, price FROM products ORDER BY (CASE WHEN …`] : []),
    '  2048 |     0.9 |        12 | SELECT id, name, price FROM products ORDER BY price',
    '   377 |     0.4 |         1 | SELECT status FROM orders WHERE id = $1',
  ].join('\n');
}

const filterReport = () => [`rule set: SQL injection, ${now.filterRules}`, `blocked:  ${BLOCKED_BY_FILTER}  (all from ${STRANGER}, 01:02 to 01:04)`, `passed:   ${strange}  (same address, 01:05 to 04:41)`].join('\n');
const code = () => ['// products.ts, reviewed 2026-03-11: "input is escaped, ok"', CODE[now.sort]].join('\n');

function rights(): string {
  return ['role: shop_web', ...(['products', 'orders', 'customers', 'vouchers'] as const).map((table) => `  ${table.padEnd(10)} ${canRead(now.dbUser, table) ? 'SELECT, INSERT, UPDATE, DELETE' : '-'}`)].join('\n');
}

const FEEDBACK: Record<QuietFix, LocalizedText> = {
  'filter-rule': L(`The filter already stopped ${BLOCKED_BY_FILTER} attempts. Two minutes later the visitor had found another wording, and stricter rules only lengthen that search. They also start to block customers who write "select" in a review. Use the filter as an early warning, not as the repair.`, `Bộ lọc đã chặn ${BLOCKED_BY_FILTER} lần thử. Hai phút sau vị khách tìm được cách viết khác, và quy tắc chặt hơn chỉ kéo dài việc tìm đó. Chúng còn bắt đầu chặn cả khách viết chữ "select" trong bài đánh giá. Hãy dùng bộ lọc làm cảnh báo sớm, đừng coi nó là bản vá.`),
  'generic-errors': L('Sensible in general, but look at the log: there was not a single error. The answer was in the order of a perfectly normal list.', 'Nói chung là nên làm, nhưng hãy nhìn log: không có lấy một lỗi nào. Câu trả lời nằm ở thứ tự của một danh sách hoàn toàn bình thường.'),
  timeout: L('A timeout limits questions that are answered by waiting. These took about two milliseconds each.', 'Timeout chỉ hạn chế những câu hỏi được trả lời bằng cách chờ. Ở đây mỗi câu chỉ mất khoảng hai mili giây.'),
  'read-only-user': L('Nothing was changed in the database, so taking away the right to change does not help. Reading was enough. And the checkout, which writes orders with the same role, has a problem of its own now. The right idea is a role that cannot read the vouchers, as a second layer.', 'Trong cơ sở dữ liệu chẳng có gì bị sửa, nên lấy đi quyền sửa không giúp được gì. Chỉ đọc thôi đã đủ. Và phần thanh toán, vốn ghi đơn hàng bằng cùng role đó, giờ lại gặp chuyện riêng. Ý đúng phải là một role không đọc được voucher, làm lớp thứ hai.'),
  'bind-sort': L('The leak is closed, but so is the feature. A parameter is always a value, and a column name is not a value. The list is now sorted by a constant, which means not at all.', 'Lỗ rò đã bịt, nhưng tính năng cũng hỏng theo. Tham số luôn là một giá trị, còn tên cột thì không phải giá trị. Giờ danh sách được sắp theo một hằng số, tức là không sắp gì cả.'),
  'allow-list': L('The text of the visitor now only chooses between columns that you wrote down yourself. There is nothing left to ask, and sorting works. Next: void the vouchers, give the page a database role without access to them, and set an alarm on the number of requests per visitor.', 'Văn bản của khách giờ chỉ dùng để chọn giữa những cột do chính bạn viết sẵn. Không còn gì để hỏi, và việc sắp xếp vẫn chạy. Việc tiếp theo: huỷ các voucher, cho trang này một role cơ sở dữ liệu không chạm được tới chúng, và đặt cảnh báo theo số request của mỗi khách.'),
};

export const quietNight: ChallengeDefinition = {
  brief: L(
    `On Monday morning ${VOUCHERS} vouchers had been redeemed before their owners received the e-mail. The codes are random and are stored in one table only. No page of the shop displays them. The error log is empty, the web application firewall reports a quiet night, and the last review found that "all input is escaped".`,
    `Sáng thứ Hai, ${VOUCHERS} voucher đã bị dùng trước khi chủ của chúng nhận được e-mail. Các mã là ngẫu nhiên và chỉ lưu trong đúng một bảng. Không trang nào của cửa hàng hiển thị chúng. Log lỗi trống trơn, web application firewall báo một đêm yên tĩnh, và lần review gần nhất kết luận "mọi đầu vào đều đã được escape".`,
  ),
  objective: L('Nobody can learn anything about the vouchers through the shop, and customers can still sort the product list.', 'Không ai biết thêm được gì về voucher qua cửa hàng, và khách vẫn sắp xếp được danh sách sản phẩm.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'visitors', label: L('Busiest visitors of the night', 'Những khách bận rộn nhất trong đêm'), command: 'access-log top --by address,page --since 01:00', run: visitors },
    { id: 'errors', label: L('Database errors', 'Lỗi của cơ sở dữ liệu'), command: 'db-log summary --since 01:00', run: errors },
    { id: 'statements', label: L('Statement statistics', 'Thống kê câu lệnh'), command: 'SELECT … FROM pg_stat_statements ORDER BY calls DESC', run: statements },
    { id: 'filter', label: L('Report of the web application firewall', 'Báo cáo của web application firewall'), command: 'waf report --rules sqli --since 01:00', run: filterReport },
    { id: 'code', label: L('The code of the product list', 'Mã nguồn của danh sách sản phẩm'), command: 'grep -n "db.query" products.ts', run: code },
    { id: 'rights', label: L('What the shop may do in the database', 'Cửa hàng được làm gì trong cơ sở dữ liệu'), command: '\\dp', run: rights },
  ],
  fixes: [
    { id: 'filter-rule', label: L('Switch the SQL rules of the firewall from standard to strict', 'Chuyển nhóm quy tắc SQL của firewall từ standard sang strict') },
    { id: 'generic-errors', label: L('Replace detailed error pages by a generic one', 'Thay trang lỗi chi tiết bằng một trang lỗi chung') },
    { id: 'timeout', label: L('Set `statement_timeout` to one second', 'Đặt `statement_timeout` thành một giây') },
    { id: 'read-only-user', label: L('Let the shop connect as a user that may read everything and write nothing', 'Cho cửa hàng kết nối bằng một user đọc được mọi thứ và không ghi được gì') },
    { id: 'bind-sort', label: L('Pass the sort column as a bound parameter, `ORDER BY $1`', 'Truyền cột sắp xếp dưới dạng tham số, `ORDER BY $1`') },
    { id: 'allow-list', label: L('Look the sort column up in a fixed list, and fall back to `name`', 'Tra cột sắp xếp trong một danh sách cố định, không có thì dùng `name`') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as QuietFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(`Compare the number of requests of ${STRANGER} with everyone else. Which page is it, and what is always the same about the answers?`, `So số request của ${STRANGER} với mọi khách khác. Đó là trang nào, và các câu trả lời có điểm gì luôn giống nhau?`),
    L('The shop only ever sorts by a column. One line in the statement statistics sorts by something else.', 'Cửa hàng chỉ sắp xếp theo một cột. Có một dòng trong thống kê câu lệnh lại sắp theo thứ khác.'),
    L('Escaping protects text between quotes. Is there a quote around a column name? And can a column name be a parameter?', 'Escape bảo vệ văn bản nằm giữa hai dấu nháy. Quanh tên cột có dấu nháy không? Và tên cột có làm tham số được không?'),
  ],
  solution: L(
    `This was **blind SQL injection** through the sort column. The page put \`sort\` into \`ORDER BY\`. Escaping quotes did nothing there, because a column name is not between quotes. Each request sorted the list one way or the other, depending on a comparison with one character of a voucher. At most ${QUESTIONS_PER_CHARACTER} requests give away one character, so ${NIGHT_REQUESTS} requests cover ${VOUCHERS} codes of ${VOUCHER_LENGTH} characters. No error, no unusual page, only a number of requests that no person makes. The repair is an **allow-list**: the text from outside chooses from columns that the program has written itself. Values belong in bound parameters. As a second layer the page should connect as a role that cannot read vouchers at all, and as an alarm, count requests per visitor and page. \`pg_stat_statements\` shows the shape of a query that nobody on your team has written.`,
    `Đây là **blind SQL injection** qua cột sắp xếp. Trang đưa \`sort\` vào \`ORDER BY\`. Escape dấu nháy chẳng có tác dụng ở đó, vì tên cột không nằm giữa hai dấu nháy. Mỗi request sắp danh sách theo cách này hay cách kia, tuỳ vào kết quả so sánh với một ký tự của voucher. Tối đa ${QUESTIONS_PER_CHARACTER} request là lộ một ký tự, nên ${NIGHT_REQUESTS} request đủ cho ${VOUCHERS} mã dài ${VOUCHER_LENGTH} ký tự. Không có lỗi, không có trang nào lạ, chỉ có một số lượng request mà không con người nào tạo ra. Cách vá là **allow-list**: văn bản từ bên ngoài chỉ được chọn trong những cột do chính chương trình viết sẵn. Còn giá trị thì phải truyền bằng tham số. Lớp thứ hai là cho trang kết nối bằng một role hoàn toàn không đọc được voucher, và để báo động, hãy đếm số request theo từng khách và từng trang. \`pg_stat_statements\` cho thấy hình dạng của một câu truy vấn mà không ai trong nhóm bạn từng viết.`,
  ),
};
