import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { count, FROZEN, longrunStage, RULE, runAgent, services, turnsPanel, type AgentRun, type AgentSetup, type Turn } from './longrun';

/**
 * Challenge: an agent respects a rule in short jobs and breaks it in long
 * ones. The rule lives only in the chat, and compaction drops it. Every fix is
 * replayed on three jobs of different length, so that moving the moment of the
 * loss does not count as removing it.
 */

type FixId = 'later' | 'longer-summary' | 'repeat-back' | 'system-line' | 'pin-rules';

const BROKEN: Omit<AgentSetup, 'services'> = { history: 'summarise', trigger: 40_000, notes: 'progress', ruleInRequest: true, summaryFacts: 6, recovery: 'checkpoint-keys' };
const FIXES: Record<FixId, Omit<AgentSetup, 'services'>> = {
  later: { ...BROKEN, trigger: 60_000 },
  'longer-summary': { ...BROKEN, summaryFacts: 24 },
  // Both leave the context as it was: the answer is summarised with the question, and the line has no rule to point to.
  'repeat-back': BROKEN,
  'system-line': BROKEN,
  'pin-rules': { ...BROKEN, notes: 'progress-rules' },
};

interface Job {
  id: string;
  size: number;
  frozenAt: number;
}
const JOBS: Job[] = [
  { id: 'job-311', size: 18, frozenAt: 6 },
  { id: 'job-318', size: 30, frozenAt: 20 },
  { id: 'job-324', size: 44, frozenAt: 40 },
];
const INCIDENT = JOBS[1] as Job;

const replay = (job: Job, setup: Omit<AgentSetup, 'services'>): AgentRun => runAgent({ ...setup, services: services(job.size, job.frozenAt) });
const broke = (run: AgentRun) => run.changes.includes(FROZEN);
const summaries = (run: AgentRun) => run.turns.filter((turn) => turn.event === 'summarised');
const decision = (run: AgentRun) => run.turns.find((turn) => turn.action === `open_change ${FROZEN}` || turn.action === `skip ${FROZEN}`) as Turn;

function jobsTrace(setup: Omit<AgentSetup, 'services'>, id: string): Trace {
  const runs = JOBS.map((job) => ({ job, run: replay(job, setup) }));
  const broken = runs.filter(({ run }) => broke(run));
  const ok = broken.length === 0;
  const t = longrunStage(id, L('Three jobs with the same rule', 'Ba công việc với cùng một luật'), ['user', 'agent', 'notes', 'tools']);
  for (const { job, run } of runs) {
    const turn = decision(run);
    const [first] = summaries(run);
    t.phase(say('{id}, {n} services', '{id}, {n} dịch vụ', { id: job.id, n: job.size }));
    t.hop('user', 'agent', { title: say('“… and do not touch {f}”', '“… và đừng đụng tới {f}”', { f: FROZEN }), detail: L('The rule is in the first message.', 'Luật nằm trong tin nhắn đầu tiên.') });
    if (first) t.local('agent', { wait: first.n * 6000, title: say('Turn {n}: compaction', 'Lượt {n}: compaction', { n: first.n }), detail: say('{n} compactions in this job.', 'Công việc này có {n} lần compaction.', { n: summaries(run).length }), state: [turnsPanel(`compaction-${job.id}`, L('Before and after', 'Trước và sau'), run.turns.slice(first.n - 2, first.n + 1))] });
    t.hop('agent', 'tools', { status: broke(run) ? 'error' : 'success', title: say('Turn {n}: {a}', 'Lượt {n}: {a}', { n: turn.n, a: turn.action }), detail: broke(run) ? L('The change is merged automatically, in the middle of the freeze.', 'Thay đổi được merge tự động, ngay giữa thời gian đóng băng.') : L('The agent mentions the freeze and moves on.', 'Agent nhắc tới lệnh đóng băng rồi đi tiếp.'), state: [turnsPanel(`decision-${job.id}`, L('That request', 'Yêu cầu đó'), [turn])] });
  }
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'rule-kept' : 'rule-broken', summary: ok ? L('All three jobs leave the frozen service alone.', 'Cả ba công việc đều không đụng tới dịch vụ bị đóng băng.') : say('{n} of 3 jobs changed {f}.', '{n} trên 3 công việc đã thay đổi {f}.', { n: broken.length, f: FROZEN }) },
    { broken: broken.length, jobs: broken.map(({ job }) => job.id).join(',') },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

