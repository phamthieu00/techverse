import { random, type Random } from '../../../bench/random';

/**
 * Four versions of a page, visitors who arrive one after the other, and strategies that decide who sees what.
 * Every strategy plays in the same 40 copies of the world with the same luck, so that differences come from the strategy.
 */

export const ARMS = 4;
export const WORLDS = 40;

export type Strategy = 'split' | 'greedy' | 'ucb' | 'thompson';
export const STRATEGIES: readonly Strategy[] = ['split', 'greedy', 'ucb', 'thompson'];

export type WorldId = 'steady' | 'drift';
export interface Market {
  visitors: number;
  /** Chance of a click for each version, from a visitor on. */
  periods: readonly { from: number; rates: readonly number[] }[];
}

export const MARKETS: Record<WorldId, Market> = {
  steady: { visitors: 3000, periods: [{ from: 0, rates: [0.1, 0.14, 0.2, 0.12] }] },
  drift: { visitors: 4000, periods: [{ from: 0, rates: [0.1, 0.14, 0.2, 0.12] }, { from: 2000, rates: [0.1, 0.14, 0.06, 0.18] }] },
};

export function ratesAt(market: Market, visitor: number): readonly number[] {
  return market.periods.reduce((found, period) => (visitor >= period.from ? period.rates : found), market.periods[0].rates);
}

export interface Knobs {
  /** Even split: visitors in the test. After that the version that was best in the test gets everybody. */
  testSize: number;
  epsilon: number;
  /** Width of the bonus for little-known versions in UCB. */
  bonus: number;
  /** How many of the latest visitors count, roughly. `null` remembers everything. */
  memory: number | null;
  /** Share of the visitors that every version gets in any case, 0..0.25. */
  floor: number;
}

/** What one strategy knows in every world: views and clicks per version, faded if there is a memory limit. */
export interface Ledger {
  views: Float64Array;
  clicks: Float64Array;
  /** Without fading, for the report at the end. */
  allViews: Float64Array;
  allClicks: Float64Array;
}

export interface Race {
  visitor: number;
  ledgers: Record<Strategy, Ledger>;
  /** Clicks lost against always showing the best version, average over the worlds. */
  regret: Record<Strategy, number>;
  /** One point of the curve for every so many visitors. */
  curve: readonly (readonly [number, Record<Strategy, number>])[];
  /** Share of the latest visitors who saw each version, average over the worlds. */
  share: Record<Strategy, readonly number[]>;
}

const perStrategy = <T,>(make: (strategy: Strategy) => T): Record<Strategy, T> => ({ split: make('split'), greedy: make('greedy'), ucb: make('ucb'), thompson: make('thompson') });

export function startRace(): Race {
  const size = WORLDS * ARMS;
  return {
    visitor: 0,
    ledgers: perStrategy(() => ({ views: new Float64Array(size), clicks: new Float64Array(size), allViews: new Float64Array(size), allClicks: new Float64Array(size) })),
    regret: perStrategy(() => 0),
    curve: [[0, perStrategy(() => 0)]],
    share: perStrategy(() => [0.25, 0.25, 0.25, 0.25]),
  };
}

