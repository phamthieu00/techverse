import { age, table } from '../cluster-harbor/kube';
import type { Files } from '../git-forge/git';
import { hex } from '../terraform-hall/terraform';

/**
 * A small, deterministic model of the parts of Argo CD that GitOps Tower
 * teaches: rendering a Kustomize overlay from the files of a commit, comparing
 * it with the live objects, the decisions automated sync makes, and what a
 * sync applies, prunes and leaves alone. Output strings follow the argocd CLI
 * (checked against v3.6). Every unit in this building computes from here.
 *
 * Simplified: Kustomize is `resources`, `images`, `replicas` and `namespace`;
 * live objects carry only the fields from the manifests, not the status and
 * defaults a real API server adds; `ignoreDifferences` covers Deployments
 * only; every sync operation succeeds, because it only applies manifests; and
 * a Deployment finishes its rollout, or fails it, when a unit calls `settle`.
 */

// --- Time ----------------------------------------------------------------------------------------

/** Seconds since 2026-12-01T00:00:00Z. */
export type Clock = number;

export function at(day: number, hour: number, minute: number, second = 0): Clock {
  return (day - 1) * 86400 + hour * 3600 + minute * 60 + second;
}

const two = (n: number) => String(n).padStart(2, '0');

/** As Go prints a UTC time: `2026-12-22 13:59:06 +0000 UTC`. */
export function goTime(clock: Clock): string {
  const day = Math.floor(clock / 86400) + 1;
  const s = clock % 86400;
  return `2026-12-${two(day)} ${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)} +0000 UTC`;
}

// --- YAML ----------------------------------------------------------------------------------------

type Scalar = string | number | boolean;
type Json = Scalar | Json[] | { [key: string]: Json };
/** An object as JSON pointer → value, the way `ignoreDifferences` addresses it. */
export type Fields = Record<string, Scalar>;

function parseScalar(text: string): Scalar {
  if (/^".*"$/.test(text)) return JSON.parse(text) as string;
  if (/^-?\d+$/.test(text)) return Number(text);
  if (text === 'true' || text === 'false') return text === 'true';
  return text;
}

/** The subset of YAML the deploy repository uses: block mappings, block sequences and plain or quoted scalars. */
function parseYaml(lines: readonly string[]): Json {
  const tokens = lines.filter((line) => line.trim() !== '' && !line.trim().startsWith('#')).map((line) => ({ indent: line.length - line.trimStart().length, text: line.trim() }));
  let cursor = 0;
  const block = (indent: number): Json => (tokens[cursor]?.text.startsWith('- ') ? sequence(indent) : mapping(indent));
  const sequence = (indent: number): Json[] => {
    const out: Json[] = [];
    for (let token = tokens[cursor]; token && token.indent === indent && token.text.startsWith('- '); token = tokens[cursor]) {
      const rest = token.text.slice(2);
      if (/^[\w.-]+:(\s|$)/.test(rest)) {
        // The item is a mapping whose first key shares the dash's line, two columns further in.
        tokens[cursor] = { indent: indent + 2, text: rest };
        out.push(mapping(indent + 2));
      } else {
        cursor += 1;
        out.push(parseScalar(rest));
      }
    }
    return out;
  };
  const mapping = (indent: number): { [key: string]: Json } => {
    const out: { [key: string]: Json } = {};
    for (let token = tokens[cursor]; token && token.indent === indent && !token.text.startsWith('- '); token = tokens[cursor]) {
      const colon = token.text.indexOf(':');
      const key = token.text.slice(0, colon);
      const value = token.text.slice(colon + 1).trim();
      cursor += 1;
      const next = tokens[cursor];
      out[key] = value !== '' ? parseScalar(value) : next && next.indent > indent ? block(next.indent) : '';
    }
    return out;
  };
  return block(tokens[0]?.indent ?? 0);
}

function flatten(value: Json, prefix = '', out: Fields = {}): Fields {
  if (typeof value !== 'object') out[prefix] = value;
  else if (Array.isArray(value)) value.forEach((item, index) => flatten(item, `${prefix}/${index}`, out));
  else for (const [key, item] of Object.entries(value)) flatten(item, `${prefix}/${key}`, out);
  return out;
}

