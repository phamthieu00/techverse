import { describe, expect, it } from 'vitest';
import { random } from '../../bench/random';
import { advance, FRESH, type Task } from '../../bench/task';
import { auditBuilding } from '../../testing';
import { handmade, HONEST, pass } from './block/handmade';
import { meanLoss, oneSentence, withoutMask, withoutPositions, write } from './block/scenarios';
import { createMixture, learn, parameterCount as mixtureParameters, route, workPerInput } from './experts/moe';
import { advanceTraining, busiestOf, EMPTY, errorOf, EXPERTS_KEEP, EXPERTS_TASK, type ExpertsState, isTrained, STEPS, WORKING } from './experts/task';
import { ARROW, CHARACTERS, decode, encode, HELD_OUT, lineOf, TAUGHT } from './gpt/corpus';
import { backward, createGpt, forward, lossOf, parameterCount, type GptConfig } from './gpt/model';
import { modelOf, SOUND, unpredictable } from './gpt/trainer';
import { building } from './meta';
import { bytesOf, decode as detokenize, encode as tokenize, pieces, tokenLabel, train } from './tokenizer/bpe';
import { LIMITS, resultOf, WORKSHOP_KEEP, WORKSHOP_TASK, type WorkshopState } from './tokenizer/task';
import { MEASURED, TEXT_IDS, TRAINING } from './tokenizer/texts';

const small: GptConfig = { vocab: 7, context: 6, width: 8, heads: 2, layers: 2, positions: 'learned', causal: true };

describe('backpropagation', () => {
  /** Nudges single parameters and compares the change of the loss with the gradient. */
  function worstError(config: GptConfig): number {
    const gpt = createGpt(config, 3);
    const source = random(9);
    const tokens = Array.from({ length: config.context + 1 }, () => source.int(config.vocab));
    const length = config.context;
    const loss = () => {
      forward(gpt, tokens, 0, length);
      return lossOf(gpt, tokens, 1, length);
    };
    forward(gpt, tokens, 0, length);
    expect(backward(gpt, tokens, 0, tokens, 1, length)).toBeCloseTo(loss(), 10);
    let worst = 0;
    const step = 1e-5;
    for (let i = 0; i < gpt.params.length; i += 5) {
      const kept = gpt.params[i];
      gpt.params[i] = kept + step;
      const up = loss();
      gpt.params[i] = kept - step;
      const down = loss();
      gpt.params[i] = kept;
      worst = Math.max(worst, Math.abs((up - down) / (2 * step) - gpt.grads[i]));
    }
    return worst;
  }

  it.each([
    ['learned positions', small],
    ['rotary positions', { ...small, positions: 'rotary' as const }],
    ['no positions', { ...small, positions: 'none' as const }],
    ['no mask', { ...small, causal: false }],
    ['four heads, one block', { ...small, heads: 4, layers: 1 }],
  ])('agrees with finite differences: %s', (_, config) => {
    expect(worstError(config)).toBeLessThan(1e-6);
  });

  it('counts exactly the parameters it trains', () => {
    for (const config of [small, { ...small, positions: 'rotary' as const }]) expect(createGpt(config, 1).params.length).toBe(parameterCount(config));
  });
});

describe('the phrase book', () => {
  it('keeps every held-out phrase out of training, and every word in it', () => {
    const taught = TAUGHT.map(lineOf);
    const words = new Set(taught.flatMap((line) => line.split(' ')));
    expect(HELD_OUT).toHaveLength(30);
    for (const phrase of HELD_OUT) {
      expect(taught).not.toContain(lineOf(phrase));
      expect(lineOf(phrase).split(' ').every((word) => words.has(word))).toBe(true);
    }
    expect(decode(encode(`${HELD_OUT[0].english}${ARROW}`))).toBe('red hat = ');
    expect(CHARACTERS).toHaveLength(43);
  });
});

