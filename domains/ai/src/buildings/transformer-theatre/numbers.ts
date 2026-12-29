import { useT } from '@techverse/i18n';
import { num } from '../../text';

export interface Numbers {
  /** With a fixed number of decimals. */
  n: (value: number, digits?: number) => string;
  /** With as many decimals as the value has, for settings and the ticks of an axis. */
  exact: (value: number) => string;
  /** A share from 0 to 1 in whole percent. */
  percent: (share: number) => string;
}

/** Numbers for the custom rooms, written the way the learner's language writes them: 1,234.5 or 1.234,5. */
export function useNumbers(): Numbers {
  const t = useT();
  const n = (value: number, digits = 0) => t(num(value, digits));
  return { n, exact: (value) => n(value, String(value).split('.')[1]?.length ?? 0), percent: (share) => `${n(share * 100)}%` };
}
