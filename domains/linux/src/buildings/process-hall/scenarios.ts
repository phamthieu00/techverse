import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet,type PacketField, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * The life of one process: a shell forks, the child execs a server, the
 * parent waits. A stop script then asks the server to terminate. Two runs of
 * the same topology: the server handles SIGTERM and exits cleanly, or it
 * ignores SIGTERM and is killed with SIGKILL after a grace period.
 */

const SHELL_PID = 4120;
const SHELL_PPID = 4098;
const CHILD_PID = 4127;
const SUPERVISOR_PID = 4390;
const UID = 1000;
const BINARY = '/usr/local/bin/server';
const COMMAND = 'server --port 8080';
const GRACE_SECONDS = 10;
/** How long the server has been running when the stop is requested. */
const UPTIME_MS = 45_000;

const NODES: TraceNode[] = [
  { id: 'shell', kind: 'process', label: L('Shell (parent)', 'Shell (tiến trình cha)'), caption: `bash · PID ${SHELL_PID}`, position: { x: 0, y: 140 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('syscalls · signals', 'syscall · tín hiệu'), position: { x: 220, y: 140 } },
  { id: 'child', kind: 'process', label: L('Child process', 'Tiến trình con'), caption: `PID ${CHILD_PID} · :8080`, position: { x: 440, y: 140 } },
  { id: 'client', kind: 'client', label: same('HTTP client'), caption: 'curl · 10.0.4.18', position: { x: 660, y: 140 } },
  { id: 'supervisor', kind: 'process', label: L('Supervisor', 'Trình giám sát'), caption: `stop.sh · PID ${SUPERVISOR_PID}`, position: { x: 220, y: 0 } },
];

const LINKS: TraceLink[] = [
  { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-child', a: 'kernel', b: 'child', label: L('syscall / signal', 'syscall / tín hiệu'), logical: true },
  { id: 'supervisor-kernel', a: 'supervisor', b: 'kernel', label: 'syscall', logical: true },
  { id: 'child-client', a: 'child', b: 'client', label: 'TCP :8080' },
];

const LANES = ['supervisor', 'shell', 'kernel', 'child', 'client'];

// --- State panels -------------------------------------------------------------

type ProcessRow = [pid: number, ppid: number, state: string, cmd: string];

const bash = (state: string): ProcessRow => [SHELL_PID, SHELL_PPID, state, 'bash'];
const child = (state: string, cmd: string): ProcessRow => [CHILD_PID, SHELL_PID, state, cmd];

/** What `ps -o pid,ppid,stat,cmd` would print for the two processes we follow. */
function processTable(rows: ProcessRow[]): StatePanel {
  return {
    id: 'process-table',
    nodeId: 'kernel',
    title: L('Process table (excerpt)', 'Bảng tiến trình (trích)'),
    columns: ['PID', 'PPID', 'STATE', 'CMD'],
    rows: rows.map((row) => row.map(String)),
  };
}

type PanelRow = [label: Label, value: Label, changed?: boolean];

const CANNOT_CHANGE = L('SIG_DFL (cannot be changed)', 'SIG_DFL (không thể thay đổi)');
const PENDING = L('pending', 'đang chờ xử lý');
const IN_FLIGHT = L('in-flight requests', 'yêu cầu đang dang dở');
const CLOSED = L('closed', 'đã đóng');
const WAIT4_RETURNED = L('wait4() returned', 'wait4() trả về');

function panel(id: string, nodeId: string, title: LocalizedText, rows: PanelRow[]): StatePanel {
  return { id, nodeId, title, rows: rows.map(([label, value, changed]) => ({ label, value, changed: changed ?? false })) };
}

const signalPanel = (rows: PanelRow[]) => panel('signals', 'child', L(`Signals of PID ${CHILD_PID}`, `Tín hiệu của PID ${CHILD_PID}`), rows);
const serverPanel = (rows: PanelRow[]) => panel('server', 'child', L(`Inside the server (PID ${CHILD_PID})`, `Bên trong server (PID ${CHILD_PID})`), rows);
const waitPanel = (rows: PanelRow[]) => panel('wait-status', 'shell', L('What waitpid() returned', 'Kết quả waitpid() trả về'), rows);

// --- Packets ------------------------------------------------------------------

function syscall(id: string, call: string, caller: string, result: string, note?: LocalizedText): Packet {
  return {
    id,
    summary: `${call} = ${result}`,
    tone: 'control',
    layers: [
      {
        name: 'System call',
        summary: call,
        fields: [
          { name: 'Call', value: call, ...(note ? { note } : {}) },
          { name: 'Caller', value: caller },
          { name: 'Returns', value: result },
        ],
      },
    ],
  };
}

function signal(id: string, name: string, fields: PacketField[]): Packet {
  return { id, summary: name, tone: 'control', layers: [{ name: 'Signal', summary: name, fields }] };
}

const SENT_BY_SUPERVISOR: PacketField[] = [
  { name: 'si_code', value: 'SI_USER', note: L('Sent by another process with kill(), not raised by the kernel.', 'Do một tiến trình khác gửi bằng kill(), không phải do kernel tự phát ra.') },
  { name: 'si_pid', value: String(SUPERVISOR_PID) },
  { name: 'si_uid', value: String(UID) },
];

// --- Shared opening: fork, exec, wait -----------------------------------------

function startServer(t: TraceBuilder): void {
  t.phase(L('Start: fork, exec, wait', 'Khởi động: fork, exec, wait'));
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same('fork()'),
    detail: L(
      'To run the command, bash first asks the kernel for a copy of itself. The kernel duplicates the process entry and shares the memory pages copy-on-write, which is why fork is cheap even for a large process.',
      'Để chạy lệnh, trước tiên bash xin kernel tạo một bản sao của chính nó. Kernel nhân bản mục tiến trình và chia sẻ các trang bộ nhớ theo kiểu copy-on-write, nên fork vẫn rẻ ngay cả với tiến trình lớn.',
    ),
    packet: syscall(
      'fork',
      'clone(child_stack=NULL, flags=CLONE_CHILD_CLEARTID|CLONE_CHILD_SETTID|SIGCHLD)',
      `PID ${SHELL_PID} (bash)`,
      String(CHILD_PID),
      L('glibc implements fork() with the clone() system call. SIGCHLD is the signal the parent will get when this child ends.', 'glibc hiện thực fork() bằng system call clone(). SIGCHLD là tín hiệu tiến trình cha sẽ nhận khi tiến trình con này kết thúc.'),
    ),
    state: [processTable([bash('R'), child('R', 'bash')])],
  });
  t.hop('kernel', 'child', {
    duration: 1,
    title: L('The child starts running', 'Tiến trình con bắt đầu chạy'),
    detail: L(
      `fork() returns twice: ${CHILD_PID} in the parent and 0 in the new child. The child is still bash, running the same code with the same open files; only the return value tells the two apart.`,
      `fork() trả về hai lần: ${CHILD_PID} ở tiến trình cha và 0 ở tiến trình con vừa tạo. Tiến trình con vẫn là bash, chạy cùng đoạn mã với cùng các file đang mở; chỉ có giá trị trả về giúp phân biệt hai bên.`,
    ),
    packet: {
      id: 'fork-return',
      summary: `fork() = 0 (in PID ${CHILD_PID})`,
      tone: 'control',
      layers: [
        {
          name: 'Return value',
          summary: 'fork() returns twice',
          fields: [
            { name: `PID ${CHILD_PID} (child)`, value: '0', note: L('Zero means "you are the child".', 'Số 0 nghĩa là "bạn là tiến trình con".') },
            { name: `PID ${SHELL_PID} (parent)`, value: String(CHILD_PID), note: L('The parent learns the PID it will later wait for.', 'Tiến trình cha biết được PID mà sau này nó sẽ chờ.') },
          ],
        },
        {
          name: 'Inherited',
          summary: 'fd 0, 1, 2 → /dev/pts/0',
          fields: [
            { name: 'File descriptors', value: '0, 1, 2 → /dev/pts/0' },
            { name: 'Environment, cwd, uid', value: 'copied' },
            { name: 'Signal dispositions', value: 'copied' },
          ],
        },
      ],
    },
    state: [processTable([bash('R'), child('R', 'bash')])],
  });
  t.hop('child', 'kernel', {
    duration: 2,
    title: same('execve()'),
    detail: L(
      `The child replaces its program image with ${BINARY}. The PID, the parent and the open file descriptors stay; code, heap and stack are new, and any caught signals fall back to their default action.`,
      `Tiến trình con thay chương trình đang chạy bằng ${BINARY}. PID, tiến trình cha và các file descriptor đang mở được giữ nguyên; mã, heap và stack là mới, còn những tín hiệu đang có handler thì quay về hành động mặc định.`,
    ),
    packet: syscall(
      'execve',
      `execve("${BINARY}", ["server", "--port", "8080"], envp)`,
      `PID ${CHILD_PID} (bash)`,
      '0',
      L('On success execve() never returns to the old program: there is no old program left to return to.', 'Khi thành công, execve() không bao giờ quay về chương trình cũ: chẳng còn chương trình cũ nào để quay về.'),
    ),
    state: [processTable([bash('R'), child('R', COMMAND)])],
  });
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same('waitpid()'),
    detail: L(
      'Meanwhile the parent calls waitpid() and sleeps until its child changes state. That is all "running in the foreground" means: the shell is blocked, waiting to collect an exit status.',
      'Trong lúc đó tiến trình cha gọi waitpid() và ngủ cho đến khi tiến trình con đổi trạng thái. "Chạy ở foreground" chỉ có nghĩa như vậy: shell bị chặn lại, chờ để nhận exit status.',
    ),
    packet: syscall(
      'waitpid',
      'wait4(-1, &status, WSTOPPED|WCONTINUED, NULL)',
      `PID ${SHELL_PID} (bash)`,
      '… (blocked)',
      L('On Linux, waitpid() is the wait4() system call. It does not return until a child exits, stops or continues.', 'Trên Linux, waitpid() chính là system call wait4(). Nó chỉ trả về khi một tiến trình con thoát, bị dừng hoặc chạy tiếp.'),
    ),
    state: [processTable([bash('S'), child('R', COMMAND)])],
  });
}

