import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { freeM, MEM_TOTAL, report, terminal, type Memory } from './kernel';

/**
 * Challenge: out of memory with 5 GiB available. worker02 got a hardening
 * baseline in last Thursday's maintenance window, and one of its lines is
 * vm.overcommit_memory = 2 with the default overcommit_ratio of 50. In that
 * mode the kernel refuses any private writable mapping that would push
 * Committed_AS past CommitLimit = swap + 50% of RAM, however much memory is
 * actually free. The JVM on the box commits its whole 2 GiB heap at start,
 * so the nightly Python job has about 500 MiB of commit left and its first
 * large numpy array fails with ENOMEM. No OOM killer is involved.
 *
 * Every diagnostic and every attempt is computed from the state below.
 */

const HOST = 'worker02';
const JOB = '/opt/reports/nightly.py';
const HARDENING = '/etc/sysctl.d/60-hardening.conf';
const DROPIN = '/etc/sysctl.d/99-overcommit.conf';

/** Committed_AS of everything else on the box, MiB. The JVM's -Xms2g heap is most of it. */
export const BASE_COMMIT = 3402;
const SWAPFILE = 2048;

interface Allocation {
  mib: number;
  line: number;
  code: string;
  shape: number;
  human: string;
}

/** nightly.py's allocations, in order. numpy asks glibc, glibc asks mmap() for anything this large. */
export const ALLOCATIONS: Allocation[] = [
  { mib: 380, line: 12, code: 'rows = load_rows("/srv/exports/accounts.parquet")', shape: 0, human: '' },
  { mib: 1125, line: 41, code: 'scores = np.empty(len(rows), dtype=np.float64)', shape: 147_456_000, human: '1.10 GiB' },
  { mib: 1395, line: 52, code: 'merged = np.concatenate([scores, extra])', shape: 182_845_440, human: '1.36 GiB' },
];
export const JOB_PEAK = ALLOCATIONS.reduce((total, allocation) => total + allocation.mib, 0);

export interface Sysctl {
  mode: 0 | 1 | 2;
  ratio: number;
}

export interface Host {
  /** What the kernel has right now. */
  runtime: Sysctl;
  /** What sysctl --system (and systemd-sysctl at boot) will set from the files on disk. */
  files: Sysctl;
  dropin: boolean;
  swapNow: number;
  /** Whether the swapfile is in /etc/fstab and comes back after a reboot. */
  swapAtBoot: number;
}

export function brokenHost(): Host {
  return { runtime: { mode: 2, ratio: 50 }, files: { mode: 2, ratio: 50 }, dropin: false, swapNow: 0, swapAtBoot: 0 };
}

const MEMORY: Memory = { anon: 1730, kernel: 380, cache: 2200, shared: 14, swapTotal: 0, swapUsed: 0 };

/** CommitLimit in kB, as mm/util.c computes it: RAM * ratio / 100 + swap. */
export function commitLimitKb(sysctl: Sysctl, swap: number): number {
  return Math.floor((MEM_TOTAL * 1024 * sysctl.ratio) / 100) + swap * 1024;
}

export interface JobRun {
  ok: boolean;
  /** Index of the allocation that failed. */
  failedAt?: number;
  /** Committed_AS, in MiB, when it failed or at the end. */
  committed: number;
  limit: number;
}

/** __vm_enough_memory(): only mode 2 compares against CommitLimit; mode 0 refuses only allocations larger than RAM + swap. */
export function runJob(sysctl: Sysctl, swap: number): JobRun {
  const limit = Math.floor(commitLimitKb(sysctl, swap) / 1024);
  let committed = BASE_COMMIT;
  for (const [index, allocation] of ALLOCATIONS.entries()) {
    const refused = sysctl.mode === 2 ? committed + allocation.mib > limit : sysctl.mode === 0 && allocation.mib > MEM_TOTAL + swap;
    if (refused) return { ok: false, failedAt: index, committed, limit };
    committed += allocation.mib;
  }
  return { ok: true, committed, limit };
}

/** The same host after Sunday's reboot: the kernel starts from its defaults and systemd-sysctl applies the files. */
export function afterReboot(host: Host): Host {
  return { ...host, runtime: { ...host.files }, swapNow: host.swapAtBoot };
}

