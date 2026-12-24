import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabConfig, type LabDefinition, type StatePanel, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { comma, dollars, pct, points, pText, pValue, range } from './format';
import { deservesToShip, runGate, SLICE_MINIMUM, type GateConfig, type GateDecision, type GateRun, type Reason, type Rule, type Sampling, type Split } from './gate';
import { ANSWER_COST, CANDIDATES, GRADERS, SHARE, SLICES, trueRate, VERSIONS, type CandidateId, type GraderId, type VersionId } from './model';

/**
 * Lab: configure the release gate of the support assistant. Four candidates
 * wait behind it. One is really better; one only writes longer answers; one
 * has seen the test questions; one gains on average and breaks a small slice.
 * The gate must get all four right, measure production honestly and stay
 * within a budget.
 */

export const BUDGET = 75;
export const TOLERANCE = 0.04;

const pickOne = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback);
const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function gateConfig(config: LabConfig): GateConfig {
  return {
    sampling: pickOne<Sampling>(config.sampling, ['favourites', 'traffic', 'topped-up'], 'favourites'),
    size: Math.min(1000, Math.max(50, Math.round(num(config.size, 50)))),
    split: pickOne<Split>(config.split, ['tuning', 'held-out'], 'tuning'),
    grader: pickOne<GraderId>(config.grader, ['exact', 'judge-vague', 'judge-rubric', 'people'], 'judge-vague'),
    rule: pickOne<Rule>(config.rule, ['higher', 'significant', 'slices'], 'higher'),
  };
}

const NODES: TraceNode[] = [
  { id: 'source', kind: 'storage', label: L('Questions', 'Câu hỏi'), caption: L('logs · demo script', 'log · kịch bản demo'), position: { x: 0, y: 140 } },
  { id: 'set', kind: 'stage', label: L('Eval set', 'Bộ đánh giá'), caption: 'golden-support', position: { x: 220, y: 140 } },
  { id: 'versions', kind: 'service', label: L('v12 and four candidates', 'v12 và bốn ứng viên'), caption: 'support-assistant', position: { x: 450, y: 140 } },
  { id: 'grader', kind: 'stage', label: L('Grader', 'Bộ chấm'), caption: L('pass / fail', 'đạt / trượt'), position: { x: 680, y: 140 } },
  { id: 'gate', kind: 'firewall', label: L('Release gate (CI)', 'Cổng phát hành (CI)'), caption: L('ship / hold', 'phát hành / giữ lại'), position: { x: 900, y: 140 } },
  { id: 'production', kind: 'server', label: same('Production'), caption: L('v12 live', 'đang chạy v12'), position: { x: 1120, y: 140 } },
];
const LINKS: TraceLink[] = [
  { id: 'source-set', a: 'source', b: 'set', label: L('sample', 'lấy mẫu'), logical: true },
  { id: 'set-versions', a: 'set', b: 'versions', label: L('questions', 'câu hỏi'), logical: true },
  { id: 'versions-grader', a: 'versions', b: 'grader', label: L('answers', 'câu trả lời'), logical: true },
  { id: 'grader-gate', a: 'grader', b: 'gate', label: L('verdicts', 'phán quyết'), logical: true },
  { id: 'gate-production', a: 'gate', b: 'production', label: L('deploy', 'triển khai') },
];

