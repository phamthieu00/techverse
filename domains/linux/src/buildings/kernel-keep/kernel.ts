import { same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * Small, shared model of what the kernel reports about memory and load, and
 * the formatters that print it the way the real tools do: `free -m` and
 * `vmstat` from procps-ng 3.3.17 (Ubuntu 22.04), `top`'s summary area, and
 * kernel 5.15's dmesg lines. All sizes here are MiB unless a name says kB.
 */

/** MemTotal of an "8 GiB" cloud VM: the firmware and the kernel image take their share first. */
export const MEM_TOTAL = 7851;
/** totalreserve_pages and the low watermark that MemAvailable subtracts on a machine this size. */
const RESERVE = 96;
const WMARK_LOW = 82;

export interface Memory {
  /** Anonymous memory of processes: heaps, stacks, private copies. */
  anon: number;
  /** Kernel memory that cannot be reclaimed: page tables, unreclaimable slab, kernel stacks. */
  kernel: number;
  /** Page cache and buffers, including `shared`. */
  cache: number;
  /** tmpfs and shared memory: counted in buff/cache, but only swap can free it. */
  shared: number;
  swapTotal: number;
  swapUsed: number;
}

export interface MemReport {
  total: number;
  used: number;
  free: number;
  shared: number;
  cache: number;
  available: number;
  swapTotal: number;
  swapUsed: number;
  swapFree: number;
}

/**
 * What /proc/meminfo would say. MemAvailable follows si_mem_available():
 * free memory above the reserve, plus the file cache minus the part the
 * kernel keeps to avoid thrashing (half of it, at most the low watermark).
 * Reclaimable slab is folded into `cache` here.
 */
export function report(memory: Memory): MemReport {
  const free = Math.max(0, MEM_TOTAL - memory.anon - memory.kernel - memory.cache);
  const fileCache = Math.max(0, memory.cache - memory.shared);
  const available = Math.max(0, free - RESERVE + fileCache - Math.min(Math.floor(fileCache / 2), WMARK_LOW));
  return {
    total: MEM_TOTAL,
    // procps-ng 3.3.x: used = total - free - buff/cache.
    used: MEM_TOTAL - free - memory.cache,
    free,
    shared: memory.shared,
    cache: memory.cache,
    available,
    swapTotal: memory.swapTotal,
    swapUsed: memory.swapUsed,
    swapFree: memory.swapTotal - memory.swapUsed,
  };
}

const col = (value: number | string, width = 12) => String(value).padStart(width);

/** `free -m`: an 8-character label, then 12-character columns. */
export function freeM(memory: Memory): string[] {
  const r = report(memory);
  return [
    `${''.padEnd(8)}${col('total')}${col('used')}${col('free')}${col('shared')}${col('buff/cache')}${col('available')}`,
    `${'Mem:'.padEnd(8)}${col(r.total)}${col(r.used)}${col(r.free)}${col(r.shared)}${col(r.cache)}${col(r.available)}`,
    `${'Swap:'.padEnd(8)}${col(r.swapTotal)}${col(r.swapUsed)}${col(r.swapFree)}`,
  ];
}

/** A multi-line terminal output as a state panel, one row per line. */
export function terminal(id: string, nodeId: string, command: string, lines: string[], title?: LocalizedText): StatePanel {
  return { id, nodeId, title: title ?? same(command), columns: [`$ ${command}`], rows: lines.map((line) => [line]) };
}

export const freePanel = (nodeId: string, memory: Memory, id = 'free'): StatePanel => terminal(id, nodeId, 'free -m', freeM(memory));

// --- vmstat -------------------------------------------------------------------------------------

export interface VmstatRow {
  r: number;
  b: number;
  /** All in kB, as vmstat prints them. */
  swpd: number;
  free: number;
  buff: number;
  cache: number;
  si: number;
  so: number;
  bi: number;
  bo: number;
  in: number;
  cs: number;
  us: number;
  sy: number;
  id: number;
  wa: number;
  st: number;
}

export const VMSTAT_HEADER = [
  'procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----',
  ' r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st',
];

/** procps-ng 3.3.17's format: "%2u %2u %6lu %6lu %6lu %6lu %4u %4u %5u %5u %4u %4u %2u %2u %2u %2u %2u". */
export function vmstatLine(row: VmstatRow): string {
  const widths: [keyof VmstatRow, number][] = [
    ['r', 2], ['b', 2], ['swpd', 6], ['free', 6], ['buff', 6], ['cache', 6], ['si', 4], ['so', 4], ['bi', 5], ['bo', 5],
    ['in', 4], ['cs', 4], ['us', 2], ['sy', 2], ['id', 2], ['wa', 2], ['st', 2],
  ];
  return widths.map(([key, width]) => String(row[key]).padStart(width)).join(' ');
}

// --- Load average -------------------------------------------------------------------------------

/**
 * The kernel's load average (kernel/sched/loadavg.c) in fixed point: every
 * 5 seconds, load = load * e + n * (1 - e), where n is the number of tasks
 * that are runnable (R) or in uninterruptible sleep (D), and e is
 * exp(-5/60), exp(-5/300) and exp(-5/900) as 11-bit fractions.
 */
const FSHIFT = 11;
const FIXED_1 = 1 << FSHIFT;
const EXP = [1884, 2014, 2037] as const;

export type Loads = [number, number, number];

/** Loads kept in the kernel's fixed-point representation. */
export function loadTick(loads: Loads, active: number): Loads {
  const n = active * FIXED_1;
  return loads.map((load, index) => {
    const e = EXP[index] ?? FIXED_1;
    let next = load * e + n * (FIXED_1 - e);
    if (n >= load) next += FIXED_1 - 1;
    return Math.floor(next / FIXED_1);
  }) as Loads;
}

export const fixedLoads = (values: Loads): Loads => values.map((value) => Math.round(value * FIXED_1)) as Loads;

/** Two decimals the way /proc/loadavg rounds them (LOAD_INT and LOAD_FRAC on load + FIXED_1/200). */
export function loadText(load: number): string {
  const rounded = load + Math.floor(FIXED_1 / 200);
  const whole = Math.floor(rounded / FIXED_1);
  const frac = Math.floor(((rounded & (FIXED_1 - 1)) * 100) / FIXED_1);
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

export const loadsText = (loads: Loads) => loads.map(loadText).join(', ');

// --- top ----------------------------------------------------------------------------------------

export interface TopSummary {
  clock: string;
  /** Uptime: days, then hours:minutes. */
  up: [days: number, hours: number, minutes: number];
  users: number;
  loads: Loads;
  tasks: { total: number; running: number; sleeping: number; stopped: number; zombie: number };
  cpu: { us: number; sy: number; ni: number; id: number; wa: number; hi: number; si: number; st: number };
  memory: Memory;
}

const f1 = (value: number, width: number) => value.toFixed(1).padStart(width);
const d3 = (value: number) => String(value).padStart(3);

/** The five summary lines of procps-ng top, memory in MiB. */
export function topSummary(top: TopSummary): string[] {
  const [days, hours, minutes] = top.up;
  const r = report(top.memory);
  const { cpu, tasks } = top;
  return [
    `top - ${top.clock} up ${days} days, ${String(hours).padStart(2)}:${String(minutes).padStart(2, '0')}, ${String(top.users).padStart(2)} users,  load average: ${loadsText(top.loads)}`,
    `Tasks: ${d3(tasks.total)} total, ${d3(tasks.running)} running, ${d3(tasks.sleeping)} sleeping, ${d3(tasks.stopped)} stopped, ${d3(tasks.zombie)} zombie`,
    `%Cpu(s): ${f1(cpu.us, 4)} us, ${f1(cpu.sy, 4)} sy, ${f1(cpu.ni, 4)} ni, ${f1(cpu.id, 4)} id, ${f1(cpu.wa, 4)} wa, ${f1(cpu.hi, 4)} hi, ${f1(cpu.si, 4)} si, ${f1(cpu.st, 4)} st`,
    `MiB Mem : ${f1(r.total, 8)} total, ${f1(r.free, 8)} free, ${f1(r.used, 8)} used, ${f1(r.cache, 8)} buff/cache`,
    `MiB Swap: ${f1(r.swapTotal, 8)} total, ${f1(r.swapFree, 8)} free, ${f1(r.swapUsed, 8)} used. ${f1(r.available, 8)} avail Mem`,
  ];
}

// --- dmesg --------------------------------------------------------------------------------------

/** dmesg's default prefix: seconds since boot, microseconds, right-aligned in 12 characters. */
export const stamp = (seconds: number) => `[${seconds.toFixed(6).padStart(12)}]`;

export const KERNEL_RELEASE = '5.15.0-1052-aws';
export const KERNEL_BUILD = '#57-Ubuntu';

export interface OomTask {
  pid: number;
  uid: number;
  name: string;
  /** Virtual size, MiB. */
  vsz: number;
  /** Resident anonymous memory, MiB. */
  anon: number;
  /** Resident file-backed memory, MiB. */
  file: number;
  /** Pages of this task that sit in swap, in MiB. */
  swap: number;
  pgtablesKb: number;
  adj: number;
  unit: string;
}

const PAGES_PER_MIB = 256;

/**
 * oom_badness() from mm/oom_kill.c: resident pages plus swap entries plus
 * page tables, then oom_score_adj scaled to the size of the machine. -1000
 * means "never". The result is in pages.
 */
export function badness(task: OomTask, totalPages: number): number | undefined {
  if (task.adj === -1000) return undefined;
  const points = (task.anon + task.file + task.swap) * PAGES_PER_MIB + Math.floor((task.pgtablesKb * 1024) / 4096);
  return points + Math.trunc((task.adj * totalPages) / 1000);
}

/** /proc/PID/oom_score since Linux 5.9: 0..2000, where 1000 means "points of zero". */
export function oomScore(task: OomTask, totalPages: number): number {
  const points = badness(task, totalPages);
  if (points === undefined) return 0;
  return Math.max(0, 1000 + Math.trunc((points * 1000) / totalPages));
}

export const totalPagesFor = (swapMiB: number) => (MEM_TOTAL + swapMiB) * PAGES_PER_MIB;

/** The process the OOM killer picks: the highest badness, ties to the first. */
export function pickVictim(tasks: OomTask[], totalPages: number): OomTask | undefined {
  let best: { task: OomTask; points: number } | undefined;
  for (const task of tasks) {
    const points = badness(task, totalPages);
    if (points === undefined) continue;
    if (!best || points > best.points) best = { task, points };
  }
  return best?.task;
}

const kB = (mib: number) => mib * 1024;

/**
 * The parts of a global OOM report that people actually read, in 5.15's
 * format. The Mem-Info and per-zone sections are left out.
 */
export function oomReport(at: number, trigger: OomTask, tasks: OomTask[], victim: OomTask, cpu = 1): string[] {
  const lines: [number, string][] = [
    [0, `${trigger.name} invoked oom-killer: gfp_mask=0x100cca(GFP_HIGHUSER_MOVABLE), order=0, oom_score_adj=${trigger.adj}`],
    [0.000014, `CPU: ${cpu} PID: ${trigger.pid} Comm: ${trigger.name} Not tainted ${KERNEL_RELEASE} ${KERNEL_BUILD}`],
    [0.000201, 'Mem-Info:'],
    [0.000348, 'Tasks state (memory values in pages):'],
    [0.000349, '[  pid  ]   uid  tgid total_vm      rss pgtables_bytes swapents oom_score_adj name'],
  ];
  for (const task of tasks) {
    // dump_task(): "[%7d] %5d %5d %8lu %8lu %8ld %8lu         %5hd %s"
    const row = `[${String(task.pid).padStart(7)}] ${String(task.uid).padStart(5)} ${String(task.pid).padStart(5)} ${String(task.vsz * PAGES_PER_MIB).padStart(8)} ${String((task.anon + task.file) * PAGES_PER_MIB).padStart(8)} ${String(task.pgtablesKb * 1024).padStart(8)} ${String(task.swap * PAGES_PER_MIB).padStart(8)}         ${String(task.adj).padStart(5)} ${task.name}`;
    lines.push([0.00035 + lines.length * 0.000001, row]);
  }
  lines.push([0.000421, `oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=/,mems_allowed=0,global_oom,task_memcg=/system.slice/${victim.unit},task=${victim.name},pid=${victim.pid},uid=${victim.uid}`]);
  lines.push([
    0.000447,
    `Out of memory: Killed process ${victim.pid} (${victim.name}) total-vm:${kB(victim.vsz)}kB, anon-rss:${kB(victim.anon)}kB, file-rss:${kB(victim.file)}kB, shmem-rss:0kB, UID:${victim.uid} pgtables:${victim.pgtablesKb}kB oom_score_adj:${victim.adj}`,
  ]);
  return lines.map(([offset, text]) => `${stamp(at + offset)} ${text}`);
}
