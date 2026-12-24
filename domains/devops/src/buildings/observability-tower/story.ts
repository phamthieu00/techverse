import { L, same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel, TraceNode } from '@techverse/lab-engine';
import { APP, terminalPanel } from '../cluster-harbor/kube';
import { goTime, type Clock } from '../gitops-tower/argo';
import { hex } from '../terraform-hall/terraform';
import { instantCommand, instantLines, rangeCommand, rangeLines, type Tsdb } from './promql';

/**
 * What every Observability Tower unit shares: the checkout-api SLO and its
 * error budget, the rules that watch it, and the furniture of the traces.
 */

export const JOB = APP;
export const PODS = ['a', 'b', 'c'] as const;

// --- The SLO -------------------------------------------------------------------------------------

/** 99.9% of requests answered without a 5xx, over 30 days. */
export const BUDGET = 0.001;
export const PERIOD_S = 30 * 86_400;

/** The ratio as the workbook's rules write it: how many times faster than "exactly on budget". */
export const burnRate = (errorRatio: number) => errorRatio / BUDGET;

/** The share of the 30-day budget that `errorRatio` uses up in `duration` seconds, at steady traffic. */
export const budgetSpent = (errorRatio: number, duration: number) => (burnRate(errorRatio) * duration) / PERIOD_S;

export type Window = '1m' | '5m' | '30m' | '1h' | '6h';

/** The error ratio over one window, in the layout the rule files use. */
export function ratioLines(metric: string, window: Window): string[] {
  return [`sum by (job) (rate(${metric}{job="${JOB}", code=~"5.."}[${window}]))`, '/', `sum by (job) (rate(${metric}{job="${JOB}"}[${window}]))`];
}

/** Recording rule names follow level:metric:operations. */
export const recorded = (window: Window) => `job:slo_errors_per_request:ratio_rate${window}`;

/** One window pair of a burn-rate alert, as lines of the expression. */
export function burnCondition(long: Window, burn: string, short?: Window): string[] {
  const over = (window: Window) => `${recorded(window)}{job="${JOB}"} > (${burn} * ${BUDGET})`;
  return short ? [over(long), 'and', over(short)] : [over(long)];
}

export interface AlertYaml {
  name: string;
  expr: string[];
  holdFor?: string;
  severity: string;
  summary: string;
}

const indent = (lines: readonly string[], by: number) => lines.map((line) => `${' '.repeat(by)}${line}`);

/** A rule group in Prometheus's file format. */
export function rulesYaml(group: string, recording: { record: string; expr: string[] }[], alerts: AlertYaml[]): string {
  const expr = (lines: string[]) => (lines.length === 1 ? [`        expr: ${lines[0]}`] : ['        expr: |', ...indent(lines, 10)]);
  return [
    'groups:',
    `  - name: ${group}`,
    '    rules:',
    ...recording.flatMap((rule) => [`      - record: ${rule.record}`, ...expr(rule.expr)]),
    ...alerts.flatMap((rule) => [
      `      - alert: ${rule.name}`,
      ...expr(rule.expr),
      ...(rule.holdFor ? [`        for: ${rule.holdFor}`] : []),
      '        labels:',
      `          severity: ${rule.severity}`,
      '        annotations:',
      `          summary: ${rule.summary}`,
    ]),
  ].join('\n');
}

// --- Deterministic dice --------------------------------------------------------------------------

/** A stable number in [0, 1) for a seed. */
export const roll = (seed: string) => parseInt(hex(seed, 8), 16) / 2 ** 32;

// --- Text ----------------------------------------------------------------------------------------

/** A number as each locale writes it: 14.4 in English, 14,4 in Vietnamese. */
export function num(value: number, digits = 0): LocalizedText {
  const [whole = '0', fraction] = value.toFixed(digits).split('.');
  const group = (separator: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return { en: fraction ? `${group(',')}.${fraction}` : group(','), vi: fraction ? `${group('.')},${fraction}` : group('.') };
}

/** A ratio as a percentage: 0.0144 becomes 1.44% and 1,44%. */
export function pct(ratio: number, digits = 1): LocalizedText {
  const { en, vi } = num(ratio * 100, digits);
  return { en: `${en}%`, vi: `${vi}%` };
}

/** `2026-12-21 20:35:30 UTC`, as amtool prints dates. */
export const utc = (clock: Clock) => goTime(clock).replace(' +0000 UTC', ' UTC');

/** `20:35`. */
export const hhmm = (clock: Clock) => goTime(clock).slice(11, 16);

// --- Trace furniture -----------------------------------------------------------------------------

export const PROMETHEUS: TraceNode = { id: 'prom', kind: 'database', label: same('Prometheus'), caption: 'http://prometheus:9090', position: { x: 520, y: 0 } };
export const ALERTMANAGER: TraceNode = { id: 'am', kind: 'process', label: same('Alertmanager'), caption: 'group, inhibit, silence, route', position: { x: 780, y: 0 } };
export const ON_CALL: TraceNode = { id: 'oncall', kind: 'user', label: L('On-call engineer', 'Kỹ sư trực'), caption: L('pager · Grafana · promtool', 'máy nhắn tin · Grafana · promtool'), position: { x: 1040, y: 0 } };

export function instantPanel(db: Tsdb, expr: string, now: Clock, id = 'query', nodeId = 'prom'): StatePanel {
  return terminalPanel(nodeId, instantCommand(expr), instantLines(db, expr, now), id);
}

export function rangePanel(db: Tsdb, expr: string, from: Clock, to: Clock, step: string, id = 'range', nodeId = 'prom'): StatePanel {
  return terminalPanel(nodeId, rangeCommand(expr, from, to, step), rangeLines(db, expr, from, to, step), id);
}
