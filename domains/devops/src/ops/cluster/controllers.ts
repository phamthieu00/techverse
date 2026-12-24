import { ApiError } from './api';
import type { Cluster } from './cluster';
import { backoffOf } from './kubelet';
import { kindOf } from './kinds';
import { writeCertificate } from './network';
import { tolerates } from './scheduler';
import type { CronJob, DaemonSet, Deployment, HorizontalPodAutoscaler, Job, KObject, Namespace, OwnerReference, PersistentVolumeClaim, Pod, PodTemplate, ReplicaSet, StatefulSet } from './types';
import { canonical, clone, cpuM, encode, fromIso, iso, matches, memMi, share, token } from './units';

/** The loops of kube-controller-manager: each compares what is wanted with what is there and takes one step. */
export const REVISION = 'deployment.kubernetes.io/revision';
export const CAUSE = 'kubernetes.io/change-cause';
const HASH = 'pod-template-hash';

const ownerOf = (object: KObject): OwnerReference[] => [{ apiVersion: object.apiVersion, kind: object.kind, name: object.metadata.name, uid: object.metadata.uid, controller: true }];
const live = (pod: Pod): boolean => !pod.metadata.deletionTimestamp && pod.status.phase !== 'Failed' && pod.status.phase !== 'Succeeded';
export const revisionOf = (object: KObject): number => Number(object.metadata.annotations?.[REVISION] ?? 0);

/** Text of a template without the label the controller adds, to compare two of them. */
export function templateKey(template: PodTemplate): string {
  const labels = Object.fromEntries(Object.entries(template.metadata?.labels ?? {}).filter(([key]) => key !== HASH));
  return canonical({ labels, annotations: template.metadata?.annotations ?? {}, spec: template.spec });
}
const templateHash = (template: PodTemplate): string => token(templateKey(template), 9);

function available(cluster: Cluster, pod: Pod, minReady: number): boolean {
  if (!cluster.isReady(pod)) return false;
  const since = pod.status.conditions.find((condition) => condition.type === 'Ready')?.lastTransitionTime;
  return minReady === 0 || cluster.now - fromIso(since) >= minReady * 1000;
}

function newPod(owner: KObject, template: PodTemplate, name: string, extra: Record<string, string> = {}) {
  return {
    kind: 'Pod',
    metadata: { name, namespace: owner.metadata.namespace, labels: { ...template.metadata?.labels, ...extra }, ...(template.metadata?.annotations ? { annotations: { ...template.metadata.annotations } } : {}), ownerReferences: ownerOf(owner) },
    spec: clone(template.spec),
  };
}

// --- ReplicaSet ----------------------------------------------------------------------------------------

function syncReplicaSet(cluster: Cluster, set: ReplicaSet): void {
  const { api } = cluster;
  const { namespace } = set.metadata;
  const mine = api.ownedBy('Pod', set);
  // A pod whose labels were changed no longer belongs to the set, which is how one pod is taken aside to study it.
  for (const pod of mine) if (!matches(set.spec.selector, pod.metadata.labels)) delete pod.metadata.ownerReferences;
  for (const pod of api.list('Pod', namespace)) if (!pod.metadata.ownerReferences?.length && live(pod) && matches(set.spec.selector, pod.metadata.labels)) pod.metadata.ownerReferences = ownerOf(set);
  const pods = api.ownedBy('Pod', set).filter(live);
  const missing = set.spec.replicas - pods.length;
  if (missing > 0 && cluster.now >= (cluster.retry.get(set.metadata.uid) ?? 0)) {
    for (let i = 0; i < missing; i++) {
      const name = `${set.metadata.name}-${token(`${set.metadata.uid}/${cluster.serial()}`, 5)}`;
      try {
        api.create(newPod(set, set.spec.template, name));
        api.event(set, 'Normal', 'SuccessfulCreate', `Created pod: ${name}`, 'replicaset-controller');
        set.status.conditions = [];
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const message = error.message.startsWith('pods ') ? error.message : `Pod "${name}" is invalid: ${error.message}`;
        api.event(set, 'Warning', 'FailedCreate', `Error creating: ${message}`, 'replicaset-controller');
        set.status.conditions = [{ type: 'ReplicaFailure', status: 'True', reason: 'FailedCreate', message, lastTransitionTime: iso(cluster.now) }];
        cluster.retry.set(set.metadata.uid, cluster.now + 15_000);
        break;
      }
    }
  } else if (missing < 0) {
    const rank = (pod: Pod) => (!pod.spec.nodeName ? 0 : pod.status.phase === 'Pending' ? 1 : !cluster.isReady(pod) ? 2 : 3);
    const victims = [...pods].sort((a, b) => rank(a) - rank(b) || (b.metadata.creationTimestamp < a.metadata.creationTimestamp ? -1 : 1)).slice(0, -missing);
    for (const pod of victims) {
      api.event(set, 'Normal', 'SuccessfulDelete', `Deleted pod: ${pod.metadata.name}`, 'replicaset-controller');
      api.delete(pod);
    }
  }
  const now = api.ownedBy('Pod', set).filter(live);
  setStatus(cluster, set, { replicas: now.length, readyReplicas: now.filter((pod) => cluster.isReady(pod)).length, availableReplicas: now.filter((pod) => available(cluster, pod, set.spec.minReadySeconds ?? 0)).length });
}

/** Writes the counters of a status, and only bothers the API when one of them changed. */
function setStatus(cluster: Cluster, object: KObject, fields: Record<string, unknown>): void {
  const { status } = object as unknown as { status: Record<string, unknown> };
  if (Object.entries(fields).every(([key, value]) => status[key] === value)) return;
  Object.assign(status, fields);
  cluster.api.touch(object);
}

// --- Deployment --------------------------------------------------------------------------------------------

function scaleSet(cluster: Cluster, deployment: Deployment, set: ReplicaSet, replicas: number): void {
  const from = set.spec.replicas;
  if (from === replicas) return;
  set.spec.replicas = replicas;
  cluster.retry.delete(set.metadata.uid);
  cluster.api.touch(set);
  cluster.api.event(deployment, 'Normal', 'ScalingReplicaSet', `Scaled ${replicas > from ? 'up' : 'down'} replica set ${set.metadata.name} from ${from} to ${replicas}`, 'deployment-controller');
}

