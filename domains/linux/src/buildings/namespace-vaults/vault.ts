import { may, STRERROR, W, type Errno, type Node } from '../filesystem-library/fs';
import { oomReport, stamp, type OomTask } from '../kernel-keep/kernel';

/**
 * The parts of the kernel a container is made of, small enough to compute
 * with: who may see which process, which signals reach a namespace's PID 1,
 * what seccomp and capabilities answer to a privileged call, how a CPU quota
 * and a CPU weight divide a host, and what a cgroup's memory files and its
 * OOM report say. Formats are those of kernel 5.15 with cgroup v2, like the
 * rest of the island.
 */

// --- PID namespaces -----------------------------------------------------------------------------

export interface Task {
  /** PID in the initial PID namespace: what the host's ps and dmesg show. */
  hostPid: number;
  /** PID inside the container's namespace, for tasks that live in it. */
  boxPid?: number;
  stat: string;
  comm: string;
}

/**
 * A procfs mount lists the tasks of the PID namespace it was mounted from,
 * numbered as that namespace numbers them. The host prints with procps, the
 * box with BusyBox, whose PID column is two characters narrower.
 */
export function psThrough(procOf: 'host' | 'box', tasks: Task[]): string[] {
  const width = procOf === 'host' ? 7 : 5;
  const rows = tasks.flatMap((task) => {
    const pid = procOf === 'host' ? task.hostPid : task.boxPid;
    return pid === undefined ? [] : [{ pid, stat: task.stat, comm: task.comm }];
  });
  return [
    `${procOf === 'host' ? 'PID'.padStart(width) : 'PID'.padEnd(width)} STAT COMMAND`,
    ...rows.sort((a, b) => a.pid - b.pid).map((row) => `${String(row.pid).padStart(width)} ${row.stat.padEnd(4)} ${row.comm}`),
  ];
}

export type Signal = 'SIGTERM' | 'SIGKILL';
export type Delivery = 'dropped' | 'handled' | 'killed';

/**
 * sig_task_ignored() and get_signal() in kernel/signal.c, for a task whose
 * disposition is either a handler or the default action. PID 1 of a namespace
 * is SIGNAL_UNKILLABLE: a signal it has no handler for is dropped, unless it
 * is SIGKILL (or SIGSTOP) sent from an ancestor namespace.
 */
export function deliver(signal: Signal, target: { isInit: boolean; hasHandler: boolean }, from: 'inside' | 'ancestor'): Delivery {
  if (signal === 'SIGTERM' && target.hasHandler) return 'handled';
  if (!target.isInit) return 'killed';
  return signal === 'SIGKILL' && from === 'ancestor' ? 'killed' : 'dropped';
}

// --- Capabilities and seccomp -------------------------------------------------------------------

/** linux/capability.h, in bit order: CAP_CHOWN is bit 0, CAP_CHECKPOINT_RESTORE bit 40. */
const CAPS = [
  'chown', 'dac_override', 'dac_read_search', 'fowner', 'fsetid', 'kill', 'setgid', 'setuid', 'setpcap', 'linux_immutable',
  'net_bind_service', 'net_broadcast', 'net_admin', 'net_raw', 'ipc_lock', 'ipc_owner', 'sys_module', 'sys_rawio', 'sys_chroot', 'sys_ptrace',
  'sys_pacct', 'sys_admin', 'sys_boot', 'sys_nice', 'sys_resource', 'sys_time', 'sys_tty_config', 'mknod', 'lease', 'audit_write',
  'audit_control', 'setfcap', 'mac_override', 'mac_admin', 'syslog', 'wake_alarm', 'block_suspend', 'audit_read', 'perfmon', 'bpf',
  'checkpoint_restore',
] as const;
export type Cap = (typeof CAPS)[number];

export const ALL_CAPS: readonly Cap[] = CAPS;

/** What Docker leaves in a container's sets when nothing is added or dropped. */
export const DOCKER_CAPS: readonly Cap[] = [
  'chown', 'dac_override', 'fowner', 'fsetid', 'kill', 'setgid', 'setuid', 'setpcap', 'net_bind_service', 'net_raw', 'sys_chroot', 'mknod', 'audit_write', 'setfcap',
];

/** The bitmask as CapEff in /proc/PID/status prints it: 16 hex digits. */
export function capMask(caps: readonly Cap[]): string {
  let mask = 0n;
  for (const cap of caps) mask |= 1n << BigInt(CAPS.indexOf(cap));
  return mask.toString(16).padStart(16, '0');
}

