import { describe, expect, it } from 'vitest';
import type { Lesson } from '@techverse/domain-contracts';
import { validateTrace } from '@techverse/lab-engine';
import { auditBuilding } from '../../testing';
import { num } from '../../text';
import { runDay, TODAY, YESTERDAY, type Config } from './bill/engine';
import { explain } from './bill/feedback';
import { billOf, timesPaid } from './bill/score';
import { billTask, deploy, keepInquiry, pastDays, REFERENCE as REPAIRED } from './bill/task';
import { TROUBLES } from './bill/world';
import { BREAKER_FAILURES, spareFor, type Policy } from './console/engine';
import { scoreOf } from './console/score';
import { FIRST_POLICY, gatewayTask, keepBench, pass, REFERENCE, setIncident, setPolicy, startNight, startPractice, wholeNight } from './console/task';
import { MODELS, NIGHT_LENGTH } from './console/world';
import { bestResult, firstModel, knownFrauds, resultOf, scoresOf, train } from './drift/model';
import { bySource, histogram, shiftOf } from './drift/signals';
import { driftTask, keepWatch, REFERENCE_MONITORS } from './drift/task';
import { balance, begin, carefulRule, decide, liveModel, nextWeek, runThrough, trainingSpan, type Decision, type Monitors, type Watch } from './drift/watch';
import { PATTERN_WEEK, RELEASE_WEEK, weekOf, WEEKS } from './drift/world';
import { lesson as costsEn } from './lessons/what-an-answer-costs.en';
import { lesson as costsVi } from './lessons/what-an-answer-costs.vi';
import { lesson as gatewayEn } from './lessons/the-ai-gateway.en';
import { lesson as gatewayVi } from './lessons/the-ai-gateway.vi';
import { lesson as insideEn } from './lessons/seeing-inside.en';
import { lesson as insideVi } from './lessons/seeing-inside.vi';
import { lesson as tablesEn } from './lessons/mlops-for-tables.en';
import { lesson as tablesVi } from './lessons/mlops-for-tables.vi';
import { backoff, backoffCeiling, bucket, cascade, cosine, costOf, LARGE, percentile, psi, psiParts, SMALL, take } from './math';
import { building } from './meta';
import { createQueue } from './queue';
import { normalRequest, PATIENCE, providerOutage, THRESHOLD, unluckyWait, wrongHit } from './trace/scenarios';

/** Everything a lesson shows, as one text. */
const textOf = (lesson: Lesson) => JSON.stringify(lesson).replace(/\\n/g, '\n');

it('passes the content audit of the platform', async () => {
  expect(await auditBuilding(building)).toEqual([]);
});

