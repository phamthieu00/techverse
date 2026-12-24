import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Challenge: the zombie horde. jobd forks one worker per queued job and never
 * waits for them. Every finished worker stays a zombie, and a zombie keeps its
 * PID, which still counts against the service's TasksMax (the cgroup pids
 * controller uncharges a task only when it is reaped). After 63 jobs the
 * cgroup is full and fork() fails with EAGAIN.
 *
 * The simulation is a small model of that state; every diagnostic prints from it.
 */

const JOBD_PID = 812;
const JOBD_RESTARTED_PID = 3377;
const JOBD_UID = 998;
const FIRST_WORKER_PID = 20431;
const TASKS_MAX = 64;
const RAISED_TASKS_MAX = 4096;
export const BATCH = 70;

/** Job k fails (exit 1) on every seventh job; the others succeed. */
export const jobExitCode = (job: number) => (job % 7 === 0 ? 1 : 0);

export type Reaping = 'none' | 'ignore' | 'handler';

interface Worker {
  job: number;
  pid: number;
  code: number;
}

export interface JobdState {
  pid: number;
  reaping: Reaping;
  pidsMax: number;
  /** Tasks charged to the service's cgroup: jobd itself plus every unreaped child. */
  pidsCurrent: number;
  nextPid: number;
  zombies: Worker[];
  started: Worker[];
  failed: number[];
  recorded: Worker[];
}

function newJobd(pid: number, reaping: Reaping, pidsMax: number, nextPid = FIRST_WORKER_PID): JobdState {
  return { pid, reaping, pidsMax, pidsCurrent: 1, nextPid, zombies: [], started: [], failed: [], recorded: [] };
}

/** Runs the given jobs one after another; each worker exits before the next starts. */
function runJobs(state: JobdState, jobs: number[]): JobdState {
  const next: JobdState = { ...state, zombies: [...state.zombies], started: [], failed: [], recorded: [] };
  for (const job of jobs) {
    if (next.pidsCurrent >= next.pidsMax) {
      next.failed.push(job);
      continue;
    }
    const worker: Worker = { job, pid: next.nextPid, code: jobExitCode(job) };
    next.nextPid += 1;
    next.pidsCurrent += 1;
    next.started.push(worker);
    if (next.reaping === 'none') {
      next.zombies.push(worker);
    } else {
      next.pidsCurrent -= 1;
      if (next.reaping === 'handler') next.recorded.push(worker);
    }
  }
  return next;
}

const allJobs = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

export function brokenState(): JobdState {
  return runJobs(newJobd(JOBD_PID, 'none', TASKS_MAX), allJobs(BATCH));
}

// --- Trace -----------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'systemd', kind: 'process', label: L('systemd (PID 1)', 'systemd (PID 1)'), caption: 'jobd.service · TasksMax=64', position: { x: 0, y: 0 } },
  { id: 'jobd', kind: 'process', label: same('jobd'), caption: `PID ${JOBD_PID}`, position: { x: 0, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'clone · wait4 · pids cgroup', position: { x: 240, y: 80 } },
  { id: 'workers', kind: 'process', label: L('Workers', 'Các worker'), caption: 'jobd-worker', position: { x: 480, y: 80 } },
  { id: 'admin', kind: 'user', label: L('You (root shell)', 'Bạn (shell root)'), caption: 'ssh batch01', position: { x: 240, y: 240 } },
];

const LINKS: TraceLink[] = [
  { id: 'systemd-kernel', a: 'systemd', b: 'kernel', label: 'syscall', logical: true },
  { id: 'jobd-kernel', a: 'jobd', b: 'kernel', label: L('syscall / signal', 'syscall / tín hiệu'), logical: true },
  { id: 'kernel-workers', a: 'kernel', b: 'workers', label: 'fork / exit', logical: true },
  { id: 'admin-kernel', a: 'admin', b: 'kernel', label: 'syscall', logical: true },
];

function cgroupPanel(state: JobdState): StatePanel {
  return {
    id: 'cgroup',
    nodeId: 'kernel',
    title: L('jobd.service cgroup', 'cgroup của jobd.service'),
    rows: [
      { label: 'pids.current', value: String(state.pidsCurrent), changed: true },
      { label: 'pids.max', value: String(state.pidsMax) },
      { label: L('zombies', 'zombie'), value: String(state.zombies.length), changed: true },
    ],
  };
}

