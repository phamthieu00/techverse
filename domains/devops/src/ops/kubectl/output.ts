import { stringify } from 'yaml';
import type { Cluster } from '../cluster/cluster';
import { kindOf, resourceName, type Kind } from '../cluster/kinds';
import type { ClusterEvent, KindMap, KObject, Pod } from '../cluster/types';
import { age, decode, fromIso, showSelector } from '../cluster/units';
import { KubectlError, table, type Call } from './call';
import { fill, TemplateError } from '../template';
import { follow, jsonpath, show } from './jsonpath';
import { fieldOf, type EndpointsObject, type EndpointSliceObject } from './select';

/** Everything `kubectl get` can print. */

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, entry]) => [key, sorted(entry)]));
}

export const toYaml = (value: unknown): string => stringify(sorted(value), { lineWidth: 0, indentSeq: false, defaultStringType: 'PLAIN', aliasDuplicateObjects: false }).replace(/: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/gm, ': "$1"');
export const toJson = (value: unknown): string => `${JSON.stringify(sorted(value), null, 4)}\n`;

// --- Pods -------------------------------------------------------------------------------

/** The STATUS column of a pod: the first thing worth knowing about it. */
export function podState(pod: Pod): string {
  const { status, metadata } = pod;
  let text = status.reason ?? status.phase;
  const inits = status.initContainerStatuses ?? [];
  const blocked = inits.findIndex((entry) => entry.state.terminated?.exitCode !== 0);
  if (inits.length > 0 && blocked >= 0) {
    const { state } = inits[blocked];
    if (state.terminated) text = `Init:${state.terminated.reason}`;
    else if (state.waiting && !['PodInitializing', ''].includes(state.waiting.reason)) text = `Init:${state.waiting.reason}`;
    else text = `Init:${blocked}/${inits.length}`;
  } else if (status.reason === undefined) {
    let running = false;
    for (const entry of [...(status.containerStatuses ?? [])].reverse()) {
      if (entry.state.waiting?.reason) text = entry.state.waiting.reason;
      else if (entry.state.terminated) text = entry.state.terminated.reason;
      else if (entry.ready && entry.state.running) running = true;
    }
    if (text === 'Completed' && running) text = 'Running';
  }
  if (metadata.deletionTimestamp) return 'Terminating';
  return text;
}

function restartsOf(pod: Pod, now: number): string {
  const all = pod.status.containerStatuses ?? [];
  const count = all.reduce((sum, entry) => sum + entry.restartCount, 0);
  const last = Math.max(0, ...all.map((entry) => fromIso((entry.lastState.terminated ?? entry.state.terminated)?.finishedAt)));
  return count > 0 && last > 0 ? `${count} (${age(now - last)} ago)` : String(count);
}

const ready = (pod: Pod): string => `${pod.status.containerStatuses?.filter((entry) => entry.ready).length ?? 0}/${pod.spec.containers.length}`;

// --- Tables --------------------------------------------------------------------------------

interface Printer<T> {
  /** A column marked with `*` shows with `-o wide` only. */
  columns: string;
  row(object: T, cluster: Cluster): (string | number | undefined)[];
}

const containers = (template: { spec: { containers: { name: string; image: string }[] } }) => [template.spec.containers.map((entry) => entry.name).join(','), template.spec.containers.map((entry) => entry.image).join(',')];
const ageOf = (object: KObject, cluster: Cluster) => age(cluster.now - fromIso(object.metadata.creationTimestamp));
const jobSpan = (job: KindMap['Job'], cluster: Cluster) => (job.status.startTime ? age((job.status.completionTime ? fromIso(job.status.completionTime) : cluster.now) - fromIso(job.status.startTime)) : '');
const jobState = (job: KindMap['Job']) => job.status.conditions?.find((condition) => condition.status === 'True')?.type ?? (job.spec.suspend ? 'Suspended' : 'Running');