function syncDeployment(cluster: Cluster, deployment: Deployment): void {
  const { api } = cluster;
  const { spec, metadata } = deployment;
  const wanted = spec.replicas;
  const sets = api.ownedBy('ReplicaSet', deployment);
  const key = templateKey(spec.template);
  let current = sets.find((set) => templateKey(set.spec.template) === key);
  const newest = Math.max(0, ...sets.map(revisionOf));
  const cause = metadata.annotations?.[CAUSE];

  if (!spec.paused) {
    if (!current) {
      const hash = templateHash(spec.template);
      const labels = { ...spec.template.metadata?.labels, [HASH]: hash };
      const surge = room(deployment, wanted).surge;
      const first = spec.strategy?.type === 'Recreate' ? (sets.some((set) => api.ownedBy('Pod', set).length > 0) ? 0 : wanted) : Math.max(0, Math.min(wanted, wanted + surge - sets.reduce((sum, set) => sum + set.spec.replicas, 0)));
      current = api.create({
        kind: 'ReplicaSet',
        metadata: { name: `${metadata.name}-${hash}`, namespace: metadata.namespace, labels, annotations: { [REVISION]: String(newest + 1), ...(cause ? { [CAUSE]: cause } : {}) }, ownerReferences: ownerOf(deployment) },
        spec: { replicas: first, selector: { matchLabels: { ...spec.selector.matchLabels, [HASH]: hash }, ...(spec.selector.matchExpressions ? { matchExpressions: spec.selector.matchExpressions } : {}) }, template: { ...clone(spec.template), metadata: { ...spec.template.metadata, labels } }, ...(spec.minReadySeconds ? { minReadySeconds: spec.minReadySeconds } : {}) },
      }) as ReplicaSet;
      api.event(deployment, 'Normal', 'ScalingReplicaSet', `Scaled up replica set ${current.metadata.name} from 0 to ${first}`, 'deployment-controller');
      cluster.progress.set(metadata.uid, { at: cluster.now, key: '' });
    } else if (revisionOf(current) < newest) {
      // Going back to an old template makes it the newest revision.
      current.metadata.annotations = { ...current.metadata.annotations, [REVISION]: String(newest + 1), ...(cause ? { [CAUSE]: cause } : {}) };
      api.touch(current);
      cluster.progress.set(metadata.uid, { at: cluster.now, key: '' });
    } else if (cause && current.metadata.annotations?.[CAUSE] !== cause) current.metadata.annotations = { ...current.metadata.annotations, [CAUSE]: cause };
    if (revisionOf(deployment) !== revisionOf(current)) {
      metadata.annotations = { ...metadata.annotations, [REVISION]: String(revisionOf(current)) };
      api.touch(deployment);
    }
  }

  const old = sets.filter((set) => set !== current);
  if (current && !spec.paused) {
    if (spec.strategy?.type === 'Recreate') {
      for (const set of old) scaleSet(cluster, deployment, set, 0);
      if (old.every((set) => api.ownedBy('Pod', set).filter((pod) => pod.status.phase !== 'Failed').length === 0)) scaleSet(cluster, deployment, current, wanted);
    } else rollOver(cluster, deployment, current, old);
    const keep = spec.revisionHistoryLimit ?? 10;
    const retired = old.filter((set) => set.spec.replicas === 0 && set.status.replicas === 0).sort((a, b) => revisionOf(a) - revisionOf(b));
    for (const set of retired.slice(0, Math.max(0, retired.length - keep))) api.remove(set);
  } else if (spec.paused) {
    // A paused deployment still follows its number of replicas. Halfway through a rollout it may have the extra pods of one.
    const active = sets.filter((set) => set.spec.replicas > 0).sort((a, b) => b.spec.replicas - a.spec.replicas);
    const total = active.reduce((sum, set) => sum + set.spec.replicas, 0);
    const most = active.length > 1 ? wanted + room(deployment, wanted).surge : wanted;
    if (active[0] && (total < wanted || total > most)) scaleSet(cluster, deployment, active[0], Math.max(0, active[0].spec.replicas + most - total));
  }

  const all = api.ownedBy('ReplicaSet', deployment);
  const sum = (field: 'replicas' | 'readyReplicas' | 'availableReplicas') => all.reduce((total, set) => total + set.status[field], 0);
  const availableNow = sum('availableReplicas');
  setStatus(cluster, deployment, {
    observedGeneration: metadata.generation,
    replicas: sum('replicas'),
    updatedReplicas: current?.status.replicas ?? 0,
    readyReplicas: sum('readyReplicas'),
    availableReplicas: availableNow,
    unavailableReplicas: Math.max(0, Math.max(wanted, sum('replicas')) - availableNow),
  });
  report(cluster, deployment, current, availableNow);
}

/** How many pods a rolling update may add, and how many may be missing. */
export function room(deployment: Deployment, wanted: number): { surge: number; missing: number } {
  const { maxSurge, maxUnavailable } = deployment.spec.strategy?.rollingUpdate ?? {};
  const surge = share(maxSurge, wanted, '25%', true);
  const missing = share(maxUnavailable, wanted, '25%', false);
  return { surge, missing: surge === 0 && missing === 0 ? 1 : missing };
}

function rollOver(cluster: Cluster, deployment: Deployment, current: ReplicaSet, old: ReplicaSet[]): void {
  const wanted = deployment.spec.replicas;
  const { surge, missing } = room(deployment, wanted);
  const oldTotal = old.reduce((sum, set) => sum + set.spec.replicas, 0);
  if (current.spec.replicas > wanted) scaleSet(cluster, deployment, current, wanted);
  else if (current.spec.replicas < wanted) scaleSet(cluster, deployment, current, Math.min(wanted, current.spec.replicas + Math.max(0, wanted + surge - oldTotal - current.spec.replicas)));
  if (oldTotal === 0) return;

  // Old pods may go as far as enough others are available.
  const least = wanted - missing;
  const lazy = current.spec.replicas - current.status.availableReplicas;
  let spare = oldTotal + current.spec.replicas - least - lazy;
  for (const set of old) {
    const broken = Math.min(spare, set.spec.replicas - set.status.availableReplicas);
    if (broken <= 0) continue;
    scaleSet(cluster, deployment, set, set.spec.replicas - broken);
    spare -= broken;
  }
  let extra = old.reduce((sum, set) => sum + set.status.availableReplicas, 0) + current.status.availableReplicas - least;
  for (const set of [...old].sort((a, b) => revisionOf(a) - revisionOf(b))) {
    const step = Math.min(extra, spare, set.spec.replicas);
    if (step <= 0) continue;
    scaleSet(cluster, deployment, set, set.spec.replicas - step);
    extra -= step;
    spare -= step;
  }
}

