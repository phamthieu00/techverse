import { L } from '@techverse/i18n';
import type { Task } from '../../bench/task';
import { featureOf, sample, type Feature, type Point, type Shape } from './engine/data';
import type { Activation, OptimizerKind } from './engine/net';
import { Session, type Example } from './engine/session';

/** What the learner sets at the playground. */
export interface Setup {
  shape: Shape;
  points: 40 | 200;
  noise: number;
  features: readonly Feature[];
  hidden: readonly number[];
  activation: Activation;
  optimizer: OptimizerKind;
  rate: number;
  decay: number;
  /** Counts up for a new draw of the weights. */
  draw: number;
}

export interface Playground {
  setup: Setup;
  points: Point[];
  session: Session;
  /** The session learns in place; a new version tells React and the goals to look again. */
  version: number;
}

const SEED: Record<Shape, number> = { halves: 31, rings: 11, corners: 41, spirals: 51 };
const TEST_POINTS = 400;
export const MAX_LAYERS = 3;
export const MAX_WIDTH = 8;

const examples = (points: readonly Point[], features: readonly Feature[]): Example[] => points.map(({ x, y, label }) => ({ input: features.map((id) => featureOf[id](x, y)), label }));

export function begin(setup: Setup): Playground {
  const seed = SEED[setup.shape];
  const points = sample(setup.shape, setup.points, setup.noise, seed);
  const test = sample(setup.shape, TEST_POINTS, setup.noise, seed + 1);
  const session = new Session(
    { inputs: setup.features.length, hidden: setup.hidden, activation: setup.activation, init: 'scaled', seed: 3 + setup.draw, optimizer: setup.optimizer, rate: setup.rate, decay: setup.decay, batch: 16 },
    examples(points, setup.features),
    examples(test, setup.features),
  );
  return { setup, points, session, version: 0 };
}

/** A finished run with these settings, for the buttons that show how. */
const trained = (setup: Setup, steps: number): Playground => {
  const bench = begin(setup);
  bench.session.run(steps);
  return { ...bench, version: 1 };
};

const PLAIN: Setup = { shape: 'rings', points: 200, noise: 0.05, features: ['x', 'y'], hidden: [], activation: 'tanh', optimizer: 'sgd', rate: 0.1, decay: 0, draw: 0 };
const NOISY: Setup = { ...PLAIN, points: 40, noise: 0.2, hidden: [8, 8], optimizer: 'adam', rate: 0.03 };

const onlyXy = ({ features }: Setup) => features.every((id) => id === 'x' || id === 'y');
const isNoisy = ({ setup }: Playground) => setup.shape === 'rings' && setup.points === 40 && setup.noise >= 0.2;
const test = ({ session }: Playground) => session.score(session.test);

