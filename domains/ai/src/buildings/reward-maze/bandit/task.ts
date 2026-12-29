import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { random } from '../../../bench/random';
import { ARMS, MARKETS, serve, startRace, uncertainty, type Knobs, type Race, type Strategy, type WorldId } from './bandit';

/** The lab: sixty visitors by hand, then four strategies against each other in a steady and in a changing world. */

export const HAND_VISITORS = 60;
/** What the four machines of the first part really pay. Shown only at the end. */
export const HAND_RATES: readonly number[] = [0.28, 0.12, 0.45, 0.33];
const HAND_SEED = 2024;

export interface Pull {
  arm: number;
  win: boolean;
}

export interface SlotState {
  hand: readonly Pull[];
  world: WorldId;
  knobs: Knobs;
  race: Race;
  /** Regret at the end of the race before this one, to compare with. */
  previous: Record<Strategy, number> | null;
}

export const FIRST_KNOBS: Knobs = { testSize: 2400, epsilon: 0.01, bonus: 1.4, memory: null, floor: 0 };

export function pull(state: SlotState, arm: number): SlotState {
  if (state.hand.length >= HAND_VISITORS) return state;
  const win = random(HAND_SEED + state.hand.length * 0x9e3779b9).next() < HAND_RATES[arm];
  return { ...state, hand: [...state.hand, { arm, win }] };
}

export interface HandReport {
  wins: number;
  /** Clicks that the choices were worth on average, and what the best machine would have been worth. */
  expected: number;
  ideal: number;
  perArm: { views: number; wins: number }[];
}

export function handReport(hand: readonly Pull[]): HandReport {
  const perArm = Array.from({ length: ARMS }, (_, arm) => {
    const views = hand.filter((entry) => entry.arm === arm);
    return { views: views.length, wins: views.filter((entry) => entry.win).length };
  });
  return {
    wins: hand.filter((entry) => entry.win).length,
    expected: hand.reduce((sum, entry) => sum + HAND_RATES[entry.arm], 0),
    ideal: hand.length * Math.max(...HAND_RATES),
    perArm,
  };
}

export const isOver = (state: SlotState) => state.race.visitor >= MARKETS[state.world].visitors;

const again = (state: SlotState): SlotState => ({ ...state, race: startRace(), previous: isOver(state) ? state.race.regret : state.previous });
/** Every change starts a new race, so a curve always belongs to one setting. */
export const turn = (state: SlotState, change: Partial<Knobs>): SlotState => ({ ...again(state), knobs: { ...state.knobs, ...change } });
export const enter = (state: SlotState, world: WorldId): SlotState => ({ ...state, world, race: startRace(), previous: null });
export const next = (state: SlotState, visitors: number): SlotState => ({ ...state, race: serve(state.world, state.knobs, state.race, visitors) });
export const restartRace = again;
export const finish = (state: SlotState): SlotState => next(state, MARKETS[state.world].visitors);

export const LIMITS = { split: 60, greedy: 50, ucb: 30, drift: 120, evidence: 75, margin: 0.045 };

/** The widest 95% interval among the four versions, for the strategy that learns by Thompson sampling. */
export const widest = (race: Race) => Math.max(...Array.from({ length: ARMS }, (_, arm) => uncertainty(race, 'thompson', arm)));

