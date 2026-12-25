import { format, type LocalizedText } from '@techverse/i18n';

export type SayVars = Readonly<Record<string, string | number | LocalizedText>>;

const pick = (vars: SayVars | undefined, locale: 'en' | 'vi') =>
  vars && Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, typeof value === 'object' ? value[locale] : value]));

/** A bilingual sentence with `{placeholders}` filled in both languages; localized values are picked per language. */
export function say(en: string, vi: string, vars?: SayVars): LocalizedText {
  return { en: format(en, pick(vars, 'en')), vi: format(vi, pick(vars, 'vi')) };
}

/** Joins sentences, skipping empty ones. */
export function join(...parts: (LocalizedText | undefined | false)[]): LocalizedText {
  const present = parts.filter((part): part is LocalizedText => Boolean(part));
  return {
    en: present.map((part) => part.en).filter(Boolean).join(' '),
    vi: present.map((part) => part.vi).filter(Boolean).join(' '),
  };
}

export const plain = (text: string): LocalizedText => ({ en: text, vi: text });

/** A number written the English way, `1,234.5`, and the same number the Vietnamese way, `1.234,5`. */
export const num = (text: string): LocalizedText => ({ en: text, vi: text.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.')) });
