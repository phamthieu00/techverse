import { describe, expect, it } from 'vitest';
import { compute } from './commands/numbers';
import { costsOf } from './engine/costs';
import { CATEGORIES, GOLDEN, goldenAnswer, passes, promptOf } from './engine/golden';
import { A10, GIB, MIB, totalBytes } from './engine/hardware';
import { CUDA_CONTEXT, planMemory, TRANSIENT, usedBytes, type LoadOptions } from './engine/memory';
import { ggufBytes, kvBytesPerToken, LARGE_SHAPE, loraBytes, MEDIUM_SHAPE, paramsOf, SMALL_SHAPE, weightBytes } from './engine/models';
import { LIBRARY, splitLayers } from './engine/ollama';
import { batchMs, rerankMs } from './engine/reranker';
import { Engine, percentile, type EngineRequest, type Limits } from './engine/scheduler';
import { parseServe } from './engine/serve-config';
import { parseEnv, parseUnit } from './engine/units';
import { loadingPlan } from './scenarios/loading';
import { requestTimes } from './scenarios/request';
import { stepShares } from './scenarios/two-cards';

const inGib = (bytes: number) => bytes / GIB;
const plain: LoadOptions = { maxSeqs: 256, batchedTokens: 2048, eager: false, cards: 1, offload: 0, lora: null };
const CARD = totalBytes(A10);
const planOf = (shape: typeof MEDIUM_SHAPE, bytes: number, more: Partial<LoadOptions> = {}, free = CARD) => planMemory(shape, bytes, CARD, free, { ...plain, ...more });

describe('sizes', () => {
  it('counts the parameters of the 8B model from its shape', () => {
    // Two embedding matrices, and 36 layers with four attention and three feed-forward matrices.
    const layer = 4096 * 4096 + 2 * 4096 * 1024 + 4096 * 4096 + 3 * 4096 * 12_288;
    expect(paramsOf(MEDIUM_SHAPE)).toBe(2 * 128_000 * 4096 + 36 * layer);
    expect(paramsOf(MEDIUM_SHAPE)).toBe(7_994_343_424);
    expect(paramsOf(LARGE_SHAPE) / 1e9).toBeCloseTo(30.503, 3);
  });

  it('gives a token of the cache its bytes', () => {
    expect(kvBytesPerToken(MEDIUM_SHAPE)).toBe(2 * 36 * 8 * 128 * 2);
    expect(kvBytesPerToken(SMALL_SHAPE)).toBe(114_688);
    expect(kvBytesPerToken(LARGE_SHAPE)).toBe(262_144);
  });

  it('weighs the formats, with embeddings that stay in 16 bits', () => {
    expect(weightBytes(MEDIUM_SHAPE, 'bf16')).toBe(2 * 7_994_343_424);
    expect(weightBytes(MEDIUM_SHAPE, 'fp8')).toBe(2 * 1_048_576_000 + 6_945_767_424);
    expect(inGib(weightBytes(MEDIUM_SHAPE, 'fp8'))).toBeCloseTo(8.42, 2);
    expect(inGib(weightBytes(MEDIUM_SHAPE, 'awq'))).toBeCloseTo(5.32, 2);
    expect(ggufBytes(MEDIUM_SHAPE, 'q8_0')).toBe(Math.round((7_994_343_424 * 8.5) / 8));
    // Rank 32 beside the seven matrices of every layer.
    expect(loraBytes(MEDIUM_SHAPE, 32)).toBe(36 * 32 * 75_776 * 2);
    expect(loraBytes(MEDIUM_SHAPE, 32) / MIB).toBeCloseTo(166.5, 1);
  });
});

