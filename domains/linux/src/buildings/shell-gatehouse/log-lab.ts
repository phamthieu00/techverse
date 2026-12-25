import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { awkNumber, field, fields, serverErrorsByPath, SHOP_LOG, sortLines, sortNumeric, sortNumericReverse, sortUnique, uniqCount } from './textkit';

/**
 * Lab: build the pipeline that answers one question about an access log. Each
 * stage is chosen separately and really runs over the lines, so a wrong
 * pattern, a greedy regex or a missing sort shows up as wrong numbers rather
 * than as an error message, exactly as it does in a terminal.
 */

const LOG = '/var/log/nginx/access.log';
const TOP = 3;

interface Stage {
  /** The command as typed, without the leading pipe. */
  command: string;
  run: (lines: readonly string[]) => string[];
}

export const FILTERS = {
  all: { command: `cat ${LOG}`, run: (lines) => [...lines] },
  grep500: { command: `grep 500 ${LOG}`, run: (lines) => lines.filter((line) => line.includes('500')) },
  grep50x: { command: `grep ' 50[0-9] ' ${LOG}`, run: (lines) => lines.filter((line) => / 50[0-9] /.test(line)) },
  anchored: { command: `grep -E '" 5[0-9]{2} ' ${LOG}`, run: (lines) => lines.filter((line) => /" 5[0-9]{2} /.test(line)) },
  field: { command: `awk '$9 ~ /^5/' ${LOG}`, run: (lines) => lines.filter((line) => field(line, 9).startsWith('5')) },
} satisfies Record<string, Stage>;

export const EXTRACTS = {
  path: { command: "awk '{print $7}'", run: (lines) => lines.map((line) => field(line, 7)) },
  'path-only': { command: "awk '{print $7}' | cut -d'?' -f1", run: (lines) => lines.map((line) => field(line, 7).split('?')[0] ?? '') },
  greedy: { command: "sed -E 's/.*(\\/api\\/.*) .*/\\1/'", run: (lines) => lines.map((line) => line.replace(/.*(\/api\/.*) .*/, '$1')) },
  ip: { command: "awk '{print $1}'", run: (lines) => lines.map((line) => field(line, 1)) },
} satisfies Record<string, Stage>;

export const GROUPS = {
  uniq: { command: 'uniq -c', run: uniqCount },
  'sort-uniq': { command: 'sort | uniq -c', run: (lines) => uniqCount(sortLines(lines)) },
  'sort-u': { command: 'sort -u', run: sortUnique },
} satisfies Record<string, Stage>;

export const ORDERS = {
  none: { command: '', run: (lines) => [...lines] },
  n: { command: 'sort -n', run: sortNumeric },
  rn: { command: 'sort -rn', run: sortNumericReverse },
} satisfies Record<string, Stage>;

export const TAKES = {
  head: { command: `head -n ${TOP}`, run: (lines) => lines.slice(0, TOP) },
  tail: { command: `tail -n ${TOP}`, run: (lines) => lines.slice(-TOP) },
} satisfies Record<string, Stage>;

function pick<K extends string>(stages: Record<K, Stage>, value: unknown, fallback: K): Stage {
  const key = (Object.keys(stages) as K[]).find((candidate) => candidate === value) ?? fallback;
  return stages[key];
}

function stagesOf(config: LabConfig): { filter: Stage; extract: Stage; group: Stage; order: Stage; take: Stage } {
  return {
    filter: pick(FILTERS, config.filter, 'grep500'),
    extract: pick(EXTRACTS, config.extract, 'path'),
    group: pick(GROUPS, config.group, 'uniq'),
    order: pick(ORDERS, config.order, 'rn'),
    take: pick(TAKES, config.take, 'head'),
  };
}

export function commandLine(config: LabConfig): string {
  const { filter, extract, group, order, take } = stagesOf(config);
  return [filter, extract, group, order, take].map((stage) => stage.command).filter((command) => command !== '').join(' | ');
}

const TRUTH = serverErrorsByPath();
const EXPECTED = TRUTH.slice(0, TOP).map((row) => `${row.count} ${row.path}`);
/** Status 5xx, judged from the status field, which is reliable in this log. */
const isServerError = (line: string) => field(line, 9).startsWith('5');

const NODES: TraceNode[] = [
  { id: 'log', kind: 'storage', label: L('Access log', 'Access log'), caption: LOG, position: { x: 0, y: 160 } },
  { id: 'filter', kind: 'process', label: L('Select lines', 'Chọn dòng'), caption: 'grep / awk', position: { x: 190, y: 160 } },
  { id: 'extract', kind: 'process', label: L('Extract a value', 'Trích giá trị'), caption: 'awk / sed / cut', position: { x: 380, y: 160 } },
  { id: 'group', kind: 'process', label: L('Group and count', 'Gom nhóm và đếm'), caption: 'sort / uniq', position: { x: 570, y: 160 } },
  { id: 'order', kind: 'process', label: L('Order and cut', 'Sắp xếp và cắt'), caption: 'sort / head / tail', position: { x: 760, y: 160 } },
  { id: 'screen', kind: 'user', label: L('Your terminal', 'Terminal của bạn'), position: { x: 950, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'log-filter', a: 'log', b: 'filter', label: 'read()' },
  { id: 'filter-extract', a: 'filter', b: 'extract', label: 'pipe' },
  { id: 'extract-group', a: 'extract', b: 'group', label: 'pipe' },
  { id: 'group-order', a: 'group', b: 'order', label: 'pipe' },
  { id: 'order-screen', a: 'order', b: 'screen', label: 'stdout' },
];

function peek(id: string, nodeId: string, title: LocalizedText, lines: readonly string[], limit = 6): StatePanel {
  const rows = lines.slice(0, limit).map((line) => [line]);
  if (lines.length > limit) rows.push(['…']);
  return { id, nodeId, title, rows: rows.length > 0 ? rows : [['(no output)']] };
}

function simulateLog(config: LabConfig): Trace {
  const stages = stagesOf(config);
  const selected = stages.filter.run(SHOP_LOG);
  const values = stages.extract.run(selected);
  const grouped = stages.group.run(values);
  const output = stages.take.run(stages.order.run(grouped));

  const falseHits = selected.filter((line) => !isServerError(line)).length;
  const missed = SHOP_LOG.filter(isServerError).length - (selected.length - falseHits);
  const answer = output.map((line) => fields(line).join(' '));
  const ok = answer.join('\n') === EXPECTED.join('\n');

  const t = traceBuilder({ id: 'linux-ask-the-log', title: L('Which paths fail most?', 'Đường dẫn nào lỗi nhiều nhất?'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
  t.phase(L('The question', 'Câu hỏi'));
  t.local('screen', {
    title: L('Run the pipeline', 'Chạy pipeline'),
    detail: L('Bash starts every stage at once and connects them with pipes. Nothing checks whether the stages make sense together.', 'Bash khởi động mọi tầng cùng lúc và nối chúng bằng pipe. Không có gì kiểm tra xem các tầng ghép lại có hợp lý hay không.'),
    state: [{ id: 'command', nodeId: 'screen', title: L('Your command', 'Lệnh của bạn'), rows: [[`$ ${commandLine(config)}`]] }],
  });
  t.phase(L('Select', 'Chọn'));
  t.hop('log', 'filter', { title: L(`${SHOP_LOG.length} lines read`, `Đọc ${SHOP_LOG.length} dòng`), detail: L('One hour of requests, one line each, in nginx\'s `combined` format.', 'Một giờ request, mỗi request một dòng, theo định dạng `combined` của nginx.'), state: [peek('raw', 'log', same(`head -n 3 ${LOG}`), SHOP_LOG, 3)] });
  t.hop('filter', 'extract', {
    status: falseHits > 0 || missed > 0 ? 'error' : 'success',
    title: L(`${selected.length} lines selected`, `Chọn được ${selected.length} dòng`),
    detail:
      falseHits > 0 || missed > 0
        ? L(`${falseHits} of them are not server errors, and ${missed} server errors were left behind. The pattern matched text, not the status field.`, `Trong đó ${falseHits} dòng không phải lỗi server, và ${missed} lỗi server bị bỏ sót. Mẫu tìm kiếm khớp với chữ trong dòng, không phải với trường status.`)
        : L('Every line is a 5xx answer, and no 5xx answer is missing.', 'Mọi dòng đều là câu trả lời 5xx, và không thiếu câu trả lời 5xx nào.'),
    state: [peek('selected', 'filter', L('First lines that are not 5xx, if any', 'Các dòng đầu tiên không phải 5xx, nếu có'), selected.filter((line) => !isServerError(line)), 3)],
  });
  t.phase(L('Extract and count', 'Trích và đếm'));
  const distinct = new Set(values).size;
  t.hop('extract', 'group', {
    title: L(`${distinct} distinct values`, `${distinct} giá trị khác nhau`),
    detail: L('Whatever text comes out here is what gets counted. Two spellings of the same path are two different values.', 'Chữ nào đi ra ở đây thì chữ đó được đếm. Hai cách viết của cùng một đường dẫn là hai giá trị khác nhau.'),
    state: [peek('values', 'extract', L('Values, in log order', 'Các giá trị, theo thứ tự trong log'), values)],
  });
  t.hop('group', 'order', {
    title: L(`${grouped.length} groups`, `${grouped.length} nhóm`),
    detail:
      grouped.length > distinct
        ? L(`There are more groups than distinct values (${distinct}). uniq compares each line only with the one before it, so equal lines that are apart are counted separately.`, `Số nhóm nhiều hơn số giá trị khác nhau (${distinct}). uniq chỉ so mỗi dòng với dòng ngay trước nó, nên các dòng giống nhau mà nằm cách xa sẽ bị đếm riêng.`)
        : L('One group per distinct value.', 'Mỗi giá trị khác nhau là một nhóm.'),
    state: [peek('groups', 'group', L('Groups', 'Các nhóm'), grouped)],
  });
  t.phase(L('Answer', 'Câu trả lời'));
  t.hop('order', 'screen', {
    status: ok ? 'success' : 'error',
    title: ok ? L('The right three, worst first', 'Đúng ba đường dẫn, nặng nhất đứng đầu') : L('A tidy answer, and a wrong one', 'Một câu trả lời gọn gàng, và sai'),
    detail: ok
      ? L('These are the numbers you would get by counting the requests by hand.', 'Đây đúng là những con số bạn có được nếu tự đếm từng request.')
      : L('Every stage exited 0 and nothing was printed on stderr. Only comparing with a second count shows that something is off.', 'Mọi tầng đều thoát với 0 và không có gì in ra stderr. Chỉ khi so với một cách đếm khác mới thấy có gì đó sai.'),
    state: [peek('output', 'screen', L('Output', 'Kết quả'), output)],
  });
  return t.build(
    { ok, code: ok ? 'answered' : 'wrong-answer', summary: ok ? same(answer.join(' · ')) : L(`Printed: ${answer.join(' · ') || 'nothing'}. That is not the top ${TOP}.`, `In ra: ${answer.join(' · ') || 'không có gì'}. Đó không phải ${TOP} đường dẫn đứng đầu.`) },
    { falseHits, missed, groups: grouped.length, distinct, answer: answer.join('\n'), commandStatus: 0 },
  );
}

function evaluateLog(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const answer = String(facts.answer ?? '').split('\n');
  const pathOf = (row: string) => row.slice(row.indexOf(' ') + 1);
  const paths = answer.map(pathOf);
  const expectedPaths = EXPECTED.map(pathOf);
  return [
    { id: 'only-5xx', label: L('Every counted line is a 5xx answer', 'Mọi dòng được đếm đều là câu trả lời 5xx'), passed: facts.falseHits === 0, detail: L(`${String(facts.falseHits)} other lines got in`, `${String(facts.falseHits)} dòng khác lọt vào`) },
    { id: 'all-5xx', label: L('No 5xx answer is left out', 'Không bỏ sót câu trả lời 5xx nào'), passed: facts.missed === 0, detail: L(`${String(facts.missed)} missed`, `Sót ${String(facts.missed)}`) },
    { id: 'paths', label: L('The three worst paths are listed, without query strings', 'Liệt kê đúng ba đường dẫn lỗi nhiều nhất, không kèm query string'), passed: expectedPaths.every((path) => paths.includes(path)), detail: same(paths.join(' · ')) },
    { id: 'counts', label: L('Each count is right', 'Số đếm của từng dòng đều đúng'), passed: EXPECTED.every((row) => answer.includes(row)), detail: same(answer.map((row) => String(awkNumber(row))).join(' · ')) },
    { id: 'order', label: L('The worst path comes first', 'Đường dẫn lỗi nhiều nhất đứng đầu'), passed: answer[0] === EXPECTED[0], detail: same(answer[0] ?? '') },
  ];
}

const optionsFrom = (stages: Record<string, Stage>, empty: LocalizedText) => Object.entries(stages).map(([value, stage]) => ({ value, label: stage.command === '' ? empty : same(stage.command) }));
const NOTHING = L('(leave this stage out)', '(bỏ tầng này)');

export const logLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Print the three paths with the most 5xx answers in the last hour, with their counts, worst first. Query strings do not matter.', 'In ra ba đường dẫn có nhiều câu trả lời 5xx nhất trong giờ vừa qua, kèm số đếm, nặng nhất đứng đầu. Không quan tâm query string.'),
  brief: L(
    `The shop has been throwing errors since 14:00 and somebody asks: which endpoints? You have \`${LOG}\`, ${SHOP_LOG.length} lines in nginx's \`combined\` format, and a pipeline with five stages to fill in. Every combination runs and exits 0, so the exit status will not tell you whether the answer is right. Watch how many lines and groups leave each stage.`,
    `Cửa hàng liên tục báo lỗi từ 14:00 và có người hỏi: lỗi ở endpoint nào? Bạn có \`${LOG}\`, ${SHOP_LOG.length} dòng theo định dạng \`combined\` của nginx, và một pipeline năm tầng cần điền. Tổ hợp nào cũng chạy và thoát với 0, nên exit status không cho biết câu trả lời có đúng không. Hãy để ý mỗi tầng cho ra bao nhiêu dòng và bao nhiêu nhóm.`,
  ),
  params: [
    { id: 'filter', kind: 'select', label: L('1. Select the lines', '1. Chọn các dòng'), help: L('In `combined`, awk sees the status as `$9` and the path as `$7`.', 'Trong `combined`, awk thấy status là `$9` và đường dẫn là `$7`.'), options: optionsFrom(FILTERS, NOTHING), default: 'grep500' },
    { id: 'extract', kind: 'select', label: L('2. Extract what to count', '2. Trích thứ cần đếm'), options: optionsFrom(EXTRACTS, NOTHING), default: 'path' },
    { id: 'group', kind: 'select', label: L('3. Group', '3. Gom nhóm'), options: optionsFrom(GROUPS, NOTHING), default: 'uniq' },
    { id: 'order', kind: 'select', label: L('4. Order by count', '4. Sắp theo số đếm'), options: optionsFrom(ORDERS, NOTHING), default: 'rn' },
    { id: 'take', kind: 'select', label: L('5. Keep three', '5. Giữ lại ba dòng'), options: optionsFrom(TAKES, NOTHING), default: 'head' },
  ],
  simulate: simulateLog,
  evaluate: evaluateLog,
};
