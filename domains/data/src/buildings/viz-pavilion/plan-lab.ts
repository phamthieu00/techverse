import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { constantBoundary, count, crossedBy, percent, Z95 } from './experiment';

/**
 * The plan of an A/B test, judged before it starts: how often would it name a
 * winner when nothing changed, how often would it find an effect worth
 * having, and how quickly would it notice that the new page is broken?
 */
type Looks = 'end' | 'daily' | 'sequential';

interface Plan {
  days: number;
  shareB: number;
  looks: Looks;
  metrics: 'one' | 'any';
  unit: 'visitor' | 'session';
}

const VISITORS_PER_DAY = 4800;
const BASE = 0.04;
/** The smallest gain that pays for the work, in conversion rate. */
const WORTH = 0.004;
/** What a broken checkout would cost. */
const BROKEN = -0.02;
const METRICS = 5;
/**
 * Visitors come back: two sessions each, and one visitor's sessions resemble
 * each other (correlation 0.6). Counting them as independent understates the
 * variance by this factor.
 */
const DESIGN_EFFECT = 1 + (2 - 1) * 0.6;
const MAX_DAYS = 35;

/** The z-value to expect after `days` if the true difference is `effect`. */
function drift(plan: Plan, effect: number, days: number): number {
  const total = VISITORS_PER_DAY * days;
  const other = BASE + effect;
  return effect / Math.sqrt((BASE * (1 - BASE)) / (total * (1 - plan.shareB)) + (other * (1 - other)) / (total * plan.shareB));
}

export function judge(plan: Plan) {
  const looks = plan.looks === 'end' ? 1 : plan.days;
  const threshold = plan.looks === 'sequential' ? constantBoundary(looks) : Z95;
  const real = plan.unit === 'session' ? threshold / Math.sqrt(DESIGN_EFFECT) : threshold;
  const once = crossedBy(looks, real).at(-1) ?? 0;
  const alarm = plan.metrics === 'any' ? 1 - (1 - once) ** METRICS : once;
  const power = crossedBy(looks, real, drift(plan, WORTH, plan.days)).at(-1) ?? 0;
  const early = crossedBy(looks, real, drift(plan, BROKEN, plan.days));
  const found = early.findIndex((value) => value >= 0.9);
  return { looks, threshold, alarm, power, brokenAfter: found < 0 ? undefined : plan.looks === 'end' ? plan.days : found + 1 };
}

const NODES: TraceNode[] = [
  { id: 'plan', kind: 'client', label: L('Test plan', 'Kế hoạch thử nghiệm'), caption: L('written in advance', 'viết trước khi chạy'), position: { x: 0, y: 150 } },
  { id: 'same', kind: 'process', label: L('World 1: no difference', 'Thế giới 1: không khác biệt'), position: { x: 330, y: 0 } },
  { id: 'better', kind: 'process', label: L('World 2: worth having', 'Thế giới 2: đáng làm'), position: { x: 330, y: 150 } },
  { id: 'broken', kind: 'process', label: L('World 3: B is broken', 'Thế giới 3: B bị hỏng'), position: { x: 330, y: 300 } },
];
const LINKS: TraceLink[] = ['same', 'better', 'broken'].map((id) => ({ id: `plan-${id}`, a: 'plan', b: id }));

const LIMITS = { alarm: 0.0505, power: 0.8, brokenDays: 3 };

