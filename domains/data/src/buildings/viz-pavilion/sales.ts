import { dayNumber, dayString } from '../bigquery-observatory/bigquery';
import { countDistinct, groupBy, sum, type Row } from '../sql-academy/engine';

/**
 * Daily revenue of three branches from Monday 1 June to Tuesday 11 August
 * 2026, as the weekly sales review sees it on Wednesday 12 August. Every chart
 * in this building is drawn from these rows (or from the small tables at the
 * bottom), so an honest and a misleading picture always share their data.
 *
 * Simplification: a week has a level and each weekday a fixed share of it.
 * Real sales are noisier, and one week's change would need more caution.
 */

export type Branch = 'Hà Nội' | 'Đà Nẵng' | 'TP.HCM';
export const BRANCHES: Branch[] = ['Hà Nội', 'Đà Nẵng', 'TP.HCM'];
/** One letter per branch for text charts. S is for Sài Gòn. */
export const LETTER: Record<Branch, string> = { 'Hà Nội': 'H', 'Đà Nẵng': 'D', 'TP.HCM': 'S' };

const FIRST_DAY = dayNumber('2026-06-01');
const LAST_DAY = dayNumber('2026-08-11');
const FIRST_WEEK = 23;
/** ISO week 33 has two of its seven days. */
export const CURRENT_WEEK = 'W33';

/** Million VND per ISO week, W23 to W33, as if every week were complete. */
const WEEKLY: Record<Branch, number[]> = {
  'Hà Nội': [88, 89, 90, 92, 93, 94, 95, 95, 96, 97, 98],
  'Đà Nẵng': [30, 31, 31, 32, 33, 34, 36, 38, 40, 44, 46],
  'TP.HCM': [84, 86, 88, 90, 93, 95, 94, 91, 88, 81, 76],
};
/** Monday to Sunday, percent of the week. */
const WEEKDAY_SHARE = [12, 12, 13, 14, 16, 18, 15];

const weekLabel = (day: number) => `W${FIRST_WEEK + Math.floor((day - FIRST_DAY) / 7)}`;
const monthLabel = (day: number) => dayString(day).slice(0, 7);

/** One row per branch and day. `revenue` is in units of 10,000 VND, so that sums stay exact. */
const DAILY: Row[] = Array.from({ length: LAST_DAY - FIRST_DAY + 1 }, (_, offset) => FIRST_DAY + offset).flatMap((day) =>
  BRANCHES.map((branch) => ({
    day: dayString(day),
    week: weekLabel(day),
    month: monthLabel(day),
    branch,
    revenue: WEEKLY[branch][Math.floor((day - FIRST_DAY) / 7)] * WEEKDAY_SHARE[(day - FIRST_DAY) % 7],
  })),
);

export type Bucketing = 'month' | 'week' | 'complete-weeks' | 'cumulative';

export interface Bucket {
  label: string;
  /** Days with data in the bucket. */
  days: number;
  /** Million VND. */
  values: Record<Branch, number>;
  total: number;
}

function bucketsOf(rows: Row[], key: string): Bucket[] {
  const days = groupBy(rows, [key], { days: countDistinct('day') });
  const revenue = groupBy(rows, [key, 'branch'], { revenue: sum('revenue') });
  return days.map((bucket) => {
    const value = (branch: Branch) => Number(revenue.find((row) => row[key] === bucket[key] && row.branch === branch)?.revenue ?? 0) / 100;
    const values = { 'Hà Nội': value('Hà Nội'), 'Đà Nẵng': value('Đà Nẵng'), 'TP.HCM': value('TP.HCM') };
    return { label: String(bucket[key]), days: Number(bucket.days), values, total: totalOf(values) };
  });
}

const totalOf = (values: Record<Branch, number>) => Math.round(BRANCHES.reduce((soFar, branch) => soFar + values[branch], 0) * 100) / 100;

/** The revenue series a chart gets, for one way of cutting time. */
export function series(bucketing: Bucketing): Bucket[] {
  if (bucketing === 'month') return bucketsOf(DAILY, 'month');
  const weeks = bucketsOf(DAILY, 'week');
  if (bucketing === 'week') return weeks;
  const complete = weeks.filter((bucket) => bucket.days === 7);
  if (bucketing === 'complete-weeks') return complete;
  const running: Record<Branch, number> = { 'Hà Nội': 0, 'Đà Nẵng': 0, 'TP.HCM': 0 };
  return complete.map((bucket, index) => {
    for (const branch of BRANCHES) running[branch] += bucket.values[branch];
    return { label: bucket.label, days: 7 * (index + 1), values: { ...running }, total: totalOf(running) };
  });
}

/** Revenue between two dates, both included. */
export function between(from: string, to: string): Bucket {
  const rows = DAILY.filter((row) => String(row.day) >= from && String(row.day) <= to).map((row) => ({ ...row, span: `${from}..${to}` }));
  return bucketsOf(rows, 'span')[0];
}

/** Saturdays and Sundays between two dates, both included. 1 June 2026 is a Monday. */
export function weekendDays(from: string, to: string): number {
  let found = 0;
  for (let day = dayNumber(from); day <= dayNumber(to); day += 1) if ((day - FIRST_DAY) % 7 >= 5) found += 1;
  return found;
}

