import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { fresh, greedyPolicy, greedyRoute, mean, routeOf, train, trainEpisodes, type Settings, type Training } from './learner';
import { besidePit, bestPolicy, bestValues, CELL_KINDS, CELLS, parseMap, policyValues, shortestWay, type Cell, type Rewards, type World } from './world';

/** The lab around the learner: three prepared mazes, what may be changed, and the six goals. */

export type MapId = 'rooms' | 'cliff' | 'prizes';
export const MAP_IDS: readonly MapId[] = ['rooms', 'cliff', 'prizes'];

const MAPS: Record<MapId, { rows: readonly string[]; rewards: Rewards }> = {
  rooms: {
    rows: ['S...#.....', '....#.....', '....#..#..', '.......#..', '....#..#..', '....#..#.G'],
    rewards: { goal: 10, snack: 2, pit: 20, step: 0.05 },
  },
  cliff: {
    rows: ['##########', '##########', '..........', '..........', '..........', 'SxxxxxxxxG'],
    rewards: { goal: 10, snack: 2, pit: 50, step: 1 },
  },
  prizes: {
    rows: ['...#......', '.$.#.####.', '.....S....', '.#.#.####.', '...#......', '...#.....G'],
    rewards: { goal: 10, snack: 2, pit: 20, step: 0.05 },
  },
};

export interface GridState {
  map: MapId;
  world: World;
  settings: Settings;
  training: Training;
  /** Number of the attempt. It seeds the dice, so the third attempt is the same for everybody. */
  attempt: number;
}

export function loadMap(map: MapId): World {
  const { rows, rewards } = MAPS[map];
  return { ...parseMap(rows), rewards, slip: 0 };
}

export const DEFAULTS: Settings = { method: 'q', alpha: 0.2, gamma: 0.95, epsilon: 0.1, decay: 1 };

export function begin(map: MapId, settings: Settings = DEFAULTS): GridState {
  const world = loadMap(map);
  return { map, world, settings, training: fresh(world), attempt: 1 };
}

export const chooseMap = (state: GridState, map: MapId): GridState => begin(map, state.settings);
export const forget = (state: GridState): GridState => ({ ...state, training: fresh(state.world), attempt: state.attempt + 1 });
export const tune = (state: GridState, change: Partial<Settings>): GridState => ({ ...state, settings: { ...state.settings, ...change } });
export const reward = (state: GridState, change: Partial<Rewards>): GridState => ({ ...state, world: { ...state.world, rewards: { ...state.world.rewards, ...change } } });
export const slippery = (state: GridState, slip: number): GridState => ({ ...state, world: { ...state.world, slip } });

/** Episodes after which the bench pauses by itself; by then nothing new happens. */
export const MOST_EPISODES = 5000;
export const move = (state: GridState, moves: number): GridState =>
  state.training.episodes >= MOST_EPISODES ? state : { ...state, training: train(state.world, state.settings, state.training, moves, state.attempt, MOST_EPISODES) };
export const practise = (state: GridState, episodes: number): GridState => ({ ...state, training: trainEpisodes(state.world, state.settings, state.training, episodes, state.attempt) });

export type Brush = Cell | 'start';
export const BRUSHES: readonly Brush[] = ['floor', 'wall', 'pit', 'goal', 'snack', 'start'];

/** Paints one cell. The agent keeps what it knows, and walks on from the start. */
export function paint(state: GridState, at: number, brush: Brush): GridState {
  const { world, training } = state;
  if (brush === 'start' ? at === world.start || world.cells[at] !== 'floor' : at === world.start || world.cells[at] === brush) return state;
  const next: World = brush === 'start' ? { ...world, start: at } : { ...world, cells: world.cells.map((cell, index) => (index === at ? brush : cell)) };
  return { ...state, world: next, training: { ...training, at: next.start, planned: null, episodeSteps: 0, episodeReturn: 0, last: null } };
}

/** Cells that differ from the maze that was loaded. */
export function changedCells(state: GridState): number {
  const { cells } = loadMap(state.map);
  return state.world.cells.filter((cell, at) => cell !== cells[at]).length;
}

const untouched = (state: GridState) => {
  const { goal, snack } = MAPS[state.map].rewards;
  return changedCells(state) === 0 && state.world.start === loadMap(state.map).start && state.world.rewards.goal === goal && state.world.rewards.snack === snack;
};

