import type { Result } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import type { Draft } from '../cluster/api';
import { CAUSE, isRolledOut, revisionOf, templateKey } from '../cluster/controllers';
import { resourceName } from '../cluster/kinds';
import type { Container, DaemonSet, Deployment, KObject, PodTemplate, StatefulSet } from '../cluster/types';
import { clone, iso } from '../cluster/units';
import { seconds } from '../text';
import { KubectlError, table, type Call, type Verb } from './call';
import { pairsOf } from './create';
import { describe } from './describe';
import { lookUp, targets } from './select';

/** Changing what runs: images, variables, replicas, and the whole life of a rollout. */
export type Rollable = Deployment | StatefulSet | DaemonSet;
const nameOf = (object: KObject): string => `${resourceName(object.kind)}/${object.metadata.name}`;

function workloads(call: Call, args: readonly string[], kinds: readonly string[], what: string): (KObject & { spec: { template: PodTemplate; replicas?: number } })[] {
  const out: KObject[] = [];
  for (const target of targets(call, args)) {
    const { objects, errors } = lookUp(call, target);
    if (errors[0]) throw errors[0];
    if (target.names.length === 0 && !call.flags.has('all') && call.flags.value('selector') === undefined) throw new KubectlError('resource(s) were provided, but no name was specified');
    if (!kinds.includes(target.kind.kind)) throw new KubectlError(`${what}: ${target.kind.plural} are not supported`);
    out.push(...objects);
  }
  return out as (KObject & { spec: { template: PodTemplate } })[];
}

/** Writes a changed copy and says what happened to it. */
function change(call: Call, object: KObject, verb: string, edit: (next: KObject & { spec: { template: PodTemplate; replicas?: number } }) => void): string {
  const next = clone(object) as KObject & { spec: { template: PodTemplate } };
  edit(next);
  call.authorize('patch', call.kind(object.kind).plural, object.metadata.namespace);
  if (call.dryRun === 'client') return `${nameOf(object)} ${verb} (dry run)\n`;
  if (call.dryRun === 'server') call.api.admitUpdate(next as unknown as Draft);
  else if (!call.api.update(next as unknown as Draft).changed) return '';
  return `${nameOf(object)} ${verb}${call.dryRun === 'server' ? ' (server dry run)' : ''}\n`;
}

const SCALABLE = ['Deployment', 'ReplicaSet', 'StatefulSet'];
const TEMPLATED = ['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet'];

const scale: Verb = {
  usage: 'kubectl scale (TYPE NAME | TYPE/NAME) --replicas=COUNT [--current-replicas=COUNT]',
  examples: ['kubectl scale deploy/web --replicas=5', 'kubectl scale --replicas=0 deploy/worker'],
  value: 'replicas current-replicas selector|l timeout output|o',
  bool: 'all dry-run record',
  run(call) {
    const count = call.flags.value('replicas');
    if (count === undefined) throw new KubectlError('required flag(s) "replicas" not set');
    if (!/^\d+$/.test(count)) throw new KubectlError(`The --replicas=COUNT flag is required, and COUNT must be greater than or equal to 0`);
    const expected = call.flags.value('current-replicas');
    return {
      out: workloads(call, call.args, SCALABLE, 'cannot scale')
        .map((object) => {
          if (expected !== undefined && object.spec.replicas !== Number(expected)) throw new KubectlError(`Expected replicas to be ${expected}, was ${object.spec.replicas}`);
          change(call, object, 'scaled', (next) => void (next.spec.replicas = Number(count)));
          return `${nameOf(object)} scaled\n`;
        })
        .join(''),
    };
  },
};

