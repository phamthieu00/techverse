import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import type { Positions } from '../gpt/model';
import { EMPTY, type Report, type TrainingSpec } from '../gpt/trainer';

/** The lab “Train a GPT in your browser”: choose a model, train it for real, stop in time, and read its heads. */

export const CONTEXTS: readonly TrainingSpec['context'][] = [8, 16, 32, 64];
export const WIDTHS = [16, 24, 32, 48] as const;
export const HEADS = [1, 2, 4] as const;
export const LAYERS = [1, 2] as const;
export const POSITIONS: readonly Positions[] = ['none', 'learned', 'rotary'];
export const RATES = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1] as const;

export const TARGET = 25;
/** In billions of floating-point operations. */
export const BUDGET = 18;
export const GAZE = 0.6;
/** The cooling point is given in GFLOP as well; this value means that the rate never falls. */
export const NEVER = 20;
const COOLING = 5;
/** Beyond this nothing new happens, so the run ends by itself. */
const END = 40;

export interface PastRun {
  spec: TrainingSpec;
  rate: number;
  coolAt: number;
  gflop: number;
  right: number;
  validation: number;
}

export interface TinyState {
  spec: TrainingSpec;
  rate: number;
  coolAt: number;
  /** Counts up with every new model. */
  run: number;
  running: boolean;
  slow: boolean;
  report: Report;
  /** The head the learner points at. */
  pin: number | null;
  past: readonly PastRun[];
}

const FIRST: TrainingSpec = { context: 16, width: 48, heads: 1, layers: 1, positions: 'learned', causal: true, shift: 1 };
/** One setting that works; there are others. */
export const WORKING: TrainingSpec = { ...FIRST, context: 64, width: 32, heads: 4, positions: 'rotary' };

export function gflop(report: Report): number {
  return report.flops / 1e9;
}

export function rightCount(report: Report): number {
  return report.check?.right.filter(Boolean).length ?? 0;
}

/** The learning rate at this point of the run: it falls to a fifth once the cooling point is reached. */
export function rateAt(state: Pick<TinyState, 'rate' | 'coolAt'>, report: Report): number {
  return state.coolAt < NEVER && gflop(report) >= state.coolAt ? state.rate / COOLING : state.rate;
}

function remember(state: TinyState): readonly PastRun[] {
  const { report, spec, rate, coolAt } = state;
  if (!report.check) return state.past;
  const entry: PastRun = { spec, rate, coolAt, gflop: gflop(report), right: rightCount(report), validation: report.validation[report.validation.length - 1][1] };
  return [entry, ...state.past].slice(0, 6);
}

/** Another model: the weights of the old one are worth nothing for it, so the run starts again. */
export function rebuild(state: TinyState, change: Partial<TrainingSpec> = {}): TinyState {
  return { ...state, spec: { ...state.spec, ...change }, run: state.run + 1, running: false, report: EMPTY, pin: null, past: remember(state) };
}

/** Takes over a report. The run stops when the target is reached in time, when the budget is spent, and at the very end. */
export function progress(state: TinyState, run: number, report: Report): TinyState {
  if (run !== state.run) return state;
  const spent = gflop(state.report) <= BUDGET && gflop(report) > BUDGET;
  const reached = rightCount(state.report) < TARGET && translatesEnough(report) && gflop(report) <= BUDGET;
  return { ...state, report, running: state.running && !spent && !reached && gflop(report) < END };
}

function translatesEnough(report: Report): boolean {
  return rightCount(report) >= TARGET;
}

/** The head that looks most at the thing, as the check measured it. */
export function thingHead(report: Report): number | null {
  const gaze = report.check?.gaze;
  return gaze ? gaze.reduce((best, entry, i) => (entry.thing > gaze[best].thing ? i : best), 0) : null;
}