describe('the block set by hand', () => {
  it('answers who came first, and leaves open what nobody can know', () => {
    const cat = pass(handmade(HONEST), ['cat', 'sees', 'dog', '?']);
    const dog = pass(handmade(HONEST), ['dog', 'sees', 'cat', '?']);
    expect(cat.chances[3][0]).toBeGreaterThan(0.95);
    expect(dog.chances[3][1]).toBeGreaterThan(0.95);
    expect(cat.chances[1][0]).toBeCloseTo(cat.chances[1][1], 10);
    // The best possible mean loss is ln 2 / 3: only the word after the verb is open.
    expect(meanLoss(cat)).toBeGreaterThan(Math.LN2 / 3);
  });

  it('cheats without a mask and cannot write', () => {
    const setup = { second: 'peek', causal: false, positions: true } as const;
    expect(meanLoss(pass(handmade(setup), ['cat', 'sees', 'dog', '?']))).toBeLessThan(0.01);
    expect(write(setup, ['cat', 'sees'], 2)).toEqual(['cat', 'sees', 'sees', 'sees']);
    expect(write(HONEST, ['cat', 'sees', 'dog'], 1)).toEqual(['cat', 'sees', 'dog', '?']);
  });

  it('cannot tell two orders apart without positions', () => {
    expect(withoutPositions().facts?.gap).toBe(0);
    expect(oneSentence().outcome.ok).toBe(true);
    expect(withoutMask().facts?.loss).toBeLessThan(0.01);
  });
});

const finished = <S,>(task: Task<S>, state: S) => advance(task, FRESH, state).finished;
/** The state after pressing “Do this step for me” on every goal. */
const shown = <S,>(task: Task<S>, state: S) => task.goals.reduce((now, goal) => goal.show?.(now) ?? now, state);

describe('byte-pair encoding', () => {
  const plain = { normalize: true, digits: 'runs' } as const;

  it('learns the merges of the worked example', () => {
    const tokenizer = train([{ text: ' tea', weight: 6 }, { text: ' team', weight: 4 }, { text: ' steam', weight: 3 }, { text: ' seat', weight: 5 }], 4, plain);
    const cut = (word: string) => tokenize(word, tokenizer).map((token) => tokenLabel(token, tokenizer).text);
    expect(tokenizer.merges.map((merge, i) => [tokenLabel(256 + i, tokenizer).text, merge.count])).toEqual([['ea', 18], ['tea', 13], [' tea', 10], [' s', 8]]);
    expect(cut(' steams')).toEqual([' s', 'tea', 'm', 's']);
    expect(cut(' meat')).toEqual([' ', 'm', 'ea', 't']);
    expect(cut(' team')).toEqual([' tea', 'm']);
    const length = (words: [string, number][], cost: (word: string) => number) => words.reduce((sum, [word, times]) => sum + times * cost(word), 0);
    const text: [string, number][] = [[' tea', 6], [' team', 4], [' steam', 3], [' seat', 5]];
    expect(length(text, (word) => word.length)).toBe(87);
    expect(length(text, (word) => cut(word).length)).toBe(38);
  });

  it('gives every text back, whatever it was trained on', () => {
    for (const digits of ['runs', 'threes', 'single'] as const) {
      const tokenizer = train([{ text: TRAINING.english, weight: 1 }], 120, { normalize: false, digits });
      for (const text of [...TEXT_IDS.map((id) => MEASURED[id]), 'tiếng Việt'.normalize('NFD'), '日本 🎭\n\n  end ']) expect(detokenize(tokenize(text, tokenizer), tokenizer)).toBe(text);
    }
  });

  it('confirms the table of the lesson', () => {
    const message = MEASURED.vietnamese;
    const row = (english: number, vietnamese: number, merges = 300) => {
      const tokenizer = train([{ text: TRAINING.english, weight: english }, { text: TRAINING.vietnamese, weight: vietnamese }], merges, plain);
      const loose = tokenize(message.normalize('NFD'), { ...tokenizer, rules: { ...plain, normalize: false } });
      return [tokenize(MEASURED.english, tokenizer).length, tokenize(message, tokenizer).length, loose.length];
    };
    expect([...MEASURED.english].length).toBe(254);
    expect([...message].length).toBe(243);
    expect([row(1, 1, 0), row(1, 0), row(1, 1), row(0, 1)]).toEqual([[254, 335, 404], [100, 299, 352], [119, 128, 323], [213, 111, 332]]);
  });

  it('cuts loose accents out of a word, and long numbers from the left', () => {
    expect(bytesOf('tiếng'.normalize('NFC'))).toHaveLength(7);
    expect(bytesOf('tiếng'.normalize('NFD'))).toHaveLength(9);
    expect(pieces('tiếng'.normalize('NFD'), { ...plain, normalize: false })).toHaveLength(3);
    expect(pieces('1234567', { ...plain, digits: 'threes' })).toEqual(['123', '456', '7']);
  });
});

