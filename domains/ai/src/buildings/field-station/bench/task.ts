import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { CUSTOMER_COLUMNS, type CustomerColumn } from '../engine/customers';
import { finish } from '../engine/job';
import { judge, LEVELS, MODELS, setupKey, startFit, type Fit, type ModelId, type Verdict } from './fit';

export interface Opened extends Verdict {
  /** Which model was judged. */
  key: string;
  model: ModelId;
  level: number;
}

export interface BenchState {
  columns: readonly CustomerColumn[];
  share: number;
  model: ModelId;
  /** Chosen level of complexity, remembered for each family. */
  levels: Record<ModelId, number>;
  /** The finished training run. While another one is under way this is the last one, and its key tells them apart. */
  fit: Fit | null;
  testNumber: number;
  opened: readonly Opened[];
}

export const LEAK: CustomerColumn = 'win_back_emails';
export const NOISE: CustomerColumn = 'account_no_end';
export const SHARES = { from: 50, to: 90, step: 5 };
export const TARGET = { score: 0.8, error: 0.03, trainAtLeast: 0.99, gap: 0.25 };

const levelOf = (state: BenchState) => state.levels[state.model];
export const modelKey = (state: BenchState) => `${setupKey(state)}|${levelOf(state)}`;

/** The scores of the model as it is set now, or null while it is still training. */
export function currentScores(state: BenchState) {
  const { fit } = state;
  return fit && fit.key === setupKey(state) ? { train: fit.train[levelOf(state)], validation: fit.validation[levelOf(state)] } : null;
}

function goodEnough(state: BenchState): boolean {
  const scores = currentScores(state);
  return scores !== null && !state.columns.includes(LEAK) && scores.validation.value >= TARGET.score && scores.validation.error <= TARGET.error;
}

export function openTest(state: BenchState): BenchState {
  const { fit } = state;
  const key = modelKey(state);
  if (!fit || fit.key !== setupKey(state) || state.opened.some((entry) => entry.key === key)) return state;
  return { ...state, opened: [...state.opened, { key, model: state.model, level: levelOf(state), ...judge(fit, levelOf(state), state.testNumber) }] };
}

export function newTestSet(state: BenchState): BenchState {
  return { ...state, testNumber: state.testNumber + 1, opened: [] };
}

/** Trains whatever is set now, all at once. */
export function trained(state: BenchState): BenchState {
  return state.fit?.key === setupKey(state) ? state : { ...state, fit: finish(startFit(state)) };
}

const without = (state: BenchState, ...names: CustomerColumn[]): BenchState => ({ ...state, columns: CUSTOMER_COLUMNS.filter((name) => !names.includes(name)) });

/** Which of the opened models did best on the test set, once there is more than one. */
export function bestOpened({ opened }: BenchState): Opened | null {
  return opened.length < 2 ? null : opened.reduce((best, entry) => (entry.test.value > best.test.value ? entry : best));
}

