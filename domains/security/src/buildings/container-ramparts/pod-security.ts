import { L } from '@techverse/i18n';
import type { Label } from '@techverse/lab-engine';

/**
 * Pod admission and container start, as far as this building needs them. Two
 * different components say no at two different times: the API server checks
 * the pod's fields against a Pod Security Standard before the pod exists, and
 * the kubelet checks the image's user when it creates the container. The
 * messages follow the wording of `k8s.io/pod-security-admission` and of the
 * kubelet. Only the controls used here are modelled.
 */

export type PssLevel = 'privileged' | 'baseline' | 'restricted';

export interface SecurityContext {
  runAsNonRoot?: boolean;
  runAsUser?: number;
  privileged?: boolean;
  allowPrivilegeEscalation?: boolean;
  /** `capabilities.drop: ["ALL"]` */
  dropAll?: boolean;
  seccompProfile?: 'RuntimeDefault' | 'Unconfined';
  readOnlyRootFilesystem?: boolean;
}

export interface PodSpec {
  name: string;
  namespace: string;
  container: string;
  /** `USER` in the image config; an empty string when the Dockerfile has none. */
  imageUser: string;
  security: SecurityContext;
  hostPID?: boolean;
  /** Mount paths of `emptyDir` volumes. */
  emptyDirs: string[];
  /** A directory the application creates when it starts. */
  writesTo?: string;
}

// --- Pod Security admission ---------------------------------------------------------------

export interface Violation {
  reason: string;
  detail: string;
}

/** Baseline checks first, then restricted ones, each sorted by id: the order of the real error text. */
export function podSecurity(level: PssLevel, pod: PodSpec): Violation[] {
  if (level === 'privileged') return [];
  const { security, container } = pod;
  const violations: Violation[] = [];
  const add = (broken: boolean, reason: string, detail: string) => {
    if (broken) violations.push({ reason, detail });
  };
  add(pod.hostPID === true, 'host namespaces', 'hostPID=true');
  add(security.privileged === true, 'privileged', `container "${container}" must not set securityContext.privileged=true`);
  if (level === 'baseline') return violations;
  add(security.allowPrivilegeEscalation !== false, 'allowPrivilegeEscalation != false', `container "${container}" must set securityContext.allowPrivilegeEscalation=false`);
  add(security.dropAll !== true, 'unrestricted capabilities', `container "${container}" must set securityContext.capabilities.drop=["ALL"]`);
  add(security.runAsNonRoot !== true, 'runAsNonRoot != true', `pod or container "${container}" must set securityContext.runAsNonRoot=true`);
  add(security.runAsUser === 0, 'runAsUser=0', `container "${container}" must not set runAsUser=0`);
  add(security.seccompProfile !== 'RuntimeDefault', 'seccompProfile', `pod or container "${container}" must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost"`);
  return violations;
}

const listed = (violations: Violation[]) => violations.map(({ reason, detail }) => `${reason} (${detail})`).join(', ');

/** The 403 a pod gets in a namespace that enforces the level. */
export function admissionError(level: PssLevel, pod: PodSpec): string {
  return `pods "${pod.name}" is forbidden: violates PodSecurity "${level}:latest": ${listed(podSecurity(level, pod))}`;
}

/** The warning `kubectl` prints in a namespace that only warns. */
export function admissionWarning(level: PssLevel, pod: PodSpec): string {
  return `Warning: would violate PodSecurity "${level}:latest": ${listed(podSecurity(level, pod))}`;
}

/** What `kubectl label ns` answers when a new enforce level does not fit the pods already running. */
export function relabelWarnings(level: PssLevel, namespace: string, pods: PodSpec[]): string[] {
  const failing = pods.filter((pod) => podSecurity(level, pod).length > 0);
  if (failing.length === 0) return [];
  return [
    `Warning: existing pods in namespace "${namespace}" violate the new PodSecurity enforce level "${level}:latest"`,
    ...failing.map((pod) => `Warning: ${pod.name}: ${podSecurity(level, pod).map(({ reason }) => reason).join(', ')}`),
  ];
}

// --- The kubelet and the first second of the process ----------------------------------------

/** The `node` user in the official Node.js images. */
const NAMED_USERS: Record<string, number> = { root: 0, node: 1000 };

export type ContainerStatus = 'Running' | 'CreateContainerConfigError' | 'CrashLoopBackOff';

export interface StartResult {
  status: ContainerStatus;
  /** The user the process runs as, or would run as. */
  uid: number;
  error?: string;
}

/** `runAsUser` wins over the image; an image without `USER` runs as root. */
export function effectiveUid(pod: PodSpec): number {
  if (pod.security.runAsUser !== undefined) return pod.security.runAsUser;
  if (pod.imageUser === '') return 0;
  return /^\d+$/.test(pod.imageUser) ? Number(pod.imageUser) : (NAMED_USERS[pod.imageUser] ?? 0);
}

