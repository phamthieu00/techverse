import { createHost, type DirNode, type FileNode, type FsNode, type Host } from '@techverse/practice-room';
import { APPS, type App, type Process } from './apps';
import type { Cluster } from './cluster';
import { dialFrom } from './network';
import type { Image } from './registry';
import { parseScript, play } from './script';
import type { Container, Pod } from './types';
import { cpuM, decode } from './units';

/** What a node really runs: pods, containers, their processes, files and logs. */
export interface LogLine {
  at: number;
  text: string;
}

export interface Ended {
  code: number;
  reason: string;
  startedAt: number;
  finishedAt: number;
}

interface ProbeState {
  next: number;
  good: number;
  bad: number;
}

export interface ContainerRun {
  spec: Container;
  kind: 'init' | 'main' | 'debug';
  phase: 'waiting' | 'running' | 'exited';
  /** Why it waits. */
  reason: string;
  message: string;
  image: Image | null;
  process: Process | null;
  script: Generator<number, number> | null;
  /** When a script goes on. */
  wakeAt: number;
  startedAt: number;
  /** How the last run ended. */
  ended: Ended | null;
  restarts: number;
  /** Crashes in a row; each one doubles the wait. */
  crashes: number;
  retryAt: number;
  pullFailures: number;
  /** When the image will have arrived. */
  pulledAt: number | null;
  log: LogLine[];
  previous: LogLine[] | null;
  host: Host | null;
  mounts: { path: string; node: () => FsNode | undefined }[];
  env: Record<string, string>;
  ready: boolean;
  started: boolean;
  probes: Record<'startup' | 'readiness' | 'liveness', ProbeState>;
  /** Somebody holds its standard input open. */
  attached: boolean;
}

export interface PodRun {
  pod: Pod;
  node: string;
  init: ContainerRun[];
  main: ContainerRun[];
  debug: ContainerRun[];
  volumes: Map<string, () => FsNode | undefined>;
  /** Copies of ConfigMaps and Secrets as the node last saw them. */
  copies: { dir: DirNode; kind: 'ConfigMap' | 'Secret'; name: string; items?: { key: string; path: string }[]; version: string }[];
  mounted: boolean;
  retryAt: number;
  dirty: boolean;
  /** Requests per second that reach it. */
  load: number;
  /** When the last container will have stopped, once the pod is told to go. */
  goneAt: number | null;
  /** Data that lives as long as the pod. */
  scratch: Map<string, DirNode>;
}

/** The content of a persistent volume. */
export interface Disk {
  /** Tables, roles and flags of a database. */
  data: Record<string, string>;
  dir: DirNode;
}

const MAX_LOG = 400;

export const newDir = (now: number, mode = 0o777): DirNode => ({ type: 'dir', owner: 'root', group: 'root', mode, mtime: now, entries: new Map() });
export const newFile = (now: number, content: string): FileNode => ({ type: 'file', owner: 'root', group: 'root', mode: 0o644, mtime: now, content });

export function newContainer(spec: Container, kind: ContainerRun['kind']): ContainerRun {
  const probe = (): ProbeState => ({ next: 0, good: 0, bad: 0 });
  return {
    spec,
    kind,
    phase: 'waiting',
    reason: kind === 'main' ? 'ContainerCreating' : 'PodInitializing',
    message: '',
    image: null,
    process: null,
    script: null,
    wakeAt: 0,
    startedAt: 0,
    ended: null,
    restarts: 0,
    crashes: 0,
    retryAt: 0,
    pullFailures: 0,
    pulledAt: null,
    log: [],
    previous: null,
    host: null,
    mounts: [],
    env: {},
    ready: false,
    started: false,
    probes: { startup: probe(), readiness: probe(), liveness: probe() },
    attached: false,
  };
}

export function write(container: ContainerRun, at: number, lines: string | readonly string[]): void {
  for (const text of (typeof lines === 'string' ? lines.replace(/\n$/, '').split('\n') : lines).flatMap((entry) => entry.split('\n'))) container.log.push({ at, text });
  if (container.log.length > MAX_LOG) container.log = container.log.slice(-MAX_LOG);
}

/** Follows a path below a directory. */
export function descend(node: FsNode | undefined, rest: string): FsNode | undefined {
  let current = node;
  for (const part of rest.split('/').filter(Boolean)) current = current?.type === 'dir' ? current.entries.get(part) : undefined;
  return current;
}

// --- Environment and command line -------------------------------------------------------------