describe('the memory of a card', () => {
  it('gives the cache what the other parts leave', () => {
    const plan = planOf(MEDIUM_SHAPE, weightBytes(MEDIUM_SHAPE, 'bf16'));
    expect(inGib(plan.activations)).toBeCloseTo((2048 * 4096 * 40) / GIB, 6);
    expect(inGib(plan.graphs)).toBeCloseTo(0.12 + 256 * 0.0018, 6);
    expect(usedBytes(plan) + TRANSIENT).toBeCloseTo(CARD, 0);
    expect(plan.tokens).toBe(40_882);
    expect(plan.tokens).toBe(Math.floor(plan.cache / 147_456));
  });

  it('shows why the format decides and the context length does not', () => {
    expect(planOf(MEDIUM_SHAPE, weightBytes(MEDIUM_SHAPE, 'fp8')).tokens).toBe(87_986);
    expect(planOf(MEDIUM_SHAPE, weightBytes(MEDIUM_SHAPE, 'awq')).tokens).toBe(110_596);
    expect(planOf(SMALL_SHAPE, weightBytes(SMALL_SHAPE, 'bf16')).tokens).toBe(167_007);
  });

  it('splits weights over two cards, and fewer sequences leave more cache', () => {
    const bytes = weightBytes(LARGE_SHAPE, 'fp8');
    expect(planOf(LARGE_SHAPE, bytes).cache).toBeLessThan(0);
    expect(planOf(LARGE_SHAPE, bytes, { cards: 2 }).tokens).toBe(44_787);
    expect(planOf(LARGE_SHAPE, bytes, { cards: 2, maxSeqs: 8 }).tokens).toBe(49_358);
  });

  it('respects a share, a fixed cache and a neighbour', () => {
    const bytes = weightBytes(MEDIUM_SHAPE, 'fp8');
    expect(usedBytes(planOf(MEDIUM_SHAPE, bytes, { share: 0.6 }))).toBeCloseTo(0.6 * CARD, 0);
    expect(planOf(MEDIUM_SHAPE, bytes, { kvBytes: 2 * GIB }).cache).toBe(2 * GIB);
    const beside = planOf(MEDIUM_SHAPE, bytes, {}, CARD - 4 * GIB);
    expect(planOf(MEDIUM_SHAPE, bytes).cache - beside.cache).toBeCloseTo(4 * GIB, 0);
    expect(planOf(MEDIUM_SHAPE, bytes, { eager: true }).graphs).toBe(0);
    expect(beside.context).toBe(CUDA_CONTEXT);
  });
});

describe('the time of a step', () => {
  const eight = weightBytes(MEDIUM_SHAPE, 'fp8');
  const one = costsOf({ card: A10, shape: MEDIUM_SHAPE, onCard: eight, cards: 1, copied: 0, onHost: 0 });

  it('reads the weights once for every token', () => {
    // 600 GB/s on paper, 60% of it in practice, and 3.02 ms around the kernels.
    expect(one.step(0, 0, 1).ms).toBeCloseTo(3.02 + eight / 360e6, 6);
    expect(one.step(0, 0, 1).ms).toBeCloseTo(28.14, 2);
    // Eight answers in one step cost hardly more than one.
    expect(one.step(0, 0, 8).ms / one.step(0, 0, 1).ms).toBeLessThan(1.01);
  });

  it('pays for prompt tokens with arithmetic', () => {
    const prefill = one.step(0, 2000, 1).ms - one.step(0, 0, 1).ms;
    expect(prefill).toBeCloseTo((2000 * 2 * 7_994_343_424) / 62.5e9, 6);
  });

  it('makes layers on the host dominate', () => {
    const split = costsOf({ card: A10, shape: MEDIUM_SHAPE, onCard: eight / 2, cards: 1, copied: 0, onHost: eight / 2 });
    const { ms, kernels } = split.step(0, 0, 1);
    expect(ms).toBeGreaterThan(4 * one.step(0, 0, 1).ms);
    expect(kernels / ms).toBeLessThan(0.15);
  });

  it('charges two cards for every exchange', () => {
    const shares = stepShares();
    expect(shares.exchanges).toBe(128);
    expect(shares.total).toBeCloseTo(51.46, 2);
    // 128 exchanges with 0.03 ms to start and 10,240 bytes each at 25 GB/s.
    expect(shares.exchange).toBeCloseTo(128 * (0.03 + 10_240 / 25e6), 2);
    expect(shares.alone / shares.total).toBeCloseTo(1.79, 2);
    expect(shares.prefill.exchange).toBeCloseTo(128 * (0.03 + (2001 * 10_240) / 25e6), 1);
  });
});

