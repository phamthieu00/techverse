import type { Result } from '@techverse/practice-room';
import { ApiError } from '../cluster/api';
import { VERSION } from '../cluster/cluster';
import { KINDS } from '../cluster/kinds';
import { explainPath, purposeOf, typeName } from '../cluster/schema';
import type { Node, Pod, Taint } from '../cluster/types';
import { seconds } from '../text';
import { KubectlError, table, writeConfig, type Call, type Verb } from './call';
import { budget, toYaml } from './output';
import { allowed } from './rbac';
import { lookUp } from './select';

/** Nodes, access, configuration, and what the API itself has to say. */
function nodesNamed(call: Call, names: readonly string[]): Node[] {
  if (names.length === 0 && call.flags.value('selector') === undefined) throw new KubectlError('USAGE: name at least one node, or select some with -l');
  const { objects, errors } = lookUp(call, { kind: call.kind('node'), names: names.map((name) => name.replace(/^nodes?\//, '')) });
  if (errors[0]) throw errors[0];
  return objects as Node[];
}

function setCordon(call: Call, node: Node, off: boolean): string {
  if (Boolean(node.spec.unschedulable) === off) return `node/${node.metadata.name} already ${off ? 'cordoned' : 'uncordoned'}\n`;
  call.authorize('patch', 'nodes', undefined);
  if (off) node.spec.unschedulable = true;
  else delete node.spec.unschedulable;
  const key = 'node.kubernetes.io/unschedulable';
  const taints = (node.spec.taints ?? []).filter((taint) => taint.key !== key);
  node.spec.taints = off ? [...taints, { key, effect: 'NoSchedule' }] : taints;
  call.api.touch(node);
  call.api.event(node, 'Normal', off ? 'NodeNotSchedulable' : 'NodeSchedulable', `Node ${node.metadata.name} status is now: ${off ? 'NodeNotSchedulable' : 'NodeSchedulable'}`, 'kubelet');
  return `node/${node.metadata.name} ${off ? 'cordoned' : 'uncordoned'}\n`;
}

/** Asks the API to remove a pod without breaking its disruption budget. */
export function evictPod(call: Call, pod: Pod): void {
  const { api, cluster } = call;
  for (const pdb of api.list('PodDisruptionBudget', pod.metadata.namespace)) {
    if (!api.podsOf(pdb.metadata.namespace, pdb.spec.selector.matchLabels).includes(pod)) continue;
    const { allowed: spare, needed, healthy } = budget(cluster, pdb);
    if (spare > 0 || !cluster.isReady(pod)) continue;
    throw new ApiError('TooManyRequests', `Cannot evict pod as it would violate the pod's disruption budget.\nThe disruption budget ${pdb.metadata.name} needs ${needed} healthy pods and has ${healthy} currently`);
  }
  api.event(pod, 'Normal', 'Evicted', 'Evicted by kubectl drain', 'kubectl');
  api.delete(pod);
}

const DRAIN_LIMIT = 150;

const drain: Verb = {
  usage: 'kubectl drain NODE --ignore-daemonsets [--delete-emptydir-data] [--force] [--timeout=2m]',
  examples: ['kubectl drain worker-2 --ignore-daemonsets --delete-emptydir-data'],
  value: 'selector|l timeout grace-period pod-selector skip-wait-for-delete-timeout',
  bool: 'ignore-daemonsets delete-emptydir-data force dry-run disable-eviction',
  run(call): Result {
    const { flags, cluster, api } = call;
    let [out, err] = ['', ''];
    for (const node of nodesNamed(call, call.args)) {
      const { name } = node.metadata;
      out += setCordon(call, node, true);
      const pods = cluster.podsOn(name).filter((pod) => !pod.metadata.annotations?.['kubernetes.io/config.mirror']);
      const daemons = pods.filter((pod) => pod.metadata.ownerReferences?.[0]?.kind === 'DaemonSet');
      const rest = pods.filter((pod) => !daemons.includes(pod));
      const done = (pod: Pod) => pod.status.phase === 'Succeeded' || pod.status.phase === 'Failed';
      const local = rest.filter((pod) => !done(pod) && pod.spec.volumes?.some((volume) => volume.emptyDir));
      const bare = rest.filter((pod) => !done(pod) && !pod.metadata.ownerReferences?.length);
      const show = (list: Pod[]) => list.map((pod) => `${pod.metadata.namespace}/${pod.metadata.name}`).join(', ');
      const problems = [
        ...(daemons.length > 0 && !flags.has('ignore-daemonsets') ? [`cannot delete DaemonSet-managed Pods (use --ignore-daemonsets to ignore): ${show(daemons)}`] : []),
        ...(local.length > 0 && !flags.has('delete-emptydir-data') ? [`cannot delete Pods with local storage (use --delete-emptydir-data to override): ${show(local)}`] : []),
        ...(bare.length > 0 && !flags.has('force') ? [`cannot delete Pods that declare no controller (use --force to override): ${show(bare)}`] : []),
      ];
      if (problems.length > 0) return { out, err: `${err}error: unable to drain node "${name}" due to error: ${problems.length > 1 ? `[${problems.join(', ')}]` : problems[0]}, continuing command...\nThere are pending nodes to be drained:\n ${name}\n${problems.join('\n')}\n`, code: 1 };
      if (daemons.length > 0) err += `Warning: ignoring DaemonSet-managed Pods: ${show(daemons)}\n`;
      if (call.dryRun !== 'none') {
        out += rest.map((pod) => `evicting pod ${pod.metadata.namespace}/${pod.metadata.name} (dry run)\n`).join('');
        continue;
      }
      const limit = flags.value('timeout') ? seconds(flags.value('timeout') ?? '') || DRAIN_LIMIT : DRAIN_LIMIT;
      const waiting = new Set(rest);
      const told = new Set<string>();
      const alive = (pod: Pod) => api.get('Pod', pod.metadata.name, pod.metadata.namespace)?.metadata.uid === pod.metadata.uid;
      for (const pod of rest) out += `evicting pod ${pod.metadata.namespace}/${pod.metadata.name}\n`;
      let tick = 0;
      const step = () => {
        for (const pod of [...waiting]) {
          if (!alive(pod)) {
            waiting.delete(pod);
            out += `pod/${pod.metadata.name} evicted\n`;
          } else if (!pod.metadata.deletionTimestamp && tick % 5 === 0) {
            try {
              evictPod(call, pod);
            } catch (error) {
              if (!(error instanceof ApiError)) throw error;
              if (!told.has(pod.metadata.uid)) err += `error when evicting pods/"${pod.metadata.name}" -n "${pod.metadata.namespace}" (will retry after 5s): ${error.message.split('\n')[0]}\n`;
              told.add(pod.metadata.uid);
            }
          }
        }
        tick++;
      };
      step();
      const finished = call.pass(limit, () => waiting.size === 0, step);
      if (!finished) return { out, err: `${err}error: unable to drain node "${name}" due to error: [${[...waiting].map((pod) => `error when waiting for pod "${pod.metadata.name}" in namespace "${pod.metadata.namespace}" to terminate: global timeout reached: ${limit}s`).join(', ')}], continuing command...\nThere are pending nodes to be drained:\n ${name}\n`, code: 1 };
      out += `node/${name} drained\n`;
    }
    return { out, err };
  },
};

const cordon = (off: boolean): Verb => ({
  usage: `kubectl ${off ? 'cordon' : 'uncordon'} NODE`,
  examples: [`kubectl ${off ? 'cordon' : 'uncordon'} worker-2`],
  value: 'selector|l',
  bool: 'dry-run',
  run: (call) => ({ out: nodesNamed(call, call.args).map((node) => setCordon(call, node, off)).join('') }),
});

const taint: Verb = {
  usage: 'kubectl taint nodes NODE key=value:Effect | key:Effect- | key-',
  examples: ['kubectl taint nodes worker-4 dedicated=batch:NoSchedule', 'kubectl taint nodes worker-4 dedicated-'],
  value: 'selector|l',
  bool: 'overwrite all dry-run',
  run(call) {
    const [type, ...rest] = call.args;
    if (!type || !/^(no|nodes?)(\/|$)/.test(type)) throw new KubectlError('resource type must be specified: kubectl taint nodes NODE KEY=VALUE:EFFECT');
    const at = rest.findIndex((arg) => /[=:]|-$/.test(arg) && !call.cluster.machines.has(arg));
    const names = type.includes('/') ? [type.split('/')[1]] : rest.slice(0, at < 0 ? undefined : at);
    const changes = type.includes('/') ? rest : at < 0 ? [] : rest.slice(at);
    if (changes.length === 0) throw new KubectlError('at least one taint update is required');
    let out = '';
    for (const node of nodesNamed(call, call.flags.has('all') ? [...call.cluster.machines.keys()] : names)) {
      let taints: Taint[] = [...(node.spec.taints ?? [])];
      let gone = false;
      for (const change of changes) {
        if (change.endsWith('-')) {
          const [key, effect] = change.slice(0, -1).split(':');
          const bare = key.split('=')[0];
          const left = taints.filter((entry) => entry.key !== bare || (effect !== undefined && entry.effect !== effect));
          if (left.length === taints.length) throw new KubectlError(`taint "${change.slice(0, -1)}" not found`);
          taints = left;
          gone = true;
          continue;
        }
        const match = /^([\w./-]+)(?:=([\w.-]*))?:(\w+)$/.exec(change);
        if (!match || !['NoSchedule', 'PreferNoSchedule', 'NoExecute'].includes(match[3])) throw new KubectlError(match ? `invalid taint effect: ${match[3]}, unsupported taint effect` : `invalid taint spec: ${change}`);
        const next = { key: match[1], ...(match[2] !== undefined ? { value: match[2] } : {}), effect: match[3] };
        if (taints.some((entry) => entry.key === next.key && entry.effect === next.effect) && !call.flags.has('overwrite')) throw new KubectlError(`node ${node.metadata.name} already has ${next.key} taint(s) with same effect(s) and --overwrite is false`);
        taints = [...taints.filter((entry) => entry.key !== next.key || entry.effect !== next.effect), next];
      }
      node.spec.taints = taints;
      call.api.touch(node);
      out += `node/${node.metadata.name} ${gone ? 'untainted' : 'tainted'}\n`;
    }
    return { out };
  },
};

// --- Access ------------------------------------------------------------------------------------------------

const auth: Verb = {
  usage: 'kubectl auth (can-i VERB RESOURCE | whoami) [--as=system:serviceaccount:NAMESPACE:NAME]',
  examples: ['kubectl auth can-i delete pods', 'kubectl auth can-i update deployments --as=system:serviceaccount:shop:deployer', 'kubectl auth can-i --list --as=system:serviceaccount:shop:deployer'],
  value: 'subresource output|o',
  bool: 'list all-namespaces|A quiet|q',
  run(call) {
    const [what, verb, resource] = call.args;
    if (what === 'whoami') return { out: table([['ATTRIBUTE', 'VALUE'], ['Username', call.user], ['Groups', '[system:authenticated]']]) };
    if (what !== 'can-i') throw new KubectlError(`unknown auth command "${what ?? ''}". Use can-i or whoami.`);
    if (call.flags.has('list')) {
      const verbs = ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'];
      const rows = [...KINDS.map((kind) => kind.plural), 'pods/log', 'pods/exec'].flatMap((plural) => {
        const granted = verbs.filter((entry) => allowed(call.cluster, call.user, entry, plural, call.namespace));
        return granted.length > 0 ? [[plural, '[]', '[]', `[${granted.join(' ')}]`]] : [];
      });
      return { out: table([['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'], ...rows]) };
    }
    if (!verb || !resource) throw new KubectlError('you must specify two arguments: verb resource or verb resource/resourceName.');
    const [plain, name] = resource.split('/');
    const full = call.flags.value('subresource') ? `${plain}/${call.flags.value('subresource')}` : ['log', 'exec', 'scale', 'portforward'].includes(name ?? '') ? resource : plain;
    call.lab.world.facts.add(`can-i:${call.user}:${verb}:${full}`);
    const yes = verb === '*' || plain === '*' ? allowed(call.cluster, call.user, verb, plain, call.namespace) : (call.kind(plain), allowed(call.cluster, call.user, verb, full, call.namespace));
    return { out: call.flags.has('quiet') ? '' : yes ? 'yes\n' : 'no\n', code: yes ? 0 : 1 };
  },
};

const config: Verb = {
  usage: 'kubectl config (get-contexts|current-context|use-context NAME|set-context|view)',
  examples: ['kubectl config get-contexts', 'kubectl config use-context staging', 'kubectl config set-context --current --namespace=monitoring'],
  value: 'output|o',
  bool: 'current minify raw',
  local: true,
  run(call) {
    const { config: file, flags, ctx } = call;
    const [what, name] = call.args;
    const known = (wanted: string | undefined) => {
      const found = file.contexts.find((entry) => entry.name === wanted);
      if (!found) throw new KubectlError(`no context exists with the name: "${wanted ?? ''}"`);
      return found;
    };
    switch (what) {
      case 'current-context':
        if (!file['current-context']) throw new KubectlError('current-context is not set');
        return { out: `${file['current-context']}\n` };
      case 'get-contexts':
        if (flags.value('output') === 'name') return { out: file.contexts.map((entry) => `${entry.name}\n`).join('') };
        return { out: table([['CURRENT', 'NAME', 'CLUSTER', 'AUTHINFO', 'NAMESPACE'], ...file.contexts.map((entry) => [entry.name === file['current-context'] ? '*' : '', entry.name, entry.context.cluster, entry.context.user, entry.context.namespace ?? ''])]) };
      case 'get-clusters':
        return { out: `NAME\n${file.clusters.map((entry) => `${entry.name}\n`).join('')}` };
      case 'use-context':
      case 'use':
        known(name);
        writeConfig(ctx, { ...file, 'current-context': name });
        return { out: `Switched to context "${name}".\n` };
      case 'set-context': {
        const wanted = flags.has('current') ? file['current-context'] : name;
        const found = file.contexts.find((entry) => entry.name === wanted);
        const next = { cluster: flags.value('cluster') ?? found?.context.cluster ?? '', user: flags.value('user') ?? found?.context.user ?? '', ...((flags.value('namespace') ?? found?.context.namespace) ? { namespace: flags.value('namespace') ?? found?.context.namespace } : {}) };
        if (!wanted) throw new KubectlError('you must specify a context name or use --current');
        writeConfig(ctx, { ...file, contexts: found ? file.contexts.map((entry) => (entry === found ? { ...entry, context: next } : entry)) : [...file.contexts, { name: wanted, context: next }] });
        return { out: `Context "${wanted}" ${found ? 'modified' : 'created'}.\n` };
      }
      case 'delete-context':
        known(name);
        writeConfig(ctx, { ...file, contexts: file.contexts.filter((entry) => entry.name !== name) });
        return { out: `deleted context ${name} from ${ctx.host.env.KUBECONFIG ?? '/home/ops/.kube/config'}\n` };
      case 'view': {
        const context = file.contexts.find((entry) => entry.name === file['current-context']);
        const shown = flags.has('minify') && context ? { ...file, contexts: [context], clusters: file.clusters.filter((entry) => entry.name === context.context.cluster), users: file.users.filter((entry) => entry.name === context.context.user) } : file;
        return { out: toYaml({ ...shown, users: shown.users.map((entry) => ({ name: entry.name, user: flags.has('raw') ? entry.user : Object.fromEntries(Object.keys(entry.user).map((key) => [key, 'REDACTED'])) })) }) };
      }
      default:
        throw new KubectlError(`unknown command "${what ?? ''}" for "kubectl config"`);
    }
  },
};

// --- About the API ----------------------------------------------------------------------------------------------

const apiResources: Verb = {
  usage: 'kubectl api-resources [--namespaced=true] [--api-group=apps]',
  examples: ['kubectl api-resources', 'kubectl api-resources --namespaced=false'],
  value: 'api-group output|o verbs sort-by',
  bool: 'namespaced no-headers cached',
  run(call) {
    const { flags } = call;
    const group = flags.value('api-group');
    const list = KINDS.filter((kind) => (flags.value('namespaced') === undefined || kind.namespaced === flags.has('namespaced')) && (group === undefined || (kind.apiVersion.includes('/') ? kind.apiVersion.split('/')[0] : '') === group));
    if (flags.value('output') === 'name') return { out: list.map((kind) => `${kind.plural}${kind.apiVersion.includes('/') ? `.${kind.apiVersion.split('/')[0]}` : ''}\n`).join('') };
    return { out: table([['NAME', 'SHORTNAMES', 'APIVERSION', 'NAMESPACED', 'KIND'], ...list.map((kind) => [kind.plural, kind.short.join(','), kind.apiVersion, String(kind.namespaced), kind.kind])]) };
  },
};

const explain: Verb = {
  usage: 'kubectl explain TYPE[.FIELD[.FIELD]] [--recursive]',
  examples: ['kubectl explain pod.spec.containers.livenessProbe', 'kubectl explain deployment.spec.strategy'],
  value: 'api-version output|o',
  bool: 'recursive',
  run(call) {
    const [path] = call.args;
    if (!path) throw new KubectlError('You must specify the type of resource to explain. Use "kubectl api-resources" for a complete list of supported resources.');
    const [type, ...fields] = path.split('.');
    const kind = call.kind(type);
    const found = explainPath(kind.kind, fields);
    if (found === null) throw new KubectlError(`field "${fields.at(-1)}" does not exist`);
    const [group, version] = kind.apiVersion.includes('/') ? kind.apiVersion.split('/') : ['', kind.apiVersion];
    const { shape } = found;
    const inner: unknown = Array.isArray(shape) ? (shape as readonly unknown[])[0] : shape;
    const list = (value: unknown, indent: number): string =>
      value !== null && typeof value === 'object'
        ? Object.entries(value)
            .map(([name, child]) => {
              const about = purposeOf(name);
              const nested = Array.isArray(child) ? (child as readonly unknown[])[0] : child;
              return `${' '.repeat(indent)}${name}\t<${typeName(child as never)}>\n${call.flags.has('recursive') ? list(nested, indent + 2) : about ? `${' '.repeat(indent)}  ${about}\n\n` : '\n'}`;
            })
            .join('')
        : '';
    const about = fields.length > 0 ? purposeOf(fields.at(-1) ?? '') : undefined;
    return { out: `${group ? `GROUP:      ${group}\n` : ''}KIND:       ${kind.kind}\nVERSION:    ${version}\n\n${fields.length > 0 ? `FIELD: ${fields.at(-1)} <${typeName(shape)}>\n\n` : ''}${about ? `DESCRIPTION:\n    ${about}\n\n` : ''}${typeof inner === 'object' ? `FIELDS:\n${list(inner, 2)}` : ''}` };
  },
};

const clusterInfo: Verb = {
  usage: 'kubectl cluster-info',
  examples: ['kubectl cluster-info'],
  run: (call) => ({ out: `Kubernetes control plane is running at ${call.server}\nCoreDNS is running at ${call.server}/api/v1/namespaces/kube-system/services/kube-dns:dns/proxy\n\nTo further debug and diagnose cluster problems, use 'kubectl cluster-info dump'.\n` }),
};

const version: Verb = {
  usage: 'kubectl version [--client]',
  examples: ['kubectl version'],
  value: 'output|o',
  bool: 'client short',
  local: true,
  run: (call) => ({ out: `Client Version: ${VERSION}\nKustomize Version: v5.8.0\n${call.flags.has('client') ? '' : call.cluster.apiUp() ? `Server Version: ${VERSION}\n` : ''}`, ...(call.flags.has('client') || call.cluster.apiUp() ? {} : { err: `The connection to the server ${call.server.replace(/^https?:\/\//, '')} was refused - did you specify the right host or port?\n`, code: 1 }) }),
};

const apiVersions: Verb = { usage: 'kubectl api-versions', examples: ['kubectl api-versions'], run: () => ({ out: [...new Set(KINDS.map((kind) => kind.apiVersion))].sort().map((name) => `${name}\n`).join('') }) };

export const ADMIN_VERBS: Record<string, Verb> = { cordon: cordon(true), uncordon: cordon(false), drain, taint, auth, config, 'api-resources': apiResources, 'api-versions': apiVersions, explain, 'cluster-info': clusterInfo, version };