/** The variables a container starts with, or what is missing for them. */
export function resolveEnv(cluster: Cluster, pod: Pod, spec: Container, image: Image | null): { env: Record<string, string> } | { error: string } {
  const { namespace = 'default' } = pod.metadata;
  const env: Record<string, string> = { ...image?.env };
  const fetch = (kind: 'ConfigMap' | 'Secret', name: string, optional?: boolean): { data: Record<string, string> } | { error: string } | null => {
    const found = cluster.api.get(kind, name, namespace);
    if (!found) return optional ? null : { error: `${kind.toLowerCase()} "${name}" not found` };
    return { data: kind === 'Secret' ? Object.fromEntries(Object.entries(found.data ?? {}).map(([key, value]) => [key, decode(value) ?? ''])) : (found.data ?? {}) };
  };
  for (const { configMapRef, secretRef, prefix = '' } of spec.envFrom ?? []) {
    const source = configMapRef ? fetch('ConfigMap', configMapRef.name, configMapRef.optional) : secretRef ? fetch('Secret', secretRef.name, secretRef.optional) : null;
    if (source && 'error' in source) return source;
    if (source) for (const [key, value] of Object.entries(source.data)) env[prefix + key] = value;
  }
  for (const { name, value, valueFrom } of spec.env ?? []) {
    if (!valueFrom) {
      env[name] = String(value ?? '').replace(/\$\((\w+)\)/g, (whole, other: string) => env[other] ?? whole);
      continue;
    }
    if (valueFrom.fieldRef) {
      const fields: Record<string, string | undefined> = { 'metadata.name': pod.metadata.name, 'metadata.namespace': namespace, 'status.podIP': pod.status.podIP, 'spec.nodeName': pod.spec.nodeName, 'status.hostIP': pod.status.hostIP };
      env[name] = fields[valueFrom.fieldRef.fieldPath] ?? '';
      continue;
    }
    const [kind, ref] = valueFrom.configMapKeyRef ? (['ConfigMap', valueFrom.configMapKeyRef] as const) : (['Secret', valueFrom.secretKeyRef] as const);
    if (!ref) continue;
    const source = fetch(kind, ref.name, ref.optional);
    if (source && 'error' in source) return source;
    if (source?.data[ref.key] !== undefined) env[name] = source.data[ref.key];
    else if (!ref.optional) return { error: `couldn't find key ${ref.key} in ${kind} ${namespace}/${ref.name}` };
  }
  return { env };
}

export type Program = { app: App; args: string[] } | { script: string } | { missing: string };

const quoted = (word: string): string => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** The same program when nothing tells it to stop: only SIGKILL ends it. */
const DEAF: App = { ...APPS['node-app'], stop: null };

/**
 * A Node.js program as process 1. Behind a shell or npm the signal never gets to it, and without a handler
 * of its own process 1 ignores SIGTERM.
 */
function nodeProgram(image: Image, words: readonly string[]): Program | null {
  const [name, ...rest] = [words[0]?.split('/').pop(), ...words.slice(1)];
  const direct = (line: string) => /^\s*(exec\s+)?node\s+(\S+)\s*$/.exec(line);
  if (name === 'node' && rest[0] !== undefined && !rest[0].startsWith('-')) {
    const path = rest[0].startsWith('/') ? rest[0] : `${image.workdir.replace(/\/$/, '')}/${rest[0]}`;
    return { app: (image.files[path] ?? 'SIGTERM').includes('SIGTERM') ? APPS['node-app'] : DEAF, args: rest };
  }
  if ((name === 'sh' || name === 'bash') && /^-\w*c$/.test(rest[0] ?? '')) {
    const match = direct(rest[1] ?? '');
    return match ? (match[1] ? nodeProgram(image, ['node', match[2]]) : { app: DEAF, args: [match[2]] }) : null;
  }
  if (name === 'npm') {
    const script = rest[0] === 'run' ? rest[1] : rest[0];
    try {
      const { scripts } = JSON.parse(image.files[`${image.workdir.replace(/\/$/, '')}/package.json`] ?? '{}') as { scripts?: Record<string, string> };
      const match = direct(scripts?.[script ?? ''] ?? '');
      return match && { app: DEAF, args: [match[2]] };
    } catch {
      return null;
    }
  }
  return null;
}

