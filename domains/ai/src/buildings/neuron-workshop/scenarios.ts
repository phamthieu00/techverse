import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { Net, sigmoid } from './engine/net';

/** Visualization: one training step with every number on the table. All of them come from the same `Net` the playground trains. */

const n = (value: number, digits = 3) => value.toFixed(digits);

function number(id: string, summary: string, name: string, value: string): Packet {
  return { id, summary, tone: 'data', layers: [{ name, summary, fields: [{ name, value }] }] };
}

/** One number travelling backwards: how much the loss would grow if this output grew. */
const blame = (id: string, value: number): Packet => ({ ...number(id, `∂L = ${n(value)}`, 'gradient', n(value, 4)), tone: 'control' });

// --- Scenario 1 and 2: a network of three neurons ------------------------------------

const INPUT = [1, 0.5];
const LABEL = 1;

/** Hand-chosen weights: small enough to follow, and wrong enough to have something to learn. */
export function smallNet(): Net {
  const net = new Net({ inputs: 2, hidden: [2], activation: 'tanh', init: 'zero', seed: 1 });
  net.weights[0].set([0.6, -0.4, -0.5, 0.8]);
  net.biases[0].set([0.1, 0]);
  net.weights[1].set([-0.7, 0.9]);
  net.biases[1].set([0.2]);
  return net;
}

const NODES: TraceNode[] = [
  { id: 'data', kind: 'database', label: L('Example', 'Ví dụ'), caption: 'x = [1, 0.5]', position: { x: 0, y: 130 } },
  { id: 'h1', kind: 'process', label: L('Hidden neuron 1', 'Nơ-ron ẩn 1'), caption: 'tanh', position: { x: 240, y: 30 } },
  { id: 'h2', kind: 'process', label: L('Hidden neuron 2', 'Nơ-ron ẩn 2'), caption: 'tanh', position: { x: 240, y: 230 } },
  { id: 'out', kind: 'process', label: L('Output neuron', 'Nơ-ron đầu ra'), caption: 'sigmoid', position: { x: 480, y: 130 } },
  { id: 'loss', kind: 'stage', label: L('Loss', 'Loss'), caption: L('true class: 1', 'lớp đúng: 1'), position: { x: 700, y: 130 } },
];
const LINKS: TraceLink[] = [
  { id: 'd-h1', a: 'data', b: 'h1' },
  { id: 'd-h2', a: 'data', b: 'h2' },
  { id: 'h1-o', a: 'h1', b: 'out' },
  { id: 'h2-o', a: 'h2', b: 'out' },
  { id: 'o-l', a: 'out', b: 'loss' },
];
const LANES = ['data', 'h1', 'h2', 'out', 'loss'];

interface Pass {
  h: [number, number];
  z: number;
  p: number;
  loss: number;
}

function pass(net: Net): Pass {
  const z = net.forward(INPUT);
  const p = sigmoid(z);
  return { h: [net.outputs[1][0], net.outputs[1][1]], z, p, loss: -Math.log(p) };
}

/** The whole step as plain numbers, for the picture and for the tests. */
export function trainingStep(rate: number) {
  const net = smallNet();
  const before = pass(net);
  const gradient = net.zeros();
  net.backward(LABEL, 1, gradient);
  const outer = net.delta(2)[0];
  const inner = [net.delta(1)[0], net.delta(1)[1]] as const;
  const old = net.weights.map((layer) => [...layer]);
  net.weights.forEach((layer, l) => layer.forEach((_, i) => { layer[i] -= rate * gradient.weights[l][i]; }));
  net.biases.forEach((layer, l) => layer.forEach((_, i) => { layer[i] -= rate * gradient.biases[l][i]; }));
  return { net, before, gradient, outer, inner, old, after: pass(net) };
}

const WEIGHT_NAMES = [['h1 ← x₁', 'h1 ← x₂', 'h2 ← x₁', 'h2 ← x₂'], ['out ← h1', 'out ← h2']];

