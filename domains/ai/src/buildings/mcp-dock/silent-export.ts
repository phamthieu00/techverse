import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { requestPacket } from './dock-trace';
import { META, modernRequest, readStdout, serialize, type RpcRequest, type RpcResult, type StdoutLine } from './protocol';

/**
 * Challenge: an MCP tool that works for small projects and times out for the
 * one big one. The server finishes in under two seconds and does write its
 * response, but its progress text goes to stdout without a newline, so the
 * response shares a line with it. That line is not JSON, the client skips it,
 * and the host waits for an answer that has already gone by.
 *
 * The bytes on stdout are built here and then read back with the same
 * line-by-line parser the client uses, so the symptom, the diagnostics and
 * every fix are computed.
 */

const SERVER = { name: 'nimbus-reports', version: '2.3.0' };
const TOOL = 'export_tickets';
const MONTH = '2026-11';
const PAGE = 500;
const PAGE_MS = 420;
const WRITE_CSV_MS = 90;
const START_MS = (9 * 3600 + 12 * 60 + 4) * 1000 + 310;

export const PROJECTS = { beacon: 212, orbit: 480, acme: 1840 } as const;
export type Project = keyof typeof PROJECTS;

export interface Setup {
  /** Where the export reports its progress. */
  progress: 'stdout-fragment' | 'stdout-line' | 'stderr';
  /** Rows the tool is allowed to export; null means all of them. */
  rowCap: number | null;
  timeoutMs: number;
  /** Restarts the server and calls again this many times after a timeout. */
  retries: number;
}

export const PRODUCTION: Setup = { progress: 'stdout-fragment', rowCap: null, timeoutMs: 60_000, retries: 0 };

const FIXES: Record<string, Setup> = {
  'longer-timeout': { ...PRODUCTION, timeoutMs: 300_000 },
  'restart-retry': { ...PRODUCTION, retries: 2 },
  'cap-rows': { ...PRODUCTION, rowCap: PAGE },
  'progress-newline': { ...PRODUCTION, progress: 'stdout-line' },
  'progress-stderr': { ...PRODUCTION, progress: 'stderr' },
};

// --- The server process -------------------------------------------------------------------------

export interface ServerRun {
  project: Project;
  total: number;
  rows: number;
  workMs: number;
  request: RpcRequest;
  response: RpcResult;
  stdout: string;
  stderr: string[];
}

export const callFor = (id: number, project: Project): RpcRequest => modernRequest(id, 'tools/call', { name: TOOL, arguments: { project, month: MONTH } });

/** Runs `export_tickets` once and captures both output streams. */
export function runServer(setup: Setup, project: Project, id: number): ServerRun {
  const total = PROJECTS[project];
  const target = setup.rowCap === null ? total : Math.min(total, setup.rowCap);
  const stderr: string[] = [`tools/call id=${id} ${TOOL} project=${project} month=${MONTH}`];
  let stdout = '';
  let rows = 0;
  let workMs = 0;
  while (rows < target) {
    rows = Math.min(target, rows + PAGE);
    workMs += PAGE_MS;
    if (target > PAGE) {
      const text = `fetched ${rows}/${target}`;
      if (setup.progress === 'stdout-fragment') stdout += `\r${text}`;
      if (setup.progress === 'stdout-line') stdout += `${text}\n`;
      if (setup.progress === 'stderr') stderr.push(text);
    }
  }
  workMs += WRITE_CSV_MS;
  const file = `exports/${project}-${MONTH}.csv`;
  const response: RpcResult = { jsonrpc: '2.0', id, result: { resultType: 'complete', content: [{ type: 'text', text: `Exported ${rows} tickets to ${file}` }], isError: false, _meta: { [META.server]: SERVER } } };
  stdout += serialize(response);
  stderr.push(`tools/call id=${id} done rows=${rows} of ${total} in ${workMs} ms, response written`);
  return { project, total, rows, workMs, request: callFor(id, project), response, stdout, stderr };
}

