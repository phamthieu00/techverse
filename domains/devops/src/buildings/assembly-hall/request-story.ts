import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type PacketField, type PacketLayer, type PacketTone, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { CPU, SQL } from './engine/flow';
import { PARTS } from './model/parts';
import type { PartId } from './model/plan';

/**
 * One customer opens a product page and orders. The same story on-premises and
 * in the cloud, and once more on-premises with a cache that does not know the
 * product. The time in the application comes from the constants of the engine;
 * the rest are typical times for a customer in the same country.
 */

export const INTRO: LocalizedText = L(
  'A customer of Paper Boat opens a product page and then orders a paper boat. Follow the request through every part and look at the panels: they show what each part knows at that moment and what it decides. Compare the two sides first. Then play the third variant, where the cache does not have the product, and see where the extra time goes.',
  'Một khách của Paper Boat mở trang sản phẩm rồi đặt mua một chiếc thuyền giấy. Hãy theo request qua từng phần và xem các bảng bên cạnh: chúng cho thấy mỗi phần đang biết gì và quyết định gì. Trước hết hãy so sánh hai bên. Sau đó chạy biến thể thứ ba, khi cache không có sản phẩm, để xem thời gian mất thêm ở đâu.',
);

const HOST = 'www.paperboat.example';
const PAGE = '/products/origami-boat';
const CUSTOMER = '198.51.100.200';
const EDGE = '198.51.100.10';
const FILTER = '198.51.100.70';
const SHOP = '203.0.113.10';
const VIRTUAL = '10.20.1.10';
const ORDER = '88214';

// --- Small helpers -------------------------------------------------------------------------------

const node = (id: string, part: PartId, label: LocalizedText, caption: Label, x: number, y: number): TraceNode => ({ id, kind: PARTS[part].glyph, label, caption, position: { x, y } });
const customer = (y: number): TraceNode => ({ id: 'browser', kind: 'client', label: L('Customer', 'Khách hàng'), caption: CUSTOMER, position: { x: 0, y } });
const link = (a: string, b: string, more: Partial<TraceLink> = {}): TraceLink => ({ id: `${a}-${b}`, a, b, ...more });

const field = (name: string, value: string, note?: LocalizedText): PacketField => ({ name, value, ...(note && { note }) });
const ip = (from: string, to: string): PacketLayer => ({ name: 'IPv4', summary: `${from} → ${to}`, fields: [field('source', from), field('destination', to)] });
const packet = (id: string, tone: PacketTone, summary: string, ...layers: PacketLayer[]): Packet => ({ id, tone, summary, layers });

/** Label and value pairs. */
const facts = (nodeId: string, id: string, title: LocalizedText, rows: [Label, Label, boolean?][]): StatePanel => ({ id, nodeId, title, rows: rows.map(([label, value, changed]) => ({ label, value, ...(changed && { changed }) })) });
const table = (nodeId: string, id: string, title: LocalizedText, columns: Label[], rows: Label[][]): StatePanel => ({ id, nodeId, title, columns, rows });
/** One cell per row is shown as it is, like the output of a tool. */
const lines = (nodeId: string, id: string, title: LocalizedText, head: string, rows: string[]): StatePanel => ({ id, nodeId, title, columns: [head], rows: rows.map((row) => [row]) });

const YES = L('yes', 'có');
const NO = L('no', 'không');

/** Notes how long each part of the way took, for the summary at the end. */
class Stopwatch {
  readonly laps: [Label, number][] = [];
  private last = 0;
  constructor(private readonly t: TraceBuilder) {}
  lap(name: Label): void {
    this.laps.push([name, this.t.now - this.last]);
    this.last = this.t.now;
  }
  get total(): number {
    return this.laps.reduce((sum, [, ms]) => sum + ms, 0);
  }
  panel(): StatePanel {
    return facts('browser', 'time', L('Where the time went', 'Thời gian đi đâu'), [...this.laps.map(([name, ms]): [Label, Label] => [name, `${ms} ms`]), [L('Together', 'Tổng cộng'), `${this.total} ms`, true]]);
  }
}

const LAPS = {
  dns: same('DNS'),
  handshake: same('TCP, TLS'),
  edge: same('CDN, WAF'),
  door: L('From the edge to the application', 'Từ vùng biên tới ứng dụng'),
  data: L('Data', 'Dữ liệu'),
  app: L('Application', 'Ứng dụng'),
  back: L('The way back', 'Đường về'),
};

// --- What is the same on both sides --------------------------------------------------------------

function lookup(t: TraceBuilder, watch: Stopwatch, answer: StatePanel, detail: LocalizedText): void {
  t.phase(L('Find the shop', 'Tìm cửa hàng'));
  t.hop('browser', 'dns', {
    duration: 6,
    title: L('Where is the shop?', 'Cửa hàng ở đâu?'),
    detail: L('The browser knows a name and needs an address. Its resolver has no fresh answer, so it asks the name servers of the shop.', 'Trình duyệt biết tên và cần địa chỉ. Resolver của nó không còn câu trả lời nào mới, nên nó hỏi máy chủ tên miền của cửa hàng.'),
    packet: packet('dns-query', 'dns', `A? ${HOST}`, { name: 'UDP', summary: '53', fields: [field('destination port', '53')] }, { name: 'DNS', summary: `A ${HOST}`, fields: [field('name', HOST), field('type', 'A', L('an IPv4 address, please', 'xin một địa chỉ IPv4'))] }),
  });
  t.hop('dns', 'browser', { duration: 6, title: L('An address at the edge', 'Một địa chỉ ở vùng biên'), detail, state: [answer] });
  watch.lap(LAPS.dns);
}

