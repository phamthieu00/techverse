import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { dfHuman, type FsStats } from '../filesystem-library/fs';
import { freeM, MEM_TOTAL, pickVictim, terminal, type Memory, type OomTask } from '../kernel-keep/kernel';
import { bytesOf, CHARGE_BATCH_MIB, highDelayMs, memcgKillLines, memoryEvents, memoryStat, pagesOf } from './vault';

/**
 * Challenge: exit 137 on a healthy host. The renderer container (1 GiB, no
 * swap) turns reports into PDFs. Its scratch directory /work is a tmpfs, and
 * since release 5.3 the page images of finished jobs stay there. tmpfs pages
 * are charged to the cgroup of whoever wrote them, so memory.current creeps
 * up by 14 MiB per job while every process looks small. Two and a half hours
 * into the day the cgroup reaches memory.max and the kernel kills the
 * worker; the supervisor starts a new one, but the files, and their charge,
 * are still there, so it dies on the same job, again and again.
 *
 * Every diagnostic and every attempt is computed from the state below.
 */

const CONTAINER = 'renderer';
const SCOPE = 'docker-3f5c9a1e7b42d08c6e94f1a7b35d2c80e9f6417ba2d5c38e0f7164b9ad2c5e13.scope';

/** One working day: 160 reports from 09:00, one every three minutes. */
export const JOBS = 160;
const MINUTES_PER_JOB = 3;
const DAY_START_MIN = 9 * 60;

/** Anonymous memory, MiB. */
const SUPERVISOR_MIB = 22;
const WORKER_MIB = 256;
/** What rendering one report adds to the worker while it runs. */
const RENDER_MIB = 40;
/** Page tables, socket buffers and slab charged to the cgroup. */
const KERNEL_MIB = 12;
/** Page images one job writes to /work. */
export const PAGES_MIB = 14;
const BASELINE = SUPERVISOR_MIB + WORKER_MIB + KERNEL_MIB;

const WORKER_RESTART_S = 60;
/** A new worker gets this far into the job before it is killed again. */
const RETRY_S = 12;
/** The symptom is examined this long after the first kill. */
const MINUTES_LATER = 15;
/** The supervisor gives up on a render after this long. */
const RENDER_TIMEOUT_S = 60;

export interface Setup {
  memoryMax: number;
  memoryHigh?: number;
  /** size= of the /work tmpfs; undefined is the default, half of the host's RAM. */
  tmpfsMiB?: number;
  /** Whether a job deletes its page images when it is done. */
  cleanup: boolean;
  hostSwap: number;
}

export const BROKEN: Setup = { memoryMax: 1024, cleanup: false, hostSwap: 0 };

export type Failure = 'oom' | 'enospc' | 'timeout';

export interface Day {
  completed: number;
  failure?: Failure;
  /** The first job that failed, counted from 1. */
  failedJob?: number;
  /** MiB in /work when it failed, or at the end of the day. */
  tmpfs: number;
  /** Highest memory.current of the day, MiB. */
  peak: number;
}

/** Seconds the kernel makes a job sleep while the job grows from `from` to `to` MiB above memory.high. */
export function throttledSeconds(from: number, to: number, high: number): number {
  let total = 0;
  for (let usage = from + CHARGE_BATCH_MIB; usage <= to; usage += CHARGE_BATCH_MIB) total += highDelayMs(usage, high);
  return total / 1000;
}

/**
 * Plays one day in a container that was created that morning. memory.swap.max
 * is 0 (--memory-swap equals --memory), so nothing in the cgroup can leave
 * RAM, whatever swap the host has. After the first failure every later job
 * fails the same way: /work outlives the worker.
 */
