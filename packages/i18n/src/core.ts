/**
 * TECHVERSE is bilingual. Every user-facing string is authored as a
 * `LocalizedText`, so a missing translation is a compile error rather than a
 * runtime fallback.
 */
export const LOCALES = ['en', 'vi'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  vi: 'Tiếng Việt',
};

export type LocalizedText = Readonly<Record<Locale, string>>;

/** Author a bilingual string: `L('Router', 'Bộ định tuyến')`. */
export function L(en: string, vi: string): LocalizedText {
  return { en, vi };
}

/** The same text in every locale: protocol names, commands, identifiers. */
export function same(text: string): LocalizedText {
  return { en: text, vi: text };
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

export function localize(text: LocalizedText | string, locale: Locale): string {
  return typeof text === 'string' ? text : text[locale];
}

/** Picks the first supported locale from a browser-style language list. */
export function detectLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0];
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

export type MessageVars = Readonly<Record<string, string | number>>;

/** Replaces `{name}` placeholders. Unknown placeholders are left untouched. */
export function format(template: string, vars?: MessageVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

/** True when both locales carry non-blank text. Used by registry validation. */
export function isComplete(text: LocalizedText): boolean {
  return LOCALES.every((locale) => typeof text[locale] === 'string' && text[locale].trim() !== '');
}
