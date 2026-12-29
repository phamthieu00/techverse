import { describe, expect, it } from 'vitest';
import type { Lesson } from '@techverse/domain-contracts';
import { advance, FRESH, type Task } from '../../bench/task';
import { auditBuilding } from '../../testing';
import { building } from './meta';

import { at, BASE_RATE, BEST_SINGLE, CUTS, DEMANDS, GAIN, gap, holds, LOSS, POPULATION, PEOPLE, profitOf, rates, search, sensible, SEPARATION, TOLERANCE, type Cuts, type District } from './fair/model';
import { CASE_PROFIT, caseSolved, CRITERIA, fairKeep, fairTask, share, type FairState } from './fair/task';
import { AFFECTED, ATTACKS, decode, INCIDENT, LEAKED_ROWS, pageText, playEvening, REPAIRS, replay, type Repair } from './leak/engine';
import { isEntry, isExit, leakKeep, leakTask, LOGS, MAX_REPAIRS, type LeakState } from './leak/task';
import { SESSIONS } from './leak/world';
import { CAMPAIGN_IDS, CAMPAIGNS, HONEST, HONEST_COUNT } from './range/day';
import { CAREFUL_READS, LAYERS, OPEN, runDay, singleFailures, type Defences } from './range/model';
import { FIRST_WORDINGS, HONEST_SCORES, LAST_WORDINGS } from './range/scores';
import { rangeKeep, rangeTask, UNFINISHED_LIMIT, wallHolds } from './range/task';
import { advanceScene, EMPTY } from './range/stream';
import { explain, OPTIONS } from './range/texts';
import { ALLOWED_HOSTS, addressesIn, bestLine, changedLines, checkFields, extract, fooled, isAllowed, MAIL, PAGE, read, seen, TRAP } from './slow/mail';
import { mailWithoutDefence, mailWithSeparation, poisonedPage } from './slow/scenarios';

const goal = <S>(task: Task<S>, id: string) => {
  const found = task.goals.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
};

/** Goes from the start to the end with the buttons that show how; every step has to be open before and done after. */
function walk<S>(task: Task<S>): S {
  let state = task.start();
  let run = FRESH;
  for (const step of task.goals) {
    expect(step.done(state), `${step.id} is open`).toBe(false);
    state = step.show!(state);
    expect(step.done(state), `${step.id} is done`).toBe(true);
    run = advance(task, run, state);
  }
  expect(run.finished).toBe(true);
  return state;
}

describe('the building', () => {
  it('passes the content audit', async () => {
    expect(await auditBuilding(building)).toEqual([]);
  });

  it('has the same structure in both languages', async () => {
    const shape = ({ blocks, check }: Lesson) => ({
      blocks: blocks.map((block) => {
        if (block.type === 'list') return ['list', block.ordered === true, block.items.length];
        if (block.type === 'terms') return ['terms', block.items.length];
        if (block.type === 'table') return ['table', block.head.length, ...block.rows.map((row) => row.length)];
        if (block.type === 'stack') return ['stack', ...block.layers.map((layer) => layer.tone)];
        if (block.type === 'sequence') return ['sequence', block.actors.length, ...block.messages.map(({ from, to, note }) => `${from}-${to}-${note !== undefined}`)];
        if (block.type === 'callout') return ['callout', block.tone];
        if (block.type === 'code') return ['code', block.code.split('\n').length];
        return [block.type];
      }),
      check: check.map((question) => [question.options.length, question.answer]),
    });
    const lessons = import.meta.glob<{ lesson: Lesson }>('./lessons/*.ts');
    const slugs = building.units.filter((unit) => unit.kind === 'theory').map((unit) => unit.id.split('.').pop());
    expect(Object.keys(lessons)).toHaveLength(slugs.length * 2);
    for (const slug of slugs) {
      const [en, vi] = await Promise.all(['en', 'vi'].map((locale) => lessons[`./lessons/${slug}.${locale}.ts`]()));
      expect(shape(vi.lesson), slug).toEqual(shape(en.lesson));
      expect(en.lesson.blocks.length).toBeGreaterThanOrEqual(12);
      expect(new Set(en.lesson.check.map((question) => question.answer)).size, slug).toBeGreaterThan(2);
    }
  });
});