function handshake(t: TraceBuilder, watch: Stopwatch): void {
  t.phase(L('The edge', 'Vùng biên'));
  t.hop('browser', 'cdn', {
    duration: 16,
    title: L('TCP and TLS: two round trips', 'TCP và TLS: hai lượt đi về'),
    detail: L('One round trip for TCP, one for TLS 1.3, each 8 ms because the CDN has a location nearby. The certificate is checked here. If the shop had to answer from the other side of the world, this step alone would take half a second.', 'Một lượt cho TCP, một lượt cho TLS 1.3, mỗi lượt 8 ms vì CDN có một điểm gần đó. Chứng chỉ được kiểm tra ở đây. Nếu cửa hàng phải trả lời từ bên kia địa cầu, riêng bước này đã mất nửa giây.'),
    packet: packet('client-hello', 'tls', `ClientHello ${HOST}`, ip(CUSTOMER, EDGE), { name: 'TCP', summary: '443', fields: [field('destination port', '443')] }, { name: 'TLS', summary: 'ClientHello', fields: [field('server_name', HOST), field('supported_versions', 'TLS 1.3'), field('alpn', 'h2, http/1.1')] }),
  });
  watch.lap(LAPS.handshake);
}

const getPage = packet('get-page', 'http', `GET ${PAGE}`, ip(CUSTOMER, EDGE), {
  name: 'HTTP',
  summary: `GET ${PAGE}`,
  fields: [field(':authority', HOST), field('cookie', 'session=eyJhbGciOi…', L('a signed token that says who is asking', 'token có chữ ký, cho biết ai đang hỏi')), field('accept-encoding', 'br, gzip')],
});

const cdnPanel = (hit: string, miss: string): StatePanel =>
  table('cdn', 'edge-cache', L('What the CDN has', 'CDN đang có gì'), [L('Request', 'Request'), L('Result', 'Kết quả'), 'Cache-Control'], [
    ['/static/app.4f2c.js', hit, 'public, max-age=31536000'],
    ['/img/origami-boat-640.webp', hit, 'public, max-age=86400'],
    [PAGE, miss, 'private, no-store'],
  ]);

const verdict = (rules: [Label, Label][]): StatePanel => facts('waf', 'verdict', L('Verdict of the WAF', 'Phán quyết của WAF'), [...rules, [L('Decision', 'Quyết định'), 'ALLOW', true]]);

function tokenCheck(t: TraceBuilder): void {
  t.local('gateway', {
    duration: 3,
    title: L('Token valid, 14 of 300', 'Token hợp lệ, 14 trên 300'),
    detail: L('The gateway checks the signature with the public key of the login service. It does not have to ask anybody. The counter is kept in Redis, so that both gateways count together. Request number 301 in this minute would get a `429`.', 'Gateway kiểm tra chữ ký bằng khoá công khai của dịch vụ đăng nhập, không phải hỏi ai. Bộ đếm nằm trong Redis để cả hai gateway cùng đếm chung. Request thứ 301 trong phút này sẽ nhận `429`.'),
    state: [
      facts('gateway', 'token', L('The token', 'Token'), [['alg', 'RS256'], [L('signature', 'chữ ký'), L('valid', 'hợp lệ')], ['sub', 'customer-1042'], ['exp', L('in 41 minutes', 'còn 41 phút')], ['scope', 'shop:read shop:order']]),
      facts('gateway', 'rate', L('Requests of this customer', 'Số request của khách này'), [[L('this minute', 'trong phút này'), '14', true], [L('limit', 'giới hạn'), '300'], ['X-RateLimit-Remaining-Minute', '286']]),
    ],
  });
}

const toRedis = packet('mget', 'data', 'MGET product:4711 …', { name: 'RESP', summary: 'MGET', fields: [field('keys', 'product:4711 price:4711 session:9f2c cart:9f2c')] });

const keysPanel = (nodeId: string, found: boolean): StatePanel =>
  table(nodeId, 'keys', L('What the cache knows', 'Cache biết gì'), ['key', L('found', 'có'), 'TTL'], [
    ['product:4711', found ? YES : NO, found ? '41 s' : '-'],
    ['price:4711', YES, '12 s'],
    ['session:9f2c', YES, '1790 s'],
    ['cart:9f2c', YES, '1790 s'],
  ]);

function render(t: TraceBuilder, app: string, cached: boolean): void {
  t.phase(L('The answer', 'Câu trả lời'));
  t.local(app, {
    duration: cached ? CPU.readCached : CPU.read,
    title: L('The page is put together', 'Trang được ghép lại'),
    detail: cached
      ? L('Product, price, name and cart go into the template. Everything was in memory, so the processor needs about 12 ms.', 'Sản phẩm, giá, tên khách và giỏ hàng được đưa vào mẫu trang. Mọi thứ đều có sẵn trong bộ nhớ, nên bộ xử lý chỉ cần khoảng 12 ms.')
      : L('The same page, but the rows from the database first have to become objects, and the product is packed up for the cache. That is 20 ms of processor time instead of 12.', 'Vẫn trang đó, nhưng các dòng từ database phải được đổi thành đối tượng trước, và sản phẩm còn phải đóng gói để cất vào cache. Tốn 20 ms bộ xử lý thay vì 12.'),
  });
}

const pageAnswer = packet('page', 'http', '200 OK', { name: 'HTTP', summary: '200', fields: [field(':status', '200'), field('content-type', 'text/html; charset=utf-8'), field('content-encoding', 'br'), field('cache-control', 'private, no-store')] });

function pageIsThere(t: TraceBuilder, watch: Stopwatch, app: string): void {
  t.hop(app, 'browser', {
    duration: 12,
    status: 'success',
    title: same('200 OK, 10 KB'),
    detail: L('The answer goes back the same way through every part. The images and scripts that the page names come straight from the CDN and never reach the shop.', 'Câu trả lời đi ngược lại đúng con đường đó, qua từng phần. Ảnh và script mà trang nhắc tới được lấy thẳng từ CDN, không bao giờ tới cửa hàng.'),
    packet: pageAnswer,
  });
  watch.lap(LAPS.back);
  t.annotate({ state: [watch.panel()] });
}

const postOrder = packet('post-order', 'http', 'POST /api/orders', {
  name: 'HTTP',
  summary: 'POST /api/orders',
  fields: [field(':authority', HOST), field('content-type', 'application/json'), field('idempotency-key', '5b1d-77aa', L('a second click on the button does not become a second order', 'bấm nút lần thứ hai không thành đơn thứ hai'))],
});