// --- Diagnostics ---------------------------------------------------------------------------------

function jobLog(run: JobRun, date: string): string[] {
  if (run.ok) return [`${date} 01:30:02 nightly: start`, `${date} 01:41:37 nightly: wrote 147456000 scores to /srv/reports/scores-${date}.parquet`, `${date} 01:41:37 nightly: done`];
  const allocation = ALLOCATIONS[run.failedAt ?? 0];
  if (!allocation) return [];
  return [
    `${date} 01:30:02 nightly: start`,
    'Traceback (most recent call last):',
    `  File "${JOB}", line ${allocation.line}, in <module>`,
    `    ${allocation.code}`,
    allocation.shape
      ? `numpy.core._exceptions._ArrayMemoryError: Unable to allocate ${allocation.human} for an array with shape (${allocation.shape},) and data type float64`
      : 'MemoryError',
  ];
}

export function logTail(host: Host): string {
  return [`$ tail -n 5 /var/log/reports/nightly.log`, ...jobLog(runJob(host.runtime, host.swapNow), '2026-12-23')].join('\n');
}

export function freeOutput(host: Host): string {
  return ['$ free -m', ...freeM({ ...MEMORY, swapTotal: host.swapNow })].join('\n');
}

const meminfoLine = (label: string, kb: number) => `${`${label}:`.padEnd(16)}${String(kb).padStart(8)} kB`;

export function meminfo(host: Host): string {
  const memory = report({ ...MEMORY, swapTotal: host.swapNow });
  return [
    "$ grep -E '^(MemTotal|MemAvailable|SwapTotal|CommitLimit|Committed_AS)' /proc/meminfo",
    meminfoLine('MemTotal', MEM_TOTAL * 1024),
    meminfoLine('MemAvailable', memory.available * 1024),
    meminfoLine('SwapTotal', host.swapNow * 1024),
    meminfoLine('CommitLimit', commitLimitKb(host.runtime, host.swapNow)),
    meminfoLine('Committed_AS', BASE_COMMIT * 1024 + 2_316),
  ].join('\n');
}

export function sysctlOutput(host: Host): string {
  return ['$ sysctl vm.overcommit_memory vm.overcommit_ratio vm.overcommit_kbytes', `vm.overcommit_memory = ${host.runtime.mode}`, `vm.overcommit_ratio = ${host.runtime.ratio}`, 'vm.overcommit_kbytes = 0'].join('\n');
}

export function grepSysctlD(host: Host): string {
  return [
    '$ grep -rn overcommit /etc/sysctl.d/ /etc/sysctl.conf',
    `${HARDENING}:6:vm.overcommit_memory = 2`,
    `${HARDENING}:7:vm.overcommit_ratio = 50`,
    ...(host.dropin ? [`${DROPIN}:1:vm.overcommit_memory = 0`] : []),
  ].join('\n');
}

/**
 * The OOM killer runs only when pages are actually short at fault time. Under
 * mode 2 the request is refused up front; under mode 0 the job's whole peak
 * fits in what is available. Either way there is nothing to report.
 */
export function dmesgOom(host: Host): string {
  const pagesShort = host.runtime.mode !== 2 && JOB_PEAK > report({ ...MEMORY, swapTotal: host.swapNow }).available;
  const lines = pagesShort ? ['[Wed Dec 23 01:41:09 2026] python3 invoked oom-killer: gfp_mask=0x100cca(GFP_HIGHUSER_MOVABLE), order=0, oom_score_adj=0'] : ['(no output)'];
  return ["$ sudo dmesg -T | grep -iE 'oom|killed process'", ...lines].join('\n');
}

/** The biggest reservations on the host, kB. The JVM's VSZ includes its committed -Xms2g heap; its RSS is what it has touched. */
const PROCESSES: [pid: number, user: string, vsz: number, rss: number, comm: string][] = [
  [934, 'worker', 4_912_472, 1_341_440, 'java'],
  [611, 'root', 1_801_224, 41_216, 'containerd'],
  [702, 'prom', 726_432, 22_848, 'node_exporter'],
  [418, 'root', 289_316, 27_008, 'multipathd'],
];

