import type { Cluster } from './cluster';
import { certificateFor } from './network';
import { fromIso } from './units';

/** The rules Prometheus evaluates, and what Alertmanager would send. */
export interface Alert {
  name: string;
  severity: 'critical' | 'warning';
  /** What it is about, e.g. `shop/api`. */
  target: string;
  summary: string;
  since: number;
  /** False while the condition has not lasted long enough. */
  firing: boolean;
}

interface Finding {
  name: string;
  severity: Alert['severity'];
  target: string;
  summary: string;
  /** Seconds the condition has to last. */
  wait: number;
}

function findings(cluster: Cluster): Finding[] {
  const { api } = cluster;
  const out: Finding[] = [];
  const add = (name: string, severity: Alert['severity'], target: string, wait: number, summary: string) => out.push({ name, severity, target, summary, wait });
  for (const id of new Set(cluster.traffic?.journeys.map((journey) => journey.id))) {
    const share = cluster.success(60, id);
    if (share !== null && share < 0.95) add('ShopErrorsHigh', 'critical', id, 20, `${Math.round((1 - share) * 100)}% of ${id} requests fail`);
  }
  for (const node of api.list('Node')) {
    const state = (type: string) => node.status.conditions.find((condition) => condition.type === type)?.status;
    if (state('Ready') !== 'True') add('KubeNodeNotReady', 'critical', node.metadata.name, 30, `${node.metadata.name} is not ready`);
    if (state('DiskPressure') === 'True') add('NodeDiskPressure', 'warning', node.metadata.name, 20, `${node.metadata.name} is running out of disk space`);
  }
  for (const pod of api.list('Pod')) {
    const where = `${pod.metadata.namespace}/${pod.metadata.name}`;
    const waiting = [...(pod.status.initContainerStatuses ?? []), ...(pod.status.containerStatuses ?? [])].map((entry) => entry.state.waiting?.reason);
    if (waiting.includes('CrashLoopBackOff')) add('KubePodCrashLooping', 'warning', where, 20, `${where} restarts again and again`);
    else if (!cluster.isReady(pod) && pod.status.phase !== 'Succeeded' && pod.status.phase !== 'Failed' && !pod.metadata.ownerReferences?.some((owner) => owner.kind === 'Job')) add('KubePodNotReady', 'warning', where, 90, `${where} has not been ready for a while`);
  }
  for (const deployment of api.list('Deployment')) {
    const where = `${deployment.metadata.namespace}/${deployment.metadata.name}`;
    if (deployment.status.availableReplicas < deployment.spec.replicas) add('KubeDeploymentReplicasMismatch', 'warning', where, 60, `${where} has ${deployment.status.availableReplicas} of ${deployment.spec.replicas} replicas`);
  }
  for (const set of api.list('StatefulSet')) {
    const where = `${set.metadata.namespace}/${set.metadata.name}`;
    if (set.status.readyReplicas < set.spec.replicas) add('KubeStatefulSetReplicasMismatch', 'critical', where, 40, `${where} has ${set.status.readyReplicas} of ${set.spec.replicas} replicas`);
  }
  for (const job of api.list('Job')) if (job.status.conditions?.some((condition) => condition.type === 'Failed')) add('KubeJobFailed', 'warning', `${job.metadata.namespace}/${job.metadata.name}`, 0, `job ${job.metadata.name} failed`);
  for (const scaler of api.list('HorizontalPodAutoscaler')) {
    const where = `${scaler.metadata.namespace}/${scaler.metadata.name}`;
    if (scaler.status.currentUtilization === null) add('KubeHpaNoMetrics', 'warning', where, 30, `${where} gets no metrics`);
    else if (scaler.status.currentReplicas >= scaler.spec.maxReplicas) add('KubeHpaMaxedOut', 'warning', where, 60, `${where} runs at its maximum`);
  }
  for (const claim of api.list('PersistentVolumeClaim')) if (cluster.disks.get(claim.metadata.uid)?.data.full) add('KubePersistentVolumeFillingUp', 'critical', `${claim.metadata.namespace}/${claim.metadata.name}`, 0, `volume of ${claim.metadata.name} is full`);
  if (!cluster.controlPlaneRuns('kube-scheduler')) add('KubeSchedulerDown', 'critical', 'kube-system', 30, 'no kube-scheduler is running');
  if (!cluster.appRuns('coredns', 'kube-system')) add('CoreDNSDown', 'critical', 'kube-system', 20, 'no CoreDNS pod is ready');
  if (cluster.traffic?.secure) {
    const left = certificateFor(cluster, cluster.traffic.host).notAfter - cluster.now;
    if (left < 7 * 86_400_000) add('CertificateExpiresSoon', left < 0 ? 'critical' : 'warning', cluster.traffic.host, 0, left < 0 ? 'the certificate has expired' : `the certificate expires in ${Math.floor(left / 86_400_000)} days`);
  }
  return out;
}

const memo = new WeakMap<Cluster, { second: number; alerts: Alert[] }>();

/** Every alert that is pending or firing. Conditions are looked at every five seconds. */
export function alertsOf(cluster: Cluster): Alert[] {
  const known = memo.get(cluster);
  if (known && (cluster.seconds === known.second || cluster.seconds % 5 !== 0)) return known.alerts;
  const seen = new Set<string>();
  const alerts = findings(cluster).map(({ wait, ...finding }): Alert => {
    const key = `${finding.name}/${finding.target}`;
    seen.add(key);
    const since = cluster.firing.get(key) ?? cluster.now;
    cluster.firing.set(key, since);
    return { ...finding, since, firing: cluster.now - since >= wait * 1000 };
  });
  for (const key of [...cluster.firing.keys()]) if (!seen.has(key)) cluster.firing.delete(key);
  alerts.sort((a, b) => Number(b.firing) - Number(a.firing) || (a.severity === b.severity ? a.since - b.since : a.severity === 'critical' ? -1 : 1));
  memo.set(cluster, { second: cluster.seconds, alerts });
  return alerts;
}

export const creationOf = (object: { metadata: { creationTimestamp: string } }): number => fromIso(object.metadata.creationTimestamp);
