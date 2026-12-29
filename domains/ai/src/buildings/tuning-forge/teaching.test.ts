import { describe, expect, test } from 'vitest';
import { random } from '../../bench/random';
import { manifest } from '../../manifest';
import { auditBuilding } from '../../testing';
import { adapterTask, begin, served } from './adapter-bench';
import { BUDGET, passes, roomTask, verdict } from './data-room';
import { baseMatrix, COLUMNS, directions, houseDesk, ROWS, trainable, Tuning, type TuningSpec } from './engine/adapter';
import { CHECKED, outcomeOf, prepare, RAW, secondOpinion, strongest, twins, isCode, type StepId } from './engine/room';
import { addGradient, logitsOf, softmax } from './engine/router';
import { aThousandInvented, KEPT, likeness, mergeOrLoad, SAMPLES, soften, storage, studentAfter, TEACHER, whatTheTeacherKnows } from './passing-on';

const building = manifest.districts.flatMap((district) => district.buildings).find((entry) => entry.id === 'tuning-forge');

test('the building passes the content audit', async () => {
  expect(building).toBeDefined();
  if (building) expect(await auditBuilding(building)).toEqual([]);
});

describe('the router', () => {
  test('its gradient agrees with small nudges of every weight', () => {
    const source = random(3);
    const matrix = Float64Array.from({ length: 3 * 5 }, () => source.normal());
    const ticket = { words: [0, 3, 4], desk: 1 };
    const loss = () => -Math.log(softmax(logitsOf(matrix, 3, ticket.words))[ticket.desk]);
    const gradient = new Float64Array(matrix.length);
    addGradient(matrix, 3, ticket, 1, gradient);
    for (let n = 0; n < matrix.length; n++) {
      const before = matrix[n];
      matrix[n] = before + 1e-5;
      const up = loss();
      matrix[n] = before - 1e-5;
      const down = loss();
      matrix[n] = before;
      expect(gradient[n]).toBeCloseTo((up - down) / 2e-5, 6);
    }
  });

  test('singular values: checked on matrices whose values are known', () => {
    expect(directions(Float64Array.of(3, 0, 0, 0, 0, 4), 2)).toEqual([4, 3]);
    const [first, second] = directions(Float64Array.of(1, 2, 2, 4), 2);
    expect(first).toBeCloseTo(5, 10);
    expect(second).toBeCloseTo(0, 10);
    // Their squares add up to the squares of all entries, whatever the matrix.
    const base = baseMatrix();
    const squares = directions(base).reduce((sum, value) => sum + value * value, 0);
    expect(squares).toBeCloseTo(base.reduce((sum, value) => sum + value * value, 0), 6);
  });
});

describe('the adapter', () => {
  const spec = (part: Partial<TuningSpec>): TuningSpec => ({ method: 'lora', rank: 1, swaps: 4, replay: 0, ...part });
  const after = (part: Partial<TuningSpec>, steps: number) => {
    const bench = begin(spec(part));
    bench.tuning.run(steps);
    return bench;
  };

  test('exchanges desks in pairs and leaves the others alone', () => {
    expect([0, 1, 2, 3, 4, 8, 11].map((desk) => houseDesk(desk, 1))).toEqual([1, 0, 2, 3, 4, 8, 11]);
    expect([6, 7, 8].map((desk) => houseDesk(desk, 4))).toEqual([7, 6, 8]);
  });

  test('counts what it trains', () => {
    expect(trainable({ method: 'full', rank: 1 })).toBe(ROWS * COLUMNS);
    expect(trainable({ method: 'lora', rank: 4 })).toBe(240);
  });

  test('starts as the base model, never changes it, and has no more directions than its rank', () => {
    const before = baseMatrix().slice();
    const tuning = new Tuning(spec({ rank: 2 }));
    expect(tuning.at(1)).toEqual(before);
    tuning.run(60);
    expect(baseMatrix()).toEqual(before);
    expect(tuning.at(0)).toEqual(before);
    const values = directions(tuning.change);
    expect(values[1]).toBeGreaterThan(1);
    expect(values[2]).toBeLessThan(1e-6);
  });

  test('needs one direction for every exchanged pair', () => {
    expect(served(after({ swaps: 1, rank: 1 }, 150)).house).toBeGreaterThan(0.88);
    expect(served(after({ swaps: 2, rank: 1 }, 200)).house).toBeLessThan(0.75);
    expect(served(after({ swaps: 2, rank: 2 }, 200)).house).toBeGreaterThan(0.86);
    expect(served(after({ swaps: 4, rank: 1 }, 200)).house).toBeLessThan(0.4);
    expect(served(after({ swaps: 4, rank: 2 }, 200)).house).toBeLessThan(0.8);
    expect(served(after({ swaps: 4, rank: 4 }, 200)).house).toBeGreaterThan(0.88);
  });

  test('forgets what the examples leave out, and old examples prevent most of it', () => {
    const plain = served(after({ method: 'full' }, 300));
    const mixed = served(after({ method: 'full', replay: 0.5 }, 300));
    expect(plain.house).toBeGreaterThan(0.86);
    expect(plain.rare).toBeLessThan(0.55);
    expect(mixed.house).toBeGreaterThan(0.88);
    expect(mixed.rare).toBeGreaterThan(0.84);
  });

  test('no goal is reached at the start, and the button that shows how reaches each', () => {
    const start = adapterTask.start();
    for (const goal of adapterTask.goals) {
      expect(goal.done(start), goal.id).toBe(false);
      const shown = goal.show?.(start);
      expect(shown && goal.done(shown), goal.id).toBe(true);
    }
  });

  test('both goals of “keep” can also be met with an adapter, but not without old examples', () => {
    const keep = adapterTask.goals.find((goal) => goal.id === 'keep');
    expect(keep?.done(after({ rank: 8, replay: 0.5 }, 200))).toBe(true);
    expect(keep?.done(after({ rank: 4 }, 200))).toBe(false);
    expect(keep?.done(after({ method: 'full' }, 200))).toBe(false);
  });
});

