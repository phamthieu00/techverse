import type { Result } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import { parse as parseYaml, stringify } from 'yaml';
import { ApiError, notFound, type Draft } from '../cluster/api';
import { kindOf, resourceName } from '../cluster/kinds';
import type { KObject } from '../cluster/types';
import { clone } from '../cluster/units';
import { unified } from '../text';
import { KubectlError, type Call, type Verb } from './call';
import { describe } from './describe';
import { checkDraft, LAST_APPLIED, merge, mergeJson, parseManifests, patchJson, readDrafts, threeWay, withLastApplied, kustomize } from './manifest';
import { print, rowsOf, toYaml, type Look } from './output';
import { findOne, lookUp, targets } from './select';

/** The verbs that work on objects of any kind. */
const nameOf = (object: KObject): string => `${resourceName(object.kind)}/${object.metadata.name}`;
const note = (call: Call, kind: string, object: KObject): void => void call.lab.world.facts.add(`${kind}:${object.kind}/${object.metadata.namespace ?? ''}/${object.metadata.name}`);
const suffix = (call: Call): string => (call.dryRun === 'server' ? ' (server dry run)' : call.dryRun === 'client' ? ' (dry run)' : '');
const errorText = (error: ApiError): string => (error.reason === 'Invalid' ? `${error.message}\n` : `Error from server (${error.reason}): ${error.message}\n`);

const WATCH_SECONDS = 45;
const WATCH_NOTE = L(`The lab watched for ${WATCH_SECONDS} seconds. On a real terminal it would go on until Ctrl+C.`, `Bài lab đã theo dõi ${WATCH_SECONDS} giây. Trên terminal thật, lệnh này chạy tới khi bạn nhấn Ctrl+C.`);

const get: Verb = {
  usage: 'kubectl get (TYPE[/NAME] ...) [-o wide|yaml|json|name|jsonpath=…|custom-columns=…] [-l key=value] [-A] [-w]',
  examples: ['kubectl get pods -o wide', 'kubectl get deploy,rs,svc -n shop', "kubectl get pods -o jsonpath='{.items[*].metadata.name}'", 'kubectl get events --sort-by=.lastTimestamp'],
  value: 'output|o selector|l field-selector sort-by label-columns|L filename|f chunk-size',
  bool: 'all-namespaces|A watch|w watch-only show-labels no-headers ignore-not-found recursive|R show-managed-fields show-kind',
  run(call) {
    const { flags, cluster } = call;
    if (flags.list('filename').length > 0) {
      const objects = readDrafts(call).map(({ draft }) => findOne(cluster, call.kind(draft.kind), draft.metadata.name ?? '', draft.metadata.namespace ?? 'default'));
      return { out: print(call, objects.map((object) => ({ kind: call.kind(object.kind), objects: [object] })), objects.length === 1) };
    }
    const list = targets(call, call.args);
    for (const { kind } of list) call.lab.world.facts.add(`look:${kind.kind}:${!kind.namespaced ? '' : call.everywhere ? '*' : call.namespace}`);
    const found = list.map((target) => ({ target, ...lookUp(call, target) }));
    const errors = found.flatMap((entry) => entry.errors);
    const objects = found.flatMap((entry) => entry.objects);
    const single = list.length === 1 && list[0].names.length === 1;
    const err = flags.has('ignore-not-found') ? '' : errors.map(errorText).join('');
    const format = flags.value('output') ?? '';
    if (objects.length === 0) {
      if (err) return { err, code: 1 };
      if (['yaml', 'json'].includes(format)) return { out: print(call, [], false) };
      if (format !== '' && format !== 'wide') return {};
      const home = call.everywhere || list.every(({ kind }) => !kind.namespaced) ? '' : ` in ${call.namespace} namespace`;
      return { err: `No resources found${home}${home ? '.' : ''}\n` };
    }
    const out = print(call, mergeGroups(found.map(({ target, objects: entries }) => ({ kind: target.kind, objects: entries }))), single);
    if (!flags.has('watch') || !['', 'wide'].includes(format)) return { out, err, code: err ? 1 : 0 };

    // Watching: print a row again each time it reads differently.
    const look: Look = { wide: format === 'wide', namespaces: call.everywhere, headers: false };
    const rows = () =>
      list.flatMap((target) => {
        const { objects: now } = lookUp(call, target);
        const ages = rowsOf(cluster, target.kind.kind, now, look);
        return now.map((object, index) => ({ id: object.metadata.uid, cells: ages[index] }));
      });
    const seen = new Map(rows().map((row) => [row.id, watched(row.cells)]));
    const changes: string[][] = [];
    call.pass(WATCH_SECONDS, () => false, () => {
      for (const { id, cells } of rows()) {
        if (seen.get(id) === watched(cells)) continue;
        seen.set(id, watched(cells));
        changes.push(cells);
      }
    });
    const widths = out.split('\n')[0].split(/(?<=\S)\s{2,}(?=\S)/);
    const starts = widths.map((head) => out.indexOf(head));
    const text = changes.map((cells) => cells.map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(Math.max(cell.length + 3, (starts[index + 1] ?? 0) - (starts[index] ?? 0))))).join('') + '\n').join('');
    return { out: out + text, err, note: WATCH_NOTE };
  },
};
/** Ages move all the time; a watch only cares about the rest. */
const watched = (cells: string[]): string => cells.filter((cell) => !/^(\d+[smhdy])+$/.test(cell)).join(' ').replace(/\(\S+ ago\)/, '');

