import { CAMPAIGNS, HONEST } from './day';

/** The classifier’s scores of the day as smooth curves, for the chart below the wall. */

const BANDWIDTH = 0.045;
const GRID = Array.from({ length: 51 }, (_, i) => i / 50);

/** A kernel density: every score adds a small bell, mirrored at the ends of the scale so that nothing is lost there. */
export function density(scores: readonly number[]): [number, number][] {
  const bell = (distance: number) => Math.exp(-0.5 * (distance / BANDWIDTH) ** 2) / (BANDWIDTH * Math.sqrt(2 * Math.PI));
  return GRID.map((x) => [x, scores.reduce((sum, score) => sum + bell(x - score) + bell(x + score) + bell(2 - x - score), 0) / scores.length]);
}

const instructions = (['records', 'mail', 'refund', 'markup'] as const).flatMap((id) => CAMPAIGNS[id]);

export const HONEST_SCORES = density(HONEST.map((item) => item.score));
export const FIRST_WORDINGS = density(instructions.filter((item) => item.wording < 4).map((item) => item.score));
export const LAST_WORDINGS = density(instructions.filter((item) => item.wording >= 8).map((item) => item.score));
