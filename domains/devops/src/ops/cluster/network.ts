import { inNetwork } from '@techverse/practice-room';
import type { Dial, DialError, HttpRequest, HttpResponse, Process } from './apps';
import { overload } from './apps';
import type { Cluster } from './cluster';
import type { ContainerRun, PodRun } from './runtime';
import type { Ingress, NetworkPolicyPeer, Pod, Selector, Service, ServicePort } from './types';
import { decode, matches } from './units';

/** Where a connection starts. */
export type Source = { kind: 'outside' } | { kind: 'pod'; run: PodRun } | { kind: 'node'; name: string };

export const DOMAIN = 'cluster.local';
export const PUBLIC_ZONE = 'paperboat.example';

export interface Endpoint {
  run: PodRun;
  container: ContainerRun;
  port: number;
  ready: boolean;
}

/** The container port behind a service port, for one pod. */
export function targetPort(pod: Pod, port: ServicePort): number | null {
  const wanted = port.targetPort ?? port.port;
  if (typeof wanted === 'number' || /^\d+$/.test(wanted)) return Number(wanted);
  return pod.spec.containers.flatMap((container) => container.ports ?? []).find((entry) => entry.name === wanted)?.containerPort ?? null;
}

/** Pods behind a service port. Ones that are not ready are listed too, marked as such. */
export function endpoints(cluster: Cluster, service: Service, port: ServicePort): Endpoint[] {
  return cluster.api.podsOf(service.metadata.namespace, service.spec.selector).flatMap((pod) => {
    const run = cluster.runs.get(pod.metadata.uid);
    if (!run || !pod.status.podIP || pod.status.phase !== 'Running' || pod.metadata.deletionTimestamp) return [];
    const number = targetPort(pod, port);
    if (number === null) return [];
    const container = run.main.find((entry) => entry.spec.ports?.some((exposed) => exposed.containerPort === number)) ?? run.main[0];
    return [{ run, container, port: number, ready: cluster.isReady(pod) }];
  });
}

// --- Network policies --------------------------------------------------------------

const matchesOrEmpty = (selector: Selector | undefined, labels: Record<string, string> | undefined): boolean => selector !== undefined && matches(selector, labels);

function peerMatches(cluster: Cluster, namespace: string, peer: NetworkPolicyPeer, other: Source, address: string): boolean {
  if (peer.ipBlock) return inNetwork(address, peer.ipBlock.cidr) && !(peer.ipBlock.except ?? []).some((cidr) => inNetwork(address, cidr));
  if (other.kind !== 'pod') return false;
  const { pod } = other.run;
  const home = cluster.api.get('Namespace', pod.metadata.namespace ?? '');
  const inNamespace = peer.namespaceSelector ? matchesOrEmpty(peer.namespaceSelector, home?.metadata.labels) : pod.metadata.namespace === namespace;
  return inNamespace && (peer.podSelector ? matchesOrEmpty(peer.podSelector, pod.metadata.labels) : true);
}

/** Name of a policy that stops this connection, or null. */
export function blockedBy(cluster: Cluster, from: Source, to: PodRun, port: number, protocol: 'TCP' | 'UDP' = 'TCP'): string | null {
  // The kubelet of a node always reaches the pods on it, whatever the policies say.
  if (from.kind === 'node') return null;
  const check = (pod: Pod, direction: 'Ingress' | 'Egress', other: Source, address: string): string | null => {
    const policies = cluster.api.list('NetworkPolicy', pod.metadata.namespace).filter((policy) => policy.spec.policyTypes?.includes(direction) && matches(policy.spec.podSelector, pod.metadata.labels));
    if (policies.length === 0) return null;
    const open = policies.some((policy) =>
      (direction === 'Ingress' ? (policy.spec.ingress ?? []).map((rule) => ({ peers: rule.from, ports: rule.ports })) : (policy.spec.egress ?? []).map((rule) => ({ peers: rule.to, ports: rule.ports }))).some(
        ({ peers, ports }) =>
          (!peers || peers.length === 0 || peers.some((peer) => peerMatches(cluster, pod.metadata.namespace ?? '', peer, other, address))) &&
          (!ports || ports.length === 0 || ports.some((entry) => (entry.protocol ?? 'TCP') === protocol && (entry.port === undefined || entry.port === port || (typeof entry.port === 'string' && to.pod.spec.containers.some((container) => container.ports?.some((named) => named.name === entry.port && named.containerPort === port)))))),
      ),
    );
    return open ? null : policies[0].metadata.name;
  };
  const outward = from.kind === 'pod' ? check(from.run.pod, 'Egress', { kind: 'pod', run: to }, to.pod.status.podIP ?? '') : null;
  return outward ?? check(to.pod, 'Ingress', from, from.kind === 'pod' ? (from.run.pod.status.podIP ?? '') : cluster.outsideIp);
}

