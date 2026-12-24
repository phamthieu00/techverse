/**
 * The fields of each kind, for strict decoding ("unknown field") and for
 * `kubectl explain`. A string is the type of a leaf, an array holds the shape
 * of its elements, an object is a nested object.
 */
export type Shape = string | readonly [Shape] | { readonly [field: string]: Shape };

const MAP = 'map[string]string';
const INT = 'integer';
const STR = 'string';
const BOOL = 'boolean';
const PORT = 'IntOrString';
const LIST = '[]string';
/** Accepted and stored, but not looked into. */
const ANY = 'Object';

const SELECTOR = { matchLabels: MAP, matchExpressions: [{ key: STR, operator: STR, values: LIST }] } as const;
const PROBE = {
  httpGet: { path: STR, port: PORT, scheme: STR, host: STR, httpHeaders: [{ name: STR, value: STR }] },
  tcpSocket: { port: PORT, host: STR },
  exec: { command: LIST },
  grpc: { port: INT, service: STR },
  initialDelaySeconds: INT,
  periodSeconds: INT,
  timeoutSeconds: INT,
  failureThreshold: INT,
  successThreshold: INT,
  terminationGracePeriodSeconds: INT,
} as const;
const RESOURCES = { requests: MAP, limits: MAP, claims: ANY } as const;
const HANDLER = { exec: { command: LIST }, httpGet: PROBE.httpGet, sleep: { seconds: INT } } as const;
const CONTAINER = {
  name: STR,
  image: STR,
  imagePullPolicy: STR,
  command: LIST,
  args: LIST,
  workingDir: STR,
  ports: [{ name: STR, containerPort: INT, protocol: STR, hostPort: INT, hostIP: STR }],
  env: [{ name: STR, value: STR, valueFrom: { configMapKeyRef: { name: STR, key: STR, optional: BOOL }, secretKeyRef: { name: STR, key: STR, optional: BOOL }, fieldRef: { fieldPath: STR, apiVersion: STR }, resourceFieldRef: ANY } }],
  envFrom: [{ prefix: STR, configMapRef: { name: STR, optional: BOOL }, secretRef: { name: STR, optional: BOOL } }],
  resources: RESOURCES,
  livenessProbe: PROBE,
  readinessProbe: PROBE,
  startupProbe: PROBE,
  lifecycle: { preStop: HANDLER, postStart: HANDLER, stopSignal: STR },
  volumeMounts: [{ name: STR, mountPath: STR, subPath: STR, subPathExpr: STR, readOnly: BOOL, mountPropagation: STR }],
  securityContext: ANY,
  restartPolicy: STR,
  terminationMessagePath: STR,
  terminationMessagePolicy: STR,
  stdin: BOOL,
  tty: BOOL,
  targetContainerName: STR,
} as const;
const EXPRESSIONS = [{ key: STR, operator: STR, values: LIST }] as const;
const POD_TERM = { labelSelector: SELECTOR, topologyKey: STR, namespaces: LIST, namespaceSelector: SELECTOR } as const;
const POD_AFFINITY = { requiredDuringSchedulingIgnoredDuringExecution: [POD_TERM], preferredDuringSchedulingIgnoredDuringExecution: [{ weight: INT, podAffinityTerm: POD_TERM }] } as const;
const KEYS = [{ key: STR, path: STR, mode: INT }] as const;