export function psVsz(): string {
  const rows = [...PROCESSES].sort((a, b) => b[2] - a[2]).map(([pid, user, vsz, rss, comm]) => `${String(pid).padStart(7)} ${user.padEnd(8)} ${String(vsz).padStart(7)} ${String(rss).padStart(7)} ${comm}`);
  return ['$ ps -eo pid,user,vsz,rss,comm --sort=-vsz | head -5', `${'PID'.padStart(7)} ${'USER'.padEnd(8)} ${'VSZ'.padStart(7)} ${'RSS'.padStart(7)} COMMAND`, ...rows].join('\n');
}

// --- Fixes ---------------------------------------------------------------------------------------

type FixId = 'drop-caches' | 'swapfile' | 'runtime' | 'ulimit' | 'dropin';

const FIX_COMMAND: Record<FixId, string> = {
  'drop-caches': 'sync; echo 3 | sudo tee /proc/sys/vm/drop_caches',
  swapfile: 'sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo "/swapfile none swap sw 0 0" | sudo tee -a /etc/fstab',
  runtime: 'sudo sysctl -w vm.overcommit_memory=0',
  ulimit: 'echo "30 1 * * * worker ulimit -v unlimited; python3 /opt/reports/nightly.py" | sudo tee /etc/cron.d/nightly-report',
  dropin: `echo "vm.overcommit_memory = 0" | sudo tee ${DROPIN} && sudo sysctl --system`,
};

export function applyFix(fix: FixId, host: Host): Host {
  switch (fix) {
    case 'drop-caches':
    case 'ulimit':
      return host;
    case 'swapfile':
      return { ...host, swapNow: SWAPFILE, swapAtBoot: SWAPFILE };
    case 'runtime':
      return { ...host, runtime: { ...host.runtime, mode: 0 } };
    case 'dropin':
      return { ...host, dropin: true, files: { ...host.files, mode: 0 }, runtime: { ...host.runtime, mode: 0 } };
  }
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'cron', kind: 'process', label: same('cron'), caption: '30 1 * * * worker', position: { x: 0, y: 140 } },
  { id: 'job', kind: 'process', label: same('nightly.py'), caption: 'python3 · numpy', position: { x: 220, y: 140 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: '__vm_enough_memory()', position: { x: 440, y: 140 } },
  { id: 'ram', kind: 'storage', label: same('RAM'), caption: `${HOST} · 8 GiB`, position: { x: 660, y: 140 } },
];
const LINKS: TraceLink[] = [
  { id: 'cron-job', a: 'cron', b: 'job', label: 'fork · exec', logical: true },
  { id: 'job-kernel', a: 'job', b: 'kernel', label: 'mmap()', logical: true },
  { id: 'kernel-ram', a: 'kernel', b: 'ram', label: L('page frames', 'page frame') },
];

