/**
 * A small, deterministic model of Git: content snapshots, commits with
 * parents, refs, reflogs, and the operations the Git Forge teaches (merge,
 * rebase, cherry-pick, revert, reset, fetch, push). Output strings follow the
 * shape real Git prints, so diagnostics can be rendered from the model.
 *
 * Simplifications, on purpose: files are lists of lines, a three-way merge
 * compares them line by line (two sides changing the same line conflict), and
 * a commit id is a 7-character FNV-1a hash rather than SHA-1. Ancestry, the
 * merge base, fast-forward rules and push rejections behave as in Git.
 */

export type Files = Readonly<Record<string, readonly string[]>>;

export interface Commit {
  sha: string;
  parents: string[];
  message: string;
  author: string;
  files: Files;
  /** Creation order, used to sort `git log` without real timestamps. */
  seq: number;
}

export interface ReflogEntry {
  sha: string;
  message: string;
}

export interface Store {
  commits: Record<string, Commit>;
  seq: number;
}

export interface Repo {
  name: string;
  /** The branch HEAD points at. */
  branch: string;
  /** Local branches (`main`) and remote-tracking refs (`origin/main`). */
  refs: Record<string, string>;
  /** Commits this repository has in its object database. */
  known: Set<string>;
  /** Reflogs, newest last: `HEAD` and `origin/main`. */
  reflog: Record<string, ReflogEntry[]>;
}

export const REMOTE_URL = 'git.example.com:shop/checkout-api.git';

// --- Objects ----------------------------------------------------------------------------

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function createStore(): Store {
  return { commits: {}, seq: 0 };
}

export function makeCommit(store: Store, parents: string[], message: string, author: string, files: Files): Commit {
  store.seq += 1;
  const sha = fnv1a(JSON.stringify([parents, message, author, files, store.seq])).slice(0, 7);
  const commit: Commit = { sha, parents, message, author, files, seq: store.seq };
  store.commits[sha] = commit;
  return commit;
}

export function getCommit(store: Store, sha: string): Commit {
  const commit = store.commits[sha];
  if (!commit) throw new Error(`unknown commit ${sha}`);
  return commit;
}

export function ancestors(store: Store, sha: string): Set<string> {
  const seen = new Set<string>();
  const queue = [sha];
  while (queue.length > 0) {
    const next = queue.shift() as string;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...getCommit(store, next).parents);
  }
  return seen;
}

/** True when `a` is `b` or one of its ancestors. */
export function isAncestor(store: Store, a: string, b: string): boolean {
  return ancestors(store, b).has(a);
}

export function mergeBase(store: Store, a: string, b: string): string | undefined {
  const fromA = ancestors(store, a);
  const common = [...ancestors(store, b)].filter((sha) => fromA.has(sha));
  const best = common.filter((candidate) => !common.some((other) => other !== candidate && isAncestor(store, candidate, other)));
  return best.sort((x, y) => getCommit(store, y).seq - getCommit(store, x).seq)[0];
}

// --- Content ----------------------------------------------------------------------------

export interface MergeResult {
  files: Files;
  conflicts: string[];
}

/** Three-way merge, line by line: a side that changed a line wins over one that did not. */
export function merge3(base: Files, ours: Files, theirs: Files): MergeResult {
  const paths = [...new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])].sort();
  const files: Record<string, readonly string[]> = {};
  const conflicts: string[] = [];
  for (const path of paths) {
    const b = base[path];
    const o = ours[path];
    const t = theirs[path];
    const same = (x?: readonly string[], y?: readonly string[]) => JSON.stringify(x) === JSON.stringify(y);
    if (same(o, t)) {
      if (o) files[path] = o;
      continue;
    }
    if (same(b, o)) {
      if (t) files[path] = t;
      continue;
    }
    if (same(b, t)) {
      if (o) files[path] = o;
      continue;
    }
    if (!b || !o || !t || b.length !== o.length || b.length !== t.length) {
      conflicts.push(path);
      if (o) files[path] = o;
      continue;
    }
    const lines: string[] = [];
    let conflict = false;
    b.forEach((line, index) => {
      const ol = o[index] ?? '';
      const tl = t[index] ?? '';
      if (ol === tl || tl === line) lines.push(ol);
      else if (ol === line) lines.push(tl);
      else {
        conflict = true;
        lines.push(ol);
      }
    });
    if (conflict) conflicts.push(path);
    files[path] = lines;
  }
  return { files, conflicts };
}

