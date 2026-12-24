import { cpuM, matches, memMi } from './units';
import type { Container, KindMap, KObject, PodSpec, Probe } from './types';

/** The rules the API server applies after decoding. Each problem reads like the real one. */

const LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const ENV_NAME = /^[-._a-zA-Z][-._a-zA-Z0-9]*$/;
const SUBDOMAIN_RULE = "a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.', and must start and end with an alphanumeric character";

function resourceProblems(container: Container, at: string): string[] {
  const problems: string[] = [];
  const { requests = {}, limits = {} } = container.resources ?? {};
  for (const [group, values] of [['requests', requests], ['limits', limits]] as const) {
    for (const [name, value] of Object.entries(values)) {
      const parsed = name === 'cpu' ? cpuM(value) : memMi(value);
      if (Number.isNaN(parsed)) problems.push(`${at}.resources.${group}.${name}: Invalid value: "${value}": quantities must match the regular expression '^([+-]?[0-9.]+)([eEinumkKMGTP]*[-+]?[0-9]*)$'`);
    }
  }
  for (const [name, parse] of [['cpu', cpuM], ['memory', memMi]] as const) {
    if (requests[name] !== undefined && limits[name] !== undefined && parse(requests[name]) > parse(limits[name])) problems.push(`${at}.resources.requests: Invalid value: "${requests[name]}": must be less than or equal to ${name} limit of ${limits[name]}`);
  }
  return problems;
}

function probeProblems(probe: Probe | undefined, at: string): string[] {
  if (!probe) return [];
  const handlers = [probe.httpGet, probe.tcpSocket, probe.exec, (probe as { grpc?: unknown }).grpc].filter(Boolean).length;
  if (handlers === 0) return [`${at}: Required value: must specify a handler type`];
  return handlers > 1 ? [`${at}.tcpSocket: Forbidden: may not specify more than 1 handler type`] : [];
}

export function podSpecProblems(spec: PodSpec | undefined, at: string, template = true, claims: readonly string[] = []): string[] {
  if (!spec?.containers || spec.containers.length === 0) return [`${at}.containers: Required value`];
  const problems: string[] = [];
  const names = new Set<string>();
  const volumes = new Set([...(spec.volumes ?? []).map((volume) => volume.name), ...claims]);
  for (const [list, containers] of [['initContainers', spec.initContainers ?? []], ['containers', spec.containers]] as const) {
    containers.forEach((container, index) => {
      const here = `${at}.${list}[${index}]`;
      if (!container.name) problems.push(`${here}.name: Required value`);
      else if (!LABEL.test(container.name)) problems.push(`${here}.name: Invalid value: "${container.name}": a lowercase RFC 1123 label must consist of lower case alphanumeric characters or '-'`);
      else if (names.has(container.name)) problems.push(`${here}.name: Duplicate value: "${container.name}"`);
      names.add(container.name);
      if (!container.image) problems.push(`${here}.image: Required value`);
      if (container.imagePullPolicy && !['Always', 'IfNotPresent', 'Never'].includes(container.imagePullPolicy)) problems.push(`${here}.imagePullPolicy: Unsupported value: "${container.imagePullPolicy}": supported values: "Always", "IfNotPresent", "Never"`);
      (container.ports ?? []).forEach((port, at2) => {
        if (!(port.containerPort >= 1 && port.containerPort <= 65535)) problems.push(`${here}.ports[${at2}].containerPort: Invalid value: ${port.containerPort}: must be between 1 and 65535, inclusive`);
      });
      (container.env ?? []).forEach((entry, at2) => {
        if (!entry.name) problems.push(`${here}.env[${at2}].name: Required value`);
        else if (!ENV_NAME.test(entry.name)) problems.push(`${here}.env[${at2}].name: Invalid value: "${entry.name}": a valid environment variable name must consist only of alphabetic characters, digits, '_', '-', or '.', and must not start with a digit`);
      });
      (container.volumeMounts ?? []).forEach((mount, at2) => {
        if (!volumes.has(mount.name)) problems.push(`${here}.volumeMounts[${at2}].name: Not found: "${mount.name}"`);
      });
      problems.push(...resourceProblems(container, here));
      for (const probe of ['livenessProbe', 'readinessProbe', 'startupProbe'] as const) problems.push(...probeProblems(container[probe], `${here}.${probe}`));
    });
  }
  const policies = template ? ['Always'] : ['Always', 'OnFailure', 'Never'];
  if (spec.restartPolicy && !policies.includes(spec.restartPolicy)) problems.push(`${at}.restartPolicy: Unsupported value: "${spec.restartPolicy}": supported values: ${policies.map((policy) => `"${policy}"`).join(', ')}`);
  return problems;
}

