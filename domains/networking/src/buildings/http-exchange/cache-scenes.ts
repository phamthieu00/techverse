import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceNode } from '@techverse/lab-engine';
import { join, num, say } from '../../sim';
import { Tier, type Answer, type Origin, type Request, type Response } from './cache';

/** One way between a browser and the CDN, and between the CDN and the origin, in milliseconds. */
const EDGE = 10;
const HAUL = 75;

const HOST = 'shop.example';

export const kb = (bytes: number): LocalizedText => num(bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)} KB`);

const httpPacket = (id: string, summary: string, fields: [string, string | null][]): Packet => ({
  id,
  summary,
  tone: 'http',
  layers: [{ name: 'HTTP', summary, fields: fields.filter((entry): entry is [string, string] => entry[1] !== null).map(([name, value]) => ({ name, value })) }],
});

const statusLine = (status: 200 | 304) => (status === 304 ? '304 Not Modified' : '200 OK');

function storedPanel(answer: Answer, nodeId: string): StatePanel {
  return {
    id: `copy-${nodeId}`,
    nodeId,
    title: L('The copy in this cache', 'Bản lưu trong cache này'),
    rows: [
      { label: L('content', 'nội dung'), value: answer.response.body },
      { label: 'Cache-Control', value: answer.response.cacheControl ?? L('none', 'không có') },
      { label: 'ETag', value: answer.response.etag ?? L('none', 'không có') },
      { label: 'Age', value: `${answer.age}`, changed: true },
      { label: answer.freshFor > 0 ? L('fresh for another', 'còn tươi thêm') : L('stale for', 'đã cũ được'), value: `${Math.abs(answer.freshFor)} s`, changed: true },
    ],
  };
}

function originTrip(t: TraceBuilder, request: Request, cached: Answer, upstream: Answer, note?: LocalizedText) {
  // A cache that already held a copy asks with that copy's validator.
  const conditional = cached.validator !== null;
  t.hop('cdn', 'origin', {
    title: cached.background ? L('In the background: still valid?', 'Chạy nền: còn dùng được không?') : conditional ? L('Still valid?', 'Còn dùng được không?') : say('GET {url}', 'GET {url}', { url: request.url }),
    detail: join(
      note,
      conditional ? L('The CDN sends the ETag of its copy in `If-None-Match`. The origin compares, and need not send the body again if nothing has changed.', 'CDN gửi ETag của bản nó đang giữ trong `If-None-Match`. Origin so sánh, và không phải gửi lại phần thân nếu không có gì thay đổi.') : L('The CDN has nothing it could use, so the request goes all the way.', 'CDN không có gì dùng được, nên yêu cầu phải đi hết chặng đường.'),
    ),
    packet: httpPacket('origin-request', `GET ${request.url}`, [['Host', HOST], ['If-None-Match', cached.validator]]),
    duration: HAUL,
  });
  t.hop('origin', 'cdn', {
    title: say('{s}, {b}', '{s}, {b}', { s: statusLine(upstream.status), b: kb(upstream.bytes) }),
    detail: upstream.status === 304 ? L('Only headers travel. The copy counts as new again, and its age starts from zero.', 'Chỉ có header được gửi. Bản lưu lại được coi như mới, và tuổi của nó tính lại từ 0.') : L('A complete response with its caching rules.', 'Một phản hồi đầy đủ kèm luật cache của nó.'),
    packet: httpPacket('origin-response', `HTTP ${statusLine(upstream.status)}`, [['Cache-Control', upstream.response.cacheControl], ['ETag', upstream.response.etag], ['Vary', upstream.response.vary]]),
    duration: HAUL,
  });
}

/** Draws what the tiers did with one request of the browser `who`. */
export function drawAnswer(t: TraceBuilder, who: string, request: Request, answer: Answer, note?: LocalizedText) {
  if (answer.verdict === 'fresh') {
    t.local(who, { title: L('Answered from the browser cache', 'Trả lời từ cache của trình duyệt'), detail: join(note, say('The copy is {a} s old and fresh for another {f} s. No packet leaves the machine.', 'Bản lưu đã được {a} s và còn tươi thêm {f} s. Không gói nào rời máy.', { a: answer.age, f: answer.freshFor })), status: 'success', state: [storedPanel(answer, who)] });
    return;
  }
  const cdn = answer.upstream;
  if (!cdn) return;
  const conditional = answer.validator !== null;
  t.hop(who, 'cdn', {
    title: say('GET {url}', 'GET {url}', { url: request.url }),
    detail: join(note, answer.verdict === 'miss' && L('This browser has no copy yet, so it asks without conditions.', 'Trình duyệt này chưa có bản lưu nào, nên nó hỏi không kèm điều kiện.'), conditional && L('The browser’s copy is stale, so it asks with `If-None-Match` whether it may go on using it.', 'Bản lưu của trình duyệt đã cũ, nên nó hỏi bằng `If-None-Match` xem có được dùng tiếp không.')),
    packet: httpPacket('request', `GET ${request.url}`, [['Host', HOST], ['If-None-Match', answer.validator], ...Object.entries(request.headers).map(([name, value]): [string, string] => [name, value])]),
    duration: EDGE,
  });
  if (cdn.upstream && !cdn.background) originTrip(t, request, cdn, cdn.upstream);
  t.hop('cdn', who, {
    title: say('{s}, {b}, Age: {a}', '{s}, {b}, Age: {a}', { s: statusLine(cdn.status), b: kb(cdn.bytes), a: cdn.age }),
    detail:
      cdn.verdict === 'fresh'
        ? say('The CDN has a fresh copy and answers by itself, {ms} ms away instead of {far} ms.', 'CDN có bản còn tươi và tự trả lời, cách {ms} ms thay vì {far} ms.', { ms: 2 * EDGE, far: 2 * (EDGE + HAUL) })
        : cdn.verdict === 'stale-served'
          ? say('The copy has been stale for {s} s, but `stale-while-revalidate` allows it to be served once more, so nobody waits.', 'Bản lưu đã cũ được {s} s, nhưng `stale-while-revalidate` cho phép dùng thêm một lần nữa, nên không ai phải chờ.', { s: -cdn.freshFor })
          : cdn.status === 304
            ? L('The browser keeps its own copy. The body did not travel at all.', 'Trình duyệt giữ nguyên bản của mình. Phần thân không hề được gửi.')
            : L('The CDN stores the response, if the rules allow it, and passes it on.', 'CDN lưu phản hồi, nếu luật cho phép, rồi chuyển tiếp.'),
    packet: httpPacket('response', `HTTP ${statusLine(cdn.status)}`, [['Cache-Control', cdn.response.cacheControl], ['ETag', cdn.response.etag], ['Vary', cdn.response.vary], ['Age', String(cdn.age)]]),
    duration: EDGE,
    state: [storedPanel(cdn, 'cdn')],
  });
  if (cdn.upstream && cdn.background) originTrip(t, request, cdn, cdn.upstream, L('The visitor has the answer already.', 'Khách đã có câu trả lời rồi.'));
}

const browserNode = (id: string, name: string, y: number): TraceNode => ({ id, kind: 'client', label: say('{n}’s browser', 'Trình duyệt của {n}', { n: name }), caption: L('private cache', 'cache riêng'), position: { x: 0, y } });

const CDN_NODE: TraceNode = { id: 'cdn', kind: 'cache', label: L('CDN', 'CDN'), caption: L('shared cache', 'cache dùng chung'), position: { x: 280, y: 100 } };
const ORIGIN_NODE: TraceNode = { id: 'origin', kind: 'server', label: L('Origin', 'Origin'), caption: HOST, position: { x: 560, y: 100 } };

type Person = readonly [node: string, name: string];
const LAN_AND_MINH: readonly Person[] = [['lan', 'Lan'], ['minh', 'Minh']];

export function cacheTrace(id: string, title: LocalizedText, present: readonly Person[] = LAN_AND_MINH, extra: TraceNode[] = []): TraceBuilder {
  const clients = [...present.map(([node, name], index) => browserNode(node, name, present.length === 1 ? 100 : index * 200)), ...extra];
  return traceBuilder({
    id,
    title,
    nodes: [...clients, CDN_NODE, ORIGIN_NODE],
    links: [...clients.map(({ id: node }) => ({ id: `${node}-cdn`, a: node, b: 'cdn' })), { id: 'cdn-origin', a: 'cdn', b: 'origin' }],
    lanes: [...clients.map((node) => node.id), 'cdn', 'origin'],
  });
}

const clock = (second: number) => `09:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}`;

const at = (t: TraceBuilder, second: number, text: LocalizedText) => {
  t.phase(say('{t}: {x}', '{t}: {x}', { t: clock(second), x: text }));
};

const price = (cacheControl: string, changesAt: number): Origin => (_request, now): Response => {
  const release = now >= changesAt ? 2 : 1;
  return { body: release === 1 ? 'price 1,890,000' : 'price 1,690,000', bytes: 18_400, cacheControl, etag: release === 1 ? '"p42-r1"' : '"p42-r2"', vary: null };
};

const PRODUCT: Request = { url: '/products/42', headers: {} };

// --- Scenario 1: fresh, stale, 304 ------------------------------------------------------------------------

export function validationScenario(): Trace {
  const cdn = new Tier('cdn', price('public, max-age=60', 150));
  const lan = new Tier('browser', cdn);
  const t = cacheTrace('http-validation', L('Fresh, stale and still valid', 'Còn tươi, đã cũ và vẫn dùng được'), [['lan', 'Lan']]);
  at(t, 0, L('first visit', 'lần ghé đầu'));
  drawAnswer(t, 'lan', PRODUCT, lan.handle(PRODUCT, 0));
  at(t, 40, L('back again', 'quay lại'));
  drawAnswer(t, 'lan', PRODUCT, lan.handle(PRODUCT, 40));
  at(t, 100, L('the 60 seconds are over', 'đã hết 60 giây'));
  const still = lan.handle(PRODUCT, 100);
  drawAnswer(t, 'lan', PRODUCT, still);
  at(t, 170, L('the price has changed', 'giá đã đổi'));
  const changed = lan.handle(PRODUCT, 170);
  drawAnswer(t, 'lan', PRODUCT, changed);
  return t.build(
    { ok: true, code: 'validated', summary: L('Four visits: one full transfer, one without any network, one 304 without a body, and a second full transfer only because the price had changed.', 'Bốn lần ghé: một lần truyền đủ, một lần không dùng tới mạng, một lần 304 không kèm phần thân, và lần truyền đủ thứ hai chỉ vì giá đã đổi.') },
    { third: still.upstream?.status ?? 0, fourth: changed.upstream?.status ?? 0, bytesFourth: changed.upstream?.bytes ?? 0 },
  );
}

// --- Scenario 2: stale-while-revalidate ----------------------------------------------------------------------

export function staleWhileRevalidateScenario(): Trace {
  const cdn = new Tier('cdn', price('public, max-age=60, stale-while-revalidate=300', 90));
  const t = cacheTrace('http-swr', L('Nobody waits for the origin', 'Không ai phải chờ origin'));
  at(t, 0, L('Lan fills the CDN', 'Lan làm đầy CDN'));
  drawAnswer(t, 'lan', PRODUCT, new Tier('browser', cdn).handle(PRODUCT, 0));
  at(t, 100, L('Minh comes after the 60 seconds', 'Minh tới sau 60 giây'));
  const stale = new Tier('browser', cdn).handle(PRODUCT, 100);
  drawAnswer(t, 'minh', PRODUCT, stale);
  at(t, 103, L('three seconds later', 'ba giây sau'));
  const next = new Tier('browser', cdn).handle(PRODUCT, 103);
  drawAnswer(t, 'lan', PRODUCT, next, L('Lan opens the page on another device.', 'Lan mở trang trên một thiết bị khác.'));
  return t.build(
    { ok: true, code: 'served-stale-once', summary: L('Minh got the old price at once, and the next visitor the new one. Only the CDN waited for the origin.', 'Minh nhận ngay giá cũ, khách kế tiếp nhận giá mới. Chỉ có CDN phải chờ origin.') },
    { minhSaw: stale.response.body, nextSaw: next.response.body },
  );
}

// --- Scenario 3: a personal page in a shared cache ---------------------------------------------------------------

export function leakScenario(): Trace {
  const origin: Origin = (request) => ({ body: `account of ${request.headers.cookie === 'sid=lan' ? 'Lan' : 'Minh'}`, bytes: 2100, cacheControl: 'public, max-age=300', etag: null, vary: null });
  const cdn = new Tier('cdn', origin);
  const t = cacheTrace('http-leak', L('Your account, but not yours', 'Tài khoản của bạn, mà không phải của bạn'));
  const account = (who: string): Request => ({ url: '/account', headers: { cookie: `sid=${who}` } });
  t.local('origin', { title: L('One rule for everything', 'Một luật cho tất cả'), detail: L('To relieve the servers somebody added `Cache-Control: public, max-age=300` to every response of the site.', 'Để giảm tải cho máy chủ, ai đó đã thêm `Cache-Control: public, max-age=300` vào mọi phản hồi của trang.') });
  at(t, 0, L('Lan opens her account', 'Lan mở tài khoản'));
  drawAnswer(t, 'lan', account('lan'), new Tier('browser', cdn).handle(account('lan'), 0));
  at(t, 45, L('Minh opens his', 'Minh mở tài khoản của mình'));
  const wrong = new Tier('browser', cdn).handle(account('minh'), 45);
  drawAnswer(t, 'minh', account('minh'), wrong);
  t.local('minh', { title: say('Minh sees: {b}', 'Minh thấy: {b}', { b: wrong.response.body }), detail: L('The key of a cache entry is the method and the URL. The cookie is not part of it, and nothing in the response said that the content belongs to one person. `Cache-Control: private` would have kept the page out of the CDN.', 'Khoá của một mục trong cache là phương thức và URL. Cookie không nằm trong đó, và phản hồi không hề nói rằng nội dung thuộc về một người. `Cache-Control: private` đã giữ được trang này khỏi CDN.'), status: 'error' });
  return t.build({ ok: false, code: 'leaked', summary: L('The CDN handed Lan’s account page to Minh, exactly as it had been told to.', 'CDN đưa trang tài khoản của Lan cho Minh, đúng như nó được bảo.') }, { minhSaw: wrong.response.body });
}
