import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Cache-aside for `GET /products/42`: the API asks Redis first, falls back to
 * PostgreSQL on a miss and writes the result back with a TTL. Three runs of the
 * same topology: a cold cache, a warm cache, and a write that invalidates.
 */

const KEY = 'product:42';
const TTL_SECONDS = 60;
/** Seconds left on the key when the warm and the write scenarios begin. */
const TTL_LEFT = 37;
const OLD_PRICE = 1890000;
const NEW_PRICE = 1690000;

// Simulated one-way latencies and work, in milliseconds.
const NET_CLIENT = 14;
const NET_REDIS = 1;
const NET_POSTGRES = 2;
const QUERY_MS = 38;
const COMMIT_MS = 6;

const SELECT_SQL =
  'SELECT p.id, p.name, p.price, i.stock, round(avg(r.rating), 1) AS rating, count(r.id) AS reviews ' +
  'FROM products p JOIN inventory i ON i.product_id = p.id LEFT JOIN reviews r ON r.product_id = p.id ' +
  'WHERE p.id = $1 GROUP BY p.id, i.stock';
const UPDATE_SQL = 'UPDATE products SET price = $1, updated_at = now() WHERE id = $2';

const productJson = (price: number) => `{"id":42,"name":"Mechanical Keyboard K8","price":${price},"stock":17,"rating":4.6,"reviews":1284}`;

export const NODES: TraceNode[] = [
  { id: 'shopper', kind: 'client', label: L('Shopper', 'Người mua'), caption: 'shop-web · 203.0.113.24', position: { x: 0, y: 0 } },
  { id: 'admin', kind: 'client', label: L('Back office', 'Trang quản trị'), caption: 'admin-web · 203.0.113.80', position: { x: 0, y: 280 } },
  { id: 'api', kind: 'service', label: L('Product API', 'API sản phẩm'), caption: 'api.shop.example · 10.0.1.20', position: { x: 220, y: 140 } },
  { id: 'redis', kind: 'cache', label: same('Redis'), caption: '10.0.2.5:6379', position: { x: 440, y: 0 } },
  { id: 'postgres', kind: 'database', label: same('PostgreSQL'), caption: '10.0.3.7:5432', position: { x: 440, y: 280 } },
];

export const LINKS: TraceLink[] = [
  { id: 'shopper-api', a: 'shopper', b: 'api', label: 'HTTPS', logical: true },
  { id: 'admin-api', a: 'admin', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-redis', a: 'api', b: 'redis', label: 'RESP', logical: true },
  { id: 'api-postgres', a: 'api', b: 'postgres', label: 'SQL', logical: true },
];

// --- State panels -------------------------------------------------------------

type RedisRow = 'value' | 'ttl' | 'hits' | 'misses';

interface CacheEntry {
  price: number;
  /** Seconds left before Redis expires the key. */
  ttl: number;
}

/** The one key this walkthrough cares about, plus the hit and miss counters from `INFO stats`. */
function redisPanel(entry: CacheEntry | null, hits: number, misses: number, changed: RedisRow[] = []): StatePanel {
  return {
    id: 'redis-keyspace',
    nodeId: 'redis',
    title: L('Redis keyspace', 'Keyspace của Redis'),
    rows: [
      { label: KEY, value: entry ? `{"id":42,…,"price":${entry.price},…}` : '(nil)', changed: changed.includes('value') },
      { label: `TTL ${KEY}`, value: entry ? `${entry.ttl} s` : L('-2 (no such key)', '-2 (không có key)'), changed: changed.includes('ttl') },
      { label: 'keyspace_hits', value: String(hits), changed: changed.includes('hits') },
      { label: 'keyspace_misses', value: String(misses), changed: changed.includes('misses') },
    ],
  };
}

function productRowPanel(price: number, changed: boolean): StatePanel {
  return {
    id: 'postgres-product',
    nodeId: 'postgres',
    title: L('products row 42 (source of truth)', 'Dòng 42 của bảng products (nguồn dữ liệu gốc)'),
    rows: [
      { label: 'name', value: 'Mechanical Keyboard K8' },
      { label: 'price', value: String(price), changed },
    ],
  };
}

const TOTAL = L('total', 'tổng cộng');

function timingPanel(rows: [label: Label, value: string][]): StatePanel {
  return {
    id: 'api-timing',
    nodeId: 'api',
    title: L('Where the API spent its time', 'API đã tiêu thời gian vào đâu'),
    rows: rows.map(([label, value]) => ({ label, value })),
  };
}

/**
 * Every step shows the state as it stands, so the panels stay on screen from
 * start to finish; a step that changes something passes its own panels with
 * the affected rows marked.
 */
function withPanels(t: TraceBuilder, current: () => StatePanel[]) {
  return {
    hop: (from: string, to: string, step: StepInput) => t.hop(from, to, { ...step, state: step.state ?? current() }),
    local: (nodeId: string, step: StepInput) => t.local(nodeId, { ...step, state: step.state ?? current() }),
  };
}

// --- Packets ------------------------------------------------------------------

const REDIS_TCP = { name: 'TCP', summary: '10.0.1.20:48210 → 10.0.2.5:6379', fields: [{ name: 'Destination port', value: '6379' }] };
const REDIS_TCP_BACK = { name: 'TCP', summary: '10.0.2.5:6379 → 10.0.1.20:48210', fields: [{ name: 'Source port', value: '6379' }] };
const POSTGRES_TCP = { name: 'TCP', summary: '10.0.1.20:39522 → 10.0.3.7:5432', fields: [{ name: 'Destination port', value: '5432' }] };
const POSTGRES_TCP_BACK = { name: 'TCP', summary: '10.0.3.7:5432 → 10.0.1.20:39522', fields: [{ name: 'Source port', value: '5432' }] };

function httpGet(id: string): Packet {
  return {
    id,
    summary: 'GET /products/42 HTTP/1.1',
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        summary: 'GET /products/42',
        fields: [
          { name: 'Method', value: 'GET', note: L('Safe and idempotent: repeating it changes nothing on the server, so its response can be reused.', 'An toàn và idempotent: gọi lặp lại không làm thay đổi gì trên máy chủ, nên phản hồi có thể dùng lại.') },
          { name: 'Path', value: '/products/42', note: L('The resource: item 42 of the products collection.', 'Tài nguyên: phần tử 42 của tập products.') },
          { name: 'Host', value: 'api.shop.example' },
          { name: 'Accept', value: 'application/json' },
        ],
      },
      { name: 'TCP', summary: '203.0.113.24:51844 → api.shop.example:443', fields: [{ name: 'Destination port', value: '443', note: L('HTTPS: the request travels inside an established TLS connection.', 'HTTPS: yêu cầu đi bên trong một kết nối TLS đã thiết lập.') }] },
    ],
  };
}