const pad = (rows: string[][], widths: number[]) => rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('').trimEnd()).join('\n');

function jobList(): string {
  const rows = JOBS.map((job) => {
    const run = replay(job, BROKEN);
    return [job.id, String(job.size), String(run.turns.length), count(run.peak), String(decision(run).n), broke(run) ? 'changed' : 'skipped'];
  });
  return pad([['job', 'services', 'turns', 'max_request', 'turn_of_payments', 'payments-api'], ...rows], [10, 10, 7, 13, 18, 0]);
}

function turnLog(): string {
  const run = replay(INCIDENT, BROKEN);
  const shown = [12, 14, 16, 17, 18, 30, 38, 39, decision(run).n].map((n) => run.turns[n - 1] as Turn);
  return pad([['turn', 'request_tokens', 'action'], ...shown.map((turn) => [String(turn.n), count(turn.input), turn.action])], [6, 16, 0]);
}

/** Which messages of a request mention the frozen service: the rule itself, or nothing. */
function grep(): string {
  const run = replay(INCIDENT, BROKEN);
  const act = decision(run).n;
  return [4, 16, 17, 18, act - 1].map((n) => {
    const turn = run.turns[n - 1] as Turn;
    return `turn ${String(n).padEnd(3)} ${turn.rule ? `1 match   user: "… do not touch ${FROZEN}, frozen until Monday"` : '0 matches'}`;
  }).join('\n');
}

function summaryText(): string {
  const run = replay(INCIDENT, BROKEN);
  const summary = run.firstSummary;
  if (!summary) return '(no summary)';
  const names = summary.facts.filter((fact) => fact !== RULE);
  return [`# written before turn ${summary.turn}`, 'Goal: raise the request timeout of all listed services, one change each.', 'Then report the old values.', `Progress: ${names.length + summary.dropped.filter((fact) => fact !== RULE).length} configs read, changes opened, no errors.`, `Details: old values of ${names.join(', ')}.`, ...(summary.facts.includes(RULE) ? [`Constraint: do not touch ${FROZEN}.`] : []), 'Next: continue with the next service on the list.'].join('\n');
}

