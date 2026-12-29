import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { AREAS, CHANGES, countOf, DESIGNS, dollarsOf, faultsOf, inArea, lastOf, MANY, secondsOf, sumOf, textOf, tokensOf, type Area, type Call, type Note, type Run } from './notes';

/** Visualization: the same twelve changes through five designs, with one bill and one list of faults for each. */

const WHO: Readonly<Record<string, LocalizedText>> = {
  writer: L('Writer', 'Người viết'),
  extract: L('Extract', 'Trích xuất'),
  judge: L('Judge', 'Giám khảo'),
  lead: L('Lead', 'Điều phối'),
  app: L('Worker: app', 'Worker: app'),
  api: L('Worker: API', 'Worker: API'),
  billing: L('Worker: billing', 'Worker: billing'),
};

const model = (id: string, caption: Label, x: number, y: number): TraceNode => ({ id, kind: 'model', label: WHO[id], caption, position: { x, y } });
const LARGE = L('large model', 'mô hình lớn');
const SMALL = L('small model', 'mô hình nhỏ');
const source: TraceNode = { id: 'changes', kind: 'storage', label: L('Merged changes', 'Các thay đổi đã merge'), caption: L('12 diffs', '12 diff'), position: { x: 0, y: 150 } };
const page = (x: number, y: number): TraceNode => ({ id: 'page', kind: 'user', label: L('Release notes', 'Release notes'), caption: L('read by customers', 'khách hàng đọc'), position: { x, y } });
const gate = (x: number): TraceNode => ({ id: 'gate', kind: 'process', label: L('Check in code', 'Kiểm tra bằng code'), caption: L('are all twelve there?', 'đủ cả mười hai chưa?'), position: { x, y: 150 } });
const join = (...pairs: readonly (readonly [string, string])[]): TraceLink[] => pairs.map(([a, b]) => ({ id: `${a}-${b}`, a, b, logical: true }));

const plain = (value: number) => value.toLocaleString('en-US');
const dollars = (value: number, digits = 3) => `$${value.toFixed(digits)}`;
const seconds = (value: number) => num(value, 1);
const ms = (call: Call) => Math.round((call.end - call.start) * 1000);
const named = (ids: readonly string[]) => (ids.length > 0 ? ids.join(', ') : L('none', 'không có'));
const list = (ids: readonly string[]) => (ids.length > 0 ? ids.join(', ') : '–');

/** What has been spent once `count` calls are made. */
function bill(run: Run, count: number): StatePanel {
  const calls = run.calls.slice(0, count);
  return {
    id: 'bill',
    title: L('Model calls so far', 'Các lời gọi mô hình tới lúc này'),
    columns: [L('call', 'lời gọi'), L('tokens in', 'token vào'), L('tokens out', 'token ra'), L('cost', 'chi phí'), L('ends after', 'xong sau')],
    rows: [
      ...calls.map((call): Label[] => [WHO[call.who], plain(call.input), plain(call.output), dollars(call.dollars, 4), `${call.end.toFixed(1)} s`]),
      [L('together', 'tổng cộng'), plain(sumOf(calls.map((call) => call.input))), plain(sumOf(calls.map((call) => call.output))), dollars(sumOf(calls.map((call) => call.dollars)), 4), `${Math.max(...calls.map((call) => call.end)).toFixed(1)} s`],
    ],
  };
}

function draftPanel(notes: readonly Note[], show: readonly string[]): StatePanel {
  const faults = faultsOf(notes);
  return {
    id: 'draft',
    title: L('The notes as they stand', 'Bản ghi chú lúc này'),
    columns: [L('what', 'mục'), L('content', 'nội dung')],
    rows: [
      [L('notes', 'số ghi chú'), String(notes.length)],
      [L('missing', 'thiếu'), list(faults.missing)],
      [L('in the words of developers', 'viết theo lời lập trình viên'), list(faults.developer)],
      [L('described twice', 'bị mô tả hai lần'), list(faults.twice)],
      ...notes.filter((note) => show.includes(note.id)).map((note): Label[] => [note.id, textOf(note)]),
    ],
  };
}

