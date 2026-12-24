import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { DEV, resolveCommand, type FileEntry } from './shell';
import { DEFAULT_PATH } from './path-lab';

/**
 * What bash does for one command line: split it into a pipeline, find each
 * program through PATH, create the pipes, fork one child per command, wire
 * file descriptors with dup2() and open() for redirections, exec, and finally
 * collect every exit status. The data really is filtered: grep, sort and
 * uniq run on the log below, so every count and byte size is computed.
 */

const SHELL_PID = 5200;
const CWD = '/home/dev';

export const APP_LOG = [
  'INFO  started worker',
  'ERROR db: connection refused',
  'INFO  GET /health 200',
  'ERROR upstream: timeout',
  'ERROR db: connection refused',
  'WARN  slow query 812 ms',
  'ERROR db: connection refused',
  'INFO  GET /orders 200',
  'ERROR upstream: timeout',
  'ERROR disk: no space left on device',
];

const BIN: FileEntry[] = ['grep', 'sort', 'uniq', 'wc'].map((name) => ({
  path: `/usr/bin/${name}`,
  mode: 0o755,
  owner: 'root',
  group: 'root',
  size: 0,
  prints: '',
}));

const bytes = (lines: string[]) => lines.reduce((sum, line) => sum + line.length + 1, 0);

export const grep = (pattern: string, lines: string[]) => lines.filter((line) => line.includes(pattern));
/** GNU `uniq -c`: the count right-aligned in seven columns, a space, the line. */
export function uniqCount(lines: string[]): string[] {
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    let end = index;
    while (end < lines.length && lines[end] === lines[index]) end += 1;
    out.push(`${String(end - index).padStart(7)} ${lines[index] ?? ''}`);
    index = end;
  }
  return out;
}

// --- Topology --------------------------------------------------------------------------

interface Stage {
  id: string;
  name: string;
  pid: number;
}

function topology(stages: Stage[], withDisk: boolean): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  const nodes: TraceNode[] = [
    { id: 'terminal', kind: 'user', label: L('Terminal', 'Terminal'), caption: '/dev/pts/1', position: { x: 0, y: 40 } },
    { id: 'shell', kind: 'process', label: same('bash'), caption: `PID ${SHELL_PID} · ${DEV.name}`, position: { x: 0, y: 220 } },
    { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'pipe · clone · dup2 · execve', position: { x: 220, y: 220 } },
    ...stages.map((stage, index): TraceNode => ({ id: stage.id, kind: 'process', label: same(stage.name), caption: `PID ${stage.pid}`, position: { x: 440 + index * 180, y: 120 } })),
    ...(withDisk ? [{ id: 'disk', kind: 'storage' as const, label: L('Files', 'File'), caption: CWD, position: { x: 440, y: 340 } }] : []),
  ];
  const links: TraceLink[] = [
    { id: 'terminal-shell', a: 'terminal', b: 'shell', label: 'tty' },
    { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'syscall', logical: true },
    { id: 'kernel-terminal', a: 'kernel', b: 'terminal', label: L('write to tty', 'ghi ra tty'), logical: true },
    ...stages.map((stage): TraceLink => ({ id: `kernel-${stage.id}`, a: 'kernel', b: stage.id, label: 'syscall', logical: true })),
    ...stages.slice(1).map((stage, index): TraceLink => ({ id: `pipe-${index + 1}`, a: stages[index]?.id ?? '', b: stage.id, label: 'pipe' })),
    ...(withDisk ? [{ id: 'kernel-disk', a: 'kernel', b: 'disk', label: 'VFS', logical: true }] : []),
  ];
  return { nodes, links, lanes: ['terminal', 'shell', 'kernel', ...stages.map((stage) => stage.id), ...(withDisk ? ['disk'] : [])] };
}

function lookupPanel(names: string[]): StatePanel {
  return {
    id: 'lookup',
    nodeId: 'shell',
    title: L('PATH lookup', 'Tìm theo PATH'),
    columns: [L('command', 'lệnh'), L('resolved', 'tìm thấy ở'), L('status', 'kết quả')],
    rows: names.map((name) => {
      const resolution = resolveCommand(name, DEFAULT_PATH, CWD, BIN, DEV);
      const tried = resolution.probes.length;
      return [name, resolution.file?.path ?? '—', resolution.outcome === 'executed' ? L(`found after ${tried} entries`, `tìm thấy sau ${tried} mục`) : L(`not found in ${tried} entries`, `không có trong ${tried} mục`)];
    }),
  };
}

