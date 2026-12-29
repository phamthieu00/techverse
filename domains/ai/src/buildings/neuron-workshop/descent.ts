import { L } from '@techverse/i18n';
import type { Task } from '../../bench/task';
import { surface, walk, type SurfaceId, type Walk } from './engine/landscape';
import type { OptimizerKind } from './engine/net';

export interface Hike {
  id: SurfaceId;
  kind: OptimizerKind;
  rate: number;
  start: readonly [number, number];
  /** The last walk, or null before the first one and after a change. */
  walk: Walk | null;
}

export const RATES = [0.001, 0.002, 0.003, 0.005, 0.01, 0.015, 0.02, 0.03, 0.05, 0.07, 0.1, 0.15, 0.2, 0.3, 0.5, 1] as const;

export const onSurface = (id: SurfaceId, kind: OptimizerKind = 'sgd', rate = 0.01): Hike => ({ id, kind, rate, start: surface[id].start, walk: null });
export const walked = (hike: Hike): Hike => ({ ...hike, walk: walk(hike.id, hike.kind, hike.rate, hike.start) });

const steps = ({ walk: done }: Hike) => (done ? done.path.length - 1 : Infinity);
/** A start next to the bottom would prove nothing. */
const farAway = ({ start }: Hike) => Math.abs(start[0]) >= 1.5 && Math.abs(start[1]) >= 0.4;

