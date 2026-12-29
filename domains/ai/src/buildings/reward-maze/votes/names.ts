import { L, type LocalizedText } from '@techverse/i18n';
import type { Kind } from './votes';

export const KIND_NAME: Record<Kind, LocalizedText> = {
  lookup: L('Lookup', 'Tra cứu'),
  maths: L('Calculation', 'Phép tính'),
  facts: L('Fact', 'Dữ kiện'),
};