function report(cluster: Cluster, deployment: Deployment, current: ReplicaSet | undefined, availableNow: number): void {
  const { spec, metadata, status } = deployment;
  const least = spec.replicas - room(deployment, spec.replicas).missing;
  const enough = availableNow >= least;
  cluster.setCondition(deployment, 'Available', enough ? 'True' : 'False', enough ? 'MinimumReplicasAvailable' : 'MinimumReplicasUnavailable', `Deployment ${enough ? 'has' : 'does not have'} minimum availability.`);
  if (spec.paused) {
    cluster.setCondition(deployment, 'Progressing', 'Unknown', 'DeploymentPaused', 'Deployment is paused');
    return;
  }
  const failure = current?.status.conditions?.find((condition) => condition.type === 'ReplicaFailure');
  if (failure) cluster.setCondition(deployment, 'ReplicaFailure', 'True', failure.reason, failure.message);
  else status.conditions = status.conditions.filter((condition) => condition.type !== 'ReplicaFailure');
  const done = isRolledOut(deployment);
  const key = `${status.updatedReplicas}/${status.replicas}/${status.availableReplicas}`;
  const last = cluster.progress.get(metadata.uid);
  if (!last || last.key !== key) cluster.progress.set(metadata.uid, { at: cluster.now, key });
  const late = !done && cluster.now - (cluster.progress.get(metadata.uid)?.at ?? cluster.now) > (spec.progressDeadlineSeconds ?? 600) * 1000;
  const name = current?.metadata.name ?? '';
  if (done) cluster.setCondition(deployment, 'Progressing', 'True', 'NewReplicaSetAvailable', `ReplicaSet "${name}" has successfully progressed.`);
  else if (late) cluster.setCondition(deployment, 'Progressing', 'False', 'ProgressDeadlineExceeded', `ReplicaSet "${name}" has timed out progressing.`);
  else if (status.conditions.find((condition) => condition.type === 'Progressing')?.reason !== 'ProgressDeadlineExceeded' || last?.key !== key) cluster.setCondition(deployment, 'Progressing', 'True', 'ReplicaSetUpdated', `ReplicaSet "${name}" is progressing.`);
}

export function isRolledOut({ spec, status, metadata }: Deployment): boolean {
  return status.observedGeneration === metadata.generation && status.updatedReplicas === spec.replicas && status.replicas === spec.replicas && status.availableReplicas === spec.replicas;
}

// --- StatefulSet and DaemonSet ----------------------------------------------------------------------------------

/** Remembers each template of a StatefulSet or DaemonSet, as ControllerRevisions do. */
function revise(cluster: Cluster, object: StatefulSet | DaemonSet): string {
  const known = cluster.revisions.get(object.metadata.uid) ?? [];
  const key = templateKey(object.spec.template);
  const found = known.find((entry) => templateKey(entry.template) === key);
  const newest = Math.max(0, ...known.map((entry) => entry.revision));
  const cause = object.metadata.annotations?.[CAUSE];
  if (!found) known.push({ revision: newest + 1, hash: templateHash(object.spec.template), template: clone(object.spec.template), ...(cause ? { cause } : {}) });
  else if (found.revision < newest) found.revision = newest + 1;
  cluster.revisions.set(object.metadata.uid, known);
  return (found ?? known[known.length - 1]).hash;
}
const REVISION_LABEL = 'controller-revision-hash';

function syncStatefulSet(cluster: Cluster, set: StatefulSet): void {
  const { api } = cluster;
  const { name, namespace } = set.metadata;
  const hash = revise(cluster, set);
  const pods = api.ownedBy('Pod', set);
  const ordinal = (pod: Pod) => Number(pod.metadata.name.slice(name.length + 1));
  const byOrdinal = new Map(pods.map((pod) => [ordinal(pod), pod]));
  const create = (index: number) => {
    const podName = `${name}-${index}`;
    for (const claim of set.spec.volumeClaimTemplates ?? []) {
      const claimName = `${claim.metadata.name}-${podName}`;
      if (!api.get('PersistentVolumeClaim', claimName, namespace)) api.create({ kind: 'PersistentVolumeClaim', metadata: { name: claimName, namespace, labels: { ...set.spec.selector.matchLabels } }, spec: clone(claim.spec) });
    }
    const draft = newPod(set, set.spec.template, podName, { [REVISION_LABEL]: `${name}-${hash}`, 'statefulset.kubernetes.io/pod-name': podName, 'apps.kubernetes.io/pod-index': String(index) });
    draft.spec.volumes = [...(set.spec.volumeClaimTemplates ?? []).map((claim) => ({ name: claim.metadata.name, persistentVolumeClaim: { claimName: `${claim.metadata.name}-${podName}` } })), ...(draft.spec.volumes ?? [])];
    try {
      api.create(draft);
      api.event(set, 'Normal', 'SuccessfulCreate', `create Pod ${podName} in StatefulSet ${name} successful`, 'statefulset-controller');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      api.event(set, 'Warning', 'FailedCreate', `create Pod ${podName} in StatefulSet ${name} failed error: ${error.message}`, 'statefulset-controller');
      cluster.retry.set(set.metadata.uid, cluster.now + 15_000);
    }
  };
  // One at a time and in order: the next pod waits until the one before it is ready.
  let settled = true;
  for (let index = 0; index < set.spec.replicas && settled; index++) {
    const pod = byOrdinal.get(index);
    if (pod?.status.phase === 'Failed') api.delete(pod, { force: true });
    if (!pod) {
      if (cluster.now >= (cluster.retry.get(set.metadata.uid) ?? 0)) create(index);
      settled = false;
    } else if (!cluster.isReady(pod)) settled = false;
  }
  const extra = pods.filter((pod) => ordinal(pod) >= set.spec.replicas).sort((a, b) => ordinal(b) - ordinal(a));
  if (extra[0] && !extra.some((pod) => pod.metadata.deletionTimestamp)) {
    api.delete(extra[0]);
    api.event(set, 'Normal', 'SuccessfulDelete', `delete Pod ${extra[0].metadata.name} in StatefulSet ${name} successful`, 'statefulset-controller');
  }
  const fresh = (pod: Pod) => pod.metadata.labels?.[REVISION_LABEL] === `${name}-${hash}`;
  if (settled && set.spec.updateStrategy?.type !== 'OnDelete') {
    const from = set.spec.updateStrategy?.rollingUpdate?.partition ?? 0;
    const stale = pods.filter((pod) => ordinal(pod) >= from && !fresh(pod)).sort((a, b) => ordinal(b) - ordinal(a));
    if (stale[0] && !stale[0].metadata.deletionTimestamp) {
      api.delete(stale[0]);
      api.event(set, 'Normal', 'SuccessfulDelete', `delete Pod ${stale[0].metadata.name} in StatefulSet ${name} successful`, 'statefulset-controller');
    }
  }
  const now = api.ownedBy('Pod', set);
  const updated = now.filter(fresh).length;
  setStatus(cluster, set, { replicas: now.length, readyReplicas: now.filter((pod) => cluster.isReady(pod)).length, updatedReplicas: updated, updateRevision: `${name}-${hash}`, ...(updated === set.spec.replicas ? { currentRevision: `${name}-${hash}` } : {}) });
}

