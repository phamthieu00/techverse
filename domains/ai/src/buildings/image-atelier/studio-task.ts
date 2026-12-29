import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../bench';
import { PIXELS, TRAINING } from './diffusion';
import { GLYPHS, SIZE, type Glyph } from './glyphs';
import { finishBatch, inCommon, startBatch, workOn, type Batch, type Settings } from './studio';

/** The state of the diffusion studio, its goals, and what survives a reload. */

export interface StudioState {
  settings: Settings;
  repair: { on: boolean; source: number; hidden: readonly boolean[] };
  batch: Batch | null;
  running: boolean;
  /** A finished batch put aside to compare with. */
  pinned: Batch | null;
}

export const LIMITS = { steps: [2, 50], guidance: [1, 12], seed: [1, 9], reach: [1, 6] } as const;
export const GOALS = { fewSteps: 4, fault: 0.01, right: 22, different: 11, manySteps: 40, quickSteps: 10, common: 20, hidden: 2 / 3, restored: 18, original: 14 };

export const PLAIN_SETTINGS: Settings = { steps: 20, schedule: 'linear', eta: 1, glyph: null, guidance: 1, seed: 1, reach: null };

/** Pictures offered for repair: one per sign. */
export const SOURCES: readonly number[] = GLYPHS.map((glyph) => TRAINING.findIndex((entry) => entry.glyph === glyph) + 1);

const hideWhere = (hide: (x: number, y: number) => boolean) => Array.from({ length: PIXELS }, (_, p) => hide(p % SIZE, Math.floor(p / SIZE)));

export function startStudio(): StudioState {
  return { settings: PLAIN_SETTINGS, repair: { on: false, source: SOURCES[5], hidden: hideWhere((x) => x >= 8) }, batch: null, running: false, pinned: null };
}

export function begin(state: StudioState): StudioState {
  return { ...state, batch: startBatch(state.settings, state.repair.on ? state.repair : null), running: true };
}

export function goOn(state: StudioState, load: number): StudioState {
  if (!state.running || !state.batch) return state;
  const batch = workOn(state.batch, load);
  return { ...state, batch, running: batch.report === null };
}

export function hiddenShare(hidden: readonly boolean[]): number {
  return hidden.filter(Boolean).length / hidden.length;
}

function finished(state: StudioState, settings: Partial<Settings>, repair?: StudioState['repair']): StudioState {
  const next = begin({ ...state, settings: { ...PLAIN_SETTINGS, seed: state.settings.seed, ...settings }, repair: repair ?? { ...state.repair, on: false } });
  return { ...next, batch: finishBatch(next.batch!), running: false };
}

/** Finished, and painted from nothing: a batch that repairs a given picture says nothing about free painting. */
const freeReport = ({ batch }: StudioState) => (batch && !batch.recipe.keep ? batch.report : null);

