import { useT } from '@techverse/i18n';
import { num } from '../../text';

interface Numbers {
  /** With a fixed number of decimals. */
  n: (value: number, digits?: number) => string;
  /** With as many decimals as the value has, for settings and the ticks of an axis. */
  exact: (value: number) => string;
  /** A share from 0 to 1 in percent. */
  percent: (share: number, digits?: number) => string;
}

/** Numbers for the custom rooms, written the way the learner's language writes them: 1,234.5 or 1.234,5. */
export function useNumbers(): Numbers {
  const t = useT();
  // Rounded first, so that a tiny negative number does not become a zero with a minus sign.
  const n = (value: number, digits = 0) => t(num(Math.round(value * 10 ** digits) / 10 ** digits + 0, digits));
  return { n, exact: (value) => n(value, String(value).split('.')[1]?.length ?? 0), percent: (share, digits) => `${n(100 * share, digits)}%` };
}