const ledger = (): StatePanel => ({
  id: 'ledger',
  title: L('All five designs on the same job', 'Cả năm thiết kế với cùng một việc'),
  columns: [L('design', 'thiết kế'), L('faults left', 'lỗi còn lại'), L('cost', 'chi phí'), L('time', 'thời gian'), 'tokens'],
  rows: DESIGNS.map(({ name, run }): Label[] => [name, String(countOf(faultsOf(lastOf(run)))), dollars(dollarsOf(run)), `${secondsOf(run).toFixed(1)} s`, plain(tokensOf(run))]),
});

const runOf = (id: (typeof DESIGNS)[number]['id']): Run => (DESIGNS.find((design) => design.id === id) ?? DESIGNS[0]).run;
const total = (run: Run) => ({ d: dollars(dollarsOf(run)), s: seconds(secondsOf(run)), n: countOf(faultsOf(lastOf(run))) });

function publish(t: TraceBuilder, from: string, run: Run, detail: LocalizedText): Trace {
  const left = countOf(faultsOf(lastOf(run)));
  t.hop(from, 'page', { status: left === 0 ? 'success' : 'delivered', duration: 1, title: left === 0 ? L('Published without a fault', 'Xuất bản, không còn lỗi') : say('Published with {n} faults', 'Xuất bản, còn {n} lỗi', { n: left }), detail, state: [ledger(), draftPanel(lastOf(run), [])] });
  t.phase(undefined);
  return t.build(
    { ok: left === 0, code: left === 0 ? 'clean' : 'faults', summary: say('{n} faults left, {d} and {s} seconds.', 'Còn {n} lỗi, {d} và {s} giây.', total(run)) },
    { faults: left, seconds: Number(secondsOf(run).toFixed(2)), microDollars: Math.round(dollarsOf(run) * 1e6), tokens: tokensOf(run) },
  );
}

const WATCHED = ['#404', '#407'];

export function oneCall(): Trace {
  const run = runOf('single');
  const nodes = [source, model('writer', LARGE, 300, 150), page(600, 150)];
  const t = traceBuilder({ id: 'ai-pattern-single', title: L('One call', 'Một lời gọi'), nodes, links: join(['changes', 'writer'], ['writer', 'page']), lanes: nodes.map((node) => node.id) });
  t.hop('changes', 'writer', {
    duration: 1,
    title: L('Everything into one request', 'Tất cả vào một yêu cầu'),
    detail: say('The baseline that every other design has to beat: all twelve diffs, {n} tokens, together with the instruction to write notes for customers.', 'Mốc so sánh mà mọi thiết kế khác phải vượt qua: cả mười hai diff, {n} token, cùng chỉ dẫn viết ghi chú cho khách hàng.', { n: num(run.calls[0].input) }),
    state: [{ id: 'changes', nodeId: 'changes', title: L('The changes', 'Các thay đổi'), columns: ['id', L('area', 'mảng'), 'tokens', L('for customers', 'cho khách hàng')], rows: CHANGES.map((change): Label[] => [change.id, change.areas.join(' + '), plain(change.tokens), change.internal ? L('no', 'không') : L('yes', 'có')]) }],
  });
  t.local('writer', {
    duration: ms(run.calls[0]),
    title: L('Read twelve diffs, write notes', 'Đọc mười hai diff, viết ghi chú'),
    detail: say('With more than {m} changes in one request, this writer overlooks the small ones. Two are missing, and nothing in the answer says so. Four notes repeat the words of the developers.', 'Khi có hơn {m} thay đổi trong một yêu cầu, người viết này bỏ sót những thay đổi nhỏ. Thiếu mất hai mục, và không có gì trong câu trả lời cho biết điều đó. Bốn ghi chú lặp lại nguyên lời của lập trình viên.', { m: MANY }),
    state: [bill(run, 1), draftPanel(lastOf(run), WATCHED)],
  });
  return publish(t, 'writer', run, L('Fast and simple. Whether it is good enough depends on who reads the notes. Only what falls short here gives a reason for more machinery.', 'Nhanh và đơn giản. Nó có đủ tốt hay không còn tuỳ ai đọc bản ghi chú. Chỉ chỗ nào chưa đạt ở đây mới là lý do để thêm máy móc.'));
}