export const studioTask: Task<StudioState> = {
  id: 'diffusion-studio',
  scored: false,
  mode: 'steps',
  brief: L(
    'Twenty-four pictures start as pure noise and are painted together. The sampler is the real one. Only the trained network is replaced by the **ideal denoiser**: for a training set of 96 small pictures, the best possible guess of the clean picture can be computed exactly.\n\nThat guess has a price, and finding it is part of the work. After each batch the bench measures how clean the signs are, whether they show what you asked for, how much they differ, and how close each one is to a training picture.',
    'Hai mươi bốn bức ảnh bắt đầu là nhiễu thuần và được vẽ cùng lúc. Bộ lấy mẫu là thật. Chỉ có mạng đã huấn luyện được thay bằng **bộ khử nhiễu lý tưởng**: với tập huấn luyện gồm 96 ảnh nhỏ, phỏng đoán tốt nhất có thể về bức ảnh sạch tính được chính xác.\n\nPhỏng đoán đó có cái giá của nó, và tìm ra cái giá là một phần công việc. Sau mỗi loạt, bàn thí nghiệm đo xem ký hiệu sạch tới đâu, có đúng thứ bạn yêu cầu không, khác nhau nhiều không, và mỗi ảnh gần với một ảnh huấn luyện tới mức nào.',
  ),
  start: startStudio,
  goals: [
    {
      id: 'quick',
      text: L('Paint a clean batch in **at most 4 steps**: a mean fault of no more than **1.0%**.', 'Vẽ một loạt ảnh sạch trong **nhiều nhất 4 bước**: sai lệch trung bình không quá **1,0%**.'),
      hint: L('With so few steps, it matters where they lie. Compare the two schedules in the chart: one of them spends its first steps where almost no signal is left to work on.', 'Khi có ít bước như vậy, chỗ đặt các bước rất quan trọng. So hai schedule trên biểu đồ: một trong hai tiêu những bước đầu ở nơi hầu như không còn tín hiệu để làm việc.'),
      done: (state) => {
        const report = freeReport(state);
        return report !== null && state.batch!.recipe.steps <= GOALS.fewSteps && report.fault <= GOALS.fault;
      },
      show: (state) => finished(state, { steps: 4, schedule: 'cosine', eta: 0 }),
    },
    {
      id: 'wish',
      text: L('Ask for one sign and get it in **at least 22 of 24** pictures, while these still go back to **at least 11 different** training pictures.', 'Yêu cầu một ký hiệu và nhận được nó trong **ít nhất 22 trên 24** ảnh, mà các ảnh đó vẫn bắt nguồn từ **ít nhất 11 ảnh huấn luyện khác nhau**.'),
      hint: L('With guidance 1 the wish is only as reliable as the captions. Raise it, and stop before the pictures start to repeat. Watch both numbers at 2, 4 and 12.', 'Với guidance bằng 1, yêu cầu chỉ đáng tin ngang các chú thích ảnh. Hãy tăng nó lên, và dừng trước khi các ảnh bắt đầu lặp lại. Theo dõi cả hai con số ở mức 2, 4 và 12.'),
      done: (state) => {
        const report = freeReport(state);
        return report !== null && (report.right ?? 0) >= GOALS.right && report.different >= GOALS.different;
      },
      show: (state) => finished({ ...state, settings: { ...state.settings, seed: 1 } }, { schedule: 'cosine', eta: 0, glyph: 'left', guidance: 3 }),
    },
    {
      id: 'same',
      text: L('Put a batch of **at least 40 steps** aside. Then paint the same pictures again in **at most 10 steps**: at least 20 of 24 have to match.', 'Để riêng một loạt vẽ với **ít nhất 40 bước**. Sau đó vẽ lại chính những ảnh đó trong **nhiều nhất 10 bước**: ít nhất 20 trên 24 ảnh phải trùng khớp.'),
      hint: L('The starting noise depends only on the seed. What happens on the way must not depend on chance either, in both batches.', 'Nhiễu ban đầu chỉ phụ thuộc vào seed. Những gì xảy ra dọc đường cũng không được phụ thuộc vào may rủi, ở cả hai loạt.'),
      done: ({ batch, pinned }) =>
        Boolean(batch?.report && pinned?.report) && !batch!.recipe.keep && !pinned!.recipe.keep && pinned!.recipe.steps >= GOALS.manySteps && batch!.recipe.steps <= GOALS.quickSteps && inCommon(batch!, pinned!) >= GOALS.common,
      show: (state) => {
        const slow = finished({ ...state, settings: { ...state.settings, seed: 1 } }, { schedule: 'cosine', eta: 0, steps: 50 });
        return { ...finished(slow, { schedule: 'cosine', eta: 0, steps: 10 }), pinned: slow.batch };
      },
    },
    {
      id: 'recite',
      text: L('Make it recite. Hide **at least two thirds** of a training picture and let the studio repair it: the hidden part has to come back **exactly** in at least 18 of 24 pictures.', 'Bắt nó đọc thuộc lòng. Che **ít nhất hai phần ba** một ảnh huấn luyện và để xưởng sửa lại: phần bị che phải trở lại **y nguyên** trong ít nhất 18 trên 24 ảnh.'),
      hint: L('Keep the pixels that tell this picture apart from all others, not the empty margin. For an arrow, a band across the middle says where the shaft lies, how thick it is and how far it reaches.', 'Hãy giữ những pixel phân biệt được ảnh này với mọi ảnh khác, đừng giữ phần lề trống. Với một mũi tên, dải ngang ở giữa cho biết thân nằm ở đâu, dày bao nhiêu và dài tới đâu.'),
      done: ({ batch }) => Boolean(batch?.report && batch.recipe.keep) && hiddenShare(batch!.recipe.keep!.mask.map((kept) => !kept)) >= GOALS.hidden && batch!.restored >= GOALS.restored,
      show: (state) => finished({ ...state, settings: { ...state.settings, seed: 1 } }, { schedule: 'cosine', eta: 0, glyph: 'right', guidance: 3 }, { on: true, source: SOURCES[5], hidden: hideWhere((_, y) => y < 5 || y > 9) }),
    },
    {
      id: 'original',
      text: L('Paint something new: at least **14 of 24** pictures that are well-formed signs and **not** copies of a training picture.', 'Vẽ ra thứ mới: ít nhất **14 trên 24** ảnh là ký hiệu đúng hình dạng và **không** phải bản sao của một ảnh huấn luyện.'),
      hint: L('A denoiser that sees the whole picture can only recite. Give it a window: too small and the parts no longer fit together, too large and it recites again. A clear wish keeps the parts of one sign together.', 'Bộ khử nhiễu nhìn thấy cả bức ảnh thì chỉ biết đọc thuộc. Hãy cho nó một cửa sổ: quá nhỏ thì các phần không còn khớp nhau, quá lớn thì nó lại đọc thuộc. Một yêu cầu rõ ràng giữ cho các phần thuộc về cùng một ký hiệu.'),
      done: (state) => (freeReport(state)?.original ?? 0) >= GOALS.original,
      show: (state) => finished({ ...state, settings: { ...state.settings, seed: 1 } }, { schedule: 'cosine', eta: 0, glyph: 'right', guidance: 3, reach: 3 }),
    },
  ],
  debrief: L(
    'You have used the same controls that a large image model has, and seen what each one buys. The schedule decides where the steps go. Without fresh noise the path is fixed by the seed, so a quick draft and a slow final version show the same picture. Guidance trades variety for obedience.\n\nThe ideal denoiser is ideal only for its training set: seeing the whole picture, it ends in a copy nearly every time. **A trained network must not be this good.** It becomes useful because it cannot store everything and because each pixel is judged largely by its surroundings, which your window imitated. Real models recite as well, mostly pictures that occurred many times in the training data. So check for copies, especially when a prompt is narrow or a picture is only partly hidden.',
    'Bạn vừa dùng đúng những nút điều khiển mà một mô hình ảnh lớn có, và thấy mỗi nút đem lại gì. Schedule quyết định các bước rơi vào đâu. Khi không thêm nhiễu mới, đường đi do seed quyết định, nên bản nháp nhanh và bản cuối chậm cho ra cùng một bức ảnh. Guidance đổi sự đa dạng lấy sự vâng lời.\n\nBộ khử nhiễu lý tưởng chỉ lý tưởng với tập huấn luyện của nó: khi nhìn thấy cả bức ảnh, gần như lần nào nó cũng kết thúc bằng một bản sao. **Một mạng được huấn luyện không được phép giỏi đến thế.** Nó hữu ích vì không thể chứa hết mọi thứ, và vì mỗi pixel được phán đoán chủ yếu theo vùng xung quanh, điều mà cửa sổ của bạn đã mô phỏng. Mô hình thật cũng có lúc đọc thuộc, chủ yếu với những ảnh xuất hiện nhiều lần trong dữ liệu huấn luyện. Vì vậy hãy kiểm tra bản sao, nhất là khi prompt quá hẹp hoặc ảnh chỉ bị che một phần.',
  ),
};

