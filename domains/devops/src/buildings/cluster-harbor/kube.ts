import { L, type LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * A small, deterministic model of the parts of Kubernetes Cluster Harbor
 * teaches: the scheduler's filter and score passes, the names controllers give
 * the objects they create, the kubelet's restart back-off and the way kubectl
 * prints all of it. Every unit in this building computes its output here.
 *
 * Simplified: only CPU and memory are scheduled (no pod count, ports or
 * volumes), scoring is NodeResourcesFit's LeastAllocated alone with ties
 * broken by node name (the real scheduler picks randomly among equal scores),
 * and the kubelet's back-off is 10s doubling to a 300s cap.
 */

export const NAMESPACE = 'shop';
export const APP = 'checkout-api';
export const CLUSTER_DOMAIN = 'cluster.local';
export const SERVICE_DNS = `${APP}.${NAMESPACE}.svc.${CLUSTER_DOMAIN}`;
export const CLUSTER_IP = '10.96.142.37';
export const DNS_IP = '10.96.0.10';
export const APP_PORT = 3000;
export const KUBE_VERSION = 'v1.31.4';

// --- Quantities ----------------------------------------------------------------------------------

/** CPU in millicores, memory in MiB. */
export interface Resources {
  cpuM: number;
  memMi: number;
}

export function formatMem(mi: number): string {
  return mi >= 1024 && mi % 1024 === 0 ? `${mi / 1024}Gi` : `${mi}Mi`;
}

export function formatCpu(milli: number): string {
  return milli % 1000 === 0 ? String(milli / 1000) : `${milli}m`;
}

// --- Names ---------------------------------------------------------------------------------------

/** The alphabet Kubernetes uses for generated suffixes: no vowels, no look-alike characters. */
const SAFE = 'bcdfghjklmnpqrstvwxz2456789';

/** FNV-1a, so generated names are stable across runs. */
function fnv(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** A deterministic stand-in for the random suffixes the API server and controllers generate. */
export function suffix(seed: string, length: number): string {
  let out = '';
  let state = fnv(seed);
  for (let i = 0; i < length; i += 1) {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0;
    state = (state + fnv(`${seed}:${i}`)) >>> 0;
    out += SAFE[state % SAFE.length];
  }
  return out;
}

/** `pod-template-hash`: what makes `checkout-api-7c9d5b8f6d` change when the pod template does. */
export function templateHash(template: string): string {
  return suffix(`template:${template}`, 10);
}

export function podName(replicaSet: string, seed: string): string {
  return `${replicaSet}-${suffix(`pod:${replicaSet}:${seed}`, 5)}`;
}

// --- Nodes and scheduling ------------------------------------------------------------------------

export type TaintEffect = 'NoSchedule' | 'PreferNoSchedule' | 'NoExecute';

export interface Taint {
  key: string;
  value: string;
  effect: TaintEffect;
}

export interface Toleration {
  key: string;
  operator: 'Equal' | 'Exists';
  value?: string;
  effect?: TaintEffect;
}

export interface ClusterNode {
  name: string;
  /** Third octet of the node's pod CIDR, 10.244.<n>.0/24. */
  cidr: number;
  allocatable: Resources;
  /** Sum of the requests of the pods already bound to the node. */
  requested: Resources;
  taints: Taint[];
}

export interface PodShape {
  requests: Resources;
  tolerations: Toleration[];
}

export function cloneNodes(nodes: ClusterNode[]): ClusterNode[] {
  return nodes.map((node) => ({ ...node, allocatable: { ...node.allocatable }, requested: { ...node.requested }, taints: node.taints.map((taint) => ({ ...taint })) }));
}

export function tolerates(tolerations: Toleration[], taint: Taint): boolean {
  return tolerations.some((tol) => {
    if (tol.effect !== undefined && tol.effect !== taint.effect) return false;
    if (tol.key !== taint.key) return false;
    return tol.operator === 'Exists' || tol.value === taint.value;
  });
}

/** The scheduler's filter pass for one node: why it cannot take the pod, or nothing if it can. */
export function filterNode(node: ClusterNode, pod: PodShape): string[] {
  // TaintToleration runs before NodeResourcesFit, and a node stops at its first failing plugin.
  const untolerated = node.taints.find((taint) => taint.effect !== 'PreferNoSchedule' && !tolerates(pod.tolerations, taint));
  if (untolerated) return [`node(s) had untolerated taint {${untolerated.key}: ${untolerated.value}}`];
  const reasons: string[] = [];
  if (node.requested.cpuM + pod.requests.cpuM > node.allocatable.cpuM) reasons.push('Insufficient cpu');
  if (node.requested.memMi + pod.requests.memMi > node.allocatable.memMi) reasons.push('Insufficient memory');
  return reasons;
}

/** NodeResourcesFit LeastAllocated: the share of CPU and memory left free after placing the pod, 0–100. */
export function leastAllocatedScore(node: ClusterNode, pod: PodShape): number {
  const cpu = (node.allocatable.cpuM - node.requested.cpuM - pod.requests.cpuM) / node.allocatable.cpuM;
  const mem = (node.allocatable.memMi - node.requested.memMi - pod.requests.memMi) / node.allocatable.memMi;
  return Math.round(((cpu + mem) / 2) * 100);
}

export interface Decision {
  node?: string;
  /** Per node: the reasons it was filtered out (empty when feasible). */
  filtered: Record<string, string[]>;
  scores: Record<string, number>;
  /** The FailedScheduling event message, when no node fits. */
  message?: string;
}

/** The text of a `FailedScheduling` event, in the scheduler's own format. */
export function failedSchedulingMessage(nodes: ClusterNode[], filtered: Record<string, string[]>): string {
  const histogram = new Map<string, number>();
  const preemption = new Map<string, number>();
  for (const node of nodes) {
    const reasons = filtered[node.name] ?? [];
    for (const reason of reasons) histogram.set(reason, (histogram.get(reason) ?? 0) + 1);
    // Evicting lower-priority pods cannot remove a taint; every pod here has the same priority, so there are no victims either.
    const helpless = reasons.some((reason) => reason.startsWith('node(s) had untolerated taint'));
    const key = helpless ? 'Preemption is not helpful for scheduling' : 'No preemption victims found for incoming pod';
    preemption.set(key, (preemption.get(key) ?? 0) + 1);
  }
  const format = (map: Map<string, number>) => [...map.entries()].map(([reason, count]) => `${count} ${reason}`).sort().join(', ');
  return `0/${nodes.length} nodes are available: ${format(histogram)}. preemption: 0/${nodes.length} nodes are available: ${format(preemption)}.`;
}

/** Filter, then score, then bind: one scheduling cycle. Mutates the chosen node's requested resources. */
export function schedule(nodes: ClusterNode[], pod: PodShape): Decision {
  const filtered: Record<string, string[]> = {};
  const scores: Record<string, number> = {};
  for (const node of nodes) {
    filtered[node.name] = filterNode(node, pod);
    if (filtered[node.name]?.length === 0) scores[node.name] = leastAllocatedScore(node, pod);
  }
  const feasible = nodes.filter((node) => filtered[node.name]?.length === 0);
  if (feasible.length === 0) return { filtered, scores, message: failedSchedulingMessage(nodes, filtered) };
  const best = [...feasible].sort((a, b) => (scores[b.name] ?? 0) - (scores[a.name] ?? 0) || a.name.localeCompare(b.name))[0];
  if (!best) return { filtered, scores, message: failedSchedulingMessage(nodes, filtered) };
  best.requested.cpuM += pod.requests.cpuM;
  best.requested.memMi += pod.requests.memMi;
  return { node: best.name, filtered, scores };
}

// --- The kubelet ---------------------------------------------------------------------------------

/** Delay before the kubelet starts a container again after its `restarts`-th exit (1-based). */
export function backoffSeconds(restarts: number): number {
  return Math.min(300, 10 * 2 ** Math.max(0, restarts - 1));
}

/** Exit codes as the container runtime reports them: 128 + the signal number when a signal ended the process. */
export const EXIT_SIGKILL = 137;
export const EXIT_SIGTERM = 143;

// --- Printing ------------------------------------------------------------------------------------

/** `kubectl` prints ages like apimachinery's HumanDuration: 45s, 3m12s, 11m, 5h20m, 30h, 3d2h. */
export function age(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const pair = (major: number, unit: string, minor: number, minorUnit: string) => `${major}${unit}${minor === 0 ? '' : `${minor}${minorUnit}`}`;
  if (s < 120) return `${s}s`;
  if (s < 600) return pair(Math.floor(s / 60), 'm', s % 60, 's');
  if (s < 3 * 3600) return `${Math.floor(s / 60)}m`;
  if (s < 8 * 3600) return pair(Math.floor(s / 3600), 'h', Math.floor((s % 3600) / 60), 'm');
  if (s < 48 * 3600) return `${Math.floor(s / 3600)}h`;
  if (s < 8 * 86400) return pair(Math.floor(s / 86400), 'd', Math.floor((s % 86400) / 3600), 'h');
  return `${Math.floor(s / 86400)}d`;
}

/** Pads columns the way kubectl's tabwriter does: three spaces after the widest cell for `get`, two for `describe`. */
export function table(rows: string[][], padding = 3): string[] {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, index) => (widths[index] = Math.max(widths[index] ?? 0, cell.length)));
  return rows.map((row) => row.map((cell, index) => (index === row.length - 1 ? cell : cell.padEnd((widths[index] ?? 0) + padding))).join('').trimEnd());
}

/** What the command printed, one row per line. */
export function terminalPanel(nodeId: string, command: string, lines: string[], id = 'terminal'): StatePanel {
  const rows = lines.length === 0 || lines.every((line) => line.trim() === '') ? ['(no output)'] : lines;
  return { id, nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: rows.map((line) => [line === '' ? ' ' : line]) };
}

export function yamlPanel(nodeId: string, title: LocalizedText, text: string, id = 'manifest'): StatePanel {
  return { id, nodeId, title, columns: ['YAML'], rows: text.split('\n').map((line) => [line === '' ? ' ' : line]) };
}

/** A diagnostic's output, as the learner's terminal shows it. */
export function shell(command: string, lines: string[]): string {
  return [`$ ${command}`, ...lines].join('\n');
}
