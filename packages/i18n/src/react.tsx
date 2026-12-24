import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { DEFAULT_LOCALE, format, localize, type Locale, type LocalizedText, type MessageVars } from './core';

interface LocaleContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
});

interface LocaleProviderProps {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  children: ReactNode;
}

/** Controlled provider: the app owns the locale (it is a saved preference). */
export function LocaleProvider({ locale, onLocaleChange, children }: LocaleProviderProps) {
  const value = useMemo(() => ({ locale, setLocale: onLocaleChange }), [locale, onLocaleChange]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}

export type Translate = (text: LocalizedText | string, vars?: MessageVars) => string;

/** Returns a translate function bound to the current locale. */
export function useT(): Translate {
  const { locale } = useLocale();
  return useCallback<Translate>((text, vars) => format(localize(text, locale), vars), [locale]);
}
