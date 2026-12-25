import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { FORMATS, GPU, kvBytesPerToken, memoryPanel, MODEL_8B, ms, msText, resultsPanel, serve, servingStage, stepsPanel, summarize, tok, tokText, weightsGB, type ServingConfig, type ServingRequest, type ServingRun } from './serving';

/**
 * Challenge: the shop's chat starts to send the whole order history with every
 * question. Prompts grow fourfold, the KV cache left beside the FP16 weights
 * fills up, and requests queue or lose their cache although the concurrency
 * limit is never reached. The binding resource is memory, not slots or compute.
 */

const BASE: ServingConfig = { weights: 'fp16', batching: 'continuous', maxSeqs: 32, tokenBudget: 2048 };
const LIMITS = { ttftMs: 3_000, gapMs: 1_000, evalScore: 90 } as const;

const requests = (prompt: number): ServingRequest[] =>
  Array.from({ length: 30 }, (_, i) => ({ id: `q${i + 1}`, arrivalMs: i * 1_500, promptTokens: prompt + (i % 5) * Math.round(prompt / 8), outputTokens: 260 + (i % 4) * 60 }));
const BEFORE = requests(700);
const AFTER = requests(2_800);

type FixId = 'more-slots' | 'fewer-slots' | 'small-chunks' | 'draft-model' | 'int8-weights';

const FIXES: Record<FixId, ServingConfig> = {
  'more-slots': { ...BASE, maxSeqs: 64 },
  'fewer-slots': { ...BASE, maxSeqs: 8 },
  'small-chunks': { ...BASE, tokenBudget: 512 },
  'draft-model': { ...BASE, draft: { gb: 2.5, k: 3, acceptance: 0.5 } },
  'int8-weights': { ...BASE, weights: 'int8' },
};

const healthy = (run: ServingRun) => {
  const sum = summarize(run);
  return run.completed && run.preemptions === 0 && sum.p95TtftMs <= LIMITS.ttftMs && sum.worstGapMs <= LIMITS.gapMs && FORMATS[run.config.weights].evalScore >= LIMITS.evalScore;
};

const meanPrompt = (list: ServingRequest[]) => list.reduce((sum, r) => sum + r.promptTokens, 0) / list.length;
const mostRunning = (run: ServingRun) => Math.max(...run.steps.map((step) => step.running.length));

