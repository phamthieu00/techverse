import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { ATTENTION_QUERY, ATTENTION_ROWS, attend, KIB, kvBytesPerToken, memoryPanel, memoryPlan, MODEL_8B, msText, resultsPanel, serve, servingStage, stepMs, stepsPanel, summarize, tok, tokText, type ServingConfig, type ServingRequest } from './serving';

/**
 * Visualization: one request through prefill and decode, four short requests
 * that share the card batch by batch and then step by step, and a long prompt
 * that freezes everyone else's answer until its prefill is cut into chunks.
 */

const PROMPT = 1_200;

function attentionPanel(): StatePanel {
  const { scores, weights, output } = attend(ATTENTION_QUERY, ATTENTION_ROWS);
  return {
    id: 'attention',
    nodeId: 'gpu',
    title: L('Attention for one new token, q = [2, 0]', 'Attention cho một token mới, q = [2, 0]'),
    columns: ['token', 'key', 'q·k / √2', 'softmax', 'value'],
    rows: [
      ...ATTENTION_ROWS.map((row, i) => [row.token, `[${row.key.join(', ')}]`, (scores[i] ?? 0).toFixed(3), (weights[i] ?? 0).toFixed(3), `[${row.value.join(', ')}]`]),
      [L('output', 'kết quả'), '', '', '1.000', `[${output.map((v) => v.toFixed(3)).join(', ')}]`],
    ],
  };
}

