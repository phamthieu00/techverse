import { L } from '@techverse/i18n';
import { random, type Keep, type Task } from '../../../bench';
import { assign, bestGrouping, explained, inertiaOf, recentre, silhouette } from '../engine/kmeans';
import { PLANE, SHOPPERS, VIEWS, type Shopper, type View } from './shoppers';

export const FEWEST = 2;
export const MOST = 5;
const STARTS = 10;

export interface GroupState {
  scaled: boolean;
  /** Centres in visits and dollars, whatever the algorithm sees. Their number is k. */
  centres: readonly Shopper[];
  /** Group of every shopper, by nearest centre. */
  groups: readonly number[];
  /** What the next half round does: move the centres, or let the shoppers choose again. */
  next: 'move' | 'choose';
  /** Nothing changed in the last round: the algorithm has converged. */
  settled: boolean;
  rounds: number;
  /** Which random draw of starting centres comes next. */
  draw: number;
}

const view = (scaled: boolean): View => VIEWS[scaled ? 'scaled' : 'plain'];
const nearest = (scaled: boolean, centres: readonly Shopper[]) => assign(view(scaled).points, centres.map(view(scaled).see));

/** Centres somewhere, everybody with the nearest one, and no round played yet. */
function placed(state: GroupState, scaled: boolean, centres: readonly Shopper[]): GroupState {
  return { ...state, scaled, centres, groups: nearest(scaled, centres), next: 'move', settled: false, rounds: 0 };
}

/** k random shoppers as starting centres. */
export function randomStart(state: GroupState, k = state.centres.length): GroupState {
  const source = random(500 + 13 * state.draw + k);
  return placed({ ...state, draw: state.draw + 1 }, state.scaled, source.shuffle(SHOPPERS).slice(0, k).map(({ visits, spend }) => ({ visits, spend })));
}

export function setScaled(state: GroupState, scaled: boolean): GroupState {
  return scaled === state.scaled ? state : placed(state, scaled, state.centres);
}

export function moveCentre(state: GroupState, index: number, to: Shopper): GroupState {
  const inside = { visits: Math.min(PLANE.visits, Math.max(0, to.visits)), spend: Math.min(PLANE.spend, Math.max(0, to.spend)) };
  return placed(state, state.scaled, state.centres.map((centre, i) => (i === index ? inside : centre)));
}

export function halfRound(state: GroupState): GroupState {
  if (state.settled) return state;
  const { points, see, back } = view(state.scaled);
  if (state.next === 'move') return { ...state, centres: recentre(points, state.groups, state.centres.map(see)).map(back), next: 'choose', rounds: state.rounds + 1 };
  const groups = nearest(state.scaled, state.centres);
  return { ...state, groups, next: 'move', settled: groups.every((group, i) => group === state.groups[i]) };
}

/** Plays all rounds at once. */
export function playedOut(state: GroupState): GroupState {
  let at = state;
  while (!at.settled) at = halfRound(at);
  return at;
}

/** Ten starts, spread out as k-means++ does it, and the best result of them. */
export function bestOfTen(state: GroupState, scaled = state.scaled, k = state.centres.length): GroupState {
  const { points, back } = view(scaled);
  const { centres, groups, rounds } = bestGrouping(points, k, random(1), STARTS);
  return { ...state, scaled, centres: centres.map(back), groups, next: 'move', settled: true, rounds };
}

export interface GroupReport {
  inertia: number;
  silhouette: number;
  /** Share of the differences in each column that the groups account for. */
  visits: number;
  spend: number;
}

export function reportOf({ scaled, centres, groups }: Pick<GroupState, 'scaled' | 'centres' | 'groups'>): GroupReport {
  const { points, see } = view(scaled);
  return {
    inertia: inertiaOf(points, groups, centres.map(see)),
    silhouette: silhouette(points, groups),
    visits: explained(SHOPPERS.map((shopper) => shopper.visits), groups),
    spend: explained(SHOPPERS.map((shopper) => shopper.spend), groups),
  };
}

