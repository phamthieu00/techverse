import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { ACCOUNT, clock, REGION, terminalPanel, usd } from '../s3-vaults/vault';
import { INSTANCES } from './prices';

/**
 * The parts of cost management that are about time and names rather than
 * prices:
 *
 *   - who notices a forgotten fleet, and when: billing data arrives late, and
 *     Budgets and Cost Anomaly Detection look at it a few times a day;
 *   - which costs a tag can explain: usage carries the tags the resource had at
 *     that moment, and only from the day the key is active or backfilled to.
 *
 * AWS documents delays of up to 24 hours and up to three evaluations a day. The
 * fixed 12-hour delay and the 8-hour schedule here are one plausible case, and
 * the forecast is a plain average, much simpler than the one AWS computes.
 */

export { ACCOUNT, clock, REGION, usd };

const HOUR = 3600;

// --- Who notices ------------------------------------------------------------------------------

/** Seconds on the island's clock, which starts on Monday 21 December 2026 at 00:00 UTC. */
export const RUNAWAY = {
  launchedAt: 18 * HOUR,
  instances: 40,
  type: 'm7g.2xlarge',
  usdPerHour: 40 * INSTANCES['m7g.2xlarge'].onDemand,
  /** What the account spends on a normal day, and had spent before the clock started. */
  normalPerDay: 60,
  daysBefore: 20,
  daysInMonth: 31,
  budget: 2400,
  anomalyThreshold: 100,
  /** When the engineer on call terminates the fleet: an hour after the page. */
  reaction: HOUR,
} as const;

export const BILLING_DELAY = 12 * HOUR;
export const EVALUATION_EVERY = 8 * HOUR;

/** Money the forgotten fleet has cost by `at`. */
export const runawayCost = (at: number) => (Math.max(0, at - RUNAWAY.launchedAt) / HOUR) * RUNAWAY.usdPerHour;

/** What billing data shows at `at`: everything up to twelve hours ago. */
export function visibleSpend(at: number): { until: number; monthToDate: number; excess: number; forecast: number } {
  const until = Math.max(0, at - BILLING_DELAY);
  const excess = runawayCost(until);
  const days = RUNAWAY.daysBefore + until / 86_400;
  const monthToDate = days * RUNAWAY.normalPerDay + excess;
  return { until, monthToDate, excess, forecast: (monthToDate / days) * RUNAWAY.daysInMonth };
}

export type Watcher = 'anomaly' | 'forecast' | 'actual';

const FIRES: Record<Watcher, (at: number) => boolean> = {
  anomaly: (at) => visibleSpend(at).excess >= RUNAWAY.anomalyThreshold,
  forecast: (at) => visibleSpend(at).forecast > RUNAWAY.budget,
  actual: (at) => visibleSpend(at).monthToDate > RUNAWAY.budget,
};

/** The first evaluation at which a watcher sees enough to raise an alert. */
export function noticedAt(watcher: Watcher): number {
  let at = 0;
  while (!FIRES[watcher](at)) at += EVALUATION_EVERY;
  return at;
}

// --- What a tag can explain ---------------------------------------------------------------------

export type Team = 'checkout' | 'search' | 'platform';
export const TEAMS: Team[] = ['checkout', 'search', 'platform'];

/** USD a day. `platform` owns what everybody shares: the NAT gateway and the load balancer. */
export const TEAM_COST: Record<Team, number> = { checkout: 30, search: 18, platform: 12 };

export interface TagHistory {
  /** Days of the month the report covers, from day 1. */
  days: number;
  /** The first day on which the resources carried the tag. */
  taggedFrom: number;
  /** The first day for which the key counts as active: activation, or the start of a backfill. */
  activeFrom: number;
}

export interface TagReport {
  byTeam: Record<Team, number>;
  untagged: number;
}

export function costByTag({ days, taggedFrom, activeFrom }: TagHistory): TagReport {
  const explained = Math.max(0, days - Math.max(taggedFrom, activeFrom) + 1);
  const perDay = TEAMS.reduce((sum, team) => sum + TEAM_COST[team], 0);
  return {
    byTeam: { checkout: TEAM_COST.checkout * explained, search: TEAM_COST.search * explained, platform: TEAM_COST.platform * explained },
    untagged: perDay * (days - explained),
  };
}

/** A proportional split charge: the shared cost follows each team's own spending. */
export function splitShared(report: TagReport): { checkout: number; search: number } {
  const own = report.byTeam.checkout + report.byTeam.search;
  return {
    checkout: report.byTeam.checkout + (report.byTeam.platform * report.byTeam.checkout) / own,
    search: report.byTeam.search + (report.byTeam.platform * report.byTeam.search) / own,
  };
}

/** Cost Explorer returns the group `team$value`, and a bare `team$` for costs without the tag. */
export function tagReportLines(report: TagReport): string[] {
  const line = (value: string, amount: number) => `team$${value}\t${amount.toFixed(2)}`;
  return [line('', report.untagged), ...TEAMS.map((team) => line(team, report.byTeam[team]))];
}

// --- Traces -------------------------------------------------------------------------------------

/** A share as each language prints it: 75.8 % and 75,8 %. */
export function percent(share: number, digits = 1): LocalizedText {
  const text = (share * 100).toFixed(digits);
  return L(`${text} %`, `${text.replace('.', ',')} %`);
}

export const node = (id: string, kind: TraceNode['kind'], label: LocalizedText, caption: Label, x: number, y: number): TraceNode => ({ id, kind, label, caption, position: { x, y } });

export const link = (a: string, b: string, label: Label, logical = false): TraceLink => ({ id: `${a}-${b}`, a, b, label, ...(logical ? { logical } : {}) });

export interface ObservatoryStage {
  t: TraceBuilder;
  hop(from: string, to: string, step: StepInput): void;
  local(node: string, step: StepInput): void;
}

/** A stage whose lanes follow the order of its nodes. */
export function observatoryStage(init: { id: string; title: LocalizedText; nodes: TraceNode[]; links: TraceLink[] }): ObservatoryStage {
  const t = traceBuilder({ ...init, lanes: init.nodes.map((entry) => entry.id) });
  return {
    t,
    hop: (from, to, step) => void t.hop(from, to, step),
    local: (id, step) => void t.local(id, step),
  };
}

/** The island's terminal panel, on one of this building's nodes. */
export const terminal = (id: string, nodeId: string, command: string, lines: string[]): StatePanel => ({ ...terminalPanel(id, 's3', command, lines), nodeId });

export function finish(stage: ObservatoryStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}
