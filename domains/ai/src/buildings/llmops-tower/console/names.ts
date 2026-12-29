import { L, type LocalizedText } from '@techverse/i18n';
import { SERIES } from '../../../bench';
import type { CacheKind, Fallback, Route } from './engine';
import type { ClientId, ModelId } from './world';

export const MODEL_NAME: Record<ModelId, LocalizedText> = {
  'north-large': L('North large', 'North lớn'),
  'north-small': L('North small', 'North nhỏ'),
  'south-large': L('South large', 'South lớn'),
  'south-small': L('South small', 'South nhỏ'),
};

export const ROUTE_NAME: Record<Route, LocalizedText> = {
  ...MODEL_NAME,
  cascade: L('Cascade: small first, large if in doubt', 'Cascade: nhỏ trước, nghi ngờ thì lên lớn'),
};

export const CACHE_NAME: Record<CacheKind, LocalizedText> = {
  off: L('Off', 'Tắt'),
  exact: L('Exact', 'Khớp chính xác'),
  semantic: L('Semantic', 'Ngữ nghĩa'),
};

export const FALLBACK_NAME: Record<Fallback, LocalizedText> = {
  none: L('None', 'Không có'),
  sibling: L('The other model of the same provider', 'Mô hình còn lại của cùng nhà cung cấp'),
  twin: L('The same size at the other provider', 'Cùng cỡ ở nhà cung cấp kia'),
  small: L('The small model of the other provider', 'Mô hình nhỏ của nhà cung cấp kia'),
};

/** One colour per client, in the picture as well as in the bill. */
export const CLIENT_COLOR: Record<ClientId, string> = {
  shop: SERIES[0],
  contracts: SERIES[1],
  assistant: SERIES[2],
  sync: SERIES[3],
};

/** The night starts at two o'clock. */
export function clockText(seconds: number): string {
  const pair = (value: number) => String(Math.floor(value)).padStart(2, '0');
  return `${pair(2 + seconds / 3600)}:${pair((seconds / 60) % 60)}:${pair(seconds % 60)}`;
}