export const SERIES_SQL: Record<Bucketing, string> = {
  month: `SELECT date_trunc('month', day)::date AS bucket, branch, SUM(revenue) AS revenue
FROM mart.daily_revenue
WHERE day >= '2026-06-01'
GROUP BY 1, 2
ORDER BY 1, 2;`,
  week: `SELECT date_trunc('week', day)::date AS bucket, branch, SUM(revenue) AS revenue
FROM mart.daily_revenue
WHERE day >= '2026-06-01'
GROUP BY 1, 2
ORDER BY 1, 2;`,
  'complete-weeks': `SELECT date_trunc('week', day)::date AS bucket, branch, SUM(revenue) AS revenue
FROM mart.daily_revenue
WHERE day >= '2026-06-01'
  AND day < date_trunc('week', CURRENT_DATE)
GROUP BY 1, 2
ORDER BY 1, 2;`,
  cumulative: `SELECT date_trunc('week', day)::date AS bucket, branch,
       SUM(SUM(revenue)) OVER (PARTITION BY branch ORDER BY date_trunc('week', day)) AS revenue
FROM mart.daily_revenue
WHERE day >= '2026-06-01'
  AND day < date_trunc('week', CURRENT_DATE)
GROUP BY date_trunc('week', day), branch
ORDER BY 1, 2;`,
};

// --- Growth ------------------------------------------------------------------------------

export const growth = (from: number, to: number) => (to - from) / from;

/** Growth of the total between the last two buckets: recomputed at the grain the headline shows. */
export function growthOfTotal(buckets: Bucket[]): number {
  const [previous, last] = buckets.slice(-2);
  return growth(previous.total, last.total);
}

/** The tempting shortcut: the plain mean of the branches' growth rates. */
export function meanOfGrowths(buckets: Bucket[]): number {
  const [previous, last] = buckets.slice(-2);
  return BRANCHES.reduce((soFar, branch) => soFar + growth(previous.values[branch], last.values[branch]), 0) / BRANCHES.length;
}

// --- Small tables used by the visualization and the lesson --------------------------------

/** Company revenue per quarter, million VND. */
export const QUARTERS = [
  { label: 'Q1', value: 2610 },
  { label: 'Q2', value: 2688 },
];

/** Advertising spend per complete week, W23 to W32, million VND. */
export const AD_SPEND = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

/** Delivered orders by days from payment to delivery, in July. */
export const DELIVERY_DAYS: { days: number; orders: number }[] = [
  { days: 1, orders: 420 },
  { days: 2, orders: 180 },
  { days: 3, orders: 30 },
  { days: 4, orders: 40 },
  { days: 5, orders: 190 },
  { days: 6, orders: 110 },
  { days: 7, orders: 30 },
];

export function deliveryStats() {
  const orders = DELIVERY_DAYS.reduce((soFar, row) => soFar + row.orders, 0);
  const mean = DELIVERY_DAYS.reduce((soFar, row) => soFar + row.days * row.orders, 0) / orders;
  /** Like PostgreSQL's percentile_disc: the first value whose cumulative share reaches `share`. */
  const percentile = (share: number) => {
    let seen = 0;
    for (const row of DELIVERY_DAYS) {
      seen += row.orders;
      if (seen >= share * orders) return row.days;
    }
    return DELIVERY_DAYS[DELIVERY_DAYS.length - 1].days;
  };
  const nearMean = DELIVERY_DAYS.find((row) => row.days === Math.round(mean))?.orders ?? 0;
  return { orders, mean, median: percentile(0.5), p90: percentile(0.9), nearMean };
}

/** Checkout visits and orders, the four weeks before and after a redesign. */
export const CHECKOUT: Row[] = [
  { period: 'before', device: 'mobile', visits: 4000, orders: 80 },
  { period: 'before', device: 'desktop', visits: 6000, orders: 300 },
  { period: 'after', device: 'mobile', visits: 9000, orders: 216 },
  { period: 'after', device: 'desktop', visits: 3000, orders: 168 },
];

export type Period = 'before' | 'after';
export type Device = 'mobile' | 'desktop';

const checkoutCell = (period: Period, device: Device) => CHECKOUT.find((row) => row.period === period && row.device === device)!;
export const conversion = (period: Period, device: Device) => Number(checkoutCell(period, device).orders) / Number(checkoutCell(period, device).visits);

export function mobileShare(period: Period): number {
  const [mobile, desktop] = [Number(checkoutCell(period, 'mobile').visits), Number(checkoutCell(period, 'desktop').visits)];
  return mobile / (mobile + desktop);
}

/** Conversion of everyone in a period: orders over visits, not a mean of rates. */
export function overallConversion(period: Period): number {
  const [row] = groupBy(CHECKOUT.filter((entry) => entry.period === period), ['period'], { visits: sum('visits'), orders: sum('orders') });
  return Number(row.orders) / Number(row.visits);
}

/** What `period`'s rates would give with the device mix of the "before" period. */
export function adjustedConversion(period: Period): number {
  const before = { mobile: Number(checkoutCell('before', 'mobile').visits), desktop: Number(checkoutCell('before', 'desktop').visits) };
  const visits = before.mobile + before.desktop;
  return (before.mobile * conversion(period, 'mobile') + before.desktop * conversion(period, 'desktop')) / visits;
}
