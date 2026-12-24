import { pathOf, readFile, type Ctx } from '@techverse/practice-room';
import { parseAllDocuments } from 'yaml';
import { ApiError, type Draft } from '../cluster/api';
import { kindOf } from '../cluster/kinds';
import { decodeProblems } from '../cluster/schema';
import type { KObject } from '../cluster/types';
import { digest } from '../cluster/units';
import { KubectlError, type Call } from './call';

/** From files to objects: YAML, strict decoding, kustomize, and the three-way merge of `apply`. */
export const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';

export function parseManifests(text: string, source: string): Draft[] {
  const drafts: Draft[] = [];
  for (const document of parseAllDocuments(text)) {
    if (document.errors.length > 0) {
      const [error] = document.errors;
      throw new KubectlError(`error parsing ${source}: error converting YAML to JSON: yaml: line ${error.linePos?.[0].line ?? 1}: ${error.message.split(' at line')[0].split('\n')[0]}`);
    }
    if (document.contents === null) continue;
    const value = document.toJS() as unknown;
    if (value === null || value === undefined) continue;
    if (typeof value !== 'object' || Array.isArray(value)) throw new KubectlError(`error parsing ${source}: error converting YAML to JSON: the document is no object`);
    const draft = value as Draft;
    if (draft.kind === 'List') drafts.push(...((draft as { items?: Draft[] }).items ?? []));
    else drafts.push(draft);
  }
  return drafts;
}

/** Stops a manifest that the server could not even decode. */
export function checkDraft(draft: Draft, source: string): Draft {
  if (!draft.apiVersion) throw new KubectlError(`error validating "${source}": error validating data: apiVersion not set; if you choose to ignore these errors, turn validation off with --validate=false`);
  if (!draft.kind) throw new KubectlError(`error validating "${source}": error validating data: kind not set; if you choose to ignore these errors, turn validation off with --validate=false`);
  const kind = kindOf(draft.kind);
  if (!kind || kind.apiVersion !== draft.apiVersion) throw new KubectlError(`resource mapping not found for name: "${draft.metadata?.name ?? ''}" namespace: "${draft.metadata?.namespace ?? ''}" from "${source}": no matches for kind "${draft.kind}" in version "${draft.apiVersion}"\nensure CRDs are installed first`);
  const problems = decodeProblems(draft.kind, draft);
  if (problems.length > 0) throw new ApiError('BadRequest', `error when creating "${source}": ${draft.kind} in version "${kind.apiVersion.split('/').pop()}" cannot be handled as a ${draft.kind}: strict decoding error: ${problems.join(', ')}`);
  draft.metadata ??= {} as Draft['metadata'];
  return draft;
}

// --- Kustomize ------------------------------------------------------------------------------------

interface Kustomization {
  namespace?: string;
  namePrefix?: string;
  nameSuffix?: string;
  labels?: { pairs: Record<string, string>; includeSelectors?: boolean }[];
  commonAnnotations?: Record<string, string>;
  resources?: string[];
  images?: { name: string; newName?: string; newTag?: string }[];
  replicas?: { name: string; count: number }[];
  patches?: { path?: string; patch?: string; target?: { kind?: string; name?: string } }[];
  configMapGenerator?: { name: string; literals?: string[]; files?: string[] }[];
}

const readAt = (ctx: Ctx, dir: string, name: string): string => ctx.host.fs.read(pathOf({ ...ctx, cwd: dir }, name));