export interface Judged {
  k: number;
  inertia: number;
  silhouette: number;
}

const judged = new Map<boolean, Judged[]>();

/** The best grouping for k = 1 to 8, for the elbow and the silhouette. */
export function everyK(scaled: boolean): Judged[] {
  const known = judged.get(scaled);
  if (known) return known;
  const { points } = view(scaled);
  const list = Array.from({ length: 8 }, (_, i) => {
    const { groups, inertia } = bestGrouping(points, i + 1, random(1), STARTS);
    return { k: i + 1, inertia, silhouette: silhouette(points, groups) };
  });
  judged.set(scaled, list);
  return list;
}

export const TARGET = { visits: 0.5, silhouette: 0.65, both: 0.75, worse: 1.5 };

/** Two centres side by side among the rare small buyers, one for everybody who comes often, one for the rare big buyers. */
const TRAP: readonly Shopper[] = [
  { visits: 2, spend: 900 },
  { visits: 6, spend: 1_600 },
  { visits: 15.5, spend: 3_000 },
  { visits: 5, spend: 4_400 },
];

const start = (): GroupState => randomStart({ scaled: false, centres: [], groups: [], next: 'move', settled: false, rounds: 0, draw: 1 }, 3);

export const groupTask: Task<GroupState> = {
  id: 'customer-groups',
  scored: false,
  mode: 'steps',
  brief: L(
    'A grocery chain wants to write different letters to different kinds of customers, but nobody knows which kinds there are. You have 180 customers with two numbers each: visits per month and dollars spent per year. There is no right answer in the table.\n\nk-means looks for groups: every customer joins the nearest centre, every centre moves to the middle of its customers, and this repeats until nothing changes. You can drag the centres.',
    'Một chuỗi cửa hàng thực phẩm muốn viết những lá thư khác nhau cho những kiểu khách khác nhau, nhưng không ai biết có những kiểu nào. Bạn có 180 khách, mỗi khách hai con số: số lượt ghé mỗi tháng và số đô la chi mỗi năm. Trong bảng không có đáp án đúng.\n\nk-means đi tìm các nhóm: mỗi khách theo tâm gần nhất, mỗi tâm dời tới chính giữa các khách của nó, và lặp lại cho tới khi không còn gì thay đổi. Bạn có thể kéo các tâm.',
  ),
  goals: [
    {
      id: 'settle',
      text: L('Let k-means run until it settles: a full round in which no customer changes sides.', 'Cho k-means chạy tới khi nó ổn định: trọn một vòng mà không khách nào đổi nhóm.'),
      hint: L('Press **Run**, or play it slowly with **Half a round**.', 'Bấm **Chạy**, hoặc đi chậm bằng **Nửa vòng**.'),
      done: (state) => state.settled,
      show: playedOut,
    },
    {
      id: 'scale',
      text: L(
        'Look at the groups: they are stripes of spending, and it makes no difference how often somebody comes. Change what the algorithm sees, so that the settled groups explain at least 50% of the differences in **visits**.',
        'Hãy nhìn các nhóm: chúng là những dải theo mức chi tiêu, còn ai đó ghé bao nhiêu lần thì chẳng quan trọng. Hãy đổi thứ mà thuật toán nhìn thấy, để các nhóm đã ổn định giải thích ít nhất 50% khác biệt về **số lượt ghé**.',
      ),
      hint: L('A distance adds the squares of both differences. 500 dollars against 5 visits: which of the two decides?', 'Khoảng cách cộng bình phương của cả hai hiệu số. 500 đô la so với 5 lượt ghé: bên nào quyết định?'),
      done: (state) => state.settled && reportOf(state).visits >= TARGET.visits,
      show: (state) => bestOfTen(state, true),
    },
    {
      id: 'k',
      text: L(
        'Now choose the number of groups. Settle on a k with a mean silhouette of at least 0.65 whose groups explain at least 75% of **both** columns.',
        'Giờ hãy chọn số nhóm. Chốt một giá trị k có silhouette trung bình ít nhất 0,65 và các nhóm giải thích ít nhất 75% của **cả hai** cột.',
      ),
      hint: L('Look for the bend in the inertia curve and the peak of the silhouette. Then let ten starts find the best grouping for that k.', 'Tìm chỗ gãy trên đường inertia và đỉnh của silhouette. Sau đó để mười lần khởi đầu tìm cách chia tốt nhất cho k đó.'),
      done: (state) => {
        const { silhouette: score, visits, spend } = reportOf(state);
        return state.settled && score >= TARGET.silhouette && visits >= TARGET.both && spend >= TARGET.both;
      },
      show: (state) => bestOfTen(state, true, 4),
    },
    {
      id: 'stuck',
      text: L(
        'k-means promises less than people think. With the same scaling and the same four groups, drag the centres to a start from which it settles on something much worse: an inertia at least 1.5 times the best one.',
        'k-means hứa ít hơn người ta tưởng. Vẫn cách đưa về cùng thang đo đó, vẫn bốn nhóm, hãy kéo các tâm tới một điểm khởi đầu mà từ đó nó ổn định ở một kết quả tệ hơn nhiều: inertia ít nhất gấp 1,5 lần mức tốt nhất.',
      ),
      hint: L('Put two centres into the same crowd, and leave two crowds to a single centre. Each centre only ever sees its own customers.', 'Đặt hai tâm vào cùng một đám đông, và để hai đám đông cho một tâm duy nhất. Mỗi tâm chỉ nhìn thấy khách của chính nó.'),
      done: (state) => state.settled && state.scaled && state.centres.length === 4 && reportOf(state).inertia >= TARGET.worse * everyK(true)[3].inertia,
      show: (state) => playedOut(placed(state, true, TRAP)),
    },
  ],
  debrief: L(
    'Every move of k-means lowers the inertia, so it always settles, but only in the nearest valley. That is why libraries spread the starting centres (k-means++) and offer several starts. In scikit-learn the parameter is called `n_init`; set it above 1 when the result matters.\n\nAnd remember the very first picture. Without scaling, two groups reach the highest silhouette of this whole lab, and they are useless for the letters, because the score was measured in dollars as well. No number can tell you whether groups are useful. Look at what is in them.',
    'Mỗi bước của k-means đều làm giảm inertia, nên nó luôn ổn định, nhưng chỉ ở thung lũng gần nhất. Vì vậy các thư viện rải đều những tâm ban đầu (k-means++) và cho phép khởi đầu nhiều lần. Trong scikit-learn, tham số đó tên là `n_init`; hãy đặt lớn hơn 1 khi kết quả quan trọng.\n\nVà hãy nhớ bức tranh đầu tiên. Khi chưa đưa về cùng thang đo, hai nhóm đạt silhouette cao nhất trong cả bài lab này, nhưng vô dụng cho việc viết thư, vì điểm đó cũng được đo bằng đô la. Không con số nào cho bạn biết các nhóm có ích hay không. Hãy nhìn xem trong đó có những ai.',
  ),
  start,
};

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const groupKeep: Keep<GroupState> = {
  pack: ({ scaled, centres, draw, settled }) => ({ scaled, centres, draw, settled }),
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { scaled, centres, draw, settled } = raw as Record<string, unknown>;
    if (typeof scaled !== 'boolean' || !Number.isInteger(draw) || !Array.isArray(centres) || centres.length < FEWEST || centres.length > MOST) return null;
    if (!centres.every((centre: Partial<Shopper> | null) => isNumber(centre?.visits) && isNumber(centre.spend))) return null;
    const state = placed({ scaled, centres: [], groups: [], next: 'move', settled: false, rounds: 0, draw: draw as number }, scaled, centres as Shopper[]);
    // Settled centres stay settled: playing them out again changes nothing.
    return settled === true ? playedOut(state) : state;
  },
};