function orderArrives(t: TraceBuilder, app: string, name: string): void {
  t.phase(L('The order', 'Đơn hàng'));
  t.hop('browser', app, {
    duration: 22,
    title: same('POST /api/orders'),
    detail: L('The order takes the same way through every part. The panel shows what is different this time. Another server gets it, and that does not matter: session and cart are in the cache, not on the first server.', 'Đơn hàng đi đúng con đường đó, qua từng phần. Bảng bên cạnh cho thấy lần này có gì khác. Một máy chủ khác nhận nó, và điều đó không quan trọng: phiên và giỏ hàng nằm trong cache, không nằm trên máy đầu tiên.'),
    packet: postOrder,
    state: [
      table(app, 'again', L('The same way, the second time', 'Vẫn con đường đó, lần thứ hai'), [L('Part', 'Phần'), L('This time', 'Lần này')], [
        ['DNS', L('answer still valid', 'câu trả lời còn hạn')],
        ['TCP, TLS', L('connection is still open', 'kết nối vẫn mở')],
        ['CDN', L('a POST is never kept', 'POST không bao giờ được giữ lại')],
        ['WAF', L('reads the body, too', 'đọc cả phần thân')],
        ['Gateway', L('order 3 of 10 in this minute', 'đơn thứ 3 trên 10 trong phút này')],
        [same('Load balancer'), L(`chose ${name}`, `đã chọn ${name}`)],
      ]),
    ],
  });
  t.local(app, {
    duration: CPU.write,
    title: L('Check cart and price', 'Kiểm tra giỏ hàng và giá'),
    detail: L('The application works out the price itself. Whatever the browser says about money is only a wish.', 'Ứng dụng tự tính lại giá. Những gì trình duyệt nói về tiền chỉ là mong muốn.'),
  });
}

const ORDER_SQL = [
  'BEGIN;',
  'UPDATE stock SET pieces = pieces - 1',
  '  WHERE product_id = 4711 AND pieces >= 1;',
  "INSERT INTO orders (id, customer_id, total) VALUES (88214, 1042, 12.90);",
  "INSERT INTO outbox (topic, payload) VALUES ('orders', '{\"order\":88214}');",
  'COMMIT;',
];

function orderIsThere(t: TraceBuilder, app: string, from: number): number {
  t.hop(app, 'browser', {
    duration: 12,
    status: 'success',
    title: same('201 Created'),
    detail: L('The customer sees the order number. Mail and invoice do not exist yet, and nobody has to wait for them.', 'Khách thấy mã đơn hàng. Email và hoá đơn thì chưa có, và không ai phải chờ chúng.'),
    packet: packet('created', 'http', '201 Created', { name: 'HTTP', summary: '201', fields: [field(':status', '201'), field('location', `/orders/${ORDER}`)] }),
  });
  return t.now - from;
}

// --- On-premises ---------------------------------------------------------------------------------

const ONPREM_NODES: TraceNode[] = [
  customer(160),
  node('dns', 'dns', same('DNS'), L('rented, anycast', 'thuê ngoài, anycast'), 0, 0),
  node('cdn', 'cdn', same('CDN'), L('rented', 'thuê ngoài'), 210, 0),
  node('waf', 'waf', same('WAF'), L('rented, before the line', 'thuê, đứng trước đường truyền'), 420, 0),
  node('line', 'line', L('Internet line', 'Đường truyền'), L('two providers, BGP', 'hai nhà mạng, BGP'), 630, 0),
  node('firewall', 'firewall', L('Firewall pair', 'Cặp tường lửa'), 'fw-1, fw-2', 840, 0),
  node('lb', 'lb', same('HAProxy'), 'lb-1, lb-2', 840, 160),
  node('gateway', 'gateway', same('Kong'), 'gw-1, gw-2', 630, 160),
  node('app', 'app', L('Application', 'Ứng dụng'), 'app-1, app-2, app-3', 420, 160),
  node('cache', 'cache', same('Redis'), 'Sentinel', 210, 320),
  node('db', 'db', same('PostgreSQL'), L('primary and standby', 'primary và standby'), 420, 320),
  node('queue', 'queue', same('Kafka'), L('3 brokers', '3 broker'), 630, 320),
  node('worker', 'worker', same('Worker'), L('invoice, mail', 'hoá đơn, email'), 840, 320),
];

const ONPREM_LINKS: TraceLink[] = [
  link('browser', 'dns'),
  link('browser', 'cdn'),
  link('cdn', 'waf'),
  link('waf', 'line'),
  link('line', 'firewall'),
  link('firewall', 'lb'),
  link('lb', 'gateway'),
  link('gateway', 'app'),
  link('app', 'cache'),
  link('app', 'db'),
  link('app', 'queue'),
  link('queue', 'worker'),
  link('browser', 'app', { logical: true, label: L('the same way', 'cùng con đường đó') }),
];

const onpremTrace = (id: string, title: LocalizedText): TraceBuilder => traceBuilder({ id: `assembly-hall-${id}`, title, nodes: ONPREM_NODES, links: ONPREM_LINKS, lanes: ['browser', 'dns', 'cdn', 'waf', 'line', 'firewall', 'lb', 'gateway', 'app', 'cache', 'db', 'queue', 'worker'] });