describe('the tokenizer lab', () => {
  const start = WORKSHOP_TASK.start();
  const good = shown(WORKSHOP_TASK, start);

  it('can be solved, and is not solved at the start', () => {
    expect(finished(WORKSHOP_TASK, start)).toBe(false);
    expect(finished(WORKSHOP_TASK, good)).toBe(true);
    expect(shown(WORKSHOP_TASK, good)).toEqual(good);
  });

  it.each<[string, Partial<WorkshopState>]>([
    ['equal shares', { weights: { english: 1, vietnamese: 1, code: 1 } }],
    ['only the hardest language', { weights: { english: 0, vietnamese: 1, code: 0 } }],
    ['simply more merges', { merges: 400 }],
    ['fewer merges', { merges: 280 }],
    ['no normal form', { rules: { normalize: false, digits: 'single' } }],
    ['numbers in threes', { rules: { normalize: true, digits: 'threes' } }],
  ])('does not accept %s', (_, change) => {
    expect(finished(WORKSHOP_TASK, { ...good, ...change })).toBe(false);
  });

  it('leaves room for more than one mix', () => {
    const passes = [[2, 3, 1], [2, 3, 2], [3, 4, 2], [3, 4, 3]].filter(([english, vietnamese, code]) => {
      const { costs } = resultOf({ ...good, weights: { english, vietnamese, code } });
      return TEXT_IDS.every((id) => costs[id] <= LIMITS[id]);
    });
    expect(passes).toHaveLength(4);
  });

  it('keeps the choices and nothing strange', () => {
    expect(WORKSHOP_KEEP.unpack(JSON.parse(JSON.stringify(WORKSHOP_KEEP.pack(good))))).toEqual(good);
    for (const raw of [null, 3, {}, { ...good, merges: -1 }, { ...good, weights: { english: 9 } }, { ...good, rules: { digits: 'words' } }]) expect(WORKSHOP_KEEP.unpack(raw)).toBeNull();
  });
});

