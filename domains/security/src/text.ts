import { format, L, type LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel } from '@techverse/lab-engine';

type Value = string | number | LocalizedText;

/** A bilingual template: `{name}` placeholders take plain values or `LocalizedText`. */
export function say(en: string, vi: string, vars: Record<string, Value> = {}): LocalizedText {
  const pick = (locale: 'en' | 'vi') =>
    Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, typeof value === 'object' ? value[locale] : value]));
  return { en: format(en, pick('en')), vi: format(vi, pick('vi')) };
}

/** A state panel of label and value pairs. */
export function facts(id: string, nodeId: string, title: LocalizedText, rows: [Label, Label, boolean?][]): StatePanel {
  return { id, nodeId, title, rows: rows.map(([label, value, changed]) => ({ label, value, ...(changed ? { changed } : {}) })) };
}

/** A state panel shown as terminal output, one string per line. */
export function screen(id: string, nodeId: string, title: LocalizedText, lines: string[]): StatePanel {
  return { id, nodeId, title, rows: lines.map((line) => [line]) };
}

export const yesNo = (value: boolean): LocalizedText => (value ? L('yes', 'có') : L('no', 'không'));

/** A number in prose: 14.5 and 20,000 in English, 14,5 and 20.000 in Vietnamese. */
export function amount(value: number, digits = 1): LocalizedText {
  const write = (tag: string) => value.toLocaleString(tag, { maximumFractionDigits: digits });
  return L(write('en-US'), write('vi-VN'));
}