function simulate(plan: Plan): Trace {
  const result = judge(plan);
  const t = traceBuilder({ id: 'viz-plan-lab', title: L('One plan, three possible worlds', 'Một kế hoạch, ba thế giới có thể xảy ra'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  const total = VISITORS_PER_DAY * plan.days;
  const honest = result.alarm <= LIMITS.alarm;
  const strong = result.power >= LIMITS.power;
  const safe = result.brokenAfter !== undefined && result.brokenAfter <= LIMITS.brokenDays;
  const inTime = plan.days <= MAX_DAYS;
  t.phase(L('The plan', 'Kế hoạch'));
  t.local('plan', {
    title: L(`${plan.days} days, ${count(total)} visitors`, `${plan.days} ngày, ${count(total)} khách`),
    detail: L('Nobody knows which of the three worlds is the real one. A good plan behaves well in all of them.', 'Không ai biết thế giới nào trong ba là thật. Một kế hoạch tốt phải cư xử đúng trong cả ba.'),
    state: [{ id: 'plan', nodeId: 'plan', title: L('In numbers', 'Bằng con số'), rows: [
      { label: L('visitors on page A', 'khách ở trang A'), value: count(total * (1 - plan.shareB)) },
      { label: L('visitors on page B', 'khách ở trang B'), value: count(total * plan.shareB) },
      { label: L('looks at the result', 'số lần xem kết quả'), value: String(result.looks) },
      { label: L('winner when z passes', 'có người thắng khi z vượt'), value: result.threshold.toFixed(2) },
    ] as { label: Label; value: Label }[] }],
  });
  t.phase(L('World 1', 'Thế giới 1'));
  t.hop('plan', 'same', { status: honest ? 'success' : 'error', title: L(`${percent(result.alarm, 1)} false winners`, `${percent(result.alarm, 1)} người thắng giả`), detail: honest ? L('A and B are equal, and the plan names a winner in at most 1 of 20 cases, as promised.', 'A và B như nhau, và kế hoạch chỉ nêu người thắng trong tối đa 1 trên 20 trường hợp, đúng như đã hứa.') : L('A and B are equal, and still the plan names a winner far more often than in 1 of 20 cases. Every extra chance to be "significant" adds to it: more looks, more metrics, or rows that are not independent.', 'A và B như nhau, vậy mà kế hoạch nêu người thắng thường xuyên hơn hẳn mức 1 trên 20. Mỗi cơ hội thêm để "có ý nghĩa" đều cộng dồn vào: thêm lần xem, thêm metric, hoặc những dòng dữ liệu không độc lập.') });
  t.phase(L('World 2', 'Thế giới 2'));
  t.hop('plan', 'better', { status: strong ? 'success' : 'error', title: L(`${percent(result.power, 0)} chance to find +${(WORTH * 100).toFixed(1)} points`, `${percent(result.power, 0)} cơ hội tìm ra +${(WORTH * 100).toFixed(1)} điểm phần trăm`), detail: strong ? L('This is the power of the test for an effect worth having.', 'Đây là lực (power) của thử nghiệm với một hiệu ứng đáng làm.') : L('A good page would often be thrown away. Power comes from visitors on **both** pages; the smaller group decides.', 'Một trang tốt sẽ hay bị vứt đi oan. Lực kiểm định đến từ số khách ở **cả hai** trang; nhóm nhỏ hơn mới là nhóm quyết định.') });
  t.phase(L('World 3', 'Thế giới 3'));
  t.hop('plan', 'broken', { status: safe ? 'success' : 'error', title: result.brokenAfter === undefined ? L('A broken page may never be noticed', 'Trang hỏng có thể không bao giờ bị phát hiện') : L(`A broken page is noticed by day ${result.brokenAfter}`, `Trang hỏng bị phát hiện chậm nhất vào ngày ${result.brokenAfter}`), detail: L(`B loses ${Math.abs(BROKEN * 100)} points, half of all orders. This is the day by which nine of ten such tests have raised the alarm.`, `B làm mất ${Math.abs(BROKEN * 100)} điểm phần trăm, tức một nửa số đơn. Đây là ngày mà chín trên mười thử nghiệm như vậy đã báo động.`) });
  t.phase(undefined);
  const ok = honest && strong && safe && inTime;
  return t.build(
    { ok, code: ok ? 'trustworthy' : !honest ? 'false-winners' : !strong ? 'too-weak' : !safe ? 'blind' : 'too-late', summary: ok ? L('Whatever it finds, you can believe it.', 'Dù nó tìm ra điều gì, bạn cũng tin được.') : !honest ? L('It finds winners where there are none.', 'Nó tìm ra người thắng ở nơi không có ai thắng.') : !strong ? L('It would miss what you are looking for.', 'Nó sẽ bỏ lỡ đúng thứ bạn đang tìm.') : !safe ? L('It watches a broken page for weeks.', 'Nó nhìn một trang hỏng suốt nhiều tuần.') : L('The answer comes after the decision.', 'Câu trả lời đến sau khi đã quyết định.') },
    { alarm: Number(result.alarm.toFixed(4)), power: Number(result.power.toFixed(4)), brokenAfter: result.brokenAfter ?? -1, days: plan.days },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const planLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Write a test plan that finds a worthwhile improvement, rarely invents one, and stops quickly when the new page is broken.', 'Viết một kế hoạch thử nghiệm tìm ra được cải thiện đáng giá, hiếm khi bịa ra cải thiện, và dừng nhanh khi trang mới bị hỏng.'),
  brief: L(
    `The shop has a new checkout page and ${count(VISITORS_PER_DAY)} visitors a day. ${percent(BASE, 0)} of them order something. The new page is worth keeping if it adds at least **${(WORTH * 100).toFixed(1)} percentage points**. The decision is due in ${MAX_DAYS} days. Before the test starts, the plan is tried in three imaginary worlds: one in which the pages are equal, one in which the new page brings exactly the gain you hope for, and one in which it is broken and loses half of the orders. The dashboard also shows ${METRICS} metrics that hardly depend on each other, and a visitor comes back for a second session on average.`,
    `Cửa hàng có trang thanh toán mới và ${count(VISITORS_PER_DAY)} khách mỗi ngày. ${percent(BASE, 0)} trong số họ đặt hàng. Trang mới đáng giữ nếu nó thêm được ít nhất **${(WORTH * 100).toFixed(1)} điểm phần trăm**. Hạn quyết định là sau ${MAX_DAYS} ngày. Trước khi chạy, kế hoạch được thử trong ba thế giới tưởng tượng: một thế giới hai trang như nhau, một thế giới trang mới mang lại đúng mức tăng bạn mong đợi, và một thế giới nó bị hỏng, làm mất một nửa số đơn. Dashboard còn hiển thị ${METRICS} metric gần như không phụ thuộc nhau, và trung bình mỗi khách quay lại thêm một phiên nữa.`,
  ),
  params: [
    { id: 'days', kind: 'select', label: L('Length of the test', 'Độ dài thử nghiệm'), options: ['7', '14', '28', '56'].map((value) => ({ value, label: L(`${value} days`, `${value} ngày`) })), default: '14' },
    { id: 'share', kind: 'select', label: L('Visitors who see the new page', 'Tỷ lệ khách thấy trang mới'), options: ['10', '50', '90'].map((value) => ({ value, label: same(`${value}%`) })), default: '10' },
    { id: 'looks', kind: 'select', label: L('When may the result end the test?', 'Khi nào kết quả được phép kết thúc thử nghiệm?'), options: [
      { value: 'end', label: L('Only on the last day', 'Chỉ vào ngày cuối') },
      { value: 'daily', label: L('Any day with p < 0.05', 'Bất kỳ ngày nào có p < 0.05') },
      { value: 'sequential', label: L('Any day, with a stricter sequential threshold', 'Bất kỳ ngày nào, với ngưỡng tuần tự khắt khe hơn') },
    ], default: 'daily' },
    { id: 'metrics', kind: 'select', label: L('What counts as a win?', 'Thế nào là thắng?'), options: [
      { value: 'one', label: L('One metric named in advance: orders per visitor', 'Một metric định trước: đơn hàng trên mỗi khách') },
      { value: 'any', label: L(`Any of the ${METRICS} metrics on the dashboard`, `Bất kỳ metric nào trong ${METRICS} metric trên dashboard`) },
    ], default: 'any' },
    { id: 'unit', kind: 'select', label: L('One row in the analysis is', 'Một dòng trong phép phân tích là'), options: [
      { value: 'session', label: L('one session (twice as many rows)', 'một phiên (số dòng gấp đôi)') },
      { value: 'visitor', label: L('one visitor, the unit that was split at random', 'một khách, đơn vị đã được chia ngẫu nhiên') },
    ], default: 'session' },
  ],
  simulate(config: LabConfig) {
    return simulate({
      days: Number(pick(config.days, ['7', '14', '28', '56'], '14')),
      shareB: Number(pick(config.share, ['10', '50', '90'], '10')) / 100,
      looks: pick(config.looks, ['end', 'daily', 'sequential'], 'daily'),
      metrics: pick(config.metrics, ['one', 'any'], 'any'),
      unit: pick(config.unit, ['session', 'visitor'], 'session'),
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const broken = Number(facts.brokenAfter);
    return [
      { id: 'alarm', label: L('Equal pages: at most 5% false winners', 'Hai trang như nhau: tối đa 5% người thắng giả'), passed: Number(facts.alarm) <= LIMITS.alarm, detail: same(percent(Number(facts.alarm), 1)) },
      { id: 'power', label: L(`A gain of ${(WORTH * 100).toFixed(1)} points is found in at least 80% of cases`, `Mức tăng ${(WORTH * 100).toFixed(1)} điểm phần trăm được tìm ra trong ít nhất 80% trường hợp`), passed: Number(facts.power) >= LIMITS.power, detail: same(percent(Number(facts.power), 0)) },
      { id: 'broken', label: L(`A broken page is noticed within ${LIMITS.brokenDays} days`, `Trang hỏng bị phát hiện trong vòng ${LIMITS.brokenDays} ngày`), passed: broken > 0 && broken <= LIMITS.brokenDays, detail: broken < 0 ? L('not reliably', 'không chắc chắn') : L(`day ${broken}`, `ngày ${broken}`) },
      { id: 'deadline', label: L(`The answer is there within ${MAX_DAYS} days`, `Có câu trả lời trong vòng ${MAX_DAYS} ngày`), passed: Number(facts.days) <= MAX_DAYS, detail: L(`${String(facts.days)} days`, `${String(facts.days)} ngày`) },
    ];
  },
};