const EVERY_NODE = ['node.kubernetes.io/not-ready', 'node.kubernetes.io/unreachable', 'node.kubernetes.io/disk-pressure', 'node.kubernetes.io/memory-pressure', 'node.kubernetes.io/unschedulable'];

function syncDaemonSet(cluster: Cluster, set: DaemonSet): void {
  const { api } = cluster;
  const { name } = set.metadata;
  const hash = revise(cluster, set);
  const tolerations = [...(set.spec.template.spec.tolerations ?? []), ...EVERY_NODE.map((key) => ({ key, operator: 'Exists' }))];
  const nodes = api.list('Node').filter((node) => matches({ matchLabels: set.spec.template.spec.nodeSelector ?? {} }, node.metadata.labels) && (node.spec.taints ?? []).every((taint) => taint.effect === 'PreferNoSchedule' || tolerates(tolerations, taint)));
  const pods = api.ownedBy('Pod', set);
  for (const pod of pods) if (!nodes.some((node) => node.metadata.name === pod.spec.nodeName) || pod.status.phase === 'Failed') api.delete(pod);
  for (const node of nodes) {
    if (pods.some((pod) => pod.spec.nodeName === node.metadata.name) || cluster.now < (cluster.retry.get(set.metadata.uid) ?? 0)) continue;
    const podName = `${name}-${token(`${set.metadata.uid}/${node.metadata.name}/${cluster.serial()}`, 5)}`;
    const draft = newPod(set, set.spec.template, podName, { [REVISION_LABEL]: hash, 'pod-template-generation': String(set.metadata.generation ?? 1) });
    try {
      api.create({ ...draft, spec: { ...draft.spec, nodeName: node.metadata.name, tolerations } });
      api.event(set, 'Normal', 'SuccessfulCreate', `Created pod: ${podName}`, 'daemonset-controller');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      api.event(set, 'Warning', 'FailedCreate', `Error creating: ${error.message}`, 'daemonset-controller');
      cluster.retry.set(set.metadata.uid, cluster.now + 15_000);
    }
  }
  const fresh = (pod: Pod) => pod.metadata.labels?.[REVISION_LABEL] === hash;
  if (set.spec.updateStrategy?.type !== 'OnDelete') {
    const stale = pods.filter((pod) => !fresh(pod) && !pod.metadata.deletionTimestamp);
    const broken = pods.filter((pod) => !cluster.isReady(pod));
    const victim = stale.find((pod) => !cluster.isReady(pod)) ?? (broken.length === 0 && pods.length === nodes.length ? stale[0] : undefined);
    if (victim) api.delete(victim);
  }
  const now = api.ownedBy('Pod', set).filter((pod) => !pod.metadata.deletionTimestamp);
  const ready = now.filter((pod) => cluster.isReady(pod)).length;
  setStatus(cluster, set, { desiredNumberScheduled: nodes.length, currentNumberScheduled: now.length, numberReady: ready, updatedNumberScheduled: now.filter(fresh).length, numberAvailable: ready });
}

// --- Jobs ------------------------------------------------------------------------------------------------------------

