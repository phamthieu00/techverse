import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { dollars } from '../figures';
import { backoff, bucket, cosine } from '../math';
import { bucketPanel, giveBack, LANES, LINKS, NODES, priceOf, requestPacket, reserve, spanPanel, TEAM_LIMIT, type Usage } from './stage';

/** Three requests on their way through a gateway. All times, tokens and similarities are worked out below. */

const start = (id: string, title: LocalizedText) => traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: LANES });
const MAX_ANSWER = 400;

// --- 1. A normal request ----------------------------------------------------------------------

const NORMAL: Usage = { input: 1_800, cached: 1_200, output: 260 };
const FIRST_CHUNK = 0.64;
const STREAM = 2.1;

export function normalRequest(): Trace {
  const t = start('ai-gateway-normal', L('A question, streamed', 'Một câu hỏi, trả lời theo luồng'));
  const full = bucket(TEAM_LIMIT);
  const reserved = reserve({ ...full, level: 41_500 }, NORMAL.input + MAX_ANSWER, 0);
  const settled = giveBack(reserved, MAX_ANSWER - NORMAL.output);
  const cost = priceOf(NORMAL);

  t.phase(L('In', 'Đi vào'));
  t.hop('customer', 'app', { title: L('“This is Mai. Where is order 48213?”', '“Mình là Mai. Đơn 48213 tới đâu rồi?”'), detail: L('The chat adds its instructions, the last messages and the state of the order.', 'Ứng dụng chat ghép thêm chỉ dẫn, vài tin nhắn gần nhất và trạng thái đơn hàng.') });
  t.hop('app', 'gateway', {
    title: L('One address for every model', 'Một địa chỉ cho mọi mô hình'),
    detail: L('The chat knows only the gateway and a key that belongs to its team. The keys of the providers never leave the gateway, so a leaked team key can be blocked without touching anybody else.', 'Ứng dụng chat chỉ biết gateway và một khoá riêng của nhóm mình. Khoá của các nhà cung cấp không bao giờ rời gateway, nên khi khoá của một nhóm bị lộ, có thể chặn nó mà không ảnh hưởng ai khác.'),
    packet: requestPacket('normal-in', 'chat-default', '… This is Mai. Where is order 48213?', MAX_ANSWER),
  });
  t.local('gateway', {
    duration: 1,
    title: say('Limit: reserve {n} tokens', 'Giới hạn: giữ chỗ {n} token', { n: num(NORMAL.input + MAX_ANSWER) }),
    detail: say('How long the answer will be, nobody knows yet. So the gateway reserves the input and the longest answer allowed: {i} + {o}.', 'Chưa ai biết câu trả lời sẽ dài bao nhiêu. Vì vậy gateway giữ chỗ cho đầu vào cộng câu trả lời dài nhất được phép: {i} + {o}.', { i: num(NORMAL.input), o: MAX_ANSWER }),
    state: [bucketPanel(reserved, L('input and longest answer reserved', 'giữ chỗ đầu vào và câu trả lời dài nhất'))],
  });
  t.local('gateway', {
    duration: 4,
    title: L('Names are replaced', 'Tên người được thay thế'),
    detail: L('The provider gets a placeholder. The gateway remembers what it stands for until the answer is through. A filter like this misses some names, so it lowers the risk and does not remove it.', 'Nhà cung cấp chỉ nhận ký hiệu thay thế. Gateway nhớ nó đại diện cho ai cho tới khi trả lời xong. Bộ lọc kiểu này vẫn bỏ sót một số tên, nên nó giảm rủi ro chứ không xoá hẳn.'),
    state: [{ id: 'redaction', nodeId: 'gateway', title: L('What leaves the house', 'Nội dung được gửi ra ngoài'), rows: [[L('… This is [NAME_1]. Where is order 48213?', '… Mình là [NAME_1]. Đơn 48213 tới đâu rồi?')]] }],
  });
  t.hop('gateway', 'cache', { duration: 8, title: L('Asked before?', 'Đã có ai hỏi chưa?'), detail: L('Questions about one order are personal. The cache key holds the order number, so nobody else can hit this entry.', 'Câu hỏi về một đơn hàng là chuyện riêng. Khoá cache chứa cả số đơn, nên không ai khác trúng được mục này.') });
  t.hop('cache', 'gateway', { duration: 2, title: L('Miss', 'Không có'), detail: L('Ten milliseconds spent for nothing, which is little next to the seconds of a model.', 'Tốn mười mili giây vô ích, rất nhỏ so với vài giây của mô hình.') });

  t.phase(L('The model', 'Mô hình'));
  t.hop('gateway', 'north', { duration: 30, title: L('Route: small model at North', 'Tuyến: mô hình nhỏ ở North'), detail: L('The application asked for “chat-default”. Which model that is today, and in which version, is decided here and can be changed without a release of the application.', 'Ứng dụng chỉ xin “chat-default”. Hôm nay đó là mô hình nào, phiên bản nào, được quyết định ở đây và đổi được mà không cần phát hành lại ứng dụng.'), packet: requestPacket('normal-out', 'north-small', '… This is [NAME_1]. Where is order 48213?', MAX_ANSWER) });
  t.hop('north', 'gateway', { duration: 60, wait: FIRST_CHUNK * 1_000 - 90, title: say('First chunk after {n} s', 'Mẩu đầu tiên sau {n} giây', { n: num(FIRST_CHUNK, 2) }), detail: say('{c} of the {i} input tokens came from the provider’s prompt cache, so reading them was quick and cheap.', '{c} trong {i} token đầu vào lấy từ prompt cache của nhà cung cấp, nên đọc nhanh và rẻ.', { c: num(NORMAL.cached), i: num(NORMAL.input) }) });
  t.hop('gateway', 'app', { duration: 5, title: L('Passed on at once', 'Chuyển tiếp ngay lập tức'), detail: L('A gateway that collects the answer before it sends it would turn 0.6 seconds of waiting into almost three. Every proxy on the way has to have buffering switched off for this route.', 'Nếu gateway gom đủ câu trả lời rồi mới gửi, 0,6 giây chờ sẽ thành gần ba giây. Mọi proxy trên đường đi đều phải tắt chế độ gom dữ liệu (buffering) cho tuyến này.') });
  t.hop('north', 'gateway', { duration: STREAM * 1_000, title: say('{n} more tokens, then the usage', 'Thêm {n} token, rồi tới số liệu sử dụng', { n: NORMAL.output }), detail: L('The last chunk carries the token counts. A client that hangs up early never sees them, so the gateway has to write down an estimate in that case.', 'Mẩu cuối cùng mang số token đã dùng. Bên gọi ngắt sớm sẽ không bao giờ thấy nó, nên khi đó gateway phải tự ghi một con số ước lượng.') });
  t.hop('gateway', 'app', { duration: 5, status: 'success', title: L('Answer complete, name put back', 'Trả lời xong, tên được trả lại'), detail: L('“Hello Mai, your parcel arrives tomorrow.”', '“Chào Mai, đơn của bạn sẽ tới vào ngày mai.”') });

  t.phase(L('Afterwards', 'Sau đó'));
  t.local('gateway', { duration: 1, title: say('{n} tokens go back into the bucket', '{n} token được trả lại vào xô', { n: MAX_ANSWER - NORMAL.output }), detail: say('Reserved were {r}, written were {o}.', 'Giữ chỗ {r}, thực viết {o}.', { r: MAX_ANSWER, o: NORMAL.output }), state: [bucketPanel(settled, L('unused part returned', 'phần không dùng được trả lại'))] });
  t.hop('gateway', 'traces', { duration: 3, status: 'success', title: say('One span, {c}', 'Một span, {c}', { c: dollars(cost, 6) }), detail: L('Model, prompt version, tokens, time and cost. The text itself is not in the span; it is stored elsewhere, for fewer people and for less time.', 'Mô hình, phiên bản prompt, token, thời gian và chi phí. Nội dung câu chữ không nằm trong span; nó được lưu ở nơi khác, cho ít người xem hơn và trong thời gian ngắn hơn.'), state: [spanPanel({ provider: 'north', model: 'north-small', usage: NORMAL, firstChunk: FIRST_CHUNK })] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'answered', summary: say('The first words arrived after {n} s, the whole answer cost {c}, and the application never knew which model wrote it.', 'Những chữ đầu tiên tới sau {n} giây, cả câu trả lời tốn {c}, và ứng dụng không hề biết mô hình nào đã viết.', { n: num(FIRST_CHUNK, 2), c: dollars(cost, 6) }) },
    { cost, reserved: NORMAL.input + MAX_ANSWER, firstChunk: FIRST_CHUNK },
  );
}