/** Average return and number of falls over the latest episodes. */
export const LATEST = 100;
export const latestReturn = (training: Training) => mean(training.returns.slice(-LATEST));
export const latestFalls = (training: Training) => training.ends.slice(-LATEST).filter((end) => end === 'pit').length;

/** What the learned way is worth from the start, next to the best that is possible. Both are exact. */
export function worth({ world, settings, training }: GridState): { learned: number; best: number } {
  return { learned: policyValues(world, greedyPolicy(training.q), settings.gamma)[world.start], best: bestValues(world, settings.gamma)[world.start] };
}

export const SAFE_RETURN = -9;
export const PRIZE_RETURN = 9.5;
export const PRIZE_EPISODES = 600;
export const OWN_CELLS = 10;
export const OWN_STEPS = 8;
export const OWN_SLIP = 0.1;
export const OWN_SHARE = 0.95;
const CLIFF_STEPS = 11;

const onCliff = (state: GridState) => state.map === 'cliff' && untouched(state) && state.world.slip === 0 && state.world.rewards.pit >= 20;

const OWN_ROWS = ['S...#.....', '.##.#.###.', '.#......#.', '.#.##.x.#.', '...#..x...', '##...xx#.G'];

export const gridTask: Task<GridState> = {
  id: 'grid-world',
  scored: false,
  mode: 'steps',
  brief: L(
    'An agent knows nothing about the maze. It sees which cell it stands on, chooses one of four moves and receives a number. Your job is to choose the numbers, and the way it learns from them.\n\nThe colour of a cell is the value the agent has given to it, the arrow is the move it thinks best, and the dashed line is the way it would walk without random moves. You can paint the maze at any time, even while the agent is learning.',
    'Một agent không biết gì về mê cung. Nó thấy mình đang đứng ở ô nào, chọn một trong bốn nước đi và nhận về một con số. Việc của bạn là chọn những con số đó, và cách nó học từ chúng.\n\nMàu của ô là giá trị mà agent gán cho ô đó, mũi tên là nước đi nó cho là tốt nhất, còn đường đứt nét là lối nó sẽ đi nếu không có nước đi ngẫu nhiên nào. Bạn có thể vẽ lại mê cung bất cứ lúc nào, kể cả khi agent đang học.',
  ),
  goals: [
    {
      id: 'first',
      text: L('**Rooms.** Let the agent learn until its best way leads to the big prize in 18 steps, the shortest there is.', '**Các căn phòng.** Cho agent học tới khi lối đi tốt nhất của nó dẫn tới giải lớn trong 18 bước, ngắn nhất có thể.'),
      hint: L('Press run and watch how the colour spreads backwards from the prize, one cell per visit. About a hundred episodes are enough.', 'Bấm chạy và xem màu lan ngược từ giải thưởng ra, mỗi lần ghé thêm một ô. Khoảng một trăm lượt chơi là đủ.'),
      done: (state) => {
        const route = greedyRoute(state.world, state.training.q);
        return state.map === 'rooms' && untouched(state) && route.end === 'goal' && route.cells.length - 1 === shortestWay(state.world);
      },
      show: () => practise(begin('rooms'), 200),
    },
    {
      id: 'safe',
      text: L(
        '**Cliff.** The agent has to go on exploring: ε stays at 0.1 or more, without decay, and the floor stays firm. Get a way to the prize that never passes directly beside a pit, and at least −9 points on average over the last 100 episodes.',
        '**Vách đá.** Agent phải tiếp tục khám phá: ε giữ từ 0,1 trở lên, không giảm dần, và sàn không trơn. Hãy đạt một lối tới giải thưởng không bao giờ đi sát cạnh hố, và trung bình ít nhất −9 điểm trong 100 lượt gần nhất.',
      ),
      hint: L(
        'Q-learning values a cell as if the next move were always the best one. An agent that stumbles once in ten moves should not reckon like that. The other method values what the agent really does.',
        'Q-learning định giá một ô như thể nước đi kế tiếp luôn là nước tốt nhất. Một agent cứ mười nước lại lỡ chân một lần thì không nên tính như vậy. Phương pháp kia định giá theo điều agent thật sự làm.',
      ),
      done: (state) => {
        const { settings, training, world } = state;
        if (!onCliff(state) || settings.epsilon < 0.1 || settings.decay < 1 || training.episodes < LATEST) return false;
        const route = greedyRoute(world, training.q);
        return route.end === 'goal' && !route.cells.slice(1, -1).some((at) => besidePit(world.cells, at)) && latestReturn(training) >= SAFE_RETURN;
      },
      show: () => practise(begin('cliff', { ...DEFAULTS, method: 'sarsa' }), 500),
    },
    {
      id: 'short',
      text: L('**Cliff again.** Now take the shortest way, 11 steps along the edge, and fall at most once in the last 100 episodes.', '**Vẫn vách đá.** Giờ hãy đi lối ngắn nhất, 11 bước men theo mép, và rơi nhiều nhất một lần trong 100 lượt gần nhất.'),
      hint: L('The edge is dangerous only because of the random moves. What if there were fewer of them as the agent gets better?', 'Mép vách chỉ nguy hiểm vì những nước đi ngẫu nhiên. Nếu chúng thưa dần khi agent giỏi lên thì sao?'),
      done: (state) => {
        if (!onCliff(state) || state.training.episodes < LATEST) return false;
        const route = greedyRoute(state.world, state.training.q);
        return route.end === 'goal' && route.cells.length - 1 === CLIFF_STEPS && latestFalls(state.training) <= 1;
      },
      show: () => practise(begin('cliff', { ...DEFAULTS, decay: 0.98 }), 500),
    },
    {
      id: 'explore',
      text: L(
        '**Two prizes.** The small one is worth 2 and near, the big one 10 and out of sight. Within the first 600 episodes, make the agent go for the big one and earn at least 9.5 points on average over its last 100 episodes.',
        '**Hai giải thưởng.** Giải nhỏ đáng 2 điểm và ở gần, giải lớn đáng 10 điểm và khuất tầm mắt. Trong 600 lượt đầu, hãy khiến agent chọn giải lớn và kiếm trung bình ít nhất 9,5 điểm trong 100 lượt gần nhất.',
      ),
      hint: L(
        'An agent that has found 2 points stops looking. Many random moves find the 10, but as long as they continue they also cost points. Start high, and choose how fast ε falls. “Forget everything” gives you a new attempt with new luck.',
        'Agent đã tìm thấy 2 điểm thì thôi tìm nữa. Nhiều nước đi ngẫu nhiên sẽ tìm ra 10 điểm, nhưng còn tiếp diễn thì chúng còn làm mất điểm. Hãy bắt đầu cao, rồi chọn ε giảm nhanh tới đâu. “Quên hết” cho bạn một lần thử mới với vận may mới.',
      ),
      done: (state) => {
        const { training, world } = state;
        if (state.map !== 'prizes' || !untouched(state) || training.episodes < LATEST || training.episodes > PRIZE_EPISODES) return false;
        return greedyRoute(world, training.q).end === 'goal' && latestReturn(training) >= PRIZE_RETURN;
      },
      show: () => practise(begin('prizes', { ...DEFAULTS, epsilon: 1, decay: 0.99 }), 550),
    },
    {
      id: 'impatient',
      text: L('**The same prizes, another judgement.** Do not touch the maze or the prizes. Make the small prize the right decision, and let the agent learn it.', '**Vẫn hai giải đó, cách đánh giá khác.** Đừng đụng tới mê cung hay giải thưởng. Hãy làm cho giải nhỏ trở thành quyết định đúng, và để agent học được điều đó.'),
      hint: L('The big prize is two steps further away. How much must a point lose with every step so that 10 points in 7 steps are worth less than 2 points in 5?', 'Giải lớn xa hơn hai bước. Mỗi bước một điểm phải mất giá bao nhiêu để 10 điểm sau 7 bước không bằng 2 điểm sau 5 bước?'),
      done: (state) => state.map === 'prizes' && untouched(state) && greedyRoute(state.world, state.training.q).end === 'snack' && routeOf(state.world, bestPolicy(state.world, state.settings.gamma)).end === 'snack',
      show: () => practise(begin('prizes', { ...DEFAULTS, gamma: 0.4, epsilon: 0.5, decay: 0.99 }), 400),
    },
    {
      id: 'own',
      text: L(
        '**Your own maze.** Change at least 10 cells, make the floor slippery (10% or more) and keep the big prize at least 8 steps away. Then train an agent whose way is worth at least 95% of the best possible.',
        '**Mê cung của bạn.** Đổi ít nhất 10 ô, cho sàn trơn (từ 10%) và đặt giải lớn cách xa ít nhất 8 bước. Rồi huấn luyện một agent có lối đi đáng giá ít nhất 95% mức tốt nhất có thể.',
      ),
      hint: L('On a slippery floor every result is partly luck, and a large α chases the luck. Look at the two numbers under the maze: what the learned way is worth and what the best one is worth.', 'Trên sàn trơn, kết quả nào cũng có phần may rủi, và α lớn thì chạy theo may rủi. Hãy nhìn hai con số dưới mê cung: lối đi đã học đáng giá bao nhiêu và lối tốt nhất đáng giá bao nhiêu.'),
      done: (state) => {
        if (changedCells(state) < OWN_CELLS || state.world.slip < OWN_SLIP || (shortestWay(state.world) ?? 0) < OWN_STEPS) return false;
        const { learned, best } = worth(state);
        return best > 0 && learned >= OWN_SHARE * best;
      },
      show: () => {
        const start = begin('rooms', { ...DEFAULTS, alpha: 0.1, epsilon: 1, decay: 0.995 });
        const world: World = { ...start.world, ...parseMap(OWN_ROWS), slip: OWN_SLIP };
        return practise({ ...start, world, training: fresh(world) }, 1500);
      },
    },
  ],
  debrief: L(
    'You have used the whole vocabulary of reinforcement learning. The **reward** says what counts, **γ** how far ahead it counts, **ε** how much the agent risks in order to find out, and **α** how quickly it believes what it sees.\n\nTwo things carry over to every larger system. An agent that has found something good enough does not look for something better by itself. And the best way depends on who walks it: an agent that still stumbles needs a different way from one that no longer does.',
    'Bạn đã dùng trọn bộ từ vựng của học tăng cường. **Phần thưởng** nói điều gì đáng kể, **γ** nói nó còn đáng kể tới bao xa, **ε** nói agent chịu mạo hiểm bao nhiêu để tìm hiểu, còn **α** nói nó tin điều vừa thấy nhanh tới đâu.\n\nHai điều đúng với mọi hệ thống lớn hơn. Một agent đã tìm được thứ tạm đủ tốt thì không tự đi tìm thứ tốt hơn. Và lối đi tốt nhất tuỳ vào người đi: một agent còn hay lỡ chân cần lối khác với một agent không còn lỡ chân nữa.',
  ),
  start: () => begin('rooms'),
};