const under = (path: string, mount: string) => path === mount || path.startsWith(`${mount}/`);

export function startContainer(pod: PodSpec): StartResult {
  const uid = effectiveUid(pod);
  const { runAsNonRoot, runAsUser, readOnlyRootFilesystem } = pod.security;
  const where = `(pod: "${pod.name}_${pod.namespace}(${podUid(pod.name)})", container: ${pod.container})`;
  const refuse = (message: string): StartResult => ({ status: 'CreateContainerConfigError', uid, error: `Error: ${message} ${where}` });
  if (runAsNonRoot === true) {
    if (runAsUser === 0) return refuse("container's runAsUser breaks non-root policy");
    if (runAsUser === undefined) {
      if (pod.imageUser !== '' && !/^\d+$/.test(pod.imageUser)) return refuse(`container has runAsNonRoot and image has non-numeric user (${pod.imageUser}), cannot verify user is non-root`);
      if (uid === 0) return refuse('container has runAsNonRoot and image will run as root');
    }
  }
  const target = pod.writesTo;
  if (target !== undefined && readOnlyRootFilesystem === true && !pod.emptyDirs.some((mount) => under(target, mount))) {
    return { status: 'CrashLoopBackOff', uid, error: `Error: EROFS: read-only file system, mkdir '${target}'` };
  }
  return { status: 'Running', uid };
}

/** A stable, made-up pod UID, so messages look complete without any randomness. */
function podUid(name: string): string {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const hex = hash.toString(16).padStart(8, '0');
  return `${hex}-5c1e-4d0b-9a37-0242ac${hex.slice(0, 6)}`;
}

// --- What a process inside can see about itself ---------------------------------------------

/** The 14 capabilities that containerd and Docker keep by default, as a mask. */
const DEFAULT_CAPS = '00000000a80425fb';
const NO_CAPS = '0000000000000000';

/** `id -u` and `/proc/self/status`, as they would read inside the running container. */
export function procStatus(pod: PodSpec): { label: string; value: string }[] {
  const { dropAll, allowPrivilegeEscalation, seccompProfile, readOnlyRootFilesystem } = pod.security;
  const uid = effectiveUid(pod);
  return [
    { label: 'Uid', value: String(uid) },
    { label: 'CapEff', value: dropAll === true || uid !== 0 ? NO_CAPS : DEFAULT_CAPS },
    { label: 'CapBnd', value: dropAll === true ? NO_CAPS : DEFAULT_CAPS },
    { label: 'NoNewPrivs', value: allowPrivilegeEscalation === false ? '1' : '0' },
    { label: 'Seccomp', value: seccompProfile === 'RuntimeDefault' ? '2 (filter)' : '0 (disabled)' },
    { label: 'mount /', value: readOnlyRootFilesystem === true ? 'ro' : 'rw' },
  ];
}

/** The settings that are still missing, by field name. An empty list means nothing is left open. */
export function looseSettings(pod: PodSpec): string[] {
  const { security } = pod;
  return [
    ...(effectiveUid(pod) === 0 ? ['uid 0'] : []),
    ...(security.allowPrivilegeEscalation === false ? [] : ['allowPrivilegeEscalation']),
    ...(security.dropAll === true ? [] : ['capabilities']),
    ...(security.seccompProfile === 'RuntimeDefault' ? [] : ['seccompProfile']),
    ...(security.readOnlyRootFilesystem === true ? [] : ['readOnlyRootFilesystem']),
  ];
}

/** The `securityContext` as YAML lines, with only the fields that are set. */
export function securityYaml(security: SecurityContext): Label[] {
  const lines = [
    ...(security.runAsNonRoot === undefined ? [] : [`  runAsNonRoot: ${security.runAsNonRoot}`]),
    ...(security.runAsUser === undefined ? [] : [`  runAsUser: ${security.runAsUser}`]),
    ...(security.privileged === undefined ? [] : [`  privileged: ${security.privileged}`]),
    ...(security.allowPrivilegeEscalation === undefined ? [] : [`  allowPrivilegeEscalation: ${security.allowPrivilegeEscalation}`]),
    ...(security.dropAll === true ? ['  capabilities: { drop: ["ALL"] }'] : []),
    ...(security.seccompProfile === undefined ? [] : [`  seccompProfile: { type: ${security.seccompProfile} }`]),
    ...(security.readOnlyRootFilesystem === undefined ? [] : [`  readOnlyRootFilesystem: ${security.readOnlyRootFilesystem}`]),
  ];
  return lines.length > 0 ? ['securityContext:', ...lines] : [L('securityContext: {}   # nothing set', 'securityContext: {}   # chưa đặt gì')];
}

/** The container part of the `restricted` profile. */
export const RESTRICTED: SecurityContext = { runAsNonRoot: true, allowPrivilegeEscalation: false, dropAll: true, seccompProfile: 'RuntimeDefault' };