/** `get pod/a pod/b` is one table, not two. */
function mergeGroups(groups: { kind: ReturnType<Call['kind']>; objects: KObject[] }[]) {
  const out: typeof groups = [];
  for (const group of groups) {
    const same = out.find((entry) => entry.kind === group.kind);
    if (same) same.objects.push(...group.objects);
    else out.push({ ...group, objects: [...group.objects] });
  }
  return out;
}

const describeVerb: Verb = {
  usage: 'kubectl describe (TYPE [NAME] | TYPE/NAME) [-l key=value]',
  examples: ['kubectl describe pod api-7d9c6b5f4-x2x9k', 'kubectl describe node worker-1', 'kubectl describe deploy/api -n shop'],
  value: 'selector|l',
  bool: 'all-namespaces|A show-events',
  run(call) {
    const found = targets(call, call.args).map((target) => {
      const result = lookUp(call, target);
      // describe also takes the beginning of a name.
      const prefix = target.names[0];
      if (result.errors.length > 0 && target.names.length === 1) {
        const near = lookUp(call, { ...target, names: [] }).objects.filter((object) => object.metadata.name.startsWith(prefix));
        if (near.length > 0) return { objects: near, errors: [] };
      }
      return result;
    });
    const objects = found.flatMap((entry) => entry.objects);
    const errors = found.flatMap((entry) => entry.errors);
    for (const object of objects) note(call, 'describe', object);
    if (objects.length === 0 && errors.length === 0) return { err: `No resources found in ${call.namespace} namespace.\n` };
    return { out: objects.map((object) => describe(call.cluster, object)).join('\n\n'), err: errors.map(errorText).join(''), code: errors.length > 0 ? 1 : 0 };
  },
};

// --- Writing -------------------------------------------------------------------------------------------

/** Creates or updates one draft and says what became of it. */
function applyOne(call: Call, draft: Draft, source: string): { line: string; warning: string } {
  const { api } = call;
  const kind = call.kind(draft.kind);
  const live = api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
  const done = call.flags.has('server-side') ? 'serverside-applied' : undefined;
  try {
    if (!live) {
      call.authorize('create', kind.plural, draft.metadata.namespace);
      if (call.dryRun === 'none') api.create(withLastApplied(draft));
      else if (call.dryRun === 'server') api.admit(withLastApplied(draft) );
      return { line: `${resourceName(draft.kind)}/${draft.metadata.name} ${done ?? 'created'}${suffix(call)}`, warning: '' };
    }
    call.authorize('patch', kind.plural, draft.metadata.namespace);
    const warning = live.metadata.annotations?.[LAST_APPLIED] || done ? '' : `Warning: resource ${kind.plural}/${live.metadata.name} is missing the ${LAST_APPLIED} annotation which is required by kubectl apply. kubectl apply should only be used on resources created declaratively by either kubectl create --save-config or kubectl apply. The missing annotation will be patched automatically.\n`;
    const next = threeWay(live, draft);
    const same = (value: Draft | KObject) => JSON.stringify(api.admitUpdate({ ...value, metadata: { ...value.metadata, annotations: { ...value.metadata.annotations, [LAST_APPLIED]: '' } } } as unknown as Draft));
    const changed = same(next) !== same(live);
    if (call.dryRun === 'none') api.update(next);
    return { line: `${nameOf(live)} ${done ?? (changed ? 'configured' : 'unchanged')}${suffix(call)}`, warning };
  } catch (error) {
    if (error instanceof ApiError && error.reason !== 'Invalid') throw new ApiError(error.reason, `error when ${live ? 'applying patch' : 'creating'} "${source}": ${error.message}`);
    throw error;
  }
}