describe('the mixture of experts', () => {
  const run = (config: ExpertsState['config']) => {
    const mixture = createMixture(config);
    let report = EMPTY;
    while (mixture.step < STEPS) report = advanceTraining(mixture, report) ?? report;
    return { config, run: 1, running: false, report };
  };

  it('has gradients that agree with finite differences', () => {
    const mixture = createMixture({ experts: 4, width: 5, active: 2, balance: 0.3 }, 5);
    const source = random(8);
    const inputs = Array.from({ length: 12 }, () => [source.next() * 2 - 1, source.next() * 2 - 1] as const);
    learn(mixture, inputs);
    const slopes = mixture.grads.slice();
    const step = 1e-6;
    slopes.forEach((slope, i) => {
      const kept = mixture.params[i];
      mixture.params[i] = kept + step;
      const up = learn(mixture, inputs);
      mixture.params[i] = kept - step;
      const down = learn(mixture, inputs);
      mixture.params[i] = kept;
      expect(Math.abs((up - down) / (2 * step) - slope)).toBeLessThan(1e-6);
    });
  });

  it('counts work and parameters as one does by hand', () => {
    // Router 2·4, one expert with 2·8 going in and 8 going out, and the product with its chance.
    expect(workPerInput(WORKING)).toBe(8 + 24 + 1);
    expect(mixtureParameters(WORKING)).toBe(4 * (3 + 24 + 8 + 1));
    const { chances, chosen } = route(createMixture(WORKING), 0.3, -0.2);
    expect(chances.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
    expect(chances[chosen[0]]).toBe(Math.max(...chances));
  });

  it('can be solved, and is not solved at the start', () => {
    const start = EXPERTS_TASK.start();
    expect(finished(EXPERTS_TASK, start)).toBe(false);
    expect(finished(EXPERTS_TASK, run(start.config))).toBe(false);
    const asked = shown(EXPERTS_TASK, start);
    expect(asked).toMatchObject({ config: WORKING, running: true });
    const done = run(asked.config);
    expect(isTrained(done.report)).toBe(true);
    expect(finished(EXPERTS_TASK, done)).toBe(true);
    expect(shown(EXPERTS_TASK, done)).toEqual(done);
  });

  it('collapses without a balance loss', () => {
    const { report } = run({ ...WORKING, balance: 0 });
    expect(busiestOf(report)).toBeGreaterThan(0.6);
  });

  it.each([
    ['one large expert', { experts: 1, width: 16, active: 1, balance: 0 }],
    ['two active experts', { ...WORKING, active: 2 }],
    ['too much balance', { ...WORKING, balance: 1 }],
    ['too few experts', { ...WORKING, experts: 2 }],
  ])('does not accept %s', (_, config) => {
    expect(finished(EXPERTS_TASK, run(config))).toBe(false);
  });

  it('keeps the choices and nothing strange', () => {
    const state = { ...EXPERTS_TASK.start(), config: WORKING };
    expect(EXPERTS_KEEP.unpack(JSON.parse(JSON.stringify(EXPERTS_KEEP.pack(state))))).toEqual(state);
    for (const raw of [null, 'x', {}, { ...WORKING, experts: 3 }, { ...WORKING, experts: 1, active: 2 }]) expect(EXPERTS_KEEP.unpack(raw)).toBeNull();
    expect(errorOf(EMPTY)).toBeNull();
  });
});

describe('the numbers in the lessons', () => {
  const lessons = async () => {
    const all = await Promise.all([import('./lessons/inside-a-block.en'), import('./lessons/inside-a-block.vi'), import('./lessons/how-a-model-is-trained.en'), import('./lessons/how-a-model-is-trained.vi')]);
    return all.map(({ lesson }) => JSON.stringify(lesson));
  };
  const en = (value: number) => value.toLocaleString('en-US');
  const d = 4096;
  const vocab = 128_256;
  const attention = (sets: number) => 2 * d * d + 2 * d * sets * (d / 32);
  const mlp = 3 * d * 14_336;

  it('count parameters correctly', async () => {
    const [blockEn, blockVi] = await lessons();
    const total = 32 * (attention(8) + mlp + 2 * d) + d + 2 * d * vocab;
    const tiny = parameterCount(modelOf(SOUND));
    for (const text of [blockEn, blockVi]) for (const value of [tiny, d * vocab, attention(8), mlp, 32 * (attention(8) + mlp + 2 * d), total]) expect(text).toContain(en(value));
    expect(total).toBe(8_030_261_248);
    expect([32, 8, 1].map((sets) => (attention(sets) / 1e6).toFixed(1))).toEqual(['67.1', '41.9', '34.6']);
    // Mixtral 8x7B: eight or two of the same MLPs, a router of 8 rows, a vocabulary of 32,000.
    const mixtral = (experts: number) => 32 * (attention(8) + experts * mlp + 8 * d + 2 * d) + d + 2 * d * 32_000;
    expect([mixtral(8), mixtral(2)].map((value) => (value / 1e9).toFixed(1))).toEqual(['46.7', '12.9']);
  });

  it('estimate training correctly', () => {
    const operations = (n: number, tokens: number) => 6 * n * tokens;
    expect(operations(parameterCount(modelOf(SOUND)), 128_000)).toBeCloseTo(1.16e10, -8);
    expect(operations(405e9, 15.6e12)).toBeCloseTo(3.79e25, -23);
    expect(operations(1e9, 20e9) / (0.4 * 989e12) / 3600).toBeCloseTo(84.3, 1);
    const found = (overlap: number) => 1 - (1 - overlap ** 8) ** 14;
    expect([0.5, 0.6, 0.7, 0.75, 0.8].map((overlap) => Math.round(found(overlap) * 100))).toEqual([5, 21, 56, 77, 92]);
    const between = (54 * 86_400) / 419;
    expect(Math.round(between)).toBe(11_135);
    expect(Math.round(Math.sqrt(2 * 60 * between))).toBe(1156);
    expect(Math.round(Math.sqrt(2 * 10 * between))).toBe(472);
    expect(Math.exp((3 * Math.LN2 + Math.log(8) + Math.LN2) / 4)).toBeCloseTo(2 ** 1.75, 10);
    expect(unpredictable()).toBeGreaterThan(0.2);
  });
});

describe('the building', () => {
  it('passes the content audit', async () => {
    expect(await auditBuilding(building)).toEqual([]);
  });
});