export const descentTask: Task<Hike> = {
  id: 'descent',
  scored: false,
  mode: 'steps',
  start: () => onSurface('ravine'),
  brief: L(
    'Training a network means walking downhill in a landscape with millions of directions. Here are three landscapes with only two, small enough to look at. They show the situations that slow down real training.\n\nChoose a landscape, an optimizer, a learning rate and a start, and let it walk for up to 200 steps.',
    'Huấn luyện một mạng nơ-ron là đi xuống dốc trong một địa hình có hàng triệu hướng. Đây là ba địa hình chỉ có hai hướng, đủ nhỏ để nhìn được. Chúng cho thấy những tình huống làm chậm việc huấn luyện ngoài đời.\n\nHãy chọn địa hình, optimizer, learning rate và điểm xuất phát, rồi cho nó đi tối đa 200 bước.',
  ),
  goals: [
    {
      id: 'too-fast',
      text: L('In the **Ravine**, choose a learning rate that throws **SGD** off the map.', 'Ở **Khe hẹp**, chọn một learning rate khiến **SGD** văng khỏi bản đồ.'),
      hint: L('Across the ravine the slope changes a hundred times faster than along it. Steps that would be fine along it overshoot across it, each time further.', 'Theo chiều ngang khe, độ dốc thay đổi nhanh gấp một trăm lần theo chiều dọc. Bước đi vừa vặn theo chiều dọc sẽ vọt quá đà theo chiều ngang, mỗi lần một xa hơn.'),
      done: ({ id, kind, walk: done }) => id === 'ravine' && kind === 'sgd' && done?.end === 'lost',
      show: () => walked(onSurface('ravine', 'sgd', 0.05)),
    },
    {
      id: 'just-right',
      text: L('Bring **SGD** to the bottom of the **Ravine** from far away, within 200 steps.', 'Đưa **SGD** xuống đáy **Khe hẹp** từ một điểm ở xa, trong vòng 200 bước.'),
      hint: L('The largest rate that does not blow up is 2 divided by the steepest curvature, here `2 / 100`. Go just below it.', 'Mức lớn nhất chưa làm nổ tung là 2 chia cho độ cong lớn nhất, ở đây là `2 / 100`. Hãy chọn thấp hơn mức đó một chút.'),
      done: (hike) => hike.id === 'ravine' && hike.kind === 'sgd' && farAway(hike) && hike.walk?.end === 'there',
      show: () => walked(onSurface('ravine', 'sgd', 0.015)),
    },
    {
      id: 'three-times-faster',
      text: L('The same way in at most 60 steps, with any optimizer.', 'Vẫn quãng đường đó nhưng tối đa 60 bước, dùng optimizer nào cũng được.'),
      hint: L('Momentum adds up what stays the same (along) and cancels what flips (across). Adam divides each direction by its own steepness, so it stands a much larger rate.', 'Momentum cộng dồn phần luôn cùng hướng (dọc khe) và triệt tiêu phần đổi dấu liên tục (ngang khe). Adam chia mỗi hướng cho độ dốc riêng của nó, nên chịu được learning rate lớn hơn nhiều.'),
      done: (hike) => hike.id === 'ravine' && farAway(hike) && hike.walk?.end === 'there' && steps(hike) <= 60,
      show: () => walked(onSurface('ravine', 'momentum', 0.005)),
    },
    {
      id: 'off-the-saddle',
      text: L('On the **Saddle**, start almost exactly on the ridge (front to back within 0.01 of the middle) and still reach a lowest point within 60 steps.', 'Ở **Yên ngựa**, xuất phát gần như đúng trên sống yên (trước ra sau lệch tâm không quá 0,01) mà vẫn tới được điểm thấp nhất trong 60 bước.'),
      hint: L('On the ridge the slope is close to zero, so SGD hardly moves although nothing is reached. A larger rate helps here, and so does an optimizer that does not care how small the slope is.', 'Trên sống yên độ dốc gần bằng không, nên SGD hầu như đứng yên dù chưa tới đâu cả. Ở đây learning rate lớn hơn sẽ giúp được, và một optimizer không bận tâm độ dốc nhỏ cỡ nào cũng vậy.'),
      done: (hike) => hike.id === 'saddle' && Math.abs(hike.start[1]) <= 0.01 && hike.start[1] !== 0 && Math.abs(hike.start[0]) >= 0.5 && hike.walk?.end === 'there' && steps(hike) <= 60,
      show: () => walked(onSurface('saddle', 'adam', 0.15)),
    },
    {
      id: 'deeper-valley',
      text: L('In **Two valleys**, start on the right slope (left to right at least 1.2) and end in the deeper valley on the left.', 'Ở **Hai thung lũng**, xuất phát trên sườn bên phải (trái sang phải ít nhất 1,2) và kết thúc ở thung lũng sâu hơn bên trái.'),
      hint: L('With small steps every optimizer settles in the nearest valley. Something has to carry it over the hump in the middle: speed, or a step that is large enough.', 'Với bước nhỏ, optimizer nào cũng dừng ở thung lũng gần nhất. Phải có thứ gì đó đưa nó qua gò đất ở giữa: đà, hoặc một bước đủ dài.'),
      done: (hike) => hike.id === 'valleys' && hike.start[0] >= 1.2 && hike.walk?.end === 'there',
      show: () => walked(onSurface('valleys', 'momentum', 0.02)),
    },
  ],
  debrief: L(
    'One learning rate has to serve all directions at once, and the steepest one sets the limit. That is why training diverges suddenly when the rate is raised a little, and why momentum and Adam are the usual choice.\n\nWhat this picture cannot show: with millions of parameters, bad valleys are rare and saddles are common, and every batch shakes the landscape a little, which by itself helps to leave a ridge.',
    'Một learning rate phải phục vụ mọi hướng cùng lúc, và hướng dốc nhất quyết định giới hạn. Vì thế việc huấn luyện có thể đột ngột phân kỳ khi chỉ tăng learning rate một chút, và vì thế người ta thường chọn momentum hoặc Adam.\n\nĐiều bức tranh này không cho thấy: với hàng triệu tham số, thung lũng xấu thì hiếm còn điểm yên ngựa thì nhiều, và mỗi batch lại làm địa hình rung lên một chút, bản thân sự rung ấy cũng giúp rời khỏi sống yên.',
  ),
};
