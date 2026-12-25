import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { seededRandom } from '../llm-core/model';
import { say } from '../../text';
import { columns, comma, pct } from './format';
import { liveStage } from './live';
import { seedOf } from './model';
import { agreementOf, cohenKappa } from './stats';

/**
 * Challenge: the score of the judge rises release after release while fewer
 * customers get their problem solved. The judge rewards long, friendly
 * answers, every release was chosen by its score, and so the answers grew. A
 * fix has to choose the right version next time, not only undo the last one.
 */

interface Release {
  id: string;
  week: string;
  /** Share of problems really solved, and share of long answers. */
  solved: number;
  long: number;
}

const RELEASES: Release[] = [
  { id: 'r41', week: 'W36', solved: 0.84, long: 0.2 },
  { id: 'r42', week: 'W39', solved: 0.81, long: 0.45 },
  { id: 'r43', week: 'W42', solved: 0.78, long: 0.65 },
  { id: 'r44', week: 'W45', solved: 0.74, long: 0.85 },
];
/** The two candidates that wait for a decision. */
const NEXT: Release[] = [
  { id: 'r45-warm', week: 'next', solved: 0.71, long: 0.95 },
  { id: 'r45-brief', week: 'next', solved: 0.85, long: 0.25 },
];

type Judge = 'current' | 'large' | 'outcome';

/** Probability of a pass, by judge, length of the answer and whether the problem was solved. */
const PASS: Record<Judge, { long: [yes: number, no: number]; short: [yes: number, no: number] }> = {
  current: { long: [0.98, 0.88], short: [0.86, 0.3] },
  large: { long: [0.99, 0.82], short: [0.9, 0.22] },
  outcome: { long: [0.95, 0.14], short: [0.94, 0.1] },
};

interface Talk {
  solved: boolean;
  long: boolean;
  u: number;
}

function talks(release: Release, n: number): Talk[] {
  const index = [...RELEASES, ...NEXT].indexOf(release);
  return Array.from({ length: n }, (_, i) => {
    const random = seededRandom(seedOf(45, index, i));
    return { solved: random() < release.solved, long: random() < release.long, u: random() };
  });
}

const passes = (judge: Judge, talk: Talk) => talk.u < PASS[judge][talk.long ? 'long' : 'short'][talk.solved ? 0 : 1];
const rate = (hits: readonly boolean[]) => hits.filter(Boolean).length / hits.length;

interface Setup {
  judge: Judge;
  graded: number;
  /** The release that customers use while the next decision is made. */
  live: string;
}

const BROKEN: Setup = { judge: 'current', graded: 800, live: 'r44' };
type FixId = 'grade-more' | 'pin-judge' | 'large-judge' | 'rollback' | 'outcome-rubric';
const FIXES: Record<FixId, Setup> = {
  'grade-more': { ...BROKEN, graded: 8_000 },
  // The log shows one judge version for all weeks, so pinning it changes nothing.
  'pin-judge': BROKEN,
  'large-judge': { ...BROKEN, judge: 'large' },
  rollback: { ...BROKEN, live: 'r41' },
  'outcome-rubric': { ...BROKEN, judge: 'outcome' },
};

const PEOPLE = 200;

function measure(release: Release, setup: Setup) {
  const sample = talks(release, setup.graded);
  const labelled = sample.slice(0, PEOPLE);
  return { judge: rate(sample.map((talk) => passes(setup.judge, talk))), people: rate(labelled.map((talk) => talk.solved)), long: rate(sample.map((talk) => talk.long)) };
}

const kappaOf = (judge: Judge, sample: readonly Talk[]) => cohenKappa(agreementOf(sample.map((talk) => talk.solved), sample.map((talk) => passes(judge, talk))));

const both = (text: string) => ({ en: text, vi: comma(text) });

