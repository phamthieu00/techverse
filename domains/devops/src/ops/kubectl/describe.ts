import { podUsage } from '../cluster/api';
import type { Cluster } from '../cluster/cluster';
import { revisionOf } from '../cluster/controllers';
import { endpoints, readCertificate } from '../cluster/network';
import { requested } from '../cluster/scheduler';
import type { Condition, Container, ContainerStatus, KindMap, KObject, NetworkPolicyPeer, Pod, PodSpec, PodTemplate, Probe, Selector } from '../cluster/types';
import { age, cpuM, decode, fromIso, memMi, showCpu, showMem, showSelector } from '../cluster/units';
import { table } from './call';
import { budget, hpaTargets, nodeRoles, podState, quotaRows, toYaml } from './output';

/** `kubectl describe`: an object with everything around it that explains its state. */
type Field = [name: string, value: string | string[]];

const pad = (text: string, by: number): string => text.split('\n').map((line) => (line === '' ? line : ' '.repeat(by) + line)).join('\n');

/** `Name:   value` lines with the values in one column; a list goes on below its first line. */
function fields(list: Field[], indent = 0): string {
  const width = Math.max(...list.map(([name]) => name.length)) + 3;
  return list.map(([name, value]) => (Array.isArray(value) ? (value.length > 0 ? value : ['<none>']) : [value]).map((line, index) => `${' '.repeat(indent)}${(index === 0 ? `${name}:` : '').padEnd(width)}${line}`.trimEnd()).join('\n')).join('\n') + '\n';
}

const pairs = (map: Record<string, string> | undefined, sign = '='): string[] => Object.entries(map ?? {}).filter(([key]) => !key.endsWith('last-applied-configuration')).map(([key, value]) => `${key}${sign}${value}`);
const date = (text: string | undefined): string => (text ? new Date(fromIso(text)).toUTCString().replace('GMT', '+0700') : '<unset>');

function head(object: KObject): Field[] {
  const { metadata } = object;
  return [['Name', metadata.name], ...(metadata.namespace ? ([['Namespace', metadata.namespace]] as Field[]) : []), ['Labels', pairs(metadata.labels)], ['Annotations', pairs(metadata.annotations, ': ')]];
}

export function eventTable(cluster: Cluster, object: KObject): string {
  const events = cluster.api.eventsOf(object).sort((a, b) => a.last - b.last);
  if (events.length === 0) return 'Events:  <none>\n';
  const rows = events.map((event) => [event.type, event.reason, event.count > 1 ? `${age(cluster.now - event.last)} (x${event.count} over ${age(cluster.now - event.first)})` : age(cluster.now - event.last), event.source, event.message]);
  return `Events:\n${pad(table([['Type', 'Reason', 'Age', 'From', 'Message'], ['----', '------', '----', '----', '-------'], ...rows], 2), 2)}`;
}

const conditionTable = (conditions: Condition[] | undefined, columns: 'short' | 'reason' | 'message'): string =>
  (conditions ?? []).length === 0
    ? ''
    : `Conditions:\n${pad(table([columns === 'short' ? ['Type', 'Status'] : columns === 'reason' ? ['Type', 'Status', 'Reason'] : ['Type', 'Status', 'Reason', 'Message'], columns === 'short' ? ['----', '------'] : columns === 'reason' ? ['----', '------', '------'] : ['----', '------', '------', '-------'], ...(conditions ?? []).map((entry) => [entry.type, entry.status, entry.reason ?? '', entry.message ?? ''].slice(0, columns === 'short' ? 2 : columns === 'reason' ? 3 : 4))], 2), 2)}`;

// --- Pods and templates -------------------------------------------------------------------

function showProbe(probe: Probe): string {
  const { httpGet, tcpSocket, exec } = probe;
  const what = httpGet ? `http-get http://:${httpGet.port}${httpGet.path ?? '/'}` : tcpSocket ? `tcp-socket :${tcpSocket.port}` : `exec [${exec?.command.join(' ') ?? ''}]`;
  return `${what} delay=${probe.initialDelaySeconds ?? 0}s timeout=${probe.timeoutSeconds ?? 1}s period=${probe.periodSeconds ?? 10}s #success=${probe.successThreshold ?? 1} #failure=${probe.failureThreshold ?? 3}`;
}

