import { ApiError, notFound } from '../cluster/api';
import type { Cluster } from '../cluster/cluster';
import { ALL_KINDS, kindNamed, type Kind } from '../cluster/kinds';
import { endpoints } from '../cluster/network';
import type { ClusterEvent, Deployment, KObject, Pod, ReplicaSet, Service } from '../cluster/types';
import { digest, iso, parseSelector } from '../cluster/units';
import { KubectlError, type Call } from './call';

/** Finds the objects a command line talks about. */
export interface Target {
  kind: Kind;
  /** Empty means all of them. */
  names: string[];
}

/** Reads `pod x y`, `deploy,svc`, `pod/x svc/y`. */
export function targets(call: Call, args: readonly string[], fallback?: string): Target[] {
  if (args.length === 0) {
    if (fallback) return [{ kind: call.kind(fallback), names: [] }];
    throw new KubectlError(`Required resource not specified.\nUse "kubectl api-resources" for a complete list of supported resources.`, { plain: true });
  }
  if (args.some((arg) => arg.includes('/'))) {
    return args.map((arg) => {
      const [type, name, more] = arg.split('/');
      if (!name || more !== undefined) throw new KubectlError(`there is no need to specify a resource type as a separate argument when passing arguments in resource/name form (e.g. 'kubectl get resource/<resource_name>' instead of 'kubectl get resource resource/<resource_name>'`);
      return { kind: call.kind(type), names: [name] };
    });
  }
  const [types, ...names] = args;
  const kinds = types.split(',').flatMap((type) => (type === 'all' ? ALL_KINDS.map((name) => call.kind(name)) : [call.kind(type)]));
  return kinds.map((kind) => ({ kind, names }));
}

const eventObject = (event: ClusterEvent): KObject =>
  ({
    apiVersion: 'v1',
    kind: 'Event',
    metadata: { name: `${event.object.name}.${digest(`${event.object.uid}${event.reason}${event.message}`).slice(0, 16)}`, namespace: event.object.namespace ?? 'default', uid: digest(event.message).slice(0, 32), resourceVersion: '1', creationTimestamp: iso(event.first) },
    type: event.type,
    reason: event.reason,
    message: event.message,
    count: event.count,
    firstTimestamp: iso(event.first),
    lastTimestamp: iso(event.last),
    involvedObject: event.object,
    source: { component: event.source },
  }) as unknown as KObject;

export interface EndpointsObject extends KObject {
  subsets?: { addresses?: { ip: string; targetRef: { kind: string; name: string } }[]; notReadyAddresses?: { ip: string; targetRef: { kind: string; name: string } }[]; ports: { name?: string; port: number; protocol: string }[] }[];
}

export function endpointsObject(cluster: Cluster, service: Service): EndpointsObject {
  const subsets = (service.spec.ports ?? []).flatMap((port) => {
    const all = endpoints(cluster, service, port);
    if (all.length === 0) return [];
    const show = (ready: boolean) => all.filter((entry) => entry.ready === ready).map((entry) => ({ ip: entry.run.pod.status.podIP ?? '', targetRef: { kind: 'Pod', name: entry.run.pod.metadata.name } }));
    const [addresses, notReadyAddresses] = [show(true), show(false)];
    return [{ ...(addresses.length > 0 ? { addresses } : {}), ...(notReadyAddresses.length > 0 ? { notReadyAddresses } : {}), ports: [{ ...(port.name ? { name: port.name } : {}), port: all[0].port, protocol: port.protocol ?? 'TCP' }] }];
  });
  const { name, namespace, creationTimestamp, uid, resourceVersion } = service.metadata;
  return { apiVersion: 'v1', kind: 'Endpoints', metadata: { name, namespace, creationTimestamp, uid, resourceVersion, labels: service.metadata.labels }, ...(subsets.length > 0 ? { subsets } : {}) };
}