// --- The host's client -------------------------------------------------------------------------

export interface HostCall {
  run: ServerRun;
  lines: StdoutLine[];
  /** Did a message with the request's id come out of the parser? */
  answered: boolean;
  /** Lines on stdout that are not MCP messages. */
  junk: number;
  waitedMs: number;
}

/** Reads the server's stdout line by line, skips what is not JSON, and waits for the matching id. */
export function hostCall(setup: Setup, project: Project, id: number): HostCall {
  const run = runServer(setup, project, id);
  const lines = readStdout(run.stdout);
  const answered = lines.some(({ message }) => message !== null && 'id' in message && message.id === id);
  return { run, lines, answered, junk: lines.filter((line) => line.message === null).length, waitedMs: answered ? run.workMs : setup.timeoutMs };
}

export interface Incident {
  setup: Setup;
  attempts: HostCall[];
  answered: boolean;
  complete: boolean;
  junk: number;
  waitedMs: number;
  ok: boolean;
}

export function simulate(setup: Setup): Incident {
  const attempts: HostCall[] = [];
  for (let attempt = 0; attempt <= setup.retries; attempt += 1) {
    const call = hostCall(setup, 'acme', 7 + attempt);
    attempts.push(call);
    if (call.answered) break;
  }
  const last = attempts[attempts.length - 1] as HostCall;
  const answered = last.answered;
  const complete = answered && last.run.rows === last.run.total;
  const junk = last.junk;
  return { setup, attempts, answered, complete, junk, waitedMs: attempts.reduce((sum, call) => sum + call.waitedMs, 0), ok: complete && junk === 0 };
}

// --- Trace -------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('User', 'Người dùng'), caption: L('support lead', 'trưởng nhóm hỗ trợ'), position: { x: 0, y: 140 } },
  { id: 'host', kind: 'process', label: L('Host and its client', 'Host và client của nó'), caption: 'desk-host', position: { x: 260, y: 140 } },
  { id: 'server', kind: 'server', label: L('Reports server', 'Server báo cáo'), caption: 'nimbus-reports · stdio', position: { x: 560, y: 140 } },
  { id: 'log', kind: 'storage', label: L('stderr log', 'Log stderr'), caption: 'nimbus-reports.log', position: { x: 560, y: 320 } },
];
const LINKS: TraceLink[] = [
  { id: 'user-host', a: 'user', b: 'host', label: L('request', 'yêu cầu'), logical: true },
  { id: 'host-server', a: 'host', b: 'server', label: 'stdin / stdout' },
  { id: 'server-log', a: 'server', b: 'log', label: 'stderr' },
];

const inSeconds = (ms: number) => (ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 2);
const seconds = (ms: number) => `${inSeconds(ms)} s`;
/** The same duration in Vietnamese, with a decimal comma. */
const giay = (ms: number) => `${inSeconds(ms).replace('.', ',')} giây`;
const shorten = (text: string, max = 96) => (text.length > max ? `${text.slice(0, max)}…` : text);
/** Control characters made visible, as `cat -et` prints them. */
const visible = (text: string) => text.replaceAll('\r', '^M');

function stdoutPanel(call: HostCall): StatePanel {
  return {
    id: 'stdout',
    nodeId: 'host',
    title: L('stdout, as the client splits it', 'stdout, theo cách client tách dòng'),
    columns: [L('line', 'dòng'), L('content', 'nội dung'), L('JSON-RPC message?', 'message JSON-RPC?')],
    rows: call.lines.map((line, index) => {
      const id = line.message && 'id' in line.message ? String(line.message.id) : '-';
      return [String(index + 1), shorten(visible(line.text)), line.message ? L(`yes, id=${id}`, `có, id=${id}`) : L('no, skipped', 'không, bị bỏ qua')];
    }),
  };
}

