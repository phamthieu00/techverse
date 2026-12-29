import { random } from '../../../bench';
import type { Point } from '../engine/kmeans';

/** Customers of an invented grocery chain: visits per month, and dollars spent per year. */
export interface Shopper {
  visits: number;
  spend: number;
}

/** Four habits, not equally common. Nothing in the table says who has which. */
const HABITS = [
  { people: 55, visits: 4, spend: 1_300 },
  { people: 50, visits: 15, spend: 1_700 },
  { people: 40, visits: 5, spend: 4_300 },
  { people: 35, visits: 16, spend: 4_700 },
];

export const PLANE = { visits: 22, spend: 6_500 };

function drawShoppers(seed: number): Shopper[] {
  const source = random(seed);
  return HABITS.flatMap(({ people, visits, spend }) =>
    Array.from({ length: people }, () => ({
      visits: Math.max(0, Math.round((visits + 1.9 * source.normal()) * 2) / 2),
      spend: Math.max(100, Math.round((spend + 540 * source.normal()) / 10) * 10),
    })),
  );
}

export const SHOPPERS: readonly Shopper[] = drawShoppers(12);

/** What the algorithm sees: the plain numbers, or each column with its mean taken off and divided by its deviation. */
export interface View {
  points: Point[];
  see(shopper: Shopper): Point;
  back(point: Point): Shopper;
}

function viewOf(scaled: boolean): View {
  const spread = (values: number[]) => {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return { mean, deviation: Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length) };
  };
  const plain = { mean: 0, deviation: 1 };
  const visits = scaled ? spread(SHOPPERS.map((shopper) => shopper.visits)) : plain;
  const spend = scaled ? spread(SHOPPERS.map((shopper) => shopper.spend)) : plain;
  const see = (shopper: Shopper): Point => [(shopper.visits - visits.mean) / visits.deviation, (shopper.spend - spend.mean) / spend.deviation];
  return { points: SHOPPERS.map(see), see, back: ([v, s]) => ({ visits: v * visits.deviation + visits.mean, spend: s * spend.deviation + spend.mean }) };
}

export const VIEWS: Record<'plain' | 'scaled', View> = { plain: viewOf(false), scaled: viewOf(true) };
