import { DEFAULT_LOCALE, type Locale } from '@techverse/i18n';

const STEPS = [
  { from: 999_500, size: 1e6, letter: 'M' },
  { from: 999.5, size: 1e3, letter: 'k' },
] as const;

const plain = (value: number, digits: number, locale: Locale): string => {
  const text = value.toFixed(digits).replace(/\.0+$/, '');
  return locale === 'vi' ? text.replace('.', ',') : text;
};

/** 1240 becomes `1.2k`, or `1,2k` in Vietnamese. */
export function short(value: number, locale: Locale = DEFAULT_LOCALE): string {
  const step = STEPS.find(({ from }) => value >= from);
  if (step) return `${plain(value / step.size, value / step.size < 99.95 ? 1 : 0, locale)}${step.letter}`;
  return plain(value, value > 0 && value < 9.95 ? 1 : 0, locale);
}

/** How much passes in a second: `1.2k rps`. */
export const rate = (value: number, locale: Locale = DEFAULT_LOCALE, unit = 'rps'): string => `${short(value, locale)} ${unit}`;

/** A share of a limit, 1 being all of it: `68%`. Far beyond the limit the exact number says nothing. */
export const percent = (value: number): string => (value > 9.99 ? '>999%' : `${Math.round(value * 100)}%`);

/** A share of requests, where a tenth of a percent matters: `0.3%`. */
export function portion(value: number, locale: Locale = DEFAULT_LOCALE): string {
  if (value <= 0) return '0%';
  if (value < 0.001) return `<${plain(0.1, 1, locale)}%`;
  return `${plain(value * 100, value < 0.0995 ? 1 : 0, locale)}%`;
}