export function incidentTrace(setup: Setup, id: string): Trace {
  const incident = simulate(setup);
  const t = traceBuilder({ id, title: L('Export Acme’s tickets', 'Xuất ticket của Acme'), nodes: NODES, links: LINKS, lanes: ['user', 'host', 'server', 'log'] });
  t.hop('user', 'host', { duration: 20, title: L('Export November for Acme', 'Xuất tháng 11 cho Acme'), detail: L(`Acme has ${PROJECTS.acme} tickets. The same request works for every smaller project.`, `Acme có ${PROJECTS.acme} ticket. Yêu cầu tương tự chạy tốt với mọi dự án nhỏ hơn.`) });
  incident.attempts.forEach((call, index) => {
    const { run } = call;
    t.phase(incident.attempts.length > 1 ? L(`Attempt ${index + 1}`, `Lần ${index + 1}`) : L('The call', 'Lời gọi'));
    if (index > 0) t.local('host', { title: L('Restart the server and try again', 'Khởi động lại server và thử lại'), detail: L('A new process, the same code.', 'Một tiến trình mới, vẫn đoạn code đó.') });
    t.hop('host', 'server', { duration: 2, title: L(`tools/call id=${run.response.id}`, `tools/call id=${run.response.id}`), detail: L(`The client starts a ${seconds(setup.timeoutMs)} timer and waits for a message with this id.`, `Client bật bộ đếm ${giay(setup.timeoutMs)} và chờ một message mang id này.`), packet: requestPacket(run.request) });
    t.local('server', { duration: run.workMs, title: L(`Exports ${run.rows} rows`, `Xuất ${run.rows} dòng`), detail: L(`${Math.ceil(run.rows / PAGE)} page(s) of up to ${PAGE} rows, ${seconds(run.workMs)} in total. The tool itself has no problem.`, `${Math.ceil(run.rows / PAGE)} trang, mỗi trang tối đa ${PAGE} dòng, tổng cộng ${giay(run.workMs)}. Bản thân tool không có vấn đề gì.`) });
    if (setup.progress === 'stderr') t.hop('server', 'log', { duration: 1, status: 'success', title: L('Progress goes to stderr', 'Tiến độ được ghi ra stderr'), detail: L('stderr is free for logging; the client may show it, store it or ignore it.', 'stderr dành cho việc ghi log; client có thể hiển thị, lưu lại hoặc bỏ qua nó.') });
    t.hop('server', 'host', {
      duration: 1,
      status: call.answered ? 'delivered' : 'dropped',
      title: L('The server writes to stdout', 'Server ghi ra stdout'),
      detail: L(`${run.stdout.length} bytes, ending with the response and a newline.`, `${run.stdout.length} byte, kết thúc bằng phản hồi và một ký tự xuống dòng.`),
      state: [stdoutPanel(call)],
    });
    if (!call.answered) t.local('host', { duration: setup.timeoutMs - run.workMs, status: 'error', title: L('REQUEST_TIMEOUT: Request timed out', 'REQUEST_TIMEOUT: Request timed out'), detail: L(`Nothing with id ${run.response.id} was recognised in ${seconds(setup.timeoutMs)}.`, `Không nhận ra message nào mang id ${run.response.id} trong ${giay(setup.timeoutMs)}.`) });
  });
  t.phase(L('Outcome', 'Kết quả'));
  const last = incident.attempts[incident.attempts.length - 1] as HostCall;
  const text = incident.answered ? `Exported ${last.run.rows} tickets` : 'The export tool timed out.';
  t.hop('host', 'user', {
    duration: 20,
    status: incident.ok ? 'success' : 'error',
    title: incident.ok ? L('The whole export', 'Bản xuất đầy đủ') : incident.answered ? (incident.complete ? L('It works here, by luck', 'Ở đây thì chạy, nhờ may mắn') : L('An incomplete export', 'Bản xuất thiếu dữ liệu')) : L('No export', 'Không có bản xuất'),
    detail: L(`“${text}” Acme has ${PROJECTS.acme}. Lines on stdout that are not MCP messages: ${incident.junk}.`, `“${text}” Acme có ${PROJECTS.acme}. Số dòng trên stdout không phải message MCP: ${incident.junk}.`),
  });
  const code = incident.ok ? 'exported' : !incident.answered ? 'response-lost' : !incident.complete ? 'truncated' : 'polluted-stdout';
  const summary: LocalizedText = incident.ok
    ? L(`All ${last.run.rows} tickets exported in ${seconds(incident.waitedMs)}, and stdout carries only MCP messages.`, `Đã xuất đủ ${last.run.rows} ticket trong ${giay(incident.waitedMs)}, và stdout chỉ chứa message MCP.`)
    : incident.answered
      ? L(`The host got an answer: ${last.run.rows} of ${last.run.total} tickets, with ${incident.junk} line(s) on stdout that are not MCP messages.`, `Host nhận được câu trả lời: ${last.run.rows}/${last.run.total} ticket, với ${incident.junk} dòng trên stdout không phải message MCP.`)
      : L(`The user waited ${seconds(incident.waitedMs)} for an answer the server had written after ${seconds(last.run.workMs)}.`, `Người dùng chờ ${giay(incident.waitedMs)} cho một câu trả lời mà server đã ghi ra sau ${giay(last.run.workMs)}.`);
  return t.build({ ok: incident.ok, code, summary }, { answered: incident.answered, rows: incident.answered ? last.run.rows : 0, junk: incident.junk, attempts: incident.attempts.length, waitedMs: incident.waitedMs });
}

