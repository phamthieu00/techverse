import { L } from '@techverse/i18n';
import type { Goal, Keep, Task } from '../../../bench';
import { REFERENCES, SIGNALS } from './signals';
import { balance, begin, brokenIn, carefulRule, replay, runThrough, type Alarm, type Balance, type Decision, type LogEntry, type Monitors, type RingId, type Watch } from './watch';
import { TRAINING_WEEKS, WEEKS } from './world';

/** What the team started with: somebody read that 0.05 is a careful value. */
export const FIRST_MONITORS: Monitors = { psi: 0.05, reference: 'training', drop: 0 };

/** One setting that works, together with somebody who reads the evidence. */
export const REFERENCE_MONITORS: Monitors = { psi: 0.2, reference: 'training', drop: 10 };

export const LIMITS = { total: 243_000, brokenWeeks: 2, needless: 2, caughtLately: 0.6 } as const;

export const RANGE = {
  psi: { min: 0.02, max: 0.5, step: 0.01 },
  drop: { min: 0, max: 20, step: 1 },
  weeks: { min: 1, max: TRAINING_WEEKS, step: 1 },
} as const;

const overWith = (test: (result: Balance) => boolean) => (watch: Watch) => watch.week >= WEEKS && watch.alarm === null && test(balance(watch));

const goals: Goal<Watch>[] = [
  {
    id: 'pipeline',
    text: L('The model worked with a broken input for at most 2 weeks.', 'Mô hình chỉ làm việc với dữ liệu đầu vào bị hỏng tối đa 2 tuần.'),
    hint: L(
      'A broken input has a shape that customers never produce: a tall bar at one single value, from one single source. Compare the web shop with the app.',
      'Dữ liệu hỏng có hình dạng mà khách hàng không bao giờ tạo ra: một cột cao tại đúng một giá trị, từ đúng một nguồn. Hãy so web với ứng dụng.',
    ),
    done: overWith((result) => result.brokenWeeks <= LIMITS.brokenWeeks),
    show: () => runThrough({ ...REFERENCE_MONITORS, drop: 0 }, (watch) => ({ kind: brokenIn(watch)(watch.week) ? 'repair' : 'carry-on' })),
  },
  {
    id: 'needless',
    text: L('At most 2 alarms rang while nothing was wrong.', 'Tối đa 2 lần chuông kêu khi không có gì sai.'),
    hint: L(
      'With 4,000 orders a week, chance alone gives a PSI of about 0.002, so even a tiny harmless shift stands out. The threshold does not have to catch every shift, only those large enough to matter.',
      'Với 4.000 đơn mỗi tuần, riêng ngẫu nhiên chỉ cho PSI khoảng 0,002, nên một thay đổi nhỏ và vô hại cũng nổi bật. Ngưỡng không cần bắt mọi thay đổi, chỉ cần bắt những thay đổi đủ lớn để đáng lo.',
    ),
    done: overWith((result) => result.needless <= LIMITS.needless),
    show: () => runThrough({ ...REFERENCE_MONITORS, drop: 0 }, () => ({ kind: 'carry-on' })),
  },
  {
    id: 'caught',
    text: L('In the last 3 weeks the model in service catches at least 60% of the frauds.', 'Trong 3 tuần cuối, mô hình đang chạy bắt được ít nhất 60% số vụ gian lận.'),
    hint: L(
      'One change leaves the inputs where they were and shows only in the results, three weeks late. Then ask from which week on the results fell, and which weeks a new model should learn from.',
      'Có một thay đổi để nguyên dữ liệu đầu vào và chỉ lộ ra ở kết quả, muộn ba tuần. Khi đó hãy hỏi kết quả tụt từ tuần nào, và mô hình mới nên học từ những tuần nào.',
    ),
    done: overWith((result) => result.caughtLately >= LIMITS.caughtLately),
    show: () => runThrough(REFERENCE_MONITORS, carefulRule),
  },
  {
    id: 'total',
    text: L('The half year costs at most $243,000 for frauds, reviews and your work together.', 'Nửa năm tốn tối đa $243.000 cho gian lận, việc xem lại đơn và công sức của bạn cộng lại.'),
    hint: L(
      'Doing nothing costs about $311,000. Two things are worth money: to stop the broken input early, and to replace the model with one that has seen only the new behaviour, with complete fraud reports.',
      'Không làm gì tốn khoảng $311.000. Có hai việc đáng tiền: chặn sớm dữ liệu hỏng, và thay mô hình bằng một mô hình chỉ học hành vi mới, với báo cáo gian lận đã đủ.',
    ),
    done: overWith((result) => result.total <= LIMITS.total),
    show: () => runThrough(REFERENCE_MONITORS, carefulRule),
  },
];