function unflatten(fields: Fields): Json {
  const root: { [key: string]: Json } = {};
  for (const [pointer, value] of Object.entries(fields)) {
    const path = pointer.split('/').slice(1);
    let node: { [key: string]: Json } = root;
    path.forEach((key, index) => {
      if (index === path.length - 1) node[key] = value;
      else node = (node[key] ??= {}) as { [key: string]: Json };
    });
  }
  const lists = (value: Json): Json => {
    if (typeof value !== 'object' || Array.isArray(value)) return value;
    const entries = Object.entries(value).map(([key, item]) => [key, lists(item)] as const);
    return entries.length > 0 && entries.every(([key]) => /^\d+$/.test(key)) ? entries.map(([, item]) => item) : Object.fromEntries(entries);
  };
  return lists(root);
}

const leaf = (value: Scalar) => (typeof value === 'string' && /^(-?\d+|true|false|)$/.test(value) ? JSON.stringify(value) : String(value));

/** Sorted keys and unindented sequences: how Go tools (kubectl, argocd) print YAML. */
function dumpYaml(value: Json, indent = 0): string[] {
  const pad = ' '.repeat(indent);
  if (typeof value !== 'object') return [`${pad}${leaf(value)}`];
  if (Array.isArray(value)) return value.flatMap((item) => dumpYaml(item).map((line, index) => `${pad}${index === 0 ? '- ' : '  '}${line}`));
  return Object.keys(value)
    .sort()
    .flatMap((key) => {
      const child = value[key] ?? '';
      if (typeof child !== 'object') return [`${pad}${key}: ${leaf(child)}`];
      return [`${pad}${key}:`, ...dumpYaml(child, Array.isArray(child) ? indent : indent + 2)];
    });
}

// --- Line diffs ----------------------------------------------------------------------------------

type Edit = { op: ' ' | '-' | '+'; text: string };

function lineEdits(before: readonly string[], after: readonly string[]): Edit[] {
  const lcs: number[][] = Array.from({ length: before.length + 1 }, () => Array.from({ length: after.length + 1 }, () => 0));
  const length = (i: number, j: number) => lcs[i]?.[j] ?? 0;
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) (lcs[i] ?? [])[j] = before[i] === after[j] ? length(i + 1, j + 1) + 1 : Math.max(length(i + 1, j), length(i, j + 1));
  }
  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      edits.push({ op: ' ', text: before[i] ?? '' });
      i += 1;
      j += 1;
    } else if (i < before.length && (j >= after.length || length(i + 1, j) >= length(i, j + 1))) {
      edits.push({ op: '-', text: before[i] ?? '' });
      i += 1;
    } else {
      edits.push({ op: '+', text: after[j] ?? '' });
      j += 1;
    }
  }
  return edits;
}