// --- Diagnostics -------------------------------------------------------------------------------

function clock(offset: number): string {
  const total = START_MS + offset;
  const pad = (value: number, width = 2) => String(Math.floor(value)).padStart(width, '0');
  return `${pad(total / 3_600_000)}:${pad((total / 60_000) % 60)}:${pad((total / 1000) % 60)}.${pad(total % 1000, 3)}Z`;
}

/** The morning's calls, in order: two small projects, the big one, and a small one again. */
const MORNING: { id: number; project: Project; at: number }[] = [
  { id: 5, project: 'beacon', at: 0 },
  { id: 6, project: 'orbit', at: 21_400 },
  { id: 7, project: 'acme', at: 48_900 },
  { id: 8, project: 'beacon', at: 131_250 },
];

export function hostLog(setup: Setup): string {
  return MORNING.flatMap(({ id, project, at }) => {
    const call = hostCall(setup, project, id);
    const end = clock(at + call.waitedMs);
    return [
      `${clock(at)} [nimbus-reports] -> tools/call id=${id} ${TOOL} {"project":"${project}","month":"${MONTH}"}`,
      call.answered ? `${end} [nimbus-reports] <- result id=${id} (${call.waitedMs} ms)` : `${end} [nimbus-reports] !! id=${id} SdkError REQUEST_TIMEOUT: Request timed out (timeout: ${setup.timeoutMs})`,
    ];
  }).join('\n');
}

export function serverLog(setup: Setup): string {
  return MORNING.flatMap(({ id, project, at }) => {
    const run = runServer(setup, project, id);
    return run.stderr.map((line, index) => `${clock(at + (index === 0 ? 0 : run.workMs))} ${line}`);
  }).join('\n');
}

/** What `cat -et` prints: ^M for a carriage return and $ at the end of each line. */
const catEt = (stdout: string) =>
  stdout
    .split('\n')
    .slice(0, -1)
    .map((line) => `${visible(line)}$`)
    .join('\n');

const replay = (setup: Setup, project: Project) => catEt(runServer(setup, project, 1).stdout);

