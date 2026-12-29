import { random } from '../../../bench/random';
import { ARROW, CHARACTERS, encode, HELD_OUT, lineOf, TAUGHT, type Phrase } from '../gpt/corpus';
import { softmax } from '../gpt/kernels';
import { draw, read } from '../gpt/trainer';
import { forward, type Gpt } from '../gpt/model';

/** Things to try on a trained model. Each one runs the model and reports what happens, without judging it. */

function chances(gpt: Gpt, position: number): Float64Array {
  const { vocab } = gpt.config;
  const row = gpt.work.logits.slice(position * vocab, (position + 1) * vocab);
  softmax(row, 0, vocab);
  return row;
}

/** How far two predictions lie apart: 0 for equal ones, 1 if they share nothing. */
function distance(a: Float64Array, b: Float64Array): number {
  return a.reduce((sum, p, i) => sum + Math.abs(p - b[i]), 0) / 2;
}

const LONGEST = 14;

/** What the model writes after the equals sign, taking its favourite character each time, until the line ends. */
export function translation(gpt: Gpt, phrase: Phrase): string {
  const tokens = encode(`\n${phrase.english}${ARROW}`);
  const start = tokens.length;
  const pen = random(1);
  while (tokens.length < start + LONGEST) {
    // Next to no warmth: the favourite always wins.
    const next = draw(gpt, read(gpt, tokens), 1e-3, pen);
    if (CHARACTERS[next] === '\n') break;
    tokens.push(next);
  }
  return tokens.slice(start).map((token) => CHARACTERS[token]).join('');
}

/** Phrases for the examination, all held out. */
export const EXHIBITS: readonly Phrase[] = [3, 17, 23, 7, 27].map((index) => HELD_OUT[index]);

/** One row of the batch as the script builds it: what the model reads, and what it is asked to answer. */
export function batchRow(shift: number, length = 26): { input: string[]; target: string[] } {
  const text = [...[TAUGHT[4], TAUGHT[61], TAUGHT[33]].map((phrase) => `${lineOf(phrase)}\n`).join('')];
  return { input: text.slice(0, length), target: text.slice(shift, shift + length) };
}

export interface ChangeProbe {
  before: readonly string[];
  /** The place that was changed, and what stands there now. */
  at: number;
  now: string;
  /** How much the prediction after each character moved, 0 to 1. */
  moved: readonly number[];
}

/** Replaces one character of a line and compares the predictions at every place. */
export function changeOne(gpt: Gpt, phrase: Phrase, at: number): ChangeProbe {
  const line = encode(lineOf(phrase));
  const length = line.length;
  const look = (tokens: number[]) => {
    forward(gpt, tokens, 0, length);
    return tokens.map((_, position) => chances(gpt, position));
  };
  const first = look(line);
  const other = encode(CHARACTERS[line[at]] === 'o' ? 'a' : 'o')[0];
  const second = look(line.map((token, i) => (i === at ? other : token)));
  return { before: line.map((token) => CHARACTERS[token]), at, now: CHARACTERS[other], moved: first.map((row, i) => distance(row, second[i])) };
}

export interface ShuffleProbe {
  first: string;
  second: string;
  /** The likeliest next characters after each of the two. */
  expects: readonly [readonly { letter: string; chance: number }[], readonly { letter: string; chance: number }[]];
  moved: number;
}

/** Shuffles everything before the last character and compares what the model expects next. */
export function shuffleEarlier(gpt: Gpt, phrase: Phrase, seed: number): ShuffleProbe {
  const line = encode(`${phrase.english}${ARROW}`);
  const last = line.length - 1;
  const mixed = [...random(seed).shuffle(line.slice(0, last)), line[last]];
  const rows = [line, mixed].map((tokens) => chances(gpt, read(gpt, tokens)));
  const top = (row: Float64Array) =>
    Array.from(row, (chance, token) => ({ letter: CHARACTERS[token], chance }))
      .sort((a, b) => b.chance - a.chance)
      .slice(0, 3);
  const text = (tokens: number[]) => tokens.map((token) => CHARACTERS[token]).join('');
  return { first: text(line), second: text(mixed), expects: [top(rows[0]), top(rows[1])], moved: distance(rows[0], rows[1]) };
}