export function diffStat(before: Files, after: Files): string {
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const rows: string[] = [];
  let insertions = 0;
  let deletions = 0;
  for (const path of paths) {
    const b = before[path] ?? [];
    const a = after[path] ?? [];
    let ins = 0;
    let del = 0;
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      if (a[index] === b[index]) continue;
      if (index < a.length) ins += 1;
      if (index < b.length) del += 1;
    }
    if (ins + del === 0) continue;
    insertions += ins;
    deletions += del;
    rows.push(` ${path} | ${ins + del} ${'+'.repeat(ins)}${'-'.repeat(del)}`);
  }
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [`${plural(rows.length, 'file')} changed`];
  if (insertions > 0) parts.push(`${insertions} insertion${insertions === 1 ? '' : 's'}(+)`);
  if (deletions > 0) parts.push(`${deletions} deletion${deletions === 1 ? '' : 's'}(-)`);
  return [...rows, ` ${parts.join(', ')}`].join('\n');
}

// --- Repositories -----------------------------------------------------------------------

export function newRepo(name: string, branch = 'main'): Repo {
  return { name, branch, refs: {}, known: new Set(), reflog: { HEAD: [] } };
}

export function head(repo: Repo): string {
  const sha = repo.refs[repo.branch];
  if (!sha) throw new Error(`${repo.name}: ${repo.branch} has no commits`);
  return sha;
}

function learn(store: Store, repo: Repo, sha: string): void {
  for (const known of ancestors(store, sha)) repo.known.add(known);
}

function logRef(repo: Repo, ref: string, sha: string, message: string): void {
  (repo.reflog[ref] ??= []).push({ sha, message });
}

/** Moves the current branch and records it in the HEAD reflog. */
function moveHead(store: Store, repo: Repo, sha: string, message: string): void {
  repo.refs[repo.branch] = sha;
  learn(store, repo, sha);
  logRef(repo, 'HEAD', sha, message);
}

/** Resolves `main`, `origin/main`, `HEAD`, `HEAD@{n}` or a commit id. */
export function resolve(store: Store, repo: Repo, name: string): string {
  if (name === 'HEAD') return head(repo);
  const at = /^HEAD@\{(\d+)\}$/.exec(name);
  if (at) {
    const log = repo.reflog.HEAD ?? [];
    const entry = log[log.length - 1 - Number(at[1])];
    if (!entry) throw new Error(`${repo.name}: no ${name}`);
    return entry.sha;
  }
  const ref = repo.refs[name];
  if (ref) return ref;
  if (store.commits[name]) return name;
  throw new Error(`${repo.name}: unknown revision ${name}`);
}

export function commitChange(store: Store, repo: Repo, message: string, author: string, change: Record<string, readonly string[]>): Commit {
  const parent = repo.refs[repo.branch];
  const files = { ...(parent ? getCommit(store, parent).files : {}), ...change };
  const commit = makeCommit(store, parent ? [parent] : [], message, author, files);
  moveHead(store, repo, commit.sha, `${parent ? 'commit' : 'commit (initial)'}: ${message}`);
  return commit;
}

/** `git switch -c <name>` (with `create`) or `git switch <name>`. */
export function switchBranch(repo: Repo, name: string, create = false): void {
  const from = repo.branch;
  if (create) repo.refs[name] = head(repo);
  repo.branch = name;
  logRef(repo, 'HEAD', head(repo), `checkout: moving from ${from} to ${name}`);
}

/** A clone: same commits, `origin/<branch>` tracking refs, a fresh reflog. */
export function cloneRepo(store: Store, remote: Repo, name: string): Repo {
  const repo = newRepo(name, remote.branch);
  for (const [branch, sha] of Object.entries(remote.refs)) {
    repo.refs[`origin/${branch}`] = sha;
    logRef(repo, `origin/${branch}`, sha, `clone: from ${REMOTE_URL}`);
    learn(store, repo, sha);
  }
  repo.refs[repo.branch] = head(remote);
  logRef(repo, 'HEAD', head(remote), `clone: from ${REMOTE_URL}`);
  return repo;
}

