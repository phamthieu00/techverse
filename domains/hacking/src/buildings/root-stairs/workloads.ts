/**
 * What a container may reach, judged from its settings alone, the way an
 * audit has to do it. A workload is dangerous if one of its settings removes
 * a wall, whatever the workload is for. The model stays on the defender's
 * side: it answers "is this wall still there?", not "how is it climbed?".
 */

export interface HostMount {
  path: string;
  readOnly: boolean;
}

export type Seccomp = 'RuntimeDefault' | 'Unconfined' | 'unset';

export interface Workload {
  namespace: string;
  name: string;
  privileged: boolean;
  hostPID: boolean;
  hostNetwork: boolean;
  mounts: HostMount[];
  /** Capabilities added to the default set of the runtime. */
  capAdd: string[];
  dropAll: boolean;
  runAsRoot: boolean;
  noNewPrivileges: boolean;
  seccomp: Seccomp;
  /** `hostUsers: false`: root inside is an unprivileged number outside. */
  ownUsers: boolean;
}

export const plain = (namespace: string, name: string, extra: Partial<Workload> = {}): Workload => ({
  namespace,
  name,
  privileged: false,
  hostPID: false,
  hostNetwork: false,
  mounts: [],
  capAdd: [],
  dropAll: false,
  runAsRoot: true,
  noNewPrivileges: false,
  seccomp: 'unset',
  ownUsers: false,
  ...extra,
});

/** Settings that satisfy the Restricted level. */
export const HARDENED: Partial<Workload> = { dropAll: true, runAsRoot: false, noNewPrivileges: true, seccomp: 'RuntimeDefault' };

const SOCKETS = ['/run/docker.sock', '/run/containerd/containerd.sock', '/run/crio/crio.sock'];
/** `/var/run` is a link to `/run` on current distributions. */
const real = (path: string): string => path.replace(/^\/var\/run(?=\/|$)/, '/run').replace(/(.)\/$/, '$1');
const holds = (parent: string, child: string): boolean => parent === '/' || child === parent || child.startsWith(`${parent}/`);

export const exposesRuntime = (mount: HostMount): boolean => SOCKETS.some((socket) => holds(real(mount.path), socket));

/** Directories from which the host takes its programs, its settings or its secrets. */
const HOST_OWN = ['/etc', '/root', '/usr', '/boot', '/var/lib/kubelet', '/var/spool/cron', '/dev', '/proc', '/sys'];
const touchesHost = (mount: HostMount): boolean => HOST_OWN.some((path) => holds(real(mount.path), path) || holds(path, real(mount.path)));

/** Capabilities that, held in the user namespace of the host, amount to root. */
export const ROOT_CAPS = ['SYS_ADMIN', 'SYS_MODULE', 'SYS_PTRACE', 'SYS_RAWIO', 'DAC_READ_SEARCH', 'BPF'];

export type Severity = 'host' | 'weak';

export interface Finding {
  field: string;
  severity: Severity;
  why: 'privileged' | 'runtime-socket' | 'host-path-write' | 'host-path-read' | 'host-pid' | 'host-network' | 'capability' | 'seccomp' | 'root-user';
}

/** Severity `host`: this setting alone hands over the machine, or its secrets. `weak`: one wall fewer. */
export function findings(workload: Workload): Finding[] {
  const found: Finding[] = [];
  // A user namespace takes the force out of capabilities. It does nothing about a mount or a socket.
  if (workload.privileged) found.push({ field: 'privileged: true', severity: workload.ownUsers ? 'weak' : 'host', why: 'privileged' });
  for (const mount of workload.mounts) {
    const field = `hostPath ${mount.path}${mount.readOnly ? ' (readOnly)' : ''}`;
    if (exposesRuntime(mount)) found.push({ field, severity: 'host', why: 'runtime-socket' });
    else if (!touchesHost(mount)) continue;
    else found.push({ field, severity: 'host', why: mount.readOnly ? 'host-path-read' : 'host-path-write' });
  }
  if (workload.hostPID) found.push({ field: 'hostPID: true', severity: 'weak', why: 'host-pid' });
  if (workload.hostNetwork) found.push({ field: 'hostNetwork: true', severity: 'weak', why: 'host-network' });
  for (const cap of workload.capAdd) {
    if (ROOT_CAPS.includes(cap)) found.push({ field: `capabilities.add ${cap}`, severity: workload.ownUsers ? 'weak' : 'host', why: 'capability' });
  }
  if (workload.seccomp !== 'RuntimeDefault') found.push({ field: `seccomp ${workload.seccomp}`, severity: 'weak', why: 'seccomp' });
  if (workload.runAsRoot && !workload.ownUsers) found.push({ field: 'root user', severity: 'weak', why: 'root-user' });
  return found;
}

/** Whoever controls the code in this container controls the machine under it. */
export const ownsHost = (workload: Workload): boolean => findings(workload).some((finding) => finding.severity === 'host');

/** Who a process is on the host if a bug in the kernel or the runtime lets it out. */
export const uidOutside = (workload: Workload): number => (workload.ownUsers ? 65536 : 0) + (workload.runAsRoot ? 0 : 10001);

// --- Pod Security Standards ----------------------------------------------------

export type Level = 'privileged' | 'baseline' | 'restricted';

const BASELINE_CAPS = ['AUDIT_WRITE', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'MKNOD', 'NET_BIND_SERVICE', 'SETFCAP', 'SETGID', 'SETPCAP', 'SETUID', 'SYS_CHROOT'];

/** The fields a level refuses. The part of the standards that this building talks about. */
export function violations(workload: Workload, level: Level): string[] {
  if (level === 'privileged') return [];
  const out: string[] = [];
  if (workload.privileged) out.push('privileged');
  if (workload.hostPID || workload.hostNetwork) out.push('host namespaces');
  if (workload.mounts.length > 0) out.push('hostPath volumes');
  if (workload.capAdd.some((cap) => !BASELINE_CAPS.includes(cap))) out.push('capabilities');
  if (workload.seccomp === 'Unconfined') out.push('seccompProfile');
  if (level === 'baseline') return out;
  if (!workload.noNewPrivileges) out.push('allowPrivilegeEscalation != false');
  if (!workload.dropAll) out.push('unrestricted capabilities');
  // With a user namespace of its own, a pod may run as root: that root is nobody outside.
  if (workload.runAsRoot && !workload.ownUsers) out.push('runAsNonRoot != true');
  if (workload.seccomp === 'unset') out.push('seccompProfile');
  return out;
}
