import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { sameBytes } from './cipher';
import { hex, hmac, utf8 } from './sha256';

/**
 * Challenge: some webhooks fail their HMAC check since the day the secret was
 * rotated. The secret is fine. The middleware parses the JSON, and the check
 * signs a text that was written again from the parsed object. Real SHA-256,
 * real `JSON.parse` and `JSON.stringify`.
 */

type FixId = 'rotate-again' | 'tolerance' | 'sort-keys' | 'trust-source' | 'raw-bytes';

interface Verifier {
  secret: string;
  signs: 'reserialised' | 'sorted' | 'raw';
  toleranceSeconds: number;
  trustsSource: boolean;
}

const OLD_SECRET = 'demo-webhook-secret-2025';
const SECRET = 'demo-webhook-secret-2026';
const BROKEN: Verifier = { secret: SECRET, signs: 'reserialised', toleranceSeconds: 300, trustsSource: false };

const FIXES: Record<FixId, Verifier> = {
  'rotate-again': { ...BROKEN, secret: 'demo-webhook-secret-2026b' },
  tolerance: { ...BROKEN, toleranceSeconds: 3 * 86_400 },
  'sort-keys': { ...BROKEN, signs: 'sorted' },
  'trust-source': { ...BROKEN, trustsSource: true },
  'raw-bytes': { ...BROKEN, signs: 'raw' },
};

interface Delivery {
  id: string;
  body: string;
  /** Seconds between signing and arrival. */
  age: number;
  source: string;
}

const NOW = 1_770_000_000;
const SENDER = '203.0.113.50';

/** Exactly the bytes the payment provider sends. Its JSON writer keeps decimals and escapes letters outside ASCII. */
const EVENTS: Delivery[] = [
  '{"id":"evt_701","type":"payment.paid","amount":24.55,"name":"Minh Tran"}',
  '{"id":"evt_702","type":"payment.paid","amount":19.90,"name":"Lan Pham"}',
  '{"id":"evt_703","type":"payment.paid","amount":7.25,"name":"Omar Haddad"}',
  String.raw`{"id":"evt_704","type":"payment.paid","amount":63.15,"name":"Zo\u00eb Martin"}`,
  '{"id":"evt_705","type":"payment.failed","amount":12.49,"name":"Ana Costa"}',
  '{"id":"evt_706","type":"payment.paid","amount":1200.00,"name":"Ivo Berg"}',
  '{"id":"evt_707","type":"payment.paid","amount":88.35,"name":"Mai Do"}',
  '{"id":"evt_708","type":"payment.paid","amount":31.75,"name":"Tom Reed"}',
].map((body, index) => ({ id: `evt_${701 + index}`, body, age: 2 + (index % 3), source: SENDER }));

const FORGED: Delivery = { id: 'evt_999', body: '{"id":"evt_999","type":"payment.paid","amount":950.25,"name":"Nobody"}', age: 1, source: SENDER };
const REPLAYED: Delivery = { ...(EVENTS[0] ?? FORGED), age: 86_400 };

const sign = (secret: string, timestamp: number, body: string): Uint8Array => hmac(utf8(secret), utf8(`${timestamp}.${body}`));

function rewritten(verifier: Verifier, raw: string): string {
  if (verifier.signs === 'raw') return raw;
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (verifier.signs === 'reserialised') return JSON.stringify(parsed);
  return JSON.stringify(Object.fromEntries(Object.entries(parsed).sort(([a], [b]) => (a < b ? -1 : 1))));
}

type Verdict = 'accepted' | 'too-old' | 'mismatch';

function check(verifier: Verifier, delivery: Delivery, signedWith: string): { verdict: Verdict; expected: string; received: string } {
  const timestamp = NOW - delivery.age;
  const received = sign(signedWith, timestamp, delivery.body);
  const expected = sign(verifier.secret, timestamp, rewritten(verifier, delivery.body));
  const verdict: Verdict = delivery.age > verifier.toleranceSeconds ? 'too-old' : sameBytes(expected, received) || (verifier.trustsSource && delivery.source === SENDER) ? 'accepted' : 'mismatch';
  return { verdict, expected: hex(expected), received: hex(received) };
}

const VERDICT_TEXT: Record<Verdict, LocalizedText> = {
  accepted: L('accepted', 'chấp nhận'),
  'too-old': L('refused: too old', 'từ chối: quá cũ'),
  mismatch: L('refused: signature', 'từ chối: chữ ký'),
};