describe('the formulas', () => {
  it('count tokens and dollars', () => {
    expect(costOf(LARGE, { input: 6_000, cached: 4_500, output: 800 })).toBeCloseTo(0.0238, 10);
    expect(costOf(LARGE, { input: 10_000, cached: 8_000, output: 500 })).toBeCloseTo(0.0212, 10);
    expect(costOf(SMALL, { input: 6_000, cached: 4_500, output: 800 })).toBeCloseTo(0.00238, 10);
  });

  it('take percentiles by nearest rank', () => {
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3);
    expect(percentile([5, 1, 4, 2, 3], 0.95)).toBe(5);
    expect(percentile([], 0.95)).toBe(0);
  });

  it('fill and empty a token bucket as the lesson does', () => {
    let level = bucket(600_000, 60_000);
    for (const left of [47_000, 34_000, 21_000, 8_000]) {
      const taken = take(level, 13_000, 0);
      expect(taken.ok).toBe(true);
      expect(taken.bucket.level).toBe(left);
      level = taken.bucket;
    }
    const refused = take(level, 13_000, 0);
    expect(refused).toMatchObject({ ok: false, wait: 0.5 });
    expect(take(refused.bucket, 13_000, 0.5)).toMatchObject({ ok: true, bucket: { level: 0 } });
    // The question of the quiz: 30,000 of capacity, 5,000 a second, three times 14,000.
    const second = take(take(bucket(300_000, 30_000), 14_000, 0).bucket, 14_000, 0);
    expect(take(second.bucket, 14_000, 0).wait).toBeCloseTo(2.4, 10);
  });

  it('back off with full jitter', () => {
    expect([0, 1, 2, 3, 4, 5].map(backoffCeiling)).toEqual([0.5, 1, 2, 4, 8, 8]);
    expect(backoff(2, 0)).toBe(0);
    expect([0, 1, 2].reduce((sum, n) => sum + backoff(n, 0.5), 0)).toBe(1.75);
  });

  it('measure a shift', () => {
    const then = [0.2, 0.2, 0.2, 0.2, 0.2];
    expect(psi(then, then)).toBe(0);
    expect(psi(then, [0.15, 0.18, 0.2, 0.22, 0.25])).toBeCloseTo(0.0296, 4);
    expect(psi(then, [0.52, 0.12, 0.12, 0.12, 0.12])).toBeCloseTo(0.4692, 4);
    expect(psiParts(then, [0.52, 0.12, 0.12, 0.12, 0.12]).map((part) => part.toFixed(4))).toEqual(['0.3058', '0.0409', '0.0409', '0.0409', '0.0409']);
    expect(psi([0.5, 0.5], [0.6, 0.4])).toBeCloseTo(0.041, 3);
    expect(Number.isFinite(psi([0, 1], [0.5, 0.5]))).toBe(true);
  });

  it('weigh a cascade', () => {
    const result = cascade({ smallRight: 0.82, largeRightOnHard: 0.8, caught: 0.75, doubted: 0.08, smallCost: 0.00238, checkCost: 0.0005, largeCost: 0.0238 });
    expect(result.escalated).toBeCloseTo(0.2006, 6);
    expect(result.right).toBeCloseTo(0.915, 3);
    expect(result.cost).toBeCloseTo(0.00765, 5);
    // From this damage per unsolved question on, the large model is the cheaper one.
    expect((0.0238 - result.cost) / (0.94 - result.right)).toBeCloseTo(0.64, 2);
    expect(result.cost + (1 - result.right) * 0.5).toBeCloseTo(0.0502, 4);
    expect(0.0238 + 0.06 * 0.5).toBeCloseTo(0.0538, 4);
    expect(0.00238 + 0.18 * 0.5).toBeCloseTo(0.0924, 4);
  });

  it('compare directions', () => {
    expect(cosine([1, 0], [0, 2])).toBe(0);
    expect(cosine([3, 4], [6, 8])).toBeCloseTo(1, 12);
  });

  it('run events in order, ties in the order of arrival', () => {
    const seen: string[] = [];
    const queue = createQueue();
    queue.add(2, () => seen.push('c'));
    queue.add(1, (now) => {
      seen.push('a');
      queue.add(now, () => seen.push('b'));
    });
    queue.add(3, () => seen.push('d'));
    queue.runTo(2);
    expect(seen).toEqual(['a', 'b', 'c']);
    queue.runTo(Infinity);
    expect(seen).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('the numbers in the lessons', () => {
  it('has the same shape in both languages', () => {
    for (const [en, vi] of [[gatewayEn, gatewayVi], [costsEn, costsVi], [insideEn, insideVi], [tablesEn, tablesVi]] as const) {
      expect(vi.blocks.map((block) => block.type)).toEqual(en.blocks.map((block) => block.type));
      expect(vi.check.map((question) => question.answer)).toEqual(en.check.map((question) => question.answer));
      expect(new Set(en.check.map((question) => question.answer)).size).toBeGreaterThan(2);
    }
  });

  it('add up on the monthly bill', () => {
    const one = costOf(LARGE, { input: 6_000, cached: 4_500, output: 800 });
    const answers = [one, costOf(LARGE, { input: 6_000, output: 800 }), (500 * LARGE.output) / 1e6, (250 * LARGE.output) / 1e6, (500 * LARGE.input) / 1e6, (500 * LARGE.cached) / 1e6];
    for (const answer of answers) {
      const month = num(answer * 300_000);
      expect(textOf(costsEn)).toContain(`$${month.en}`);
      // Code blocks keep the English form in both languages.
      expect([`$${month.en}`, `$${month.vi}`].some((form) => textOf(costsVi).includes(form)), month.vi).toBe(true);
    }
    for (const [share, net] of [[0.003, 1_068], [0.01, 228], [0.03, -2_172]]) expect(60_000 * (one - share * 2)).toBeCloseTo(net, 6);
  });

  it('add up in the trace of the refund case', () => {
    const steps = [
      { input: 4_000, output: 180 },
      { input: 5_500, cached: 4_000, output: 220 },
      { input: 7_000, cached: 5_500, output: 240 },
    ].map((usage) => costOf(LARGE, usage));
    expect(steps.map((cost) => cost.toFixed(4))).toEqual(['0.0196', '0.0120', '0.0130']);
    expect(steps.reduce((a, b) => a + b).toFixed(4)).toBe('0.0446');
    expect(1.96 * Math.sqrt((0.9 * 0.1) / 200) * 100).toBeCloseTo(4.2, 1);
    expect(1.96 * Math.sqrt((0.9 * 0.1) / 1_400) * 100).toBeCloseTo(1.6, 1);
  });

  it('price an aborted document', () => {
    const whole = costOf(LARGE, { input: 12_000, output: 1_500 });
    expect(whole).toBeCloseTo(0.078, 10);
    expect(costOf(LARGE, { input: 12_000, output: 1_200 })).toBeCloseTo(0.072, 10);
    expect((27 * whole).toFixed(2)).toBe('2.11');
  });
});

describe('the three traces', () => {
  it('are sound', () => {
    for (const build of [normalRequest, providerOutage, wrongHit]) expect(validateTrace(build())).toEqual([]);
  });

  it('follow from their own numbers', () => {
    // 600 fresh and 1,200 cached tokens in, 260 out, on the small model.
    expect(normalRequest().facts?.cost).toBeCloseTo((600 * 0.4 + 1_200 * 0.04 + 260 * 2) / 1e6, 12);
    expect(unluckyWait()).toBeCloseTo(2 * PATIENCE + 0.3 + 0.71, 10);
    const facts = wrongHit().facts!;
    // The dangerous pair is closer than the harmless one, so no threshold can separate them the right way round.
    expect(facts.shipped).toBeGreaterThan(THRESHOLD);
    expect(facts.reworded).toBeLessThan(THRESHOLD);
    expect(wrongHit().outcome.ok).toBe(false);
  });
});

const night = (change: Partial<Policy>, from: Policy = REFERENCE) => wholeNight(setPolicy(gatewayTask.start(), { ...from, ...change }));
const reached = (change: Partial<Policy>, from?: Policy) => {
  const bench = night(change, from);
  return gatewayTask.goals.filter((goal) => goal.done(bench)).map((goal) => goal.id);
};

describe('the gateway console', () => {
  const all = gatewayTask.goals.map((goal) => goal.id);

  it('starts with nothing reached, and the first policy fails most goals', () => {
    expect(gatewayTask.goals.some((goal) => goal.done(gatewayTask.start()))).toBe(false);
    expect(reached({}, FIRST_POLICY)).toEqual(['right']);
  });

  it('can be solved, by more than one policy', () => {
    expect(reached({})).toEqual(all);
    expect(reached({ retries: 0 })).toEqual(all);
    expect(reached({ timeout: 12, threshold: 0.98 })).toEqual(all);
  });

  it.each<[string, Partial<Policy>, string]>([
    ['the small model for everything', { routes: { chat: 'north-small', document: 'north-small', agent: 'north-small' } }, 'right'],
    ['the large model for everything', { routes: { chat: 'north-large', document: 'north-large', agent: 'north-large' } }, 'cost'],
    ['a cascade for the chat', { routes: { ...REFERENCE.routes, chat: 'cascade' } }, 'speed'],
    ['no cache', { cache: 'off' }, 'cache'],
    ['an exact cache', { cache: 'exact' }, 'cache'],
    ['a generous threshold', { threshold: 0.9 }, 'cache'],
    ['a fallback at the same provider', { fallback: 'sibling' }, 'answered'],
    ['a small fallback', { fallback: 'small' }, 'right'],
    ['no limit', { limit: 0 }, 'cost'],
    ['a tight limit', { limit: 150_000 }, 'answered'],
    ['a patient timeout', { timeout: 60 }, 'answered'],
    ['a nervous timeout', { timeout: 2 }, 'answered'],
    ['many retries without a breaker', { retries: 4, breaker: false }, 'answered'],
  ])('is not solved by %s', (_, change, missing) => {
    expect(reached(change)).not.toContain(missing);
  });

  it('shows how for each goal', () => {
    for (const goal of gatewayTask.goals) expect(goal.done(goal.show!(gatewayTask.start())), goal.id).toBe(true);
  });

  it('counts a night only if one policy held from beginning to end', () => {
    let bench = pass(startNight(setPolicy(gatewayTask.start(), { ...FIRST_POLICY })), 600);
    bench = pass(setPolicy(bench, REFERENCE), NIGHT_LENGTH);
    expect(bench.clock).toBe(NIGHT_LENGTH);
    expect(bench.night).toBeNull();
  });

  it('gives the same night in one step and in many', () => {
    let bench = startNight(setPolicy(gatewayTask.start(), REFERENCE));
    for (let at = 0; at < NIGHT_LENGTH; at += 7.3) bench = pass(bench, 7.3);
    expect(bench.night?.score).toEqual(night({}).night?.score);
  });

  it('keeps its books: every request ends in exactly one way', () => {
    const { sim } = night({});
    expect(sim.calls.every((call) => call.outcome !== undefined)).toBe(true);
    expect(sim.slices.reduce((sum, slice) => sum + slice.cost, 0)).toBeCloseTo(sim.calls.reduce((sum, call) => sum + call.cost, 0), 8);
    expect(sim.wrongHits.every((hit) => hit.similarity >= REFERENCE.threshold && (hit.asked.topic !== hit.stored.topic || hit.asked.detail !== hit.stored.detail))).toBe(true);
  });

  it('feels an outage in practice, and the breaker opens', () => {
    let bench = pass(startPractice(setPolicy(gatewayTask.start(), { ...FIRST_POLICY, timeout: 8, breaker: true })), 120);
    expect(scoreOf(bench.sim).answeredShare).toBeGreaterThan(0.99);
    bench = pass(setIncident(bench, 'outage', true), 60);
    expect(bench.sim.breakers['north-large'].failures).toBeGreaterThanOrEqual(BREAKER_FAILURES);
    expect(scoreOf(bench.sim, 120).answeredShare).toBeLessThan(0.5);
  });

  it('knows its spare models', () => {
    expect(spareFor('north-large', 'none')).toBeNull();
    expect(spareFor('north-large', 'sibling')).toBe('north-small');
    expect(spareFor('north-large', 'twin')).toBe('south-large');
    expect(spareFor('south-large', 'small')).toBe('north-small');
    expect(MODELS['south-large'].provider).toBe('south');
  });

  it('survives a reload and rejects nonsense', () => {
    const again = keepBench.unpack(JSON.parse(JSON.stringify(keepBench.pack(night({})))));
    expect(again?.policy).toEqual(REFERENCE);
    expect(again?.night?.score).toEqual(night({}).night?.score);
    expect(keepBench.unpack({ policy: { ...REFERENCE, retries: 99 } })).toBeNull();
    expect(keepBench.unpack('x')).toBeNull();
  });
});

const watchGoals = (watch: Watch) => driftTask.goals.filter((goal) => goal.done(watch)).map((goal) => goal.id);
const always = (decision: Decision) => () => decision;

describe('the drift watch', () => {
  const all = driftTask.goals.map((goal) => goal.id);
  const intact = () => false;

  it('has orders in which only the meaning changes in week 15', () => {
    const share = (week: number) => weekOf(week).device.reduce((a, b) => a + b, 0) / 4_000;
    expect(Math.abs(share(PATTERN_WEEK) - share(PATTERN_WEEK - 1))).toBeLessThan(0.05);
    const model = firstModel();
    expect(shiftOf(20, 'device', 'training', model, intact)).toBeLessThan(0.02);
    const before = resultOf(9, scoresOf(model, 9, false));
    const after = resultOf(20, scoresOf(model, 20, false));
    expect(before.cost / bestResult(9).cost).toBeLessThan(1.1);
    expect(after.cost / bestResult(20).cost).toBeGreaterThan(1.3);
  });

  it('loses the account age only in orders from the app', () => {
    const model = firstModel();
    const [web, app] = bySource(13, 'age', model, true);
    expect(web.zeros).toBeLessThan(0.01);
    expect(app.zeros).toBeGreaterThan(0.6);
    expect(bySource(13, 'age', model, false)[1].zeros).toBeLessThan(0.01);
  });

  it('computes the PSI from real histograms', () => {
    const model = firstModel();
    const { expected, actual } = histogram(7, 'amount', 'training', model, intact);
    expect(expected.reduce((a, b) => a + b)).toBeCloseTo(1, 10);
    expect(actual.reduce((a, b) => a + b)).toBeCloseTo(1, 10);
    expect(shiftOf(7, 'amount', 'training', model, intact)).toBeCloseTo(psi(expected, actual), 12);
    expect(shiftOf(7, 'amount', 'training', model, intact)).toBeGreaterThan(0.25);
    expect(shiftOf(2, 'amount', 'training', model, intact)).toBeLessThan(0.01);
  });

  it('really trains: the weights come close to the world that made the orders', () => {
    const { weights } = firstModel();
    expect(weights.amount).toBeCloseTo(0.8, 1);
    expect(weights.age).toBeCloseTo(-0.75, 1);
    expect(train(2, 15, 18, 21, intact).weights.device).toBeGreaterThan(2.3);
  });

  it('counts frauds that nobody has reported yet as honest', () => {
    expect(knownFrauds(18, 18, 18)).toBeLessThan(knownFrauds(18, 18, 21) * 0.2);
    expect(trainingSpan(18, 4, false)).toEqual({ from: 15, to: 18 });
    expect(trainingSpan(18, 4, true)).toEqual({ from: 12, to: 15 });
    expect(train(2, 15, 18, 18, intact).weights.device).toBeLessThan(train(2, 15, 18, 21, intact).weights.device);
  });

  it('stops at an alarm until somebody decides', () => {
    let watch = begin(REFERENCE_MONITORS);
    while (!watch.alarm) watch = nextWeek(watch);
    expect(watch.week).toBe(6);
    expect(nextWeek(watch)).toBe(watch);
    watch = decide(watch, { kind: 'carry-on' });
    expect(watch.log).toMatchObject([{ week: 6, needless: true }]);
    expect(nextWeek(watch).week).toBe(7);
  });

  it('starts unsolved and can be solved', () => {
    expect(watchGoals(driftTask.start())).toEqual([]);
    expect(watchGoals(runThrough(REFERENCE_MONITORS, carefulRule))).toEqual(all);
    expect(watchGoals(runThrough({ psi: 0.15, reference: 'lastYear', drop: 7 }, carefulRule))).toEqual(all);
    for (const goal of driftTask.goals) expect(goal.done(goal.show!(driftTask.start())), goal.id).toBe(true);
  });

  it.each<[string, Monitors, (watch: Watch) => Decision, string]>([
    ['looking away', { ...REFERENCE_MONITORS, psi: 0.5, drop: 0 }, always({ kind: 'carry-on' }), 'pipeline'],
    ['very sensitive alarms', { ...REFERENCE_MONITORS, psi: 0.05 }, carefulRule, 'needless'],
    ['alarms that wait too long', { ...REFERENCE_MONITORS, psi: 0.5 }, carefulRule, 'pipeline'],
    ['comparing with last week only', { ...REFERENCE_MONITORS, reference: 'lastWeek' }, carefulRule, 'pipeline'],
    ['watching the inputs only', { ...REFERENCE_MONITORS, drop: 0 }, carefulRule, 'caught'],
    ['training at every alarm', REFERENCE_MONITORS, always({ kind: 'retrain', weeks: 4, complete: true }), 'pipeline'],
    ['repairing at every alarm', REFERENCE_MONITORS, always({ kind: 'repair' }), 'caught'],
    ['training on the newest weeks', REFERENCE_MONITORS, (watch) => (carefulRule(watch).kind === 'retrain' ? { kind: 'retrain', weeks: 3, complete: false } : carefulRule(watch)), 'caught'],
    ['training on everything', REFERENCE_MONITORS, (watch) => (carefulRule(watch).kind === 'retrain' ? { kind: 'retrain', weeks: 12, complete: true } : carefulRule(watch)), 'total'],
  ])('is not solved by %s', (_, monitors, rule, missing) => {
    expect(watchGoals(runThrough(monitors, rule))).not.toContain(missing);
  });

  it('adds up fraud, reviews and work', () => {
    const watch = runThrough(REFERENCE_MONITORS, carefulRule);
    expect(watch.work).toBe(3 * 400 + 1_500 + 1_000);
    expect(balance(watch).total).toBeCloseTo(watch.rows.reduce((sum, row) => sum + row.result.missed + row.result.reviews * 5, 0) + watch.work, 6);
    expect(balance(watch).brokenWeeks).toBe(2);
    expect(watch.repairedFrom).toBe(RELEASE_WEEK + 2);
  });

  it('goes back to the model before', () => {
    let watch = decide(nextWeek(begin({ ...REFERENCE_MONITORS, psi: 0.5 })), { kind: 'retrain', weeks: 2, complete: false });
    expect(liveModel(watch).id).toBe(2);
    watch = decide(watch, { kind: 'rollback' });
    expect(liveModel(watch).id).toBe(1);
  });

  it('survives a reload and rejects nonsense', () => {
    const watch = runThrough(REFERENCE_MONITORS, carefulRule);
    const again = keepWatch.unpack(JSON.parse(JSON.stringify(keepWatch.pack(watch))));
    expect(again && balance(again)).toEqual(balance(watch));
    expect(again?.week).toBe(WEEKS);
    let waiting = begin(REFERENCE_MONITORS);
    while (!waiting.alarm) waiting = nextWeek(waiting);
    const back = keepWatch.unpack(JSON.parse(JSON.stringify(keepWatch.pack(waiting))));
    expect(back).toMatchObject({ week: 6, alarm: waiting.alarm, work: waiting.work });
    expect(keepWatch.unpack({ monitors: REFERENCE_MONITORS, week: 99, alarm: null, log: [] })).toBeNull();
    expect(keepWatch.unpack({ monitors: REFERENCE_MONITORS, week: 3, alarm: null, log: [{ week: 2, rings: [], decision: { kind: 'explode' } }] })).toBeNull();
  });
});

const tomorrow = (change: Partial<Config>, from: Config = REPAIRED) => deploy({ config: { ...from, ...change }, day: null, deployments: 0 });
const kept = (change: Partial<Config>, from?: Config) => {
  const inquiry = tomorrow(change, from);
  return billTask.goals.filter((goal) => goal.done(inquiry)).map((goal) => goal.id);
};

describe('the runaway bill', () => {
  const all = billTask.goals.map((goal) => goal.id);
  const { yesterday, today } = pastDays();

  it('rises more than tenfold with the same work', () => {
    expect(billOf(yesterday).cost).toBeCloseTo(63, 0);
    expect(billOf(today).cost / billOf(yesterday).cost).toBeGreaterThan(10);
    expect(Math.abs(today.jobs.length / yesterday.jobs.length - 1)).toBeLessThan(0.02);
    expect(billOf(yesterday).worst.paid).toBe(1);
  });

  it('has a cause that the traces show: 3 × 3 × 3 paid answers', () => {
    const { worst } = billOf(today);
    expect(worst.paid).toBe(27);
    const calls = worst.job!.calls.filter((call) => call.status === 'given-up');
    expect(calls.every((call) => Math.abs(call.end - call.at - 8) < 1e-9 && call.finished > call.end)).toBe(true);
    expect(timesPaid(worst.job!)).toBe(new Set(calls.map((call) => `${call.delivery}.${call.sdk}.${call.gate}`)).size);
  });

  it('hides a second cause: the chat never came back from the spare provider', () => {
    const [stay] = today.away.chat;
    expect(stay.from).toBeGreaterThan(TROUBLES.today[0].from);
    expect(stay.to).toBe(24 * 3_600);
    expect(billOf(today).costOf.chat / billOf(yesterday).costOf.chat).toBeGreaterThan(5);
  });

  it('starts unsolved and can be solved in several ways', () => {
    expect(billTask.goals.some((goal) => goal.done(billTask.start()))).toBe(false);
    expect(kept({})).toEqual(all);
    expect(kept({ contractTimeout: 90 })).toEqual(all);
    expect(kept({ timeout: 20 })).toEqual(all);
    expect(kept({ sdkRetries: 1, deliveries: 2 })).toEqual(all);
    expect(explain(tomorrow({}).day!)).toEqual([]);
  });

  it.each<[string, Partial<Config>, string]>([
    ['changing nothing', {}, 'cost'],
    ['a cap of $150', { cap: 150 }, 'done'],
    ['the small model for contracts', { contractModel: 'small' }, 'right'],
    ['no retries anywhere', { gatewayRetries: 0, sdkRetries: 0, deliveries: 1 }, 'done'],
    ['fewer agent steps', { maxSteps: 4 }, 'cost'],
    ['the old timeout for everybody', { timeout: 45 }, 'wait'],
    ['the timeout of the contracts alone', { contractTimeout: 45 }, 'layers'],
    ['the way back alone', { back: 'probe' }, 'cost'],
    ['timeout and way back, with all layers', { contractTimeout: 45, back: 'probe' }, 'layers'],
  ])('is not solved by %s', (_, change, missing) => {
    expect(kept(change, TODAY)).not.toContain(missing);
    expect(explain(tomorrow(change, TODAY).day!).length).toBeGreaterThan(0);
  });

  it.each<[string, Partial<Config>, string]>([
    ['the small model', { contractModel: 'small' }, 'right'],
    ['a return by hand', { back: 'by-hand' }, 'cost'],
    ['a single delivery', { deliveries: 1 }, 'done'],
    ['three attempts at the gateway', { gatewayRetries: 2 }, 'layers'],
    ['a lower step limit', { maxSteps: 8 }, 'done'],
  ])('falls again with one thing undone: %s', (_, change, missing) => {
    expect(kept(change)).not.toContain(missing);
  });

  it('explains exactly the goals that were missed', () => {
    for (const change of [{}, { cap: 150 }, { contractModel: 'small' }, { timeout: 45 }, { maxSteps: 4 }] as Partial<Config>[]) {
      expect(explain(tomorrow(change, TODAY).day!)).toHaveLength(all.length - kept(change, TODAY).length);
    }
  });

  it('bills only what a provider has finished', () => {
    for (const job of today.jobs) for (const call of job.calls) expect(call.cost > 0).toBe(call.status === 'ok' || call.status === 'given-up');
    expect(runDay('yesterday', YESTERDAY).jobs).toEqual(yesterday.jobs);
  });

  it('survives a reload and rejects nonsense', () => {
    const inquiry = tomorrow({});
    const again = keepInquiry.unpack(JSON.parse(JSON.stringify(keepInquiry.pack(inquiry))));
    expect(again?.config).toEqual(REPAIRED);
    expect(billOf(again!.day!).cost).toBe(billOf(inquiry.day!).cost);
    expect(keepInquiry.unpack({ config: { ...REPAIRED, timeout: 7 } })).toBeNull();
    expect(keepInquiry.unpack(null)).toBeNull();
  });
});
