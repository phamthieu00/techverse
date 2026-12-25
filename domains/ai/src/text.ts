import { format, type LocalizedText } from '@techverse/i18n';

type Value = string | number | LocalizedText;

/** A bilingual template: `{name}` placeholders take plain values or `LocalizedText`. */
export function say(en: string, vi: string, vars: Record<string, Value> = {}): LocalizedText {
  const pick = (locale: 'en' | 'vi') =>
    Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, typeof value === 'object' ? value[locale] : value]));
  return { en: format(en, pick('en')), vi: format(vi, pick('vi')) };
}

/** A number for prose: `1,234.5` in English, `1.234,5` in Vietnamese. Panels and commands keep the English form. */
export function num(value: number, digits = 0): LocalizedText {
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  const en = value.toLocaleString('en-US', options);
  return { en, vi: en.replace(/[.,]/g, (mark) => (mark === ',' ? '.' : ',')) };
}
