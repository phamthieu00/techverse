import type { LocalizedText } from '@techverse/i18n';
import { num, say } from '../../text';

/** Numbers as the learner reads them, in both languages: what is 1,234.5 in English is 1.234,5 in Vietnamese. */

/** No more decimals than the value needs, and at most `most`, so that neighbouring ticks never read the same. */
export function brief(value: number, most = 1): LocalizedText {
  const [, decimals = ''] = String(Number(value.toFixed(most))).split('.');
  return num(value, decimals.length);
}

export const dollars = (value: number, digits = value >= 100 ? 0 : 2) => say('${n}', '${n}', { n: num(value, digits) });

/** `share` is 0..1. */
export const percent = (share: number, digits = 0) => say('{n}%', '{n}%', { n: num(share * 100, digits) });

export const seconds = (value: number, digits = value < 10 ? 2 : 1) => say('{n} s', '{n} s', { n: num(value, digits) });
