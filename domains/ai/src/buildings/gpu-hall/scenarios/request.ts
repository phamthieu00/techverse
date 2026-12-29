import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { answerTo, tokensIn, tokensOf, type Message } from '../engine/answers';
import { costsOf } from '../engine/costs';
import { A10, GIB, totalBytes } from '../engine/hardware';
import { planMemory } from '../engine/memory';
import { kvBytesPerToken, MEDIUM_SHAPE, weightBytes } from '../engine/models';
import { Engine } from '../engine/scheduler';

/** A streaming chat request on its way through gateway, server, scheduler and GPU, with the times of the lab's own engine. */

const NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: L('Web application', 'Ứng dụng web'), caption: 'app-1', position: { x: 0, y: 120 } },
  { id: 'gateway', kind: 'loadbalancer', label: L('Gateway', 'Gateway'), caption: L('users, limits, TLS', 'người dùng, hạn mức, TLS'), position: { x: 220, y: 120 } },
  { id: 'api', kind: 'server', label: L('API server', 'API server'), caption: L('template, tokenizer', 'template, tokenizer'), position: { x: 440, y: 120 } },
  { id: 'scheduler', kind: 'queue', label: L('Scheduler', 'Bộ lập lịch'), caption: L('waiting, running', 'đang chờ, đang chạy'), position: { x: 660, y: 40 } },
  { id: 'gpu', kind: 'model', label: L('Model on the GPU', 'Mô hình trên GPU'), caption: 'Sampan-8B, FP8, A10', position: { x: 660, y: 210 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-gateway', a: 'app', b: 'gateway', label: 'HTTPS' },
  { id: 'gateway-api', a: 'gateway', b: 'api', label: 'HTTP :8000' },
  { id: 'api-scheduler', a: 'api', b: 'scheduler', label: L('token numbers', 'số hiệu token'), logical: true },
  { id: 'scheduler-gpu', a: 'scheduler', b: 'gpu', label: L('one step', 'một bước'), logical: true },
];

const HOUSE = 'You answer the customers of Paperboat. '.repeat(60).trim();
const QUESTION = 'How do I fold a paper boat?';
const MESSAGES: Message[] = [
  { role: 'system', content: HOUSE },
  { role: 'user', content: QUESTION },
];
/** Everything before the question is the same in every request. The cache of it can be used again, in whole blocks of 16 tokens. */
const SHARED = Math.floor((tokensIn(HOUSE) + 5) / 16) * 16;

const inMs = (value: number): LocalizedText => (value >= 1000 ? say('{v} s', '{v} s', { v: num(value / 1000, 2) }) : say('{v} ms', '{v} ms', { v: num(value, 0) }));

export function requestTimes(): { prompt: number; output: number; cold: number; first: number; perToken: number; total: number; cache: number } {
  const bytes = weightBytes(MEDIUM_SHAPE, 'fp8');
  const plan = planMemory(MEDIUM_SHAPE, bytes, totalBytes(A10), totalBytes(A10), { maxSeqs: 256, batchedTokens: 2048, eager: false, cards: 1, offload: 0, lora: null });
  const costs = costsOf({ card: A10, shape: MEDIUM_SHAPE, onCard: plan.weights, cards: 1, copied: 0, onHost: 0 });
  const engine = new Engine(0, { tokens: plan.tokens, maxSeqs: 256, batchedTokens: 2048 }, costs);
  const prompt = tokensOf(MESSAGES);
  const output = answerTo(MESSAGES, { tokenizer: true, template: true, temperature: 0.2, adapter: null }).tokens ?? 1;
  // The first request fills the prefix cache, the second one finds it.
  for (const id of ['earlier', 'this']) {
    engine.submit({ id, prompt, output, shared: { id: 'house', tokens: SHARED } });
    engine.run(engine.now + 60_000);
  }
  const [earlier, mine] = engine.finished;
  return { prompt, output, cold: earlier.firstAt - earlier.arrived, first: mine.firstAt - mine.arrived, perToken: (mine.endedAt - mine.firstAt) / (output - 1), total: mine.endedAt - mine.arrived, cache: ((prompt + output) * kvBytesPerToken(MEDIUM_SHAPE)) / GIB };
}

export function streamingChat(): Trace {
  const times = requestTimes();
  const rest = times.prompt - SHARED;
  const t = traceBuilder({ id: 'ai-gpu-streaming-chat', title: L('A streaming chat request', 'Một yêu cầu chat nhận theo luồng'), nodes: NODES, links: LINKS, lanes: ['app', 'gateway', 'api', 'scheduler', 'gpu'] });
  const layers: StatePanel = {
    id: 'text',
    nodeId: 'api',
    title: L('From messages to numbers', 'Từ các tin nhắn tới những con số'),
    columns: [L('stage', 'giai đoạn'), L('content', 'nội dung')],
    rows: [
      [L('messages', 'tin nhắn'), `[{"role": "system", ...}, {"role": "user", "content": "${QUESTION}"}]`],
      [L('chat template', 'chat template'), `<|im_start|>system\\n...<|im_end|>\\n<|im_start|>user\\n${QUESTION}<|im_end|>\\n<|im_start|>assistant\\n`],
      [L('tokenizer', 'tokenizer'), say('{n} token numbers', '{n} số hiệu token', { n: num(times.prompt) })],
    ],
  };

  t.phase(L('Up to the server', 'Tới server'));
  t.hop('app', 'gateway', {
    duration: 4,
    title: L('POST /v1/chat/completions', 'POST /v1/chat/completions'),
    detail: L('The body names a model, a list of messages and `"stream": true`. The user proves who they are to the **gateway** with their own login, and never sees the key of the model server.', 'Phần thân nêu tên mô hình, danh sách tin nhắn và `"stream": true`. Người dùng chứng minh danh tính với **gateway** bằng đăng nhập của mình, và không bao giờ thấy khoá của server mô hình.'),
    packet: { id: 'chat', tone: 'http', summary: 'POST /v1/chat/completions (stream)', layers: [{ name: 'HTTP', summary: 'POST /v1/chat/completions', fields: [{ name: 'model', value: 'paperboat-chat' }, { name: 'stream', value: 'true' }, { name: 'max_tokens', value: '400', note: L('a limit for the answer, not a wish', 'giới hạn cho câu trả lời, không phải mong muốn') }] }] },
  });
  t.local('gateway', { duration: 2, title: L('Who is it, and how much may they use?', 'Ai đây, và được dùng bao nhiêu?'), detail: L('Login, limits for each user, and the log that says who asked what belong here. A model server has one key at most and knows no users.', 'Đăng nhập, hạn mức cho từng người dùng, và nhật ký ai hỏi gì là việc của nơi này. Server mô hình có nhiều lắm là một khoá, và không biết người dùng nào cả.') });
  t.hop('gateway', 'api', { duration: 1, title: L('On to the model server', 'Chuyển tới server mô hình'), detail: L('The gateway adds `Authorization: Bearer` with the key of the server. It must pass the answer on piece by piece: a proxy that buffers turns a stream into one long silence.', 'Gateway thêm `Authorization: Bearer` với khoá của server. Nó phải chuyển câu trả lời đi từng mẩu: một proxy có buffer sẽ biến luồng chữ thành một khoảng im lặng dài.') });

  t.phase(L('Text becomes numbers', 'Chữ biến thành số'));
  t.local('api', { duration: 3, title: L('Chat template, then tokenizer', 'Chat template, rồi tokenizer'), detail: L('The **chat template** writes the messages down as one text, with the marks the model was trained on. The **tokenizer** cuts it into token numbers. Both files belong to the weights; with those of another model the answers become nonsense, and no error appears.', '**Chat template** viết các tin nhắn thành một văn bản duy nhất, với những dấu mà mô hình đã học. **Tokenizer** cắt nó thành số hiệu token. Cả hai tệp đi kèm với trọng số; dùng tệp của mô hình khác thì câu trả lời thành vô nghĩa, mà không có lỗi nào hiện ra.'), state: [layers] });
  t.hop('api', 'scheduler', { duration: 1, title: say('A request of {n} tokens', 'Một yêu cầu {n} token', { n: num(times.prompt) }), detail: L('It waits here until two things are free: a place among the running sequences, and enough blocks of the KV cache.', 'Nó chờ ở đây tới khi có đủ hai thứ: một chỗ trong số chuỗi đang chạy, và đủ khối của KV cache.') });

  t.phase(L('First token', 'Token đầu tiên'));
  t.local('scheduler', {
    duration: 1,
    title: say('{n} tokens are in the cache already', '{n} token đã có sẵn trong cache', { n: num(SHARED) }),
    detail: L('Every request of this application begins with the same instructions. The **prefix cache** still holds their keys and values from an earlier request, so only the end of the prompt has to be computed.', 'Mọi yêu cầu của ứng dụng này đều bắt đầu bằng cùng những chỉ dẫn. **Prefix cache** vẫn còn giữ key và value của chúng từ một yêu cầu trước, nên chỉ phải tính phần cuối của prompt.'),
    state: [{ id: 'prefix', nodeId: 'scheduler', title: L('Time to the first token', 'Thời gian tới token đầu tiên'), columns: [L('case', 'trường hợp'), L('computed', 'phải tính'), 'ms'], rows: [[L('prefix not in the cache', 'phần đầu chưa có trong cache'), num(times.prompt), num(times.cold)], [L('prefix in the cache', 'phần đầu đã có trong cache'), num(rest), num(times.first)]] }],
  });
  t.hop('scheduler', 'gpu', { duration: Math.round(times.first), title: L('Prefill', 'Prefill'), detail: say('The step computes the last {n} tokens of the prompt, and the last position gives the first token of the answer.', 'Bước này tính {n} token cuối của prompt, và vị trí cuối cùng cho ra token đầu tiên của câu trả lời.', { n: num(rest) }) });
  t.hop('gpu', 'scheduler', { duration: 1, title: L('Token 1', 'Token 1'), detail: L('A number, not a word yet.', 'Một con số, chưa phải một từ.') });
  t.hop('scheduler', 'api', { duration: 1, title: L('Back into text', 'Trở lại thành chữ'), detail: L('The tokenizer turns numbers into text. A letter such as ế may need two tokens, so the server holds a piece back until it is a whole character.', 'Tokenizer biến số thành chữ. Một chữ như ế có thể cần hai token, nên server giữ mẩu đó lại tới khi đủ một ký tự trọn vẹn.') });
  t.hop('api', 'gateway', { duration: 1, title: L('data: a first chunk', 'data: mẩu đầu tiên'), detail: L('Server-sent events: one line `data: {...}` for each piece, in a response that stays open.', 'Server-sent events: mỗi mẩu là một dòng `data: {...}`, trong một phản hồi vẫn để mở.'), packet: { id: 'chunk', tone: 'http', summary: 'data: {"choices":[{"delta":{"content":"Fold"}}]}', layers: [{ name: 'SSE', summary: 'chat.completion.chunk', fields: [{ name: 'delta.content', value: 'Fold' }, { name: 'finish_reason', value: 'null' }] }] } });
  t.hop('gateway', 'app', { duration: 4, status: 'success', title: say('Something to read after {t}', 'Có chữ để đọc sau {t}', { t: inMs(times.first + 14) }), detail: L('**TTFT**, the time to first token, ends here.', '**TTFT**, thời gian tới token đầu tiên, kết thúc ở đây.') });

  t.phase(L('The rest of the answer', 'Phần còn lại của câu trả lời'));
  t.hop('scheduler', 'gpu', { duration: Math.round(times.perToken * (times.output - 1)), title: say('{n} more steps', 'Thêm {n} bước', { n: num(times.output - 1) }), detail: say('Every step reads all of the weights and gives this request one token, about every {t}. Other requests ride in the same steps.', 'Mỗi bước đọc toàn bộ trọng số và cho yêu cầu này một token, cứ khoảng {t} một token. Các yêu cầu khác đi chung trong những bước đó.', { t: inMs(times.perToken) }) });
  t.local('gpu', { duration: 1, title: L('The end mark', 'Dấu kết thúc'), detail: L('The model draws the token that ends a turn. The server stops there with `finish_reason: stop`. If `max_tokens` had been reached first, it would say `length`, and the answer would be cut off.', 'Mô hình rút ra token kết thúc lượt nói. Server dừng ở đó với `finish_reason: stop`. Nếu chạm `max_tokens` trước, nó sẽ ghi `length`, và câu trả lời bị cắt ngang.') });
  t.hop('gpu', 'scheduler', { duration: 1, title: L('The place is free again', 'Chỗ trống trở lại'), detail: say('The cache of this request, {g} GiB, can be taken by the next one. The shared beginning stays as long as nobody needs the room.', 'Cache của yêu cầu này, {g} GiB, có thể giao cho yêu cầu kế tiếp. Phần đầu dùng chung vẫn được giữ chừng nào chưa ai cần chỗ.', { g: num(times.cache, 2) }) });
  t.hop('scheduler', 'api', { duration: 1, title: L('Numbers for the bill and the dashboard', 'Số liệu cho hoá đơn và bảng theo dõi'), detail: L('`usage` counts prompt and completion tokens for the client. `/metrics` adds the same request to histograms for the operator.', '`usage` đếm token của prompt và câu trả lời cho client. `/metrics` cộng cùng yêu cầu đó vào các histogram cho người vận hành.') });
  t.hop('api', 'gateway', { duration: 1, title: L('data: [DONE]', 'data: [DONE]'), detail: L('A client that never sees this line has lost the connection, even if the text looked complete.', 'Client không thấy dòng này tức là đã mất kết nối, dù phần chữ trông có vẻ đầy đủ.') });
  t.hop('gateway', 'app', { duration: 4, status: 'success', title: say('Complete after {t}', 'Hoàn tất sau {t}', { t: inMs(times.total + 20) }), detail: say('{n} tokens at {r} per second. The reader saw the first one long before the last.', '{n} token với tốc độ {r} mỗi giây. Người đọc đã thấy token đầu tiên từ lâu trước token cuối cùng.', { n: num(times.output), r: num(1000 / times.perToken, 0) }) });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'streamed', summary: say('{p} tokens in, {o} tokens out: the first after {a}, then one every {b}.', '{p} token vào, {o} token ra: token đầu tiên sau {a}, rồi cứ {b} một token.', { p: num(times.prompt), o: num(times.output), a: inMs(times.first), b: inMs(times.perToken) }) },
    { promptTokens: times.prompt, outputTokens: times.output, firstMs: Math.round(times.first), coldFirstMs: Math.round(times.cold) },
  );
}