// --- After a reload -----------------------------------------------------------------------------

const within = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && value >= low && value <= high;

/** Keeps the maze and the settings. What the agent has learned is quickly learned again. */
export const gridKeep: Keep<GridState> = {
  pack: ({ map, world, settings }) => ({ map, world, settings }),
  unpack: (raw) => {
    const { map, world, settings } = (raw ?? {}) as Partial<GridState>;
    if (!map || !MAP_IDS.includes(map) || !world || !settings) return null;
    const { cells, start, rewards, slip } = world;
    if (!Array.isArray(cells) || cells.length !== CELLS || !cells.every((cell) => CELL_KINDS.includes(cell as Cell))) return null;
    if (!Number.isInteger(start) || !within(start, 0, CELLS - 1) || cells[start] !== 'floor' || !within(slip, 0, 0.5)) return null;
    if (!rewards || !within(rewards.goal, 0, 100) || !within(rewards.snack, 0, 100) || !within(rewards.pit, 0, 100) || !within(rewards.step, 0, 10)) return null;
    const { method, alpha, gamma, epsilon, decay } = settings;
    if ((method !== 'q' && method !== 'sarsa') || !within(alpha, 0, 1) || !within(gamma, 0, 0.99) || !within(epsilon, 0, 1) || !within(decay, 0, 1)) return null;
    const clean: World = { cells, start, rewards: { goal: rewards.goal, snack: rewards.snack, pit: rewards.pit, step: rewards.step }, slip };
    return { map, world: clean, settings: { method, alpha, gamma, epsilon, decay }, training: fresh(clean), attempt: 1 };
  },
};
