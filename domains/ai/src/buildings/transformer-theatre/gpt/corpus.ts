import { random } from '../../../bench/random';

/**
 * The text the tiny model learns from: a phrase book. English puts the quality first, Vietnamese the noun,
 * so whoever writes the right-hand side has to look back at the left one, and in the other order.
 */

const QUALITIES: readonly (readonly [string, string])[] = [
  ['red', 'đỏ'],
  ['white', 'trắng'],
  ['black', 'đen'],
  ['green', 'xanh'],
  ['yellow', 'vàng'],
  ['small', 'nhỏ'],
  ['big', 'to'],
  ['old', 'cũ'],
  ['new', 'mới'],
  ['clean', 'sạch'],
];

const THINGS: readonly (readonly [string, string])[] = [
  ['hat', 'mũ'],
  ['lamp', 'đèn'],
  ['door', 'cửa'],
  ['cup', 'cốc'],
  ['boat', 'thuyền'],
  ['house', 'nhà'],
  ['book', 'sách'],
  ['table', 'bàn'],
  ['shirt', 'áo'],
  ['clock', 'đồng hồ'],
  ['chair', 'ghế'],
  ['bed', 'giường'],
  ['bag', 'túi'],
  ['spoon', 'thìa'],
  ['car', 'xe'],
];

export interface Phrase {
  english: string;
  vietnamese: string;
}

export const ARROW = ' = ';

export function lineOf(phrase: Phrase): string {
  return `${phrase.english}${ARROW}${phrase.vietnamese}`;
}

const ALL: Phrase[] = QUALITIES.flatMap(([quality, tinhTu]) => THINGS.map(([thing, danhTu]) => ({ english: `${quality} ${thing}`, vietnamese: `${danhTu} ${tinhTu}` })));

/** Every fifth pair along the diagonals: each word is held out sometimes, and never always. */
const isHeldOut = (index: number) => (Math.floor(index / THINGS.length) * 2 + (index % THINGS.length)) % 5 === 0;

/** Phrases that never occur in the training text. */
export const HELD_OUT: readonly Phrase[] = ALL.filter((_, index) => isHeldOut(index));
export const TAUGHT: readonly Phrase[] = ALL.filter((_, index) => !isHeldOut(index));

export const CHARACTERS: readonly string[] = [...new Set(['\n', ...ALL.map(lineOf).join('')])].sort();
const INDEX = new Map(CHARACTERS.map((character, index) => [character, index]));

/** Characters the model does not know are left out. */
export function encode(text: string): number[] {
  return [...text.normalize('NFC')].flatMap((character) => INDEX.get(character) ?? []);
}

export function decode(tokens: ArrayLike<number>): string {
  return Array.from(tokens, (token) => CHARACTERS[token]).join('');
}

/** `rounds` times all phrases in a new random order, one to a line. */
export function phraseText(phrases: readonly Phrase[], rounds: number, seed: number): Int32Array {
  const source = random(seed);
  const lines = Array.from({ length: rounds }, () => source.shuffle(phrases).map((phrase) => `${lineOf(phrase)}\n`)).flat();
  return Int32Array.from(encode(lines.join('')));
}