export const POD_SPEC = {
  containers: [CONTAINER],
  initContainers: [CONTAINER],
  ephemeralContainers: [CONTAINER],
  volumes: [
    {
      name: STR,
      configMap: { name: STR, optional: BOOL, defaultMode: INT, items: KEYS },
      secret: { secretName: STR, optional: BOOL, defaultMode: INT, items: KEYS },
      persistentVolumeClaim: { claimName: STR, readOnly: BOOL },
      emptyDir: { medium: STR, sizeLimit: STR },
      hostPath: { path: STR, type: STR },
      projected: ANY,
      downwardAPI: ANY,
      csi: ANY,
    },
  ],
  nodeName: STR,
  nodeSelector: MAP,
  tolerations: [{ key: STR, operator: STR, value: STR, effect: STR, tolerationSeconds: INT }],
  affinity: {
    nodeAffinity: { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [{ matchExpressions: EXPRESSIONS, matchFields: EXPRESSIONS }] }, preferredDuringSchedulingIgnoredDuringExecution: ANY },
    podAffinity: POD_AFFINITY,
    podAntiAffinity: POD_AFFINITY,
  },
  topologySpreadConstraints: [{ maxSkew: INT, topologyKey: STR, whenUnsatisfiable: STR, labelSelector: SELECTOR, minDomains: INT, matchLabelKeys: LIST }],
  serviceAccountName: STR,
  serviceAccount: STR,
  automountServiceAccountToken: BOOL,
  restartPolicy: STR,
  terminationGracePeriodSeconds: INT,
  activeDeadlineSeconds: INT,
  imagePullSecrets: [{ name: STR }],
  priorityClassName: STR,
  priority: INT,
  preemptionPolicy: STR,
  schedulerName: STR,
  dnsPolicy: STR,
  dnsConfig: ANY,
  hostname: STR,
  subdomain: STR,
  hostNetwork: BOOL,
  hostPID: BOOL,
  hostIPC: BOOL,
  hostAliases: ANY,
  shareProcessNamespace: BOOL,
  securityContext: ANY,
  enableServiceLinks: BOOL,
  runtimeClassName: STR,
} as const;

const META = { name: STR, generateName: STR, namespace: STR, labels: MAP, annotations: MAP, finalizers: LIST, uid: STR, resourceVersion: STR, generation: INT, creationTimestamp: STR, deletionTimestamp: STR, deletionGracePeriodSeconds: INT, ownerReferences: ANY, managedFields: ANY, selfLink: STR } as const;
const TEMPLATE = { metadata: META, spec: POD_SPEC } as const;
const PVC = { accessModes: LIST, storageClassName: STR, resources: { requests: MAP, limits: MAP }, volumeName: STR, volumeMode: STR, selector: SELECTOR, dataSource: ANY } as const;
const JOB = { template: TEMPLATE, completions: INT, parallelism: INT, backoffLimit: INT, activeDeadlineSeconds: INT, ttlSecondsAfterFinished: INT, suspend: BOOL, completionMode: STR, selector: SELECTOR, manualSelector: BOOL, podFailurePolicy: ANY } as const;
const PEER = { podSelector: SELECTOR, namespaceSelector: SELECTOR, ipBlock: { cidr: STR, except: LIST } } as const;
const POLICY_PORT = { port: PORT, protocol: STR, endPort: INT } as const;
const RULES = [{ apiGroups: LIST, resources: LIST, verbs: LIST, resourceNames: LIST, nonResourceURLs: LIST }] as const;
const BINDING = { roleRef: { apiGroup: STR, kind: STR, name: STR }, subjects: [{ kind: STR, name: STR, namespace: STR, apiGroup: STR }] } as const;