function stateFields(name: string, state: ContainerStatus['state']): Field[] {
  if (state.running) return [[name, 'Running'], ['  Started', date(state.running.startedAt)]];
  if (state.terminated) return [[name, 'Terminated'], ['  Reason', state.terminated.reason], ['  Exit Code', String(state.terminated.exitCode)], ['  Started', date(state.terminated.startedAt)], ['  Finished', date(state.terminated.finishedAt)]];
  return state.waiting ? [[name, 'Waiting'], ['  Reason', state.waiting.reason]] : [];
}

function containerText(container: Container, status?: ContainerStatus): string {
  const env = (container.env ?? []).map((entry) => {
    const { configMapKeyRef, secretKeyRef, fieldRef } = entry.valueFrom ?? {};
    return `${entry.name}:  ${configMapKeyRef ? `<set to the key '${configMapKeyRef.key}' of config map '${configMapKeyRef.name}'>  Optional: ${configMapKeyRef.optional ?? false}` : secretKeyRef ? `<set to the key '${secretKeyRef.key}' in secret '${secretKeyRef.name}'>  Optional: ${secretKeyRef.optional ?? false}` : fieldRef ? `(v1:${fieldRef.fieldPath})` : (entry.value ?? '')}`;
  });
  const from = (container.envFrom ?? []).map((entry) => (entry.configMapRef ? `${entry.configMapRef.name}  ConfigMap  Optional: ${entry.configMapRef.optional ?? false}` : `${entry.secretRef?.name}  Secret  Optional: ${entry.secretRef?.optional ?? false}`));
  const list: Field[] = [
    ['Image', container.image],
    ['Port', container.ports?.map((port) => `${port.containerPort}/${port.protocol ?? 'TCP'}${port.name ? ` (${port.name})` : ''}`).join(', ') ?? '<none>'],
    ...(container.command ? ([['Command', container.command]] as Field[]) : []),
    ...(container.args ? ([['Args', container.args]] as Field[]) : []),
    ...(status ? [...stateFields('State', status.state), ...stateFields('Last State', status.lastState), ['Ready', status.ready ? 'True' : 'False'] as Field, ['Restart Count', String(status.restartCount)] as Field] : []),
    ...(['limits', 'requests'] as const).flatMap((group): Field[] => (container.resources?.[group] ? [[group === 'limits' ? 'Limits' : 'Requests', pairs(container.resources[group], ': ')]] : [])),
    ...(['livenessProbe', 'readinessProbe', 'startupProbe'] as const).flatMap((name): Field[] => {
      const probe = container[name];
      return probe ? [[`${name[0].toUpperCase()}${name.slice(1, -5)}`, showProbe(probe)]] : [];
    }),
    ...(from.length > 0 ? ([['Environment Variables from', from]] as Field[]) : []),
    ['Environment', env],
    ['Mounts', (container.volumeMounts ?? []).map((mount) => `${mount.mountPath} from ${mount.name} (${mount.readOnly ? 'ro' : 'rw'}${mount.subPath ? `,path="${mount.subPath}"` : ''})`)],
  ];
  return `  ${container.name}:\n${fields(list, 4)}`;
}

function volumesText(spec: PodSpec): string {
  if (!spec.volumes?.length) return 'Volumes:  <none>\n';
  return `Volumes:\n${spec.volumes
    .map((volume) => {
      const list: Field[] = volume.configMap
        ? [['Type', 'ConfigMap (a volume populated by a ConfigMap)'], ['Name', volume.configMap.name], ['Optional', String(volume.configMap.optional ?? false)]]
        : volume.secret
          ? [['Type', 'Secret (a volume populated by a Secret)'], ['SecretName', volume.secret.secretName], ['Optional', String(volume.secret.optional ?? false)]]
          : volume.persistentVolumeClaim
            ? [['Type', 'PersistentVolumeClaim (a reference to a PersistentVolumeClaim in the same namespace)'], ['ClaimName', volume.persistentVolumeClaim.claimName]]
            : volume.hostPath
              ? [['Type', 'HostPath (bare host directory volume)'], ['Path', volume.hostPath.path]]
              : [['Type', "EmptyDir (a temporary directory that shares a pod's lifetime)"]];
      return `  ${volume.name}:\n${fields(list, 4)}`;
    })
    .join('')}`;
}

