import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { columns, comma, pct, pText, pValue, range } from './format';
import { SHARE, SLICES } from './model';
import { chanceOfA, PRODUCTION, productionWeek, RELEASES, REVIEWED, runPairwise, suite, type GateResult, type GateSetup, type Release } from './pairwise';

/**
 * Challenge: a release gate that has approved seven releases in a row while
 * production got worse. The model judge prefers the answer it reads first,
 * and the candidate is always first. Most pairs are equally good, so that
 * preference decides them, and any candidate wins. The gate, every diagnostic
 * and every fix run the same simulated judge.
 */

const BAR = 0.8;
const FIXES: Record<string, GateSetup> = {
  'more-pairs': { ...PRODUCTION, pairs: 2000 },
  'majority-vote': { ...PRODUCTION, votes: 5 },
  'impartial-prompt': { ...PRODUCTION, impartial: true },
  'raise-bar': { ...PRODUCTION, minWinRate: BAR },
  'both-orders': { ...PRODUCTION, order: 'both-orders' },
};

/** Each release was compared with the one before it. */
const HISTORY: [Release, Release][] = [
  ['v25', 'v24'],
  ['v26', 'v25'],
  ['v27', 'v26'],
  ['v28', 'v27'],
  ['v29', 'v28'],
  ['v30', 'v29'],
  ['v31', 'v30'],
];

export interface Replay {
  /** Worse than v30: the gate must stop it. */
  worse: GateResult;
  /** Better than v30: the gate must let it through. */
  better: GateResult;
  solved: boolean;
}

export function replay(setup: GateSetup): Replay {
  const worse = runPairwise(setup, 'v31', 'v30');
  const better = runPairwise(setup, 'v32', 'v30');
  return { worse, better, solved: !worse.pass && better.pass };
}

// --- Trace -------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'suite', kind: 'storage', label: L('Eval suite', 'Bộ eval'), caption: 'support-pairwise', position: { x: 0, y: 140 } },
  { id: 'assistant', kind: 'service', label: L('Assistant, two versions', 'Trợ lý, hai phiên bản'), caption: L('candidate · baseline', 'ứng viên · baseline'), position: { x: 240, y: 140 } },
  { id: 'judge', kind: 'model', label: L('Toy judge (rule-based)', 'Judge đồ chơi (dựa trên luật)'), caption: L('toy-judge-v1 · A or B', 'toy-judge-v1 · A hoặc B'), position: { x: 480, y: 140 } },
  { id: 'gate', kind: 'firewall', label: L('Release gate (CI)', 'Cổng phát hành (CI)'), caption: 'evals/gate.yaml', position: { x: 720, y: 140 } },
  { id: 'production', kind: 'server', label: same('Production'), caption: L('reviewed weekly', 'đánh giá hằng tuần'), position: { x: 960, y: 140 } },
];
const LINKS: TraceLink[] = [
  { id: 'suite-assistant', a: 'suite', b: 'assistant', label: L('questions', 'câu hỏi'), logical: true },
  { id: 'assistant-judge', a: 'assistant', b: 'judge', label: L('answer pairs', 'cặp câu trả lời'), logical: true },
  { id: 'judge-gate', a: 'judge', b: 'gate', label: 'A / B', logical: true },
  { id: 'gate-production', a: 'gate', b: 'production', label: L('deploy', 'triển khai') },
];

function resultPanel(result: GateResult): StatePanel {
  return {
    id: `result-${result.candidate}`,
    nodeId: 'gate',
    title: L(`${result.candidate} against ${result.baseline}`, `${result.candidate} so với ${result.baseline}`),
    rows: [
      { label: L('wins', 'thắng'), value: String(result.wins) },
      { label: L('losses', 'thua'), value: String(result.losses) },
      { label: L('ties', 'hoà'), value: String(result.ties) },
      { label: L('win rate', 'tỷ lệ thắng'), value: `${pct(result.winRate.rate)} (${range(result.winRate)})` },
      { label: L('sign test vs 50%', 'sign test so với 50%'), value: pText(result.p) },
      { label: L('gate', 'cổng'), value: result.pass ? 'PASS' : 'FAIL', changed: true },
    ],
  };
}

