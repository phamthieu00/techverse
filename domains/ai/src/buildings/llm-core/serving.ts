import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of one GPU that serves one language model, small
 * enough to reason about:
 *
 *   - memory: weights, a fixed reserve, and the rest for the KV cache, whose
 *     size per token follows from the model's published configuration;
 *   - time: every scheduler step reads all the weights once and the cached keys
 *     and values of the running requests, and computes the prompt tokens it was
 *     given. The three costs are added up, which is pessimistic but simple;
 *   - scheduling: static batches, or continuous batching with a token budget
 *     per step, admission by free cache, and preemption by recomputation.
 *
 * The model is an 8B decoder with the shape of Llama 3.1 8B and the card has
 * the memory and bandwidth of an NVIDIA A10 (24 GB, 600 GB/s). The efficiency
 * factors, the fixed reserve and the eval scores are assumptions of this lab.
 */

export const GB = 1e9;
export const KIB = 1024;
export const GIB = 1024 ** 3;

export interface ModelSpec {
  name: string;
  params: number;
  layers: number;
  kvHeads: number;
  headDim: number;
}

export const MODEL_8B: ModelSpec = { name: 'orders-chat-8b', params: 8.03e9, layers: 32, kvHeads: 8, headDim: 128 };

export type WeightFormat = 'fp16' | 'int8' | 'int4';

export interface FormatInfo {
  id: WeightFormat;
  bytesPerParam: number;
  /** Share of the team's own eval set answered correctly. Invented for this lab; measure yours. */
  evalScore: number;
}

export const FORMATS: Record<WeightFormat, FormatInfo> = {
  fp16: { id: 'fp16', bytesPerParam: 2, evalScore: 91.8 },
  int8: { id: 'int8', bytesPerParam: 1, evalScore: 91.2 },
  int4: { id: 'int4', bytesPerParam: 0.5, evalScore: 88.6 },
};

export const GPU = {
  name: '24 GB · 600 GB/s',
  memoryGB: 24,
  bandwidthGBs: 600,
  /** Share of the datasheet bandwidth a real kernel reaches. An assumption. */
  bandwidthEfficiency: 0.6,
  /** Runtime, activations and scratch space. An assumption. */
  reserveGB: 2,
  /** Prompt tokens computed per second when many are processed together. An assumption. */
  prefillTokensPerSecond: 4_000,
  /** Scheduling and sampling per step, in milliseconds. An assumption. */
  stepOverheadMs: 2,
} as const;

/** 2 (key and value) × layers × KV heads × head dimension × bytes per number. */
export function kvBytesPerToken(model: ModelSpec, bytesPerNumber = 2): number {
  return 2 * model.layers * model.kvHeads * model.headDim * bytesPerNumber;
}

export const weightsGB = (model: ModelSpec, format: WeightFormat) => (model.params * FORMATS[format].bytesPerParam) / GB;

export interface MemoryPlan {
  weights: number;
  reserve: number;
  kv: number;
  /** Tokens the KV cache can hold, over all requests together. */
  kvTokens: number;
}

export function memoryPlan(format: WeightFormat, extraGB = 0): MemoryPlan {
  const weights = weightsGB(MODEL_8B, format) + extraGB;
  const kv = Math.max(0, GPU.memoryGB - GPU.reserveGB - weights);
  return { weights, reserve: GPU.reserveGB, kv, kvTokens: Math.floor((kv * GB) / kvBytesPerToken(MODEL_8B)) };
}

const EFFECTIVE_GB_PER_MS = (GPU.bandwidthGBs * GPU.bandwidthEfficiency) / 1000;

/** Milliseconds of one step that decodes with `cachedTokens` in play and computes `prefillTokens` of prompts. */
export function stepMs(format: WeightFormat, cachedTokens: number, prefillTokens: number, draft?: DraftModel): number {
  // The draft reads its own weights once for every token it proposes.
  const weights = (weightsGB(MODEL_8B, format) + (draft ? draft.k * draft.gb : 0)) / EFFECTIVE_GB_PER_MS;
  const cache = (cachedTokens * kvBytesPerToken(MODEL_8B)) / GB / EFFECTIVE_GB_PER_MS;
  const compute = (prefillTokens / GPU.prefillTokensPerSecond) * 1000;
  return GPU.stepOverheadMs + weights + cache + compute;
}

// --- Speculative decoding -----------------------------------------------------------------

/**
 * Expected tokens per pass of the large model when a draft proposes `k` tokens
 * and each is accepted with probability `a` (Leviathan et al., 2023).
 */