/** Plain `diff a b`, which `argocd app diff` runs for every resource that differs. */
function normalDiff(before: readonly string[], after: readonly string[]): string[] {
  const edits = lineEdits(before, after);
  const out: string[] = [];
  let a = 0;
  let b = 0;
  for (let index = 0; index < edits.length; ) {
    if (edits[index]?.op === ' ') {
      a += 1;
      b += 1;
      index += 1;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    for (let edit = edits[index]; edit && edit.op !== ' '; edit = edits[index]) {
      (edit.op === '-' ? removed : added).push(edit.text);
      index += 1;
    }
    const range = (from: number, count: number) => (count <= 1 ? String(from + count) : `${from + 1},${from + count}`);
    out.push(`${range(a, removed.length)}${removed.length === 0 ? 'a' : added.length === 0 ? 'd' : 'c'}${range(b, added.length)}`);
    out.push(...removed.map((line) => `< ${line}`), ...(removed.length > 0 && added.length > 0 ? ['---'] : []), ...added.map((line) => `> ${line}`));
    a += removed.length;
    b += added.length;
  }
  return out;
}

/** One file of `git show`: header plus hunks with three lines of context. */
export function gitFileDiff(path: string, before: readonly string[] | undefined, after: readonly string[] | undefined): string[] {
  const edits = lineEdits(before ?? [], after ?? []);
  const blob = (lines?: readonly string[]) => (lines ? hex(`blob:${lines.join('\n')}`, 7) : '0000000');
  const mode = !before ? ['new file mode 100644', `index ${blob(before)}..${blob(after)}`] : !after ? ['deleted file mode 100644', `index ${blob(before)}..${blob(after)}`] : [`index ${blob(before)}..${blob(after)} 100644`];
  const out = [`diff --git a/${path} b/${path}`, ...mode, `--- ${before ? `a/${path}` : '/dev/null'}`, `+++ ${after ? `b/${path}` : '/dev/null'}`];
  const near = edits.map((_, index) => edits.slice(Math.max(0, index - 3), index + 4).some((edit) => edit.op !== ' '));
  let a = 0;
  let b = 0;
  let heading = '';
  let candidate = '';
  let hunk: { a: number; b: number; heading: string; lines: Edit[] } | undefined;
  const flush = () => {
    if (!hunk) return;
    const count = (skip: string) => hunk?.lines.filter((edit) => edit.op !== skip).length ?? 0;
    const range = (start: number, size: number) => `${size === 0 ? 0 : start + 1}${size === 1 ? '' : `,${size}`}`;
    out.push(`@@ -${range(hunk.a, count('+'))} +${range(hunk.b, count('-'))} @@${hunk.heading ? ` ${hunk.heading}` : ''}`, ...hunk.lines.map((edit) => `${edit.op}${edit.text}`));
    hunk = undefined;
  };
  edits.forEach((edit, index) => {
    if (near[index]) {
      hunk ??= { a, b, heading, lines: [] };
      hunk.lines.push(edit);
    } else flush();
    if (edit.op !== '+') {
      a += 1;
      if (/^[A-Za-z_$]/.test(edit.text)) candidate = edit.text;
    }
    if (edit.op !== '-') b += 1;
    heading = candidate;
  });
  flush();
  return out;
}

// --- Manifests and Kustomize ---------------------------------------------------------------------

export interface Manifest {
  group: string;
  kind: string;
  namespace: string;
  name: string;
  fields: Fields;
}

export const REPLICAS_PATH = '/spec/replicas';
const CONTAINER = '/spec/template/spec/containers/0';
export const ENV_PATH = `${CONTAINER}/env`;

const text = (value: Scalar | undefined) => (value === undefined ? '' : String(value));

function keyOf(m: Pick<Manifest, 'group' | 'kind' | 'namespace' | 'name'>): string {
  return `${m.group}/${m.kind}/${m.namespace}/${m.name}`;
}

/** `deployment.apps/checkout-api`, as kubectl names an object it touched. */
function kubectlName(m: Manifest): string {
  return `${m.kind.toLowerCase()}${m.group ? `.${m.group}` : ''}/${m.name}`;
}

function toManifest(json: Json, namespace: string): Manifest {
  const fields = flatten(json);
  const apiVersion = text(fields['/apiVersion']);
  if (namespace) fields['/metadata/namespace'] = namespace;
  return { group: apiVersion.includes('/') ? (apiVersion.split('/')[0] ?? '') : '', kind: text(fields['/kind']), namespace, name: text(fields['/metadata/name']), fields };
}

function join(dir: string, relative: string): string {
  const parts = dir.split('/');
  for (const part of relative.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

type Entry = { [key: string]: Json };
const entries = (value: Json | undefined) => (Array.isArray(value) ? (value.filter((item) => typeof item === 'object' && !Array.isArray(item)) as Entry[]) : []);

/** `kustomize build <dir>`: what the repo-server renders for an Application. */
export function kustomizeBuild(files: Files, dir: string): Manifest[] {
  const source = files[`${dir}/kustomization.yaml`];
  if (!source) throw new Error(`unable to find one of 'kustomization.yaml', 'kustomization.yml' or 'Kustomization' in directory '${dir}'`);
  const kustomization = parseYaml(source) as Entry;
  const namespace = typeof kustomization.namespace === 'string' ? kustomization.namespace : '';
  const resources = Array.isArray(kustomization.resources) ? kustomization.resources.map(String) : [];
  const manifests = resources.flatMap((resource) => {
    const path = join(dir, resource);
    const file = files[path];
    if (file) return [toManifest(parseYaml(file), namespace)];
    return kustomizeBuild(files, path).map((m) => (namespace ? { ...m, namespace, fields: { ...m.fields, '/metadata/namespace': namespace } } : m));
  });
  for (const image of entries(kustomization.images)) {
    for (const m of manifests) {
      for (const [pointer, value] of Object.entries(m.fields)) {
        if (/\/containers\/\d+\/image$/.test(pointer) && text(value).replace(/:[^:/]+$/, '') === image.name) m.fields[pointer] = `${String(image.name)}:${String(image.newTag)}`;
      }
    }
  }
  for (const count of entries(kustomization.replicas)) {
    for (const m of manifests) if (m.kind === 'Deployment' && m.name === count.name) m.fields[REPLICAS_PATH] = Number(count.count);
  }
  return manifests;
}

// --- Applications --------------------------------------------------------------------------------

const SERVER = 'https://kubernetes.default.svc';
const ARGOCD_URL = 'https://argocd.example.com';
export const ARGOCD_NS = 'argocd';
const HISTORY_LIMIT = 10;

export interface Automated {
  prune: boolean;
  selfHeal: boolean;
}

/** One commit of the tracked branch, rendered for one Application. */
export interface Revision {
  sha: string;
  manifests: Manifest[];
}

interface LiveObject extends Manifest {
  /** `kubectl.kubernetes.io/last-applied-configuration`: what the last sync declared. */
  lastApplied: Fields;
  rollout: 'done' | 'progressing' | 'failed';
}

interface HistoryEntry {
  id: number;
  at: Clock;
  sha: string;
}

interface ResourceResult {
  key: string;
  manifest: Manifest;
  message: string;
  pruned: boolean;
}

interface Operation {
  sha: string;
  results: ResourceResult[];
  /** Consecutive self-heal syncs so far; drives the back-off. */
  selfHealAttempts: number;
}

interface AppEvent {
  at: Clock;
  reason: 'OperationStarted' | 'OperationCompleted' | 'ResourceUpdated';
  message: string;
}

export interface App {
  name: string;
  namespace: string;
  repoURL: string;
  path: string;
  /** `spec.syncPolicy.automated`; undefined means manual sync. */
  automated?: Automated;
  /** `spec.ignoreDifferences[].jsonPointers`, for `apps/Deployment`. */
  ignore: string[];
  /** `syncOptions: [RespectIgnoreDifferences=true]`. */
  respectIgnore: boolean;
  live: LiveObject[];
  history: HistoryEntry[];
  operation?: Operation;
  events: AppEvent[];
  observed?: SyncStatus;
}

export function newApp(spec: Pick<App, 'name' | 'namespace' | 'repoURL' | 'path'> & Partial<Pick<App, 'automated' | 'ignore' | 'respectIgnore'>>): App {
  return { ignore: [], respectIgnore: false, live: [], history: [], events: [], ...spec };
}

/** The 40-character commit id behind an abbreviated one. */
function fullSha(sha: string): string {
  return sha + hex(`commit:${sha}`, 40 - sha.length);
}

// --- Health and comparison -----------------------------------------------------------------------

export type SyncStatus = 'Synced' | 'OutOfSync';
export type Health = 'Healthy' | 'Progressing' | 'Missing' | 'Degraded';
/** Most to least healthy; an Application takes the worst of its resources. */
const HEALTH_ORDER: Health[] = ['Healthy', 'Progressing', 'Missing', 'Degraded'];

export interface ResourceStatus {
  key: string;
  manifest: Manifest;
  status: SyncStatus;
  health: Health;
  requiresPruning: boolean;
}

export interface Comparison {
  status: SyncStatus;
  health: Health;
  resources: ResourceStatus[];
}

const under = (pointer: string, prefix: string) => pointer === prefix || pointer.startsWith(`${prefix}/`);

function isIgnored(app: App, m: Manifest, pointer: string): boolean {
  return m.kind === 'Deployment' && app.ignore.some((prefix) => under(pointer, prefix));
}

function healthOf(live: LiveObject): Health {
  if (live.kind !== 'Deployment' || live.rollout === 'done') return 'Healthy';
  return live.rollout === 'failed' ? 'Degraded' : 'Progressing';
}

/**
 * The three-way merge `kubectl apply` performs: declared fields win, fields the
 * last apply declared and this one dropped are removed, and anything else in
 * the live object belongs to somebody else and stays.
 */
function merged(live: LiveObject, desired: Fields): Fields {
  const next: Fields = { ...live.fields };
  for (const pointer of Object.keys(live.lastApplied)) if (!(pointer in desired)) delete next[pointer];
  Object.assign(next, desired);
  if (live.kind === 'Deployment') next[REPLICAS_PATH] ??= 1;
  return next;
}

/** Live and target as the diff sees them: ignored fields take the live value on both sides. */
function predicted(app: App, target: Manifest, live: LiveObject): Fields {
  const next = merged(live, target.fields);
  for (const pointer of new Set([...Object.keys(next), ...Object.keys(live.fields)])) {
    if (!isIgnored(app, target, pointer)) continue;
    const value = live.fields[pointer];
    if (value === undefined) delete next[pointer];
    else next[pointer] = value;
  }
  return next;
}

const sameFields = (a: Fields, b: Fields) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([pointer, value]) => b[pointer] === value);

export function compare(app: App, revision: Revision): Comparison {
  const resources: ResourceStatus[] = revision.manifests.map((manifest) => {
    const key = keyOf(manifest);
    const live = app.live.find((object) => keyOf(object) === key);
    if (!live) return { key, manifest, status: 'OutOfSync', health: 'Missing', requiresPruning: false };
    return { key, manifest, status: sameFields(live.fields, predicted(app, manifest, live)) ? 'Synced' : 'OutOfSync', health: healthOf(live), requiresPruning: false };
  });
  const declared = new Set(resources.map((resource) => resource.key));
  for (const live of app.live) if (!declared.has(keyOf(live))) resources.push({ key: keyOf(live), manifest: live, status: 'OutOfSync', health: healthOf(live), requiresPruning: true });
  const worst = Math.max(0, ...resources.map((resource) => HEALTH_ORDER.indexOf(resource.health)));
  return { status: resources.every((resource) => resource.status === 'Synced') ? 'Synced' : 'OutOfSync', health: HEALTH_ORDER[worst] ?? 'Healthy', resources };
}

// --- Sync ----------------------------------------------------------------------------------------

/** gitops-engine applies in this order within a wave. */
const KIND_ORDER = ['ConfigMap', 'Service', 'Deployment', 'HorizontalPodAutoscaler', 'Job'];

function applyOne(app: App, target: Manifest): string {
  const live = app.live.find((object) => keyOf(object) === keyOf(target));
  if (!live) {
    const fields = { ...target.fields };
    if (target.kind === 'Deployment') fields[REPLICAS_PATH] ??= 1;
    app.live.push({ ...target, fields, lastApplied: { ...target.fields }, rollout: 'progressing' });
    return 'created';
  }
  // Without RespectIgnoreDifferences the desired state is applied as it stands in Git, ignored fields included.
  const desired = { ...target.fields };
  if (app.respectIgnore) {
    for (const pointer of Object.keys(desired)) if (isIgnored(app, target, pointer) && live.fields[pointer] !== undefined) desired[pointer] = live.fields[pointer] ?? '';
  }
  const next = merged(live, desired);
  const changed = !sameFields(live.fields, next);
  live.fields = next;
  live.lastApplied = desired;
  if (changed) live.rollout = 'progressing';
  return changed ? 'configured' : 'unchanged';
}

interface SyncOptions {
  prune: boolean;
  clock: Clock;
  /** A self-heal sync names the resources that differ; it runs no hooks and leaves no history entry. */
  only?: string[];
  automated?: boolean;
}

export function sync(app: App, revision: Revision, options: SyncOptions): Operation {
  const { prune, clock, only } = options;
  const wanted = (key: string) => !only || only.includes(key);
  const results: ResourceResult[] = [];
  const declared = new Set(revision.manifests.map(keyOf));
  for (const live of [...app.live]) {
    const key = keyOf(live);
    if (declared.has(key) || !wanted(key)) continue;
    if (prune) app.live = app.live.filter((object) => object !== live);
    results.push({ key, manifest: live, message: prune ? 'pruned' : 'ignored (requires pruning)', pruned: prune });
  }
  for (const target of [...revision.manifests].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))) {
    if (wanted(keyOf(target))) results.push({ key: keyOf(target), manifest: target, message: `${kubectlName(target)} ${applyOne(app, target)}`, pruned: false });
  }
  const sha = fullSha(revision.sha);
  if (options.automated) app.events.push({ at: clock, reason: 'OperationStarted', message: `Initiated automated sync to '${sha}'` });
  app.events.push({ at: clock + 1, reason: 'OperationCompleted', message: `${only ? 'Partial sync' : 'Sync'} operation to ${sha} succeeded` });
  if (!only) app.history = [...app.history, { id: (app.history[app.history.length - 1]?.id ?? -1) + 1, at: clock + 1, sha: revision.sha }].slice(-HISTORY_LIMIT);
  app.operation = { sha: revision.sha, results, selfHealAttempts: only ? (app.operation?.selfHealAttempts ?? 0) + 1 : 0 };
  return app.operation;
}