const writeEnd = (pipe: number) => L(`pipe:[${pipe}] write end`, `pipe:[${pipe}] đầu ghi`);
const readEnd = (pipe: number) => L(`pipe:[${pipe}] read end`, `pipe:[${pipe}] đầu đọc`);

function fdPanel(stage: Stage, fds: [string, Label][]): StatePanel {
  return { id: `fd-${stage.id}`, nodeId: stage.id, title: L(`File descriptors of ${stage.name}`, `File descriptor của ${stage.name}`), columns: ['fd', L('points to', 'trỏ tới')], rows: fds.map(([fd, to]) => [fd, to]) };
}

function typed(t: TraceBuilder, line: string): void {
  t.phase(L('Read and parse', 'Đọc và phân tích'));
  t.hop('terminal', 'shell', {
    duration: 5,
    title: same(`$ ${line}`),
    detail: L(
      'You press Enter. bash reads the line and splits it into words, then into commands at every unquoted |, and notes each redirection. Nothing has run yet.',
      'Bạn nhấn Enter. bash đọc dòng lệnh, tách nó thành các từ, rồi thành các lệnh tại mỗi dấu | không nằm trong ngoặc, và ghi nhận từng chuyển hướng. Chưa có gì được chạy.',
    ),
  });
}

function reap(t: TraceBuilder, stages: Stage[], statuses: number[]): number {
  const last = statuses[statuses.length - 1] ?? 0;
  const pipefailStatus = [...statuses].reverse().find((status) => status !== 0) ?? 0;
  t.phase(L('Collect exit statuses', 'Nhận exit status'));
  t.hop('kernel', 'shell', {
    duration: 1,
    title: same(stages.map((stage, index) => `wait4() = ${stage.pid} (${statuses[index] ?? 0})`).join(', ')),
    detail: L(
      `bash waits for every process of the pipeline and records each status in PIPESTATUS. Without pipefail, $? is the status of the last command; with set -o pipefail it is the last non-zero status, or 0 if all succeeded.`,
      `bash chờ mọi tiến trình trong pipeline và ghi status của từng tiến trình vào PIPESTATUS. Khi không bật pipefail, $? là status của lệnh cuối cùng; với set -o pipefail, nó là status khác 0 cuối cùng, hoặc 0 nếu tất cả đều thành công.`,
    ),
    state: [
      {
        id: 'status',
        nodeId: 'shell',
        title: L('Exit statuses', 'Các exit status'),
        rows: [
          { label: 'PIPESTATUS', value: `(${statuses.join(' ')})`, changed: true },
          { label: '$?', value: String(last), changed: true },
          { label: L('$? with pipefail', '$? khi bật pipefail'), value: String(pipefailStatus) },
        ],
      },
    ],
  });
  return last;
}

// --- Scenario 1: grep | sort | uniq -c > file ------------------------------------------------

