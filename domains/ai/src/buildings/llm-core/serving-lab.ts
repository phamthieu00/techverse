import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { FORMATS, GPU, memoryPanel, msText, resultsPanel, serve, servingStage, stepsPanel, summarize, tokText, type ServingConfig, type ServingRequest, type WeightFormat } from './serving';

/**
 * Lab: fit an 8B model onto one 24 GB card for a stream of questions, some of
 * which carry a whole document. Weight format, batching, concurrency and the
 * token budget per step each trade one requirement against another.
 */

export const TARGETS = { ttftMs: 4_000, gapMs: 200, tokensPerSecond: 10, evalScore: 90 } as const;

export const LAB_REQUESTS: ServingRequest[] = Array.from({ length: 60 }, (_, i) => ({
  id: `r${i + 1}`,
  arrivalMs: i * 750 + (i % 3) * 130,
  promptTokens: i % 8 === 5 ? 6_000 : 900 + (i % 5) * 150,
  outputTokens: 150 + (i % 4) * 50,
}));

const BUDGETS = [256, 512, 1024, 4096, 16_384];

function read(config: LabConfig): ServingConfig {
  const weights = (Object.keys(FORMATS) as WeightFormat[]).find((id) => id === config.weights) ?? 'fp16';
  const seqs = typeof config.maxSeqs === 'number' ? Math.min(64, Math.max(1, Math.round(config.maxSeqs))) : 8;
  return {
    weights,
    batching: config.batching === 'continuous' ? 'continuous' : 'static',
    maxSeqs: seqs,
    tokenBudget: BUDGETS.find((n) => String(n) === config.tokenBudget) ?? 16_384,
  };
}

