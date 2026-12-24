import { inCidr } from '../perimeter-gate/edge';

/**
 * NetworkPolicy semantics: a pod accepts and opens every connection until a
 * policy selects it for that direction. From then on only what some policy
 * allows gets through, the allowances of several policies add up, and both
 * ends have to agree. None of it happens unless the network plugin enforces
 * policies: the API server stores them either way.
 */

export type Labels = Record<string, string>;
export type Protocol = 'TCP' | 'UDP';
export type Direction = 'Ingress' | 'Egress';

/** A pod, or an address outside the cluster when `namespace` is null. */
export interface Endpoint {
  id: string;
  namespace: string | null;
  labels: Labels;
  ip: string;
}

/** Selectors in the same peer must both match; a missing namespaceSelector means the policy's own namespace. */
export interface Peer {
  namespaceSelector?: Labels;
  podSelector?: Labels;
  cidr?: string;
}

export interface TrafficRule {
  /** No peers means any peer. */
  peers: Peer[];
  /** Ports of the pod, not of a Service in front of it. */
  ports: { protocol: Protocol; port: number }[];
}

export interface NetworkPolicy {
  name: string;
  namespace: string;
  podSelector: Labels;
  policyTypes: Direction[];
  ingress?: TrafficRule[];
  egress?: TrafficRule[];
  age?: string;
}

export interface Connection {
  from: Endpoint;
  to: Endpoint;
  protocol: Protocol;
  port: number;
}

export interface Network {
  /** Does the network plugin implement NetworkPolicy? */
  enforced: boolean;
  policies: NetworkPolicy[];
}

export interface SideVerdict {
  /** Names of the policies that select this pod for this direction. */
  selectedBy: string[];
  allowed: boolean;
}

export interface Verdict {
  allowed: boolean;
  egress: SideVerdict;
  ingress: SideVerdict;
}

const NAME_LABEL = 'kubernetes.io/metadata.name';

const selects = (selector: Labels, labels: Labels) => Object.entries(selector).every(([key, value]) => labels[key] === value);

function peerMatches(peer: Peer, policyNamespace: string, endpoint: Endpoint): boolean {
  if (peer.cidr !== undefined) return inCidr(endpoint.ip, peer.cidr);
  if (endpoint.namespace === null) return false;
  const namespaceOk = peer.namespaceSelector === undefined ? endpoint.namespace === policyNamespace : selects(peer.namespaceSelector, { [NAME_LABEL]: endpoint.namespace });
  return namespaceOk && selects(peer.podSelector ?? {}, endpoint.labels);
}

function side(network: Network, direction: Direction, pod: Endpoint, peer: Endpoint, connection: Connection): SideVerdict {
  if (!network.enforced || pod.namespace === null) return { selectedBy: [], allowed: true };
  const applying = network.policies.filter((policy) => policy.namespace === pod.namespace && policy.policyTypes.includes(direction) && selects(policy.podSelector, pod.labels));
  const allowed =
    applying.length === 0 ||
    applying.some((policy) =>
      ((direction === 'Ingress' ? policy.ingress : policy.egress) ?? []).some(
        (rule) =>
          (rule.peers.length === 0 || rule.peers.some((candidate) => peerMatches(candidate, policy.namespace, peer))) &&
          (rule.ports.length === 0 || rule.ports.some((port) => port.port === connection.port && port.protocol === connection.protocol)),
      ),
    );
  return { selectedBy: applying.map((policy) => policy.name), allowed };
}

export function judge(network: Network, connection: Connection): Verdict {
  const egress = side(network, 'Egress', connection.from, connection.to, connection);
  const ingress = side(network, 'Ingress', connection.to, connection.from, connection);
  return { allowed: egress.allowed && ingress.allowed, egress, ingress };
}

// --- Printing, in the words of kubectl ------------------------------------------------------

const labelText = (labels: Labels) =>
  Object.entries(labels)
    .map(([key, value]) => `${key}=${value}`)
    .join(',');

function ruleLines(direction: Direction, rules: TrafficRule[]): string[] {
  const word = direction === 'Ingress' ? 'From' : 'To';
  if (rules.length === 0) return [`    <none> (Selected pods are isolated for ${direction.toLowerCase()} connectivity)`];
  return rules.flatMap((rule, index) => [
    ...(rule.ports.length === 0 ? ['    To Port: <any> (traffic allowed to all ports)'] : rule.ports.map(({ port, protocol }) => `    To Port: ${port}/${protocol}`)),
    ...(rule.peers.length === 0
      ? [`    ${word}: <any> (traffic not restricted by ${direction === 'Ingress' ? 'source' : 'destination'})`]
      : rule.peers.flatMap((peer) => [
          `    ${word}:`,
          ...(peer.namespaceSelector ? [`      NamespaceSelector: ${labelText(peer.namespaceSelector)}`] : []),
          ...(peer.podSelector ? [`      PodSelector: ${labelText(peer.podSelector)}`] : []),
          ...(peer.cidr ? ['      IPBlock:', `        CIDR: ${peer.cidr}`, '        Except: '] : []),
        ])),
    ...(index < rules.length - 1 ? ['    ----------'] : []),
  ]);
}