export function pipelineScenario(): Trace {
  const stages: Stage[] = [
    { id: 'grep', name: 'grep', pid: SHELL_PID + 1 },
    { id: 'sort', name: 'sort', pid: SHELL_PID + 2 },
    { id: 'uniq', name: 'uniq', pid: SHELL_PID + 3 },
  ];
  const [g, s, u] = stages as [Stage, Stage, Stage];
  const { nodes, links, lanes } = topology(stages, true);
  const t = traceBuilder({ id: 'linux-shell-pipeline', title: L('A pipeline with a redirection', 'Một pipeline có chuyển hướng'), nodes, links, lanes });
  const matched = grep('ERROR', APP_LOG);
  const sorted = [...matched].sort();
  const counted = uniqCount(sorted);

  typed(t, 'grep ERROR app.log | sort | uniq -c > errors.txt');
  t.local('shell', {
    duration: 2,
    title: L('Find the programs', 'Tìm các chương trình'),
    detail: L(
      `None of the names contains a slash, so bash searches PATH (${DEFAULT_PATH}) for each and remembers the result in its hash table.`,
      `Không tên nào chứa dấu gạch chéo, nên bash tìm từng tên theo PATH (${DEFAULT_PATH}) và ghi nhớ kết quả vào bảng hash của nó.`,
    ),
    state: [lookupPanel(['grep', 'sort', 'uniq'])],
  });

  t.phase(L('Plumbing', 'Nối ống'));
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same('pipe2() = [3, 4] … pipe2() = [5, 6]'),
    detail: L(
      'Two | characters mean two pipes. A pipe is a kernel buffer (64 KiB by default on Linux) with a read end and a write end, each one a file descriptor. bash creates them as it works through the pipeline from left to right.',
      'Hai dấu | nghĩa là hai pipe. Pipe là một vùng đệm trong kernel (mặc định 64 KiB trên Linux) có một đầu đọc và một đầu ghi, mỗi đầu là một file descriptor. bash tạo chúng lần lượt khi đi qua pipeline từ trái sang phải.',
    ),
  });
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same(`clone() = ${g.pid}, ${s.pid}, ${u.pid}`),
    detail: L(
      'One child per command. Each starts as a copy of bash, holding whichever pipe descriptors bash had open when it forked; the child keeps the ones it needs and closes the rest.',
      'Mỗi lệnh một tiến trình con. Mỗi tiến trình khởi đầu là bản sao của bash, giữ những descriptor pipe mà bash đang mở lúc fork; tiến trình con giữ lại cái nó cần và đóng phần còn lại.',
    ),
  });
  t.hop('kernel', 'grep', {
    duration: 1,
    title: same('dup2(4, 1); execve("/usr/bin/grep")'),
    detail: L('In the first child, the write end of pipe 1 becomes standard output. The unused pipe descriptors are closed, then grep is executed.', 'Ở tiến trình con thứ nhất, đầu ghi của pipe 1 trở thành standard output. Các descriptor pipe không dùng được đóng lại, rồi grep được exec.'),
    state: [fdPanel(g, [['0', '/dev/pts/1'], ['1', writeEnd(1)], ['2', '/dev/pts/1']])],
  });
  t.hop('kernel', 'sort', {
    duration: 1,
    title: same('dup2(3, 0); dup2(6, 1); execve("/usr/bin/sort")'),
    detail: L('The middle command reads from pipe 1 and writes to pipe 2.', 'Lệnh ở giữa đọc từ pipe 1 và ghi vào pipe 2.'),
    state: [fdPanel(s, [['0', readEnd(1)], ['1', writeEnd(2)], ['2', '/dev/pts/1']])],
  });
  t.hop('kernel', 'uniq', {
    duration: 1,
    title: same('openat("errors.txt", O_WRONLY|O_CREAT|O_TRUNC, 0666) = 3; dup2(3, 1)'),
    detail: L(
      'The redirection is applied by the child, after fork and before exec: it opens errors.txt (created with mode 0666 minus the umask 022, so 0644, and truncated), moves it onto fd 1, and only then execs uniq. uniq never knows its output is a file.',
      'Chuyển hướng do tiến trình con thực hiện, sau fork và trước exec: nó mở errors.txt (tạo mới với mode 0666 trừ umask 022, tức 0644, và bị cắt về rỗng), chuyển nó vào fd 1, rồi mới exec uniq. uniq không hề biết output của nó là một file.',
    ),
    state: [fdPanel(u, [['0', readEnd(2)], ['1', `${CWD}/errors.txt`], ['2', '/dev/pts/1']])],
  });
  t.local('shell', {
    title: L('The parent closes its pipe ends', 'Tiến trình cha đóng các đầu pipe của mình'),
    detail: L(
      'By now bash has closed its own copies of fds 3 to 6, and it calls wait4(). This matters: a pipe reports end-of-file only when every write end is closed, so a forgotten copy in the parent would leave sort waiting forever.',
      'Tới lúc này bash đã đóng các bản sao fd từ 3 tới 6 của chính nó, rồi gọi wait4(). Việc này quan trọng: pipe chỉ báo end-of-file khi mọi đầu ghi đều đã đóng, nên một bản sao bị bỏ quên ở tiến trình cha sẽ khiến sort chờ mãi.',
    ),
  });

  t.phase(L('Data flows', 'Dữ liệu chảy qua'));
  t.hop('disk', 'kernel', {
    duration: 2,
    title: same(`read("app.log") = ${bytes(APP_LOG)} bytes`),
    detail: L(`grep opens app.log itself, because it was given as an argument: ${APP_LOG.length} lines.`, `grep tự mở app.log, vì file được truyền làm đối số: ${APP_LOG.length} dòng.`),
  });
  t.hop('grep', 'sort', {
    duration: 2,
    title: L(`${matched.length} lines, ${bytes(matched)} bytes`, `${matched.length} dòng, ${bytes(matched)} byte`),
    detail: L(`grep writes the matching lines into pipe 1, then exits with status 0 because it found at least one match. Its exit closes the last write end of pipe 1.`, `grep ghi các dòng khớp vào pipe 1, rồi thoát với status 0 vì đã tìm thấy ít nhất một dòng khớp. Việc nó thoát đóng đầu ghi cuối cùng của pipe 1.`),
  });
  t.local('sort', {
    duration: 2,
    title: L('EOF, then sort', 'Gặp EOF rồi mới sắp xếp'),
    detail: L('sort cannot print anything until it has read all its input, so it waits for end-of-file on pipe 1. grep and uniq, by contrast, stream line by line.', 'sort không thể in gì cho tới khi đọc hết input, nên nó chờ end-of-file trên pipe 1. Ngược lại, grep và uniq xử lý theo dòng, đọc tới đâu xuất tới đó.'),
    state: [{ id: 'sorted', nodeId: 'sort', title: L('Sorted lines', 'Các dòng đã sắp xếp'), rows: sorted.map((line) => [line]) }],
  });
  t.hop('sort', 'uniq', { duration: 2, title: L(`${sorted.length} sorted lines`, `${sorted.length} dòng đã sắp xếp`), detail: L('uniq only merges adjacent duplicates, which is why it needs sorted input.', 'uniq chỉ gộp các dòng trùng nằm cạnh nhau, vì vậy nó cần input đã được sắp xếp.') });
  t.hop('kernel', 'disk', {
    duration: 2,
    title: same(`write(1) → errors.txt, ${bytes(counted)} bytes`),
    detail: L('uniq -c writes one line per distinct message, prefixed with its count. Nothing appears on the terminal, because fd 1 is the file.', 'uniq -c ghi mỗi thông điệp khác nhau một dòng, kèm số lần xuất hiện ở đầu. Không có gì hiện trên terminal, vì fd 1 là file.'),
    state: [{ id: 'errors-txt', nodeId: 'disk', title: same('errors.txt'), rows: counted.map((line) => [line]) }],
  });
  const status = reap(t, stages, [0, 0, 0]);
  t.hop('shell', 'terminal', { duration: 1, status: 'success', title: same('$ '), detail: L('The prompt comes back.', 'Dấu nhắc lệnh xuất hiện trở lại.') });
  return t.build(
    { ok: true, code: 'pipeline-ok', summary: L(`Three processes, two pipes, one redirection: ${counted.length} distinct errors written to errors.txt, $? = ${status}.`, `Ba tiến trình, hai pipe, một chuyển hướng: ${counted.length} lỗi khác nhau được ghi vào errors.txt, $? = ${status}.`) },
    { status, matched: matched.length, distinct: counted.length, bytes: bytes(counted) },
  );
}

