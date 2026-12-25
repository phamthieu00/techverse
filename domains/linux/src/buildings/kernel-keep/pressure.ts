import { same } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';
import { terminal } from './kernel';

/**
 * Where do the workers of a service wait? A steady-state model built on
 * bottleneck analysis and Little's law: the scarcest resource sets the
 * throughput, and whoever is not being served queues in front of it.
 * Page cache accesses are taken as uniform, so the share of misses is the
 * share of the working set that does not fit.
 */

export interface Volume {
  name: string;
  /** Operations per second before requests have to queue. */
  maxIops: number;
  /** Time for one read when nothing else is going on. */
  serviceMs: number;
}

export interface Host {
  cpus: number;
  volume: Volume;
}

export interface Service {
  workers: number;
  /** CPU time per request. */
  cpuMs: number;
  /** Time per request spent waiting for another service: state S, not counted in the load. */
  waitMs: number;
  /** Pages of 16 KiB a request reads from the data files, cached or not. */
  readsPerRequest: number;
  /** Synchronous writes per request. */
  writesPerRequest: number;
  workingSetMiB: number;
  /** Anonymous memory: a base plus a share per worker. */
  baseMiB: number;
  perWorkerMiB: number;
  /** memory.max of the service. */
  limitMiB: number;
  /** cpu.max in CPUs; undefined means no quota. */
  quotaCpus?: number;
}

export type Bottleneck = 'none' | 'workers' | 'cpu' | 'quota' | 'disk';

export interface Pressure {
  some: number;
  full: number;
}

export interface Steady {
  oom: boolean;
  bottleneck: Bottleneck;
  /** Requests completed per second. */
  rps: number;
  /** Time in a worker, queueing for resources included. */
  responseMs: number;
  busyWorkers: number;
  anonMiB: number;
  cacheMiB: number;
  missShare: number;
  readIops: number;
  iops: number;
  /** Mean number of tasks on a CPU, waiting for one, held back by the quota, and waiting for the disk. */
  running: number;
  runQueue: number;
  throttled: number;
  inDisk: number;
  /** What the load average settles at: throttled tasks leave the run queue and are not counted. */
  load: number;
  cpuPressure: Pressure;
  ioPressure: Pressure;
  memoryPressure: Pressure;
}

const MIN_CACHE = 16;

/** The formula in kernel/sched/psi.c: threads = min(non-idle tasks, CPUs). */
export function pressure(delayed: number, productive: number, nonIdle: number, cpus: number): Pressure {
  const threads = Math.min(nonIdle, cpus);
  if (threads <= 0 || delayed <= 0) return { some: 0, full: 0 };
  return { some: 100 * Math.min(delayed / threads, 1), full: (100 * (threads - Math.min(productive, threads))) / threads };
}

export function solve(host: Host, service: Service, offeredRps: number): Steady {
  const anonMiB = service.baseMiB + service.workers * service.perWorkerMiB;
  const cacheMiB = Math.min(service.workingSetMiB, Math.max(0, service.limitMiB - anonMiB));
  const none: Pressure = { some: 0, full: 0 };
  if (cacheMiB < MIN_CACHE) {
    return { oom: true, bottleneck: 'none', rps: 0, responseMs: 0, busyWorkers: 0, anonMiB, cacheMiB: 0, missShare: 1, readIops: 0, iops: 0, running: 0, runQueue: 0, throttled: 0, inDisk: 0, load: 0, cpuPressure: none, ioPressure: none, memoryPressure: none };
  }
  const missShare = 1 - cacheMiB / service.workingSetMiB;
  const reads = service.readsPerRequest * missShare;
  const perRequest = reads + service.writesPerRequest;
  const cpuLimit = Math.min(host.cpus, service.quotaCpus ?? host.cpus);
  const unloadedMs = service.cpuMs + service.waitMs + perRequest * host.volume.serviceMs;

  const bounds: [Bottleneck, number][] = [
    ['none', offeredRps],
    ['workers', (service.workers * 1000) / unloadedMs],
    [cpuLimit < host.cpus ? 'quota' : 'cpu', (cpuLimit * 1000) / service.cpuMs],
    ['disk', perRequest > 0 ? host.volume.maxIops / perRequest : Infinity],
  ];
  const [bottleneck, rps] = bounds.reduce((lowest, bound) => (bound[1] < lowest[1] ? bound : lowest));

  // Demand not met: every worker is busy, and the surplus queues at the bottleneck.
  const busyWorkers = bottleneck === 'none' ? (rps * unloadedMs) / 1000 : service.workers;
  const queued = Math.max(0, busyWorkers - (rps * unloadedMs) / 1000);
  const running = (rps * service.cpuMs) / 1000;
  const runQueue = bottleneck === 'cpu' ? queued : 0;
  const throttled = bottleneck === 'quota' ? queued : 0;
  const inDisk = (rps * perRequest * host.volume.serviceMs) / 1000 + (bottleneck === 'disk' ? queued : 0);
  const refaulting = perRequest > 0 ? (inDisk * reads) / perRequest : 0;
  const nonIdle = running + runQueue + throttled + inDisk;
  const io = pressure(inDisk, running, nonIdle, host.cpus);
  const memory = pressure(refaulting, running, nonIdle, host.cpus);
  return {
    oom: false,
    bottleneck,
    rps,
    responseMs: (busyWorkers * 1000) / rps,
    busyWorkers,
    anonMiB,
    cacheMiB,
    missShare,
    readIops: rps * reads,
    iops: rps * perRequest,
    running,
    runQueue,
    throttled,
    inDisk,
    load: running + runQueue + inDisk,
    cpuPressure: { some: pressure(runQueue + throttled, running, nonIdle, host.cpus).some, full: 0 },
    ioPressure: io,
    memoryPressure: refaulting > 0 ? memory : none,
  };
}