export function playDay(setup: Setup): Day {
  let tmpfs = 0;
  let peak = BASELINE;
  for (let job = 1; job <= JOBS; job += 1) {
    const fail = (failure: Failure, left: number): Day => ({ completed: job - 1, failure, failedJob: job, tmpfs: left, peak });
    const rendering = BASELINE + RENDER_MIB;
    if (setup.tmpfsMiB !== undefined && tmpfs + PAGES_MIB > setup.tmpfsMiB) return fail('enospc', setup.tmpfsMiB);
    const wanted = rendering + tmpfs + PAGES_MIB;
    if (setup.memoryHigh !== undefined && throttledSeconds(BASELINE + tmpfs, wanted, setup.memoryHigh) > RENDER_TIMEOUT_S) return fail('timeout', tmpfs + PAGES_MIB);
    if (wanted > setup.memoryMax) {
      peak = setup.memoryMax;
      return fail('oom', setup.memoryMax - rendering);
    }
    peak = Math.max(peak, wanted);
    tmpfs += setup.cleanup ? 0 : PAGES_MIB;
  }
  return { completed: JOBS, tmpfs, peak };
}

const two = (value: number) => String(value).padStart(2, '0');
/** The wall clock when a job starts. */
export function clockOf(job: number): string {
  const minutes = DAY_START_MIN + (job - 1) * MINUTES_PER_JOB;
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

// --- The container a quarter of an hour after the first kill --------------------------------------

const KILLS = 1 + Math.floor((MINUTES_LATER * 60) / (WORKER_RESTART_S + RETRY_S));
/** try_charge() counts `max`, tries to reclaim, and retries 16 times before it calls the OOM killer. */
const CHARGES_PER_KILL = 17;

const SUPERVISOR: OomTask = { pid: 18840, uid: 1001, name: 'supervisor', vsz: 212, anon: SUPERVISOR_MIB, file: 9, swap: 0, pgtablesKb: 180, adj: 0, unit: SCOPE };
const WORKER: OomTask = { pid: 18871, uid: 1001, name: 'render-worker', vsz: 1240, anon: WORKER_MIB + RENDER_MIB, file: 31, swap: 0, pgtablesKb: 1196, adj: 0, unit: SCOPE };

/** Only the tasks of the cgroup are candidates, scored against memory.max. */
export const victimOf = (setup: Setup) => pickVictim([SUPERVISOR, WORKER], pagesOf(setup.memoryMax)) ?? WORKER;

export function logs(setup: Setup): string[] {
  const day = playDay(setup);
  const job = day.failedJob ?? JOBS;
  const at = clockOf(job);
  const last = `${clockOf(job - 1)}:41 supervisor: job ${job - 1} done, uploaded report-${1000 + job - 1}.pdf`;
  // One page image is about 1 MiB, so the first page that does not fit follows from the space the finished jobs left.
  const page = day.tmpfs - (job - 1) * PAGES_MIB + 1;
  if (day.failure === 'enospc') return [last, `${at}:02 render-worker: OSError: [Errno 28] No space left on device: '/work/job-${job}/page-${String(page).padStart(3, '0')}.png'`, `${at}:02 supervisor: job ${job} failed`];
  if (day.failure === 'timeout') return [last, `${at}:58 supervisor: job ${job} still rendering after ${RENDER_TIMEOUT_S} s, giving up`, `${at}:58 supervisor: job ${job} failed`];
  if (day.failure === undefined) return [`${clockOf(JOBS)}:41 supervisor: job ${JOBS} done, uploaded report-${1000 + JOBS}.pdf`];
  // The first two kills; the later ones look the same.
  const killedAt = (kill: number) => {
    const seconds = RETRY_S + kill * (WORKER_RESTART_S + RETRY_S);
    const minutes = DAY_START_MIN + (job - 1) * MINUTES_PER_JOB + Math.floor(seconds / 60);
    return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}:${two(seconds % 60)}`;
  };
  return [
    last,
    ...[0, 1].flatMap((kill) => [
      `${killedAt(kill)} supervisor: render-worker exited: signal: killed (exit status ${128 + 9})`,
      `${killedAt(kill)} supervisor: restarting render-worker in ${WORKER_RESTART_S} s, will retry job ${job}`,
    ]),
  ];
}

const output = (command: string, lines: string[]) => [`$ ${command}`, ...lines].join('\n');

function hostMemory(setup: Setup): Memory {
  const day = playDay(setup);
  // The host sees /work too: tmpfs is counted in "shared" and in buff/cache.
  return { anon: 1840 + SUPERVISOR_MIB + WORKER_MIB, kernel: 410, cache: 1650 + day.tmpfs, shared: 18 + day.tmpfs, swapTotal: setup.hostSwap, swapUsed: 0 };
}

function dmesgLines(setup: Setup): string[] {
  const day = playDay(setup);
  const at = clockOf(day.failedJob ?? JOBS);
  return memcgKillLines(victimOf(setup), SCOPE).map((line) => `[Wed Dec 23 ${at}:12 2026] ${line}`);
}

function eventLines(setup: Setup): string[] {
  const day = playDay(setup);
  // Between two kills only the idle worker is resident, next to everything /work still holds.
  const current = BASELINE + day.tmpfs;
  return [
    '==> memory.max <==',
    bytesOf(setup.memoryMax),
    '',
    '==> memory.current <==',
    bytesOf(current),
    '',
    '==> memory.swap.max <==',
    '0',
    '',
    '==> memory.events <==',
    ...memoryEvents({ high: 0, max: KILLS * CHARGES_PER_KILL, oomKill: KILLS }),
  ];
}

function psLines(): string[] {
  const row = (pid: number, rss: number, comm: string) => `${String(pid).padStart(7)} ${String(rss * 1024).padStart(6)} ${comm}`;
  return [`${'PID'.padStart(7)} ${'RSS'.padStart(6)} COMMAND`, row(1, SUPERVISOR_MIB + 9, 'supervisor'), row(7 + KILLS * 12, WORKER_MIB + 31, 'render-worker')];
}

/** At the limit the kernel has already dropped the clean page cache, so `file` is only the tmpfs. */
const statLines = (setup: Setup) => memoryStat({ anon: SUPERVISOR_MIB + WORKER_MIB, cache: 0, shmem: playDay(setup).tmpfs });

function workFs(setup: Setup): FsStats {
  const mib = setup.tmpfsMiB ?? Math.floor(MEM_TOTAL / 2);
  return { device: 'tmpfs', mount: '/work', blockSize: 4096, blocks: mib * 256, usedBlocks: playDay(setup).tmpfs * 256, reservedBlocks: 0, inodes: 1_004_928, usedInodes: 900 };
}

// --- Fixes ---------------------------------------------------------------------------------------

type FixId = 'raise' | 'host-swap' | 'high' | 'cap' | 'cleanup';

const FIX_COMMAND: Record<FixId, string> = {
  raise: `docker update --memory 2g --memory-swap 2g ${CONTAINER}`,
  'host-swap': 'sudo fallocate -l 8G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile',
  high: `echo 900M | sudo tee /sys/fs/cgroup/system.slice/docker-3f5c9a1e7b42*.scope/memory.high`,
  cap: 'docker run --memory 1g --memory-swap 1g --tmpfs /work:size=256m … renderer:5.3',
  cleanup: 'docker run --memory 1g --memory-swap 1g --tmpfs /work:size=256m … renderer:5.4',
};

export function applyFix(fix: FixId, setup: Setup): Setup {
  switch (fix) {
    case 'raise':
      return { ...setup, memoryMax: 2048 };
    case 'host-swap':
      return { ...setup, hostSwap: 8192 };
    case 'high':
      return { ...setup, memoryHigh: 900 };
    case 'cap':
      return { ...setup, tmpfsMiB: 256 };
    case 'cleanup':
      return { ...setup, tmpfsMiB: 256, cleanup: true };
  }
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'queue', kind: 'queue', label: L('Report queue', 'Hàng đợi báo cáo'), caption: L(`${JOBS} jobs a day`, `${JOBS} job mỗi ngày`), position: { x: 0, y: 140 } },
  { id: 'worker', kind: 'process', label: same('render-worker'), caption: 'container renderer', position: { x: 220, y: 140 } },
  { id: 'work', kind: 'storage', label: same('/work'), caption: L('scratch directory', 'thư mục nháp'), position: { x: 440, y: 20 } },
  { id: 'cgroup', kind: 'stage', label: same('cgroup'), caption: 'memory.max · memory.events', position: { x: 440, y: 260 } },
  { id: 'host', kind: 'server', label: same('node07'), caption: L('8 GiB of RAM', '8 GiB RAM'), position: { x: 660, y: 140 } },
];
const LINKS: TraceLink[] = [
  { id: 'queue-worker', a: 'queue', b: 'worker', label: 'job' },
  { id: 'worker-work', a: 'worker', b: 'work', label: L('page images', 'ảnh của từng trang') },
  { id: 'worker-cgroup', a: 'worker', b: 'cgroup', label: L('charged to', 'tính vào'), logical: true },
  { id: 'cgroup-host', a: 'cgroup', b: 'host', label: L('page frames', 'page frame') },
];

function progressPanel(day: Day): StatePanel {
  const last = day.failedJob ?? JOBS;
  const marks = [1, Math.round(last / 3), Math.round((last * 2) / 3), last].filter((job, index, all) => job >= 1 && all.indexOf(job) === index);
  return {
    id: `progress-${last}`,
    nodeId: 'worker',
    title: L('What the worker reports', 'Worker báo cáo gì'),
    columns: [L('time', 'lúc'), 'job', L('worker RSS MiB', 'RSS của worker (MiB)'), L('result', 'kết quả')],
    rows: marks.map((job) => [clockOf(job), String(job), String(WORKER.anon + WORKER.file), job === day.failedJob ? { oom: 'SIGKILL', enospc: 'ENOSPC', timeout: 'timeout' }[day.failure ?? 'oom'] : L('done', 'xong')]),
  };
}

function runDay(id: string, setup: Setup, label: LocalizedText, applied?: string): Trace {
  const day = playDay(setup);
  const t = traceBuilder({ id, title: L('Exit 137, and the host is fine', 'Exit 137, trong khi máy vẫn khoẻ'), nodes: NODES, links: LINKS, lanes: ['queue', 'worker', 'work', 'cgroup', 'host'] });
  if (applied) {
    t.phase(L('The fix', 'Bản sửa'));
    t.local('host', { title: same(applied), detail: L('Applied in the evening. The next morning starts with a fresh container.', 'Áp dụng vào buổi tối. Sáng hôm sau bắt đầu với một container mới.') });
  }
  t.phase(label);
  t.hop('queue', 'worker', { duration: 2, title: L('09:00, job 1', '09:00, job 1'), detail: L('A report arrives every three minutes. The worker renders it page by page and uploads the PDF.', 'Cứ ba phút có một báo cáo. Worker render từng trang rồi tải file PDF lên.') });
  t.hop('worker', 'work', { duration: 2, title: same('write /work/job-1/page-001.png'), detail: L('Each page is rendered to an image in the scratch directory first.', 'Mỗi trang được render thành ảnh trong thư mục nháp trước.') });
  if (day.failure === undefined) {
    t.hop('worker', 'cgroup', {
      duration: 20,
      status: 'success',
      title: L(`${day.completed} jobs, peak ${day.peak} MiB`, `${day.completed} job, đỉnh ${day.peak} MiB`),
      detail: L(`Each job gives its ${PAGES_MIB} MiB back when it ends, so job ${JOBS} finds the same room as job 1.`, `Mỗi job trả lại ${PAGES_MIB} MiB của nó khi kết thúc, nên job ${JOBS} có đúng chỗ trống như job 1.`),
      state: [progressPanel(day)],
    });
    t.hop('worker', 'queue', { duration: 1, status: 'success', title: L('The queue is empty at the end of the day', 'Cuối ngày hàng đợi trống'), detail: L('Nothing was killed and nothing is piling up.', 'Không gì bị giết và không gì dồn lại.') });
  } else {
    const job = day.failedJob ?? 0;
    const at = clockOf(job);
    t.hop('queue', 'worker', {
      duration: 20,
      title: L(`${day.completed} jobs without a problem`, `${day.completed} job không có vấn đề gì`),
      detail: L('The worker\'s own memory is the same at every job. Nothing in its metrics points at a leak.', 'Bộ nhớ của chính worker như nhau ở mọi job. Không có gì trong số liệu của nó cho thấy rò rỉ.'),
      state: [progressPanel(day)],
    });
    const FAILED: Record<Failure, { node: 'cgroup' | 'work'; title: LocalizedText; detail: LocalizedText }> = {
      oom: {
        node: 'cgroup',
        title: L(`${at}, job ${job}: the worker gets SIGKILL`, `${at}, job ${job}: worker nhận SIGKILL`),
        detail: L(
          `render-worker disappears without a stack trace, and the supervisor reports exit status 137. It starts a new worker, which dies on the same job a minute later, and so on until someone replaces the container. ${JOBS - day.completed} reports are not delivered.`,
          `render-worker biến mất mà không để lại stack trace, và supervisor báo exit status 137. Nó khởi động một worker mới, worker này chết ở đúng job đó một phút sau, cứ thế cho tới khi có người thay container. ${JOBS - day.completed} báo cáo không được giao.`,
        ),
      },
      enospc: {
        node: 'work',
        title: L(`${at}, job ${job}: ENOSPC`, `${at}, job ${job}: ENOSPC`),
        detail: L(`/work is full at ${day.tmpfs} MiB. Nothing was killed, but this job and every later one fails.`, `/work đầy ở ${day.tmpfs} MiB. Không gì bị giết, nhưng job này và mọi job sau đều thất bại.`),
      },
      timeout: {
        node: 'cgroup',
        title: L(`${at}, job ${job}: rendering never ends`, `${at}, job ${job}: render mãi không xong`),
        detail: L(
          `The cgroup is above \`memory.high\`, and there is nothing to reclaim. The kernel makes the worker sleep after every 128 KiB it touches, longer the further it is over the limit (up to 2 s each time), so the sleeps of one job add up to more than the ${RENDER_TIMEOUT_S} s timeout.`,
          `Cgroup đã vượt \`memory.high\`, và không có gì để thu hồi. Kernel bắt worker ngủ sau mỗi 128 KiB nó chạm tới, càng vượt xa giới hạn càng ngủ lâu (tối đa 2 giây mỗi lần), nên tổng thời gian ngủ của một job vượt quá timeout ${RENDER_TIMEOUT_S} giây.`,
        ),
      },
    };
    const failed = FAILED[day.failure ?? 'oom'];
    t.hop('worker', failed.node, {
      duration: 2,
      status: 'error',
      title: failed.title,
      detail: failed.detail,
      state: [terminal(`logs-${job}`, 'worker', `docker logs --tail 5 ${CONTAINER}`, logs(setup))],
    });
    t.hop('worker', 'queue', { duration: 1, status: 'error', title: L(`${JOBS - day.completed} reports are late`, `${JOBS - day.completed} báo cáo bị trễ`), detail: L('Every retry fails like the one before it.', 'Lần thử lại nào cũng thất bại như lần trước.') });
  }
  const ok = day.failure === undefined;
  return t.build(
    {
      ok,
      code: ok ? 'all-rendered' : (day.failure ?? 'oom'),
      summary: ok
        ? L(`All ${JOBS} reports rendered; peak ${day.peak} MiB of ${setup.memoryMax} MiB.`, `Đã render đủ ${JOBS} báo cáo; đỉnh ${day.peak} MiB trên ${setup.memoryMax} MiB.`)
        : L(`${day.completed} of ${JOBS} reports rendered; job ${day.failedJob ?? 0} failed at ${clockOf(day.failedJob ?? 1)}.`, `Render được ${day.completed}/${JOBS} báo cáo; job ${day.failedJob ?? 0} thất bại lúc ${clockOf(day.failedJob ?? 1)}.`),
    },
    { completed: day.completed, failure: day.failure ?? 'none', failedJob: day.failedJob ?? 0, peakMiB: day.peak },
  );
}

