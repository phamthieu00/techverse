import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../bench';
import { centred, offCentre, read, startTraining, trainOn, type Augment, type ModelId, type Training } from './classifier';
import { drawGlyph, GLYPHS, PLAIN, SIZE, type Glyph } from './glyphs';
import { blank, type Img } from './image';

/** The state of the classifier bench, its goals, and what survives a reload. */

export interface ClassifierState {
  model: ModelId;
  how: Augment;
  steps: number;
  /** The last run, or the one under way. */
  training: Training | null;
  running: boolean;
  pad: Img;
  /** The sign the learner means to draw. */
  meant: Glyph;
}

export const STEP_CHOICES = [150, 300, 600] as const;

export function startClassifier(): ClassifierState {
  return { model: 'linear', how: { shift: 0, mirror: false }, steps: 150, training: null, running: false, pad: blank(SIZE), meant: 'left' };
}

export function beginRun(state: ClassifierState): ClassifierState {
  return { ...state, training: startTraining(state.model, state.how, state.steps), running: true };
}

/** One frame's worth of training. */
export function continueRun(state: ClassifierState, batches: number): ClassifierState {
  if (!state.running || !state.training) return state;
  const training = trainOn(state.training, batches);
  return { ...state, training, running: training.score === null };
}

function finishedRun(state: ClassifierState, model: ModelId, how: Augment, steps: number): ClassifierState {
  const begun = beginRun({ ...state, model, how, steps });
  return continueRun(begun, steps);
}

/** A drawing counts as moved from 2 pixels on. */
export function isMoved(pad: Img): boolean {
  const { dx, dy } = offCentre(pad);
  return Math.max(Math.abs(dx), Math.abs(dy)) >= 2;
}

/** The same strokes are read as meant in the middle, and as something else where they were drawn. */
function fooled({ training, pad, meant }: ClassifierState): boolean {
  if (!training?.score || !isMoved(pad)) return false;
  return read(training, centred(pad)).glyph === meant && read(training, pad).glyph !== meant;
}

export const GOALS = { centred: 0.95, moved: 0.9, weakest: 0.8, sure: 0.8 };

function readsAnywhere({ training }: ClassifierState): boolean {
  const score = training?.score;
  return Boolean(score && score.centred >= GOALS.centred && score.moved >= GOALS.moved && Math.min(...score.perGlyph) >= GOALS.weakest);
}

const corner = (glyph: Glyph): Img => drawGlyph(glyph, { ...PLAIN, radius: 3.6, dx: -3, dy: -3 });

/** The first sign that a model gets right in the middle and wrong in a corner. */
function trickSign(state: ClassifierState): ClassifierState {
  const tried = GLYPHS.flatMap((glyph) => [[-3, -3], [3, 3], [3, -3], [-3, 3]].map(([dx, dy]) => ({ ...state, meant: glyph, pad: drawGlyph(glyph, { ...PLAIN, radius: 3.6, dx, dy }) })));
  return tried.find(fooled) ?? state;
}