describe('the data room', () => {
  const REPAIR: StepId[] = ['dedupe', 'codes', 'relabel-south', 'write-thin'];

  test('starts with the numbers that the brief names', () => {
    const { own, checked, rows } = outcomeOf([]);
    expect(rows).toHaveLength(RAW.length);
    expect(Math.round(own * 100)).toBe(94);
    expect(Math.round(checked * 100)).toBe(70);
    expect(passes([])).toBe(false);
  });

  test('every fault can be found by looking', () => {
    expect(twins(RAW)[0]).toMatchObject({ times: 180, row: { origin: 'monitor' } });
    const opinions = Object.fromEntries(secondOpinion(RAW).map((entry) => [entry.origin, entry.agreed]));
    expect(opinions.old).toBe(1);
    expect(opinions.north).toBe(1);
    expect(opinions.south).toBeLessThan(0.75);
    expect(opinions.monitor).toBe(0);
    // Damage and invoice: the strongest sign is a code that no live ticket contains.
    expect(isCode(strongest(outcomeOf([]).model, 1)[0].word)).toBe(true);
    expect(isCode(strongest(outcomeOf([]).model, 3)[0].word)).toBe(true);
    expect(CHECKED.some((ticket) => ticket.words.some(isCode))).toBe(false);
    expect(new Set(RAW.filter((row) => row.desk === 8).map((row) => row.words.join())).size).toBe(1);
  });

  test('four repairs solve it within the budget, and none of them can be left out', () => {
    expect(passes(REPAIR)).toBe(true);
    for (const step of REPAIR) expect(passes(REPAIR.filter((id) => id !== step)), step).toBe(false);
    for (const goal of roomTask.goals) expect(goal.done({ plan: [], run: REPAIR }), goal.id).toBe(true);
  });

  test('leaving out team South works as well, as the debrief says', () => {
    expect(passes(['dedupe', 'codes', 'drop-south', 'write-thin'])).toBe(true);
  });

  test('the tempting steps do not', () => {
    const wrong: StepId[][] = [
      ['drop-wrong'],
      ['synthetic'],
      ['relabel-all'],
      ['dedupe', 'codes', 'drop-wrong', 'write-thin'],
      ['dedupe', 'codes', 'relabel-south', 'copy-thin'],
      ['dedupe', 'drop-old', 'relabel-south', 'write-thin'],
      ['dedupe', 'codes', 'relabel-all', 'write-thin'],
    ];
    for (const steps of wrong) expect(passes(steps), steps.join()).toBe(false);
    expect(verdict(['dedupe', 'codes', 'relabel-all', 'write-thin'])).toEqual({ overall: true, everyDesk: true, affordable: false });
    expect(BUDGET).toBeLessThan(20);
  });

  test('throwing out what the model gets wrong raises its own score and finds no damage any more', () => {
    const { own, desks } = outcomeOf(['drop-wrong']);
    expect(own).toBeGreaterThan(outcomeOf([]).own);
    expect(desks.find(({ desk }) => desk === 1)?.found).toBeLessThan(0.05);
  });

  test('preparing leaves the raw data as they are', () => {
    const before = JSON.stringify(RAW);
    prepare(REPAIR);
    expect(JSON.stringify(RAW)).toBe(before);
  });
});

describe('passing it on', () => {
  test('the probabilities of the teacher, by hand', () => {
    const sum = Math.exp(3) + Math.exp(2.2) + Math.exp(0.2) + Math.exp(-2);
    expect(soften(TEACHER, 1)[1]).toBeCloseTo(Math.exp(2.2) / sum, 10);
    // The lesson quotes 66, 30 and 4 per cent.
    expect(soften(TEACHER, 1).map((share) => Math.round(share * 100))).toEqual([66, 30, 4, 0]);
    expect(soften(TEACHER, 3)[3]).toBeGreaterThan(10 * soften(TEACHER, 1)[3]);
  });

  test('a student ends where its target is', () => {
    const target = soften(TEACHER, 1);
    studentAfter(target, 2000).forEach((share, index) => expect(share).toBeCloseTo(target[index], 2));
    expect(studentAfter([1, 0, 0, 0], 60)[0]).toBeGreaterThan(0.95);
  });

  test('likeness counts shared runs of three words', () => {
    expect(likeness('a b c d', 'a b c d')).toBe(1);
    expect(likeness('a b c d', 'a b c e')).toBeCloseTo(1 / 3, 10);
    expect(likeness(SAMPLES.first, SAMPLES.twin)).toBeCloseTo(9 / 11, 10);
    expect(likeness(SAMPLES.first, SAMPLES.cousin)).toBe(0);
  });

  test('the three scenarios add up', () => {
    expect(whatTheTeacherKnows().outcome.ok).toBe(true);
    expect(Number(whatTheTeacherKnows().facts?.softRefund)).toBeGreaterThan(5 * Number(whatTheTeacherKnows().facts?.labelRefund));
    expect(KEPT).toBe(523);
    expect(aThousandInvented().facts?.kept).toBe(523);
    expect(storage().merged).toBeCloseTo(280, 6);
    expect(storage().beside).toBeCloseTo(15.6, 1);
    expect(mergeOrLoad().outcome.ok).toBe(false);
  });
});
