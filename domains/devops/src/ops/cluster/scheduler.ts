import { podUsage } from './api';
import type { Cluster } from './cluster';
import type { Node, Pod, Taint, Toleration } from './types';
import { cpuM, matches, memMi } from './units';

export function tolerates(tolerations: readonly Toleration[] | undefined, taint: Taint): boolean {
  return (tolerations ?? []).some(
    (toleration) =>
      (!toleration.effect || toleration.effect === taint.effect) &&
      (toleration.key === undefined ? toleration.operator === 'Exists' : toleration.key === taint.key && (toleration.operator === 'Exists' || (toleration.value ?? '') === (taint.value ?? ''))),
  );
}

export const showTaint = (taint: Taint): string => `{${taint.key}: ${taint.value ?? ''}}`;

/** What is already promised to the pods of a node. */
export function requested(cluster: Cluster, node: string): { cpu: number; memory: number; cpuLimit: number; memoryLimit: number; pods: number } {
  const total = { cpu: 0, memory: 0, cpuLimit: 0, memoryLimit: 0, pods: 0 };
  for (const pod of cluster.podsOn(node)) {
    if (pod.status.phase === 'Succeeded' || pod.status.phase === 'Failed') continue;
    const usage = podUsage(pod.spec);
    total.cpu += usage['requests.cpu'];
    total.memory += usage['requests.memory'];
    total.cpuLimit += usage['limits.cpu'];
    total.memoryLimit += usage['limits.memory'];
    total.pods++;
  }
  return total;
}

/** Why a pod cannot go to a node, or null when it can. */
function objection(cluster: Cluster, pod: Pod, node: Node): string | null {
  const labels = node.metadata.labels ?? {};
  const { spec } = pod;
  if (node.spec.unschedulable && !tolerates(spec.tolerations, { key: 'node.kubernetes.io/unschedulable', effect: 'NoSchedule' })) return 'node(s) were unschedulable';
  const taint = (node.spec.taints ?? []).find((entry) => entry.effect !== 'PreferNoSchedule' && !tolerates(spec.tolerations, entry));
  if (taint) return `node(s) had untolerated taint ${showTaint(taint)}`;
  const terms = spec.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution?.nodeSelectorTerms;
  if (!matches({ matchLabels: spec.nodeSelector ?? {} }, labels) || (terms && !terms.some((term) => matches({ matchExpressions: term.matchExpressions }, labels)))) return "node(s) didn't match Pod's node affinity/selector";

  const neighbours = cluster.api.list('Pod', pod.metadata.namespace).filter((other) => other.spec.nodeName && other.metadata.uid !== pod.metadata.uid && other.status.phase !== 'Succeeded' && other.status.phase !== 'Failed');
  const place = (name: string | undefined, key: string) => cluster.api.get('Node', name ?? '')?.metadata.labels?.[key];
  for (const term of spec.affinity?.podAntiAffinity?.requiredDuringSchedulingIgnoredDuringExecution ?? []) {
    if (neighbours.some((other) => matches(term.labelSelector, other.metadata.labels) && place(other.spec.nodeName, term.topologyKey) === labels[term.topologyKey])) return "node(s) didn't match pod anti-affinity rules";
  }
  for (const constraint of (spec.topologySpreadConstraints ?? []).filter((entry) => entry.whenUnsatisfiable === 'DoNotSchedule')) {
    const counts = new Map<string, number>();
    for (const other of cluster.api.list('Node')) {
      const domain = other.metadata.labels?.[constraint.topologyKey];
      if (domain && matches({ matchLabels: spec.nodeSelector ?? {} }, other.metadata.labels) && (other.spec.taints ?? []).every((entry) => entry.effect === 'PreferNoSchedule' || tolerates(spec.tolerations, entry))) counts.set(domain, 0);
    }
    for (const other of neighbours) {
      const domain = place(other.spec.nodeName, constraint.topologyKey);
      if (domain && counts.has(domain) && matches(constraint.labelSelector, other.metadata.labels)) counts.set(domain, (counts.get(domain) ?? 0) + 1);
    }
    const here = counts.get(labels[constraint.topologyKey] ?? '') ?? 0;
    if (here + 1 - Math.min(...counts.values()) > constraint.maxSkew) return "node(s) didn't match pod topology spread constraints";
  }

  const used = requested(cluster, node.metadata.name);
  const wants = podUsage(spec);
  if (used.cpu + wants['requests.cpu'] > cpuM(node.status.allocatable.cpu)) return 'Insufficient cpu';
  if (used.memory + wants['requests.memory'] > memMi(node.status.allocatable.memory)) return 'Insufficient memory';
  return used.pods + 1 > Number(node.status.allocatable.pods) ? 'Too many pods' : null;
}