export const nodeState = (node: KindMap['Node']): string => {
  const state = node.status.conditions.find((condition) => condition.type === 'Ready')?.status;
  return `${state === 'True' ? 'Ready' : 'NotReady'}${node.spec.unschedulable ? ',SchedulingDisabled' : ''}`;
};
export const nodeRoles = (node: KObject): string => Object.keys(node.metadata.labels ?? {}).flatMap((key) => /^node-role\.kubernetes\.io\/(.+)$/.exec(key)?.[1] ?? []).join(',') || '<none>';
const externalIp = (service: KindMap['Service']) => (service.spec.type === 'LoadBalancer' ? (service.status?.loadBalancer?.ingress?.map((entry) => entry.ip).join(',') ?? '<pending>') : (service.spec.externalName ?? '<none>'));
export const servicePorts = (service: KindMap['Service']): string => (service.spec.ports ?? []).map((port) => `${port.port}${port.nodePort ? `:${port.nodePort}` : ''}/${port.protocol ?? 'TCP'}`).join(',') || '<none>';

export function hpaTargets(scaler: KindMap['HorizontalPodAutoscaler']): string {
  const metric = scaler.spec.metrics?.[0]?.resource;
  const now = scaler.status.currentUtilization;
  return `${metric?.name ?? 'cpu'}: ${now === undefined || now === null ? '<unknown>' : `${now}%`}/${metric?.target.averageUtilization ?? 80}%`;
}

/** Healthy pods, how many are needed, and how many may go right now. */
export function budget(cluster: Cluster, pdb: KindMap['PodDisruptionBudget']): { healthy: number; expected: number; needed: number; allowed: number } {
  const pods = cluster.api.podsOf(pdb.metadata.namespace, pdb.spec.selector.matchLabels).filter((pod) => pod.status.phase !== 'Succeeded' && pod.status.phase !== 'Failed');
  const owners = new Set(pods.map((pod) => pod.metadata.ownerReferences?.[0]?.uid));
  const expected = Math.max(pods.filter((pod) => !pod.metadata.deletionTimestamp).length, [...owners].reduce((sum, uid) => sum + (cluster.api.list('ReplicaSet', pdb.metadata.namespace).find((set) => set.metadata.uid === uid)?.spec.replicas ?? 0), 0));
  const healthy = pods.filter((pod) => cluster.isReady(pod)).length;
  const count = (value: number | string) => (String(value).endsWith('%') ? Math.ceil((Number(String(value).slice(0, -1)) * expected) / 100) : Number(value));
  const needed = pdb.spec.maxUnavailable !== undefined ? Math.max(0, expected - count(pdb.spec.maxUnavailable)) : count(pdb.spec.minAvailable ?? 1);
  return { healthy, expected, needed, allowed: Math.max(0, healthy - needed) };
}

