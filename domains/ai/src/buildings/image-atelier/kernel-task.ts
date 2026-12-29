import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../bench';
import { SIZE } from './glyphs';
import { mapImg, type Img } from './image';
import { KERNELS, mapSide, PICTURES, probe, type Kernel, type Layer } from './kernels';

/** The state of the kernel bench, its goals, and what survives a reload. */

export interface KernelState {
  picture: Img;
  /** Added to every pixel, to see which kernels care. */
  light: number;
  layers: readonly Layer[];
}

export const LIMIT = 9;
const kernelOf = (id: string): Kernel => KERNELS.find((entry) => entry.id === id)!.kernel;
export const layer = (kernel: Kernel, pool = false, stride: Layer['stride'] = 1): Layer => ({ kernel, stride, pool });
const COLUMN: Kernel = [0, 1, 0, 0, 1, 0, 0, 1, 0];

export function lit({ picture, light }: Pick<KernelState, 'picture' | 'light'>): Img {
  return light === 0 ? picture : mapImg(picture, (value) => value + light);
}

export const kernelTask: Task<KernelState> = {
  id: 'kernel-bench',
  scored: false,
  mode: 'steps',
  brief: L(
    'In a trained network the numbers of a kernel are learned. Here you set them yourself, on a picture of 16×16 pixels that you can draw on. Every change is computed at once.\n\nThe table of test pictures shows the strongest answer your layers give to edges, lines, spots and empty pictures at many places. The goals are judged by those answers, so any kernel that does the job counts.',
    'Trong một mạng đã huấn luyện, các con số của kernel là do học mà có. Ở đây bạn tự đặt chúng, trên một bức ảnh 16×16 pixel mà bạn vẽ được lên đó. Mỗi thay đổi được tính ngay lập tức.\n\nBảng ảnh thử cho thấy câu trả lời mạnh nhất của các lớp bạn dựng trước cạnh, nét, đốm và ảnh trống ở nhiều vị trí. Mục tiêu được chấm theo các câu trả lời đó, nên kernel nào làm được việc cũng tính.',
  ),
  start: () => ({ picture: PICTURES[0].draw(), light: 0, layers: [layer(kernelOf('copy'))] }),
  goals: [
    {
      id: 'upright',
      text: L('Find upright edges and ignore level ones: at least **1.0** for an upright edge, and at most **a tenth of that** for a level edge.', 'Tìm cạnh đứng và bỏ qua cạnh ngang: ít nhất **1,0** với cạnh đứng, và nhiều nhất **một phần mười con số đó** với cạnh ngang.'),
      hint: L('Compare left with right: one column negative, the opposite column positive. Along a level edge both columns then see the same and cancel out.', 'Hãy so bên trái với bên phải: một cột âm, cột đối diện dương. Khi đó dọc theo một cạnh ngang, hai cột nhìn thấy như nhau và triệt tiêu.'),
      done: ({ layers }) => {
        const wanted = probe('upright', layers).most;
        return wanted >= 1 && probe('level', layers).most <= 0.1 * wanted;
      },
      show: (state) => ({ ...state, layers: [layer(kernelOf('sobel'))] }),
    },
    {
      id: 'spot',
      text: L('Find single light spots: at least **1.0** for a spot, at most **60% of that** for any straight edge, be it upright, level or slanted, and at most a tenth for an empty picture, however bright it is.', 'Tìm các đốm sáng đơn lẻ: ít nhất **1,0** với một đốm, nhiều nhất **60% con số đó** với mọi cạnh thẳng, dù đứng, ngang hay chéo, và nhiều nhất một phần mười với ảnh trống, dù ảnh sáng tới đâu.'),
      hint: L('Compare the middle with what surrounds it. If the nine numbers add up to 0, an empty picture gives 0 at any brightness. Move the light slider and watch.', 'Hãy so ô giữa với những ô bao quanh nó. Nếu chín số cộng lại bằng 0, ảnh trống luôn cho 0 ở mọi độ sáng. Kéo thanh ánh sáng và quan sát.'),
      done: ({ layers }) => {
        const wanted = probe('spot', layers).least;
        const edges = Math.max(...(['upright', 'level', 'slanted'] as const).map((kind) => probe(kind, layers).most));
        return wanted >= 1 && edges <= 0.6 * wanted && probe('flat', layers).most <= 0.1 * wanted;
      },
      show: (state) => ({ ...state, layers: [layer([0, -1, 0, -1, 4, -1, 0, -1, 0])] }),
    },
    {
      id: 'long',
      text: L('Tell a long line from a short one: every upright line of 9 pixels has to give at least **1.4 times** the answer of any upright line of 3.', 'Phân biệt nét dài với nét ngắn: mọi nét đứng dài 9 pixel phải cho câu trả lời ít nhất gấp **1,4 lần** của bất kỳ nét đứng nào dài 3 pixel.'),
      hint: L('One 3×3 kernel sees three pixels of a line and cannot know whether it goes on. Find line pieces in layer 1, let pooling bring them closer together, and add them up along the line in layer 2.', 'Một kernel 3×3 chỉ thấy ba pixel của nét và không thể biết nét có đi tiếp hay không. Hãy tìm các đoạn nét ở lớp 1, để pooling kéo chúng lại gần nhau, rồi cộng dồn dọc theo nét ở lớp 2.'),
      done: ({ layers }) => {
        const short = probe('short', layers).most;
        return short > 0 && probe('long', layers).least >= 1.4 * short;
      },
      show: (state) => ({ ...state, picture: PICTURES[1].draw(), layers: [layer(kernelOf('upright'), true), layer(COLUMN)] }),
    },
    {
      id: 'small',
      text: L('Shrink the picture to a last map of at most **3×3** numbers that still finds an upright line wherever it stands: the weakest answer at least **75%** of the strongest, and at most a quarter of it for level edges.', 'Thu bức ảnh về một bản đồ cuối có nhiều nhất **3×3** con số mà vẫn tìm được nét đứng ở bất kỳ đâu: câu trả lời yếu nhất đạt ít nhất **75%** câu mạnh nhất, và cạnh ngang chỉ được nhiều nhất một phần tư.'),
      hint: L('A stride of 2 skips every second position, and a thin line can fall between two of them. Pooling also halves the map, but it looks at all positions before it keeps one.', 'Stride 2 bỏ qua cứ mỗi vị trí thứ hai, và một nét mảnh có thể lọt vào giữa hai vị trí. Pooling cũng thu nhỏ bản đồ một nửa, nhưng nó nhìn mọi vị trí trước khi giữ lại một.'),
      done: ({ layers }) => {
        const { least, most } = probe('through', layers);
        return mapSide(layers) <= 3 && most >= 1 && least >= 0.75 * most && probe('level', layers).most <= 0.25 * most;
      },
      show: (state) => ({ ...state, picture: PICTURES[1].draw(), layers: [layer(kernelOf('upright'), true), layer(COLUMN, true)] }),
    },
  ],
  debrief: L(
    'You have built by hand what a network finds by training. A kernel is a comparison: its positive and negative numbers say what is held against what, and when they add up to 0 the brightness of the scene drops out. One 3×3 kernel sees nine pixels and nothing else, so size and shape need a second layer and a wider **receptive field**.\n\nPooling and stride both shrink the map. Stride does less work, but it can step over thin things. In a real network the weights would be trained to cope with that, and there would be dozens of kernels per layer instead of one, each summing over all maps of the layer before.',
    'Bạn vừa dựng bằng tay thứ mà một mạng tìm ra nhờ huấn luyện. Kernel là một phép so sánh: các số dương và âm của nó cho biết cái gì được đem so với cái gì, và khi chúng cộng lại bằng 0 thì độ sáng của cảnh không còn ảnh hưởng. Một kernel 3×3 chỉ thấy chín pixel, nên muốn biết kích thước và hình dạng thì cần lớp thứ hai và một **receptive field** (vùng nhìn thấy) rộng hơn.\n\nPooling và stride đều thu nhỏ bản đồ. Stride ít phép tính hơn, nhưng có thể bước qua những thứ mảnh. Trong mạng thật, trọng số được huấn luyện để thích nghi với điều đó, và mỗi lớp có hàng chục kernel thay vì một, mỗi kernel cộng dồn trên mọi bản đồ của lớp trước.',
  ),
};

const isKernel = (value: unknown): value is number[] => Array.isArray(value) && value.length === 9 && value.every((entry) => Number.isInteger(entry) && Math.abs(entry) <= LIMIT);

function layerFrom(raw: unknown): Layer | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { kernel, stride, pool } = raw as Record<string, unknown>;
  return isKernel(kernel) && (stride === 1 || stride === 2) && typeof pool === 'boolean' ? { kernel, stride, pool } : null;
}

export const keepKernels: Keep<KernelState> = {
  pack: ({ picture, light, layers }) => ({ picture: [...picture.data], light, layers }),
  unpack(raw) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { picture, light, layers } = raw as Record<string, unknown>;
    if (!Array.isArray(picture) || picture.length !== SIZE * SIZE || !picture.every((value) => typeof value === 'number' && value >= 0 && value <= 1)) return null;
    if (typeof light !== 'number' || !(light >= 0 && light <= 0.5) || !Array.isArray(layers) || layers.length < 1 || layers.length > 2) return null;
    const known = layers.map(layerFrom).filter((entry) => entry !== null);
    if (known.length !== layers.length) return null;
    return { picture: { w: SIZE, h: SIZE, data: Float64Array.from(picture as number[]) }, light, layers: known };
  },
};