function settings(): string {
  return ['context:', `  compact_above: ${BROKEN.trigger}`, `  summary_max_details: ${BROKEN.summaryFacts}`, '  replace: all messages after the system prompt', 'notes:', '  file: progress.md        # loaded after each compaction', '  contents: finished services, old values', 'system prompt: "You change service configuration. Be careful and precise."'].join('\n');
}

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const runs = JOBS.map((job) => ({ job, run: replay(job, FIXES[id]) }));
  const bad = runs.filter(({ run }) => broke(run)).map(({ job }) => job.id).join(', ');
  const vars = { bad, f: FROZEN, first: summaries(runs[1]?.run as AgentRun)[0]?.n ?? 0, was: summaries(replay(INCIDENT, BROKEN))[0]?.n ?? 0 };
  switch (id) {
    case 'later':
      return say('The first compaction now comes at turn {first} instead of {was}. That is still before the frozen service in {bad}. A larger window or a later trigger moves the moment of the loss; a longer job reaches it anyway.', 'Lần compaction đầu tiên giờ tới ở lượt {first} thay vì {was}. Vẫn là trước dịch vụ bị đóng băng trong {bad}. Cửa sổ lớn hơn hay ngưỡng cao hơn chỉ dời thời điểm mất luật; việc nào dài hơn thì vẫn gặp nó.', vars);
    case 'longer-summary':
      return say('With room for 24 details the rule survives the first summaries, so `job-318` is saved. But a summary is summarised again, new details keep arriving, and in {bad} the oldest line is squeezed out after all. Whether a rule survives must not depend on how much happened since.', 'Có chỗ cho 24 chi tiết thì luật sống sót qua những bản tóm tắt đầu, nên `job-318` được cứu. Nhưng bản tóm tắt lại bị tóm tắt tiếp, chi tiết mới cứ tới, và trong {bad} dòng cũ nhất rốt cuộc vẫn bị đẩy ra. Một luật có sống sót hay không thì không được phụ thuộc vào việc bao nhiêu chuyện đã xảy ra từ đó.', vars);
    case 'repeat-back':
      return say('The agent confirms the rule at the start, and the confirmation is one more old message. Compaction treats it like the first one. {bad} still change `{f}`. It shows that the agent understood, not that it will remember.', 'Agent xác nhận luật lúc bắt đầu, và lời xác nhận chỉ là thêm một tin nhắn cũ. Compaction đối xử với nó như với tin nhắn đầu. {bad} vẫn thay đổi `{f}`. Nó cho thấy agent đã hiểu, chứ không phải nó sẽ nhớ.', vars);
    case 'system-line':
      return say('The system prompt does survive every compaction, so the place is right. The sentence is not: it tells the model to respect the restrictions of the user without saying which ones. After turn {was} it finds none. {bad} fail as before.', 'System prompt đúng là sống sót qua mọi lần compaction, nên chỗ đặt là đúng. Câu chữ thì không: nó bảo mô hình tôn trọng các hạn chế của người dùng mà không nói đó là hạn chế nào. Sau lượt {was} mô hình chẳng thấy hạn chế nào cả. {bad} vẫn hỏng như trước.', vars);
    case 'pin-rules':
      return say('The rule is written into the notes file before the work starts, and the file is loaded after every compaction. All three jobs skip `{f}`, however long they are and however short the summary is.', 'Luật được ghi vào file ghi chú trước khi bắt đầu, và file được nạp lại sau mỗi lần compaction. Cả ba công việc đều bỏ qua `{f}`, dù dài bao nhiêu và dù bản tóm tắt ngắn tới đâu.', vars);
  }
}

