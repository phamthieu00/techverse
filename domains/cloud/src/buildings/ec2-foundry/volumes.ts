import { L, type LocalizedText } from '@techverse/i18n';
import type { TraceNode } from '@techverse/lab-engine';
import { link, node, observatoryStage, type ObservatoryStage } from '../cost-observatory/observatory';
import { INSTANCES, PRICE } from '../cost-observatory/prices';

/**
 * How fast an EBS volume really is: the lowest of what the workload asks for,
 * what the volume was provisioned with, and what the instance can move.
 *
 *   - gp3 and io2 count an I/O of up to 256 KiB as one operation, st1 up to 1 MiB;
 *   - an EBS-optimized instance of these sizes can hold its maximum for 30
 *     minutes once a day and has only its baseline after that;
 *   - a volume created from a snapshot loads each block from S3 the first time
 *     it is read, unless initialization is paid for.
 *
 * Limits and eu-west-1 prices are the published ones at the time of writing.
 * Workloads, latencies and the 730-hour month are chosen for the exercises.
 */

export type VolumeType = 'gp3' | 'io2' | 'st1';

export interface Volume {
  type: VolumeType;
  sizeGiB: number;
  /** Provisioned IOPS. st1 has none: its rate is throughput only. */
  iops: number;
  /** Provisioned MiB/s, gp3 only. */
  mibps: number;
}

export const GP3 = { includedIops: 3000, includedMibps: 125, maxIops: 80_000, maxMibps: 2000, iopsPerGiB: 500, mibpsPerIops: 0.25 } as const;
export const IO2 = { maxIops: 256_000, maxMibps: 4000, iopsPerGiB: 1000, mibpsPerIops: 0.256 } as const;
export const ST1 = { baselinePerTiB: 40, maxMibps: 500, minGiB: 125 } as const;

export const PRICES = { gp3GiB: PRICE.gp3GBMonth, gp3Iops: 0.0055, gp3Mibps: 0.044, io2GiB: 0.138, io2Iops: 0.072, st1GiB: 0.05, fastRestoreHour: 0.825 } as const;
export const HOURS_PER_MONTH = 730;

export type InstanceName = 'm7g.large' | 'm7g.xlarge' | 'm7g.2xlarge' | 'm7g.4xlarge';

export interface EbsLimits {
  baselineMbps: number;
  baselineIops: number;
  maxMbps: number;
  maxIops: number;
}

export const EBS_LIMITS: Record<InstanceName, EbsLimits> = {
  'm7g.large': { baselineMbps: 630, baselineIops: 3600, maxMbps: 10_000, maxIops: 40_000 },
  'm7g.xlarge': { baselineMbps: 1250, baselineIops: 6000, maxMbps: 10_000, maxIops: 40_000 },
  'm7g.2xlarge': { baselineMbps: 2500, baselineIops: 12_000, maxMbps: 10_000, maxIops: 40_000 },
  'm7g.4xlarge': { baselineMbps: 5000, baselineIops: 20_000, maxMbps: 10_000, maxIops: 40_000 },
};

/** The documented time an instance of these sizes can hold its maximum, at least once in 24 hours. */
export const BURST_MINUTES = 30;

/** Megabits per second, as instances are specified, in the MiB/s volumes are specified in. */
export const toMibps = (mbps: number) => (mbps * 1_000_000) / 8 / 1_048_576;

/** Why the ModifyVolume or CreateVolume call would be refused, or nothing. */
export function volumeError(volume: Volume): LocalizedText | undefined {
  const { type, sizeGiB, iops, mibps } = volume;
  if (type === 'gp3') {
    if (iops > GP3.iopsPerGiB * sizeGiB) return L('gp3 allows at most 500 IOPS per GiB', 'gp3 cho tối đa 500 IOPS trên mỗi GiB');
    if (mibps > iops * GP3.mibpsPerIops) return L('gp3 allows at most 0.25 MiB/s per provisioned IOPS', 'gp3 cho tối đa 0,25 MiB/s trên mỗi IOPS được cấp');
  }
  if (type === 'io2' && iops > IO2.iopsPerGiB * sizeGiB) return L('io2 allows at most 1,000 IOPS per GiB', 'io2 cho tối đa 1.000 IOPS trên mỗi GiB');
  return undefined;
}

export interface Rate {
  iops: number;
  mibps: number;
}

/** What the volume alone sustains. */
export function volumeRate({ type, sizeGiB, iops, mibps }: Volume): Rate {
  if (type === 'gp3') return { iops, mibps };
  if (type === 'io2') return { iops, mibps: Math.min(IO2.maxMibps, iops * IO2.mibpsPerIops) };
  const base = Math.min(ST1.maxMibps, (sizeGiB / 1024) * ST1.baselinePerTiB);
  return { iops: base, mibps: base };
}

export interface Load {
  /** Operations a second the application would like to make. */
  iops: number;
  ioKiB: number;
}

export type Limit = 'nothing' | 'volume-iops' | 'volume-throughput' | 'instance-iops' | 'instance-throughput';

export interface Delivered extends Rate {
  limit: Limit;
}