// --- 2. A provider that says nothing ------------------------------------------------------------

export const PATIENCE = 8;
const TRIP = 5;
const PAUSE = 30;
const SOUTH_FIRST = 0.71;
const DRAW = 0.6;
const RESCUED: Usage = { input: 1_800, cached: 0, output: 240 };

/** Seconds until the first customer saw a word: two timeouts, one pause, and the first chunk from South. */
export const unluckyWait = () => 2 * PATIENCE + backoff(0, DRAW) + SOUTH_FIRST;

function breakerPanel(state: LocalizedText, failures: number, note: LocalizedText): StatePanel {
  return {
    id: 'breaker',
    nodeId: 'gateway',
    title: L('Circuit breaker for North', 'Circuit breaker cho North'),
    rows: [
      { label: L('state', 'trạng thái'), value: state, changed: true },
      { label: L('failures in a row', 'số lần hỏng liên tiếp'), value: `${failures} / ${TRIP}` },
      { label: L('next', 'tiếp theo'), value: note },
    ],
  };
}

const CLOSED = L('closed: requests pass', 'đóng: yêu cầu đi qua');
const OPEN = L('open: nobody is sent to North', 'mở: không gửi ai tới North');

function timeout(t: TraceBuilder, failures: number, title: LocalizedText, detail: LocalizedText): void {
  t.local('gateway', { duration: 1, wait: PATIENCE * 1_000, status: 'error', title, detail, state: [breakerPanel(CLOSED, failures, say('opens at {n}', 'mở khi tới {n}', { n: TRIP }))] });
}