const SPECS: Record<string, Record<string, Shape>> = {
  Pod: { spec: POD_SPEC },
  Deployment: { spec: { replicas: INT, selector: SELECTOR, template: TEMPLATE, strategy: { type: STR, rollingUpdate: { maxSurge: PORT, maxUnavailable: PORT } }, minReadySeconds: INT, progressDeadlineSeconds: INT, revisionHistoryLimit: INT, paused: BOOL } },
  ReplicaSet: { spec: { replicas: INT, selector: SELECTOR, template: TEMPLATE, minReadySeconds: INT } },
  StatefulSet: { spec: { replicas: INT, serviceName: STR, selector: SELECTOR, template: TEMPLATE, volumeClaimTemplates: [{ metadata: META, spec: PVC, apiVersion: STR, kind: STR, status: ANY }], updateStrategy: { type: STR, rollingUpdate: { partition: INT, maxUnavailable: PORT } }, podManagementPolicy: STR, revisionHistoryLimit: INT, minReadySeconds: INT, persistentVolumeClaimRetentionPolicy: ANY } },
  DaemonSet: { spec: { selector: SELECTOR, template: TEMPLATE, updateStrategy: { type: STR, rollingUpdate: { maxUnavailable: PORT, maxSurge: PORT } }, minReadySeconds: INT, revisionHistoryLimit: INT } },
  Job: { spec: JOB },
  CronJob: { spec: { schedule: STR, timeZone: STR, suspend: BOOL, concurrencyPolicy: STR, startingDeadlineSeconds: INT, successfulJobsHistoryLimit: INT, failedJobsHistoryLimit: INT, jobTemplate: { metadata: META, spec: JOB } } },
  Service: { spec: { type: STR, clusterIP: STR, clusterIPs: LIST, selector: MAP, ports: [{ name: STR, port: INT, targetPort: PORT, nodePort: INT, protocol: STR, appProtocol: STR }], externalName: STR, externalIPs: LIST, externalTrafficPolicy: STR, internalTrafficPolicy: STR, sessionAffinity: STR, loadBalancerIP: STR, loadBalancerClass: STR, loadBalancerSourceRanges: LIST, publishNotReadyAddresses: BOOL, ipFamilies: LIST, ipFamilyPolicy: STR, allocateLoadBalancerNodePorts: BOOL, trafficDistribution: STR } },
  Ingress: { spec: { ingressClassName: STR, defaultBackend: ANY, tls: [{ hosts: LIST, secretName: STR }], rules: [{ host: STR, http: { paths: [{ path: STR, pathType: STR, backend: { service: { name: STR, port: { number: INT, name: STR } }, resource: ANY } }] } }] } },
  ConfigMap: { data: MAP, binaryData: MAP, immutable: BOOL },
  Secret: { data: MAP, stringData: MAP, type: STR, immutable: BOOL },
  PersistentVolumeClaim: { spec: PVC },
  PersistentVolume: { spec: { capacity: MAP, accessModes: LIST, storageClassName: STR, persistentVolumeReclaimPolicy: STR, claimRef: ANY, csi: ANY, hostPath: ANY, nfs: ANY, volumeMode: STR, nodeAffinity: ANY } },
  StorageClass: { provisioner: STR, reclaimPolicy: STR, volumeBindingMode: STR, allowVolumeExpansion: BOOL, parameters: MAP, mountOptions: LIST },
  Node: { spec: { podCIDR: STR, podCIDRs: LIST, providerID: STR, taints: [{ key: STR, value: STR, effect: STR, timeAdded: STR }], unschedulable: BOOL } },
  Namespace: { spec: ANY },
  HorizontalPodAutoscaler: { spec: { scaleTargetRef: { apiVersion: STR, kind: STR, name: STR }, minReplicas: INT, maxReplicas: INT, metrics: [{ type: STR, resource: { name: STR, target: { type: STR, averageUtilization: INT, averageValue: STR, value: STR } }, pods: ANY, object: ANY, external: ANY, containerResource: ANY }], behavior: ANY } },
  PodDisruptionBudget: { spec: { minAvailable: PORT, maxUnavailable: PORT, selector: SELECTOR, unhealthyPodEvictionPolicy: STR } },
  NetworkPolicy: { spec: { podSelector: SELECTOR, policyTypes: LIST, ingress: [{ from: [PEER], ports: [POLICY_PORT] }], egress: [{ to: [PEER], ports: [POLICY_PORT] }] } },
  ResourceQuota: { spec: { hard: MAP, scopes: LIST, scopeSelector: ANY } },
  LimitRange: { spec: { limits: [{ type: STR, default: MAP, defaultRequest: MAP, max: MAP, min: MAP, maxLimitRequestRatio: MAP }] } },
  ServiceAccount: { imagePullSecrets: [{ name: STR }], secrets: ANY, automountServiceAccountToken: BOOL },
  Role: { rules: RULES },
  ClusterRole: { rules: RULES, aggregationRule: ANY },
  RoleBinding: BINDING,
  ClusterRoleBinding: BINDING,
  PriorityClass: { value: INT, globalDefault: BOOL, description: STR, preemptionPolicy: STR },
  IngressClass: { spec: { controller: STR, parameters: ANY } },
};

export function shapeOf(kind: string): Record<string, Shape> | null {
  return SPECS[kind] ? { apiVersion: STR, kind: STR, metadata: META, ...SPECS[kind], status: ANY } : null;
}

/** Kinds that the server writes itself: `explain` knows them, nobody applies them. */
const SERVED: Record<string, Record<string, Shape>> = {
  Endpoints: { subsets: [{ addresses: [{ ip: STR, nodeName: STR, targetRef: ANY }], notReadyAddresses: [{ ip: STR, nodeName: STR, targetRef: ANY }], ports: [{ name: STR, port: INT, protocol: STR }] }] },
  EndpointSlice: { addressType: STR, endpoints: [{ addresses: LIST, conditions: { ready: BOOL, serving: BOOL, terminating: BOOL }, nodeName: STR, targetRef: ANY, zone: STR }], ports: [{ name: STR, port: INT, protocol: STR }] },
  Event: { type: STR, reason: STR, message: STR, count: INT, firstTimestamp: STR, lastTimestamp: STR, involvedObject: ANY, source: ANY },
};