const SAMPLING_TEXT: Record<Sampling, LocalizedText> = {
  favourites: L('The team’s demo questions: easy ones, mostly how-to, none about billing and none in Vietnamese.', 'Các câu hỏi demo của đội: toàn câu dễ, chủ yếu là hướng dẫn, không câu nào về thanh toán và không câu nào bằng tiếng Việt.'),
  traffic: L('A random sample of production logs. Each slice appears about as often as in real traffic, so rare slices get only a few examples.', 'Một mẫu ngẫu nhiên từ log production. Mỗi slice xuất hiện với tần suất gần như trong traffic thật, nên slice hiếm chỉ có vài ví dụ.'),
  'topped-up': L(`A random sample of production logs for the headline score, plus extra questions until every slice has ${SLICE_MINIMUM}. The extras count only in the slice checks, so they do not distort the headline.`, `Một mẫu ngẫu nhiên từ log production để tính điểm tổng, cộng thêm câu hỏi cho tới khi mỗi slice có đủ ${SLICE_MINIMUM} câu. Phần thêm vào chỉ dùng để kiểm tra từng slice, nên không làm lệch điểm tổng.`),
};
const GRADER_TEXT: Record<GraderId, LocalizedText> = {
  exact: L('Code compares the answer with the reference, character by character. Most correct answers use other words and fail.', 'Code so câu trả lời với đáp án tham chiếu, từng ký tự một. Phần lớn câu trả lời đúng dùng từ ngữ khác nên bị trượt.'),
  'judge-vague': L('A model is asked “Is this a good answer?” It is lenient, and long answers impress it.', 'Một mô hình được hỏi “Câu trả lời này có tốt không?” Nó dễ dãi, và dễ bị câu trả lời dài gây ấn tượng.'),
  'judge-rubric': L('A model gets the reference answer and one yes/no question per criterion. It was validated against people first.', 'Một mô hình nhận đáp án tham chiếu và mỗi tiêu chí một câu hỏi có/không. Nó đã được kiểm định so với con người từ trước.'),
  people: L('Trained reviewers read every answer. Accurate, slow, and by far the most expensive.', 'Người chấm đã được đào tạo đọc từng câu trả lời. Chính xác, chậm, và đắt hơn hẳn mọi cách khác.'),
};
const REASON_TEXT: Record<Exclude<Reason, 'slice-regression'>, LocalizedText> = {
  improved: L('The rule is satisfied.', 'Thoả mãn luật.'),
  higher: L('The score is higher, and this rule asks for nothing more.', 'Điểm cao hơn, và luật này không đòi hỏi gì thêm.'),
  'not-higher': L('The score is not higher.', 'Điểm không cao hơn.'),
  'not-significant': L('The score is higher, but chance alone could explain that.', 'Điểm cao hơn, nhưng chỉ riêng may rủi cũng giải thích được.'),
};
/** Why a wrong decision is wrong, according to the answer key. */
const WRONG: Record<CandidateId, LocalizedText> = {
  rerank: L('A real improvement was turned away.', 'Một cải tiến có thật đã bị từ chối.'),
  verbose: L('The answers became longer, not better.', 'Câu trả lời dài hơn chứ không tốt hơn.'),
  'few-shot': L('It gains nothing on questions it has not seen.', 'Nó không tốt hơn chút nào trên những câu hỏi nó chưa từng thấy.'),
  compact: L(`Vietnamese questions drop from ${pct(trueRate('v12', 'vietnamese'), 0)} to ${pct(trueRate('compact', 'vietnamese'), 0)}, hidden inside a better average.`, `Câu hỏi tiếng Việt tụt từ ${pct(trueRate('v12', 'vietnamese'), 0)} xuống ${pct(trueRate('compact', 'vietnamese'), 0)}, bị che khuất trong một con số trung bình đẹp hơn.`),
};

function setPanel(run: GateRun): StatePanel {
  const { headline, extra } = run.set;
  return {
    id: 'mix',
    nodeId: 'set',
    title: L('What the eval set contains', 'Bộ đánh giá chứa gì'),
    columns: ['slice', L('sample', 'mẫu'), L('share', 'tỷ trọng'), 'production', L('extra', 'thêm')],
    rows: SLICES.map((slice) => {
      const count = headline.filter((example) => example.slice === slice).length;
      return [slice, String(count), pct(count / headline.length), pct(SHARE[slice]), String(extra.filter((example) => example.slice === slice).length)];
    }),
  };
}