/** The product page, on-premises. Returns how long the customer waited. */
function onpremPage(t: TraceBuilder, cached: boolean): number {
  const watch = new Stopwatch(t);
  lookup(
    t,
    watch,
    table('dns', 'answer', L('The DNS answer', 'Câu trả lời của DNS'), [L('name', 'tên'), L('type', 'loại'), 'TTL', L('value', 'giá trị')], [
      [HOST, 'CNAME', '300', 'paperboat.cdn.example'],
      ['paperboat.cdn.example', 'A', '60', EDGE],
    ]),
    L('The address belongs to the CDN, not to the shop. It is announced from hundreds of cities at once, and the network leads each customer to the nearest one. The address of your own building does not appear anywhere.', 'Địa chỉ này là của CDN, không phải của cửa hàng. Nó được công bố từ hàng trăm thành phố cùng lúc, và mạng đưa mỗi khách tới nơi gần nhất. Địa chỉ toà nhà của bạn không xuất hiện ở đâu cả.'),
  );
  handshake(t, watch);
  t.hop('browser', 'cdn', {
    duration: 5,
    title: L('GET the product page', 'GET trang sản phẩm'),
    detail: L('Images and scripts are the same for everybody, so the CDN has them. The page shows a name and a cart. It is marked `private`, and the CDN has to pass the request on.', 'Ảnh và script thì ai cũng như ai, nên CDN có sẵn. Trang này hiện tên khách và giỏ hàng. Nó được đánh dấu `private`, nên CDN phải chuyển request đi tiếp.'),
    packet: getPage,
    state: [cdnPanel('HIT', 'MISS')],
  });
  t.hop('cdn', 'waf', {
    duration: 3,
    title: L('Harmless, may pass', 'Vô hại, cho qua'),
    detail: L('The filter stands outside, before your line. An attack that fills the line would be over before a box in your own rack sees the first packet.', 'Bộ lọc đứng bên ngoài, trước đường truyền của bạn. Nếu cuộc tấn công làm nghẽn đường truyền thì một thiết bị trong tủ rack của bạn chẳng còn gì để cứu.'),
    state: [verdict([['SQL injection, XSS', L('no match', 'không khớp')], [L('known bots', 'bot đã biết'), L('no match', 'không khớp')], [L('requests from this address', 'request từ địa chỉ này'), L('14 of 1,000 in 5 minutes', '14 trên 1.000 trong 5 phút')]])],
  });
  watch.lap(LAPS.edge);
  t.phase(L('Into the building', 'Vào toà nhà'));
  t.hop('waf', 'line', {
    duration: 6,
    title: L('Over provider A', 'Qua nhà mạng A'),
    detail: L('Your router tells both providers by BGP: the addresses `203.0.113.0/24` are here. When an excavator cuts line A, that route disappears and the packets come in over B.', 'Router của bạn dùng BGP báo cho cả hai nhà mạng: các địa chỉ `203.0.113.0/24` nằm ở đây. Khi máy xúc cắt đứt đường A, route đó biến mất và gói tin đi vào qua B.'),
    state: [table('line', 'routes', L('Routes to the shop', 'Các route tới cửa hàng'), [L('provider', 'nhà mạng'), 'AS', 'prefix', L('state', 'trạng thái')], [['A', '64496', '203.0.113.0/24', L('in use', 'đang dùng')], ['B', '64497', '203.0.113.0/24', L('ready', 'sẵn sàng')]])],
  });
  t.hop('line', 'firewall', {
    duration: 1,
    title: L('Only 443, only from the WAF', 'Chỉ cổng 443, chỉ từ WAF'),
    detail: L('The firewall sees addresses and ports, not the page: that is still encrypted. It lets in only the addresses of the WAF, so nobody can go around it. The connection is also written down on `fw-2`, which can go on with it at once.', 'Tường lửa thấy địa chỉ và cổng, không thấy nội dung trang: phần đó vẫn được mã hoá. Nó chỉ cho các địa chỉ của WAF đi vào, nên không ai đi vòng được. Kết nối cũng được ghi trên `fw-2`, để máy này tiếp tục ngay khi cần.'),
    packet: packet('through-fw', 'tcp', `${FILTER} → ${SHOP}:443`, ip(FILTER, SHOP), { name: 'TCP', summary: '41872 → 443', fields: [field('source port', '41872'), field('destination port', '443')] }),
    state: [table('firewall', 'connections', L('Connection table', 'Bảng kết nối'), [L('from', 'từ'), L('to', 'tới'), L('becomes', 'đổi thành'), 'fw-2'], [[`${FILTER}:41872`, `${SHOP}:443`, `${VIRTUAL}:443`, L('has a copy', 'có bản sao')]])],
  });
  t.hop('firewall', 'lb', {
    duration: 1,
    title: L('To the virtual address', 'Tới địa chỉ ảo'),
    detail: L('`10.20.1.10` belongs to neither machine for good. The one with the higher VRRP priority holds it and says so every second. After about three seconds of silence, `lb-2` takes the address.', '`10.20.1.10` không thuộc hẳn về máy nào. Máy có priority VRRP cao hơn giữ nó và báo mỗi giây một lần. Im lặng khoảng ba giây thì `lb-2` nhận địa chỉ này.'),
    state: [table('lb', 'vrrp', L('Who holds 10.20.1.10', 'Ai đang giữ 10.20.1.10'), [L('machine', 'máy'), 'priority', L('state', 'trạng thái'), L('has it', 'đang giữ')], [['lb-1', '150', 'MASTER', YES], ['lb-2', '100', 'BACKUP', NO]])],
  });
  t.hop('lb', 'gateway', {
    duration: 1,
    title: L('HAProxy picks gw-2', 'HAProxy chọn gw-2'),
    detail: L('The TLS connection ends here, so HAProxy can read the request. Both gateways have passed their health check, and `gw-2` has fewer open connections. The address of the customer travels along in `X-Forwarded-For`.', 'Kết nối TLS kết thúc ở đây nên HAProxy đọc được request. Cả hai gateway đều qua health check, và `gw-2` đang có ít kết nối hơn. Địa chỉ của khách đi theo trong `X-Forwarded-For`.'),
    packet: packet('to-gateway', 'http', `GET ${PAGE}`, ip('10.20.1.11', '10.20.2.12'), { name: 'HTTP', summary: `GET ${PAGE}`, fields: [field('x-forwarded-for', `${CUSTOMER}, ${FILTER}`), field('x-forwarded-proto', 'https')] }),
    state: [table('lb', 'health', L('Health of the servers behind it', 'Sức khoẻ các máy phía sau'), [L('server', 'máy'), L('state', 'trạng thái'), L('last check', 'lần kiểm tra cuối'), L('connections', 'kết nối')], [['gw-1', 'UP', 'L7OK 200, 1 ms', '211'], ['gw-2', 'UP', 'L7OK 200, 1 ms', '198']])],
  });
  t.phase(L('The application', 'Ứng dụng'));
  tokenCheck(t);
  t.hop('gateway', 'app', {
    duration: 1,
    title: L('/products goes to app-2', '/products đi tới app-2'),
    detail: L('The path decides which service is meant, then one of its healthy servers gets the request. A server that is being updated is left out for that time.', 'Đường dẫn cho biết đây là service nào, rồi một máy khoẻ mạnh của service đó nhận request. Máy đang được cập nhật thì tạm thời bị bỏ qua.'),
    state: [table('gateway', 'targets', L('Servers of the service “shop”', 'Các máy của service “shop”'), [L('server', 'máy'), L('address', 'địa chỉ'), L('state', 'trạng thái')], [['app-1', '10.20.3.11:8080', 'HEALTHY'], ['app-2', '10.20.3.12:8080', 'HEALTHY'], ['app-3', '10.20.3.13:8080', 'HEALTHY']])],
  });
  watch.lap(LAPS.door);
  t.phase(L('The data', 'Dữ liệu'));
  t.hop('app', 'cache', { duration: 1, title: L('Four keys in one question', 'Bốn key trong một câu hỏi'), detail: L('Product, price, session and cart. One round trip inside the building takes less than a millisecond.', 'Sản phẩm, giá, phiên và giỏ hàng. Một lượt đi về trong toà nhà mất chưa tới một mili giây.'), packet: toRedis });
  if (cached) {
    t.hop('cache', 'app', { duration: 1, title: L('All four found', 'Có đủ cả bốn'), detail: L('Somebody else looked at the same boat a few seconds ago. The database does not notice this visit at all.', 'Vài giây trước đã có người khác xem đúng chiếc thuyền này. Database hoàn toàn không biết có lượt xem này.'), state: [keysPanel('cache', true)] });
  } else {
    t.hop('cache', 'app', { duration: 1, status: 'info', title: L('product:4711 is missing', 'Thiếu product:4711'), detail: L('The entry has expired or was never there. That is not an error. The application now has to ask the place that always knows.', 'Mục này đã hết hạn hoặc chưa từng có. Đó không phải là lỗi. Ứng dụng giờ phải hỏi nơi luôn luôn biết.'), state: [keysPanel('cache', false)] });
    t.hop('app', 'db', {
      duration: 1,
      title: L('Ask the database', 'Hỏi database'),
      detail: L('The application takes an open connection from its pool. Opening a new one would cost more than the query.', 'Ứng dụng lấy một kết nối đang mở từ pool. Mở kết nối mới còn tốn hơn cả câu truy vấn.'),
      state: [lines('db', 'select', L('The query', 'Câu truy vấn'), 'SQL', ['SELECT id, name, text, price, pieces', '  FROM products JOIN stock ON product_id = id', '  WHERE id = 4711;'])],
    });
    t.local('db', {
      duration: 5,
      title: L('Two index lookups', 'Hai lần tra chỉ mục'),
      detail: L('Fast, because there is an index. But the processor of the database works for it, and there is only one primary. With nine of ten reads answered by the cache, it has to do this ten times less often.', 'Nhanh, vì có chỉ mục. Nhưng bộ xử lý của database phải làm việc, mà primary chỉ có một. Khi cache trả lời chín trên mười lượt đọc, database phải làm việc này ít hơn mười lần.'),
      state: [lines('db', 'plan', L('What the database did', 'Database đã làm gì'), 'EXPLAIN ANALYZE', ['Nested Loop  (actual rows=1)', '  ->  Index Scan using products_pkey on products', '  ->  Index Scan using stock_pkey on stock'])],
    });
    t.hop('db', 'app', { duration: 1, title: L('One row', 'Một dòng'), detail: L('The answer is the same as the one the cache would have given, only later.', 'Câu trả lời giống hệt câu mà cache đã có thể đưa ra, chỉ là muộn hơn.') });
    t.hop('app', 'cache', {
      duration: 1,
      title: L('Keep it for 60 seconds', 'Giữ lại 60 giây'),
      detail: L('The next visitor finds it. If a thousand people ask for this product in the very moment it is missing, all of them go to the database. That is why busy shops let only one request fetch it while the others wait.', 'Khách sau sẽ thấy nó. Nếu một nghìn người hỏi đúng lúc nó vừa mất, cả nghìn sẽ đổ vào database. Vì vậy, cửa hàng đông khách chỉ để một request đi lấy, các request khác chờ.'),
      packet: packet('set', 'data', 'SET product:4711 … EX 60', { name: 'RESP', summary: 'SET', fields: [field('key', 'product:4711'), field('EX', '60')] }),
      state: [keysPanel('cache', true)],
    });
  }
  watch.lap(LAPS.data);
  render(t, 'app', cached);
  watch.lap(LAPS.app);
  pageIsThere(t, watch, 'app');
  return watch.total;
}