export const playgroundTask: Task<Playground> = {
  id: 'playground',
  scored: false,
  mode: 'steps',
  start: () => begin(PLAIN),
  brief: L(
    'This network is real: it trains in your browser, step by step, on the points you see. 400 other points, which it never trains on, form the test set.\n\nWork through the goals from top to bottom. Change anything you like in between; every change of the network or the data starts with new weights.',
    'Mạng nơ-ron này là thật: nó được huấn luyện ngay trong trình duyệt của bạn, từng bước một, trên những điểm bạn đang thấy. 400 điểm khác mà nó không bao giờ được học tạo thành tập test.\n\nHãy làm lần lượt các mục tiêu từ trên xuống. Ở giữa chừng bạn có thể đổi bất cứ thứ gì; mỗi lần đổi mạng hoặc dữ liệu, trọng số bắt đầu lại từ đầu.',
  ),
  goals: [
    {
      id: 'straight',
      text: L('On **Rings**, train a network without hidden layers on `x` and `y` for 300 steps.', 'Với dữ liệu **Vòng tròn**, huấn luyện một mạng không có lớp ẩn trên `x` và `y` trong 300 bước.'),
      hint: L('The bench starts with exactly this network. Press **Train** and look at the only shape its border can take.', 'Bàn thí nghiệm mở ra với đúng mạng này. Bấm **Huấn luyện** và xem đường biên của nó chỉ có thể mang hình dạng nào.'),
      done: ({ setup, session }) => setup.shape === 'rings' && setup.hidden.length === 0 && onlyXy(setup) && session.step >= 300,
      show: () => trained(PLAIN, 300),
    },
    {
      id: 'bend',
      text: L('Still on **Rings** and still with only `x` and `y`: get 97% of the test points right.', 'Vẫn dữ liệu **Vòng tròn**, vẫn chỉ `x` và `y`: đoán đúng 97% điểm test.'),
      hint: L('One hidden layer is enough. Each of its neurons draws one straight line; count how many lines it takes to fence in a circle.', 'Một lớp ẩn là đủ. Mỗi nơ-ron trong đó vẽ một đường thẳng; hãy đếm xem cần mấy đường thẳng để quây kín một hình tròn.'),
      done: (bench) => bench.setup.shape === 'rings' && bench.setup.noise <= 0.05 && onlyXy(bench.setup) && test(bench).accuracy >= 0.97,
      show: () => trained({ ...PLAIN, hidden: [4], rate: 0.3 }, 1500),
    },
    {
      id: 'by-hand',
      text: L('Now without any hidden layer: 97% on **Rings** by choosing better inputs.', 'Bây giờ bỏ hết lớp ẩn: đạt 97% trên **Vòng tròn** nhờ chọn đầu vào tốt hơn.'),
      hint: L('What the classes differ in is the distance from the middle, and that is made of `x²` and `y²`.', 'Hai lớp khác nhau ở khoảng cách tới tâm, mà khoảng cách ấy được tạo nên từ `x²` và `y²`.'),
      done: (bench) => bench.setup.shape === 'rings' && bench.setup.noise <= 0.05 && bench.setup.hidden.length === 0 && test(bench).accuracy >= 0.97,
      show: () => trained({ ...PLAIN, features: ['xx', 'yy'], optimizer: 'adam', rate: 0.1 }, 1500),
    },
    {
      id: 'spirals',
      text: L('Untangle the **Spirals** from `x` and `y` alone: 95% on the test points.', 'Gỡ rối dữ liệu **Xoắn ốc** chỉ từ `x` và `y`: đúng 95% điểm test.'),
      hint: L('A single layer runs out of lines. Stack two or three layers of 8, use ReLU, and let Adam take care of the step size.', 'Một lớp thì không đủ đường để vẽ. Hãy xếp hai hoặc ba lớp 8 nơ-ron, dùng ReLU, và để Adam lo độ dài bước.'),
      done: (bench) => bench.setup.shape === 'spirals' && bench.setup.noise <= 0.05 && onlyXy(bench.setup) && test(bench).accuracy >= 0.95,
      show: () => trained({ ...PLAIN, shape: 'spirals', noise: 0, hidden: [8, 8], activation: 'relu', optimizer: 'adam', rate: 0.03 }, 3000),
    },
    {
      id: 'memorise',
      text: L('Make a network memorise: **Rings** with 40 points and noise 0.2, training loss below 0.05, test loss above 1.', 'Khiến một mạng học thuộc lòng: **Vòng tròn** với 40 điểm và nhiễu 0,2, loss huấn luyện dưới 0,05, loss test trên 1.'),
      hint: L('Give it far more weights than it has points, no weight decay, and a lot of time. Watch the two curves part.', 'Cho nó nhiều trọng số hơn hẳn số điểm, không weight decay, và thật nhiều thời gian. Hãy xem hai đường cong tách nhau ra.'),
      done: (bench) => isNoisy(bench) && bench.session.score(bench.session.train).loss < 0.05 && test(bench).loss > 1,
      show: () => trained(NOISY, 3000),
    },
    {
      id: 'restrain',
      text: L('Same 40 noisy points, at least two hidden layers of 6 or more: after 1,500 steps the test loss is still below 0.4.', 'Vẫn 40 điểm nhiễu ấy, ít nhất hai lớp ẩn từ 6 nơ-ron trở lên: sau 1.500 bước, loss test vẫn dưới 0,4.'),
      hint: L('Weight decay makes large weights expensive, and sharp corners need large weights. Too much of it, and the network says nothing at all.', 'Weight decay khiến trọng số lớn trở nên đắt đỏ, mà các góc gắt lại cần trọng số lớn. Nhưng quá tay thì mạng chẳng nói được gì nữa.'),
      done: (bench) => isNoisy(bench) && bench.setup.hidden.filter((size) => size >= 6).length >= 2 && bench.session.step >= 1500 && test(bench).loss < 0.4,
      show: () => trained({ ...NOISY, decay: 0.01 }, 3000),
    },
  ],
  debrief: L(
    'You have seen the whole trade of deep learning in small. Without hidden layers a network can only cut the plane with one straight line, unless a person hands it the right inputs. Hidden layers build such inputs themselves, and depth lets them reuse each other’s work.\n\nThe same power memorises noise. The training loss cannot show that; only points the network has never seen can. Weight decay, more data, a smaller network and stopping early all push in the same direction.',
    'Bạn vừa thấy toàn bộ nghề deep learning ở dạng thu nhỏ. Không có lớp ẩn, mạng chỉ cắt được mặt phẳng bằng một đường thẳng, trừ khi có người đưa cho nó đúng đầu vào. Lớp ẩn tự tạo ra những đầu vào như thế, và nhờ chiều sâu, các lớp dùng lại được công sức của nhau.\n\nChính sức mạnh ấy cũng học thuộc cả nhiễu. Loss huấn luyện không cho thấy điều đó; chỉ những điểm mạng chưa từng thấy mới cho thấy. Weight decay, thêm dữ liệu, mạng nhỏ hơn và dừng sớm đều kéo về cùng một hướng.',
  ),
};