export const benchTask: Task<BenchState> = {
  id: 'model-bench',
  scored: false,
  mode: 'steps',
  brief: L(
    'A subscription service wants to know which customers will leave within the next 30 days, so that it can call them in time. You have 2,000 customers from the past, with the answer. Everything on this bench is trained in your browser, on exactly the rows and columns you choose.\n\nThe score is ROC-AUC: the chance that a customer who left gets a higher number than one who stayed. 0.5 is a coin, 1 is perfect.',
    'Một dịch vụ thuê bao muốn biết khách hàng nào sẽ rời đi trong 30 ngày tới để kịp gọi cho họ. Bạn có 2.000 khách hàng trong quá khứ, kèm đáp án. Mọi thứ trên bàn này được huấn luyện ngay trong trình duyệt của bạn, trên đúng những dòng và cột bạn chọn.\n\nĐiểm số là ROC-AUC: xác suất để một khách đã rời đi nhận con số cao hơn một khách ở lại. 0,5 là tung đồng xu, 1 là hoàn hảo.',
  ),
  goals: [
    {
      id: 'leak',
      text: L(
        'The first tree asks three questions and scores 0.97 on validation. Nobody predicts people that well. Find the column that was not known on the day of the prediction and take it out. Keep at least five of the others.',
        'Cây đầu tiên chỉ hỏi ba câu mà đạt 0,97 trên tập validation. Không ai dự đoán con người giỏi đến thế. Hãy tìm cột chưa thể biết được vào ngày dự đoán và bỏ nó ra. Giữ lại ít nhất năm cột khác.',
      ),
      hint: L('The panel **What each column is worth** shows which column the model lives on. Then read in the list of columns when that column gets its value.', 'Khung **Mỗi cột đáng giá bao nhiêu** cho thấy mô hình sống nhờ cột nào. Sau đó xem trong danh sách cột: cột ấy nhận giá trị lúc nào.'),
      done: (state) => currentScores(state) !== null && !state.columns.includes(LEAK) && state.columns.length >= 5,
      show: (state) => trained(without(state, LEAK)),
    },
    {
      id: 'memorise',
      text: L(
        'Now build a model that learns its rows by heart: a training score of at least 0.99, and a validation score at least 0.25 below it.',
        'Giờ hãy tạo một mô hình học thuộc lòng các dòng của nó: điểm huấn luyện ít nhất 0,99, còn điểm validation thấp hơn ít nhất 0,25.',
      ),
      hint: L('Two families can be pushed that far: a single tree without a limit on its depth, and nearest neighbours when only the very nearest one is asked.', 'Có hai họ mô hình đi xa được đến thế: một cây đơn lẻ không giới hạn độ sâu, và láng giềng gần nhất khi chỉ hỏi đúng một người gần nhất.'),
      done: (state) => {
        const scores = currentScores(state);
        return scores !== null && scores.train.value >= TARGET.trainAtLeast && scores.train.value - scores.validation.value >= TARGET.gap;
      },
      show: (state) => trained({ ...state, model: 'tree', levels: { ...state.levels, tree: LEVELS.tree.length - 1 } }),
    },
    {
      id: 'noise',
      text: L(
        'Compare the two bars of each column for this tree. One column was used a lot while the tree grew, and validation hardly notices when it is shuffled. Take that column out too, and keep at least five of the others.',
        'Hãy so hai thanh của từng cột ở cây này. Có một cột được dùng nhiều khi cây lớn lên, nhưng tập validation gần như không nhận ra khi cột ấy bị xáo trộn. Bỏ nốt cột đó, và giữ ít nhất năm cột khác.',
      ),
      hint: L('Ask yourself how the column could possibly cause anyone to leave. A deep tree finds a use for any number that differs from row to row.', 'Hãy tự hỏi làm sao cột đó có thể khiến ai rời đi. Một cây sâu tìm ra cách dùng bất kỳ con số nào khác nhau giữa các dòng.'),
      done: (state) => currentScores(state) !== null && !state.columns.includes(LEAK) && !state.columns.includes(NOISE) && state.columns.length >= 5,
      show: (state) => trained(without(state, LEAK, NOISE)),
    },
    {
      id: 'balance',
      text: L(
        'Find a model worth using: a validation score of at least 0.80 that you can rely on, with a standard error of at most 0.030.',
        'Tìm một mô hình đáng dùng: điểm validation ít nhất 0,80 và đáng tin cậy, với sai số chuẩn không quá 0,030.',
      ),
      hint: L(
        'The standard error shrinks when more customers validate, and every one of them is missing from the training. As for the score: who leaves depends on two columns **together**, which one straight line cannot express and one tree says only roughly.',
        'Sai số chuẩn nhỏ lại khi có nhiều khách hàng hơn trong tập validation, và mỗi người ở đó là một người thiếu trong tập huấn luyện. Còn về điểm số: ai rời đi phụ thuộc vào hai cột **cùng lúc**, điều mà một đường thẳng không diễn tả được và một cây đơn lẻ chỉ nói được đại khái.',
      ),
      done: goodEnough,
      show: (state) => trained({ ...without(state, LEAK, NOISE), share: 75, model: 'forest', levels: { ...state.levels, forest: 6 } }),
    },
    {
      id: 'test',
      text: L(
        'Open the test set for this model. It has to be the only model this test set has ever judged. If you have opened it for others, collect a new one first.',
        'Mở tập test cho mô hình này. Nó phải là mô hình duy nhất mà tập test này từng chấm. Nếu bạn đã mở nó cho mô hình khác, hãy thu thập một tập mới trước.',
      ),
      hint: L('Settle on the model first, by its validation score alone. Then press **Open the test set** once.', 'Hãy chốt mô hình trước, chỉ dựa vào điểm validation. Sau đó bấm **Mở tập test** đúng một lần.'),
      done: (state) => goodEnough(state) && state.opened.length === 1 && state.opened[0].key === modelKey(state),
      show: (state) => {
        const ready = goodEnough(state) ? state : trained({ ...without(state, LEAK, NOISE), share: 75, model: 'forest', levels: { ...state.levels, forest: 6 } });
        const only = ready.opened.every((entry) => entry.key === modelKey(ready));
        return openTest(only ? ready : newTestSet(ready));
      },
    },
  ],
  debrief: L(
    'The test score is the one number you may repeat to other people, because nothing was chosen with its help. Compare it with the line below it: 4,000 further customers from the same world, whom no model on this bench has seen.\n\nNotice the training score of the winning forest. It is close to 1, like that of the tree that learned by heart, and yet the forest is the better model. A gap between training and validation is a reason to look closer. Which model to take is decided by validation alone.',
    'Điểm test là con số duy nhất bạn có thể đem nói với người khác, vì chưa có lựa chọn nào dựa vào nó. Hãy so với dòng ngay dưới: 4.000 khách hàng khác của cùng thế giới này, mà không mô hình nào trên bàn từng thấy.\n\nHãy để ý điểm huấn luyện của khu rừng thắng cuộc. Nó gần bằng 1, giống cái cây học thuộc lòng, vậy mà khu rừng lại là mô hình tốt hơn. Khoảng cách giữa điểm huấn luyện và điểm validation là lý do để xem kỹ hơn. Còn chọn mô hình nào thì chỉ tập validation quyết định.',
  ),
  start: () => ({
    columns: [...CUSTOMER_COLUMNS],
    share: 90,
    model: 'tree',
    levels: { logistic: 4, neighbours: 5, tree: 2, forest: 2 },
    fit: null,
    testNumber: 0,
    opened: [],
  }),
};