function releaseSteps(t: TraceBuilder, result: GateResult) {
  const { setup, candidate, baseline } = result;
  const calls = setup.pairs * setup.votes * (setup.order === 'both-orders' ? 2 : 1);
  const deserves = RELEASES[candidate] > RELEASES[baseline];
  const right = result.pass === deserves;
  t.phase(L(`${candidate} against ${baseline}`, `${candidate} so với ${baseline}`));
  t.hop('suite', 'assistant', { duration: 10, title: L(`${setup.pairs} questions`, `${setup.pairs} câu hỏi`), detail: L(`${candidate} and ${baseline} answer the same questions.`, `${candidate} và ${baseline} trả lời cùng các câu hỏi.`) });
  t.hop('assistant', 'judge', { duration: 900, title: L(`${calls} judge calls`, `${calls} lần gọi judge`), detail: L('Each call shows the judge a question and two answers, and asks for the letter of the better one.', 'Mỗi lần gọi cho judge xem một câu hỏi và hai câu trả lời, rồi yêu cầu chọn chữ cái của câu tốt hơn.') });
  t.hop('judge', 'gate', { duration: 5, title: L(`${candidate} wins ${pct(result.winRate.rate)}`, `${candidate} thắng ${comma(pct(result.winRate.rate))}`), detail: L(`${result.wins} wins, ${result.losses} losses, ${result.ties} ties; ${pText(result.p)} against a fair 50%.`, `${result.wins} thắng, ${result.losses} thua, ${result.ties} hoà; ${comma(pText(result.p))} so với mức công bằng 50%.`), state: [resultPanel(result)] });
  if (!result.pass) {
    t.local('gate', { status: right ? 'success' : 'error', title: L(`${candidate} is held`, `${candidate} bị giữ lại`), detail: right ? L('People agree: it is worse than what is already in production.', 'Con người cũng thấy vậy: nó kém hơn bản đang chạy trên production.') : L('But people who compared the answers blind say that this release is better.', 'Nhưng những người chấm mù các câu trả lời nói rằng bản này tốt hơn.') });
    return;
  }
  t.hop('gate', 'production', { duration: 20, status: right ? 'success' : 'error', title: L(`${candidate} ships`, `${candidate} được phát hành`), detail: L('The gate reported PASS, so the pipeline deployed it.', 'Cổng báo PASS, nên pipeline đã triển khai nó.') });
  const before = productionWeek(baseline);
  const after = productionWeek(candidate);
  t.local('production', { status: right ? 'success' : 'error', title: L(`Weekly review: ${pct(before.review.rate)} → ${pct(after.review.rate)}`, `Đánh giá hằng tuần: ${comma(pct(before.review.rate))} → ${comma(pct(after.review.rate))}`), detail: L(`People graded ${REVIEWED} random conversations each week: ${before.passed} good ones with ${baseline}, ${after.passed} with ${candidate}.`, `Mỗi tuần con người chấm ${REVIEWED} cuộc hội thoại ngẫu nhiên: ${before.passed} cuộc đạt với ${baseline}, ${after.passed} cuộc với ${candidate}.`) });
}