function jobdPanel(state: JobdState): StatePanel {
  return {
    id: 'jobd',
    nodeId: 'jobd',
    title: L('jobd: this batch', 'jobd: lượt này'),
    rows: [
      { label: L('started', 'đã khởi động'), value: String(state.started.length) },
      { label: L('fork failed', 'fork thất bại'), value: String(state.failed.length), changed: state.failed.length > 0 },
      { label: L('exit statuses recorded', 'exit status đã ghi lại'), value: String(state.recorded.length) },
    ],
  };
}

const SIGCHLD_STEP: Record<Reaping, { title: LocalizedText; detail: LocalizedText }> = {
  none: {
    title: L('SIGCHLD: default action', 'SIGCHLD: hành động mặc định'),
    detail: L(
      'jobd has no SIGCHLD handler, and the default action of SIGCHLD is to ignore it. That is not the same as SIG_IGN: the signal is dropped, but the child is not reaped. Nobody calls wait4(), so the worker stays in state Z.',
      'jobd không có handler cho SIGCHLD, và hành động mặc định của SIGCHLD là bỏ qua. Điều đó không giống SIG_IGN: tín hiệu bị bỏ đi, nhưng tiến trình con không được thu dọn. Không ai gọi wait4(), nên worker nằm lại ở trạng thái Z.',
    ),
  },
  ignore: {
    title: L('Reaped by the kernel', 'Được kernel tự thu dọn'),
    detail: L(
      'SIGCHLD is set to SIG_IGN, so on Linux the kernel reaps the child at once and throws its exit status away. No zombie, but jobd can no longer learn how the job ended: wait4() would fail with ECHILD.',
      'SIGCHLD được đặt là SIG_IGN, nên trên Linux kernel thu dọn tiến trình con ngay lập tức và vứt exit status của nó đi. Không có zombie, nhưng jobd không còn biết job kết thúc ra sao: wait4() sẽ thất bại với ECHILD.',
    ),
  },
  handler: {
    title: same('wait4(-1, &status, WNOHANG)'),
    detail: L(
      'The SIGCHLD handler calls wait4() in a loop until it returns 0. Each call reaps one zombie and hands jobd its exit status, so the PID is released and the job result is logged.',
      'Handler của SIGCHLD gọi wait4() trong vòng lặp cho tới khi nó trả về 0. Mỗi lần gọi thu dọn một zombie và trao exit status cho jobd, nên PID được giải phóng và kết quả job được ghi lại.',
    ),
  },
};

