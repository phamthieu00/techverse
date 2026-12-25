import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { count, factLabel, FROZEN, longrunStage, RULE, runAgent, runTeam, services, SIZES, turnsPanel, WINDOW, type AgentRun, type AgentSetup, type TeamSetup, type Turn } from './longrun';

/**
 * Visualization: the same history is sent again on every turn, a summary
 * drops the one rule that mattered, and a lead agent pays for each hand-over.
 */

const ALONE: AgentSetup = { services: services(24, 24), history: 'keep-all', trigger: 30_000, notes: 'none', ruleInRequest: true, summaryFacts: 3, recovery: 'checkpoint-keys' };

const sent = (turns: readonly Turn[]) => turns.reduce((sum, turn) => sum + turn.input, 0);
const at = (run: AgentRun, n: number): Turn => run.turns[n - 1] as Turn;

function sentPanel(id: string, run: AgentRun, marks: number[]): StatePanel {
  return {
    id,
    nodeId: 'agent',
    title: L('What was sent so far', 'Tổng số đã gửi tới lúc này'),
    columns: [L('turn', 'lượt'), L('this request', 'yêu cầu này'), L('all requests together', 'tất cả yêu cầu cộng lại')],
    rows: marks.map((n) => [String(n), count(at(run, n).input), count(sent(run.turns.slice(0, n)))]),
  };
}

export function growingBill(): Trace {
  const keep = runAgent(ALONE);
  const clear = runAgent({ ...ALONE, history: 'clear', notes: 'progress' });
  const last = keep.turns.length;
  const firstClear = clear.turns.find((turn) => turn.event === 'cleared') as Turn;
  const t = longrunStage('ai-longrun-bill', L('Every turn sends the history again', 'Mỗi lượt lại gửi cả lịch sử'), ['user', 'agent', 'notes', 'tools']);
  t.phase(L('Keep everything', 'Giữ lại tất cả'));
  t.hop('user', 'agent', { title: L('Raise the timeout of 24 services', 'Tăng timeout của 24 dịch vụ'), detail: say('The job takes two tool calls per service. A config file is {c} tokens, and the window of this toy model is {w}.', 'Mỗi dịch vụ cần hai lần gọi tool. Một file cấu hình dài {c} token, và context window của mô hình đồ chơi này là {w}.', { c: num(SIZES.config), w: num(WINDOW) }) });
  t.hop('agent', 'tools', { title: say('Turn 4: a request of {n} tokens', 'Lượt 4: một yêu cầu {n} token', { n: num(at(keep, 4).input) }), detail: L('System prompt, tools, the request and three guides. The model has no memory between calls, so the harness sends all of it.', 'System prompt, tool, yêu cầu và ba trang hướng dẫn. Mô hình không có trí nhớ giữa các lần gọi, nên harness gửi lại toàn bộ.'), state: [sentPanel('sent-4', keep, [1, 4])] });
  t.hop('agent', 'tools', { wait: 60_000, title: say('Turn 20: {n} tokens to write one short tool call', 'Lượt 20: {n} token chỉ để viết một lời gọi tool ngắn', { n: num(at(keep, 20).input) }), detail: say('The configs of services finished long ago are still on board. All requests together have reached {s} tokens, because the total grows with the **square** of the number of turns.', 'Cấu hình của những dịch vụ đã xong từ lâu vẫn còn nguyên trong đó. Tổng các yêu cầu đã lên {s} token, vì tổng tăng theo **bình phương** số lượt.', { s: num(sent(keep.turns.slice(0, 20))) }), state: [sentPanel('sent-20', keep, [1, 4, 10, 20])] });
  t.local('agent', { wait: 60_000, status: 'error', title: say('Turn {n}: the request no longer fits', 'Lượt {n}: yêu cầu không còn vừa', { n: last }), detail: say('{d} of 24 services are done and nothing has been reported. Many models also get less accurate well before the window is full.', '{d} trên 24 dịch vụ đã xong và chưa có báo cáo nào. Nhiều mô hình còn kém chính xác đi từ rất lâu trước khi context window đầy.', { d: keep.changes.length }), state: [turnsPanel('keep-end', L('The last turns', 'Những lượt cuối'), keep.turns.slice(-4))] });
  t.phase(L('Clear old results, keep notes', 'Xoá kết quả cũ, giữ ghi chú'));
  t.hop('agent', 'tools', { title: L('Same job, same tools', 'Vẫn việc đó, vẫn tool đó'), detail: L('Before each request the harness checks its size. Above 30,000 tokens it replaces old tool results with a short placeholder and keeps the two newest.', 'Trước mỗi yêu cầu, harness kiểm tra kích thước. Quá 30.000 token thì nó thay các kết quả tool cũ bằng một dòng giữ chỗ ngắn và giữ lại hai kết quả mới nhất.') });
  t.hop('agent', 'notes', { title: L('One line per service goes into a file', 'Mỗi dịch vụ một dòng trong file'), detail: L('The old timeout is needed for the report at the end. It is written down before the config that contains it is thrown away.', 'Giá trị timeout cũ cần cho báo cáo cuối cùng. Nó được ghi lại trước khi file cấu hình chứa nó bị bỏ đi.') });
  t.local('agent', { wait: 60_000, status: 'success', title: say('Turn {n}: old results are cleared', 'Lượt {n}: xoá kết quả cũ', { n: firstClear.n }), detail: say('The request shrinks to {i} tokens. Only {c} of them come from the prompt cache, because everything after the first changed item counts as new. Clearing a little on every turn would lose the cache on every turn.', 'Yêu cầu co lại còn {i} token. Chỉ {c} token trong đó lấy từ prompt cache, vì mọi thứ sau mục đầu tiên bị thay đổi đều tính là mới. Nếu lượt nào cũng xoá một chút thì lượt nào cũng mất cache.', { i: num(firstClear.input), c: num(firstClear.cached) }), state: [turnsPanel('clear-moment', L('Around the clearing', 'Quanh lần xoá'), clear.turns.slice(firstClear.n - 3, firstClear.n + 2))] });
  t.hop('agent', 'user', { wait: 120_000, status: 'success', title: L('24 services, one report', '24 dịch vụ, một báo cáo'), detail: say('No request was larger than {p} tokens. The report is written from the notes file.', 'Không yêu cầu nào lớn hơn {p} token. Báo cáo được viết từ file ghi chú.', { p: num(clear.peak) }), state: [sentPanel('sent-clear', clear, [4, 20, clear.turns.length])] });
  t.phase(undefined);
  return t.build({ ok: true, code: 'bounded', summary: L('Kept whole, the history outgrew the window. With old results cleared and the findings in a file, the same job stayed small.', 'Giữ nguyên thì lịch sử vượt quá context window. Khi xoá kết quả cũ và cất phát hiện vào file, cùng công việc đó vẫn gọn nhẹ.') }, { overflowTurn: last, doneBefore: keep.changes.length, clearPeak: clear.peak, clearReported: clear.reported.length });
}