function syncJob(cluster: Cluster, job: Job): void {
  const { api } = cluster;
  const { spec, status, metadata } = job;
  const finished = status.conditions?.some((condition) => condition.status === 'True' && ['Complete', 'Failed'].includes(condition.type));
  if (finished) {
    if (spec.ttlSecondsAfterFinished !== undefined && cluster.now - fromIso(status.completionTime ?? status.conditions?.[0].lastTransitionTime) > spec.ttlSecondsAfterFinished * 1000) api.delete(job);
    return;
  }
  if (spec.suspend) return;
  status.startTime ??= iso(cluster.now);
  const pods = api.ownedBy('Pod', job);
  const succeeded = pods.filter((pod) => pod.status.phase === 'Succeeded').length;
  const restarts = pods.reduce((sum, pod) => sum + (pod.status.containerStatuses ?? []).reduce((total, entry) => total + entry.restartCount, 0), 0);
  const failed = pods.filter((pod) => pod.status.phase === 'Failed').length;
  const active = pods.filter(live);
  const finish = (type: 'Complete' | 'Failed', reason: string, message: string) => {
    status.conditions = [{ type, status: 'True', reason, message, lastTransitionTime: iso(cluster.now) }];
    if (type === 'Complete') status.completionTime = iso(cluster.now);
    for (const pod of active) api.delete(pod);
    api.event(job, type === 'Complete' ? 'Normal' : 'Warning', type === 'Complete' ? 'Completed' : reason, type === 'Complete' ? 'Job completed' : message, 'job-controller');
    setStatus(cluster, job, { active: 0, succeeded, failed });
    api.touch(job);
  };
  if (succeeded >= (spec.completions ?? 1)) return finish('Complete', 'CompletionsReached', 'Reached expected number of succeeded pods');
  if (failed + restarts > (spec.backoffLimit ?? 6)) return finish('Failed', 'BackoffLimitExceeded', 'Job has reached the specified backoff limit');
  if (spec.activeDeadlineSeconds !== undefined && cluster.now - fromIso(status.startTime) > spec.activeDeadlineSeconds * 1000) return finish('Failed', 'DeadlineExceeded', 'Job was active longer than specified deadline');
  const wanted = Math.min(spec.parallelism ?? 1, (spec.completions ?? 1) - succeeded);
  const ended = Math.max(0, ...pods.filter((pod) => pod.status.phase === 'Failed').map((pod) => fromIso(pod.status.containerStatuses?.[0]?.state.terminated?.finishedAt)));
  if (active.length < wanted && cluster.now >= Math.max(ended + (failed > 0 ? backoffOf(failed) * 1000 : 0), cluster.retry.get(metadata.uid) ?? 0)) {
    const name = `${metadata.name}-${token(`${metadata.uid}/${cluster.serial()}`, 5)}`;
    try {
      const draft = newPod(job, spec.template, name, { 'job-name': metadata.name, 'batch.kubernetes.io/job-name': metadata.name });
      api.create(draft);
      api.event(job, 'Normal', 'SuccessfulCreate', `Created pod: ${name}`, 'job-controller');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      api.event(job, 'Warning', 'FailedCreate', `Error creating: ${error.message}`, 'job-controller');
      cluster.retry.set(metadata.uid, cluster.now + 15_000);
    }
  }
  setStatus(cluster, job, { active: api.ownedBy('Pod', job).filter(live).length, succeeded, failed });
}

const FIELDS: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
const ALIASES: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *' };

/** Whether a cron expression is due in the minute of `date`; null when it cannot be read. */
export function cronDue(schedule: string, date: Date): boolean | null {
  const fields = (ALIASES[schedule] ?? schedule).trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const now = [date.getUTCMinutes(), date.getUTCHours(), date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCDay()];
  let due = true;
  for (const [index, field] of fields.entries()) {
    const [low, high] = FIELDS[index];
    let hit = false;
    for (const part of field.split(',')) {
      const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
      if (!match) return null;
      const [from, to = match[2] ? high : from] = match[1] === '*' ? [low, high] : match[1].split('-').map(Number);
      if (from < low || to > high || from > to) return null;
      if (now[index] >= from && now[index] <= to && (now[index] - from) % Number(match[2] ?? 1) === 0) hit = true;
    }
    due &&= hit;
  }
  return due;
}

function syncCronJob(cluster: Cluster, cron: CronJob): void {
  const { api } = cluster;
  const { spec, status, metadata } = cron;
  const jobs = api.ownedBy('Job', cron);
  const running = jobs.filter((job) => !job.status.conditions?.length);
  // The controller reads the schedule in UTC unless the object names a time zone.
  const utc = new Date(fromIso(iso(cluster.now)) - 7 * 3_600_000);
  if (cluster.seconds % 60 === 0 && !spec.suspend && cronDue(spec.schedule, utc)) {
    if (spec.concurrencyPolicy === 'Forbid' && running.length > 0) api.event(cron, 'Normal', 'JobAlreadyActive', 'Not starting job because prior execution is running and concurrency policy is Forbid', 'cronjob-controller');
    else {
      if (spec.concurrencyPolicy === 'Replace') for (const job of running) api.delete(job);
      const name = `${metadata.name}-${Math.floor(utc.getTime() / 60_000)}`;
      if (!api.get('Job', name, metadata.namespace)) {
        api.create({ kind: 'Job', metadata: { name, namespace: metadata.namespace, ownerReferences: ownerOf(cron), labels: { ...spec.jobTemplate.spec.template.metadata?.labels } }, spec: clone(spec.jobTemplate.spec) as unknown as Record<string, unknown> });
        api.event(cron, 'Normal', 'SuccessfulCreate', `Created job ${name}`, 'cronjob-controller');
        status.lastScheduleTime = iso(cluster.now);
        api.touch(cron);
      }
    }
  }
  const ended = (type: string) => jobs.filter((job) => job.status.conditions?.some((condition) => condition.type === type)).sort((a, b) => (a.metadata.creationTimestamp < b.metadata.creationTimestamp ? 1 : -1));
  const good = ended('Complete');
  if (good[0]?.status.completionTime && good[0].status.completionTime !== status.lastSuccessfulTime) {
    status.lastSuccessfulTime = good[0].status.completionTime;
    api.touch(cron);
  }
  for (const job of [...good.slice(spec.successfulJobsHistoryLimit ?? 3), ...ended('Failed').slice(spec.failedJobsHistoryLimit ?? 1)]) api.remove(job);
  status.active = running.map((job) => ({ name: job.metadata.name }));
}

// --- Autoscaling -----------------------------------------------------------------------------------------------------------

