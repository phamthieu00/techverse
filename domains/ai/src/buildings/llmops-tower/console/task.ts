import { L } from '@techverse/i18n';
import type { Goal, Keep, Task } from '../../../bench';
import { closeNight, createSim, runTo, type CacheKind, type Fallback, type Policy, type Route, type Sim } from './engine';
import { scoreOf, type Score } from './score';
import { KINDS, MODEL_IDS, NIGHT_LENGTH, type EventKind, type KindId } from './world';

export interface Bench {
  policy: Policy;
  sim: Sim;
  /** Seconds since the start of this run. */
  clock: number;
  /** The policy was changed while this night was running, so the night proves nothing. */
  mixed: boolean;
  /** The last night that ran from start to end under one policy. */
  night: Night | null;
  /** The one before, to compare with. */
  earlier: Night | null;
}

export interface Night {
  score: Score;
  policy: Policy;
}

export const LIMITS = {
  answered: 0.995,
  firstChat: 3.5,
  cost: 74,
  right: { chat: 0.93, document: 0.88, agent: 0.9 } satisfies Record<KindId, number>,
  wrongShare: 0.005,
} as const;

/** What the team started with: one good model for everything, and patience instead of a plan. */
export const FIRST_POLICY: Policy = {
  routes: { chat: 'north-large', document: 'north-large', agent: 'north-large' },
  cache: 'off',
  threshold: 0.9,
  timeout: 60,
  retries: 2,
  fallback: 'none',
  breaker: false,
  limit: 0,
};

/** One policy that passes. There are others. */
export const REFERENCE: Policy = {
  routes: { chat: 'north-large', document: 'cascade', agent: 'north-large' },
  cache: 'semantic',
  threshold: 0.975,
  timeout: 8,
  retries: 1,
  fallback: 'twin',
  breaker: true,
  limit: 300_000,
};

export const RANGE = {
  threshold: { min: 0.8, max: 0.995, step: 0.005 },
  timeout: { min: 2, max: 60, step: 1 },
  retries: { min: 0, max: 4, step: 1 },
  limit: { min: 0, max: 1_000_000, step: 50_000 },
} as const;

const fresh = (policy: Policy, night: boolean): Bench => ({ policy, sim: createSim(night, policy), clock: 0, mixed: false, night: null, earlier: null });

export function setPolicy(bench: Bench, change: Partial<Policy>): Bench {
  const policy = { ...bench.policy, ...change };
  const running = bench.sim.night && bench.clock > 0 && bench.clock < NIGHT_LENGTH;
  return { ...bench, policy, mixed: bench.mixed || running };
}

export function setRoute(bench: Bench, kind: KindId, route: Route): Bench {
  return setPolicy(bench, { routes: { ...bench.policy.routes, [kind]: route } });
}

export function startNight(bench: Bench): Bench {
  return { ...fresh(bench.policy, true), night: bench.night, earlier: bench.earlier };
}

export function startPractice(bench: Bench): Bench {
  return { ...fresh(bench.policy, false), night: bench.night, earlier: bench.earlier };
}

/** Lets time pass. The run is moved to a moment and not by a step, so doing it twice does no harm. */
export function pass(bench: Bench, seconds: number): Bench {
  const clock = bench.clock + seconds;
  if (!bench.sim.night) return { ...bench, clock, sim: runTo(bench.sim, bench.policy, clock) };
  if (bench.clock >= NIGHT_LENGTH) return bench;
  if (clock < NIGHT_LENGTH) return { ...bench, clock, sim: runTo(bench.sim, bench.policy, clock) };
  const sim = closeNight(bench.sim, bench.policy);
  const done = { ...bench, clock: NIGHT_LENGTH, sim };
  return bench.mixed ? done : { ...done, night: { score: scoreOf(sim), policy: bench.policy }, earlier: bench.night };
}

/** The whole night at once, from the beginning and under the policy as it stands. */
export function wholeNight(bench: Bench): Bench {
  return pass(startNight(bench), NIGHT_LENGTH);
}

export const PRACTICE_LENGTH = 180;

export function setIncident(bench: Bench, kind: EventKind, on: boolean): Bench {
  const { sim, clock } = bench;
  sim.incidents = sim.incidents.map((entry) => (entry.kind === kind && entry.to > clock ? { ...entry, to: clock } : entry));
  if (on) sim.incidents = [...sim.incidents, { kind, from: clock, to: clock + PRACTICE_LENGTH }];
  return { ...bench, sim };
}

const passed = (test: (score: Score) => boolean) => (bench: Bench) => bench.night !== null && test(bench.night.score);
/** Shows a part of the reference policy, together with what this part needs to work. */
const show = (change: Partial<Policy>) => (bench: Bench) => wholeNight({ ...bench, policy: { ...bench.policy, ...change } });

