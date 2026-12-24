import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { badness, freePanel, MEM_TOTAL, oomReport, oomScore, pickVictim, terminal, totalPagesFor, type Memory, type OomTask } from './kernel';

/**
 * Lab: choose who the OOM killer takes. app01 has 8 GiB of RAM and runs
 * redis-server (4.2 GiB, the session store) and a Node.js API. At 03:00 cron
 * starts report.py, which has a bug: it reads a 14 GiB export into one list,
 * so it grows at 256 MiB/s until something gives. The learner cannot fix the
 * script tonight; they choose oom_score_adj for redis and for the job, and
 * whether the host has swap.
 *
 * The model: free memory goes first, then kswapd reclaims page cache down to
 * a working-set floor, then (with swap) the job's oldest, coldest pages are
 * written to swap at the volume's 125 MiB/s, and when nothing is left the OOM
 * killer picks the task with the highest oom_badness(). A killed redis is
 * restarted by systemd (Restart=always) and starts reloading its dump.
 */

const HOST = 'app01';
/** Bytes the job adds per second while it runs unchecked. */
export const GROWTH = 256;
/** Page cache the kernel can reclaim before the working set (program text, libraries) itself is evicted. */
const CACHE_START = 1700;
const CACHE_FLOOR = 150;
const SHARED = 12;
/** min watermark (vm.min_free_kbytes is about 66 MiB on a machine this size). */
const MIN_FREE = 66;
const KERNEL = 450;
/** gp3 baseline throughput: how fast swap-out can go. */
export const SWAP_RATE = 125;
/** Clean page cache is dropped far faster than anything is written. */
const RECLAIM_RATE = 2500;
/** A restarted redis reloads dump.rdb at this rate. */
const RELOAD_RATE = 150;
/** Before 03:00 the job is not running; the dmesg clock reads this many seconds since boot. */
const BOOT_OFFSET = 9266.402117;

export const STALL_BUDGET_MS = 2000;
export const KILL_BUDGET_S = 15;

const SMALL: OomTask[] = [
  { pid: 1, uid: 0, name: 'systemd', vsz: 167, anon: 6, file: 7, swap: 0, pgtablesKb: 96, adj: 0, unit: 'init.scope' },
  { pid: 312, uid: 0, name: 'systemd-journal', vsz: 72, anon: 18, file: 6, swap: 0, pgtablesKb: 112, adj: -250, unit: 'systemd-journald.service' },
  { pid: 778, uid: 0, name: 'cron', vsz: 6, anon: 1, file: 2, swap: 0, pgtablesKb: 56, adj: 0, unit: 'cron.service' },
  { pid: 801, uid: 0, name: 'sshd', vsz: 15, anon: 2, file: 5, swap: 0, pgtablesKb: 80, adj: -1000, unit: 'ssh.service' },
];
const API: OomTask = { pid: 1204, uid: 1001, name: 'node', vsz: 11240, anon: 900, file: 38, swap: 0, pgtablesKb: 3412, adj: 0, unit: 'api.service' };
const REDIS: OomTask = { pid: 912, uid: 999, name: 'redis-server', vsz: 4620, anon: 4300, file: 6, swap: 0, pgtablesKb: 8820, adj: 0, unit: 'redis-server.service' };
const REPORT_BASE: OomTask = { pid: 3311, uid: 1001, name: 'python3', vsz: 30, anon: 12, file: 9, swap: 0, pgtablesKb: 120, adj: 0, unit: 'cron.service' };
const NEW_REDIS_PID = 3402;

export const REDIS_ADJ = ['0', '-500', '-1000'] as const;
export const REPORT_ADJ = ['0', '500', '1000'] as const;
export const SWAP = ['0', '2048', '8192'] as const;

const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((candidate) => candidate === value) ?? fallback;

export interface OomSetup {
  redisAdj: number;
  reportAdj: number;
  swap: number;
}

export function setupFrom(config: LabConfig): OomSetup {
  return {
    redisAdj: Number(pick(REDIS_ADJ, config.redisAdj, '0')),
    reportAdj: Number(pick(REPORT_ADJ, config.reportAdj, '0')),
    swap: Number(pick(SWAP, config.swap, '0')),
  };
}