const PRINTERS: { [K in keyof KindMap]?: Printer<KindMap[K]> } = {
  Pod: {
    columns: 'NAME READY STATUS RESTARTS AGE *IP *NODE *NOMINATED_NODE *READINESS_GATES',
    row: (pod, cluster) => [pod.metadata.name, ready(pod), podState(pod), restartsOf(pod, cluster.now), ageOf(pod, cluster), pod.status.podIP ?? '<none>', pod.spec.nodeName ?? '<none>', '<none>', '<none>'],
  },
  Deployment: {
    columns: 'NAME READY UP-TO-DATE AVAILABLE AGE *CONTAINERS *IMAGES *SELECTOR',
    row: (object, cluster) => [object.metadata.name, `${object.status.readyReplicas}/${object.spec.replicas}`, object.status.updatedReplicas, object.status.availableReplicas, ageOf(object, cluster), ...containers(object.spec.template), showSelector(object.spec.selector)],
  },
  ReplicaSet: {
    columns: 'NAME DESIRED CURRENT READY AGE *CONTAINERS *IMAGES *SELECTOR',
    row: (object, cluster) => [object.metadata.name, object.spec.replicas, object.status.replicas, object.status.readyReplicas, ageOf(object, cluster), ...containers(object.spec.template), showSelector(object.spec.selector)],
  },
  StatefulSet: {
    columns: 'NAME READY AGE *CONTAINERS *IMAGES',
    row: (object, cluster) => [object.metadata.name, `${object.status.readyReplicas}/${object.spec.replicas}`, ageOf(object, cluster), ...containers(object.spec.template)],
  },
  DaemonSet: {
    columns: 'NAME DESIRED CURRENT READY UP-TO-DATE AVAILABLE NODE_SELECTOR AGE *CONTAINERS *IMAGES *SELECTOR',
    row: (object, cluster) => [object.metadata.name, object.status.desiredNumberScheduled, object.status.currentNumberScheduled, object.status.numberReady, object.status.updatedNumberScheduled, object.status.numberAvailable, showSelector({ matchLabels: object.spec.template.spec.nodeSelector ?? {} }), ageOf(object, cluster), ...containers(object.spec.template), showSelector(object.spec.selector)],
  },
  Job: {
    columns: 'NAME STATUS COMPLETIONS DURATION AGE *CONTAINERS *IMAGES *SELECTOR',
    row: (object, cluster) => [object.metadata.name, jobState(object), `${object.status.succeeded}/${object.spec.completions ?? 1}`, jobSpan(object, cluster), ageOf(object, cluster), ...containers(object.spec.template), `batch.kubernetes.io/job-name=${object.metadata.name}`],
  },
  CronJob: {
    columns: 'NAME SCHEDULE TIMEZONE SUSPEND ACTIVE LAST_SCHEDULE AGE *CONTAINERS *IMAGES *SELECTOR',
    row: (object, cluster) => [object.metadata.name, object.spec.schedule, (object.spec as { timeZone?: string }).timeZone ?? '<none>', object.spec.suspend ? 'True' : 'False', object.status.active?.length ?? 0, object.status.lastScheduleTime ? age(cluster.now - fromIso(object.status.lastScheduleTime)) : '<none>', ageOf(object, cluster), ...containers(object.spec.jobTemplate.spec.template), '<none>'],
  },
  Service: {
    columns: 'NAME TYPE CLUSTER-IP EXTERNAL-IP PORT(S) AGE *SELECTOR',
    row: (object, cluster) => [object.metadata.name, object.spec.type, object.spec.clusterIP ?? '<none>', externalIp(object), servicePorts(object), ageOf(object, cluster), showSelector({ matchLabels: object.spec.selector ?? {} })],
  },
  Ingress: {
    columns: 'NAME CLASS HOSTS ADDRESS PORTS AGE',
    row: (object, cluster) => [object.metadata.name, object.spec.ingressClassName ?? '<none>', (object.spec.rules ?? []).map((rule) => rule.host ?? '*').join(',') || '*', object.spec.ingressClassName === 'traefik' ? (cluster.api.get('Service', 'traefik', 'traefik')?.status?.loadBalancer?.ingress?.[0]?.ip ?? '') : '', object.spec.tls?.length ? '80, 443' : '80', ageOf(object, cluster)],
  },
  ConfigMap: { columns: 'NAME DATA AGE', row: (object, cluster) => [object.metadata.name, Object.keys(object.data ?? {}).length, ageOf(object, cluster)] },
  Secret: { columns: 'NAME TYPE DATA AGE', row: (object, cluster) => [object.metadata.name, object.type, Object.keys(object.data ?? {}).length, ageOf(object, cluster)] },
  PersistentVolumeClaim: {
    columns: 'NAME STATUS VOLUME CAPACITY ACCESS_MODES STORAGECLASS VOLUMEATTRIBUTESCLASS AGE',
    row: (object, cluster) => [object.metadata.name, object.metadata.deletionTimestamp ? 'Terminating' : object.status.phase, object.spec.volumeName ?? '', object.status.capacity?.storage ?? '', object.status.phase === 'Bound' ? modes(object.spec.accessModes) : '', object.spec.storageClassName ?? '', '<unset>', ageOf(object, cluster)],
  },
  PersistentVolume: {
    columns: 'NAME CAPACITY ACCESS_MODES RECLAIM_POLICY STATUS CLAIM STORAGECLASS VOLUMEATTRIBUTESCLASS REASON AGE',
    row: (object, cluster) => [object.metadata.name, object.spec.capacity.storage, modes(object.spec.accessModes), object.spec.persistentVolumeReclaimPolicy, object.status.phase, object.spec.claimRef ? `${object.spec.claimRef.namespace}/${object.spec.claimRef.name}` : '', object.spec.storageClassName ?? '', '<unset>', '', ageOf(object, cluster)],
  },
  StorageClass: {
    columns: 'NAME PROVISIONER RECLAIMPOLICY VOLUMEBINDINGMODE ALLOWVOLUMEEXPANSION AGE',
    row: (object, cluster) => [`${object.metadata.name}${object.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true' ? ' (default)' : ''}`, object.provisioner, object.reclaimPolicy ?? 'Delete', object.volumeBindingMode ?? 'Immediate', String(object.allowVolumeExpansion ?? false), ageOf(object, cluster)],
  },
  Node: {
    columns: 'NAME STATUS ROLES AGE VERSION *INTERNAL-IP *EXTERNAL-IP *OS-IMAGE *KERNEL-VERSION *CONTAINER-RUNTIME',
    row: (object, cluster) => [object.metadata.name, nodeState(object), nodeRoles(object), ageOf(object, cluster), object.status.nodeInfo.kubeletVersion, object.status.addresses[0]?.address, '<none>', object.status.nodeInfo.osImage, object.status.nodeInfo.kernelVersion, object.status.nodeInfo.containerRuntimeVersion],
  },
  Namespace: { columns: 'NAME STATUS AGE', row: (object, cluster) => [object.metadata.name, object.status.phase, ageOf(object, cluster)] },
  HorizontalPodAutoscaler: {
    columns: 'NAME REFERENCE TARGETS MINPODS MAXPODS REPLICAS AGE',
    row: (object, cluster) => [object.metadata.name, `${object.spec.scaleTargetRef.kind}/${object.spec.scaleTargetRef.name}`, hpaTargets(object), object.spec.minReplicas, object.spec.maxReplicas, object.status.currentReplicas, ageOf(object, cluster)],
  },
  PodDisruptionBudget: {
    columns: 'NAME MIN_AVAILABLE MAX_UNAVAILABLE ALLOWED_DISRUPTIONS AGE',
    row: (object, cluster) => [object.metadata.name, object.spec.minAvailable ?? 'N/A', object.spec.maxUnavailable ?? 'N/A', budget(cluster, object).allowed, ageOf(object, cluster)],
  },
  NetworkPolicy: { columns: 'NAME POD-SELECTOR AGE', row: (object, cluster) => [object.metadata.name, showSelector(object.spec.podSelector), ageOf(object, cluster)] },
  ResourceQuota: {
    columns: 'NAME REQUEST LIMIT AGE',
    row: (object, cluster) => {
      const parts = quotaRows(cluster, object).map(([key, used, hard]) => `${key}: ${used}/${hard}`);
      return [object.metadata.name, parts.filter((part) => !part.startsWith('limits')).join(', '), parts.filter((part) => part.startsWith('limits')).join(', '), ageOf(object, cluster)];
    },
  },
  RoleBinding: { columns: 'NAME ROLE AGE *USERS *GROUPS *SERVICEACCOUNTS', row: (object, cluster) => [object.metadata.name, `${object.roleRef.kind}/${object.roleRef.name}`, ageOf(object, cluster), ...subjects(object)] },
  ClusterRoleBinding: { columns: 'NAME ROLE AGE *USERS *GROUPS *SERVICEACCOUNTS', row: (object, cluster) => [object.metadata.name, `${object.roleRef.kind}/${object.roleRef.name}`, ageOf(object, cluster), ...subjects(object)] },
  Role: { columns: 'NAME CREATED_AT', row: (object) => [object.metadata.name, object.metadata.creationTimestamp] },
  ClusterRole: { columns: 'NAME CREATED_AT', row: (object) => [object.metadata.name, object.metadata.creationTimestamp] },
};