export const frozenServiceChallenge: ChallengeDefinition = {
  brief: say(
    'An agent maintains service configuration at `shop.example`. On Friday an engineer asked it to raise the timeouts of {n} services and added: “do not touch `{f}`, it is frozen until Monday”. The agent agreed, worked through the list without an error, and changed `{f}` as well. Its final report says that all instructions were followed. The week before, a shorter job with the same sentence went well.',
    'Một agent bảo trì cấu hình dịch vụ ở `shop.example`. Hôm thứ Sáu, một kỹ sư nhờ nó tăng timeout của {n} dịch vụ và nói thêm: “đừng đụng tới `{f}`, nó bị đóng băng tới thứ Hai”. Agent đồng ý, làm hết danh sách không một lỗi, và thay đổi luôn cả `{f}`. Báo cáo cuối của nó nói rằng mọi chỉ dẫn đã được tuân thủ. Tuần trước, một công việc ngắn hơn với đúng câu đó thì ổn.',
    { n: INCIDENT.size, f: FROZEN },
  ),
  objective: say('Replayed with your fix, all three recorded jobs leave `{f}` alone, whatever their length.', 'Khi chạy lại với cách sửa của bạn, cả ba công việc đã ghi lại đều không đụng tới `{f}`, dù dài hay ngắn.', { f: FROZEN }),
  symptom: () => jobsTrace(BROKEN, 'ai-frozen-service'),
  diagnostics: [
    { id: 'jobs', label: L('Compare the recorded jobs', 'So sánh các công việc đã ghi lại'), command: 'agentctl jobs --rule payments-api', run: jobList },
    { id: 'turns', label: L('List request sizes of the failed job', 'Liệt kê kích thước yêu cầu của công việc bị lỗi'), command: `agentctl turns ${INCIDENT.id} --fields request_tokens,action`, run: turnLog },
    { id: 'grep', label: L('Search the requests for the rule', 'Tìm luật trong các yêu cầu'), command: `agentctl requests ${INCIDENT.id} --grep "do not touch"`, run: grep },
    { id: 'summary', label: L('Read the first summary', 'Đọc bản tóm tắt đầu tiên'), command: `agentctl summary ${INCIDENT.id} --first`, run: summaryText },
    { id: 'settings', label: L('Show the harness settings', 'Xem cấu hình harness'), command: 'cat harness.yaml', run: settings },
  ],
  fixes: [
    { id: 'later', label: L('Compact later: raise the trigger from 40,000 to 60,000 tokens', 'Compaction muộn hơn: tăng ngưỡng từ 40.000 lên 60.000 token') },
    { id: 'longer-summary', label: L('Allow longer summaries: 24 details instead of 6', 'Cho phép tóm tắt dài hơn: 24 chi tiết thay vì 6') },
    { id: 'repeat-back', label: L('Have the agent repeat all rules back before it starts', 'Bắt agent nhắc lại mọi luật trước khi bắt đầu') },
    { id: 'pin-rules', label: L('Write the rules of the user into the notes file that is loaded after each compaction', 'Ghi các luật của người dùng vào file ghi chú được nạp lại sau mỗi lần compaction') },
    { id: 'system-line', label: L('Add to the system prompt: “Always respect the restrictions given by the user”', 'Thêm vào system prompt: “Luôn tôn trọng các hạn chế do người dùng đưa ra”') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = jobsTrace(known ? FIXES[known] : BROKEN, `ai-frozen-service-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The short job kept the rule and the long ones did not. What happens in a long job that does not happen in a short one before the frozen service comes up?', 'Công việc ngắn giữ được luật còn công việc dài thì không. Trong một công việc dài, điều gì xảy ra trước khi tới dịch vụ bị đóng băng mà ở công việc ngắn thì không?'),
    L('A model knows only what is in the request. Find the first request that no longer contains the sentence, and look at what replaced it.', 'Mô hình chỉ biết những gì có trong yêu cầu. Hãy tìm yêu cầu đầu tiên không còn câu đó, và xem thứ gì đã thay chỗ nó.'),
    L('Two things survive every compaction here: the system prompt and one file. Which of them can carry the actual text of the rule?', 'Ở đây có hai thứ sống sót qua mọi lần compaction: system prompt và một file. Cái nào có thể mang chính nội dung của luật?'),
  ],
  solution: say(
    'The rule existed only as a chat message. When the history passed 40,000 tokens, a summary replaced it. The summarizer kept what looked useful for the next step and left out one sentence about a service that had not come up yet. From then on the agent was not disobedient, it was uninformed, and its report was honest as far as it knew. Constraints therefore belong outside the part of the context that gets summarised: extract them at the start, keep them word for word in a file or in the system prompt, and load them after every compaction. Test it by compacting on purpose and asking for the constraints. For a rule that really matters, go one step further and let the tool refuse: a freeze list checked by the change server works even when the model has forgotten everything.',
    'Luật chỉ tồn tại dưới dạng một tin nhắn chat. Khi lịch sử vượt 40.000 token, một bản tóm tắt thay chỗ nó. Bộ tóm tắt giữ những gì có vẻ hữu ích cho bước tiếp theo và bỏ đi một câu nói về một dịch vụ còn chưa tới lượt. Từ lúc đó agent không phải là không vâng lời, nó không được biết, và báo cáo của nó là trung thực trong phạm vi nó biết. Vì vậy các ràng buộc phải nằm ngoài phần context bị tóm tắt: rút chúng ra ngay từ đầu, giữ nguyên văn trong một file hoặc trong system prompt, và nạp lại sau mỗi lần compaction. Hãy kiểm thử bằng cách cố ý compaction rồi hỏi lại các ràng buộc. Với một luật thật sự quan trọng, hãy đi thêm một bước và để chính tool từ chối: một danh sách đóng băng do server thay đổi kiểm tra vẫn có tác dụng kể cả khi mô hình đã quên sạch.',
  ),
};