function decorations(repo: Repo, sha: string): string {
  const names: string[] = [];
  const own = Object.entries(repo.refs).filter(([, target]) => target === sha).map(([ref]) => ref);
  if (own.includes(repo.branch)) names.push(`HEAD -> ${repo.branch}`);
  names.push(...own.filter((ref) => ref !== repo.branch).sort());
  return names.length > 0 ? ` (${names.join(', ')})` : '';
}

/** `git log --oneline -n <count> <ref>`, newest first. */
export function logOneline(store: Store, repo: Repo, ref: string, count: number): string {
  const tip = resolve(store, repo, ref);
  return [...ancestors(store, tip)]
    .map((sha) => getCommit(store, sha))
    .sort((a, b) => b.seq - a.seq)
    .slice(0, count)
    .map((commit) => `${commit.sha}${decorations(repo, commit.sha)} ${commit.message}`)
    .join('\n');
}

/** `git reflog`, newest first. */
export function reflog(repo: Repo, ref = 'HEAD', count = 8): string {
  const entries = [...(repo.reflog[ref] ?? [])].reverse().slice(0, count);
  return entries.map((entry, index) => `${entry.sha}${index === 0 ? decorations(repo, entry.sha) : ''} ${ref}@{${index}}: ${entry.message}`).join('\n');
}

/** Rows for a state panel: one per commit reachable from the given refs, newest first. */
export function historyRows(store: Store, repo: Repo, refs: string[]): string[][] {
  const reachable = new Set<string>();
  for (const ref of refs) {
    const sha = repo.refs[ref];
    if (sha) for (const ancestor of ancestors(store, sha)) reachable.add(ancestor);
  }
  return [...reachable]
    .map((sha) => getCommit(store, sha))
    .sort((a, b) => b.seq - a.seq)
    .map((commit) => [commit.sha, commit.parents.join(' ') || '-', commit.message, decorations(repo, commit.sha).replace(/^ \(|\)$/g, '')]);
}

/** True when the history from `tip` back to `since` contains no merge commit. */
export function isLinear(store: Store, tip: string, since: string): boolean {
  const old = ancestors(store, since);
  return [...ancestors(store, tip)].filter((sha) => !old.has(sha)).every((sha) => getCommit(store, sha).parents.length <= 1);
}

/** True when some commit reachable from `tip` carries this message (rebase and cherry-pick keep messages, not ids). */
export function hasChange(store: Store, tip: string, message: string): boolean {
  return [...ancestors(store, tip)].some((sha) => getCommit(store, sha).message === message);
}

// --- Operations -------------------------------------------------------------------------

export function fetch(store: Store, local: Repo, remote: Repo): string {
  const lines: string[] = [];
  for (const [branch, sha] of Object.entries(remote.refs)) {
    const tracking = `origin/${branch}`;
    const before = local.refs[tracking];
    if (before === sha) continue;
    learn(store, local, sha);
    local.refs[tracking] = sha;
    const forced = before !== undefined && !isAncestor(store, before, sha);
    logRef(local, tracking, sha, forced ? 'fetch: forced-update' : 'fetch: fast-forward');
    lines.push(forced ? ` + ${before}...${sha} ${branch.padEnd(10)} -> ${tracking}  (forced update)` : `   ${before ?? '0000000'}..${sha}  ${branch.padEnd(10)} -> ${tracking}`);
  }
  return lines.length > 0 ? [`From ${REMOTE_URL.replace(/\.git$/, '')}`, ...lines].join('\n') : '';
}

export type PushMode = 'plain' | 'force' | 'force-with-lease';
export type PushStatus = 'fast-forward' | 'forced' | 'up-to-date' | 'fetch-first' | 'non-fast-forward' | 'stale-info';

export interface PushResult {
  status: PushStatus;
  accepted: boolean;
  output: string;
}