function jobProblems(spec: KindMap['Job']['spec'] | undefined, at: string): string[] {
  const policy = spec?.template?.spec?.restartPolicy;
  if (policy !== 'OnFailure' && policy !== 'Never') return [`${at}.template.spec.restartPolicy: Required value: valid values: "OnFailure", "Never"`];
  return podSpecProblems(spec?.template.spec, `${at}.template.spec`, false);
}

export function objectProblems(object: KObject): string[] {
  const { name } = object.metadata;
  const problems: string[] = [];
  const rbac = object.apiVersion.startsWith('rbac');
  if (!name) return ['metadata.name: Required value: name or generateName is required'];
  if (!rbac && (!SUBDOMAIN.test(name) || name.length > 253)) problems.push(`metadata.name: Invalid value: "${name}": ${SUBDOMAIN_RULE}`);
  const typed = object as KindMap[keyof KindMap];
  switch (typed.kind) {
    case 'Pod':
      return [...problems, ...podSpecProblems(typed.spec, 'spec', false)];
    case 'Deployment':
    case 'ReplicaSet':
    case 'StatefulSet':
    case 'DaemonSet': {
      const { selector, template } = typed.spec ?? {};
      if (!selector || (!selector.matchLabels && !selector.matchExpressions)) problems.push('spec.selector: Required value');
      else if (!matches(selector, template?.metadata?.labels)) problems.push(`spec.template.metadata.labels: Invalid value: ${JSON.stringify(template?.metadata?.labels ?? {})}: \`selector\` does not match template \`labels\``);
      if (typed.kind === 'Deployment' || typed.kind === 'StatefulSet' || typed.kind === 'ReplicaSet') if ((typed.spec.replicas ?? 1) < 0) problems.push(`spec.replicas: Invalid value: ${typed.spec.replicas}: must be greater than or equal to 0`);
      if (typed.kind === 'Deployment') {
        const { type, rollingUpdate } = typed.spec.strategy ?? {};
        if (type && !['RollingUpdate', 'Recreate'].includes(type)) problems.push(`spec.strategy.type: Unsupported value: "${type}": supported values: "Recreate", "RollingUpdate"`);
        if (type === 'Recreate' && rollingUpdate) problems.push("spec.strategy.rollingUpdate: Forbidden: may not be specified when strategy `type` is 'Recreate'");
        if (rollingUpdate && /^0%?$/.test(String(rollingUpdate.maxSurge)) && /^0%?$/.test(String(rollingUpdate.maxUnavailable))) problems.push('spec.strategy.rollingUpdate.maxUnavailable: Invalid value: 0: may not be 0 when `maxSurge` is 0');
      }
      const claims = typed.kind === 'StatefulSet' ? (typed.spec.volumeClaimTemplates ?? []).map((claim) => claim.metadata.name) : [];
      return [...problems, ...podSpecProblems(template?.spec, 'spec.template.spec', true, claims)];
    }
    case 'Job':
      return [...problems, ...jobProblems(typed.spec, 'spec')];
    case 'CronJob':
      if (!/^(@(hourly|daily|weekly|monthly|yearly|midnight)|(\S+\s+){4}\S+)$/.test(typed.spec?.schedule ?? '')) problems.push(`spec.schedule: Invalid value: "${typed.spec?.schedule ?? ''}": expected exactly 5 fields`);
      return [...problems, ...jobProblems(typed.spec?.jobTemplate?.spec, 'spec.jobTemplate.spec')];
    case 'Service': {
      const ports = typed.spec?.ports ?? [];
      if (ports.length === 0 && typed.spec?.type !== 'ExternalName') problems.push('spec.ports: Required value');
      if (ports.length > 1 && ports.some((port) => !port.name)) problems.push('spec.ports[0].name: Required value');
      ports.forEach((port, index) => {
        if (!(port.port >= 1 && port.port <= 65535)) problems.push(`spec.ports[${index}].port: Invalid value: ${port.port}: must be between 1 and 65535, inclusive`);
        if (port.nodePort !== undefined && (port.nodePort < 30000 || port.nodePort > 32767)) problems.push(`spec.ports[${index}].nodePort: Invalid value: ${port.nodePort}: provided port is not in the valid range. The range of valid ports is 30000-32767`);
      });
      if (typed.spec?.type && !['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].includes(typed.spec.type)) problems.push(`spec.type: Unsupported value: "${typed.spec.type}": supported values: "ClusterIP", "ExternalName", "LoadBalancer", "NodePort"`);
      return problems;
    }
    case 'Ingress':
      (typed.spec?.rules ?? []).forEach((rule, index) =>
        (rule.http?.paths ?? []).forEach((path, at) => {
          if (!['Exact', 'Prefix', 'ImplementationSpecific'].includes(path.pathType)) problems.push(`spec.rules[${index}].http.paths[${at}].pathType: ${path.pathType ? `Unsupported value: "${path.pathType}"` : 'Required value: pathType must be specified'}`);
          if (!path.backend?.service?.name) problems.push(`spec.rules[${index}].http.paths[${at}].backend: Required value: port name or number is required`);
        }),
      );
      return problems;
    case 'HorizontalPodAutoscaler':
      if (!(typed.spec?.maxReplicas >= 1)) problems.push('spec.maxReplicas: Required value');
      else if ((typed.spec.minReplicas ?? 1) > typed.spec.maxReplicas) problems.push(`spec.maxReplicas: Invalid value: ${typed.spec.maxReplicas}: must be greater than or equal to \`minReplicas\``);
      return problems;
    case 'PodDisruptionBudget':
      if (typed.spec?.minAvailable !== undefined && typed.spec.maxUnavailable !== undefined) problems.push('spec: Invalid value: minAvailable and maxUnavailable cannot be both set');
      return problems;
    case 'PersistentVolumeClaim':
      if (!typed.spec?.accessModes?.length) problems.push('spec.accessModes: Required value: at least 1 access mode is required');
      if (!typed.spec?.resources?.requests?.storage) problems.push('spec.resources[storage]: Required value');
      return problems;
    case 'Secret':
      for (const [key, value] of Object.entries(typed.data ?? {})) if (!/^[A-Za-z0-9+/\s]*={0,2}$/.test(value)) problems.push(`data[${key}]: illegal base64 data at input byte 0`);
      return problems;
    default:
      return problems;
  }
}

/** Fields that cannot change once an object exists. */
export function changeProblems(before: KObject, after: KObject): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const [old, next] = [before, after] as [KindMap[keyof KindMap], KindMap[keyof KindMap]];
  if ((old.kind === 'Deployment' || old.kind === 'DaemonSet') && old.kind === next.kind && !same(old.spec.selector, next.spec.selector)) return [`spec.selector: Invalid value: ${JSON.stringify(next.spec.selector)}: field is immutable`];
  if (old.kind === 'StatefulSet' && next.kind === 'StatefulSet' && (!same(old.spec.selector, next.spec.selector) || old.spec.serviceName !== next.spec.serviceName || !same(old.spec.volumeClaimTemplates, next.spec.volumeClaimTemplates))) {
    return ["spec: Forbidden: updates to statefulset spec for fields other than 'replicas', 'ordinals', 'template', 'updateStrategy', 'revisionHistoryLimit', 'persistentVolumeClaimRetentionPolicy' and 'minReadySeconds' are forbidden"];
  }
  if (old.kind === 'Job' && next.kind === 'Job' && !same(old.spec.template, next.spec.template)) return ['spec.template: Invalid value: field is immutable'];
  if (old.kind === 'Pod' && next.kind === 'Pod') {
    const fixed = (spec: PodSpec) => JSON.stringify({ ...spec, tolerations: 0, ephemeralContainers: 0, containers: spec.containers.map((container) => ({ ...container, image: '' })), initContainers: spec.initContainers?.map((container) => ({ ...container, image: '' })) });
    if (old.spec.nodeName !== undefined && fixed(old.spec) !== fixed(next.spec)) return ['spec: Forbidden: pod updates may not change fields other than `spec.containers[*].image`,`spec.initContainers[*].image`,`spec.activeDeadlineSeconds`,`spec.tolerations` (only additions to existing tolerations),`spec.terminationGracePeriodSeconds` (allow it to be set to 1 if it was previously negative)'];
  }
  if ((old.kind === 'ConfigMap' || old.kind === 'Secret') && old.immutable && old.kind === next.kind && !same(old.data, next.data)) return ['data: Forbidden: field is immutable when `immutable` is set'];
  if (old.kind === 'PersistentVolumeClaim' && next.kind === 'PersistentVolumeClaim') {
    const [from, to] = [memMi(old.spec.resources?.requests?.storage), memMi(next.spec.resources?.requests?.storage)];
    if (to < from) return ['spec.resources.requests.storage: Forbidden: field can not be less than status.capacity'];
    if (old.status?.phase === 'Bound' && (old.spec.storageClassName !== next.spec.storageClassName || !same(old.spec.accessModes, next.spec.accessModes))) return ['spec: Forbidden: spec is immutable after creation except resources.requests and volumeAttributesClassName for bound claims'];
  }
  if ((old.kind === 'RoleBinding' || old.kind === 'ClusterRoleBinding') && old.kind === next.kind && !same(old.roleRef, next.roleRef)) return [`roleRef: Invalid value: ${JSON.stringify(next.roleRef)}: cannot change roleRef`];
  return [];
}