const FEEDBACK: Record<FixId, (day: Day) => LocalizedText> = {
  raise: (day) =>
    L(
      `Twice the limit, not twice the day. /work still grows by ${PAGES_MIB} MiB per job, so the kill moves from ${clockOf(playDay(BROKEN).failedJob ?? 1)} to ${clockOf(day.failedJob ?? 1)}. A limit that has to grow with uptime is a leak; find out what is being charged.`,
      `Giới hạn gấp đôi, nhưng không trụ được trọn ngày. /work vẫn lớn thêm ${PAGES_MIB} MiB mỗi job, nên lần bị giết dời từ ${clockOf(playDay(BROKEN).failedJob ?? 1)} sang ${clockOf(day.failedJob ?? 1)}. Một giới hạn cứ phải tăng theo thời gian chạy chính là dấu hiệu rò rỉ; hãy tìm xem thứ gì đang bị tính vào.`,
    ),
  'host-swap': () =>
    L(
      'The host was never short of memory: dmesg says `CONSTRAINT_MEMCG`, not `global_oom`. And this container cannot use the new swap, because `--memory-swap` equals `--memory`, which sets `memory.swap.max` to 0. The worker dies at the same job as before.',
      'Máy chưa bao giờ thiếu bộ nhớ: dmesg ghi `CONSTRAINT_MEMCG`, không phải `global_oom`. Hơn nữa container này không dùng được chỗ swap mới, vì `--memory-swap` bằng `--memory`, tức `memory.swap.max` là 0. Worker chết ở đúng job như trước.',
    ),
  high: (day) =>
    L(
      `\`memory.high\` never kills; it slows the cgroup down and pushes it to reclaim. That helps when there is something to reclaim, such as page cache. tmpfs pages can only go to swap, and this cgroup has none, so the worker is throttled into a standstill at job ${day.failedJob ?? 0}, even earlier than the kill.`,
      `\`memory.high\` không bao giờ giết ai; nó kìm cgroup lại và ép thu hồi bộ nhớ. Việc đó có ích khi có thứ để thu hồi, như page cache. Trang tmpfs chỉ có thể ra swap, mà cgroup này không có swap, nên worker bị kìm tới mức đứng yên ở job ${day.failedJob ?? 0}, còn sớm hơn cả lúc bị giết.`,
    ),
  cap: (day) =>
    L(
      `A good guard rail on its own: the files can no longer eat the worker's memory, and the error now names the real problem. But nothing deletes them, so /work is full after ${day.completed} jobs and every later render fails with ENOSPC.`,
      `Tự nó là một hàng rào tốt: các file không còn ăn vào bộ nhớ của worker, và lỗi giờ đã gọi đúng tên vấn đề. Nhưng không có gì xoá chúng, nên /work đầy sau ${day.completed} job và mọi lần render sau đó đều thất bại với ENOSPC.`,
    ),
  cleanup: (day) =>
    L(
      `Each job deletes its directory in a \`finally\` block, so /work never holds more than one job and the cgroup peaks at ${day.peak} MiB. The \`size=256m\` cap turns the next leak into an ENOSPC with a file name in it, instead of a SIGKILL with nothing.`,
      `Mỗi job xoá thư mục của mình trong khối \`finally\`, nên /work không bao giờ chứa nhiều hơn một job và cgroup chỉ lên tới ${day.peak} MiB. Giới hạn \`size=256m\` biến lần rò rỉ tiếp theo thành một lỗi ENOSPC có kèm tên file, thay vì một SIGKILL chẳng nói gì.`,
    ),
};