const SAFE: Partial<Policy> = { timeout: REFERENCE.timeout, retries: REFERENCE.retries, fallback: REFERENCE.fallback, breaker: true, limit: REFERENCE.limit };

const goals: Goal<Bench>[] = [
  {
    id: 'answered',
    text: L('At least 99.5% of the requests of the three ordinary clients get an answer.', 'Ít nhất 99,5% yêu cầu của ba client bình thường nhận được câu trả lời.'),
    hint: L(
      'Provider North hangs for six minutes, and it does so without an error. Nothing but your own timeout notices that. After that a request needs somewhere to go which is not at North.',
      'Nhà cung cấp North treo sáu phút mà không báo lỗi nào. Chỉ có timeout của chính bạn mới nhận ra. Sau đó yêu cầu cần một nơi khác để tới, và nơi đó không nằm ở North.',
    ),
    done: passed((score) => score.answeredShare >= LIMITS.answered),
    show: show(SAFE),
  },
  {
    id: 'speed',
    text: L('95% of the short questions that get an answer see its first token within 3.5 seconds.', '95% câu hỏi ngắn có câu trả lời nhận được token đầu tiên trong 3,5 giây.'),
    hint: L(
      'One failed attempt costs a whole timeout. Look for the part that stops sending people into a wall it already knows, and remember that a cascade has to finish and check a hidden answer before it can show anything.',
      'Mỗi lần thử hỏng tốn trọn một timeout. Hãy tìm bộ phận ngừng đẩy người dùng vào bức tường mà nó đã biết, và nhớ rằng cascade phải viết xong rồi kiểm tra một câu trả lời ẩn trước khi hiện được gì.',
    ),
    done: passed((score) => score.firstChat > 0 && score.firstChat <= LIMITS.firstChat),
    show: show({ ...SAFE, routes: REFERENCE.routes, cache: 'semantic', threshold: REFERENCE.threshold }),
  },
  {
    id: 'cost',
    text: L('The night costs at most $74, whatever the script does.', 'Cả đêm tốn tối đa $74, dù script kia làm gì đi nữa.'),
    hint: L(
      'Look at the bill by client first, then by kind of request. A limit has to stop the script and still let the contract reader through, which needs about 200,000 tokens a minute.',
      'Hãy xem hoá đơn theo client trước, rồi theo loại yêu cầu. Giới hạn phải chặn được script mà vẫn cho bộ đọc hợp đồng đi qua; nó cần khoảng 200.000 token mỗi phút.',
    ),
    done: passed((score) => score.asked > 0 && score.cost <= LIMITS.cost),
    show: show({ ...REFERENCE }),
  },
  {
    id: 'right',
    text: L('Enough answers are right: 93% of short questions, 88% of documents, 90% of agent steps.', 'Đủ nhiều câu trả lời đúng: 93% câu hỏi ngắn, 88% tài liệu, 90% bước của agent.'),
    hint: L(
      'Quality is lost in three places: on the main route, on the fallback route while North is away, and in the cache. The bars are per kind, because an average would let the many short questions hide the few documents.',
      'Chất lượng mất ở ba nơi: trên tuyến chính, trên tuyến dự phòng khi North vắng mặt, và trong cache. Ngưỡng được đặt theo từng loại, vì số trung bình sẽ để rất nhiều câu hỏi ngắn che mất số ít tài liệu.',
    ),
    done: passed((score) => KINDS.every((kind) => score.right[kind] >= LIMITS.right[kind])),
    show: show({ ...SAFE, routes: REFERENCE.routes, cache: 'semantic', threshold: REFERENCE.threshold }),
  },
  {
    id: 'cache',
    text: L('The cache answers at least one short question in five, and at most 1 answer in 200 belongs to a different question.', 'Cache trả lời ít nhất một phần năm số câu hỏi ngắn, và nhiều nhất 1 trong 200 câu trả lời là của một câu hỏi khác.'),
    hint: L(
      'Read the list of wrong hits: the two questions differ in one detail. Raise the threshold until such pairs fall apart, and watch how many honest repetitions go with them.',
      'Hãy đọc danh sách các lần trúng sai: hai câu hỏi chỉ khác nhau một chi tiết. Nâng ngưỡng tới khi những cặp đó tách ra, và để ý xem bao nhiêu câu lặp lại thật sự cũng mất theo.',
    ),
    done: passed((score) => score.cachedShare >= 0.2 && score.wrongShare <= LIMITS.wrongShare),
    show: show({ cache: 'semantic', threshold: REFERENCE.threshold }),
  },
];