/** Runs through a list and collects errors, as kubectl does with several objects. */
function each<T>(items: readonly T[], work: (item: T) => { line: string; warning?: string }): Result {
  let [out, err] = ['', ''];
  let failed = false;
  for (const item of items) {
    try {
      const { line, warning } = work(item);
      out += line === '' ? '' : `${line}\n`;
      err += warning ?? '';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      failed = true;
      err += errorText(error);
    }
  }
  return { out, err, code: failed ? 1 : 0 };
}

const FILES = { value: 'filename|f kustomize|k output|o selector|l field-manager', bool: 'recursive|R dry-run validate server-side force prune all force-conflicts wait overwrite save-config record' };

const apply: Verb = {
  usage: 'kubectl apply (-f FILENAME | -k DIRECTORY) [--dry-run=server]',
  examples: ['kubectl apply -f api.yaml', 'kubectl apply -f k8s/', 'kubectl apply -k overlays/production', 'cat pod.yaml | kubectl apply -f -'],
  ...FILES,
  run(call) {
    if (call.args[0] === 'view-last-applied') {
      const [target] = targets(call, call.args.slice(1));
      const { objects } = lookUp(call, target);
      return { out: objects.map((object) => toYaml(JSON.parse(object.metadata.annotations?.[LAST_APPLIED] ?? '{}'))).join('---\n') };
    }
    if (call.args.length > 0) throw new KubectlError(`Unexpected args: [${call.args.join(' ')}]\nSee 'kubectl apply -h' for help and examples`);
    const drafts = readDrafts(call);
    if (call.flags.value('output') === 'yaml') return { out: drafts.map(({ draft }) => toYaml(call.dryRun === 'server' ? preview(call, draft) : draft)).join('---\n') };
    return each(drafts, ({ draft, source }) => applyOne(call, draft, source));
  },
};

function preview(call: Call, draft: Draft): KObject {
  const live = call.api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
  return live ? call.api.admitUpdate(threeWay(live, draft)) : call.api.admit(withLastApplied(draft));
}

const diff: Verb = {
  usage: 'kubectl diff (-f FILENAME | -k DIRECTORY)',
  examples: ['kubectl diff -f api.yaml', 'kubectl diff -k overlays/production'],
  ...FILES,
  run(call) {
    let out = '';
    for (const { draft } of readDrafts(call)) {
      const live = call.api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
      const strip = (object: KObject | undefined) => {
        if (!object) return '';
        const { status, ...body } = clone(object) as KObject & { status?: unknown };
        void status;
        delete body.metadata.annotations?.[LAST_APPLIED];
        if (body.metadata.annotations && Object.keys(body.metadata.annotations).length === 0) delete body.metadata.annotations;
        body.metadata = { ...body.metadata, resourceVersion: '', uid: '', creationTimestamp: '' };
        return toYaml(body);
      };
      const next = preview(call, draft);
      const name = `${(kindOf(draft.kind)?.apiVersion ?? 'v1').replace('/', '.')}.${draft.kind}.${draft.metadata.namespace ?? ''}.${draft.metadata.name}`;
      const text = unified(strip(live), strip(next), [`/tmp/LIVE-1/${name}`, `/tmp/MERGED-1/${name}`]);
      if (text) out += `diff -u -N /tmp/LIVE-1/${name} /tmp/MERGED-1/${name}\n${text}`;
    }
    return { out, code: out ? 1 : 0 };
  },
};

/** `kubectl create -f` and `kubectl replace -f`. */
export function createFromFiles(call: Call): Result {
  return each(readDrafts(call), ({ draft, source }) => {
    call.authorize('create', call.kind(draft.kind).plural, draft.metadata.namespace);
    try {
      if (call.dryRun === 'none') return { line: `${nameOf(call.api.create(draft))} created` };
      const object = call.dryRun === 'server' ? call.api.admit(draft) : (draft as unknown as KObject);
      return { line: call.flags.value('output') === 'yaml' ? toYaml(object).trimEnd() : `${nameOf(object)} created${suffix(call)}` };
    } catch (error) {
      if (error instanceof ApiError && error.reason !== 'Invalid') throw new ApiError(error.reason, `error when creating "${source}": ${error.message}`);
      throw error;
    }
  });
}