export const driftTask: Task<Watch> = {
  id: 'drift-watch',
  scored: false,
  mode: 'state',
  brief: L(
    'A web shop checks 4,000 orders a week with a small model, a logistic regression on four inputs. An order is looked at by a person for $5 when its score times its amount is more than $5. You look after the model for 26 weeks.\n\nSet the monitors and let the weeks run. When something rings, time stops: look at the evidence and decide. Every alarm costs $400 of work, whether it was justified or not. Whether an order was fraud is known for certain only **three weeks later**.',
    'Một cửa hàng trực tuyến kiểm tra 4.000 đơn mỗi tuần bằng một mô hình nhỏ, hồi quy logistic trên bốn đầu vào. Một đơn được người xem lại với giá $5 khi điểm nhân với giá trị đơn lớn hơn $5. Bạn trông mô hình này trong 26 tuần.\n\nHãy đặt các bộ giám sát rồi cho thời gian chạy. Khi có chuông, thời gian dừng lại: hãy xem bằng chứng và quyết định. Mỗi lần chuông tốn $400 công sức, dù có lý do hay không. Phải **ba tuần sau** mới biết chắc một đơn có phải gian lận hay không.',
  ),
  goals,
  debrief: L(
    'Four times the inputs moved, and only once it mattered: when the app stopped sending a field. A later change cost the old model about $4,000 a week and moved the inputs by almost nothing, because the customers stayed the same and only the meaning of a new device had changed. PSI watches the inputs. It is an early smoke detector for pipelines, and it cannot tell you that a model has become wrong. For that you need the true results, and the time until they arrive is the time you are blind.\n\nRetraining was the right answer once, and the choice of weeks decided what it was worth. Weeks from before the change teach the old world. The latest weeks look honest only because their frauds have not been reported yet. And a model trained while the input is broken learns the fault as if it were a fact.',
    'Dữ liệu đầu vào đã dịch chuyển bốn lần, và chỉ một lần là đáng lo: khi ứng dụng ngừng gửi một trường. Một thay đổi về sau khiến mô hình cũ tốn thêm khoảng $4.000 mỗi tuần mà gần như không làm đầu vào nhúc nhích, vì khách hàng vẫn như cũ, chỉ ý nghĩa của một thiết bị mới là khác. PSI canh dữ liệu đầu vào. Nó là chuông báo khói sớm cho pipeline, và nó không thể nói rằng mô hình đã trở nên sai. Muốn biết điều đó phải có kết quả thật, và khoảng thời gian chờ kết quả là khoảng thời gian bạn không nhìn thấy gì.\n\nHuấn luyện lại là câu trả lời đúng một lần, và việc chọn tuần nào quyết định nó đáng giá bao nhiêu. Các tuần trước thay đổi dạy về thế giới cũ. Các tuần mới nhất trông trong sạch chỉ vì gian lận của chúng chưa được báo. Còn một mô hình được huấn luyện khi đầu vào đang hỏng sẽ học luôn cái lỗi như thể đó là sự thật.',
  ),
  start: () => begin(FIRST_MONITORS),
};

// --- Storage --------------------------------------------------------------------------------

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const within = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && value >= min && value <= max;
const wholeWithin = (value: unknown, min: number, max: number): value is number => within(value, min, max) && Number.isInteger(value);

function monitorsFrom(raw: unknown): Monitors | null {
  const { psi, reference, drop } = record(raw);
  const known = REFERENCES.find((entry) => entry === reference);
  if (!known || !within(psi, RANGE.psi.min, RANGE.psi.max) || !within(drop, RANGE.drop.min, RANGE.drop.max)) return null;
  return { psi, reference: known, drop };
}

const RINGS: readonly RingId[] = [...SIGNALS, 'outcome'];

function ringsFrom(raw: unknown): Alarm['rings'] | null {
  if (!Array.isArray(raw)) return null;
  const rings = raw.flatMap((entry: unknown) => {
    const { id, value } = record(entry);
    const known = RINGS.find((ring) => ring === id);
    return known && typeof value === 'number' ? [{ id: known, value }] : [];
  });
  return rings.length === raw.length ? rings : null;
}

function decisionFrom(raw: unknown): Decision | null {
  const { kind, weeks, complete } = record(raw);
  if (kind === 'carry-on' || kind === 'repair' || kind === 'rollback') return { kind };
  return kind === 'retrain' && wholeWithin(weeks, RANGE.weeks.min, RANGE.weeks.max) && typeof complete === 'boolean' ? { kind, weeks, complete } : null;
}

type Entry = Pick<LogEntry, 'week' | 'rings' | 'decision'>;

/** Weeks and models are worked out again from the decisions, so only these are stored. */
export const keepWatch: Keep<Watch> = {
  pack: ({ monitors, week, alarm, log }) => ({ monitors, week, alarm, log: log.map(({ week: at, rings, decision }): Entry => ({ week: at, rings, decision })) }),
  unpack(raw) {
    const { monitors, week, alarm, log } = record(raw);
    const known = monitorsFrom(monitors);
    if (!known || !wholeWithin(week, 0, WEEKS) || !Array.isArray(log) || log.length > 60) return null;
    const entries: Entry[] = [];
    for (const entry of log) {
      const { week: at, rings, decision } = record(entry);
      const rang = ringsFrom(rings);
      const decided = decisionFrom(decision);
      if (!wholeWithin(at, entries.at(-1)?.week ?? 0, week) || !rang || !decided) return null;
      entries.push({ week: at, rings: rang, decision: decided });
    }
    const waiting = alarm === null ? [] : ringsFrom(record(alarm).rings);
    return waiting && replay(known, entries, week, waiting.length > 0 ? { week, rings: waiting } : null);
  },
};
