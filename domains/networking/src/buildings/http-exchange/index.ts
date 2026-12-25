import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import type { LabConfig, LabDefinition, PacketLayer, Trace } from '@techverse/lab-engine';
import {
  ADDR,
  buildRequest,
  CERTS,
  createSim,
  headerValue,
  homeNetwork,
  httpFetch,
  parseIp,
  plain,
  say,
  TOKENS,
  type FetchResult,
  type Network,
  type Sim,
} from '../../sim';
import { leakScenario, staleWhileRevalidateScenario, validationScenario } from './cache-scenes';
import { changingEtag } from './flapping-etags';
import { releaseLab } from './release-lab';

const ip = (text: string) => parseIp(text) ?? 0;
const SHOP = 'shop.techverse.example';
const SHOP_CHAIN = [CERTS.shopApi, CERTS.intermediate];

// --- A cached DNS answer ---------------------------------------------------------------------

const DNS_ID = '0x3f2a';
const DNS_SPORT = 41873;
const CACHED_TTL = 247;
/** Header 12 + QNAME (1+4+1+9+1+7+1 = 24) + QTYPE/QCLASS 4. */
const QUERY_BYTES = 40;
/** The query plus one A record: name pointer 2, type 2, class 2, TTL 4, length 2, address 4. */
const RESPONSE_BYTES = QUERY_BYTES + 16;

function dnsLayer(kind: 'query' | 'response'): PacketLayer {
  return {
    name: 'DNS',
    summary: kind === 'query' ? `Standard query ${DNS_ID} A ${SHOP}` : `Standard query response ${DNS_ID} A ${SHOP} A ${ADDR.web}`,
    fields: [
      { name: 'Transaction ID', value: DNS_ID },
      { name: 'Flags', value: kind === 'query' ? '0x0100 (standard query, recursion desired)' : '0x8180 (response, recursion desired, recursion available)' },
      { name: 'Question', value: `${SHOP} A IN` },
      ...(kind === 'response' ? [{ name: 'Answer', value: `${SHOP} ${CACHED_TTL} IN A ${ADDR.web}` }] : []),
    ],
  };
}

/** A stub lookup: the laptop asks the resolver, which answers from its cache. */
function cachedLookup(sim: Sim): boolean {
  sim.phase(say('DNS lookup', 'Tra cứu DNS'));
  const query = sim.send(
    'laptop',
    { src: sim.ip('laptop'), dst: ip(ADDR.resolver), proto: 'udp', sport: DNS_SPORT, dport: 53, length: QUERY_BYTES, app: { tone: 'dns', summary: `DNS query A ${SHOP}`, layers: [dnsLayer('query')] } },
    {
      title: say('DNS query: A {name}', 'Truy vấn DNS: A {name}', { name: SHOP }),
      detail: say(
        'Before anything else the browser needs an address. It asks its resolver, {resolver}, for the A record of {name}: one UDP datagram to port 53.',
        'Trước mọi thứ, trình duyệt cần một địa chỉ. Nó hỏi resolver {resolver} bản ghi A của {name}: một datagram UDP tới cổng 53.',
        { resolver: ADDR.resolver, name: SHOP },
      ),
    },
  );
  if (!query.ok) return false;
  sim.local('resolver', {
    title: say('Cache hit', 'Có sẵn trong cache'),
    detail: say(
      'The resolver looked this name up recently: the answer is still in its cache with {ttl} s of its TTL left, so it does not need to ask the root, the .example servers or ns1.techverse.example.',
      'Resolver vừa tra tên này gần đây: câu trả lời vẫn nằm trong cache và TTL còn {ttl} giây, nên không cần hỏi máy chủ gốc, máy chủ .example hay ns1.techverse.example.',
      { ttl: CACHED_TTL },
    ),
    status: 'success',
  });
  const answer = sim.send(
    'resolver',
    { src: query.packet.dst, dst: query.packet.src, proto: 'udp', sport: 53, dport: query.packet.sport ?? DNS_SPORT, length: RESPONSE_BYTES, app: { tone: 'dns', summary: `DNS response A ${ADDR.web}`, layers: [dnsLayer('response')] } },
    {
      title: say('DNS answer: {ip}', 'Trả lời DNS: {ip}', { ip: ADDR.web }),
      detail: say('{name} is {ip}. Now the browser knows where to connect.', '{name} có địa chỉ {ip}. Giờ trình duyệt đã biết phải kết nối tới đâu.', { name: SHOP, ip: ADDR.web }),
    },
  );
  return answer.ok;
}