/** The first half of two scenarios: extract, check, extract again, write. */
function chainSteps(t: TraceBuilder, run: Run): void {
  const [first, again, write] = run.calls;
  t.phase(L('Extract', 'Trích xuất'));
  t.hop('changes', 'extract', { duration: 1, title: L('Twelve diffs for the small model', 'Mười hai diff cho mô hình nhỏ'), detail: L('Each step gets one narrow task. This one writes a single sentence of facts per change and says whether a customer would notice it.', 'Mỗi bước nhận một việc hẹp. Bước này viết một câu nêu sự thật cho từng thay đổi và cho biết khách hàng có nhận ra nó không.') });
  t.local('extract', { duration: ms(first), title: L('Ten facts for twelve changes', 'Mười câu cho mười hai thay đổi'), detail: L('The small model overlooks the same two small changes as the large one did. The long input is cheap here, because this model costs a tenth per token.', 'Mô hình nhỏ bỏ sót đúng hai thay đổi nhỏ mà mô hình lớn đã bỏ sót. Phần đầu vào dài ở đây lại rẻ, vì mô hình này có giá mỗi token chỉ bằng một phần mười.'), state: [bill(run, 1)] });
  t.phase(L('Check', 'Kiểm tra'));
  t.hop('extract', 'gate', { duration: 1, title: L('A list with ids', 'Một danh sách có id'), detail: L('The output has a fixed form, so code can look at it.', 'Đầu ra có dạng cố định, nên code có thể xem xét nó.') });
  t.local('gate', { status: 'error', duration: 1, title: say('Missing: {ids}', 'Thiếu: {ids}', { ids: list(run.gate) }), detail: L('Comparing two lists of ids needs no model. This check costs nothing, takes no time and is never wrong. It only sees what can be counted, though: the wording is not its business.', 'So hai danh sách id thì không cần mô hình. Bước kiểm tra này không tốn tiền, không mất thời gian và không bao giờ sai. Nhưng nó chỉ thấy thứ đếm được: câu chữ không phải việc của nó.'), state: [{ id: 'gate', nodeId: 'gate', title: L('Compared by code', 'Code so sánh'), rows: [{ label: L('merged changes', 'thay đổi đã merge'), value: String(CHANGES.length) }, { label: L('facts in the list', 'câu trong danh sách'), value: String(CHANGES.length - run.gate.length) }, { label: L('missing', 'thiếu'), value: list(run.gate), changed: true }] }] });
  t.hop('gate', 'extract', { duration: 1, title: L('Only the missing two go back', 'Chỉ trả lại hai mục thiếu'), detail: L('The error stops here instead of travelling on to the reader.', 'Lỗi dừng lại ở đây thay vì đi tiếp tới người đọc.') });
  t.local('extract', { duration: ms(again), title: L('Two more facts', 'Thêm hai câu'), detail: say('With two diffs in front of it, the model overlooks nothing. {n} tokens instead of all twelve diffs again.', 'Chỉ có hai diff trước mặt thì mô hình không bỏ sót gì. {n} token thay vì đọc lại cả mười hai diff.', { n: num(again.input) }), state: [bill(run, 2)] });
  t.hop('extract', 'gate', { duration: 1, status: 'success', title: L('Complete: twelve of twelve', 'Đủ: mười hai trên mười hai'), detail: L('Now the code drops the two changes that customers would not notice.', 'Giờ code loại hai thay đổi mà khách hàng không nhận ra.') });
  t.phase(L('Write', 'Viết'));
  t.hop('gate', 'writer', { duration: 1, title: L('Ten facts, no diffs', 'Mười câu, không có diff'), detail: say('The large model reads {a} tokens instead of {b}.', 'Mô hình lớn đọc {a} token thay vì {b}.', { a: num(write.input), b: num(runOf('single').calls[0].input) }) });
  t.local('writer', { duration: ms(write), title: L('Write ten notes', 'Viết mười ghi chú'), detail: L('Nothing is missing any more. The words of the developers have come through the chain untouched, because no step was asked to look at them.', 'Không còn thiếu mục nào. Lời lẽ của lập trình viên thì đi xuyên qua cả chain mà không ai động tới, vì không bước nào được giao xem xét nó.'), state: [bill(run, 3), draftPanel(run.drafts[0], WATCHED)] });
}