export const slotTask: Task<SlotState> = {
  id: 'slot-machines',
  scored: false,
  mode: 'steps',
  brief: L(
    'Four versions of a page, one stream of visitors, and nobody knows which version gets the most clicks. Every visitor who sees a weaker version is a chance lost. Every visitor who only ever sees the favourite leaves the question open whether another one is better.\n\nThis problem is called a **multi-armed bandit**, after the slot machines with one arm. First play it yourself. Then let four strategies compete on the same visitors, and count what each one loses against somebody who knew the best version from the start. That loss is the **regret**.',
    'Bốn phiên bản của một trang, một dòng khách ghé thăm, và không ai biết phiên bản nào được bấm nhiều nhất. Mỗi người khách phải xem một phiên bản kém hơn là một cơ hội bị mất. Còn nếu mọi khách đều chỉ xem phiên bản đang được ưa chuộng thì không ai biết có phiên bản nào tốt hơn không.\n\nBài toán này có tên là **multi-armed bandit**, theo tên những máy đánh bạc có một cần gạt. Trước hết hãy tự chơi. Rồi để bốn chiến lược thi với nhau trên cùng những người khách, và đếm xem mỗi chiến lược mất bao nhiêu so với một người biết trước phiên bản tốt nhất. Phần mất đó gọi là **regret** (sự hối tiếc).',
  ),
  goals: [
    {
      id: 'hand',
      text: L('**By hand.** Serve 60 visitors yourself and get as many clicks as you can.', '**Bằng tay.** Tự phục vụ 60 người khách và lấy được càng nhiều lượt bấm càng tốt.'),
      hint: L('Try every machine a few times, then favour the best one, but go back to the second best now and then: a handful of tries says little.', 'Thử mỗi máy vài lần, rồi ưu tiên máy tốt nhất, nhưng thỉnh thoảng quay lại máy tốt thứ nhì: vài lần thử nói lên rất ít.'),
      done: (state) => state.hand.length >= HAND_VISITORS,
      show: (state) => {
        let now = state;
        while (now.hand.length < HAND_VISITORS) {
          const { perArm } = handReport(now.hand);
          const rate = (arm: number) => (perArm[arm].wins + 1) / (perArm[arm].views + 1);
          now = pull(now, [0, 1, 2, 3].reduce((best, arm) => (rate(arm) > rate(best) ? arm : best)));
        }
        return now;
      },
    },
    {
      id: 'tune',
      text: L(
        '**Steady world.** Run a race to the end in which the even split loses at most 60 clicks, ε-greedy at most 50 and UCB at most 30.',
        '**Thế giới ổn định.** Chạy trọn một cuộc đua mà chia đều mất nhiều nhất 60 lượt bấm, ε-greedy nhiều nhất 50 và UCB nhiều nhất 30.',
      ),
      hint: L('Each of the three has one knob, and each knob can be wrong in both directions. A test that never ends shows weak versions to thousands; one that ends too early picks the wrong winner.', 'Mỗi chiến lược có một núm vặn, và núm nào cũng có thể sai theo cả hai hướng. Một đợt thử không bao giờ kết thúc thì cho hàng nghìn người xem bản kém; kết thúc quá sớm thì chọn nhầm người thắng.'),
      done: ({ world, race }) => world === 'steady' && race.visitor === MARKETS.steady.visitors && race.regret.split <= LIMITS.split && race.regret.greedy <= LIMITS.greedy && race.regret.ucb <= LIMITS.ucb,
      show: (state) => finish(turn(enter(state, 'steady'), { testSize: 600, epsilon: 0.05, bonus: 0.3, memory: null, floor: 0 })),
    },
    {
      id: 'drift',
      text: L(
        '**Changing world.** After visitor 2,000 the best version loses its appeal and another one becomes the best. Thompson sampling needed no knob so far. Make it lose at most 120 clicks here.',
        '**Thế giới thay đổi.** Sau người khách thứ 2.000, phiên bản tốt nhất hết hấp dẫn và một phiên bản khác thành tốt nhất. Tới giờ Thompson sampling chưa cần núm vặn nào. Ở đây hãy khiến nó mất nhiều nhất 120 lượt bấm.',
      ),
      hint: L('Two thousand old visitors outvote a hundred new ones for a long time. How many of the latest visitors should count? Too few, and the strategy never becomes sure of anything.', 'Hai nghìn người khách cũ lấn át một trăm người khách mới trong thời gian dài. Nên tính bao nhiêu người khách gần nhất? Quá ít thì chiến lược không bao giờ chắc chắn được điều gì.'),
      done: ({ world, race }) => world === 'drift' && race.visitor === MARKETS.drift.visitors && race.regret.thompson <= LIMITS.drift,
      show: (state) => finish(turn(enter(state, 'drift'), { memory: 1000, floor: 0 })),
    },
    {
      id: 'evidence',
      text: L(
        '**An answer for the meeting.** Back in the steady world somebody also wants to know how good the losers are. Thompson sampling may lose at most 75 clicks, and the rate of every version has to be known to ±4.5 points.',
        '**Một câu trả lời cho cuộc họp.** Trở lại thế giới ổn định, có người còn muốn biết các bản thua tốt tới đâu. Thompson sampling được mất nhiều nhất 75 lượt bấm, và tỷ lệ của mọi phiên bản phải được biết chính xác tới ±4,5 điểm phần trăm.',
      ),
      hint: L('A bandit stops showing the losers, so it knows little about them. Guarantee every version a small share, and look at what each additional percent costs.', 'Bandit ngừng cho xem các bản thua, nên nó biết rất ít về chúng. Hãy bảo đảm cho mỗi phiên bản một phần nhỏ, và nhìn xem mỗi phần trăm thêm vào tốn bao nhiêu.'),
      done: ({ world, race }) => world === 'steady' && race.visitor === MARKETS.steady.visitors && race.regret.thompson <= LIMITS.evidence && widest(race) <= LIMITS.margin,
      show: (state) => finish(turn(enter(state, 'steady'), { memory: null, floor: 0.05 })),
    },
  ],
  debrief: L(
    'A bandit moves visitors to the better version while it is still learning, so it costs less than a long even split. It pays for that with knowledge: about the losers it finds out only as much as it needs in order to drop them.\n\nUse one when the feedback comes quickly, the goal is a single number and the best choice may change: headlines, recommendations, prices of advertising space. Use a planned A/B test, as in the Evaluation Range, when you want to know how large the difference is, when several numbers matter, or when the effect shows only after weeks.',
    'Bandit chuyển khách sang phiên bản tốt hơn ngay trong lúc còn đang học, nên tốn ít hơn một đợt chia đều kéo dài. Nó trả giá bằng hiểu biết: về các bản thua, nó chỉ tìm hiểu vừa đủ để loại chúng.\n\nHãy dùng bandit khi phản hồi tới nhanh, mục tiêu là một con số duy nhất và lựa chọn tốt nhất có thể thay đổi: tiêu đề, gợi ý, giá chỗ quảng cáo. Hãy dùng một A/B test có kế hoạch, như ở Thao trường Evaluation, khi bạn muốn biết khác biệt lớn bao nhiêu, khi có nhiều con số đáng kể, hoặc khi tác động chỉ lộ ra sau nhiều tuần.',
  ),
  start: () => ({ hand: [], world: 'steady', knobs: FIRST_KNOBS, race: startRace(), previous: null }),
};

const within = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && value >= low && value <= high;

/** Keeps the pulls and the knobs; a race is run again in a second. */
export const slotKeep: Keep<SlotState> = {
  pack: ({ hand, world, knobs }) => ({ arms: hand.map((entry) => entry.arm), world, knobs }),
  unpack: (raw) => {
    const { arms, world, knobs } = (raw ?? {}) as { arms?: unknown; world?: unknown; knobs?: Partial<Knobs> };
    if (!Array.isArray(arms) || !arms.every((arm) => Number.isInteger(arm) && within(arm, 0, ARMS - 1)) || (world !== 'steady' && world !== 'drift') || !knobs) return null;
    const { testSize, epsilon, bonus, memory, floor } = knobs;
    if (!within(testSize, 0, 4000) || !within(epsilon, 0, 1) || !within(bonus, 0, 2) || !within(floor, 0, 0.25)) return null;
    if (memory !== null && !within(memory, 10, 10_000)) return null;
    const empty: SlotState = { hand: [], world, knobs: { testSize, epsilon, bonus, memory, floor }, race: startRace(), previous: null };
    return arms.reduce<SlotState>((state, arm: number) => pull(state, arm), empty);
  },
};