export const servingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Serve all 60 questions: 95% get a first token within {t}, no answer pauses longer than {g}, every answer streams at {r} tokens per second or more, nothing is preempted, and the model still scores {e} on your eval set.',
    'Phục vụ cả 60 câu hỏi: 95% có token đầu tiên trong {t}, không câu trả lời nào ngắt quá {g}, mọi câu trả lời chảy ở mức {r} token mỗi giây trở lên, không yêu cầu nào bị đẩy ra, và mô hình vẫn đạt {e} điểm trên bộ eval của bạn.',
    { t: msText(TARGETS.ttftMs), g: msText(TARGETS.gapMs), r: TARGETS.tokensPerSecond, e: TARGETS.evalScore },
  ),
  brief: say(
    'The internal assistant of `orders-app` runs an 8B model on one card with {m} GB of memory and {b} GB/s of bandwidth. A question arrives about every 0.75 seconds. Most prompts have 900 to 1,500 tokens; every eighth one carries a 6,000-token document. Work out the memory first: weights, 2 GB of reserve, and 128 KiB of cache per token with what is left. The eval scores in this lab are invented ({f}, {i8} and {i4} for FP16, INT8 and INT4); on a real service you measure them.',
    'Trợ lý nội bộ của `orders-app` chạy một mô hình 8B trên một card có {m} GB bộ nhớ và băng thông {b} GB/s. Khoảng 0,75 giây lại có một câu hỏi. Đa số prompt dài 900 tới 1.500 token; cứ tám câu lại có một câu kèm tài liệu 6.000 token. Hãy tính bộ nhớ trước: trọng số, 2 GB dự trữ, và phần còn lại dành cho cache với 128 KiB mỗi token. Điểm eval trong lab này là số giả định ({f}, {i8} và {i4} cho FP16, INT8 và INT4); với dịch vụ thật bạn phải tự đo.',
    { m: GPU.memoryGB, b: GPU.bandwidthGBs, f: num(FORMATS.fp16.evalScore, 1), i8: num(FORMATS.int8.evalScore, 1), i4: num(FORMATS.int4.evalScore, 1) },
  ),
  params: [
    {
      id: 'weights',
      kind: 'select',
      label: L('Weight format', 'Định dạng trọng số'),
      options: [
        { value: 'fp16', label: L('FP16: 2 bytes per parameter', 'FP16: 2 byte mỗi tham số') },
        { value: 'int8', label: L('INT8: 1 byte per parameter', 'INT8: 1 byte mỗi tham số') },
        { value: 'int4', label: L('INT4: half a byte per parameter', 'INT4: nửa byte mỗi tham số') },
      ],
      default: 'fp16',
    },
    {
      id: 'batching',
      kind: 'select',
      label: L('Batching', 'Cách gộp batch'),
      options: [
        { value: 'static', label: L('static: a batch runs until its last answer ends', 'tĩnh: batch chạy tới khi câu trả lời cuối cùng xong') },
        { value: 'continuous', label: L('continuous: decide again at every step', 'liên tục: quyết định lại ở mỗi bước') },
      ],
      default: 'static',
    },
    { id: 'maxSeqs', kind: 'number', label: L('Requests running at once', 'Số yêu cầu chạy cùng lúc'), help: L('vLLM calls it `--max-num-seqs`.', 'vLLM gọi là `--max-num-seqs`.'), min: 1, max: 64, step: 1, default: 8 },
    {
      id: 'tokenBudget',
      kind: 'select',
      label: L('Token budget per step', 'Ngân sách token mỗi bước'),
      help: L('Running answers are served first, prompts get the rest. vLLM calls it `--max-num-batched-tokens`. Static batching ignores it.', 'Các câu trả lời đang chạy được phục vụ trước, prompt nhận phần còn lại. vLLM gọi là `--max-num-batched-tokens`. Batch tĩnh bỏ qua thiết lập này.'),
      options: BUDGETS.map((n) => ({ value: String(n), label: tokText(n) })),
      default: '16384',
    },
  ],
  simulate(config): Trace {
    const serving = read(config);
    const run = serve(LAB_REQUESTS, serving);
    const sum = summarize(run);
    const evalScore = FORMATS[serving.weights].evalScore;
    const t = servingStage('ai-serving-lab', L('Sixty questions on one card', 'Sáu mươi câu hỏi trên một card'));
    t.phase(L('Memory', 'Bộ nhớ'));
    t.local('gpu', {
      duration: 5,
      title: say('Room for {n} cached tokens', 'Đủ chỗ cho {n} token trong cache', { n: tokText(run.plan.kvTokens) }),
      detail: say('{w} weights leave {k} GB for the KV cache of all running requests together.', 'Trọng số {w} chừa lại {k} GB cho KV cache của tất cả yêu cầu đang chạy.', { w: serving.weights.toUpperCase(), k: num(run.plan.kv, 1) }),
      state: [memoryPanel(run.plan)],
    });
    t.phase(L('Serving', 'Phục vụ'));
    t.hop('clients', 'scheduler', { title: L('60 questions in 45 seconds', '60 câu hỏi trong 45 giây'), detail: say('Up to {n} run at once, the others wait.', 'Tối đa {n} câu chạy cùng lúc, các câu khác phải chờ.', { n: serving.maxSeqs }) });
    t.hop('scheduler', 'gpu', { title: L('First steps', 'Các bước đầu tiên'), detail: serving.batching === 'static' ? L('The first batch is fixed. Whoever comes later waits for its longest answer.', 'Batch đầu tiên đã chốt. Ai tới sau phải chờ câu trả lời dài nhất của nó.') : L('The scheduler fills free slots before each step.', 'Bộ lập lịch lấp chỗ trống trước mỗi bước.'), state: [stepsPanel(run, 0, 6, 'first-steps')] });
    const slowest = run.steps.reduce((best, step, i) => (step.ms > (run.steps[best]?.ms ?? 0) ? i : best), 0);
    const slow = run.steps[slowest];
    t.local('gpu', {
      duration: Math.max(1, Math.round(slow?.ms ?? 1)),
      status: (slow?.ms ?? 0) > TARGETS.gapMs ? 'error' : 'success',
      title: say('Slowest step: {t}', 'Bước chậm nhất: {t}', { t: msText(slow?.ms ?? 0) }),
      detail: say('It computed {p} prompt tokens while {d} answers were waiting for their next token.', 'Nó tính {p} token prompt trong khi {d} câu trả lời chờ token kế tiếp.', { p: tokText(slow?.prefill ?? 0), d: slow?.decoding.length ?? 0 }),
      state: [stepsPanel(run, Math.max(0, slowest - 1), 3, 'slow-step')],
    });
    const full = run.steps.findIndex((step) => step.preempted.length > 0);
    t.local('kv', {
      duration: 5,
      status: run.preemptions > 0 ? 'error' : 'success',
      title: run.preemptions > 0 ? say('Cache full, {n} preemptions', 'Cache đầy, {n} lần bị đẩy ra', { n: run.preemptions }) : L('The cache never fills up', 'Cache không bao giờ đầy'),
      detail: say('Peak: {p} of {c} tokens. {r} tokens had to be computed a second time.', 'Đỉnh: {p} trên {c} token. {r} token phải tính lại lần hai.', { p: tokText(run.peakCachedTokens), c: tokText(run.plan.kvTokens), r: tokText(run.recomputedTokens) }),
      ...(full >= 0 ? { state: [stepsPanel(run, Math.max(0, full - 1), 3, 'preemption')] } : {}),
    });
    t.phase(L('Result', 'Kết quả'));
    const ok = run.completed && sum.p95TtftMs <= TARGETS.ttftMs && sum.worstGapMs <= TARGETS.gapMs && sum.slowestTokensPerSecond >= TARGETS.tokensPerSecond && run.preemptions === 0 && evalScore >= TARGETS.evalScore;
    t.hop('scheduler', 'clients', {
      status: ok ? 'success' : 'error',
      title: say('95% have a first token within {t}', '95% có token đầu tiên trong {t}', { t: msText(sum.p95TtftMs) }),
      detail: say('Longest gap {g}, slowest answer {r} tokens per second, at most {w} requests waiting.', 'Khoảng ngắt dài nhất {g}, câu trả lời chậm nhất {r} token mỗi giây, nhiều nhất {w} yêu cầu phải chờ.', { g: msText(sum.worstGapMs), r: num(sum.slowestTokensPerSecond, 1), w: run.peakWaiting }),
      state: [resultsPanel(run)],
    });
    t.phase(undefined);
    return t.build(
      { ok, code: ok ? 'fits' : 'misses', summary: ok ? L('The service fits the card and every requirement holds.', 'Dịch vụ vừa với card và mọi yêu cầu đều đạt.') : L('At least one requirement is missed. See which resource runs out first: memory, step time or slots.', 'Ít nhất một yêu cầu không đạt. Hãy xem thứ nào cạn trước: bộ nhớ, thời gian mỗi bước hay số chỗ.') },
      { completed: run.completed, p95TtftMs: Math.round(sum.p95TtftMs), worstGapMs: Math.round(sum.worstGapMs), slowestTokensPerSecond: Number(sum.slowestTokensPerSecond.toFixed(1)), preemptions: run.preemptions, evalScore, kvTokens: run.plan.kvTokens },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const n = (key: string) => Number(facts[key] ?? 0);
    const done = facts.completed === true;
    return [
      { id: 'ttft', label: say('95% of first tokens within {t}', '95% token đầu tiên trong {t}', { t: msText(TARGETS.ttftMs) }), passed: done && n('p95TtftMs') <= TARGETS.ttftMs, detail: say('measured: {t}', 'đo được: {t}', { t: msText(n('p95TtftMs')) }) },
      { id: 'gap', label: say('No answer pauses longer than {t}', 'Không câu trả lời nào ngắt quá {t}', { t: msText(TARGETS.gapMs) }), passed: done && n('worstGapMs') <= TARGETS.gapMs, detail: say('longest gap: {t}', 'khoảng ngắt dài nhất: {t}', { t: msText(n('worstGapMs')) }) },
      { id: 'speed', label: say('Every answer streams at {r} tokens per second or more', 'Mọi câu trả lời đạt {r} token mỗi giây trở lên', { r: TARGETS.tokensPerSecond }), passed: done && n('slowestTokensPerSecond') >= TARGETS.tokensPerSecond, detail: say('slowest: {r}', 'chậm nhất: {r}', { r: num(n('slowestTokensPerSecond'), 1) }) },
      { id: 'no-preemption', label: L('No request loses its cache', 'Không yêu cầu nào mất cache'), passed: done && n('preemptions') === 0, detail: say('preemptions: {n}', 'số lần bị đẩy ra: {n}', { n: n('preemptions') }) },
      { id: 'quality', label: say('The eval score stays at {e} or higher', 'Điểm eval giữ ở mức {e} trở lên', { e: TARGETS.evalScore }), passed: n('evalScore') >= TARGETS.evalScore, detail: say('score: {e}', 'điểm: {e}', { e: num(n('evalScore'), 1) }) },
    ];
  },
};
