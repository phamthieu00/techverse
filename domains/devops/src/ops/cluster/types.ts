/**
 * The Kubernetes objects of the lab, in the shape the real API gives them.
 * Only the fields the simulation reads are typed; everything else a manifest
 * may carry is kept and printed back.
 */
export type Labels = Record<string, string>;

export interface OwnerReference {
  apiVersion: string;
  kind: string;
  name: string;
  uid: string;
  controller?: boolean;
}

export interface Meta {
  name: string;
  namespace?: string;
  uid: string;
  resourceVersion: string;
  generation?: number;
  creationTimestamp: string;
  deletionTimestamp?: string;
  labels?: Labels;
  annotations?: Labels;
  ownerReferences?: OwnerReference[];
  finalizers?: string[];
}

export interface KObject {
  apiVersion: string;
  kind: string;
  metadata: Meta;
}

export interface Selector {
  matchLabels?: Labels;
  matchExpressions?: { key: string; operator: string; values?: string[] }[];
}

export type IntOrString = number | string;

export interface Probe {
  httpGet?: { path?: string; port: IntOrString; scheme?: string };
  tcpSocket?: { port: IntOrString };
  exec?: { command: string[] };
  initialDelaySeconds?: number;
  periodSeconds?: number;
  timeoutSeconds?: number;
  failureThreshold?: number;
  successThreshold?: number;
}

export interface EnvVar {
  name: string;
  value?: string;
  valueFrom?: {
    configMapKeyRef?: { name: string; key: string; optional?: boolean };
    secretKeyRef?: { name: string; key: string; optional?: boolean };
    fieldRef?: { fieldPath: string };
  };
}

export type Quantities = Record<string, string>;

export interface Container {
  name: string;
  image: string;
  imagePullPolicy?: string;
  command?: string[];
  args?: string[];
  workingDir?: string;
  ports?: { name?: string; containerPort: number; protocol?: string }[];
  env?: EnvVar[];
  envFrom?: { configMapRef?: { name: string; optional?: boolean }; secretRef?: { name: string; optional?: boolean }; prefix?: string }[];
  resources?: { requests?: Quantities; limits?: Quantities };
  livenessProbe?: Probe;
  readinessProbe?: Probe;
  startupProbe?: Probe;
  volumeMounts?: { name: string; mountPath: string; subPath?: string; readOnly?: boolean }[];
  stdin?: boolean;
  tty?: boolean;
}

export interface Volume {
  name: string;
  configMap?: { name: string; optional?: boolean; items?: { key: string; path: string }[] };
  secret?: { secretName: string; optional?: boolean; items?: { key: string; path: string }[] };
  persistentVolumeClaim?: { claimName: string };
  emptyDir?: Record<string, unknown>;
  hostPath?: { path: string };
}

export interface Toleration {
  key?: string;
  operator?: string;
  value?: string;
  effect?: string;
  tolerationSeconds?: number;
}

interface NodeTerm {
  matchExpressions?: { key: string; operator: string; values?: string[] }[];
}
interface PodTerm {
  labelSelector?: Selector;
  topologyKey: string;
}

export interface PodSpec {
  containers: Container[];
  initContainers?: Container[];
  ephemeralContainers?: (Container & { targetContainerName?: string })[];
  nodeName?: string;
  nodeSelector?: Labels;
  tolerations?: Toleration[];
  affinity?: {
    nodeAffinity?: { requiredDuringSchedulingIgnoredDuringExecution?: { nodeSelectorTerms: NodeTerm[] } };
    podAntiAffinity?: { requiredDuringSchedulingIgnoredDuringExecution?: PodTerm[]; preferredDuringSchedulingIgnoredDuringExecution?: { weight: number; podAffinityTerm: PodTerm }[] };
  };
  topologySpreadConstraints?: { maxSkew: number; topologyKey: string; whenUnsatisfiable: string; labelSelector?: Selector }[];
  volumes?: Volume[];
  serviceAccountName?: string;
  restartPolicy?: string;
  terminationGracePeriodSeconds?: number;
  imagePullSecrets?: { name: string }[];
  priorityClassName?: string;
  hostNetwork?: boolean;
}

export interface Condition {
  type: string;
  status: 'True' | 'False' | 'Unknown';
  reason?: string;
  message?: string;
  lastTransitionTime: string;
}

export interface ContainerState {
  waiting?: { reason: string; message?: string };
  running?: { startedAt: string };
  terminated?: { exitCode: number; reason: string; startedAt: string; finishedAt: string };
}

export interface ContainerStatus {
  name: string;
  image: string;
  ready: boolean;
  started: boolean;
  restartCount: number;
  state: ContainerState;
  lastState: ContainerState;
}