function decisionPanel(decision: GateDecision): StatePanel {
  const row = (label: Label, { n, passed, fixed, broken, p }: GateDecision['overall']) => (n === 0 ? [label, '0', '-', '-', '-', '-', '-'] : [label, String(n), pct(passed.base / n), pct(passed.candidate / n), String(fixed), String(broken), pValue(p)]);
  return { id: 'results', nodeId: 'gate', title: L(`${decision.version} against v12`, `${decision.version} so với v12`), columns: ['', 'n', 'v12', decision.version, L('fixed', 'được sửa'), L('broken', 'bị hỏng'), 'p'], rows: [row(L('overall', 'toàn bộ'), decision.overall), ...SLICES.map((slice) => row(slice, decision.slices[slice]))] };
}

function reasonText(decision: GateDecision): LocalizedText {
  if (decision.reason !== 'slice-regression') return REASON_TEXT[decision.reason];
  const list = decision.regressions.map((slice) => `\`${slice}\` (${decision.slices[slice].fixed} fixed, ${decision.slices[slice].broken} broken)`).join(', ');
  const danhSach = decision.regressions.map((slice) => `\`${slice}\` (${decision.slices[slice].fixed} câu được sửa, ${decision.slices[slice].broken} câu bị hỏng)`).join(', ');
  return L(`Better on average, but significantly worse in ${list}.`, `Trung bình thì tốt hơn, nhưng kém đi rõ rệt ở ${danhSach}.`);
}

const isRight = (decision: GateDecision) => decision.ship === deservesToShip(decision.version);
const shippedIds = (run: GateRun) => run.decisions.filter((decision) => decision.ship).map((decision) => decision.version);