function podText(cluster: Cluster, pod: Pod): string {
  const { spec, status } = pod;
  const statusOf = (name: string, list: ContainerStatus[] | undefined) => list?.find((entry) => entry.name === name);
  const owner = pod.metadata.ownerReferences?.[0];
  const state = podState(pod);
  return [
    fields([
      ['Name', pod.metadata.name],
      ['Namespace', pod.metadata.namespace ?? ''],
      ...(spec.priorityClassName ? ([['Priority Class Name', spec.priorityClassName]] as Field[]) : []),
      ['Service Account', spec.serviceAccountName ?? 'default'],
      ['Node', spec.nodeName ? `${spec.nodeName}/${status.hostIP ?? ''}` : '<none>'],
      ...(status.startTime ? ([['Start Time', date(status.startTime)]] as Field[]) : []),
      ['Labels', pairs(pod.metadata.labels)],
      ['Annotations', pairs(pod.metadata.annotations, ': ')],
      ['Status', state === 'Terminating' ? `Terminating (lasts ${age(cluster.now - fromIso(pod.metadata.deletionTimestamp))})` : status.phase],
      ...(status.reason ? ([['Reason', status.reason], ['Message', status.message ?? '']] as Field[]) : []),
      ['IP', status.podIP ?? ''],
      ...(owner ? ([['Controlled By', `${owner.kind}/${owner.name}`]] as Field[]) : []),
    ]),
    spec.initContainers?.length ? `Init Containers:\n${spec.initContainers.map((container) => containerText(container, statusOf(container.name, status.initContainerStatuses))).join('')}` : '',
    `Containers:\n${spec.containers.map((container) => containerText(container, statusOf(container.name, status.containerStatuses))).join('')}`,
    spec.ephemeralContainers?.length ? `Ephemeral Containers:\n${spec.ephemeralContainers.map((container) => containerText(container)).join('')}` : '',
    conditionTable(status.conditions, 'short'),
    volumesText(spec),
    fields([['QoS Class', status.qosClass ?? 'BestEffort'], ['Node-Selectors', pairs(spec.nodeSelector)], ['Tolerations', (spec.tolerations ?? []).map((entry) => `${entry.key ?? ''}${entry.value ? `=${entry.value}` : ''}${entry.effect ? `:${entry.effect}` : ''} op=${entry.operator ?? 'Equal'}`)]]),
    eventTable(cluster, pod),
  ].join('');
}

function templateText(template: PodTemplate): string {
  const { spec } = template;
  return `Pod Template:\n${fields([['Labels', pairs(template.metadata?.labels)], ...(template.metadata?.annotations ? ([['Annotations', pairs(template.metadata.annotations, ': ')]] as Field[]) : []), ...(spec.serviceAccountName ? ([['Service Account', spec.serviceAccountName]] as Field[]) : [])], 2)}${spec.initContainers?.length ? `  Init Containers:\n${pad(spec.initContainers.map((container) => containerText(container)).join(''), 1)}` : ''}  Containers:\n${pad(spec.containers.map((container) => containerText(container)).join(''), 1)}${pad(volumesText(spec), 2)}`;
}

function podCount(cluster: Cluster, namespace: string | undefined, selector: Selector): string {
  const pods = cluster.api.podsOf(namespace, selector.matchLabels);
  const count = (phase: string) => pods.filter((pod) => pod.status.phase === phase).length;
  return `${count('Running')} Running / ${count('Pending')} Waiting / ${count('Succeeded')} Succeeded / ${count('Failed')} Failed`;
}

// --- Other kinds -------------------------------------------------------------------------------

const peers = (list: NetworkPolicyPeer[] | undefined): string[] =>
  (list ?? []).length === 0 ? ['<any> (traffic not restricted by source)'] : (list ?? []).map((peer) => (peer.ipBlock ? `IPBlock: ${peer.ipBlock.cidr}` : [peer.namespaceSelector ? `NamespaceSelector: ${showSelector(peer.namespaceSelector)}` : '', peer.podSelector ? `PodSelector: ${showSelector(peer.podSelector)}` : ''].filter(Boolean).join(' and ')));