const subjects = (binding: KindMap['RoleBinding']) => ['User', 'Group', 'ServiceAccount'].map((kind) => (binding.subjects ?? []).filter((entry) => entry.kind === kind).map((entry) => (entry.namespace ? `${entry.namespace}/${entry.name}` : entry.name)).join(', '));
const modes = (list: string[] | undefined) => (list ?? []).map((mode) => ({ ReadWriteOnce: 'RWO', ReadOnlyMany: 'ROX', ReadWriteMany: 'RWX', ReadWriteOncePod: 'RWOP' })[mode] ?? mode).join(',');

export function quotaRows(cluster: Cluster, quota: KindMap['ResourceQuota']): [key: string, used: string, hard: string][] {
  const used = cluster.api.quotaUsed(quota.metadata.namespace ?? 'default');
  return Object.entries(quota.spec.hard).map(([key, hard]) => [key, showUsed(key, used[key] ?? 0), hard]);
}
const showUsed = (key: string, value: number): string => (key.endsWith('cpu') ? (value % 1000 === 0 ? String(value / 1000) : `${value}m`) : key.endsWith('memory') ? (value % 1024 === 0 && value > 0 ? `${value / 1024}Gi` : `${Math.round(value)}Mi`) : String(value));

const few = (list: string[]): string => (list.length > 3 ? `${list.slice(0, 3).join(',')} + ${list.length - 3} more...` : list.join(','));

