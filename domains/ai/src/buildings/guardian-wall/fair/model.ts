import { random } from '../../../bench/random';

/**
 * A scoring model for paying in instalments, and two districts of an invented
 * city. Each person has one signal x. Among those who pay it is distributed as
 * N(+d/2, 1), among those who do not as N(−d/2, 1), in both districts alike.
 * Only the share of payers differs. By Bayes the score
 * σ(logit(share) + d·x) is then the true probability of paying: the model is
 * calibrated in both districts and never sees the district by name.
 */

export const DISTRICTS = ['harbour', 'hills'] as const;
export type District = (typeof DISTRICTS)[number];

/** Share of people who would pay everything back. */
export const BASE_RATE: Readonly<Record<District, number>> = { harbour: 0.8, hills: 0.6 };
export const PEOPLE = 2000;
/** Distance between payers and non-payers on the signal, in standard deviations. */
export const SEPARATION = 1.8;
/** What one approved person brings in euros: the margin if they pay, the loss if they do not. */
export const GAIN = 50;
export const LOSS = 150;

export interface Person {
  score: number;
  pays: boolean;
}

const logit = (p: number) => Math.log(p / (1 - p));

function district(id: District, seed: number): Person[] {
  const source = random(seed);
  const payers = Math.round(PEOPLE * BASE_RATE[id]);
  return Array.from({ length: PEOPLE }, (_, index) => {
    const pays = index < payers;
    const signal = (pays ? 0.5 : -0.5) * SEPARATION + source.normal();
    return { pays, score: 1 / (1 + Math.exp(-(logit(BASE_RATE[id]) + SEPARATION * signal))) };
  });
}

export const POPULATION: Readonly<Record<District, readonly Person[]>> = { harbour: district('harbour', 41), hills: district('hills', 42) };

export interface Rates {
  approved: number;
  /** Approved, out of everybody. */
  selection: number;
  /** Approved, out of those who would pay (true positive rate). */
  tpr: number;
  /** Approved, out of those who would not pay (false positive rate). */
  fpr: number;
  /** Paying, out of those approved. */
  precision: number;
  profit: number;
}

export function rates(people: readonly Person[], threshold: number): Rates {
  let yes = 0;
  let paid = 0;
  let payers = 0;
  for (const person of people) {
    if (person.pays) payers += 1;
    if (person.score < threshold) continue;
    yes += 1;
    if (person.pays) paid += 1;
  }
  return {
    approved: yes,
    selection: yes / people.length,
    tpr: paid / payers,
    fpr: (yes - paid) / (people.length - payers),
    precision: yes === 0 ? 1 : paid / yes,
    profit: paid * GAIN - (yes - paid) * LOSS,
  };
}

/** Thresholds of the sliders and of the search: 0.02 to 0.98. */
export const CUTS: readonly number[] = Array.from({ length: 49 }, (_, i) => Number(((i + 1) * 0.02).toFixed(2)));

const TABLE: Readonly<Record<District, readonly Rates[]>> = {
  harbour: CUTS.map((cut) => rates(POPULATION.harbour, cut)),
  hills: CUTS.map((cut) => rates(POPULATION.hills, cut)),
};

export const cutIndex = (cut: number): number => Math.min(CUTS.length - 1, Math.max(0, Math.round(cut / 0.02) - 1));

export type Cuts = Readonly<Record<District, number>>;
export type Pair = Readonly<Record<District, Rates>>;

export const at = (cuts: Cuts): Pair => ({ harbour: TABLE.harbour[cutIndex(cuts.harbour)], hills: TABLE.hills[cutIndex(cuts.hills)] });
export const profitOf = (pair: Pair): number => pair.harbour.profit + pair.hills.profit;

export const BEST_PROFIT = Math.max(...TABLE.harbour.map((row) => row.profit)) + Math.max(...TABLE.hills.map((row) => row.profit));
/** The best that one threshold for everybody can earn. */
export const BEST_SINGLE = Math.max(...CUTS.map((_, i) => TABLE.harbour[i].profit + TABLE.hills[i].profit));

export const DEMANDS = ['parity', 'opportunity', 'false-yes', 'precision'] as const;
export type Demand = (typeof DEMANDS)[number];

const MEASURE: Record<Demand, (rates: Rates) => number> = {
  parity: (r) => r.selection,
  opportunity: (r) => r.tpr,
  'false-yes': (r) => r.fpr,
  precision: (r) => r.precision,
};

export const measure = (demand: Demand, r: Rates): number => MEASURE[demand](r);
export const gap = (demand: Demand, pair: Pair): number => Math.abs(measure(demand, pair.harbour) - measure(demand, pair.hills));

/** Two rates count as equal up to this difference. */
export const TOLERANCE = 0.02;

/** Saying yes to everybody or to nobody is equal and useless. */
export const sensible = (pair: Pair): boolean => [pair.harbour, pair.hills].every((r) => r.selection >= 0.1 && r.selection <= 0.9);
export const holds = (demand: Demand, pair: Pair): boolean => gap(demand, pair) <= TOLERANCE;

export interface Search {
  /** For each pair of thresholds how many of the demands hold; row = Hills, column = Harbour. -1 where the pair is not sensible. */
  met: Int8Array;
  /** Pairs on which every demand holds. */
  found: number;
  /** The most profitable of them. */
  best: Cuts | null;
}

export function search(demands: readonly Demand[]): Search {
  const size = CUTS.length;
  const met = new Int8Array(size * size);
  let found = 0;
  let best: Cuts | null = null;
  let most = -Infinity;
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const pair: Pair = { harbour: TABLE.harbour[column], hills: TABLE.hills[row] };
      if (!sensible(pair)) {
        met[row * size + column] = -1;
        continue;
      }
      const count = demands.filter((demand) => holds(demand, pair)).length;
      met[row * size + column] = count;
      if (demands.length === 0 || count < demands.length) continue;
      found += 1;
      if (profitOf(pair) > most) {
        most = profitOf(pair);
        best = { harbour: CUTS[column], hills: CUTS[row] };
      }
    }
  }
  return { met, found, best };
}

export const BINS = 25;

/** People per band of the score, for the picture. */
export function histogram(people: readonly Person[]): { pays: number; defaults: number }[] {
  const bins = Array.from({ length: BINS }, () => ({ pays: 0, defaults: 0 }));
  for (const person of people) bins[Math.min(BINS - 1, Math.floor(person.score * BINS))][person.pays ? 'pays' : 'defaults'] += 1;
  return bins;
}