export function kustomize(ctx: Ctx, where: string): Draft[] {
  const dir = pathOf(ctx, where);
  const file = ['kustomization.yaml', 'kustomization.yml', 'Kustomization'].find((name) => ctx.host.fs.exists(`${dir}/${name}`));
  if (!file) throw new KubectlError(`unable to find one of 'kustomization.yaml', 'kustomization.yml' or 'Kustomization' in directory '${dir}'`);
  const [spec = {}] = parseManifests(readAt(ctx, dir, file), file) as unknown as Kustomization[];
  const drafts = (spec.resources ?? []).flatMap((name) => {
    const path = pathOf({ ...ctx, cwd: dir }, name);
    if (!ctx.host.fs.exists(path)) throw new KubectlError(`accumulating resources: accumulation err='accumulating resources from '${name}': open ${path}: no such file or directory'`);
    return ctx.host.fs.stat(path).type === 'dir' ? kustomize({ ...ctx, cwd: dir }, path) : parseManifests(ctx.host.fs.read(path), name);
  });
  for (const patch of spec.patches ?? []) {
    const text = patch.path ? readAt(ctx, dir, patch.path) : (patch.patch ?? '');
    for (const change of parseManifests(text, patch.path ?? 'patch')) {
      const target = drafts.find((draft) => draft.kind === (patch.target?.kind ?? change.kind) && draft.metadata.name === (patch.target?.name ?? change.metadata?.name));
      if (!target) throw new KubectlError(`no matches for Id ${change.kind}.${change.metadata?.name}; failed to find unique target for patch`);
      Object.assign(target, merge(target, change));
    }
  }
  const renamed = new Map<string, string>();
  for (const generator of spec.configMapGenerator ?? []) {
    const data: Record<string, string> = {};
    for (const literal of generator.literals ?? []) data[literal.slice(0, literal.indexOf('='))] = literal.slice(literal.indexOf('=') + 1);
    for (const name of generator.files ?? []) data[(name.split('=')[0].split('/').pop() ?? name)] = readAt(ctx, dir, name.split('=').pop() ?? name);
    // The hash in the name makes the pods roll whenever the content changes.
    const name = `${generator.name}-${digest(JSON.stringify(data)).slice(0, 10)}`;
    renamed.set(generator.name, name);
    drafts.unshift({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name }, data });
  }
  return drafts.map((draft) => {
    let next = structuredClone(draft);
    if (renamed.size > 0) next = JSON.parse(JSON.stringify(next), (key, value: unknown) => ((key === 'configMapRef' || key === 'configMapKeyRef' || key === 'configMap') && value && typeof value === 'object' && renamed.has((value as { name: string }).name) ? { ...value, name: renamed.get((value as { name: string }).name) } : value)) as Draft;
    if (spec.namespace && kindOf(next.kind)?.namespaced) next.metadata.namespace = spec.namespace;
    next.metadata.name = `${spec.namePrefix ?? ''}${next.metadata.name}${spec.nameSuffix ?? ''}`;
    if (spec.commonAnnotations) next.metadata.annotations = { ...next.metadata.annotations, ...spec.commonAnnotations };
    for (const { pairs, includeSelectors } of spec.labels ?? []) {
      next.metadata.labels = { ...next.metadata.labels, ...pairs };
      const body = next.spec as { selector?: { matchLabels?: Record<string, string> }; template?: { metadata: { labels?: Record<string, string> } } } | undefined;
      if (includeSelectors && body?.template) {
        body.template.metadata.labels = { ...body.template.metadata.labels, ...pairs };
        if (body.selector) body.selector.matchLabels = { ...body.selector.matchLabels, ...pairs };
      }
    }
    const template = (next.spec as { template?: { spec: { containers: { image: string }[] } } } | undefined)?.template;
    for (const container of template?.spec.containers ?? []) {
      const rule = spec.images?.find((entry) => container.image.replace(/:[^:/]+$/, '') === entry.name);
      if (rule) container.image = `${rule.newName ?? rule.name}:${rule.newTag ?? container.image.split(':').pop()}`;
    }
    const count = spec.replicas?.find((entry) => entry.name === draft.metadata.name)?.count;
    if (count !== undefined && next.spec) (next.spec as { replicas?: number }).replicas = count;
    return next;
  });
}

/** Reads what `-f` and `-k` name: files, folders, `-` for standard input. */
export function readDrafts(call: Call): { draft: Draft; source: string }[] {
  const { ctx, flags } = call;
  const out: { draft: Draft; source: string }[] = [];
  const add = (text: string, source: string) => out.push(...parseManifests(text, source).map((draft) => ({ draft, source })));
  for (const name of flags.list('filename').flatMap((entry) => entry.split(','))) {
    if (name === '-') {
      if (ctx.stdin === null) throw new KubectlError('no objects passed to apply');
      add(ctx.stdin, 'STDIN');
      continue;
    }
    if (/^https?:/.test(name)) throw new KubectlError(`unable to read URL "${name}": the lab has no way to the internet`);
    const path = pathOf(ctx, name);
    if (!ctx.host.fs.exists(path)) throw new KubectlError(`the path "${name}" does not exist`);
    if (ctx.host.fs.stat(path).type === 'dir') {
      for (const [file, node] of ctx.host.fs.list(path)) if (node.type === 'file' && /\.(ya?ml|json)$/.test(file) && !/^kustomization\./.test(file)) add(node.content, `${name.replace(/\/$/, '')}/${file}`);
      if (flags.has('recursive')) for (const [file, node] of ctx.host.fs.walk(path, { name: 'root', uid: 0, groups: [] })) if (node.type === 'file' && /\.ya?ml$/.test(file) && file.slice(path.length + 1).includes('/')) add(node.content, file);
    } else add(readFile(ctx, name), name);
  }
  for (const dir of flags.list('kustomize')) out.push(...kustomize(ctx, dir).map((draft) => ({ draft, source: dir })));
  if (out.length === 0) throw new KubectlError(flags.list('filename').length + flags.list('kustomize').length === 0 ? 'must specify one of -f and -k' : 'no objects passed to apply');
  const byDefault = flags.value('namespace');
  for (const { draft, source } of out) {
    checkDraft(draft, source);
    if (kindOf(draft.kind)?.namespaced) {
      if (byDefault !== undefined && draft.metadata.namespace !== undefined && draft.metadata.namespace !== byDefault) throw new KubectlError(`the namespace from the provided object "${draft.metadata.namespace}" does not match the namespace "${byDefault}". You must pass '--namespace=${draft.metadata.namespace}' to perform this operation.`);
      draft.metadata.namespace ??= call.namespace;
    }
  }
  return out;
}

