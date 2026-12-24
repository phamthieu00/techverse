import type { LocalizedText } from '@techverse/i18n';
import { decimal } from '../../text';
import { seeded } from '../kafka-junction/kafka';

/** A share as a percentage with one decimal: `2.8%` in English, `2,8 %` in Vietnamese. */
export function percentText(share: number): LocalizedText {
  const value = decimal(Math.round(share * 1000) / 10);
  return { en: `${value.en}%`, vi: `${value.vi} %` };
}

/**
 * Small formatting helpers shared by the district's units, so every trace id,
 * clock and table looks the same wherever it appears.
 */

function hex(seed: number, length: number): string {
  const random = seeded(seed);
  return Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join('');
}

/** A W3C trace id: 16 bytes as 32 lowercase hex digits. */
export function traceId(seed: number): string {
  return hex(seed, 32);
}

/** A W3C span (parent) id: 8 bytes as 16 lowercase hex digits. */
export function spanId(seed: number): string {
  return hex(seed + 7_919, 16);
}

/** `traceparent: 00-<trace-id>-<parent-id>-01` (version 00, sampled). */
export function traceparent(trace: string, parent: string): string {
  return `00-${trace}-${parent}-01`;
}

/** `14:02:07` for a time `seconds` after `startHour:00`. */
export function wallClock(seconds: number, startHour = 14): string {
  const total = Math.floor(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(startHour + Math.floor(total / 3600))}:${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
}

/** Left-aligned columns separated by two spaces, the way most CLIs print tables. */
export function columns(rows: string[][]): string[] {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)));
  return rows.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i] ?? 0))).join('  ').trimEnd());
}

/** `734` → `734 ms`, `25230` → `25.23 s`, as tracing UIs print it. */
export function duration(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  return `${(Math.round(ms / 10) / 100).toFixed(2)} s`;
}

/** The same duration for prose: `25.23 s` in English, `25,23 giây` in Vietnamese. */
export function durationText(ms: number): LocalizedText {
  if (ms < 1_000) return { en: `${Math.round(ms)} ms`, vi: `${Math.round(ms)} ms` };
  const text = (Math.round(ms / 10) / 100).toFixed(2);
  return { en: `${text} s`, vi: `${text.replace('.', ',')} giây` };
}
