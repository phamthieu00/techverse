import { kindOf, resourceName } from './kinds';
import { parseRef } from './registry';
import type { ClusterEvent, Container, KindMap, KObject, Pod, PodSpec, Probe, Quantities } from './types';
import { clone, cpuM, encode, hash, iso, matches, memMi, showCpu, showMem, uuid } from './units';
import { changeProblems, objectProblems } from './validate';

/** What the API server answers when it says no. `kubectl` prints it as `Error from server (Reason): message`. */
export class ApiError extends Error {
  readonly reason: 'NotFound' | 'AlreadyExists' | 'Invalid' | 'Forbidden' | 'Conflict' | 'BadRequest' | 'TooManyRequests' | 'ServiceUnavailable';
  constructor(reason: ApiError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

/** An object on its way in: the server fills in what is missing. */
export type Draft = { apiVersion?: string; kind: string; metadata: Partial<KObject['metadata']> & { name?: string; generateName?: string } } & Record<string, unknown>;

const keyOf = (name: string, namespace?: string): string => `${namespace ?? ''}/${name}`;
const EVENT_LIFE = 3_600_000;

/** The API server with its store: defaults, validation, admission, and a version number for every change. */
export class Api {
  /** Grows with every change; caches compare against it. */
  version = 48_210;
  events: ClusterEvent[] = [];
  private readonly store = new Map<string, Map<string, KObject>>();
  private readonly clock: () => number;
  private serial = 0;

  constructor(clock: () => number) {
    this.clock = clock;
  }

  get now(): number {
    return this.clock();
  }

  // --- Reading -----------------------------------------------------------------

  get<K extends keyof KindMap>(kind: K, name: string, namespace?: string): KindMap[K] | undefined;
  get(kind: string, name: string, namespace?: string): KObject | undefined;
  get(kind: string, name: string, namespace?: string): KObject | undefined {
    return this.store.get(kind)?.get(keyOf(name, kindOf(kind)?.namespaced === false ? undefined : namespace));
  }

  list<K extends keyof KindMap>(kind: K, namespace?: string): KindMap[K][];
  list(kind: string, namespace?: string): KObject[];
  list(kind: string, namespace?: string): KObject[] {
    const all = [...(this.store.get(kind)?.values() ?? [])];
    return namespace === undefined ? all : all.filter((object) => object.metadata.namespace === namespace);
  }

  /** Every object in the store. */
  all(): KObject[] {
    return [...this.store.values()].flatMap((objects) => [...objects.values()]);
  }

  ownedBy<K extends keyof KindMap>(kind: K, owner: KObject): KindMap[K][] {
    return this.list(kind, owner.metadata.namespace).filter((object) => object.metadata.ownerReferences?.some((reference) => reference.uid === owner.metadata.uid));
  }

  // --- Writing -----------------------------------------------------------------

  /** Checks and completes an object without storing it. This is what a server-side dry run does. */
  admit(draft: Draft): KObject {
    const known = kindOf(draft.kind);
    if (!known) throw new ApiError('NotFound', `no matches for kind "${draft.kind}" in version "${draft.apiVersion ?? 'v1'}"`);
    const object = clone(draft) as unknown as KObject;
    const { metadata } = object;
    if (!metadata.name && draft.metadata.generateName) metadata.name = `${draft.metadata.generateName}${uuid(`${draft.metadata.generateName}${++this.serial}`).slice(0, 5)}`;
    object.apiVersion = known.apiVersion;
    if (known.namespaced) metadata.namespace ??= 'default';
    else delete metadata.namespace;
    withDefaults(object);
    const problems = objectProblems(object);
    if (problems.length > 0) throw invalid(object, problems);
    if (known.namespaced) {
      const home = this.get('Namespace', metadata.namespace ?? 'default');
      if (!home) throw new ApiError('NotFound', `namespaces "${metadata.namespace}" not found`);
      if (home.status.phase === 'Terminating') throw new ApiError('Forbidden', `${known.plural} "${metadata.name}" is forbidden: unable to create new content in namespace ${metadata.namespace} because it is being terminated`);
    }
    if (this.get(object.kind, metadata.name, metadata.namespace)) throw new ApiError('AlreadyExists', `${known.plural}${known.apiVersion.includes('/') ? `.${known.apiVersion.split('/')[0]}` : ''} "${metadata.name}" already exists`);
    if (object.kind === 'Pod') this.admitPod(object as Pod);
    if (object.kind === 'Service') this.allocateService(object as KindMap['Service']);
    metadata.uid ??= uuid(`${object.kind}/${metadata.namespace}/${metadata.name}/${++this.serial}`);
    metadata.creationTimestamp = iso(this.now);
    if ('spec' in object) metadata.generation = 1;
    metadata.resourceVersion = String(this.version + 1);
    return object;
  }

  create(draft: Draft): KObject {
    const object = this.admit(draft);
    this.put(object);
    if (object.kind === 'Namespace') {
      const namespace = object.metadata.name;
      this.put(this.admit({ kind: 'ServiceAccount', metadata: { name: 'default', namespace } }));
      this.put(this.admit({ kind: 'ConfigMap', metadata: { name: 'kube-root-ca.crt', namespace }, data: { 'ca.crt': '-----BEGIN CERTIFICATE-----\nUGFwZXJib2F0IENsdXN0ZXIgQ0E=\n-----END CERTIFICATE-----\n' } }));
    }
    return object;
  }

  private put(object: KObject): void {
    const objects = this.store.get(object.kind) ?? new Map<string, KObject>();
    objects.set(keyOf(object.metadata.name, object.metadata.namespace), object);
    this.store.set(object.kind, objects);
    this.version++;
  }

  /** Checks a changed object against the one in the store without keeping it. */
  admitUpdate(next: Draft): KObject {
    const object = clone(next) as unknown as KObject;
    const { metadata } = object;
    const before = this.get(object.kind, metadata.name, metadata.namespace);
    if (!before) throw notFound(object.kind, metadata.name);
    object.apiVersion = before.apiVersion;
    Object.assign(metadata, { uid: before.metadata.uid, creationTimestamp: before.metadata.creationTimestamp, generation: before.metadata.generation });
    if (before.metadata.namespace) metadata.namespace = before.metadata.namespace;
    if (before.metadata.deletionTimestamp) metadata.deletionTimestamp = before.metadata.deletionTimestamp;
    withDefaults(object);
    // The status and the cluster IP belong to the server.
    if ('status' in before) (object as { status?: unknown }).status = clone((before as { status?: unknown }).status);
    if (before.kind === 'Service' && object.kind === 'Service') this.allocateService(object as KindMap['Service'], before as KindMap['Service']);
    const problems = [...objectProblems(object), ...changeProblems(before, object)];
    if (problems.length > 0) throw invalid(object, problems);
    return object;
  }

  /** Replaces an object. Returns whether anything changed. */
  update(next: Draft): { object: KObject; changed: boolean } {
    const object = this.admitUpdate(next);
    const before = this.get(object.kind, object.metadata.name, object.metadata.namespace) as KObject;
    const plain = (value: KObject) => JSON.stringify({ ...value, status: undefined, metadata: { ...value.metadata, resourceVersion: '', generation: 0 } });
    if (plain(before) === plain(object)) return { object: before, changed: false };
    const spec = (value: KObject) => JSON.stringify((value as { spec?: unknown }).spec);
    if (spec(before) !== spec(object)) object.metadata.generation = (before.metadata.generation ?? 1) + 1;
    // Everybody holds a reference to the stored object, so it changes in place.
    for (const key of Object.keys(before)) delete (before as unknown as Record<string, unknown>)[key];
    Object.assign(before, object);
    this.touch(before);
    this.finalize(before);
    return { object: before, changed: true };
  }

  /** Records that a controller changed an object, for example its status. */
  touch(object: KObject): void {
    object.metadata.resourceVersion = String(++this.version);
  }

  /** Marks an object for deletion. Pods wait for their kubelet, and finalizers hold everything else back. */
  delete(object: KObject, options: { force?: boolean; orphan?: boolean } = {}): void {
    if (options.orphan) for (const child of this.all()) if (child.metadata.ownerReferences?.some((owner) => owner.uid === object.metadata.uid)) delete child.metadata.ownerReferences;
    const waits = (object.kind === 'Pod' && !options.force && (object as Pod).spec.nodeName !== undefined) || object.kind === 'Namespace' || (object.metadata.finalizers ?? []).length > 0;
    if (waits) {
      if (!object.metadata.deletionTimestamp) {
        object.metadata.deletionTimestamp = iso(this.now);
        if (object.kind === 'Namespace') (object as KindMap['Namespace']).status.phase = 'Terminating';
        this.touch(object);
      }
      return;
    }
    this.remove(object);
  }

  /** Takes an object out of the store at once. */
  remove(object: KObject): void {
    if (this.store.get(object.kind)?.delete(keyOf(object.metadata.name, object.metadata.namespace))) this.version++;
  }

  /** An object that was only waiting for its finalizers goes when the last one does. */
  private finalize(object: KObject): void {
    if (object.metadata.deletionTimestamp && object.kind !== 'Pod' && object.kind !== 'Namespace' && (object.metadata.finalizers ?? []).length === 0) this.remove(object);
  }

  // --- Admission -----------------------------------------------------------------

  private admitPod(pod: Pod): void {
    const { namespace = 'default', name } = pod.metadata;
    const account = pod.spec.serviceAccountName ?? 'default';
    pod.spec.serviceAccountName = account;
    const known = this.get('ServiceAccount', account, namespace) as (KObject & { imagePullSecrets?: { name: string }[] }) | undefined;
    if (!known) throw new ApiError('Forbidden', `pods "${name}" is forbidden: error looking up service account ${namespace}/${account}: serviceaccount "${account}" not found`);
    if (known.imagePullSecrets && !pod.spec.imagePullSecrets) pod.spec.imagePullSecrets = clone(known.imagePullSecrets);
    for (const range of this.list('LimitRange', namespace)) {
      for (const limit of range.spec.limits.filter((entry) => entry.type === 'Container')) {
        for (const container of pod.spec.containers) {
          const { requests = {}, limits = {} } = container.resources ?? {};
          const own = { ...limits };
          container.resources = { limits: { ...limit.default, ...limits }, requests: { ...limit.defaultRequest, ...own, ...requests } };
          for (const [resource, most] of Object.entries(limit.max ?? {})) {
            const asked = container.resources.limits?.[resource];
            const parse = resource === 'cpu' ? cpuM : memMi;
            if (asked !== undefined && parse(asked) > parse(most)) throw new ApiError('Forbidden', `pods "${name}" is forbidden: maximum ${resource} usage per Container is ${most}, but limit is ${asked}`);
          }
        }
      }
    }
    for (const quota of this.list('ResourceQuota', namespace)) {
      const wanted = podUsage(pod.spec);
      const used = this.quotaUsed(namespace);
      const missing = Object.keys(quota.spec.hard).filter((key) => /^(requests|limits)\./.test(key) && pod.spec.containers.some((container) => !container.resources?.[key.split('.')[0] as 'requests' | 'limits']?.[key.split('.')[1]]));
      if (missing.length > 0) throw new ApiError('Forbidden', `pods "${name}" is forbidden: failed quota: ${quota.metadata.name}: must specify ${missing.map((key) => `${key} for: ${pod.spec.containers[0].name}`).join('; ')}`);
      const over = Object.entries(quota.spec.hard).filter(([key, hard]) => key in wanted && used[key] + wanted[key] > quotaValue(key, hard));
      if (over.length > 0) {
        const show = (values: Record<string, number>) => over.map(([key]) => `${key}=${showQuota(key, values[key])}`).join(',');
        throw new ApiError('Forbidden', `pods "${name}" is forbidden: exceeded quota: ${quota.metadata.name}, requested: ${show(wanted)}, used: ${show(used)}, limited: ${over.map(([key, hard]) => `${key}=${hard}`).join(',')}`);
      }
    }
  }

  /** What the pods of a namespace hold against its quota. */
  quotaUsed(namespace: string): Record<string, number> {
    const total: Record<string, number> = { 'requests.cpu': 0, 'requests.memory': 0, 'limits.cpu': 0, 'limits.memory': 0, pods: 0 };
    for (const pod of this.list('Pod', namespace)) {
      if (pod.status.phase === 'Succeeded' || pod.status.phase === 'Failed') continue;
      for (const [key, value] of Object.entries(podUsage(pod.spec))) total[key] += value;
    }
    return total;
  }

  private allocateService(service: KindMap['Service'], before?: KindMap['Service']): void {
    const { spec } = service;
    const seed = hash(`${service.metadata.namespace}/${service.metadata.name}`);
    if (spec.type !== 'ExternalName') spec.clusterIP ??= before?.spec.clusterIP ?? `10.96.${seed % 200}.${10 + ((seed >>> 9) % 240)}`;
    if (spec.type === 'NodePort' || spec.type === 'LoadBalancer') {
      spec.ports?.forEach((port, index) => (port.nodePort ??= before?.spec.ports?.[index]?.nodePort ?? 30_000 + ((seed + port.port) % 2_767)));
    }
    if (spec.type === 'LoadBalancer') service.status ??= {};
  }

  // --- Events ------------------------------------------------------------------------

  event(object: KObject, type: ClusterEvent['type'], reason: string, message: string, source: string): void {
    const { name, namespace, uid } = object.metadata;
    const known = this.events.find((event) => event.object.uid === uid && event.reason === reason && event.message === message);
    if (known) {
      known.count++;
      known.last = this.now;
      return;
    }
    this.events.push({ type, reason, message, source, object: { kind: object.kind, name, uid, ...(namespace ? { namespace } : {}) }, first: this.now, last: this.now, count: 1 });
    if (this.events.length > 700) this.events = this.events.filter((event) => this.now - event.last < EVENT_LIFE).slice(-600);
  }

  eventsOf(object: KObject): ClusterEvent[] {
    return this.events.filter((event) => event.object.uid === object.metadata.uid && this.now - event.last < EVENT_LIFE);
  }

  // --- Lookups shared by controllers and tools --------------------------------------------

  podsOf(namespace: string | undefined, selector: Record<string, string> | undefined): Pod[] {
    if (!selector || Object.keys(selector).length === 0) return [];
    return this.list('Pod', namespace).filter((pod) => matches({ matchLabels: selector }, pod.metadata.labels));
  }
}

export const notFound = (kind: string, name: string): ApiError => {
  const known = kindOf(kind);
  return new ApiError('NotFound', `${known?.plural ?? kind.toLowerCase()}${known?.apiVersion.includes('/') ? `.${known.apiVersion.split('/')[0]}` : ''} "${name}" not found`);
};

function invalid(object: KObject, problems: string[]): ApiError {
  return new ApiError('Invalid', `The ${object.kind} "${object.metadata.name ?? ''}" is invalid: ${problems.length === 1 ? problems[0] : `\n${problems.map((problem) => `* ${problem}`).join('\n')}`}`);
}

/** Requests and limits of a whole pod. */
export function podUsage(spec: PodSpec): Record<string, number> {
  const sum = (group: 'requests' | 'limits', name: string, parse: (text: string | undefined) => number) => spec.containers.reduce((total, container) => total + parse(container.resources?.[group]?.[name]), 0);
  return { 'requests.cpu': sum('requests', 'cpu', cpuM), 'requests.memory': sum('requests', 'memory', memMi), 'limits.cpu': sum('limits', 'cpu', cpuM), 'limits.memory': sum('limits', 'memory', memMi), pods: 1 };
}

export const quotaValue = (key: string, text: Quantities[string]): number => (key.endsWith('cpu') ? cpuM(text) : key.endsWith('memory') ? memMi(text) : Number(text));
export const showQuota = (key: string, value: number): string => (key.endsWith('cpu') ? showCpu(value) : key.endsWith('memory') ? showMem(value) : String(value));

function probeDefaults(probe: Probe | undefined): void {
  if (!probe) return;
  probe.periodSeconds ??= 10;
  probe.timeoutSeconds ??= 1;
  probe.successThreshold ??= 1;
  probe.failureThreshold ??= 3;
}

function containerDefaults(container: Container): void {
  if (!container.image) return;
  container.imagePullPolicy ??= parseRef(container.image).tag === 'latest' ? 'Always' : 'IfNotPresent';
  container.resources ??= {};
  for (const probe of [container.livenessProbe, container.readinessProbe, container.startupProbe]) probeDefaults(probe);
  for (const port of container.ports ?? []) port.protocol ??= 'TCP';
}

function podDefaults(spec: PodSpec | undefined): void {
  if (!spec) return;
  spec.restartPolicy ??= 'Always';
  spec.terminationGracePeriodSeconds ??= 30;
  for (const container of [...(spec.initContainers ?? []), ...(spec.containers ?? [])]) containerDefaults(container);
}

/** What the server fills in, so that `-o yaml` shows more than was applied. */
function withDefaults(object: KObject): void {
  const typed = object as KindMap[keyof KindMap];
  switch (typed.kind) {
    case 'Pod':
      podDefaults(typed.spec);
      typed.status ??= { phase: 'Pending', conditions: [] };
      return;
    case 'Deployment':
      typed.spec ??= {} as typeof typed.spec;
      typed.spec.replicas ??= 1;
      typed.spec.strategy ??= {};
      typed.spec.strategy.type ??= 'RollingUpdate';
      if (typed.spec.strategy.type === 'RollingUpdate') typed.spec.strategy.rollingUpdate = { maxSurge: '25%', maxUnavailable: '25%', ...typed.spec.strategy.rollingUpdate };
      typed.spec.revisionHistoryLimit ??= 10;
      typed.spec.progressDeadlineSeconds ??= 600;
      podDefaults(typed.spec.template?.spec);
      typed.status ??= { replicas: 0, updatedReplicas: 0, readyReplicas: 0, availableReplicas: 0, unavailableReplicas: 0, conditions: [] };
      return;
    case 'ReplicaSet':
      typed.spec.replicas ??= 1;
      podDefaults(typed.spec.template?.spec);
      typed.status ??= { replicas: 0, readyReplicas: 0, availableReplicas: 0 };
      return;
    case 'StatefulSet':
      typed.spec.replicas ??= 1;
      podDefaults(typed.spec.template?.spec);
      typed.status ??= { replicas: 0, readyReplicas: 0, updatedReplicas: 0 };
      return;
    case 'DaemonSet':
      podDefaults(typed.spec.template?.spec);
      typed.status ??= { desiredNumberScheduled: 0, currentNumberScheduled: 0, numberReady: 0, updatedNumberScheduled: 0, numberAvailable: 0 };
      return;
    case 'Job':
      typed.spec.completions ??= 1;
      typed.spec.parallelism ??= 1;
      typed.spec.backoffLimit ??= 6;
      podDefaults(typed.spec.template?.spec);
      typed.status ??= { active: 0, succeeded: 0, failed: 0 };
      return;
    case 'CronJob':
      typed.spec.concurrencyPolicy ??= 'Allow';
      typed.spec.successfulJobsHistoryLimit ??= 3;
      typed.spec.failedJobsHistoryLimit ??= 1;
      typed.spec.suspend ??= false;
      typed.status ??= {};
      return;
    case 'Service':
      typed.spec ??= {};
      typed.spec.type ??= 'ClusterIP';
      for (const port of typed.spec.ports ?? []) {
        port.targetPort ??= port.port;
        port.protocol ??= 'TCP';
      }
      return;
    case 'Secret': {
      const { stringData } = typed as unknown as { stringData?: Record<string, string> };
      if (stringData) {
        typed.data = { ...typed.data, ...Object.fromEntries(Object.entries(stringData).map(([key, value]) => [key, encode(String(value))])) };
        delete (typed as unknown as { stringData?: unknown }).stringData;
      }
      typed.type ??= 'Opaque';
      return;
    }
    case 'PersistentVolumeClaim':
      typed.metadata.finalizers ??= ['kubernetes.io/pvc-protection'];
      typed.status ??= { phase: 'Pending' };
      return;
    case 'Namespace':
      typed.metadata.labels = { 'kubernetes.io/metadata.name': typed.metadata.name, ...typed.metadata.labels };
      typed.status ??= { phase: 'Active' };
      return;
    case 'HorizontalPodAutoscaler':
      typed.spec.minReplicas ??= 1;
      typed.spec.metrics ??= [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 80 } } }];
      typed.status ??= { currentReplicas: 0, desiredReplicas: 0, conditions: [] };
      return;
    case 'NetworkPolicy':
      typed.spec.podSelector ??= {};
      typed.spec.policyTypes ??= typed.spec.egress ? ['Ingress', 'Egress'] : ['Ingress'];
      return;
    default:
  }
}

export const describeObject = (object: KObject): string => `${resourceName(object.kind)}/${object.metadata.name}`;