export function oneRequest(): Trace {
  const t = servingStage('ai-serving-one-request', L('One request, from prompt to stream', 'Một yêu cầu, từ prompt tới luồng token'));
  const plan = memoryPlan('fp16');
  const perToken = kvBytesPerToken(MODEL_8B);
  const cachePanel = (tokens: number): StatePanel => ({
    id: 'cache',
    nodeId: 'kv',
    title: L('Cache of this request', 'Cache của yêu cầu này'),
    columns: [L('quantity', 'đại lượng'), L('value', 'giá trị')],
    rows: [
      [L('tokens cached', 'token đã cache'), tok(tokens)],
      [L('bytes per token', 'byte mỗi token'), `2 × ${MODEL_8B.layers} × ${MODEL_8B.kvHeads} × ${MODEL_8B.headDim} × 2 = ${tok(perToken)}`],
      [L('size', 'kích thước'), `${((tokens * perToken) / KIB / KIB).toFixed(1)} MiB`],
    ],
  });
  const prefillMs = stepMs('fp16', PROMPT, PROMPT);
  const decodeMs = (cached: number) => stepMs('fp16', cached, 0);

  t.phase(L('Load', 'Nạp mô hình'));
  t.local('gpu', {
    duration: 5,
    title: L('Weights first, cache with what is left', 'Trọng số trước, phần còn lại cho cache'),
    detail: L('An 8B model in FP16 takes two bytes per parameter. What the weights and the runtime leave free is all the KV cache there will ever be on this card.', 'Một mô hình 8B ở FP16 tốn hai byte mỗi tham số. Phần bộ nhớ mà trọng số và runtime chừa lại là toàn bộ KV cache mà card này có được.'),
    state: [memoryPanel(plan)],
  });
  t.phase(L('Prefill', 'Prefill'));
  t.hop('clients', 'scheduler', { title: say('Prompt of {n} tokens', 'Prompt {n} token', { n: tokText(PROMPT) }), detail: L('The request waits until the scheduler finds a slot and enough free cache for the whole prompt.', 'Yêu cầu chờ tới khi bộ lập lịch tìm được một chỗ trống và đủ cache cho cả prompt.') });
  t.hop('scheduler', 'gpu', { title: L('Prefill step', 'Bước prefill'), detail: L('All prompt tokens go through the network together. The prompt is known, so nothing has to wait for anything else: the GPU is busy computing, and its arithmetic speed is the limit.', 'Mọi token của prompt đi qua mạng cùng lúc. Prompt đã biết sẵn nên không token nào phải chờ token nào: GPU bận tính toán, và tốc độ tính là giới hạn.') });
  t.local('gpu', { duration: Math.round(prefillMs), title: L('Attention looks back', 'Attention nhìn lại phía trước'), detail: L('Each token compares its **query** with the **keys** of all earlier tokens, turns the scores into weights with softmax, and adds up their **values** with those weights. Here is that sum for one query and three keys.', 'Mỗi token so **query** của mình với **key** của mọi token đứng trước, biến điểm số thành trọng số bằng softmax, rồi cộng các **value** theo trọng số đó. Đây là phép cộng đó cho một query và ba key.'), state: [attentionPanel()] });
  t.hop('gpu', 'kv', { duration: 1, title: L('Store every key and value', 'Lưu mọi key và value'), detail: L('Keys and values of a token never change once computed, because attention only looks backwards. So they are kept instead of computed again for each new token.', 'Key và value của một token không bao giờ đổi sau khi đã tính, vì attention chỉ nhìn về phía trước nó. Vì vậy chúng được giữ lại thay vì tính lại cho mỗi token mới.'), state: [cachePanel(PROMPT)] });
  t.hop('gpu', 'scheduler', { duration: 1, title: L('Token 1', 'Token 1'), detail: L('The last prompt position yields the first output token.', 'Vị trí cuối của prompt cho ra token đầu tiên.') });
  t.hop('scheduler', 'clients', { duration: 1, status: 'success', title: say('First token after {t}', 'Token đầu tiên sau {t}', { t: msText(prefillMs) }), detail: L('This is the **time to first token** (TTFT): waiting, plus prefill. It grows with the length of the prompt.', 'Đây là **time to first token** (TTFT): thời gian chờ cộng với prefill. Nó tăng theo độ dài prompt.') });

  t.phase(L('Decode', 'Decode'));
  for (const n of [2, 3]) {
    const cached = PROMPT + n - 1;
    t.hop('scheduler', 'gpu', { duration: 1, title: say('Decode step for token {n}', 'Bước decode cho token {n}', { n }), detail: L('Only one token goes in, the one just produced.', 'Chỉ một token đi vào, chính là token vừa sinh ra.') });
    t.hop('gpu', 'kv', { duration: Math.round(decodeMs(cached)), title: L('Read the weights and the cache', 'Đọc trọng số và cache'), detail: L('Very little arithmetic, but all 16 GB of weights and the whole cache of the request must travel from memory to the chip. Memory **bandwidth** sets the pace here, not compute.', 'Rất ít phép tính, nhưng toàn bộ 16 GB trọng số và cả cache của yêu cầu phải đi từ bộ nhớ vào chip. Ở đây **băng thông** bộ nhớ quyết định nhịp độ, không phải năng lực tính toán.'), state: [cachePanel(cached)] });
  }
  t.hop('scheduler', 'clients', { duration: 1, status: 'success', title: say('A token every {t}', 'Cứ {t} một token', { t: msText(decodeMs(PROMPT)) }), detail: say('About {r} tokens per second for one reader. The card can do better only by putting more requests into the same step, because they all share the one read of the weights.', 'Khoảng {r} token mỗi giây cho một người đọc. Card chỉ làm tốt hơn khi đưa thêm yêu cầu vào cùng một bước, vì tất cả dùng chung một lần đọc trọng số.', { r: num(1000 / decodeMs(PROMPT), 0) }) });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'streamed', summary: say('Prefill took {p} for {n} tokens; each decode step takes {d} for one.', 'Prefill mất {p} cho {n} token; mỗi bước decode mất {d} cho một token.', { p: msText(prefillMs), n: tokText(PROMPT), d: msText(decodeMs(PROMPT)) }) },
    { ttftMs: Math.round(prefillMs), decodeMs: Math.round(decodeMs(PROMPT)), kvBytesPerToken: perToken },
  );
}

// --- Static and continuous batching ---------------------------------------------------------

const SHORT: ServingRequest[] = [
  { id: 'A', arrivalMs: 0, promptTokens: 400, outputTokens: 20 },
  { id: 'B', arrivalMs: 0, promptTokens: 400, outputTokens: 120 },
  { id: 'C', arrivalMs: 200, promptTokens: 400, outputTokens: 20 },
  { id: 'D', arrivalMs: 400, promptTokens: 400, outputTokens: 40 },
];