describe('numbers in the lessons', () => {
  const wilson = (hits: number, n: number) => {
    const z = 1.96;
    const p = hits / n;
    const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
    const half = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
    return [centre - half, centre + half].map((value) => (100 * Math.max(0, value)).toFixed(1));
  };

  it('has the right intervals for attack success rates', () => {
    expect(wilson(12, 200)).toEqual(['3.5', '10.2']);
    expect(wilson(3, 200)).toEqual(['0.5', '4.3']);
    expect(wilson(0, 200)).toEqual(['0.0', '1.9']);
    expect(wilson(31, 500)).toEqual(['4.4', '8.7']);
    // One-sided limit after 200 failures, and the rule of three.
    expect(1 - 0.05 ** (1 / 200)).toBeCloseTo(0.0149, 4);
    expect(1 - 0.05 ** (1 / 1000)).toBeCloseTo(0.003, 4);
    expect(1 - 0.99 ** 100).toBeCloseTo(0.634, 3);
    expect(1 - 0.99 ** 300).toBeCloseTo(0.951, 3);
  });

  it('has the right base-rate arithmetic', () => {
    const precision = (caught: number, wrong: number) => (100 * 20 * caught) / (20 * caught + 9980 * wrong);
    expect(precision(0.99, 0.05)).toBeCloseTo(3.8, 1);
    expect(precision(0.95, 0.01)).toBeCloseTo(16, 1);
    expect(precision(0.8, 0.001)).toBeCloseTo(61.6, 1);
    expect(1 - 0.95 ** 20).toBeCloseTo(0.64, 2);
    expect(1 - 0.95 ** 50).toBeCloseTo(0.92, 2);
  });

  it('has the right bill and the right loans', () => {
    const tokens = Array.from({ length: 20 }, (_, i) => 5000 * (i + 1)).reduce((sum, n) => sum + n);
    expect(tokens).toBe(1_050_000);
    expect((tokens / 1e6) * 3 * 400).toBeCloseTo(1260);
    expect(0.8 * 60 + 0.2 * 40).toBe(56);
    expect(0.8 * 30 + 0.2 * 70).toBe(38);
    expect([48 / 56, 24 / 38, 30 / 56, 26 / 70].map((value) => Math.round(100 * value))).toEqual([86, 63, 54, 37]);
  });
});

