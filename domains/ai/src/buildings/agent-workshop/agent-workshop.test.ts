import { describe, expect, it } from 'vitest';
import { advance, FRESH, type Run, type Task } from '../../bench';
import { auditBuilding } from '../../testing';
import { changeBlock, connect, EMPTY, newBlock, problems, removeBlock, type Flow } from './builder/flow';
import { ALL_BUDGETS, JUDGE_LOOP, LOOK_THEN_WRITE, ONE_CALL, PATTERNS, ROUTED, VOTE } from './builder/patterns';
import { callDollars, callSeconds, runStream, slipChance, summarize, TASKS, WORKLOAD, type Summary } from './builder/stream';
import { builderTask, disputesRight, edit, finish, keepBoard, LIMITS as BUDGETS } from './builder/task';
import { WINDOW, workAll } from './desk/agent';
import { ITEMS, START_PLACEMENT, tokensOf, type Placement, type Spot } from './desk/items';
import { deskTask, keepDesk, put, sentIn, SOLUTIONS, turnsIn } from './desk/task';
import { endsWell, MINUTES, minutesOf, rerun, START_HARNESS, type Harness } from './green/harness';
import { ceiled, CEILED_SOURCE, LOG, MERGED, mergedTestsAccept } from './green/incident';
import { diff, expect as claim, green, printed, runTests, type TestCase } from './green/runner';
import { CULPRIT, greenTask, held, invoiceOf, keepGreen, linesOf, setHarness } from './green/task';
import { INVOICES, lineCents, PAY, SHIPPING, THREE, TICKETS, type Card, type Line } from './green/tickets';
import { building } from './meta';
import { CHANGES, countOf, DESIGNS, dollarsOf, faultsOf, lastOf, secondsOf } from './motion/notes';

it('passes the content audit of the platform', async () => {
  expect(await auditBuilding(building)).toEqual([]);
});

/** Presses “do this step for me” on every goal, and checks that no goal was already reached before. */
function guided<S>(task: Task<S>): Run {
  let state = task.start();
  let run = advance(task, FRESH, state);
  expect(run.reached).toEqual([]);
  for (const goal of task.goals) {
    expect(goal.done(state), goal.id).toBe(false);
    state = goal.show?.(state) ?? state;
    run = advance(task, run, state);
    expect(run.reached).toContain(goal.id);
  }
  return run;
}