/** The `Spec` part of `kubectl describe networkpolicy`. */
export function describePolicy(policy: NetworkPolicy): string[] {
  const selector = labelText(policy.podSelector);
  const direction = (type: Direction, rules: TrafficRule[]) => (policy.policyTypes.includes(type) ? [`  Allowing ${type.toLowerCase()} traffic:`, ...ruleLines(type, rules)] : [`  Not affecting ${type.toLowerCase()} traffic`]);
  return [
    `Name:         ${policy.name}`,
    `Namespace:    ${policy.namespace}`,
    'Spec:',
    `  PodSelector:     ${selector === '' ? '<none> (Allowing the specific traffic to all pods in this namespace)' : selector}`,
    ...direction('Ingress', policy.ingress ?? []),
    ...direction('Egress', policy.egress ?? []),
    `  Policy Types: ${policy.policyTypes.join(', ')}`,
  ];
}

/** `kubectl get networkpolicy -A` */
export function policyTable(policies: NetworkPolicy[]): string[] {
  const row = (cells: string[]) => `${(cells[0] ?? '').padEnd(12)}${(cells[1] ?? '').padEnd(20)}${(cells[2] ?? '').padEnd(18)}${cells[3] ?? ''}`;
  return [row(['NAMESPACE', 'NAME', 'POD-SELECTOR', 'AGE']), ...policies.map((policy) => row([policy.namespace, policy.name, labelText(policy.podSelector) || '<none>', policy.age ?? '0s']))];
}

// --- The cluster both the lab and the challenge talk about ----------------------------------

export const PODS = {
  storefront: { id: 'storefront', namespace: 'shop', labels: { app: 'storefront' }, ip: '10.244.1.23' },
  orders: { id: 'orders', namespace: 'shop', labels: { app: 'orders' }, ip: '10.244.2.31' },
  paymentsApi: { id: 'payments-api', namespace: 'payments', labels: { app: 'payments-api' }, ip: '10.244.1.40' },
  ledgerDb: { id: 'ledger-db', namespace: 'payments', labels: { app: 'ledger-db' }, ip: '10.244.2.17' },
  dns: { id: 'kube-dns', namespace: 'kube-system', labels: { 'k8s-app': 'kube-dns' }, ip: '10.244.0.4' },
  internet: { id: 'internet', namespace: null, labels: {}, ip: '203.0.113.50' },
} as const satisfies Record<string, Endpoint>;

const DNS_PORTS: TrafficRule['ports'] = [
  { protocol: 'UDP', port: 53 },
  { protocol: 'TCP', port: 53 },
];

export const TO_ORDERS: TrafficRule = { peers: [{ podSelector: PODS.orders.labels }], ports: [{ protocol: 'TCP', port: 8080 }] };

/** Both selectors in one peer: the DNS pods, in the namespace where they really are. */
export const TO_DNS: TrafficRule = { peers: [{ namespaceSelector: { [NAME_LABEL]: 'kube-system' }, podSelector: PODS.dns.labels }], ports: DNS_PORTS };

/** The same rule without its namespaceSelector: it looks for DNS pods in the policy's own namespace. */
export const TO_LOCAL_DNS: TrafficRule = { peers: [{ podSelector: PODS.dns.labels }], ports: DNS_PORTS };

export function storefrontEgress(egress: TrafficRule[], age?: string): NetworkPolicy {
  return { name: 'storefront-egress', namespace: 'shop', podSelector: PODS.storefront.labels, policyTypes: ['Egress'], egress, ...(age === undefined ? {} : { age }) };
}

/** An application call: resolve the Service name first, then connect to the pod behind it. */
export type CallResult = 'ok' | 'no-dns' | 'timeout';

export function callByName(network: Network, from: Endpoint, to: Endpoint, port: number): CallResult {
  if (!judge(network, { from, to: PODS.dns, protocol: 'UDP', port: 53 }).allowed) return 'no-dns';
  return judge(network, { from, to, protocol: 'TCP', port }).allowed ? 'ok' : 'timeout';
}