export function chained(): Trace {
  const run = runOf('chain');
  const nodes = [source, model('extract', SMALL, 240, 150), gate(480), model('writer', LARGE, 720, 150), page(960, 150)];
  const t = traceBuilder({ id: 'ai-pattern-chain', title: L('A chain with a check', 'Chain có bước kiểm tra'), nodes, links: join(['changes', 'extract'], ['extract', 'gate'], ['gate', 'writer'], ['writer', 'page']), lanes: nodes.map((node) => node.id) });
  chainSteps(t, run);
  return publish(t, 'writer', run, say('Two faults fewer than the single call for {a} instead of {b}, but {x} seconds instead of {y}: the steps wait for each other.', 'Ít hơn hai lỗi so với một lời gọi, giá {a} thay vì {b}, nhưng mất {x} giây thay vì {y}: các bước phải chờ nhau.', { a: dollars(dollarsOf(run)), b: dollars(dollarsOf(runOf('single'))), x: seconds(secondsOf(run)), y: seconds(secondsOf(runOf('single'))) }));
}

/** What there is to see when the first, the second and the last worker are done. */
const WORKER_NOTES = [
  L('The shortest part is done first, and its notes have to wait: the lead joins them when all are back.', 'Phần ngắn nhất xong trước, và ghi chú của nó phải chờ: điều phối chỉ gộp khi mọi worker đã quay về.'),
  L('No worker has more than eight changes in front of it, so none of them overlooks anything.', 'Không worker nào có quá tám thay đổi trước mặt, nên không ai bỏ sót gì.'),
  L('The three ran side by side. The clock counts the slowest of them, the bill counts all three.', 'Cả ba chạy song song. Đồng hồ tính theo worker chậm nhất, còn hoá đơn tính cả ba.'),
];

export function leadAndWorkers(): Trace {
  const run = runOf('orchestrator');
  const nodes = [source, model('lead', LARGE, 280, 150), model('app', LARGE, 600, 0), model('api', LARGE, 600, 150), model('billing', LARGE, 600, 300), page(280, 320)];
  const t = traceBuilder({ id: 'ai-pattern-orchestrator', title: L('A lead with three workers', 'Một điều phối và ba worker'), nodes, links: join(['changes', 'lead'], ['lead', 'app'], ['lead', 'api'], ['lead', 'billing'], ['lead', 'page']), lanes: nodes.map((node) => node.id) });
  const [plan, ...rest] = run.calls;
  const workers = rest.slice(0, AREAS.length);
  const merge = rest[AREAS.length];
  t.phase(L('Split', 'Chia việc'));
  t.hop('changes', 'lead', { duration: 1, title: L('Twelve titles', 'Mười hai tiêu đề'), detail: L('The lead does not read the diffs. Titles and file names are enough to divide the work.', 'Điều phối không đọc các diff. Tiêu đề và tên file là đủ để chia việc.') });
  t.local('lead', { duration: ms(plan), title: L('Decide on the parts', 'Quyết định các phần'), detail: L('In a fixed workflow the parts are written in the code. Here the model chooses them after looking at the job: this month three areas, next month perhaps five.', 'Trong một workflow cố định, các phần đã được viết sẵn trong code. Ở đây mô hình chọn sau khi xem công việc: tháng này ba mảng, tháng sau có thể là năm.'), state: [bill(run, 1), { id: 'plan', nodeId: 'lead', title: L('The plan', 'Kế hoạch'), columns: [L('area', 'mảng'), L('changes', 'thay đổi')], rows: AREAS.map((area): Label[] => [area, inArea(area).map((change) => change.id).join(', ')]) }] });
  t.phase(L('Work at the same time', 'Làm cùng lúc'));
  for (const area of AREAS) t.hop('lead', area, { duration: 1, title: say('{n} changes', '{n} thay đổi', { n: inArea(area).length }), detail: L('A worker starts with an empty context. It knows only what the lead writes to it, and it opens the diffs of its own part.', 'Worker bắt đầu với context trống. Nó chỉ biết những gì điều phối viết cho nó, và tự mở các diff thuộc phần của mình.') });
  let clock = plan.end;
  for (const [index, done] of [...workers].sort((a, b) => a.end - b.end).entries()) {
    const notes = inArea(done.who as Area).filter((change) => !change.internal).length;
    t.local(done.who, { duration: Math.max(1, Math.round((done.end - clock) * 1000)), title: say('{n} notes after {s} seconds of work', '{n} ghi chú sau {s} giây làm việc', { n: notes, s: seconds(done.end - done.start) }), detail: WORKER_NOTES[index] });
    clock = done.end;
  }
  t.phase(L('Join', 'Gộp lại'));
  for (const area of AREAS) t.hop(area, 'lead', { duration: 1, title: L('Notes come back', 'Ghi chú quay về'), detail: L('Only the notes return, not the diffs. The context of the lead stays small.', 'Chỉ các ghi chú quay về, không phải các diff. Context của điều phối vẫn nhỏ.') });
  t.annotate({ state: [bill(run, 1 + AREAS.length), draftPanel(run.drafts[0], ['#409'])] });
  t.local('lead', { duration: ms(merge), title: L('Remove what two workers wrote', 'Bỏ phần hai worker cùng viết'), detail: L('Change #409 touches the API and billing, so two workers described it. Workers do not see each other. Whatever overlaps or contradicts has to be found here.', 'Thay đổi #409 động tới cả API lẫn billing, nên hai worker cùng mô tả nó. Các worker không nhìn thấy nhau. Phần nào chồng chéo hay mâu thuẫn thì phải được phát hiện ở đây.'), state: [bill(run, run.calls.length), draftPanel(lastOf(run), WATCHED)] });
  return publish(t, 'lead', run, say('For twelve changes the split does not pay: {a} against {b} for the chain, with the same faults left, and planning and joining take {p} of the {s} seconds. With two hundred changes a single call would overlook many more, while this design only adds workers.', 'Với mười hai thay đổi thì chia việc không có lợi: {a} so với {b} của chain, lỗi còn lại như nhau, và riêng lập kế hoạch cùng gộp kết quả đã mất {p} trong {s} giây. Với hai trăm thay đổi, một lời gọi sẽ bỏ sót nhiều hơn hẳn, còn thiết kế này chỉ cần thêm worker.', { a: dollars(dollarsOf(run)), b: dollars(dollarsOf(runOf('chain'))), p: seconds(plan.end - plan.start + merge.end - merge.start), s: seconds(secondsOf(run)) }));
}