export interface OomKill {
  /** Seconds after 03:00:00. */
  at: number;
  victim: OomTask;
  /** Every task as it stood when the killer ran, for the report. */
  tasks: OomTask[];
}

export interface Night {
  kills: OomKill[];
  /** When RAM was full and the job had to wait on reclaim. */
  ramFullAt: number;
  /** Seconds the system spent pushing pages to swap. */
  swapSeconds: number;
  /** The API's longest stall in direct reclaim, in milliseconds. */
  stallMs: number;
  memoryAtOom: Memory;
}

const sumAnon = (tasks: OomTask[]) => tasks.reduce((total, task) => total + task.anon + task.file, 0);
const withReport = (anon: number, swap: number, adj: number): OomTask => ({ ...REPORT_BASE, anon: REPORT_BASE.anon + anon, swap, vsz: REPORT_BASE.vsz + anon + swap + 8, pgtablesKb: REPORT_BASE.pgtablesKb + Math.round((anon + swap) * 2), adj });

/** Plays the night. Pure, so the test can call it directly. */
export function playNight(setup: OomSetup): Night {
  const totalPages = totalPagesFor(setup.swap);
  const redis: OomTask = { ...REDIS, adj: setup.redisAdj };
  const baseline = sumAnon([...SMALL, API, redis]) + sumAnon([REPORT_BASE]);
  // How far the job grows in RAM before only swap is left.
  const roomInRam = MEM_TOTAL - baseline - KERNEL - CACHE_FLOOR - MIN_FREE;
  const ramFullAt = roomInRam / GROWTH;
  const swapSeconds = setup.swap / SWAP_RATE;
  const cacheStallMs = Math.round(((CACHE_START - CACHE_FLOOR) / RECLAIM_RATE) * 1000);
  const stallMs = cacheStallMs + swapSeconds * 1000;

  let report = withReport(roomInRam, setup.swap, setup.reportAdj);
  let others: OomTask[] = [...SMALL, redis, API];
  let at = ramFullAt + swapSeconds;
  const kills: OomKill[] = [];
  const memoryAtOom: Memory = { anon: MEM_TOTAL - KERNEL - CACHE_FLOOR - MIN_FREE, kernel: KERNEL, cache: CACHE_FLOOR, shared: SHARED, swapTotal: setup.swap, swapUsed: setup.swap };
  for (let round = 0; round < 4; round += 1) {
    const tasks = [...others, report].sort((a, b) => a.pid - b.pid);
    const victim = pickVictim(tasks, totalPages);
    if (!victim) break;
    kills.push({ at, victim, tasks });
    if (victim.pid === report.pid) break;
    others = others.filter((task) => task.pid !== victim.pid);
    // What the victim freed is shared by the job and, for redis, its restarted copy reloading the dump.
    const freed = victim.anon + victim.file;
    const reloads = victim.name === 'redis-server';
    const seconds = freed / (GROWTH + (reloads ? RELOAD_RATE : 0));
    at += seconds;
    report = withReport(report.anon - REPORT_BASE.anon + Math.round(GROWTH * seconds), report.swap, setup.reportAdj);
    if (reloads) others.push({ ...redis, pid: NEW_REDIS_PID, anon: Math.round(RELOAD_RATE * seconds), vsz: Math.round(RELOAD_RATE * seconds) + 320 });
  }
  return { kills, ramFullAt, swapSeconds, stallMs, memoryAtOom };
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'report', kind: 'process', label: same('report.py'), caption: L(`python3 · PID ${REPORT_BASE.pid} · from cron`, `python3 · PID ${REPORT_BASE.pid} · do cron chạy`), position: { x: 0, y: 0 } },
  { id: 'redis', kind: 'database', label: same('redis-server'), caption: L(`PID ${REDIS.pid} · 4.2 GiB of sessions`, `PID ${REDIS.pid} · 4.2 GiB session`), position: { x: 0, y: 160 } },
  { id: 'api', kind: 'process', label: L('API (Node.js)', 'API (Node.js)'), caption: `node · PID ${API.pid}`, position: { x: 0, y: 320 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'mm · kswapd · OOM killer', position: { x: 260, y: 160 } },
  { id: 'ram', kind: 'storage', label: same('RAM'), caption: `${HOST} · 8 GiB`, position: { x: 520, y: 80 } },
  { id: 'swap', kind: 'storage', label: same('swap'), caption: '/swapfile · gp3 125 MiB/s', position: { x: 520, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'report-kernel', a: 'report', b: 'kernel', label: L('page faults', 'page fault'), logical: true },
  { id: 'redis-kernel', a: 'redis', b: 'kernel', label: L('page faults · signals', 'page fault · tín hiệu'), logical: true },
  { id: 'api-kernel', a: 'api', b: 'kernel', label: L('page faults', 'page fault'), logical: true },
  { id: 'kernel-ram', a: 'kernel', b: 'ram', label: L('page frames', 'page frame') },
  { id: 'kernel-swap', a: 'kernel', b: 'swap', label: 'swap-out' },
];

const clock = (seconds: number) => {
  const whole = Math.floor(seconds);
  return `03:${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
};

function scorePanel(setup: OomSetup): StatePanel {
  const totalPages = totalPagesFor(setup.swap);
  const rows = [
    { ...REDIS, adj: setup.redisAdj },
    API,
    withReport(0, 0, setup.reportAdj),
  ].map((task) => [String(task.pid), task.name, String(task.anon + task.file), String(task.adj), String(oomScore(task, totalPages))]);
  return { id: 'oom-score', nodeId: 'kernel', title: L('Before 03:00, from /proc/PID', 'Trước 03:00, đọc từ /proc/PID'), columns: ['PID', 'COMM', 'RSS MiB', 'oom_score_adj', 'oom_score'], rows };
}

export function simulateNight(config: LabConfig): Trace {
  const setup = setupFrom(config);
  const night = playNight(setup);
  const t = traceBuilder({ id: 'linux-oom-lab', title: L('Choose who the OOM killer takes', 'Chọn ai sẽ bị OOM killer hạ'), nodes: NODES, links: LINKS, lanes: ['report', 'redis', 'api', 'kernel', 'ram', 'swap'] });
  const before: Memory = { anon: sumAnon([...SMALL, API, REDIS]), kernel: KERNEL, cache: CACHE_START, shared: SHARED, swapTotal: setup.swap, swapUsed: 0 };

  t.phase(L('02:59, before the job', '02:59, trước khi job chạy'));
  t.local('kernel', {
    title: same(`OOMScoreAdjust=${setup.redisAdj} (redis) · oom_score_adj ${setup.reportAdj} (report.py) · swap ${setup.swap} MiB`),
    detail: L(
      `\`oom_score\` is what the killer will compare: resident memory plus swap plus page tables as a share of RAM + swap, shifted by \`oom_score_adj\`. ${setup.swap ? `The swapfile adds ${setup.swap} MiB to that total and to the memory the kernel can use.` : 'There is no swap, so RAM is all there is.'}`,
      `\`oom_score\` là thứ OOM killer sẽ so sánh: bộ nhớ thường trú cộng swap cộng page table, tính theo tỉ lệ trên RAM + swap, rồi dịch đi theo \`oom_score_adj\`. ${setup.swap ? `Swapfile cộng thêm ${setup.swap} MiB vào tổng đó và vào lượng bộ nhớ kernel dùng được.` : 'Không có swap, nên RAM là tất cả những gì có.'}`,
    ),
    state: [freePanel('ram', before), scorePanel(setup)],
  });

  t.phase(L('03:00, report.py starts', '03:00, report.py khởi động'));
  t.hop('report', 'kernel', {
    duration: 4,
    title: L(`Page faults: +${GROWTH} MiB/s`, `Page fault: +${GROWTH} MiB/s`),
    detail: L(
      'Every new list element lands on a page the job has never touched. Each first touch is a page fault, and the kernel hands it a zeroed page frame. `malloc()` succeeded long ago; this is the moment memory is actually used.',
      'Mỗi phần tử mới trong list rơi vào một trang job chưa từng chạm tới. Mỗi lần chạm đầu tiên là một page fault, và kernel trao cho nó một page frame đã được xoá về 0. `malloc()` đã thành công từ lâu; đây mới là lúc bộ nhớ thực sự được dùng.',
    ),
  });
  t.hop('kernel', 'ram', {
    duration: 4,
    title: L(`kswapd drops page cache: ${CACHE_START} → ${CACHE_FLOOR} MiB`, `kswapd bỏ page cache: ${CACHE_START} → ${CACHE_FLOOR} MiB`),
    detail: L(
      `Free memory is gone in under two seconds, so kswapd reclaims clean page cache, which costs nothing but a re-read later. By ${clock(night.ramFullAt)} only the working set is left: the code pages of running programs. From here on, every allocation stalls in direct reclaim, evicting a page someone needs and reading it back.`,
      `Bộ nhớ trống hết trong chưa đầy hai giây, nên kswapd thu hồi page cache sạch, thứ chỉ tốn một lần đọc lại về sau. Tới ${clock(night.ramFullAt)} chỉ còn working set: các trang mã của những chương trình đang chạy. Từ đây, mỗi lần cấp phát đều kẹt trong direct reclaim, đẩy ra một trang có người đang cần rồi lại đọc nó vào.`,
    ),
    state: [freePanel('ram', { ...night.memoryAtOom, swapUsed: 0 })],
  });

  if (setup.swap) {
    t.hop('kernel', 'swap', {
      duration: 6,
      title: L(`Swapping out ${setup.swap} MiB at ${SWAP_RATE} MiB/s`, `Swap out ${setup.swap} MiB với ${SWAP_RATE} MiB/s`),
      detail: L(
        `Anonymous pages have no file to go back to, so swap is the only place to put them. The coldest are report.py's own early list entries. The volume writes ${SWAP_RATE} MiB/s, so filling the swapfile takes ${night.swapSeconds.toFixed(1)} s, and the job, which still wants ${GROWTH} MiB/s, now grows only as fast as the disk can write.`,
        `Trang anonymous không có file nào để quay về, nên swap là nơi duy nhất để đặt chúng. Những trang nguội nhất là các phần tử đầu tiên trong list của chính report.py. Ổ đĩa ghi được ${SWAP_RATE} MiB/s, nên lấp đầy swapfile mất ${night.swapSeconds.toFixed(1)} giây, và job, vốn vẫn muốn ${GROWTH} MiB/s, giờ chỉ lớn nhanh bằng tốc độ ghi của đĩa.`,
      ),
      state: [freePanel('ram', night.memoryAtOom)],
    });
  }
  const stalled = night.stallMs > STALL_BUDGET_MS;
  t.hop('kernel', 'api', {
    duration: 2,
    status: stalled ? 'error' : 'info',
    title: L(`API stalls for ${(night.stallMs / 1000).toFixed(1)} s`, `API bị treo ${(night.stallMs / 1000).toFixed(1)} giây`),
    detail: stalled
      ? L(
          `Every request the API serves needs a page now and then, and each one waits behind the swap-out. Health checks time out long before the OOM killer runs. Swap did not save memory; it turned a quick death into ${night.swapSeconds.toFixed(0)} s of thrashing.`,
          `Mỗi request API phục vụ thỉnh thoảng lại cần một trang, và mỗi lần như thế phải chờ sau việc swap out. Health check hết thời gian chờ từ lâu trước khi OOM killer ra tay. Swap không cứu được bộ nhớ; nó biến một cái chết nhanh thành ${night.swapSeconds.toFixed(0)} giây thrashing.`,
        )
      : L(
          'For a moment the API\'s own code pages are evicted and read back. Requests slow down for well under a second, then the OOM killer acts.',
          'Trong chốc lát, các trang mã của chính API bị đẩy ra rồi đọc lại. Request chậm đi chưa tới một giây, rồi OOM killer ra tay.',
        ),
  });

  t.phase(L('The OOM killer', 'OOM killer'));
  const totalPages = totalPagesFor(setup.swap);
  night.kills.forEach((kill, index) => {
    const isReport = kill.victim.pid === REPORT_BASE.pid;
    const trigger = kill.tasks.find((task) => task.pid === REPORT_BASE.pid) ?? kill.victim;
    const reportPoints = badness(trigger, totalPages) ?? 0;
    const victimPoints = badness(kill.victim, totalPages) ?? 0;
    t.local('kernel', {
      status: isReport ? 'success' : 'error',
      title: same(`${clock(kill.at)}  Out of memory: Killed process ${kill.victim.pid} (${kill.victim.name})`),
      detail: isReport
        ? L(
            `Nothing is left to reclaim, so the kernel scores every task. report.py has the most points (${reportPoints} pages, after \`oom_score_adj\`), so it gets SIGKILL. That is the outcome you want: the bug kills its own job.`,
            `Không còn gì để thu hồi, nên kernel chấm điểm mọi task. report.py có nhiều điểm nhất (${reportPoints} trang, sau \`oom_score_adj\`), nên nó nhận SIGKILL. Đó là kết cục bạn muốn: lỗi của job giết chính job đó.`,
          )
        : L(
            `Nothing is left to reclaim, so the kernel scores every task. ${kill.victim.name} scores ${victimPoints} pages against report.py's ${reportPoints}: the killer does not know which process is misbehaving, only which one is biggest after \`oom_score_adj\`.`,
            `Không còn gì để thu hồi, nên kernel chấm điểm mọi task. ${kill.victim.name} được ${victimPoints} trang so với ${reportPoints} của report.py: OOM killer không biết tiến trình nào đang làm bậy, nó chỉ biết tiến trình nào lớn nhất sau khi tính \`oom_score_adj\`.`,
          ),
      state: [terminal(`dmesg-${index}`, 'kernel', 'dmesg', oomReport(BOOT_OFFSET + kill.at, trigger, kill.tasks, kill.victim))],
    });
    const node = isReport ? 'report' : kill.victim.name === 'redis-server' ? 'redis' : 'api';
    t.hop('kernel', node, {
      duration: 1,
      status: isReport ? 'success' : 'error',
      title: same('SIGKILL'),
      detail: isReport
        ? index === 0
          ? L('cron records the job as killed; redis and the API never noticed more than a hiccup.', 'cron ghi nhận job bị giết; redis và API chỉ thấy một chút gián đoạn.')
          : L('The job finally dies too, but only after it took something else down with it.', 'Cuối cùng job cũng chết, nhưng chỉ sau khi đã kéo theo một thứ khác.')
        : L(
            `${kill.victim.name} dies with every session in memory. systemd restarts it and it starts reloading last night's dump.rdb, while report.py, untouched, keeps growing into the space it left.`,
            `${kill.victim.name} chết cùng mọi session trong bộ nhớ. systemd khởi động lại nó và nó bắt đầu nạp lại dump.rdb của đêm qua, trong khi report.py, không bị đụng tới, tiếp tục lớn lên vào chỗ trống nó để lại.`,
          ),
    });
  });

  const killedNames = night.kills.map((kill) => kill.victim.name);
  const redisKilled = killedNames.includes('redis-server');
  const reportAt = night.kills.find((kill) => kill.victim.pid === REPORT_BASE.pid)?.at ?? -1;
  const fast = reportAt >= 0 && reportAt <= KILL_BUDGET_S;
  const ok = !redisKilled && fast && !stalled;
  return t.build(
    {
      ok,
      code: ok ? 'contained' : redisKilled ? 'wrong-victim' : 'slow',
      summary: L(
        `Killed: ${killedNames.join(', ')}. report.py stopped at ${reportAt >= 0 ? clock(reportAt) : '-'}; the API's longest stall was ${(night.stallMs / 1000).toFixed(1)} s.`,
        `Bị giết: ${killedNames.join(', ')}. report.py dừng lúc ${reportAt >= 0 ? clock(reportAt) : '-'}; lần treo dài nhất của API là ${(night.stallMs / 1000).toFixed(1)} giây.`,
      ),
    },
    { kills: killedNames.join(','), redisKilled, reportKilledAt: Math.round(reportAt * 10) / 10, stallMs: Math.round(night.stallMs) },
  );
}

