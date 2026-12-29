import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { num, say } from '../../../text';
import { examine, trainStep, workPerInput, type Mixture, type MixtureConfig } from './moe';

/** The lab “Share the work among experts”: accuracy, work per input and an even load pull in different directions. */

export const EXPERTS = [1, 2, 4, 8] as const;
export const WIDTHS = [4, 8, 16] as const;
export const ACTIVE = [1, 2] as const;
export const BALANCES = [0, 0.01, 0.03, 0.1, 0.3, 1] as const;

export const STEPS = 3000;
/** Steps between two exams. */
const EXAM_EVERY = 50;
const RATE = 0.01;

export const ERROR_LIMIT = 0.12;
export const WORK_LIMIT = 35;
export const LOAD_LIMIT = 0.35;

export interface Report {
  step: number;
  /** Error at every exam. */
  curve: readonly (readonly [number, number])[];
  share: readonly number[];
}

export const EMPTY: Report = { step: 0, curve: [], share: [] };

export interface ExpertsState {
  config: MixtureConfig;
  /** Counts the models that were started; weights belong to one of them. */
  run: number;
  running: boolean;
  report: Report;
}

/** Trains one step, with an exam now and then. Returns the new report when there was one. */
export function advanceTraining(mixture: Mixture, report: Report): Report | null {
  if (mixture.step >= STEPS) return null;
  trainStep(mixture, mixture.step >= STEPS * 0.75 ? RATE / 5 : RATE);
  if (mixture.step % EXAM_EVERY !== 0) return null;
  const { error, share } = examine(mixture);
  return { step: mixture.step, curve: [...report.curve, [mixture.step, error]], share };
}

export const errorOf = ({ curve }: Report) => (curve.length > 0 ? curve[curve.length - 1][1] : null);
export const busiestOf = ({ share }: Report) => share.reduce((most, part) => Math.max(most, part), 0);
export const isTrained = (report: Report) => report.step >= STEPS;

export function rebuild(state: ExpertsState, change: Partial<MixtureConfig> = {}): ExpertsState {
  const config = { ...state.config, ...change };
  return { config: { ...config, active: Math.min(config.active, config.experts) }, run: state.run + 1, running: false, report: EMPTY };
}

export const WORKING: MixtureConfig = { experts: 4, width: 8, active: 1, balance: 0.3 };

function trainWorking(state: ExpertsState): ExpertsState {
  const same = JSON.stringify(state.config) === JSON.stringify(WORKING);
  return same ? { ...state, running: !isTrained(state.report) } : { ...rebuild(state, WORKING), running: true };
}