export function push(store: Store, local: Repo, remote: Repo, mode: PushMode): PushResult {
  const branch = local.branch;
  const ours = head(local);
  const theirs = remote.refs[branch];
  const to = `To ${REMOTE_URL}`;
  const failed = `error: failed to push some refs to '${REMOTE_URL}'`;
  const accept = (status: PushStatus, line: string): PushResult => {
    remote.refs[branch] = ours;
    learn(store, remote, ours);
    local.refs[`origin/${branch}`] = ours;
    logRef(local, `origin/${branch}`, ours, 'update by push');
    return { status, accepted: true, output: [to, line].join('\n') };
  };
  if (theirs === ours) return { status: 'up-to-date', accepted: true, output: 'Everything up-to-date' };
  if (theirs === undefined || isAncestor(store, theirs, ours)) return accept('fast-forward', `   ${theirs ?? '0000000'}..${ours}  ${branch} -> ${branch}`);
  const forcedLine = ` + ${theirs}...${ours} ${branch} -> ${branch} (forced update)`;
  if (mode === 'force') return accept('forced', forcedLine);
  if (mode === 'force-with-lease') {
    if (local.refs[`origin/${branch}`] === theirs) return accept('forced', forcedLine);
    return { status: 'stale-info', accepted: false, output: [to, ` ! [rejected]        ${branch} -> ${branch} (stale info)`, failed].join('\n') };
  }
  if (!local.known.has(theirs)) {
    return {
      status: 'fetch-first',
      accepted: false,
      output: [
        to,
        ` ! [rejected]        ${branch} -> ${branch} (fetch first)`,
        failed,
        'hint: Updates were rejected because the remote contains work that you do not',
        'hint: have locally. This is usually caused by another repository pushing to',
        "hint: the same ref. If you want to integrate the remote changes, use",
        "hint: 'git pull' before pushing again.",
      ].join('\n'),
    };
  }
  return {
    status: 'non-fast-forward',
    accepted: false,
    output: [
      to,
      ` ! [rejected]        ${branch} -> ${branch} (non-fast-forward)`,
      failed,
      'hint: Updates were rejected because the tip of your current branch is behind',
      "hint: its remote counterpart. If you want to integrate the remote changes,",
      "hint: use 'git pull' before pushing again.",
    ].join('\n'),
  };
}

export type MergeKind = 'up-to-date' | 'fast-forward' | 'merge' | 'conflict' | 'not-possible';

export interface MergeOutcome {
  kind: MergeKind;
  output: string;
  conflicts: string[];
}

export function merge(store: Store, repo: Repo, other: string, options: { ffOnly?: boolean; author: string }): MergeOutcome {
  const ours = head(repo);
  const theirs = resolve(store, repo, other);
  if (isAncestor(store, theirs, ours)) return { kind: 'up-to-date', output: 'Already up to date.', conflicts: [] };
  const before = getCommit(store, ours).files;
  if (isAncestor(store, ours, theirs)) {
    moveHead(store, repo, theirs, `merge ${other}: Fast-forward`);
    return { kind: 'fast-forward', output: [`Updating ${ours}..${theirs}`, 'Fast-forward', diffStat(before, getCommit(store, theirs).files)].join('\n'), conflicts: [] };
  }
  if (options.ffOnly) return { kind: 'not-possible', output: 'fatal: Not possible to fast-forward, aborting.', conflicts: [] };
  const base = mergeBase(store, ours, theirs);
  const result = merge3(base ? getCommit(store, base).files : {}, before, getCommit(store, theirs).files);
  if (result.conflicts.length > 0) {
    return {
      kind: 'conflict',
      conflicts: result.conflicts,
      output: [...result.conflicts.flatMap((path) => [`Auto-merging ${path}`, `CONFLICT (content): Merge conflict in ${path}`]), 'Automatic merge failed; fix conflicts and then commit the result.'].join('\n'),
    };
  }
  const label = other.startsWith('origin/') ? `remote-tracking branch '${other}'` : `branch '${other}'`;
  const commit = makeCommit(store, [ours, theirs], `Merge ${label}`, options.author, result.files);
  moveHead(store, repo, commit.sha, `merge ${other}: Merge made by the 'ort' strategy.`);
  return { kind: 'merge', output: ["Merge made by the 'ort' strategy.", diffStat(before, result.files)].join('\n'), conflicts: [] };
}

function replay(store: Store, onto: string, pick: Commit): { commit?: Commit; conflicts: string[] } {
  const parent = pick.parents[0];
  const base = parent ? getCommit(store, parent).files : {};
  const result = merge3(base, getCommit(store, onto).files, pick.files);
  if (result.conflicts.length > 0) return { conflicts: result.conflicts };
  return { commit: makeCommit(store, [onto], pick.message, pick.author, result.files), conflicts: [] };
}