function evaluateNight(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const at = Number(facts.reportKilledAt);
  const stall = Number(facts.stallMs);
  return [
    {
      id: 'redis-survives',
      label: L('`redis-server` is not killed', '`redis-server` không bị giết'),
      passed: facts.redisKilled === false,
      detail: L(`Killed, in order: ${String(facts.kills)}`, `Bị giết, theo thứ tự: ${String(facts.kills)}`),
    },
    {
      id: 'report-stopped',
      label: L(`The runaway job is stopped within ${KILL_BUDGET_S} s`, `Job mất kiểm soát bị dừng trong vòng ${KILL_BUDGET_S} giây`),
      passed: at >= 0 && at <= KILL_BUDGET_S,
      detail: L(`report.py was killed ${at.toFixed(1)} s after it started`, `report.py bị giết ${at.toFixed(1)} giây sau khi khởi động`),
    },
    {
      id: 'api-responsive',
      label: L(`The API never stalls for more than ${STALL_BUDGET_MS / 1000} s`, `API không bao giờ bị treo quá ${STALL_BUDGET_MS / 1000} giây`),
      passed: stall <= STALL_BUDGET_MS,
      detail: L(`Longest stall in direct reclaim: ${(stall / 1000).toFixed(1)} s`, `Lần treo dài nhất trong direct reclaim: ${(stall / 1000).toFixed(1)} giây`),
    },
  ];
}

