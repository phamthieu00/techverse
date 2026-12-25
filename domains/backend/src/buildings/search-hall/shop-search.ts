import { analyze, InvertedIndex, match, matchPhrase, ranked, type Bm25, type Doc, type Hit, type Needed } from './search';

/** The catalog of the lab, the design a learner chooses, and the queries it is judged by. */

export interface Product {
  id: string;
  title: string;
  sku: string;
}

export const PRODUCTS: Product[] = [
  { id: 'p1', title: 'Áo khoác nam chống nước', sku: 'AK-1001' },
  { id: 'p2', title: 'Áo khoác nữ dáng dài', sku: 'AK-1002' },
  { id: 'p3', title: 'Vỉ đá silicon', sku: 'BE-3107' },
  { id: 'p4', title: 'Ví da bò cầm tay', sku: 'VI-0420' },
  { id: 'p5', title: 'Bàn phím cơ không dây', sku: 'KB-2201' },
  { id: 'p6', title: 'Bàn phím cơ không dây, bản layout US', sku: 'KB-2201-US' },
  { id: 'p7', title: 'Bàn chải điện', sku: 'BC-5540' },
  { id: 'p8', title: 'Phím đàn piano dán màu', sku: 'PD-0815' },
  { id: 'p9', title: 'Tai nghe giá rẻ, tai nghe xịn, tai nghe hot sale cuối năm mới về freeship', sku: 'TN-9999' },
  { id: 'p10', title: 'Tai nghe chống ồn', sku: 'TN-0310' },
  { id: 'p11', title: 'Dây chuột', sku: 'DC-0007' },
  { id: 'p12', title: 'Chuột không dây cho laptop, pin sạc, kết nối bluetooth', sku: 'CH-0118' },
  { id: 'p13', title: 'Đèn bàn học', sku: 'DB-0601' },
  { id: 'p14', title: 'Bàn gỗ sơn đen', sku: 'BG-0602' },
];

export type TitleField = 'exact' | 'folded' | 'both';
export type SkuField = 'text' | 'keyword' | 'keyword-lowercase';

export interface SearchDesign {
  title: TitleField;
  needed: Needed;
  sku: SkuField;
  b: number;
  phraseBoost: number;
}

const add = (...lists: { hits: Hit[]; boost: number }[]): Hit[] => {
  const scores = new Map<string, number>();
  for (const { hits, boost } of lists) for (const hit of hits) scores.set(hit.id, (scores.get(hit.id) ?? 0) + hit.score * boost);
  return ranked(PRODUCTS.map((product) => ({ id: product.id, score: scores.get(product.id) ?? 0 })));
};

export function searchTitle(design: SearchDesign, query: string): Hit[] {
  const docs: Doc[] = PRODUCTS.map((product) => ({ id: product.id, text: product.title }));
  const bm25: Bm25 = { k1: 1.2, b: design.b };
  const fields = design.title === 'both' ? [true, false] : [design.title === 'folded'];
  return add(
    ...fields.flatMap((folded) => {
      const index = new InvertedIndex(docs, { fold: folded });
      const terms = analyze(query, { fold: folded });
      const hits = match(index, terms, design.needed, bm25);
      // The phrase clause is a `should`: it adds to hits, it does not find new ones.
      const phrase = matchPhrase(index, terms, bm25).filter((hit) => hits.some((other) => other.id === hit.id));
      return [{ hits, boost: 1 }, { hits: phrase, boost: design.phraseBoost }];
    }),
  );
}

export function searchSku(design: SearchDesign, query: string): Hit[] {
  if (design.sku === 'text') {
    const index = new InvertedIndex(PRODUCTS.map((product) => ({ id: product.id, text: product.sku })));
    return match(index, analyze(query), design.needed);
  }
  const key = (value: string) => (design.sku === 'keyword' ? value : value.toLowerCase());
  return PRODUCTS.filter((product) => key(product.sku) === key(query)).map((product) => ({ id: product.id, score: 1 }));
}

export interface Judged {
  id: 'plain' | 'both-words' | 'missing-word' | 'accent' | 'stuffed' | 'long-title' | 'sku';
  query: string;
  field: 'title' | 'sku';
  /** What the shop wants to see. */
  good: (ids: string[]) => boolean;
}

const only = (ids: string[], ...allowed: string[]) => ids.length > 0 && ids.every((id) => allowed.includes(id));

export const JUDGED: Judged[] = [
  { id: 'plain', query: 'ao khoac', field: 'title', good: (ids) => ids.includes('p1') && ids.includes('p2') },
  { id: 'both-words', query: 'bàn phím', field: 'title', good: (ids) => only(ids, 'p5', 'p6') },
  { id: 'missing-word', query: 'bàn phím cơ rgb', field: 'title', good: (ids) => only(ids, 'p5', 'p6') },
  { id: 'accent', query: 'ví da', field: 'title', good: (ids) => ids[0] === 'p4' },
  { id: 'stuffed', query: 'tai nghe', field: 'title', good: (ids) => ids[0] === 'p10' },
  { id: 'long-title', query: 'chuột không dây', field: 'title', good: (ids) => ids[0] === 'p12' },
  { id: 'sku', query: 'kb-2201', field: 'sku', good: (ids) => ids.length === 1 && ids[0] === 'p5' },
];

export function answer(design: SearchDesign, judged: Judged): Hit[] {
  return judged.field === 'sku' ? searchSku(design, judged.query) : searchTitle(design, judged.query);
}