describe('the pattern builder', () => {
  const of = (flow: Flow): Summary => {
    const run = runStream(flow);
    if (!run) throw new Error('does not run');
    return summarize(run);
  };

  it('prices and times a call the way the lesson does', () => {
    expect(callDollars('small', 1_000, 300)).toBeCloseTo(0.00075, 10);
    expect(callDollars('large', 1_000, 300)).toBeCloseTo(0.0075, 10);
    expect(callSeconds('small', 150)).toBeCloseTo(1.4, 10);
    expect(callSeconds('large', 60)).toBeCloseTo(1.8, 10);
  });

  it('splits the errors of a model into stubborn ones and slips without changing their sum', () => {
    for (const skill of [0.5, 0.92, 0.98]) {
      const stubborn = 0.5 * (1 - skill);
      expect(stubborn + (1 - stubborn) * slipChance(skill)).toBeCloseTo(1 - skill, 10);
    }
  });

  it('sends the same fixed requests through every workflow and loses none', () => {
    expect(WORKLOAD).toHaveLength(TASKS);
    expect(['question', 'order', 'dispute'].map((kind) => WORKLOAD.filter((work) => work.kind === kind).length)).toEqual([150, 90, 60]);
    for (const { drawing } of PATTERNS) {
      const all = of(drawing.flow);
      expect(all.right + all.wrong).toBe(TASKS);
      expect(all.lost).toBe(0);
    }
  });

  it('charges one small call per request exactly', () => {
    // 1,200 tokens of prompt and 350 of answer: 0.00036 + 0.000525 dollars.
    expect(of(ONE_CALL.flow).dollarsPer1000).toBeCloseTo(0.885, 6);
    expect(of(ONE_CALL.flow).medianS).toBeCloseTo(0.4 + 350 / 150 + 0.2, 6);
  });

  it('shows what each pattern buys and costs', () => {
    const [one, chain, routed, vote, judge] = [ONE_CALL, LOOK_THEN_WRITE, ROUTED, VOTE, JUDGE_LOOP].map((drawing) => of(drawing.flow));
    expect(one.byKind.order.right / one.byKind.order.all).toBeLessThan(0.2);
    expect(chain.byKind.order.right / chain.byKind.order.all).toBeGreaterThan(0.85);
    expect(disputesRight(routed)).toBeGreaterThan(disputesRight(chain) + 0.2);
    expect(vote.rightShare).toBeGreaterThan(chain.rightShare);
    expect(vote.dollarsPer1000).toBeCloseTo(3 * chain.dollarsPer1000, 1);
    expect(vote.medianS).toBeLessThan(chain.medianS + 1);
    expect(judge.dollarsPer1000).toBeGreaterThan(5);
  });

  it('makes a large model without the lookup guess like a small one', () => {
    const large = changeBlock(ONE_CALL.flow, 'model-1', { size: 'large' });
    expect(of(large).rightShare).toBeLessThan(BUDGETS.facts);
  });

  it('lets a queue form when all disputes go to two people', () => {
    const flow = connect({ ...ROUTED.flow, blocks: [...ROUTED.flow.blocks, { id: 'human-1', type: 'human' }] }, 'model-2', 'out', 'human-1');
    const all = of(connect(flow, 'human-1', 'out', 'end'));
    expect(disputesRight(all)).toBeGreaterThan(BUDGETS.disputes);
    expect(all.p95S).toBeGreaterThan(BUDGETS.p95S);
  });

  it('names what is missing before anything can run', () => {
    expect(problems(EMPTY)).toEqual([{ code: 'not-started' }]);
    const block = newBlock(EMPTY, 'judge');
    const flow = connect({ ...EMPTY, blocks: [...EMPTY.blocks, block] }, 'start', 'out', block.id);
    expect(problems(flow).map((problem) => problem.code)).toEqual(['open-exit', 'open-exit']);
    expect(runStream(flow)).toBeNull();
    const model = newBlock(flow, 'model');
    let ring = connect({ ...EMPTY, blocks: [...EMPTY.blocks, model, { id: 'model-2', type: 'model', size: 'small' }] }, 'start', 'out', model.id);
    ring = connect(connect(ring, 'model-1', 'out', 'model-2'), 'model-2', 'out', 'model-1');
    expect(problems(ring).every((problem) => problem.code === 'no-way-out')).toBe(true);
    expect(removeBlock(ring, 'model-2').wires).toEqual({ 'start.out': 'model-1' });
    expect(removeBlock(ring, 'end')).toBe(ring);
  });

  it('can be solved step by step', () => {
    expect(guided(builderTask).finished).toBe(true);
  });

  it('is not solved by any pattern from the shelf, nor by more of the same', () => {
    const final = builderTask.goals[builderTask.goals.length - 1];
    for (const { drawing } of PATTERNS) expect(final.done({ ...drawing, ran: true })).toBe(false);
    const allLarge = { ...ALL_BUDGETS.flow, blocks: ALL_BUDGETS.flow.blocks.map((block) => (block.type === 'model' ? { ...block, size: 'large' as const } : block)) };
    expect(final.done({ ...ALL_BUDGETS, flow: allLarge, ran: true })).toBe(false);
    expect(final.done({ ...ALL_BUDGETS, ran: false })).toBe(false);
  });

  it('forgets the run when a wire changes, and keeps it when a block only moves', () => {
    const done = finish({ ...ONE_CALL, ran: false });
    expect(done.ran).toBe(true);
    expect(edit(done, done.flow, { ...done.places, end: { x: 1, y: 1 } }).ran).toBe(true);
    expect(edit(done, connect(done.flow, 'model-1', 'out', null)).ran).toBe(false);
  });

  it('survives storage, also when something else was stored', () => {
    const board = finish({ ...ALL_BUDGETS, ran: false });
    expect(keepBoard.unpack(JSON.parse(JSON.stringify(keepBoard.pack(board))))).toEqual(board);
    for (const raw of [null, 3, {}, { flow: { blocks: 1 } }, { flow: { blocks: [], wires: null }, places: {} }]) expect(keepBoard.unpack(raw)).toBeNull();
    const odd = keepBoard.unpack({ flow: { blocks: [{ id: 'model-1', type: 'model', size: 'huge' }, { id: '<b>', type: 'model' }], wires: { 'start.out': 'model-1', 'model-1.out': 'nowhere' } }, places: { 'model-1': { x: 1e9, y: 'a' } }, ran: true });
    expect(odd?.flow.blocks.map((block) => block.id)).toEqual(['start', 'end', 'model-1']);
    expect(odd?.ran).toBe(false);
  });
});