export interface PodStatus {
  phase: 'Pending' | 'Running' | 'Succeeded' | 'Failed' | 'Unknown';
  reason?: string;
  message?: string;
  conditions: Condition[];
  podIP?: string;
  hostIP?: string;
  startTime?: string;
  qosClass?: string;
  initContainerStatuses?: ContainerStatus[];
  containerStatuses?: ContainerStatus[];
}

export interface Pod extends KObject {
  kind: 'Pod';
  spec: PodSpec;
  status: PodStatus;
}

export interface PodTemplate {
  metadata?: { labels?: Labels; annotations?: Labels };
  spec: PodSpec;
}

export interface ReplicaSet extends KObject {
  kind: 'ReplicaSet';
  spec: { replicas: number; selector: Selector; template: PodTemplate; minReadySeconds?: number };
  status: { replicas: number; readyReplicas: number; availableReplicas: number; conditions?: Condition[] };
}

export interface Deployment extends KObject {
  kind: 'Deployment';
  spec: {
    replicas: number;
    selector: Selector;
    template: PodTemplate;
    strategy?: { type?: string; rollingUpdate?: { maxSurge?: IntOrString; maxUnavailable?: IntOrString } };
    minReadySeconds?: number;
    progressDeadlineSeconds?: number;
    revisionHistoryLimit?: number;
    paused?: boolean;
  };
  status: { observedGeneration?: number; replicas: number; updatedReplicas: number; readyReplicas: number; availableReplicas: number; unavailableReplicas: number; conditions: Condition[] };
}

export interface StatefulSet extends KObject {
  kind: 'StatefulSet';
  spec: {
    replicas: number;
    serviceName: string;
    selector: Selector;
    template: PodTemplate;
    volumeClaimTemplates?: { metadata: { name: string; labels?: Labels }; spec: PvcSpec }[];
    updateStrategy?: { type?: string; rollingUpdate?: { partition?: number } };
  };
  status: { replicas: number; readyReplicas: number; updatedReplicas: number; currentRevision?: string; updateRevision?: string };
}

export interface DaemonSet extends KObject {
  kind: 'DaemonSet';
  spec: { selector: Selector; template: PodTemplate; updateStrategy?: { type?: string } };
  status: { desiredNumberScheduled: number; currentNumberScheduled: number; numberReady: number; updatedNumberScheduled: number; numberAvailable: number };
}

export interface JobSpec {
  template: PodTemplate;
  completions?: number;
  parallelism?: number;
  backoffLimit?: number;
  activeDeadlineSeconds?: number;
  ttlSecondsAfterFinished?: number;
  suspend?: boolean;
}

export interface Job extends KObject {
  kind: 'Job';
  spec: JobSpec;
  status: { active: number; succeeded: number; failed: number; startTime?: string; completionTime?: string; conditions?: Condition[] };
}

export interface CronJob extends KObject {
  kind: 'CronJob';
  spec: { schedule: string; suspend?: boolean; concurrencyPolicy?: string; successfulJobsHistoryLimit?: number; failedJobsHistoryLimit?: number; jobTemplate: { spec: JobSpec } };
  status: { lastScheduleTime?: string; lastSuccessfulTime?: string; active?: { name: string }[] };
}

export interface ServicePort {
  name?: string;
  port: number;
  targetPort?: IntOrString;
  nodePort?: number;
  protocol?: string;
}

export interface Service extends KObject {
  kind: 'Service';
  spec: { type?: string; clusterIP?: string; selector?: Labels; ports?: ServicePort[]; externalName?: string };
  status?: { loadBalancer?: { ingress?: { ip: string }[] } };
}

export interface Ingress extends KObject {
  kind: 'Ingress';
  spec: {
    ingressClassName?: string;
    tls?: { hosts?: string[]; secretName?: string }[];
    rules?: { host?: string; http?: { paths: { path?: string; pathType: string; backend: { service: { name: string; port: { number?: number; name?: string } } } }[] } }[];
  };
}

export interface ConfigMap extends KObject {
  kind: 'ConfigMap';
  data?: Record<string, string>;
  immutable?: boolean;
}

export interface Secret extends KObject {
  kind: 'Secret';
  type?: string;
  /** Base64, as in the real API. */
  data?: Record<string, string>;
  immutable?: boolean;
}

export interface PvcSpec {
  accessModes?: string[];
  storageClassName?: string;
  resources?: { requests?: Quantities };
  volumeName?: string;
}

export interface PersistentVolumeClaim extends KObject {
  kind: 'PersistentVolumeClaim';
  spec: PvcSpec;
  status: { phase: 'Pending' | 'Bound' | 'Lost'; capacity?: Quantities };
}