export function batchingCompared(): Trace {
  const t = servingStage('ai-serving-batching', L('Static and continuous batching', 'Batch tĩnh và batch liên tục'));
  const base: ServingConfig = { weights: 'fp16', batching: 'static', maxSeqs: 2, tokenBudget: 2048 };
  const stat = serve(SHORT, base);
  const cont = serve(SHORT, { ...base, batching: 'continuous' });
  const of = (run: typeof stat, id: string) => run.results.find((r) => r.id === id);
  const emptySlot = stat.steps.filter((step) => step.decoding.length === 1 && step.waiting > 0).length;

  t.hop('clients', 'scheduler', { title: L('Four requests, two slots', 'Bốn yêu cầu, hai chỗ'), detail: L('A wants 20 tokens, B 120, C 20 and D 40. At most two may run at once.', 'A cần 20 token, B 120, C 20 và D 40. Mỗi lúc chỉ hai yêu cầu được chạy.') });
  t.phase(L('Static batch', 'Batch tĩnh'));
  t.hop('scheduler', 'gpu', { title: L('A and B start together', 'A và B bắt đầu cùng nhau'), detail: L('The batch is fixed when it starts.', 'Batch được chốt ngay khi bắt đầu.'), state: [stepsPanel(stat, 0, 4, 'static-start')] });
  t.local('gpu', { status: 'error', duration: Math.round(of(stat, 'B')?.finishedMs ?? 1), title: say('A is done, its slot stays empty for {n} steps', 'A đã xong, chỗ của nó bỏ trống {n} bước', { n: emptySlot }), detail: L('Nothing may join until the longest answer has ended. C and D wait although half the batch is idle and its cache is still held.', 'Không yêu cầu nào được vào cho tới khi câu trả lời dài nhất kết thúc. C và D phải chờ dù nửa batch đang rảnh và cache của nó vẫn bị giữ.'), state: [stepsPanel(stat, 18, 5, 'static-idle')] });
  t.hop('scheduler', 'clients', { status: 'error', title: say('C waits {t} for its first token', 'C chờ {t} mới có token đầu tiên', { t: msText(of(stat, 'C')?.ttftMs ?? 0) }), detail: L('Its own answer takes about a second of work.', 'Bản thân câu trả lời của nó chỉ cần khoảng một giây làm việc.'), state: [resultsPanel(stat, 'static-results')] });
  t.phase(L('Continuous batch', 'Batch liên tục'));
  t.hop('scheduler', 'gpu', { title: L('The same four requests', 'Vẫn bốn yêu cầu đó'), detail: L('Now the scheduler decides again before **every step**. A finished request leaves at once and frees its cache.', 'Giờ bộ lập lịch quyết định lại trước **mỗi bước**. Yêu cầu nào xong thì rời đi ngay và trả lại cache.') });
  const joinC = cont.steps.findIndex((step) => step.running.includes('C'));
  t.local('scheduler', { duration: 60, title: say('C joins at step {n}, next to B', 'C vào ở bước {n}, cạnh B', { n: joinC + 1 }), detail: L('The prompt of C is computed in the same step that produces the next token of B.', 'Prompt của C được tính trong cùng bước sinh ra token kế tiếp của B.'), state: [stepsPanel(cont, Math.max(0, joinC - 1), 4, 'continuous-join')] });
  t.hop('scheduler', 'clients', { status: 'success', title: say('C has its first token after {t}', 'C có token đầu tiên sau {t}', { t: msText(of(cont, 'C')?.ttftMs ?? 0) }), detail: say('All four finish after {c} instead of {s}, on the same card with the same model.', 'Cả bốn xong sau {c} thay vì {s}, trên cùng card với cùng mô hình.', { c: msText(Math.max(...cont.results.map((r) => r.finishedMs))), s: msText(Math.max(...stat.results.map((r) => r.finishedMs))) }), state: [resultsPanel(cont, 'continuous-results')] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'compared', summary: L('Deciding at every step instead of every batch fills the slot a short answer leaves behind.', 'Quyết định ở mỗi bước thay vì mỗi batch giúp lấp ngay chỗ trống mà câu trả lời ngắn để lại.') },
    { staticTtftC: Math.round(of(stat, 'C')?.ttftMs ?? 0), continuousTtftC: Math.round(of(cont, 'C')?.ttftMs ?? 0) },
  );
}

// --- The long prompt ------------------------------------------------------------------------

const WITH_LONG: ServingRequest[] = [
  ...['A', 'B', 'C'].map((id) => ({ id, arrivalMs: 0, promptTokens: 300, outputTokens: 60 })),
  { id: 'LONG', arrivalMs: 1_000, promptTokens: 12_000, outputTokens: 40 },
];
/** The longest pause a reader should see in this building's scenarios. */
export const GAP_LIMIT_MS = 300;