function syncAutoscaler(cluster: Cluster, scaler: HorizontalPodAutoscaler): void {
  const { api } = cluster;
  const { spec, status, metadata } = scaler;
  const { kind, name } = spec.scaleTargetRef;
  const target = api.get(kind, name, metadata.namespace) as Deployment | StatefulSet | undefined;
  const source = 'horizontal-pod-autoscaler';
  if (!target?.spec) {
    api.event(scaler, 'Warning', 'FailedGetScale', `${kind.toLowerCase()}s.apps "${name}" not found`, source);
    cluster.setCondition(scaler, 'AbleToScale', 'False', 'FailedGetScale', `the HPA controller was unable to get the target's current scale: ${kind.toLowerCase()}s.apps "${name}" not found`);
    return;
  }
  cluster.setCondition(scaler, 'AbleToScale', 'True', 'ReadyForNewScale', 'recommended size matches current size');
  const pods = api.podsOf(metadata.namespace, target.spec.selector.matchLabels).filter((pod) => live(pod) && cluster.isReady(pod));
  const metric = spec.metrics?.find((entry) => entry.type === 'Resource')?.resource;
  const resource = metric?.name ?? 'cpu';
  const goal = metric?.target.averageUtilization ?? 80;
  const current = target.spec.replicas;
  const [least, most] = [spec.minReplicas ?? 1, spec.maxReplicas];
  const fail = (reason: string, message: string) => {
    api.event(scaler, 'Warning', reason, message, source);
    cluster.setCondition(scaler, 'ScalingActive', 'False', reason, `the HPA was unable to compute the replica count: ${message}`);
    setStatus(cluster, scaler, { currentReplicas: current, currentUtilization: null });
  };
  let wanted = current;
  if (!cluster.metricsUp()) fail('FailedGetResourceMetric', `failed to get ${resource} utilization: unable to get metrics for resource ${resource}: unable to fetch metrics from resource metrics API: the server is currently unable to handle the request (get pods.metrics.k8s.io)`);
  else {
    const bare = pods.flatMap((pod) => pod.spec.containers.filter((container) => !container.resources?.requests?.[resource]).map((container) => ({ pod, container })))[0];
    if (bare) fail('FailedGetResourceMetric', `failed to get ${resource} utilization: missing request for ${resource} in container ${bare.container.name} of Pod ${bare.pod.metadata.name}`);
    else if (pods.length === 0) fail('FailedGetResourceMetric', `failed to get ${resource} utilization: did not receive metrics for targeted pods (pods might be unready)`);
    else {
      const used = pods.reduce((sum, pod) => sum + cluster.usage(pod)[resource === 'memory' ? 'memory' : 'cpu'], 0);
      const asked = pods.reduce((sum, pod) => sum + pod.spec.containers.reduce((total, container) => total + (resource === 'memory' ? memMi(container.resources?.requests?.memory) : cpuM(container.resources?.requests?.cpu)), 0), 0);
      const percent = Math.round((used / asked) * 100);
      const ratio = percent / goal;
      wanted = Math.abs(ratio - 1) <= 0.1 ? current : Math.ceil(pods.length * ratio);
      cluster.setCondition(scaler, 'ScalingActive', 'True', 'ValidMetricFound', `the HPA was able to successfully calculate a replica count from ${resource} resource utilization (percentage of request)`);
      setStatus(cluster, scaler, { currentReplicas: current, currentUtilization: percent });
    }
  }
  const bounded = Math.min(most, Math.max(least, wanted));
  cluster.setCondition(scaler, 'ScalingLimited', bounded !== wanted ? 'True' : 'False', bounded !== wanted ? (wanted > most ? 'TooManyReplicas' : 'TooFewReplicas') : 'DesiredWithinRange', bounded !== wanted ? `the desired replica count is ${wanted > most ? 'more than the maximum' : 'less than the minimum'} replica count` : 'the desired count is within the acceptable range');
  // Going down waits five minutes, so that a short lull does not remove pods.
  const recent = [...(cluster.advice.get(metadata.uid) ?? []), { at: cluster.now, replicas: bounded }].filter((entry) => cluster.now - entry.at <= 300_000);
  cluster.advice.set(metadata.uid, recent);
  const goalCount = bounded < current ? Math.min(current, Math.max(...recent.map((entry) => entry.replicas))) : bounded;
  setStatus(cluster, scaler, { desiredReplicas: goalCount });
  if (goalCount === current) return;
  target.spec.replicas = goalCount;
  target.metadata.generation = (target.metadata.generation ?? 1) + 1;
  api.touch(target);
  status.lastScaleTime = iso(cluster.now);
  api.event(scaler, 'Normal', 'SuccessfulRescale', `New size: ${goalCount}; reason: ${goalCount > current ? `${resource} resource utilization (percentage of request) above target` : 'All metrics below target'}`, source);
}

// --- Storage -------------------------------------------------------------------------------------------------------------------

export function bindClaim(cluster: Cluster, claim: PersistentVolumeClaim): void {
  const { api } = cluster;
  const { namespace = 'default', name, uid } = claim.metadata;
  const kind = api.get('StorageClass', claim.spec.storageClassName ?? '');
  const size = claim.spec.resources?.requests?.storage ?? '1Gi';
  const volume = `pvc-${uid}`;
  if (!api.get('PersistentVolume', volume)) {
    api.create({ kind: 'PersistentVolume', metadata: { name: volume, finalizers: ['kubernetes.io/pv-protection'] }, spec: { capacity: { storage: size }, accessModes: claim.spec.accessModes ?? ['ReadWriteOnce'], storageClassName: claim.spec.storageClassName, persistentVolumeReclaimPolicy: kind?.reclaimPolicy ?? 'Delete', claimRef: { namespace, name, uid } }, status: { phase: 'Bound' } });
    api.event(claim, 'Normal', 'ProvisioningSucceeded', `Successfully provisioned volume ${volume}`, 'csi.paperboat.example');
  }
  claim.spec.volumeName = volume;
  claim.status = { phase: 'Bound', capacity: { storage: size } };
  api.touch(claim);
}

