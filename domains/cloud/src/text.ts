import { format, type LocalizedText } from '@techverse/i18n';

type Value = string | number | LocalizedText;

/** A bilingual template: `{name}` placeholders take plain values or `LocalizedText`. */
export function say(en: string, vi: string, vars: Record<string, Value> = {}): LocalizedText {
  const pick = (locale: 'en' | 'vi') =>
    Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, typeof value === 'object' ? value[locale] : value]));
  return { en: format(en, pick('en')), vi: format(vi, pick('vi')) };
}

/** Joins localized fragments with a separator. */
export function joinText(parts: LocalizedText[], separator = ' '): LocalizedText {
  return { en: parts.map((part) => part.en).join(separator), vi: parts.map((part) => part.vi).join(separator) };
}
