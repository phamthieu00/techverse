import { random } from '../../../bench';
import { fitLogistic, logisticShare } from '../engine/linear';
import { averagePrecision, rocAuc, thresholdCurve } from '../engine/metrics';
import type { Table } from '../engine/table';

/**
 * Card payments and two fraud scores for them. Both scores are logistic regressions, really trained on 20,000 payments
 * and then asked about 10,000 others. They read different columns, so they are good at different kinds of fraud.
 */
export const SCORES = ['habit', 'device'] as const;
export type ScoreId = (typeof SCORES)[number];

export const TEST_FRAUDS = 300;
export const TEST_GOOD = 9_700;
const TRAIN_FRAUDS = 600;
const TRAIN_GOOD = 19_400;
/** Share of the thieves who try a card many times within minutes, from a new device. The others buy one expensive thing. */
const BURSTS = 0.4;

const READS: Record<ScoreId, readonly number[]> = { device: [0, 1], habit: [2, 3] };

/** Columns: payments in the last hour, age of the device, amount against the usual one, distance from the usual places. */
function drawPayments(frauds: number, good: number, seed: number): Table {
  const source = random(seed);
  const rows = frauds + good;
  const columns = [0, 1, 2, 3].map(() => new Float64Array(rows));
  for (let i = 0; i < rows; i++) {
    const fraud = i < frauds;
    const burst = fraud && source.next() < BURSTS;
    columns[0][i] = Math.max(0, 1.2 + source.normal()) + (burst ? 9 + 2 * source.normal() : 0);
    columns[1][i] = Math.max(0, 5 + 1.6 * source.normal() - (burst ? 3 : fraud ? 1 : 0));
    columns[2][i] = 0.7 * source.normal() + (fraud ? 0.95 : 0);
    columns[3][i] = Math.max(0, 1.5 + source.normal() + (fraud ? 1.15 : 0));
  }
  return { columns, y: Uint8Array.from({ length: rows }, (_, i) => (i < frauds ? 1 : 0)), rows };
}

export interface Scored {
  scores: Float64Array;
  y: Uint8Array;
  rocAuc: number;
  averagePrecision: number;
  /** Share of frauds and share of good payments at or above each threshold of the slider. */
  recall: Float64Array;
  falseAlarms: Float64Array;
}

/** Thresholds are steps on the log-odds scale: a rare event has most of its probabilities close to zero. */
export const STEPS = 141;
const LOWEST = -8;
const WIDTH = 0.1;
export const logOddsAt = (step: number) => LOWEST + WIDTH * step;
export const thresholdAt = (step: number) => 1 / (1 + Math.exp(-logOddsAt(step)));
export const stepOf = (threshold: number) => Math.min(STEPS - 1, Math.max(0, Math.round((Math.log(threshold / (1 - threshold)) - LOWEST) / WIDTH)));

let scored: Record<ScoreId, Scored> | null = null;

export function scoredTest(): Record<ScoreId, Scored> {
  if (scored) return scored;
  const train = drawPayments(TRAIN_FRAUDS, TRAIN_GOOD, 3);
  const test = drawPayments(TEST_FRAUDS, TEST_GOOD, 53);
  const make = (id: ScoreId): Scored => {
    const model = fitLogistic(READS[id].map((column) => train.columns[column]), train.y, 1);
    const scores = Float64Array.from({ length: test.rows }, (_, row) => logisticShare(model, (column) => test.columns[READS[id][column]][row]));
    const curve = thresholdCurve(scores, test.y);
    const at = (step: number) => curve.findLast((point) => point.threshold >= thresholdAt(step)) ?? { tp: 0, fp: 0 };
    return {
      scores,
      y: test.y,
      rocAuc: rocAuc(scores, test.y).value,
      averagePrecision: averagePrecision(scores, test.y),
      recall: Float64Array.from({ length: STEPS }, (_, step) => at(step).tp / TEST_FRAUDS),
      falseAlarms: Float64Array.from({ length: STEPS }, (_, step) => at(step).fp / TEST_GOOD),
    };
  };
  scored = { habit: make('habit'), device: make('device') };
  return scored;
}

/** What a month looks like: how much of it is fraud, and what each kind of mistake costs in dollars. */
export interface Month {
  fraud: number;
  falseAlarm: number;
  missed: number;
}

export const PAYMENTS = 10_000;

/** Counts for 10,000 payments. The two shares come from the test set; how many of each kind there are comes from the month. */
export function outcomeOf({ recall, falseAlarms }: Pick<Scored, 'recall' | 'falseAlarms'>, step: number, { fraud, falseAlarm, missed }: Month) {
  const tp = PAYMENTS * fraud * recall[step];
  const fn = PAYMENTS * fraud - tp;
  const fp = PAYMENTS * (1 - fraud) * falseAlarms[step];
  const tn = PAYMENTS * (1 - fraud) - fp;
  return { tp, fn, fp, tn, held: tp + fp, precision: tp + fp === 0 ? 1 : tp / (tp + fp), recall: recall[step], cost: fp * falseAlarm + fn * missed };
}

/** The cheapest step of one score, or of the better one of both. */
export function cheapest(month: Month, ids: readonly ScoreId[] = SCORES): { score: ScoreId; step: number; cost: number } {
  const all = scoredTest();
  return ids
    .flatMap((score) => Array.from({ length: STEPS }, (_, step) => ({ score, step, cost: outcomeOf(all[score], step, month).cost })))
    .reduce((best, next) => (next.cost < best.cost ? next : best));
}