export function providerOutage(): Trace {
  const t = start('ai-gateway-outage', L('A provider that says nothing', 'Nhà cung cấp im lặng'));
  const pause = backoff(0, DRAW);
  t.phase(L('First customer', 'Khách thứ nhất'));
  t.hop('customer', 'app', { title: L('A question like any other', 'Một câu hỏi bình thường'), detail: L('North has been hanging for ten seconds. It accepts connections and sends no error.', 'North đã treo được mười giây. Nó vẫn nhận kết nối và không báo lỗi nào.') });
  t.hop('app', 'gateway', { title: L('To the gateway', 'Tới gateway'), detail: L('The chat has its own timeout, longer than everything the gateway may try. Otherwise it would give up while the gateway is still looking for an answer.', 'Ứng dụng chat có timeout riêng, dài hơn mọi thứ gateway được phép thử. Nếu không, nó sẽ bỏ cuộc khi gateway còn đang tìm câu trả lời.') });
  t.hop('gateway', 'north', { duration: 30, title: L('First attempt', 'Lần thử thứ nhất'), detail: say('The gateway waits {n} seconds for the first chunk, not for the whole answer. A long answer may take a minute, but a stream that has not begun by then usually never does.', 'Gateway chờ mẩu đầu tiên trong {n} giây, không phải chờ cả câu trả lời. Câu trả lời dài có thể mất cả phút, nhưng một luồng tới lúc đó còn chưa bắt đầu thì thường sẽ không bao giờ bắt đầu.', { n: PATIENCE }) });
  timeout(t, 2, say('Nothing for {n} seconds', '{n} giây không có gì', { n: PATIENCE }), L('The gateway hangs up. One other request failed in the meantime.', 'Gateway ngắt kết nối. Trong lúc đó một yêu cầu khác cũng hỏng.'));
  t.hop('gateway', 'north', { duration: 30, wait: pause * 1_000, title: say('Second attempt after {n} s', 'Lần thử thứ hai sau {n} giây', { n: num(pause, 1) }), detail: L('The pause is drawn at random between 0 and 0.5 seconds, so that a thousand waiting clients do not come back in the same instant.', 'Khoảng nghỉ được rút ngẫu nhiên từ 0 tới 0,5 giây, để cả nghìn bên đang chờ không quay lại đúng cùng một khoảnh khắc.') });
  timeout(t, 5, L('Again nothing, and the breaker opens', 'Vẫn không có gì, và breaker mở'), L('Two more requests have failed as well. Five in a row are no accident any more.', 'Thêm hai yêu cầu khác cũng đã hỏng. Năm lần liên tiếp thì không còn là ngẫu nhiên.'));
  t.annotate({ state: [breakerPanel(OPEN, 5, say('one test request in {n} s', 'một yêu cầu thử sau {n} giây', { n: PAUSE }))] });
  t.hop('gateway', 'south', { duration: 30, title: L('Fallback: the same size at South', 'Fallback: cùng cỡ ở South'), detail: L('Another model needs a prompt it has been tested with. The gateway keeps one version for each model, and both have passed the same evaluation.', 'Mô hình khác cần một prompt đã được thử với chính nó. Gateway giữ một phiên bản cho mỗi mô hình, và cả hai đều đã qua cùng một bộ đánh giá.'), packet: requestPacket('fallback', 'south-small', 'prompt version 15-south', MAX_ANSWER) });
  t.hop('south', 'gateway', { duration: 60, wait: SOUTH_FIRST * 1_000 - 90, status: 'success', title: L('First chunk from South', 'Mẩu đầu tiên từ South'), detail: L('Nothing had been shown to the customer yet, so the change of model goes unnoticed. After the first word it would be too late: a second model cannot finish the sentence of the first.', 'Khách chưa thấy gì trên màn hình, nên việc đổi mô hình không ai nhận ra. Sau chữ đầu tiên thì đã muộn: mô hình thứ hai không thể viết nốt câu của mô hình thứ nhất.') });
  t.hop('gateway', 'app', { duration: 5, title: say('First word after {n} s', 'Chữ đầu tiên sau {n} giây', { n: num(unluckyWait(), 1) }), detail: say('Two timeouts of {p} s, a pause of {w} s and {f} s at South. An answer, but a slow one.', 'Hai lần timeout {p} giây, nghỉ {w} giây và {f} giây ở South. Có câu trả lời, nhưng chậm.', { p: PATIENCE, w: num(pause, 1), f: num(SOUTH_FIRST, 2) }) });
  t.hop('gateway', 'traces', {
    duration: 3,
    title: L('Three attempts, one request', 'Ba lần thử, một yêu cầu'),
    detail: L('The span of the answer names South, and the two attempts at North stand beside it. Without them the trace would show a slow answer and no reason.', 'Span của câu trả lời ghi South, và hai lần thử ở North đứng cạnh nó. Thiếu chúng, trace chỉ cho thấy một câu trả lời chậm mà không có lý do.'),
    state: [spanPanel({ provider: 'south', model: 'south-small', usage: RESCUED, firstChunk: SOUTH_FIRST, extra: [{ label: 'shop.attempts', value: '3' }, { label: 'shop.route', value: 'fallback', changed: true }] })],
  });

  t.phase(L('Second customer', 'Khách thứ hai'));
  t.hop('customer', 'app', { wait: 2_000, title: L('Two seconds later', 'Hai giây sau'), detail: L('North still hangs.', 'North vẫn đang treo.') });
  t.hop('app', 'gateway', { title: L('To the gateway', 'Tới gateway'), detail: L('The gateway already knows what the first customer had to find out.', 'Gateway đã biết điều mà khách thứ nhất phải trả giá để tìm ra.') });
  t.hop('gateway', 'south', { duration: 30, title: L('Straight to South', 'Đi thẳng tới South'), detail: L('The breaker is open, so there is no attempt at North and no timeout.', 'Breaker đang mở, nên không thử ở North và không phải chờ timeout.') });
  t.hop('south', 'gateway', { duration: 60, wait: SOUTH_FIRST * 1_000 - 90, status: 'success', title: say('First chunk after {n} s', 'Mẩu đầu tiên sau {n} giây', { n: num(SOUTH_FIRST, 2) }), detail: L('This is what a breaker is for. Retries help one request; a breaker helps all that come after it.', 'Breaker sinh ra để làm việc này. Thử lại giúp một yêu cầu; breaker giúp mọi yêu cầu tới sau.') });

  t.phase(L('The way back', 'Đường quay về'));
  t.hop('gateway', 'north', { wait: (PAUSE - 3) * 1_000, duration: 30, title: L('One test request', 'Một yêu cầu thử'), detail: L('Half open: a single request is allowed through. All others still go to South.', 'Nửa mở: chỉ một yêu cầu được đi qua. Mọi yêu cầu khác vẫn tới South.'), state: [breakerPanel(L('half open: one request', 'nửa mở: một yêu cầu'), 5, L('its result decides', 'kết quả của nó quyết định'))] });
  t.hop('north', 'gateway', { duration: 60, wait: 550, status: 'success', title: L('North answers again', 'North trả lời trở lại'), detail: L('The breaker closes by itself. If somebody had to do that by hand, the more expensive route would tend to stay in use long after the outage.', 'Breaker tự đóng lại. Nếu phải có người làm bằng tay, tuyến đắt hơn thường sẽ còn được dùng rất lâu sau sự cố.'), state: [breakerPanel(CLOSED, 0, L('back to normal', 'trở lại bình thường'))] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'fallback', summary: say('The first customer waited {a} s, the second {b} s. North never sent an error; only a timeout could notice that it was gone.', 'Khách thứ nhất chờ {a} giây, khách thứ hai {b} giây. North không hề báo lỗi; chỉ timeout mới nhận ra là nó đã biến mất.', { a: num(unluckyWait(), 1), b: num(SOUTH_FIRST, 2) }) },
    { unlucky: unluckyWait(), lucky: SOUTH_FIRST, attempts: 3 },
  );
}

