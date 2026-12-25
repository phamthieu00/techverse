import { L, type LocalizedText } from '@techverse/i18n';

/**
 * A minute-by-minute model of one release going out. Traffic is split by the
 * canary weight; every version has an error rate that depends on how long its
 * pods have been running; an optional analysis looks at one metric each
 * minute and aborts the release after too many failed measurements. Error
 * counts are expected values, rounded so that no fraction of a request is
 * lost, which keeps every run identical and still shows what a small sample
 * does to a percentage.
 */

export const TRAFFIC_PER_MIN = 2400;
export const BASE_ERROR_RATE = 0.002;
/** An absolute measurement fails above this share of errors. */
export const MAX_ERROR_RATE = 0.02;
/** A comparison fails when the canary is this much worse than stable. */
export const MAX_DIFFERENCE = 0.015;
/** How long until a person notices a bad version that nothing stopped. */
export const HUMAN_NOTICES_MIN = 30;

export type ReleaseId = 'good' | 'crash' | 'leak';
export type Metric = 'none' | 'total' | 'canary' | 'compare';

export interface Release {
  version: string;
  what: LocalizedText;
  /** Extra error rate of the new version when its pods are `age` minutes old. */
  extra(age: number): number;
  /** Extra error rate of both versions: a dependency has a bad moment. */
  shared(minute: number): number;
}

export const LEAK_AFTER_MIN = 8;

export const RELEASES: Record<ReleaseId, Release> = {
  good: {
    version: '2.8.0',
    what: L('a healthy release; the payment provider stumbles for two minutes while it goes out', 'một bản phát hành tốt; nhà cung cấp thanh toán trục trặc hai phút trong lúc nó đi ra'),
    extra: () => 0,
    shared: (minute) => (minute === 6 || minute === 7 ? 0.04 : 0),
  },
  crash: {
    version: '2.9.0',
    what: L('fails 4% of requests from the first minute', 'làm hỏng 4% request ngay từ phút đầu'),
    extra: () => 0.04,
    shared: () => 0,
  },
  leak: {
    version: '2.10.0',
    what: L(`leaks database connections and starts failing once a pod is ${LEAK_AFTER_MIN} minutes old`, `rò rỉ kết nối cơ sở dữ liệu và bắt đầu lỗi khi pod được ${LEAK_AFTER_MIN} phút tuổi`),
    extra: (age) => (age >= LEAK_AFTER_MIN ? 0.08 : 0),
    shared: () => 0,
  },
};

export interface Plan {
  /** Traffic share of the new version at each step, in percent; 100 follows after the last one. */
  weights: number[];
  stepMinutes: number;
  metric: Metric;
  /** Failed measurements that are tolerated; one more aborts the release. */
  failureLimit: number;
}

export interface Minute {
  minute: number;
  weight: number;
  canaryRequests: number;
  canaryErrors: number;
  stableRequests: number;
  stableErrors: number;
  /** The measured value and whether it failed; undefined when nothing measures. */
  value?: number;
  failed?: boolean;
}

export interface RolloutResult {
  minutes: Minute[];
  outcome: 'promoted' | 'aborted';
  /** Minute at which the release was promoted or aborted. */
  endedAt: number;
  /** Requests that failed because of the new version, until it was gone. */
  hurt: number;
  failures: number;
}

/** 5% growing five-fold becomes 5, 25; the step to 100 is the promotion. */
export function weightsFrom(first: number, factor: number): number[] {
  const weights: number[] = [];
  for (let weight = first; weight < 100; weight *= factor) weights.push(Math.round(weight));
  return weights;
}

export function runRelease(plan: Plan, release: Release): RolloutResult {
  const minutes: Minute[] = [];
  const end = plan.weights.length * plan.stepMinutes;
  // Running totals: an error is counted in the minute in which the expected total reaches the next whole number.
  const expected = { canary: 0, stable: 0, hurt: 0 };
  const take = (key: 'canary' | 'stable', amount: number) => {
    const before = Math.round(expected[key]);
    expected[key] += amount;
    return Math.round(expected[key]) - before;
  };
  let failures = 0;
  let clock = 0;
  for (; clock < end; clock += 1) {
    const weight = plan.weights[Math.floor(clock / plan.stepMinutes)] ?? 100;
    const canaryRequests = Math.round((TRAFFIC_PER_MIN * weight) / 100);
    const stableRequests = TRAFFIC_PER_MIN - canaryRequests;
    const shared = BASE_ERROR_RATE + release.shared(clock);
    const canaryErrors = take('canary', canaryRequests * (shared + release.extra(clock)));
    const stableErrors = take('stable', stableRequests * shared);
    expected.hurt += canaryRequests * release.extra(clock);
    const row: Minute = { minute: clock, weight, canaryRequests, canaryErrors, stableRequests, stableErrors };
    if (plan.metric !== 'none') {
      const canaryRate = canaryErrors / canaryRequests;
      const stableRate = stableErrors / Math.max(1, stableRequests);
      const value = { total: (canaryErrors + stableErrors) / TRAFFIC_PER_MIN, canary: canaryRate, compare: canaryRate - stableRate }[plan.metric];
      const failed = value > (plan.metric === 'compare' ? MAX_DIFFERENCE : MAX_ERROR_RATE);
      minutes.push({ ...row, value, failed });
      if (failed) failures += 1;
      if (failures > plan.failureLimit) return { minutes, outcome: 'aborted', endedAt: clock + 1, hurt: Math.round(expected.hurt), failures };
    } else {
      minutes.push(row);
    }
  }
  // Promoted: from here on nothing measures, and a bad version stays until somebody gets a call.
  for (let extra = 0; extra < HUMAN_NOTICES_MIN; extra += 1) expected.hurt += TRAFFIC_PER_MIN * release.extra(end + extra);
  return { minutes, outcome: 'promoted', endedAt: end, hurt: Math.round(expected.hurt), failures };
}

export function percent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}