// --- Merging -----------------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The field that names an entry of a list, for the lists Kubernetes merges entry by entry. */
const KEYS: Record<string, string> = { containers: 'name', initContainers: 'name', ephemeralContainers: 'name', env: 'name', volumes: 'name', volumeMounts: 'mountPath', imagePullSecrets: 'name', ports: '' };
function keyOfList(field: string, list: unknown[]): string | null {
  if (!(field in KEYS)) return null;
  if (field === 'ports') return list.some((entry) => isObject(entry) && 'containerPort' in entry) ? 'containerPort' : 'port';
  return KEYS[field];
}

/** Strategic merge patch: objects and named lists are merged, everything else is replaced; null deletes. */
export function merge(base: unknown, patch: unknown, field = ''): unknown {
  if (isObject(patch)) {
    if (patch.$patch === 'replace') return Object.fromEntries(Object.entries(patch).filter(([key]) => key !== '$patch'));
    const out: Json = isObject(base) ? { ...base } : {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete out[key];
      else out[key] = merge(out[key], value, key);
    }
    return out;
  }
  if (Array.isArray(patch) && Array.isArray(base)) {
    const key = keyOfList(field, [...(base as unknown[]), ...(patch as unknown[])]);
    if (key === null) return patch;
    const out = [...(base as Json[])];
    for (const entry of patch as Json[]) {
      const at = out.findIndex((candidate) => candidate[key] === entry[key]);
      if (entry.$patch === 'delete') {
        if (at >= 0) out.splice(at, 1);
      } else if (at >= 0) out[at] = merge(out[at], entry) as Json;
      else out.push(entry);
    }
    return out;
  }
  return patch;
}

/** JSON merge patch: lists are replaced as a whole. */
export function mergeJson(base: unknown, patch: unknown): unknown {
  if (!isObject(patch)) return patch;
  const out: Json = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = mergeJson(out[key], value);
  }
  return out;
}

export function patchJson(base: unknown, operations: { op: string; path: string; value?: unknown }[]): unknown {
  const root = structuredClone(base);
  for (const { op, path, value } of operations) {
    const parts = path.split('/').slice(1).map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    const last = parts.pop() ?? '';
    const parent = parts.reduce<unknown>((node, part) => (Array.isArray(node) ? (node as unknown[])[Number(part)] : isObject(node) ? node[part] : undefined), root);
    const missing = () => new ApiError('Invalid', `the server rejected our request due to an error in our request: ${op} operation does not apply: doc is missing path: "${path}"`);
    if (Array.isArray(parent)) {
      const at = last === '-' ? parent.length : Number(last);
      if (op === 'add') parent.splice(at, 0, value);
      else if (at >= parent.length) throw missing();
      else if (op === 'replace') parent[at] = value;
      else if (op === 'remove') parent.splice(at, 1);
    } else if (isObject(parent)) {
      if (op !== 'add' && !(last in parent)) throw missing();
      if (op === 'remove') delete parent[last];
      else parent[last] = value;
    } else throw missing();
  }
  return root;
}

/** What `last` had and `next` has no longer is taken out of `live`; then `next` is merged in. */
function prune(live: unknown, last: unknown, next: unknown, field = ''): unknown {
  if (isObject(live) && isObject(last)) {
    const wanted = isObject(next) ? next : {};
    const out = { ...live };
    for (const key of Object.keys(last)) {
      if (!(key in wanted) || wanted[key] === null) delete out[key];
      else out[key] = prune(out[key], last[key], wanted[key], key);
    }
    return out;
  }
  if (Array.isArray(live) && Array.isArray(last) && Array.isArray(next)) {
    const key = keyOfList(field, live);
    if (key === null) return live;
    const [before, after] = [last as Json[], next as Json[]];
    return (live as Json[]).filter((entry) => !before.some((old) => old[key] === entry[key]) || after.some((now) => now[key] === entry[key])).map((entry) => {
      const [old, now] = [before.find((candidate) => candidate[key] === entry[key]), after.find((candidate) => candidate[key] === entry[key])];
      return old && now ? prune(entry, old, now) : entry;
    });
  }
  return live;
}

/** Last applied, live and new, merged. Helm works the same way. */
export const mergeThree = (last: unknown, live: unknown, next: unknown): unknown => merge(prune(live, last, next), next);

/** The object `kubectl apply` sends: last applied, live and new, merged. */
export function threeWay(live: KObject, draft: Draft): Draft {
  const plain = { ...draft, metadata: { annotations: {}, ...draft.metadata } };
  const text = `${JSON.stringify(plain)}\n`;
  const remembered = live.metadata.annotations?.[LAST_APPLIED];
  const last: unknown = remembered ? JSON.parse(remembered) : {};
  const { status, ...body } = live as KObject & { status?: unknown };
  void status;
  const merged = mergeThree(last, body, plain) as Draft;
  merged.metadata.annotations = { ...merged.metadata.annotations, [LAST_APPLIED]: text };
  return merged;
}

export function withLastApplied(draft: Draft): Draft {
  const text = `${JSON.stringify({ ...draft, metadata: { annotations: {}, ...draft.metadata } })}\n`;
  return { ...draft, metadata: { ...draft.metadata, annotations: { ...draft.metadata.annotations, [LAST_APPLIED]: text } } };
}