export const EXPERTS_TASK: Task<ExpertsState> = {
  id: 'expert-switchboard',
  scored: false,
  mode: 'state',
  brief: L(
    'This is a mixture of experts, small enough to see through. Its inputs are points on a square instead of words, and it learns the height of a landscape above each point. A **router** looks at the point and picks the expert that computes. Nobody tells the experts which part is theirs: router and experts learn together, live on this page.\n\nTwo of three inputs come from one busy corner, as a few common words make up much of every text. In a real system each expert sits on its own hardware, and everybody waits for the busiest one. Find a mixture that is accurate, cheap for each input and evenly loaded.',
    'Đây là một mixture of experts đủ nhỏ để nhìn thấu. Đầu vào của nó là các điểm trên một hình vuông thay vì các từ, và nó học độ cao của một địa hình tại mỗi điểm. **Router** nhìn vào điểm đó rồi chọn expert sẽ tính. Không ai bảo các expert phần nào là của mình: router và các expert cùng học, ngay trên trang này.\n\nCứ ba đầu vào thì hai cái đến từ một góc đông đúc, giống như một ít từ phổ biến chiếm phần lớn mọi văn bản. Trong hệ thống thật, mỗi expert nằm trên phần cứng riêng, và tất cả phải chờ expert bận nhất. Hãy tìm một hỗn hợp vừa chính xác, vừa rẻ cho mỗi đầu vào, vừa chia tải đều.',
  ),
  goals: [
    {
      id: 'error',
      text: say('After {steps} steps the mean error is at most **{limit}**.', 'Sau {steps} bước, sai số trung bình nhiều nhất là **{limit}**.', { steps: num(STEPS), limit: num(ERROR_LIMIT, 2) }),
      hint: L(
        'An expert with few neurons can only fold a sheet of paper a few times. It copes if its part of the landscape is small. More experts give each of them a smaller part, but each also sees fewer examples.',
        'Một expert ít nơ-ron chỉ gấp được tờ giấy vài lần. Nó vẫn làm được nếu phần địa hình của nó nhỏ. Nhiều expert hơn thì phần của mỗi expert nhỏ hơn, nhưng mỗi expert cũng thấy ít ví dụ hơn.',
      ),
      done: ({ report }) => isTrained(report) && (errorOf(report) ?? 1) <= ERROR_LIMIT,
      show: trainWorking,
    },
    {
      id: 'work',
      text: L(`One input costs at most **${WORK_LIMIT}** multiplications, router included.`, `Một đầu vào tốn nhiều nhất **${WORK_LIMIT}** phép nhân, kể cả router.`),
      hint: L(
        'Only the active experts compute, so the number of experts hardly matters here: each adds two multiplications for the router. The width and the number of active experts matter.',
        'Chỉ các expert được chọn mới tính, nên số expert gần như không ảnh hưởng: mỗi expert chỉ thêm hai phép nhân cho router. Độ rộng và số expert được chọn mới là điều đáng kể.',
      ),
      done: ({ config }) => workPerInput(config) <= WORK_LIMIT,
      show: trainWorking,
    },
    {
      id: 'load',
      text: L(`The busiest expert gets at most **${LOAD_LIMIT * 100}%** of the inputs at the end.`, `Khi kết thúc, expert bận nhất nhận nhiều nhất **${LOAD_LIMIT * 100}%** số đầu vào.`),
      hint: L(
        'An expert that is a little better at the start gets more inputs, learns more and becomes better still. The balance loss works against this. Too much of it forces the router to split the inputs evenly even where one expert should keep them.',
        'Expert nào nhỉnh hơn một chút lúc đầu sẽ nhận nhiều đầu vào hơn, học được nhiều hơn và lại càng giỏi hơn. Balance loss chống lại điều này. Quá nhiều thì router buộc phải chia đều cả ở những chỗ mà một expert nên giữ trọn.',
      ),
      done: ({ report }) => isTrained(report) && busiestOf(report) <= LOAD_LIMIT,
      show: trainWorking,
    },
  ],
  debrief: L(
    'You have built a model that holds several times more parameters than it uses for one input. That is the bargain of a mixture of experts: arithmetic is saved, memory is not.\n\nThe borders on the map came out of the training. In language models the division is usually less tidy than people hope; experts tend to specialise in kinds of tokens rather than in subjects. The balance loss is needed for the same reason as here, and recent models also use other means, for example a small correction of the scores that follows the measured load.',
    'Bạn đã dựng một mô hình chứa số tham số gấp nhiều lần số nó dùng cho một đầu vào. Đó là cuộc mặc cả của mixture of experts: tiết kiệm được phép tính, không tiết kiệm được bộ nhớ.\n\nCác ranh giới trên bản đồ tự hình thành trong lúc huấn luyện. Ở mô hình ngôn ngữ, sự phân chia thường không gọn gàng như người ta mong: expert có xu hướng chuyên về loại token hơn là về chủ đề. Balance loss cần thiết vì cùng lý do như ở đây, và các mô hình gần đây còn dùng cách khác, chẳng hạn chỉnh nhẹ điểm số theo tải đo được.',
  ),
  start: () => ({ config: { experts: 1, width: 8, active: 1, balance: 0 }, run: 1, running: false, report: EMPTY }),
};

/** The choices survive a reload; the weights are trained again in seconds. */
export const EXPERTS_KEEP: Keep<ExpertsState> = {
  pack: ({ config }) => config,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const saved = raw as Record<string, unknown>;
    const experts = EXPERTS.find((value) => value === saved.experts);
    const width = WIDTHS.find((value) => value === saved.width);
    const active = ACTIVE.find((value) => value === saved.active);
    const balance = BALANCES.find((value) => value === saved.balance);
    if (experts === undefined || width === undefined || active === undefined || balance === undefined || active > experts) return null;
    return { ...EXPERTS_TASK.start(), config: { experts, width, active, balance } };
  },
};