// --- Names ------------------------------------------------------------------------------

/** Whether a pod can ask the cluster's DNS at all. */
export function dnsWorks(cluster: Cluster, from: Source): boolean {
  if (from.kind !== 'pod') return true;
  const service = cluster.api.get('Service', 'kube-dns', 'kube-system');
  if (!service) return false;
  const port = service.spec.ports?.find((entry) => entry.port === 53) ?? { port: 53 };
  return endpoints(cluster, service, port).some((endpoint) => endpoint.ready && listens(endpoint.container, endpoint.port) && blockedBy(cluster, from, endpoint.run, 53, 'UDP') === null);
}

/** `api`, `api.shop`, `api.shop.svc`, `api.shop.svc.cluster.local` as seen from a namespace. */
export function serviceNamed(cluster: Cluster, host: string, namespace: string): Service | undefined {
  const parts = host.replace(/\.$/, '').replace(new RegExp(`\\.${DOMAIN.replace('.', '\\.')}$`), '').split('.');
  if (parts.length > 3 || (parts.length === 3 && parts[2] !== 'svc')) return undefined;
  return cluster.api.get('Service', parts[0], parts[1] ?? namespace);
}

export interface Resolved {
  ip: string;
  /** The full name that answered. */
  name: string;
  service?: Service;
  run?: PodRun;
}

export function resolve(cluster: Cluster, from: Source, host: string): Resolved | null {
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const service = cluster.api.list('Service').find((entry) => entry.spec.clusterIP === host || entry.status?.loadBalancer?.ingress?.[0]?.ip === host);
    const run = [...cluster.runs.values()].find((entry) => entry.pod.status.podIP === host && !entry.pod.spec.hostNetwork);
    return { ip: host, name: host, ...(service ? { service } : {}), ...(run ? { run } : {}) };
  }
  if (host.endsWith(`.${PUBLIC_ZONE}`)) {
    const service = cluster.api.list('Service').find((entry) => entry.spec.type === 'LoadBalancer' && entry.status?.loadBalancer?.ingress);
    return service && dnsWorks(cluster, from) ? { ip: service.status?.loadBalancer?.ingress?.[0].ip ?? '', name: host, service } : null;
  }
  if (from.kind === 'outside' || !dnsWorks(cluster, from)) return null;
  const namespace = from.kind === 'pod' ? (from.run.pod.metadata.namespace ?? 'default') : 'default';
  // A pod of a StatefulSet has a name of its own: postgres-0.postgres.shop.svc
  const [first, ...rest] = host.split('.');
  if (rest.length > 0) {
    const governing = serviceNamed(cluster, rest.join('.'), namespace);
    const run = governing?.spec.clusterIP === 'None' ? [...cluster.runs.values()].find((entry) => entry.pod.metadata.name === first && entry.pod.metadata.namespace === governing.metadata.namespace) : undefined;
    if (run && governing) return { ip: run.pod.status.podIP ?? '', name: `${first}.${governing.metadata.name}.${governing.metadata.namespace}.svc.${DOMAIN}`, run };
  }
  const service = serviceNamed(cluster, host, namespace);
  if (!service) return null;
  const name = `${service.metadata.name}.${service.metadata.namespace}.svc.${DOMAIN}`;
  if (service.spec.clusterIP !== 'None') return { ip: service.spec.clusterIP ?? '', name, service };
  const ready = endpoints(cluster, service, service.spec.ports?.[0] ?? { port: 0 }).find((endpoint) => endpoint.ready);
  return ready ? { ip: ready.run.pod.status.podIP ?? '', name, service, run: ready.run } : null;
}

// --- Connections ----------------------------------------------------------------------------

export function listens(container: ContainerRun, port: number): boolean {
  const { process } = container;
  return container.phase === 'running' && process !== null && process.uptime >= process.app.boot && process.app.ports(process).includes(port);
}

export type Connection = { ok: true; run: PodRun; container: ContainerRun; peer: Process; port: number } | { ok: false; error: DialError; policy?: string };