// --- Scenario 2: command not found ------------------------------------------------------------

export function notFoundScenario(): Trace {
  const stage: Stage = { id: 'child', name: 'bash (child)', pid: SHELL_PID + 1 };
  const { nodes, links, lanes } = topology([stage], false);
  const t = traceBuilder({ id: 'linux-shell-not-found', title: L('Command not found', 'Không tìm thấy lệnh'), nodes, links, lanes });
  const resolution = resolveCommand('grpe', DEFAULT_PATH, CWD, BIN, DEV);
  typed(t, 'grpe ERROR app.log');
  t.local('shell', {
    duration: 3,
    status: 'error',
    title: L('PATH search finds nothing', 'Tìm theo PATH không ra kết quả'),
    detail: L(
      `bash checks ${resolution.probes.length} directories and none holds a file called grpe.`,
      `bash kiểm tra ${resolution.probes.length} thư mục và không thư mục nào có file tên grpe.`,
    ),
    state: [{ id: 'probes', nodeId: 'shell', title: L('PATH search for grpe', 'Tìm grpe theo PATH'), columns: [L('candidate', 'đường dẫn thử'), L('result', 'kết quả')], rows: resolution.probes.map((probe) => [probe.candidate, 'ENOENT']) }],
  });
  t.hop('shell', 'kernel', { duration: 1, title: same(`clone() = ${stage.pid}`), detail: L('bash still forks: the error is reported by the child, which then exits.', 'bash vẫn fork: lỗi do tiến trình con báo, rồi nó thoát.') });
  t.hop('child', 'kernel', { duration: 1, status: 'error', title: same('write(2, "bash: grpe: command not found")'), detail: L('The message goes to standard error, fd 2, which is still the terminal.', 'Thông báo được ghi vào standard error, fd 2, vẫn đang trỏ tới terminal.') });
  t.hop('kernel', 'terminal', { duration: 1, status: 'error', title: same(resolution.output), detail: L('On Ubuntu, a command_not_found_handle may add a suggestion here; the exit status is 127 either way.', 'Trên Ubuntu, command_not_found_handle có thể thêm gợi ý ở đây; dù vậy exit status vẫn là 127.') });
  const status = reap(t, [stage], [resolution.status]);
  return t.build(
    { ok: true, code: 'not-found', summary: L(`No program was found, so nothing was executed: $? = ${status}. 127 always means "command not found"; 126 would mean "found but not executable".`, `Không tìm thấy chương trình nào, nên không gì được thực thi: $? = ${status}. 127 luôn có nghĩa "không tìm thấy lệnh"; 126 nghĩa là "tìm thấy nhưng không chạy được".`) },
    { status },
  );
}

