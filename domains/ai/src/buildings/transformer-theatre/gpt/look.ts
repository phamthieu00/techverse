import { softmax } from './kernels';
import { CHARACTERS, encode } from './corpus';
import { forward, type Gpt } from './model';

/** What a model does with one text: where every head looks, and what it expects after each character. */
export interface Look {
  letters: readonly string[];
  /** One square table per head, block after block: row = the reading character, column = where it looks. */
  weights: readonly Float64Array[];
  /** The three most likely next characters after each position. */
  expects: readonly (readonly { letter: string; chance: number }[])[];
}

export function lookAt(gpt: Gpt, text: string): Look {
  const { context, heads, vocab } = gpt.config;
  const tokens = encode(text).slice(-context);
  const length = tokens.length;
  forward(gpt, tokens, 0, length);
  const weights = gpt.work.blocks.flatMap((block) =>
    Array.from({ length: heads }, (_, head) => {
      const table = new Float64Array(length * length);
      for (let row = 0; row < length; row++) table.set(block.weights.subarray((head * context + row) * context, (head * context + row) * context + length), row * length);
      return table;
    }),
  );
  const chances = Float64Array.from(gpt.work.logits.subarray(0, length * vocab));
  const expects = tokens.map((_, row) => {
    softmax(chances, row * vocab, vocab);
    return Array.from(chances.subarray(row * vocab, (row + 1) * vocab), (chance, token) => ({ letter: CHARACTERS[token], chance }))
      .sort((a, b) => b.chance - a.chance)
      .slice(0, 3);
  });
  return { letters: tokens.map((token) => CHARACTERS[token]), weights, expects };
}

/** Line breaks and spaces made visible. */
export function visible(letter: string): string {
  return letter === '\n' ? '↵' : letter === ' ' ? '␣' : letter;
}