function traceBatch(t: TraceBuilder, after: JobdState, jobs: number[]): void {
  const first = after.started[0];
  if (first) {
    t.hop('jobd', 'kernel', {
      title: same(`clone() = ${first.pid}`),
      detail: L(`jobd forks a worker for job ${first.job}.`, `jobd fork một worker cho job ${first.job}.`),
      duration: 2,
    });
    t.hop('kernel', 'workers', {
      title: L(`Worker ${first.pid} runs job ${first.job}`, `Worker ${first.pid} chạy job ${first.job}`),
      detail: L('The worker does its work and calls exit().', 'Worker làm xong việc rồi gọi exit().'),
      duration: 300,
    });
    t.hop('workers', 'kernel', {
      title: same(`exit_group(${first.code})`),
      detail: L(
        'The kernel frees the worker\'s memory and files but keeps its process-table entry and its PID: it is a zombie until someone waits for it.',
        'Kernel giải phóng bộ nhớ và file của worker nhưng giữ lại mục trong bảng tiến trình cùng PID của nó: nó là zombie cho tới khi có ai đó chờ nó.',
      ),
      duration: 1,
    });
    t.hop('kernel', 'jobd', { ...SIGCHLD_STEP[after.reaping], duration: 1 });
  }
  const last = after.started[after.started.length - 1];
  if (last && last !== first) {
    t.local('kernel', {
      duration: 300 * (after.started.length - 1),
      title: L(`Jobs ${after.started[1]?.job ?? last.job}–${last.job}`, `Các job ${after.started[1]?.job ?? last.job}–${last.job}`),
      detail: L(
        `The same happens for ${after.started.length - 1} more workers (PIDs ${after.started[1]?.pid ?? last.pid}–${last.pid}).`,
        `Điều tương tự lặp lại với ${after.started.length - 1} worker nữa (PID ${after.started[1]?.pid ?? last.pid}–${last.pid}).`,
      ),
      state: [cgroupPanel(after), jobdPanel(after)],
    });
  }
  const failed = after.failed[0];
  if (failed !== undefined) {
    t.hop('jobd', 'kernel', {
      status: 'error',
      title: same('clone() = -1 EAGAIN'),
      detail: L(
        `Job ${failed}: pids.current is ${after.pidsCurrent} and pids.max is ${after.pidsMax}, so the pids controller refuses the fork. jobd logs "fork: Resource temporarily unavailable" and moves on.`,
        `Job ${failed}: pids.current là ${after.pidsCurrent} còn pids.max là ${after.pidsMax}, nên bộ điều khiển pids từ chối fork. jobd ghi log "fork: Resource temporarily unavailable" rồi bỏ qua.`,
      ),
      duration: 1,
      state: [cgroupPanel(after), jobdPanel(after)],
    });
    if (after.failed.length > 1) {
      t.local('jobd', {
        status: 'error',
        duration: 1000,
        title: L(`${after.failed.length} jobs never started`, `${after.failed.length} job không bao giờ được chạy`),
        detail: L(`Jobs ${after.failed.join(', ')} all fail the same way.`, `Các job ${after.failed.join(', ')} đều thất bại theo cùng một cách.`),
      });
    }
  }
  if (jobs.length === 0) t.local('jobd', { title: L('Nothing to run', 'Không có gì để chạy'), detail: L('The queue is empty.', 'Hàng đợi trống.') });
}

const batchOk = (state: JobdState) => state.failed.length === 0 && state.zombies.length === 0 && state.recorded.length === state.started.length;

function finish(t: TraceBuilder, state: JobdState): Trace {
  const ok = batchOk(state);
  const summary = ok
    ? L(
        `All ${state.started.length} jobs ran, every worker was reaped, and ${state.recorded.filter((w) => w.code !== 0).length} failed jobs were logged with their exit status.`,
        `Cả ${state.started.length} job đều chạy, mọi worker đều được thu dọn, và ${state.recorded.filter((w) => w.code !== 0).length} job lỗi được ghi lại cùng exit status.`,
      )
    : L(
        `${state.started.length} jobs started, ${state.failed.length} could not fork, ${state.zombies.length} zombies remain, ${state.recorded.length} exit statuses recorded.`,
        `${state.started.length} job được chạy, ${state.failed.length} job không fork được, còn ${state.zombies.length} zombie, ${state.recorded.length} exit status được ghi lại.`,
      );
  return t.build(
    { ok, summary, code: state.failed.length > 0 ? 'fork-eagain' : state.zombies.length > 0 ? 'zombies' : ok ? 'healthy' : 'statuses-lost' },
    { started: state.started.length, failed: state.failed.length, zombies: state.zombies.length, recorded: state.recorded.length, pidsCurrent: state.pidsCurrent, pidsMax: state.pidsMax },
  );
}

function newTrace(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: ['admin', 'systemd', 'jobd', 'kernel', 'workers'] });
}

function brokenTrace(): Trace {
  const t = newTrace('linux-zombie-horde', L('The zombie horde', 'Bầy zombie'));
  t.phase(L(`Hourly batch: ${BATCH} jobs`, `Lượt chạy hằng giờ: ${BATCH} job`));
  const state = brokenState();
  traceBatch(t, state, allJobs(BATCH));
  return finish(t, state);
}

type FixId = 'kill-zombies' | 'raise-tasksmax' | 'restart-jobd' | 'sigchld-ign' | 'reap-handler';

