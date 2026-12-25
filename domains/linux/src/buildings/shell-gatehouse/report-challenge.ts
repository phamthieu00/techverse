import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { awkNumber, combined, field, fields, interleave, sortLines, sortNumericReverse, uniqCount, type Hit } from './textkit';

/**
 * Challenge: the partner transfer report. nginx writes the basic-auth user
 * name unquoted, so "Blue Harbor" takes two awk fields and pushes everything
 * after it one place to the right: $10 is then the status, and $3 is just
 * "Blue", which is also the first word of another partner. Every program below
 * is executed over the generated log; no total is typed in.
 */

const LOG = '/var/log/nginx/partners.log';
const MIB = 1024 * 1024;

interface Partner {
  user: string;
  ip: string;
  agent: string;
  requests: number;
  bytes: (index: number) => number;
}

const PARTNERS: readonly Partner[] = [
  { user: 'acme', ip: '192.0.2.10', agent: 'curl/8.5.0', requests: 40, bytes: (i) => 6 * MIB + i * 40_961 },
  { user: 'Blue Harbor', ip: '198.51.100.23', agent: 'python-requests/2.32.3', requests: 32, bytes: (i) => 21 * MIB + i * 88_013 },
  { user: 'Blue Kite', ip: '203.0.113.40', agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', requests: 25, bytes: (i) => 9 * MIB + i * 12_289 },
  { user: 'northwind', ip: '192.0.2.77', agent: 'Go-http-client/2.0', requests: 36, bytes: (i) => 3 * MIB + i * 65_537 },
];

const HITS: readonly Hit[] = interleave(
  PARTNERS.flatMap((partner) => Array.from({ length: partner.requests }, (_, i) => ({ user: partner.user, ip: partner.ip, agent: partner.agent, bytes: partner.bytes(i), status: i % 9 === 8 ? 206 : 200, path: `/exports/catalog-${String(1 + (i % 12)).padStart(2, '0')}.csv.gz` }))),
  31,
).map((hit, index) => ({ ...hit, second: 40 + index * 211 }));

const LINES: readonly string[] = HITS.map((hit, index) => combined(hit, `${String(1 + Math.floor((index * 30) / HITS.length)).padStart(2, '0')}/Nov/2026`, 6));

/** `user → bytes`, in the byte order that `sort` prints. */
export type Totals = Map<string, number>;

export const TRUTH: Totals = HITS.reduce<Totals>((totals, hit) => totals.set(hit.user, (totals.get(hit.user) ?? 0) + hit.bytes), new Map());

type FixId = 'locale' | 'from-the-end' | 'guard' | 'json' | 'quotes';

/** One awk program: which key and which amount it takes from a line, or nothing if it skips it. */
type Program = (line: string) => { key: string; bytes: number } | undefined;

const original: Program = (line) => ({ key: field(line, 3), bytes: awkNumber(field(line, 10)) });

const PROGRAMS: Record<FixId, Program> = {
  locale: original,
  'from-the-end': (line) => ({ key: field(line, 3), bytes: awkNumber(field(line, fields(line).length - 2)) }),
  guard: (line) => (/^[0-9]+$/.test(field(line, 9)) ? original(line) : undefined),
  // The log format changes from tomorrow on; November is already written.
  json: original,
  quotes: (line) => {
    const parts = line.split('"');
    const user = (parts[0] ?? '').replace(/^[^ ]+ [^ ]+ /, '').replace(/ \[.*$/, '');
    return { key: user, bytes: awkNumber(field(parts[2] ?? '', 2)) };
  },
};

const PROGRAM_TEXT: Record<FixId | 'original', string[]> = {
  original: [`awk '{ b[$3] += $10 }`, `     END { for (u in b) printf "%s\\t%.0f\\n", u, b[u] }' ${LOG} | sort`],
  locale: ['export LC_ALL=C', `awk '{ b[$3] += $10 }`, `     END { for (u in b) printf "%s\\t%.0f\\n", u, b[u] }' ${LOG} | sort`],
  'from-the-end': [`awk '{ b[$3] += $(NF-2) }`, `     END { for (u in b) printf "%s\\t%.0f\\n", u, b[u] }' ${LOG} | sort`],
  guard: [`awk '$9 ~ /^[0-9]+$/ { b[$3] += $10 }`, `     END { for (u in b) printf "%s\\t%.0f\\n", u, b[u] }' ${LOG} | sort`],
  json: [`awk '{ b[$3] += $10 }`, `     END { for (u in b) printf "%s\\t%.0f\\n", u, b[u] }' ${LOG} | sort`],
  quotes: [
    `awk -F'"' '{ user = $1; sub(/^[^ ]+ [^ ]+ /, "", user); sub(/ \\[.*$/, "", user)`,
    '             split($3, s, " "); b[user] += s[2] }',
    `     END { for (u in b) printf "%s\\t%.0f\\n", u, b[u] }' ${LOG} | sort`,
  ],
};

export function runReport(program: Program): Totals {
  const totals: Totals = new Map();
  for (const line of LINES) {
    const row = program(line);
    if (row) totals.set(row.key, (totals.get(row.key) ?? 0) + row.bytes);
  }
  return totals;
}

const print = (totals: Totals) => sortLines([...totals].map(([user, bytes]) => `${user}\t${bytes}`));
const sum = (totals: Totals) => [...totals.values()].reduce((total, bytes) => total + bytes, 0);
const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(2);

// --- Diagnostics -----------------------------------------------------------------------------

const reportOutput = () => ['$ ./partner-report.sh; echo "status $?"', ...print(runReport(original)), 'status 0'].join('\n');
const scriptText = () => ['$ cat partner-report.sh', '#!/usr/bin/env bash', 'set -euo pipefail', '# partner, bytes sent in November', ...PROGRAM_TEXT.original].join('\n');

/** `$3` of `" 200 5123 "` is the size: the pattern is anchored on the quote that ends the request. */
function controlTotal(): string {
  const matches = LINES.map((line) => /" [0-9]{3} [0-9]+ "/.exec(line)?.[0] ?? '');
  const total = matches.reduce((all, match) => all + awkNumber(field(match, 3)), 0);
  return [`$ grep -oE '" [0-9]{3} [0-9]+ "' ${LOG} | awk '{ t += $3 } END { printf "%.0f\\n", t }'`, String(total), '$ ./partner-report.sh | awk \'{ t += $NF } END { printf "%.0f\\n", t }\'', String(sum(runReport(original)))].join('\n');
}

const ninthField = () => [`$ awk '{ print $9 }' ${LOG} | sort | uniq -c | sort -rn`, ...sortNumericReverse(uniqCount(sortLines(LINES.map((line) => field(line, 9)))))].join('\n');
const fieldCounts = () => [`$ awk '{ print $3, NF }' ${LOG} | sort | uniq -c`, ...uniqCount(sortLines(LINES.map((line) => `${field(line, 3)} ${fields(line).length}`)))].join('\n');

function firstOfEach(): string {
  const rows = PARTNERS.flatMap((partner) => LINES.filter((line) => line.startsWith(`${partner.ip} `)).slice(0, 1));
  return [`$ awk '!seen[$1]++' ${LOG}`, ...LINES.filter((line) => rows.includes(line))].join('\n');
}

// --- Trace -----------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'log', kind: 'storage', label: same('partners.log'), caption: L(`${LINES.length} lines, November`, `${LINES.length} dòng, tháng 11`), position: { x: 0, y: 160 } },
  { id: 'awk', kind: 'process', label: same('awk'), caption: 'partner-report.sh', position: { x: 240, y: 160 } },
  { id: 'report', kind: 'storage', label: L('Report', 'Báo cáo'), caption: L('bytes per partner', 'số byte theo đối tác'), position: { x: 480, y: 160 } },
  { id: 'billing', kind: 'user', label: L('Billing', 'Bộ phận tính cước'), caption: L('sends the invoices', 'gửi hoá đơn'), position: { x: 720, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'log-awk', a: 'log', b: 'awk', label: 'read()' },
  { id: 'awk-report', a: 'awk', b: 'report', label: '| sort' },
  { id: 'report-billing', a: 'report', b: 'billing', label: L('monthly', 'hằng tháng') },
];

function splitPanel(id: string, line: string): StatePanel {
  return { id, nodeId: 'awk', title: L('How awk splits the start of this line', 'awk tách phần đầu dòng này ra sao'), columns: [L('field', 'trường'), L('text', 'nội dung')], rows: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => [`$${n}`, field(line, n)]) };
}

function sampleStep(t: ReturnType<typeof traceBuilder>, user: string, program: Program, id: string): void {
  const index = HITS.findIndex((hit) => hit.user === user);
  const line = LINES[index] ?? '';
  const hit = HITS[index];
  const row = program(line);
  const right = row !== undefined && hit !== undefined && row.key === hit.user && row.bytes === hit.bytes;
  t.hop('log', 'awk', {
    status: right ? 'success' : 'error',
    title: row ? L(`A line from ${user}: "${row.key}" gets ${row.bytes}`, `Một dòng của ${user}: "${row.key}" được cộng ${row.bytes}`) : L(`A line from ${user}: skipped`, `Một dòng của ${user}: bị bỏ qua`),
    detail: right
      ? L('The partner and the size are the ones nginx meant.', 'Tên đối tác và kích thước đúng như nginx đã ghi.')
      : L(`nginx sent ${hit?.bytes ?? 0} bytes to ${user}. The program took something else, without a word.`, `nginx đã gửi ${hit?.bytes ?? 0} byte cho ${user}. Chương trình lấy một thứ khác mà không báo gì.`),
    state: [splitPanel(id, line)],
  });
}

function reportTrace(program: Program, fix?: FixId): Trace {
  const totals = runReport(program);
  const wrong = [...TRUTH].filter(([user, bytes]) => totals.get(user) !== bytes).map(([user]) => user);
  const ok = wrong.length === 0 && totals.size === TRUTH.size;
  const t = traceBuilder({ id: `linux-partner-report${fix ? `-${fix}` : ''}`, title: L('The report whose numbers are quietly wrong', 'Bản báo cáo sai số mà không ai hay'), nodes: NODES, links: LINKS, lanes: ['log', 'awk', 'report', 'billing'] });
  t.phase(L('Read November', 'Đọc tháng 11'));
  t.local('awk', { title: fix ? L('The script after your change', 'Script sau khi bạn sửa') : L('The script as it is', 'Script hiện tại'), detail: L('It runs over the log of last month, which is already on disk.', 'Nó chạy trên log của tháng trước, đã nằm sẵn trên đĩa.'), state: [{ id: 'script', nodeId: 'awk', title: same('partner-report.sh'), rows: PROGRAM_TEXT[fix ?? 'original'].map((line) => [line]) }] });
  sampleStep(t, 'acme', program, 'split-acme');
  sampleStep(t, 'Blue Harbor', program, 'split-harbor');
  sampleStep(t, 'Blue Kite', program, 'split-kite');
  t.phase(L('Add up', 'Cộng dồn'));
  t.hop('awk', 'report', { title: L(`${totals.size} rows, ${gib(sum(totals))} GiB`, `${totals.size} dòng, ${gib(sum(totals))} GiB`), detail: L('awk exits 0, sort exits 0, and stderr is empty.', 'awk thoát với 0, sort thoát với 0, và stderr trống.'), state: [{ id: 'report', nodeId: 'report', title: L('Report', 'Báo cáo'), rows: print(totals).map((line) => [line.replace('\t', '  ')]) }] });
  t.phase(L('Check against nginx', 'Đối chiếu với nginx'));
  t.hop('report', 'billing', {
    status: ok ? 'success' : 'error',
    title: ok ? L('Every partner matches', 'Mọi đối tác đều khớp') : L(`Wrong or missing: ${wrong.join(', ')}`, `Sai hoặc thiếu: ${wrong.join(', ')}`),
    detail: L(`nginx sent ${gib(sum(TRUTH))} GiB in total; the report accounts for ${gib(sum(totals))} GiB.`, `nginx đã gửi tổng cộng ${gib(sum(TRUTH))} GiB; báo cáo chỉ tính được ${gib(sum(totals))} GiB.`),
    state: [{ id: 'compare', nodeId: 'billing', title: L('Report against what was sent', 'Báo cáo so với số đã gửi'), columns: [L('partner', 'đối tác'), L('sent', 'đã gửi'), L('in the report', 'trong báo cáo')], rows: [...TRUTH].map(([user, bytes]) => [user, String(bytes), totals.has(user) ? String(totals.get(user)) : L('missing', 'thiếu')]) }],
  });
  return t.build(
    { ok, code: ok ? 'reconciled' : 'quietly-wrong', summary: ok ? L(`All ${TRUTH.size} partners reconcile with the log.`, `Cả ${TRUTH.size} đối tác đều khớp với log.`) : L(`${wrong.length} of ${TRUTH.size} partners are wrong, and ${gib(sum(TRUTH) - sum(totals))} GiB is unaccounted for.`, `${wrong.length} trên ${TRUTH.size} đối tác bị sai, và ${gib(sum(TRUTH) - sum(totals))} GiB không biết đi đâu.`) },
    { wrongPartners: wrong.length, reported: sum(totals), sent: sum(TRUTH) },
  );
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  locale: L('LC_ALL=C makes the order of the output predictable, which is worth having, but no amount changed. The order was never the problem: awk adds up the wrong column before sort sees anything.', 'LC_ALL=C làm thứ tự output ổn định, điều đó đáng có, nhưng không con số nào thay đổi. Thứ tự chưa bao giờ là vấn đề: awk đã cộng nhầm cột trước khi sort thấy bất cứ thứ gì.'),
  'from-the-end': L('Counting from the end skips the user name, but the user agent is at the end, and it contains spaces too. For a browser `$(NF-2)` is a piece of the agent, `10.0;`, which awk adds as 10. And `$3` is still only "Blue".', 'Đếm từ cuối dòng thì tránh được tên người dùng, nhưng user agent lại nằm ở cuối và cũng chứa dấu cách. Với trình duyệt, `$(NF-2)` là một mẩu của user agent, `10.0;`, và awk cộng nó như số 10. Còn `$3` vẫn chỉ là "Blue".'),
  guard: L('The guard notices the shifted lines and then throws them away. "Blue" is gone from the report and two partners are not billed at all. Checking the shape of a line is right, but a line that fails the check must be reported, not dropped.', 'Điều kiện này nhận ra các dòng bị lệch rồi vứt chúng đi. "Blue" biến mất khỏi báo cáo và hai đối tác không bị tính cước gì cả. Kiểm tra hình dạng của dòng là đúng, nhưng dòng không qua được thì phải báo ra chứ không được lặng lẽ bỏ.'),
  json: L('One JSON object per line with `escape=json` is the right format from tomorrow on, and `jq` will never confuse a space with a separator. It does nothing for the lines of November, which are already written in the old format, and those are the ones to be invoiced.', 'Mỗi dòng một object JSON với `escape=json` là định dạng đúng kể từ ngày mai, và `jq` sẽ không bao giờ nhầm dấu cách với dấu phân cách. Nhưng nó không giúp gì cho các dòng của tháng 11 đã ghi theo định dạng cũ, mà đó mới là phần phải xuất hoá đơn.'),
  quotes: L('Splitting on the double quote gives pieces that cannot shift: nginx escapes a quote inside a variable as `\\x22`, so the third piece always holds the status and the size. The user name is what stands between the second blank and ` [`. All four partners now match the control total.', 'Tách theo dấu nháy kép cho ra các mảnh không thể bị lệch: nginx escape dấu nháy bên trong biến thành `\\x22`, nên mảnh thứ ba luôn chứa status và kích thước. Tên người dùng là phần nằm giữa dấu cách thứ hai và ` [`. Cả bốn đối tác giờ đều khớp với tổng đối chứng.'),
};

const FIX_IDS = Object.keys(PROGRAMS) as FixId[];

const FIX_LABEL: Record<FixId, LocalizedText> = {
  locale: L('Add `export LC_ALL=C` at the top, so that sort and awk use the same rules on every machine', 'Thêm `export LC_ALL=C` ở đầu script, để sort và awk dùng cùng quy tắc trên mọi máy'),
  'from-the-end': L('Count fields from the end of the line: `b[$3] += $(NF-2)`', 'Đếm trường từ cuối dòng: `b[$3] += $(NF-2)`'),
  guard: L('Skip malformed lines: `$9 ~ /^[0-9]+$/ { b[$3] += $10 }`', 'Bỏ qua các dòng sai dạng: `$9 ~ /^[0-9]+$/ { b[$3] += $10 }`'),
  json: L('Change `log_format` to JSON with `escape=json` and reload nginx', 'Đổi `log_format` sang JSON với `escape=json` rồi reload nginx'),
  quotes: L("Split on the quotes: `awk -F'\"'`, take the user from the first piece and the size from the third", "Tách theo dấu nháy: `awk -F'\"'`, lấy tên người dùng từ mảnh đầu và kích thước từ mảnh thứ ba"),
};

export const quietReport: ChallengeDefinition = {
  brief: L(
    'Partners download catalog exports through nginx with basic authentication, and are billed for the bytes they receive. A ten-year-old script adds them up from the access log every month. It has never failed. Two partners joined in November, Blue Harbor and Blue Kite, and today billing asks who "Blue" is and why the busiest partner of the month owes almost nothing.',
    'Các đối tác tải file catalog qua nginx bằng basic authentication và bị tính tiền theo số byte nhận được. Một script đã mười năm tuổi cộng số byte đó từ access log mỗi tháng. Nó chưa từng báo lỗi. Tháng 11 có hai đối tác mới, Blue Harbor và Blue Kite, và hôm nay bộ phận tính cước hỏi "Blue" là ai, và vì sao đối tác tải nhiều nhất tháng lại gần như không nợ gì.',
  ),
  objective: L('The report for November lists all four partners, each with exactly the bytes nginx sent them.', 'Báo cáo tháng 11 liệt kê đủ bốn đối tác, mỗi đối tác đúng bằng số byte nginx đã gửi cho họ.'),
  symptom: () => reportTrace(original),
  diagnostics: [
    { id: 'report', label: L('Run the report', 'Chạy báo cáo'), command: './partner-report.sh', run: reportOutput },
    { id: 'script', label: L('Read the script', 'Đọc script'), command: 'cat partner-report.sh', run: scriptText },
    { id: 'control', label: L('Total bytes, counted another way', 'Tổng số byte, đếm theo cách khác'), command: `grep -oE '" [0-9]{3} [0-9]+ "' ${LOG} | awk …`, run: controlTotal },
    { id: 'ninth', label: L('What is in field 9?', 'Trường số 9 chứa gì?'), command: "awk '{ print $9 }' | sort | uniq -c", run: ninthField },
    { id: 'nf', label: L('Fields per line, by name', 'Số trường mỗi dòng, theo tên'), command: "awk '{ print $3, NF }' | sort | uniq -c", run: fieldCounts },
    { id: 'sample', label: L('The first line of each address', 'Dòng đầu tiên của mỗi địa chỉ'), command: "awk '!seen[$1]++'", run: firstOfEach },
  ],
  fixes: FIX_IDS.map((id) => ({ id, label: FIX_LABEL[id] })),
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: reportTrace(original), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const trace = reportTrace(PROGRAMS[fix], fix);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix] };
  },
  hints: [
    L('A report can be checked without understanding it. Is the sum of its rows the number of bytes nginx sent?', 'Có thể kiểm tra một báo cáo mà chưa cần hiểu nó. Tổng các dòng của nó có bằng số byte nginx đã gửi không?'),
    L('Field 9 should be a status code on every line. On which lines is it something else, and what do their user names have in common?', 'Trường 9 đáng lẽ phải là mã status trên mọi dòng. Ở những dòng nào nó là thứ khác, và tên người dùng của chúng có điểm gì chung?'),
    L('Blanks separate fields, but they also occur inside values. Which character in this format can never occur inside a value?', 'Dấu cách phân tách các trường, nhưng cũng xuất hiện bên trong giá trị. Ký tự nào trong định dạng này không bao giờ xuất hiện bên trong một giá trị?'),
  ],
  solution: L(
    'awk splits on blanks, and nginx writes `$remote_user` without quotes. "Blue Harbor" therefore fills `$3` and `$4`, and everything after it moves one field to the right: `$10` becomes the status code, so each download counted as 200 or 206 bytes, and both new partners were added up under "Blue". Nothing failed, because adding the wrong column is not an error. Split on a character that cannot occur inside a value (here the double quote, which nginx escapes), and take the user name by its position between fixed text. Then add the two habits that would have caught it in the first month: compare the sum with an independent total, and stop with an error when a line does not have the expected shape. For new logs, write JSON and read it with `jq`.',
    'awk tách theo dấu cách, còn nginx ghi `$remote_user` không có dấu nháy. Vì thế "Blue Harbor" chiếm cả `$3` lẫn `$4`, và mọi thứ sau nó dịch sang phải một trường: `$10` trở thành mã status, nên mỗi lượt tải chỉ được tính 200 hoặc 206 byte, và cả hai đối tác mới bị cộng chung dưới tên "Blue". Không có gì báo lỗi, vì cộng nhầm cột không phải là lỗi. Hãy tách theo một ký tự không thể xuất hiện bên trong giá trị (ở đây là dấu nháy kép, vốn được nginx escape), và lấy tên người dùng theo vị trí giữa các phần chữ cố định. Rồi thêm hai thói quen mà nếu có thì đã phát hiện lỗi ngay tháng đầu: so tổng với một con số đếm độc lập, và dừng lại báo lỗi khi một dòng không có hình dạng như mong đợi. Với log mới, hãy ghi JSON và đọc bằng `jq`.',
  ),
};