const FIX_IDS = Object.keys(FIX_COMMAND) as FixId[];

const COMMANDS = {
  logs: `docker logs --tail 5 ${CONTAINER}`,
  free: 'free -m',
  dmesg: "sudo dmesg -T | grep -E 'oom-kill|Killed process' | head -2",
  events: `docker exec ${CONTAINER} sh -c 'cd /sys/fs/cgroup && head memory.max memory.current memory.swap.max memory.events'`,
  ps: `docker exec ${CONTAINER} ps -eo pid,rss,comm`,
  stat: `docker exec ${CONTAINER} grep -E '^(anon|file|shmem) ' /sys/fs/cgroup/memory.stat`,
  df: `docker exec ${CONTAINER} df -h /work`,
} as const;

export const exit137: ChallengeDefinition = {
  brief: L(
    `Since release 5.3 of \`${CONTAINER}\`, the service that turns reports into PDFs, its worker dies late every morning with exit status 137, and again a minute after every restart. Replacing the container helps until the next day. The container is limited to 1 GiB. The first person on call blamed the host for running out of memory, the second blamed a memory leak in the worker, but its RSS is flat all morning. It is now ${MINUTES_LATER} minutes after the first kill, and you have a shell on \`node07\`.`,
    `Từ bản 5.3 của \`${CONTAINER}\`, service biến báo cáo thành PDF, worker của nó cứ cuối buổi sáng lại chết với exit status 137, và lại chết một phút sau mỗi lần khởi động lại. Thay container thì ổn tới hôm sau. Container bị giới hạn ở 1 GiB. Người trực đầu tiên đổ cho máy hết bộ nhớ, người thứ hai đổ cho worker rò rỉ bộ nhớ, nhưng RSS của nó đi ngang suốt buổi sáng. Bây giờ là ${MINUTES_LATER} phút sau lần bị giết đầu tiên, và bạn có một shell trên \`node07\`.`,
  ),
  objective: L(`All ${JOBS} reports of a working day are rendered, without a kill and without raising the limit again next month.`, `Cả ${JOBS} báo cáo của một ngày làm việc được render, không lần nào bị giết và tháng sau không phải nâng giới hạn lần nữa.`),
  symptom: () => runDay('linux-exit-137', BROKEN, L('Today', 'Hôm nay')),
  diagnostics: [
    { id: 'logs', label: L('What the supervisor saw', 'Supervisor thấy gì'), command: COMMANDS.logs, run: () => output(COMMANDS.logs, logs(BROKEN)) },
    { id: 'free', label: L('Memory on the host', 'Bộ nhớ trên máy'), command: COMMANDS.free, run: () => output(COMMANDS.free, freeM(hostMemory(BROKEN))) },
    { id: 'dmesg', label: L('Who killed it, and on whose behalf', 'Ai giết nó, và thay mặt cho ai'), command: COMMANDS.dmesg, run: () => output(COMMANDS.dmesg, dmesgLines(BROKEN)) },
    { id: 'events', label: L('The cgroup\'s limits and events', 'Giới hạn và sự kiện của cgroup'), command: COMMANDS.events, run: () => output(COMMANDS.events, eventLines(BROKEN)) },
    { id: 'ps', label: L('Processes in the container', 'Tiến trình trong container'), command: COMMANDS.ps, run: () => output(COMMANDS.ps, psLines()) },
    { id: 'stat', label: L('What the cgroup is charged for', 'Cgroup bị tính cho những gì'), command: COMMANDS.stat, run: () => output(COMMANDS.stat, statLines(BROKEN)) },
    { id: 'df', label: L('The scratch directory', 'Thư mục nháp'), command: COMMANDS.df, run: () => output(COMMANDS.df, dfHuman(workFs(BROKEN))) },
  ],
  fixes: FIX_IDS.map((id) => ({
    id,
    label: {
      raise: L(`Give the container 2 GiB: \`${FIX_COMMAND.raise}\``, `Cho container 2 GiB: \`${FIX_COMMAND.raise}\``),
      'host-swap': L('Add 8 GiB of swap to the host, so the kernel has somewhere to put cold pages', 'Thêm 8 GiB swap cho máy, để kernel có chỗ đặt các trang nguội'),
      high: L('Set `memory.high` to 900M, so the kernel slows the worker down instead of killing it', 'Đặt `memory.high` là 900M, để kernel kìm worker lại thay vì giết nó'),
      cap: L('Cap the scratch directory: `--tmpfs /work:size=256m`', 'Giới hạn thư mục nháp: `--tmpfs /work:size=256m`'),
      cleanup: L('Release 5.4: delete `/work/job-N` when the job ends, and cap the directory with `--tmpfs /work:size=256m`', 'Bản 5.4: xoá `/work/job-N` khi job kết thúc, và giới hạn thư mục bằng `--tmpfs /work:size=256m`'),
    }[id],
  })),
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: runDay('linux-exit-137', BROKEN, L('Today', 'Hôm nay')), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const setup = applyFix(fix, BROKEN);
    const trace = runDay(`linux-exit-137-${fix}`, setup, L('The next working day', 'Ngày làm việc tiếp theo'), `$ ${FIX_COMMAND[fix]}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix](playDay(setup)) };
  },
  hints: [
    L('Read the `constraint=` field in dmesg. Did the machine run out of memory, or only one cgroup?', 'Hãy đọc trường `constraint=` trong dmesg. Cả máy hết bộ nhớ, hay chỉ một cgroup?'),
    L('Add up the RSS of every process in the container and compare it with `memory.current`. Something that is not a process holds the difference.', 'Cộng RSS của mọi tiến trình trong container rồi so với `memory.current`. Có thứ gì đó không phải tiến trình đang giữ phần chênh lệch.'),
    L('`shmem` in `memory.stat` counts tmpfs files. Which directory of this container is a tmpfs, and who deletes what is written there?', '`shmem` trong `memory.stat` đếm các file trên tmpfs. Thư mục nào của container này là tmpfs, và ai xoá những gì được ghi vào đó?'),
  ],
  solution: L(
    `Exit status 137 is 128 + 9: someone sent SIGKILL. dmesg names the kernel, and \`constraint=CONSTRAINT_MEMCG\` with an \`oom_memcg\` says the container's own limit was reached, not the host's; \`free -m\` agrees. But the victim held only ${WORKER_MIB + RENDER_MIB} MiB of a ${BROKEN.memoryMax} MiB limit. A cgroup is charged for more than the RSS of its processes: page cache, kernel memory, and every page of a tmpfs its processes write to. \`memory.stat\` shows ${playDay(BROKEN).tmpfs} MiB of \`shmem\`, and \`df\` shows where: \`/work\` is a tmpfs, and release 5.3 stopped deleting finished jobs. df also misleads, because a tmpfs without \`size=\` advertises half of the host's RAM, whatever the container may use. Unlike page cache, tmpfs pages cannot be dropped, only swapped, and this cgroup has no swap. That is also why restarting the worker never helped: files belong to the mount, not to the process that wrote them, so the charge outlives the victim. A bigger limit or \`memory.high\` only moves the moment, swap on the host is out of reach, and a cap alone trades the kill for ENOSPC. Deleting the files is the fix, and the cap is what makes the next leak easy to read.`,
    `Exit status 137 là 128 + 9: ai đó đã gửi SIGKILL. dmesg chỉ ra đó là kernel, và \`constraint=CONSTRAINT_MEMCG\` cùng \`oom_memcg\` cho biết giới hạn bị chạm là của chính container, không phải của máy; \`free -m\` cũng nói vậy. Nhưng nạn nhân chỉ giữ ${WORKER_MIB + RENDER_MIB} MiB trên giới hạn ${BROKEN.memoryMax} MiB. Một cgroup bị tính nhiều hơn RSS của các tiến trình trong nó: page cache, bộ nhớ kernel, và mọi trang của tmpfs mà các tiến trình đó ghi vào. \`memory.stat\` cho thấy ${playDay(BROKEN).tmpfs} MiB \`shmem\`, và \`df\` cho thấy nó ở đâu: \`/work\` là một tmpfs, còn bản 5.3 đã thôi xoá các job đã xong. df cũng dễ gây hiểu lầm, vì một tmpfs không có \`size=\` sẽ khoe một nửa RAM của máy, bất kể container được dùng bao nhiêu. Khác với page cache, trang tmpfs không thể bỏ đi, chỉ có thể ra swap, mà cgroup này không có swap. Đó cũng là lý do khởi động lại worker không bao giờ có ích: file thuộc về mount, không thuộc về tiến trình đã ghi nó, nên phần bị tính sống lâu hơn nạn nhân. Giới hạn lớn hơn hay \`memory.high\` chỉ dời thời điểm, swap của máy thì nằm ngoài tầm với, và chỉ giới hạn kích thước thì đổi lần bị giết lấy ENOSPC. Xoá file mới là cách sửa, còn giới hạn kích thước giúp lần rò rỉ tiếp theo dễ đọc.`,
  ),
};