describe('continuous batching', () => {
  /** Every step takes ten milliseconds, so times can be counted by hand. */
  const engine = (limits: Partial<Limits> = {}) => new Engine(0, { tokens: 1000, maxSeqs: 8, batchedTokens: 100, ...limits }, { step: () => ({ ms: 10, kernels: 8 }) });
  const ask = (id: string, prompt: number, output: number, shared?: EngineRequest['shared']): EngineRequest => ({ id, prompt, output, ...(shared ? { shared } : {}) });

  it('reads a long prompt in pieces and then writes one token per step', () => {
    const one = engine();
    one.submit(ask('a', 250, 3));
    one.run(1000);
    expect(one.finished[0]).toMatchObject({ firstAt: 30, endedAt: 50, worstGap: 10, preemptions: 0 });
    expect(one.totals).toMatchObject({ prompt: 250, generated: 3, busy: 50, kernels: 40 });
    expect(one.now).toBe(1000);
  });

  it('lets requests join a running batch, or wait for a place', () => {
    const together = engine();
    const single = engine({ maxSeqs: 1 });
    for (const each of [together, single]) {
      each.submit(ask('a', 50, 2));
      each.submit(ask('b', 50, 2));
      each.run(1000);
    }
    expect(together.finished.map((entry) => entry.endedAt)).toEqual([20, 20]);
    expect(single.finished.map((entry) => entry.endedAt)).toEqual([20, 40]);
  });

  it('takes the place of the youngest when the cache is full, and loses no request', () => {
    const [tight, wide] = [engine({ tokens: 25 }), engine({ tokens: 40 })];
    for (const each of [tight, wide]) {
      each.submit(ask('old', 10, 8));
      each.submit(ask('young', 10, 8));
      each.run(5000);
    }
    expect(wide.totals.preemptions).toBe(0);
    expect(tight.finished.map((entry) => [entry.id, entry.preemptions > 0])).toEqual([['old', false], ['young', true]]);
    expect(tight.totals.prompt).toBeGreaterThan(wide.totals.prompt);
    expect(tight.peak).toBeLessThanOrEqual(25);
  });

  it('computes a shared beginning once', () => {
    const one = engine({ batchedTokens: 40 });
    const house = { id: 'house', tokens: 80 };
    one.submit(ask('first', 100, 1, house));
    one.run(1000);
    one.submit(ask('second', 100, 1, house));
    one.run(2000);
    const [first, second] = one.finished;
    expect([first.firstAt - first.arrived, second.firstAt - second.arrived]).toEqual([30, 10]);
    expect(one.totals).toMatchObject({ prompt: 120, prefixHits: 80, prefixQueries: 200 });
  });

  it('takes percentiles between neighbours', () => {
    expect(percentile([4, 1, 3, 2], 50)).toBe(2.5);
    expect(percentile([10], 95)).toBe(10);
    expect(percentile([], 95)).toBe(0);
  });
});

describe('the other engines', () => {
  it('cuts a search into batches', () => {
    expect(batchMs(10)).toBe(85);
    expect([64, 32, 16].map((size) => rerankMs(64, size))).toEqual([409, 434, 484]);
    expect(rerankMs(64, 10)).toBe(6 * 85 + 25 + 24);
  });

  it('puts as many layers on the cards as they hold', () => {
    const tag = LIBRARY.find((entry) => entry.name.endsWith('q8_0'));
    if (!tag) throw new Error('no such tag');
    const layer = (ggufBytes(tag.shape, 'q8_0') + 131_072 * 147_456) / 37;
    const free = [{ card: 0, bytes: 9.6 * GIB }, { card: 1, bytes: 2.7 * GIB }];
    const split = splitLayers(tag, 131_072, 1, free);
    expect(split.layers.map(({ card, count }) => [card, count])).toEqual([[0, Math.floor((8.8 * GIB) / layer)], [1, Math.floor((1.9 * GIB) / layer)]]);
    expect(split.onHost).toBe(23);
    // A shorter context brings everything onto the empty card, and an 8-bit cache takes half the room.
    expect(splitLayers(tag, 32_768, 1, [{ card: 0, bytes: CARD }]).onHost).toBe(0);
    expect(splitLayers(tag, 131_072, 0.5, [{ card: 0, bytes: CARD }]).size).toBeLessThan(splitLayers(tag, 131_072, 1, [{ card: 0, bytes: CARD }]).size);
  });

  it('answers the house questions as well as the temperature allows', () => {
    const right = (temperature: number) => GOLDEN.filter((golden) => passes(golden, goldenAnswer(promptOf(golden), temperature) ?? '')).length;
    expect(CATEGORIES.map((category) => GOLDEN.filter((golden) => golden.category === category).length)).toEqual([10, 10, 10, 10]);
    expect(right(0)).toBe(GOLDEN.filter((golden) => golden.lead > 0).length);
    expect([right(0.2), right(1)]).toEqual([38, 28]);
    expect(right(0.7)).toBeLessThan(36);
    for (const golden of GOLDEN) {
      expect(passes(golden, golden.answer), golden.id).toBe(true);
      expect(passes(golden, golden.slip), golden.id).toBe(false);
    }
  });
});