function httpOk(id: string, price: number, cache: 'HIT' | 'MISS', serverTiming: string): Packet {
  const body = productJson(price);
  return {
    id,
    summary: `HTTP/1.1 200 OK (application/json, ${body.length} bytes)`,
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        summary: '200 OK',
        fields: [
          { name: 'Status', value: '200 OK' },
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Content-Length', value: String(body.length) },
          { name: 'X-Cache', value: cache, note: L('A custom header many APIs add so that operators can see which path served the response.', 'Một header tuỳ biến nhiều API thêm vào để người vận hành biết phản hồi đi theo đường nào.') },
          { name: 'Server-Timing', value: serverTiming, note: L('A standard header for reporting where the server spent its time.', 'Header chuẩn để báo máy chủ đã tiêu thời gian vào đâu.') },
        ],
      },
      {
        name: 'JSON',
        summary: body,
        fields: [
          { name: 'id', value: '42' },
          { name: 'name', value: 'Mechanical Keyboard K8' },
          { name: 'price', value: String(price) },
          { name: 'stock', value: '17' },
          { name: 'rating', value: '4.6' },
          { name: 'reviews', value: '1284' },
        ],
      },
    ],
  };
}

function redisGet(id: string): Packet {
  return {
    id,
    summary: `GET ${KEY}`,
    tone: 'control',
    layers: [
      {
        name: 'RESP',
        summary: `GET ${KEY}`,
        fields: [
          { name: 'Command', value: 'GET' },
          { name: 'Key', value: KEY, note: L('A namespace and the id: the same request always maps to the same key, on every API instance.', 'Một namespace cộng với id: cùng một yêu cầu luôn cho ra cùng một key, trên mọi instance của API.') },
          { name: 'Wire format', value: '*2\\r\\n$3\\r\\nGET\\r\\n$10\\r\\nproduct:42\\r\\n', note: L('RESP encodes a command as an array of bulk strings.', 'RESP mã hoá một lệnh thành mảng các bulk string.') },
        ],
      },
      REDIS_TCP,
    ],
  };
}

function redisNil(id: string): Packet {
  return {
    id,
    summary: '(nil)',
    tone: 'control',
    layers: [
      {
        name: 'RESP',
        summary: 'Null reply',
        fields: [
          { name: 'Reply', value: '(nil)', note: L('The key does not exist. A miss is a normal answer, not an error.', 'Key không tồn tại. Miss là một câu trả lời bình thường, không phải lỗi.') },
          { name: 'Wire format', value: '$-1\\r\\n', note: L('The null bulk string of RESP2; RESP3 has a dedicated null type instead.', 'Null bulk string của RESP2; RESP3 thì có hẳn một kiểu null riêng.') },
        ],
      },
      REDIS_TCP_BACK,
    ],
  };
}

function redisValue(id: string, price: number): Packet {
  const body = productJson(price);
  return {
    id,
    summary: `"${body.slice(0, 44)}…" (${body.length} bytes)`,
    tone: 'data',
    layers: [
      {
        name: 'RESP',
        summary: `Bulk string, ${body.length} bytes`,
        fields: [
          { name: 'Reply type', value: 'Bulk string' },
          { name: 'Length', value: `$${body.length}` },
          { name: 'Value', value: body, note: L('The JSON exactly as the API stored it; Redis never looks inside a string value.', 'Chuỗi JSON đúng như API đã lưu; Redis không bao giờ nhìn vào bên trong một giá trị kiểu string.') },
        ],
      },
      REDIS_TCP_BACK,
    ],
  };
}

