import { L, type LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel } from '@techverse/lab-engine';

/**
 * Clock and log helpers shared by the Airflow Windmill units. Every timestamp
 * in this building is UTC and falls in March 2026, so minutes since
 * 1 March 00:00 is all the calendar arithmetic needed, and nothing reads a
 * real clock.
 */

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM-DD HH:MM` → minutes since 2026-03-01 00:00 UTC. */
export function minutes(stamp: string): number {
  const day = Number(stamp.slice(8, 10));
  const hour = Number(stamp.slice(11, 13));
  const minute = Number(stamp.slice(14, 16));
  return ((day - 1) * 24 + hour) * 60 + minute;
}

/** Minutes since 2026-03-01 00:00 UTC → `YYYY-MM-DD HH:MM`. */
export function stamp(total: number): string {
  return `2026-03-${pad(Math.floor(total / 1440) + 1)} ${pad(Math.floor((total % 1440) / 60))}:${pad(total % 60)}`;
}

/** `2026-03-14` plus or minus whole days. */
export function addDays(day: string, days: number): string {
  return stamp(minutes(`${day} 00:00`) + days * 1440).slice(0, 10);
}

/** `2026-03-14 00:00` → `2026-03-14T00:00:00+00:00`, the form Airflow prints in run ids. */
export function iso(at: string, seconds = '00'): string {
  return `${at.replace(' ', 'T')}:${seconds}+00:00`;
}

/** `2026-03-14 00:05`, `12` → `20260314T000512`, the form of the "Marking task as …" line. */
export function compact(at: string, seconds = '00'): string {
  return `${at.slice(0, 10).replace(/-/g, '')}T${at.slice(11, 13)}${at.slice(14, 16)}${seconds}`;
}

/** The run id the scheduler gives a run: `scheduled__…`, `backfill__…` or `manual__…`. */
export function runId(kind: 'scheduled' | 'backfill' | 'manual', logicalDay: string): string {
  return `${kind}__${iso(`${logicalDay} 00:00`)}`;
}

export type Level = 'INFO' | 'WARNING' | 'ERROR';

/**
 * One task-log line in Airflow 2's default format:
 * `[2026-03-15, 00:05:12 UTC] {taskinstance.py:1308} INFO - Starting attempt 1 of 3`.
 * The `{file:line}` part names the module that logged it; line numbers differ between releases.
 */
export function logLine(at: string, seconds: string, source: string, level: Level, message: string): string {
  return `[${at.slice(0, 10)}, ${at.slice(11, 16)}:${seconds} UTC] {${source}} ${level} - ${message}`;
}

/** Terminal or log output, one row per line, as the other buildings show it. */
export function outputPanel(id: string, nodeId: string, heading: Label, output: string, title: LocalizedText = L('Log', 'Log')): StatePanel {
  return { id, nodeId, title, columns: [heading], rows: output.split('\n').map((line) => [line]) };
}

/**
 * A table the way the Airflow CLI prints one (`airflow dags list-runs`,
 * `airflow tasks states-for-dag-run`): columns separated by ` | `, a row of `=` under the header.
 */
export function cliTable(columns: string[], rows: string[][]): string {
  const widths = columns.map((column, index) => Math.max(column.length, ...rows.map((row) => row[index].length)));
  const line = (cells: string[]) => cells.map((cell, index) => cell.padEnd(widths[index])).join(' | ').trimEnd();
  return [line(columns), widths.map((width) => '='.repeat(width)).join('=+='), ...rows.map(line)].join('\n');
}