/** Seconds the controller waits before self-heal attempt `attempt` (0-based): at once, then 2, 6, 18… up to 300. */
export function selfHealDelay(attempt: number): number {
  return attempt === 0 ? 0 : Math.min(300, 2 * 3 ** (attempt - 1));
}

export interface Decision {
  /** What the application-controller logs about its decision; it logs nothing for a manual policy. */
  log?: string;
  operation?: Operation;
  selfHeal: boolean;
}

function observe(app: App, status: SyncStatus, clock: Clock): void {
  if (app.observed && app.observed !== status) app.events.push({ at: clock, reason: 'ResourceUpdated', message: `Updated sync status: ${app.observed} -> ${status}` });
  app.observed = status;
}

/** One pass of the application-controller: compare, then decide whether automated sync acts. */
export function reconcile(app: App, head: Revision, clock: Clock): Decision {
  const comparison = compare(app, head);
  observe(app, comparison.status, clock);
  const skip = (reason: string): Decision => ({ log: `Skipping auto-sync: ${reason}`, selfHeal: false });
  if (!app.automated) return { selfHeal: false };
  if (comparison.status === 'Synced') return skip('application status is Synced');
  const differing = comparison.resources.filter((resource) => resource.status !== 'Synced');
  if (!app.automated.prune && differing.every((resource) => resource.requiresPruning)) return skip('need to prune extra resources only but automated prune is disabled');
  const attempted = app.operation?.sha === head.sha;
  if (attempted && !app.automated.selfHeal) return skip(`most recent sync already to [${fullSha(head.sha)}]`);
  const operation = sync(app, head, { prune: app.automated.prune, clock, automated: true, ...(attempted ? { only: differing.map((resource) => resource.key) } : {}) });
  observe(app, compare(app, head).status, clock + 1);
  return { log: `Initiated automated sync to '${fullSha(head.sha)}'`, operation, selfHeal: attempted };
}