function attemptTrace(fix: FixId): Trace {
  const t = newTrace(`linux-zombie-horde-${fix}`, L('The zombie horde', 'Bầy zombie'));
  if (fix === 'kill-zombies') {
    const broken = brokenState();
    t.phase(L('After the batch', 'Sau lượt chạy'));
    t.local('jobd', { title: L('Batch ended with zombies', 'Lượt chạy kết thúc với zombie'), detail: L(`${broken.zombies.length} zombies, ${broken.failed.length} jobs waiting.`, `${broken.zombies.length} zombie, ${broken.failed.length} job đang chờ.`), state: [cgroupPanel(broken)] });
    t.phase(L('kill -9 every zombie', 'kill -9 mọi zombie'));
    t.hop('admin', 'kernel', {
      duration: 50,
      title: same(`kill -9 ${broken.zombies[0]?.pid ?? 0}…${broken.zombies[broken.zombies.length - 1]?.pid ?? 0}`),
      detail: L(
        `kill() returns 0 for each of the ${broken.zombies.length} PIDs, because they still exist, but SIGKILL has nothing left to kill: a zombie runs no code. Only a wait by its parent removes it.`,
        `kill() trả về 0 cho cả ${broken.zombies.length} PID, vì chúng vẫn tồn tại, nhưng SIGKILL chẳng còn gì để kết liễu: zombie không chạy đoạn mã nào. Chỉ khi tiến trình cha chờ nó thì nó mới biến mất.`,
      ),
      state: [cgroupPanel(broken)],
    });
    t.phase(L('Retry the waiting jobs', 'Chạy lại các job đang chờ'));
    const retried = runJobs(broken, broken.failed);
    traceBatch(t, retried, broken.failed);
    return finish(t, retried);
  }
  if (fix === 'restart-jobd') {
    const broken = brokenState();
    t.phase(same('systemctl restart jobd'));
    t.hop('systemd', 'kernel', {
      duration: 30,
      title: same(`kill(${JOBD_PID}, SIGTERM)`),
      detail: L(
        `jobd exits. Its ${broken.zombies.length} zombie children are re-parented to PID 1, which reaps them at once, so pids.current drops to 0. systemd then starts a fresh jobd as PID ${JOBD_RESTARTED_PID}.`,
        `jobd thoát. ${broken.zombies.length} zombie con của nó được chuyển sang làm con của PID 1, và PID 1 thu dọn chúng ngay, nên pids.current giảm về 0. Sau đó systemd khởi động một jobd mới với PID ${JOBD_RESTARTED_PID}.`,
      ),
      state: [cgroupPanel(newJobd(JOBD_RESTARTED_PID, 'none', TASKS_MAX))],
    });
    t.phase(L(`Next hourly batch: ${BATCH} jobs`, `Lượt chạy hằng giờ tiếp theo: ${BATCH} job`));
    const fresh = newJobd(JOBD_RESTARTED_PID, 'none', TASKS_MAX, broken.nextPid);
    const after = runJobs(fresh, allJobs(BATCH));
    traceBatch(t, after, allJobs(BATCH));
    return finish(t, after);
  }
  const reaping: Reaping = fix === 'sigchld-ign' ? 'ignore' : fix === 'reap-handler' ? 'handler' : 'none';
  const pidsMax = fix === 'raise-tasksmax' ? RAISED_TASKS_MAX : TASKS_MAX;
  const fresh = newJobd(JOBD_RESTARTED_PID, reaping, pidsMax);
  t.phase(L(`Hourly batch: ${BATCH} jobs`, `Lượt chạy hằng giờ: ${BATCH} job`));
  const after = runJobs(fresh, allJobs(BATCH));
  traceBatch(t, after, allJobs(BATCH));
  return finish(t, after);
}

// --- Diagnostics (computed from the broken state) ---------------------------------------

const pad = (value: string | number, width: number) => String(value).padStart(width);
const two = (value: number) => String(value).padStart(2, '0');
const clock = (job: number) => `Dec 22 11:${two(Math.floor(job / 60))}:${two(job % 60)}`;

/** Signal masks as /proc/<pid>/status prints them: bit (n - 1) is signal n. */
function sigmask(signals: number[]): string {
  const value = signals.reduce((mask, signal) => mask + 2 ** (signal - 1), 0);
  return value.toString(16).padStart(16, '0');
}

const SIGHUP = 1;
const SIGPIPE = 13;
const SIGTERM = 15;
const SIGCHLD = 17;

