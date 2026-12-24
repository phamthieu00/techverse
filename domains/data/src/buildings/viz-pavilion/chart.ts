import type { LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';
import { L } from '@techverse/i18n';
import { outputPanel } from '../airflow-windmill/airflow';
import { BRANCHES, LETTER, type Branch, type Bucket } from './sales';

/**
 * Text charts, and the measures this building judges a chart by. A chart is
 * always a list of plain lines computed from data, shown in a one-column state
 * panel, which the player prints verbatim in a monospaced font.
 */

/** Characters available for the plotting area. */
export const WIDTH = 32;

export interface Axis {
  min: number;
  max: number;
}

/** Where a value falls on the axis, from 0 to 1. Values below the axis are cut off, as in a real chart. */
export const position = (value: number, axis: Axis) => Math.min(1, Math.max(0, (value - axis.min) / (axis.max - axis.min)));

const cells = (value: number, axis: Axis, width: number) => Math.round(position(value, axis) * width);

/** Horizontal bars: `Q1 2610 |█████`. The number is printed, so the bar can be checked against it. */
export function barChart(bars: { label: string; value: number }[], axis: Axis, width = WIDTH): string[] {
  // One decimal for every bar as soon as one of them needs it.
  const digits = bars.every((bar) => Number.isInteger(bar.value)) ? 0 : 1;
  const number = (value: number) => value.toFixed(digits);
  const labels = Math.max(...bars.map((bar) => bar.label.length));
  const values = Math.max(...bars.map((bar) => number(bar.value).length));
  return bars.map((bar) => `${bar.label.padEnd(labels)} ${number(bar.value).padStart(values)} |${'█'.repeat(cells(bar.value, axis, width))}`);
}

/**
 * A line chart turned on its side: time runs down, value runs right, and every
 * series is a letter at its position. `*` marks two series on the same spot.
 */
export function lineChart(points: { label: string; values: { mark: string; value: number; axis: Axis }[] }[], width = WIDTH): string[] {
  const labels = Math.max(...points.map((point) => point.label.length));
  return points.map((point) => {
    const row = Array.from({ length: width + 1 }, () => ' ');
    for (const { mark, value, axis } of point.values) {
      const at = cells(value, axis, width);
      row[at] = row[at] === ' ' ? mark : '*';
    }
    return `${point.label.padEnd(labels)} |${row.join('')}`.trimEnd();
  });
}

/** Stacked bars with one letter per branch. A cropped axis eats the first segments. */
export function stackedChart(buckets: Bucket[], axis: Axis, width = WIDTH): string[] {
  const labels = Math.max(...buckets.map((bucket) => bucket.label.length));
  return buckets.map((bucket) => {
    let below = 0;
    const segments = BRANCHES.map((branch) => {
      const from = cells(below, axis, width);
      below += bucket.values[branch];
      return LETTER[branch].repeat(cells(below, axis, width) - from);
    });
    return `${bucket.label.padEnd(labels)} |${segments.join('')}`;
  });
}

/** The angles of one pie per bucket, which is all a pie gives its reader. */
export function pieAngles(bucket: Bucket): Record<Branch, number> {
  const angle = (branch: Branch) => Math.round((360 * bucket.values[branch]) / bucket.total);
  return { 'Hà Nội': angle('Hà Nội'), 'Đà Nẵng': angle('Đà Nẵng'), 'TP.HCM': angle('TP.HCM') };
}

export const branchLegend = BRANCHES.map((branch) => `${LETTER[branch]} = ${branch}`).join('   ');

export function chartPanel(id: string, title: LocalizedText, caption: Label, lines: string[], nodeId = 'chart'): StatePanel {
  return outputPanel(id, nodeId, caption, lines.join('\n'), title);
}

// --- Axes --------------------------------------------------------------------------------

/** The smallest of 1, 2 or 5 times a power of ten that is at least `raw`. */
function tidyStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((factor) => factor * power >= raw) ?? 10) * power;
}

/** An axis fitted to the data: it starts at a round number at or below the smallest value. */
export function croppedMin(values: number[]): number {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const step = tidyStep((high - low) / 5);
  return Math.floor(low / step) * step;
}

/**
 * The automatic minimum Microsoft documented for Excel's value axis when all
 * values are positive (KB 214075): zero if the values differ by more than
 * 16.667% of the largest one, otherwise the first major unit at or below
 * `min - (max - min) / 2`.
 */
export function excelAutoMin(values: number[], majorUnit: number): number {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  if ((high - low) / high > 0.16667) return 0;
  return Math.floor((low - (high - low) / 2) / majorUnit) * majorUnit;
}

// --- Distortion --------------------------------------------------------------------------

/** Tufte's lie factor: the change the graphic shows, divided by the change in the data. */
export function lieFactor(data: [number, number], shown: [number, number]): number {
  return (shown[1] - shown[0]) / shown[0] / ((data[1] - data[0]) / data[0]);
}

/** Lie factor of two bars whose axis starts at `min`: their lengths are `value - min`. */
export const barLieFactor = (from: number, to: number, min: number) => lieFactor([from, to], [from - min, to - min]);

/** Tufte calls anything outside 0.95 to 1.05 a substantial distortion. */
export const honest = (factor: number) => factor >= 0.95 && factor <= 1.05;

// --- Formatting --------------------------------------------------------------------------

/** `0.0299` → `+3.0%`. */
export function signed(share: number, digits = 1): string {
  const text = (Math.abs(share) * 100).toFixed(digits);
  const sign = Number(text) === 0 ? '' : share > 0 ? '+' : '-';
  return `${sign}${text}%`;
}

export const percent = (share: number, digits = 1) => `${(share * 100).toFixed(digits)}%`;
export const factorText = (factor: number) => factor.toFixed(1);

// --- The stage every trace in the pavilion plays on -----------------------------------------

export const NODES: TraceNode[] = [
  { id: 'mart', kind: 'database', label: L('Warehouse table', 'Bảng trong warehouse'), caption: 'mart.*', position: { x: 0, y: 100 } },
  { id: 'metric', kind: 'stage', label: L('Aggregate', 'Tổng hợp'), caption: L('what is computed', 'tính cái gì'), position: { x: 250, y: 100 } },
  { id: 'chart', kind: 'stage', label: L('Draw', 'Vẽ'), caption: L('how it is shown', 'hiển thị ra sao'), position: { x: 500, y: 100 } },
  { id: 'reader', kind: 'user', label: L('Reader', 'Người đọc'), caption: L('what is concluded', 'kết luận điều gì'), position: { x: 750, y: 100 } },
];

export const LINKS: TraceLink[] = [
  { id: 'mart-metric', a: 'mart', b: 'metric', label: L('rows', 'các dòng'), logical: true },
  { id: 'metric-chart', a: 'metric', b: 'chart', label: L('numbers', 'con số'), logical: true },
  { id: 'chart-reader', a: 'chart', b: 'reader', label: L('picture', 'hình vẽ'), logical: true },
];

export const LANES = ['mart', 'metric', 'chart', 'reader'];