const ROLLBACK_REFUSED = 'rpc error: code = FailedPrecondition desc = rollback cannot be initiated when auto-sync is enabled';

/** `argocd app rollback`: a sync to the revision of an earlier history entry, refused while automated sync is on. */
export function rollback(app: App, revision: Revision, clock: Clock): { ok: boolean; lines: string[] } {
  if (app.automated) return { ok: false, lines: [JSON.stringify({ level: 'fatal', msg: ROLLBACK_REFUSED, time: goTime(clock).replace(' +0000 UTC', 'Z').replace(' ', 'T') })] };
  sync(app, revision, { prune: false, clock });
  return { ok: true, lines: [] };
}

// --- The rest of the cluster ---------------------------------------------------------------------

export function deployment(app: App, name: string): LiveObject | undefined {
  return app.live.find((object) => object.kind === 'Deployment' && object.name === name);
}

/** Deployments finish rolling out, or pass their progress deadline when the image never becomes ready. */
export function settle(app: App, brokenImages: readonly string[] = []): void {
  for (const live of app.live) if (live.rollout === 'progressing') live.rollout = brokenImages.includes(text(live.fields[`${CONTAINER}/image`])) ? 'failed' : 'done';
}

export function replicasOf(m: Manifest | undefined): number {
  return Number(m?.fields[REPLICAS_PATH] ?? 0);
}