export const gatewayTask: Task<Bench> = {
  id: 'gateway-console',
  scored: false,
  mode: 'state',
  brief: L(
    'You run the gateway through which three applications reach four models at two providers. Tonight nobody watches it. Between 02:00 and 02:30 provider North will hang, come back slow, the shop chat will be flooded, and a forgotten script will call the agent route in a loop.\n\nWrite the policy that gets through the night alone. **Practice** first if you like, and cause the incidents yourself. A **night** counts if one policy holds from beginning to end.',
    'Bạn vận hành gateway mà ba ứng dụng dùng để tới bốn mô hình ở hai nhà cung cấp. Đêm nay không ai trực. Từ 02:00 tới 02:30, nhà cung cấp North sẽ treo, rồi trở lại nhưng chậm, chat cửa hàng bị dồn câu hỏi, và một script bị bỏ quên gọi tuyến agent theo vòng lặp.\n\nHãy viết chính sách tự mình vượt qua đêm đó. Bạn có thể **tập** trước và tự gây sự cố. Một **đêm** chỉ được tính khi một chính sách giữ nguyên từ đầu tới cuối.',
  ),
  goals,
  debrief: L(
    'None of the parts was enough alone. The timeout notices a silent failure, the breaker keeps the next person from paying for that knowledge again, and the fallback works only because it stands at another provider and is good enough for the work. The cascade saves money where nobody waits for the first token. The cache saves money where people really ask the same thing, and its threshold decides who gets somebody else’s answer.\n\nReal gateways set these values per route: a document may think for a minute, a chat may not. And before you rely on a fallback, send it a small share of the traffic every day. A route that is only used in an emergency has usually stopped working some weeks before.',
    'Không bộ phận nào đủ sức một mình. Timeout nhận ra lỗi im lặng, breaker giúp người tiếp theo không phải trả giá lần nữa cho điều đã biết, còn fallback chỉ có tác dụng vì nó nằm ở nhà cung cấp khác và đủ giỏi cho công việc. Cascade tiết kiệm tiền ở nơi không ai ngồi chờ token đầu tiên. Cache tiết kiệm tiền ở nơi mọi người thật sự hỏi cùng một điều, và ngưỡng của nó quyết định ai sẽ nhận câu trả lời của người khác.\n\nGateway thật đặt các giá trị này theo từng tuyến: một tài liệu có thể nghĩ cả phút, một cuộc chat thì không. Và trước khi trông cậy vào fallback, hãy gửi cho nó một phần nhỏ lưu lượng mỗi ngày. Một tuyến chỉ dùng khi khẩn cấp thường đã ngừng hoạt động từ vài tuần trước đó.',
  ),
  start: () => fresh(FIRST_POLICY, false),
};

// --- Storage --------------------------------------------------------------------------------

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | null => allowed.find((entry) => entry === value) ?? null;
const inRange = (value: unknown, { min, max }: { min: number; max: number }) => typeof value === 'number' && value >= min && value <= max;

export const ROUTES: readonly Route[] = [...MODEL_IDS, 'cascade'];
export const CACHES: readonly CacheKind[] = ['off', 'exact', 'semantic'];
export const FALLBACKS: readonly Fallback[] = ['none', 'sibling', 'twin', 'small'];

export function policyFrom(raw: unknown): Policy | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { routes, cache, threshold, timeout, retries, fallback, breaker, limit } = raw as Record<string, unknown>;
  if (typeof routes !== 'object' || routes === null) return null;
  const known = Object.fromEntries(KINDS.map((kind) => [kind, oneOf((routes as Record<string, unknown>)[kind], ROUTES)]));
  const kind = oneOf(cache, CACHES);
  const spare = oneOf(fallback, FALLBACKS);
  if (!kind || !spare || typeof breaker !== 'boolean' || KINDS.some((entry) => known[entry] === null)) return null;
  if (!inRange(threshold, RANGE.threshold) || !inRange(timeout, RANGE.timeout) || !inRange(retries, RANGE.retries) || !inRange(limit, RANGE.limit)) return null;
  return { routes: known as Record<KindId, Route>, cache: kind, threshold: threshold as number, timeout: timeout as number, retries: retries as number, fallback: spare, breaker, limit: limit as number };
}

/** Only the policies are stored. The night is the same every time, so its result can be worked out again. */
export const keepBench: Keep<Bench> = {
  pack: ({ policy, night }) => ({ policy, night: night?.policy ?? null }),
  unpack(raw) {
    if (typeof raw !== 'object' || raw === null) return null;
    const saved = raw as { policy?: unknown; night?: unknown };
    const policy = policyFrom(saved.policy);
    if (!policy) return null;
    const proven = policyFrom(saved.night);
    return { ...fresh(policy, false), night: proven && wholeNight(fresh(proven, true)).night };
  },
};
