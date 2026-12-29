import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { BYTES, encode, train, type Digits, type Rules, type Tokenizer } from './bpe';
import { MEASURED, TEXT_IDS, TRAINING, type TextId } from './texts';

/** The lab “Train a tokenizer”: a small vocabulary has to serve three languages at once. */

export interface WorkshopState {
  /** How many times each training text counts. */
  weights: Record<TextId, number>;
  merges: number;
  rules: Rules;
}

export const MOST_MERGES = 600;
export const MERGE_STEP = 20;
export const MOST_WEIGHT = 4;
export const DIGITS: readonly Digits[] = ['runs', 'threes', 'single'];

/** The most tokens each sample may cost. */
export const LIMITS: Record<TextId, number> = { english: 125, vietnamese: 131, code: 118 };
export const MERGE_LIMIT = 320;

/** The same two words from two keyboards: once with finished letters, once with loose accents. */
export const TWO_WORDS = 'tiếng Việt';
export const ORDER_NUMBER = '20480617';

export interface Result {
  tokenizer: Tokenizer;
  costs: Record<TextId, number>;
  /** Tokens of the same words in composed and in decomposed form. */
  composed: readonly number[];
  decomposed: readonly number[];
  number: readonly number[];
}

function compute({ weights, merges, rules }: WorkshopState): Result {
  const tokenizer = train(TEXT_IDS.map((id) => ({ text: TRAINING[id], weight: weights[id] })), merges, rules);
  const cost = (id: TextId) => encode(MEASURED[id], tokenizer).length;
  return {
    tokenizer,
    costs: { english: cost('english'), vietnamese: cost('vietnamese'), code: cost('code') },
    composed: encode(TWO_WORDS.normalize('NFC'), tokenizer),
    decomposed: encode(TWO_WORDS.normalize('NFD'), tokenizer),
    number: encode(ORDER_NUMBER, tokenizer),
  };
}

// The goals and the page ask for the same result many times; training again each time would be slow.
let latest: { key: string; result: Result } | null = null;

export function resultOf(state: WorkshopState): Result {
  const key = JSON.stringify([TEXT_IDS.map((id) => state.weights[id]), state.merges, state.rules.normalize, state.rules.digits]);
  if (latest?.key !== key) latest = { key, result: compute(state) };
  return latest.result;
}