export function tagOf(m: Manifest | undefined): string {
  return text(m?.fields[`${CONTAINER}/image`]).split(':').pop() ?? '';
}

function envPointer(m: Manifest, name: string): string | undefined {
  const entry = Object.entries(m.fields).find(([pointer, value]) => pointer.startsWith(`${ENV_PATH}/`) && pointer.endsWith('/name') && value === name);
  return entry?.[0].replace(/\/name$/, '/value');
}

export function envOf(m: Manifest | undefined, name: string): string {
  const pointer = m && envPointer(m, name);
  return pointer ? text(m.fields[pointer]) : '';
}

/** `kubectl set env`: a change to the live object that Git knows nothing about. */
export function setLiveEnv(app: App, workload: string, name: string, value: string): void {
  const live = deployment(app, workload);
  const pointer = live && envPointer(live, name);
  if (!live || !pointer) throw new Error(`no ${name} on ${workload}`);
  live.fields[pointer] = value;
  live.rollout = 'progressing';
}

/** The HPA controller writing `spec.replicas` through the scale subresource. */
export function scaleTo(app: App, workload: string, replicas: number): void {
  const live = deployment(app, workload);
  if (live) live.fields[REPLICAS_PATH] = replicas;
}

// --- Printing ------------------------------------------------------------------------------------

