import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { canRead, canStoreOrders, featureWorks, requestsFor, SHOP, visitorTextIsParsed, type DbUser, type Handling } from './oracle';

/**
 * Lab: three places where text from outside meets a query. Two can be repaired
 * today; the third belongs to a report page that is replaced next quarter. The
 * learner decides how queries are built, what a lost query may see, and how
 * anyone would notice.
 */

interface Settings {
  lookup: Handling;
  sort: Handling;
  dbUser: DbUser;
  /** Milliseconds; 0 switches the limit off, as PostgreSQL does. */
  timeout: number;
  filter: 'off' | 'log' | 'block';
  watch: 'none' | 'errors' | 'per-visitor';
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    lookup: pick(config.lookup, ['concat', 'escape', 'parameter'], 'concat'),
    sort: pick(config.sort, ['concat', 'escape', 'parameter', 'allow-list'], 'concat'),
    dbUser: pick(config.dbUser, ['owner', 'read-only', 'scoped'], 'owner'),
    timeout: Number(config.timeout),
    filter: pick(config.filter, ['off', 'log', 'block'], 'off'),
    watch: pick(config.watch, ['none', 'errors', 'per-visitor'], 'none'),
  };
}

/** The slowest query the shop really needs. */
export const REPORT_MS = 1_200;
/** Database connections of the shop, and how many the stranger keeps busy at once. */
const POOL = 20;
const PARALLEL = 20;
/** How long the stranger asks the database to sleep per question. */
const SLEEP_MS = 5_000;
/** A customer at the checkout gives up after waiting this long for a connection. */
export const PATIENCE_MS = 2_000;
/** Forty vouchers of twelve characters. */
export const ATTACK_REQUESTS = requestsFor(40 * 12);

export interface Judgement {
  lookupLeaks: boolean;
  sortLeaks: boolean;
  sortWorks: boolean;
  reportReads: { customers: boolean; vouchers: boolean };
  ordersStored: boolean;
  reportFinishes: boolean;
  waitMs: number;
  customersBlocked: number;
  noticed: boolean;
}

export function judgeShop(config: LabConfig): Judgement {
  const settings = read(config);
  const held = settings.timeout > 0 ? Math.min(SLEEP_MS, settings.timeout) : SLEEP_MS;
  return {
    // A filter in front changes the wording of an attack, not what the query does with it.
    lookupLeaks: visitorTextIsParsed(settings.lookup, 'number'),
    sortLeaks: visitorTextIsParsed(settings.sort, 'identifier'),
    sortWorks: featureWorks(settings.sort, 'identifier'),
    reportReads: { customers: canRead(settings.dbUser, 'customers'), vouchers: canRead(settings.dbUser, 'vouchers') },
    ordersStored: canStoreOrders(settings.dbUser),
    reportFinishes: settings.timeout === 0 || settings.timeout > REPORT_MS,
    // With every connection asleep, the next customer waits for the first one to wake up.
    waitMs: PARALLEL >= POOL ? held : 0,
    customersBlocked: settings.filter === 'block' ? 23 : 0,
    // Questions of this kind are valid SQL, so the error log stays empty.
    noticed: settings.watch === 'per-visitor',
  };
}

