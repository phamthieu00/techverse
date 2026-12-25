/**
 * The layers between a disk and a file: partition, physical volume, volume
 * group, logical volume, file system. Each knows only its own size and has
 * to be told when the one below has grown.
 */

/** Sectors of 512 bytes per GiB, and per LVM extent of 4 MiB. */
const SECTORS_PER_GIB = 2_097_152;
const EXTENT_SECTORS = 8192;
/** The space LVM keeps at the start of a physical volume: 1 MiB. */
const PV_HEADER = 2048;
/** The first sector of /dev/vda3, behind a boot partition of 1 GiB. */
const START = 2_099_200;
const ROOT_EXTENTS = 7680;
export const USED_GIB = 68.9;

export interface Stack {
  /** In GiB: what the hypervisor or the RAID offers. */
  disk: number;
  /** In sectors. */
  partition: number;
  /** In extents. */
  physical: number;
  logical: number;
  /** In extents too, so that it can be compared with the logical volume. */
  fileSystem: number;
}

/** As large as the disk allows. The end is rounded down to a full MiB, which leaves room for the copy of the GPT. */
const largestPartition = (disk: number) => disk * SECTORS_PER_GIB - 2048 - START;
const extentsIn = (sectors: number) => Math.floor((sectors - PV_HEADER) / EXTENT_SECTORS);

export function freshStack(disk: number): Stack {
  const partition = largestPartition(disk);
  const physical = extentsIn(partition);
  return { disk, partition, physical, logical: physical - ROOT_EXTENTS, fileSystem: physical - ROOT_EXTENTS };
}

/** The volume was enlarged in the console of the provider, and nothing else happened. */
export const enlarged = (stack: Stack, disk: number): Stack => ({ ...stack, disk });

export const freeExtents = (stack: Stack): number => stack.physical - ROOT_EXTENTS - stack.logical;

export interface Step {
  command: string;
  stack: Stack;
  output: string[];
  ok: boolean;
}

/** LVM prints two decimals and a `<` when it has rounded up. */
export function lvmSize(extents: number): string {
  if (extents === 0) return '0';
  const gib = extents / 256;
  const rounded = Number(gib.toFixed(2));
  return `${rounded > gib ? '<' : ''}${rounded.toFixed(2)}g`;
}

export function growpart(stack: Stack): Step {
  const command = 'growpart /dev/vda 3';
  const size = largestPartition(stack.disk);
  if (size <= stack.partition) return { command, stack, ok: false, output: [`NOCHANGE: partition 3 is size ${stack.partition}. it cannot be grown`] };
  return { command, ok: true, stack: { ...stack, partition: size }, output: [`CHANGED: partition=3 start=${START} old: size=${stack.partition} end=${START + stack.partition - 1} new: size=${size} end=${START + size - 1}`] };
}

export function pvresize(stack: Stack): Step {
  const physical = extentsIn(stack.partition);
  return { command: 'pvresize /dev/vda3', stack: { ...stack, physical }, ok: physical > stack.physical, output: ['  Physical volume "/dev/vda3" changed', '  1 physical volume(s) resized or updated / 0 physical volume(s) not resized'] };
}

export function growFileSystem(stack: Stack): Step {
  const blocks = (extents: number) => extents * 1024;
  const changed = stack.logical > stack.fileSystem;
  return { command: 'xfs_growfs /srv/data', stack: { ...stack, fileSystem: stack.logical }, ok: changed, output: changed ? [`data blocks changed from ${blocks(stack.fileSystem)} to ${blocks(stack.logical)}`] : ['data size unchanged, skipping'] };
}

export function lvextend(stack: Stack, resizeFs: boolean): Step {
  const command = `lvextend ${resizeFs ? '-r ' : ''}-l +100%FREE /dev/vg0/data`;
  const free = freeExtents(stack);
  if (free <= 0) return { command, stack, ok: false, output: [`  New size (${stack.logical} extents) matches existing size (${stack.logical} extents).`] };
  const logical = stack.logical + free;
  const grown = { ...stack, logical };
  const output = [`  Size of logical volume vg0/data changed from ${lvmSize(stack.logical)} (${stack.logical} extents) to ${lvmSize(logical)} (${logical} extents).`];
  return { command, ok: true, stack: resizeFs ? growFileSystem(grown).stack : grown, output };
}

const human = (gib: number) => (gib >= 1 ? `${Math.ceil(gib - 0.005)}G` : `${Math.max(20, Math.ceil(gib * 1024))}M`);
const block = (name: string, size: string, type: string, mount = '') => `${name.padEnd(17)} ${size.padStart(5)} ${type.padEnd(4)} ${mount}`.trimEnd();

export const lsblk = (stack: Stack): string[] => [
  `${'NAME'.padEnd(17)} ${'SIZE'.padStart(5)} TYPE MOUNTPOINTS`,
  block('vda', `${stack.disk}G`, 'disk'),
  block('├─vda1', '1M', 'part'),
  block('├─vda2', '1G', 'part', '/boot'),
  block('└─vda3', human(stack.partition / SECTORS_PER_GIB), 'part'),
  block('  ├─vg0-root', '30G', 'lvm', '/'),
  block('  └─vg0-data', human(stack.logical / 256), 'lvm', '/srv/data'),
];

export const lvmReport = (stack: Stack): string[] => [
  '  PV         PSize    PFree',
  `  /dev/vda3  ${lvmSize(stack.physical).padEnd(8)} ${lvmSize(freeExtents(stack))}`,
  '  LV   VG  Attr       LSize',
  `  data vg0 -wi-ao---- ${lvmSize(stack.logical)}`,
  '  root vg0 -wi-ao---- 30.00g',
];

export function df(stack: Stack): string[] {
  const size = stack.fileSystem / 256;
  const free = size - USED_GIB;
  return ['Filesystem           Type  Size  Used Avail Use% Mounted on', `/dev/mapper/vg0-data xfs  ${human(size).padStart(5)} ${human(USED_GIB).padStart(5)} ${human(free).padStart(5)} ${String(Math.ceil((USED_GIB / size) * 100)).padStart(3)}% /srv/data`];
}

/** Is there room for the uploads of the coming weeks? */
export const hasRoom = (stack: Stack): boolean => stack.fileSystem / 256 - USED_GIB > 20;