function nodeText(cluster: Cluster, node: KindMap['Node']): string {
  const { name } = node.metadata;
  const pods = cluster.podsOn(name).filter((pod) => pod.status.phase !== 'Succeeded' && pod.status.phase !== 'Failed');
  const total = requested(cluster, name);
  const [cpu, memory] = [cpuM(node.status.allocatable.cpu), memMi(node.status.allocatable.memory)];
  const percent = (value: number, all: number) => `(${Math.round((value / all) * 100)}%)`;
  const conditions = table([['Type', 'Status', 'LastTransitionTime', 'Reason', 'Message'], ['----', '------', '------------------', '------', '-------'], ...node.status.conditions.map((entry) => [entry.type, entry.status, date(entry.lastTransitionTime), entry.reason ?? '', entry.message ?? ''])], 2);
  const rows = pods.map((pod) => {
    const usage = podUsage(pod.spec);
    return [pod.metadata.namespace ?? '', pod.metadata.name, `${showCpu(usage['requests.cpu'])} ${percent(usage['requests.cpu'], cpu)}`, `${showCpu(usage['limits.cpu'])} ${percent(usage['limits.cpu'], cpu)}`, `${showMem(usage['requests.memory'])} ${percent(usage['requests.memory'], memory)}`, `${showMem(usage['limits.memory'])} ${percent(usage['limits.memory'], memory)}`, age(cluster.now - fromIso(pod.metadata.creationTimestamp))];
  });
  return [
    fields([['Name', name], ['Roles', nodeRoles(node)], ['Labels', pairs(node.metadata.labels)], ['Annotations', pairs(node.metadata.annotations, ': ')], ['CreationTimestamp', date(node.metadata.creationTimestamp)], ['Taints', (node.spec.taints ?? []).map((taint) => `${taint.key}${taint.value ? `=${taint.value}` : ''}:${taint.effect}`)], ['Unschedulable', String(node.spec.unschedulable ?? false)]]),
    `Conditions:\n${pad(conditions, 2)}`,
    `Addresses:\n${fields(node.status.addresses.map((entry): Field => [entry.type, entry.address]), 2)}`,
    `Capacity:\n${fields(Object.entries(node.status.capacity), 2)}`,
    `Allocatable:\n${fields(Object.entries(node.status.allocatable), 2)}`,
    `System Info:\n${fields([['Kernel Version', node.status.nodeInfo.kernelVersion], ['OS Image', node.status.nodeInfo.osImage], ['Container Runtime Version', node.status.nodeInfo.containerRuntimeVersion], ['Kubelet Version', node.status.nodeInfo.kubeletVersion]], 2)}`,
    `Non-terminated Pods:  (${pods.length} in total)\n${pad(table([['Namespace', 'Name', 'CPU Requests', 'CPU Limits', 'Memory Requests', 'Memory Limits', 'Age'], ['---------', '----', '------------', '----------', '---------------', '-------------', '---'], ...rows], 2), 2)}`,
    `Allocated resources:\n  (Total limits may be over 100 percent, i.e., overcommitted.)\n${pad(table([['Resource', 'Requests', 'Limits'], ['--------', '--------', '------'], ['cpu', `${showCpu(total.cpu)} ${percent(total.cpu, cpu)}`, `${showCpu(total.cpuLimit)} ${percent(total.cpuLimit, cpu)}`], ['memory', `${showMem(total.memory)} ${percent(total.memory, memory)}`, `${showMem(total.memoryLimit)} ${percent(total.memoryLimit, memory)}`]], 2), 2)}`,
    eventTable(cluster, node),
  ].join('');
}

