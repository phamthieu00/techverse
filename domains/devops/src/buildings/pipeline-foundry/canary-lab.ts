import { L } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { MAX_DIFFERENCE, MAX_ERROR_RATE, percent, RELEASES, runRelease, TRAFFIC_PER_MIN, weightsFrom, type Metric, type Plan, type ReleaseId } from './canary';
import { minutesPanel, ROLLOUT_LINKS, ROLLOUT_NODES } from './canary-scenarios';

/**
 * Lab: one canary plan for three releases. The healthy one must go out in
 * time although a dependency stumbles on the way; one that breaks at once and
 * one that breaks after eight minutes must both be stopped cheaply.
 */

const TIME_LIMIT = 40;
const HURT_LIMIT = 60;

function read(config: LabConfig): Plan {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const metrics: Metric[] = ['total', 'canary', 'compare'];
  return {
    weights: weightsFrom(number(config.firstWeight, 25, 1, 90), { double: 2, five: 5, jump: 100 }[String(config.growth)] ?? 2),
    stepMinutes: number(config.stepMinutes, 2, 1, 30),
    metric: metrics.find((metric) => metric === config.metric) ?? 'total',
    failureLimit: number(config.failureLimit, 0, 0, 10),
  };
}

const LAB_NODES = ROLLOUT_NODES.map((node) => (node.id === 'canary' ? { ...node, caption: '2.8.0 · 2.9.0 · 2.10.0' } : node));