// --- Visualization: the whole journey --------------------------------------------------------------

const flowNetwork = (id: string, title: LocalizedText): Network => homeNetwork({ id, title, servers: ['web', 'resolver'], lanes: ['laptop', 'edge', 'internet', 'resolver', 'web'] });

function requestFlow(scheme: 'https' | 'http'): Trace {
  const https = scheme === 'https';
  const sim = createSim(flowNetwork(`request-flow-${scheme}`, https ? L('Opening https://shop.techverse.example/products/42', 'Mở https://shop.techverse.example/products/42') : L('Opening http://shop.techverse.example/products/42', 'Mở http://shop.techverse.example/products/42')));
  if (!cachedLookup(sim)) return sim.build({ ok: false, code: 'dns', summary: L('The DNS query got no answer.', 'Truy vấn DNS không có câu trả lời.') });
  const result = httpFetch(sim, {
    client: 'laptop',
    serverIp: ip(ADDR.web),
    scheme,
    host: SHOP,
    request: buildRequest({ method: 'GET', path: '/products/42', host: SHOP, token: TOKENS.customer }),
    ...(https ? { tls: { chain: SHOP_CHAIN, deferFinished: true } } : {}),
    phases: true,
    close: true,
  });
  const response = result.response;
  const ok = result.stage === 'done' && response !== undefined;
  return sim.build(
    {
      ok,
      code: response ? String(response.status) : result.stage,
      summary: !response
        ? L('The request did not complete.', 'Yêu cầu không hoàn tất.')
        : https
          ? say('DNS, then TCP, then TLS, and only then HTTP: {status} after {ms} ms. TCP and TLS each cost a round trip before the request could leave.', 'DNS, rồi TCP, rồi TLS, và chỉ sau đó mới tới HTTP: {status} sau {ms} ms. TCP và TLS mỗi bên tốn một lượt đi về trước khi yêu cầu được gửi đi.', { status: `${response.status} ${response.reason}`, ms: sim.now })
          : say('Plain HTTP on port 80 only says “go to {location}”. The browser now has to repeat TCP, add TLS and ask again: the redirect costs a full extra connection.', 'HTTP thuần trên cổng 80 chỉ nói “hãy tới {location}”. Trình duyệt phải làm lại TCP, thêm TLS rồi hỏi lại: lần chuyển hướng này tốn thêm cả một kết nối.', { location: headerValue(response, 'Location') ?? '' }),
    },
    { status: response?.status ?? 0, stage: result.stage },
  );
}

// --- Lab: predict the status code -------------------------------------------------------------------

const STATUS_OPTIONS = ['200', '201', '204', '301', '400', '401', '403', '404', '405', '415'];

const BODIES: Record<string, { contentType: string; body: string } | undefined> = {
  none: undefined,
  json: { contentType: 'application/json', body: '{"productId":42,"quantity":1}' },
  form: { contentType: 'application/x-www-form-urlencoded', body: 'productId=42&quantity=1' },
};

const TOKEN_CHOICES: Record<string, string | undefined> = { none: undefined, customer: TOKENS.customer, admin: TOKENS.admin };

function labRequest(config: LabConfig) {
  const body = BODIES[String(config.body)];
  const token = TOKEN_CHOICES[String(config.auth)];
  return buildRequest({
    method: String(config.method),
    path: String(config.path),
    host: SHOP,
    ...(token ? { token } : {}),
    ...(body ? { contentType: body.contentType, body: body.body } : {}),
  });
}

const factsOf = (result: FetchResult, config: LabConfig) => ({
  scheme: result.scheme,
  method: result.request.method,
  path: result.request.path,
  status: result.response?.status ?? 0,
  location: result.response ? (headerValue(result.response, 'Location') ?? '') : '',
  tls: result.scheme === 'https' ? (result.tls?.ok ? 'complete' : 'failed') : 'none',
  predicted: String(config.predict),
});