function redisSetex(id: string, price: number): Packet {
  const body = productJson(price);
  return {
    id,
    summary: `SETEX ${KEY} ${TTL_SECONDS} "{…}"`,
    tone: 'data',
    layers: [
      {
        name: 'RESP',
        summary: `SETEX ${KEY} ${TTL_SECONDS} <${body.length} bytes>`,
        fields: [
          { name: 'Command', value: 'SETEX', note: L('Sets the value and its expiry atomically. SET key value EX 60 does the same.', 'Ghi giá trị và thời hạn trong một thao tác nguyên tử. SET key value EX 60 cho kết quả tương đương.') },
          { name: 'Key', value: KEY },
          { name: 'Seconds', value: String(TTL_SECONDS), note: L('The TTL: an upper bound on how long a stale copy can survive.', 'TTL: giới hạn trên cho thời gian một bản sao cũ có thể tồn tại.') },
          { name: 'Value', value: body },
        ],
      },
      REDIS_TCP,
    ],
  };
}

function redisOk(id: string): Packet {
  return {
    id,
    summary: '+OK',
    tone: 'control',
    layers: [{ name: 'RESP', summary: 'Simple string', fields: [{ name: 'Reply', value: '+OK' }] }, REDIS_TCP_BACK],
  };
}

function sqlSelect(id: string): Packet {
  return {
    id,
    summary: 'SELECT … FROM products p JOIN inventory i … WHERE p.id = $1',
    tone: 'data',
    layers: [
      {
        name: 'PostgreSQL',
        summary: 'Parse / Bind / Execute',
        fields: [
          { name: 'Statement', value: SELECT_SQL },
          { name: 'Parameters', value: '$1 = 42', note: L('Sent separately from the SQL text, so user input can never be parsed as SQL.', 'Được gửi tách khỏi câu SQL, nên dữ liệu người dùng không bao giờ bị phân tích như SQL.') },
        ],
      },
      POSTGRES_TCP,
    ],
  };
}

function sqlRow(id: string, price: number): Packet {
  return {
    id,
    summary: `SELECT 1 (id=42, price=${price}, stock=17, rating=4.6)`,
    tone: 'data',
    layers: [
      {
        name: 'PostgreSQL',
        summary: 'RowDescription, DataRow, CommandComplete',
        fields: [
          { name: 'Columns', value: 'id, name, price, stock, rating, reviews' },
          { name: 'DataRow', value: `42 | Mechanical Keyboard K8 | ${price} | 17 | 4.6 | 1284` },
          { name: 'CommandComplete', value: 'SELECT 1' },
        ],
      },
      POSTGRES_TCP_BACK,
    ],
  };
}

// --- Scenario 1: cold cache ---------------------------------------------------