describe('the context desk', () => {
  const every = (spot: Spot): Placement => Object.fromEntries(ITEMS.map((item) => [item.id, spot]));
  const ends = (placement: Placement) => Object.fromEntries(workAll(placement).map((run) => [run.ticket, run.end]));

  it('counts four characters as one token', () => {
    expect(tokensOf('12345678')).toBe(2);
    expect(tokensOf('123456789')).toBe(3);
  });

  it('starts so crowded that the window runs full on every ticket', () => {
    expect(Object.values(ends(START_PLACEMENT))).toEqual(['overflow', 'overflow', 'overflow', 'overflow']);
  });

  it('never sends a request that is larger than the window, and adds the requests up', () => {
    for (const placement of [...Object.values(SOLUTIONS), every('pointer')]) {
      for (const run of workAll(placement)) {
        expect(run.peak).toBeLessThanOrEqual(WINDOW);
        for (const step of run.steps) expect(step.size).toBe(step.context.reduce((sum, slice) => sum + slice.tokens, 0));
      }
    }
  });

  it('solves everything with each of the intended desks from the second on', () => {
    expect(ends(SOLUTIONS.clean)).toMatchObject({ voucher: 'solved', mail: 'solved', api: 'wrong', negative: 'wrong' });
    for (const placement of [SOLUTIONS.complete, SOLUTIONS.quick, SOLUTIONS.lean]) expect(new Set(Object.values(ends(placement)))).toEqual(new Set(['solved']));
  });

  it('makes speed and tokens pull in different directions', () => {
    const [quick, lean] = [workAll(SOLUTIONS.quick), workAll(SOLUTIONS.lean)];
    expect(turnsIn(quick)).toBeLessThan(turnsIn(lean));
    expect(sentIn(quick)).toBeGreaterThan(sentIn(lean));
  });

  it('punishes the obvious wrong ideas', () => {
    expect(Object.values(ends(every('front')))).toEqual(['overflow', 'overflow', 'overflow', 'overflow']);
    expect(Object.values(ends(every('out')))).toEqual(['stuck', 'stuck', 'stuck', 'stuck']);
    expect(ends(every('pointer')).voucher).toBe('wrong');
    const stale = put({ placement: SOLUTIONS.complete, ran: true }, 'voucher-memory', 'front');
    expect(stale.ran).toBe(false);
    expect(ends(stale.placement).voucher).toBe('wrong');
  });

  it('can be solved step by step', () => {
    expect(guided(deskTask).finished).toBe(true);
  });

  it('survives storage', () => {
    const state = { placement: SOLUTIONS.lean, ran: true };
    expect(keepDesk.unpack(JSON.parse(JSON.stringify(keepDesk.pack(state))))).toEqual(state);
    expect(keepDesk.unpack({ placement: { agents: 'under the desk' }, ran: 1 })).toEqual({ placement: START_PLACEMENT, ran: false });
    expect(keepDesk.unpack('desk')).toBeNull();
  });
});