export interface Sandbox {
  caps: readonly Cap[];
  /** Docker's default filter: calls it gates on a capability answer EPERM without it. */
  seccomp: boolean;
  /** The first line of /proc/PID/uid_map. */
  uidMap: { inside: number; outside: number; count: number };
}

export interface PrivilegedCall {
  command: string;
  cap: Cap;
  /** Docker's profile allows this call only when the container was given `cap`. */
  gated: boolean;
  /** Whether the resource belongs to a namespace the sandbox can own, or to the whole machine. */
  resource: 'namespace' | 'host';
}

export interface Verdict {
  ok: boolean;
  by: 'seccomp' | 'capability' | 'kernel';
  errno?: Errno;
}

const inUserns = (sandbox: Sandbox) => sandbox.uidMap.outside !== 0;

/** The order matters: a seccomp filter runs before the system call itself, so the capability check never happens. */
export function decide(call: PrivilegedCall, sandbox: Sandbox): Verdict {
  const holds = sandbox.caps.includes(call.cap);
  if (sandbox.seccomp && call.gated && !holds) return { ok: false, by: 'seccomp', errno: 'EPERM' };
  // ns_capable(): a capability counts only for resources owned by the caller's user namespace or a descendant of it.
  if (!holds || (inUserns(sandbox) && call.resource === 'host')) return { ok: false, by: 'capability', errno: 'EPERM' };
  return { ok: true, by: 'kernel' };
}

/** The uid the rest of the machine sees for a uid inside, or undefined when it is not mapped. */
export function outsideUid(sandbox: Sandbox, uid: number): number | undefined {
  const { inside, outside, count } = sandbox.uidMap;
  return uid >= inside && uid < inside + count ? outside + uid - inside : undefined;
}

/** Whether uid 0 inside may write a host file it can reach. CAP_DAC_OVERRIDE counts only if the file's owner is mapped. */
export function hostWrite(sandbox: Sandbox, file: Node, ownerUid: number): Verdict {
  const uid = outsideUid(sandbox, 0) ?? 65534;
  const { outside, count } = sandbox.uidMap;
  const ownerMapped = ownerUid >= outside && ownerUid < outside + count;
  if (ownerMapped && sandbox.caps.includes('dac_override')) return { ok: true, by: 'kernel' };
  const user = { name: uid === ownerUid ? file.owner : `uid${uid}`, groups: [`gid${uid}`] };
  return may(file, user, W) ? { ok: true, by: 'kernel' } : { ok: false, by: 'kernel', errno: 'EACCES' };
}

export const verdictText = (verdict: Verdict) => (verdict.ok ? 'ok' : `${verdict.errno ?? ''}${verdict.errno ? ` (${STRERROR[verdict.errno]})` : ''}`);

/** One line of /proc/PID/uid_map: "%10u %10u %10u". */
export const uidMapLine = ({ uidMap }: Sandbox) => [uidMap.inside, uidMap.outside, uidMap.count].map((value) => String(value).padStart(10)).join(' ');

// --- CPU: quota and weight ----------------------------------------------------------------------

export const PERIOD_MS = 100;

export interface CpuControl {
  /** cpu.max's first number, in ms of CPU time per period; undefined is "max". */
  quotaMs?: number;
  /** cpu.weight, 1 to 10000, default 100. */
  weight: number;
}

export const cpuMaxFile = (control: CpuControl) => `${control.quotaMs === undefined ? 'max' : control.quotaMs * 1000} ${PERIOD_MS * 1000}`;

export interface PeriodPlan {
  /** CPUs the group runs on while it is allowed to run. */
  running: number;
  /** When in the period the quota is gone, or undefined if it lasts. */
  frozenAt?: number;
  /** CPU time the group gets in the period, ms. */
  usedMs: number;
}

/**
 * One 100 ms period on a host where another group with weight 100 wants every
 * CPU. Weights split the CPUs first, and a share the group does not want goes
 * to the neighbour. A quota then stops the group once it has used it, however
 * idle the host is.
 */
export function planPeriod(control: CpuControl, demandCpus: number, hostCpus: number, neighbourWeight = 100): PeriodPlan {
  const share = (hostCpus * control.weight) / (control.weight + neighbourWeight);
  const running = Math.min(demandCpus, share);
  const wanted = running * PERIOD_MS;
  if (control.quotaMs === undefined || wanted <= control.quotaMs) return { running, usedMs: wanted };
  return { running, frozenAt: control.quotaMs / running, usedMs: control.quotaMs };
}