export function oneTrainingStep(): Trace {
  const rate = 0.5;
  const { net, before, gradient, outer, inner, old, after } = trainingStep(rate);
  const t = traceBuilder({ id: 'one-training-step', title: L('One training step', 'Một bước huấn luyện'), nodes: NODES, links: LINKS, lanes: LANES });
  const start = smallNet();
  const sums = [0, 1].map((j) => start.weights[0][j * 2] * INPUT[0] + start.weights[0][j * 2 + 1] * INPUT[1] + start.biases[0][j]);

  t.phase(L('Forward', 'Lan truyền xuôi'));
  ([['h1', 0], ['h2', 1]] as const).forEach(([id, j]) => {
    t.hop('data', id, { title: say('The inputs reach neuron {n}', 'Đầu vào tới nơ-ron {n}', { n: j + 1 }), detail: L('Every neuron of a layer gets the same inputs. What makes them different is their weights.', 'Mọi nơ-ron trong một lớp nhận cùng đầu vào. Điều khiến chúng khác nhau là trọng số.'), packet: number(`x-${id}`, '[1, 0.5]', 'x', '1, 0.5') });
    t.local(id, {
      title: say('Weighted sum, then `tanh`', 'Tổng có trọng số, rồi `tanh`'),
      detail: say('z = {a}·1 + {b}·0.5 + {c} = {z}, and tanh({z}) = {h}.', 'z = {a}·1 + {b}·0.5 + {c} = {z}, và tanh({z}) = {h}.', { a: n(start.weights[0][j * 2], 1), b: n(start.weights[0][j * 2 + 1], 1), c: n(start.biases[0][j], 1), z: n(sums[j]), h: n(before.h[j]) }),
    });
    t.hop(id, 'out', { title: say('Neuron {n} passes on {h}', 'Nơ-ron {n} chuyển tiếp {h}', { n: j + 1, h: n(before.h[j]) }), detail: L('Its output is an input of the next layer.', 'Đầu ra của nó là đầu vào của lớp kế tiếp.'), packet: number(`h-${id}`, n(before.h[j]), 'h', n(before.h[j], 4)) });
  });
  t.local('out', {
    title: say('The network says {p}% for class 1', 'Mạng nói lớp 1 có {p}%', { p: n(before.p * 100, 1) }),
    detail: say('z = −0.7·{a} + 0.9·{b} + 0.2 = {z}. The sigmoid turns it into a probability: {p}.', 'z = −0.7·{a} + 0.9·{b} + 0.2 = {z}. Sigmoid biến nó thành xác suất: {p}.', { a: n(before.h[0]), b: n(before.h[1]), z: n(before.z), p: n(before.p) }),
  });
  t.hop('out', 'loss', { title: L('Compare with the truth', 'So với sự thật'), detail: say('The true class is 1, so the loss is −ln({p}) = {l}. A sure and right answer would cost almost nothing.', 'Lớp đúng là 1, nên loss là −ln({p}) = {l}. Một câu trả lời vừa chắc vừa đúng sẽ gần như không mất gì.', { p: n(before.p), l: n(before.loss) }), packet: number('p', `p = ${n(before.p)}`, 'p', n(before.p, 4)) });

  t.phase(L('Backward', 'Lan truyền ngược'));
  t.hop('loss', 'out', { title: say('The error arrives: {d}', 'Sai số quay về: {d}', { d: n(outer) }), detail: say('For a sigmoid with this loss the slope is simply p − y = {p} − 1 = {d}. Negative means: the loss falls when z rises.', 'Với sigmoid đi cùng loss này, độ dốc đơn giản là p − y = {p} − 1 = {d}. Âm nghĩa là: z tăng thì loss giảm.', { p: n(before.p), d: n(outer) }), packet: blame('d-out', outer) });
  ([['h1', 0], ['h2', 1]] as const).forEach(([id, j]) => {
    const weight = start.weights[1][j];
    t.hop('out', id, {
      title: say('Neuron {n} gets its share of the blame', 'Nơ-ron {n} nhận phần lỗi của mình', { n: j + 1 }),
      detail: say(
        'The chain rule multiplies what lies on the way: error {d} × weight {w} × slope of tanh (1 − {h}² = {s}) = {g}.',
        'Quy tắc chuỗi nhân mọi thứ nằm trên đường đi: sai số {d} × trọng số {w} × độ dốc của tanh (1 − {h}² = {s}) = {g}.',
        { d: n(outer), w: n(weight, 1), h: n(before.h[j]), s: n(1 - before.h[j] ** 2), g: n(inner[j]) },
      ),
      packet: blame(`d-${id}`, inner[j]),
    });
  });
  const rows: Label[][] = WEIGHT_NAMES.flatMap((names, l) => names.map((name, i) => [name, n(old[l][i]), n(gradient.weights[l][i]), n(net.weights[l][i])]));
  const table: StatePanel = { id: 'weights', nodeId: 'out', title: L('Weights before and after', 'Trọng số trước và sau'), columns: [L('Weight', 'Trọng số'), L('Before', 'Trước'), 'Gradient', L('After', 'Sau')], rows };
  t.local('out', {
    title: L('Every weight takes one step', 'Mỗi trọng số bước một bước'),
    detail: say('The gradient of a weight is the error behind it times the input in front of it. The new weight is the old one minus {r} × gradient. The biases move in the same way.', 'Gradient của một trọng số bằng sai số ở phía sau nhân với đầu vào ở phía trước. Trọng số mới bằng trọng số cũ trừ {r} × gradient. Các bias cũng thay đổi theo cách đó.', { r: rate }),
    state: [table],
  });

  t.phase(L('Did it help?', 'Có ích không?'));
  t.hop('out', 'loss', {
    title: say('The same example again: {p}%', 'Lại ví dụ đó: {p}%', { p: n(after.p * 100, 1) }),
    detail: say('The loss fell from {a} to {b}. Training is this step repeated thousands of times, with the average gradient of a batch instead of one example.', 'Loss giảm từ {a} xuống {b}. Huấn luyện là lặp lại bước này hàng nghìn lần, dùng gradient trung bình của một batch thay vì một ví dụ.', { a: n(before.loss), b: n(after.loss) }),
    status: 'success',
    packet: number('p2', `p = ${n(after.p)}`, 'p', n(after.p, 4)),
  });
  return t.build({ ok: true, code: 'learned', summary: say('One step moved the answer from {a}% to {b}%.', 'Một bước đưa câu trả lời từ {a}% lên {b}%.', { a: n(before.p * 100, 1), b: n(after.p * 100, 1) }) });
}