function syncClaim(cluster: Cluster, claim: PersistentVolumeClaim): void {
  const { api } = cluster;
  const { namespace, name } = claim.metadata;
  const users = api.list('Pod', namespace).filter((pod) => live(pod) && pod.spec.volumes?.some((volume) => volume.persistentVolumeClaim?.claimName === name));
  if (claim.metadata.deletionTimestamp) {
    if (api.list('Pod', namespace).some((pod) => pod.spec.volumes?.some((volume) => volume.persistentVolumeClaim?.claimName === name) && pod.status.phase !== 'Succeeded' && pod.status.phase !== 'Failed')) return;
    const volume = api.get('PersistentVolume', claim.spec.volumeName ?? '');
    if (volume?.spec.persistentVolumeReclaimPolicy === 'Delete') {
      api.remove(volume);
      cluster.disks.delete(claim.metadata.uid);
    } else if (volume) {
      volume.status.phase = 'Released';
      api.touch(volume);
    }
    api.remove(claim);
    return;
  }
  if (claim.status.phase === 'Bound') {
    // A bigger request grows the volume when its class allows that.
    const wanted = claim.spec.resources?.requests?.storage;
    if (wanted && memMi(wanted) > memMi(claim.status.capacity?.storage) && cluster.csiUp()) {
      claim.status.capacity = { storage: wanted };
      const volume = api.get('PersistentVolume', claim.spec.volumeName ?? '');
      if (volume) volume.spec.capacity = { storage: wanted };
      const disk = cluster.diskOf(claim);
      delete disk.data.full;
      api.event(claim, 'Normal', 'FileSystemResizeSuccessful', 'MountVolume.NodeExpandVolume succeeded for volume', 'kubelet');
      api.touch(claim);
    }
    return;
  }
  if (claim.spec.storageClassName === undefined) {
    const standard = api.list('StorageClass').find((entry) => entry.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true');
    if (standard) claim.spec.storageClassName = standard.metadata.name;
  }
  const kind = api.get('StorageClass', claim.spec.storageClassName ?? '');
  if (!kind) {
    if (cluster.seconds % 15 === 0) api.event(claim, 'Warning', 'ProvisioningFailed', claim.spec.storageClassName ? `storageclass.storage.k8s.io "${claim.spec.storageClassName}" not found` : 'no persistent volumes available for this claim and no storage class is set', 'persistentvolume-controller');
    return;
  }
  const placed = users.some((pod) => pod.spec.nodeName);
  if (kind.volumeBindingMode === 'WaitForFirstConsumer' && !placed) {
    if (users.length === 0 && cluster.seconds % 15 === 0) api.event(claim, 'Normal', 'WaitForFirstConsumer', 'waiting for first consumer to be created before binding', 'persistentvolume-controller');
    return;
  }
  if (cluster.csiUp()) bindClaim(cluster, claim);
  else if (cluster.seconds % 15 === 0) api.event(claim, 'Normal', 'ExternalProvisioning', `Waiting for a volume to be created either by the external provisioner '${kind.provisioner}' or manually by the system administrator.`, 'persistentvolume-controller');
}

// --- Nodes ----------------------------------------------------------------------------------------------------------------------

const UNREACHABLE = 'node.kubernetes.io/unreachable';
const NOT_READY = 'node.kubernetes.io/not-ready';

/** Watches the heartbeat of the nodes, and moves pods away from the ones that stay silent. */
function watchNodes(cluster: Cluster): void {
  const { api } = cluster;
  for (const node of api.list('Node')) {
    const machine = cluster.machines.get(node.metadata.name);
    if (!machine) continue;
    const ready = node.status.conditions.find((condition) => condition.type === 'Ready');
    if (cluster.now - machine.heartbeat > 40_000 && ready?.status !== 'Unknown') {
      for (const type of ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'Ready']) cluster.setCondition(node, type, 'Unknown', 'NodeStatusUnknown', 'Kubelet stopped posting node status.');
      api.event(node, 'Normal', 'NodeNotReady', `Node ${node.metadata.name} status is now: NodeNotReady`, 'node-controller');
      for (const pod of cluster.podsOn(node.metadata.name)) if (cluster.isReady(pod)) {
        cluster.setCondition(pod, 'Ready', 'False', 'NodeNotReady');
        api.touch(pod);
      }
      api.touch(node);
    }
    const state = node.status.conditions.find((condition) => condition.type === 'Ready')?.status;
    const wanted = state === 'Unknown' ? UNREACHABLE : state === 'False' ? NOT_READY : null;
    const others = (node.spec.taints ?? []).filter((taint) => ![UNREACHABLE, NOT_READY].includes(taint.key));
    const taints = wanted ? [...others, { key: wanted, effect: 'NoSchedule' }, { key: wanted, effect: 'NoExecute' }] : others;
    if (canonical(taints) !== canonical(node.spec.taints ?? [])) {
      node.spec.taints = taints;
      api.touch(node);
    }
    for (const taint of (node.spec.taints ?? []).filter((entry) => entry.effect === 'NoExecute')) {
      const since = wanted === taint.key ? fromIso(node.status.conditions.find((condition) => condition.type === 'Ready')?.lastTransitionTime) : 0;
      for (const pod of cluster.podsOn(node.metadata.name)) {
        if (pod.metadata.deletionTimestamp || tolerates(pod.spec.tolerations, taint) || pod.metadata.ownerReferences?.[0]?.kind === 'DaemonSet') continue;
        const patience = wanted === taint.key ? 300_000 : 0;
        if (cluster.now - since < patience) continue;
        api.event(pod, 'Normal', 'TaintManagerEviction', `Marking for deletion Pod ${pod.metadata.namespace}/${pod.metadata.name}`, 'taint-eviction-controller');
        api.delete(pod);
      }
    }
  }
}

// --- Certificates, load balancers and tidying up -----------------------------------------------------------------------------------

interface Certificate extends KObject {
  spec: { secretName: string; dnsNames: string[]; issuerRef: { name: string; kind?: string } };
  status?: { conditions?: Pod['status']['conditions']; notAfter?: string };
}