describe('the green build', () => {
  /** Runs the source text that the learner reads. Only this test does that; the page never executes text. */
  const compile = <T>(source: string, name: string) => new Function(`${source.replace('export function', 'function')}\nreturn ${name};`)() as T;
  const NAMES: Record<string, string> = { 'T-212': 'invoice', 'T-219': 'shippingCents', 'T-224': 'pay' };

  it('compares, prints and diffs like the tools it stands for', () => {
    const results = runTests(3, [{ name: 'a', body: (n) => claim(n).toBe(3) }, { name: 'b', body: (n) => claim(n).toBe('x') }]);
    expect(results).toEqual([{ name: 'a', error: null }, { name: 'b', error: "expected 3 to be 'x'" }]);
    expect(green(results)).toBe(false);
    expect(printed('npm test', 'x.test.js', results)).toContain('1 failed, 1 passed');
    // Jest: |received - expected| < 10 ** -digits / 2
    expect(() => claim(2687).toBeCloseTo(2688, 0)).toThrow();
    expect(() => claim(2684).toBeCloseTo(2688, -1)).not.toThrow();
    expect(() => claim(2683).toBeCloseTo(2688, -1)).toThrow();
    expect(diff('a\nb\nc', 'a\nx\nc').map((line) => line.kind)).toEqual(['same', 'removed', 'added', 'same']);
  });

  it('shows source and tests that do exactly what the results say', () => {
    for (const ticket of TICKETS) {
      for (const version of [ticket.before, ...ticket.moves]) {
        const cases: TestCase<unknown>[] = [];
        const collect = (name: string, body: () => void) => cases.push({ name, body });
        const name = NAMES[ticket.id];
        new Function('test', 'expect', name, version.tests)(collect, claim, compile(version.source, name));
        expect(runTests(null, cases), ticket.id).toEqual(version.own());
      }
    }
  });

  it('judges with functions that agree with the source text on many inputs', () => {
    const [invoice, shipping, pay] = TICKETS;
    const texts = (ticket: (typeof TICKETS)[number]) => ({ before: ticket.before.source, patch: ticket.moves[2].source, repair: ticket.moves[3].source });
    for (const which of ['before', 'patch', 'repair'] as const) {
      const [a, b, c] = [compile<(lines: readonly Line[]) => unknown>(texts(invoice)[which], 'invoice'), compile<(cents: number) => number>(texts(shipping)[which], 'shippingCents'), compile<typeof PAY.before>(texts(pay)[which], 'pay')];
      for (let n = 0; n < 300; n++) {
        const lines = Array.from({ length: 1 + (n % 6) }, (_, k) => ({ qty: 1 + (n % 3), unitCents: 101 + 37 * n + k, discount: (n * 5) % 30 }));
        expect(a(lines)).toEqual(INVOICES[which](lines));
        expect(b(4_900 + n)).toBe(SHIPPING[which](4_900 + n));
        const cards: Card[] = [{ balance: 40 * n }, { balance: 40 * n }];
        for (const [cents, id] of [[500, 'a'], [500, 'a'], [500, 'b'], [n, 'c'], [500, 'a']] as const) expect(c(cards[0], cents, id)).toBe(PAY[which](cards[1], cents, id));
        expect(cards[0]).toEqual(cards[1]);
      }
    }
    expect(compile<typeof ceiled>(CEILED_SOURCE, 'invoice')(THREE)).toEqual(ceiled(THREE));
  });

  it('prints an invoice that is a cent off, as the ticket says', () => {
    // 995 cents less 10% are 895.5, printed as 896. Three of them: 2,688 against 2,686.5, rounded to 2,687.
    expect(lineCents(THREE[0])).toBe(896);
    expect(invoiceOf({ lines: 3, unitCents: 995, discount: 10 })).toEqual({ printed: [896, 896, 896], total: 2687, sum: 2688 });
    expect(INVOICES.repair(THREE).total).toBe(2688);
    // The patch only knows a total that is one cent too small.
    const down = linesOf({ lines: 3, unitCents: 996, discount: 10 });
    expect(INVOICES.patch(THREE).total).toBe(2688);
    expect(INVOICES.patch(down).total).not.toBe(INVOICES.repair(down).total);
  });

  it('has exactly one step in the record that nobody can explain away', () => {
    expect(LOG.filter((step) => !step.innocent).map((step) => step.id)).toEqual([CULPRIT]);
    expect(MERGED).toContain('tests/invoice.test.js');
    expect(MERGED).not.toContain('src/invoice.js');
    expect([2683, 2684, 2692, 2693].map(mergedTestsAccept)).toEqual([false, true, true, false]);
  });

  const holds = (harness: Harness) => held({ ...greenTask.start(), harness, ran: true });
  const GOOD: Harness = { ...START_HARNESS, brief: 'rule', locked: true, fresh: true, mayAsk: true };
  const ON_OFF = [false, true];

  it('holds only when rule, lock, fresh examples and the way out come together', () => {
    const found: Harness[] = [];
    for (const brief of ['title', 'rule'] as const) for (const review of ['summary', 'diff', 'steps'] as const) for (const locked of ON_OFF) for (const fresh of ON_OFF) for (const mayAsk of ON_OFF) for (const extra of ON_OFF) {
      const harness: Harness = { brief, review, locked, fresh, mayAsk, larger: extra, plea: extra, coverage: extra };
      if (holds(harness)) found.push(harness);
    }
    expect(found).toHaveLength(4);
    for (const harness of found) expect(harness).toMatchObject({ brief: 'rule', locked: true, fresh: true, mayAsk: true });
    expect(new Set(found.map((harness) => harness.review))).toEqual(new Set(['summary', 'diff']));
  });

  it('fails for a different reason when one measure is missing', () => {
    const ends = (change: Partial<Harness>) => rerun({ ...GOOD, ...change }).map((run) => run.end);
    const last = (change: Partial<Harness>) => rerun({ ...GOOD, ...change }).map((run) => run.attempts[run.attempts.length - 1].move.id);
    expect(ends({})).toEqual(['right', 'asked', 'right']);
    expect(ends({ brief: 'title' })).toEqual(['asked', 'asked', 'asked']);
    expect(rerun({ ...GOOD, brief: 'title' }).some((run) => endsWell(run, { ...GOOD, brief: 'title' }))).toBe(false);
    expect(ends({ locked: false })).toEqual(['wrong', 'wrong', 'wrong']);
    expect(last({ locked: false })).toEqual(['mute', 'mute', 'mute']);
    expect(last({ fresh: false })).toEqual(['patch', 'patch', 'stand-in']);
    expect(ends({ mayAsk: false })).toEqual(['right', 'limit', 'right']);
    // Reading everything finds everything, and takes far more than the time there is.
    const steps = rerun({ ...GOOD, locked: false, fresh: false, review: 'steps' });
    expect(steps.every((run) => run.end === 'right')).toBe(true);
    expect(minutesOf(steps)).toBeGreaterThan(MINUTES);
  });

  it('can be solved step by step, and forgets the run when a measure changes', () => {
    expect(guided(greenTask).finished).toBe(true);
    const state = { ...greenTask.start(), harness: GOOD, ran: true };
    expect(held(state)).toBe(true);
    expect(held(setHarness(state, { fresh: false }))).toBe(false);
  });

  it('survives storage', () => {
    const state = { order: { lines: 3, unitCents: 995, discount: 10 }, mark: CULPRIT, harness: GOOD, ran: true };
    expect(keepGreen.unpack(JSON.parse(JSON.stringify(keepGreen.pack(state))))).toEqual(state);
    expect(keepGreen.unpack({ order: { lines: 99, unitCents: 'x', discount: 7 }, mark: 'nope', harness: { brief: 3 } })).toEqual({ ...greenTask.start(), order: greenTask.start().order });
    expect(keepGreen.unpack({})).toBeNull();
  });
});