/** The rate a load gets: the lowest of five numbers, and the name of the lowest. */
export function deliver(volume: Volume, instance: InstanceName, load: Load, bursting: boolean): Delivered {
  const own = volumeRate(volume);
  const ebs = EBS_LIMITS[instance];
  const unit = volume.type === 'st1' ? 1024 : 256;
  // A large request counts as several operations; a small one counts as one.
  const operations = Math.max(1, load.ioKiB / unit);
  const mib = load.ioKiB / 1024;
  const caps: [Limit, number][] = [
    ['nothing', load.iops],
    ['volume-iops', own.iops / operations],
    ['volume-throughput', own.mibps / mib],
    ['instance-iops', (bursting ? ebs.maxIops : ebs.baselineIops) / operations],
    ['instance-throughput', toMibps(bursting ? ebs.maxMbps : ebs.baselineMbps) / mib],
  ];
  const [limit, iops] = caps.reduce((low, cap) => (cap[1] < low[1] ? cap : low));
  return { iops, mibps: iops * mib, limit };
}

/** Above the baseline the instance spends its burst; at or below it, it does not. */
export function needsBurst(volume: Volume, instance: InstanceName, load: Load): boolean {
  return deliver(volume, instance, load, true).iops > deliver(volume, instance, load, false).iops + 1e-9;
}

/** Minutes to read `gib` at the best rate: burst first, baseline afterwards. */
export function minutesToRead(volume: Volume, instance: InstanceName, gib: number, ioKiB: number): number {
  const load: Load = { iops: Number.POSITIVE_INFINITY, ioKiB };
  const perMinute = (bursting: boolean) => (deliver(volume, instance, load, bursting).mibps * 60) / 1024;
  const fast = perMinute(true) * BURST_MINUTES;
  return gib <= fast ? gib / perMinute(true) : BURST_MINUTES + (gib - fast) / perMinute(false);
}

/** Average latency of a closed queue, by Little's law, never below the latency assumed for an idle volume. */
export const IDLE_LATENCY_MS = 1;
export const latencyMs = (outstanding: number, iops: number) => Math.max(IDLE_LATENCY_MS, (outstanding / iops) * 1000);

export function volumeCost({ type, sizeGiB, iops, mibps }: Volume): number {
  if (type === 'gp3') return sizeGiB * PRICES.gp3GiB + Math.max(0, iops - GP3.includedIops) * PRICES.gp3Iops + Math.max(0, mibps - GP3.includedMibps) * PRICES.gp3Mibps;
  // One price tier is enough: the exercises stay below 32,000 IOPS.
  if (type === 'io2') return sizeGiB * PRICES.io2GiB + iops * PRICES.io2Iops;
  return sizeGiB * PRICES.st1GiB;
}

export const instanceCost = (name: InstanceName) => INSTANCES[name === 'm7g.4xlarge' ? 'm7g.2xlarge' : name].onDemand * (name === 'm7g.4xlarge' ? 2 : 1) * HOURS_PER_MONTH;

// --- Snapshots --------------------------------------------------------------------------------

export type Recovery = 'lazy' | 'rate-100' | 'rate-300' | 'fast-restore';

/** Minutes until every block of a restored volume is local; undefined when nobody loads the rest. */
export function readyAfter(recovery: Recovery, dataGiB: number): number | undefined {
  if (recovery === 'lazy') return undefined;
  if (recovery === 'fast-restore') return 0;
  return (dataGiB * 1024) / (recovery === 'rate-100' ? 100 : 300) / 60;
}

/** Fast snapshot restore is billed for every hour it is enabled, per snapshot and Availability Zone. */
export const recoveryCost = (recovery: Recovery) => (recovery === 'fast-restore' ? PRICES.fastRestoreHour * HOURS_PER_MONTH : 0);

// --- Words and stage ----------------------------------------------------------------------------

export const LIMIT_NAME: Record<Limit, LocalizedText> = {
  nothing: L('nothing: the load gets all it asks for', 'không gì cả: tải được đủ thứ nó xin'),
  'volume-iops': L('the IOPS of the volume', 'IOPS của volume'),
  'volume-throughput': L('the throughput of the volume', 'throughput của volume'),
  'instance-iops': L('the EBS IOPS of the instance', 'IOPS tới EBS của instance'),
  'instance-throughput': L('the EBS throughput of the instance', 'throughput tới EBS của instance'),
};

export const whole = (value: number) => Math.round(value).toLocaleString('en-US');

const plain = (text: string) => L(text, text.replaceAll(',', '.'));
export const count = (value: number) => plain(whole(value));

export function describeVolume({ type, sizeGiB, iops, mibps }: Volume): string {
  return type === 'gp3' ? `gp3 · ${whole(sizeGiB)} GiB · ${whole(iops)} IOPS · ${whole(mibps)} MiB/s` : type === 'io2' ? `io2 · ${whole(sizeGiB)} GiB · ${whole(iops)} IOPS` : `st1 · ${whole(sizeGiB)} GiB`;
}

/** Application, instance, volume and the snapshot behind it. */
export function volumeStage(id: string, title: LocalizedText, instance: InstanceName, volume: Volume, more: TraceNode[] = []): ObservatoryStage {
  return observatoryStage({
    id,
    title,
    nodes: [
      node('app', 'process', L('orders-db', 'orders-db'), 'PostgreSQL', 0, 160),
      node('instance', 'server', L(instance, instance), L('EBS-optimized', 'EBS-optimized'), 320, 160),
      node('volume', 'storage', L('EBS volume', 'EBS volume'), describeVolume(volume), 660, 160),
      node('snapshot', 'storage', L('Snapshots', 'Snapshot'), 'S3', 980, 160),
      ...more,
    ],
    links: [link('app', 'instance', L('reads and writes', 'đọc và ghi')), link('instance', 'volume', 'EBS'), link('snapshot', 'volume', L('blocks', 'block'))],
  });
}