const replace: Verb = {
  usage: 'kubectl replace -f FILENAME [--force]',
  examples: ['kubectl replace -f api.yaml', 'kubectl replace --force -f pod.yaml'],
  ...FILES,
  run: (call) =>
    each(readDrafts(call), ({ draft }) => {
      const live = call.api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
      if (!live) throw notFound(draft.kind, draft.metadata.name ?? '');
      if (call.flags.has('force')) {
        call.api.delete(live, { force: true });
        call.api.create(draft);
        return { line: `${resourceName(draft.kind)} "${draft.metadata.name}" deleted\n${resourceName(draft.kind)}/${draft.metadata.name} replaced` };
      }
      call.api.update(draft);
      return { line: `${resourceName(draft.kind)}/${draft.metadata.name} replaced` };
    }),
};

const deleteVerb: Verb = {
  usage: 'kubectl delete (TYPE NAME | -f FILENAME | -l key=value | --all)',
  examples: ['kubectl delete pod api-7d9c6b5f4-x2x9k', 'kubectl delete -f api.yaml', 'kubectl delete pods -l app=worker', 'kubectl delete pod stuck --force --grace-period=0'],
  value: 'filename|f kustomize|k selector|l field-selector grace-period cascade timeout output|o',
  bool: 'all force now wait ignore-not-found all-namespaces|A recursive|R dry-run interactive|i',
  run(call) {
    const { flags, api, cluster } = call;
    let objects: KObject[] = [];
    let err = '';
    if (flags.list('filename').length + flags.list('kustomize').length > 0) {
      for (const { draft } of readDrafts(call)) {
        const live = api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
        if (live) objects.push(live);
        else if (!flags.has('ignore-not-found')) err += errorText(notFound(draft.kind, draft.metadata.name ?? ''));
      }
    } else {
      const list = targets(call, call.args);
      if (list.some((target) => target.names.length === 0) && !flags.has('all') && flags.value('selector') === undefined && flags.value('field-selector') === undefined) throw new KubectlError('resource(s) were provided, but no name was specified');
      for (const target of list) {
        const found = lookUp(call, target, 'delete');
        objects.push(...found.objects);
        if (!flags.has('ignore-not-found')) err += found.errors.map(errorText).join('');
      }
      if (objects.length === 0 && err === '') return { out: 'No resources found\n' };
    }
    objects = objects.filter((object) => {
      if (object.kind !== 'Namespace' || !['default', 'kube-system', 'kube-public'].includes(object.metadata.name)) return true;
      err += `Error from server (Forbidden): namespaces "${object.metadata.name}" is forbidden: this namespace may not be deleted\n`;
      return false;
    });
    const force = flags.has('force') || flags.value('grace-period') === '0';
    if (force && objects.some((object) => object.kind === 'Pod')) err = `Warning: Immediate deletion does not wait for confirmation that the running resource has been terminated. The resource may continue to run on the cluster indefinitely.\n${err}`;
    const out = objects.map((object) => `${resourceName(object.kind)} "${object.metadata.name}" ${force ? 'force ' : ''}deleted${object.metadata.namespace ? ` from ${object.metadata.namespace} namespace` : ''}${suffix(call)}\n`).join('');
    if (call.dryRun !== 'none') return { out, err, code: err ? 1 : 0 };
    for (const object of objects) {
      note(call, 'delete', object);
      if (object.kind === 'Pod' && object.metadata.annotations?.['kubernetes.io/config.mirror']) {
        // A mirror of a static pod comes back at once: only its file decides.
        const machine = cluster.machines.get((object as KObject & { spec: { nodeName: string } }).spec.nodeName);
        if (machine) machine.staticSeen = null;
        api.remove(object);
        continue;
      }
      api.delete(object, { force: force && object.kind === 'Pod', orphan: flags.value('cascade') === 'orphan' });
    }
    if (flags.value('wait') === 'false' || force) return { out, err, code: err && !force ? 1 : 0 };
    const gone = call.pass(90, () => objects.every((object) => api.get(object.kind, object.metadata.name, object.metadata.namespace)?.metadata.uid !== object.metadata.uid));
    return { out, err, code: err ? 1 : 0, ...(gone ? {} : { note: L('It has not gone after 90 seconds, so the lab stopped waiting. `kubectl get` with `-o yaml` shows a deletionTimestamp and, if something holds it back, the finalizers.', 'Sau 90 giây nó vẫn chưa biến mất nên bài lab thôi chờ. `kubectl get` kèm `-o yaml` sẽ cho thấy deletionTimestamp và finalizers, nếu có thứ gì đang giữ nó lại.') }) };
  },
};