export const expectedTokens = (a: number, k: number) => (a === 1 ? k + 1 : (1 - a ** (k + 1)) / (1 - a));

// --- Attention by hand --------------------------------------------------------------------

export interface AttentionRow {
  token: string;
  key: [number, number];
  value: [number, number];
}

export const ATTENTION_ROWS: AttentionRow[] = [
  { token: 'refund', key: [2, 0], value: [1, 0] },
  { token: 'order', key: [0, 1], value: [0, 1] },
  { token: 'it', key: [1, 1], value: [0.5, 0.5] },
];
export const ATTENTION_QUERY: [number, number] = [2, 0];

/** Scaled dot-product attention for one query: scores, softmax weights and the weighted sum of values. */
export function attend(query: readonly number[], rows: AttentionRow[]) {
  const scale = Math.sqrt(query.length);
  const scores = rows.map((row) => row.key.reduce((sum, k, i) => sum + k * (query[i] ?? 0), 0) / scale);
  const exp = scores.map(Math.exp);
  const total = exp.reduce((a, b) => a + b, 0);
  const weights = exp.map((e) => e / total);
  const output = [0, 1].map((i) => rows.reduce((sum, row, r) => sum + (weights[r] ?? 0) * (row.value[i] ?? 0), 0));
  return { scores, weights, output };
}

// --- The scheduler ------------------------------------------------------------------------

export interface ServingRequest {
  id: string;
  arrivalMs: number;
  promptTokens: number;
  outputTokens: number;
}

export interface ServingConfig {
  weights: WeightFormat;
  batching: 'static' | 'continuous';
  /** Requests that may run at once (vLLM: `--max-num-seqs`). */
  maxSeqs: number;
  /** Tokens one step may process, prompts and decodes together (vLLM: `--max-num-batched-tokens`). */
  tokenBudget: number;
  /** Speculative decoding: a draft model that shares the card. */
  draft?: DraftModel;
}

export interface DraftModel {
  /** Memory for the draft's weights. */
  gb: number;
  /** Tokens proposed per step. */
  k: number;
  /** Probability that one proposed token is accepted. */
  acceptance: number;
}

export interface RequestResult {
  id: string;
  promptTokens: number;
  arrivalMs: number;
  ttftMs: number;
  /** Longest pause between two tokens of this answer. */
  worstGapMs: number;
  tokensPerSecond: number;
  finishedMs: number;
  preemptions: number;
}

export interface StepRecord {
  atMs: number;
  ms: number;
  prefill: number;
  decoding: string[];
  running: string[];
  waiting: number;
  cachedTokens: number;
  preempted: string[];
}

export interface ServingRun {
  config: ServingConfig;
  plan: MemoryPlan;
  results: RequestResult[];
  steps: StepRecord[];
  preemptions: number;
  peakCachedTokens: number;
  peakWaiting: number;
  /** Prompt tokens computed again after a preemption. */
  recomputedTokens: number;
  throughput: number;
  completed: boolean;
}

interface Live {
  req: ServingRequest;
  /** Tokens to compute before the next output token: the prompt, plus earlier output after a preemption. */
  toPrefill: number;
  cached: number;
  generated: number;
  firstMs: number;
  lastMs: number;
  worstGapMs: number;
  preemptions: number;
  finishedMs: number;
}

const MAX_STEPS = 60_000;