function chatTrace(config: ServingConfig, id: string): Trace {
  const run = serve(AFTER, config);
  const sum = summarize(run);
  const ok = healthy(run);
  const t = servingStage(id, L('Chat traffic with order history', 'Lưu lượng chat kèm lịch sử đơn hàng'));
  t.phase(L('Start', 'Khởi động'));
  t.local('gpu', { duration: 5, title: L('Load the model', 'Nạp mô hình'), detail: L('The memory is divided once, when the server starts.', 'Bộ nhớ được chia một lần, khi server khởi động.'), state: [memoryPanel(run.plan)] });
  t.phase(L('Traffic', 'Lưu lượng'));
  t.hop('clients', 'scheduler', { title: say('Prompts of about {n} tokens', 'Prompt dài khoảng {n} token', { n: tokText(meanPrompt(AFTER)) }), detail: L('One question every 1.5 seconds, each with the order history of its customer.', 'Cứ 1,5 giây một câu hỏi, mỗi câu kèm lịch sử đơn hàng của khách.') });
  t.hop('scheduler', 'gpu', { title: L('The first questions run at once', 'Các câu hỏi đầu tiên chạy ngay'), detail: L('For a few seconds everything looks normal.', 'Trong vài giây đầu mọi thứ trông bình thường.'), state: [stepsPanel(run, 0, 4, 'start')] });
  const queue = run.steps.findIndex((step) => step.waiting > 0);
  const drop = run.steps.findIndex((step) => step.preempted.length > 0);
  t.local('kv', {
    duration: 10,
    status: ok ? 'success' : 'error',
    title: say('Peak {p} of {c} cached tokens', 'Đỉnh {p} trên {c} token trong cache', { p: tokText(run.peakCachedTokens), c: tokText(run.plan.kvTokens) }),
    detail: say('At most {n} questions ran together; the limit is {m}.', 'Nhiều nhất {n} câu hỏi chạy cùng lúc; giới hạn là {m}.', { n: mostRunning(run), m: config.maxSeqs }),
    state: [stepsPanel(run, Math.max(0, (queue >= 0 ? queue : run.steps.length >> 1) - 1), 4, 'peak')],
  });
  if (drop >= 0) {
    t.hop('kv', 'gpu', { status: 'error', duration: 5, title: say('{n} preemptions', '{n} lần bị đẩy ra', { n: run.preemptions }), detail: say('A running answer lost its place in the cache and had to be computed again from its prompt: {r} tokens of repeated work.', 'Một câu trả lời đang chạy mất chỗ trong cache và phải tính lại từ prompt: {r} token làm lại.', { r: tokText(run.recomputedTokens) }), state: [stepsPanel(run, Math.max(0, drop - 1), 4, 'preempted')] });
  }
  t.hop('scheduler', 'clients', {
    status: ok ? 'success' : 'error',
    title: say('95% have a first token within {t}', '95% có token đầu tiên trong {t}', { t: msText(sum.p95TtftMs) }),
    detail: say('Longest pause inside an answer: {g}. Up to {w} questions waited.', 'Khoảng ngắt dài nhất trong một câu trả lời: {g}. Có lúc {w} câu hỏi phải chờ.', { g: msText(sum.worstGapMs), w: run.peakWaiting }),
    state: [resultsPanel(run)],
  });
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'healthy' : run.preemptions > 0 ? 'preempting' : sum.p95TtftMs > LIMITS.ttftMs ? 'queueing' : 'degraded', summary: ok ? L('Every question starts within seconds and no answer is interrupted.', 'Mọi câu hỏi bắt đầu trong vài giây và không câu trả lời nào bị gián đoạn.') : L('Questions wait far longer than the target.', 'Câu hỏi phải chờ lâu hơn mục tiêu rất nhiều.') },
    { p95TtftMs: Math.round(sum.p95TtftMs), worstGapMs: Math.round(sum.worstGapMs), preemptions: run.preemptions, mostRunning: mostRunning(run), kvTokens: run.plan.kvTokens },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

function metrics(): string {
  const row = (name: string, list: ServingRequest[]) => {
    const run = serve(list, BASE);
    const sum = summarize(run);
    return [name, ms(sum.p95TtftMs), ms(sum.worstGapMs), String(mostRunning(run)), String(run.peakWaiting), `${((run.peakCachedTokens / run.plan.kvTokens) * 100).toFixed(1)}%`, String(run.preemptions)];
  };
  const rows = [['release', 'ttft_p95', 'itl_max', 'running_max', 'waiting_max', 'kv_usage_max', 'preemptions'], row('chat-41', BEFORE), row('chat-42', AFTER)];
  return rows.map((cells) => cells.map((cell) => cell.padEnd(14)).join('').trimEnd()).join('\n');
}

function prompts(): string {
  const row = (name: string, list: ServingRequest[]) => {
    const sizes = list.map((r) => r.promptTokens);
    const out = list.reduce((sum, r) => sum + r.outputTokens, 0) / list.length;
    return [name, String(list.length), tok(Math.min(...sizes)), tok(meanPrompt(list)), tok(Math.max(...sizes)), tok(out)];
  };
  return [['release', 'requests', 'prompt_min', 'prompt_avg', 'prompt_max', 'output_avg'], row('chat-41', BEFORE), row('chat-42', AFTER)].map((cells) => cells.map((cell) => cell.padEnd(12)).join('').trimEnd()).join('\n');
}

function memory(): string {
  const { plan } = serve(AFTER, BASE);
  return [
    `device memory       ${GPU.memoryGB.toFixed(2)} GB`,
    `weights (${BASE.weights})      ${plan.weights.toFixed(2)} GB`,
    `reserve              ${plan.reserve.toFixed(2)} GB`,
    `kv cache             ${plan.kv.toFixed(2)} GB  = ${tok(plan.kvTokens)} tokens at ${tok(kvBytesPerToken(MODEL_8B))} bytes`,
  ].join('\n');
}

