/**
 * A small full-text engine that computes what Elasticsearch and OpenSearch
 * compute for a `match` query: an analyzer, an inverted index with positions,
 * and BM25 with the formula of Lucene.
 *
 * Simplified: one shard, one text field per document, no synonyms, and a
 * tokenizer that splits at everything that is not a letter, digit or mark.
 */

export interface Analyzer {
  /** Remove diacritics after lowercasing: `asciifolding`. */
  fold?: boolean;
  /** Cut the plural `s` of English words: a toy version of a stemmer. */
  stem?: boolean;
}

export function tokenize(text: string): string[] {
  return text.normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
}

export const fold = (token: string): string => token.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

export function analyze(text: string, analyzer: Analyzer = {}): string[] {
  return tokenize(text)
    .map((token) => token.toLowerCase())
    .map((token) => (analyzer.fold ? fold(token) : token))
    .map((token) => (analyzer.stem && token.length > 3 && /[^s]s$/.test(token) ? token.slice(0, -1) : token));
}

export interface Doc {
  id: string;
  text: string;
}

export interface Posting {
  id: string;
  /** Places of the term in the document, from 0. */
  positions: number[];
}

export class InvertedIndex {
  readonly postings = new Map<string, Posting[]>();
  readonly lengths = new Map<string, number>();

  constructor(
    docs: Doc[],
    readonly analyzer: Analyzer = {},
  ) {
    for (const doc of docs) {
      const tokens = analyze(doc.text, analyzer);
      this.lengths.set(doc.id, tokens.length);
      tokens.forEach((token, position) => {
        const list = this.postings.get(token) ?? [];
        this.postings.set(token, list);
        const last = list.at(-1);
        if (last?.id === doc.id) last.positions.push(position);
        else list.push({ id: doc.id, positions: [position] });
      });
    }
  }

  get averageLength(): number {
    return [...this.lengths.values()].reduce((sum, length) => sum + length, 0) / Math.max(1, this.lengths.size);
  }

  /** ln(1 + (N - n + 0.5) / (n + 0.5)): a rare term says more than a frequent one. */
  idf(term: string): number {
    const n = this.postings.get(term)?.length ?? 0;
    return Math.log(1 + (this.lengths.size - n + 0.5) / (n + 0.5));
  }

  /** f / (f + k1 x (1 - b + b x length / average)): more occurrences help less and less, long texts are damped. */
  tf(frequency: number, id: string, { k1, b }: Bm25): number {
    const length = this.lengths.get(id) ?? 0;
    return frequency === 0 ? 0 : frequency / (frequency + k1 * (1 - b + (b * length) / this.averageLength));
  }

  frequency(term: string, id: string): number {
    return this.postings.get(term)?.find((posting) => posting.id === id)?.positions.length ?? 0;
  }

  /** How often the terms stand next to each other in this order. */
  phraseFrequency(terms: string[], id: string): number {
    const [first, ...rest] = terms.map((term) => this.postings.get(term)?.find((posting) => posting.id === id)?.positions ?? []);
    return (first ?? []).filter((start) => rest.every((positions, i) => positions.includes(start + i + 1))).length;
  }
}

export interface Bm25 {
  k1: number;
  b: number;
}

export const DEFAULTS: Bm25 = { k1: 1.2, b: 0.75 };

export interface Hit {
  id: string;
  score: number;
}

/** `minimum_should_match`: how many of the query terms a document must contain. */
export type Needed = 'any' | 'all' | '75%' | '2<75%';

export function neededTerms(count: number, needed: Needed): number {
  if (needed === 'any') return Math.min(1, count);
  if (needed === 'all' || (needed === '2<75%' && count <= 2)) return count;
  return Math.max(1, Math.floor(count * 0.75));
}

/** Highest score first; equal scores in the order of indexing, like Lucene. */
export const ranked = (hits: Hit[]): Hit[] => hits.filter((hit) => hit.score > 0).sort((a, b) => b.score - a.score);

export function match(index: InvertedIndex, terms: string[], needed: Needed = 'any', bm25: Bm25 = DEFAULTS): Hit[] {
  const wanted = neededTerms(terms.length, needed);
  return ranked(
    [...index.lengths.keys()].map((id) => {
      const present = terms.filter((term) => index.frequency(term, id) > 0);
      return { id, score: present.length >= wanted ? present.reduce((sum, term) => sum + index.idf(term) * index.tf(index.frequency(term, id), id, bm25), 0) : 0 };
    }),
  );
}

export function matchPhrase(index: InvertedIndex, terms: string[], bm25: Bm25 = DEFAULTS): Hit[] {
  const idf = terms.reduce((sum, term) => sum + index.idf(term), 0);
  return ranked([...index.lengths.keys()].map((id) => ({ id, score: idf * index.tf(index.phraseFrequency(terms, id), id, bm25) })));
}
