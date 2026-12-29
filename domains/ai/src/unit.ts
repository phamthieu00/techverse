import type { UnitKind, UnitMeta } from '@techverse/domain-contracts';
import type { LocalizedText } from '@techverse/i18n';

export const DOMAIN = 'ai';

export function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}