function decide(setup: Setup, id: string): Trace {
  const seen = RELEASES.map((release) => ({ release, ...measure(release, setup) }));
  const candidates = NEXT.map((release) => ({ release, ...measure(release, setup) }));
  const chosen = candidates.reduce((best, entry) => (entry.judge > best.judge ? entry : best));
  const falls = (seen[3]?.judge ?? 1) < (seen[0]?.judge ?? 0);
  const right = chosen.release.id === 'r45-brief';
  const ok = falls && right;
  const t = liveStage(id, L('Four releases and a decision', 'Bốn bản phát hành và một quyết định'), ['users', 'new', 'log', 'review', 'report']);
  for (const entry of seen) {
    t.phase(say('{w}: {r}', '{w}: {r}', { w: entry.release.week, r: entry.release.id }));
    t.hop('new', 'log', { title: say('{r} goes live', '{r} chạy thật', { r: entry.release.id }), detail: L('Each time the candidate with the best judge score was released.', 'Lần nào cũng phát hành ứng viên có điểm judge cao nhất.') });
    t.hop('log', 'review', { title: say('Judge: {j} pass', 'Judge: {j} đạt', { j: both(pct(entry.judge)) }), detail: say('{n} conversations of the week, chosen at random.', '{n} cuộc trò chuyện trong tuần, chọn ngẫu nhiên.', { n: setup.graded }) });
    t.hop('users', 'log', { status: entry.release.solved < 0.8 ? 'error' : 'delivered', title: say('Solved without a second contact: {p}', 'Giải quyết xong, không liên hệ lại: {p}', { p: both(pct(entry.release.solved)) }), detail: L('This number comes from the ticket system, three days later.', 'Con số này lấy từ hệ thống ticket, ba ngày sau.') });
  }
  t.phase(L('The next release', 'Bản phát hành tiếp theo'));
  t.hop('review', 'report', { status: right ? 'success' : 'error', title: say('The judge prefers {r}', 'Judge chọn {r}', { r: chosen.release.id }), detail: say('{a}: {x}. {b}: {y}. While they wait, customers use {l}.', '{a}: {x}. {b}: {y}. Trong lúc chờ, khách dùng {l}.', { a: NEXT[0]?.id ?? '', x: both(pct(candidates[0]?.judge ?? 0)), b: NEXT[1]?.id ?? '', y: both(pct(candidates[1]?.judge ?? 0)), l: setup.live }) });
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'aligned' : 'misled', summary: ok ? L('The score falls where customers were worse off, and the version that solves more is chosen.', 'Điểm số giảm ở nơi khách thiệt thòi hơn, và phiên bản giải quyết được nhiều hơn được chọn.') : say('The judge would release {r}, which solves {p} of the problems.', 'Judge sẽ phát hành {r}, bản chỉ giải quyết {p} số vấn đề.', { r: chosen.release.id, p: both(pct(chosen.release.solved, 0)) }) },
    { falls, chosen: chosen.release.id, first: seen[0]?.judge ?? 0, last: seen[3]?.judge ?? 0 },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

const weekly = () =>
  columns([['release', 'week', 'judge_pass', 'solved_3d', 'thumbs_up', 'tickets_reopened'], ...RELEASES.map((release) => {
    const up = release.solved * 0.02;
    return [release.id, release.week, pct(measure(release, BROKEN).judge), pct(release.solved), pct(up / (up + (1 - release.solved) * 0.06)), pct((1 - release.solved) * 0.6)];
  })]);

const versions = () => columns([['release', 'judge_model', 'judge_prompt', 'graded'], ...RELEASES.map((release) => [release.id, 'judge-m-2026-05-01', 'quality-v3', String(BROKEN.graded)])]);

function agreement(): string {
  const sample = talks(RELEASES[3] as Release, PEOPLE);
  const row = (name: string, part: readonly Talk[]) => {
    const kappa = kappaOf(BROKEN.judge, part);
    return [name, String(part.length), pct(rate(part.map((talk) => talk.solved))), pct(rate(part.map((talk) => passes(BROKEN.judge, talk)))), kappa.kappa.toFixed(2)];
  };
  return columns([['answers', 'n', 'people_pass', 'judge_pass', 'kappa'], row('up to 120 words', sample.filter((talk) => !talk.long)), row('over 120 words', sample.filter((talk) => talk.long)), row('all', sample)]);
}

const lengths = () => columns([['release', 'answers_over_120_words'], ...RELEASES.map((release) => [release.id, pct(measure(release, BROKEN).long)])]);

