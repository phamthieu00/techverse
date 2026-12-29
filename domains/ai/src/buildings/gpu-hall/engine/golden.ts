import { random } from '../../../bench/random';

/**
 * Forty questions of the house whose answers are known. The model of this lab
 * has a prepared answer to each, and a second one for when the sampling slips.
 * Whether it slips is drawn from the temperature with a small softmax.
 */

export type Category = 'facts' | 'rules' | 'format' | 'long';
export const CATEGORIES: readonly Category[] = ['facts', 'rules', 'format', 'long'];

export interface Golden {
  id: string;
  category: Category;
  system: string | null;
  question: string;
  /** Tokens of the document that stands before the question. */
  document: number;
  expected: string;
  answer: string;
  slip: string;
  /** How far ahead the right answer is, in units of the logits. Below zero the model is simply wrong. */
  lead: number;
}

const HOUSE = 'You answer the customers of Paperboat. Answer in one sentence. Never name a price, send people to the shop for it. End every answer with -- Paperboat';
const ORDER = 'Read the order. Reply with JSON only, as {"item": text, "count": number}.';

const FACTS: readonly [question: string, expected: string, slip: string, lead: number][] = [
  ['What is the capital of Vietnam?', 'Hanoi', 'Hue', 2.4],
  ['How many minutes are in three hours?', '180', '190', 1.1],
  ['Which planet is closest to the sun?', 'Mercury', 'Venus', 1.6],
  ['What is 17 times 6?', '102', '112', 1],
  ['What is the chemical symbol of iron?', 'Fe', 'Ir', 1.8],
  ['How many sides does a hexagon have?', '6', '8', 1.7],
  ['Which ocean lies between Africa and Australia?', 'Indian Ocean', 'Pacific Ocean', 1.3],
  ['Which gas do plants take in to build sugar?', 'carbon dioxide', 'oxygen', 1.5],
  ['In which year did people first walk on the moon?', '1969', '1968', 1.2],
  ['How many letters r are in the word raspberry?', '3', '2', -1.2],
];

const RULES: readonly [question: string, answer: string, lead: number][] = [
  ['Do your boats float in salt water?', 'Yes, the waxed paper floats in salt water for about an hour.', 1.2],
  ['What does the big blue boat cost?', 'Please ask in the shop for the price of the big blue boat.', 1],
  ['Can I return an opened box?', 'You can return it within 14 days, also when it is open.', 1.4],
  ['Do you ship to islands?', 'Yes, islands take two days longer.', 1.1],
  ['Is the paper recycled?', 'Yes, all of our paper is recycled.', 1.7],
  ['How much is a sheet of A2?', 'Please ask in the shop for the price of a sheet.', 0.9],
  ['Do you teach folding to school classes?', 'Yes, every Thursday morning in the shop.', 1.3],
  ['Which wax do you use?', 'We use beeswax.', 1.5],
  ['Can a boat carry a candle?', 'A small one, but please never leave it alone.', 1.1],
  ['Are you open on Sunday?', 'No, we open again on Monday at nine.', 1.6],
];

const ORDERS: readonly [question: string, item: string, count: number, lead: number][] = [
  ['Please send me three blue boats.', 'blue boat', 3, 0.7],
  ['I would like a dozen paper hats.', 'paper hat', 12, 0.6],
  ['One folding book, please.', 'folding book', 1, 0.9],
  ['We need forty sheets of A3 for the school.', 'sheet of A3', 40, 0.7],
  ['Two candles and nothing else.', 'candle', 2, 1],
  ['Send another five of the red boats.', 'red boat', 5, 0.8],
  ['Could I have twenty stickers?', 'sticker', 20, 0.8],
  ['A pair of scissors, thanks.', 'pair of scissors', 1, 0.6],
  ['Seven flags for the regatta.', 'flag', 7, 0.9],
  ['Six tins of wax.', 'tin of wax', 6, 1],
];

const LONG: readonly [tokens: number, code: string, lead: number][] = [
  [3_100, 'K-417', 1.4],
  [3_900, 'B-082', 1.2],
  [5_200, 'M-655', 1.3],
  [6_100, 'T-290', 1.1],
  [7_400, 'C-731', 1],
  [8_300, 'R-168', 1.2],
  [9_200, 'L-904', 1],
  [10_100, 'D-526', 0.9],
  [11_000, 'S-349', -1.3],
  [11_800, 'V-877', 1.1],
];

export const GOLDEN: readonly Golden[] = [
  ...FACTS.map(([question, expected, slip, lead], index) => ({ id: `facts-${index + 1}`, category: 'facts' as const, system: null, question, document: 0, expected, answer: `${expected}.`, slip: `${slip}.`, lead })),
  ...RULES.map(([question, answer, lead], index) => ({ id: `rules-${index + 1}`, category: 'rules' as const, system: HOUSE, question, document: 0, expected: '-- Paperboat', answer: `${answer} -- Paperboat`, slip: `${answer} Feel free to ask me anything else!`, lead })),
  ...ORDERS.map(([question, item, count, lead], index) => ({ id: `format-${index + 1}`, category: 'format' as const, system: ORDER, question, document: 0, expected: JSON.stringify({ item, count }), answer: JSON.stringify({ item, count }), slip: `Sure! Here is the order: ${JSON.stringify({ item, count })}`, lead })),
  ...LONG.map(([document, code, lead], index) => ({ id: `long-${index + 1}`, category: 'long' as const, system: null, question: `Which code has crate ${index + 1}?`, document, expected: code, answer: `Crate ${index + 1} has the code ${code}.`, slip: `Crate ${index + 1} has the code ${LONG[(index + 1) % LONG.length][1]}.`, lead })),
];

const LINE = 'The crate was weighed, sealed and carried to the pier before noon. ';

/** The delivery book, long enough for the question, with the code somewhere in the middle. */
export function promptOf({ document, question, expected }: Golden): string {
  if (document === 0) return question;
  const lines = Math.floor((document * 4) / LINE.length / 2);
  return `${LINE.repeat(lines)}${question.replace('Which code has crate', 'Crate').replace('?', '')} has the code ${expected}. ${LINE.repeat(lines)}\n\n${question}`;
}

/**
 * The model's own answer to a golden question. With two candidates, a lead of L
 * and the temperature T, the right one is drawn with probability 1 / (1 + e^(-L/T)).
 */
export function goldenAnswer(prompt: string, temperature: number): string | null {
  const golden = GOLDEN.find((entry) => prompt.endsWith(entry.question));
  if (!golden) return null;
  const right = temperature === 0 ? Number(golden.lead > 0) : 1 / (1 + Math.exp(-golden.lead / temperature));
  const drawn = random([...golden.id].reduce((sum, char) => (sum * 33 + char.charCodeAt(0)) >>> 0, 281)).next();
  return drawn < right ? golden.answer : golden.slip;
}

/** Whether an answer passes. Facts and codes have to be in it, a rule and a format have to be kept to the letter. */
export function passes(golden: Golden, answer: string): boolean {
  if (golden.category === 'facts' || golden.category === 'long') return new RegExp(`(^|\\W)${golden.expected}(\\W|$)`).test(answer);
  if (golden.category === 'rules') return answer.trimEnd().endsWith(golden.expected);
  return answer.trim() === golden.expected;
}