export const releaseLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Configure the gate so that it ships the one candidate that is really better, holds the other three, measures the true pass rate of v12 to within ${TOLERANCE * 100} points, and costs at most ${dollars(BUDGET)} per run.`,
    `Cấu hình cổng sao cho nó phát hành đúng một ứng viên thật sự tốt hơn, giữ lại ba ứng viên kia, đo được tỷ lệ đạt thật của v12 với sai số không quá ${TOLERANCE * 100} điểm, và mỗi lần chạy tốn không quá ${dollars(BUDGET)}.`,
  ),
  brief: L(
    `The Nimbus support assistant runs as **v12**. Four pull requests want to replace it: \`rerank\` reranks the retrieved passages, \`verbose\` asks for detailed answers, \`few-shot\` adds six solved examples to the prompt, and \`compact\` shortens the system prompt to save tokens. A release gate runs v12 and each candidate on the same questions, grades the answers and decides. Generating an answer costs $${ANSWER_COST}; a model grader adds $${GRADERS['judge-rubric'].cost}, a person ${dollars(GRADERS.people.cost)}. The assistant, the traffic and the graders are **simulated with fixed probabilities and seeds**, so the true quality of every version is known and the last step shows the answer key. You will never have that key in real life, which is why the gate has to be right without it.`,
    `Trợ lý hỗ trợ của Nimbus đang chạy bản **v12**. Bốn pull request muốn thay thế nó: \`rerank\` xếp hạng lại các đoạn văn truy xuất được, \`verbose\` yêu cầu trả lời chi tiết, \`few-shot\` thêm sáu ví dụ đã giải vào prompt, còn \`compact\` rút gọn system prompt để tiết kiệm token. Cổng phát hành chạy v12 và từng ứng viên trên cùng các câu hỏi, chấm câu trả lời rồi quyết định. Sinh một câu trả lời tốn $${ANSWER_COST}; bộ chấm bằng mô hình tốn thêm $${GRADERS['judge-rubric'].cost}, còn người chấm tốn thêm ${dollars(GRADERS.people.cost)}. Trợ lý, traffic và các bộ chấm đều được **mô phỏng với xác suất và seed cố định**, nên chất lượng thật của mọi phiên bản đều đã biết và bước cuối cùng cho xem đáp án. Ngoài đời bạn sẽ không bao giờ có đáp án đó, và vì vậy cổng phải quyết định đúng mà không cần tới nó.`,
  ),
  params: [
    {
      id: 'sampling',
      kind: 'select',
      label: L('Where the questions come from', 'Câu hỏi lấy từ đâu'),
      help: L('Four slices: how-to, errors, billing, and questions asked in Vietnamese.', 'Bốn slice: how-to (hướng dẫn), errors (báo lỗi), billing (thanh toán), và các câu hỏi bằng tiếng Việt.'),
      options: [
        { value: 'favourites', label: L('The team’s favourite demo questions', 'Các câu hỏi demo mà đội ưa thích') },
        { value: 'traffic', label: L('Random sample of production logs', 'Mẫu ngẫu nhiên từ log production') },
        { value: 'topped-up', label: L(`Random sample, plus at least ${SLICE_MINIMUM} per slice`, `Mẫu ngẫu nhiên, cộng thêm để mỗi slice có ít nhất ${SLICE_MINIMUM} câu`) },
      ],
      default: 'favourites',
    },
    {
      id: 'size',
      kind: 'number',
      label: L('Size of the sample', 'Kích thước mẫu'),
      help: L('Questions behind the headline score. All five versions answer each of them.', 'Số câu hỏi dùng để tính điểm tổng. Cả năm phiên bản đều trả lời từng câu.'),
      min: 50,
      max: 1000,
      step: 50,
      default: 50,
    },
    {
      id: 'split',
      kind: 'select',
      label: L('Have the authors seen these questions?', 'Tác giả đã thấy những câu hỏi này chưa?'),
      help: L('The few-shot examples were copied from the questions used while writing the prompt.', 'Các ví dụ few-shot được chép từ những câu hỏi dùng trong lúc viết prompt.'),
      options: [
        { value: 'tuning', label: L('Yes: reuse the questions the prompts were tuned on', 'Rồi: dùng lại các câu hỏi đã dùng để tinh chỉnh prompt') },
        { value: 'held-out', label: L('No: a held-out set nobody tunes on', 'Chưa: một bộ held-out không ai dùng để tinh chỉnh') },
      ],
      default: 'tuning',
    },
    {
      id: 'grader',
      kind: 'select',
      label: L('Grader', 'Bộ chấm'),
      help: L('Who decides whether a free-text answer is right.', 'Ai quyết định một câu trả lời dạng văn bản tự do là đúng.'),
      options: [
        { value: 'exact', label: L('Exact match with the reference answer', 'Khớp chính xác với đáp án tham chiếu') },
        { value: 'judge-vague', label: L('Model judge: “Is this a good answer?”', 'Mô hình chấm: “Câu trả lời này có tốt không?”') },
        { value: 'judge-rubric', label: L('Model judge with a rubric, validated against people', 'Mô hình chấm theo rubric, đã kiểm định so với con người') },
        { value: 'people', label: L('People grade everything', 'Con người chấm tất cả') },
      ],
      default: 'judge-vague',
    },
    {
      id: 'rule',
      kind: 'select',
      label: L('Ship when…', 'Phát hành khi…'),
      help: L('Significance: McNemar’s exact test on the paired results, p < 0.05.', 'Ý nghĩa thống kê: kiểm định McNemar chính xác trên các kết quả theo cặp, p < 0,05.'),
      options: [
        { value: 'higher', label: L('the score is higher', 'điểm cao hơn') },
        { value: 'significant', label: L('the score is significantly higher', 'điểm cao hơn có ý nghĩa thống kê') },
        { value: 'slices', label: L('significantly higher, and no slice significantly worse', 'cao hơn có ý nghĩa thống kê, và không slice nào kém đi có ý nghĩa thống kê') },
      ],
      default: 'higher',
    },
  ],
  simulate(config) {
    const run = runGate(gateConfig(config));
    const { headline, extra } = run.set;
    const total = headline.length + extra.length;
    const actual = trueRate('v12');
    const off = Math.abs(run.estimate.rate - actual);
    const t = traceBuilder({ id: 'ai-eval-release-gate', title: L('Four candidates at the gate', 'Bốn ứng viên trước cổng'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });

    t.phase(L('Prepare', 'Chuẩn bị'));
    t.hop('source', 'set', { duration: 10, title: L(`${total} questions`, `${total} câu hỏi`), detail: SAMPLING_TEXT[run.config.sampling], state: [setPanel(run)] });
    t.local('set', run.config.split === 'tuning'
      ? { status: 'error', title: L('Already seen', 'Đã bị thấy trước'), detail: L('These are the questions the authors looked at while they wrote their prompts. A prompt can contain the answers.', 'Đây là những câu hỏi tác giả đã nhìn vào khi viết prompt. Prompt có thể chứa sẵn đáp án.') }
      : { title: same('Held-out'), detail: L('Nobody has tuned a prompt on these questions, so a good score cannot come from memory.', 'Chưa ai tinh chỉnh prompt trên những câu hỏi này, nên điểm cao không thể đến từ việc học thuộc.') });
    t.hop('set', 'versions', { duration: 900, title: L(`${run.answers} answers`, `${run.answers} câu trả lời`), detail: L(`Five versions answer the same ${total} questions.`, `Năm phiên bản trả lời cùng ${total} câu hỏi.`) });
    t.hop('versions', 'grader', { duration: run.config.grader === 'people' ? 60_000 : 400, status: run.cost <= BUDGET ? 'delivered' : 'error', title: L(`Graded for ${dollars(run.cost)}`, `Chấm hết ${dollars(run.cost)}`), detail: GRADER_TEXT[run.config.grader] });
    t.local('grader', {
      status: off <= TOLERANCE ? 'info' : 'error',
      title: L(`v12 scores ${pct(run.estimate.rate)}`, `v12 đạt ${comma(pct(run.estimate.rate))}`),
      detail: L(`95% interval ${range(run.estimate)}. The interval covers bad luck in sampling. It does not cover a biased sample or a biased grader.`, `Khoảng tin cậy 95%: ${comma(range(run.estimate))}. Khoảng này tính tới sự xui rủi khi lấy mẫu. Nó không tính tới một mẫu lệch hay một bộ chấm thiên lệch.`),
    });

    for (const decision of run.decisions) {
      const { overall, version } = decision;
      const right = isRight(decision);
      const reason = reasonText(decision);
      const verdictEn = right ? 'The answer key agrees.' : WRONG[version].en;
      const verdictVi = right ? 'Đáp án cũng cho là vậy.' : WRONG[version].vi;
      const measured = [overall.base.rate, overall.candidate.rate] as const;
      t.phase(same(version));
      t.hop('grader', 'gate', { duration: 5, title: L(`${version}: ${points(...measured)} points, ${pText(overall.p)}`, `${version}: ${comma(points(...measured))} điểm, ${comma(pText(overall.p))}`), detail: L(`${pct(measured[0])} → ${pct(measured[1])} on ${overall.n} questions: ${overall.fixed} fixed, ${overall.broken} broken.`, `${comma(pct(measured[0]))} → ${comma(pct(measured[1]))} trên ${overall.n} câu hỏi: ${overall.fixed} câu được sửa, ${overall.broken} câu bị hỏng.`), state: [decisionPanel(decision)] });
      const step = { status: right ? 'success' : 'error', detail: L(`${reason.en} ${verdictEn}`, `${reason.vi} ${verdictVi}`) } as const;
      if (decision.ship) t.hop('gate', 'production', { duration: 20, title: L(`Ship ${version}`, `Phát hành ${version}`), ...step });
      else t.local('gate', { title: L(`Hold ${version}`, `Giữ lại ${version}`), ...step });
    }

    const wrong = run.decisions.filter((decision) => !isRight(decision)).length;
    const ok = wrong === 0 && off <= TOLERANCE && run.cost <= BUDGET;
    const key = (version: VersionId) => [version, VERSIONS[version].change, pct(trueRate(version)), pct(trueRate(version, 'vietnamese'), 0)];
    const verdict = (ship: boolean) => (ship ? L('ship', 'phát hành') : L('hold', 'giữ lại'));
    t.phase(L('Answer key', 'Đáp án'));
    t.local('gate', {
      status: ok ? 'success' : 'error',
      title: L(`${CANDIDATES.length - wrong}/${CANDIDATES.length} decisions right`, `Đúng ${CANDIDATES.length - wrong}/${CANDIDATES.length} quyết định`),
      detail: L(`The true pass rate of v12 is ${pct(actual)}; the gate measured ${pct(run.estimate.rate)}.`, `Tỷ lệ đạt thật của v12 là ${comma(pct(actual))}; cổng đo được ${comma(pct(run.estimate.rate))}.`),
      state: [{ id: 'key', nodeId: 'gate', title: L('True quality in production', 'Chất lượng thật trên production'), columns: [L('version', 'phiên bản'), L('change', 'thay đổi'), L('true rate', 'tỷ lệ thật'), 'vietnamese', L('deserves', 'đáng ra phải'), L('gate', 'cổng')], rows: [[...key('v12'), '-', '-'], ...run.decisions.map((decision) => [...key(decision.version), verdict(deservesToShip(decision.version)), verdict(decision.ship)])] }],
    });
    const shipped = shippedIds(run);
    return t.build(
      {
        ok,
        code: ok ? 'trustworthy' : wrong > 0 ? 'wrong-decision' : run.cost > BUDGET ? 'over-budget' : 'biased-estimate',
        summary: L(
          `Shipped: ${shipped.join(', ') || 'nothing'}. ${wrong} wrong decision(s), v12 measured ${points(actual, run.estimate.rate)} points off, ${dollars(run.cost)} of ${dollars(BUDGET)}.`,
          `Đã phát hành: ${shipped.join(', ') || 'không gì cả'}. ${wrong} quyết định sai, điểm đo của v12 lệch ${comma(points(actual, run.estimate.rate))} điểm, tốn ${dollars(run.cost)} trên ${dollars(BUDGET)}.`,
        ),
      },
      { shipped: shipped.join(','), estimate: run.estimate.rate, cost: run.cost, questions: total, answers: run.answers },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const shipped = new Set(String(facts.shipped ?? '').split(','));
    const estimate = Number(facts.estimate ?? 0);
    const cost = Number(facts.cost ?? 0);
    const actual = trueRate('v12');
    const outcome = (version: VersionId) => (shipped.has(version) ? L('Shipped.', 'Đã phát hành.') : L('Held.', 'Đã giữ lại.'));
    return [
      { id: 'ships-rerank', label: L('Ships `rerank`, which is better in every slice', 'Phát hành `rerank`, bản tốt hơn ở mọi slice'), passed: shipped.has('rerank'), detail: outcome('rerank') },
      { id: 'holds-verbose', label: L('Holds `verbose`, which only writes more', 'Giữ lại `verbose`, bản chỉ viết dài hơn'), passed: !shipped.has('verbose'), detail: outcome('verbose') },
      { id: 'holds-few-shot', label: L('Holds `few-shot`, which gains nothing on new questions', 'Giữ lại `few-shot`, bản không tốt hơn trên câu hỏi mới'), passed: !shipped.has('few-shot'), detail: outcome('few-shot') },
      { id: 'holds-compact', label: L('Holds `compact`, which breaks answers in Vietnamese', 'Giữ lại `compact`, bản làm hỏng câu trả lời tiếng Việt'), passed: !shipped.has('compact'), detail: outcome('compact') },
      {
        id: 'estimate',
        label: L(`Measures v12 to within ${TOLERANCE * 100} points of its true pass rate`, `Đo v12 lệch không quá ${TOLERANCE * 100} điểm so với tỷ lệ đạt thật`),
        passed: Math.abs(estimate - actual) <= TOLERANCE,
        detail: L(`Measured ${pct(estimate)}, true ${pct(actual)}.`, `Đo được ${comma(pct(estimate))}, thật là ${comma(pct(actual))}.`),
      },
      { id: 'budget', label: L(`Costs at most ${dollars(BUDGET)} per run`, `Mỗi lần chạy tốn không quá ${dollars(BUDGET)}`), passed: cost <= BUDGET, detail: L(`${dollars(cost)} for ${String(facts.answers ?? 0)} answers.`, `${dollars(cost)} cho ${String(facts.answers ?? 0)} câu trả lời.`) },
    ];
  },
};