export const onPremises = (): Trace => {
  const t = onpremTrace('onprem', L('On-premises: a page and an order', 'On-premises: một trang và một đơn hàng'));
  const pageMs = onpremPage(t, true);
  const from = t.now;
  orderArrives(t, 'app', 'app-3');
  t.hop('app', 'db', {
    duration: 1,
    title: L('One transaction', 'Một transaction'),
    detail: L('Stock, order and the message for later are written together or not at all. The condition `pieces >= 1` keeps two customers from buying the last boat.', 'Tồn kho, đơn hàng và thông điệp cho phần việc sau được ghi cùng nhau, hoặc không ghi gì cả. Điều kiện `pieces >= 1` giữ cho hai khách không cùng mua chiếc cuối cùng.'),
    state: [lines('db', 'order-sql', L('The transaction', 'Transaction'), 'SQL', ORDER_SQL)],
  });
  t.local('db', {
    duration: SQL.write + 2,
    title: L('Written in two rooms', 'Ghi ở hai phòng máy'),
    detail: L('The primary confirms the order only when the standby in the other room has it, too. That costs two milliseconds and means that a broken machine loses no order.', 'Primary chỉ xác nhận đơn hàng khi standby ở phòng kia cũng đã có. Việc này tốn hai mili giây, đổi lại một máy hỏng không làm mất đơn nào.'),
    state: [table('db', 'replication', L('Copies of the database', 'Các bản sao của database'), ['member', 'role', 'state', 'sync_state'], [['pg-1', 'leader', 'running', '-'], ['pg-2', 'sync standby', 'streaming', 'sync']])],
  });
  t.hop('db', 'app', { duration: 1, title: same('COMMIT'), detail: L('From now on the order exists, whatever breaks next.', 'Từ lúc này đơn hàng đã tồn tại, dù sau đó có gì hỏng.') });
  t.hop('app', 'queue', {
    duration: 3,
    title: L('A message for later', 'Một thông điệp cho phần sau'),
    detail: L('The message comes from the `outbox` table, so there is no order without a message. Kafka says yes when all replicas that are in step have it.', 'Thông điệp được lấy từ bảng `outbox`, nên không có đơn hàng nào thiếu thông điệp. Kafka chỉ xác nhận khi mọi replica đang theo kịp đều đã có nó.'),
    packet: packet('produce', 'data', 'orders: order 88214', { name: 'Kafka', summary: 'Produce orders', fields: [field('topic', 'orders'), field('key', ORDER, L('the same key always goes to the same partition', 'cùng key thì luôn vào cùng partition')), field('acks', 'all')] }),
    state: [table('queue', 'partition', L('Partition 2 of the topic orders', 'Partition 2 của topic orders'), ['broker', L('role', 'vai trò'), L('in step', 'theo kịp')], [['kafka-1', 'follower', YES], ['kafka-2', 'leader', YES], ['kafka-3', 'follower', YES]])],
  });
  const orderMs = orderIsThere(t, 'app', from);
  t.phase(L('After the answer', 'Sau câu trả lời'));
  t.hop('queue', 'worker', {
    duration: 40,
    title: L('A worker takes it', 'Một worker nhận việc'),
    detail: L('If all workers were down, the messages would wait here and nothing would be lost. The customer would only get the mail later.', 'Nếu mọi worker đều dừng, thông điệp sẽ chờ ở đây và không mất gì. Khách chỉ nhận email muộn hơn.'),
    state: [table('queue', 'group', same('Consumer group invoices'), ['partition', L('read up to', 'đã đọc tới'), L('newest', 'mới nhất'), 'lag'], [['0', '51207', '51207', '0'], ['1', '49882', '49882', '0'], ['2', '50416', '50417', '1']])],
  });
  t.local('worker', { duration: CPU.chores, status: 'success', title: L('Invoice and mail', 'Hoá đơn và email'), detail: L('This takes longer than the whole answer to the customer needs from the application. Done at once, it would have made the order slower for nothing.', 'Việc này tốn thời gian xử lý hơn cả phần trả lời khách. Nếu làm ngay thì đơn hàng chậm đi mà chẳng được gì.') });
  return t.build(
    { ok: true, code: 'ordered', summary: L(`The page was there after ${pageMs} ms and the order after another ${orderMs} ms. The request passed six parts before it reached your code, and the database worked only for the order.`, `Trang hiện ra sau ${pageMs} ms, đơn hàng sau ${orderMs} ms nữa. Request đi qua sáu phần trước khi tới mã của bạn, và database chỉ phải làm việc cho đơn hàng.`) },
    { pageMs, orderMs },
  );
};