export function procStatus(state: JobdState): string {
  const ignored = [SIGPIPE, ...(state.reaping === 'ignore' ? [SIGCHLD] : [])];
  const caught = [SIGHUP, SIGTERM, ...(state.reaping === 'handler' ? [SIGCHLD] : [])];
  return [
    `$ grep -E '^(State|PPid|Threads|Sig(Blk|Ign|Cgt))' /proc/${state.pid}/status`,
    'State:\tS (sleeping)',
    'PPid:\t1',
    'Threads:\t1',
    `SigBlk:\t${sigmask([])}`,
    `SigIgn:\t${sigmask(ignored)}`,
    `SigCgt:\t${sigmask(caught)}`,
  ].join('\n');
}

export function psZombies(state: JobdState): string {
  const rows = state.zombies.slice(0, 5).map((worker) => `${pad(worker.pid, 7)} ${pad(state.pid, 7)} Z    [jobd-worker] <defunct>`);
  const zombieCount = state.zombies.length;
  return [
    `$ ps -o pid,ppid,stat,cmd --ppid ${state.pid} | head -n 6`,
    '    PID    PPID STAT CMD',
    ...rows,
    "$ ps -eo stat= | grep -c '^Z'",
    String(zombieCount),
  ].join('\n');
}

export function systemctlStatus(state: JobdState): string {
  const journal = state.failed.slice(-3).map((job) => `${clock(job)} batch01 jobd[${state.pid}]: job ${job}: fork: Resource temporarily unavailable`);
  return [
    '$ systemctl status jobd --no-pager',
    '● jobd.service - Batch job runner',
    '     Loaded: loaded (/etc/systemd/system/jobd.service; enabled; preset: enabled)',
    '     Active: active (running) since Tue 2026-12-22 09:00:04 UTC; 2h 1min ago',
    `   Main PID: ${state.pid} (jobd)`,
    `      Tasks: ${state.pidsCurrent} (limit: ${state.pidsMax})`,
    '     Memory: 21.3M',
    '     CGroup: /system.slice/jobd.service',
    `             └─${state.pid} /usr/local/bin/jobd --queue /var/spool/jobd`,
    '',
    ...journal,
  ].join('\n');
}

export function cgroupFiles(state: JobdState): string {
  return [
    '$ cd /sys/fs/cgroup/system.slice/jobd.service',
    '$ cat pids.current pids.max',
    String(state.pidsCurrent),
    String(state.pidsMax),
  ].join('\n');
}

export function straceJobd(): string {
  // Re-run the batch while "attached" and print the last few events.
  const state = brokenState();
  const lines: string[] = [`strace: Process ${state.pid} attached`];
  const tail = state.started.slice(-2);
  for (const worker of tail) {
    lines.push(`clone(child_stack=NULL, flags=CLONE_CHILD_CLEARTID|CLONE_CHILD_SETTID|SIGCHLD, child_tidptr=0x7f3a2c1e9a10) = ${worker.pid}`);
    lines.push(`--- SIGCHLD {si_signo=SIGCHLD, si_code=CLD_EXITED, si_pid=${worker.pid}, si_uid=${JOBD_UID}, si_status=${worker.code}, si_utime=0, si_stime=0} ---`);
  }
  for (let i = 0; i < Math.min(2, state.failed.length); i += 1) {
    lines.push('clone(child_stack=NULL, flags=CLONE_CHILD_CLEARTID|CLONE_CHILD_SETTID|SIGCHLD, child_tidptr=0x7f3a2c1e9a10) = -1 EAGAIN (Resource temporarily unavailable)');
  }
  return [`$ strace -p ${state.pid} -e trace=clone,wait4`, ...lines].join('\n');
}