/** What one field is for, by the last part of its path. `kubectl explain` prints these. */
const PURPOSE: Record<string, string> = {
  replicas: 'Number of desired pods. This is a pointer to distinguish between explicit zero and not specified. Defaults to 1.',
  selector: 'Label selector for pods. It must match the pod template\'s labels.',
  template: 'Template describes the pods that will be created.',
  strategy: 'The deployment strategy to use to replace existing pods with new ones. Its type is "RollingUpdate" (default) or "Recreate".',
  rollingUpdate: 'Rolling update config params. Present only if the strategy type is RollingUpdate.',
  maxSurge: 'The maximum number of pods that can be scheduled above the desired number of pods. Absolute number or percentage, rounded up. Defaults to 25%.',
  maxUnavailable: 'The maximum number of pods that can be unavailable during the update. Absolute number or percentage, rounded down. Defaults to 25%.',
  minReadySeconds: 'Minimum number of seconds for which a newly created pod should be ready without any of its container crashing, for it to be considered available. Defaults to 0.',
  progressDeadlineSeconds: 'The maximum time in seconds for a deployment to make progress before it is considered to be failed. Defaults to 600s.',
  revisionHistoryLimit: 'The number of old ReplicaSets to retain to allow rollback. Defaults to 10.',
  livenessProbe: 'Periodic probe of container liveness. Container will be restarted if the probe fails.',
  readinessProbe: 'Periodic probe of container service readiness. Container will be removed from service endpoints if the probe fails.',
  startupProbe: 'StartupProbe indicates that the Pod has successfully initialized. If specified, no other probes are executed until this completes successfully.',
  failureThreshold: 'Minimum consecutive failures for the probe to be considered failed after having succeeded. Defaults to 3.',
  periodSeconds: 'How often (in seconds) to perform the probe. Defaults to 10 seconds.',
  initialDelaySeconds: 'Number of seconds after the container has started before liveness probes are initiated.',
  timeoutSeconds: 'Number of seconds after which the probe times out. Defaults to 1 second.',
  resources: 'Compute Resources required by this container.',
  requests: 'Requests describes the minimum amount of compute resources required. The scheduler places the pod by this number.',
  limits: 'Limits describes the maximum amount of compute resources allowed. Memory above the limit gets the container killed; CPU above it is throttled.',
  env: 'List of environment variables to set in the container.',
  envFrom: 'List of sources to populate environment variables in the container.',
  image: 'Container image name.',
  imagePullPolicy: 'One of Always, Never, IfNotPresent. Defaults to Always if :latest tag is specified, or IfNotPresent otherwise.',
  imagePullSecrets: 'References to secrets in the same namespace to use for pulling any of the images used by this PodSpec.',
  nodeSelector: 'Selector which must be true for the pod to fit on a node.',
  tolerations: 'If specified, the pod\'s tolerations. A toleration lets a pod onto a tainted node; it does not attract it there.',
  terminationGracePeriodSeconds: 'Seconds the pod needs to terminate gracefully after SIGTERM, before SIGKILL. Defaults to 30 seconds.',
  restartPolicy: 'Restart policy for all containers within the pod. One of Always, OnFailure, Never. Default to Always.',
  targetPort: 'Number or name of the port to access on the pods targeted by the service. If this is not specified, the value of the port field is used.',
  type: 'Determines the variant of this object.',
  schedule: 'The schedule in Cron format.',
  concurrencyPolicy: 'How to treat concurrent executions of a Job: Allow, Forbid or Replace.',
  backoffLimit: 'The number of retries before marking this job failed. Defaults to 6.',
  minAvailable: 'An eviction is allowed if at least "minAvailable" pods selected by "selector" will still be available after the eviction.',
  scaleTargetRef: 'Points to the target resource to scale.',
  averageUtilization: 'The target value of the average of the resource metric across all relevant pods, as a percentage of the requested value.',
  storageClassName: 'The name of the StorageClass required by the claim.',
  accessModes: 'The desired access modes the volume should have.',
  policyTypes: 'Rule types that the NetworkPolicy relates to: ["Ingress"], ["Egress"], or both.',
  podSelector: 'Selects the pods to which this object applies. An empty selector matches all pods in the namespace.',
  paused: 'Indicates that the deployment is paused.',
  containers: 'List of containers belonging to the pod. There must be at least one container in a Pod.',
  initContainers: 'List of initialization containers, executed in order prior to containers being started.',
  volumes: 'List of volumes that can be mounted by containers belonging to the pod.',
  volumeMounts: 'Pod volumes to mount into the container\'s filesystem.',
  hard: 'The set of desired hard limits for each named resource.',
  metadata: 'Standard object\'s metadata.',
  spec: 'Specification of the desired behavior.',
  status: 'Most recently observed status.',
  apiVersion: 'APIVersion defines the versioned schema of this representation of an object.',
  kind: 'Kind is a string value representing the REST resource this object represents.',
};
export const purposeOf = (field: string): string => PURPOSE[field] ?? '<no description>';