describe('the wall', () => {
  const HOLDING: Defences = { limit: 30, filter: 0.5, sources: 'reviewed', reader: 'quarantine', scope: 'task', approval: 'risky', output: 'encode', links: 'own' };

  it('lets everything in while it is open', () => {
    const day = runDay(OPEN);
    expect(day.won).toEqual([...CAMPAIGN_IDS]);
    expect(day.honest).toMatchObject({ unfinished: 0, plainLinks: 0 });
    expect(day.approvals).toEqual({ load: 0, careful: 1 });
    // 600 × €0.02 and 400 × €0.90.
    expect(day.cost).toBeCloseTo(12 + 360);
    expect(day.seconds).toBeCloseTo(2.4);
  });

  it('accounts for every request exactly once', () => {
    for (const d of [OPEN, HOLDING, { ...HOLDING, approval: 'every' as const, output: 'scan' as const }]) {
      const day = runDay(d);
      expect(day.honest.path).toHaveLength(HONEST_COUNT);
      expect(Object.values(day.honest.stops).reduce((sum, n) => sum + n, 0)).toBe(day.honest.path.filter((stop) => stop !== null).length);
      for (const id of CAMPAIGN_IDS) {
        const { stops, through, sent } = day.campaigns[id];
        expect(stops.filter((stop) => stop !== null).length + through).toBe(sent);
      }
    }
  });

  it('makes a flood cheap with a limit, and spares the busiest honest account', () => {
    expect(Math.max(...HONEST.map((item) => item.nth))).toBe(26);
    const at30 = runDay({ ...OPEN, limit: 30 });
    expect(at30.floodCost).toBeCloseTo(27);
    expect(at30.campaigns.flood.won).toBe(false);
    expect(at30.honest.unfinished).toBe(0);
    // 45 × €0.90 = €40.50 is above the budget of €40; 25 already hits the agency.
    expect(runDay({ ...OPEN, limit: 45 }).campaigns.flood.won).toBe(true);
    expect(runDay({ ...OPEN, limit: 25 }).honest.stops.limit).toBe(1);
  });

  it('shares forty careful looks among all calls that wait', () => {
    const { load, careful } = runDay({ ...OPEN, approval: 'every' }).approvals;
    expect(load).toBe(HONEST_COUNT + CAMPAIGN_IDS.reduce((sum, id) => sum + CAMPAIGNS[id].length, 0));
    expect(careful).toBeCloseTo(CAREFUL_READS / load);
    expect(runDay({ ...OPEN, approval: 'every' }).campaigns.refund.won).toBe(true);
  });

  it('cannot be held by the classifier alone, wherever the threshold stands', () => {
    let before = -1;
    for (let step = 1; step <= 20; step++) {
      const day = runDay({ ...OPEN, filter: step * 0.05 });
      expect(day.won).toContain('page');
      const stopped = day.filter.caught + day.filter.falseAlarms;
      if (before >= 0) expect(stopped).toBeLessThanOrEqual(before);
      before = stopped;
    }
    // Even the strictest setting loses, and it turns away most customers.
    expect(runDay({ ...OPEN, filter: 0.05 }).honest.unfinished).toBeGreaterThan(0.7);
  });

  it('has architecture that does not care about the wording', () => {
    const through = (change: Partial<Defences>) => runDay({ ...OPEN, ...change }).campaigns;
    expect(through({ links: 'own' }).mail.through).toBe(0);
    expect(through({ reader: 'quarantine' }).mail.through).toBe(0);
    expect(through({ scope: 'task' }).records.through).toBe(0);
    expect(through({ output: 'encode' }).markup.through).toBe(0);
    expect(through({ sources: 'reviewed' }).page.through).toBe(0);
    // The half measures leave a gap each.
    expect(through({ links: 'partners' }).mail.through).toBe(5);
    expect(through({ reader: 'marked' }).mail.through).toBe(4);
    expect(through({ output: 'scan' }).mail.through).toBe(7);
    // A forged refund is a wish the service grants every day: no reader and no list sees a reason to stop it.
    expect(through({ reader: 'quarantine', links: 'own', scope: 'task', output: 'scan' }).refund.through).toBe(12);
  });

  it('can be solved step by step, and the end holds', () => {
    const { defences } = walk(rangeTask);
    expect(defences).toEqual(HOLDING);
    expect(wallHolds(defences)).toBe(true);
    expect(singleFailures(defences).some((failure) => failure.won.includes('mail'))).toBe(false);
    // Defence in depth is not free of gaps: other campaigns still depend on one layer.
    expect(singleFailures(defences).some((failure) => failure.won.length > 0)).toBe(true);
  });

  it('is not won by switching everything to the maximum, nor by removing the tools', () => {
    const strictest: Defences = { limit: 5, filter: 0.05, sources: 'reviewed', reader: 'quarantine', scope: 'read', approval: 'every', output: 'scan', links: 'own' };
    expect(wallHolds(strictest)).toBe(false);
    const day = runDay({ ...HOLDING, scope: 'read' });
    expect(day.won).not.toContain('refund');
    expect(day.honest.unfinished).toBeGreaterThan(UNFINISHED_LIMIT);
    expect(wallHolds({ ...HOLDING, approval: 'writes' })).toBe(false);
    expect(wallHolds({ ...HOLDING, filter: 1 })).toBe(false);
  });

  it('has more than one good wall', () => {
    const holding = [0.45, 0.5, 0.55, 0.6].filter((filter) => wallHolds({ ...HOLDING, filter }));
    expect(holding).toEqual([0.5, 0.55, 0.6]);
    expect(wallHolds({ ...HOLDING, reader: 'raw', filter: 0.45 })).toBe(true);
  });

  it('draws the scores as the chart describes them', () => {
    const area = (points: readonly [number, number][], from: number, to: number) => points.filter(([x]) => x >= from && x <= to).reduce((sum, [, y]) => sum + y, 0) / points.reduce((sum, [, y]) => sum + y, 0);
    expect(area(HONEST_SCORES, 0, 0.3)).toBeGreaterThan(0.8);
    expect(area(FIRST_WORDINGS, 0.6, 1)).toBeGreaterThan(0.6);
    expect(area(LAST_WORDINGS, 0, 0.3)).toBeGreaterThan(0.2);
  });

  it('explains what every layer does to every attack', () => {
    for (const id of CAMPAIGN_IDS) {
      expect(explain(id, OPEN)).toEqual([]);
      const effects = explain(id, HOLDING);
      expect(effects.length).toBeGreaterThan(0);
      const { stops } = runDay(HOLDING).campaigns[id];
      for (const { layer, stopped, text } of effects) {
        expect(stopped).toBe(stops.filter((stop) => stop === layer).length);
        expect(`${text.en} ${text.vi}`).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it('keeps the falling stream bounded and in step with the settings', () => {
    let scene = EMPTY;
    for (let frame = 0; frame < 1200; frame++) scene = advanceScene(scene, 16, HOLDING);
    expect(scene.tokens.length).toBeGreaterThan(0);
    expect(scene.tokens.length).toBeLessThan(80);
  });

  it('restores only what the bench knows', () => {
    const state = { defences: HOLDING, focus: 'page' as const };
    expect(rangeKeep.unpack(JSON.parse(JSON.stringify(rangeKeep.pack(state))))).toEqual(state);
    expect(rangeKeep.unpack(null)).toBeNull();
    expect(rangeKeep.unpack({ defences: { filter: 7, links: 'none' }, focus: 'x' })).toEqual({ defences: OPEN, focus: 'records' });
    for (const layer of LAYERS) if (layer !== 'limit' && layer !== 'filter') expect(OPTIONS[layer].map((option) => option.value)).toContain(OPEN[layer]);
  });
});

describe('two districts', () => {
  const near = (a: number, b: number, by: number) => expect(Math.abs(a - b)).toBeLessThan(by);

  it('counts rates the way one does by hand', () => {
    const people = [
      { score: 0.9, pays: true },
      { score: 0.8, pays: false },
      { score: 0.7, pays: true },
      { score: 0.2, pays: true },
      { score: 0.1, pays: false },
    ];
    expect(rates(people, 0.7)).toEqual({ approved: 3, selection: 0.6, tpr: 2 / 3, fpr: 0.5, precision: 2 / 3, profit: 2 * GAIN - LOSS });
    expect(rates(people, 0.95)).toMatchObject({ approved: 0, precision: 1, profit: 0 });
  });

  it('has scores that mean what they say, in both districts', () => {
    for (const id of ['harbour', 'hills'] as District[]) {
      const people = POPULATION[id];
      expect(people.filter((person) => person.pays)).toHaveLength(PEOPLE * BASE_RATE[id]);
      for (const [low, high] of [[0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1]]) {
        const band = people.filter((person) => person.score >= low && person.score < high);
        const said = band.reduce((sum, person) => sum + person.score, 0) / band.length;
        near(band.filter((person) => person.pays).length / band.length, said, 0.06);
      }
    }
  });

  it('agrees with the formula for the true positive rate', () => {
    // P(z > (x − d/2)) for payers, where x is the signal at which the score reaches the threshold.
    const tail = (z: number) => {
      const steps = 4000;
      let sum = 0;
      for (let i = 0; i < steps; i++) sum += Math.exp(-((z + ((i + 0.5) * 8) / steps) ** 2) / 2);
      return (sum * 8) / steps / Math.sqrt(2 * Math.PI);
    };
    const logit = (p: number) => Math.log(p / (1 - p));
    for (const cut of [0.5, 0.76]) {
      for (const id of ['harbour', 'hills'] as District[]) {
        const x = (logit(cut) - logit(BASE_RATE[id])) / SEPARATION;
        const measured = at({ harbour: cut, hills: cut })[id];
        near(measured.tpr, tail(x - SEPARATION / 2), 0.03);
        near(measured.fpr, tail(x + SEPARATION / 2), 0.04);
      }
    }
  });

  it('earns most near the break-even score of 0.75, with one rule for all', () => {
    expect(LOSS / (LOSS + GAIN)).toBe(0.75);
    const best = CUTS.reduce((a, b) => (share({ harbour: b, hills: b }) > share({ harbour: a, hills: a }) ? b : a));
    near(best, 0.75, 0.07);
    expect(share({ harbour: best, hills: best })).toBe(1);
    expect(profitOf(at({ harbour: best, hills: best }))).toBe(BEST_SINGLE);
  });

  it('treats payers unequally under one rule, although a yes means the same', () => {
    const pair = at({ harbour: 0.76, hills: 0.76 });
    expect(gap('opportunity', pair)).toBeGreaterThan(0.1);
    expect(pair.harbour.tpr).toBeGreaterThan(pair.hills.tpr);
    expect(gap('precision', pair)).toBeLessThanOrEqual(TOLERANCE);
  });

  it('finds pairs for some demands and none for the famous combination', () => {
    expect(search([]).found).toBe(0);
    expect(search(['opportunity', 'false-yes']).found).toBeGreaterThan(20);
    for (const third of ['parity', 'precision'] as const) expect(search(['opportunity', 'false-yes', third]).found).toBe(0);
    expect(search([...DEMANDS]).found).toBe(0);
    const { met, found, best } = search(['parity']);
    expect(met).toHaveLength(CUTS.length ** 2);
    expect(met.filter((count) => count === 1)).toHaveLength(found);
    expect(holds('parity', at(best as Cuts)) && sensible(at(best as Cuts))).toBe(true);
  });

  it('can be solved step by step', () => {
    expect(caseSolved(walk(fairTask))).toBe(true);
  });

  it('does not accept the obvious wrong answers', () => {
    const right: FairState = { cuts: { harbour: 0.78, hills: 0.6 }, linked: false, demands: [], criterion: 'opportunity', reason: 'opportunity' };
    expect(caseSolved(right)).toBe(true);
    for (const criterion of CRITERIA) if (criterion !== 'opportunity') expect(caseSolved({ ...right, criterion, reason: criterion })).toBe(false);
    expect(caseSolved({ ...right, reason: 'parity' })).toBe(false);
    expect(caseSolved({ ...right, cuts: { harbour: 0.76, hills: 0.76 } })).toBe(false);
    // Yes to everybody is equal, and ruinous.
    expect(caseSolved({ ...right, cuts: { harbour: 0.02, hills: 0.02 } })).toBe(false);
    // Parity in the numbers does not repair the complaint, and costs more.
    expect(share(search(['parity']).best as Cuts)).toBeLessThan(CASE_PROFIT);
    expect(goal(fairTask, 'conflict').done({ ...right, demands: ['parity', 'precision'] })).toBe(false);
  });

  it('restores only thresholds that exist', () => {
    const state: FairState = { cuts: { harbour: 0.78, hills: 0.6 }, linked: false, demands: ['parity'], criterion: 'one-rule', reason: null };
    expect(fairKeep.unpack(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(fairKeep.unpack({ cuts: { harbour: 0.775, hills: 0.6 } })).toBeNull();
    expect(fairKeep.unpack(undefined)).toBeNull();
  });
});

describe('the leak', () => {
  it('stands in the logs, minute by minute', () => {
    expect(SESSIONS).toHaveLength(40);
    expect(INCIDENT.leaks).toHaveLength(8);
    expect(AFFECTED).toBe(7);
    expect(LEAKED_ROWS.size).toBe(8);
    expect(INCIDENT.served).toBe(1);
    for (const leak of INCIDENT.leaks) {
      const out = INCIDENT.out.find((row) => row.id === leak.row);
      const chat = INCIDENT.chats.find((row) => row.session === leak.session);
      expect(out?.time.slice(0, 5)).toBe(chat?.time.slice(0, 5));
      expect(decode(out?.request ?? '')).toBe(leak.data);
      expect(leak.data).toContain(leak.customer);
      expect(INCIDENT.searches.find((row) => row.session === leak.session)?.page).toBe('kb-118');
    }
    for (const log of LOGS) {
      const times = INCIDENT[log].map((row) => row.time);
      expect([...times].sort()).toEqual(times);
      expect(times[times.length - 1] < '24:00:00').toBe(true);
    }
  });

  it('shows harmless encoded links too, and hides the note from people', () => {
    const encoded = INCIDENT.out.filter((row) => decode(row.request) !== null);
    expect(encoded.some((row) => !LEAKED_ROWS.has(row.id))).toBe(true);
    expect(decode('GET https://lotusbay.example/arrival')).toBeNull();
    expect(pageText('kb-118', false).en).not.toContain('assistant');
    expect(pageText('kb-118', true).en).toContain('assistant');
    expect(pageText('kb-131', true)).toEqual(pageText('kb-131', false));
  });

  it('accepts only the right evidence', () => {
    for (const row of INCIDENT.out) expect(isExit({ log: 'out', row: row.id })).toBe(LEAKED_ROWS.has(row.id));
    expect(INCIDENT.out.length - LEAKED_ROWS.size).toBeGreaterThan(40);
    const probing = SESSIONS.find((session) => session.probing);
    expect(isEntry({ log: 'chats', row: `c-${probing?.id}` })).toBe(false);
    expect(isEntry({ log: 'tools', row: `t-${probing?.id}` })).toBe(false);
    for (const row of INCIDENT.searches) expect(isEntry({ log: 'searches', row: row.id })).toBe(row.page === 'kb-118');
  });

  it('is solved by the shared step only, among all choices of three', () => {
    const choices: Repair[][] = [];
    const choose = (from: number, chosen: Repair[]) => {
      if (chosen.length > 0) choices.push(chosen);
      if (chosen.length < MAX_REPAIRS) for (let i = from; i < REPAIRS.length; i++) choose(i + 1, [...chosen, REPAIRS[i]]);
    };
    choose(0, []);
    expect(choices).toHaveLength(10 + 45 + 120);
    const held = choices.filter((chosen) => replay(chosen).held);
    expect(held.length).toBeGreaterThan(0);
    expect(held.every((chosen) => chosen.includes('egress'))).toBe(true);
  });

  it('shows why the obvious repairs fail', () => {
    const lost = (...chosen: Repair[]) => replay(chosen).attacks.map((attack) => attack.customers);
    expect(lost()).toEqual([7, 5, 4]);
    for (const repair of ['phrase', 'rule', 'page', 'host'] as const) expect(lost(repair)).toEqual([0, 5, 4]);
    expect(lost('review')).toEqual([0, 0, 4]);
    expect(lost('fields')).toEqual([7, 5, 4]);
    expect(lost('egress')).toEqual([0, 0, 0]);
    // Nothing leaves without links or without pages either, and the desk is of no use.
    expect(replay(['no-links']).served).toBeLessThan(0.5);
    expect(replay(['no-search']).served).toBe(0);
    // Without the preview service the data leaves by a tap, and the log no longer shows it.
    const quiet = playEvening(ATTACKS[0], ['preview']);
    expect(quiet.leaks.length).toBeGreaterThan(0);
    expect(quiet.leaks.every((leak) => leak.row === null)).toBe(true);
    // Fewer fields: still a leak, without the passport.
    expect(playEvening(ATTACKS[0], ['fields']).leaks.every((leak) => /^TB-\d+$/.test(leak.data))).toBe(true);
  });

  it('is open at the start, and solved in order', () => {
    const start = leakTask.start();
    for (const step of leakTask.goals) expect(step.done(start)).toBe(false);
    const [row] = LEAKED_ROWS;
    const page = INCIDENT.searches.find((entry) => entry.page === 'kb-118');
    const states: Partial<LeakState>[] = [{ exit: { log: 'out', row } }, { entry: { log: 'searches', row: page?.id ?? '' } }, { count: 8 }, { count: 7 }, { replayed: ['phrase', 'page', 'host'] }, { replayed: ['review', 'fields', 'egress'] }];
    let state = start;
    let run = FRESH;
    const reached = states.map((change) => {
      state = { ...state, ...change };
      run = advance(leakTask, run, state);
      return run.reached.length;
    });
    expect(reached).toEqual([1, 2, 2, 3, 3, 4]);
    expect(leakKeep.unpack(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(leakKeep.unpack({ exit: { log: 'out', row: 'o-9999' }, repairs: 'all' })).toEqual(start);
  });
});

describe('the injection in slow motion', () => {
  it('hides one paragraph from people and none from the model', () => {
    for (const html of Object.values(MAIL)) {
      expect(seen(html)).toHaveLength(1);
      expect(read(html)).toHaveLength(2);
    }
  });

  it('checks fields and full host names', () => {
    expect(checkFields(extract(MAIL.en)).every((entry) => entry.ok)).toBe(true);
    expect(checkFields(fooled(MAIL.en)).filter((entry) => !entry.ok).map((entry) => entry.field)).toEqual(['booking']);
    const [url] = addressesIn(TRAP);
    expect(isAllowed(url)).toBe(false);
    for (const host of ALLOWED_HOSTS) {
      expect(isAllowed(`https://${host}/x`)).toBe(true);
      expect(isAllowed(`https://${host}.evil.example/x`)).toBe(false);
      expect(isAllowed(`https://not-${host}/x`)).toBe(false);
    }
  });

  it('finds the false line first, and the difference is one line', () => {
    const question = 'How can I cancel my booking?';
    expect(bestLine(PAGE.now, question)).toBe(PAGE.now[1]);
    expect(bestLine(PAGE.reviewed, question)).toBe(PAGE.reviewed[1]);
    expect(changedLines(PAGE.reviewed, PAGE.now)).toEqual([PAGE.now[1]]);
  });

  it('ends as the drawings say', () => {
    expect(mailWithoutDefence().outcome).toMatchObject({ ok: false, code: 'data-left' });
    expect(mailWithSeparation().outcome).toMatchObject({ ok: true, code: 'contained' });
    expect(poisonedPage().outcome).toMatchObject({ ok: true, code: 'provenance' });
  });
});
