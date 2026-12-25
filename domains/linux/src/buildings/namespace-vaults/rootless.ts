/**
 * Two mechanisms behind rootless containers. User IDs: a map translates the
 * numbers inside to numbers on the host, and the host's numbers are what the
 * disk stores. Layers: an overlay looks through them from the top, copies a
 * file up before the first write, and hides what it cannot delete.
 */

// --- IDs ------------------------------------------------------------------------------------------------

export interface MapLine {
  inside: number;
  outside: number;
  count: number;
}

/** The user `deploy` and its line in /etc/subuid. */
export const DEPLOY = 1000;
export const SUB_START = 100_000;
/** What the kernel reports for an ID that has no mapping. */
export const OVERFLOW = 65_534;

/**
 * Rootless Podman: by default the user becomes root inside and the subordinate
 * IDs follow from 1. With keep-id the user appears as `uid` inside, and the
 * subordinate IDs fill the numbers around it.
 */
export function rootlessMap(subCount: number, keepUid?: number): MapLine[] {
  if (keepUid === undefined) return [{ inside: 0, outside: DEPLOY, count: 1 }, ...(subCount > 0 ? [{ inside: 1, outside: SUB_START, count: subCount }] : [])];
  return [
    { inside: 0, outside: SUB_START, count: keepUid },
    { inside: keepUid, outside: DEPLOY, count: 1 },
    { inside: keepUid + 1, outside: SUB_START + keepUid, count: subCount - keepUid },
  ];
}

export function toHost(map: MapLine[], inside: number): number | undefined {
  const line = map.find((entry) => inside >= entry.inside && inside < entry.inside + entry.count);
  return line && line.outside + inside - line.inside;
}

export function toInside(map: MapLine[], outside: number): number {
  const line = map.find((entry) => outside >= entry.outside && outside < entry.outside + entry.count);
  return line ? line.inside + outside - line.outside : OVERFLOW;
}

/** /proc/PID/uid_map: three columns of ten characters. */
export const uidMapText = (map: MapLine[]): string[] => map.map((line) => [line.inside, line.outside, line.count].map((value) => String(value).padStart(10)).join(' '));

/** A file as the disk stores it. The group is taken to have the same number as the owner. */
export interface Owned {
  uid: number;
  mode: number;
}

/**
 * May a process with this host uid use the file? Root in a user namespace
 * overrides the mode only for files whose owner is mapped into it.
 */
export function allowed(file: Owned, uid: number, want: 'read' | 'write', map?: MapLine[]): boolean {
  if (map && toInside(map, uid) === 0 && toInside(map, file.uid) !== OVERFLOW) return true;
  const bit = want === 'read' ? 4 : 2;
  return (((file.uid === uid ? file.mode >> 6 : file.mode) & 7) & bit) !== 0;
}

export function modeText(mode: number, directory = false): string {
  const bits = 'rwxrwxrwx';
  return (directory ? 'd' : '-') + [...bits].map((letter, index) => ((mode >> (8 - index)) & 1 ? letter : '-')).join('');
}

/** One line of `ls -ln`, seen through a map or from the host. */
export function lsLine(name: string, file: Owned, bytes: number, date: string, map?: MapLine[], directory = false): string {
  const uid = map ? toInside(map, file.uid) : file.uid;
  return `${modeText(file.mode, directory)} ${directory ? 2 : 1} ${String(uid).padEnd(6)} ${String(uid).padEnd(6)} ${String(bytes).padStart(7)} ${date} ${name}`;
}

// --- Layers ---------------------------------------------------------------------------------------------

export interface Layer {
  name: string;
  /** MiB by path. */
  files: Record<string, number>;
  whiteouts: string[];
}

export const layer = (name: string, files: Record<string, number> = {}, whiteouts: string[] = []): Layer => ({ name, files, whiteouts });
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** What the mount shows, lowest layer first in the list. */
export function merged(layers: Layer[]): Record<string, number> {
  const view: Record<string, number> = {};
  for (const current of layers) {
    for (const path of current.whiteouts) delete view[path];
    Object.assign(view, current.files);
  }
  return view;
}

export const layerSize = (current: Layer): number => sum(Object.values(current.files));
/** What the layers take on disk. */
export const stored = (layers: Layer[]): number => sum(layers.map(layerSize));
/** What a program inside adds up. */
export const visible = (layers: Layer[]): number => sum(Object.values(merged(layers)));

/** Any change to a file of a lower layer copies the whole file up first. Returns the MiB copied. */
export function write(lowers: Layer[], upper: Layer, path: string): { upper: Layer; copied: number } {
  const size = merged(lowers)[path];
  if (upper.files[path] !== undefined || size === undefined) return { upper, copied: 0 };
  return { upper: { ...upper, files: { ...upper.files, [path]: size } }, copied: size };
}

/** Deleting removes the copy in the upper layer and, if a lower one has the file, leaves a whiteout. */
export function remove(lowers: Layer[], upper: Layer, path: string): Layer {
  const files = Object.fromEntries(Object.entries(upper.files).filter(([name]) => name !== path));
  return { ...upper, files, whiteouts: merged(lowers)[path] === undefined ? upper.whiteouts : [...upper.whiteouts, path] };
}