/** Kinds that are not in the store, or have a shape of their own. */
const EXTRA: Record<string, Printer<KObject>> = {
  Endpoints: {
    columns: 'NAME ENDPOINTS AGE',
    row: (object, cluster) => {
      const all = ((object as EndpointsObject).subsets ?? []).flatMap((subset) => subset.ports.flatMap((port) => (subset.addresses ?? []).map((address) => `${address.ip}:${port.port}`)));
      return [object.metadata.name, few(all) || '<none>', ageOf(object, cluster)];
    },
  },
  EndpointSlice: {
    columns: 'NAME ADDRESSTYPE PORTS ENDPOINTS AGE',
    row: (object, cluster) => {
      const { addressType, endpoints, ports } = object as EndpointSliceObject;
      return [object.metadata.name, addressType, ports.map((port) => port.port).join(',') || '<unset>', few(endpoints.flatMap((entry) => entry.addresses)) || '<unset>', ageOf(object, cluster)];
    },
  },
  Event: {
    columns: 'LAST_SEEN TYPE REASON OBJECT MESSAGE',
    row: (object, cluster) => {
      const event = object as unknown as { lastTimestamp: string; type: string; reason: string; message: string; involvedObject: ClusterEvent['object'] };
      return [age(cluster.now - fromIso(event.lastTimestamp)), event.type, event.reason, `${event.involvedObject.kind.toLowerCase()}/${event.involvedObject.name}`, event.message];
    },
  },
  ServiceAccount: { columns: 'NAME AGE', row: (object, cluster) => [object.metadata.name, ageOf(object, cluster)] },
  IngressClass: { columns: 'NAME CONTROLLER PARAMETERS AGE', row: (object, cluster) => [object.metadata.name, show(fieldOf(object, 'spec.controller')), '<none>', ageOf(object, cluster)] },
  PriorityClass: { columns: 'NAME VALUE GLOBAL-DEFAULT AGE', row: (object, cluster) => [object.metadata.name, show(fieldOf(object, 'value')), 'false', ageOf(object, cluster)] },
  CustomResourceDefinition: { columns: 'NAME CREATED_AT', row: (object) => [object.metadata.name, object.metadata.creationTimestamp] },
  Certificate: {
    columns: 'NAME READY SECRET AGE',
    row: (object, cluster) => [object.metadata.name, (fieldOf(object, 'status.conditions') as { type: string; status: string }[] | undefined)?.find((condition) => condition.type === 'Ready')?.status ?? 'False', show(fieldOf(object, 'spec.secretName')), ageOf(object, cluster)],
  },
  ClusterIssuer: { columns: 'NAME READY AGE', row: (object, cluster) => [object.metadata.name, 'True', ageOf(object, cluster)] },
};

const printerOf = (kind: string): Printer<KObject> => (PRINTERS[kind as keyof KindMap] as Printer<KObject> | undefined) ?? EXTRA[kind] ?? { columns: 'NAME AGE', row: (object, cluster) => [object.metadata.name, ageOf(object, cluster)] };

export interface Look {
  wide?: boolean;
  namespaces?: boolean;
  labels?: boolean;
  labelColumns?: string[];
  headers?: boolean;
  /** Puts `pod/` in front of the names, as with several kinds at once. */
  prefix?: boolean;
}