function config(): string {
  return ['# chat-server.yaml', `model: ${MODEL_8B.name}`, `weights: ${BASE.weights}`, `batching: ${BASE.batching}`, `max_num_seqs: ${BASE.maxSeqs}`, `max_num_batched_tokens: ${BASE.tokenBudget}`, '', '# last change: chat-42 "answer with the full order history"'].join('\n');
}

function gpu(): string {
  const run = serve(AFTER, BASE);
  const busy = run.steps.reduce((sum, step) => sum + step.ms, 0) / Math.max(...run.results.map((r) => r.finishedMs));
  const prefillShare = run.steps.filter((step) => step.prefill > 0).length / run.steps.length;
  return [`gpu utilization      ${(busy * 100).toFixed(0)}%`, `steps                ${tok(run.steps.length)}`, `steps with prefill   ${(prefillShare * 100).toFixed(0)}%`, `mean step            ${ms(run.steps.reduce((sum, step) => sum + step.ms, 0) / run.steps.length)}`].join('\n');
}

function evals(): string {
  return ['orders-chat eval set, 1,200 questions (last run)', 'weights   size      score', ...(['fp16', 'int8', 'int4'] as const).map((id) => `${id.padEnd(9)} ${`${weightsGB(MODEL_8B, id).toFixed(2)} GB`.padEnd(9)} ${FORMATS[id].evalScore.toFixed(1)}`), `release bar: ${LIMITS.evalScore.toFixed(1)}`].join('\n');
}

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const run = serve(AFTER, FIXES[id]);
  const sum = summarize(run);
  const before = serve(AFTER, BASE);
  const vars = {
    n: mostRunning(run),
    base: mostRunning(before),
    ttft: msText(sum.p95TtftMs),
    gap: msText(sum.worstGapMs),
    kv: tokText(run.plan.kvTokens),
    old: tokText(before.plan.kvTokens),
    pre: run.preemptions,
    peak: tokText(run.peakCachedTokens),
    score: num(FORMATS[run.config.weights].evalScore, 1),
  };
  switch (id) {
    case 'more-slots':
      return say('Nothing changes. Only {n} questions ever ran together, far below the old limit of 32, because the cache was full before the slots were. A higher limit does not create memory. 95% of first tokens still take {ttft}.', 'Không có gì thay đổi. Chỉ có nhiều nhất {n} câu hỏi từng chạy cùng lúc, thấp hơn hẳn giới hạn cũ là 32, vì cache đầy trước khi hết chỗ. Nâng giới hạn không tạo thêm bộ nhớ. 95% token đầu tiên vẫn mất {ttft}.', vars);
    case 'fewer-slots':
      return say('The cache no longer overflows and no answer is interrupted, but now only 8 questions run and the rest queue outside: 95% of first tokens take {ttft}. Capping concurrency is the right way to stop preemption when the load is a short peak. This load is steady and needs more than 8 at once.', 'Cache không còn tràn và không câu trả lời nào bị gián đoạn, nhưng giờ chỉ 8 câu hỏi được chạy, phần còn lại xếp hàng bên ngoài: 95% token đầu tiên mất {ttft}. Giới hạn số yêu cầu đồng thời là cách đúng để chặn việc đẩy ra khi tải chỉ là đỉnh ngắn. Tải này đều đặn và cần nhiều hơn 8 câu cùng lúc.', vars);
    case 'small-chunks':
      return say('Smaller chunks spread the prompt work over more steps, which shortens ordinary pauses. They do not make the cache any larger: every prompt still needs its full share of it. First tokens still take {ttft}.', 'Chia nhỏ hơn thì việc tính prompt được trải ra nhiều bước, giúp các khoảng ngắt thông thường ngắn lại. Nó không làm cache lớn hơn: mỗi prompt vẫn cần đủ phần của mình. Token đầu tiên vẫn mất {ttft}.', vars);
    case 'draft-model':
      return say('Speculation makes single answers faster, but the weights of the draft model live on the same card. The cache shrinks from {old} to {kv} tokens, fewer questions fit ({n} instead of {base}), there are {pre} preemptions, and first tokens take {ttft}.', 'Speculative decoding làm từng câu trả lời nhanh hơn, nhưng trọng số của mô hình nháp nằm trên cùng card. Cache co từ {old} xuống {kv} token, ít câu hỏi vừa chỗ hơn ({n} thay vì {base}), có {pre} lần bị đẩy ra, và token đầu tiên mất {ttft}.', vars);
    case 'int8-weights':
      return say('Halving the weights gives 8 GB back to the cache: {kv} tokens instead of {old}. The peak of {peak} fits, nothing is preempted, and each step reads half as many bytes, so answers finish sooner and hold their cache for less time. 95% of first tokens arrive within {ttft}. The eval score is {score}, above the bar, and that measurement is what makes this a fix and not a gamble.', 'Giảm một nửa trọng số trả lại 8 GB cho cache: {kv} token thay vì {old}. Mức đỉnh {peak} vừa chỗ, không yêu cầu nào bị đẩy ra, và mỗi bước đọc ít đi một nửa số byte nên câu trả lời xong sớm hơn và giữ cache ít lâu hơn. 95% token đầu tiên tới trong {ttft}. Điểm eval là {score}, trên ngưỡng, và chính phép đo đó biến việc này thành cách sửa chứ không phải canh bạc.', vars);
  }
}