function playRun(t: ReturnType<typeof traceBuilder>, host: Host, label: LocalizedText): JobRun {
  const run = runJob(host.runtime, host.swapNow);
  t.phase(label);
  t.hop('cron', 'job', {
    duration: 1,
    title: same(`python3 ${JOB}`),
    detail: L(
      `Running with \`vm.overcommit_memory = ${host.runtime.mode}\`${host.runtime.mode === 2 ? `, \`vm.overcommit_ratio = ${host.runtime.ratio}\`, so \`CommitLimit\` is ${run.limit} MiB` : ''}${host.swapNow ? ` and ${host.swapNow} MiB of swap` : ', no swap'}. Everything else on the host has already committed ${BASE_COMMIT} MiB.`,
      `Chạy với \`vm.overcommit_memory = ${host.runtime.mode}\`${host.runtime.mode === 2 ? `, \`vm.overcommit_ratio = ${host.runtime.ratio}\`, nên \`CommitLimit\` là ${run.limit} MiB` : ''}${host.swapNow ? ` và ${host.swapNow} MiB swap` : ', không có swap'}. Mọi thứ khác trên máy đã commit ${BASE_COMMIT} MiB.`,
    ),
  });
  let committed = BASE_COMMIT;
  for (const [index, allocation] of ALLOCATIONS.entries()) {
    const refused = run.failedAt === index;
    const bytes = allocation.mib * 1024 * 1024 + 4096;
    t.hop('job', 'kernel', {
      duration: 2,
      title: same(`mmap(NULL, ${bytes}, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0)`),
      detail: L(`line ${allocation.line}: \`${allocation.code}\``, `dòng ${allocation.line}: \`${allocation.code}\``),
    });
    if (refused) {
      t.local('kernel', {
        status: 'error',
        title: same('= -1 ENOMEM (Cannot allocate memory)'),
        detail: L(
          `Strict accounting: ${committed} + ${allocation.mib} MiB would pass \`CommitLimit\` (${run.limit} MiB), so the mapping is refused before a single page is touched, while more than 5 GiB of RAM is available. numpy turns ENOMEM into \`MemoryError\`.`,
          `Kế toán chặt: ${committed} + ${allocation.mib} MiB sẽ vượt \`CommitLimit\` (${run.limit} MiB), nên mapping bị từ chối trước khi một trang nào được chạm tới, trong khi vẫn còn hơn 5 GiB RAM khả dụng. numpy biến ENOMEM thành \`MemoryError\`.`,
        ),
        state: [terminal(`log-${t.stepCount}`, 'job', 'tail -n 5 /var/log/reports/nightly.log', jobLog(run, '2026-12-23'))],
      });
      return run;
    }
    committed += allocation.mib;
    t.hop('kernel', 'ram', {
      duration: 2,
      status: 'success',
      title: L(`OK, Committed_AS ${committed} MiB`, `OK, Committed_AS ${committed} MiB`),
      detail:
        host.runtime.mode === 2
          ? L(`Still under \`CommitLimit\` (${run.limit} MiB). Pages are given out as the job touches them.`, `Vẫn dưới \`CommitLimit\` (${run.limit} MiB). Các trang được cấp khi job chạm vào chúng.`)
          : L('Heuristic overcommit only refuses a single request larger than RAM + swap. The pages are given out as the job touches them, and there is plenty of RAM for that.', 'Overcommit kiểu heuristic chỉ từ chối một yêu cầu đơn lẻ lớn hơn RAM + swap. Các trang được cấp khi job chạm vào chúng, và RAM thừa sức cho việc đó.'),
    });
  }
  t.hop('job', 'cron', { duration: 1, status: 'success', title: same('exit 0'), detail: L(`The job peaked at ${JOB_PEAK} MiB and finished.`, `Job lên tới đỉnh ${JOB_PEAK} MiB và hoàn tất.`) });
  return run;
}

function nights(host: Host, id: string, applied?: string): Trace {
  const t = traceBuilder({ id, title: L('Out of memory, with memory available', 'Hết bộ nhớ, dù bộ nhớ vẫn còn'), nodes: NODES, links: LINKS, lanes: ['cron', 'job', 'kernel', 'ram'] });
  if (applied) {
    t.phase(L('The fix', 'Bản sửa'));
    t.local('kernel', { title: same(applied), detail: L('Applied on Wednesday afternoon.', 'Được áp dụng chiều thứ Tư.'), state: [terminal('meminfo-fix', 'kernel', 'grep Commit /proc/meminfo', meminfo(host).split('\n').slice(4))] });
  }
  const tonight = playRun(t, host, L('Tonight, 01:30', 'Đêm nay, 01:30'));
  const rebooted = afterReboot(host);
  const sunday = playRun(t, rebooted, L('Sunday night, after the kernel-update reboot', 'Đêm Chủ nhật, sau lần reboot cập nhật kernel'));
  const ok = tonight.ok && sunday.ok;
  return t.build(
    {
      ok,
      code: ok ? 'job-runs' : 'enomem',
      summary: L(
        `Tonight: ${tonight.ok ? 'finished' : 'MemoryError'}. After the reboot: ${sunday.ok ? 'finished' : 'MemoryError'} (vm.overcommit_memory = ${rebooted.runtime.mode}).`,
        `Đêm nay: ${tonight.ok ? 'hoàn tất' : 'MemoryError'}. Sau reboot: ${sunday.ok ? 'hoàn tất' : 'MemoryError'} (vm.overcommit_memory = ${rebooted.runtime.mode}).`,
      ),
    },
    { tonight: tonight.ok, afterReboot: sunday.ok, limitMiB: tonight.limit, rebootMode: rebooted.runtime.mode },
  );
}

