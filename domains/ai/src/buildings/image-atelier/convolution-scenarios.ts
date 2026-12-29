import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { convolve, fromRows, maxPool, outputSize, receptiveField, relu, shiftImg, toRows, type Img } from './image';

/** Visualization, first half: a kernel at work on a picture of 6 by 6 pixels, small enough to check every number. */

/** Brightness from 0 to 9. A dark area on the left meets a light one, and the border between them has a corner. */
export const PICTURE: Img = fromRows([
  [1, 1, 1, 8, 8, 8],
  [1, 1, 1, 8, 8, 8],
  [1, 1, 1, 8, 8, 8],
  [1, 1, 8, 8, 8, 8],
  [1, 1, 8, 8, 1, 1],
  [1, 1, 8, 8, 1, 1],
]);

/** Right column minus left column: large where the picture gets lighter from left to right. */
export const UPRIGHT = [-1, 0, 1, -1, 0, 1, -1, 0, 1];

const NODES: TraceNode[] = [
  { id: 'picture', kind: 'storage', label: L('Picture', 'Ảnh'), caption: '6 × 6', position: { x: 0, y: 120 } },
  { id: 'kernel', kind: 'process', label: L('Kernel', 'Kernel'), caption: '3 × 3', position: { x: 230, y: 120 } },
  { id: 'map', kind: 'storage', label: L('Feature map', 'Feature map'), caption: L('one number per position', 'mỗi vị trí một số'), position: { x: 460, y: 120 } },
  { id: 'pool', kind: 'stage', label: L('ReLU and pooling', 'ReLU và pooling'), caption: L('largest of 2 × 2', 'lớn nhất trong 2 × 2'), position: { x: 690, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'p-k', a: 'picture', b: 'kernel' },
  { id: 'k-m', a: 'kernel', b: 'map' },
  { id: 'm-p', a: 'map', b: 'pool' },
];
const LANES = NODES.map((node) => node.id);

/** A picture as a table. `inside` puts brackets around the numbers under the kernel, `known` leaves the others open. */
function grid(id: string, nodeId: string, title: LocalizedText, img: Img, { inside, known }: { inside?: (x: number, y: number) => boolean; known?: (x: number, y: number) => boolean } = {}): StatePanel {
  return {
    id,
    nodeId,
    title,
    columns: ['', ...Array.from({ length: img.w }, (_, x) => String(x))],
    rows: toRows(img).map((row, y) => [String(y), ...row.map((value, x) => (known && !known(x, y) ? '·' : inside?.(x, y) ? `[${value}]` : String(value)))]),
  };
}

/** With a real minus sign, for prose. */
const signedText = (value: number) => String(value).replace('-', '−');

const under = (left: number, top: number) => (x: number, y: number) => x >= left && x < left + 3 && y >= top && y < top + 3;

/** The nine products of one position, written out. */
export function products(img: Img, kernel: readonly number[], left: number, top: number): { terms: number[]; sum: number } {
  const terms = kernel.map((weight, i) => weight * img.data[(top + Math.floor(i / 3)) * img.w + left + (i % 3)] || 0);
  return { terms, sum: terms.reduce((a, b) => a + b, 0) };
}

const columnSum = (img: Img, x: number, top: number) => [0, 1, 2].map((j) => img.data[(top + j) * img.w + x]);

/** `(8 + 8 + 8) − (1 + 1 + 1)`: the same sum, sorted by column. */
function sumText(img: Img, left: number, top: number): string {
  return `(${columnSum(img, left + 2, top).join(' + ')}) − (${columnSum(img, left, top).join(' + ')})`;
}

const picturePanel = (left: number, top: number) => grid('picture', 'picture', L('Picture, window in brackets', 'Ảnh, cửa sổ trong ngoặc vuông'), PICTURE, { inside: under(left, top) });

export function slidingKernel(): Trace {
  const t = traceBuilder({ id: 'sliding-kernel', title: L('A kernel slides over a picture', 'Một kernel trượt trên ảnh'), nodes: NODES, links: LINKS, lanes: LANES });
  const map = convolve(PICTURE, UPRIGHT);
  const at = (x: number, y: number) => map.data[y * map.w + x];
  const mapPanel = (count: number) => grid('map', 'map', L('Feature map', 'Feature map'), map, { known: (x, y) => y * map.w + x < count });
  const active = relu(map);
  const pooled = maxPool(active, 2);

  t.phase(L('One position', 'Một vị trí'));
  t.hop('picture', 'kernel', { title: L('Lay the kernel on the top left corner', 'Đặt kernel lên góc trên bên trái'), detail: L('The kernel is nine weights: −1 in the left column, 0 in the middle, +1 on the right. It covers nine pixels.', 'Kernel gồm chín trọng số: −1 ở cột trái, 0 ở giữa, +1 ở cột phải. Nó phủ lên chín pixel.'), state: [picturePanel(0, 0)] });
  t.hop('kernel', 'map', { title: say('Multiply pair by pair and add up: {v}', 'Nhân từng cặp rồi cộng lại: {v}', { v: at(0, 0) }), detail: say('`{sum} = {v}`. Left and right are equally dark, so this position has nothing to report.', '`{sum} = {v}`. Bên trái và bên phải tối như nhau, nên vị trí này không có gì để báo.', { sum: sumText(PICTURE, 0, 0), v: at(0, 0) }), state: [mapPanel(1)] });
  t.phase(L('Slide', 'Trượt'));
  t.hop('picture', 'kernel', { title: L('One pixel to the right', 'Sang phải một pixel'), detail: L('The same nine weights look at the next window. Nothing new has to be learned for a new place.', 'Vẫn chín trọng số đó nhìn vào cửa sổ kế tiếp. Không cần học thêm gì cho một chỗ mới.'), state: [picturePanel(1, 0)] });
  t.hop('kernel', 'map', { status: 'success', title: say('The border is found: {v}', 'Tìm thấy đường biên: {v}', { v: at(1, 0) }), detail: say('`{sum} = {v}`. Dark on the left, light on the right is exactly the pattern of this kernel.', '`{sum} = {v}`. Trái tối, phải sáng chính là mẫu của kernel này.', { sum: sumText(PICTURE, 1, 0), v: at(1, 0) }), state: [mapPanel(2)] });
  t.hop('picture', 'kernel', { title: L('The last row', 'Hàng cuối'), detail: L('Here a light bar ends and the picture gets dark again on the right.', 'Ở đây một vạch sáng kết thúc và ảnh lại tối đi ở bên phải.'), state: [picturePanel(3, 3)] });
  t.hop('kernel', 'map', { title: say('The opposite border: {v}', 'Đường biên ngược chiều: {v}', { v: signedText(at(3, 3)) }), detail: say('`{sum} = {v}`. A change from light to dark gives a negative number. The map is complete: 6 − 3 + 1 = {n} positions in each direction.', '`{sum} = {v}`. Chuyển từ sáng sang tối cho ra số âm. Feature map đã đầy: 6 − 3 + 1 = {n} vị trí theo mỗi chiều.', { sum: sumText(PICTURE, 3, 3), v: signedText(at(3, 3)), n: map.w }), state: [mapPanel(map.data.length)] });
  t.phase(L('ReLU and pooling', 'ReLU và pooling'));
  t.hop('map', 'pool', { title: L('Negative numbers become 0', 'Số âm thành 0'), detail: L('ReLU keeps what the kernel was looking for and drops the opposite. A network that needs the other direction as well learns a second kernel for it.', 'ReLU giữ lại thứ kernel đang tìm và bỏ đi điều ngược lại. Mạng nào cần cả chiều kia thì học thêm một kernel thứ hai.'), state: [grid('relu', 'pool', L('After ReLU', 'Sau ReLU'), active)] });
  t.local('pool', { title: L('Keep the largest of each 2 × 2 block', 'Giữ số lớn nhất của mỗi ô 2 × 2'), detail: L('Sixteen numbers become four. What is lost is the exact place, which often does not matter.', 'Mười sáu số còn bốn số. Thứ mất đi là vị trí chính xác, điều thường không quan trọng.'), state: [grid('pooled', 'pool', L('After max pooling', 'Sau max pooling'), pooled)] });
  const moved = shiftImg(PICTURE, 1, 0, 1);
  const movedMap = relu(convolve(moved, UPRIGHT));
  const movedPool = maxPool(movedMap, 2);
  const changed = (a: Img, b: Img) => a.data.reduce((count, value, i) => count + (value === b.data[i] ? 0 : 1), 0);
  t.phase(L('The same picture, moved by one pixel', 'Cùng bức ảnh, dịch một pixel'));
  t.local('pool', { title: say('{a} of 16 numbers change before pooling, {b} of 4 after it', '{a} trên 16 số thay đổi trước pooling, {b} trên 4 số sau pooling', { a: changed(active, movedMap), b: changed(pooled, movedPool) }), detail: L('The feature map moves along with the picture. Pooling absorbs a part of such small moves, not all of them: whether a number stays depends on where the borders of the blocks lie.', 'Feature map dịch theo bức ảnh. Pooling hấp thụ một phần những dịch chuyển nhỏ như vậy, không phải tất cả: một số có giữ nguyên hay không tuỳ vào ranh giới của các ô nằm ở đâu.'), state: [grid('moved', 'pool', L('Moved picture, after ReLU', 'Ảnh đã dịch, sau ReLU'), movedMap), grid('movedPool', 'pool', L('Moved picture, after max pooling', 'Ảnh đã dịch, sau max pooling'), movedPool)] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'mapped', summary: say('Nine weights turned 36 pixels into a map of where the picture gets lighter from left to right, and pooling cut it to {n} numbers.', 'Chín trọng số biến 36 pixel thành một bản đồ cho biết ảnh sáng dần từ trái sang phải ở đâu, và pooling rút nó còn {n} số.', { n: pooled.data.length }) },
    { first: at(0, 0), second: at(1, 0), last: at(3, 3), changedBefore: changed(active, movedMap), changedAfter: changed(pooled, movedPool) },
  );
}

export function paddingAndStride(): Trace {
  const t = traceBuilder({ id: 'padding-and-stride', title: L('Padding, stride and the field of view', 'Padding, stride và vùng nhìn'), nodes: NODES, links: LINKS, lanes: LANES });
  const plain = convolve(PICTURE, UPRIGHT);
  const padded = convolve(PICTURE, UPRIGHT, { pad: 1 });
  const strided = convolve(PICTURE, UPRIGHT, { pad: 1, stride: 2 });
  const second = convolve(relu(plain), UPRIGHT);
  const field = receptiveField([{ size: 3, stride: 1 }, { size: 3, stride: 1 }]);
  const withPool = receptiveField([{ size: 3, stride: 1 }, { size: 2, stride: 2 }, { size: 3, stride: 1 }]);
  const formula = (pad: number, stride: number) => `⌊(6 + 2·${pad} − 3) / ${stride}⌋ + 1 = ${outputSize(6, 3, pad, stride)}`;

  t.phase(L('No padding', 'Không padding'));
  t.hop('picture', 'kernel', { title: L('The window must fit inside', 'Cửa sổ phải nằm trọn trong ảnh'), detail: say('Along a side there are `{f}` positions. Every such layer takes a rim of one pixel away, and pixels at the edge are seen less often than those in the middle.', 'Dọc theo một cạnh có `{f}` vị trí. Mỗi lớp như vậy lấy đi một viền rộng một pixel, và pixel ở mép được nhìn ít lần hơn pixel ở giữa.', { f: formula(0, 1) }) });
  t.hop('kernel', 'map', { title: L('6 × 6 becomes 4 × 4', '6 × 6 thành 4 × 4'), detail: L('A deep network would run out of picture after a few layers.', 'Một mạng sâu sẽ hết ảnh chỉ sau vài lớp.'), state: [grid('plain', 'map', L('No padding', 'Không padding'), plain)] });
  t.phase(L('Padding 1', 'Padding 1'));
  t.hop('picture', 'kernel', { title: L('A rim of zeros around the picture', 'Một viền số 0 quanh ảnh'), detail: say('Now there are `{f}` positions, as many as pixels.', 'Giờ có `{f}` vị trí, đúng bằng số pixel.', { f: formula(1, 1) }) });
  t.hop('kernel', 'map', { status: 'info', title: L('The size stays, and the rim reports a border of its own', 'Kích thước giữ nguyên, và viền tự báo một đường biên của riêng nó'), detail: say('The last column holds {v} in the second row: light pixels next to the added zeros look like a change from light to dark. Networks learn to live with this, but it is an artefact, not a part of the picture.', 'Cột cuối có {v} ở hàng thứ hai: pixel sáng nằm cạnh những số 0 thêm vào trông giống một chuyển đổi từ sáng sang tối. Mạng học cách sống chung với điều này, nhưng nó là hiện tượng giả, không phải một phần của ảnh.', { v: signedText(padded.data[2 * padded.w - 1]) }), state: [grid('padded', 'map', L('Padding 1', 'Padding 1'), padded)] });
  t.phase(L('Stride 2', 'Stride 2'));
  t.hop('picture', 'kernel', { title: L('Move two pixels at a time', 'Mỗi lần dịch hai pixel'), detail: say('`{f}` positions along a side. A quarter of the numbers, and a quarter of the work for the next layer.', '`{f}` vị trí dọc theo một cạnh. Chỉ còn một phần tư số lượng số, và một phần tư công việc cho lớp kế tiếp.', { f: formula(1, 2) }) });
  t.hop('kernel', 'map', { title: L('Every second column and row of the padded map', 'Cứ hai cột, hai hàng của map có padding thì lấy một'), detail: L('Compare with the map before: these are its numbers at even positions. The rest was never computed.', 'Hãy so với map trước đó: đây là những số của nó ở các vị trí chẵn. Phần còn lại chưa bao giờ được tính.'), state: [grid('strided', 'map', L('Padding 1, stride 2', 'Padding 1, stride 2'), strided)] });
  t.phase(L('Two layers', 'Hai lớp'));
  t.local('map', { title: say('A number of the second layer depends on {n} × {n} pixels', 'Một số của lớp thứ hai phụ thuộc vào {n} × {n} pixel', { n: field }), detail: say('It looks at 3 × 3 numbers of the first map, and each of those looked at 3 × 3 pixels. This is the **receptive field**. With 2 × 2 pooling between the layers it is {m} × {m}, because neighbours in the pooled map lie two pixels apart.', 'Nó nhìn vào 3 × 3 số của map đầu, và mỗi số đó đã nhìn vào 3 × 3 pixel. Đây là **receptive field**, vùng nhìn của một nơ-ron. Nếu có pooling 2 × 2 giữa hai lớp thì vùng này là {m} × {m}, vì hai số cạnh nhau trong map đã pooling cách nhau hai pixel.', { n: field, m: withPool }), state: [grid('second', 'map', L('Second layer on the map after ReLU', 'Lớp thứ hai trên map sau ReLU'), second)] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'measured', summary: say('Without padding the map shrinks to {a}, with padding it stays {b}, with stride 2 it falls to {c} along each side.', 'Không padding thì map co còn {a}, có padding thì giữ {b}, thêm stride 2 thì còn {c} theo mỗi cạnh.', { a: plain.w, b: padded.w, c: strided.w }) },
    { plain: plain.w, padded: padded.w, strided: strided.w, field, withPool },
  );
}
