import { L, type LocalizedText } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { finish } from '../engine/job';
import { atNewPlant, DAYS, pipelineKey, plantDays, PUMPS, SPLITS, startTraining, type Pipeline, type PumpModel, type Report } from './pipeline';
import { PUMP_COLUMNS } from './world';

/** One installation at the new plant: what validation had promised, and what came of it. */
export interface Release {
  key: string;
  promised: number;
  plant: Report;
}

export interface PumpState extends Pipeline {
  /** The trained model of the current pipeline, or of the one before while training is under way. */
  model: PumpModel | null;
  releases: readonly Release[];
  /** What happened on every day of the last installation, as `plantDays` writes it. */
  days: string;
}

export const LIMITS = { gap: 0.08, useful: 0.45 };

export const honest = ({ promised, plant }: Release) => Math.abs(promised - plant.averagePrecision) <= LIMITS.gap;
export const useful = ({ plant }: Release) => plant.averagePrecision >= LIMITS.useful;

export const releaseOf = (model: PumpModel): Release => ({ key: model.key, promised: model.validation.averagePrecision, plant: atNewPlant(model) });

/** Installs the current pipeline. Nothing happens while it is still training or when it is what runs there already. */
export function release(state: PumpState): PumpState {
  const { model, releases } = state;
  return !model || model.key !== pipelineKey(state) || releases.at(-1)?.key === model.key ? state : { ...state, releases: [...releases, releaseOf(model)], days: plantDays(model) };
}

const installed = (state: PumpState, test: (last: Release) => boolean) => {
  const last = state.releases.at(-1);
  return last !== undefined && last.key === pipelineKey(state) && test(last);
};

/** What the result says about the way it was measured. */
export function verdictOn(entry: Release): LocalizedText {
  const gap = entry.promised - entry.plant.averagePrecision;
  if (honest(entry)) {
    return useful(entry)
      ? L('Validation and the new plant agree, and the alarms are worth acting on.', 'Validation và nhà máy mới khớp nhau, và các cảnh báo đáng để hành động.')
      : L('The report is honest now, and what it reports is a weak model. A column that carried real signal is missing.', 'Báo cáo giờ đã trung thực, và điều nó báo cáo là một mô hình yếu. Một cột mang tín hiệu thật đang bị thiếu.');
  }
  if (gap < 0) return L('The model does better than validation said. That is pleasant, but the report still cannot be trusted.', 'Mô hình làm tốt hơn validation nói. Dễ chịu đấy, nhưng báo cáo vẫn chưa tin được.');
  if (entry.plant.averagePrecision < 0.3) {
    return L(
      'Next to nothing is left. The model leaned on something that stands in the old records and is not there on the morning when the prediction is needed.',
      'Gần như chẳng còn gì. Mô hình đã dựa vào một thứ có trong hồ sơ cũ nhưng không có mặt vào buổi sáng cần dự đoán.',
    );
  }
  return L(
    'There is real signal, but validation promised far more. The rows it was tested on were easier than a pump the model has never met.',
    'Có tín hiệu thật, nhưng validation đã hứa nhiều hơn hẳn. Các dòng dùng để kiểm tra dễ hơn một chiếc máy bơm mà mô hình chưa gặp bao giờ.',
  );
}

export const START: Pipeline = { columns: [...PUMP_COLUMNS], join: 'nearest', split: 'rows' };