function goodRun(state: TinyState): TinyState {
  const wanted = { ...state, rate: 0.02, coolAt: 10 };
  const same = JSON.stringify(state.spec) === JSON.stringify(WORKING) && state.rate === 0.02 && gflop(state.report) < BUDGET;
  return { ...(same ? wanted : rebuild(wanted, WORKING)), running: !(same && translatesEnough(state.report)) };
}

export const TINY_TASK: Task<TinyState> = {
  id: 'tiny-gpt',
  scored: false,
  mode: 'state',
  brief: L(
    'This is a complete GPT, small enough to train in your browser. Every forward pass and every gradient is computed on this page. It reads a phrase book one character at a time and learns to write lines such as `small lamp = đèn nhỏ`. English puts the quality first and Vietnamese puts it last, so the model has to look back at the right word.\n\nThirty of the 150 phrases never occur in its text. It meets their words, but never together. Choose a model, train it, and get it to translate the unseen phrases before the compute budget is gone.',
    'Đây là một GPT hoàn chỉnh, đủ nhỏ để huấn luyện ngay trong trình duyệt. Mọi lần lan truyền xuôi và mọi gradient đều được tính trên trang này. Nó đọc một cuốn sổ từ, từng ký tự một, và học cách viết những dòng như `small lamp = đèn nhỏ`. Tiếng Anh đặt tính từ trước, tiếng Việt đặt sau, nên mô hình phải nhìn lại đúng từ.\n\nBa mươi trong số 150 cụm không bao giờ xuất hiện trong văn bản của nó. Nó gặp từng từ, nhưng chưa bao giờ gặp chúng đi cùng nhau. Hãy chọn một mô hình, huấn luyện nó, và làm cho nó dịch được các cụm chưa thấy trước khi hết ngân sách tính toán.',
  ),
  goals: [
    {
      id: 'phrases',
      text: L(`The model writes at least **${TARGET} of the 30** unseen phrases without a single wrong character.`, `Mô hình viết đúng ít nhất **${TARGET} trong 30** cụm chưa thấy, không sai một ký tự nào.`),
      hint: L(
        'The last Vietnamese word depends on the first English one, at the far end of the line. Does the model see that far? Does it know in which order the characters stand? Can it look at two words at once? And when the curves only tremble without falling, a smaller learning rate lets the weights settle.',
        'Từ tiếng Việt cuối cùng phụ thuộc vào từ tiếng Anh đầu tiên, ở tận đầu kia của dòng. Mô hình có thấy xa tới đó không? Nó có biết các ký tự đứng theo thứ tự nào không? Nó có nhìn được hai từ cùng lúc không? Và khi các đường cong chỉ rung mà không giảm nữa, learning rate nhỏ hơn sẽ giúp trọng số ổn định lại.',
      ),
      done: (state) => translatesEnough(state.report),
      show: goodRun,
    },
    {
      id: 'budget',
      text: L(`Training has used no more than **${BUDGET} GFLOP**, that is ${BUDGET} billion operations.`, `Việc huấn luyện dùng không quá **${BUDGET} GFLOP**, tức ${BUDGET} tỷ phép tính.`),
      hint: L(
        'Every character costs six operations per parameter, and the parameters grow with the square of the width. A model of width 48 gets about half as many steps out of the budget as one of width 32. Too small does not work either: watch what width 16 never learns.',
        'Mỗi ký tự tốn sáu phép tính cho mỗi tham số, và số tham số tăng theo bình phương độ rộng. Mô hình rộng 48 chỉ chạy được khoảng một nửa số bước so với mô hình rộng 32 trong cùng ngân sách. Nhỏ quá cũng không được: hãy xem độ rộng 16 mãi không học nổi điều gì.',
      ),
      done: (state) => state.report.step > 0 && gflop(state.report) <= BUDGET,
      show: goodRun,
    },
    {
      id: 'head',
      text: L(
        `Pin the head that finds the thing: from the space after \`=\` it puts at least **${GAZE * 100}%** of its attention on the second English word.`,
        `Ghim head tìm ra đồ vật: từ dấu cách sau \`=\`, nó đặt ít nhất **${GAZE * 100}%** attention lên từ tiếng Anh thứ hai.`,
      ),
      hint: L(
        'Set the reading character to the space right after `=`. The model is about to write the name of the thing. Go through the heads: over which one do the thick arcs end at the second English word? Try another phrase to make sure.',
        'Đặt ký tự đang đọc vào dấu cách ngay sau `=`. Mô hình sắp viết tên đồ vật. Xem lần lượt từng head: ở head nào các cung dày kết thúc tại từ tiếng Anh thứ hai? Thử thêm một cụm khác cho chắc.',
      ),
      done: ({ pin, report }) => pin !== null && (report.check?.gaze[pin]?.thing ?? 0) >= GAZE,
      show: (state) => ({ ...state, pin: thingHead(state.report) }),
    },
  ],
  debrief: L(
    'You have trained a transformer that generalises: it translates phrases it has never read, because it has learned the words and the change of order separately. Nobody told it to use one head for the thing and another for the quality. That division of labour came out of the gradient alone.\n\nThe same decisions return at every size. A context that is too short hides the evidence, a missing order cannot be learned away, a fixed budget has to be split between size and steps, and a falling learning rate brings the last improvement. Large models differ in scale and engineering, not in the loop you have just run.',
    'Bạn đã huấn luyện một transformer biết khái quát: nó dịch được những cụm chưa từng đọc, vì nó đã học riêng từng từ và học riêng việc đổi thứ tự. Không ai bảo nó dùng một head cho đồ vật và một head khác cho tính từ. Sự phân công đó tự nảy ra từ gradient.\n\nNhững quyết định này lặp lại ở mọi kích cỡ. Ngữ cảnh quá ngắn thì giấu mất bằng chứng, thiếu thứ tự thì học mãi cũng không bù được, ngân sách cố định phải chia giữa kích thước và số bước, và learning rate giảm dần mang lại cải thiện cuối cùng. Các mô hình lớn khác về quy mô và kỹ thuật vận hành, không khác ở vòng lặp bạn vừa chạy.',
  ),
  start: () => ({ spec: FIRST, rate: 0.005, coolAt: NEVER, run: 1, running: false, slow: false, report: EMPTY, pin: null, past: [] }),
};