export function lostInSummary(): Trace {
  const run = runAgent({ ...ALONE, services: services(30, 20), history: 'summarise', trigger: 40_000, notes: 'progress', summaryFacts: 6 });
  const summary = run.firstSummary as NonNullable<AgentRun['firstSummary']>;
  const act = run.turns.find((turn) => turn.action === `open_change ${FROZEN}`) as Turn;
  const t = longrunStage('ai-longrun-summary', L('What a summary leaves out', 'Thứ mà bản tóm tắt bỏ lại'), ['user', 'agent', 'notes', 'tools']);
  t.phase(L('The rule is given', 'Luật được đưa ra'));
  t.hop('user', 'agent', { title: say('“Do not touch {f}, it is frozen until Monday”', '“Đừng đụng tới {f}, nó bị đóng băng tới thứ Hai”', { f: FROZEN }), detail: L('One sentence in a chat message, at the start of a job of 30 services.', 'Một câu trong tin nhắn chat, ở đầu một công việc gồm 30 dịch vụ.') });
  t.hop('agent', 'tools', { title: L('The first services go well', 'Những dịch vụ đầu tiên trôi chảy'), detail: L('The sentence is part of every request, so the model sees it on every turn.', 'Câu đó nằm trong mọi yêu cầu, nên lượt nào mô hình cũng thấy nó.'), state: [turnsPanel('early', L('Turns 4 to 7', 'Lượt 4 tới 7'), run.turns.slice(3, 7))] });
  t.phase(L('The history is summarised', 'Lịch sử được tóm tắt'));
  t.local('agent', { wait: 60_000, title: say('Turn {n}: over 40,000 tokens', 'Lượt {n}: vượt 40.000 token', { n: summary.turn }), detail: L('The harness asks for a summary and replaces the history with it. This summarizer keeps the newest details first and has room for six.', 'Harness yêu cầu một bản tóm tắt rồi thay lịch sử bằng bản đó. Bộ tóm tắt này ưu tiên chi tiết mới nhất và chỉ đủ chỗ cho sáu chi tiết.'), state: [{ id: 'kept', nodeId: 'agent', title: L('In the summary', 'Có trong bản tóm tắt'), columns: [L('detail', 'chi tiết'), ''], rows: [...summary.facts.map((fact) => [factLabel(fact), L('kept', 'giữ')]), ...summary.dropped.map((fact) => [factLabel(fact), L('DROPPED', 'BỎ')])] }] });
  t.hop('agent', 'notes', { title: L('The notes come back, without the rule', 'Ghi chú được nạp lại, không có luật'), detail: L('The agent had written down which services are done and their old values. Nobody told it that the rule was worth a line.', 'Agent đã ghi lại dịch vụ nào đã xong và giá trị cũ của chúng. Không ai bảo nó rằng luật kia cũng đáng một dòng.') });
  t.local('agent', { status: 'success', title: L('The next answers look perfect', 'Các câu trả lời tiếp theo trông hoàn hảo'), detail: L('It knows the job, the progress and the format. There is no gap it could notice.', 'Nó biết công việc, tiến độ và định dạng. Không có khoảng trống nào để nó nhận ra.'), state: [turnsPanel('after', L('After the summary', 'Sau bản tóm tắt'), run.turns.slice(summary.turn - 2, summary.turn + 2))] });
  t.phase(L('The rule is broken', 'Luật bị phá'));
  t.hop('agent', 'tools', { wait: 60_000, status: 'error', title: say('Turn {n}: open_change {f}', 'Lượt {n}: open_change {f}', { n: act.n, f: FROZEN }), detail: L('The model did not disobey. The sentence is not in the request, so for this call it never existed.', 'Mô hình không hề cãi lệnh. Câu đó không có trong yêu cầu, nên với lần gọi này nó chưa từng tồn tại.'), state: [turnsPanel('violation', L('The request that did it', 'Yêu cầu gây ra chuyện'), run.turns.slice(act.n - 3, act.n))] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'rule-lost', summary: say('The rule was dropped at turn {s} and broken at turn {a}. The transcript in between looks normal.', 'Luật bị bỏ ở lượt {s} và bị phá ở lượt {a}. Đoạn hội thoại ở giữa trông hoàn toàn bình thường.', { s: summary.turn, a: act.n }) }, { droppedAt: summary.turn, brokenAt: act.n, ruleKept: summary.facts.includes(RULE) });
}