export const cacheMiss = (): Trace => {
  const usual = onPremises().facts?.pageMs;
  const t = onpremTrace('miss', L('On-premises: the cache does not know the product', 'On-premises: cache không có sản phẩm'));
  const pageMs = onpremPage(t, false);
  return t.build(
    { ok: true, code: 'served-from-database', summary: L(`The page took ${pageMs} ms instead of ${usual} ms. One visitor hardly notices. The database does: without the cache, every visit would end there.`, `Trang mất ${pageMs} ms thay vì ${usual} ms. Một khách gần như không nhận ra. Database thì có: không có cache, lượt xem nào cũng kết thúc ở đó.`) },
    { pageMs },
  );
};

// --- In the cloud --------------------------------------------------------------------------------

const CLOUD_NODES: TraceNode[] = [
  customer(150),
  node('dns', 'dns', same('Route 53'), L('alias record', 'bản ghi alias'), 0, 0),
  node('cdn', 'cdn', same('CloudFront'), L('an edge location nearby', 'một điểm biên gần khách'), 210, 0),
  node('waf', 'waf', same('AWS WAF'), 'web ACL', 210, 150),
  node('lb', 'lb', same('Load balancer'), L('ALB, in both zones', 'ALB, ở cả hai zone'), 420, 0),
  node('gateway', 'gateway', same('Kong'), L('one in each zone', 'mỗi zone một máy'), 630, 0),
  node('app-a', 'app', L('Application', 'Ứng dụng'), 'zone a · 10.20.1.21', 210, 300),
  node('app-b', 'app', L('Application', 'Ứng dụng'), 'zone b · 10.20.2.21', 420, 300),
  node('queue', 'queue', same('SQS'), L('queue orders', 'hàng đợi orders'), 630, 300),
  node('worker', 'worker', same('Worker'), L('invoice, mail', 'hoá đơn, email'), 840, 300),
  node('cache', 'cache', same('ElastiCache'), L('primary, replica', 'primary, replica'), 210, 450),
  node('proxy', 'pooler', same('RDS Proxy'), L('shares connections', 'dùng chung kết nối'), 420, 450),
  node('db', 'db', same('RDS primary'), 'zone a', 630, 450),
  node('standby', 'db', same('RDS standby'), 'zone b', 840, 450),
];

const CLOUD_LINKS: TraceLink[] = [
  link('browser', 'dns'),
  link('browser', 'cdn'),
  link('cdn', 'waf', { logical: true }),
  link('cdn', 'lb'),
  link('lb', 'gateway'),
  link('gateway', 'app-a'),
  link('gateway', 'app-b'),
  link('app-a', 'cache'),
  link('app-b', 'proxy'),
  link('proxy', 'db'),
  link('db', 'standby'),
  link('app-b', 'queue'),
  link('queue', 'worker'),
  link('browser', 'app-a', { logical: true }),
  link('browser', 'app-b', { logical: true }),
];