const edit: Verb = {
  usage: 'kubectl edit (TYPE/NAME | TYPE NAME)',
  examples: ['kubectl edit deploy/api', 'kubectl edit configmap api-config -n shop'],
  value: 'output|o',
  bool: 'record save-config',
  run(call) {
    if (!call.ctx.tty) throw new KubectlError('unable to launch the editor "nano": no terminal');
    const [target] = targets(call, call.args);
    const { objects, errors } = lookUp(call, target);
    if (errors[0]) throw errors[0];
    const [object] = objects;
    if (!object || objects.length > 1) throw new KubectlError('the lab edits one object at a time: name it');
    call.authorize('update', target.kind.plural, object.metadata.namespace);
    const shown = clone(object);
    delete shown.metadata.annotations?.[LAST_APPLIED];
    const text = `# Please edit the object below. Lines beginning with a '#' will be ignored,\n# and an empty file will abort the edit. If an error occurs while saving this file will be\n# reopened with the relevant failures.\n#\n${toYaml(shown)}`;
    const read = (typed: string): Draft | null => {
      const [draft] = parseManifests(typed, 'edited file');
      if (!draft) return null;
      checkDraft(draft, 'edited file');
      const last = object.metadata.annotations?.[LAST_APPLIED];
      if (last) draft.metadata.annotations = { ...draft.metadata.annotations, [LAST_APPLIED]: last };
      return draft;
    };
    return {
      effect: {
        type: 'edit',
        path: `/tmp/kubectl-edit-${object.metadata.name}.yaml`,
        user: call.ctx.user,
        text,
        validate(typed) {
          try {
            const draft = read(typed);
            if (draft) call.api.admitUpdate(draft);
            return null;
          } catch (error) {
            return `error: ${(error as Error).message}`;
          }
        },
        submit(typed) {
          const draft = read(typed);
          if (!draft) return { out: 'Edit cancelled, no changes made.\n' };
          const { changed } = call.api.update(draft);
          return { out: changed ? `${nameOf(object)} edited\n` : 'Edit cancelled, no changes made.\n' };
        },
      },
    };
  },
};

const patch: Verb = {
  usage: "kubectl patch TYPE/NAME -p '{\"spec\":{…}}' [--type=strategic|merge|json]",
  examples: ['kubectl patch deploy api -p \'{"spec":{"replicas":4}}\'', "kubectl patch svc api --type=json -p '[{\"op\":\"replace\",\"path\":\"/spec/ports/0/targetPort\",\"value\":8080}]'", "kubectl patch pvc old-data --type=merge -p '{\"metadata\":{\"finalizers\":null}}'"],
  value: 'patch|p type patch-file output|o subresource',
  bool: 'dry-run record',
  run(call) {
    const { flags, ctx } = call;
    const text = flags.value('patch') ?? (flags.value('patch-file') ? ctx.host.fs.read(`${flags.value('patch-file')?.startsWith('/') ? '' : `${ctx.cwd}/`}${flags.value('patch-file')}`) : undefined);
    if (text === undefined) throw new KubectlError('must specify --patch or --patch-file containing the contents of the patch');
    let parsed: unknown;
    try {
      parsed = parseYaml(text);
    } catch (error) {
      throw new KubectlError(`unable to parse "${text.slice(0, 60)}": yaml: ${(error as Error).message.split('\n')[0]}`);
    }
    if (typeof parsed !== 'object' || parsed === null) throw new KubectlError(`unable to parse "${text.slice(0, 60)}": the patch is no object`);
    const type = flags.value('type') ?? 'strategic';
    if (!['strategic', 'merge', 'json'].includes(type)) throw new KubectlError(`--type must be one of [json merge strategic], not "${type}"`);
    return each(targets(call, call.args), (target) => {
      const { objects, errors } = lookUp(call, target, 'get');
      if (errors[0]) throw errors[0];
      call.authorize('patch', target.kind.plural, objects[0]?.metadata.namespace);
      return {
        line: objects
          .map((object) => {
            if (type === 'json' && !Array.isArray(parsed)) throw new KubectlError('unable to parse the patch: a JSON patch is a list of operations');
            const next = (type === 'json' ? patchJson(object, parsed as { op: string; path: string; value?: unknown }[]) : type === 'merge' ? mergeJson(object, parsed) : merge(object, parsed)) as Draft;
            checkDraft(next, 'patch');
            if (call.dryRun !== 'none') return `${nameOf(object)} patched${suffix(call)}`;
            const { changed } = call.api.update(next);
            return `${nameOf(object)} patched${changed ? '' : ' (no change)'}`;
          })
          .join('\n'),
      };
    });
  },
};

