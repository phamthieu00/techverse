import { softmax } from '../gpt/kernels';
import { createGpt, forward, type Gpt } from '../gpt/model';

/**
 * One transformer block whose weights were set by hand, so that every number in it has a meaning.
 * It runs in the same code that trains the tiny GPT of this building; only the numbers differ.
 *
 * It reads sentences such as “cat sees dog ?” and answers who did the seeing.
 */

export const WORDS = ['cat', 'dog', 'sees', '?'] as const;
export type Word = (typeof WORDS)[number];

/** The twelve columns of the stream, by name. */
export const COLUMNS = ['cat', 'dog', 'sees', '?', 'cos', 'sin', 'first', 'after', 'next cat', 'next dog', 'next sees', 'next ?'] as const;
export type Column = (typeof COLUMNS)[number];
const WIDTH = COLUMNS.length;
const col = (name: Column) => COLUMNS.indexOf(name);
const NEXT: Record<Word, Column> = { cat: 'next cat', dog: 'next dog', sees: 'next sees', '?': 'next ?' };

const CONTEXT = 4;
/** Each place in the text is 60 degrees further round the circle. */
const ANGLE = Math.PI / 3;

export interface Setup {
  /** `past`: the second head looks one word back. `peek`: it learned to look one word ahead. */
  second: 'past' | 'peek';
  causal: boolean;
  positions: boolean;
}

export const HONEST: Setup = { second: 'past', causal: true, positions: true };

type Entry = [output: number, input: number, value: number];

export function handmade({ second, causal, positions }: Setup): Gpt {
  const gpt = createGpt({ vocab: WORDS.length, context: CONTEXT, width: WIDTH, heads: 2, layers: 1, positions: 'learned', causal }, 1);
  const { params, at } = gpt;
  const block = at.blocks[0];
  params.fill(0);
  for (const norm of [block.normA, block.normM, at.normF]) params.fill(1, norm, norm + WIDTH);
  const put = (matrix: number, inputs: number, entries: Entry[]) => entries.forEach(([output, input, value]) => (params[matrix + output * inputs + input] = value));

  // Embedding: a 1 in the column of the word.
  WORDS.forEach((_, index) => (params[at.tokens + index * WIDTH + index] = 1));
  if (positions) {
    for (let t = 0; t < CONTEXT; t++) {
      params[at.positions + t * WIDTH + col('cos')] = Math.cos(t * ANGLE);
      params[at.positions + t * WIDTH + col('sin')] = Math.sin(t * ANGLE);
    }
  }

  const size = WIDTH / 2;
  const [cat, dog, sees, ask, cos, sin] = [col('cat'), col('dog'), col('sees'), col('?'), col('cos'), col('sin')];
  // Head 1: the question mark asks for an animal, near the start of the sentence. It brings back which one: cat +1, dog -1.
  put(block.q, WIDTH, [[0, ask, 2], [2, ask, 3]]);
  put(block.k, WIDTH, [[0, cos, 1], [1, sin, 1], [2, cat, 1], [2, dog, 1]]);
  put(block.v, WIDTH, [[0, cat, 1], [0, dog, -1]]);
  put(block.o, WIDTH, [[col('first'), 0, 1]]);
  // Head 2: every word asks for the place one step back, or, if it learned to cheat, one step ahead.
  const step = second === 'past' ? -ANGLE : ANGLE;
  put(block.q, WIDTH, [
    [size, cos, 3 * Math.cos(step)],
    [size, sin, -3 * Math.sin(step)],
    [size + 1, cos, 3 * Math.sin(step)],
    [size + 1, sin, 3 * Math.cos(step)],
  ]);
  put(block.k, WIDTH, [[size, cos, 1], [size + 1, sin, 1]]);
  if (second === 'past') {
    put(block.v, WIDTH, [[size, sees, 1]]);
    put(block.o, WIDTH, [[col('after'), size, 1]]);
  } else {
    WORDS.forEach((word, index) => {
      put(block.v, WIDTH, [[size + index, index, 1]]);
      put(block.o, WIDTH, [[col(NEXT[word]), size + index, 3]]);
    });
  }

  // MLP: five of its 48 neurons are used. Each fires for one situation and votes for what comes next.
  const [first, after] = [col('first'), col('after')];
  put(block.up, WIDTH, [
    [0, cat, 1], [0, dog, 1], [0, after, -2],
    [1, after, 1], [1, ask, -1],
    [2, sees, 1],
    [3, first, 1], [3, cat, -3], [3, dog, -3], [3, sees, -3],
    [4, first, -1], [4, cat, -3], [4, dog, -3], [4, sees, -3],
  ]);
  const hidden = 4 * WIDTH;
  put(block.down, hidden, [
    [col('next sees'), 0, 1],
    [col('next ?'), 1, 1],
    [col('next cat'), 2, 1], [col('next dog'), 2, 1],
    [col('next cat'), 3, 1],
    [col('next dog'), 4, 1],
  ]);
  // Unembedding: each word reads the column that votes for it.
  WORDS.forEach((word, index) => put(at.out, WIDTH, [[index, col(NEXT[word]), 2]]));
  return gpt;
}

/** A copy of everything the block computed for one sentence, row by row (one row per word). */
export interface Pass {
  words: readonly Word[];
  embedded: number[][];
  normed: number[][];
  /** Attention weights: head, reading word, word it looks at. */
  weights: number[][][];
  attended: number[][];
  hidden: number[][];
  stream: number[][];
  logits: number[][];
  chances: number[][];
}

export function pass(gpt: Gpt, words: readonly Word[]): Pass {
  const length = words.length;
  forward(gpt, words.map((word) => WORDS.indexOf(word)), 0, length);
  const [block] = gpt.work.blocks;
  const rows = (values: Float64Array, size: number, stride = size, from = 0) => Array.from({ length }, (_, t) => Array.from(values.subarray(from + t * stride, from + t * stride + size)));
  const chances = Float64Array.from(gpt.work.logits);
  for (let t = 0; t < length; t++) softmax(chances, t * WORDS.length, WORDS.length);
  return {
    words,
    embedded: rows(block.input, WIDTH),
    normed: rows(block.normedA, WIDTH),
    weights: [0, 1].map((head) => rows(block.weights, length, CONTEXT, head * CONTEXT * CONTEXT)),
    attended: rows(block.attended, WIDTH),
    hidden: rows(block.hidden, 5, 4 * WIDTH),
    stream: rows(block.output, WIDTH),
    logits: rows(gpt.work.logits, WORDS.length),
    chances: rows(chances, WORDS.length),
  };
}