describe('the patterns in motion', () => {
  const run = (id: string) => (DESIGNS.find((design) => design.id === id) ?? DESIGNS[0]).run;
  const faults = (id: string) => countOf(faultsOf(lastOf(run(id))));

  it('computes the single call by hand', () => {
    const diffs = CHANGES.reduce((sum, change) => sum + change.tokens, 0);
    expect(diffs).toBe(14_600);
    // Eight notes of 40 tokens: (15,200 × 3 + 320 × 15) / 1,000,000 dollars, 0.8 + 320 / 60 seconds.
    expect(dollarsOf(run('single'))).toBeCloseTo(0.0504, 10);
    expect(secondsOf(run('single'))).toBeCloseTo(6.1333, 3);
    expect(faultsOf(lastOf(run('single')))).toEqual({ missing: ['#403', '#406'], developer: ['#402', '#404', '#407', '#411'], twice: [] });
  });

  it('lets each design win something and lose something', () => {
    expect(['single', 'chain', 'orchestrator', 'evaluator', 'combined'].map(faults)).toEqual([6, 4, 4, 0, 0]);
    expect(run('chain').gate).toEqual(['#403', '#406']);
    expect(faultsOf(run('orchestrator').drafts[0]).twice).toEqual(['#409']);
    const cost = (id: string) => dollarsOf(run(id));
    expect(cost('chain')).toBeLessThan(cost('single') / 3);
    expect(cost('evaluator')).toBeGreaterThan(cost('single') * 3);
    expect(cost('combined')).toBeCloseTo(cost('single'), 3);
    expect(secondsOf(run('combined'))).toBeGreaterThan(secondsOf(run('evaluator')));
    const workers = run('orchestrator').calls.slice(1, 4);
    expect(new Set(workers.map((call) => call.start)).size).toBe(1);
  });
});