// --- Scenario 3: a failing command hidden by the pipeline -----------------------------------------

export function pipefailScenario(): Trace {
  const stages: Stage[] = [
    { id: 'grep', name: 'grep', pid: SHELL_PID + 1 },
    { id: 'wc', name: 'wc', pid: SHELL_PID + 2 },
  ];
  const { nodes, links, lanes } = topology(stages, true);
  const t = traceBuilder({ id: 'linux-shell-pipefail', title: L('The status of a pipeline', 'Status của một pipeline'), nodes, links, lanes });
  const matched = grep('FATAL', APP_LOG);
  const grepStatus = matched.length > 0 ? 0 : 1;
  typed(t, 'grep FATAL app.log | wc -l');
  t.local('shell', { duration: 2, title: L('Find the programs', 'Tìm các chương trình'), detail: L('Both are found in /usr/bin.', 'Cả hai đều nằm trong /usr/bin.'), state: [lookupPanel(['grep', 'wc'])] });
  t.phase(L('Plumbing', 'Nối ống'));
  t.hop('shell', 'kernel', { duration: 1, title: same(`pipe2() = [3, 4]; clone() = ${SHELL_PID + 1}, ${SHELL_PID + 2}`), detail: L('One pipe, two children, wired as before: grep writes into the pipe, wc reads from it and writes to the terminal.', 'Một pipe, hai tiến trình con, nối như trước: grep ghi vào pipe, wc đọc từ pipe và ghi ra terminal.') });
  t.phase(L('Data flows', 'Dữ liệu chảy qua'));
  t.hop('disk', 'kernel', { duration: 2, title: same(`read("app.log") = ${bytes(APP_LOG)} bytes`), detail: L('grep reads every line.', 'grep đọc từng dòng.') });
  t.hop('grep', 'wc', {
    duration: 1,
    status: grepStatus === 0 ? 'delivered' : 'dropped',
    title: L(`${matched.length} lines`, `${matched.length} dòng`),
    detail: L(
      `No line contains FATAL, so grep writes nothing and exits with status ${grepStatus}: for grep, 1 means "no match" and 2 means a real error.`,
      `Không dòng nào chứa FATAL, nên grep không ghi gì và thoát với status ${grepStatus}: với grep, 1 nghĩa là "không khớp" còn 2 mới là lỗi thật.`,
    ),
  });
  t.hop('kernel', 'terminal', { duration: 1, title: same(String(matched.length)), detail: L('wc counts zero lines, prints 0 and exits with status 0. It has no idea that grep failed.', 'wc đếm được 0 dòng, in ra 0 và thoát với status 0. Nó không hề biết grep đã thất bại.') });
  const status = reap(t, stages, [grepStatus, 0]);
  return t.build(
    {
      ok: true,
      code: 'status-hidden',
      summary: L(
        `$? is ${status} although grep returned ${grepStatus}: a pipeline's status is its last command's. Use set -o pipefail, or check \${PIPESTATUS[0]}, when an earlier command must not fail silently.`,
        `$? là ${status} dù grep trả về ${grepStatus}: status của pipeline là status của lệnh cuối cùng. Hãy dùng set -o pipefail, hoặc kiểm tra \${PIPESTATUS[0]}, khi một lệnh phía trước không được phép thất bại trong im lặng.`,
      ),
    },
    { status, grepStatus, pipefailStatus: grepStatus },
  );
}