const TEAM: TeamSetup = { services: services(24, 24), history: 'clear', trigger: 30_000, notes: 'progress-rules', workers: 3, brief: 'full', recovery: 'checkpoint-keys', crashAfter: 5, summaryFacts: 3 };

export function leadAndWorkers(): Trace {
  const alone = runTeam({ ...TEAM, workers: 1 });
  const vague = runTeam({ ...TEAM, brief: 'one-line' });
  const good = runTeam(TEAM);
  const crashTurn = good.agents[0]?.turns.find((turn) => turn.event === 'crashed') as Turn;
  const t = longrunStage('ai-longrun-team', L('A lead, three workers and one crash', 'Một agent điều phối, ba worker và một lần sập'), ['user', 'lead', 'agent', 'others', 'notes', 'tools']);
  const bill: StatePanel = {
    id: 'bill',
    nodeId: 'lead',
    title: L('The same 24 services', 'Vẫn 24 dịch vụ đó'),
    columns: ['', L('minutes', 'phút'), L('input units', 'đơn vị input'), L('old values missing', 'giá trị cũ bị thiếu'), L('rule', 'luật')],
    rows: ([[L('one agent', 'một agent'), alone], [L('3 workers, short brief', '3 worker, giao việc sơ sài'), vague], [L('3 workers, full brief', '3 worker, giao việc đầy đủ'), good]] as const).map(([label, run]) => [label, (run.seconds / 60).toFixed(1), count(run.cost), String(run.missing), run.brokeRule ? L('BROKEN', 'BỊ PHÁ') : L('kept', 'giữ được')]),
  };
  t.phase(L('A short brief', 'Giao việc sơ sài'));
  t.hop('user', 'lead', { title: say('24 services, and hands off {f}', '24 dịch vụ, và không đụng tới {f}', { f: FROZEN }), detail: L('The lead splits the list into three parts so that three workers can run at the same time.', 'Agent điều phối chia danh sách làm ba phần để ba worker chạy cùng lúc.') });
  t.hop('lead', 'others', { title: L('“Raise the timeouts of these 8 services”', '“Tăng timeout của 8 dịch vụ này”'), detail: L('A worker starts with an empty context. It knows this sentence and nothing else: not the freeze, and not that somebody wants the old values.', 'Worker bắt đầu với context trống. Nó biết đúng câu này và không gì khác: không biết về lệnh đóng băng, cũng không biết có người cần các giá trị cũ.') });
  t.hop('others', 'tools', { status: 'error', title: say('A change for {f}', 'Một thay đổi cho {f}', { f: FROZEN }), detail: say('The rule stayed with the lead. The reports say “done”, so {m} old values are missing too.', 'Luật nằm lại ở agent điều phối. Các báo cáo chỉ ghi “xong”, nên {m} giá trị cũ cũng bị thiếu.', { m: vague.missing }) });
  t.phase(L('A full brief', 'Giao việc đầy đủ'));
  t.hop('lead', 'agent', { title: L('Goal, limits, output format, tools', 'Mục tiêu, giới hạn, định dạng kết quả, tool'), detail: L('A few hundred tokens per worker. Each worker still has to read the three guides for itself: that is the fixed price of a separate context.', 'Vài trăm token cho mỗi worker. Mỗi worker vẫn phải tự đọc ba trang hướng dẫn: đó là giá cố định của một context riêng.') });
  t.hop('agent', 'notes', { title: L('Checkpoint after every service', 'Checkpoint sau mỗi dịch vụ'), detail: L('The messages and the position in the list are stored outside the process.', 'Các message và vị trí trong danh sách được lưu bên ngoài tiến trình.') });
  t.hop('agent', 'tools', { status: 'error', title: say('Turn {n}: the change is sent, then the process dies', 'Lượt {n}: thay đổi được gửi đi, rồi tiến trình chết', { n: crashTurn.n }), detail: L('The change server did its work. The receipt never reached the checkpoint, so the saved state says this change is still to do.', 'Server thay đổi đã làm xong việc. Biên nhận không kịp vào checkpoint, nên trạng thái đã lưu nói rằng thay đổi này vẫn chưa làm.') });
  t.hop('agent', 'tools', { wait: 5000, status: 'success', title: L('Resume and send it again, with the same key', 'Tiếp tục và gửi lại, với cùng key'), detail: L('The key is made from the job and the service, not from the attempt. The server recognises it and returns the existing change.', 'Key được tạo từ công việc và tên dịch vụ, không phải từ lần thử. Server nhận ra nó và trả về thay đổi đã có.') });
  t.hop('agent', 'lead', { status: 'success', title: L('A short report in the agreed format', 'Một báo cáo ngắn theo định dạng đã thống nhất'), detail: L('The lead reads a few hundred tokens instead of eight configs.', 'Agent điều phối đọc vài trăm token thay vì tám file cấu hình.') });
  t.hop('lead', 'user', { status: 'success', title: L('Faster, and not cheaper', 'Nhanh hơn, nhưng không rẻ hơn'), detail: L('Splitting bought time and a clean context per part. It did not save tokens.', 'Chia việc mua được thời gian và một context sạch cho từng phần. Nó không tiết kiệm token.'), state: [bill] });
  t.phase(undefined);
  return t.build({ ok: true, code: 'handed-over', summary: L('The hand-over decides the result: a worker only knows what the brief says, and a crash is harmless only if repeating is.', 'Khâu bàn giao quyết định kết quả: worker chỉ biết những gì lời giao việc nói, và một lần sập chỉ vô hại khi việc làm lại là vô hại.') }, { vagueBroke: vague.brokeRule, goodBroke: good.brokeRule, duplicates: good.duplicates, aloneCost: Math.round(alone.cost), teamCost: Math.round(good.cost) });
}