/** The message of a FailedScheduling event, in the words of the real scheduler. */
function explain(total: number, reasons: string[]): string {
  const counts = new Map<string, number>();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  const list = [...counts].map(([reason, count]) => `${count} ${reason}`).sort();
  const resources = [...counts].filter(([reason]) => /^(Insufficient|Too many)/.test(reason)).reduce((sum, [, count]) => sum + count, 0);
  const preemption = [...(resources > 0 ? [`${resources} No preemption victims found for incoming pod`] : []), ...(total > resources ? [`${total - resources} Preemption is not helpful for scheduling`] : [])];
  return `0/${total} nodes are available: ${list.join(', ')}. preemption: 0/${total} nodes are available: ${preemption.join(', ')}.`;
}

/** Gives every pod without a node a place, if there is one. */
export function schedule(cluster: Cluster): void {
  const waiting = cluster.api.list('Pod').filter((pod) => !pod.spec.nodeName && !pod.metadata.deletionTimestamp && pod.status.phase === 'Pending');
  if (waiting.length === 0 || !cluster.controlPlaneRuns('kube-scheduler')) return;
  const nodes = cluster.api.list('Node');
  const priority = (pod: Pod) => (pod.spec.priorityClassName?.startsWith('system-') ? 2 : pod.spec.priorityClassName ? 1 : 0);
  waiting.sort((a, b) => priority(b) - priority(a));
  for (const pod of waiting) {
    const claims = (pod.spec.volumes ?? []).flatMap((volume) => (volume.persistentVolumeClaim ? [volume.persistentVolumeClaim.claimName] : []));
    const missing = claims.find((name) => !cluster.api.get('PersistentVolumeClaim', name, pod.metadata.namespace));
    const stuck = claims.map((name) => cluster.api.get('PersistentVolumeClaim', name, pod.metadata.namespace)).find((claim) => claim && claim.status.phase !== 'Bound' && !cluster.canProvision(claim));
    const refusal = missing !== undefined ? `persistentvolumeclaim "${missing}" not found` : stuck ? 'pod has unbound immediate PersistentVolumeClaims' : null;
    const reasons = refusal ? nodes.map(() => refusal) : nodes.flatMap((node) => objection(cluster, pod, node) ?? []);
    const open = refusal ? [] : nodes.filter((node) => objection(cluster, pod, node) === null);
    if (open.length === 0) {
      const message = refusal ? `0/${nodes.length} nodes are available: ${refusal}. not found` : explain(nodes.length, reasons);
      const text = refusal ? `0/${nodes.length} nodes are available: ${refusal}. preemption: 0/${nodes.length} nodes are available: ${nodes.length} Preemption is not helpful for scheduling.` : message;
      if (cluster.setCondition(pod, 'PodScheduled', 'False', 'Unschedulable', text)) cluster.api.event(pod, 'Warning', 'FailedScheduling', text, 'default-scheduler');
      else if (cluster.seconds % 30 === 0) cluster.api.event(pod, 'Warning', 'FailedScheduling', text, 'default-scheduler');
      continue;
    }
    // Even out how full the nodes are, and keep pods of one kind apart.
    const siblings = (node: Node) => cluster.podsOn(node.metadata.name).filter((other) => other.metadata.namespace === pod.metadata.namespace && Object.entries(pod.metadata.labels ?? {}).every(([key, value]) => key === 'pod-template-hash' || other.metadata.labels?.[key] === value)).length;
    const score = (node: Node) => {
      const used = requested(cluster, node.metadata.name);
      return used.cpu / cpuM(node.status.allocatable.cpu) + used.memory / memMi(node.status.allocatable.memory) + siblings(node) * 1.5;
    };
    const [best] = open.map((node) => ({ node, value: score(node) })).sort((a, b) => a.value - b.value || (a.node.metadata.name < b.node.metadata.name ? -1 : 1));
    pod.spec.nodeName = best.node.metadata.name;
    cluster.setCondition(pod, 'PodScheduled', 'True');
    cluster.api.touch(pod);
    cluster.api.event(pod, 'Normal', 'Scheduled', `Successfully assigned ${pod.metadata.namespace}/${pod.metadata.name} to ${best.node.metadata.name}`, 'default-scheduler');
  }
}