const set: Verb = {
  usage: 'kubectl set (image|env|resources|serviceaccount|selector) TYPE/NAME …',
  examples: ['kubectl set image deploy/api api=registry.paperboat.example/shop/api:1.8.2', 'kubectl set env deploy/api LOG_LEVEL=debug', 'kubectl set env deploy/api --list', 'kubectl set resources deploy/api --limits=memory=512Mi --requests=cpu=250m'],
  value: 'containers|c limits requests from prefix selector|l output|o keys',
  bool: 'all list overwrite dry-run record resolve local',
  run(call) {
    const [what, ...args] = call.args;
    const wanted = (container: Container) => {
      const only = call.flags.value('containers');
      return only === undefined || only === '*' || only.split(',').includes(container.name);
    };
    const cut = args.findIndex((arg) => /^[\w.*-]+=/.test(arg) || (what === 'env' && /-$/.test(arg)));
    const [names, changes] = cut < 0 ? [args, []] : [args.slice(0, cut), args.slice(cut)];
    if (what === 'image') {
      if (changes.length === 0) throw new KubectlError('at least one image update is required');
      const list = workloads(call, names, [...TEMPLATED, 'CronJob', 'Pod'], 'cannot set an image');
      return {
        out: list
          .map((object) =>
            change(call, object, 'image updated', (next) => {
              const spec = specOf(next);
              for (const entry of changes) {
                const [name, image] = [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)];
                const hits = [...spec.containers, ...(spec.initContainers ?? [])].filter((container) => name === '*' || container.name === name);
                if (hits.length === 0) throw new KubectlError(`unable to find container named "${name}"`);
                for (const container of hits) container.image = image;
              }
            }),
          )
          .join(''),
      };
    }
    if (what === 'env') {
      const list = workloads(call, names, [...TEMPLATED, 'CronJob'], 'cannot set variables');
      if (call.flags.has('list')) {
        return { out: list.map((object) => specOf(object).containers.map((container) => `# ${call.kind(object.kind).plural} ${object.metadata.name}, container ${container.name}\n${[...(container.envFrom ?? []).map((entry) => `# all of ${entry.configMapRef ? `configmap ${entry.configMapRef.name}` : `secret ${entry.secretRef?.name}`}`), ...(container.env ?? []).map((entry) => (entry.valueFrom ? `# ${entry.name} from ${entry.valueFrom.secretKeyRef ? `secret ${entry.valueFrom.secretKeyRef.name}, key ${entry.valueFrom.secretKeyRef.key}` : entry.valueFrom.configMapKeyRef ? `configmap ${entry.valueFrom.configMapKeyRef.name}, key ${entry.valueFrom.configMapKeyRef.key}` : `field path ${entry.valueFrom.fieldRef?.fieldPath}`}` : `${entry.name}=${entry.value ?? ''}`))].join('\n')}\n`).join('')).join('') };
      }
      const from = call.flags.value('from');
      if (changes.length === 0 && !from) throw new KubectlError('at least one environment variable must be provided');
      return {
        out: list
          .map((object) =>
            change(call, object, 'env updated', (next) => {
              for (const container of specOf(next).containers.filter(wanted)) {
                const env = [...(container.env ?? [])];
                const put = (entry: NonNullable<Container['env']>[number]) => {
                  const at = env.findIndex((known) => known.name === entry.name);
                  if (at >= 0) env[at] = entry;
                  else env.push(entry);
                };
                if (from) {
                  const [type, source] = from.split('/');
                  const kind = call.kind(type).kind as 'ConfigMap' | 'Secret';
                  const found = call.api.get(kind, source, call.namespace);
                  if (!found) throw new KubectlError(`${type} "${source}" not found`);
                  const only = call.flags.value('keys')?.split(',');
                  for (const key of Object.keys(found.data ?? {})) if (!only || only.includes(key)) put({ name: `${call.flags.value('prefix') ?? ''}${key.replace(/[^\w]/g, '_').toUpperCase()}`, valueFrom: { [kind === 'Secret' ? 'secretKeyRef' : 'configMapKeyRef']: { name: source, key } } });
                }
                for (const entry of changes) {
                  if (!entry.includes('=')) {
                    const at = env.findIndex((known) => known.name === entry.slice(0, -1));
                    if (at >= 0) env.splice(at, 1);
                  } else put({ name: entry.slice(0, entry.indexOf('=')), value: entry.slice(entry.indexOf('=') + 1) });
                }
                if (env.length > 0) container.env = env;
                else delete container.env;
              }
            }),
          )
          .join(''),
      };
    }
    if (what === 'resources') {
      const [limits, requests] = [call.flags.value('limits'), call.flags.value('requests')];
      if (limits === undefined && requests === undefined) throw new KubectlError('you must specify an update to requests or limits (in the form of --requests/--limits)');
      return {
        out: workloads(call, args, TEMPLATED, 'cannot set resources')
          .map((object) =>
            change(call, object, 'resource requirements updated', (next) => {
              for (const container of specOf(next).containers.filter(wanted)) container.resources = { ...container.resources, ...(limits !== undefined ? { limits: { ...container.resources?.limits, ...pairsOf(limits) } } : {}), ...(requests !== undefined ? { requests: { ...container.resources?.requests, ...pairsOf(requests) } } : {}) };
            }),
          )
          .join(''),
      };
    }
    if (what === 'serviceaccount' || what === 'sa') {
      const account = args[args.length - 1];
      return { out: workloads(call, args.slice(0, -1), TEMPLATED, 'cannot set a service account').map((object) => change(call, object, 'serviceaccount updated', (next) => void (specOf(next).serviceAccountName = account))).join('') };
    }
    if (what === 'selector') {
      const pairs = args[args.length - 1];
      const { objects, errors } = lookUp(call, targets(call, args.slice(0, -1))[0]);
      if (errors[0]) throw errors[0];
      return { out: objects.map((object) => change(call, object, 'selector updated', (next) => void ((next.spec as unknown as { selector: Record<string, string> }).selector = pairsOf(pairs)))).join('') };
    }
    throw new KubectlError(`unknown subcommand "${what ?? ''}" for set. Use image, env, resources, serviceaccount or selector.`);
  },
};

function specOf(object: KObject): PodTemplate['spec'] {
  const { spec } = object as unknown as { spec: { template?: PodTemplate; jobTemplate?: { spec: { template: PodTemplate } }; containers?: Container[] } };
  return spec.template?.spec ?? spec.jobTemplate?.spec.template.spec ?? (spec as unknown as PodTemplate['spec']);
}

// --- Rollouts --------------------------------------------------------------------------------------------

/** What `rollout status` says at the moment, and whether that is the end of it. */
export function progress(call: Call, object: Rollable): { text: string; done: boolean; failed?: string } {
  const { name, namespace } = object.metadata;
  if (object.kind === 'Deployment') {
    const { spec, status } = object;
    if (spec.paused) return { text: `Waiting for deployment "${name}" rollout to finish: ${status.updatedReplicas} out of ${spec.replicas} new replicas have been updated...`, done: false };
    if (status.conditions.some((condition) => condition.type === 'Progressing' && condition.reason === 'ProgressDeadlineExceeded')) return { text: '', done: false, failed: `deployment "${name}" exceeded its progress deadline` };
    if (isRolledOut(object)) return { text: `deployment "${name}" successfully rolled out`, done: true };
    if (status.observedGeneration !== object.metadata.generation) return { text: `Waiting for deployment spec update to be observed...`, done: false };
    if (status.updatedReplicas < spec.replicas) return { text: `Waiting for deployment "${name}" rollout to finish: ${status.updatedReplicas} out of ${spec.replicas} new replicas have been updated...`, done: false };
    if (status.replicas > status.updatedReplicas) return { text: `Waiting for deployment "${name}" rollout to finish: ${status.replicas - status.updatedReplicas} old replicas are pending termination...`, done: false };
    return { text: `Waiting for deployment "${name}" rollout to finish: ${status.availableReplicas} of ${status.updatedReplicas} updated replicas are available...`, done: false };
  }
  const pods = call.api.list('Pod', namespace).filter((pod) => pod.metadata.ownerReferences?.some((owner) => owner.uid === object.metadata.uid));
  if (object.kind === 'StatefulSet') {
    const { spec, status } = object;
    const from = spec.updateStrategy?.rollingUpdate?.partition ?? 0;
    if (status.readyReplicas < spec.replicas || pods.length < spec.replicas) return { text: `Waiting for ${spec.replicas - status.readyReplicas} pods to be ready...`, done: false };
    if (status.updatedReplicas < spec.replicas - from) return { text: `Waiting for statefulset rolling update to complete ${status.updatedReplicas} pods at revision ${status.updateRevision}...`, done: false };
    return { text: from > 0 ? `partitioned roll out complete: ${status.updatedReplicas} new pods have been updated...` : `statefulset rolling update complete ${status.updatedReplicas} pods at revision ${status.updateRevision}...`, done: true };
  }
  const { status } = object;
  if (status.updatedNumberScheduled < status.desiredNumberScheduled) return { text: `Waiting for daemon set "${name}" rollout to finish: ${status.updatedNumberScheduled} out of ${status.desiredNumberScheduled} new pods have been updated...`, done: false };
  if (status.numberAvailable < status.desiredNumberScheduled) return { text: `Waiting for daemon set "${name}" rollout to finish: ${status.numberAvailable} of ${status.desiredNumberScheduled} updated pods are available...`, done: false };
  return { text: `daemon set "${name}" successfully rolled out`, done: true };
}

interface Past {
  revision: number;
  template: PodTemplate;
  cause?: string;
}

/** The revisions of a workload, oldest first. */
function history(call: Call, object: Rollable): Past[] {
  if (object.kind !== 'Deployment') return [...(call.cluster.revisions.get(object.metadata.uid) ?? [])].sort((a, b) => a.revision - b.revision);
  return call.api
    .ownedBy('ReplicaSet', object)
    .map((owned): Past => {
      const template = clone(owned.spec.template);
      delete template.metadata?.labels?.['pod-template-hash'];
      const cause = owned.metadata.annotations?.[CAUSE];
      return { revision: revisionOf(owned), template, ...(cause ? { cause } : {}) };
    })
    .sort((a, b) => a.revision - b.revision);
}

const STATUS_LIMIT = 900;

const rollout: Verb = {
  usage: 'kubectl rollout (status|history|undo|restart|pause|resume) TYPE/NAME',
  examples: ['kubectl rollout status deploy/api', 'kubectl rollout history deploy/api --revision=2', 'kubectl rollout undo deploy/api', 'kubectl rollout undo deploy/api --to-revision=3', 'kubectl rollout restart deploy/api'],
  value: 'revision to-revision timeout selector|l output|o',
  bool: 'watch|w all dry-run',
  run(call): Result {
    const [what, ...args] = call.args;
    const names = ['status', 'history', 'undo', 'restart', 'pause', 'resume'];
    if (!what || !names.includes(what)) throw new KubectlError(`unknown rollout command "${what ?? ''}". Use ${names.join(', ')}.`);
    const list = workloads(call, args, ['Deployment', 'StatefulSet', 'DaemonSet'], `no ${what} viewer has been implemented`) as unknown as Rollable[];
    if (list.length === 0) throw new KubectlError('no objects passed to rollout');
    if (what === 'status') return status(call, list[0]);
    if (what === 'history') return { out: list.map((object) => showHistory(call, object)).join('\n') };
    const deployments = (verb: string) => {
      const other = list.find((object) => object.kind !== 'Deployment');
      if (other) throw new KubectlError(`${call.kind(other.kind).plural}.apps "${other.metadata.name}" ${verb} is not supported`);
      return list as Deployment[];
    };
    if (what === 'pause' || what === 'resume') {
      return {
        out: deployments(what === 'pause' ? 'pausing' : 'resuming')
          .map((object) => {
            if (Boolean(object.spec.paused) === (what === 'pause')) throw new KubectlError(`${call.kind('deployment').plural}.apps "${object.metadata.name}" ${what === 'pause' ? 'is already paused' : 'is not paused'}`);
            return change(call, object, `${what}d`, (next) => void ((next as unknown as Deployment).spec.paused = what === 'pause'));
          })
          .join(''),
      };
    }
    if (what === 'restart') {
      return {
        out: list
          .map((object) => {
            if (object.kind === 'Deployment' && object.spec.paused) throw new KubectlError(`deployments.apps "${object.metadata.name}" can't restart paused deployment (run rollout resume first)`);
            return change(call, object, 'restarted', (next) => {
              const { template } = next.spec;
              template.metadata = { ...template.metadata, annotations: { ...template.metadata?.annotations, 'kubectl.kubernetes.io/restartedAt': iso(call.cluster.now) } };
            });
          })
          .join(''),
      };
    }
    return { out: list.map((object) => undo(call, object)).join('') };
  },
};

function status(call: Call, object: Rollable): Result {
  const limit = seconds(call.flags.value('timeout') ?? '0');
  const lines: string[] = [];
  let state = progress(call, object);
  const say = () => {
    state = progress(call, object);
    if (state.text !== '' && state.text !== lines.at(-1)) lines.push(state.text);
  };
  say();
  if (call.flags.value('watch') !== 'false') call.pass(limit > 0 ? limit : STATUS_LIMIT, () => state.done || state.failed !== undefined, say);
  const out = lines.map((line) => `${line}\n`).join('');
  if (state.failed) return { out, err: `error: ${state.failed}\n`, code: 1 };
  if (state.done || call.flags.value('watch') === 'false') return { out };
  if (limit > 0) return { out, err: 'error: timed out waiting for the condition\n', code: 1 };
  return { out, code: 1, note: L('The rollout stands still, so the lab stopped waiting. Look at the new pods to see why.', 'Rollout đứng yên nên bài lab thôi chờ. Hãy xem các pod mới để biết lý do.') };
}

function showHistory(call: Call, object: Rollable): string {
  const past = history(call, object);
  const wanted = call.flags.value('revision');
  if (wanted !== undefined && wanted !== '0') {
    const found = past.find((entry) => entry.revision === Number(wanted));
    if (!found) throw new KubectlError(`unable to find the specified revision`);
    const text = describe(call.cluster, { ...object, spec: { ...object.spec, template: found.template } } as unknown as KObject);
    const template = /Pod Template:\n([\s\S]*?)\n(?=\S)/.exec(text)?.[1] ?? '';
    return `${nameOf(object)} with revision #${wanted}\nPod Template:\n${template}\n`;
  }
  return `${nameOf(object)} \n${table([['REVISION', 'CHANGE-CAUSE'], ...past.map((entry) => [String(entry.revision), entry.cause ?? '<none>'])], 2)}`;
}

function undo(call: Call, object: Rollable): string {
  if (object.kind === 'Deployment' && object.spec.paused) throw new KubectlError(`you cannot rollback a paused deployment; resume it first with 'kubectl rollout resume' and try again`);
  const past = history(call, object);
  const wanted = Number(call.flags.value('to-revision') ?? 0);
  const current = past.find((entry) => templateKey(entry.template) === templateKey(object.spec.template));
  const target = wanted > 0 ? past.find((entry) => entry.revision === wanted) : past.filter((entry) => entry !== current).at(-1);
  if (!target) throw new KubectlError(wanted > 0 ? `unable to find specified revision ${wanted} in history` : `no rollout history found for ${object.kind.toLowerCase()} "${object.metadata.name}"`);
  if (target === current) return `${nameOf(object)} skipped rollback (current template already matches revision ${target.revision})\n`;
  if (call.dryRun !== 'none') return `${nameOf(object)} Pod Template:\n  Image: ${target.template.spec.containers.map((container) => container.image).join(', ')} (dry run)\n`;
  change(call, object, 'rolled back', (next) => {
    next.spec.template = clone(target.template);
    // The reason of the old revision comes back with it.
    const annotations = { ...next.metadata.annotations };
    if (target.cause) annotations[CAUSE] = target.cause;
    else delete annotations[CAUSE];
    next.metadata.annotations = annotations;
  });
  return `${nameOf(object)} rolled back\n`;
}

export const WORKLOAD_VERBS: Record<string, Verb> = { scale, set, rollout };