export const oomLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'When `report.py` runs away tonight, the kernel must kill the report job quickly, not `redis-server`, and the API must stay responsive.',
    'Khi `report.py` mất kiểm soát đêm nay, kernel phải giết job báo cáo thật nhanh, không phải `redis-server`, và API phải luôn phản hồi.',
  ),
  brief: L(
    `**${HOST}** has 8 GiB of RAM. **redis-server** holds 4.2 GiB of user sessions and the **API** uses about 0.9 GiB. At 03:00 cron starts **report.py**, which has a bug: it reads a 14 GiB export into a single list and grows by ${GROWTH} MiB every second until something stops it. The fix to the script ships next week. Tonight you can only change three things: \`OOMScoreAdjust=\` in a drop-in for \`redis-server.service\`, the \`oom_score_adj\` the cron wrapper writes to \`/proc/self/oom_score_adj\` before it starts the job, and whether the host has a swapfile. Watch the \`oom_score\` column and the dmesg report.`,
    `**${HOST}** có 8 GiB RAM. **redis-server** giữ 4.2 GiB session của người dùng và **API** dùng khoảng 0.9 GiB. Lúc 03:00 cron khởi động **report.py**, vốn có một lỗi: nó đọc cả một bản export 14 GiB vào một list duy nhất và lớn thêm ${GROWTH} MiB mỗi giây cho tới khi có gì đó chặn lại. Bản sửa script tuần sau mới phát hành. Đêm nay bạn chỉ thay đổi được ba thứ: \`OOMScoreAdjust=\` trong một drop-in cho \`redis-server.service\`, giá trị \`oom_score_adj\` mà script bọc của cron ghi vào \`/proc/self/oom_score_adj\` trước khi chạy job, và việc máy có swapfile hay không. Hãy để ý cột \`oom_score\` và báo cáo trong dmesg.`,
  ),
  params: [
    {
      id: 'redisAdj',
      kind: 'select',
      label: L('`OOMScoreAdjust=` for redis-server', '`OOMScoreAdjust=` cho redis-server'),
      help: L('-1000 exempts the process entirely. Lowering the value needs CAP_SYS_RESOURCE, which systemd has.', '-1000 miễn trừ hoàn toàn tiến trình. Hạ giá trị này cần CAP_SYS_RESOURCE, thứ systemd có.'),
      options: REDIS_ADJ.map((value) => ({ value, label: same(value) })),
      default: '0',
    },
    {
      id: 'reportAdj',
      kind: 'select',
      label: L('`oom_score_adj` for report.py', '`oom_score_adj` cho report.py'),
      help: L('Any process may raise its own value without privileges: "kill me first".', 'Bất kỳ tiến trình nào cũng tự nâng được giá trị của mình mà không cần đặc quyền: "hãy giết tôi trước".'),
      options: REPORT_ADJ.map((value) => ({ value, label: same(value) })),
      default: '0',
    },
    {
      id: 'swap',
      kind: 'select',
      label: L('Swapfile', 'Swapfile'),
      help: L(`On a gp3 volume with its baseline ${SWAP_RATE} MiB/s.`, `Trên một volume gp3 với thông lượng cơ bản ${SWAP_RATE} MiB/s.`),
      options: SWAP.map((value) => ({ value, label: value === '0' ? L('none', 'không có') : same(`${Number(value) / 1024} GiB`) })),
      default: '0',
    },
  ],
  simulate: simulateNight,
  evaluate: evaluateNight,
};