export const classifierTask: Task<ClassifierState> = {
  id: 'glyph-classifier',
  scored: false,
  mode: 'steps',
  brief: L(
    'A model learns six signs from 240 small pictures, here in your browser. In every training picture the sign stands in the middle. The people who use the model will not be that tidy.\n\nTrain, look at the two exams, draw signs of your own and find out what the model really learned. Then change the training until the place no longer matters.',
    'Một mô hình học sáu ký hiệu từ 240 ảnh nhỏ, ngay trong trình duyệt của bạn. Trong mọi ảnh huấn luyện, ký hiệu đều nằm ở giữa. Người dùng mô hình thì sẽ không ngay ngắn như vậy.\n\nHãy huấn luyện, xem hai bài kiểm tra, tự vẽ ký hiệu của bạn và tìm hiểu mô hình thực sự đã học điều gì. Sau đó thay đổi cách huấn luyện cho tới khi vị trí không còn quan trọng.',
  ),
  start: startClassifier,
  goals: [
    {
      id: 'learned',
      text: L('Train a model that reads at least **95%** of new signs that stand in the middle.', 'Huấn luyện một mô hình đọc đúng ít nhất **95%** ký hiệu mới nằm ở giữa.'),
      hint: L('The settings are fine as they are. Press **Train** and wait for the exams.', 'Các thiết lập hiện tại là đủ. Bấm **Huấn luyện** rồi chờ kết quả kiểm tra.'),
      done: ({ training }) => (training?.score?.centred ?? 0) >= GOALS.centred,
      show: (state) => finishedRun(state, 'linear', { shift: 0, mirror: false }, 150),
    },
    {
      id: 'fooled',
      text: L('Fool it with one drawing: the model reads your sign when it stands in the middle, and reads something else when the same strokes are **at least 2 pixels away**.', 'Đánh lừa nó bằng một hình vẽ: mô hình đọc đúng ký hiệu của bạn khi nằm ở giữa, và đọc ra thứ khác khi chính các nét đó **lệch đi ít nhất 2 pixel**.'),
      hint: L('Say which sign you mean, draw it, and check that the model agrees. Then push the drawing towards a corner with the arrow buttons.', 'Chọn ký hiệu bạn định vẽ, vẽ nó, và kiểm tra rằng mô hình đồng ý. Sau đó đẩy hình vẽ về phía một góc bằng các nút mũi tên.'),
      done: fooled,
      show: (state) => trickSign(state.training?.score ? state : finishedRun(state, 'linear', { shift: 0, mirror: false }, 150)),
    },
    {
      id: 'anywhere',
      text: L('Train a model that reads at least **90%** of the moved signs and **no single sign below 80%**, and still 95% in the middle.', 'Huấn luyện một mô hình đọc đúng ít nhất **90%** ký hiệu bị dời chỗ, **không ký hiệu nào dưới 80%**, và vẫn đạt 95% ở giữa.'),
      hint: L('The model has to see moved signs in training, and it needs an architecture that can use them. Look at the results per sign: one kind of augmentation changes what an arrow means.', 'Mô hình phải được thấy các ký hiệu dời chỗ khi huấn luyện, và cần một kiến trúc tận dụng được chúng. Hãy xem kết quả theo từng ký hiệu: có một kiểu augmentation làm đổi nghĩa của mũi tên.'),
      done: readsAnywhere,
      show: (state) => finishedRun(state, 'cnn', { shift: 4, mirror: false }, 600),
    },
    {
      id: 'arrow',
      text: L('Draw an **arrow** at least 2 pixels away from the middle, and have it read correctly with **80% or more**.', 'Vẽ một **mũi tên** lệch khỏi tâm ít nhất 2 pixel, và để nó được đọc đúng với xác suất **từ 80% trở lên**.'),
      hint: L('Leave some space around the arrow, so that no line runs out of the picture. A long shaft and an open head help.', 'Chừa một ít khoảng trống quanh mũi tên để không nét nào chạy ra ngoài ảnh. Thân dài và đầu mũi tên mở rộng sẽ dễ đọc hơn.'),
      done: ({ training, pad, meant }) => {
        if (!training?.score || !isMoved(pad) || (meant !== 'left' && meant !== 'right')) return false;
        const { glyph, chance } = read(training, pad);
        return glyph === meant && chance >= GOALS.sure;
      },
      show: (state) => ({ ...(readsAnywhere(state) ? state : finishedRun(state, 'cnn', { shift: 4, mirror: false }, 600)), meant: 'left', pad: corner('left') }),
    },
  ],
  debrief: L(
    'Both models passed the first exam, because it was drawn from the same tidy pictures as the training set. The linear model holds one template per sign and compares pixel by pixel, so a sign that moves meets the wrong template. The CNN looks for strokes everywhere, but its last layer still learned **where** the strokes were.\n\nShifting the training pictures taught the CNN that the place does not matter. The linear model could not use the same lesson: one template cannot fit 81 positions. And mirroring, which is harmless for photos of cats, told both that left and right are the same thing. Augmentation is a statement about what may change without changing the answer.',
    'Cả hai mô hình đều qua bài kiểm tra đầu tiên, vì đề được lấy từ cùng loại ảnh ngay ngắn như tập huấn luyện. Mô hình tuyến tính giữ một khuôn mẫu cho mỗi ký hiệu và so từng pixel, nên ký hiệu dời chỗ sẽ gặp nhầm khuôn. CNN tìm nét ở mọi nơi, nhưng lớp cuối của nó vẫn học cả việc các nét nằm **ở đâu**.\n\nDời các ảnh huấn luyện đã dạy CNN rằng vị trí không quan trọng. Mô hình tuyến tính không tận dụng được bài học đó: một khuôn mẫu không thể khớp với 81 vị trí. Còn phép lật gương, vốn vô hại với ảnh con mèo, lại dạy cả hai rằng trái và phải là một. Augmentation là lời khẳng định về những gì được phép thay đổi mà không làm đổi đáp án.',
  ),
};

/** Trained weights are not stored: a reload trains again with the same settings, which gives the same model. */
export const keepClassifier: Keep<ClassifierState> = {
  pack: ({ model, how, steps, pad, meant, training }) => ({ model, how, steps, meant, pad: [...pad.data], trained: training?.score ? { model: training.model, how: training.how, total: training.total } : null }),
  unpack(raw) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { model, how, steps, pad, meant, trained } = raw as Record<string, unknown>;
    if (!isModel(model) || !isAugment(how) || !isSteps(steps) || !GLYPHS.includes(meant as Glyph)) return null;
    if (!Array.isArray(pad) || pad.length !== SIZE * SIZE || !pad.every((value) => typeof value === 'number' && value >= 0 && value <= 1)) return null;
    const state: ClassifierState = { model, how, steps, meant: meant as Glyph, pad: { w: SIZE, h: SIZE, data: Float64Array.from(pad as number[]) }, training: null, running: false };
    if (typeof trained !== 'object' || trained === null) return state;
    const last = trained as Record<string, unknown>;
    if (!isModel(last.model) || !isAugment(last.how) || !isSteps(last.total)) return state;
    return { ...state, training: startTraining(last.model, last.how, last.total), running: true };
  },
};

const isModel = (value: unknown): value is ModelId => value === 'linear' || value === 'cnn';
const isSteps = (value: unknown): value is number => STEP_CHOICES.some((choice) => choice === value);

function isAugment(value: unknown): value is Augment {
  if (typeof value !== 'object' || value === null) return false;
  const { shift, mirror } = value as Record<string, unknown>;
  return Number.isInteger(shift) && (shift as number) >= 0 && (shift as number) <= 4 && typeof mirror === 'boolean';
}
