import type { FileSystem } from '@techverse/practice-room';
import { filesOf, release, type Release } from './models';

/** The model hub and its cache on the disk, with the directories the real tool makes. */

/** Bytes that arrive in a second. */
export const HUB_SPEED = 250e6;

/** Forty hexadecimal digits that belong to a name, as a commit does. */
export function commitOf(name: string): string {
  let state = 2166136261;
  let digits = '';
  for (let i = 0; digits.length < 40; i++) {
    state = Math.imul(state ^ (name.charCodeAt(i % name.length) + i), 16777619) >>> 0;
    digits += (state >>> 4).toString(16).padStart(7, '0');
  }
  return digits.slice(0, 40);
}

export const hubDir = (home: string, env: Readonly<Record<string, string | undefined>>): string => env.HF_HUB_CACHE ?? `${env.HF_HOME ?? `${home}/.cache/huggingface`}/hub`;
export const repoDir = (hub: string, repo: string): string => `${hub}/models--${repo.replaceAll('/', '--')}`;
export const snapshotDir = (hub: string, repo: string): string => `${repoDir(hub, repo)}/snapshots/${commitOf(repo)}`;

/** The snapshot of a model that is in the cache, or null. */
export function cached(fs: FileSystem, hub: string, repo: string): string | null {
  const known = release(repo);
  if (!known) return null;
  const dir = snapshotDir(hub, known.repo);
  return Object.keys(filesOf(known)).every((name) => fs.exists(`${dir}/${name}`)) ? dir : null;
}

/** Bytes of the named files of a repository. */
export const bytesOf = (entry: Release, names: readonly string[]): number => names.reduce((sum, name) => sum + (filesOf(entry)[name].size ?? filesOf(entry)[name].content?.length ?? 0), 0);

/** Puts files of a model on the disk, owned by the one who fetched them. */
export function keep(fs: FileSystem, dir: string, entry: Release, names: readonly string[], owner: string, now: number): void {
  const files = filesOf(entry);
  // Every directory that is new belongs to the same account.
  const parts = dir.split('/').filter(Boolean);
  parts.forEach((_, index) => {
    const path = `/${parts.slice(0, index + 1).join('/')}`;
    if (!fs.exists(path)) fs.seed({ [path]: { dir: true, owner, mtime: now } });
  });
  fs.seed(Object.fromEntries(names.map((name) => [`${dir}/${name}`, { ...files[name], owner, mtime: now }])));
}