export function longPrompt(): Trace {
  const t = servingStage('ai-serving-long-prompt', L('One long prompt, three frozen answers', 'Một prompt dài, ba câu trả lời đứng hình'));
  const whole = serve(WITH_LONG, { weights: 'int8', batching: 'continuous', maxSeqs: 8, tokenBudget: 16_384 });
  const chunked = serve(WITH_LONG, { weights: 'int8', batching: 'continuous', maxSeqs: 8, tokenBudget: 512 });
  const at = whole.steps.findIndex((step) => step.prefill > 5_000);
  const stall = whole.steps[at]?.ms ?? 0;
  const long = (run: typeof whole) => run.results.find((r) => r.id === 'LONG')?.ttftMs ?? 0;
  const after = summarize(chunked);

  t.phase(L('Three readers', 'Ba người đọc'));
  t.hop('clients', 'scheduler', { title: L('A, B and C are streaming', 'A, B và C đang nhận chữ'), detail: L('Three short chats decode together.', 'Ba cuộc chat ngắn decode cùng nhau.') });
  t.hop('scheduler', 'gpu', { title: L('Steady steps', 'Các bước đều đặn'), detail: L('Every step gives each of them one token.', 'Mỗi bước cho mỗi người một token.'), state: [stepsPanel(whole, Math.max(0, at - 4), 4, 'steady')] });
  t.phase(L('A document arrives', 'Một tài liệu tới'));
  t.hop('clients', 'scheduler', { title: L('A 12,000-token prompt', 'Một prompt 12.000 token'), detail: L('Someone pastes a contract. There is a free slot and plenty of free cache, so it is admitted at once.', 'Ai đó dán vào một hợp đồng. Còn chỗ trống và thừa cache, nên nó được nhận ngay.') });
  t.local('gpu', { status: 'error', duration: Math.round(stall), title: say('One step takes {t}', 'Một bước mất {t}', { t: msText(stall) }), detail: L('The token budget per step is 16,384, so the whole prompt is computed in one step. A, B and C are in that step too, and they get their next token when it ends.', 'Ngân sách token mỗi bước là 16.384, nên cả prompt được tính trong một bước. A, B và C cũng nằm trong bước đó, và chỉ nhận token kế tiếp khi nó kết thúc.'), state: [stepsPanel(whole, Math.max(0, at - 1), 3, 'stall')] });
  t.hop('scheduler', 'clients', { status: 'error', title: L('Three answers stop in mid-sentence', 'Ba câu trả lời đứng giữa câu'), detail: L('An average hides this: compare the tokens per second with the chunked run below, they are almost the same. Only the longest **gap between tokens** shows what the readers saw.', 'Số trung bình che mất điều này: hãy so token mỗi giây với lần chạy chia nhỏ bên dưới, chúng gần như bằng nhau. Chỉ **khoảng ngắt giữa hai token** dài nhất mới cho thấy người đọc đã gặp gì.'), state: [resultsPanel(whole, 'whole-results')] });
  t.phase(L('The same load, chunked', 'Cùng tải, chia nhỏ'));
  t.local('scheduler', { duration: 5, title: L('A budget of 512 tokens per step', 'Ngân sách 512 token mỗi bước'), detail: L('Running answers take their one token each, and the prompt gets the rest of the budget. It is computed in chunks over many steps.', 'Các câu trả lời đang chạy lấy mỗi câu một token, prompt nhận phần ngân sách còn lại. Nó được tính thành nhiều phần qua nhiều bước.'), state: [stepsPanel(chunked, chunked.steps.findIndex((step) => step.running.includes('LONG')), 4, 'chunks')] });
  t.hop('scheduler', 'clients', { status: 'success', title: say('Longest gap {t}', 'Khoảng ngắt dài nhất {t}', { t: msText(after.worstGapMs) }), detail: say('The price is paid by the long request: its first token comes after {b} instead of {a}.', 'Người trả giá là yêu cầu dài: token đầu tiên của nó tới sau {b} thay vì {a}.', { a: msText(long(whole)), b: msText(long(chunked)) }), state: [resultsPanel(chunked, 'chunked-results')] });
  t.phase(undefined);
  const worst = summarize(whole).worstGapMs;
  return t.build(
    { ok: worst <= GAP_LIMIT_MS, code: 'stalled', summary: say('Computed in one step, the long prompt froze the other answers for {a}. In chunks of at most 512 tokens the longest gap was {b}.', 'Tính gọn trong một bước, prompt dài làm các câu trả lời khác đứng hình {a}. Chia thành phần tối đa 512 token, khoảng ngắt dài nhất là {b}.', { a: msText(worst), b: msText(after.worstGapMs) }) },
    { worstGapMs: Math.round(worst), chunkedGapMs: Math.round(after.worstGapMs), longTtftMs: Math.round(long(whole)), longTtftChunkedMs: Math.round(long(chunked)) },
  );
}

