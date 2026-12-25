/**
 * An array of equal disks in which one disk dies, and a second one soon after.
 * What is left depends on the level, on how long the rebuild takes, and on
 * sectors that had become unreadable long before without anybody reading them.
 */

export type Level = 0 | 1 | 5 | 6 | 10;

export interface ArrayPlan {
  level: Level;
  /** Active disks, without the spare. */
  disks: number;
  terabytes: number;
  spare: boolean;
  /** A monthly check reads every sector and repairs what it cannot read. */
  scrub: boolean;
}

/** Random writes per second that one 7200 rpm disk manages in this scenario. */
const DISK_WRITES = 150;
/** MB/s of a rebuild while the array also serves its users. */
const COPY_RATE = 180;
const PARITY_RATE = 60;
/** Hours until somebody has brought and inserted a new disk. */
export const REPLACEMENT_HOURS = 48;
/** The second disk of the same batch dies this many hours after the first. */
export const SECOND_FAILURE_HOURS = 15;

/** Terabytes the file system gets. */
export function usable({ level, disks, terabytes }: ArrayPlan): number {
  const share: Record<Level, number> = { 0: disks, 1: 1, 5: disks - 1, 6: disks - 2, 10: disks / 2 };
  return share[level] * terabytes;
}

/** Small random writes per second: how many disk operations does one write cost? */
export function writeRate({ level, disks }: ArrayPlan): number {
  const cost: Record<Level, number> = { 0: 1, 1: disks, 5: 4, 6: 6, 10: 2 };
  return Math.floor((disks * DISK_WRITES) / cost[level]);
}

const hasParity = (level: Level) => level === 5 || level === 6;

/** A mirror copies one disk. Parity has to read all the others and calculate. */
export const rebuildHours = ({ level, terabytes }: ArrayPlan): number => (terabytes * 1_000_000) / (hasParity(level) ? PARITY_RATE : COPY_RATE) / 3600;

/** Terabytes that have to be read without an error to rebuild one disk. */
export const rebuildReads = ({ level, disks, terabytes }: ArrayPlan): number => (level === 5 ? disks - 1 : level === 6 ? disks - 2 : 1) * terabytes;

/** Copies or parities that may still be lost after the first failure, in the worst case. */
const marginAfterOne = ({ level, disks }: ArrayPlan): number => ({ 0: -1, 1: disks - 2, 5: 0, 6: 1, 10: 0 })[level];

export interface Weekend {
  /** Hours after the first failure at which the rebuild is complete. */
  rebuiltAt: number;
  /** The second disk died before that. */
  overlapped: boolean;
  /** Sectors for which no copy and no parity was left. */
  sectorsLost: boolean;
  arrayLost: boolean;
}

export function weekend(plan: ArrayPlan): Weekend {
  const rebuiltAt = (plan.spare ? 0 : REPLACEMENT_HOURS) + rebuildHours(plan);
  const margin = marginAfterOne(plan);
  const overlapped = rebuiltAt > SECOND_FAILURE_HOURS;
  const arrayLost = margin < (overlapped ? 1 : 0);
  const marginAtSector = margin - (overlapped ? 1 : 0);
  return { rebuiltAt, overlapped, arrayLost, sectorsLost: !arrayLost && !plan.scrub && marginAtSector < 1 };
}

const diskName = (index: number) => `sd${String.fromCharCode(98 + index)}`;

/** /proc/mdstat with one disk failed; `percent` shows a running recovery. */
export function mdstat(plan: ArrayPlan, options: { failed?: number; percent?: number } = {}): string[] {
  const { level, disks, terabytes, spare } = plan;
  const { failed, percent } = options;
  const names = Array.from({ length: disks }, (_, index) => `${diskName(index)}[${index}]${index === failed ? '(F)' : ''}`);
  if (spare) names.push(`${diskName(disks)}[${disks}]${failed !== undefined && percent !== undefined ? '' : '(S)'}`);
  const perDisk = Math.floor((terabytes * 1e12) / 1024 / 512) * 512;
  const layout: Record<Level, string> = { 0: '512k chunks', 1: '', 5: 'level 5, 512k chunk, algorithm 2', 6: 'level 6, 512k chunk, algorithm 2', 10: '512K chunks 2 near-copies' };
  const up = Array.from({ length: disks }, (_, index) => (index === failed ? '_' : 'U')).join('');
  const health = level === 0 ? '' : `[${disks}/${failed === undefined ? disks : disks - 1}] [${up}]`;
  const lines = [`md0 : active raid${level} ${names.reverse().join(' ')}`, `      ${[`${Math.round((perDisk * usable(plan)) / terabytes)} blocks super 1.2`, layout[level], health].filter(Boolean).join(' ')}`];
  if (percent !== undefined) {
    const done = Math.floor(percent / 5);
    const minutes = (rebuildHours(plan) * 60 * (100 - percent)) / 100;
    lines.push(`      [${'='.repeat(done)}>${'.'.repeat(20 - done)}]  recovery = ${percent.toFixed(1).padStart(4)}% (${Math.floor((perDisk * percent) / 100)}/${perDisk}) finish=${minutes.toFixed(1)}min speed=${Math.round(((hasParity(level) ? PARITY_RATE : COPY_RATE) * 1e6) / 1024)}K/sec`);
  }
  return lines;
}