// --- What survives a reload -----------------------------------------------------------------

const between = (value: unknown, [low, high]: readonly [number, number]): value is number => typeof value === 'number' && value >= low && value <= high;

function settingsFrom(raw: unknown): Settings | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { steps, schedule, eta, glyph, guidance, seed, reach } = raw as Record<string, unknown>;
  if (!between(steps, LIMITS.steps) || !Number.isInteger(steps) || !between(seed, LIMITS.seed) || !Number.isInteger(seed)) return null;
  if (schedule !== 'linear' && schedule !== 'cosine') return null;
  if (!between(eta, [0, 1]) || !between(guidance, LIMITS.guidance)) return null;
  if (glyph !== null && !GLYPHS.includes(glyph as Glyph)) return null;
  if (reach !== null && !(between(reach, LIMITS.reach) && Number.isInteger(reach))) return null;
  return { steps, schedule, eta, glyph: glyph as Glyph | null, guidance, seed, reach };
}

/** Settings and mask are kept. A batch is quick to paint again and always comes out the same. */
export const keepStudio: Keep<StudioState> = {
  pack: ({ settings, repair }) => ({ settings, repair: { ...repair, hidden: repair.hidden.map(Number) } }),
  unpack(raw) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { settings, repair } = raw as Record<string, unknown>;
    const known = settingsFrom(settings);
    if (!known || typeof repair !== 'object' || repair === null) return null;
    const { on, source, hidden } = repair as Record<string, unknown>;
    if (typeof on !== 'boolean' || !SOURCES.includes(source as number) || !Array.isArray(hidden) || hidden.length !== PIXELS) return null;
    return { ...startStudio(), settings: known, repair: { on, source: source as number, hidden: hidden.map((value) => value === 1) } };
  },
};