const FEEDBACK: Record<FixId, (host: Host) => LocalizedText> = {
  'drop-caches': () =>
    L(
      'Page cache is not part of `Committed_AS`: dropping it raises `free` and leaves `CommitLimit` and `Committed_AS` exactly where they were. The allocation is refused on the same line. (It also costs you a cold cache for every other program on the host.)',
      'Page cache không thuộc `Committed_AS`: bỏ nó chỉ làm `free` tăng lên, còn `CommitLimit` và `Committed_AS` vẫn y nguyên. Lần cấp phát vẫn bị từ chối ở đúng dòng cũ. (Nó còn khiến mọi chương trình khác trên máy phải chạy với cache nguội.)',
    ),
  swapfile: (host) => {
    const run = runJob(host.runtime, host.swapNow);
    const short = BASE_COMMIT + JOB_PEAK - run.limit;
    return L(
      `Swap counts in full toward \`CommitLimit\`, which rises to ${run.limit} MiB. The job now gets past line 41 but needs ${BASE_COMMIT + JOB_PEAK} MiB committed at its peak, ${short} MiB more than the limit, and fails on line 52. You would be buying disk to satisfy a bookkeeping rule while 5 GiB of RAM sits unused.`,
      `Swap được tính trọn vào \`CommitLimit\`, giờ tăng lên ${run.limit} MiB. Job qua được dòng 41 nhưng ở đỉnh cần commit ${BASE_COMMIT + JOB_PEAK} MiB, nhiều hơn giới hạn ${short} MiB, và thất bại ở dòng 52. Bạn đang mua thêm đĩa để thoả một quy tắc sổ sách trong khi 5 GiB RAM nằm không.`,
    );
  },
  runtime: () =>
    L(
      `Tonight's run succeeds. But \`sysctl -w\` only changes the running kernel; at boot systemd-sysctl applies \`${HARDENING}\` again and Sunday's run fails exactly as before.`,
      `Lần chạy đêm nay thành công. Nhưng \`sysctl -w\` chỉ thay đổi kernel đang chạy; khi khởi động, systemd-sysctl lại áp dụng \`${HARDENING}\` và lần chạy Chủ nhật thất bại y như cũ.`,
    ),
  ulimit: () =>
    L(
      "`RLIMIT_AS` can also produce ENOMEM, but it is already unlimited for the worker user, and it is a per-process cap. The refusal comes from the system-wide commit limit, which no `ulimit` can raise.",
      '`RLIMIT_AS` cũng có thể gây ra ENOMEM, nhưng với user worker nó vốn đã là unlimited, và nó chỉ là giới hạn cho từng tiến trình. Lời từ chối đến từ giới hạn commit của cả hệ thống, thứ không `ulimit` nào nâng được.',
    ),
  dropin: () =>
    L(
      `\`sysctl --system\` applies the files in lexical order, so \`99-overcommit.conf\` overrides \`60-hardening.conf\`, now and at every boot. Heuristic overcommit refuses only absurd single requests, the job's pages are handed out as it touches them, and both nights finish. Record the exception in the hardening role, or the next run of it will put mode 2 back.`,
      `\`sysctl --system\` áp dụng các file theo thứ tự từ điển, nên \`99-overcommit.conf\` ghi đè \`60-hardening.conf\`, ngay bây giờ và ở mỗi lần khởi động. Overcommit kiểu heuristic chỉ từ chối những yêu cầu đơn lẻ vô lý, các trang của job được cấp khi nó chạm vào, và cả hai đêm đều hoàn tất. Hãy ghi ngoại lệ này vào role hardening, nếu không lần chạy tới của nó sẽ đặt lại mode 2.`,
    ),
};

const FIX_IDS = Object.keys(FIX_COMMAND) as FixId[];

