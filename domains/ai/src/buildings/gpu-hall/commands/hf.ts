import { accountOf, failure, flags, globToRegExp, joined, pathOf, who, type Command, type Ctx, type Result } from '@techverse/practice-room';
import { bytesOf, hubDir, HUB_SPEED, keep, repoDir, snapshotDir } from '../engine/hub';
import { filesOf, release, RELEASES } from '../engine/models';
import type { GpuLab } from '../lab';

/** `hf`, the command line of the model hub. */

export const human = (bytes: number): string => {
  for (const [unit, size] of [['T', 1e12], ['G', 1e9], ['M', 1e6], ['K', 1e3]] as const) if (bytes >= size) return `${(bytes / size).toFixed(1)}${unit}`;
  return String(Math.round(bytes));
};

const homeOf = (ctx: Ctx): string => accountOf(ctx.host, ctx.user)?.home ?? '/';
const VALUED = ['revision', 'include', 'exclude', 'local-dir', 'cache-dir', 'token', 'repo-type', 'max-workers', 'type'];

function download(lab: GpuLab, ctx: Ctx, args: string[]): Result {
  const { fs } = ctx.host;
  const strange = args.find((arg) => arg.startsWith('--') && ![...VALUED, 'dry-run', 'quiet', 'force-download'].includes(arg.slice(2).split('=')[0]));
  if (strange !== undefined) return failure(`Usage: hf download [OPTIONS] REPO_ID [FILENAMES]...\nTry 'hf download --help' for help.\n\nError: No such option: ${strange}`, 2);
  const options = flags(args, VALUED);
  const [repo, ...files] = options.rest;
  if (repo === undefined) return failure("Usage: hf download [OPTIONS] REPO_ID [FILENAMES]...\nTry 'hf download --help' for help.\n\nError: Missing argument 'REPO_ID'.", 2);
  const entry = release(repo);
  if (!entry) return failure(`Error: Repository Not Found for url: https://huggingface.co/api/models/${repo}/revision/main.\nPlease make sure you specified the correct \`repo_id\` and \`repo_type\`. The models of this lab: ${RELEASES.map((known) => known.repo).join(', ')}`);
  const [include, exclude] = [options.value('include'), options.value('exclude')];
  const all = Object.keys(filesOf(entry));
  const names = all.filter((name) => (files.length === 0 || files.includes(name)) && (include === undefined || globToRegExp(include).test(name)) && (exclude === undefined || !globToRegExp(exclude).test(name)));
  const missing = files.find((name) => !all.includes(name));
  if (missing !== undefined) return failure(`Error: 404 Client Error. Entry Not Found for url: https://huggingface.co/${entry.repo}/resolve/main/${missing}.`);
  const local = options.value('local-dir');
  const cache = options.value('cache-dir');
  const dir = local !== undefined ? pathOf(ctx, local) : snapshotDir(cache !== undefined ? pathOf(ctx, cache) : hubDir(homeOf(ctx), ctx.host.env), entry.repo);
  const wanted = names.filter((name) => !fs.exists(`${dir}/${name}`));
  const bytes = bytesOf(entry, wanted);
  if (options.has('dry-run')) return { out: `[dry-run] Will download ${wanted.length} files (out of ${names.length}) totalling ${human(bytes)}.\n${joined(names.map((name) => `${name.padEnd(36)} ${human(bytesOf(entry, [name])).padStart(8)}${wanted.includes(name) ? '' : '  -'}`))}` };
  // The nearest directory that is there decides whether this account may write below it.
  let parent = dir;
  while (!fs.exists(parent)) parent = parent.slice(0, parent.lastIndexOf('/')) || '/';
  if (!fs.can(parent, who(ctx), 'write')) return failure(`PermissionError: [Errno 13] Permission denied: '${dir}'`);
  if (bytes > lab.freeDisk()) return failure('OSError: [Errno 28] No space left on device');
  if (bytes > 0) {
    ctx.session.advance(Math.min(900_000, (bytes / HUB_SPEED) * 1000));
    keep(fs, dir, entry, wanted, ctx.user, ctx.world.now);
  }
  const shown = local ?? dir;
  if (options.has('quiet')) return { out: `${shown}\n` };
  const seconds = Math.round(bytes / HUB_SPEED);
  const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return { err: `Fetching ${names.length} files: 100%|██████████| ${names.length}/${names.length} [${time}<00:00]${bytes > 0 ? `\n${human(bytes)}B downloaded` : ''}\n`, out: `${shown}\n` };
}

function cache(ctx: Ctx, args: string[]): Result {
  const hub = hubDir(homeOf(ctx), ctx.host.env);
  const { fs } = ctx.host;
  const held = RELEASES.filter((entry) => fs.exists(repoDir(hub, entry.repo)));
  if (args[0] === 'ls') {
    if (held.length === 0) return { out: 'No cached repositories found.\n' };
    const line = (id: string, size: string, refs: string) => `${id.padEnd(40)} ${size.padEnd(8)} ${refs}`;
    const sizes = held.map((entry) => bytesOf(entry, Object.keys(filesOf(entry)).filter((name) => fs.exists(`${snapshotDir(hub, entry.repo)}/${name}`))));
    return { out: `${joined([line('ID', 'SIZE', 'REFS'), line('-'.repeat(40), '-'.repeat(8), '----'), ...held.map((entry, index) => line(`model/${entry.repo}`, human(sizes[index]), 'main'))])}\nFound ${held.length} repo(s) for a total of ${held.length} revision(s) and ${human(sizes.reduce((sum, size) => sum + size, 0))} on disk.\n` };
  }
  if (args[0] === 'rm') {
    const target = args.find((arg, index) => index > 0 && !arg.startsWith('-'))?.replace(/^model\//, '');
    const entry = held.find((known) => known.repo.toLowerCase() === target?.toLowerCase());
    if (!entry) return failure(`Could not find the following targets in the cache:\n  - ${target ?? '(none given)'}`);
    fs.remove(repoDir(hub, entry.repo), who(ctx), true);
    return { out: `Deleted 1 repo(s) and 1 revision(s); freed ${human(bytesOf(entry, Object.keys(filesOf(entry))))}.\n` };
  }
  return failure("Usage: hf cache [OPTIONS] COMMAND [ARGS]...\n\nIn this lab: hf cache ls, hf cache rm model/ORG/NAME", 2);
}

export const hfCommand =
  (lab: GpuLab): Command =>
  (ctx, args) => {
    const [verb, ...rest] = args;
    if (verb === 'download') return download(lab, ctx, rest);
    if (verb === 'cache') return cache(ctx, rest);
    if (verb === 'auth') return rest[0] === 'whoami' ? failure('Not logged in') : failure('hf auth: the models of this lab are open, so there is nothing to log in to');
    if (verb === 'version') return failure('hf version: this tool is simulated, so it has no version of its own');
    if (verb === undefined || verb === '--help') return { out: `Usage: hf [OPTIONS] COMMAND [ARGS]...\n\nIn this lab: hf download REPO [FILES] [--local-dir DIR] [--dry-run], hf cache ls, hf cache rm\n\nModels (invented, with realistic sizes):\n${joined(RELEASES.map((entry) => `  ${entry.repo.padEnd(34)} ${human(bytesOf(entry, Object.keys(filesOf(entry)))).padStart(7)}`))}` };
    return failure(`Usage: hf [OPTIONS] COMMAND [ARGS]...\nTry 'hf --help' for help.\n\nError: No such command '${verb}'.`, 2);
  };

/** Names after `hf download` and `vllm serve`, for the Tab key. */
export const repoNames = (): string[] => RELEASES.map((entry) => entry.repo);
