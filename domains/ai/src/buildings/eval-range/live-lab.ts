import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { pct, points, pValue } from './format';
import { BASE_P95, liveStage, P95_LIMIT, PER_DAY, RATED, runAll, WAIT_DAYS, type MetricId, type Plan } from './live';
import { NUMBER } from './live-scenarios';

/**
 * Lab: one experiment plan for four candidates. A bigger test sees more and
 * hurts more customers when the candidate is bad.
 */

export const HARM_LIMIT = 600;

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' ? Math.min(max, Math.max(min, Math.round(value))) : fallback);

function read(config: LabConfig): Plan {
  return {
    metric: oneOf<MetricId>(config.metric, ['thumbs', 'judge', 'solved'], 'thumbs'),
    unit: oneOf<Plan['unit']>(config.unit, ['conversation', 'user'], 'conversation'),
    share: whole(config.share, 1, 50, 5) / 100,
    days: whole(config.days, 7, 21, 7),
    stopping: oneOf<Plan['stopping']>(config.stopping, ['daily', 'fixed'], 'daily'),
    guardrail: oneOf<Plan['guardrail']>(config.guardrail, ['none', 'warn', 'block'], 'none'),
  };
}

export const liveLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say('With one plan for four candidates, ship `clear steps`, ship none of the other three, and leave at most {h} additional problems unsolved on the way.', 'Với một kế hoạch chung cho bốn ứng viên, hãy phát hành `clear steps`, không phát hành cái nào trong ba cái còn lại, và chỉ để thêm tối đa {h} vấn đề không được giải quyết trên đường đi.', { h: HARM_LIMIT }),
  brief: say(
    'The support assistant has {n} conversations a day, and 72% of the problems are solved: the customer does not come back within {w} days. Four candidates have passed the offline evaluation and are now tested one after the other with the same plan. **What nobody on the team knows, but this lab does:** `clear steps` solves 2.5 points more. `warm tone` solves 3 points fewer, and both the judge and the customers’ thumbs like it better. `deep check` solves 3 points more, but the 95th percentile of its response time rises from {b} to 13.5 seconds, above the agreed limit of {l}. `new greeting` changes nothing. About {r} of the conversations get a thumb. The effects and the noise are invented for this lab.',
    'Trợ lý hỗ trợ có {n} cuộc trò chuyện mỗi ngày, và 72% vấn đề được giải quyết: khách không quay lại trong {w} ngày. Bốn ứng viên đã vượt qua đánh giá offline và giờ được thử lần lượt với cùng một kế hoạch. **Điều mà không ai trong nhóm biết, nhưng lab này biết:** `clear steps` giải quyết thêm 2,5 điểm. `warm tone` giải quyết ít hơn 3 điểm, còn judge và đánh giá của khách lại thích nó hơn. `deep check` giải quyết thêm 3 điểm, nhưng phân vị 95 của thời gian phản hồi tăng từ {b} lên 13,5 giây, vượt giới hạn đã thống nhất là {l}. `new greeting` không thay đổi gì. Khoảng {r} số cuộc trò chuyện có đánh giá. Các tác động và độ nhiễu được đặt ra cho lab này.',
    { n: num(PER_DAY), w: WAIT_DAYS, b: BASE_P95, l: P95_LIMIT, r: pct(RATED, 0) },
  ),
  params: [
    {
      id: 'metric',
      kind: 'select',
      label: L('The decision rests on', 'Quyết định dựa trên'),
      options: [
        { value: 'thumbs', label: L('share of thumbs up', 'tỷ lệ đánh giá tốt') },
        { value: 'judge', label: L('score of the model judge', 'điểm của judge') },
        { value: 'solved', label: say('problem solved, no return within {w} days', 'vấn đề được giải quyết, không quay lại trong {w} ngày', { w: WAIT_DAYS }) },
      ],
      default: 'thumbs',
    },
    {
      id: 'unit',
      kind: 'select',
      label: L('What is assigned at random', 'Chia ngẫu nhiên theo'),
      options: [
        { value: 'conversation', label: L('each conversation', 'từng cuộc trò chuyện') },
        { value: 'user', label: L('each customer', 'từng khách hàng') },
      ],
      default: 'conversation',
    },
    { id: 'share', kind: 'number', label: L('Traffic for the candidate', 'Lưu lượng cho ứng viên'), help: L('A control group of the same size is measured next to it.', 'Một nhóm đối chứng cùng kích thước được đo song song.'), min: 1, max: 50, step: 1, unit: '%', default: 5 },
    { id: 'days', kind: 'number', label: L('Length of the test', 'Độ dài thí nghiệm'), min: 7, max: 21, step: 1, unit: 'days', default: 7 },
    {
      id: 'stopping',
      kind: 'select',
      label: L('When to decide', 'Khi nào quyết định'),
      options: [
        { value: 'daily', label: L('look every day, stop at the first p < 0.05', 'xem mỗi ngày, dừng ở lần đầu p < 0,05') },
        { value: 'fixed', label: L('once, on the last day', 'một lần, vào ngày cuối') },
      ],
      default: 'daily',
    },
    {
      id: 'guardrail',
      kind: 'select',
      label: L('Guardrail for the response time', 'Guardrail cho thời gian phản hồi'),
      options: [
        { value: 'none', label: L('not measured', 'không đo') },
        { value: 'warn', label: L('shown on the dashboard', 'hiện trên dashboard') },
        { value: 'block', label: L('above the limit, nothing ships', 'vượt giới hạn thì không phát hành') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const plan = read(config);
    const runs = runAll(plan);
    const harmed = runs.reduce((sum, run) => sum + run.harmed, 0);
    const wrong = runs.filter((run) => run.shipped !== run.candidate.ship);
    const ok = wrong.length === 0 && harmed <= HARM_LIMIT;
    const t = liveStage('ai-live-lab', L('Four candidates, one plan', 'Bốn ứng viên, một kế hoạch'), ['users', 'router', 'old', 'new', 'log', 'report']);
    t.phase(L('Setup', 'Thiết lập'));
    t.hop('users', 'router', { status: plan.unit === 'user' ? 'success' : 'error', title: plan.unit === 'user' ? L('A customer keeps one version', 'Mỗi khách giữ một phiên bản') : L('A customer can meet both versions', 'Một khách có thể gặp cả hai phiên bản'), detail: plan.unit === 'user' ? L('So the later behaviour of a customer belongs to one version.', 'Nhờ vậy hành vi về sau của khách thuộc về đúng một phiên bản.') : L('What the candidate achieved shows up partly in the control group, and the other way round. In this model only 40% of the effect remains visible.', 'Kết quả của ứng viên lộ ra một phần ở nhóm đối chứng, và ngược lại. Trong mô hình này chỉ còn thấy được 40% tác động.') });
    for (const run of runs) {
      const right = run.shipped === run.candidate.ship;
      const reading = run.decision;
      t.phase(run.candidate.label);
      t.hop('router', 'new', { title: say('{n} conversations per group', '{n} cuộc trò chuyện mỗi nhóm', { n: num(reading?.n ?? 0) }), detail: plan.metric === 'solved' ? say('Counted after the wait of {w} days.', 'Đã tính sau {w} ngày chờ.', { w: WAIT_DAYS }) : plan.metric === 'thumbs' ? L('Only the few that were rated.', 'Chỉ gồm số ít có đánh giá.') : L('Every answer gets a score at once.', 'Mọi câu trả lời đều có điểm ngay.') });
      t.hop('log', 'report', {
        wait: (reading?.day ?? 0) * 1000,
        status: right ? 'success' : 'error',
        title: run.shipped ? L('Shipped', 'Phát hành') : L('Not shipped', 'Không phát hành'),
        detail: run.shipped
          ? right
            ? L('A real improvement, and the test was able to see it.', 'Một cải tiến thật, và thí nghiệm đủ sức nhìn thấy nó.')
            : run.candidate.effect.solved < 0
              ? L('The metric went up while fewer problems were solved.', 'Metric tăng trong khi số vấn đề được giải quyết giảm.')
              : run.breached
                ? L('It solves more, and every twentieth customer waits longer than 13 seconds. Nothing in the plan stops that.', 'Nó giải quyết được nhiều hơn, và cứ hai mươi khách thì một người chờ quá 13 giây. Không có gì trong kế hoạch chặn điều đó.')
                : L('Chance, caught on a good day.', 'Ngẫu nhiên, bắt được đúng một ngày đẹp.')
          : right
            ? run.breached && run.candidate.effect.solved > 0 && plan.guardrail === 'block'
              ? L('The guardrail holds it back, whatever the main metric says.', 'Guardrail giữ nó lại, bất kể metric chính nói gì.')
              : L('No convincing improvement.', 'Không có cải tiến thuyết phục.')
            : L('A real improvement stays in the drawer. The test was too small, too blurred or measured something else.', 'Một cải tiến thật bị cất vào ngăn kéo. Thí nghiệm quá nhỏ, quá nhoè hoặc đã đo thứ khác.'),
        state: [
          {
            id: `result-${run.candidate.id}`,
            nodeId: 'report',
            title: L('At the decision', 'Lúc quyết định'),
            rows: [
              { label: L('day', 'ngày'), value: String(reading?.day ?? '-') },
              { label: L('difference', 'chênh lệch'), value: reading ? `${points(0, reading.difference, 2)} pp` : '-' },
              { label: 'p', value: reading ? pValue(reading.p) : '-' },
              { label: L('response time p95', 'thời gian phản hồi p95'), value: plan.guardrail === 'none' ? L('not measured', 'không đo') : `${run.candidate.p95} s` },
            ],
          },
        ],
      });
    }
    t.phase(undefined);
    return t.build(
      { ok, code: ok ? 'four-right' : wrong.length > 0 ? 'wrong-decision' : 'too-much-harm', summary: ok ? say('Four correct decisions, {h} additional problems unsolved.', 'Bốn quyết định đúng, thêm {h} vấn đề không được giải quyết.', { h: num(harmed) }) : say('{w} of 4 decisions are wrong, {h} additional problems unsolved.', '{w} trên 4 quyết định sai, thêm {h} vấn đề không được giải quyết.', { w: wrong.length, h: num(harmed) }) },
      { ...Object.fromEntries(runs.map((run) => [run.candidate.id, run.shipped])), harmed },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'good', label: L('clear steps ships', 'clear steps được phát hành'), passed: facts['clear-steps'] === true },
      { id: 'tone', label: L('warm tone does not ship', 'warm tone không được phát hành'), passed: facts['warm-tone'] === false },
      { id: 'slow', label: L('deep check does not ship', 'deep check không được phát hành'), passed: facts['deep-check'] === false },
      { id: 'chance', label: L('new greeting does not ship', 'new greeting không được phát hành'), passed: facts['new-greeting'] === false },
      { id: 'harm', label: say('At most {h} additional problems unsolved', 'Tối đa {h} vấn đề không giải quyết thêm', { h: HARM_LIMIT }), passed: Number(facts.harmed) <= HARM_LIMIT, detail: say('measured: {n}', 'đo được: {n}', { n: NUMBER(Number(facts.harmed ?? 0)) }) },
    ];
  },
};