// --- 3. The cache answers a different question ----------------------------------------------------

export const THRESHOLD = 0.95;

/** Embeddings with five invented numbers each. Real ones have hundreds or thousands. */
export const QUESTIONS = {
  stored: { text: L('How do I cancel an order?', 'Làm sao để huỷ đơn hàng?'), vector: [0.7, 0.65, 0.1, 0.15, 0.2] },
  reworded: { text: L('I changed my mind, stop my purchase', 'Mình đổi ý rồi, đừng gửi hàng nữa'), vector: [0.55, 0.62, 0.3, 0.35, 0.05] },
  shipped: { text: L('How do I cancel an order that has been shipped?', 'Làm sao để huỷ đơn hàng đã gửi đi rồi?'), vector: [0.68, 0.62, 0.3, 0.12, 0.18] },
} satisfies Record<string, { text: LocalizedText; vector: number[] }>;

const ANSWER = L('Open “My orders” and press “Cancel”. The money is back within three days.', 'Mở “Đơn hàng của tôi” và bấm “Huỷ”. Tiền được hoàn trong ba ngày.');

function lookup(t: TraceBuilder, question: (typeof QUESTIONS)['stored'], title: LocalizedText, detail: LocalizedText): number {
  const likeness = cosine(QUESTIONS.stored.vector, question.vector);
  const hit = likeness >= THRESHOLD;
  t.hop('gateway', 'cache', {
    duration: 12,
    title,
    detail,
    state: [
      {
        id: 'likeness',
        nodeId: 'cache',
        title: L('Nearest stored question', 'Câu hỏi đã lưu gần nhất'),
        rows: [
          { label: L('asked', 'được hỏi'), value: question.text },
          { label: L('stored', 'đã lưu'), value: QUESTIONS.stored.text },
          { label: L('cosine similarity', 'độ tương đồng cosine'), value: num(likeness, 3), changed: true },
          { label: L('threshold', 'ngưỡng'), value: num(THRESHOLD, 2) },
          { label: L('result', 'kết quả'), value: hit ? L('hit', 'trúng') : L('miss', 'trượt') },
        ],
      },
    ],
  });
  return likeness;
}