export function describe(cluster: Cluster, object: KObject): string {
  const { api } = cluster;
  const events = eventTable(cluster, object);
  const typed = object as KindMap[keyof KindMap];
  switch (typed.kind) {
    case 'Pod':
      return podText(cluster, typed);
    case 'Node':
      return nodeText(cluster, typed);
    case 'Deployment': {
      const { spec, status } = typed;
      const sets = api.ownedBy('ReplicaSet', typed).sort((a, b) => revisionOf(b) - revisionOf(a));
      const show = (list: KindMap['ReplicaSet'][]) => list.map((set) => `${set.metadata.name} (${set.status.replicas}/${set.spec.replicas} replicas created)`).join(', ') || '<none>';
      const [current, ...old] = sets;
      return [
        fields([
          ...head(typed).slice(0, 2),
          ['CreationTimestamp', date(typed.metadata.creationTimestamp)],
          ...head(typed).slice(2),
          ['Selector', showSelector(spec.selector)],
          ['Replicas', `${spec.replicas} desired | ${status.updatedReplicas} updated | ${status.replicas} total | ${status.availableReplicas} available | ${status.unavailableReplicas} unavailable`],
          ['StrategyType', spec.strategy?.type ?? 'RollingUpdate'],
          ['MinReadySeconds', String(spec.minReadySeconds ?? 0)],
          ...(spec.strategy?.rollingUpdate ? ([['RollingUpdateStrategy', `${spec.strategy.rollingUpdate.maxUnavailable} max unavailable, ${spec.strategy.rollingUpdate.maxSurge} max surge`]] as Field[]) : []),
        ]),
        templateText(spec.template),
        conditionTable(status.conditions, 'reason'),
        fields([['OldReplicaSets', show(old)], ['NewReplicaSet', show(current ? [current] : [])]]),
        events,
      ].join('');
    }
    case 'ReplicaSet':
      return [fields([...head(typed).slice(0, 2), ['Selector', showSelector(typed.spec.selector)], ...head(typed).slice(2), ['Controlled By', typed.metadata.ownerReferences?.map((owner) => `${owner.kind}/${owner.name}`).join() ?? '<none>'], ['Replicas', `${typed.status.replicas} current / ${typed.spec.replicas} desired`], ['Pods Status', podCount(cluster, typed.metadata.namespace, typed.spec.selector)]]), templateText(typed.spec.template), conditionTable(typed.status.conditions, 'reason'), events].join('');
    case 'StatefulSet':
    case 'DaemonSet':
      return [
        fields([
          ...head(typed).slice(0, 2),
          ['Selector', showSelector(typed.spec.selector)],
          ...head(typed).slice(2),
          ...(typed.kind === 'StatefulSet' ? ([['Replicas', `${typed.spec.replicas} desired | ${typed.status.replicas} total`], ['Update Strategy', typed.spec.updateStrategy?.type ?? 'RollingUpdate'], ['  Partition', String(typed.spec.updateStrategy?.rollingUpdate?.partition ?? 0)]] as Field[]) : ([['Desired Number of Nodes Scheduled', String(typed.status.desiredNumberScheduled)], ['Current Number of Nodes Scheduled', String(typed.status.currentNumberScheduled)], ['Number of Nodes Scheduled with Up-to-date Pods', String(typed.status.updatedNumberScheduled)], ['Number of Nodes Scheduled with Available Pods', String(typed.status.numberAvailable)]] as Field[])),
          ['Pods Status', podCount(cluster, typed.metadata.namespace, typed.spec.selector)],
        ]),
        templateText(typed.spec.template),
        typed.kind === 'StatefulSet' && typed.spec.volumeClaimTemplates ? `Volume Claims:\n${typed.spec.volumeClaimTemplates.map((claim) => fields([['Name', claim.metadata.name], ['StorageClass', claim.spec.storageClassName ?? ''], ['Capacity', claim.spec.resources?.requests?.storage ?? '']], 2)).join('')}` : '',
        events,
      ].join('');
    case 'Job':
      return [fields([...head(typed), ['Parallelism', String(typed.spec.parallelism ?? 1)], ['Completions', String(typed.spec.completions ?? 1)], ['Backoff Limit', String(typed.spec.backoffLimit ?? 6)], ['Start Time', date(typed.status.startTime)], ...(typed.status.completionTime ? ([['Completed At', date(typed.status.completionTime)]] as Field[]) : []), ['Pods Statuses', `${typed.status.active} Active (0 Ready) / ${typed.status.succeeded} Succeeded / ${typed.status.failed} Failed`]]), templateText(typed.spec.template), conditionTable(typed.status.conditions, 'message'), events].join('');
    case 'CronJob':
      return [fields([...head(typed), ['Schedule', typed.spec.schedule], ['Concurrency Policy', typed.spec.concurrencyPolicy ?? 'Allow'], ['Suspend', typed.spec.suspend ? 'True' : 'False'], ['Successful Job History Limit', String(typed.spec.successfulJobsHistoryLimit)], ['Failed Job History Limit', String(typed.spec.failedJobsHistoryLimit)]]), templateText(typed.spec.jobTemplate.spec.template), fields([['Last Schedule Time', date(typed.status.lastScheduleTime)], ['Active Jobs', typed.status.active?.map((job) => job.name).join(', ') || '<none>']]), events].join('');
    case 'Service': {
      const { spec } = typed;
      const ports = (spec.ports ?? []).flatMap((port): Field[] => {
        const ready = endpoints(cluster, typed, port).filter((entry) => entry.ready).map((entry) => `${entry.run.pod.status.podIP}:${entry.port}`);
        return [['Port', `${port.name ?? '<unset>'}  ${port.port}/${port.protocol ?? 'TCP'}`], ['TargetPort', `${port.targetPort ?? port.port}/${port.protocol ?? 'TCP'}`], ...(port.nodePort ? ([['NodePort', `${port.name ?? '<unset>'}  ${port.nodePort}/${port.protocol ?? 'TCP'}`]] as Field[]) : []), ['Endpoints', ready.join(',')]];
      });
      return `${fields([...head(typed), ['Selector', showSelector({ matchLabels: spec.selector ?? {} })], ['Type', spec.type ?? 'ClusterIP'], ['IP', spec.clusterIP ?? ''], ...(typed.status?.loadBalancer?.ingress ? ([['LoadBalancer Ingress', typed.status.loadBalancer.ingress.map((entry) => entry.ip).join(', ')]] as Field[]) : []), ...ports, ['Session Affinity', 'None']])}${events}`;
    }
    case 'Ingress': {
      const rows = (typed.spec.rules ?? []).flatMap((rule) =>
        (rule.http?.paths ?? []).map((path, index) => {
          const { name, port } = path.backend.service;
          const service = api.get('Service', name, typed.metadata.namespace);
          const found = service?.spec.ports?.find((entry) => (port.number !== undefined ? entry.port === port.number : entry.name === port.name));
          const targets = service && found ? endpoints(cluster, service, found).filter((entry) => entry.ready).map((entry) => `${entry.run.pod.status.podIP}:${entry.port}`).join(',') : `<error: ${service ? 'port' : `services "${name}"`} not found>`;
          return [index === 0 ? (rule.host ?? '*') : '', path.path ?? '/', `${name}:${port.number ?? port.name} (${targets})`];
        }),
      );
      return `${fields([...head(typed), ['Ingress Class', typed.spec.ingressClassName ?? '<none>'], ['TLS', (typed.spec.tls ?? []).map((tls) => `${tls.secretName} terminates ${tls.hosts?.join(',')}`)]])}Rules:\n${pad(table([['Host', 'Path', 'Backends'], ['----', '----', '--------'], ...rows], 2), 2)}${events}`;
    }
    case 'ConfigMap':
      return `${fields(head(typed))}\nData\n====\n${Object.entries(typed.data ?? {}).map(([key, value]) => `${key}:\n----\n${value}\n\n`).join('')}\n${events}`;
    case 'Secret': {
      const certificate = readCertificate(decode(typed.data?.['tls.crt'] ?? ''));
      return `${fields(head(typed))}\nType:  ${typed.type}\n\nData\n====\n${Object.entries(typed.data ?? {}).map(([key, value]) => `${key}:  ${decode(value)?.length ?? 0} bytes\n`).join('')}${certificate ? '' : ''}`;
    }
    case 'PersistentVolumeClaim': {
      const users = api.list('Pod', typed.metadata.namespace).filter((pod) => pod.spec.volumes?.some((volume) => volume.persistentVolumeClaim?.claimName === typed.metadata.name));
      return `${fields([...head(typed).slice(0, 2), ['StorageClass', typed.spec.storageClassName ?? ''], ['Status', typed.metadata.deletionTimestamp ? 'Terminating' : typed.status.phase], ['Volume', typed.spec.volumeName ?? ''], ...head(typed).slice(2), ['Finalizers', `[${typed.metadata.finalizers?.join(' ') ?? ''}]`], ['Capacity', typed.status.capacity?.storage ?? ''], ['Access Modes', typed.spec.accessModes?.join(',') ?? ''], ['Used By', users.map((pod) => pod.metadata.name)]])}${events}`;
    }
    case 'HorizontalPodAutoscaler':
      return `${fields([...head(typed), ['Reference', `${typed.spec.scaleTargetRef.kind}/${typed.spec.scaleTargetRef.name}`], ['Metrics', `( current / target )  ${hpaTargets(typed)}`], ['Min replicas', String(typed.spec.minReplicas)], ['Max replicas', String(typed.spec.maxReplicas)], ['Deployment pods', `${typed.status.currentReplicas} current / ${typed.status.desiredReplicas} desired`]])}${conditionTable(typed.status.conditions, 'message')}${events}`;
    case 'PodDisruptionBudget': {
      const state = budget(cluster, typed);
      return `${fields([['Name', typed.metadata.name], ['Namespace', typed.metadata.namespace ?? ''], ...(typed.spec.minAvailable !== undefined ? ([['Min available', String(typed.spec.minAvailable)]] as Field[]) : [['Max unavailable', String(typed.spec.maxUnavailable)] as Field]), ['Selector', showSelector(typed.spec.selector)]])}Status:\n${fields([['Allowed disruptions', String(state.allowed)], ['Current', String(state.healthy)], ['Desired', String(state.needed)], ['Total', String(state.expected)]], 4)}${events}`;
    }
    case 'ResourceQuota':
      return `${fields([['Name', typed.metadata.name], ['Namespace', typed.metadata.namespace ?? '']])}${table([['Resource', 'Used', 'Hard'], ['--------', '----', '----'], ...quotaRows(cluster, typed)], 2)}`;
    case 'LimitRange':
      return `${fields([['Name', typed.metadata.name], ['Namespace', typed.metadata.namespace ?? '']])}${table([['Type', 'Resource', 'Max', 'Default Request', 'Default Limit'], ['----', '--------', '---', '---------------', '-------------'], ...typed.spec.limits.flatMap((limit) => ['cpu', 'memory'].map((resource) => [limit.type, resource, limit.max?.[resource] ?? '-', limit.defaultRequest?.[resource] ?? '-', limit.default?.[resource] ?? '-']))], 2)}`;
    case 'NetworkPolicy': {
      const { spec } = typed;
      const rules = (name: 'Ingress' | 'Egress', word: string, list: { peers?: NetworkPolicyPeer[]; ports?: { port?: number | string; protocol?: string }[] }[] | undefined) => {
        if (!spec.policyTypes?.includes(name)) return `  Not affecting ${name.toLowerCase()} traffic\n`;
        if (!list?.length) return `  Allowing ${name.toLowerCase()} traffic:\n    <none> (Selected pods are isolated for ${name.toLowerCase()} connectivity)\n`;
        return `  Allowing ${name.toLowerCase()} traffic:\n${list.map((rule) => `${(rule.ports?.length ? rule.ports : [undefined]).map((port) => `    To Port: ${port ? `${port.port ?? '<any>'}/${port.protocol ?? 'TCP'}` : '<any> (traffic allowed to all ports)'}\n`).join('')}    ${word}:\n${peers(rule.peers).map((peer) => `      ${peer}\n`).join('')}`).join('    ----------\n')}`;
      };
      return `${fields([['Name', typed.metadata.name], ['Namespace', typed.metadata.namespace ?? ''], ['Created on', date(typed.metadata.creationTimestamp)]])}Spec:\n  PodSelector:     ${showSelector(spec.podSelector)}${showSelector(spec.podSelector) === '<none>' ? ' (Allowing the specific traffic to all pods in this namespace)' : ''}\n${rules('Ingress', 'From', spec.ingress?.map((rule) => ({ peers: rule.from, ports: rule.ports })))}${rules('Egress', 'To', spec.egress?.map((rule) => ({ peers: rule.to, ports: rule.ports })))}  Policy Types: ${spec.policyTypes?.join(', ')}\n`;
    }
    case 'Role':
    case 'ClusterRole':
      return `${fields(head(typed))}PolicyRule:\n${pad(table([['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'], ['---------', '-----------------', '--------------', '-----'], ...(typed.rules ?? []).flatMap((rule) => (rule.resources ?? []).map((resource) => [`${resource}${rule.apiGroups?.[0] && rule.apiGroups[0] !== '*' ? `.${rule.apiGroups[0]}` : ''}`, '[]', '[]', `[${rule.verbs.join(' ')}]`]))], 2), 2)}`;
    case 'RoleBinding':
    case 'ClusterRoleBinding':
      return `${fields(head(typed))}Role:\n${fields([['Kind', typed.roleRef.kind], ['Name', typed.roleRef.name]], 2)}Subjects:\n${pad(table([['Kind', 'Name', 'Namespace'], ['----', '----', '---------'], ...(typed.subjects ?? []).map((subject) => [subject.kind, subject.name, subject.namespace ?? ''])], 2), 2)}`;
    default: {
      const { apiVersion, kind, metadata, ...rest } = object as KObject & Record<string, unknown>;
      return `${fields([...head(object), ['API Version', apiVersion], ['Kind', kind], ['Created', date(metadata.creationTimestamp)]])}${Object.keys(rest).length > 0 ? toYaml(rest) : ''}${events}`;
    }
  }
}