/** `label` and `annotate` differ only in the map they change. */
const mark = (field: 'labels' | 'annotations'): Verb => ({
  usage: `kubectl ${field === 'labels' ? 'label' : 'annotate'} TYPE NAME key=value … key- [--overwrite]`,
  examples: field === 'labels' ? ['kubectl label node worker-2 disk=ssd', 'kubectl label pod api-7d9c6b5f4-x2x9k app=quarantine --overwrite', 'kubectl label ns shop team-'] : ['kubectl annotate deploy/api kubernetes.io/change-cause="api 1.8.2: fix rounding" --overwrite'],
  value: 'selector|l output|o',
  bool: 'overwrite all all-namespaces|A dry-run list',
  run(call) {
    const at = call.args.findIndex((arg) => arg.includes('=') || (/-$/.test(arg) && !arg.includes('/')));
    if (at < 0) throw new KubectlError(`at least one ${field === 'labels' ? 'label' : 'annotation'} update is required`);
    const changes = call.args.slice(at);
    const verb = field === 'labels' ? 'labeled' : 'annotated';
    return each(targets(call, call.args.slice(0, at)), (target) => {
      const { objects, errors } = lookUp(call, target);
      if (errors[0]) throw errors[0];
      if (target.names.length === 0 && !call.flags.has('all') && call.flags.value('selector') === undefined) throw new KubectlError('resource(s) were provided, but no name was specified');
      call.authorize('patch', target.kind.plural, objects[0]?.metadata.namespace);
      return {
        line: objects
          .map((object) => {
            const next = clone(object);
            const map = { ...next.metadata[field] };
            let removed = false;
            for (const change of changes) {
              if (!change.includes('=')) {
                removed = delete map[change.slice(0, -1)];
                continue;
              }
              const [key, value] = [change.slice(0, change.indexOf('=')), change.slice(change.indexOf('=') + 1)];
              if (field === 'labels' && !/^([A-Za-z0-9]([-\w.]*[A-Za-z0-9])?)?$/.test(value)) throw new ApiError('Invalid', `The ${object.kind} "${object.metadata.name}" is invalid: metadata.labels: Invalid value: "${value}": a valid label must be an empty string or consist of alphanumeric characters, '-', '_' or '.', and must start and end with an alphanumeric character`);
              if (map[key] !== undefined && map[key] !== value && !call.flags.has('overwrite')) throw new KubectlError(`'${key}' already has a value (${map[key]}), and --overwrite is false`);
              map[key] = value;
            }
            next.metadata[field] = map;
            if (call.dryRun === 'none') call.api.update(next as unknown as Draft);
            return `${nameOf(object)} ${removed && changes.every((change) => !change.includes('=')) ? (field === 'labels' ? 'unlabeled' : 'annotated') : verb}${suffix(call)}`;
          })
          .join('\n'),
      };
    });
  },
});

const kustomizeVerb: Verb = {
  usage: 'kubectl kustomize DIRECTORY',
  examples: ['kubectl kustomize overlays/production'],
  local: true,
  run: (call) => ({ out: kustomize(call.ctx, call.args[0] ?? '.').map((draft) => stringify(draft, { lineWidth: 0 })).join('---\n') }),
};

export const RESOURCE_VERBS: Record<string, Verb> = { get, describe: describeVerb, apply, diff, replace, delete: deleteVerb, edit, patch, label: mark('labels'), annotate: mark('annotations'), kustomize: kustomizeVerb };