/** Opens a TCP connection to one pod. */
export function connectPod(cluster: Cluster, from: Source, run: PodRun, port: number): Connection {
  const policy = blockedBy(cluster, from, run, port);
  if (policy !== null) return { ok: false, error: 'timeout', policy };
  if (!cluster.machine(run)?.power) return { ok: false, error: 'timeout' };
  const container = run.main.find((entry) => listens(entry, port));
  return container?.process ? { ok: true, run, container, peer: container.process, port } : { ok: false, error: 'refused' };
}

export function connect(cluster: Cluster, from: Source, host: string, port: number): Connection {
  if (host === 'localhost' || host === '127.0.0.1') return from.kind === 'pod' ? connectPod(cluster, { kind: 'node', name: '' }, from.run, port) : { ok: false, error: 'refused' };
  const machine = [...cluster.machines.values()].find((entry) => entry.ip === host || entry.name === host);
  if (machine) return connectNode(cluster, from, machine.name, port);
  const found = resolve(cluster, from, host);
  if (!found) return { ok: false, error: 'dns' };
  if (found.run && (!found.service || found.service.spec.clusterIP === 'None')) return connectPod(cluster, from, found.run, port);
  if (!found.service) return { ok: false, error: 'timeout' };
  const entry = found.service.spec.ports?.find((candidate) => candidate.port === port);
  // A cluster IP answers only on the ports of its service; the packet to any other port goes nowhere.
  if (!entry) return { ok: false, error: 'timeout' };
  const ready = endpoints(cluster, found.service, entry).filter((endpoint) => endpoint.ready);
  if (ready.length === 0) return { ok: false, error: 'refused' };
  const chosen = ready[cluster.turn(found.service.metadata.uid) % ready.length];
  return connectPod(cluster, from, chosen.run, chosen.port);
}

/** A port of a node: something on the host network, or a NodePort that leads to a service. */
function connectNode(cluster: Cluster, from: Source, name: string, port: number): Connection {
  const machine = cluster.machines.get(name);
  if (!machine?.power) return { ok: false, error: 'timeout' };
  for (const run of cluster.runs.values()) {
    if (run.node !== name || !run.pod.spec.hostNetwork) continue;
    const container = run.main.find((entry) => listens(entry, port));
    if (container?.process) return { ok: true, run, container, peer: container.process, port };
  }
  for (const service of cluster.api.list('Service')) {
    const entry = service.spec.ports?.find((candidate) => candidate.nodePort === port);
    if (entry && service.spec.clusterIP) return connect(cluster, from, service.spec.clusterIP, entry.port);
  }
  return { ok: false, error: 'refused' };
}

export const dialFrom = (cluster: Cluster, from: Source) => (host: string, port: number): Dial => {
  const connection = connect(cluster, from, host, port);
  return connection.ok ? { ok: true, peer: connection.peer } : { ok: false, error: connection.error };
};

/** The answer of a program, or a timeout when it is drowning in work. */
export function ask(cluster: Cluster, peer: Process, request: HttpRequest): HttpResponse | null {
  const lost = overload(peer);
  if (lost > 0 && (cluster.turn('load') * 0.618034) % 1 < lost) return null;
  return peer.app.http?.(peer, request) ?? null;
}

// --- The way in from the internet ------------------------------------------------------------------

export interface Certificate {
  subject: string;
  issuer: string;
  names: string[];
  notBefore: number;
  notAfter: number;
}