/** The rounds of the judge, from call `from` on. */
function judgeSteps(t: TraceBuilder, run: Run, from: number): void {
  let draft = 0;
  for (let index = from; index < run.calls.length; index += 2) {
    const notes = run.drafts[draft];
    const faults = faultsOf(notes);
    const remarks = countOf(faults);
    t.phase(say('Round {n}', 'Vòng {n}', { n: draft + 1 }));
    t.hop('writer', 'judge', { duration: 1, title: L('Draft for review', 'Bản nháp chờ xét'), detail: L('The judge gets the draft, the twelve titles and a rubric: is every change that customers notice there, and does each note say what the customer gets out of it?', 'Giám khảo nhận bản nháp, mười hai tiêu đề và một rubric (bộ tiêu chí chấm): mọi thay đổi khách hàng nhận ra đã có mặt chưa, và mỗi ghi chú có nói khách hàng được gì không?') });
    t.local('judge', {
      status: remarks === 0 ? 'success' : 'error',
      duration: ms(run.calls[index]),
      title: remarks === 0 ? L('Nothing to object', 'Không còn gì để chê') : remarks === 1 ? L('One remark', 'Một nhận xét') : say('{n} remarks', '{n} nhận xét', { n: remarks }),
      detail: remarks === 0 ? L('The loop ends because the criteria are met. A real loop also needs a limit on the number of rounds, because a judge can always find something.', 'Vòng lặp kết thúc vì đã đạt tiêu chí. Vòng lặp thật còn cần giới hạn số vòng, vì giám khảo lúc nào cũng có thể tìm ra điều gì đó.') : say('Missing: {m}. In the words of developers: {d}. A remark names the note and the reason, so that the writer knows what to change.', 'Thiếu: {m}. Viết theo lời lập trình viên: {d}. Mỗi nhận xét nêu ghi chú nào và lý do, để người viết biết phải sửa gì.', { m: named(faults.missing), d: named(faults.developer) }),
      state: [bill(run, index + 1), draftPanel(notes, WATCHED)],
    });
    const rewrite = run.calls[index + 1];
    if (!rewrite) return;
    draft += 1;
    t.hop('judge', 'writer', { duration: 1, title: L('Remarks go back', 'Nhận xét được trả về'), detail: L('The writer sees its draft, the remarks and everything it had read before.', 'Người viết thấy bản nháp của mình, các nhận xét và toàn bộ những gì nó đã đọc trước đó.') });
    t.local('writer', { duration: ms(rewrite), title: say('Draft {n}', 'Bản nháp {n}', { n: draft + 1 }), detail: say('This round sends {n} tokens to the writer. Follow the note about #404 from draft to draft.', 'Vòng này gửi {n} token cho người viết. Hãy theo dõi ghi chú về #404 qua từng bản nháp.', { n: num(rewrite.input) }), state: [bill(run, index + 2), draftPanel(run.drafts[draft], WATCHED)] });
  }
}