// --- Scenario 1: SIGTERM is handled -------------------------------------------

export function gracefulStop(): Trace {
  const t = traceBuilder({
    id: 'linux-process-lifecycle-sigterm',
    title: L('Process lifecycle: SIGTERM handled', 'Vòng đời tiến trình: SIGTERM được xử lý'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  startServer(t);
  t.local('child', {
    duration: 40,
    title: L('Handler installed, serving', 'Cài handler rồi phục vụ'),
    detail: L(
      'The server registers a handler for SIGTERM with sigaction(), binds port 8080 and sleeps in epoll_wait() until a connection arrives. Declaring up front how it wants to be stopped is what makes a clean shutdown possible later.',
      'Server đăng ký handler cho SIGTERM bằng sigaction(), bind cổng 8080 rồi ngủ trong epoll_wait() cho tới khi có kết nối. Khai báo từ đầu mình muốn được dừng như thế nào chính là điều giúp việc tắt êm sau này khả thi.',
    ),
    state: [
      signalPanel([
        ['SIGTERM (15)', 'handler on_term()', true],
        ['SIGKILL (9)', CANNOT_CHANGE],
        [`SigCgt (/proc/${CHILD_PID}/status)`, '0000000000004000', true],
        [PENDING, '—'],
      ]),
      processTable([bash('S'), child('S', COMMAND)]),
    ],
  });

  t.phase(L('Stop: SIGTERM', 'Dừng: SIGTERM'));
  t.hop('supervisor', 'kernel', {
    wait: UPTIME_MS,
    duration: 1,
    title: same(`kill(${CHILD_PID}, SIGTERM)`),
    detail: L(
      `The supervisor asks the kernel to send SIGTERM, the polite request to terminate. The kernel checks that the sender may signal this process (same user), then marks signal 15 as pending for PID ${CHILD_PID}.`,
      `Trình giám sát nhờ kernel gửi SIGTERM, lời đề nghị kết thúc một cách lịch sự. Kernel kiểm tra bên gửi có quyền gửi tín hiệu cho tiến trình này không (cùng user), rồi đánh dấu tín hiệu 15 đang chờ xử lý cho PID ${CHILD_PID}.`,
    ),
    packet: syscall('kill-term', `kill(${CHILD_PID}, SIGTERM)`, `PID ${SUPERVISOR_PID} (stop.sh), uid ${UID}`, '0'),
    state: [
      signalPanel([
        ['SIGTERM (15)', 'handler on_term()'],
        ['SIGKILL (9)', CANNOT_CHANGE],
        [PENDING, 'SIGTERM', true],
      ]),
    ],
  });
  t.hop('kernel', 'child', {
    duration: 1,
    title: L('SIGTERM delivered', 'SIGTERM được chuyển tới'),
    detail: L(
      'A signal is delivered when its target next returns to user mode: the kernel wakes the server, epoll_wait() fails with EINTR and execution jumps into the handler. One request from a client is still in flight at this moment.',
      'Tín hiệu được chuyển tới khi tiến trình đích quay lại user mode: kernel đánh thức server, epoll_wait() trả về lỗi EINTR và luồng thực thi nhảy vào handler. Ngay lúc này vẫn còn một yêu cầu của client đang dang dở.',
    ),
    packet: signal('sigterm', 'SIGTERM (15)', [{ name: 'si_signo', value: '15 (SIGTERM)' }, ...SENT_BY_SUPERVISOR]),
    state: [
      signalPanel([
        ['SIGTERM (15)', L('handler on_term() running', 'handler on_term() đang chạy'), true],
        ['SIGKILL (9)', CANNOT_CHANGE],
        [PENDING, '—', true],
      ]),
      processTable([bash('S'), child('R', COMMAND)]),
    ],
  });
  t.local('child', {
    duration: 2,
    title: L('Graceful shutdown begins', 'Bắt đầu tắt êm'),
    detail: L(
      'The handler only sets a flag, because very little is safe to do inside a signal handler. The main loop sees the flag and closes the listening socket so that no new connections arrive, but it keeps working on the request already in flight.',
      'Handler chỉ bật một cờ, vì bên trong signal handler có rất ít việc an toàn để làm. Vòng lặp chính thấy cờ, đóng socket đang lắng nghe để không nhận thêm kết nối mới, nhưng vẫn xử lý tiếp yêu cầu đang dang dở.',
    ),
    state: [
      serverPanel([
        ['shutting_down', 'true', true],
        ['listen :8080', CLOSED, true],
        [IN_FLIGHT, '1'],
      ]),
    ],
  });
  t.hop('child', 'client', {
    wait: 180,
    duration: 12,
    title: L('Last response sent', 'Gửi phản hồi cuối cùng'),
    detail: L(
      'The in-flight request completes and its response goes out with Connection: close. Finishing the work it had already accepted is the whole difference between a graceful stop and a crash.',
      'Yêu cầu đang dang dở được xử lý xong và phản hồi được gửi đi kèm Connection: close. Làm cho xong phần việc đã nhận chính là toàn bộ khác biệt giữa tắt êm và crash.',
    ),
    packet: {
      id: 'last-response',
      summary: 'HTTP/1.1 200 OK (Connection: close)',
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: '200 OK',
          fields: [
            { name: 'Status', value: '200 OK' },
            { name: 'Connection', value: 'close', note: L('Tells the client not to reuse this connection: the server is going away.', 'Báo cho client đừng dùng lại kết nối này: server sắp rời đi.') },
            { name: 'Content-Length', value: '512' },
          ],
        },
        { name: 'TCP', summary: '10.0.4.7:8080 → 10.0.4.18:51844', fields: [{ name: 'Source port', value: '8080' }] },
      ],
    },
    state: [
      serverPanel([
        ['shutting_down', 'true'],
        ['listen :8080', CLOSED],
        [IN_FLIGHT, '0', true],
      ]),
    ],
  });
  t.hop('child', 'kernel', {
    duration: 1,
    title: same('exit(0)'),
    detail: L(
      'With nothing left to do, the server calls exit(0). The kernel frees its memory and closes its files but keeps the process-table entry, because the exit status must survive until the parent asks for it: the process is now a zombie.',
      'Không còn việc gì, server gọi exit(0). Kernel giải phóng bộ nhớ và đóng các file của nó nhưng vẫn giữ lại mục trong bảng tiến trình, vì exit status phải tồn tại cho tới khi tiến trình cha hỏi đến: tiến trình giờ là một zombie.',
    ),
    packet: syscall(
      'exit',
      'exit_group(0)',
      `PID ${CHILD_PID} (server)`,
      '?',
      L('exit() ends every thread of the process and never returns; strace prints "?" for its result.', 'exit() kết thúc mọi thread của tiến trình và không bao giờ trả về; strace in "?" cho kết quả của nó.'),
    ),
    state: [processTable([bash('S'), child('Z', '[server] <defunct>')])],
  });
  t.hop('kernel', 'shell', {
    duration: 1,
    title: L('SIGCHLD wakes the parent', 'SIGCHLD đánh thức tiến trình cha'),
    detail: L(
      'The kernel sends SIGCHLD to the parent and makes it runnable again. The child is dead but still listed: its entry stays until the parent actually collects the status.',
      'Kernel gửi SIGCHLD cho tiến trình cha và cho nó chạy lại. Tiến trình con đã chết nhưng vẫn còn trong danh sách: mục của nó nằm đó cho tới khi tiến trình cha thực sự nhận lấy status.',
    ),
    packet: signal('sigchld-exited', 'SIGCHLD (17)', [
      { name: 'si_signo', value: '17 (SIGCHLD)' },
      { name: 'si_code', value: 'CLD_EXITED', note: L('The child called exit() by itself.', 'Tiến trình con tự gọi exit().') },
      { name: 'si_pid', value: String(CHILD_PID) },
      { name: 'si_status', value: '0' },
    ]),
    state: [processTable([bash('R'), child('Z', '[server] <defunct>')])],
  });
  t.local('shell', {
    duration: 1,
    status: 'success',
    title: L('Exit status reaped', 'Thu dọn và nhận exit status'),
    detail: L(
      `waitpid() returns ${CHILD_PID} with the status word, and in doing so the kernel finally deletes the entry: the zombie is reaped and its PID can be reused. bash decodes the status as a normal exit with code 0, so $? is 0.`,
      `waitpid() trả về ${CHILD_PID} kèm status word, và cũng chính lúc đó kernel xoá mục này khỏi bảng tiến trình: zombie đã được thu dọn và PID có thể được dùng lại. bash giải mã status thành thoát bình thường với mã 0, nên $? bằng 0.`,
    ),
    state: [
      waitPanel([
        [WAIT4_RETURNED, String(CHILD_PID), true],
        ['status word', '0x0000', true],
        ['WIFEXITED', 'true'],
        ['WEXITSTATUS', '0'],
        ['$?', '0', true],
      ]),
      processTable([bash('R')]),
    ],
  });

  return t.build(
    {
      ok: true,
      code: 'clean-exit',
      summary: L(
        'SIGTERM was handled: the server stopped accepting connections, finished its last request, exited with status 0 and was reaped by its parent. Nothing was lost.',
        'SIGTERM đã được xử lý: server ngừng nhận kết nối, làm xong yêu cầu cuối cùng, thoát với status 0 và được tiến trình cha thu dọn. Không có gì bị mất.',
      ),
    },
    { exitStatus: 0, signal: 15, graceful: true, requestsLost: 0 },
  );
}

// --- Scenario 2: SIGTERM is ignored, SIGKILL follows --------------------------

export function forcedKill(): Trace {
  const t = traceBuilder({
    id: 'linux-process-lifecycle-sigkill',
    title: L('Process lifecycle: SIGTERM ignored, SIGKILL', 'Vòng đời tiến trình: bỏ qua SIGTERM, nhận SIGKILL'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  startServer(t);
  t.local('child', {
    duration: 40,
    title: L('SIGTERM set to ignore', 'Đặt SIGTERM thành bỏ qua'),
    detail: L(
      'At startup this build of the server calls signal(SIGTERM, SIG_IGN), a shortcut someone added so that long jobs are never interrupted. From now on the kernel will throw SIGTERM away instead of delivering it.',
      'Khi khởi động, bản build này của server gọi signal(SIGTERM, SIG_IGN), một lối tắt ai đó thêm vào để các job dài không bao giờ bị ngắt. Từ giờ kernel sẽ vứt bỏ SIGTERM thay vì chuyển nó tới tiến trình.',
    ),
    state: [
      signalPanel([
        ['SIGTERM (15)', L('SIG_IGN (ignored)', 'SIG_IGN (bỏ qua)'), true],
        ['SIGKILL (9)', CANNOT_CHANGE],
        [`SigIgn (/proc/${CHILD_PID}/status)`, '0000000000004000', true],
        [PENDING, '—'],
      ]),
      processTable([bash('S'), child('S', COMMAND)]),
    ],
  });

  t.phase(L('Stop: SIGTERM, then SIGKILL', 'Dừng: SIGTERM, rồi SIGKILL'));
  t.hop('supervisor', 'kernel', {
    wait: UPTIME_MS,
    duration: 1,
    title: same(`kill(${CHILD_PID}, SIGTERM)`),
    detail: L(
      'The supervisor sends the polite request first, as it should. kill() returns 0, but that only means the kernel accepted the signal, not that the process will act on it.',
      'Trình giám sát gửi lời đề nghị lịch sự trước, đúng như nên làm. kill() trả về 0, nhưng điều đó chỉ có nghĩa kernel đã nhận tín hiệu, không có nghĩa tiến trình sẽ làm theo.',
    ),
    packet: syscall('kill-term', `kill(${CHILD_PID}, SIGTERM)`, `PID ${SUPERVISOR_PID} (stop.sh), uid ${UID}`, '0'),
  });
  t.local('kernel', {
    status: 'dropped',
    title: L('Signal discarded', 'Tín hiệu bị loại bỏ'),
    detail: L(
      'Because the disposition of SIGTERM is SIG_IGN, the kernel discards the signal the moment it is generated. Nothing is queued and not one line of the server runs in response, so it keeps serving as if nothing had happened.',
      'Vì SIGTERM đang được đặt là SIG_IGN, kernel loại bỏ tín hiệu ngay khi nó vừa được tạo ra. Không có gì được xếp hàng và không một dòng mã nào của server chạy để đáp lại, nên nó vẫn phục vụ như chưa có chuyện gì xảy ra.',
    ),
    state: [
      signalPanel([
        ['SIGTERM (15)', L('SIG_IGN → discarded', 'SIG_IGN → bị loại bỏ'), true],
        ['SIGKILL (9)', CANNOT_CHANGE],
        [PENDING, '—'],
      ]),
      processTable([bash('S'), child('S', COMMAND)]),
    ],
  });
  t.local('supervisor', {
    duration: GRACE_SECONDS * 1000,
    title: L('Grace period expires', 'Hết thời gian ân hạn'),
    detail: L(
      `The supervisor probes with kill(${CHILD_PID}, 0) once a second for ${GRACE_SECONDS} seconds, and the process is there every time. A grace period gives a well-behaved process time to finish its work; this one will never use it.`,
      `Trình giám sát thăm dò bằng kill(${CHILD_PID}, 0) mỗi giây một lần trong ${GRACE_SECONDS} giây, và lần nào tiến trình cũng vẫn còn đó. Thời gian ân hạn là để một tiến trình ngoan kịp làm nốt việc; tiến trình này thì sẽ không bao giờ dùng đến.`,
    ),
    state: [
      panel('grace', 'supervisor', L('Supervisor: stop sequence', 'Trình giám sát: trình tự dừng'), [
        [L('sent', 'đã gửi'), 'SIGTERM'],
        [L('grace period', 'thời gian ân hạn'), `${GRACE_SECONDS} s / ${GRACE_SECONDS} s`, true],
        [`kill(${CHILD_PID}, 0)`, L('0 (still alive)', '0 (vẫn còn sống)')],
        [L('next', 'bước tiếp theo'), 'SIGKILL', true],
      ]),
    ],
  });
  t.hop('supervisor', 'kernel', {
    duration: 1,
    title: same(`kill(${CHILD_PID}, SIGKILL)`),
    detail: L(
      'Out of patience, the supervisor escalates to SIGKILL. Signal 9 is special: a process can neither catch, block nor ignore it, which makes it the one stop request that always works.',
      'Hết kiên nhẫn, trình giám sát leo thang lên SIGKILL. Tín hiệu 9 đặc biệt ở chỗ tiến trình không thể bắt, chặn hay bỏ qua nó, nên đây là yêu cầu dừng duy nhất luôn có hiệu lực.',
    ),
    packet: syscall('kill-kill', `kill(${CHILD_PID}, SIGKILL)`, `PID ${SUPERVISOR_PID} (stop.sh), uid ${UID}`, '0'),
  });
  t.hop('kernel', 'child', {
    duration: 1,
    status: 'error',
    title: L('Killed by the kernel', 'Bị kernel kết liễu'),
    detail: L(
      'SIGKILL is never handed to user code: the kernel itself tears the process down. No cleanup runs, so buffers are not flushed, lock files and temporary files stay behind, and every open connection is simply closed.',
      'SIGKILL không bao giờ được trao cho mã ở user space: chính kernel tự tay huỷ tiến trình. Không có bước dọn dẹp nào chạy, nên buffer không được flush, lock file và file tạm nằm lại, còn mọi kết nối đang mở bị đóng thẳng tay.',
    ),
    packet: signal('sigkill', 'SIGKILL (9)', [
      { name: 'si_signo', value: '9 (SIGKILL)', note: L('Cannot be caught, blocked or ignored: sigaction() refuses to change it.', 'Không thể bắt, chặn hay bỏ qua: sigaction() từ chối thay đổi tín hiệu này.') },
      ...SENT_BY_SUPERVISOR,
    ]),
    state: [
      serverPanel([
        ['handler', L('none', 'không có'), true],
        [IN_FLIGHT, L('1 (abandoned)', '1 (bị bỏ dở)'), true],
        [L('log buffer', 'buffer log'), L('not flushed', 'chưa được flush'), true],
      ]),
    ],
  });
  t.hop('child', 'client', {
    duration: 12,
    status: 'dropped',
    title: L('In-flight request lost', 'Mất yêu cầu đang xử lý'),
    detail: L(
      'The request that was being processed never gets its response: the kernel closes the socket and the client sees the connection end with nothing in it. This is the user-visible price of a forced kill.',
      'Yêu cầu đang được xử lý không bao giờ nhận được phản hồi: kernel đóng socket và client thấy kết nối kết thúc mà không có dữ liệu nào. Đây là cái giá người dùng nhìn thấy được của một lần kill cưỡng bức.',
    ),
    packet: {
      id: 'connection-closed',
      summary: '10.0.4.7:8080 → 10.0.4.18:51844 [FIN, ACK] len=0',
      tone: 'tcp',
      layers: [
        {
          name: 'TCP',
          summary: '[FIN, ACK] len=0',
          fields: [
            { name: 'Flags', value: 'FIN, ACK', note: L('Sent by the kernel while it closes the dead process\'s sockets, not by the server.', 'Do kernel gửi khi đóng các socket của tiến trình đã chết, không phải do server gửi.') },
            { name: 'Payload', value: '0 bytes' },
          ],
        },
        {
          name: 'HTTP',
          summary: 'no response',
          fields: [{ name: 'curl', value: '(52) Empty reply from server', note: L('What the client reports: the connection closed before any response arrived.', 'Điều client báo lại: kết nối đóng trước khi có phản hồi nào tới.') }],
        },
      ],
    },
  });
  t.local('kernel', {
    title: same('Zombie'),
    detail: L(
      'The process is dead, but its entry stays in the process table in state Z, holding the termination status for the parent. A zombie uses no memory and no CPU, only a PID, and it cannot be killed again: it disappears only when it is reaped.',
      'Tiến trình đã chết, nhưng mục của nó vẫn nằm trong bảng tiến trình ở trạng thái Z, giữ thông tin kết thúc cho tiến trình cha. Zombie không dùng bộ nhớ hay CPU, chỉ chiếm một PID, và không thể bị kill thêm lần nữa: nó chỉ biến mất khi được thu dọn.',
    ),
    state: [processTable([bash('S'), child('Z', '[server] <defunct>')])],
  });
  t.hop('kernel', 'shell', {
    duration: 1,
    title: L('SIGCHLD wakes the parent', 'SIGCHLD đánh thức tiến trình cha'),
    detail: L(
      'The kernel sends SIGCHLD to the parent and makes it runnable again. This time the signal says the child did not exit by itself: it was killed.',
      'Kernel gửi SIGCHLD cho tiến trình cha và cho nó chạy lại. Lần này tín hiệu cho biết tiến trình con không tự thoát: nó đã bị kill.',
    ),
    packet: signal('sigchld-killed', 'SIGCHLD (17)', [
      { name: 'si_signo', value: '17 (SIGCHLD)' },
      { name: 'si_code', value: 'CLD_KILLED', note: L('The child was terminated by a signal.', 'Tiến trình con bị một tín hiệu kết thúc.') },
      { name: 'si_pid', value: String(CHILD_PID) },
      { name: 'si_status', value: '9', note: L('For CLD_KILLED this is the number of the signal that did it.', 'Với CLD_KILLED, đây là số của tín hiệu đã gây ra việc đó.') },
    ]),
    state: [processTable([bash('R'), child('Z', '[server] <defunct>')])],
  });
  t.local('shell', {
    duration: 1,
    status: 'error',
    title: same('Exit status 137'),
    detail: L(
      'waitpid() returns with a status word that says "terminated by signal 9", and the zombie is reaped. bash prints Killed and sets $? to 128 + 9 = 137, the shell convention for death by signal: later, that number is your clue that this was a forced kill and not a bug in the program.',
      'waitpid() trả về với status word mang nghĩa "bị kết thúc bởi tín hiệu 9", và zombie được thu dọn. bash in ra Killed rồi đặt $? thành 128 + 9 = 137, quy ước của shell cho trường hợp chết vì tín hiệu: về sau, con số ấy là manh mối cho biết đây là một lần kill cưỡng bức chứ không phải bug trong chương trình.',
    ),
    state: [
      waitPanel([
        [WAIT4_RETURNED, String(CHILD_PID), true],
        ['status word', '0x0009', true],
        ['WIFSIGNALED', 'true', true],
        ['WTERMSIG', '9 (SIGKILL)', true],
        ['$?', '137 (128 + 9)', true],
      ]),
      processTable([bash('R')]),
    ],
  });

  return t.build(
    {
      ok: false,
      code: 'sigkill-after-grace',
      summary: L(
        `The server ignored SIGTERM, so after a ${GRACE_SECONDS}-second grace period it was killed with SIGKILL: no cleanup, one request lost, exit status 137. Handling SIGTERM is what turns a kill into a shutdown.`,
        `Server bỏ qua SIGTERM, nên sau ${GRACE_SECONDS} giây ân hạn nó bị kill bằng SIGKILL: không dọn dẹp, mất một yêu cầu, exit status 137. Xử lý SIGTERM chính là thứ biến một lần kill thành một lần tắt đàng hoàng.`,
      ),
    },
    { exitStatus: 137, signal: 9, graceful: false, requestsLost: 1 },
  );
}