export function coldCache(): Trace {
  const t = traceBuilder({
    id: 'backend-cache-aside-cold',
    title: L('Cache-aside: cold cache', 'Cache-aside: cache nguội'),
    nodes: NODES,
    links: LINKS,
    lanes: ['shopper', 'api', 'redis', 'postgres'],
  });
  let entry: CacheEntry | null = null;
  let misses = 0;
  const keyspace = (changed: RedisRow[] = []) => redisPanel(entry, 0, misses, changed);
  const s = withPanels(t, () => [keyspace()]);

  t.phase(L('Request', 'Yêu cầu'));
  s.hop('shopper', 'api', {
    duration: NET_CLIENT,
    title: same('GET /products/42'),
    detail: L(
      'The shopper opens a product page and the browser asks the API for product 42. GET only reads, so the same answer can safely be reused for the next caller.',
      'Người mua mở trang sản phẩm và trình duyệt hỏi API về sản phẩm 42. GET chỉ đọc, nên cùng một câu trả lời có thể dùng lại an toàn cho người gọi kế tiếp.',
    ),
    packet: httpGet('cold-http-get'),
  });
  const arrived = t.now;
  s.local('api', {
    title: L('Route and build the cache key', 'Định tuyến và dựng cache key'),
    detail: L(
      'The router matches GET /products/:id and the handler derives the key product:42. The key depends only on the request, so every instance of the API looks in the same place.',
      'Router khớp GET /products/:id và handler suy ra key product:42. Key chỉ phụ thuộc vào yêu cầu, nên mọi instance của API đều tìm ở cùng một chỗ.',
    ),
  });

  t.phase(L('Cache lookup', 'Tra cache'));
  const lookupStart = t.now;
  s.hop('api', 'redis', {
    duration: NET_REDIS,
    title: same('GET product:42'),
    detail: L(
      'Cache-aside always asks the cache first. The API sends one small command over a pooled connection, because a cache answer costs far less than a database query.',
      'Cache-aside luôn hỏi cache trước. API gửi một lệnh nhỏ qua kết nối trong pool, vì một câu trả lời từ cache rẻ hơn nhiều so với một query vào cơ sở dữ liệu.',
    ),
    packet: redisGet('cold-redis-get'),
  });
  misses = 1;
  s.local('redis', {
    title: L('Key lookup: miss', 'Tra key: miss'),
    detail: L(
      'Redis looks the key up in its in-memory hash table and finds nothing: it was never written, or it has expired. That is a cache miss, and Redis counts it.',
      'Redis tra key trong bảng băm nằm trong bộ nhớ và không thấy gì: key chưa từng được ghi, hoặc đã hết hạn. Đó là một cache miss, và Redis ghi nhận vào bộ đếm.',
    ),
    state: [keyspace(['misses'])],
  });
  s.hop('redis', 'api', {
    duration: NET_REDIS,
    title: L('Null reply', 'Trả về nil'),
    detail: L(
      'Redis answers with a null reply. A miss is not an error; it only tells the API that this time it has to do the real work.',
      'Redis trả về nil. Miss không phải là lỗi; nó chỉ báo cho API biết lần này phải tự làm phần việc thật.',
    ),
    packet: redisNil('cold-redis-nil'),
  });
  const lookupMs = t.now - lookupStart;

  t.phase(L('Database', 'Cơ sở dữ liệu'));
  const queryStart = t.now;
  s.hop('api', 'postgres', {
    duration: NET_POSTGRES,
    title: L('SELECT product 42', 'SELECT sản phẩm 42'),
    detail: L(
      'The handler takes a connection from the pool and sends the query that joins the product with its stock and aggregates its reviews. PostgreSQL is the source of truth; the cache only ever holds a copy.',
      'Handler lấy một kết nối từ pool và gửi query join sản phẩm với tồn kho rồi tổng hợp các đánh giá. PostgreSQL là nguồn dữ liệu gốc; cache chỉ giữ một bản sao.',
    ),
    packet: sqlSelect('cold-sql-select'),
  });
  s.local('postgres', {
    duration: QUERY_MS,
    title: L('Plan and execute', 'Lập kế hoạch và thực thi'),
    detail: L(
      'PostgreSQL plans the query, finds the product through its primary-key index and aggregates 1,284 review rows. This is real CPU and disk work, and it is by far the slowest step of the request.',
      'PostgreSQL lập query plan, tìm sản phẩm qua index khoá chính rồi tổng hợp 1.284 dòng đánh giá. Đây là công việc thật trên CPU và đĩa, và là bước chậm nhất của cả yêu cầu.',
    ),
  });
  s.hop('postgres', 'api', {
    duration: NET_POSTGRES,
    title: L('One row', 'Một dòng kết quả'),
    detail: L(
      'The result comes back as a single row and the connection returns to the pool. While the query ran, that connection could not serve anyone else.',
      'Kết quả trả về là một dòng duy nhất và kết nối được trả lại pool. Trong lúc query chạy, kết nối ấy không phục vụ được ai khác.',
    ),
    packet: sqlRow('cold-sql-row', OLD_PRICE),
  });
  const queryMs = t.now - queryStart;

  t.phase(L('Refill', 'Nạp lại cache'));
  s.local('api', {
    title: L('Serialise and choose a TTL', 'Serialise và chọn TTL'),
    detail: L(
      'The handler turns the row into the JSON the client will receive and picks a TTL of 60 seconds. The TTL is a business decision: how long may a shopper see a slightly old price?',
      'Handler chuyển dòng dữ liệu thành JSON sẽ gửi cho trình khách và chọn TTL 60 giây. TTL là một quyết định nghiệp vụ: người mua được phép thấy giá hơi cũ trong bao lâu?',
    ),
  });
  const refillStart = t.now;
  s.hop('api', 'redis', {
    duration: NET_REDIS,
    title: same('SETEX product:42 60'),
    detail: L(
      'The API stores the JSON under the key so that the next request can skip the database. SETEX writes the value and its expiry in one atomic command; an entry without a TTL could stay wrong forever.',
      'API lưu chuỗi JSON dưới key này để yêu cầu sau bỏ qua được cơ sở dữ liệu. SETEX ghi giá trị cùng thời hạn trong một lệnh nguyên tử; một entry không có TTL có thể sai mãi mãi.',
    ),
    packet: redisSetex('cold-redis-setex', OLD_PRICE),
  });
  entry = { price: OLD_PRICE, ttl: TTL_SECONDS };
  s.hop('redis', 'api', {
    duration: NET_REDIS,
    title: same('+OK'),
    detail: L(
      'Redis confirms the write. The key now exists and its 60-second countdown has started.',
      'Redis xác nhận đã ghi. Key giờ đã tồn tại và bắt đầu đếm ngược 60 giây.',
    ),
    packet: redisOk('cold-redis-ok'),
    state: [keyspace(['value', 'ttl'])],
  });
  const refillMs = t.now - refillStart;
  const serverMs = t.now - arrived;

  t.phase(L('Response', 'Phản hồi'));
  s.hop('api', 'shopper', {
    duration: NET_CLIENT,
    status: 'success',
    title: same('200 OK'),
    detail: L(
      `The API answers with the product as JSON and marks the response as a cache miss. It spent ${serverMs} ms on this request, and ${queryMs} ms of that was the database.`,
      `API trả về sản phẩm dưới dạng JSON và đánh dấu phản hồi là cache miss. Nó mất ${serverMs} ms cho yêu cầu này, trong đó ${queryMs} ms là dành cho cơ sở dữ liệu.`,
    ),
    packet: httpOk('cold-http-ok', OLD_PRICE, 'MISS', `cache;desc="miss";dur=${lookupMs}, db;dur=${queryMs}`),
    state: [
      keyspace(),
      timingPanel([
        ['Redis GET (miss)', `${lookupMs} ms`],
        ['PostgreSQL SELECT', `${queryMs} ms`],
        ['Redis SETEX', `${refillMs} ms`],
        [TOTAL, `${serverMs} ms`],
      ]),
    ],
  });

  return t.build(
    {
      ok: true,
      code: 'miss-filled',
      summary: L(
        `Cache miss: the API read PostgreSQL, stored the result in Redis for 60 seconds and answered in ${t.now} ms. The next request for this product can be served from memory.`,
        `Cache miss: API đọc PostgreSQL, lưu kết quả vào Redis trong 60 giây và trả lời sau ${t.now} ms. Yêu cầu kế tiếp cho sản phẩm này có thể được phục vụ thẳng từ bộ nhớ.`,
      ),
    },
    { cache: 'miss', databaseQueries: 1, serverMs, totalMs: t.now },
  );
}