/** cert-manager: keeps the secret behind a Certificate filled and fresh. */
function syncCertificates(cluster: Cluster): void {
  const { api } = cluster;
  if (!api.list('Certificate').length) return;
  const up = cluster.appRuns('cert-manager', 'cert-manager');
  for (const certificate of api.list('Certificate') as Certificate[]) {
    const { spec, metadata } = certificate;
    if (metadata.deletionTimestamp) continue;
    const secret = api.get('Secret', spec.secretName, metadata.namespace);
    certificate.status ??= { conditions: [] };
    const end = fromIso(certificate.status.notAfter);
    const fine = secret !== undefined && end - cluster.now > 30 * 86_400_000;
    if (fine || !up) continue;
    const issuer = api.get('ClusterIssuer', spec.issuerRef.name);
    if (!issuer) {
      cluster.setCondition(certificate as never, 'Ready', 'False', 'IssuerNotFound', `Referenced "${spec.issuerRef.kind ?? 'ClusterIssuer'}" not found: clusterissuer.cert-manager.io "${spec.issuerRef.name}" not found`);
      if (cluster.seconds % 15 === 0) api.event(certificate, 'Warning', 'IssuerNotFound', `Referenced "ClusterIssuer" not found: clusterissuer.cert-manager.io "${spec.issuerRef.name}" not found`, 'cert-manager');
      continue;
    }
    const notAfter = cluster.now + 90 * 86_400_000;
    const text = writeCertificate({ subject: spec.dnsNames[0], issuer: "C = US, O = Let's Encrypt, CN = R13", names: spec.dnsNames, notBefore: cluster.now, notAfter });
    const data = { 'tls.crt': encode(text), 'tls.key': encode('-----BEGIN PRIVATE KEY-----\n(lab key)\n-----END PRIVATE KEY-----\n') };
    if (secret) {
      secret.data = data;
      api.touch(secret);
    } else api.create({ kind: 'Secret', type: 'kubernetes.io/tls', metadata: { name: spec.secretName, namespace: metadata.namespace }, data });
    certificate.status.notAfter = iso(notAfter);
    cluster.setCondition(certificate as never, 'Ready', 'True', 'Ready', 'Certificate is up to date and has not expired');
    api.event(certificate, 'Normal', 'Issuing', 'The certificate has been successfully issued', 'cert-manager');
  }
}

function assignBalancers(cluster: Cluster): void {
  const waiting = cluster.api.list('Service').filter((service) => service.spec.type === 'LoadBalancer' && !service.status?.loadBalancer?.ingress);
  if (waiting.length === 0 || !cluster.appRuns('metallb', 'metallb-system')) return;
  const used = new Set(cluster.api.list('Service').flatMap((service) => service.status?.loadBalancer?.ingress?.map((entry) => entry.ip) ?? []));
  for (const service of waiting) {
    const ip = Array.from({ length: 10 }, (_, index) => `203.0.113.${80 + index}`).find((candidate) => !used.has(candidate));
    if (!ip) return cluster.api.event(service, 'Warning', 'AllocationFailed', `Failed to allocate IP for "${service.metadata.namespace}/${service.metadata.name}": no available IPs`, 'metallb-controller');
    service.status = { loadBalancer: { ingress: [{ ip }] } };
    used.add(ip);
    cluster.api.touch(service);
    cluster.api.event(service, 'Normal', 'IPAllocated', `Assigned IP ["${ip}"]`, 'metallb-controller');
  }
}

/** Says in the status of a namespace what keeps it from going away. */
function explainLeftovers(cluster: Cluster, namespace: Namespace, left: KObject[]): void {
  const counted = (names: string[]) => [...new Set(names)].sort().map((name) => [name, names.filter((entry) => entry === name).length] as const);
  const kinds = counted(left.map((object) => kindOf(object.kind)?.plural ?? object.kind)).map(([name, count]) => `${name} has ${count} resource instances`).join(', ');
  const finalizers = counted(left.flatMap((object) => object.metadata.finalizers ?? [])).map(([name, count]) => `${name} in ${count} resource instances`).join(', ');
  const wanted: [string, string, string][] = [['NamespaceContentRemaining', 'SomeResourcesRemain', `Some resources are remaining: ${kinds}`]];
  if (finalizers) wanted.push(['NamespaceFinalizersRemaining', 'SomeFinalizersRemain', `Some content in the namespace has finalizers remaining: ${finalizers}`]);
  const had = namespace.status.conditions ?? [];
  if (had.length === wanted.length && wanted.every(([, , message], index) => had[index].message === message)) return;
  namespace.status.conditions = wanted.map(([type, reason, message]) => ({ type, status: 'True', reason, message, lastTransitionTime: namespace.metadata.deletionTimestamp ?? iso(cluster.now) }));
  cluster.api.touch(namespace);
}

function collectGarbage(cluster: Cluster): void {
  const { api } = cluster;
  const alive = new Set(api.all().map((object) => object.metadata.uid));
  for (const object of api.all()) {
    const owners = object.metadata.ownerReferences;
    if (owners?.length && !owners.some((owner) => alive.has(owner.uid)) && !object.metadata.deletionTimestamp) api.delete(object);
  }
  for (const namespace of api.list('Namespace').filter((entry) => entry.status.phase === 'Terminating')) {
    const content = api.all().filter((object) => object.metadata.namespace === namespace.metadata.name);
    for (const object of content) if (!object.metadata.deletionTimestamp) api.delete(object);
    const left = api.all().filter((object) => object.metadata.namespace === namespace.metadata.name && object.kind !== 'Event');
    if (left.length === 0) {
      for (const object of content) api.remove(object);
      api.remove(namespace);
    } else explainLeftovers(cluster, namespace, left);
  }
  // A pod that waits for no kubelet can go at once.
  for (const pod of api.list('Pod')) if (pod.metadata.deletionTimestamp && !pod.spec.nodeName && !pod.metadata.finalizers?.length) api.remove(pod);
}

/** One round of every controller. */
export function reconcile(cluster: Cluster, dirty: boolean): void {
  const { api } = cluster;
  watchNodes(cluster);
  if (dirty) {
    for (const deployment of api.list('Deployment')) if (!deployment.metadata.deletionTimestamp) syncDeployment(cluster, deployment);
    for (const set of api.list('ReplicaSet')) syncReplicaSet(cluster, set);
    for (const set of api.list('StatefulSet')) syncStatefulSet(cluster, set);
    for (const set of api.list('DaemonSet')) syncDaemonSet(cluster, set);
    collectGarbage(cluster);
  }
  for (const job of api.list('Job')) syncJob(cluster, job);
  for (const cron of api.list('CronJob')) syncCronJob(cluster, cron);
  for (const claim of api.list('PersistentVolumeClaim')) syncClaim(cluster, claim);
  if (cluster.seconds % 15 === 0) for (const scaler of api.list('HorizontalPodAutoscaler')) syncAutoscaler(cluster, scaler);
  if (cluster.seconds % 5 === 0) {
    syncCertificates(cluster);
    assignBalancers(cluster);
  }
}