export const outOfCommit: ChallengeDefinition = {
  brief: L(
    `Since last Thursday's maintenance window, when a hardening baseline was applied and \`${HOST}\` rebooted, the nightly report job has died every night with \`MemoryError\`. The data has not grown, and \`free -m\` shows more than 5 GiB available. The on-call engineer checked dmesg for the OOM killer and found nothing. The host reboots again on Sunday for a kernel update.`,
    `Từ đợt bảo trì thứ Năm tuần trước, khi một baseline hardening được áp dụng và \`${HOST}\` khởi động lại, job báo cáo hằng đêm đêm nào cũng chết với \`MemoryError\`. Dữ liệu không hề lớn thêm, và \`free -m\` cho thấy còn hơn 5 GiB khả dụng. Kỹ sư trực đã tìm dấu vết OOM killer trong dmesg mà không thấy gì. Máy sẽ khởi động lại vào Chủ nhật để cập nhật kernel.`,
  ),
  objective: L(
    `\`${JOB}\` finishes tonight and again after Sunday's reboot.`,
    `\`${JOB}\` chạy xong đêm nay và cả sau lần reboot Chủ nhật.`,
  ),
  symptom: () => nights(brokenHost(), 'linux-out-of-commit'),
  diagnostics: [
    { id: 'log', label: L('The job\'s log', 'Log của job'), command: 'tail -n 5 /var/log/reports/nightly.log', run: () => logTail(brokenHost()) },
    { id: 'free', label: L('Memory as free sees it', 'Bộ nhớ dưới góc nhìn của free'), command: 'free -m', run: () => freeOutput(brokenHost()) },
    { id: 'dmesg', label: L('Did the OOM killer run?', 'OOM killer có chạy không?'), command: "dmesg -T | grep -iE 'oom|killed process'", run: () => dmesgOom(brokenHost()) },
    { id: 'ps', label: L('Who has reserved the most', 'Ai đã đặt trước nhiều nhất'), command: 'ps -eo pid,user,vsz,rss,comm --sort=-vsz', run: psVsz },
    { id: 'meminfo', label: L('The kernel\'s commit accounting', 'Sổ sách commit của kernel'), command: "grep -E '^(MemTotal|MemAvailable|SwapTotal|CommitLimit|Committed_AS)' /proc/meminfo", run: () => meminfo(brokenHost()) },
    { id: 'sysctl', label: L('Overcommit settings', 'Cấu hình overcommit'), command: 'sysctl vm.overcommit_memory vm.overcommit_ratio', run: () => sysctlOutput(brokenHost()) },
    { id: 'sysctl-d', label: L('Where the settings come from', 'Cấu hình đến từ đâu'), command: 'grep -rn overcommit /etc/sysctl.d/ /etc/sysctl.conf', run: () => grepSysctlD(brokenHost()) },
  ],
  fixes: FIX_IDS.map((id) => ({
    id,
    label: {
      'drop-caches': L(`Free the page cache: \`${FIX_COMMAND['drop-caches']}\``, `Giải phóng page cache: \`${FIX_COMMAND['drop-caches']}\``),
      swapfile: L('Add a 2 GiB swapfile and put it in `/etc/fstab`', 'Thêm một swapfile 2 GiB và ghi nó vào `/etc/fstab`'),
      runtime: L(`Switch back to heuristic overcommit: \`${FIX_COMMAND.runtime}\``, `Chuyển lại overcommit kiểu heuristic: \`${FIX_COMMAND.runtime}\``),
      ulimit: L('Add `ulimit -v unlimited` to the cron line', 'Thêm `ulimit -v unlimited` vào dòng cron'),
      dropin: L(`Override it in a later drop-in: \`${DROPIN}\` with \`vm.overcommit_memory = 0\`, then \`sysctl --system\``, `Ghi đè bằng một drop-in đứng sau: \`${DROPIN}\` với \`vm.overcommit_memory = 0\`, rồi \`sysctl --system\``),
    }[id],
  })),
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: nights(brokenHost(), 'linux-out-of-commit'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const host = applyFix(fix, brokenHost());
    const trace = nights(host, `linux-out-of-commit-${fix}`, `$ ${FIX_COMMAND[fix]}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix](host) };
  },
  hints: [
    L('No OOM report in dmesg means the kernel never ran out of pages. It refused the request before any page was needed. Which setting lets it do that?', 'Không có báo cáo OOM trong dmesg nghĩa là kernel chưa bao giờ hết trang. Nó từ chối yêu cầu trước khi cần tới trang nào. Cấu hình nào cho phép nó làm vậy?'),
    L('Compare `CommitLimit` with `Committed_AS` in /proc/meminfo, and work out how `CommitLimit` is computed from RAM, swap and `vm.overcommit_ratio`.', 'Hãy so sánh `CommitLimit` với `Committed_AS` trong /proc/meminfo, và tìm hiểu `CommitLimit` được tính từ RAM, swap và `vm.overcommit_ratio` như thế nào.'),
    L('Whatever you change has to survive Sunday. Which file sets the value at boot, and how does a later file win?', 'Dù bạn đổi gì thì nó cũng phải sống sót qua Chủ nhật. File nào đặt giá trị lúc khởi động, và làm sao để một file đứng sau thắng?'),
  ],
  solution: L(
    `Linux normally overcommits: \`mmap()\` and \`malloc()\` hand out address space, and RAM is assigned only when a page is first touched. The hardening baseline set \`vm.overcommit_memory = 2\`, strict accounting, where every private writable mapping is charged to \`Committed_AS\` up front and refused once the total would pass \`CommitLimit\` = swap + \`overcommit_ratio\`% of RAM. With no swap and the default ratio of 50, that is ${Math.floor(commitLimitKb({ mode: 2, ratio: 50 }, 0) / 1024)} MiB on an 8 GiB host, and the JVM's \`-Xms2g\` heap (committed in full, though only 1.3 GiB is resident, as \`ps\` shows in VSZ against RSS) takes most of it. So numpy's 1.1 GiB \`mmap()\` gets ENOMEM while \`MemAvailable\` says 5 GiB, and the OOM killer never runs because no page was ever short. Dropping caches changes nothing that is counted, swap raises the limit by only its own size, \`ulimit\` is a different, per-process limit, and \`sysctl -w\` lasts only until the reboot. A drop-in that sorts after \`60-hardening.conf\` restores heuristic overcommit persistently. If you do want strict accounting on a host, size it: \`CommitLimit\` must cover the peak \`Committed_AS\` of everything that runs there, through swap, a higher \`overcommit_ratio\` or \`overcommit_kbytes\`.`,
    `Linux bình thường cho phép overcommit: \`mmap()\` và \`malloc()\` trao ra không gian địa chỉ, còn RAM chỉ được gán khi một trang được chạm tới lần đầu. Baseline hardening đã đặt \`vm.overcommit_memory = 2\`, tức kế toán chặt: mọi mapping private ghi được đều bị tính ngay vào \`Committed_AS\` và bị từ chối khi tổng vượt \`CommitLimit\` = swap + \`overcommit_ratio\`% RAM. Không có swap và với tỉ lệ mặc định 50, con số đó là ${Math.floor(commitLimitKb({ mode: 2, ratio: 50 }, 0) / 1024)} MiB trên một máy 8 GiB, và heap \`-Xms2g\` của JVM (được commit trọn vẹn, dù chỉ 1.3 GiB thường trú, như \`ps\` cho thấy qua VSZ so với RSS) đã chiếm phần lớn. Vì vậy lời gọi \`mmap()\` 1.1 GiB của numpy nhận ENOMEM trong khi \`MemAvailable\` báo 5 GiB, và OOM killer không bao giờ chạy vì chưa từng thiếu trang nào. Bỏ cache không thay đổi thứ gì được tính, swap chỉ nâng giới hạn đúng bằng kích thước của nó, \`ulimit\` là một giới hạn khác, cho từng tiến trình, còn \`sysctl -w\` chỉ kéo dài tới lần reboot. Một drop-in xếp sau \`60-hardening.conf\` khôi phục overcommit kiểu heuristic một cách lâu dài. Nếu bạn thực sự muốn kế toán chặt trên một máy, hãy tính cho đủ: \`CommitLimit\` phải bao được đỉnh \`Committed_AS\` của mọi thứ chạy trên đó, bằng swap, \`overcommit_ratio\` cao hơn hoặc \`overcommit_kbytes\`.`,
  ),
};
