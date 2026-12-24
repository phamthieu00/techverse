import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Lab: stop a server without losing work. The learner chooses how the server
 * treats SIGTERM, how long its shutdown may take, which signal the launcher
 * sends, the grace period before SIGKILL, and whether the launcher reaps its
 * child. The simulation follows the real rules: default SIGTERM kills at once
 * (status 143), SIG_IGN discards the signal, a handler drains, SIGKILL cannot
 * be caught, and an exited child stays a zombie until its parent waits for it.
 */

const LAUNCHER_PID = 4120;
const SERVER_PID = 4127;
/** The in-flight request still needs this long when the stop arrives. */
const REQUEST_REMAINING_MS = 6000;
/** How long the server needs to close its listener and exit after draining. */
const EXIT_COST_MS = 40;

export type SigtermAction = 'default' | 'ignore' | 'handler';
export type StopSignal = 'SIGTERM' | 'SIGINT' | 'SIGKILL';

const SIGNAL_NUMBER: Record<StopSignal, number> = { SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };
const SIGNAL_NAME: Record<number, string> = { 2: 'SIGINT', 9: 'SIGKILL', 15: 'SIGTERM' };

const NODES: TraceNode[] = [
  { id: 'launcher', kind: 'process', label: L('Launcher (parent)', 'Launcher (tiến trình cha)'), caption: `launcher · PID ${LAUNCHER_PID}`, position: { x: 0, y: 140 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('syscalls · signals', 'syscall · tín hiệu'), position: { x: 220, y: 140 } },
  { id: 'server', kind: 'process', label: L('Server (child)', 'Server (tiến trình con)'), caption: `PID ${SERVER_PID} · :8080`, position: { x: 440, y: 140 } },
  { id: 'client', kind: 'client', label: same('HTTP client'), caption: 'curl · 10.0.4.18', position: { x: 660, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'launcher-kernel', a: 'launcher', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-server', a: 'kernel', b: 'server', label: L('signal', 'tín hiệu'), logical: true },
  { id: 'server-client', a: 'server', b: 'client', label: 'TCP :8080' },
];

export interface StopConfig {
  sigterm: SigtermAction;
  stopSignal: StopSignal;
  /** Seconds the server's own shutdown waits for in-flight requests. */
  drainTimeout: number;
  /** Seconds the launcher waits before escalating to SIGKILL. */
  grace: number;
  reap: boolean;
}

/** What happened to the server, computed from the signal rules. */
export interface StopOutcome {
  /** Milliseconds after the stop request when the process ended. */
  endedAt: number;
  /** 0 when it called exit(); otherwise the number of the signal that killed it. */
  termSignal: number;
  exitCode: number;
  /** The shell-style status: the exit code, or 128 + signal. */
  shellStatus: number;
  sigkillSent: boolean;
  requestFinished: boolean;
  /** The stop signal never reached user code. */
  discarded: boolean;
}

export function stopOutcome(config: StopConfig): StopOutcome {
  const graceMs = config.grace * 1000;
  const killed = (endedAt: number, signal: number, sigkillSent: boolean, discarded = false): StopOutcome => ({
    endedAt,
    termSignal: signal,
    exitCode: 0,
    shellStatus: 128 + signal,
    sigkillSent,
    requestFinished: false,
    discarded,
  });
  if (config.stopSignal === 'SIGKILL') return killed(0, 9, true);
  // Only SIGTERM's disposition is configured; SIGINT keeps its default action.
  if (config.stopSignal === 'SIGINT') return killed(0, 2, false);
  if (config.sigterm === 'default') return killed(0, 15, false);
  if (config.sigterm === 'ignore') return killed(graceMs, 9, true, true);
  const drainMs = config.drainTimeout * 1000;
  const finished = drainMs >= REQUEST_REMAINING_MS;
  const exitAt = Math.min(drainMs, REQUEST_REMAINING_MS) + EXIT_COST_MS;
  if (exitAt >= graceMs) {
    return { ...killed(graceMs, 9, true), requestFinished: finished && REQUEST_REMAINING_MS < graceMs };
  }
  return { endedAt: exitAt, termSignal: 0, exitCode: 0, shellStatus: 0, sigkillSent: false, requestFinished: finished, discarded: false };
}

function readConfig(config: LabConfig): StopConfig {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
  const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback);
  return {
    sigterm: pick(config.sigterm, ['default', 'ignore', 'handler'] as const, 'default'),
    stopSignal: pick(config.stopSignal, ['SIGTERM', 'SIGINT', 'SIGKILL'] as const, 'SIGTERM'),
    drainTimeout: Math.max(0, Math.min(30, num(config.drainTimeout, 3))),
    grace: Math.max(1, Math.min(30, num(config.grace, 5))),
    reap: config.reap === true,
  };
}

// --- Trace helpers -------------------------------------------------------------

function syscall(id: string, call: string, caller: string, result: string): Packet {
  return {
    id,
    summary: `${call} = ${result}`,
    tone: 'control',
    layers: [{ name: 'System call', summary: call, fields: [{ name: 'Call', value: call }, { name: 'Caller', value: caller }, { name: 'Returns', value: result }] }],
  };
}

function processTable(serverState: string | undefined): StatePanel {
  const rows = [[String(LAUNCHER_PID), '4098', 'S', 'launcher ./server']];
  if (serverState) rows.push([String(SERVER_PID), String(LAUNCHER_PID), serverState, serverState === 'Z' ? '[server] <defunct>' : 'server --port 8080']);
  return { id: 'process-table', nodeId: 'kernel', title: L('Process table (excerpt)', 'Bảng tiến trình (trích)'), columns: ['PID', 'PPID', 'STATE', 'CMD'], rows };
}

function dispositionPanel(config: StopConfig): StatePanel {
  const terminate = L('SIG_DFL (terminate)', 'SIG_DFL (kết thúc tiến trình)');
  const sigterm = { default: terminate, ignore: 'SIG_IGN', handler: 'handler on_term()' }[config.sigterm];
  return {
    id: 'dispositions',
    nodeId: 'server',
    title: L(`Signal dispositions of PID ${SERVER_PID}`, `Cách xử lý tín hiệu của PID ${SERVER_PID}`),
    rows: [
      { label: 'SIGTERM (15)', value: sigterm, changed: true },
      { label: 'SIGINT (2)', value: terminate },
      { label: 'SIGKILL (9)', value: L('SIG_DFL (cannot be changed)', 'SIG_DFL (không thể thay đổi)') },
      { label: 'shutdown timeout', value: `${config.drainTimeout} s` },
    ],
  };
}

const seconds = (ms: number) => (ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 2);

// --- Simulation ------------------------------------------------------------------

export function simulateStop(raw: LabConfig): Trace {
  const config = readConfig(raw);
  const outcome = stopOutcome(config);
  const signo = SIGNAL_NUMBER[config.stopSignal];
  const t = traceBuilder({
    id: 'linux-stop-lab',
    title: L('Stopping the server', 'Dừng server'),
    nodes: NODES,
    links: LINKS,
    lanes: ['launcher', 'kernel', 'server', 'client'],
  });

  t.phase(L('Running', 'Đang chạy'));
  t.local('server', {
    duration: 5,
    title: L('Serving one slow request', 'Đang phục vụ một yêu cầu chậm'),
    detail: L(
      `The server is in the middle of an upload that needs ${REQUEST_REMAINING_MS / 1000} more seconds. Its signal dispositions were set at startup and are shown here.`,
      `Server đang xử lý dở một lượt upload cần thêm ${REQUEST_REMAINING_MS / 1000} giây nữa. Cách xử lý tín hiệu của nó đã được đặt lúc khởi động và hiện ở đây.`,
    ),
    state: [dispositionPanel(config), processTable('S')],
  });

  t.phase(L('Stop request', 'Yêu cầu dừng'));
  t.hop('launcher', 'kernel', {
    title: same(`kill(${SERVER_PID}, ${config.stopSignal})`),
    detail: L(
      `The launcher asks the kernel to send ${config.stopSignal} (${signo}). kill() returns 0 as soon as the signal is accepted; it says nothing about what the process will do.`,
      `Launcher nhờ kernel gửi ${config.stopSignal} (${signo}). kill() trả về 0 ngay khi tín hiệu được chấp nhận; nó không cho biết tiến trình sẽ phản ứng thế nào.`,
    ),
    duration: 1,
    packet: syscall('kill-stop', `kill(${SERVER_PID}, ${config.stopSignal})`, `PID ${LAUNCHER_PID} (launcher)`, '0'),
  });

  const start = t.now;
  if (outcome.discarded) {
    t.local('kernel', {
      status: 'dropped',
      title: L('SIGTERM discarded', 'SIGTERM bị loại bỏ'),
      detail: L(
        'The disposition is SIG_IGN, so the kernel throws the signal away the moment it is generated. The server never learns that anyone asked it to stop.',
        'Cách xử lý đang là SIG_IGN, nên kernel vứt tín hiệu đi ngay khi nó được tạo ra. Server không bao giờ biết có ai đã yêu cầu nó dừng.',
      ),
    });
  } else if (config.stopSignal === 'SIGTERM' && config.sigterm === 'handler') {
    const drainMs = config.drainTimeout * 1000;
    t.hop('kernel', 'server', {
      title: L('SIGTERM delivered to the handler', 'SIGTERM được chuyển tới handler'),
      detail: L(
        `on_term() sets a flag; the main loop closes the listening socket and waits up to ${config.drainTimeout} s for in-flight requests.`,
        `on_term() bật một cờ; vòng lặp chính đóng socket đang lắng nghe và chờ tối đa ${config.drainTimeout} giây cho các yêu cầu đang dở.`,
      ),
      duration: 1,
    });
    const until = Math.min(drainMs, REQUEST_REMAINING_MS, config.grace * 1000);
    t.local('server', {
      duration: Math.max(1, until),
      title: L('Draining', 'Đang drain'),
      detail: outcome.requestFinished
        ? L('The upload finishes within the shutdown timeout.', 'Lượt upload hoàn tất trong thời hạn shutdown.')
        : L(
            `Draining stops after ${seconds(until)} s, before the upload is done.`,
            `Việc drain dừng lại sau ${seconds(until)} giây, trước khi lượt upload xong.`,
          ),
    });
    if (outcome.requestFinished) {
      t.hop('server', 'client', {
        title: L('Last response sent', 'Gửi phản hồi cuối cùng'),
        detail: L('HTTP/1.1 201 Created, Connection: close. The work that was accepted is finished.', 'HTTP/1.1 201 Created, Connection: close. Phần việc đã nhận được làm cho xong.'),
        duration: 12,
      });
    }
  }

  if (outcome.sigkillSent && config.stopSignal !== 'SIGKILL') {
    const waited = Math.max(0, start + outcome.endedAt - t.now);
    t.local('launcher', {
      wait: waited,
      title: L('Grace period expired', 'Hết thời gian ân hạn'),
      detail: L(
        `${config.grace} s after the stop request the server is still alive, so the launcher escalates.`,
        `${config.grace} giây sau yêu cầu dừng, server vẫn còn sống, nên launcher leo thang.`,
      ),
    });
    t.hop('launcher', 'kernel', {
      title: same(`kill(${SERVER_PID}, SIGKILL)`),
      detail: L('Signal 9 cannot be caught, blocked or ignored.', 'Tín hiệu 9 không thể bị bắt, chặn hay bỏ qua.'),
      duration: 1,
      packet: syscall('kill-kill', `kill(${SERVER_PID}, SIGKILL)`, `PID ${LAUNCHER_PID} (launcher)`, '0'),
    });
  }

  if (outcome.termSignal !== 0) {
    const name = SIGNAL_NAME[outcome.termSignal] ?? `signal ${outcome.termSignal}`;
    t.hop('kernel', 'server', {
      status: 'error',
      title: L(`Terminated by ${name}`, `Bị ${name} kết thúc`),
      detail:
        outcome.termSignal === 9
          ? L('The kernel tears the process down itself. No user code runs, nothing is flushed.', 'Kernel tự tay huỷ tiến trình. Không mã user nào được chạy, không gì được flush.')
          : L(
              `${name} has no handler, so its default action applies: terminate immediately. No cleanup code runs.`,
              `${name} không có handler, nên hành động mặc định được áp dụng: kết thúc ngay lập tức. Không đoạn mã dọn dẹp nào được chạy.`,
            ),
      duration: 1,
    });
  } else {
    t.hop('server', 'kernel', {
      title: same('exit_group(0)'),
      detail: L('The server exits by itself with code 0.', 'Server tự thoát với mã 0.'),
      duration: 1,
      packet: syscall('exit', 'exit_group(0)', `PID ${SERVER_PID} (server)`, '?'),
    });
  }
  if (!outcome.requestFinished) {
    t.hop('server', 'client', {
      status: 'dropped',
      title: L('Upload cut off', 'Lượt upload bị cắt ngang'),
      detail: L('The kernel closes the socket; curl reports (52) Empty reply from server.', 'Kernel đóng socket; curl báo (52) Empty reply from server.'),
      duration: 12,
    });
  }

  t.phase(L('After the exit', 'Sau khi thoát'));
  const statusWord = outcome.termSignal !== 0 ? `0x${outcome.termSignal.toString(16).padStart(4, '0')}` : `0x${(outcome.exitCode << 8).toString(16).padStart(4, '0')}`;
  t.hop('kernel', 'launcher', {
    title: L('SIGCHLD to the parent', 'SIGCHLD tới tiến trình cha'),
    detail: L(
      `The child is now a zombie holding status word ${statusWord} (${outcome.termSignal !== 0 ? 'CLD_KILLED' : 'CLD_EXITED'}).`,
      `Tiến trình con giờ là zombie, giữ status word ${statusWord} (${outcome.termSignal !== 0 ? 'CLD_KILLED' : 'CLD_EXITED'}).`,
    ),
    duration: 1,
    state: [processTable('Z')],
  });
  if (config.reap) {
    t.local('launcher', {
      status: outcome.shellStatus === 0 ? 'success' : 'error',
      title: same(`waitpid(${SERVER_PID}) = ${SERVER_PID}`),
      detail: L(
        `The launcher reaps its child and the entry disappears. Status ${statusWord} reads as $? = ${outcome.shellStatus}.`,
        `Launcher thu dọn tiến trình con và mục của nó biến mất. Status ${statusWord} được hiểu là $? = ${outcome.shellStatus}.`,
      ),
      state: [
        {
          id: 'wait-status',
          nodeId: 'launcher',
          title: L('What waitpid() returned', 'Kết quả waitpid() trả về'),
          rows: [
            { label: 'status word', value: statusWord, changed: true },
            outcome.termSignal !== 0 ? { label: 'WTERMSIG', value: String(outcome.termSignal) } : { label: 'WEXITSTATUS', value: String(outcome.exitCode) },
            { label: '$?', value: String(outcome.shellStatus), changed: true },
          ],
        },
        processTable(undefined),
      ],
    });
  } else {
    t.local('kernel', {
      status: 'error',
      title: L('Zombie left behind', 'Zombie bị bỏ lại'),
      detail: L(
        `The launcher never calls waitpid(), so PID ${SERVER_PID} stays in state Z, holding its PID and its status until the launcher itself exits.`,
        `Launcher không bao giờ gọi waitpid(), nên PID ${SERVER_PID} nằm lại ở trạng thái Z, giữ PID và status của nó cho tới khi chính launcher thoát.`,
      ),
      state: [processTable('Z')],
    });
  }

  const clean = outcome.shellStatus === 0 && outcome.requestFinished && !outcome.sigkillSent && config.reap;
  const how = outcome.termSignal !== 0 ? `${SIGNAL_NAME[outcome.termSignal]}, status ${outcome.shellStatus}` : 'exit(0)';
  return t.build(
    {
      ok: clean,
      code: outcome.termSignal !== 0 ? 'killed-by-signal' : 'exited',
      summary: L(
        `Ended after ${seconds(outcome.endedAt)} s by ${how}; upload ${outcome.requestFinished ? 'finished' : 'lost'}; ${config.reap ? 'reaped' : 'zombie left behind'}.`,
        `Kết thúc sau ${seconds(outcome.endedAt)} giây bởi ${how}; upload ${outcome.requestFinished ? 'hoàn tất' : 'bị mất'}; ${config.reap ? 'đã được thu dọn' : 'còn sót zombie'}.`,
      ),
    },
    {
      exitStatus: outcome.shellStatus,
      termSignal: outcome.termSignal,
      sigkill: outcome.sigkillSent,
      requestsLost: outcome.requestFinished ? 0 : 1,
      zombie: !config.reap,
      stopMs: outcome.endedAt,
    },
  );
}

function evaluateStop(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const status = Number(facts.exitStatus);
  return [
    {
      id: 'request-finished',
      label: L('The in-flight upload is finished, not cut off', 'Lượt upload đang dở được làm xong, không bị cắt ngang'),
      passed: facts.requestsLost === 0,
    },
    {
      id: 'exit-zero',
      label: L('The server exits by itself with status 0', 'Server tự thoát với status 0'),
      passed: status === 0,
      detail: same(`$? = ${status}`),
    },
    {
      id: 'no-sigkill',
      label: L('SIGKILL is never needed', 'Không cần đến SIGKILL'),
      passed: facts.sigkill === false,
    },
    {
      id: 'reaped',
      label: L('No zombie is left in the process table', 'Không còn zombie nào trong bảng tiến trình'),
      passed: facts.zombie === false,
    },
  ];
}

const SIGNAL_OPTIONS: { value: StopSignal; label: LocalizedText }[] = [
  { value: 'SIGTERM', label: same('SIGTERM (15)') },
  { value: 'SIGINT', label: same('SIGINT (2)') },
  { value: 'SIGKILL', label: same('SIGKILL (9)') },
];

export const stopLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Stop the server so that its last upload finishes, it exits with status 0 on its own, and nothing is left in the process table.',
    'Dừng server sao cho lượt upload cuối cùng được làm xong, nó tự thoát với status 0, và không còn gì sót lại trong bảng tiến trình.',
  ),
  brief: L(
    `A small launcher (PID ${LAUNCHER_PID}) started the server as its child (PID ${SERVER_PID}) and is now asked to stop it. One client upload is in flight and needs **${REQUEST_REMAINING_MS / 1000} more seconds**. You decide how the server treats SIGTERM, how long its own shutdown may wait for requests, which signal the launcher sends, how long the launcher waits before escalating to SIGKILL, and whether it reaps its child. Real tools pick these for you: \`docker stop\` waits 10 s, Kubernetes 30 s, systemd 90 s.`,
    `Một launcher nhỏ (PID ${LAUNCHER_PID}) đã khởi động server làm tiến trình con (PID ${SERVER_PID}) và giờ được yêu cầu dừng nó. Có một lượt upload của client đang dở và còn cần **thêm ${REQUEST_REMAINING_MS / 1000} giây**. Bạn quyết định server xử lý SIGTERM thế nào, shutdown của nó được chờ các yêu cầu bao lâu, launcher gửi tín hiệu nào, launcher chờ bao lâu trước khi leo thang lên SIGKILL, và nó có thu dọn tiến trình con hay không. Các công cụ thật chọn sẵn những giá trị này: \`docker stop\` chờ 10 giây, Kubernetes 30 giây, systemd 90 giây.`,
  ),
  params: [
    {
      id: 'sigterm',
      kind: 'select',
      label: L('Server: SIGTERM disposition', 'Server: cách xử lý SIGTERM'),
      options: [
        { value: 'default', label: L('SIG_DFL (default: terminate)', 'SIG_DFL (mặc định: kết thúc)') },
        { value: 'ignore', label: L('SIG_IGN (ignore)', 'SIG_IGN (bỏ qua)') },
        { value: 'handler', label: L('Handler: drain, then exit(0)', 'Handler: drain rồi exit(0)') },
      ],
      default: 'default',
    },
    {
      id: 'drainTimeout',
      kind: 'number',
      label: L('Server: shutdown timeout', 'Server: shutdown timeout'),
      help: L('How long the handler waits for in-flight requests before exiting anyway.', 'Handler chờ các yêu cầu đang dở tối đa bao lâu trước khi vẫn thoát.'),
      min: 0,
      max: 30,
      unit: 's',
      default: 3,
    },
    { id: 'stopSignal', kind: 'select', label: L('Launcher: stop signal', 'Launcher: tín hiệu dừng'), options: SIGNAL_OPTIONS, default: 'SIGTERM' },
    {
      id: 'grace',
      kind: 'number',
      label: L('Launcher: grace period before SIGKILL', 'Launcher: thời gian ân hạn trước SIGKILL'),
      min: 1,
      max: 30,
      unit: 's',
      default: 5,
    },
    {
      id: 'reap',
      kind: 'toggle',
      label: L('Launcher: reap the child with waitpid()', 'Launcher: thu dọn tiến trình con bằng waitpid()'),
      default: false,
    },
  ],
  simulate: simulateStop,
  evaluate: evaluateStop,
};