export const WORKSHOP_TASK: Task<WorkshopState> = {
  id: 'tokenizer-workshop',
  scored: false,
  mode: 'state',
  brief: L(
    'You train the tokenizer for a ticket office. Its customers write English and Vietnamese, and its tools read code. This is real byte-pair encoding: it starts with the 256 bytes, and each merge turns the most frequent neighbouring pair into a new token.\n\nThe vocabulary is small, so every merge that one language gets is missing in another. You decide how much each training text counts, how many merges there are, and what happens to accents and digits before the counting starts. The bill is made out for three samples that are not in the training texts.',
    'Bạn huấn luyện tokenizer cho một phòng vé. Khách viết tiếng Anh và tiếng Việt, còn các công cụ thì đọc code. Đây là byte-pair encoding thật: nó bắt đầu với 256 byte, và mỗi lần gộp biến cặp đứng cạnh nhau hay gặp nhất thành một token mới.\n\nBộ từ vựng nhỏ, nên mỗi lần gộp dành cho ngôn ngữ này là một lần gộp mất đi ở ngôn ngữ khác. Bạn quyết định mỗi văn bản huấn luyện nặng bao nhiêu, có bao nhiêu lần gộp, và dấu cùng chữ số được xử lý ra sao trước khi bắt đầu đếm. Hoá đơn được tính trên ba mẫu không nằm trong văn bản huấn luyện.',
  ),
  goals: [
    {
      id: 'costs',
      text: L(
        `All three samples stay within their limits: English **${LIMITS.english}** tokens, Vietnamese **${LIMITS.vietnamese}**, code **${LIMITS.code}**.`,
        `Cả ba mẫu nằm trong giới hạn: tiếng Anh **${LIMITS.english}** token, tiếng Việt **${LIMITS.vietnamese}**, code **${LIMITS.code}**.`,
      ),
      hint: L(
        'A text that counts twice as much gets its pairs chosen earlier. Vietnamese needs the most help, because most of its accented letters start as two or three bytes. Raise one weight at a time and watch what the other two bills do. The proportions matter, not the size of the numbers.',
        'Một văn bản được tính nặng gấp đôi thì các cặp của nó được chọn sớm hơn. Tiếng Việt cần giúp nhiều nhất, vì phần lớn chữ có dấu bắt đầu bằng hai hoặc ba byte. Mỗi lần chỉ tăng một trọng số và xem hai hoá đơn kia thay đổi ra sao. Quan trọng là tỷ lệ, không phải độ lớn của các con số.',
      ),
      done: (state) => TEXT_IDS.every((id) => resultOf(state).costs[id] <= LIMITS[id]),
      show: (state) => ({ ...state, weights: { english: 3, vietnamese: 4, code: 2 }, merges: MERGE_LIMIT }),
    },
    {
      id: 'size',
      text: L(`The vocabulary has at most **${BYTES + MERGE_LIMIT}** entries: ${BYTES} bytes and ${MERGE_LIMIT} merges.`, `Bộ từ vựng có nhiều nhất **${BYTES + MERGE_LIMIT}** mục: ${BYTES} byte và ${MERGE_LIMIT} lần gộp.`),
      hint: L('Each entry is one row in the embedding table and one in the output matrix of the model. Use the merges you may have, all of them, and no more.', 'Mỗi mục là một hàng trong bảng embedding và một hàng trong ma trận đầu ra của mô hình. Hãy dùng hết số lần gộp được phép, và không hơn.'),
      done: (state) => state.merges <= MERGE_LIMIT && state.merges > 0,
      show: (state) => ({ ...state, merges: MERGE_LIMIT }),
    },
    {
      id: 'forms',
      text: L(`“${TWO_WORDS}” costs the same tokens whichever keyboard it was typed on.`, `“${TWO_WORDS}” cho cùng những token dù được gõ từ bàn phím nào.`),
      hint: L('The two spellings look the same and consist of different characters. Something has to bring them to one form before the tokenizer sees them.', 'Hai cách gõ trông giống nhau nhưng gồm những ký tự khác nhau. Phải có gì đó đưa chúng về một dạng trước khi tokenizer nhìn thấy.'),
      done: (state) => resultOf(state).composed.join() === resultOf(state).decomposed.join(),
      show: (state) => ({ ...state, rules: { ...state.rules, normalize: true } }),
    },
    {
      id: 'digits',
      text: L(`In the order number ${ORDER_NUMBER} every digit is a token of its own, so that numbers can be compared place by place.`, `Trong mã đơn ${ORDER_NUMBER}, mỗi chữ số là một token riêng, để có thể so các số theo từng hàng.`),
      hint: L('Merges only happen inside a piece. If digits are cut apart before the counting, no pair of digits is ever counted.', 'Việc gộp chỉ xảy ra bên trong một mảnh. Nếu các chữ số được tách ra trước khi đếm, sẽ không có cặp chữ số nào được đếm.'),
      done: (state) => state.merges > 0 && resultOf(state).number.length === ORDER_NUMBER.length,
      show: (state) => ({ ...state, rules: { ...state.rules, digits: 'single' } }),
    },
  ],
  debrief: L(
    'The same message cost more than twice as many tokens in Vietnamese when the tokenizer had never seen the language, and nearly the same once the training text gave it a fair share. Price, speed and the usable length of the context all follow the token count, so this choice is felt by every customer.\n\nA tokenizer is fixed before the model is trained. Changing it later means training the embeddings again, so the training mix deserves the same care as the model. Two rules cost next to nothing and save much trouble: one Unicode form for all text, and digits that are cut the same way everywhere.',
    'Cùng một tin nhắn tốn gấp hơn hai lần số token khi viết bằng tiếng Việt nếu tokenizer chưa từng thấy ngôn ngữ này, và gần như ngang nhau khi văn bản huấn luyện dành cho nó phần xứng đáng. Giá tiền, tốc độ và độ dài ngữ cảnh dùng được đều đi theo số token, nên khách nào cũng cảm nhận được lựa chọn này.\n\nTokenizer được chốt trước khi huấn luyện mô hình. Đổi nó về sau nghĩa là phải huấn luyện lại embedding, nên tỷ lệ văn bản huấn luyện đáng được cân nhắc kỹ như chính mô hình. Có hai quy tắc gần như không tốn gì mà tránh được nhiều rắc rối: một dạng Unicode duy nhất cho mọi văn bản, và chữ số được cắt giống nhau ở mọi nơi.',
  ),
  start: () => ({ weights: { english: 3, vietnamese: 0, code: 1 }, merges: 200, rules: { normalize: false, digits: 'runs' } }),
};

export const WORKSHOP_KEEP: Keep<WorkshopState> = {
  pack: (state) => state,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { weights, merges, rules } = raw as { weights?: Record<string, unknown>; merges?: unknown; rules?: Record<string, unknown> };
    const isWhole = (value: unknown, most: number): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= most;
    const { english, vietnamese, code } = weights ?? {};
    const digits = DIGITS.find((name) => name === rules?.digits);
    if (!isWhole(english, MOST_WEIGHT) || !isWhole(vietnamese, MOST_WEIGHT) || !isWhole(code, MOST_WEIGHT) || !isWhole(merges, MOST_MERGES) || !digits) return null;
    return { weights: { english, vietnamese, code }, merges, rules: { normalize: rules?.normalize === true, digits } };
  },
};