/** A draw from Gamma(shape, 1) for shape ≥ 1, by the method of Marsaglia and Tsang. */
export function gamma(shape: number, dice: Random): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = dice.normal();
    const v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(1 - dice.next()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

/** A draw from Beta(a, b): a guess at a rate that fits a − 1 successes and b − 1 failures. */
export function beta(a: number, b: number, dice: Random): number {
  const x = gamma(a, dice);
  return x / (x + gamma(b, dice));
}

function highest(score: (arm: number) => number, dice: Random): number {
  let best = 0;
  let top = -Infinity;
  let ties = 0;
  for (let arm = 0; arm < ARMS; arm++) {
    const value = score(arm);
    if (value > top) {
      top = value;
      best = arm;
      ties = 1;
    } else if (value === top && dice.int(++ties) === 0) best = arm;
  }
  return best;
}

/** Mean plus a bonus that grows with the logarithm of all views and shrinks with the views of the version. */
export function upperBound(clicks: number, views: number, total: number, bonus: number): number {
  return views === 0 ? Infinity : clicks / views + bonus * Math.sqrt(Math.log(Math.max(1, total)) / views);
}

/** `views` and `clicks` belong to one world: four numbers each. */
export function choose(strategy: Strategy, knobs: Knobs, views: ArrayLike<number>, clicks: ArrayLike<number>, visitor: number, dice: Random): number {
  const rate = (arm: number) => (views[arm] === 0 ? 1 : clicks[arm] / views[arm]);
  if (strategy === 'split') return visitor < knobs.testSize ? visitor % ARMS : highest(rate, dice);
  if (dice.next() < knobs.floor * ARMS) return dice.int(ARMS);
  if (strategy === 'greedy') return dice.next() < knobs.epsilon ? dice.int(ARMS) : highest(rate, dice);
  if (strategy === 'ucb') {
    const total = views[0] + views[1] + views[2] + views[3];
    return highest((arm) => upperBound(clicks[arm], views[arm], total, knobs.bonus), dice);
  }
  return highest((arm) => beta(1 + clicks[arm], 1 + views[arm] - clicks[arm], dice), dice);
}

const GOLDEN = 0x9e3779b9;
/** Visitors between two points of the curve, and the window for the shares. */
export const EVERY = 50;

/** Serves the next visitors with every strategy. Pure, and independent of how the visitors are cut into frames. */
export function serve(world: WorldId, knobs: Knobs, before: Race, visitors: number, seed = 1): Race {
  const market = MARKETS[world];
  const end = Math.min(market.visitors, before.visitor + visitors);
  if (end === before.visitor) return before;
  const ledgers = perStrategy((strategy) => {
    const { views, clicks, allViews, allClicks } = before.ledgers[strategy];
    return { views: views.slice(), clicks: clicks.slice(), allViews: allViews.slice(), allClicks: allClicks.slice() };
  });
  const regret = { ...before.regret };
  const curve = [...before.curve];
  const share = perStrategy((strategy) => [...before.share[strategy]]);
  const keep = knobs.memory === null ? 1 : 1 - 1 / knobs.memory;
  for (let visitor = before.visitor; visitor < end; visitor++) {
    const rates = ratesAt(market, visitor);
    const best = Math.max(...rates);
    const mood = random(seed + visitor * GOLDEN);
    const moods = Array.from({ length: WORLDS }, () => mood.next());
    STRATEGIES.forEach((strategy, index) => {
      const dice = random(seed * 31 + 7919 * (index + 1) + visitor * GOLDEN);
      const book = ledgers[strategy];
      const fade = strategy === 'split' ? 1 : keep;
      for (let copy = 0; copy < WORLDS; copy++) {
        const at = copy * ARMS;
        const arm = choose(strategy, knobs, book.views.subarray(at, at + ARMS), book.clicks.subarray(at, at + ARMS), visitor, dice);
        const click = moods[copy] < rates[arm] ? 1 : 0;
        if (fade < 1) {
          for (let i = at; i < at + ARMS; i++) {
            book.views[i] *= fade;
            book.clicks[i] *= fade;
          }
        }
        // The even split decides by its test alone.
        if (strategy !== 'split' || visitor < knobs.testSize) {
          book.views[at + arm]++;
          book.clicks[at + arm] += click;
        }
        book.allViews[at + arm]++;
        book.allClicks[at + arm] += click;
        regret[strategy] += (best - rates[arm]) / WORLDS;
        const window = share[strategy];
        for (let i = 0; i < ARMS; i++) window[i] += ((i === arm ? 1 : 0) - window[i]) / (WORLDS * EVERY);
      }
    });
    if ((visitor + 1) % EVERY === 0 || visitor + 1 === market.visitors) curve.push([visitor + 1, { ...regret }]);
  }
  return { visitor: end, ledgers, regret, curve, share };
}

/** Half the width of the 95% interval of the measured rate of a version, in a typical world. */
export function uncertainty(race: Race, strategy: Strategy, arm: number): number {
  const { allViews, allClicks } = race.ledgers[strategy];
  const widths = Array.from({ length: WORLDS }, (_, copy) => {
    const views = allViews[copy * ARMS + arm];
    if (views === 0) return 0.5;
    // Two clicks and two misses are added, so that a version without clicks does not look certain.
    const rate = (allClicks[copy * ARMS + arm] + 2) / (views + 4);
    return 1.96 * Math.sqrt((rate * (1 - rate)) / (views + 4));
  }).sort((a, b) => a - b);
  return widths[WORLDS / 2];
}