const isOneOf = <T,>(value: unknown, allowed: readonly T[]): value is T => allowed.includes(value as T);

function specFrom(raw: unknown): TrainingSpec | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { context, width, heads, layers, positions } = raw as Record<string, unknown>;
  if (!isOneOf(context, CONTEXTS) || !isOneOf(width, WIDTHS) || !isOneOf(heads, HEADS) || !isOneOf(layers, LAYERS) || !isOneOf(positions, POSITIONS)) return null;
  return { context, width, heads, layers, positions, causal: true, shift: 1 };
}

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The choices and the list of runs survive a reload; the weights do not, they are quickly trained again. */
export const TINY_KEEP: Keep<TinyState> = {
  pack: ({ spec, rate, coolAt, past }) => ({ spec, rate, coolAt, past }),
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { spec, rate, coolAt, past } = raw as Record<string, unknown>;
    const known = specFrom(spec);
    if (!known || !isOneOf(rate, RATES) || !isAmount(coolAt) || !Array.isArray(past)) return null;
    const runs = past.flatMap((entry: unknown): PastRun[] => {
      const { spec: model, ...rest } = (entry ?? {}) as Record<string, unknown>;
      const was = specFrom(model);
      const { rate: r, coolAt: c, gflop: g, right, validation } = rest;
      return was && isAmount(r) && isAmount(c) && isAmount(g) && isAmount(right) && isAmount(validation) ? [{ spec: was, rate: r, coolAt: c, gflop: g, right, validation }] : [];
    });
    return { ...TINY_TASK.start(), spec: known, rate, coolAt: Math.min(NEVER, coolAt), past: runs.slice(0, 6) };
  },
};