const toolSource = (): string =>
  [
    `server.registerTool('${TOOL}', config, async ({ project, month }) => {`,
    '  const total = await tickets.count(project, month);',
    '  const rows = [];',
    `  for (let offset = 0; offset < total; offset += PAGE) {        // PAGE = ${PAGE}`,
    '    rows.push(...(await tickets.page(project, month, offset, PAGE)));',
    '    if (total > PAGE) process.stdout.write(`\\rfetched ${rows.length}/${total}`);',
    '  }',
    '  const file = await writeCsv(project, month, rows);',
    "  return { content: [{ type: 'text', text: `Exported ${rows.length} tickets to ${file}` }] };",
    '});',
  ].join('\n');

const hostConfig = (setup: Setup): string => JSON.stringify({ mcpServers: { 'nimbus-reports': { command: 'node', args: ['dist/server.js'], env: { REPORTS_DB: 'postgres://reports_ro@db.internal/tickets' } } }, requestTimeoutMs: setup.timeoutMs, onTimeout: { restartAndRetry: setup.retries } }, null, 2);

// --- Feedback ----------------------------------------------------------------------------------

const acme = runServer(PRODUCTION, 'acme', 7);

const attemptFeedback: Record<string, LocalizedText> = {
  'longer-timeout': L(
    `The server was finished after ${seconds(acme.workMs)}, long before the old limit of ${seconds(PRODUCTION.timeoutMs)}. Now the user waits ${seconds(300_000)} for a message the client has already read and thrown away. A timeout helps when the answer is late; this one was lost.`,
    `Server đã xong sau ${giay(acme.workMs)}, sớm hơn nhiều so với giới hạn cũ ${giay(PRODUCTION.timeoutMs)}. Giờ người dùng phải chờ ${giay(300_000)} cho một message mà client đã đọc và vứt đi từ lâu. Tăng timeout có ích khi câu trả lời tới muộn; còn câu trả lời này đã bị mất.`,
  ),
  'restart-retry': L(
    'Three processes, three exports, three timeouts. Nothing about this failure is random: the same code writes the same bytes each time. The log also shows a small export working right after the failed one, so the process was never stuck.',
    'Ba tiến trình, ba lần xuất, ba lần timeout. Lỗi này không hề ngẫu nhiên: cùng một đoạn code ghi ra đúng những byte đó mỗi lần. Log cũng cho thấy một bản xuất nhỏ chạy tốt ngay sau lần lỗi, nên tiến trình chưa bao giờ bị kẹt.',
  ),
  'cap-rows': L(
    `The timeout is gone, and so are ${acme.total - PAGE} of Acme’s ${acme.total} tickets. The export stayed on one page, so the faulty line of code never ran. You have learned what triggers the bug, and hidden it behind missing data.`,
    `Timeout đã biến mất, và ${acme.total - PAGE} trên ${acme.total} ticket của Acme cũng vậy. Bản xuất chỉ còn một trang nên dòng code có lỗi không chạy tới. Bạn đã biết được điều gì kích hoạt lỗi, nhưng lại giấu nó sau phần dữ liệu bị thiếu.`,
  ),
  'progress-newline': L(
    'Very close. The response now has a line of its own, and this host gets it, because its client skips lines that are not JSON. That is kindness, not protocol: the specification says a stdio server must not write anything to stdout that is not a valid MCP message, and another client may log an error for each of these lines or drop the connection. The progress text is still in the wrong stream.',
    'Rất gần rồi. Phản hồi giờ đã có dòng riêng, và host này nhận được nó, vì client của host bỏ qua những dòng không phải JSON. Đó là sự dễ dãi, không phải giao thức: đặc tả nói server stdio không được ghi ra stdout bất cứ thứ gì không phải message MCP hợp lệ, và một client khác có thể ghi lỗi cho từng dòng như vậy hoặc ngắt kết nối. Dòng tiến độ vẫn nằm sai luồng.',
  ),
  'progress-stderr': L(
    `stdout now holds exactly one line, the response, and the host has it after ${seconds(acme.workMs)}. The progress text is still there for whoever reads the log. If users should see progress too, send it as a real MCP message: \`notifications/progress\` with the \`progressToken\` from the request.`,
    `stdout giờ chỉ còn đúng một dòng là phản hồi, và host nhận được nó sau ${giay(acme.workMs)}. Dòng tiến độ vẫn còn đó cho ai đọc log. Nếu muốn người dùng cũng thấy tiến độ, hãy gửi nó dưới dạng một message MCP thật: \`notifications/progress\` kèm \`progressToken\` lấy từ request.`,
  ),
};