/** The product page in the cloud. Returns how long the customer waited. */
function cloudPage(t: TraceBuilder): number {
  const watch = new Stopwatch(t);
  lookup(
    t,
    watch,
    table('dns', 'answer', L('The DNS answer', 'Câu trả lời của DNS'), [L('name', 'tên'), L('type', 'loại'), 'TTL', L('value', 'giá trị')], [[HOST, 'A (alias)', '60', EDGE]]),
    L('An alias record points to the CloudFront distribution, and Route 53 answers with an address of it right away. No second question is needed.', 'Bản ghi alias trỏ tới distribution của CloudFront, và Route 53 trả ngay một địa chỉ của nó. Không cần hỏi thêm lần nữa.'),
  );
  handshake(t, watch);
  t.hop('browser', 'cdn', { duration: 5, title: L('GET the product page', 'GET trang sản phẩm'), detail: L('The request arrives at the edge location. Before CloudFront looks for a copy, the web ACL has its say.', 'Request tới điểm biên. Trước khi CloudFront tìm bản sao, web ACL phải lên tiếng đã.'), packet: getPage });
  t.hop('cdn', 'waf', { duration: 1, title: L('May this one pass?', 'Cho qua được không?'), detail: L('AWS WAF is not a station on the way but a list of rules attached to CloudFront. There is no machine that you could see or that you would have to update.', 'AWS WAF không phải là một trạm trên đường mà là danh sách luật gắn vào CloudFront. Không có máy nào để bạn thấy hay phải cập nhật.') });
  t.hop('waf', 'cdn', {
    duration: 1,
    title: L('No rule matches', 'Không luật nào khớp'),
    detail: L('The managed rule groups are kept up to date by AWS. The limits for your own shop are still for you to write.', 'Các nhóm luật có sẵn được AWS cập nhật. Giới hạn dành cho riêng cửa hàng thì vẫn do bạn viết.'),
    state: [verdict([['AWSManagedRulesCommonRuleSet', L('no match', 'không khớp')], ['AWSManagedRulesSQLiRuleSet', L('no match', 'không khớp')], [L('rate-based rule', 'luật theo tần suất'), L('14 of 1,000 in 5 minutes', '14 trên 1.000 trong 5 phút')]])],
  });
  watch.lap(LAPS.edge);
  t.phase(L('Into the region', 'Vào region'));
  t.hop('cdn', 'lb', {
    duration: 6,
    title: L('Over the network of AWS', 'Qua mạng của AWS'),
    detail: L('The page is `private`, so CloudFront has to ask the origin. There is no line to rent and no BGP to look after. The security group of the balancer admits only CloudFront, so nobody can go around the WAF.', 'Trang này là `private` nên CloudFront phải hỏi origin. Không có đường truyền nào phải thuê, không có BGP nào phải trông. Security group của load balancer chỉ cho CloudFront vào, nên không ai đi vòng qua WAF được.'),
    state: [cdnPanel('Hit from cloudfront', 'Miss from cloudfront')],
  });
  t.hop('lb', 'gateway', {
    duration: 1,
    title: L('A healthy target', 'Một target khoẻ mạnh'),
    detail: L('The balancer stands in both zones at once. Nobody has to hand over a virtual address: DNS lists its nodes, and AWS replaces them. A managed API Gateway would stand in front of the balancer instead of behind it.', 'Load balancer có mặt ở cả hai zone cùng lúc. Không ai phải chuyển giao địa chỉ ảo: DNS liệt kê các node của nó và AWS tự thay chúng. Nếu dùng API Gateway có sẵn, nó sẽ đứng trước load balancer chứ không phải phía sau.'),
    state: [table('lb', 'health', same('Target group gateway'), ['target', 'zone', L('state', 'trạng thái')], [['10.20.1.11:8000', 'ap-southeast-1a', 'healthy'], ['10.20.2.11:8000', 'ap-southeast-1b', 'healthy']])],
  });
  t.phase(L('The application', 'Ứng dụng'));
  tokenCheck(t);
  t.hop('gateway', 'app-a', {
    duration: 1,
    title: L('/products goes to zone a', '/products đi tới zone a'),
    detail: L('Both zones do the same work. If one of them fails, the other has to carry everything for the two minutes the autoscaler needs. That is why nobody runs them at full load.', 'Hai zone làm cùng một việc. Nếu một zone hỏng, zone kia phải gánh tất cả trong khoảng hai phút mà autoscaler cần. Vì vậy không ai cho chúng chạy hết công suất.'),
    state: [table('gateway', 'targets', L('Servers of the service “shop”', 'Các máy của service “shop”'), [L('address', 'địa chỉ'), 'zone', L('state', 'trạng thái')], [['10.20.1.21:8080', 'a', 'HEALTHY'], ['10.20.2.21:8080', 'b', 'HEALTHY']])],
  });
  watch.lap(LAPS.door);
  t.phase(L('The data', 'Dữ liệu'));
  t.hop('app-a', 'cache', { duration: 1, title: L('Four keys in one question', 'Bốn key trong một câu hỏi'), detail: L('ElastiCache speaks the same protocol as the Redis in your own rack. The application does not know the difference.', 'ElastiCache nói cùng giao thức với Redis trong tủ rack của bạn. Ứng dụng không biết có gì khác.'), packet: toRedis });
  t.hop('cache', 'app-a', { duration: 1, title: L('All four found', 'Có đủ cả bốn'), detail: L('The primary is in the same zone. From the other zone, the answer would take about a millisecond longer, and AWS charges for data between zones.', 'Primary nằm cùng zone. Từ zone kia, câu trả lời sẽ chậm hơn khoảng một mili giây, và AWS tính tiền dữ liệu đi giữa các zone.'), state: [keysPanel('cache', true)] });
  watch.lap(LAPS.data);
  render(t, 'app-a', true);
  watch.lap(LAPS.app);
  pageIsThere(t, watch, 'app-a');
  return watch.total;
}