export interface RebaseOutcome {
  kind: 'up-to-date' | 'rebased' | 'conflict';
  output: string;
  /** Old id → new id for every replayed commit. */
  rewritten: [string, string][];
}

export function rebase(store: Store, repo: Repo, onto: string): RebaseOutcome {
  const ours = head(repo);
  const target = resolve(store, repo, onto);
  if (isAncestor(store, target, ours)) return { kind: 'up-to-date', output: `Current branch ${repo.branch} is up to date.`, rewritten: [] };
  const upstream = ancestors(store, target);
  const picks = [...ancestors(store, ours)]
    .filter((sha) => !upstream.has(sha))
    .map((sha) => getCommit(store, sha))
    .filter((commit) => commit.parents.length === 1)
    .sort((a, b) => a.seq - b.seq);
  let tip = target;
  const rewritten: [string, string][] = [];
  const entries: ReflogEntry[] = [{ sha: target, message: `rebase (start): checkout ${onto}` }];
  for (const pick of picks) {
    const { commit, conflicts } = replay(store, tip, pick);
    if (!commit) {
      return {
        kind: 'conflict',
        rewritten: [],
        output: [...conflicts.flatMap((path) => [`Auto-merging ${path}`, `CONFLICT (content): Merge conflict in ${path}`]), `error: could not apply ${pick.sha}... ${pick.message}`].join('\n'),
      };
    }
    rewritten.push([pick.sha, commit.sha]);
    entries.push({ sha: commit.sha, message: `rebase (pick): ${pick.message}` });
    tip = commit.sha;
  }
  for (const entry of entries) logRef(repo, 'HEAD', entry.sha, entry.message);
  repo.refs[repo.branch] = tip;
  learn(store, repo, tip);
  logRef(repo, 'HEAD', tip, `rebase (finish): returning to refs/heads/${repo.branch}`);
  return { kind: 'rebased', output: `Successfully rebased and updated refs/heads/${repo.branch}.`, rewritten };
}

export function cherryPick(store: Store, repo: Repo, sha: string): { ok: boolean; output: string; commit?: Commit } {
  const pick = getCommit(store, sha);
  const before = getCommit(store, head(repo)).files;
  const { commit, conflicts } = replay(store, head(repo), pick);
  if (!commit) return { ok: false, output: [...conflicts.map((path) => `CONFLICT (content): Merge conflict in ${path}`), `error: could not apply ${sha}... ${pick.message}`].join('\n') };
  moveHead(store, repo, commit.sha, `cherry-pick: ${pick.message}`);
  return { ok: true, commit, output: [`[${repo.branch} ${commit.sha}] ${pick.message}`, diffStat(before, commit.files)].join('\n') };
}

/**
 * `git revert <sha>`. A merge commit has two parents, so Git needs `-m 1` to know which side is the
 * mainline to go back to. Reverting a revert is titled `Reapply "…"`, as Git does since 2.43.
 */
export function revert(store: Store, repo: Repo, sha: string, author: string, mainline?: 1): { ok: boolean; output: string; commit?: Commit } {
  const target = getCommit(store, sha);
  if (target.parents.length > 1 && mainline === undefined) return { ok: false, output: `error: commit ${sha} is a merge but no -m option was given.\nfatal: revert failed` };
  const parent = target.parents[0];
  const before = getCommit(store, head(repo)).files;
  const result = merge3(target.files, before, parent ? getCommit(store, parent).files : {});
  if (result.conflicts.length > 0) return { ok: false, output: `error: could not revert ${sha}... ${target.message}` };
  const undone = /^Revert "(.*)"$/.exec(target.message);
  const message = undone ? `Reapply "${undone[1]}"` : `Revert "${target.message}"`;
  const commit = makeCommit(store, [head(repo)], message, author, result.files);
  moveHead(store, repo, commit.sha, `revert: ${message}`);
  return { ok: true, commit, output: [`[${repo.branch} ${commit.sha}] ${message}`, diffStat(before, result.files)].join('\n') };
}

export function resetHard(store: Store, repo: Repo, revision: string): string {
  const sha = resolve(store, repo, revision);
  moveHead(store, repo, sha, `reset: moving to ${revision}`);
  return `HEAD is now at ${sha} ${getCommit(store, sha).message}`;
}