// --- Challenge ---------------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  'kill-zombies': L(
    'kill returned 0 every time, and nothing changed. A zombie has already exited: there is no code left for SIGKILL to stop. Its entry stays until its parent waits for it.',
    'kill trả về 0 mọi lần, và chẳng có gì thay đổi. Zombie đã thoát rồi: không còn đoạn mã nào để SIGKILL dừng lại. Mục của nó chỉ mất khi tiến trình cha chờ nó.',
  ),
  'raise-tasksmax': L(
    'All 70 jobs started this time, but all 70 workers are zombies, and no exit status was recorded. A higher limit only postpones the same wall: the leak grows by one PID per job.',
    'Lần này cả 70 job đều chạy, nhưng cả 70 worker đều thành zombie, và không exit status nào được ghi lại. Nâng giới hạn chỉ dời bức tường ra xa hơn: mỗi job lại rò rỉ thêm một PID.',
  ),
  'restart-jobd': L(
    'The restart cleared the zombies (PID 1 adopted and reaped them), so the problem looked solved. Then the next batch filled the cgroup again and job 64 failed exactly as before. The bug is in jobd, not in its state.',
    'Lần restart dọn sạch zombie (PID 1 nhận nuôi và thu dọn chúng), nên vấn đề trông như đã được giải quyết. Rồi lượt chạy tiếp theo lại làm đầy cgroup và job 64 thất bại y như trước. Lỗi nằm trong jobd, không nằm ở trạng thái của nó.',
  ),
  'sigchld-ign': L(
    'No more zombies: with SIGCHLD set to SIG_IGN the kernel reaps children by itself. But it also discards their exit status, so the 10 failed jobs went unnoticed. The objective asks jobd to record how every job ended.',
    'Không còn zombie: khi SIGCHLD được đặt là SIG_IGN, kernel tự thu dọn tiến trình con. Nhưng nó cũng vứt bỏ exit status của chúng, nên 10 job lỗi trôi qua không ai hay. Mục tiêu yêu cầu jobd ghi lại cách mọi job kết thúc.',
  ),
  'reap-handler': L(
    'Every SIGCHLD now runs a loop of wait4(-1, &status, WNOHANG). Each worker is reaped as soon as it exits, pids.current never rises above 2, and every exit status, including the 10 failures, is logged.',
    'Giờ mỗi SIGCHLD đều chạy một vòng lặp wait4(-1, &status, WNOHANG). Mỗi worker được thu dọn ngay khi thoát, pids.current không bao giờ vượt quá 2, và mọi exit status, kể cả 10 job lỗi, đều được ghi lại.',
  ),
};

const FIX_IDS: readonly FixId[] = ['kill-zombies', 'raise-tasksmax', 'restart-jobd', 'sigchld-ign', 'reap-handler'];