export interface PersistentVolume extends KObject {
  kind: 'PersistentVolume';
  spec: { capacity: Quantities; accessModes: string[]; storageClassName?: string; persistentVolumeReclaimPolicy: string; claimRef?: { namespace: string; name: string; uid: string } };
  status: { phase: string };
}

export interface StorageClass extends KObject {
  kind: 'StorageClass';
  provisioner: string;
  reclaimPolicy?: string;
  volumeBindingMode?: string;
  allowVolumeExpansion?: boolean;
}

export interface Taint {
  key: string;
  value?: string;
  effect: string;
}

export interface Node extends KObject {
  kind: 'Node';
  spec: { podCIDR?: string; taints?: Taint[]; unschedulable?: boolean };
  status: { capacity: Quantities; allocatable: Quantities; conditions: Condition[]; addresses: { type: string; address: string }[]; nodeInfo: Record<string, string> };
}

export interface Namespace extends KObject {
  kind: 'Namespace';
  status: { phase: string; conditions?: Condition[] };
}

export interface HorizontalPodAutoscaler extends KObject {
  kind: 'HorizontalPodAutoscaler';
  spec: {
    scaleTargetRef: { apiVersion?: string; kind: string; name: string };
    minReplicas?: number;
    maxReplicas: number;
    metrics?: { type: string; resource?: { name: string; target: { type: string; averageUtilization?: number } } }[];
  };
  status: { currentReplicas: number; desiredReplicas: number; currentUtilization?: number | null; conditions: Condition[]; lastScaleTime?: string };
}

export interface PodDisruptionBudget extends KObject {
  kind: 'PodDisruptionBudget';
  spec: { minAvailable?: IntOrString; maxUnavailable?: IntOrString; selector: Selector };
}

export interface NetworkPolicyPeer {
  podSelector?: Selector;
  namespaceSelector?: Selector;
  ipBlock?: { cidr: string; except?: string[] };
}
interface NetworkPolicyPort {
  port?: IntOrString;
  protocol?: string;
}
export interface NetworkPolicy extends KObject {
  kind: 'NetworkPolicy';
  spec: {
    podSelector: Selector;
    policyTypes?: string[];
    ingress?: { from?: NetworkPolicyPeer[]; ports?: NetworkPolicyPort[] }[];
    egress?: { to?: NetworkPolicyPeer[]; ports?: NetworkPolicyPort[] }[];
  };
}

export interface ResourceQuota extends KObject {
  kind: 'ResourceQuota';
  spec: { hard: Quantities };
}

export interface LimitRange extends KObject {
  kind: 'LimitRange';
  spec: { limits: { type: string; default?: Quantities; defaultRequest?: Quantities; max?: Quantities }[] };
}

export interface PolicyRule {
  apiGroups?: string[];
  resources?: string[];
  verbs: string[];
  nonResourceURLs?: string[];
}
export interface Role extends KObject {
  kind: 'Role' | 'ClusterRole';
  rules?: PolicyRule[];
}
export interface RoleBinding extends KObject {
  kind: 'RoleBinding' | 'ClusterRoleBinding';
  roleRef: { apiGroup: string; kind: string; name: string };
  subjects?: { kind: string; name: string; namespace?: string }[];
}

export interface KindMap {
  Pod: Pod;
  ReplicaSet: ReplicaSet;
  Deployment: Deployment;
  StatefulSet: StatefulSet;
  DaemonSet: DaemonSet;
  Job: Job;
  CronJob: CronJob;
  Service: Service;
  Ingress: Ingress;
  ConfigMap: ConfigMap;
  Secret: Secret;
  PersistentVolumeClaim: PersistentVolumeClaim;
  PersistentVolume: PersistentVolume;
  StorageClass: StorageClass;
  Node: Node;
  Namespace: Namespace;
  HorizontalPodAutoscaler: HorizontalPodAutoscaler;
  PodDisruptionBudget: PodDisruptionBudget;
  NetworkPolicy: NetworkPolicy;
  ResourceQuota: ResourceQuota;
  LimitRange: LimitRange;
  Role: Role;
  ClusterRole: Role;
  RoleBinding: RoleBinding;
  ClusterRoleBinding: RoleBinding;
}

/** Kinds that run pods from a template. */
export type Workload = Deployment | ReplicaSet | StatefulSet | DaemonSet;

export interface ClusterEvent {
  type: 'Normal' | 'Warning';
  reason: string;
  message: string;
  source: string;
  object: { kind: string; name: string; namespace?: string; uid: string };
  first: number;
  last: number;
  count: number;
}
