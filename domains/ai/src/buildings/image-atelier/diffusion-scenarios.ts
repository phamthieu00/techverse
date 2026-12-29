import { L } from '@techverse/i18n';
import type { TraceScenario } from '@techverse/domain-contracts';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { random } from '../../bench';
import { paddingAndStride, slidingKernel } from './convolution-scenarios';
import { addNoise, ALPHA_BAR, denoise, posterior, stepTowards, timesteps } from './diffusion';

/** Visualization, second half: a picture of four pixels goes into the noise and comes back, with every number shown. */

/** The whole world of this example: four pictures of four pixels each, -1 dark and 1 light. */
export const TINY = [
  { name: L('left half light', 'nửa trái sáng'), x: [1, 1, -1, -1] },
  { name: L('right half light', 'nửa phải sáng'), x: [-1, -1, 1, 1] },
  { name: L('middle light', 'giữa sáng'), x: [-1, 1, 1, -1] },
  { name: L('edges light', 'hai mép sáng'), x: [1, -1, -1, 1] },
] as const;

const STEPS = 4;
const EVEN = TINY.map(() => 1);

/** One noise for the way in, another for the way back, both from fixed seeds. */
const fourNumbers = (seed: number): Float64Array => {
  const source = random(seed);
  return Float64Array.from({ length: 4 }, () => source.normal());
};
const NOISE_IN = fourNumbers(3);
const NOISE_START = fourNumbers(13);

const NODES: TraceNode[] = [
  { id: 'data', kind: 'storage', label: L('Training pictures', 'Ảnh huấn luyện'), caption: L('four pictures of four pixels', 'bốn ảnh, mỗi ảnh bốn pixel'), position: { x: 0, y: 30 } },
  { id: 'noise', kind: 'process', label: L('Random numbers', 'Số ngẫu nhiên'), caption: L('mean 0, variance 1', 'trung bình 0, phương sai 1'), position: { x: 0, y: 210 } },
  { id: 'canvas', kind: 'stage', label: L('Canvas', 'Khung vẽ'), caption: L('the picture as it is now', 'bức ảnh ở thời điểm này'), position: { x: 300, y: 120 } },
  { id: 'denoiser', kind: 'model', label: L('Denoiser', 'Bộ khử nhiễu'), caption: L('guesses the clean picture', 'đoán bức ảnh sạch'), position: { x: 590, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'd-c', a: 'data', b: 'canvas' },
  { id: 'n-c', a: 'noise', b: 'canvas' },
  { id: 'c-m', a: 'canvas', b: 'denoiser' },
];
const LANES = ['data', 'noise', 'canvas', 'denoiser'];

const fixed = (value: number, digits = 2) => (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits);
const cells = (x: ArrayLike<number>) => Array.from(x, (value) => fixed(value));
const PIXEL_COLUMNS = ['1', '2', '3', '4'];

const canvasPanel = (rows: StatePanel['rows']): StatePanel => ({ id: 'canvas', nodeId: 'canvas', title: L('The four pixels', 'Bốn pixel'), columns: [L('what', 'gì'), ...PIXEL_COLUMNS], rows });

function intoTheNoise(): Trace {
  const t = traceBuilder({ id: 'into-the-noise', title: L('A picture disappears in the noise', 'Một bức ảnh tan vào nhiễu'), nodes: NODES, links: LINKS, lanes: LANES });
  const picture = TINY[0];
  const visited = [100, 300, 600, 1000];
  t.hop('data', 'canvas', { title: L('Take one training picture', 'Lấy một ảnh huấn luyện'), detail: L('Pixels are stored from −1 to 1, so that their mean is near the mean of the noise.', 'Pixel được lưu từ −1 tới 1 để giá trị trung bình của chúng gần với trung bình của nhiễu.'), state: [canvasPanel([['x₀', ...cells(picture.x)]])] });
  t.hop('noise', 'canvas', { title: L('Draw one random number per pixel', 'Bốc cho mỗi pixel một số ngẫu nhiên'), detail: L('The noise ε comes from a normal distribution with mean 0 and variance 1. It is drawn once and mixed in with growing weight.', 'Nhiễu ε lấy từ phân phối chuẩn với trung bình 0 và phương sai 1. Ở đây nó được bốc một lần rồi trộn vào với tỷ trọng tăng dần.'), state: [canvasPanel([['x₀', ...cells(picture.x)], ['ε', ...cells(NOISE_IN)]])] });
  const left: number[] = [];
  for (const time of visited) {
    const kept = ALPHA_BAR.linear[time];
    const x = addNoise(picture.x, kept, NOISE_IN);
    left.push(kept);
    t.phase(say('Step {t} of 1000', 'Bước {t} trên 1000', { t: time }));
    t.local('canvas', {
      duration: time / 10,
      title: say('ᾱ = {a}: the picture counts {s}, the noise {n}', 'ᾱ = {a}: ảnh có trọng số {s}, nhiễu {n}', { a: num(kept, 3), s: num(Math.sqrt(kept), 3), n: num(Math.sqrt(1 - kept), 3) }),
      detail:
        time === 1000
          ? L('Almost nothing of the picture is left. This is the point of the whole construction: at the end every picture looks like plain random numbers, and those are easy to draw when you want to start in the opposite direction.', 'Bức ảnh gần như không còn lại gì. Đây chính là mục đích của cách dựng này: ở điểm cuối, ảnh nào cũng trông như số ngẫu nhiên thuần tuý, mà số ngẫu nhiên thì dễ bốc khi bạn muốn đi theo chiều ngược lại.')
          : L('`x_t = √ᾱ · x₀ + √(1 − ᾱ) · ε`, computed directly from the clean picture. No need to walk through the steps before.', '`x_t = √ᾱ · x₀ + √(1 − ᾱ) · ε`, tính thẳng từ ảnh sạch. Không cần đi qua các bước trước đó.'),
      state: [canvasPanel([['√ᾱ · x₀', ...cells(picture.x.map((v) => v * Math.sqrt(kept)))], ['√(1 − ᾱ) · ε', ...cells(NOISE_IN.map((v) => v * Math.sqrt(1 - kept)))], [say('x at step {t}', 'x ở bước {t}', { t: time }), ...cells(x)]])],
    });
  }
  t.phase(L('What a network learns from this', 'Mạng học gì từ việc này'));
  t.hop('canvas', 'denoiser', { title: L('Given x and the step, name the noise', 'Cho x và số bước, hãy nói ra nhiễu'), detail: L('Training repeats this with random pictures, random steps and new noise. The loss is the squared difference between the noise that was added and the noise the network names. Nobody has to label anything.', 'Huấn luyện lặp lại việc này với ảnh ngẫu nhiên, bước ngẫu nhiên và nhiễu mới. Loss là bình phương hiệu giữa nhiễu đã thêm và nhiễu mà mạng nói ra. Không ai phải gắn nhãn gì cả.') });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'noised', summary: say('After step 300 the picture still holds {a}% of the variance, after step 1000 only {b}%.', 'Sau bước 300, bức ảnh còn giữ {a}% phương sai, sau bước 1000 chỉ còn {b}%.', { a: num(left[1] * 100, 0), b: num(left[3] * 100, 3) }) },
    { keptAt100: left[0], keptAt600: left[2] },
  );
}