const NODES: TraceNode[] = [
  { id: 'sender', kind: 'service', label: L('Payment provider', 'Nhà cung cấp thanh toán'), caption: 'pay.example', position: { x: 0, y: 60 } },
  { id: 'stranger', kind: 'user', label: L('A stranger', 'Một người lạ'), caption: L('knows the URL', 'biết URL'), position: { x: 0, y: 240 } },
  { id: 'middleware', kind: 'server', label: L('JSON middleware', 'Middleware JSON'), caption: 'orders-app', position: { x: 300, y: 140 } },
  { id: 'verify', kind: 'service', label: L('Signature check', 'Kiểm tra chữ ký'), caption: 'HMAC-SHA-256', position: { x: 580, y: 140 } },
];
const LINKS: TraceLink[] = [
  { id: 'sender-middleware', a: 'sender', b: 'middleware', label: 'HTTPS' },
  { id: 'stranger-middleware', a: 'stranger', b: 'middleware', label: 'HTTPS' },
  { id: 'middleware-verify', a: 'middleware', b: 'verify' },
];

function traceOf(verifier: Verifier, id: string): Trace {
  // A new secret is set on both sides, so the provider signs with whatever the shop has.
  const results = EVENTS.map((event) => ({ event, ...check(verifier, event, verifier.secret) }));
  const accepted = results.filter((result) => result.verdict === 'accepted').length;
  const forged = check(verifier, FORGED, 'a guess');
  const replayed = check(verifier, REPLAYED, verifier.secret);
  const t = traceBuilder({ id, title: L('Eight events, one forgery, one replay', 'Tám sự kiện, một giả mạo, một phát lại'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  t.phase(L('Real events', 'Sự kiện thật'));
  t.hop('sender', 'middleware', { title: say('{n} signed events arrive', '{n} sự kiện đã ký tới nơi', { n: EVENTS.length }), detail: L('Each has a header with a timestamp and an HMAC over timestamp, dot and body.', 'Mỗi sự kiện có một header chứa timestamp và HMAC tính trên timestamp, dấu chấm và body.') });
  t.hop('middleware', 'verify', { status: accepted === EVENTS.length ? 'success' : 'error', title: say('{n} of {m} accepted', 'Chấp nhận {n} trên {m}', { n: accepted, m: EVENTS.length }), detail: accepted === EVENTS.length ? L('No paid order waits for its confirmation.', 'Không đơn hàng đã trả tiền nào phải chờ xác nhận.') : L('Refused events are sent again for a while, and refused again. Those customers paid, and their orders stay open.', 'Các sự kiện bị từ chối được gửi lại một thời gian, rồi lại bị từ chối. Khách đã trả tiền, còn đơn hàng vẫn treo.'), state: [facts('events', 'verify', L('Verdicts', 'Kết quả'), results.map(({ event, verdict }) => [event.id, VERDICT_TEXT[verdict], verdict !== 'accepted']))] });
  t.phase(L('What the check is for', 'Bước kiểm tra tồn tại để làm gì'));
  t.hop('stranger', 'middleware', { title: same('{"type":"payment.paid","amount":950.25,…}'), detail: L('A message that claims to be a payment, with an invented signature and a forged source address in a header.', 'Một thông điệp tự nhận là thanh toán, với chữ ký bịa và địa chỉ nguồn giả mạo trong header.') });
  t.hop('middleware', 'verify', { status: forged.verdict === 'accepted' ? 'error' : 'success', title: say('Forgery: {v}', 'Giả mạo: {v}', { v: VERDICT_TEXT[forged.verdict] }), detail: forged.verdict === 'accepted' ? L('An order for 950 is shipped, and nobody paid.', 'Một đơn hàng trị giá 950 được gửi đi, và không ai trả tiền.') : L('Without the secret there is no valid HMAC.', 'Không có secret thì không có HMAC hợp lệ.') });
  t.hop('stranger', 'middleware', { title: L('Yesterday\'s event again, bit for bit', 'Sự kiện hôm qua, y nguyên từng bit'), detail: L('Captured from a log. Its signature is genuine.', 'Lấy được từ một tệp log. Chữ ký của nó là thật.') });
  t.hop('middleware', 'verify', { status: replayed.verdict === 'accepted' ? 'error' : 'success', title: say('Replay: {v}', 'Phát lại: {v}', { v: VERDICT_TEXT[replayed.verdict] }), detail: L('The timestamp is part of what is signed, so it cannot be refreshed.', 'Timestamp là một phần của nội dung được ký, nên không thể làm mới nó.') });
  const ok = accepted === EVENTS.length && forged.verdict !== 'accepted' && replayed.verdict !== 'accepted';
  return t.build({ ok, code: ok ? 'verified' : 'unreliable', summary: ok ? L('Every real event passes, and neither the forgery nor the replay does.', 'Mọi sự kiện thật đều qua, còn giả mạo và phát lại thì không.') : L('The check refuses real events, or lets false ones in.', 'Bước kiểm tra từ chối sự kiện thật, hoặc cho sự kiện giả vào.') }, { accepted, forged: forged.verdict, replayed: replayed.verdict });
}

const refusedEvents = (): Delivery[] => EVENTS.filter((event) => check(BROKEN, event, SECRET).verdict !== 'accepted');

const FEEDBACK: Record<FixId, LocalizedText> = {
  'rotate-again': L('Both sides already share one secret: five of eight events prove it with every delivery. If the secret were wrong, **all** of them would fail.', 'Hai bên vốn đã dùng chung một secret: năm trên tám sự kiện chứng minh điều đó ở mỗi lần gửi. Nếu secret sai thì **tất cả** đã thất bại.'),
  tolerance: L('No event was refused for its age. But now a message captured yesterday is accepted again, and the window that stopped replays is gone.', 'Không sự kiện nào bị từ chối vì quá cũ. Nhưng giờ một thông điệp bị ghi lại từ hôm qua lại được chấp nhận, và cửa sổ chặn phát lại không còn nữa.'),
  'sort-keys': L('Now you sign yet another text. The provider signed the bytes it sent, not the meaning of the JSON, and it does not know your ordering.', 'Giờ bạn lại ký một văn bản khác nữa. Nhà cung cấp ký các byte mà họ đã gửi, không ký ý nghĩa của JSON, và họ không biết thứ tự của bạn.'),
  'trust-source': L('All real events pass, and so does the forgery. The address comes from a header that anybody can write. A signature check with a way around it is no check.', 'Mọi sự kiện thật đều qua, và cái giả mạo cũng vậy. Địa chỉ đó lấy từ một header mà ai cũng viết được. Bước kiểm tra chữ ký có lối đi vòng thì không còn là bước kiểm tra.'),
  'raw-bytes': L('Right. The HMAC is calculated over the bytes that arrived, before anything reads them as JSON. Parse only after the check, and parse the same bytes. Keep the comparison in constant time and the five-minute window.', 'Đúng. HMAC được tính trên chính các byte vừa tới, trước khi bất cứ thứ gì đọc chúng như JSON. Chỉ phân tích sau khi kiểm tra, và phân tích đúng các byte đó. Giữ nguyên phép so sánh thời gian hằng và cửa sổ năm phút.'),
};

export const signatureMismatch: ChallengeDefinition = {
  brief: L(
    'On Monday two things were released: the webhook secret of the payment provider was rotated, and `orders-app` moved to a newer web framework. Since then support receives calls from customers who paid and whose orders stay open. The log says that the signature of **some** webhooks does not match. Most of them pass. The provider confirms that it signs correctly, and a colleague has already suggested switching the check off until the weekend.',
    'Thứ Hai có hai thứ được phát hành: secret webhook của nhà cung cấp thanh toán được xoay vòng, và `orders-app` chuyển sang một web framework mới hơn. Từ đó bộ phận hỗ trợ nhận điện thoại của những khách đã trả tiền mà đơn hàng vẫn treo. Log nói rằng chữ ký của **một số** webhook không khớp. Phần lớn thì qua. Nhà cung cấp xác nhận họ ký đúng, và một đồng nghiệp đã gợi ý tắt bước kiểm tra tới cuối tuần.',
  ),
  objective: L('All eight real events are accepted, while the forged one and the replayed one are still refused.', 'Cả tám sự kiện thật được chấp nhận, còn sự kiện giả mạo và sự kiện phát lại vẫn bị từ chối.'),
  symptom: () => traceOf(BROKEN, 'security-signature-mismatch-symptom'),
  diagnostics: [
    { id: 'log', label: L('Refused webhooks', 'Các webhook bị từ chối'), command: "grep 'signature mismatch' orders-app.log", run: () => refusedEvents().map((event) => { const result = check(BROKEN, event, SECRET); return `${event.id}  age=${event.age}s  expected=${result.expected.slice(0, 12)}…  received=${result.received.slice(0, 12)}…`; }).join('\n') },
    { id: 'secret', label: L('Do both sides have the same secret?', 'Hai bên có cùng secret không?'), command: 'node scripts/webhook-debug.js --fingerprints', run: () => ['orders-app', 'pay.example'].map((side) => `${side.padEnd(12)} ${hex(hmac(utf8(SECRET), utf8('fingerprint'))).slice(0, 16)}`).join('\n') + `\nprevious     ${hex(hmac(utf8(OLD_SECRET), utf8('fingerprint'))).slice(0, 16)}   (retired)` },
    { id: 'length', label: L('Size of the body, on the wire and in the check', 'Kích thước body, trên đường truyền và trong bước kiểm tra'), command: 'node scripts/webhook-debug.js --lengths', run: () => EVENTS.map((event) => { const result = check(BROKEN, event, SECRET); return `${event.id}  received=${utf8(event.body).length}  signed=${utf8(rewritten(BROKEN, event.body)).length}  ${result.verdict}`; }).join('\n') },
    { id: 'body', label: L('One refused body, as it arrived', 'Một body bị từ chối, đúng như lúc tới'), command: `node scripts/webhook-debug.js --raw-body ${refusedEvents()[0]?.id ?? ''}`, run: () => refusedEvents()[0]?.body ?? '' },
    { id: 'code', label: L('The check in the code', 'Bước kiểm tra trong mã'), command: "sed -n '9,20p' src/webhooks.js", run: () => [
      'app.use(express.json());',
      '',
      "app.post('/webhooks/pay', (req, res) => {",
      `  const body = ${BROKEN.signs === 'raw' ? 'req.rawBody' : 'JSON.stringify(req.body)'};`,
      "  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest();",
      `  if (now - timestamp > ${BROKEN.toleranceSeconds}) return res.sendStatus(400);`,
      '  if (!safeEqual(expected, received)) return res.sendStatus(400);',
    ].join('\n') },
  ],
  fixes: [
    { id: 'rotate-again', label: L('Rotate the secret once more, on both sides at the same time', 'Xoay vòng secret thêm lần nữa, cùng lúc ở cả hai bên') },
    { id: 'tolerance', label: L('Accept timestamps up to three days old', 'Chấp nhận timestamp cũ tới ba ngày') },
    { id: 'sort-keys', label: L('Sort the keys of the object before `JSON.stringify`, so that the text is always the same', 'Sắp xếp các key của object trước `JSON.stringify`, để văn bản luôn giống nhau') },
    { id: 'trust-source', label: L('If the signature does not match, accept the event when `X-Forwarded-For` shows an address of the provider', 'Nếu chữ ký không khớp, vẫn chấp nhận khi `X-Forwarded-For` cho thấy địa chỉ của nhà cung cấp') },
    { id: 'raw-bytes', label: L('Read the body of this route as raw bytes, verify those, and parse the JSON afterwards', 'Đọc body của route này dưới dạng byte thô, kiểm tra trên đó, rồi mới phân tích JSON') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-signature-mismatch-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-signature-mismatch-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('Some pass and some fail, with one secret and one algorithm. So look for what differs between the **messages**.', 'Cái qua cái không, với cùng một secret và một thuật toán. Vậy hãy tìm điểm khác nhau giữa các **thông điệp**.'),
    L('Compare the two lengths. Where do a few bytes go between the wire and the check?', 'So hai cột kích thước. Vài byte biến đi đâu giữa đường truyền và bước kiểm tra?'),
    L('What does `JSON.stringify(JSON.parse(\'{"amount":19.90}\'))` return?', '`JSON.stringify(JSON.parse(\'{"amount":19.90}\'))` trả về gì?'),
  ],
  solution: L(
    'An HMAC protects **bytes**. The new framework parsed every JSON body before the route saw it, and the check wrote the object out again to have something to sign. For most events that gives the same text. But `19.90` comes back as `19.9`, `1200.00` as `1200`, and `\\u00eb` as `ë`. Same meaning, other bytes, another HMAC. That is why prices that end in zero and names with accents failed, and why the rotation on the same day was innocent. Verify the raw body first and parse it afterwards. The rule behind it is older than webhooks: never do anything with a message before its authentication is checked, not even parse it. A test with a price of 19.90 and a name with an accent belongs in the suite.',
    'HMAC bảo vệ các **byte**. Framework mới phân tích mọi body JSON trước khi route nhìn thấy, và bước kiểm tra viết object ra lại để có thứ mà ký. Với phần lớn sự kiện, văn bản thu được y hệt. Nhưng `19.90` trở lại thành `19.9`, `1200.00` thành `1200`, và `\\u00eb` thành `ë`. Cùng ý nghĩa, khác byte, khác HMAC. Vì vậy những mức giá tận cùng bằng số không và những cái tên có dấu mới thất bại, và lần xoay vòng secret cùng ngày hoàn toàn vô can. Hãy kiểm tra body thô trước, rồi mới phân tích. Quy tắc đằng sau còn lâu đời hơn webhook: đừng làm bất cứ điều gì với một thông điệp trước khi xác thực nó, kể cả phân tích cú pháp. Một test với giá 19.90 và một cái tên có dấu nên nằm trong bộ test.',
  ),
};