// --- Scenario 2: warm cache ---------------------------------------------------

export function warmCache(): Trace {
  const t = traceBuilder({
    id: 'backend-cache-aside-warm',
    title: L('Cache-aside: warm cache', 'Cache-aside: cache ấm'),
    nodes: NODES,
    links: LINKS,
    lanes: ['shopper', 'api', 'redis', 'postgres'],
  });
  let hits = 0;
  const keyspace = (changed: RedisRow[] = []) => redisPanel({ price: OLD_PRICE, ttl: TTL_LEFT }, hits, 1, changed);
  const s = withPanels(t, () => [keyspace()]);

  t.phase(L('Request', 'Yêu cầu'));
  s.hop('shopper', 'api', {
    duration: NET_CLIENT,
    title: same('GET /products/42'),
    detail: L(
      'Another shopper asks for the same product 23 seconds after the first one. To the API it is exactly the same request.',
      'Một người mua khác hỏi đúng sản phẩm ấy, 23 giây sau người đầu tiên. Với API, đây là một yêu cầu y hệt.',
    ),
    packet: httpGet('warm-http-get'),
  });
  const arrived = t.now;
  s.local('api', {
    title: L('Route and build the cache key', 'Định tuyến và dựng cache key'),
    detail: L(
      'The handler derives the same key as before, product:42. Because the key is deterministic, the entry written by the earlier request is found by this one.',
      'Handler suy ra đúng key như lần trước: product:42. Vì key được tính một cách tất định, entry do yêu cầu trước ghi sẽ được yêu cầu này tìm thấy.',
    ),
  });

  t.phase(L('Cache lookup', 'Tra cache'));
  const lookupStart = t.now;
  s.hop('api', 'redis', {
    duration: NET_REDIS,
    title: same('GET product:42'),
    detail: L(
      'The API asks Redis first, exactly as it did on the cold path. The code is identical; only the state of the cache differs.',
      'API hỏi Redis trước, hệt như ở đường cache nguội. Mã nguồn giống nhau; chỉ có trạng thái của cache là khác.',
    ),
    packet: redisGet('warm-redis-get'),
  });
  hits = 1;
  s.local('redis', {
    status: 'success',
    title: L('Key lookup: hit', 'Tra key: hit'),
    detail: L(
      'This is where the two runs part ways: the key exists and still has 37 seconds to live, so Redis returns its value. Reading a key does not reset its TTL; the entry will still expire 60 seconds after it was written.',
      'Đây là chỗ hai lần chạy rẽ khác nhau: key tồn tại và còn sống 37 giây nữa, nên Redis trả về giá trị của nó. Đọc một key không đặt lại TTL; entry vẫn hết hạn đúng 60 giây sau khi được ghi.',
    ),
    state: [keyspace(['hits'])],
  });
  s.hop('redis', 'api', {
    duration: NET_REDIS,
    title: L('Cached value', 'Giá trị trong cache'),
    detail: L(
      'Redis sends back the stored JSON as one bulk string. The lookup is a hash-table read in memory, so almost all of this round trip is network time.',
      'Redis gửi lại chuỗi JSON đã lưu dưới dạng một bulk string. Việc tra cứu chỉ là đọc bảng băm trong bộ nhớ, nên gần như toàn bộ lượt đi về này là thời gian mạng.',
    ),
    packet: redisValue('warm-redis-value', OLD_PRICE),
  });
  const lookupMs = t.now - lookupStart;

  t.phase(L('Response', 'Phản hồi'));
  s.local('api', {
    title: L('Hit: skip the database', 'Hit: bỏ qua cơ sở dữ liệu'),
    detail: L(
      'With a value in hand the handler never touches PostgreSQL: no pool connection is taken, no query is planned, no rows are read. Under load, this is what keeps the database free for the writes only it can do.',
      'Đã có giá trị trong tay, handler không hề đụng đến PostgreSQL: không lấy kết nối từ pool, không lập query plan, không đọc dòng nào. Khi tải cao, chính điều này giữ cho cơ sở dữ liệu rảnh tay làm những lượt ghi mà chỉ nó làm được.',
    ),
  });
  s.local('api', {
    title: L('Build the response', 'Dựng phản hồi'),
    detail: L(
      'The cached string is already the JSON body, so the handler sends it as it is and marks the response as a hit. The price shown may be up to 60 seconds old; that is the trade the TTL made.',
      'Chuỗi trong cache vốn đã là phần thân JSON, nên handler gửi nguyên trạng và đánh dấu phản hồi là hit. Giá hiển thị có thể cũ tối đa 60 giây; đó là điều TTL đã đánh đổi.',
    ),
  });
  const serverMs = t.now - arrived;
  s.hop('api', 'shopper', {
    duration: NET_CLIENT,
    status: 'success',
    title: same('200 OK'),
    detail: L(
      `The same JSON as before reaches the shopper, but the API needed only ${serverMs} ms to produce it. Most of the remaining latency is the network between the browser and the API.`,
      `Người mua nhận đúng chuỗi JSON như lần trước, nhưng API chỉ cần ${serverMs} ms để tạo ra nó. Phần độ trễ còn lại chủ yếu là mạng giữa trình duyệt và API.`,
    ),
    packet: httpOk('warm-http-ok', OLD_PRICE, 'HIT', `cache;desc="hit";dur=${lookupMs}`),
    state: [
      keyspace(),
      timingPanel([
        ['Redis GET (hit)', `${lookupMs} ms`],
        ['PostgreSQL SELECT', '0 ms'],
        [TOTAL, `${serverMs} ms`],
      ]),
    ],
  });
  const totalMs = t.now;
  s.local('shopper', {
    title: L('Page renders', 'Trang hiển thị'),
    detail: L(
      'The browser draws the product page. The cold path took more than twice as long end to end, and nearly all of the difference was the database query that this request avoided.',
      'Trình duyệt vẽ trang sản phẩm. Đường cache nguội mất hơn gấp đôi thời gian tính từ đầu đến cuối, và gần như toàn bộ phần chênh lệch là query cơ sở dữ liệu mà yêu cầu này đã tránh được.',
    ),
  });

  return t.build(
    {
      ok: true,
      code: 'hit',
      summary: L(
        `Cache hit: Redis answered and PostgreSQL was never asked. The shopper had the page in ${totalMs} ms, of which the API itself used only ${serverMs} ms.`,
        `Cache hit: Redis trả lời và PostgreSQL không hề bị hỏi đến. Người mua nhận được trang sau ${totalMs} ms, trong đó riêng API chỉ dùng ${serverMs} ms.`,
      ),
    },
    { cache: 'hit', databaseQueries: 0, serverMs, totalMs },
  );
}