// --- Scenario 2: the signal that fades ------------------------------------------------

const DEPTH = 6;

/** One neuron per layer, weight 1, bias 0: what reaches layer 1 is a product of slopes. */
export function fadingSignal(kind: 'sigmoid' | 'relu'): { outputs: number[]; signal: number[] } {
  const outputs = [0.5];
  for (let l = 1; l <= DEPTH; l++) outputs.push(kind === 'relu' ? Math.max(0, outputs[l - 1]) : sigmoid(outputs[l - 1]));
  const signal = new Array<number>(DEPTH + 1).fill(0);
  signal[DEPTH] = 1;
  for (let l = DEPTH; l >= 1; l--) signal[l - 1] = signal[l] * (kind === 'relu' ? 1 : outputs[l] * (1 - outputs[l]));
  return { outputs, signal };
}

export function vanishingGradient(): Trace {
  const dim = fadingSignal('sigmoid');
  const nodes: TraceNode[] = [
    ...Array.from({ length: DEPTH }, (_, index): TraceNode => ({ id: `l${index + 1}`, kind: 'process', label: say('Layer {n}', 'Lớp {n}', { n: index + 1 }), caption: 'sigmoid', position: { x: index * 165, y: index % 2 ? 210 : 60 } })),
    { id: 'loss', kind: 'stage', label: L('Loss', 'Loss'), position: { x: DEPTH * 165, y: 60 } },
  ];
  const links: TraceLink[] = nodes.slice(1).map((node, index) => ({ id: `${nodes[index].id}-${node.id}`, a: nodes[index].id, b: node.id }));
  const t = traceBuilder({ id: 'vanishing-gradient', title: L('A signal through six sigmoid layers', 'Một tín hiệu đi qua sáu lớp sigmoid'), nodes, links, lanes: nodes.map((node) => node.id) });
  t.phase(L('Backward', 'Lan truyền ngược'));
  t.hop('loss', `l${DEPTH}`, { title: L('The error starts at full strength', 'Sai số xuất phát với toàn bộ cường độ'), detail: L('To keep the arithmetic visible, every layer is one neuron with weight 1. The error entering the last layer is 1.', 'Để phép tính dễ thấy, mỗi lớp chỉ là một nơ-ron với trọng số 1. Sai số đi vào lớp cuối bằng 1.'), packet: blame('g', 1) });
  for (let l = DEPTH; l >= 2; l--) {
    const slope = dim.outputs[l] * (1 - dim.outputs[l]);
    t.hop(`l${l}`, `l${l - 1}`, {
      title: say('× {s}', '× {s}', { s: n(slope) }),
      detail: say('The sigmoid of layer {l} puts out {a}. Its slope there is {a} × (1 − {a}) = {s}, and it can never be more than 0.25. What is left: {g}.', 'Sigmoid của lớp {l} trả ra {a}. Độ dốc tại đó là {a} × (1 − {a}) = {s}, và không bao giờ vượt quá 0.25. Còn lại: {g}.', { l, a: n(dim.outputs[l]), s: n(slope), g: dim.signal[l - 1].toPrecision(3) }),
      packet: { ...blame(`g-${l}`, dim.signal[l - 1]), summary: `∂L = ${dim.signal[l - 1].toPrecision(2)}` },
    });
  }
  const first = dim.signal[0];
  t.local('l1', {
    status: 'error',
    title: L('Hardly anything arrives', 'Hầu như không còn gì tới nơi'),
    detail: say('The weight of layer 1 sees a gradient about {k} times smaller than the last layer. It learns that much more slowly, although it is the layer that has to make sense of the raw input.', 'Trọng số ở lớp 1 nhận gradient nhỏ hơn lớp cuối khoảng {k} lần. Nó học chậm đi chừng ấy, dù chính nó là lớp phải hiểu đầu vào thô.', { k: Math.round(1 / first) }),
    state: [
      {
        id: 'compare',
        nodeId: 'l1',
        title: L('Gradient at the input of each layer', 'Gradient tại đầu vào của từng lớp'),
        columns: [L('Layer', 'Lớp'), 'sigmoid', 'ReLU'],
        rows: Array.from({ length: DEPTH }, (_, index) => [String(DEPTH - index), dim.signal[DEPTH - index - 1].toPrecision(3), n(fadingSignal('relu').signal[DEPTH - index - 1], 1)]),
      },
    ],
  });
  return t.build({ ok: false, code: 'vanished', summary: say('Of an error of 1, {g} reached the first layer. ReLU, whose slope is 1 where it is active, would have passed on all of it.', 'Từ sai số bằng 1, chỉ {g} tới được lớp đầu tiên. ReLU, với độ dốc bằng 1 ở vùng hoạt động, sẽ chuyển tiếp trọn vẹn.', { g: first.toPrecision(2) }) });
}