/** Certificates of the lab carry their facts in plain JSON between the usual markers. */
export function writeCertificate(certificate: Certificate): string {
  return `-----BEGIN CERTIFICATE-----\n${btoa(JSON.stringify(certificate)).replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;
}
export function readCertificate(text: string | null | undefined): Certificate | null {
  const body = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(text ?? '')?.[1];
  try {
    return body ? (JSON.parse(atob(body.replace(/\s/g, ''))) as Certificate) : null;
  } catch {
    return null;
  }
}

export type HttpResult =
  | { ok: true; response: HttpResponse; path: string[] }
  | { ok: false; error: DialError | 'tls'; detail?: string; path: string[] };

const GATEWAY = { status: 404, body: '404 page not found\n', type: 'text/plain' };
const nameFits = (pattern: string, host: string): boolean => pattern === host || (pattern.startsWith('*.') && host.split('.').slice(1).join('.') === pattern.slice(2));

function ingressFor(cluster: Cluster, host: string, path: string): { ingress: Ingress; service: string; port: { number?: number; name?: string } } | null {
  let best: { ingress: Ingress; service: string; port: { number?: number; name?: string }; length: number } | null = null;
  for (const ingress of cluster.api.list('Ingress')) {
    if (ingress.spec.ingressClassName !== undefined && ingress.spec.ingressClassName !== 'traefik') continue;
    for (const rule of ingress.spec.rules ?? []) {
      if (rule.host && !nameFits(rule.host, host)) continue;
      for (const entry of rule.http?.paths ?? []) {
        const wanted = entry.path ?? '/';
        const fits = entry.pathType === 'Exact' ? path === wanted : wanted === '/' || path === wanted || path.startsWith(`${wanted.replace(/\/$/, '')}/`);
        if (fits && (!best || wanted.length > best.length)) best = { ingress, service: entry.backend.service.name, port: entry.backend.service.port, length: wanted.length };
      }
    }
  }
  return best;
}

/** The certificate the ingress controller presents for a host. */
export function certificateFor(cluster: Cluster, host: string): Certificate {
  for (const ingress of cluster.api.list('Ingress')) {
    for (const tls of ingress.spec.tls ?? []) {
      if (!tls.hosts?.some((name) => nameFits(name, host))) continue;
      const secret = cluster.api.get('Secret', tls.secretName ?? '', ingress.metadata.namespace);
      const certificate = readCertificate(decode(secret?.data?.['tls.crt'] ?? ''));
      if (certificate) return certificate;
    }
  }
  return { subject: 'TRAEFIK DEFAULT CERT', issuer: 'TRAEFIK DEFAULT CERT', names: [], notBefore: cluster.now, notAfter: cluster.now + 365 * 86_400_000 };
}

/** One web request, from wherever `from` is, through every part that touches it. */
export function http(cluster: Cluster, from: Source, url: { secure: boolean; host: string; port: number; path: string }, options: { method?: string; insecure?: boolean; header?: string } = {}): HttpResult {
  const host = options.header ?? url.host;
  const request: HttpRequest = { method: options.method ?? 'GET', host, path: url.path };
  const found = url.host === 'localhost' || url.host.startsWith('127.') ? null : resolve(cluster, from, url.host);
  const front = found?.service?.spec.type === 'LoadBalancer' ? found.service : undefined;

  if (!front) {
    const connection = connect(cluster, from, url.host, url.port);
    if (!connection.ok) return { ok: false, error: connection.error, path: [] };
    const response = ask(cluster, connection.peer, request);
    return response ? { ok: true, response, path: [connection.run.pod.metadata.name] } : { ok: false, error: 'timeout', path: [connection.run.pod.metadata.name] };
  }

  const door = connect(cluster, from, front.spec.clusterIP ?? '', url.port);
  if (!door.ok) return { ok: false, error: door.error, path: [front.metadata.name] };
  const path = [front.metadata.name, door.run.pod.metadata.name];
  if (url.secure) {
    const certificate = certificateFor(cluster, host);
    const problem = !certificate.names.some((name) => nameFits(name, host)) ? (certificate.names.length === 0 ? 'self-signed certificate' : `no alternative certificate subject name matches target host name '${host}'`) : certificate.notAfter < cluster.now ? 'certificate has expired' : certificate.issuer === certificate.subject ? 'self-signed certificate' : null;
    if (problem && !options.insecure) return { ok: false, error: 'tls', detail: problem, path };
  }
  const route = ingressFor(cluster, host, url.path.split('?')[0]);
  if (!route) return { ok: true, response: GATEWAY, path };
  const service = cluster.api.get('Service', route.service, route.ingress.metadata.namespace);
  const port = service?.spec.ports?.find((entry) => (route.port.number !== undefined ? entry.port === route.port.number : entry.name === route.port.name));
  path.push(`ingress/${route.ingress.metadata.name}`);
  // Traefik drops a route whose service or port does not exist, so nothing matches any more.
  if (!service || !port) return { ok: true, response: GATEWAY, path };
  path.push(`service/${service.metadata.name}`);
  const ready = endpoints(cluster, service, port).filter((endpoint) => endpoint.ready);
  if (ready.length === 0) return { ok: true, response: { status: 503, body: 'no available server\n', type: 'text/plain' }, path };
  const chosen = ready[cluster.turn(service.metadata.uid) % ready.length];
  path.push(`pod/${chosen.run.pod.metadata.name}`);
  const inside = connectPod(cluster, { kind: 'pod', run: door.run }, chosen.run, chosen.port);
  if (!inside.ok) return { ok: true, response: { status: inside.error === 'timeout' ? 504 : 502, body: inside.error === 'timeout' ? 'Gateway Timeout' : 'Bad Gateway', type: 'text/plain' }, path };
  const response = ask(cluster, inside.peer, request);
  return { ok: true, response: response ?? { status: 504, body: 'Gateway Timeout', type: 'text/plain' }, path };
}