export const canaryLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `The healthy release reaches 100% within ${TIME_LIMIT} minutes, both broken ones are rolled back automatically, and neither breaks more than ${HURT_LIMIT} requests.`,
    `Bản phát hành tốt lên tới 100% trong vòng ${TIME_LIMIT} phút, cả hai bản lỗi đều tự động bị rollback, và không bản nào làm hỏng quá ${HURT_LIMIT} request.`,
  ),
  brief: L(
    `checkout-api serves ${TRAFFIC_PER_MIN} requests a minute, and ${percent(0.002)} of them fail on a normal day. Your plan will carry three releases without anyone watching. **2.8.0** is healthy, but the payment provider stumbles for two minutes during its rollout and both versions feel it. **2.9.0** breaks 4% of its requests from the start. **2.10.0** looks perfect until its pods are eight minutes old, then 8% fail. The analysis measures once a minute. An absolute metric fails above ${percent(MAX_ERROR_RATE, 0)}, the comparison fails when the canary is more than ${percent(MAX_DIFFERENCE)} worse than stable. After more failures than the limit allows, the release is aborted.`,
    `checkout-api phục vụ ${TRAFFIC_PER_MIN} request mỗi phút, ngày thường có ${percent(0.002)} trong số đó bị lỗi. Kế hoạch của bạn sẽ đưa ba bản phát hành đi mà không ai ngồi canh. **2.8.0** hoàn toàn khoẻ, nhưng nhà cung cấp thanh toán trục trặc hai phút trong lúc rollout và cả hai phiên bản đều bị ảnh hưởng. **2.9.0** làm hỏng 4% request của nó ngay từ đầu. **2.10.0** trông hoàn hảo cho tới khi pod được tám phút tuổi, rồi 8% request lỗi. Phép phân tích đo mỗi phút một lần. Metric tuyệt đối trượt khi vượt ${percent(MAX_ERROR_RATE, 0)}, còn phép so sánh trượt khi canary tệ hơn bản ổn định quá ${percent(MAX_DIFFERENCE)}. Khi số lần trượt vượt giới hạn cho phép, bản phát hành bị huỷ.`,
  ),
  params: [
    { id: 'firstWeight', kind: 'number', label: L('First step: traffic to the new version', 'Bước đầu: phần traffic vào bản mới'), min: 1, max: 90, step: 1, unit: '%', default: 25 },
    {
      id: 'growth',
      kind: 'select',
      label: L('Each further step', 'Mỗi bước tiếp theo'),
      options: [
        { value: 'double', label: L('doubles the traffic', 'gấp đôi traffic') },
        { value: 'five', label: L('multiplies it by five', 'gấp năm lần') },
        { value: 'jump', label: L('goes straight to 100%', 'lên thẳng 100%') },
      ],
      default: 'double',
    },
    { id: 'stepMinutes', kind: 'number', label: L('Time on each step', 'Thời gian ở mỗi bước'), min: 1, max: 30, step: 1, unit: 'min', default: 2 },
    {
      id: 'metric',
      kind: 'select',
      label: L('What the analysis measures', 'Phép phân tích đo cái gì'),
      options: [
        { value: 'total', label: L('error rate of the whole service', 'tỷ lệ lỗi của toàn service') },
        { value: 'canary', label: L('error rate of the canary pods', 'tỷ lệ lỗi của các pod canary') },
        { value: 'compare', label: L('canary compared with stable, same minute', 'canary so với bản ổn định, cùng một phút') },
      ],
      default: 'total',
    },
    { id: 'failureLimit', kind: 'number', label: L('failureLimit: failed measurements tolerated', 'failureLimit: số lần đo trượt được chấp nhận'), min: 0, max: 10, step: 1, default: 0 },
  ],
  simulate(config): Trace {
    const plan = read(config);
    const t = traceBuilder({ id: 'pipeline-canary-lab', title: L('Three releases, one plan', 'Ba bản phát hành, một kế hoạch'), nodes: LAB_NODES, links: ROLLOUT_LINKS, lanes: ['router', 'canary', 'analysis'] });
    const facts: Record<string, string | number> = {};
    const order: ReleaseId[] = ['good', 'crash', 'leak'];
    let ok = true;
    for (const id of order) {
      const release = RELEASES[id];
      const result = runRelease(plan, release);
      const right = id === 'good' ? result.outcome === 'promoted' && result.endedAt <= TIME_LIMIT : result.outcome === 'aborted' && result.hurt <= HURT_LIMIT;
      ok &&= right;
      facts[`${id}Outcome`] = result.outcome;
      facts[`${id}Minutes`] = result.endedAt;
      facts[`${id}Hurt`] = result.hurt;
      t.phase(L(`Release ${release.version}`, `Bản ${release.version}`));
      t.hop('router', 'canary', { duration: 60_000, title: L(`${plan.weights.map((weight) => `${weight}%`).join(' → ')} → 100%`, `${plan.weights.map((weight) => `${weight}%`).join(' → ')} → 100%`), detail: L(`${release.version}: ${release.what.en}.`, `${release.version}: ${release.what.vi}.`) });
      t.hop('canary', 'analysis', { duration: Math.max(1, result.endedAt - 1) * 60_000, status: result.failures > 0 ? 'error' : 'info', title: L(`${result.minutes.length} measurements, ${result.failures} failed`, `${result.minutes.length} lần đo, ${result.failures} lần trượt`), detail: L('Read the sample size next to the percentage: with a few dozen requests one error is already several percent.', 'Hãy đọc kích thước mẫu cạnh tỷ lệ phần trăm: chỉ với vài chục request, một lỗi đã là vài phần trăm.'), state: [minutesPanel(result.minutes, 14)] });
      t.hop('analysis', 'router', {
        duration: 1000,
        status: right ? 'success' : 'error',
        title: result.outcome === 'promoted' ? L(`Promoted after ${result.endedAt} minutes`, `Lên 100% sau ${result.endedAt} phút`) : L(`Aborted after ${result.endedAt} minutes`, `Bị huỷ sau ${result.endedAt} phút`),
        detail:
          id === 'good'
            ? result.outcome === 'promoted'
              ? L('The healthy release is out.', 'Bản phát hành tốt đã lên.')
              : L('A healthy release was thrown away. Do that twice and people start to skip the analysis.', 'Một bản phát hành tốt bị loại bỏ. Lặp lại hai lần là mọi người bắt đầu bỏ qua phép phân tích.')
            : L(`About ${result.hurt} requests failed because of this version.`, `Khoảng ${result.hurt} request bị lỗi vì phiên bản này.`),
      });
    }
    return t.build(
      {
        ok,
        code: ok ? 'plan-holds' : 'plan-fails',
        summary: ok ? L('The plan lets the good release through and stops both bad ones early.', 'Kế hoạch cho bản tốt đi qua và chặn sớm cả hai bản lỗi.') : L('At least one release ended the wrong way. Look at its measurements.', 'Ít nhất một bản phát hành kết thúc sai cách. Hãy xem các lần đo của nó.'),
      },
      facts,
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const stopped = (id: ReleaseId) => ({ passed: facts[`${id}Outcome`] === 'aborted', detail: facts[`${id}Outcome`] === 'aborted' ? L(`after ${facts[`${id}Minutes`]} minutes`, `sau ${facts[`${id}Minutes`]} phút`) : L('promoted to everybody', 'đã đưa tới mọi khách hàng') });
    const cheap = (id: ReleaseId) => ({ passed: Number(facts[`${id}Hurt`]) <= HURT_LIMIT, detail: L(`about ${facts[`${id}Hurt`]} requests`, `khoảng ${facts[`${id}Hurt`]} request`) });
    return [
      { id: 'good-ships', label: L('2.8.0 is promoted despite the hiccup', '2.8.0 được đưa lên dù có trục trặc'), passed: facts.goodOutcome === 'promoted' },
      { id: 'in-time', label: L(`A release needs at most ${TIME_LIMIT} minutes`, `Một bản phát hành cần nhiều nhất ${TIME_LIMIT} phút`), passed: facts.goodOutcome === 'promoted' && Number(facts.goodMinutes) <= TIME_LIMIT, detail: L(`${facts.goodMinutes} minutes`, `${facts.goodMinutes} phút`) },
      { id: 'crash-stopped', label: L('2.9.0 is rolled back automatically', '2.9.0 tự động bị rollback'), ...stopped('crash') },
      { id: 'crash-cheap', label: L(`2.9.0 breaks at most ${HURT_LIMIT} requests`, `2.9.0 làm hỏng nhiều nhất ${HURT_LIMIT} request`), ...cheap('crash') },
      { id: 'leak-stopped', label: L('2.10.0 is rolled back automatically', '2.10.0 tự động bị rollback'), ...stopped('leak') },
      { id: 'leak-cheap', label: L(`2.10.0 breaks at most ${HURT_LIMIT} requests`, `2.10.0 làm hỏng nhiều nhất ${HURT_LIMIT} request`), ...cheap('leak') },
    ];
  },
};