const requestBuilder: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Create an order over HTTPS: the shop answers 201 Created, and you predicted it.', 'Tạo một đơn hàng qua HTTPS: cửa hàng trả lời 201 Created, và bạn đã đoán đúng.'),
  brief: L(
    'Build a request to the shop API at `shop.techverse.example` and **predict the status code** before you run it. The server’s rules are the usual ones: plain HTTP is only redirected to HTTPS; `/products/42` exists; creating an order is `POST /orders` and needs a token and a JSON body; deleting a product needs the **admin** role. Each run shows the whole exchange, TCP and TLS included, and the response the router really computed.',
    'Dựng một yêu cầu tới API của cửa hàng ở `shop.techverse.example` và **đoán mã trạng thái** trước khi chạy. Server tuân theo các quy tắc quen thuộc: HTTP thuần chỉ được chuyển hướng sang HTTPS; `/products/42` có tồn tại; tạo đơn hàng là `POST /orders`, cần token và phần thân JSON; xoá sản phẩm cần quyền **admin**. Mỗi lần chạy cho thấy toàn bộ cuộc trao đổi, kể cả TCP và TLS, cùng phản hồi mà router thực sự tính ra.',
  ),
  params: [
    {
      id: 'scheme',
      kind: 'select',
      label: L('Scheme', 'Giao thức'),
      options: [
        { value: 'https', label: L('https:// (port 443)', 'https:// (cổng 443)') },
        { value: 'http', label: L('http:// (port 80)', 'http:// (cổng 80)') },
      ],
      default: 'https',
    },
    {
      id: 'method',
      kind: 'select',
      label: L('Method', 'Phương thức'),
      options: ['GET', 'POST', 'PUT', 'DELETE'].map((value) => ({ value, label: plain(value) })),
      default: 'GET',
    },
    {
      id: 'path',
      kind: 'select',
      label: L('Path', 'Đường dẫn'),
      options: ['/products/42', '/products/99', '/orders'].map((value) => ({ value, label: plain(value) })),
      default: '/products/42',
    },
    {
      id: 'auth',
      kind: 'select',
      label: L('Authorization', 'Authorization'),
      options: [
        { value: 'none', label: L('No header', 'Không có header') },
        { value: 'customer', label: L('Bearer token of a customer', 'Bearer token của khách hàng') },
        { value: 'admin', label: L('Bearer token of an admin', 'Bearer token của admin') },
      ],
      default: 'none',
    },
    {
      id: 'body',
      kind: 'select',
      label: L('Body', 'Phần thân'),
      options: [
        { value: 'none', label: L('None', 'Không có') },
        { value: 'json', label: L('JSON: {"productId":42,"quantity":1}', 'JSON: {"productId":42,"quantity":1}') },
        { value: 'form', label: L('Form: productId=42&quantity=1', 'Form: productId=42&quantity=1') },
      ],
      default: 'none',
    },
    {
      id: 'predict',
      kind: 'select',
      label: L('Your prediction', 'Dự đoán của bạn'),
      options: STATUS_OPTIONS.map((value) => ({ value, label: plain(value) })),
      default: '200',
    },
  ],
  simulate(config) {
    const scheme = config.scheme === 'http' ? 'http' : 'https';
    const sim = createSim(homeNetwork({ id: 'request-builder', title: L('Request builder', 'Dựng yêu cầu'), servers: ['web'], lanes: ['laptop', 'edge', 'internet', 'web'] }));
    const result = httpFetch(sim, {
      client: 'laptop',
      serverIp: ip(ADDR.web),
      scheme,
      host: SHOP,
      request: labRequest(config),
      ...(scheme === 'https' ? { tls: { chain: SHOP_CHAIN, deferFinished: true } } : {}),
      phases: true,
      close: true,
    });
    const facts = factsOf(result, config);
    const ok = facts.status === 201 && facts.tls === 'complete' && facts.predicted === '201';
    return sim.build(
      {
        ok,
        code: facts.status ? String(facts.status) : result.stage,
        summary: result.response
          ? say('{method} {url} → {status}. You predicted {predicted}.', '{method} {url} → {status}. Bạn đã đoán {predicted}.', {
              method: facts.method,
              url: `${scheme}://${SHOP}${facts.path}`,
              status: `${result.response.status} ${result.response.reason}`,
              predicted: facts.predicted,
            })
          : L('No response arrived.', 'Không có phản hồi nào.'),
      },
      facts,
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const status = Number(facts.status);
    return [
      { id: 'https', label: L('The request travels over HTTPS', 'Yêu cầu đi qua HTTPS'), passed: facts.tls === 'complete', detail: say('Scheme: {scheme}', 'Giao thức: {scheme}', { scheme: String(facts.scheme) }) },
      { id: 'created', label: L('The shop answers 201 Created', 'Cửa hàng trả lời 201 Created'), passed: status === 201, detail: say('Status: {status}', 'Mã trạng thái: {status}', { status }) },
      {
        id: 'location',
        label: L('The response says where the new order lives (Location)', 'Phản hồi cho biết đơn hàng mới nằm ở đâu (Location)'),
        passed: status === 201 && String(facts.location).startsWith('/orders/'),
        ...(facts.location ? { detail: say('Location: {location}', 'Location: {location}', { location: String(facts.location) }) } : {}),
      },
      {
        id: 'prediction',
        label: L('Your prediction matches the status code', 'Dự đoán của bạn khớp với mã trạng thái'),
        passed: String(status) === String(facts.predicted),
        detail: say('Predicted {predicted}, got {status}', 'Đoán {predicted}, nhận {status}', { predicted: String(facts.predicted), status }),
      },
    ];
  },
};