export const zombieHorde: ChallengeDefinition = {
  brief: L(
    `jobd, the batch runner on batch01, forks one worker per job. Every hour a batch of ${BATCH} jobs arrives, and every hour the last few jobs never start: the journal says "fork: Resource temporarily unavailable". The machine has plenty of free memory and CPU.`,
    `jobd, trình chạy batch trên batch01, fork một worker cho mỗi job. Mỗi giờ có một lượt ${BATCH} job, và giờ nào cũng có vài job cuối không bao giờ được chạy: journal ghi "fork: Resource temporarily unavailable". Máy vẫn còn dư nhiều bộ nhớ và CPU.`,
  ),
  objective: L(
    `All ${BATCH} jobs of a batch start, no zombies pile up, and jobd records the exit status of every job.`,
    `Cả ${BATCH} job của một lượt đều được chạy, không có zombie nào tồn đọng, và jobd ghi lại exit status của mọi job.`,
  ),
  symptom: brokenTrace,
  diagnostics: [
    { id: 'systemctl', label: L('Service status', 'Trạng thái service'), command: 'systemctl status jobd --no-pager', run: () => systemctlStatus(brokenState()) },
    { id: 'ps', label: L('Children of jobd', 'Các tiến trình con của jobd'), command: `ps -o pid,ppid,stat,cmd --ppid ${JOBD_PID}`, run: () => psZombies(brokenState()) },
    { id: 'cgroup', label: L('The cgroup pids counters', 'Bộ đếm pids của cgroup'), command: 'cat pids.current pids.max', run: () => cgroupFiles(brokenState()) },
    { id: 'proc-status', label: L('jobd signal masks', 'Mặt nạ tín hiệu của jobd'), command: `grep Sig /proc/${JOBD_PID}/status`, run: () => procStatus(brokenState()) },
    { id: 'strace', label: L('Trace jobd\'s fork and wait calls', 'Theo dõi các lời gọi fork và wait của jobd'), command: `strace -p ${JOBD_PID} -e trace=clone,wait4`, run: straceJobd },
  ],
  fixes: [
    { id: 'kill-zombies', label: L('kill -9 every <defunct> process', 'kill -9 mọi tiến trình <defunct>') },
    { id: 'raise-tasksmax', label: L('Raise TasksMax=64 to TasksMax=4096 in jobd.service', 'Nâng TasksMax=64 lên TasksMax=4096 trong jobd.service') },
    { id: 'restart-jobd', label: same('systemctl restart jobd') },
    { id: 'sigchld-ign', label: L('Patch jobd: signal(SIGCHLD, SIG_IGN) at startup', 'Sửa jobd: gọi signal(SIGCHLD, SIG_IGN) lúc khởi động') },
    {
      id: 'reap-handler',
      label: L('Patch jobd: a SIGCHLD handler that loops on waitpid(-1, &status, WNOHANG) and logs each status', 'Sửa jobd: thêm handler SIGCHLD lặp waitpid(-1, &status, WNOHANG) và ghi log từng status'),
    },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) {
      const trace = brokenTrace();
      return { solved: false, trace, feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const trace = attemptTrace(fix);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix] };
  },
  hints: [
    L(
      'EAGAIN from fork() with free memory means a limit on the number of tasks, not on resources. Compare the service\'s Tasks count with the number of processes that are actually doing something.',
      'fork() trả về EAGAIN trong khi còn dư bộ nhớ nghĩa là đã chạm giới hạn số lượng task, không phải thiếu tài nguyên. Hãy so số Tasks của service với số tiến trình thực sự đang làm việc.',
    ),
    L(
      'The zombies are dead already, so signals cannot remove them. Look at their PPID: whose job is it to collect their exit status? Check that process\'s SigCgt and SigIgn masks for signal 17 (bit 0x10000).',
      'Các zombie đã chết rồi, nên tín hiệu không thể xoá chúng. Hãy nhìn PPID của chúng: việc nhận exit status là trách nhiệm của ai? Kiểm tra mặt nạ SigCgt và SigIgn của tiến trình đó xem có tín hiệu 17 không (bit 0x10000).',
    ),
    L(
      'There are two ways to stop zombies forming: wait for every child, or ask the kernel to reap them for you. Only one of them lets jobd still find out which jobs failed.',
      'Có hai cách ngăn zombie hình thành: chờ từng tiến trình con, hoặc nhờ kernel tự thu dọn. Chỉ một trong hai cách vẫn cho jobd biết job nào đã lỗi.',
    ),
  ],
  solution: L(
    'jobd forks a worker per job but never calls wait(). A finished worker becomes a zombie: it holds no memory, but it keeps its PID, and the pids cgroup controller only uncharges a task when it is reaped. jobd.service has TasksMax=64, so after jobd plus 63 zombies every clone() fails with EAGAIN. The default action of SIGCHLD is "ignore", which drops the signal but still leaves zombies, and strace shows no wait4() calls at all. kill -9 does nothing to a zombie, a higher TasksMax only delays the wall, and a restart clears the zombies until the next batch. SIG_IGN on SIGCHLD stops zombies but discards every exit status. The fix is in jobd: handle SIGCHLD and call waitpid(-1, &status, WNOHANG) in a loop until it returns 0, logging each status. Process supervisors, shells and container init processes such as tini do exactly this.',
    'jobd fork một worker cho mỗi job nhưng không bao giờ gọi wait(). Worker chạy xong trở thành zombie: nó không giữ bộ nhớ, nhưng vẫn giữ PID, và bộ điều khiển pids của cgroup chỉ trả lại suất khi task được thu dọn. jobd.service có TasksMax=64, nên sau jobd cộng 63 zombie, mọi lời gọi clone() đều thất bại với EAGAIN. Hành động mặc định của SIGCHLD là "bỏ qua": tín hiệu bị bỏ đi nhưng zombie vẫn còn, và strace cho thấy không hề có lời gọi wait4() nào. kill -9 chẳng làm gì được zombie, nâng TasksMax chỉ dời bức tường ra xa, còn restart dọn được zombie cho tới lượt chạy sau. Đặt SIGCHLD là SIG_IGN thì hết zombie nhưng mất mọi exit status. Cách sửa nằm trong jobd: xử lý SIGCHLD và gọi waitpid(-1, &status, WNOHANG) trong vòng lặp cho tới khi nó trả về 0, ghi log từng status. Các trình giám sát tiến trình, shell và tiến trình init của container như tini đều làm đúng như vậy.',
  ),
};
