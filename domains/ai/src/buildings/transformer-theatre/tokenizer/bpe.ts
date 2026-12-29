/** Byte-level byte-pair encoding: training, encoding and decoding, as GPT-2 introduced it and many models still use it. */

/** How digits are cut before any pair is counted. */
export type Digits = 'runs' | 'threes' | 'single';

export interface Rules {
  /** Bring text to one Unicode form (NFC) before anything else. */
  normalize: boolean;
  digits: Digits;
}

export interface Merge {
  left: number;
  right: number;
  /** How often the pair stood in the (weighted) training text when it was chosen. */
  count: number;
}

export interface Tokenizer {
  rules: Rules;
  /** In the order they were learned. Merge number n makes token 256 + n. */
  merges: readonly Merge[];
}

/** The first tokens are the 256 possible bytes, so that no text is ever unknown. */
export const BYTES = 256;

const DIGITS: Record<Digits, string> = { runs: '\\p{N}+', threes: '\\p{N}{1,3}', single: '\\p{N}' };

/** Words keep the space in front of them; a merge never crosses the border between two pieces. */
function pattern(digits: Digits): RegExp {
  const space = digits === 'runs' ? ' ?' : '';
  return new RegExp(` ?\\p{L}+|${space}${DIGITS[digits]}| ?[^\\s\\p{L}\\p{N}]+|\\s+(?!\\S)|\\s+`, 'gu');
}

const PATTERNS: Record<Digits, RegExp> = { runs: pattern('runs'), threes: pattern('threes'), single: pattern('single') };

export function pieces(text: string, rules: Rules): string[] {
  return (rules.normalize ? text.normalize('NFC') : text).match(PATTERNS[rules.digits]) ?? [];
}

const encoder = new TextEncoder();
const strict = new TextDecoder('utf-8', { fatal: true });

export function bytesOf(text: string): number[] {
  return Array.from(encoder.encode(text));
}

interface Word {
  symbols: number[];
  weight: number;
}

/** One number for a pair of tokens. Token numbers stay far below the factor. */
const FACTOR = 1 << 20;

function mergeIn(symbols: readonly number[], left: number, right: number, token: number): number[] {
  const merged: number[] = [];
  for (let i = 0; i < symbols.length; i++) {
    if (symbols[i] === left && symbols[i + 1] === right) {
      merged.push(token);
      i++;
    } else merged.push(symbols[i]);
  }
  return merged;
}

export interface Source {
  text: string;
  /** How many times the text counts. 0 leaves it out. */
  weight: number;
}

/**
 * Learns up to `count` merges: again and again, the most frequent neighbouring pair becomes a new token.
 * Of two equally frequent pairs the one with the lower token numbers wins. Pairs that occur once are not worth a token.
 */
export function train(sources: readonly Source[], count: number, rules: Rules): Tokenizer {
  const words = new Map<string, Word>();
  for (const { text, weight } of sources) {
    if (weight === 0) continue;
    for (const piece of pieces(text, rules)) {
      const word = words.get(piece);
      if (word) word.weight += weight;
      else words.set(piece, { symbols: bytesOf(piece), weight });
    }
  }
  const list = [...words.values()];
  const merges: Merge[] = [];
  const counts = new Map<number, number>();
  const tally = ({ symbols, weight }: Word, sign: 1 | -1) => {
    for (let i = 0; i + 1 < symbols.length; i++) {
      const pair = symbols[i] * FACTOR + symbols[i + 1];
      counts.set(pair, (counts.get(pair) ?? 0) + sign * weight);
    }
  };
  for (const word of list) tally(word, 1);
  while (merges.length < count) {
    let best = -1;
    let most = 1;
    for (const [pair, times] of counts) {
      if (times > most || (times === most && best >= 0 && pair < best)) {
        best = pair;
        most = times;
      }
    }
    if (best < 0) break;
    const left = Math.floor(best / FACTOR);
    const right = best % FACTOR;
    const token = BYTES + merges.length;
    merges.push({ left, right, count: most });
    for (const word of list) {
      if (!word.symbols.some((symbol, i) => symbol === left && word.symbols[i + 1] === right)) continue;
      tally(word, -1);
      word.symbols = mergeIn(word.symbols, left, right, token);
      tally(word, 1);
    }
  }
  return { rules, merges };
}

/** The tokens of one piece: its bytes, joined by the learned merges in the order they were learned. */
function encodePiece(piece: string, ranks: ReadonlyMap<number, number>): number[] {
  let symbols = bytesOf(piece);
  while (symbols.length > 1) {
    let first = Infinity;
    for (let i = 0; i + 1 < symbols.length; i++) first = Math.min(first, ranks.get(symbols[i] * FACTOR + symbols[i + 1]) ?? Infinity);
    if (first === Infinity) break;
    const at = symbols.findIndex((symbol, i) => ranks.get(symbol * FACTOR + symbols[i + 1]) === first);
    symbols = mergeIn(symbols, symbols[at], symbols[at + 1], BYTES + first);
  }
  return symbols;
}

/** Encodes a text, using only the first `upTo` merges if given. */
export function encode(text: string, { rules, merges }: Tokenizer, upTo = merges.length): number[] {
  const ranks = new Map(merges.slice(0, upTo).map(({ left, right }, rank) => [left * FACTOR + right, rank]));
  return pieces(text, rules).flatMap((piece) => encodePiece(piece, ranks));
}

function tokenBytes(token: number, tokenizer: Tokenizer): number[] {
  if (token < BYTES) return [token];
  const { left, right } = tokenizer.merges[token - BYTES];
  return [...tokenBytes(left, tokenizer), ...tokenBytes(right, tokenizer)];
}

export function decode(tokens: readonly number[], tokenizer: Tokenizer): string {
  return new TextDecoder().decode(Uint8Array.from(tokens.flatMap((token) => tokenBytes(token, tokenizer))));
}

/** What a token looks like: its characters, or its bytes in hexadecimal where it holds only part of a character. */
export function tokenLabel(token: number, tokenizer: Tokenizer): { text: string; broken: boolean } {
  const bytes = tokenBytes(token, tokenizer);
  try {
    return { text: strict.decode(Uint8Array.from(bytes)), broken: false };
  } catch {
    return { text: bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' '), broken: true };
  }
}
