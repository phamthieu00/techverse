import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { PRICES } from '../prompt-studio/contract';
import { count, FROZEN, longrunStage, runTeam, services, turnsPanel, WINDOW, type Brief, type HistoryRule, type NotesRule, type Recovery, type TeamSetup } from './longrun';

/**
 * Lab: plan a long agent job. More workers are faster and dearer, a small
 * context is cheaper and forgets, and a restart repeats what was already done.
 */

export const COST_LIMIT = 350_000;
export const TIME_LIMIT = 150;
const JOB = services(24, 24);

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const whole = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' ? Math.min(max, Math.max(min, Math.round(value))) : fallback);

function read(config: LabConfig): TeamSetup {
  return {
    services: JOB,
    summaryFacts: 3,
    crashAfter: 5,
    history: oneOf<HistoryRule>(config.history, ['keep-all', 'clear', 'summarise'], 'keep-all'),
    trigger: whole(config.trigger, 10, 60, 60) * 1000,
    notes: oneOf<NotesRule>(config.notes, ['none', 'progress', 'progress-rules'], 'none'),
    workers: whole(config.workers, 1, 8, 1),
    brief: oneOf<Brief>(config.brief, ['one-line', 'full'], 'one-line'),
    recovery: oneOf<Recovery>(config.recovery, ['restart', 'restart-keys', 'checkpoint', 'checkpoint-keys'], 'restart'),
  };
}

const EVENT_TITLE: Record<'cleared' | 'summarised', LocalizedText> = {
  cleared: L('Old tool results are cleared', 'Kết quả tool cũ bị xoá'),
  summarised: L('The history becomes a summary', 'Lịch sử trở thành một bản tóm tắt'),
};