export function serve(requests: ServingRequest[], config: ServingConfig): ServingRun {
  const plan = memoryPlan(config.weights, config.draft?.gb ?? 0);
  const perStep = config.draft ? expectedTokens(config.draft.acceptance, config.draft.k) : 1;
  const arrivals = [...requests].sort((a, b) => a.arrivalMs - b.arrivalMs);
  const lives: Live[] = arrivals.map((req) => ({ req, toPrefill: req.promptTokens, cached: 0, generated: 0, firstMs: -1, lastMs: -1, worstGapMs: 0, preemptions: 0, finishedMs: -1 }));
  const pending = [...lives];
  const waiting: Live[] = [];
  let running: Live[] = [];
  const steps: StepRecord[] = [];
  let clock = 0;
  let peakWaiting = 0;
  let peakCached = 0;
  let recomputed = 0;
  const cachedNow = () => running.reduce((sum, live) => sum + live.cached, 0);
  /** Cache the running requests will need once their prompts are in. */
  const promised = () => running.reduce((sum, live) => sum + live.cached + live.toPrefill, 0);

  while ((pending.length > 0 || waiting.length > 0 || running.length > 0) && steps.length < MAX_STEPS) {
    while (pending[0] && pending[0].req.arrivalMs <= clock) waiting.push(pending.shift() as Live);
    if (running.length === 0 && waiting.length === 0) {
      clock = pending[0]?.req.arrivalMs ?? clock;
      continue;
    }

    // Every request that is generating needs room for its next tokens; the newest one loses its cache if there is none.
    const preempted: string[] = [];
    const wantsDecode = () => running.filter((live) => live.toPrefill === 0);
    while (running.length > 1 && promised() + wantsDecode().length * perStep > plan.kvTokens) {
      const victim = running.pop() as Live;
      recomputed += victim.cached;
      victim.toPrefill = victim.req.promptTokens + Math.floor(victim.generated);
      victim.cached = 0;
      victim.preemptions += 1;
      preempted.push(victim.req.id);
      waiting.unshift(victim);
    }

    const canAdmit = config.batching === 'continuous' || running.length === 0;
    if (canAdmit && preempted.length === 0) {
      while (waiting[0] && running.length < config.maxSeqs && promised() + wantsDecode().length * perStep + waiting[0].toPrefill <= plan.kvTokens) running.push(waiting.shift() as Live);
      if (running.length === 0) break; // the first request can never fit
    }

    const decoding = wantsDecode();
    // Static batching computes whole prompts; continuous batching gives prompts what decodes leave of the budget.
    let budget = config.batching === 'static' ? Number.POSITIVE_INFINITY : Math.max(1, config.tokenBudget - decoding.length);
    let prefill = 0;
    const completedPrompt: Live[] = [];
    for (const live of running) {
      if (live.toPrefill <= 0 || budget <= 0) continue;
      const part = Math.min(live.toPrefill, budget);
      live.toPrefill -= part;
      live.cached += part;
      budget -= part;
      prefill += part;
      if (live.toPrefill === 0) completedPrompt.push(live);
    }
    const ms = stepMs(config.weights, cachedNow(), prefill, config.draft);
    const at = clock;
    clock += ms;
    for (const live of decoding) live.cached += perStep;
    for (const live of [...decoding, ...completedPrompt]) {
      if (live.firstMs < 0) live.firstMs = clock;
      else live.worstGapMs = Math.max(live.worstGapMs, clock - live.lastMs);
      live.lastMs = clock;
      live.generated += completedPrompt.includes(live) ? 1 : perStep;
      if (live.generated >= live.req.outputTokens) live.finishedMs = clock;
    }
    peakCached = Math.max(peakCached, cachedNow());
    peakWaiting = Math.max(peakWaiting, waiting.length);
    steps.push({ atMs: at, ms, prefill, decoding: decoding.map((live) => live.req.id), running: running.map((live) => live.req.id), waiting: waiting.length, cachedTokens: Math.round(cachedNow()), preempted });
    // A static batch keeps its slots until the longest answer is done.
    if (config.batching === 'continuous' || running.every((live) => live.finishedMs >= 0)) running = running.filter((live) => live.finishedMs < 0);
    else running.forEach((live) => { if (live.finishedMs >= 0) live.toPrefill = -1; });
  }

  const results = lives
    .filter((live) => live.finishedMs >= 0)
    .map((live) => ({
      id: live.req.id,
      promptTokens: live.req.promptTokens,
      arrivalMs: live.req.arrivalMs,
      ttftMs: live.firstMs - live.req.arrivalMs,
      worstGapMs: live.worstGapMs,
      tokensPerSecond: live.req.outputTokens > 1 ? ((live.req.outputTokens - 1) * 1000) / (live.finishedMs - live.firstMs) : 0,
      finishedMs: live.finishedMs,
      preemptions: live.preemptions,
    }));
  const output = results.length === lives.length ? requests.reduce((sum, req) => sum + req.outputTokens, 0) : 0;
  return {
    config,
    plan,
    results,
    steps,
    preemptions: lives.reduce((sum, live) => sum + live.preemptions, 0),
    peakCachedTokens: Math.round(peakCached),
    peakWaiting,
    recomputedTokens: Math.round(recomputed),
    throughput: clock > 0 ? (output * 1000) / clock : 0,
    completed: results.length === lives.length,
  };
}

