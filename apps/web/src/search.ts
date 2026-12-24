import type { DomainRegistry, UnitKind } from '@techverse/domain-contracts';
import type { LocalizedText } from '@techverse/i18n';
import { paths } from './route';

export type SearchKind = 'domain' | 'building' | 'unit' | 'mission';

export interface SearchEntry {
  kind: SearchKind;
  id: string;
  title: LocalizedText;
  /** Where it lives, e.g. the island and building. */
  context: LocalizedText;
  path: string;
  unitKind?: UnitKind;
  planned?: boolean;
  /** Folded text of both languages, for matching. */
  haystack: string;
  /** Folded titles only, which rank higher. */
  titles: string;
}

/** Lower case, no diacritics, so “dinh tuyen” finds “Định tuyến”. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const both = (text: LocalizedText) => `${text.en} ${text.vi}`;
const joined = (a: LocalizedText, b: LocalizedText, separator = ' · '): LocalizedText => ({ en: `${a.en}${separator}${b.en}`, vi: `${a.vi}${separator}${b.vi}` });

export function buildSearchIndex(registry: DomainRegistry): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const add = (entry: Omit<SearchEntry, 'haystack' | 'titles'>, extra: LocalizedText[] = []) => {
    entries.push({
      ...entry,
      titles: fold(both(entry.title)),
      haystack: fold([entry.title, entry.context, ...extra].map(both).join(' ')),
    });
  };
  for (const domain of registry.domains) {
    add({ kind: 'domain', id: domain.id, title: domain.name, context: domain.tagline, path: paths.domain(domain.id) }, [domain.description]);
    for (const district of domain.districts) {
      for (const building of district.buildings) {
        const planned = building.status === 'planned';
        add(
          { kind: 'building', id: `${domain.id}.${building.id}`, title: building.name, context: joined(domain.name, district.name), path: planned ? paths.domain(domain.id) : paths.building(domain.id, building.id), planned },
          [building.summary, ...building.topics],
        );
        for (const unit of building.units) {
          add({ kind: 'unit', id: unit.id, title: unit.title, context: joined(domain.name, building.name), path: paths.unit(unit.id), unitKind: unit.kind }, [unit.summary]);
        }
      }
    }
  }
  for (const mission of registry.missions) {
    add({ kind: 'mission', id: mission.id, title: mission.title, context: { en: 'Mission', vi: 'Nhiệm vụ' }, path: '' }, [mission.summary]);
  }
  return entries;
}

/** Every word must match somewhere; titles that start with the query rank first. */
export function searchIndex(index: readonly SearchEntry[], query: string, limit = 12): SearchEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const phrase = words.join(' ');
  const scored: { entry: SearchEntry; score: number; order: number }[] = [];
  index.forEach((entry, order) => {
    if (!words.every((word) => entry.haystack.includes(word))) return;
    let score = 0;
    if (entry.titles.startsWith(phrase) || entry.titles.includes(` ${phrase}`)) score += 4;
    else if (entry.titles.includes(phrase)) score += 3;
    score += words.filter((word) => entry.titles.includes(word)).length;
    if (entry.kind === 'domain' || entry.kind === 'building') score += 0.5;
    if (entry.planned) score -= 0.25;
    scored.push({ entry, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((item) => item.entry);
}