export const pumpTask: Task<PumpState> = {
  id: 'too-good-to-be-true',
  scored: true,
  mode: 'state',
  brief: L(
    'A waterworks trained a model on 60 days of sensor data from 80 pumps. Every morning it should say which pumps will fail within the next 7 days. The validation report was splendid: 99.75% of the rows right. So the model was installed at a new plant with 80 other pumps.\n\nThe first 60 days there are over. That makes 4,800 rows, one for each pump and morning. In 688 of them a failure lay within the next 7 days, and the model did not raise an alarm in a single one. There is no error in any log, and the code of the model is fine. Find out what the validation report has been measuring, repair the pipeline and install it again.\n\nLooking around is free. An installation that fails costs as much as a wrong answer.',
    'Một nhà máy nước huấn luyện mô hình trên 60 ngày dữ liệu cảm biến của 80 máy bơm. Mỗi sáng nó phải nói máy nào sẽ hỏng trong 7 ngày tới. Báo cáo validation thật tuyệt vời: đúng 99,75% số dòng. Thế là mô hình được lắp ở một nhà máy mới với 80 máy bơm khác.\n\n60 ngày đầu ở đó đã qua, tức 4.800 dòng, mỗi máy mỗi sáng một dòng. Ở 688 dòng trong số đó, máy sẽ hỏng trong vòng 7 ngày, vậy mà mô hình không cảnh báo được lấy một dòng nào. Không log nào có lỗi, và code của mô hình không sai. Hãy tìm xem báo cáo validation thật ra đã đo cái gì, sửa pipeline rồi lắp lại.\n\nXem xét thì miễn phí. Một lần lắp thất bại bị trừ điểm như một câu trả lời sai.',
  ),
  goals: [
    {
      id: 'honest',
      text: L(
        '**The report tells the truth.** At the new plant, the installed pipeline scores within 0.08 of what validation said (average precision).',
        '**Báo cáo nói thật.** Ở nhà máy mới, pipeline đã lắp đạt điểm lệch không quá 0,08 so với validation (average precision).',
      ),
      hint: L(
        'Ask two questions about the validation rows. Does every column hold the value it would have had on that very morning? And is such a row as new to the model as a pump it has never met?',
        'Hãy đặt hai câu hỏi về các dòng validation. Mỗi cột có mang đúng giá trị mà nó có vào chính buổi sáng đó không? Và một dòng như vậy có mới mẻ với mô hình như một máy bơm nó chưa từng gặp không?',
      ),
      done: (state) => installed(state, honest),
    },
    {
      id: 'useful',
      text: L(
        '**The model is worth having.** It reaches an average precision of at least 0.45 at the new plant. Guessing reaches 0.14 there.',
        '**Mô hình đáng có.** Nó đạt average precision ít nhất 0,45 ở nhà máy mới. Đoán mò ở đó đạt 0,14.',
      ),
      hint: L(
        'Do not throw out whatever looks important. In the view **Around a failure**, real signal rises slowly in the days before. Keep the columns that do this.',
        'Đừng vứt bỏ mọi thứ trông quan trọng. Trong khung **Quanh một lần hỏng**, tín hiệu thật tăng dần trong những ngày trước đó. Hãy giữ các cột như thế.',
      ),
      done: (state) => installed(state, useful),
    },
  ],
  debrief: L(
    'Two leaks were at work, and either one alone would have spoiled the report.\n\nThe first came from the join. For each morning it fetched the repair order **nearest in time**, and in the days before a failure the nearest order is the one written after it. The column `repair_minutes` carried the future. At the new plant the order of next Thursday does not exist yet. Joining only orders already closed removes the leak; so does dropping the column.\n\nThe second came from the split. Two mornings of the same pump look almost alike and share their label for days. With random rows, nearly every validation row had a twin from the day before or after in training, so the forest could recall instead of predict. Validation has to be as new to the model as production will be. Here that means pumps it has never seen.\n\nThe repaired model looks much worse on paper than the one that was right 99.75% of the time. It is the first one that has ever found a failing pump.',
    'Có hai chỗ rò rỉ, và chỉ riêng một trong hai cũng đủ làm hỏng báo cáo.\n\nChỗ thứ nhất đến từ phép join. Với mỗi buổi sáng, nó lấy lệnh sửa chữa **gần nhất về thời gian**, mà trong những ngày trước khi hỏng thì lệnh gần nhất chính là lệnh được viết sau đó. Cột `repair_minutes` mang theo tương lai. Ở nhà máy mới, lệnh sửa của thứ Năm tuần sau chưa hề tồn tại. Chỉ join các lệnh đã đóng thì hết rò rỉ; bỏ hẳn cột đó cũng vậy.\n\nChỗ thứ hai đến từ cách chia tập. Hai buổi sáng của cùng một máy trông gần như giống hệt và có chung nhãn suốt nhiều ngày. Khi chia dòng ngẫu nhiên, gần như mỗi dòng validation đều có một dòng song sinh của hôm trước hoặc hôm sau nằm trong tập huấn luyện, nên khu rừng chỉ cần nhớ lại thay vì dự đoán. Tập validation phải mới mẻ với mô hình đúng như production sẽ mới. Ở đây, điều đó có nghĩa là những máy bơm nó chưa từng thấy.\n\nTrên giấy, mô hình đã sửa trông kém hơn nhiều so với cái đúng 99,75%. Nhưng nó là mô hình đầu tiên từng tìm ra một máy bơm sắp hỏng.',
  ),
  start: () => {
    const model = finish(startTraining({ ...START, columns: [...START.columns] }));
    return { ...model.pipeline, model, releases: [releaseOf(model)], days: plantDays(model) };
  },
};

const share = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1 + 1e-9;

export const pumpKeep: Keep<PumpState> = {
  pack: ({ columns, join, split, releases, days }) => ({ columns, join, split, releases, days }),
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { columns, join, split, releases, days } = raw as Record<string, unknown>;
    const kept = PUMP_COLUMNS.filter((name) => Array.isArray(columns) && columns.includes(name));
    const way = SPLITS.find((id) => id === split);
    if (kept.length === 0 || !way || (join !== 'nearest' && join !== 'past') || !Array.isArray(releases)) return null;
    if (typeof days !== 'string' || days.length !== PUMPS * DAYS || /[^0-3]/.test(days)) return null;
    const known = releases.every(
      (entry: Partial<Release> | null) =>
        typeof entry?.key === 'string' && share(entry.promised) && share(entry.plant?.averagePrecision) && share(entry.plant.base) && share(entry.plant.accuracy) && [entry.plant.rows, ...Object.values(entry.plant.confusion ?? {})].every((count) => Number.isInteger(count)) && Object.keys(entry.plant.confusion ?? {}).length === 4,
    );
    return known ? { columns: kept, join, split: way, model: null, releases: releases as Release[], days } : null;
  },
};