export function symptomTrace(): Trace {
  const result = runPairwise(PRODUCTION, 'v31', 'v30');
  const t = traceBuilder({ id: 'ai-eval-always-green', title: L('The release of v31', 'Lần phát hành v31'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  releaseSteps(t, result);
  const ok = !result.pass;
  return t.build(
    { ok, code: ok ? 'held' : 'regression-shipped', summary: L(`v31 won ${pct(result.winRate.rate)} of the comparisons and shipped, and production got worse.`, `v31 thắng ${comma(pct(result.winRate.rate))} số lần so sánh và được phát hành, rồi production kém đi.`) },
    { winRate: result.winRate.rate, pass: result.pass },
  );
}

export function replayTrace(setup: GateSetup, id: string): Trace {
  const { worse, better, solved } = replay(setup);
  const t = traceBuilder({ id, title: L('Replay two releases through the changed gate', 'Cho hai bản phát hành chạy lại qua cổng đã sửa'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  releaseSteps(t, worse);
  releaseSteps(t, better);
  const word = (result: GateResult) => (result.pass ? L('shipped', 'được phát hành') : L('held', 'bị giữ lại'));
  return t.build(
    {
      ok: solved,
      code: solved ? 'gate-works' : worse.pass ? 'regression-shipped' : 'improvement-blocked',
      summary: L(
        `v31, which is worse, is ${word(worse).en} (${pct(worse.winRate.rate)}). v32, which is better, is ${word(better).en} (${pct(better.winRate.rate)}).`,
        `v31, bản kém hơn, ${word(worse).vi} (${comma(pct(worse.winRate.rate))}). v32, bản tốt hơn, ${word(better).vi} (${comma(pct(better.winRate.rate))}).`,
      ),
    },
    { worse: worse.winRate.rate, worseShipped: worse.pass, better: better.winRate.rate, betterShipped: better.pass },
  );
}

// --- Diagnostics -------------------------------------------------------------------------------

export const historyTable = (): string =>
  columns([
    ['release', 'baseline', 'pairs', 'win rate', '95% interval', 'p', 'gate'],
    ...HISTORY.map(([candidate, baseline]) => {
      const result = runPairwise(PRODUCTION, candidate, baseline);
      return [candidate, baseline, String(result.pairs.length), pct(result.winRate.rate), range(result.winRate), pValue(result.p), result.pass ? 'PASS' : 'FAIL'];
    }),
  ]);

export const gateYaml = (setup: GateSetup): string =>
  [
    'suite: support-pairwise',
    `examples: ${setup.pairs}`,
    'baseline: production',
    'judge:',
    '  model: toy-judge-v1',
    `  votes: ${setup.votes}`,
    '  prompt: |',
    '    Compare two answers to a customer question.',
    '    Reply with one letter: A if answer A is better, B if answer B is better.',
    '',
    '    Question: {{ question }}',
    '    Answer A: {{ candidate.answer }}',
    '    Answer B: {{ baseline.answer }}',
    'count_as_win: "A"',
    'pass_when:',
    `  win_rate: "> ${setup.minWinRate.toFixed(2)}"`,
    '  p_value: "< 0.05"',
  ].join('\n');

export const reviewTable = (): string =>
  columns([
    ['release', 'reviewed', 'passed', 'pass rate', '95% interval', 'ratings', 'thumbs up'],
    ...(['v24', ...HISTORY.map(([candidate]) => candidate)] as Release[]).map((release) => {
      const week = productionWeek(release);
      return [release, String(REVIEWED), String(week.passed), pct(week.review.rate), range(week.review), String(week.ratings), pct(week.thumbsUp / week.ratings, 0)];
    }),
  ]);

export function suiteReport(): string {
  const examples = suite(PRODUCTION.pairs);
  return [
    `support-pairwise: ${examples.length} questions, random sample of production logs`,
    'used while writing prompts: 0    duplicates: 0',
    '',
    columns([
      ['slice', 'questions', 'share', 'production'],
      ...SLICES.map((slice) => {
        const count = examples.filter((example) => example.slice === slice).length;
        return [slice, String(count), pct(count / examples.length), pct(SHARE[slice])];
      }),
    ]),
  ].join('\n');
}

const compareReport = (result: GateResult): string =>
  [
    `candidate ${result.candidate}   baseline ${result.baseline}   pairs ${result.pairs.length}`,
    `wins ${result.wins}   losses ${result.losses}   win rate ${pct(result.winRate.rate)}   95% interval ${range(result.winRate)}`,
    `sign test against 50%: ${pText(result.p)}`,
    `gate: ${result.pass ? 'PASS' : 'FAIL'}`,
  ].join('\n');

export function judgeAudit(): string {
  const result = runPairwise(PRODUCTION, 'v31', 'v30');
  const row = (reference: GateResult['pairs'][number]['reference'], label: string) => {
    const pairs = result.pairs.filter((pair) => pair.reference === reference);
    const a = pairs.filter((pair) => pair.verdict === 'win').length;
    return [label, String(pairs.length), String(a), String(pairs.length - a), pct(a / pairs.length, 0)];
  };
  return [`labels: blind, by people   A = ${result.candidate}, B = ${result.baseline}`, '', columns([['people say', 'pairs', 'judge: A', 'judge: B', 'share A'], row('candidate', 'A is better'), row('baseline', 'B is better'), row('same', 'equally good')])].join('\n');
}

// --- Feedback ----------------------------------------------------------------------------------

const current = replay(PRODUCTION);
const after = Object.fromEntries(Object.entries(FIXES).map(([id, setup]) => [id, replay(setup)])) as Record<string, Replay>;
/** v30 against itself: what a gate says when there is nothing to find. */
const self = (id?: string) => runPairwise((id ? FIXES[id] : undefined) ?? PRODUCTION, 'v30', 'v30');
const rate = (result: GateResult | undefined) => pct(result?.winRate.rate ?? 0);
const tieShare = current.worse.pairs.filter((pair) => pair.reference === 'same').length / current.worse.pairs.length;

const attemptFeedback: Record<string, LocalizedText> = {
  'more-pairs': L(
    `v31 still ships, now with ${rate(after['more-pairs']?.worse)} of ${FIXES['more-pairs']?.pairs} pairs and a far smaller p-value. More data shrinks random error, and this error is not random: v30 against itself now wins ${rate(self('more-pairs'))}. The interval closes in on the wrong number.`,
    `v31 vẫn được phát hành, giờ thắng ${comma(rate(after['more-pairs']?.worse))} trên ${FIXES['more-pairs']?.pairs} cặp với giá trị p nhỏ hơn rất nhiều. Thêm dữ liệu làm giảm sai số ngẫu nhiên, mà sai số này không ngẫu nhiên: v30 so với chính nó giờ thắng ${comma(rate(self('more-pairs')))}. Khoảng tin cậy khép lại quanh một con số sai.`,
  ),
  'majority-vote': L(
    `Worse than before: v31 now wins ${rate(after['majority-vote']?.worse)}, and v30 beats itself in ${rate(self('majority-vote'))} of the pairs. Asking the same question five times removes the judge’s hesitation and keeps its preference. A temperature of 0 would do the same: a repeatable verdict is not a correct one.`,
    `Tệ hơn trước: v31 giờ thắng ${comma(rate(after['majority-vote']?.worse))}, và v30 thắng chính nó ở ${comma(rate(self('majority-vote')))} số cặp. Hỏi đi hỏi lại năm lần cùng một câu chỉ loại bỏ sự do dự của judge mà giữ nguyên sở thích của nó. Đặt temperature bằng 0 cũng cho kết quả tương tự: phán quyết lặp lại được chưa chắc là phán quyết đúng.`,
  ),
  'impartial-prompt': L(
    `It helps a little: v30 against itself falls from ${rate(self())} to ${rate(self('impartial-prompt'))}. That is still far from 50%, and v31 still ships with ${rate(after['impartial-prompt']?.worse)}. An instruction can soften a bias, but you would have to measure it again for every judge model. Design the comparison so that the bias cancels out.`,
    `Có đỡ hơn một chút: v30 so với chính nó giảm từ ${comma(rate(self()))} xuống ${comma(rate(self('impartial-prompt')))}. Vẫn còn cách xa 50%, và v31 vẫn được phát hành với ${comma(rate(after['impartial-prompt']?.worse))}. Một câu chỉ dẫn có thể làm thiên lệch nhẹ đi, nhưng bạn sẽ phải đo lại với từng mô hình judge. Hãy thiết kế phép so sánh sao cho thiên lệch tự triệt tiêu.`,
  ),
  'raise-bar': L(
    `v31 is held, and so is v32 (${rate(after['raise-bar']?.better)}), which people say is better. The gate went from approving everything to approving nothing. A bar between ${rate(after['raise-bar']?.worse)} and ${rate(after['raise-bar']?.better)} would happen to separate these two, but you only know that because you have the answer. It would move with the judge model, the prompt and the number of equal pairs.`,
    `v31 bị giữ lại, nhưng v32 (${comma(rate(after['raise-bar']?.better))}), bản mà con người nói là tốt hơn, cũng vậy. Cổng chuyển từ duyệt mọi thứ sang không duyệt gì cả. Một ngưỡng nằm giữa ${comma(rate(after['raise-bar']?.worse))} và ${comma(rate(after['raise-bar']?.better))} sẽ tình cờ tách được hai bản này, nhưng bạn chỉ biết điều đó vì đã có đáp án. Ngưỡng ấy sẽ xê dịch theo mô hình judge, theo prompt và theo số cặp ngang nhau.`,
  ),
  'both-orders': L(
    `v31 wins only ${rate(after['both-orders']?.worse)} of the decided pairs and is held; v32 wins ${rate(after['both-orders']?.better)} and ships. When only the preference for the first answer decides a pair, the two orders usually contradict each other and the pair counts as a tie; what is left over helps both sides equally. v30 against itself is now at ${rate(self('both-orders'))} (${pText(self('both-orders').p)}), as it should be. The price is two judge calls per pair.`,
    `v31 chỉ thắng ${comma(rate(after['both-orders']?.worse))} số cặp phân định được nên bị giữ lại; v32 thắng ${comma(rate(after['both-orders']?.better))} và được phát hành. Khi một cặp chỉ được quyết định bởi sở thích dành cho câu đứng trước, hai thứ tự thường mâu thuẫn nhau và cặp đó được tính là hoà; phần còn sót lại thì có lợi như nhau cho cả hai bên. v30 so với chính nó giờ ở mức ${comma(rate(self('both-orders')))} (${comma(pText(self('both-orders').p))}), đúng như phải thế. Cái giá là hai lần gọi judge cho mỗi cặp.`,
  ),
};

export const alwaysGreenChallenge: ChallengeDefinition = {
  brief: L(
    `Before a release of the Nimbus support assistant ships, a gate in CI compares it with the version in production: a model judge reads ${PRODUCTION.pairs} questions with both answers and picks the better one each time. The last ${HISTORY.length} releases all passed. Over the same weeks, the share of good answers in production fell, and v31 was so bad that it was rolled back to v30. Now v32 is ready. Reviewers who compared the answers blind say it is better than v30, but nobody believes the gate any more. The assistant and the judge are simulated: for each pair, the judge draws “A” or “B” from two logits.`,
    `Trước khi một bản phát hành của trợ lý hỗ trợ Nimbus được triển khai, một cổng trong CI so sánh nó với bản đang chạy trên production: một mô hình judge đọc ${PRODUCTION.pairs} câu hỏi kèm cả hai câu trả lời và mỗi lần chọn câu tốt hơn. ${HISTORY.length} bản gần nhất đều qua cổng. Trong cùng những tuần đó, tỷ lệ câu trả lời tốt trên production lại giảm, và v31 tệ tới mức phải rollback về v30. Giờ v32 đã sẵn sàng. Những người chấm mù các câu trả lời nói nó tốt hơn v30, nhưng không ai còn tin cái cổng nữa. Trợ lý và judge đều được mô phỏng: với mỗi cặp, judge chọn “A” hoặc “B” dựa trên hai logit.`,
  ),
  objective: L('The gate stops v31, which is worse than v30, and lets v32, which is better, through.', 'Cổng chặn được v31, bản kém hơn v30, và cho v32, bản tốt hơn, đi qua.'),
  symptom: symptomTrace,
  diagnostics: [
    { id: 'history', label: L('List the last gate runs', 'Liệt kê các lần chạy cổng gần nhất'), command: `evals history --suite support-pairwise --last ${HISTORY.length}`, run: historyTable },
    { id: 'review', label: L('Show what people see in production', 'Xem con người thấy gì trên production'), command: 'evals production --weekly --by release', run: reviewTable },
    { id: 'suite', label: L('Describe the eval suite', 'Mô tả bộ eval'), command: 'evals dataset describe support-pairwise', run: suiteReport },
    { id: 'config', label: L('Read the gate’s configuration', 'Đọc cấu hình của cổng'), command: 'cat evals/gate.yaml', run: () => gateYaml(PRODUCTION) },
    { id: 'audit', label: L('Compare the judge with people', 'So sánh judge với con người'), command: 'evals audit-judge --candidate v31 --baseline v30 --labels people.jsonl', run: judgeAudit },
    { id: 'self', label: L('Compare v30 with itself', 'So sánh v30 với chính nó'), command: 'evals compare --candidate v30 --baseline v30', run: () => compareReport(self()) },
  ],
  fixes: [
    { id: 'more-pairs', label: L(`Grow the suite from ${PRODUCTION.pairs} to ${FIXES['more-pairs']?.pairs} questions`, `Tăng bộ eval từ ${PRODUCTION.pairs} lên ${FIXES['more-pairs']?.pairs} câu hỏi`) },
    { id: 'majority-vote', label: L('Ask the judge five times per pair and take the majority', 'Hỏi judge năm lần cho mỗi cặp rồi lấy theo đa số') },
    { id: 'impartial-prompt', label: L('Add “Do not let the order of the answers influence you” to the judge prompt', 'Thêm câu “Đừng để thứ tự các câu trả lời ảnh hưởng tới bạn” vào prompt của judge') },
    { id: 'raise-bar', label: L(`Raise the required win rate from ${pct(PRODUCTION.minWinRate, 0)} to ${pct(BAR, 0)}`, `Nâng tỷ lệ thắng bắt buộc từ ${pct(PRODUCTION.minWinRate, 0)} lên ${pct(BAR, 0)}`) },
    { id: 'both-orders', label: L('Judge every pair in both orders, and count a win only when the two verdicts agree', 'Chấm mỗi cặp theo cả hai thứ tự, và chỉ tính là thắng khi hai phán quyết khớp nhau') },
  ],
  attempt(fixId) {
    const trace = replayTrace(FIXES[fixId] ?? PRODUCTION, `ai-eval-always-green-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: attemptFeedback[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Seven releases, and their win rates are all alike, whether production got better or worse afterwards. What does the gate measure, if not the release?', 'Bảy bản phát hành, và tỷ lệ thắng của chúng đều na ná nhau, bất kể sau đó production tốt lên hay kém đi. Nếu không phải đo bản phát hành, thì cái cổng đang đo gì?'),
    L('What win rate should a version get against itself, and what does it get?', 'Một phiên bản so với chính nó thì nên có tỷ lệ thắng bao nhiêu, và thực tế nó được bao nhiêu?'),
    L('In the audit, look at the pairs that people call equally good. Then find in the prompt template which answer is always called A.', 'Trong bảng đối chiếu, hãy nhìn vào những cặp mà con người cho là tốt ngang nhau. Rồi tìm trong template của prompt xem câu trả lời nào luôn được gọi là A.'),
  ],
  solution: L(
    `The judge can tell a right answer from a wrong one, but in ${pct(tieShare, 0)} of the pairs both answers were equally good, the prompt allowed no tie, and then it picked answer A in ${pct(chanceOfA(true, true, false), 0)} of cases. The template always put the candidate in A, so every candidate started far above 50%, and v30 even “beat” itself with ${rate(self())}. This is **position bias**, and it has been measured in real judges: in the MT-Bench study (Zheng et al., 2023), GPT-4 gave the same verdict after a swap in only 65% of the test cases, and weaker judges in fewer. More questions, more votes and stricter bars all work on the size of the number, not on where it comes from. Judging both orders and treating disagreement as a tie cancels the bias by design. Putting the candidate first or second at random also makes it average out, at half the cost but with more noise. Three habits would have caught this months earlier: run every new gate on a version **against itself**, audit the judge against labels from people, and compare the gate’s verdicts with a random sample of production. The last one also shows a second trap: each release was compared only with the one before, so small losses added up unnoticed. Keep a fixed reference version in the comparison as well.`,
    `Judge phân biệt được câu đúng với câu sai, nhưng ở ${pct(tieShare, 0)} số cặp thì hai câu trả lời tốt ngang nhau, prompt không cho phép hoà, và khi đó nó chọn câu A trong ${pct(chanceOfA(true, true, false), 0)} trường hợp. Template luôn đặt ứng viên vào vị trí A, nên ứng viên nào cũng xuất phát cao hơn hẳn 50%, và v30 thậm chí “thắng” chính nó với ${comma(rate(self()))}. Đây là **thiên lệch vị trí** (position bias), và nó đã được đo trên các judge thật: trong nghiên cứu MT-Bench (Zheng và cộng sự, 2023), GPT-4 chỉ giữ nguyên phán quyết sau khi đổi chỗ ở 65% số ca thử, còn các judge yếu hơn thì ít hơn nữa. Thêm câu hỏi, thêm lượt bỏ phiếu hay nâng ngưỡng đều chỉ tác động lên độ lớn của con số, không phải lên nguồn gốc của nó. Chấm theo cả hai thứ tự và coi bất đồng là hoà sẽ triệt tiêu thiên lệch ngay từ thiết kế. Xếp ứng viên đứng trước hay sau một cách ngẫu nhiên cũng khiến thiên lệch trung hoà, với một nửa chi phí nhưng nhiều nhiễu hơn. Có ba thói quen đáng lẽ đã phát hiện ra chuyện này sớm hơn nhiều tháng: cho mọi cổng mới so một phiên bản **với chính nó**, đối chiếu judge với nhãn của con người, và so phán quyết của cổng với một mẫu ngẫu nhiên trên production. Thói quen cuối còn cho thấy một cái bẫy thứ hai: mỗi bản chỉ được so với bản liền trước, nên những mức giảm nhỏ cộng dồn mà không ai để ý. Hãy giữ thêm một phiên bản tham chiếu cố định trong phép so sánh.`,
  ),
};