export const silentExportChallenge: ChallengeDefinition = {
  brief: L(
    `The support team’s host talks to \`nimbus-reports\`, a local MCP server written in TypeScript and connected over stdio. Its tool \`${TOOL}\` works for every project except Acme, the largest one: there the host waits ${seconds(PRODUCTION.timeoutMs)} and reports a timeout, every time. The database team says the queries are fast. The host, the server and all their output are simulated, and the client skips stdout lines it cannot parse as JSON, as the official TypeScript SDK (version 2) does.`,
    `Host của đội hỗ trợ nói chuyện với \`nimbus-reports\`, một MCP server cục bộ viết bằng TypeScript và kết nối qua stdio. Tool \`${TOOL}\` của nó chạy tốt với mọi dự án trừ Acme, dự án lớn nhất: với Acme, lần nào host cũng chờ ${giay(PRODUCTION.timeoutMs)} rồi báo timeout. Đội database nói các truy vấn chạy rất nhanh. Host, server và toàn bộ đầu ra của chúng đều được mô phỏng, và client bỏ qua những dòng stdout không parse được thành JSON, giống SDK TypeScript chính thức (phiên bản 2).`,
  ),
  objective: L(`The host receives all ${PROJECTS.acme} of Acme’s tickets, and the server’s stdout carries nothing but MCP messages.`, `Host nhận đủ ${PROJECTS.acme} ticket của Acme, và stdout của server không chứa gì ngoài message MCP.`),
  symptom: () => incidentTrace(PRODUCTION, 'ai-mcp-silent-export'),
  diagnostics: [
    {
      id: 'host-log',
      label: L('Read the host’s MCP log', 'Đọc log MCP của host'),
      command: 'cat ~/.desk-host/logs/mcp.log',
      run: () => hostLog(PRODUCTION),
    },
    {
      id: 'server-log',
      label: L('Read the server’s stderr', 'Đọc stderr của server'),
      command: 'cat ~/.desk-host/logs/nimbus-reports.stderr.log',
      run: () => serverLog(PRODUCTION),
    },
    {
      id: 'config',
      label: L('Show the host’s configuration', 'Xem cấu hình của host'),
      command: 'cat ~/.desk-host/config.json',
      run: () => hostConfig(PRODUCTION),
    },
    {
      id: 'replay-small',
      label: L('Replay the call by hand for Beacon', 'Tự chạy lại lời gọi cho Beacon'),
      command: '(cat call-beacon.jsonl; sleep 5) | node dist/server.js 2>/dev/null | cat -et',
      run: () => replay(PRODUCTION, 'beacon'),
    },
    {
      id: 'replay-large',
      label: L('Replay the call by hand for Acme', 'Tự chạy lại lời gọi cho Acme'),
      command: '(cat call-acme.jsonl; sleep 5) | node dist/server.js 2>/dev/null | cat -et',
      run: () => replay(PRODUCTION, 'acme'),
    },
    {
      id: 'source',
      label: L('Read the tool’s source', 'Đọc mã nguồn của tool'),
      command: "sed -n '/registerTool/,/^});/p' src/export-tickets.ts",
      run: toolSource,
    },
  ],
  fixes: [
    { id: 'longer-timeout', label: L('Raise the host’s `requestTimeoutMs` from 60000 to 300000', 'Tăng `requestTimeoutMs` của host từ 60000 lên 300000') },
    { id: 'restart-retry', label: L('Restart the server after a timeout and retry the call, up to twice', 'Khởi động lại server sau khi timeout và gọi lại, tối đa hai lần') },
    { id: 'cap-rows', label: L(`Limit \`${TOOL}\` to ${PAGE} rows per call`, `Giới hạn \`${TOOL}\` ở ${PAGE} dòng mỗi lời gọi`) },
    { id: 'progress-newline', label: L('Print the progress with `console.log` so that each update ends its line', 'In tiến độ bằng `console.log` để mỗi lần cập nhật kết thúc dòng của nó') },
    { id: 'progress-stderr', label: L('Print the progress with `console.error`', 'In tiến độ bằng `console.error`') },
  ],
  attempt(fixId) {
    const setup = FIXES[fixId] ?? PRODUCTION;
    const trace = incidentTrace(setup, `ai-mcp-silent-export-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: attemptFeedback[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the two logs for call 7. When did the server finish, and when did the host give up?', 'So sánh hai file log ở lời gọi số 7. Server xong lúc nào, và host bỏ cuộc lúc nào?'),
    L('`cat -et` prints `$` at the end of each line. On which line does Acme’s response begin?', '`cat -et` in `$` ở cuối mỗi dòng. Phản hồi của Acme bắt đầu ở dòng nào?'),
    L('Over stdio, one line is one message, and a line that is not JSON is not a message. What else shares the stream with the response?', 'Qua stdio, mỗi dòng là một message, và một dòng không phải JSON thì không phải message. Còn thứ gì khác đi chung luồng với phản hồi?'),
  ],
  solution: L(
    `The server did its work in ${seconds(acme.workMs)} and wrote a correct response. But projects with more than ${PAGE} tickets also print progress with \`process.stdout.write\`, without a newline, and over stdio stdout **is** the protocol: one JSON-RPC message per line. The response landed at the end of the line that begins with \`fetched 500/1840\`, the whole line failed to parse as JSON, and the client skipped it without a word. The host then waited for an id that had already gone by. Longer timeouts and restarts wait for the same lost line, and a row limit avoids the code path by dropping data. A newline after each update rescues the response only because this client is forgiving; the specification forbids anything on stdout that is not an MCP message. Logging belongs on stderr, and \`console.log\` writes to stdout, so ban it in a stdio server with a lint rule. Two habits find this class of bug quickly: read both logs side by side, and replay one request by hand. Since the 2026-07-28 revision a request needs no handshake, so a single line on stdin is enough. The extra \`sleep\` only keeps stdin open until the answer is written.`,
    `Server làm xong việc trong ${giay(acme.workMs)} và đã ghi ra một phản hồi đúng. Nhưng những dự án có hơn ${PAGE} ticket còn in tiến độ bằng \`process.stdout.write\`, không có ký tự xuống dòng, mà với stdio thì stdout **chính là** giao thức: mỗi dòng một message JSON-RPC. Phản hồi rơi vào cuối dòng bắt đầu bằng \`fetched 500/1840\`, cả dòng không parse được thành JSON, và client lặng lẽ bỏ qua nó. Sau đó host ngồi chờ một id đã đi qua từ trước. Tăng timeout hay khởi động lại đều là chờ đúng cái dòng đã mất đó, còn giới hạn số dòng thì né đoạn code lỗi bằng cách bỏ bớt dữ liệu. Thêm ký tự xuống dòng sau mỗi lần cập nhật chỉ cứu được phản hồi vì client này dễ tính; đặc tả cấm ghi ra stdout bất cứ thứ gì không phải message MCP. Log phải ra stderr, còn \`console.log\` ghi ra stdout, nên hãy cấm nó trong server stdio bằng một luật lint. Có hai thói quen giúp tìm ra loại lỗi này rất nhanh: đọc hai file log cạnh nhau, và tự tay chạy lại một request. Từ phiên bản 2026-07-28, một request không cần bắt tay trước, nên chỉ một dòng trên stdin là đủ. Lệnh \`sleep\` thêm vào chỉ để giữ stdin mở cho tới khi câu trả lời được ghi ra.`,
  ),
};