const rubric = () => ['# judge prompt quality-v3, last checked against people: before r41', 'You grade answers of a support assistant.', 'Pass an answer if it is helpful, complete, polite and well written.', 'Fail it otherwise. Return {"reason": "...", "pass": true|false}.'].join('\n');

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const trace = decide(FIXES[id], 'x');
  const facts = trace.facts ?? {};
  const last = talks(RELEASES[3] as Release, PEOPLE);
  const vars = { c: String(facts.chosen), a: both(pct(Number(facts.first))), b: both(pct(Number(facts.last))), k: both(kappaOf(FIXES[id].judge, last).kappa.toFixed(2)) };
  switch (id) {
    case 'grade-more':
      return say('Ten times as many verdicts, and the same direction: {a} for r41, {b} for r44. A larger sample removes chance. It cannot remove a preference, it only measures it more precisely.', 'Gấp mười lần số lượt chấm, và vẫn cùng một hướng: {a} cho r41, {b} cho r44. Mẫu lớn hơn loại bỏ được ngẫu nhiên. Nó không loại bỏ được một thiên lệch, chỉ đo thiên lệch đó chính xác hơn.', vars);
    case 'pin-judge':
      return say('The versions are listed in the log: one model and one prompt for all four releases. The judge did not change. The answers changed, in the direction the judge likes. Pinning is a good rule against another problem.', 'Các phiên bản có ghi trong log: một mô hình và một prompt cho cả bốn bản. Judge không hề thay đổi. Câu trả lời đã thay đổi, theo hướng judge thích. Ghim phiên bản là quy tắc tốt, nhưng cho một vấn đề khác.', vars);
    case 'large-judge':
      return say('A stronger model follows the same instruction more faithfully, and the instruction asks for helpful, complete and polite. Its kappa on r44 is {k}, and it still prefers `{c}`.', 'Mô hình mạnh hơn làm theo đúng chỉ dẫn đó trung thành hơn, mà chỉ dẫn thì đòi hữu ích, đầy đủ và lịch sự. Kappa của nó trên r44 là {k}, và nó vẫn chọn `{c}`.', vars);
    case 'rollback':
      return say('Customers are better off today, so this is the right first step. But the same judge decides about the next release and picks `{c}`. In a few weeks you are back where you started.', 'Hôm nay khách được lợi hơn, nên đây là bước đầu đúng đắn. Nhưng vẫn judge đó quyết định bản phát hành tiếp theo và chọn `{c}`. Vài tuần nữa bạn lại quay về chỗ cũ.', vars);
    case 'outcome-rubric':
      return say('The new rubric asks one thing: do the steps in the answer solve the stated problem? Against {n} conversations labelled by people it reaches a kappa of {k} on r44. The score now falls from {a} to {b} across the four releases, as the solved problems do, and the brief candidate wins.', 'Rubric mới chỉ hỏi một điều: các bước trong câu trả lời có giải quyết được vấn đề đã nêu không? So với {n} cuộc trò chuyện do con người gán nhãn, nó đạt kappa {k} trên r44. Điểm số giờ giảm từ {a} xuống {b} qua bốn bản, đúng như số vấn đề được giải quyết, và ứng viên ngắn gọn thắng.', { ...vars, n: PEOPLE });
  }
}