/** What a command line starts inside an image. Shared by the cluster and by Docker. */
export function programOf(image: Image, command: readonly string[] | undefined, args: readonly string[] | undefined): Program {
  const normal = [...image.entrypoint, ...image.cmd];
  const argv = [...(command ?? image.entrypoint), ...(args ?? (command ? [] : image.cmd))];
  const app = APPS[image.app] ?? APPS.shell;
  const words = argv[0] && /docker-entrypoint\.sh$/.test(argv[0]) && argv.length > 1 ? argv.slice(1) : argv;
  const main = image.entrypoint[0] && !/docker-entrypoint\.sh$/.test(image.entrypoint[0]) ? image.entrypoint[0] : (image.cmd[0] ?? image.entrypoint[0]);
  const name = words[0]?.split('/').pop();
  const isShell = image.app === 'shell' && image.entrypoint.length === 0;
  if (image.app === 'node-app') {
    const node = nodeProgram(image, words);
    if (node) return node;
  }
  // The image as it was built, or its own program with other arguments.
  if (!command && args === undefined && !isShell && image.entrypoint[0] !== 'curl') return { app, args: normal.slice(1) };
  if (!isShell && name !== undefined && name === main?.split('/').pop() && !['sh', 'bash', 'curl'].includes(name)) {
    const sameScript = name !== 'node' || image.app !== 'node' || words.length === 1;
    if (sameScript) return { app: name === 'node' && words[1] !== undefined && image.cmd[1] !== undefined && words[1] !== image.cmd[1] && /worker/.test(words[1]) ? APPS.worker : app, args: words.slice(1) };
  }
  if (name === undefined) return { app, args: [] };
  if (!image.tools.includes(name)) return { missing: words[0] };
  if ((name === 'sh' || name === 'bash') && /^-\w*c$/.test(words[1] ?? '')) return { script: `${/e/.test(words[1]) ? 'set -e\n' : ''}${words[2] ?? ''}` };
  if (name === 'sh' || name === 'bash') return words[1] ? { script: image.files[words[1]] ?? `echo "sh: can't open '${words[1]}': No such file or directory"; exit 2` } : { app: APPS.node, args: [] };
  return { script: words.map(quoted).join(' ') };
}

// --- Processes ------------------------------------------------------------------------------------

/** Reads a file as a process sees it: its mounts first, then its own layer, then the image. */
export function readIn(container: ContainerRun, path: string): string | null {
  for (const mount of container.mounts) {
    if (path !== mount.path && !path.startsWith(`${mount.path}/`)) continue;
    const node = descend(mount.node(), path.slice(mount.path.length));
    return node?.type === 'file' ? node.content : null;
  }
  if (container.host) return container.host.fs.exists(path) ? container.host.fs.read(path) : null;
  return container.image?.files[path] ?? null;
}

export function startProcess(cluster: Cluster, run: PodRun, container: ContainerRun, app: App, args: string[], disk: Disk | null): Process {
  const limit = container.spec.resources?.limits?.cpu;
  const data = disk?.data ?? {};
  return {
    name: run.pod.metadata.name,
    app,
    version: container.image?.version ?? '',
    env: container.env,
    args,
    cwd: container.image?.workdir ?? '/',
    file: (path) => readIn(container, path),
    data,
    get uptime() {
      return Math.round((cluster.now - container.startedAt) / 1000);
    },
    get now() {
      return cluster.now;
    },
    get load() {
      return run.load;
    },
    cpuLimit: limit === undefined ? null : cpuM(limit),
    dial: dialFrom(cluster, { kind: 'pod', run }),
  };
}

export function startScript(cluster: Cluster, run: PodRun, container: ContainerRun, script: string): Generator<number, number> {
  return play(parseScript(script), {
    exec: (line) => cluster.execute(run, container, line),
    print: (text) => write(container, cluster.now, text),
  });
}

// --- The inside of a container, for `kubectl exec` --------------------------------------------------

export const hostId = (run: PodRun, container: ContainerRun): string => `pod/${run.pod.metadata.uid}/${container.spec.name}`;

export function attach(host: Host, path: string, node: FsNode): void {
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop();
  if (!name) return;
  if (parts.length > 0) host.fs.seed({ [`/${parts.join('/')}`]: { dir: true } });
  const parent = host.fs.stat(`/${parts.join('/')}`);
  if (parent.type === 'dir') parent.entries.set(name, node);
}

/** The machine a shell inside the container sees. It lives as long as the container runs. */
export function insideOf(cluster: Cluster, run: PodRun, container: ContainerRun): Host {
  if (container.host) return container.host;
  const { image } = container;
  const { pod } = run;
  const user = image?.user ?? 'root';
  const home = image?.workdir && image.workdir !== '/' ? image.workdir : '/';
  const host = createHost(
    {
      id: hostId(run, container),
      name: pod.metadata.name,
      ip: pod.status.podIP ?? '',
      os: 'Alpine Linux v3.23',
      accounts: user === 'root' ? [] : [{ name: user, uid: 1000, home, shell: '/bin/sh' }],
      programs: image?.tools ?? [],
      env: container.env,
      files: { ...image?.files, '/etc/resolv.conf': `search ${pod.metadata.namespace}.svc.cluster.local svc.cluster.local cluster.local\nnameserver 10.96.0.10\noptions ndots:5\n`, '/etc/hosts': `127.0.0.1\tlocalhost\n${pod.status.podIP ?? ''}\t${pod.metadata.name}\n` },
    },
    container.startedAt,
  );
  for (const mount of [...container.mounts].reverse()) {
    const node = mount.node();
    if (node) attach(host, mount.path, node);
  }
  container.host = host;
  cluster.insides.set(host.id, { run, container });
  return host;
}