// --- One device, a number of synchronous readers -----------------------------------------------------

export interface DeviceLoad {
  iops: number;
  awaitMs: number;
  /** Mean requests in flight, which iostat calls aqu-sz. */
  inFlight: number;
  /** Share of time with at least one request in flight. The readers never pause, so it is always 100. */
  util: number;
}

export function readers(volume: Volume, jobs: number): DeviceLoad {
  const iops = Math.min((jobs * 1000) / volume.serviceMs, volume.maxIops);
  return { iops, awaitMs: (jobs * 1000) / iops, inFlight: jobs, util: 100 };
}

// --- One request that needs CPU time, on a host where it has to wait for it ---------------------------------

export interface CpuCase {
  cpus: number;
  /** Threads that always want to run. */
  threads: number;
  /** Share of time the hypervisor runs somebody else, 0..1. */
  steal: number;
  quotaCpus?: number;
}

export interface CpuWait {
  /** Wall time for a request that needs `needMs` of CPU time. */
  wallMs: number;
  usr: number;
  idle: number;
  stealPct: number;
  /** PSI of the host and of the cgroup. */
  hostSome: number;
  groupSome: number;
  /** Share of 100 ms periods in which the group ran out of quota. */
  throttledPeriods: number;
}

export function cpuWait(setup: CpuCase, needMs: number): CpuWait {
  const wanted = Math.min(setup.threads, setup.cpus);
  const allowed = Math.min(wanted, setup.quotaCpus ?? wanted);
  const received = allowed * (1 - setup.steal);
  const limited = allowed < wanted;
  const waiting = setup.threads - allowed;
  const some = pressure(waiting, allowed, setup.threads, setup.cpus).some;
  return {
    wallMs: (needMs * setup.threads) / received,
    usr: (100 * received) / setup.cpus,
    idle: 100 * (1 - allowed / setup.cpus),
    stealPct: (100 * allowed * setup.steal) / setup.cpus,
    hostSome: limited ? 0 : some,
    groupSome: some,
    throttledPeriods: limited ? 100 : 0,
  };
}

// --- The tools ---------------------------------------------------------------------------------------------

const num = (value: number, width: number, digits: number) => value.toFixed(digits).padStart(width);

export const pressureLines = (name: string, value: Pressure): string[] => {
  const line = (kind: string, share: number) => `${name} ${kind} avg10=${share.toFixed(2)} avg60=${share.toFixed(2)}`;
  return [line('some', value.some), line('full', value.full)];
};

/** `iostat -dxs`: the short form of the extended report, sysstat 12. */
export function iostatLines(volume: Volume, iops: number, awaitMs: number, kibPerOp: number): string[] {
  const inFlight = (iops * awaitMs) / 1000;
  const util = Math.min(100, 100 * inFlight);
  return [
    'Device             tps      kB/s    rqm/s   await  areq-sz  aqu-sz  %util',
    `${volume.name.padEnd(13)}${num(iops, 9, 2)}${num(iops * kibPerOp, 10, 2)}${num(0, 9, 2)}${num(awaitMs, 8, 2)}${num(kibPerOp, 9, 2)}${num(inFlight, 8, 2)}${num(util, 7, 2)}`,
  ];
}

export interface CpuShares {
  usr: number;
  iowait: number;
  steal: number;
  idle: number;
}

/** `mpstat 5 1`, reduced to the four columns that matter here. */
export const mpstatLines = (shares: CpuShares): string[] => [
  'CPU    %usr %iowait  %steal   %idle',
  `all ${num(shares.usr, 7, 2)} ${num(shares.iowait, 7, 2)} ${num(shares.steal, 7, 2)} ${num(shares.idle, 7, 2)}`,
];

/** Idle time counts as iowait while a task that last ran on that CPU has I/O outstanding. */
export function hostCpu(host: Host, state: Steady): CpuShares {
  const usr = (100 * state.running) / host.cpus;
  const rest = 100 - usr;
  const iowait = rest * (1 - Math.exp(-state.inDisk / host.cpus));
  return { usr, iowait, steal: 0, idle: rest - iowait };
}

/** Three tools at a glance, as a state panel. */
export function overview(id: string, nodeId: string, host: Host, state: Steady): StatePanel {
  const cpu = hostCpu(host, state);
  return terminal(id, nodeId, 'mpstat; iostat -dxs; cat pressure', [
    ...mpstatLines(cpu),
    '',
    ...iostatLines(host.volume, state.iops, state.iops > 0 ? (state.inDisk * 1000) / state.iops : 0, 16),
    '',
    ...pressureLines('cpu   ', state.cpuPressure).slice(0, 1),
    ...pressureLines('memory', state.memoryPressure).slice(0, 1),
    ...pressureLines('io    ', state.ioPressure).slice(0, 1),
  ], same('USE'));
}