/** What stands behind a Service, ready or not. Who sends requests looks at the conditions. */
export interface EndpointSliceObject extends KObject {
  addressType: 'IPv4';
  endpoints: { addresses: string[]; conditions: { ready: boolean; serving: boolean; terminating: boolean }; nodeName?: string; targetRef?: { kind: string; name: string; namespace?: string } }[];
  ports: { name: string; port: number; protocol: string }[];
}

export function endpointSliceObject(cluster: Cluster, service: Service): EndpointSliceObject {
  const ports = (service.spec.ports ?? []).map((port) => ({ port, all: endpoints(cluster, service, port) }));
  // The API server lists itself: its Service has no selector.
  const masters = service.metadata.name === 'kubernetes' && service.metadata.namespace === 'default' ? cluster.api.list('Node').filter((node) => node.metadata.labels?.['node-role.kubernetes.io/control-plane'] !== undefined) : [];
  const behind = new Map(ports.flatMap(({ all }) => all.map((entry) => [entry.run.pod.metadata.uid, entry])));
  const { name, namespace, creationTimestamp, uid, resourceVersion } = service.metadata;
  return {
    apiVersion: 'discovery.k8s.io/v1',
    kind: 'EndpointSlice',
    addressType: 'IPv4',
    metadata: { name: `${name}-${digest(uid).slice(0, 5)}`, namespace, creationTimestamp, uid, resourceVersion, labels: { 'endpointslice.kubernetes.io/managed-by': 'endpointslice-controller.k8s.io', 'kubernetes.io/service-name': name } },
    endpoints: masters.length > 0 ? masters.map((node) => ({ addresses: [node.status.addresses[0].address], conditions: { ready: true, serving: true, terminating: false } })) : [...behind.values()].map(({ run: { pod, node }, ready }) => ({ addresses: [pod.status.podIP ?? ''], conditions: { ready, serving: ready, terminating: false }, nodeName: node, targetRef: { kind: 'Pod', name: pod.metadata.name, namespace: pod.metadata.namespace } })),
    ports: masters.length > 0 ? [{ name: 'https', port: 6443, protocol: 'TCP' }] : ports.flatMap(({ port, all }) => (all.length > 0 ? [{ name: port.name ?? '', port: all[0].port, protocol: port.protocol ?? 'TCP' }] : [])),
  };
}

/** Objects of a kind, those that the server derives from others included. */
export function listOf(cluster: Cluster, kind: string, namespace?: string): KObject[] {
  const { api } = cluster;
  if (kind === 'Event') return api.events.map(eventObject).filter((event) => namespace === undefined || event.metadata.namespace === namespace);
  if (kind === 'Endpoints') return api.list('Service', namespace).filter((service) => service.spec.type !== 'ExternalName').map((service) => endpointsObject(cluster, service));
  if (kind === 'EndpointSlice') return api.list('Service', namespace).filter((service) => service.spec.type !== 'ExternalName').map((service) => endpointSliceObject(cluster, service));
  return api.list(kind, namespace);
}

export function findOne(cluster: Cluster, kind: Kind, name: string, namespace: string): KObject {
  const found = ['Endpoints', 'Event', 'EndpointSlice'].includes(kind.kind) ? listOf(cluster, kind.kind, namespace).find((object) => object.metadata.name === name) : cluster.api.get(kind.kind, name, namespace);
  if (!found) throw notFound(kind.kind, name);
  return found;
}

/** Looks a path like `status.phase` up in an object. */
export function fieldOf(object: unknown, path: string): unknown {
  return path.split('.').filter(Boolean).reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), object);
}

const FIELDS: Record<string, string[]> = { Pod: ['metadata.name', 'metadata.namespace', 'spec.nodeName', 'spec.restartPolicy', 'spec.serviceAccountName', 'status.phase', 'status.podIP'], Event: ['metadata.name', 'metadata.namespace', 'involvedObject.kind', 'involvedObject.name', 'involvedObject.namespace', 'reason', 'type'], Node: ['metadata.name', 'spec.unschedulable'], Job: ['metadata.name', 'metadata.namespace', 'status.successful'] };