export function wrongHit(): Trace {
  const t = start('ai-gateway-wrong-hit', L('The cache answers a different question', 'Cache trả lời một câu hỏi khác'));
  const usage: Usage = { input: 1_700, cached: 1_200, output: 180 };
  t.phase(L('The entry is made', 'Mục cache được tạo'));
  t.hop('customer', 'app', { title: QUESTIONS.stored.text, detail: L('The first customer of the day with this question.', 'Khách đầu tiên trong ngày hỏi câu này.') });
  t.hop('app', 'gateway', { title: L('To the gateway', 'Tới gateway'), detail: L('Nothing similar is stored yet.', 'Chưa có gì tương tự được lưu.') });
  t.hop('gateway', 'north', { duration: 30, title: L('The model is asked', 'Hỏi mô hình'), detail: say('This answer costs {c}.', 'Câu trả lời này tốn {c}.', { c: dollars(priceOf(usage), 6) }) });
  t.hop('north', 'gateway', { duration: 1_900, status: 'success', title: L('A correct answer', 'Một câu trả lời đúng'), detail: ANSWER });
  t.hop('gateway', 'cache', { duration: 6, title: L('Stored with its embedding', 'Lưu kèm embedding'), detail: L('An embedding is a list of numbers that stands for the meaning of a text. From now on, a question whose list points in almost the same direction gets this answer.', 'Embedding là một dãy số đại diện cho ý nghĩa của văn bản. Từ giờ, câu hỏi nào có dãy số chỉ về gần cùng một hướng sẽ nhận câu trả lời này.') });

  t.phase(L('Same meaning, other words', 'Cùng ý, khác lời'));
  t.hop('customer', 'app', { wait: 60_000, title: QUESTIONS.reworded.text, detail: L('The second customer wants exactly the same thing.', 'Khách thứ hai muốn đúng điều đó.') });
  t.hop('app', 'gateway', { title: L('To the gateway', 'Tới gateway'), detail: L('The stored answer would be right here.', 'Câu trả lời đã lưu sẽ đúng trong trường hợp này.') });
  const reworded = lookup(t, QUESTIONS.reworded, L('Similar, but below the threshold', 'Giống, nhưng dưới ngưỡng'), L('None of the words agree, so the similarity is only moderate. The cache lets a good opportunity go, and the model writes the answer again.', 'Không có từ nào trùng nhau, nên độ tương đồng chỉ ở mức vừa. Cache bỏ lỡ một cơ hội tốt, và mô hình viết lại câu trả lời.'));

  t.phase(L('Same words, other meaning', 'Cùng lời, khác ý'));
  t.hop('customer', 'app', { wait: 60_000, title: QUESTIONS.shipped.text, detail: L('The parcel left yesterday. This needs a return, and a cancellation is no longer possible.', 'Gói hàng đã đi từ hôm qua. Trường hợp này phải làm thủ tục trả hàng, không còn huỷ được nữa.') });
  t.hop('app', 'gateway', { title: L('To the gateway', 'Tới gateway'), detail: L('A few words more, and a different answer.', 'Chỉ thêm vài chữ, và câu trả lời đã khác.') });
  const shipped = lookup(t, QUESTIONS.shipped, L('Above the threshold', 'Trên ngưỡng'), L('Almost all words agree. The one detail that decides the answer moves the embedding very little.', 'Gần như mọi từ đều trùng. Chi tiết duy nhất quyết định câu trả lời lại chỉ làm embedding xê dịch rất ít.'));
  t.hop('cache', 'gateway', { duration: 2, status: 'error', title: L('A hit, and it is wrong', 'Trúng, và sai'), detail: ANSWER });
  t.hop('gateway', 'app', { duration: 5, status: 'error', title: L('14 milliseconds, no cost, no error', '14 mili giây, không tốn tiền, không báo lỗi'), detail: L('Every measure on the dashboard has just become better: faster, cheaper, and one more hit for the cache.', 'Mọi chỉ số trên dashboard vừa đẹp lên: nhanh hơn, rẻ hơn, và cache có thêm một lần trúng.'), state: [{ id: 'board', nodeId: 'gateway', title: L('Dashboard', 'Dashboard'), rows: [{ label: L('errors', 'lỗi'), value: '0' }, { label: L('time to first token', 'thời gian tới token đầu tiên'), value: '14 ms' }, { label: L('cost', 'chi phí'), value: '$0' }, { label: L('answers checked', 'câu trả lời được kiểm tra'), value: L('none', 'không có'), changed: true }] }] });
  t.hop('app', 'customer', { duration: 5, status: 'error', title: L('The customer looks for a button that is not there', 'Khách đi tìm một cái nút không tồn tại'), detail: L('Then the customer calls the service line.', 'Rồi khách gọi lên tổng đài.') });

  t.phase(L('How it is found', 'Phát hiện ra bằng cách nào'));
  t.hop('gateway', 'traces', { duration: 3, wait: 3_600_000, title: L('A sample of the hits is asked again', 'Một phần các lần trúng được hỏi lại'), detail: L('One hit in fifty also goes to the model, out of sight of the customer, and the two answers are compared. Only this measures wrong hits; nothing else in the system can see them.', 'Cứ năm mươi lần trúng thì một lần được gửi thêm tới mô hình, khách không thấy, rồi so hai câu trả lời. Chỉ cách này đo được số lần trúng sai; không gì khác trong hệ thống nhìn thấy chúng.') });
  t.local('cache', { duration: 1, status: 'success', title: L('The key gets a field, not a higher threshold', 'Khoá có thêm một trường, thay vì nâng ngưỡng'), detail: say('At a threshold above {s} this pair would be separated, and the harmless one at {r} would still be missed. No threshold gets both right. What helps is to keep facts apart before anything is compared: the state of the order, the customer, the language, the version of the prompt.', 'Đặt ngưỡng trên {s} thì cặp này được tách ra, còn cặp vô hại ở {r} vẫn bị bỏ lỡ. Không ngưỡng nào đúng cho cả hai. Điều có ích là tách các dữ kiện ra trước khi so sánh: trạng thái đơn, khách hàng, ngôn ngữ, phiên bản prompt.', { s: num(shipped, 3), r: num(reworded, 3) }), state: [{ id: 'key', nodeId: 'cache', title: L('New key', 'Khoá mới'), rows: [{ label: L('exact', 'phải khớp hẳn'), value: L('order state, language, prompt version', 'trạng thái đơn, ngôn ngữ, phiên bản prompt'), changed: true }, { label: L('similar', 'chỉ cần giống'), value: L('the question', 'câu hỏi') }] }] });
  t.phase(undefined);
  return t.build(
    { ok: false, code: 'wrong-hit', summary: say('The same wish in other words reached {r}, a different wish in the same words {s}. The threshold let the wrong one through, and no dashboard noticed.', 'Cùng mong muốn nhưng khác lời chỉ đạt {r}, khác mong muốn nhưng cùng lời lại đạt {s}. Ngưỡng cho lọt đúng câu sai, và không dashboard nào nhận ra.', { r: num(reworded, 3), s: num(shipped, 3) }) },
    { reworded, shipped, threshold: THRESHOLD },
  );
}