/** Nearest-rank percentile. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

// --- Trace pieces -------------------------------------------------------------------------

export type ServingNode = 'clients' | 'scheduler' | 'gpu' | 'kv';

const NODES: TraceNode[] = [
  { id: 'clients', kind: 'client', label: L('Chat clients', 'Các client chat'), caption: L('streaming', 'nhận theo luồng'), position: { x: 0, y: 140 } },
  { id: 'scheduler', kind: 'queue', label: L('Scheduler', 'Bộ lập lịch'), caption: L('waiting and running', 'đang chờ và đang chạy'), position: { x: 260, y: 140 } },
  { id: 'gpu', kind: 'model', label: L('Model on the GPU', 'Mô hình trên GPU'), caption: GPU.name, position: { x: 520, y: 140 } },
  { id: 'kv', kind: 'cache', label: L('KV cache', 'KV cache'), caption: '128 KiB / token', position: { x: 780, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'clients-scheduler', a: 'clients', b: 'scheduler', label: L('request, tokens', 'yêu cầu, token'), logical: true },
  { id: 'scheduler-gpu', a: 'scheduler', b: 'gpu', label: L('one step', 'một bước'), logical: true },
  { id: 'gpu-kv', a: 'gpu', b: 'kv', label: L('keys and values', 'key và value') },
];

export function servingStage(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: ['clients', 'scheduler', 'gpu', 'kv'] });
}

export const ms = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value.toFixed(0)} ms`);
/** The same figure for Vietnamese prose. */
export const msText = (value: number): LocalizedText => ({ en: ms(value), vi: ms(value).replace('.', ',') });
export const tok = (value: number) => Math.round(value).toLocaleString('en-US');
export const tokText = (value: number): LocalizedText => ({ en: tok(value), vi: tok(value).replaceAll(',', '.') });

export function memoryPanel(plan: MemoryPlan, id = 'memory'): StatePanel {
  const row = (label: LocalizedText, gb: number) => [label, `${gb.toFixed(1)} GB`];
  return {
    id,
    nodeId: 'gpu',
    title: L(`Where ${GPU.memoryGB} GB go`, `${GPU.memoryGB} GB đi đâu`),
    columns: [L('part', 'phần'), L('size', 'kích thước')],
    rows: [
      row(L('weights', 'trọng số'), plan.weights),
      row(L('runtime reserve', 'phần dành cho runtime'), plan.reserve),
      row(L('left for the KV cache', 'còn lại cho KV cache'), plan.kv),
      [L('tokens that fit in it', 'số token chứa được'), tok(plan.kvTokens)],
    ],
  };
}

export function stepsPanel(run: ServingRun, from: number, count: number, id: string): StatePanel {
  return {
    id,
    nodeId: 'scheduler',
    title: L('Scheduler steps', 'Các bước của bộ lập lịch'),
    columns: ['t', L('step', 'bước'), L('prompt tokens', 'token prompt'), L('generating', 'đang sinh'), L('waiting', 'đang chờ'), L('cached', 'đã cache'), L('preempted', 'bị đẩy ra')],
    rows: run.steps.slice(from, from + count).map((step) => [ms(step.atMs), ms(step.ms), tok(step.prefill), step.decoding.join(' ') || '-', String(step.waiting), tok(step.cachedTokens), step.preempted.join(' ') || '-']),
  };
}

export function resultsPanel(run: ServingRun, id = 'results', limit = 8): StatePanel {
  const worst = [...run.results].sort((a, b) => b.ttftMs + b.worstGapMs - (a.ttftMs + a.worstGapMs)).slice(0, limit);
  return {
    id,
    nodeId: 'clients',
    title: limit < run.results.length ? L(`The ${limit} slowest requests`, `${limit} yêu cầu chậm nhất`) : L('What each client saw', 'Mỗi client thấy gì'),
    columns: [L('request', 'yêu cầu'), 'prompt', 'TTFT', L('worst gap', 'khoảng ngắt lớn nhất'), 'token/s', L('preempted', 'bị đẩy ra')],
    rows: (limit < run.results.length ? worst : run.results).map((r) => [r.id, tok(r.promptTokens), ms(r.ttftMs), ms(r.worstGapMs), r.tokensPerSecond.toFixed(1), String(r.preemptions)]),
  };
}

/** What an operator reads off one run. */
export interface ServingSummary {
  p95TtftMs: number;
  worstGapMs: number;
  slowestTokensPerSecond: number;
}

export function summarize(run: ServingRun): ServingSummary {
  return {
    p95TtftMs: percentile(run.results.map((r) => r.ttftMs), 95),
    worstGapMs: Math.max(0, ...run.results.map((r) => r.worstGapMs)),
    slowestTokensPerSecond: run.results.length > 0 ? Math.min(...run.results.map((r) => r.tokensPerSecond)) : 0,
  };
}