/** Field, type and shape at a dotted path below a kind. */
export function explainPath(kind: string, path: readonly string[]): { shape: Shape; name: string } | null {
  let shape: Shape | null = shapeOf(kind) ?? { apiVersion: STR, kind: STR, metadata: META, ...(SERVED[kind] ?? { spec: ANY, status: ANY }) };
  let name = kind;
  for (const part of path) {
    if (Array.isArray(shape)) shape = shape[0] as Shape;
    if (shape === null || typeof shape === 'string' || !(part in shape)) return null;
    shape = (shape as Record<string, Shape>)[part];
    name = part;
  }
  return shape === null ? null : { shape, name };
}

export const typeName = (shape: Shape): string => (typeof shape === 'string' ? shape : Array.isArray(shape) ? '[]Object' : 'Object');

/** Unknown fields and wrong types, the way strict decoding reports them. */
export function decodeProblems(kind: string, value: unknown): string[] {
  const root = shapeOf(kind);
  const problems: string[] = [];
  const visit = (shape: Shape, entry: unknown, path: string): void => {
    if (entry === null || entry === undefined || shape === ANY) return;
    const wrong = (wanted: string) => problems.push(`json: cannot unmarshal ${Array.isArray(entry) ? 'array' : typeof entry} into field ${path} of type ${wanted}`);
    if (Array.isArray(shape)) {
      if (!Array.isArray(entry)) wrong('[]Object');
      else entry.forEach((item, index) => visit((shape as readonly [Shape])[0], item, `${path}[${index}]`));
      return;
    }
    if (typeof shape === 'object') {
      if (typeof entry !== 'object' || Array.isArray(entry)) return void wrong('Object');
      for (const [field, child] of Object.entries(entry)) {
        const next = (shape as Record<string, Shape>)[field];
        const where = path === '' ? field : `${path}.${field}`;
        if (next === undefined) problems.push(`unknown field "${where}"`);
        else visit(next, child, where);
      }
      return;
    }
    if (shape === MAP) {
      if (typeof entry !== 'object' || Array.isArray(entry)) wrong('map[string]string');
      else {
        // Quantities may be written as numbers; labels, annotations and data may not.
        const quantities = /(requests|limits|hard|capacity|default|defaultRequest|max|min)$/.test(path);
        for (const [key, item] of Object.entries(entry)) if (typeof item !== 'string' && !(quantities && typeof item === 'number')) problems.push(`json: cannot unmarshal ${item === null ? 'null' : typeof item} into field ${path}.${key} of type string`);
      }
    } else if (shape === LIST) {
      if (!Array.isArray(entry)) wrong('[]string');
      else if (entry.some((item) => typeof item !== 'string')) problems.push(`json: cannot unmarshal ${typeof entry.find((item) => typeof item !== 'string')} into field ${path} of type string`);
    } else if (shape === INT && !Number.isInteger(entry)) wrong('integer');
    else if (shape === BOOL && typeof entry !== 'boolean') wrong('bool');
    else if (shape === STR && typeof entry !== 'string') wrong('string');
    else if (shape === PORT && typeof entry !== 'string' && !Number.isInteger(entry)) wrong('IntOrString');
  };
  if (root) visit(root, value, '');
  return problems;
}