export function labelTest(call: Call): (object: KObject) => boolean {
  const text = call.flags.value('selector');
  if (text === undefined) return () => true;
  const test = parseSelector(text);
  if (!test) throw new KubectlError(`unable to parse requirement: found '${text}', expected: ',', '=', '==', '!=', 'in' or 'notin'`);
  return (object) => test(object.metadata.labels);
}

function fieldTest(call: Call, kind: string): (object: KObject) => boolean {
  const text = call.flags.value('field-selector');
  if (text === undefined) return () => true;
  const tests = text.split(',').map((part) => {
    const match = /^([\w.]+)(!=|==|=)(.*)$/.exec(part.trim());
    if (!match) throw new KubectlError(`invalid selector: '${part}'; can't understand '${part}'`);
    if (!(FIELDS[kind] ?? ['metadata.name', 'metadata.namespace']).includes(match[1])) throw new ApiError('BadRequest', `Unable to find "${kindNamed(kind)?.plural}" that match label selector "", field selector "${text}": field label not supported: ${match[1]}`);
    return (object: KObject) => (String(fieldOf(object, match[1]) ?? '') === match[3]) === (match[2] !== '!=');
  });
  return (object) => tests.every((test) => test(object));
}

/** The objects behind a target. A missing name is an error of its own, so that the others still show. */
export function lookUp(call: Call, target: Target, verb = 'get'): { objects: KObject[]; errors: ApiError[] } {
  const { kind, names } = target;
  const namespace = kind.namespaced && !call.everywhere ? call.namespace : undefined;
  call.authorize(names.length > 0 ? verb : verb === 'get' ? 'list' : verb, kind.plural, namespace);
  if (names.length > 0) {
    if (call.everywhere && kind.namespaced) throw new KubectlError('a resource cannot be retrieved by name across all namespaces');
    if (call.flags.value('selector') !== undefined) throw new KubectlError('selectors and the all flag cannot be used when passing resource/name arguments');
    const errors: ApiError[] = [];
    const objects = names.flatMap((name) => {
      try {
        return [findOne(call.cluster, kind, name, call.namespace)];
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        errors.push(error);
        return [];
      }
    });
    return { objects, errors };
  }
  const [byLabel, byField] = [labelTest(call), fieldTest(call, kind.kind)];
  const objects = listOf(call.cluster, kind.kind, namespace).filter((object) => byLabel(object) && byField(object));
  return { objects: objects.sort((a, b) => compare(a.metadata.namespace ?? '', b.metadata.namespace ?? '') || compare(a.metadata.name, b.metadata.name)), errors: [] };
}
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The pods behind a pod name, a workload or a service, as `logs` and `exec` accept them. */
export function podsBehind(call: Call, word: string): Pod[] {
  const { api } = call;
  if (!word.includes('/')) return [findOne(call.cluster, call.kind('pod'), word, call.namespace) as Pod];
  const [type, name] = word.split('/');
  const kind = call.kind(type);
  const object = findOne(call.cluster, kind, name, call.namespace);
  if (kind.kind === 'Pod') return [object as Pod];
  const all = api.list('Pod', call.namespace);
  let pods: Pod[];
  if (kind.kind === 'Deployment') {
    const sets = api.ownedBy('ReplicaSet', object as Deployment).sort((a, b) => Number((b as ReplicaSet).spec.replicas > 0) - Number((a as ReplicaSet).spec.replicas > 0) || (a.metadata.creationTimestamp < b.metadata.creationTimestamp ? 1 : -1));
    pods = sets.flatMap((set) => api.ownedBy('Pod', set));
  } else if (kind.kind === 'Service') pods = api.podsOf(call.namespace, (object as Service).spec.selector);
  else if (kind.kind === 'CronJob') pods = api.ownedBy('Job', object).flatMap((job) => api.ownedBy('Pod', job));
  else pods = all.filter((pod) => pod.metadata.ownerReferences?.some((owner) => owner.uid === object.metadata.uid));
  if (pods.length === 0) throw new KubectlError(`timed out waiting for the condition: no pods found for ${word}`);
  return pods.sort((a, b) => Number(call.cluster.isReady(b)) - Number(call.cluster.isReady(a)));
}