/** One header and one row for each object. */
export function rowsOf(cluster: Cluster, kind: string, objects: readonly KObject[], look: Look = {}): string[][] {
  const printer = printerOf(kind);
  const columns = printer.columns.split(' ');
  const kept = columns.flatMap((column, index) => (column.startsWith('*') && !look.wide ? [] : [index]));
  const labels = look.labelColumns ?? [];
  const head = [...(look.namespaces ? ['NAMESPACE'] : []), ...kept.map((index) => columns[index].replace('*', '').replaceAll('_', ' ')), ...labels.map((label) => (label.split('/').pop() ?? label).toUpperCase()), ...(look.labels ? ['LABELS'] : [])];
  const body = objects.map((object) => {
    const cells = printer.row(object, cluster).map((cell) => String(cell ?? ''));
    if (look.prefix && kind !== 'Event') cells[0] = `${resourceName(kind)}/${cells[0]}`;
    return [
      ...(look.namespaces ? [object.metadata.namespace ?? ''] : []),
      ...kept.map((index) => cells[index]),
      ...labels.map((label) => object.metadata.labels?.[label] ?? ''),
      ...(look.labels ? [Object.entries(object.metadata.labels ?? {}).map(([key, value]) => `${key}=${value}`).join(',') || '<none>'] : []),
    ];
  });
  return look.headers === false ? body : [head, ...body];
}

function bySort(objects: KObject[], path: string): KObject[] {
  const text = path.replace(/^\{|\}$/g, '');
  const key = (object: KObject) => follow(object, text.startsWith('.') ? text : `.${text}`)[0];
  if (objects.length > 0 && objects.every((object) => key(object) === undefined)) throw new KubectlError(`couldn't find any field with path "{${text}}" in the list of objects`);
  return [...objects].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '') < String(y ?? '') ? -1 : String(x ?? '') > String(y ?? '') ? 1 : 0;
  });
}

/** Prints objects the way the `-o` flag asks for. */
export function print(call: Call, groups: { kind: Kind; objects: KObject[] }[], single: boolean): string {
  const { flags, cluster } = call;
  const format = flags.value('output') ?? '';
  const sort = flags.value('sort-by');
  const lists = sort === undefined ? groups : groups.map((group) => ({ ...group, objects: bySort(group.objects, sort) }));
  const all = lists.flatMap((group) => group.objects);
  const clean = (object: KObject) => object;
  const document = single && all.length === 1 ? clean(all[0]) : { apiVersion: 'v1', items: all.map(clean), kind: 'List', metadata: { resourceVersion: '' } };
  if (format === 'yaml') return toYaml(document);
  if (format === 'json') return toJson(document);
  if (format === 'name') return all.map((object) => `${resourceName(object.kind)}/${object.metadata.name}\n`).join('');
  if (format.startsWith('jsonpath=')) return jsonpath(document, format.slice(9));
  if (/^(go-)?template=/.test(format)) {
    try {
      return fill(format.slice(format.indexOf('=') + 1), document, { base64decode: (text: string) => decode(text) ?? '' });
    } catch (error) {
      if (error instanceof TemplateError) throw new KubectlError(`error executing template: ${error.message}`);
      throw error;
    }
  }
  if (format.startsWith('custom-columns=')) {
    const columns = format.slice(15).split(/,(?![^[]*\])/).map((entry) => {
      const cut = entry.indexOf(':');
      if (cut < 0) throw new KubectlError(`unexpected custom-columns spec: ${entry}, expected <header>:<json-path-expr>`);
      return [entry.slice(0, cut), entry.slice(cut + 1).replace(/^\{|\}$/g, '')];
    });
    return table([...(flags.has('no-headers') ? [] : [columns.map(([header]) => header)]), ...all.map((object) => columns.map(([, path]) => follow(object, path.startsWith('.') ? path : `.${path}`).map(show).join(',') || '<none>'))]);
  }
  if (format !== '' && format !== 'wide') throw new KubectlError(`unable to match a printer suitable for the output format "${format}", allowed formats are: custom-columns,custom-columns-file,go-template,go-template-file,json,jsonpath,jsonpath-as-json,jsonpath-file,name,template,templatefile,wide,yaml`);
  const look: Look = { wide: format === 'wide', namespaces: call.everywhere, labels: flags.has('show-labels'), labelColumns: flags.list('label-columns').flatMap((entry) => entry.split(',')), headers: !flags.has('no-headers'), prefix: groups.length > 1 };
  return lists.filter((group) => group.objects.length > 0).map((group) => table(rowsOf(cluster, group.kind.kind, group.objects, { ...look, namespaces: look.namespaces && kindOf(group.kind.kind)?.namespaced === true }))).join('\n');
}