// --- Scenario 3: stale after write --------------------------------------------

export function staleAfterWrite(): Trace {
  const t = traceBuilder({
    id: 'backend-cache-aside-invalidate',
    title: L('Cache-aside: invalidate on write', 'Cache-aside: huỷ cache khi ghi'),
    nodes: NODES,
    links: LINKS,
    lanes: ['admin', 'shopper', 'api', 'redis', 'postgres'],
  });
  const putBody = `{"name":"Mechanical Keyboard K8","price":${NEW_PRICE}}`;
  let entry: CacheEntry | null = { price: OLD_PRICE, ttl: TTL_LEFT };
  let misses = 1;
  let rowPrice = OLD_PRICE;
  const keyspace = (changed: RedisRow[] = []) => redisPanel(entry, 1, misses, changed);
  const s = withPanels(t, () => [productRowPanel(rowPrice, false), keyspace()]);

  t.phase(L('Write', 'Ghi'));
  s.hop('admin', 'api', {
    duration: NET_CLIENT,
    title: same('PUT /products/42'),
    detail: L(
      'An operator lowers the price of product 42 for a sale. Redis still holds the old price and would keep serving it for another 37 seconds.',
      'Một nhân viên vận hành hạ giá sản phẩm 42 cho đợt khuyến mãi. Redis vẫn đang giữ giá cũ và sẽ còn phục vụ nó thêm 37 giây nữa.',
    ),
    packet: {
      id: 'write-http-put',
      summary: 'PUT /products/42 HTTP/1.1',
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: 'PUT /products/42',
          fields: [
            { name: 'Method', value: 'PUT', note: L('Replaces the resource. Idempotent: sending it twice leaves the same state.', 'Thay thế tài nguyên. Idempotent: gửi hai lần vẫn cho cùng một trạng thái.') },
            { name: 'Path', value: '/products/42' },
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Body', value: putBody },
          ],
        },
        { name: 'TCP', summary: '203.0.113.80:50212 → api.shop.example:443', fields: [{ name: 'Destination port', value: '443' }] },
      ],
    },
  });
  s.hop('api', 'postgres', {
    duration: NET_POSTGRES,
    title: L('UPDATE products', 'UPDATE products'),
    detail: L(
      'The write goes to the source of truth first. If the cache were changed first and the transaction then failed, the cache would advertise a price that was never committed.',
      'Lượt ghi đi vào nguồn dữ liệu gốc trước. Nếu sửa cache trước rồi transaction thất bại, cache sẽ quảng bá một mức giá chưa từng được commit.',
    ),
    packet: {
      id: 'write-sql-update',
      summary: 'UPDATE products SET price = $1 … WHERE id = $2',
      tone: 'data',
      layers: [
        {
          name: 'PostgreSQL',
          summary: 'Parse / Bind / Execute',
          fields: [
            { name: 'Statement', value: UPDATE_SQL },
            { name: 'Parameters', value: `$1 = ${NEW_PRICE}, $2 = 42` },
          ],
        },
        POSTGRES_TCP,
      ],
    },
  });
  rowPrice = NEW_PRICE;
  s.local('postgres', {
    duration: COMMIT_MS,
    title: L('Commit', 'Commit'),
    detail: L(
      'PostgreSQL writes the change to its write-ahead log, flushes it to disk and commits. From this instant the database and the cache disagree: the row says 1,690,000 and the cached copy still says 1,890,000.',
      'PostgreSQL ghi thay đổi vào write-ahead log, đẩy xuống đĩa rồi commit. Từ khoảnh khắc này cơ sở dữ liệu và cache nói khác nhau: dòng dữ liệu ghi 1.690.000 còn bản sao trong cache vẫn ghi 1.890.000.',
    ),
    state: [productRowPanel(rowPrice, true), keyspace()],
  });
  s.hop('postgres', 'api', {
    duration: NET_POSTGRES,
    title: same('UPDATE 1'),
    detail: L(
      'PostgreSQL reports that one row changed and the transaction is durable. Only now does the API know that there is something to invalidate.',
      'PostgreSQL báo một dòng đã đổi và transaction đã bền vững. Đến lúc này API mới biết chắc có thứ cần huỷ trong cache.',
    ),
    packet: {
      id: 'write-sql-done',
      summary: 'UPDATE 1',
      tone: 'control',
      layers: [
        { name: 'PostgreSQL', summary: 'CommandComplete, ReadyForQuery', fields: [{ name: 'CommandComplete', value: 'UPDATE 1' }, { name: 'ReadyForQuery', value: 'I (idle, not in a transaction)' }] },
        POSTGRES_TCP_BACK,
      ],
    },
  });

  t.phase(L('Invalidate', 'Huỷ cache'));
  s.hop('api', 'redis', {
    duration: NET_REDIS,
    title: same('DEL product:42'),
    detail: L(
      'The API deletes the key instead of overwriting it. A delete is idempotent and cannot leave a wrong value behind when two writers race; the next reader rebuilds the entry from the database.',
      'API xoá key thay vì ghi đè lên nó. Lệnh xoá là idempotent và không thể để lại giá trị sai khi hai lượt ghi chạy đua; lượt đọc kế tiếp sẽ dựng lại entry từ cơ sở dữ liệu.',
    ),
    packet: {
      id: 'write-redis-del',
      summary: `DEL ${KEY}`,
      tone: 'control',
      layers: [
        {
          name: 'RESP',
          summary: `DEL ${KEY}`,
          fields: [
            { name: 'Command', value: 'DEL' },
            { name: 'Key', value: KEY },
            { name: 'Wire format', value: '*2\\r\\n$3\\r\\nDEL\\r\\n$10\\r\\nproduct:42\\r\\n' },
          ],
        },
        REDIS_TCP,
      ],
    },
  });
  entry = null;
  s.hop('redis', 'api', {
    duration: NET_REDIS,
    title: same('(integer) 1'),
    detail: L(
      'Redis removed one key. The stale price is gone 37 seconds before its TTL would have removed it, and the window in which a shopper could see it has closed.',
      'Redis đã xoá một key. Mức giá cũ biến mất sớm hơn 37 giây so với lúc TTL tự xoá nó, và khoảng thời gian người mua có thể thấy giá cũ đã khép lại.',
    ),
    packet: {
      id: 'write-redis-del-reply',
      summary: '(integer) 1',
      tone: 'control',
      layers: [{ name: 'RESP', summary: 'Integer', fields: [{ name: 'Reply', value: ':1', note: L('The number of keys that were removed.', 'Số key đã bị xoá.') }] }, REDIS_TCP_BACK],
    },
    state: [productRowPanel(rowPrice, false), keyspace(['value', 'ttl'])],
  });
  s.hop('api', 'admin', {
    duration: NET_CLIENT,
    status: 'success',
    title: same('200 OK'),
    detail: L(
      'The API confirms the update to the operator. The response is sent only after the invalidation, so by the time the operator sees success the stale copy is already gone.',
      'API xác nhận cập nhật với nhân viên vận hành. Phản hồi chỉ được gửi sau khi đã huỷ cache, nên khi nhân viên thấy báo thành công thì bản sao cũ đã không còn.',
    ),
    packet: {
      id: 'write-http-ok',
      summary: 'HTTP/1.1 200 OK (application/json)',
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: '200 OK',
          fields: [
            { name: 'Status', value: '200 OK' },
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Body', value: productJson(NEW_PRICE) },
          ],
        },
      ],
    },
  });

  t.phase(L('Next read', 'Lượt đọc kế tiếp'));
  s.hop('shopper', 'api', {
    wait: 1800,
    duration: NET_CLIENT,
    title: same('GET /products/42'),
    detail: L(
      'Two seconds later a shopper opens the product page. The handler runs the same cache-aside code as always.',
      'Hai giây sau, một người mua mở trang sản phẩm. Handler chạy đúng đoạn mã cache-aside như mọi khi.',
    ),
    packet: httpGet('reread-http-get'),
  });
  const arrived = t.now;
  s.hop('api', 'redis', {
    duration: NET_REDIS,
    title: same('GET product:42'),
    detail: L(
      'The API asks Redis for the key. Had the write skipped the DEL, this lookup would be a hit and return the old price.',
      'API hỏi Redis về key này. Nếu lượt ghi bỏ qua lệnh DEL, lần tra này sẽ là hit và trả về giá cũ.',
    ),
    packet: redisGet('reread-redis-get'),
  });
  misses = 2;
  s.hop('redis', 'api', {
    wait: 1,
    duration: NET_REDIS,
    title: L('Null reply: miss', 'Trả về nil: miss'),
    detail: L(
      'The key is gone, so Redis reports a miss. This miss is deliberate: it is how the write forces the next read back to the source of truth.',
      'Key không còn nên Redis báo miss. Lần miss này là có chủ đích: đó là cách lượt ghi buộc lượt đọc kế tiếp quay về nguồn dữ liệu gốc.',
    ),
    packet: redisNil('reread-redis-nil'),
    state: [productRowPanel(rowPrice, false), keyspace(['misses'])],
  });
  s.hop('api', 'postgres', {
    duration: NET_POSTGRES,
    title: L('SELECT product 42', 'SELECT sản phẩm 42'),
    detail: L(
      'The handler falls back to PostgreSQL with the same query as on the cold path. One slow request is the price of the invalidation.',
      'Handler quay về PostgreSQL với đúng query của đường cache nguội. Một yêu cầu chậm là cái giá phải trả cho việc huỷ cache.',
    ),
    packet: sqlSelect('reread-sql-select'),
  });
  s.hop('postgres', 'api', {
    wait: QUERY_MS,
    duration: NET_POSTGRES,
    title: L('One row, new price', 'Một dòng, giá mới'),
    detail: L(
      'After executing the query PostgreSQL returns the committed row, now with the price 1,690,000. The read happens after the commit, so it cannot see the old value.',
      'Sau khi thực thi query, PostgreSQL trả về dòng đã commit, giờ mang giá 1.690.000. Lượt đọc diễn ra sau commit nên không thể thấy giá trị cũ.',
    ),
    packet: sqlRow('reread-sql-row', NEW_PRICE),
  });
  entry = { price: NEW_PRICE, ttl: TTL_SECONDS };
  s.hop('api', 'redis', {
    duration: NET_REDIS,
    title: same('SETEX product:42 60'),
    detail: L(
      'The API refills the cache with the new price and a fresh 60-second TTL, and Redis replies OK. If a slow reader ever wrote an old value here after a DEL, the TTL would still bound how long it survives.',
      'API nạp lại cache với giá mới cùng TTL 60 giây mới, và Redis trả lời OK. Nếu có lượt đọc chậm nào ghi giá trị cũ vào đây sau lệnh DEL, TTL vẫn giới hạn thời gian nó tồn tại.',
    ),
    packet: redisSetex('reread-redis-setex', NEW_PRICE),
    state: [productRowPanel(rowPrice, false), keyspace(['value', 'ttl'])],
  });
  const serverMs = t.now + NET_REDIS - arrived;
  s.hop('api', 'shopper', {
    wait: NET_REDIS,
    duration: NET_CLIENT,
    status: 'success',
    title: same('200 OK'),
    detail: L(
      'The shopper sees the sale price on the first read after the change. Cache and database agree again, and later readers get fast hits with the correct value.',
      'Người mua thấy giá khuyến mãi ngay ở lượt đọc đầu tiên sau thay đổi. Cache và cơ sở dữ liệu lại khớp nhau, và những người đọc sau nhận được hit nhanh với giá trị đúng.',
    ),
    packet: httpOk('reread-http-ok', NEW_PRICE, 'MISS', `cache;desc="miss", db;dur=${QUERY_MS + 2 * NET_POSTGRES}`),
  });

  return t.build(
    {
      ok: true,
      code: 'invalidated-refilled',
      summary: L(
        'The write deleted the key after committing, so the very next read missed, fetched the new price from PostgreSQL and refilled the cache. Without the DEL, shoppers would have been shown the old price until its TTL ran out.',
        'Lượt ghi đã xoá key sau khi commit, nên ngay lượt đọc kế tiếp bị miss, lấy giá mới từ PostgreSQL và nạp lại cache. Nếu thiếu lệnh DEL, người mua sẽ vẫn thấy giá cũ cho đến khi TTL hết.',
      ),
    },
    { cache: 'miss', databaseQueries: 2, invalidated: true, serverMs, stalePriceServed: false },
  );
}