// --- Scenario 3: the same valley with three step sizes ----------------------------------

const TARGET = 2;

/** loss = (w·x − y)², one weight, one example with x = 1 and y = 2: the best weight is 2. */
export function hops(rate: number, count = 5): { w: number; loss: number; slope: number }[] {
  let w = 0;
  return Array.from({ length: count + 1 }, () => {
    const now = { w, loss: (w - TARGET) ** 2, slope: 2 * (w - TARGET) };
    w -= rate * now.slope;
    return now;
  });
}

export function threeStepSizes(): Trace {
  const nodes: TraceNode[] = [
    { id: 'weight', kind: 'process', label: L('The weight', 'Trọng số'), caption: L('starts at 0', 'bắt đầu từ 0'), position: { x: 0, y: 100 } },
    { id: 'loss', kind: 'stage', label: L('Loss', 'Loss'), caption: '(w − 2)²', position: { x: 380, y: 100 } },
  ];
  const t = traceBuilder({ id: 'three-step-sizes', title: L('Three learning rates in one valley', 'Ba learning rate trong một thung lũng'), nodes, links: [{ id: 'w-l', a: 'weight', b: 'loss' }], lanes: ['weight', 'loss'] });
  const runs: { rate: number; name: LocalizedText; why: LocalizedText }[] = [
    { rate: 0.1, name: L('Rate 0.1', 'Learning rate 0,1'), why: L('Each step covers a fifth of the distance that is left. Safe, and slow.', 'Mỗi bước đi được một phần năm quãng đường còn lại. An toàn, và chậm.') },
    { rate: 0.45, name: L('Rate 0.45', 'Learning rate 0,45'), why: L('Each step covers nine tenths of what is left. Close to ideal for this valley.', 'Mỗi bước đi được chín phần mười quãng còn lại. Gần như lý tưởng cho thung lũng này.') },
    { rate: 1.1, name: L('Rate 1.1', 'Learning rate 1,1'), why: L('Each step lands on the other side, further away than before. The curvature is 2, so everything above 2/2 = 1 diverges.', 'Mỗi bước rơi sang phía bên kia, xa hơn lúc trước. Độ cong là 2, nên mọi mức trên 2/2 = 1 đều phân kỳ.') },
  ];
  for (const { rate, name, why } of runs) {
    t.phase(name);
    const path = hops(rate);
    path.slice(0, 3).forEach(({ w, loss, slope }, index) => {
      t.hop('weight', 'loss', { title: say('w = {w}, loss {l}', 'w = {w}, loss {l}', { w: n(w, 2), l: n(loss, 2) }), detail: say('The slope here is 2 × ({w} − 2) = {s}.', 'Độ dốc ở đây là 2 × ({w} − 2) = {s}.', { w: n(w, 2), s: n(slope, 2) }), packet: number(`w-${rate}-${index}`, `w = ${n(w, 2)}`, 'w', n(w, 4)) });
      t.hop('loss', 'weight', { title: say('Step: −{r} × {s}', 'Bước: −{r} × {s}', { r: rate, s: n(slope, 2) }), detail: why, packet: blame(`s-${rate}-${index}`, slope) });
    });
    const last = path[path.length - 1];
    t.local('weight', {
      status: rate > 1 ? 'error' : 'success',
      title: say('After 5 steps: w = {w}, loss {l}', 'Sau 5 bước: w = {w}, loss {l}', { w: n(last.w, 2), l: n(last.loss, 3) }),
      detail: why,
      state: [{ id: `path-${rate}`, nodeId: 'weight', title: say('Path at rate {r}', 'Đường đi với learning rate {r}', { r: rate }), columns: [L('Step', 'Bước'), 'w', 'loss'], rows: path.map((moment, index) => [String(index), n(moment.w), n(moment.loss)]) }],
    });
  }
  return t.build({ ok: true, code: 'compared', summary: L('Too small wastes time, too large destroys the run, and the border between them depends on how curved the valley is.', 'Quá nhỏ thì phí thời gian, quá lớn thì hỏng cả lần chạy, và ranh giới giữa hai bên phụ thuộc vào độ cong của thung lũng.') });
}

export const INTRO = L(
  'Follow single numbers through the smallest networks that can show how learning works: forward to a guess, backward to the blame, and one step downhill. The second story shows a signal that fades on its way through many layers, the third what the size of the step decides.',
  'Hãy theo từng con số đi qua những mạng nhỏ nhất đủ để thấy việc học diễn ra thế nào: đi xuôi để có dự đoán, đi ngược để quy lỗi, rồi bước một bước xuống dốc. Câu chuyện thứ hai cho thấy một tín hiệu tắt dần khi đi qua nhiều lớp, câu chuyện thứ ba cho thấy độ dài bước quyết định điều gì.',
);

export const SCENARIOS = [
  { id: 'one-step', label: L('One training step', 'Một bước huấn luyện'), build: oneTrainingStep },
  { id: 'vanishing', label: L('A fading signal', 'Tín hiệu tắt dần'), build: vanishingGradient },
  { id: 'step-size', label: L('Three learning rates', 'Ba learning rate'), build: threeStepSizes },
];