const row = (label: string, value: string) => `${label.padEnd(20)}${value}`.trimEnd();

function resourceRows(app: App, comparison: Comparison): string[][] {
  const states = new Map(comparison.resources.map((resource) => [resource.key, resource]));
  const cells = (m: Manifest, status: string, health: string, message: string) => [m.group, m.kind, m.namespace, m.name, status, health, '', message];
  // The most recent operation's resources come first, with their messages; the rest follow by key.
  const rows = (app.operation?.results ?? []).map((result) => {
    const state = states.get(result.key);
    states.delete(result.key);
    if (!state) return cells(result.manifest, 'Succeeded', result.pruned ? 'Pruned' : 'Synced', result.message);
    return cells(result.manifest, state.status, state.health, result.message);
  });
  const rest = [...states.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  return [...rows, ...rest.map((state) => cells(state.manifest, state.status, state.health, ''))];
}

/** `argocd app get <app>`. Note what the CLI leaves out: `selfHeal` is not shown anywhere. */
export function appGet(app: App, head: Revision): string[] {
  const comparison = compare(app, head);
  return [
    row('Name:', `${ARGOCD_NS}/${app.name}`),
    row('Project:', 'default'),
    row('Server:', SERVER),
    row('Namespace:', app.namespace),
    row('URL:', `${ARGOCD_URL}/applications/${app.name}`),
    'Source:',
    row('- Repo:', app.repoURL),
    row('  Target:', 'main'),
    row('  Path:', app.path),
    row('SyncWindow:', 'Sync Allowed'),
    row('Sync Policy:', app.automated ? `Automated${app.automated.prune ? ' (Prune)' : ''}` : 'Manual'),
    row('Sync Status:', `${comparison.status} ${comparison.status === 'Synced' ? 'to' : 'from'} main (${head.sha})`),
    row('Health Status:', comparison.health),
    '',
    ...table([['GROUP', 'KIND', 'NAMESPACE', 'NAME', 'STATUS', 'HEALTH', 'HOOK', 'MESSAGE'], ...resourceRows(app, comparison)], 2),
  ];
}

/** `argocd app list`. */
export function appList(apps: { app: App; head: Revision }[]): string[] {
  const rows = apps.map(({ app, head }) => {
    const { status, health } = compare(app, head);
    return [`${ARGOCD_NS}/${app.name}`, SERVER, app.namespace, 'default', status, health, app.automated ? `Auto${app.automated.prune ? '-Prune' : ''}` : 'Manual', '<none>'];
  });
  return table([['NAME', 'CLUSTER', 'NAMESPACE', 'PROJECT', 'STATUS', 'HEALTH', 'SYNCPOLICY', 'CONDITIONS'], ...rows], 2);
}

/** `argocd app history <app>`. */
export function appHistory(app: App): string[] {
  const rows = table([['ID', 'DATE', 'REVISION'], ...app.history.map((entry) => [String(entry.id), goTime(entry.at), `main (${entry.sha})`])], 2);
  // "SOURCE" shares the first column with the ids, so it sets that column's width.
  const width = Math.max(2, ...app.history.map((entry) => String(entry.id).length));
  const wide = Math.max(width, 'SOURCE'.length) + 2;
  return [`SOURCE  ${app.repoURL}`, ...rows.map((line) => `${line.slice(0, width).padEnd(wide)}${line.slice(width + 2)}`)];
}

/** `argocd app diff <app>`: `<` is the live object, `>` is what a sync would leave. */
export function appDiff(app: App, revision: Revision): string[] {
  const out: string[] = [];
  const differing = compare(app, revision).resources.filter((resource) => resource.status !== 'Synced').sort((a, b) => (a.key < b.key ? -1 : 1));
  for (const { key, manifest, requiresPruning } of differing) {
    const live = app.live.find((object) => keyOf(object) === key);
    const target = requiresPruning ? [] : dumpYaml(unflatten(live ? predicted(app, manifest, live) : manifest.fields));
    out.push('', `===== ${manifest.group}/${manifest.kind} ${manifest.namespace}/${manifest.name} ======`, ...normalDiff(live ? dumpYaml(unflatten(live.fields)) : [], target));
  }
  return out.slice(1);
}

/** `kubectl get events -n argocd` for one Application, oldest first. Events expire after an hour by default. */
export function eventRows(app: App, now: Clock): string[] {
  const recent = app.events.filter((event) => now - event.at < 3600).sort((a, b) => a.at - b.at);
  return table([['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'], ...recent.map((event) => [age(now - event.at), 'Normal', event.reason, `application/${app.name}`, event.message])]);
}

/** The Application manifest, as it would be committed. */
export function applicationYaml(app: App): string {
  const { automated } = app;
  const flags = automated ? [...(automated.prune ? ['      prune: true'] : []), ...(automated.selfHeal ? ['      selfHeal: true'] : [])] : [];
  const policy = [
    ...(automated ? (flags.length > 0 ? ['    automated:', ...flags] : ['    automated: {}']) : []),
    ...(app.respectIgnore ? ['    syncOptions:', '      - RespectIgnoreDifferences=true'] : []),
  ];
  return [
    'apiVersion: argoproj.io/v1alpha1',
    'kind: Application',
    'metadata:',
    `  name: ${app.name}`,
    `  namespace: ${ARGOCD_NS}`,
    'spec:',
    '  project: default',
    '  source:',
    `    repoURL: ${app.repoURL}`,
    '    targetRevision: main',
    `    path: ${app.path}`,
    '  destination:',
    `    server: ${SERVER}`,
    `    namespace: ${app.namespace}`,
    ...(app.ignore.length > 0 ? ['  ignoreDifferences:', '    - group: apps', '      kind: Deployment', '      jsonPointers:', ...app.ignore.map((pointer) => `        - ${pointer}`)] : []),
    ...(policy.length > 0 ? ['  syncPolicy:', ...policy] : []),
  ].join('\n');
}