export const slowAfterLaunchChallenge: ChallengeDefinition = {
  brief: L(
    'The shop’s chat assistant runs an 8B model on one 24 GB card. Release `chat-42` made it more helpful: every question now carries the customer’s whole order history. Since then people complain that the assistant “thinks” for ages, and some answers stop halfway for several seconds before they go on. The number of users is the same. The GPU dashboard shows close to 100% utilization, so someone has already asked for a second card.',
    'Trợ lý chat của cửa hàng chạy một mô hình 8B trên một card 24 GB. Bản phát hành `chat-42` làm nó hữu ích hơn: mỗi câu hỏi giờ kèm toàn bộ lịch sử đơn hàng của khách. Từ đó người dùng than rằng trợ lý “nghĩ” rất lâu, và có câu trả lời dừng giữa chừng mấy giây rồi mới viết tiếp. Số người dùng không đổi. Bảng theo dõi GPU báo gần 100% utilization, nên đã có người đề nghị mua card thứ hai.',
  ),
  objective: say('With the order history in every prompt, 95% of first tokens arrive within {t}, no answer pauses longer than {g}, nothing is preempted, and the eval score stays at {e} or higher.', 'Với lịch sử đơn hàng trong mọi prompt, 95% token đầu tiên tới trong {t}, không câu trả lời nào ngắt quá {g}, không yêu cầu nào bị đẩy ra, và điểm eval giữ ở {e} trở lên.', { t: msText(LIMITS.ttftMs), g: msText(LIMITS.gapMs), e: LIMITS.evalScore }),
  symptom: () => chatTrace(BASE, 'ai-slow-after-launch'),
  diagnostics: [
    { id: 'metrics', label: L('Compare the serving metrics of both releases', 'So sánh chỉ số phục vụ của hai bản phát hành'), command: 'servectl metrics --compare chat-41 chat-42', run: metrics },
    { id: 'prompts', label: L('Compare the prompt lengths', 'So sánh độ dài prompt'), command: 'servectl requests stats --group-by release', run: prompts },
    { id: 'memory', label: L('Show how the card’s memory is divided', 'Xem bộ nhớ của card được chia thế nào'), command: 'servectl memory', run: memory },
    { id: 'gpu', label: L('Look at the GPU while it is slow', 'Xem GPU trong lúc chậm'), command: 'servectl gpu --release chat-42', run: gpu },
    { id: 'config', label: L('Read the server configuration', 'Đọc cấu hình server'), command: 'cat chat-server.yaml', run: config },
    { id: 'evals', label: L('List the evaluated weight formats', 'Liệt kê các định dạng trọng số đã đánh giá'), command: 'evalctl report orders-chat --by weights', run: evals },
  ],
  fixes: [
    { id: 'more-slots', label: L('Raise `max_num_seqs` from 32 to 64 so that fewer questions wait', 'Tăng `max_num_seqs` từ 32 lên 64 để ít câu hỏi phải chờ hơn') },
    { id: 'fewer-slots', label: L('Lower `max_num_seqs` from 32 to 8 so that the cache cannot overflow', 'Giảm `max_num_seqs` từ 32 xuống 8 để cache không thể tràn') },
    { id: 'small-chunks', label: L('Lower `max_num_batched_tokens` from 2048 to 512 so that long prompts do not block the others', 'Giảm `max_num_batched_tokens` từ 2048 xuống 512 để prompt dài không chặn các câu khác') },
    { id: 'draft-model', label: L('Add a 2.5 GB draft model for speculative decoding', 'Thêm một mô hình nháp 2,5 GB cho speculative decoding') },
    { id: 'int8-weights', label: L('Serve the INT8 weights that already passed the eval set', 'Phục vụ bằng bộ trọng số INT8 đã qua bộ eval') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = chatTrace(known ? FIXES[known] : BASE, `ai-slow-after-launch-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Questions are waiting although the server allows 32 at once. How many ever ran together? Something else than the number of slots is holding them back.', 'Câu hỏi phải chờ dù server cho phép 32 câu cùng lúc. Có bao nhiêu câu từng chạy cùng nhau? Thứ giữ chúng lại không phải là số chỗ.'),
    L('Multiply: the average prompt plus its answer, times the bytes per token, times the number of questions in flight. Compare that with the cache line in the memory report.', 'Hãy nhân lên: prompt trung bình cộng câu trả lời, nhân số byte mỗi token, nhân số câu hỏi đang xử lý. So kết quả với dòng cache trong báo cáo bộ nhớ.'),
    L('The largest item on the card is not the cache. Which of the options makes that item smaller, and what do you need to know before you dare to use it?', 'Khoản lớn nhất trên card không phải là cache. Lựa chọn nào làm khoản đó nhỏ lại, và bạn cần biết gì trước khi dám dùng?'),
  ],
  solution: say(
    'Each cached token costs {b} bytes in this model: 2 × 32 layers × 8 KV heads × 128 dimensions × 2 bytes. After the FP16 weights and the reserve, the card had room for {k} tokens. With prompts of about {p} tokens that is roughly a dozen questions, however many slots are configured. New questions queued for cache, and running ones were preempted when their answers grew, which meant computing long prompts twice. High GPU utilization only says that the GPU was busy, not that it was short of compute. INT8 weights free 8 GB for the cache and halve the bytes read per step. Sending less history, a shorter cache format or a second card would also add room; adding slots or a draft model would not.',
    'Mỗi token trong cache tốn {b} byte ở mô hình này: 2 × 32 lớp × 8 KV head × 128 chiều × 2 byte. Sau trọng số FP16 và phần dự trữ, card còn chỗ cho {k} token. Với prompt khoảng {p} token thì chỉ đủ cho chừng một tá câu hỏi, dù cấu hình bao nhiêu chỗ. Câu hỏi mới phải xếp hàng chờ cache, còn câu đang chạy bị đẩy ra khi câu trả lời dài thêm, nghĩa là prompt dài phải tính hai lần. GPU utilization cao chỉ nói rằng GPU đang bận, không nói rằng nó thiếu năng lực tính toán. Trọng số INT8 giải phóng 8 GB cho cache và giảm một nửa số byte phải đọc mỗi bước. Gửi ít lịch sử hơn, dùng định dạng cache gọn hơn hay thêm card thứ hai cũng tạo thêm chỗ; thêm slot hay thêm mô hình nháp thì không.',
    { b: tokText(kvBytesPerToken(MODEL_8B)), k: tokText(serve(AFTER, BASE).plan.kvTokens), p: tokText(meanPrompt(AFTER)) },
  ),
};