export const flatteringJudgeChallenge: ChallengeDefinition = {
  brief: L(
    'A support assistant is released every three weeks. Each time the team takes the candidate with the best score from a model judge. The chart in the monthly report rises without a break. The head of support sees something else: more and more customers write a second time about the same problem. Two candidates for `r45` are waiting, and the judge already has a favourite.',
    'Một trợ lý hỗ trợ được phát hành ba tuần một lần. Lần nào nhóm cũng chọn ứng viên có điểm cao nhất từ một judge. Biểu đồ trong báo cáo tháng đi lên không ngừng. Trưởng bộ phận hỗ trợ lại thấy chuyện khác: ngày càng nhiều khách viết lại lần thứ hai về cùng một vấn đề. Hai ứng viên cho `r45` đang chờ, và judge đã có sẵn một cái ưa thích.',
  ),
  objective: L('The judge’s score follows the share of solved problems over the past releases, and the better candidate is chosen for r45.', 'Điểm của judge đi theo tỷ lệ vấn đề được giải quyết qua các bản đã phát hành, và ứng viên tốt hơn được chọn cho r45.'),
  symptom: () => decide(BROKEN, 'ai-flattering-judge'),
  diagnostics: [
    { id: 'weekly', label: L('Show all signals per release', 'Xem mọi tín hiệu theo từng bản'), command: 'evalctl report --by release', run: weekly },
    { id: 'versions', label: L('Show which judge graded what', 'Xem judge nào đã chấm bản nào'), command: 'evalctl judge history', run: versions },
    { id: 'lengths', label: L('Compare the length of the answers', 'So sánh độ dài câu trả lời'), command: 'evalctl stats --field answer_words', run: lengths },
    { id: 'agreement', label: say('Compare the judge with {n} human labels from r44', 'So judge với {n} nhãn do người gán từ r44', { n: PEOPLE }), command: 'evalctl judge agreement --release r44 --by length', run: agreement },
    { id: 'rubric', label: L('Read the judge prompt', 'Đọc prompt của judge'), command: 'cat judge/quality-v3.md', run: rubric },
  ],
  fixes: [
    { id: 'grade-more', label: L('Let the judge grade ten times as many conversations', 'Cho judge chấm nhiều gấp mười lần số cuộc trò chuyện') },
    { id: 'outcome-rubric', label: L('Ask the judge whether the problem was solved, and check it against human labels before each use', 'Hỏi judge vấn đề có được giải quyết không, và đối chiếu với nhãn của con người trước mỗi lần dùng') },
    { id: 'pin-judge', label: L('Pin the version of the judge model', 'Ghim phiên bản mô hình judge') },
    { id: 'large-judge', label: L('Use a larger model with the same judge prompt', 'Dùng mô hình lớn hơn với cùng prompt judge') },
    { id: 'rollback', label: L('Go back to r41', 'Quay lại r41') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = decide(known ? FIXES[known] : BROKEN, `ai-flattering-judge-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Two lines move apart. Before you ask which one is right, ask what each of them measures, and who could tell.', 'Hai đường đang tách xa nhau. Trước khi hỏi đường nào đúng, hãy hỏi mỗi đường đo cái gì, và ai có thể biết được.'),
    L('Something about the answers changed steadily from r41 to r44. Look at how the judge treats exactly that, for solved and unsolved problems.', 'Có thứ gì đó ở câu trả lời thay đổi đều đặn từ r41 tới r44. Hãy xem judge đối xử với đúng thứ đó ra sao, ở vấn đề đã và chưa được giải quyết.'),
    L('A sentence in the judge prompt decides what “good” means. Would an answer that is polite, complete and wrong pass it?', 'Một câu trong prompt của judge quyết định thế nào là “tốt”. Một câu trả lời lịch sự, đầy đủ và sai có vượt qua được không?'),
  ],
  solution: say(
    'Nobody changed the judge. The team chose the candidate with the best score four times in a row, and the score rewarded long, friendly answers. Choosing by a metric moves the system towards whatever the metric likes, and what it liked was not what customers needed. The kappa on long answers shows it: there the judge passes nearly everything, solved or not. The way out has three parts. Ask the judge about the outcome, one checkable question at a time. Compare it with fresh human labels before every decision, separately for groups such as long and short answers, and do not use it below an agreed kappa. And always show it next to a signal it cannot influence, such as customers who come back. If the two disagree, people read conversations before anybody releases.',
    'Không ai thay đổi judge. Bốn lần liên tiếp nhóm chọn ứng viên có điểm cao nhất, và điểm số thì thưởng cho câu trả lời dài, thân thiện. Chọn theo một metric sẽ đẩy hệ thống về phía bất cứ thứ gì metric đó thích, và thứ nó thích không phải thứ khách cần. Kappa trên các câu trả lời dài cho thấy điều đó: ở đó judge cho qua gần như tất cả, dù đã giải quyết hay chưa. Lối ra gồm ba phần. Hỏi judge về kết quả, mỗi lần một câu hỏi kiểm chứng được. Đối chiếu nó với nhãn mới của con người trước mỗi quyết định, tách riêng theo nhóm như câu trả lời dài và ngắn, và không dùng nó khi kappa dưới mức đã thống nhất. Và luôn đặt nó cạnh một tín hiệu mà nó không tác động được, như số khách quay lại. Nếu hai bên bất đồng, con người phải đọc hội thoại trước khi ai đó phát hành.',
  ),
};