export const closeTheChannelLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Leave a stranger with nothing to ask, limit what the one page you cannot repair may see, and notice the attempt.', 'Không để người lạ còn gì để hỏi, giới hạn những gì trang duy nhất chưa sửa được có thể nhìn thấy, và phát hiện ra lần thử đó.'),
  brief: L(
    `Three pages of \`${SHOP}\` put text from the address line into a query: the order status page takes a **number**, the product list takes the name of the **column** to sort by, and an old report page does whatever its author thought of in 2019. You can change the first two today. The report page is replaced next quarter, and until then it stays as it is. A stranger tries all three at night, with questions that are answered by a difference in the page or by a delay of ${SLEEP_MS / 1000} seconds, ${PARALLEL} at a time. The shop has ${POOL} database connections, and its slowest honest query takes ${REPORT_MS} ms.`,
    `Ba trang của \`${SHOP}\` đưa văn bản từ thanh địa chỉ vào câu truy vấn: trang trạng thái đơn hàng nhận một **con số**, danh sách sản phẩm nhận tên **cột** dùng để sắp xếp, và một trang báo cáo cũ làm đủ thứ mà tác giả nghĩ ra hồi 2019. Hai trang đầu bạn sửa được ngay hôm nay. Trang báo cáo sẽ được thay vào quý sau, từ giờ tới đó phải để nguyên. Ban đêm, một người lạ thử cả ba, bằng những câu hỏi được trả lời qua khác biệt trên trang hoặc qua độ trễ ${SLEEP_MS / 1000} giây, mỗi lượt ${PARALLEL} câu. Cửa hàng có ${POOL} kết nối cơ sở dữ liệu, và câu truy vấn chính đáng chậm nhất mất ${REPORT_MS} ms.`,
  ),
  params: [
    {
      id: 'lookup',
      kind: 'select',
      label: L('Order status: the number', 'Trạng thái đơn hàng: con số'),
      options: [
        { value: 'concat', label: L('pasted into the query', 'ghép thẳng vào truy vấn') },
        { value: 'escape', label: L('pasted in after escaping quotes', 'escape dấu nháy rồi ghép vào') },
        { value: 'parameter', label: L('bound as a parameter', 'bind thành tham số') },
      ],
      default: 'concat',
    },
    {
      id: 'sort',
      kind: 'select',
      label: L('Product list: the sort column', 'Danh sách sản phẩm: cột sắp xếp'),
      options: [
        { value: 'concat', label: L('pasted into the query', 'ghép thẳng vào truy vấn') },
        { value: 'escape', label: L('pasted in after escaping quotes', 'escape dấu nháy rồi ghép vào') },
        { value: 'parameter', label: L('bound as a parameter', 'bind thành tham số') },
        { value: 'allow-list', label: L('looked up in a list of three columns', 'tra trong danh sách ba cột') },
      ],
      default: 'concat',
    },
    {
      id: 'dbUser',
      kind: 'select',
      label: L('The pages connect to the database as', 'Các trang kết nối cơ sở dữ liệu bằng'),
      options: [
        { value: 'owner', label: L('the owner of all tables', 'chủ sở hữu mọi bảng') },
        { value: 'read-only', label: L('one user that may read every table and change nothing', 'một user đọc được mọi bảng và không sửa được gì') },
        { value: 'scoped', label: L('one user per page, with rights to what that page needs', 'mỗi trang một user, chỉ có quyền với thứ trang đó cần') },
      ],
      default: 'owner',
    },
    { id: 'timeout', kind: 'number', label: same('statement_timeout'), help: L('0 means no limit, which is the default of PostgreSQL.', '0 nghĩa là không giới hạn, cũng là mặc định của PostgreSQL.'), min: 0, max: 10_000, step: 250, unit: 'ms', default: 0 },
    {
      id: 'filter',
      kind: 'select',
      label: L('Web application firewall, SQL rules', 'Web application firewall, nhóm quy tắc SQL'),
      options: [
        { value: 'off', label: L('off', 'tắt') },
        { value: 'log', label: L('log matches, block nothing', 'ghi log khi khớp, không chặn') },
        { value: 'block', label: L('block every match', 'chặn mọi yêu cầu khớp') },
      ],
      default: 'off',
    },
    {
      id: 'watch',
      kind: 'select',
      label: L('An alarm rings on', 'Chuông báo reo khi'),
      options: [
        { value: 'none', label: L('nothing', 'không có gì') },
        { value: 'errors', label: L('SQL errors in the database log', 'có lỗi SQL trong log cơ sở dữ liệu') },
        { value: 'per-visitor', label: L('one visitor calling one page far more often than anyone else', 'một khách gọi một trang nhiều hơn hẳn mọi người khác') },
      ],
      default: 'none',
    },
  ],
  simulate(config) {
    const settings = read(config);
    const result = judgeShop(config);
    const t = traceBuilder({
      id: 'hacking-close-the-channel',
      title: L('One night, three pages', 'Một đêm, ba trang web'),
      nodes: [
        { id: 'stranger', kind: 'user', label: L('Stranger', 'Người lạ'), caption: '203.0.113.90', position: { x: 0, y: 0 } },
        { id: 'customer', kind: 'client', label: L('Customers', 'Khách hàng'), position: { x: 0, y: 240 } },
        { id: 'waf', kind: 'firewall', label: L('Request filter', 'Bộ lọc request'), caption: settings.filter, position: { x: 240, y: 120 } },
        { id: 'app', kind: 'service', label: L('Shop', 'Cửa hàng'), caption: SHOP, position: { x: 480, y: 120 } },
        { id: 'db', kind: 'database', label: L('Database', 'Cơ sở dữ liệu'), caption: settings.dbUser, position: { x: 720, y: 120 } },
      ],
      links: [
        { id: 'stranger-waf', a: 'stranger', b: 'waf', label: 'HTTPS' },
        { id: 'customer-waf', a: 'customer', b: 'waf', label: 'HTTPS' },
        { id: 'waf-app', a: 'waf', b: 'app', label: 'HTTP' },
        { id: 'app-db', a: 'app', b: 'db', label: 'SQL' },
      ],
      lanes: ['stranger', 'customer', 'waf', 'app', 'db'],
    });
    const asked = (title: string, detail: LocalizedText) => {
      t.hop('stranger', 'waf', { title: same(title), detail });
      t.hop('waf', 'app', { title: settings.filter === 'block' ? L('First wording blocked, second one passes', 'Cách viết đầu bị chặn, cách thứ hai lọt qua') : L('Passed on', 'Cho qua'), detail: settings.filter === 'block' ? L('A filter knows phrases. The same question can be put in other words, so this costs the stranger some time and nothing else.', 'Bộ lọc chỉ biết các cụm từ. Cùng một câu hỏi có thể diễn đạt khác đi, nên người lạ chỉ mất thêm chút thời gian.') : L('The filter does not stop requests in this mode.', 'Ở chế độ này bộ lọc không chặn request nào.') });
    };

    t.phase(L('Order status', 'Trạng thái đơn hàng'));
    asked('GET /order-status?id=…', L('A number, followed by a condition.', 'Một con số, theo sau là một điều kiện.'));
    t.hop('app', 'db', result.lookupLeaks
      ? { status: 'error', title: L('The condition is evaluated', 'Điều kiện được tính'), detail: settings.lookup === 'escape' ? L('There are no quotes around a number, so there is nothing to escape. The text is SQL as before.', 'Quanh con số không có dấu nháy, nên chẳng có gì để escape. Văn bản đó vẫn là SQL như cũ.') : L('The database cannot tell your part of the text from the part of the stranger.', 'Cơ sở dữ liệu không phân biệt được phần văn bản của bạn với phần của người lạ.') }
      : { status: 'success', title: L('One value, refused as a number', 'Một giá trị, bị từ chối vì không phải số'), detail: L('A true and a false condition get the same answer.', 'Điều kiện đúng hay sai đều nhận cùng một câu trả lời.') });

    t.phase(L('Product list', 'Danh sách sản phẩm'));
    asked('GET /products?sort=…', L('Instead of a column name, an expression that sorts one way for yes and the other way for no.', 'Thay cho tên cột là một biểu thức: sắp theo cách này nếu có, theo cách kia nếu không.'));
    t.hop('app', 'db', result.sortLeaks
      ? { status: 'error', title: L('The order of the list is the answer', 'Thứ tự danh sách chính là câu trả lời'), detail: L('Every request shows the same products. Which one comes first is one bit about a table the page never mentions.', 'Request nào cũng hiện cùng các sản phẩm. Sản phẩm nào đứng đầu chính là một bit thông tin về một bảng mà trang không hề nhắc tới.') }
      : result.sortWorks
        ? { status: 'success', title: same('ORDER BY name'), detail: L('The text was not in the list, so the page uses its default column. Nothing from outside reaches the query.', 'Văn bản không có trong danh sách nên trang dùng cột mặc định. Không có gì từ bên ngoài chạm tới câu truy vấn.') }
        : { status: 'error', title: same("ORDER BY $1"), detail: L('Safe, and broken: a bound value is a constant, and sorting by a constant changes nothing. Customers click on "price" and the list stays as it is.', 'An toàn, nhưng hỏng: giá trị được bind là một hằng số, và sắp xếp theo hằng số thì chẳng thay đổi gì. Khách bấm "giá" mà danh sách vẫn y nguyên.') });

    t.phase(L('The old report page', 'Trang báo cáo cũ'));
    asked('GET /reports/2019?filter=…', L('Known to be vulnerable, and it stays that way until next quarter.', 'Đã biết là có lỗ hổng, và sẽ còn như vậy tới quý sau.'));
    const personal = result.reportReads.customers || result.reportReads.vouchers;
    t.hop('app', 'db', { status: personal ? 'error' : 'success', title: personal ? L('Customers and vouchers can be read', 'Đọc được khách hàng và voucher') : same('42501 permission denied'), detail: personal ? L(`With this database user, ${ATTACK_REQUESTS} requests are enough for every voucher.`, `Với user cơ sở dữ liệu này, ${ATTACK_REQUESTS} request là đủ để lấy hết voucher.`) : L('The flaw is still there. All it can reach is the product data that the page publishes anyway.', 'Lỗ hổng vẫn còn đó. Nhưng nó chỉ với tới được dữ liệu sản phẩm mà trang vốn đã công khai.') });
    t.local('db', { status: result.waitMs > PATIENCE_MS ? 'error' : 'info', title: { en: `${PARALLEL} sleeping queries hold every connection for ${result.waitMs} ms`, vi: `${PARALLEL} truy vấn đang ngủ giữ mọi kết nối trong ${result.waitMs} ms` }, detail: L('A delay is not only a way to answer. It also occupies a connection. The timeout does not stop the questions, because a shorter delay works as well, but it keeps the shop open.', 'Độ trễ không chỉ là cách trả lời. Nó còn chiếm một kết nối. Timeout không chặn được các câu hỏi, vì độ trễ ngắn hơn cũng có tác dụng, nhưng nó giữ cho cửa hàng còn mở cửa.') });

    t.phase(L('Ordinary business', 'Việc kinh doanh bình thường'));
    t.hop('customer', 'waf', { status: result.customersBlocked > 0 ? 'error' : 'success', title: { en: `${result.customersBlocked} customers blocked`, vi: `${result.customersBlocked} khách bị chặn` }, detail: result.customersBlocked > 0 ? L('Reviews and addresses contain ordinary English words such as "select", "union" and "order by". The filter cannot tell them from SQL.', 'Bài đánh giá và địa chỉ có những từ tiếng Anh thông thường như "select", "union", "order by". Bộ lọc không phân biệt được chúng với SQL.') : L('Reviews, addresses and searches arrive.', 'Bài đánh giá, địa chỉ và tìm kiếm đều tới nơi.') });
    t.hop('app', 'db', { status: result.ordersStored && result.reportFinishes ? 'success' : 'error', title: L('Store orders, run the monthly report', 'Lưu đơn hàng, chạy báo cáo tháng'), detail: !result.ordersStored ? L('This user may not write, so nobody can order anything.', 'User này không được ghi, nên không ai đặt hàng được.') : !result.reportFinishes ? L(`The monthly report needs ${REPORT_MS} ms and is cancelled every time.`, `Báo cáo tháng cần ${REPORT_MS} ms và lần nào cũng bị huỷ.`) : L('Both work.', 'Cả hai đều chạy.') });
    t.local('app', { status: result.noticed ? 'success' : 'error', title: result.noticed ? L('Alarm: one visitor, one page, thousands of requests', 'Báo động: một khách, một trang, hàng nghìn request') : L('Nobody notices', 'Không ai nhận ra'), detail: result.noticed ? L('Bit by bit is slow, and slow means many requests. That is the one thing this attack cannot hide.', 'Lấy từng bit thì chậm, mà chậm nghĩa là rất nhiều request. Đó là thứ duy nhất kiểu tấn công này không giấu được.') : settings.watch === 'errors' ? L('On the page that leaks, every question is valid SQL. The error log has nothing to say about it.', 'Ở trang bị lộ, câu hỏi nào cũng là SQL hợp lệ. Log lỗi chẳng có gì để nói.') : L('The requests are in the log, and nobody counts them.', 'Các request nằm cả trong log, mà không ai đếm.') });

    const ok = !result.lookupLeaks && !result.sortLeaks && result.sortWorks && !personal && result.ordersStored && result.reportFinishes && result.waitMs <= PATIENCE_MS && result.customersBlocked === 0 && result.noticed;
    return t.build(
      { ok, code: ok ? 'nothing-to-ask' : 'still-answering', summary: ok ? L('Two pages answer no questions, the third knows nothing worth asking, and somebody was woken up.', 'Hai trang không trả lời câu hỏi nào, trang thứ ba không biết gì đáng hỏi, và đã có người được đánh thức.') : L('At least one page still gives something away, or the shop no longer does its job.', 'Ít nhất một trang vẫn để lộ thứ gì đó, hoặc cửa hàng không còn làm được việc của mình.') },
      { lookupLeaks: result.lookupLeaks, sortLeaks: result.sortLeaks, sortWorks: result.sortWorks, reportReadsPersonalData: personal, ordersStored: result.ordersStored, reportFinishes: result.reportFinishes, waitMs: result.waitMs, customersBlocked: result.customersBlocked, noticed: result.noticed },
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'lookup', label: L('The order status page answers no foreign questions', 'Trang trạng thái đơn hàng không trả lời câu hỏi lạ nào'), passed: facts.lookupLeaks === false },
      { id: 'sort', label: L('The product list answers none either, and still sorts', 'Danh sách sản phẩm cũng vậy, mà vẫn sắp xếp được'), passed: facts.sortLeaks === false && facts.sortWorks === true },
      { id: 'report', label: L('The old report page cannot reach customers or vouchers', 'Trang báo cáo cũ không với tới được khách hàng hay voucher'), passed: facts.reportReadsPersonalData === false },
      { id: 'open', label: L(`Nobody waits longer than ${PATIENCE_MS} ms for a connection`, `Không ai phải chờ kết nối quá ${PATIENCE_MS} ms`), passed: Number(facts.waitMs) <= PATIENCE_MS, detail: same(`${facts.waitMs} ms`) },
      { id: 'business', label: L('Orders are stored, the report finishes, no customer is blocked', 'Đơn hàng được lưu, báo cáo chạy xong, không khách nào bị chặn'), passed: facts.ordersStored === true && facts.reportFinishes === true && facts.customersBlocked === 0 },
      { id: 'noticed', label: L('Somebody is told about the attempt', 'Có người được báo về lần thử này'), passed: facts.noticed === true },
    ];
  },
};