interface TinyStep {
  now: number;
  next: number;
  before: Float64Array;
  distances: number[];
  weights: number[];
  guess: Float64Array;
  after: Float64Array;
}

/** Four steps of DDIM with the exact average over the four pictures as the denoiser. */
export function walkBack(start: Float64Array): TinyStep[] {
  const times = timesteps(STEPS);
  let x = start;
  return times.slice(0, -1).map((time, i) => {
    const now = ALPHA_BAR.cosine[time];
    const next = ALPHA_BAR.cosine[times[i + 1]];
    const distances = TINY.map((entry) => entry.x.reduce((sum, value, p) => sum + (x[p] - Math.sqrt(now) * value) ** 2, 0));
    const guess = denoise(x, now, TINY, EVEN);
    const step = { now, next, before: x, distances, weights: posterior(distances, now, EVEN), guess, after: stepTowards(x, guess, now, next, 0, random(1)) };
    x = step.after;
    return step;
  });
}

function outOfTheNoise(): Trace {
  const t = traceBuilder({ id: 'out-of-the-noise', title: L('Four steps back to a picture', 'Bốn bước quay về một bức ảnh'), nodes: NODES, links: LINKS, lanes: LANES });
  const steps = walkBack(NOISE_START);
  const times = timesteps(STEPS);
  t.phase(L('Start', 'Bắt đầu'));
  t.hop('noise', 'canvas', { title: L('Four random numbers and nothing else', 'Bốn số ngẫu nhiên và không gì khác'), detail: L('No picture stands behind them. The sampler will treat them as if there were one.', 'Không có bức ảnh nào đằng sau. Bộ lấy mẫu sẽ xử lý như thể có một bức.'), state: [canvasPanel([['x', ...cells(NOISE_START)]])] });
  steps.forEach((step, i) => {
    const first = i === 0;
    const last = i === steps.length - 1;
    t.phase(say('Step {a} → {b}', 'Bước {a} → {b}', { a: times[i], b: times[i + 1] }));
    t.hop('canvas', 'denoiser', {
      title: L('Which pictures could be behind this', 'Những bức ảnh nào có thể nằm sau lớp nhiễu này'),
      detail: first
        ? L('Each training picture is faded with √ᾱ and compared with the canvas. The nearer, the larger its weight. In so much noise all of them remain possible.', 'Mỗi ảnh huấn luyện được làm mờ với √ᾱ rồi so với khung vẽ. Càng gần thì trọng số càng lớn. Với nhiều nhiễu như vậy, ảnh nào cũng còn có thể.')
        : L('Less noise is left, so the same distances now decide more strictly.', 'Nhiễu còn ít hơn, nên cùng những khoảng cách đó giờ phân định nghiêm hơn.'),
      state: [{ id: 'weights', nodeId: 'denoiser', title: L('Candidates', 'Các ứng viên'), columns: [L('picture', 'ảnh'), L('squared distance', 'bình phương khoảng cách'), L('weight', 'trọng số')], rows: TINY.map((entry, k) => [entry.name, fixed(step.distances[k]), fixed(step.weights[k], 3)]) }],
    });
    t.hop('denoiser', 'canvas', {
      status: last ? 'success' : 'delivered',
      title: last ? L('The last guess is the picture', 'Lần đoán cuối chính là bức ảnh') : L('Go a part of the way towards the guess', 'Đi một phần đường về phía ảnh đoán'),
      detail: last
        ? L('ᾱ is 1 now, so no noise is mixed in again.', 'Giờ ᾱ bằng 1, nên không trộn lại nhiễu nào nữa.')
        : first
          ? L('The guess is the average of the four pictures with these weights. It is grey and blurred, as an average of different pictures must be. The rest of the canvas counts as noise and is kept, only with less weight: `x = √ᾱ′ · guess + √(1 − ᾱ′) · noise`.', 'Ảnh đoán là trung bình của bốn ảnh theo các trọng số này. Nó xám và nhoè, đúng như trung bình của những ảnh khác nhau phải thế. Phần còn lại của khung vẽ được coi là nhiễu và vẫn được giữ, chỉ với tỷ trọng nhỏ hơn: `x = √ᾱ′ · ảnh đoán + √(1 − ᾱ′) · nhiễu`.')
          : L('The guess has become clearer, and the canvas follows it.', 'Ảnh đoán đã rõ hơn, và khung vẽ đi theo nó.'),
      state: [canvasPanel([[L('guess', 'ảnh đoán'), ...cells(step.guess)], [L('canvas', 'khung vẽ'), ...cells(step.after)]])],
    });
  });
  const end = steps[steps.length - 1];
  const winner = end.weights.indexOf(Math.max(...end.weights));
  t.phase(L('What came out', 'Kết quả'));
  t.local('canvas', { status: 'info', title: say('It is the training picture “{name}”', 'Đó là ảnh huấn luyện “{name}”', { name: TINY[winner].name }), detail: L('This denoiser knows four pictures and nothing else, so it can only return one of them. A trained network has to do the same average from memory, does it inexactly, and that inexactness is where new pictures come from.', 'Bộ khử nhiễu này chỉ biết bốn bức ảnh và không gì khác, nên nó chỉ có thể trả lại một trong số đó. Mạng được huấn luyện phải làm phép trung bình ấy từ trí nhớ, làm không chính xác, và chính sự không chính xác đó là nơi ảnh mới sinh ra.') });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'painted', summary: say('Four guesses, each clearer than the one before: the weight of the final picture rose from {a} to {b}.', 'Bốn lần đoán, lần sau rõ hơn lần trước: trọng số của bức ảnh cuối tăng từ {a} lên {b}.', { a: num(steps[0].weights[winner], 2), b: num(end.weights[winner], 2) }) },
    { winner, firstWeight: steps[0].weights[winner], lastWeight: end.weights[winner] },
  );
}