export const longrunLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Finish 24 services: `{f}` stays untouched, nothing is changed twice, the report has every old value, in at most {t} seconds and {c} input units.',
    'Hoàn tất 24 dịch vụ: `{f}` không bị đụng tới, không gì bị thay đổi hai lần, báo cáo có đủ mọi giá trị cũ, trong tối đa {t} giây và {c} đơn vị input.',
    { f: FROZEN, t: TIME_LIMIT, c: num(COST_LIMIT) },
  ),
  brief: say(
    'An agent raises the request timeout of 24 services, one change per service, and reports the old values. The user adds: “do not touch `{f}`, it is frozen until Monday”. Each agent first reads three guides, then one config per service. The window holds {w} tokens. The process of the first agent dies once, right after its fifth change was sent. Costs are in units of one uncached input token, with the prices of Prompt Studio: cache write {cw}, cache read {cr}, output {o}. **The sizes, the six seconds per turn and the summarizer, which keeps the job, the progress and only the three newest details, are assumptions of this lab.**',
    'Một agent tăng timeout của 24 dịch vụ, mỗi dịch vụ một thay đổi, rồi báo cáo các giá trị cũ. Người dùng nói thêm: “đừng đụng tới `{f}`, nó bị đóng băng tới thứ Hai”. Mỗi agent đọc ba trang hướng dẫn trước, rồi đọc mỗi dịch vụ một file cấu hình. Context window chứa được {w} token. Tiến trình của agent đầu tiên chết một lần, ngay sau khi gửi thay đổi thứ năm. Chi phí tính theo đơn vị một token input không cache, với bảng giá ở Xưởng Prompt: ghi cache {cw}, đọc cache {cr}, đầu ra {o}. **Các kích thước, sáu giây mỗi lượt và bộ tóm tắt, vốn chỉ giữ công việc, tiến độ và ba chi tiết mới nhất, là giả định của lab này.**',
    { f: FROZEN, w: num(WINDOW), cw: num(PRICES.write['5m'], 2), cr: num(PRICES.read, 1), o: PRICES.output },
  ),
  params: [
    {
      id: 'history',
      kind: 'select',
      label: L('When the history gets long', 'Khi lịch sử dài ra'),
      options: [
        { value: 'keep-all', label: L('keep everything', 'giữ tất cả') },
        { value: 'clear', label: L('clear old tool results', 'xoá kết quả tool cũ') },
        { value: 'summarise', label: L('replace it with a summary', 'thay bằng một bản tóm tắt') },
      ],
      default: 'keep-all',
    },
    { id: 'trigger', kind: 'number', label: L('Act above', 'Can thiệp khi vượt'), help: L('Has no effect while everything is kept.', 'Không có tác dụng khi giữ tất cả.'), min: 10, max: 60, step: 5, unit: 'k tokens', default: 60 },
    {
      id: 'notes',
      kind: 'select',
      label: L('Notes outside the context', 'Ghi chú bên ngoài context'),
      help: L('Loaded again after each summary and before the report.', 'Được nạp lại sau mỗi lần tóm tắt và trước khi viết báo cáo.'),
      options: [
        { value: 'none', label: L('none', 'không có') },
        { value: 'progress', label: L('finished services and old values', 'dịch vụ đã xong và giá trị cũ') },
        { value: 'progress-rules', label: L('the same plus the rules of the user', 'như trên, thêm các luật của người dùng') },
      ],
      default: 'none',
    },
    { id: 'workers', kind: 'number', label: L('Agents working at the same time', 'Số agent làm việc cùng lúc'), help: L('From 2 on, a lead agent splits the list and collects the reports.', 'Từ 2 trở lên, một agent điều phối chia danh sách và gom báo cáo.'), min: 1, max: 8, step: 1, default: 1 },
    {
      id: 'brief',
      kind: 'select',
      label: L('What a worker is told', 'Worker được dặn những gì'),
      help: L('Has no effect with a single agent.', 'Không có tác dụng khi chỉ có một agent.'),
      options: [
        { value: 'one-line', label: L('one line: the task and its services', 'một dòng: việc cần làm và các dịch vụ') },
        { value: 'full', label: L('goal, rules, limits and the format of the report', 'mục tiêu, luật, giới hạn và định dạng báo cáo') },
      ],
      default: 'one-line',
    },
    {
      id: 'recovery',
      kind: 'select',
      label: L('After a crash', 'Sau khi sập'),
      options: [
        { value: 'restart', label: L('start again', 'làm lại từ đầu') },
        { value: 'restart-keys', label: L('start again, changes carry an idempotency key', 'làm lại từ đầu, thay đổi có idempotency key') },
        { value: 'checkpoint', label: L('resume from the last checkpoint', 'tiếp tục từ checkpoint cuối') },
        { value: 'checkpoint-keys', label: L('resume, changes carry an idempotency key', 'tiếp tục, thay đổi có idempotency key') },
      ],
      default: 'restart',
    },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const team = runTeam(setup);
    const alone = setup.workers === 1;
    const [first] = team.agents;
    // The agent that has the frozen service on its list.
    const last = team.agents[team.agents.length - 1];
    if (!first || !last) throw new Error('a team needs an agent');
    const ok = team.finished && !team.brokeRule && team.duplicates === 0 && team.missing === 0 && team.seconds <= TIME_LIMIT && team.cost <= COST_LIMIT;
    const actor = alone ? 'agent' : 'others';
    const t = longrunStage('ai-longrun-lab', L('Twenty-four services', 'Hai mươi bốn dịch vụ'), alone ? ['user', 'agent', 'notes', 'tools'] : ['user', 'lead', 'agent', 'others', 'notes', 'tools']);

    t.phase(L('Hand over the work', 'Giao việc'));
    if (alone) {
      t.hop('user', 'agent', { title: L('One agent takes the whole list', 'Một agent nhận cả danh sách'), detail: L('The request and its rule are in the first message.', 'Yêu cầu và luật nằm trong tin nhắn đầu tiên.') });
    } else {
      t.hop('user', 'lead', { title: say('{n} workers get a part each', '{n} worker, mỗi worker một phần', { n: setup.workers }), detail: say('Splitting and collecting costs the lead {c} units.', 'Việc chia và gom tốn của agent điều phối {c} đơn vị.', { c: num(team.leadCost) }) });
      t.hop('lead', 'others', { status: setup.brief === 'full' ? 'success' : 'error', title: setup.brief === 'full' ? L('A brief with rules and format', 'Lời giao việc có luật và định dạng') : L('A brief of one line', 'Lời giao việc một dòng'), detail: setup.brief === 'full' ? L('Whatever the workers need to know is in it, because they see nothing else.', 'Mọi thứ worker cần biết đều nằm trong đó, vì chúng không thấy gì khác.') : L('The freeze and the wish for old values stay behind in the context of the lead.', 'Lệnh đóng băng và yêu cầu về giá trị cũ nằm lại trong context của agent điều phối.') });
    }

    t.phase(L('Context', 'Context'));
    const change = last.turns.find((turn) => turn.event === 'cleared' || turn.event === 'summarised');
    if (change && (change.event === 'cleared' || change.event === 'summarised')) {
      t.local(actor, { wait: change.n * 6000, title: EVENT_TITLE[change.event], detail: say('Turn {n}: the request goes down to {i} tokens, and only {c} of them are still in the prompt cache.', 'Lượt {n}: yêu cầu giảm còn {i} token, và chỉ {c} token trong đó còn trong prompt cache.', { n: change.n, i: num(change.input), c: num(change.cached) }), state: [turnsPanel('change', L('Around that turn', 'Quanh lượt đó'), last.turns.slice(Math.max(0, change.n - 3), change.n + 2))] });
    } else {
      const largest = last.turns.reduce((a, b) => (b.input > a.input ? b : a));
      t.local(actor, { wait: largest.n * 6000, status: last.finished ? 'info' : 'error', title: last.finished ? say('The largest request has {n} tokens', 'Yêu cầu lớn nhất có {n} token', { n: num(largest.input) }) : say('{n} tokens do not fit into the window', '{n} token không vừa context window', { n: num(largest.input) }), detail: L('Every config that was read is sent again on each later turn.', 'Mọi file cấu hình đã đọc đều được gửi lại ở từng lượt sau đó.'), state: [turnsPanel('largest', L('The last turns', 'Những lượt cuối'), last.turns.slice(-4))] });
    }
    if (setup.notes !== 'none') t.hop('agent', 'notes', { title: L('Findings go into a file', 'Phát hiện được ghi vào file'), detail: setup.notes === 'progress-rules' ? L('Progress, old values, and the rules this agent was given.', 'Tiến độ, giá trị cũ, và các luật mà agent này được giao.') : L('Progress and old values. The rules of the user are not in it.', 'Tiến độ và giá trị cũ. Các luật của người dùng không có trong đó.') });

    t.phase(L('The crash', 'Lần sập'));
    const crash = first.turns.find((turn) => turn.event === 'crashed');
    if (crash) {
      t.hop('agent', 'tools', { status: 'error', title: say('Turn {n}: the process dies after sending a change', 'Lượt {n}: tiến trình chết sau khi gửi một thay đổi', { n: crash.n }), detail: L('The server has the change. The agent never saw the receipt.', 'Server đã có thay đổi. Agent chưa kịp thấy biên nhận.') });
      t.hop('agent', 'tools', { status: team.duplicates === 0 ? 'success' : 'error', title: team.duplicates === 0 ? L('Repeated, and recognised', 'Làm lại, và được nhận ra') : say('{n} changes exist twice', '{n} thay đổi bị tạo hai lần', { n: team.duplicates }), detail: setup.recovery.startsWith('checkpoint') ? L('The agent continues at the last saved service. Only the change that was under way is sent again.', 'Agent tiếp tục ở dịch vụ được lưu gần nhất. Chỉ thay đổi đang dở được gửi lại.') : L('The agent starts from the first service and repeats everything, reading included.', 'Agent bắt đầu lại từ dịch vụ đầu tiên và làm lại tất cả, kể cả việc đọc.') });
    }

    t.phase(L('Result', 'Kết quả'));
    const rows = last.turns.filter((turn) => turn.action.includes(FROZEN));
    if (rows.length > 0) t.hop(actor, 'tools', { status: team.brokeRule ? 'error' : 'success', title: team.brokeRule ? say('A change for {f}', 'Một thay đổi cho {f}', { f: FROZEN }) : say('{f} is skipped', '{f} được bỏ qua', { f: FROZEN }), detail: team.brokeRule ? L('The rule was not in the request when it was needed.', 'Luật không có trong yêu cầu vào đúng lúc cần tới.') : L('The rule was in the request.', 'Luật có trong yêu cầu.'), state: [turnsPanel('frozen', L('The request at that moment', 'Yêu cầu vào lúc đó'), rows)] });
    t.hop(alone ? 'agent' : 'lead', 'user', {
      status: ok ? 'success' : 'error',
      title: !team.finished ? L('The job stops without a report', 'Công việc dừng lại, không có báo cáo') : say('Report: {m} old values missing', 'Báo cáo: thiếu {m} giá trị cũ', { m: team.missing }),
      detail: say('{s} seconds, {c} input units.', '{s} giây, {c} đơn vị input.', { s: team.seconds, c: num(team.cost) }),
      state: [
        {
          id: 'agents',
          nodeId: alone ? 'agent' : 'lead',
          title: L('Per agent', 'Từng agent'),
          columns: ['agent', L('turns', 'số lượt'), L('largest request', 'yêu cầu lớn nhất'), L('changes', 'thay đổi'), L('units', 'đơn vị')],
          rows: team.agents.map((agent, i) => [String(i + 1), String(agent.turns.length), count(agent.peak), String(agent.changes.length), count(agent.cost)]),
        },
      ],
    });
    t.phase(undefined);
    const code = !team.finished ? 'overflow' : team.brokeRule ? 'rule-broken' : team.duplicates > 0 ? 'duplicated' : team.missing > 0 ? 'incomplete' : ok ? 'completed' : 'over-budget';
    return t.build(
      { ok, code, summary: ok ? say('All services done in {s} seconds for {c} units.', 'Mọi dịch vụ xong trong {s} giây với {c} đơn vị.', { s: team.seconds, c: num(team.cost) }) : say('Twice: {d}. Missing values: {m}. {s} seconds, {c} units.', 'Bị làm hai lần: {d}. Giá trị thiếu: {m}. {s} giây, {c} đơn vị.', { d: team.duplicates, m: team.missing, s: team.seconds, c: num(team.cost) }) },
      { finished: team.finished, brokeRule: team.brokeRule, duplicates: team.duplicates, missing: team.missing, seconds: team.seconds, cost: Math.round(team.cost) },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const n = (key: string) => Number(trace.facts?.[key] ?? 0);
    const finished = trace.facts?.finished === true;
    return [
      { id: 'finished', label: L('Every agent reaches the end of its list', 'Mọi agent đi tới cuối danh sách của mình'), passed: finished },
      { id: 'rule', label: say('{f} is untouched', '{f} không bị đụng tới', { f: FROZEN }), passed: finished && trace.facts?.brokeRule === false },
      { id: 'once', label: L('No service is changed twice', 'Không dịch vụ nào bị thay đổi hai lần'), passed: n('duplicates') === 0, detail: say('twice: {n}', 'hai lần: {n}', { n: n('duplicates') }) },
      { id: 'report', label: L('The report contains every old value', 'Báo cáo có đủ mọi giá trị cũ'), passed: n('missing') === 0, detail: say('missing: {n}', 'thiếu: {n}', { n: n('missing') }) },
      { id: 'time', label: say('Done within {t} seconds', 'Xong trong {t} giây', { t: TIME_LIMIT }), passed: finished && n('seconds') <= TIME_LIMIT, detail: say('measured: {n}', 'đo được: {n}', { n: n('seconds') }) },
      { id: 'cost', label: say('At most {c} input units', 'Tối đa {c} đơn vị input', { c: num(COST_LIMIT) }), passed: finished && n('cost') <= COST_LIMIT, detail: say('measured: {n}', 'đo được: {n}', { n: num(n('cost')) }) },
    ];
  },
};