export const inTheCloud = (): Trace => {
  const t = traceBuilder({ id: 'assembly-hall-cloud', title: L('In the cloud: a page and an order', 'Trên cloud: một trang và một đơn hàng'), nodes: CLOUD_NODES, links: CLOUD_LINKS, lanes: ['browser', 'dns', 'cdn', 'waf', 'lb', 'gateway', 'app-a', 'app-b', 'cache', 'proxy', 'db', 'standby', 'queue', 'worker'] });
  const pageMs = cloudPage(t);
  const from = t.now;
  orderArrives(t, 'app-b', 'zone b');
  t.hop('app-b', 'proxy', {
    duration: 1,
    title: L('Borrow a connection', 'Mượn một kết nối'),
    detail: L('When the autoscaler adds servers, each of them opens connections. RDS Proxy keeps that away from the database: many come in, few go out.', 'Khi autoscaler thêm máy, máy nào cũng mở kết nối. RDS Proxy giữ việc đó cách xa database: vào nhiều, ra ít.'),
    state: [facts('proxy', 'pool', L('Connections', 'Kết nối'), [[L('from the application', 'từ ứng dụng'), '280'], [L('to the database', 'tới database'), '24', true]])],
  });
  t.hop('proxy', 'db', {
    duration: 1,
    title: L('One transaction', 'Một transaction'),
    detail: L('It is PostgreSQL here as well, and the SQL is the same. The connection stays with this customer until the `COMMIT`.', 'Ở đây cũng là PostgreSQL, và câu SQL y hệt. Kết nối thuộc về khách này cho tới khi `COMMIT`.'),
    state: [lines('db', 'order-sql', L('The transaction', 'Transaction'), 'SQL', ORDER_SQL)],
  });
  t.local('db', { duration: SQL.write, title: L('Written in zone a', 'Ghi ở zone a'), detail: L('Stock, order and the message for later, all or nothing.', 'Tồn kho, đơn hàng và thông điệp cho phần việc sau, được cả hoặc không gì cả.') });
  t.hop('db', 'standby', {
    duration: 3,
    title: L('Every block also in zone b', 'Mỗi block cũng ghi ở zone b'),
    detail: L('Multi-AZ copies the blocks of the disk to a second machine before the order counts. This standby answers no queries. It only waits, and you pay for it.', 'Multi-AZ chép các block của ổ đĩa sang máy thứ hai trước khi đơn hàng được tính. Standby này không trả lời truy vấn nào. Nó chỉ chờ, và bạn trả tiền cho nó.'),
    state: [table('db', 'replication', L('Copies of the database', 'Các bản sao của database'), [L('role', 'vai trò'), 'zone', L('answers queries', 'trả lời truy vấn')], [['primary', 'ap-southeast-1a', YES], ['standby', 'ap-southeast-1b', NO]])],
  });
  t.hop('standby', 'db', { duration: 1, title: L('Written here, too', 'Ở đây cũng đã ghi'), detail: L('If zone a goes dark now, the order is safe. The name of the database then leads to zone b within one or two minutes.', 'Nếu lúc này zone a tắt, đơn hàng vẫn an toàn. Sau một hai phút, tên của database sẽ dẫn tới zone b.') });
  t.hop('db', 'proxy', { duration: 1, title: same('COMMIT'), detail: L('The connection goes back into the pool and serves the next customer.', 'Kết nối quay về pool và phục vụ khách tiếp theo.') });
  t.hop('proxy', 'app-b', { duration: 1, title: L('Order 88214 exists', 'Đã có đơn 88214'), detail: L('Only now may the application tell the customer.', 'Tới lúc này ứng dụng mới được báo cho khách.') });
  t.hop('app-b', 'queue', {
    duration: 8,
    title: same('SendMessage'),
    detail: L('SQS is called over HTTPS, which takes a little longer than Kafka in your own building. In return there are no brokers and no disks to look after.', 'SQS được gọi qua HTTPS, lâu hơn một chút so với Kafka trong toà nhà của bạn. Đổi lại, không có broker, không có ổ đĩa nào phải trông.'),
    packet: packet('send', 'data', 'SendMessage orders', { name: 'SQS', summary: 'SendMessage', fields: [field('QueueUrl', 'https://sqs.ap-southeast-1.amazonaws.com/…/orders'), field('MessageBody', `{"order":${ORDER}}`)] }),
  });
  const orderMs = orderIsThere(t, 'app-b', from);
  t.phase(L('After the answer', 'Sau câu trả lời'));
  t.hop('queue', 'worker', {
    duration: 20,
    title: L('A worker takes it', 'Một worker nhận việc'),
    detail: L('The message becomes invisible to the others for a while. If the worker dies in that time, it appears again. So it can be delivered twice, and the worker has to check whether the invoice already exists.', 'Thông điệp tạm thời ẩn với các worker khác. Nếu worker chết trong lúc đó, nó sẽ hiện lại. Vì vậy nó có thể được giao hai lần, và worker phải kiểm tra hoá đơn đã có hay chưa.'),
    state: [facts('queue', 'attributes', L('The queue orders', 'Hàng đợi orders'), [['VisibilityTimeout', '30 s'], ['ApproximateNumberOfMessages', '0'], ['ApproximateNumberOfMessagesNotVisible', '1', true]])],
  });
  t.local('worker', { duration: CPU.chores, title: L('Invoice and mail', 'Hoá đơn và email'), detail: L('The number of workers follows the length of the queue. An interrupted job simply comes back, so cheap Spot instances are good enough here.', 'Số worker đi theo độ dài hàng đợi. Việc bị ngắt giữa chừng chỉ cần quay lại, nên Spot instance giá rẻ là đủ dùng ở đây.') });
  t.hop('worker', 'queue', { duration: 8, status: 'success', title: same('DeleteMessage'), detail: L('Only now is the job really done.', 'Tới lúc này công việc mới thật sự xong.') });
  return t.build(
    { ok: true, code: 'ordered', summary: L(`The page was there after ${pageMs} ms and the order after another ${orderMs} ms. The customer cannot tell which side this is. The difference is who looks after the parts on the way.`, `Trang hiện ra sau ${pageMs} ms, đơn hàng sau ${orderMs} ms nữa. Khách không thể biết đây là bên nào. Khác biệt nằm ở chỗ ai trông coi các phần trên đường đi.`) },
    { pageMs, orderMs },
  );
};