export const INTRO = L(
  'Two operations carry this building: a small window of weights that slides over a picture, and a walk from noise to a picture in a few steps. Here both run on pictures so small that you can check each number with a pencil.',
  'Hai phép toán làm nền cho toà nhà này: một cửa sổ trọng số nhỏ trượt trên ảnh, và một chặng đường đi từ nhiễu tới ảnh qua vài bước. Ở đây cả hai chạy trên những bức ảnh nhỏ tới mức bạn có thể kiểm tra từng con số bằng bút chì.',
);

export const SCENARIOS: TraceScenario[] = [
  { id: 'kernel', label: L('A kernel slides', 'Kernel trượt'), description: L('Nine weights look for one kind of border, then ReLU and max pooling.', 'Chín trọng số tìm một kiểu đường biên, rồi tới ReLU và max pooling.'), build: slidingKernel },
  { id: 'padding', label: L('Padding and stride', 'Padding và stride'), description: L('How large the map becomes, and how much of the picture one number sees.', 'Feature map lớn chừng nào, và một con số nhìn thấy bao nhiêu phần của ảnh.'), build: paddingAndStride },
  { id: 'noise', label: L('Into the noise', 'Vào trong nhiễu'), description: L('A picture of four pixels loses its content, by a formula.', 'Một ảnh bốn pixel mất dần nội dung, theo một công thức.'), build: intoTheNoise },
  { id: 'back', label: L('Back to a picture', 'Quay về bức ảnh'), description: L('Four denoising steps with a denoiser that is computed exactly.', 'Bốn bước khử nhiễu với một bộ khử nhiễu được tính chính xác.'), build: outOfTheNoise },
];
