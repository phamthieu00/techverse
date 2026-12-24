import { format, type LocalizedText } from '@techverse/i18n';

export type SayVars = Record<string, string | number | LocalizedText>;

function pick(vars: SayVars | undefined, locale: 'en' | 'vi'): Record<string, string | number> | undefined {
  if (!vars) return undefined;
  return Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, typeof value === 'object' ? value[locale] : value]));
}

/** `L()` with `{placeholders}`; a placeholder may itself be localized. */
export function say(en: string, vi: string, vars?: SayVars): LocalizedText {
  return { en: format(en, pick(vars, 'en')), vi: format(vi, pick(vars, 'vi')) };
}

/** Joins sentences, skipping empty ones. */
export function join(...parts: (LocalizedText | undefined | false)[]): LocalizedText {
  const present = parts.filter((part): part is LocalizedText => Boolean(part));
  return {
    en: present.map((part) => part.en).join(' '),
    vi: present.map((part) => part.vi).join(' '),
  };
}

/** A whole number with thousands separators: `1,690,000` in English, `1.690.000` in Vietnamese. */
export function digits(value: number): LocalizedText {
  const grouped = (separator: string) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return { en: grouped(','), vi: grouped('.') };
}

/** A decimal number: `99.7` in English, `99,7` in Vietnamese. */
export function decimal(value: number): LocalizedText {
  const text = String(value);
  return { en: text, vi: text.replace('.', ',') };
}

/** `12.3` style percentage with one decimal. */
export function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
}