describe('the files and lines around a server', () => {
  it('reads a unit with a drop-in as systemd does', () => {
    const unit = parseUnit('chat', [
      { path: '/etc/systemd/system/chat.service', text: '[Service]\nUser=vllm\nExecStart=/usr/bin/vllm serve /m \\\n  --port 8000\nRestart=always\nRestartSec=2\n[Install]\nWantedBy=multi-user.target\n' },
      { path: '/etc/systemd/system/chat.service.d/override.conf', text: '[Service]\nExecStart=\nExecStart=/usr/bin/vllm serve /m --port 9000\nEnvironment="A=1 2" B=3\n' },
    ]);
    expect(unit).toMatchObject({ user: 'vllm', restart: 'always', restartMs: 2000, wantedBy: 'multi-user.target', exec: ['/usr/bin/vllm', 'serve', '/m', '--port', '9000'], environment: { A: '1 2', B: '3' }, problems: [] });
    expect(parseUnit('x', [{ path: '/x', text: '[Service]\nExecStrat=/bin/true\nnonsense' }]).problems).toHaveLength(2);
    expect(parseEnv('# note\nKEY="a b"\n\nOTHER=c')).toEqual({ KEY: 'a b', OTHER: 'c' });
  });

  it('reads the options of vllm serve, and takes nothing it does not know', () => {
    const parsed = parseServe(['/m', '--max-model-len', '16k', '--tensor-parallel-size=2', '--gpu-memory-utilization', '0.8'], { VLLM_API_KEY: 'k' });
    expect(parsed.ok && parsed.config).toMatchObject({ cards: 2, share: 0.8, maxSeqs: 256, keys: ['k'] });
    for (const wrong of [['/m', '--banana'], ['/m', '--port'], ['/m', '--port', 'x'], ['/m', '--gpu-memory-utilization', '1.5'], []]) expect(parseServe(wrong).ok, wrong.join(' ')).toBe(false);
  });

  it('does sums with the usual order', () => {
    expect(['2 + 3 * 4', '(2 + 3) * 4', '2 ** 3 ** 2', '-2 ** 2', '7 // 2', '7 % 4', '1.5e3 / 3'].map(compute)).toEqual([14, 20, 512, -4, 3, 3, 500]);
    expect(() => compute('2 *')).toThrow('invalid syntax');
    expect(() => compute('(2')).toThrow('never closed');
    expect(() => compute('1 / 0')).toThrow('division by zero');
  });
});

describe('the numbers of the visualization', () => {
  it('loads the 8B model as the engine would', () => {
    const { bytes, plan, coldMs, warmMs, wantedBytes, readyMs } = loadingPlan();
    expect(bytes).toBe(15_988_686_848);
    expect([coldMs, warmMs].map(Math.round)).toEqual([9993, 3198]);
    expect(inGib(wantedBytes)).toBe(18);
    expect(wantedBytes).toBeGreaterThan(plan.cache);
    expect(readyMs).toBeCloseTo(6000 + warmMs + 3000 + 8000, 6);
  });

  it('answers the second request faster, because its beginning is known', () => {
    const { prompt, output, cold, first, perToken, total } = requestTimes();
    expect([prompt, output]).toEqual([605, 42]);
    expect(cold - first).toBeCloseTo((576 * 2 * 7_994_343_424) / 62.5e9, 0);
    expect(total).toBeCloseTo(first + 41 * perToken, 6);
    expect(perToken).toBeGreaterThan(28.14);
    expect(perToken).toBeLessThan(28.6);
  });
});