// --- Memory -------------------------------------------------------------------------------------

const MIB = 1024 * 1024;
const PAGES_PER_MIB = 256;

/** The kernel charges memory in batches of 32 pages: 128 KiB. */
export const CHARGE_BATCH_MIB = 32 / PAGES_PER_MIB;

/**
 * How long calculate_high_delay() in mm/memcontrol.c puts a task to sleep
 * after one batch, when the cgroup is above memory.high and reclaim finds
 * nothing: the square of the relative overage, at most 2 s. Sleeps of 10 ms
 * or less are skipped.
 */
export function highDelayMs(usageMiB: number, highMiB: number): number {
  if (usageMiB <= highMiB) return 0;
  const overage = Math.floor(((usageMiB - highMiB) * 2 ** 20) / highMiB);
  const delay = Math.min(2000, Math.floor((overage * overage * 1000) / 2 ** 34));
  return delay <= 10 ? 0 : delay;
}

export interface MemoryEvents {
  high: number;
  max: number;
  oomKill: number;
}

/** memory.events in 5.15; later kernels append oom_group_kill and more. `oom` counts the times the limit left no way out. */
export const memoryEvents = (events: MemoryEvents) => ['low 0', `high ${events.high}`, `max ${events.max}`, `oom ${events.oomKill}`, `oom_kill ${events.oomKill}`];

/** `grep -E '^(anon|file|shmem) ' memory.stat`, in bytes. tmpfs pages are counted in both file and shmem. */
export function memoryStat(stat: { anon: number; cache: number; shmem: number }): string[] {
  return [`anon ${stat.anon * MIB}`, `file ${(stat.cache + stat.shmem) * MIB}`, `shmem ${stat.shmem * MIB}`];
}

export const bytesOf = (mib: number) => String(mib * MIB);

const kB = (mib: number) => mib * 1024;

export interface MemcgOom {
  /** The systemd scope of the container, which is also its cgroup. */
  scope: string;
  limitMiB: number;
  /** How often a charge hit memory.max. */
  failcnt: number;
}

/** The two lines of a cgroup OOM kill that grep finds, without a timestamp. */
export function memcgKillLines(victim: OomTask, scope: string): [string, string] {
  return [
    `oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=${scope},mems_allowed=0,oom_memcg=/system.slice/${scope},task_memcg=/system.slice/${scope},task=${victim.name},pid=${victim.pid},uid=${victim.uid}`,
    `Memory cgroup out of memory: Killed process ${victim.pid} (${victim.name}) total-vm:${kB(victim.vsz)}kB, anon-rss:${kB(victim.anon)}kB, file-rss:${kB(victim.file)}kB, shmem-rss:0kB, UID:${victim.uid} pgtables:${victim.pgtablesKb}kB oom_score_adj:${victim.adj}`,
  ];
}

/**
 * A cgroup OOM report. It differs from the global one in three places: the
 * cgroup's usage and limit instead of Mem-Info, CONSTRAINT_MEMCG with an
 * oom_memcg, and the "Memory cgroup" prefix. The task table has the same
 * format but lists only the cgroup's tasks, so it comes from oomReport().
 * The "Memory cgroup stats" section is left out.
 */
export function memcgReport(at: number, trigger: OomTask, tasks: OomTask[], victim: OomTask, oom: MemcgOom): string[] {
  const [invoked, cpu, , ...rest] = oomReport(at, trigger, tasks, victim, 3);
  const table = rest.slice(0, -2);
  const [summary, killed] = memcgKillLines(victim, oom.scope);
  return [
    (invoked ?? '').replace('0x100cca(GFP_HIGHUSER_MOVABLE)', '0xcc0(GFP_KERNEL)'),
    cpu ?? '',
    `${stamp(at + 0.000201)} memory: usage ${kB(oom.limitMiB)}kB, limit ${kB(oom.limitMiB)}kB, failcnt ${oom.failcnt}`,
    `${stamp(at + 0.000202)} swap: usage 0kB, limit 0kB, failcnt 0`,
    ...table,
    `${stamp(at + 0.000421)} ${summary}`,
    `${stamp(at + 0.000447)} ${killed}`,
  ];
}

/** In a cgroup OOM, oom_badness() scales oom_score_adj to memory.max rather than to the host's RAM. */
export const pagesOf = (mib: number) => mib * PAGES_PER_MIB;
