import { L, type LocalizedText } from '@techverse/i18n';
import { random } from '../../../bench';

/** The shop and its orders, week by week. What happens here does not depend on the model or on the learner. */

export const WEEKS = 26;
export const ORDERS = 4_000;
/** The model is first trained on the weeks before the story begins: -11 to 0. */
export const TRAINING_WEEKS = 12;
/** So many weeks after an order, every fraud has been reported. */
export const LABEL_DELAY = 3;

export type FeatureId = 'amount' | 'age' | 'distance' | 'device';
export const FEATURES: readonly FeatureId[] = ['amount', 'age', 'distance', 'device'];
export const FEATURE_NAME: Record<FeatureId, LocalizedText> = {
  amount: L('Order amount', 'Giá trị đơn hàng'),
  age: L('Account age', 'Tuổi tài khoản'),
  distance: L('Billing to delivery', 'Từ thanh toán tới giao hàng'),
  device: L('New device', 'Thiết bị mới'),
};
export const FEATURE_UNIT: Record<FeatureId, LocalizedText> = {
  amount: L('$', '$'),
  age: L('days', 'ngày'),
  distance: L('km', 'km'),
  device: L('0 = known, 1 = new', '0 = đã biết, 1 = mới'),
};

/** One week of orders. Columns, because every question here goes through one column at a time. */
export interface Week {
  amount: Float64Array;
  age: Float64Array;
  distance: Float64Array;
  device: Float64Array;
  /** The order came from the app and not from the web shop. */
  app: Uint8Array;
  /** The new app version sends no account age, and the pipeline fills in 0. */
  lost: Uint8Array;
  fraud: Uint8Array;
  /** Weeks until the fraud is reported. */
  delay: Uint8Array;
  /** The true chance of fraud, which nobody in the shop knows. */
  odds: Float64Array;
}

export const SALE = { from: 6, to: 8 };
/** The sale follows the lunar calendar, so last year it was two weeks later. */
export const SALE_LAST_YEAR = { from: 8, to: 10 };
export const VOUCHER_WEEK = 3;
export const NEW_REGION_WEEK = 4;
export const RELEASE_WEEK = 11;
export const PATTERN_WEEK = 15;
export const APP_SHARE = 0.6;

/** Share of app orders that come from the new app version. */
function rollout(week: number): number {
  return week < RELEASE_WEEK ? 0 : ([0.17, 0.42][week - RELEASE_WEEK] ?? 0.75);
}

const within = (week: number, { from, to }: { from: number; to: number }) => week >= from && week <= to;

interface Weights {
  base: number;
  amount: number;
  age: number;
  distance: number;
  device: number;
}
/** Who commits fraud: first young accounts with large orders, later old accounts that were taken over from a new device. */
const OLD_PATTERN: Weights = { base: -4.35, amount: 0.8, age: -0.75, distance: 0.45, device: 1 };
const NEW_PATTERN: Weights = { base: -4.2, amount: 0.55, age: 0.15, distance: 0.45, device: 2.9 };

/** The numbers a model works with: logarithms, centred on a typical order. */
export function coded(feature: FeatureId, value: number): number {
  switch (feature) {
    case 'amount':
      return Math.log(value / 60);
    case 'age':
      return Math.log((value + 1) / 300);
    case 'distance':
      return Math.log((value + 1) / 30);
    case 'device':
      return value;
  }
}

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

function make(week: number, lastYear: boolean): Week {
  const source = random((lastYear ? 40_000 : 10_000) + week);
  const sale = within(week, lastYear ? SALE_LAST_YEAR : SALE);
  const shift = {
    amount: (sale ? 0.45 : 0) - (!lastYear && week === VOUCHER_WEEK ? 0.21 : 0) - (lastYear ? 0.05 : 0),
    distance: !lastYear && week >= NEW_REGION_WEEK ? 0.3 : 0,
    device: !lastYear && week >= PATTERN_WEEK ? 0.15 : 0.12,
  };
  const pattern = !lastYear && week >= PATTERN_WEEK ? NEW_PATTERN : OLD_PATTERN;
  const share = lastYear ? 0 : rollout(week);
  const column = () => new Float64Array(ORDERS);
  const flags = () => new Uint8Array(ORDERS);
  const data: Week = { amount: column(), age: column(), distance: column(), device: column(), app: flags(), lost: flags(), fraud: flags(), delay: flags(), odds: column() };
  for (let i = 0; i < ORDERS; i++) {
    const amount = 60 * Math.exp(0.8 * source.normal() + shift.amount);
    const age = Math.floor(300 * Math.exp(1.1 * source.normal()));
    const distance = 30 * Math.exp(1.05 * source.normal() + shift.distance);
    const device = source.next() < shift.device ? 1 : 0;
    const app = source.next() < APP_SHARE ? 1 : 0;
    const odds = sigmoid(pattern.base + pattern.amount * coded('amount', amount) + pattern.age * coded('age', age) + pattern.distance * coded('distance', distance) + pattern.device * device);
    data.amount[i] = amount;
    data.age[i] = age;
    data.distance[i] = distance;
    data.device[i] = device;
    data.app[i] = app;
    data.lost[i] = app === 1 && source.next() < share ? 1 : 0;
    data.odds[i] = odds;
    data.fraud[i] = source.next() < odds ? 1 : 0;
    const wait = source.next();
    data.delay[i] = wait < 0.05 ? 0 : wait < 0.3 ? 1 : wait < 0.65 ? 2 : LABEL_DELAY;
  }
  return data;
}

const made = new Map<string, Week>();

/** Weeks up to 0 lie before the story. The data is the same every time, so each week is made once. */
export function weekOf(week: number, lastYear = false): Week {
  const key = `${week}${lastYear ? 'y' : ''}`;
  const known = made.get(key) ?? make(week, lastYear);
  made.set(key, known);
  return known;
}