export function writerAndJudge(): Trace {
  const run = runOf('evaluator');
  const nodes = [source, model('writer', LARGE, 300, 150), model('judge', LARGE, 620, 150), page(300, 320)];
  const t = traceBuilder({ id: 'ai-pattern-evaluator', title: L('A writer and a judge', 'Người viết và giám khảo'), nodes, links: join(['changes', 'writer'], ['writer', 'judge'], ['writer', 'page']), lanes: nodes.map((node) => node.id) });
  t.hop('changes', 'writer', { duration: 1, title: L('Twelve diffs again', 'Lại mười hai diff'), detail: L('The loop starts with the same single call as the first scenario.', 'Vòng lặp bắt đầu bằng đúng một lời gọi như ở kịch bản đầu tiên.') });
  t.local('writer', { duration: ms(run.calls[0]), title: L('Draft 1', 'Bản nháp 1'), detail: L('Two changes are missing, four notes are in the words of the developers.', 'Thiếu hai thay đổi, bốn ghi chú viết theo lời lập trình viên.'), state: [bill(run, 1), draftPanel(run.drafts[0], WATCHED)] });
  judgeSteps(t, run, 1);
  const writer = sumOf(run.calls.filter((call) => call.who === 'writer').map((call) => call.dollars));
  return publish(t, 'writer', run, say('No fault is left, for {a}: {r} times the single call. The judge is cheap. {w} percent of the money went to the writer, who read all twelve diffs three times. A prompt cache would take the edge off that, and a shorter input would remove it.', 'Không còn lỗi nào, với giá {a}: gấp {r} lần một lời gọi. Giám khảo thì rẻ. {w} phần trăm số tiền là cho người viết, vì phải đọc cả mười hai diff tới ba lần. Prompt cache sẽ giảm bớt khoản này, còn đầu vào ngắn hơn thì xoá hẳn nó.', { a: dollars(dollarsOf(run)), r: num(dollarsOf(run) / dollarsOf(runOf('single')), 1), w: num((writer / dollarsOf(run)) * 100) }));
}

export function together(): Trace {
  const run = runOf('combined');
  const nodes = [source, model('extract', SMALL, 220, 150), gate(440), model('writer', LARGE, 660, 150), model('judge', LARGE, 880, 150), page(660, 320)];
  const t = traceBuilder({ id: 'ai-pattern-combined', title: L('The chain first, then the judge', 'Chain trước, giám khảo sau'), nodes, links: join(['changes', 'extract'], ['extract', 'gate'], ['gate', 'writer'], ['writer', 'judge'], ['writer', 'page']), lanes: nodes.map((node) => node.id) });
  chainSteps(t, run);
  judgeSteps(t, run, 3);
  return publish(t, 'writer', run, say('No fault is left, for {a}, about the price of the single call. The loop now turns over ten sentences instead of twelve diffs. What it costs is time: {s} seconds, the slowest of the five.', 'Không còn lỗi nào, với giá {a}, xấp xỉ giá một lời gọi. Vòng lặp giờ chỉ quay trên mười câu thay vì mười hai diff. Cái giá phải trả là thời gian: {s} giây, chậm nhất trong năm thiết kế.', { a: dollars(dollarsOf(run)), s: seconds(secondsOf(run)) }));
}