// --- Building -----------------------------------------------------------------------------------------

export const content: BuildingContent = {
  units: {
    'networking.http-exchange.http-and-https': theoryUnit({
      en: () => import('./lessons/http-and-https.en'),
      vi: () => import('./lessons/http-and-https.vi'),
    }),
    'networking.http-exchange.request-flow': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'What happens when you open https://shop.techverse.example/products/42, in the order it really happens: a DNS query, the TCP handshake, the TLS 1.3 handshake, and only then the HTTP request and its response. Every packet below was computed by the simulator; open the inspector to see the layers each one carries.',
        'Điều gì xảy ra khi bạn mở https://shop.techverse.example/products/42, theo đúng thứ tự thực tế: một truy vấn DNS, bắt tay TCP, bắt tay TLS 1.3, và chỉ sau đó mới tới yêu cầu HTTP cùng phản hồi của nó. Mọi gói tin dưới đây đều do bộ mô phỏng tính ra; mở phần soi gói tin để xem các tầng mà mỗi gói mang theo.',
      ),
      scenarios: [
        { id: 'https', label: L('HTTPS', 'HTTPS'), description: L('DNS, TCP, TLS, then GET /products/42 → 200 OK.', 'DNS, TCP, TLS, rồi GET /products/42 → 200 OK.'), build: () => requestFlow('https') },
        { id: 'http', label: L('Plain HTTP on port 80', 'HTTP thuần trên cổng 80'), description: L('The server only redirects: 301 Moved Permanently to https.', 'Server chỉ chuyển hướng: 301 Moved Permanently sang https.'), build: () => requestFlow('http') },
      ],
    },
    'networking.http-exchange.request-builder': { kind: 'lab', lab: requestBuilder },
    'networking.http-exchange.http-caching': theoryUnit({
      en: () => import('./lessons/http-caching.en'),
      vi: () => import('./lessons/http-caching.vi'),
    }),
    'networking.http-exchange.inside-the-caches': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A browser, a CDN and an origin, and between them nothing but a few response headers. First one visitor returns to a page while its copy is fresh, stale and finally outdated. Then a CDN hands out an old copy so that nobody has to wait. In the third scenario a header that was meant to relieve the servers shows one customer the account of another.',
        'Một trình duyệt, một CDN và một origin, và giữa chúng không có gì ngoài vài header phản hồi. Đầu tiên, một khách quay lại trang khi bản lưu còn tươi, rồi đã cũ, và cuối cùng là lỗi thời. Sau đó một CDN đưa ra bản cũ để không ai phải chờ. Ở kịch bản thứ ba, một header vốn để giảm tải cho máy chủ lại cho khách này xem tài khoản của khách khác.',
      ),
      scenarios: [
        { id: 'validation', label: L('Fresh, stale, 304', 'Còn tươi, đã cũ, 304'), description: L('Four visits to one page, and only two full transfers.', 'Bốn lần ghé một trang, mà chỉ hai lần truyền đủ.'), build: validationScenario },
        { id: 'swr', label: L('Stale while revalidating', 'Dùng bản cũ trong lúc làm mới'), description: L('The visitor gets the old copy at once, the CDN fetches the new one in the background.', 'Khách nhận ngay bản cũ, CDN lấy bản mới ở chế độ nền.'), build: staleWhileRevalidateScenario },
        { id: 'leak', label: L('A personal page in the CDN', 'Trang cá nhân nằm trong CDN'), description: L('The word public on an account page, and what the next visitor sees.', 'Từ public trên một trang tài khoản, và điều người khách tiếp theo nhìn thấy.'), build: leakScenario },
      ],
    },
    'networking.http-exchange.cache-policy-lab': { kind: 'lab', lab: releaseLab },
    'networking.http-exchange.the-changing-etag': { kind: 'challenge', challenge: changingEtag },
  },
};