const isNumber = (value: unknown, low: number, high: number): value is number => Number.isInteger(value) && (value as number) >= low && (value as number) <= high;

/** Only the settings are stored. The model is trained again after a reload, and gives the same scores. */
export const benchKeep: Keep<BenchState> = {
  pack: ({ columns, share, model, levels, testNumber, opened }) => ({ columns, share, model, levels, testNumber, opened }),
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { columns, share, model, levels, testNumber, opened } = raw as Record<string, unknown>;
    const kept = CUSTOMER_COLUMNS.filter((name) => Array.isArray(columns) && columns.includes(name));
    const family = MODELS.find((id) => id === model);
    const chosen = levels as Record<string, unknown> | null;
    if (kept.length < 2 || !family || !isNumber(share, SHARES.from, SHARES.to) || !isNumber(testNumber, 0, 1_000) || !Array.isArray(opened) || typeof chosen !== 'object' || chosen === null) return null;
    if (!MODELS.every((id) => isNumber(chosen[id], 0, LEVELS[id].length - 1))) return null;
    const known = opened.every((entry: Partial<Opened> | null) => typeof entry?.key === 'string' && MODELS.some((id) => id === entry.model && isNumber(entry.level, 0, LEVELS[id].length - 1)) && [entry.test, entry.later].every((auc) => Number.isFinite(auc?.value) && Number.isFinite(auc?.error)));
    return known ? { columns: kept, share, model: family, levels: chosen as Record<ModelId, number>, fit: null, testNumber, opened: opened as Opened[] } : null;
  },
};
