import type { DirNode } from '@techverse/practice-room';
import { parse as parseYaml } from 'yaml';
import type { Draft } from './api';
import { overload } from './apps';
import type { Cluster, Machine } from './cluster';
import { ask, connectPod } from './network';
import { parseRef } from './registry';
import { newContainer, newDir, newFile, programOf, resolveEnv, startProcess, startScript, write, type ContainerRun, type Disk, type PodRun } from './runtime';
import type { ContainerStatus, IntOrString, Pod, Probe } from './types';
import { decode, digest, iso, memMi } from './units';

/** The agent on every node: it makes the containers match the pods that were given to the node. */
const PULL_SPEED = 80;
const MAX_BACKOFF = 300;
const RESET_AFTER = 600;
export const backoffOf = (failures: number): number => Math.min(MAX_BACKOFF, 10 * 2 ** Math.max(0, failures - 1));

const showSpan = (seconds: number): string => (seconds >= 60 ? `${Math.floor(seconds / 60)}m${seconds % 60}s` : `${seconds}s`);
const everyContainer = (run: PodRun): ContainerRun[] => [...run.init, ...run.main, ...run.debug];

export function tickNode(cluster: Cluster, machine: Machine): void {
  readStaticPods(cluster, machine);
  for (const pod of cluster.podsOn(machine.name)) {
    let run = cluster.runs.get(pod.metadata.uid);
    if (!run) {
      if (pod.status.phase === 'Failed' || pod.status.phase === 'Succeeded') {
        if (pod.metadata.deletionTimestamp) cluster.api.remove(pod);
        continue;
      }
      run = admitPod(cluster, machine, pod);
    }
    tickPod(cluster, machine, run);
  }
  for (const [uid, run] of cluster.runs) if (run.node === machine.name && cluster.api.get('Pod', run.pod.metadata.name, run.pod.metadata.namespace)?.metadata.uid !== uid) cluster.runs.delete(uid);
}

function admitPod(cluster: Cluster, machine: Machine, pod: Pod): PodRun {
  const run: PodRun = {
    pod,
    node: machine.name,
    init: (pod.spec.initContainers ?? []).map((spec) => newContainer(spec, 'init')),
    main: pod.spec.containers.map((spec) => newContainer(spec, 'main')),
    debug: [],
    volumes: new Map(),
    copies: [],
    mounted: false,
    retryAt: 0,
    dirty: true,
    load: 0,
    goneAt: null,
    scratch: new Map(),
  };
  if (run.init.length > 0) for (const container of run.main) container.reason = 'PodInitializing';
  pod.status.startTime = iso(cluster.now);
  pod.status.hostIP = machine.ip;
  const resources = pod.spec.containers.map((container) => container.resources ?? {});
  const exact = resources.every(({ requests = {}, limits = {} }) => limits.cpu && limits.memory && requests.cpu === limits.cpu && requests.memory === limits.memory);
  pod.status.qosClass = exact ? 'Guaranteed' : resources.some(({ requests, limits }) => Object.keys(requests ?? {}).length + Object.keys(limits ?? {}).length > 0) ? 'Burstable' : 'BestEffort';
  cluster.runs.set(pod.metadata.uid, run);
  return run;
}

function tickPod(cluster: Cluster, machine: Machine, run: PodRun): void {
  const { pod } = run;
  if (pod.metadata.deletionTimestamp) {
    terminate(cluster, run);
    return;
  }
  if (pod.status.phase === 'Failed' || pod.status.phase === 'Succeeded') return;
  if (!run.mounted && !mountAll(cluster, machine, run)) {
    if (run.dirty) publish(cluster, run);
    return;
  }
  refreshCopies(cluster, run);
  // New debug containers appear in the spec of a running pod.
  for (const spec of pod.spec.ephemeralContainers ?? []) if (!run.debug.some((entry) => entry.spec.name === spec.name)) run.debug.push(newContainer(spec, 'debug'));

  // The image is the one thing in a running pod that may change.
  run.main.forEach((container, index) => {
    const wanted = pod.spec.containers[index];
    if (!wanted || wanted.image === container.spec.image) return;
    container.spec = wanted;
    Object.assign(container, { retryAt: 0, pulledAt: null, pullFailures: 0 });
    if (container.phase !== 'running') return;
    cluster.api.event(pod, 'Normal', 'Killing', `Container ${wanted.name} definition changed, will be restarted`, 'kubelet');
    end(cluster, run, container, 143, 'Error');
  });

  const next = run.init.find((entry) => entry.ended?.code !== 0 || entry.phase !== 'exited');
  if (next) syncContainer(cluster, machine, run, next);
  else for (const container of run.main) syncContainer(cluster, machine, run, container);
  for (const container of run.debug) syncContainer(cluster, machine, run, container);
  if (run.dirty) publish(cluster, run);
}

// --- Volumes ----------------------------------------------------------------------------------------

function mountAll(cluster: Cluster, machine: Machine, run: PodRun): boolean {
  if (cluster.now < run.retryAt) return false;
  const { pod } = run;
  const { namespace = 'default' } = pod.metadata;
  for (const volume of pod.spec.volumes ?? []) {
    if (run.volumes.has(volume.name)) continue;
    const fail = (reason: string) => {
      cluster.api.event(pod, 'Warning', 'FailedMount', `MountVolume.SetUp failed for volume "${volume.name}" : ${reason}`, 'kubelet');
      run.retryAt = cluster.now + 12_000;
      return false;
    };
    if (volume.configMap || volume.secret) {
      const [kind, name] = volume.configMap ? (['ConfigMap', volume.configMap.name] as const) : (['Secret', volume.secret?.secretName ?? ''] as const);
      const { items, optional } = volume.configMap ?? volume.secret ?? {};
      const found = cluster.api.get(kind, name, namespace);
      if (!found && !optional) return fail(`${kind.toLowerCase()} "${name}" not found`);
      const missing = items?.find((item) => found?.data?.[item.key] === undefined);
      if (missing && !optional) return fail(`references non-existent ${kind === 'Secret' ? 'secret' : 'config'} key: ${missing.key}`);
      const dir = newDir(cluster.now, 0o755);
      const copy: PodRun['copies'][number] = { dir, kind, name, version: '', ...(items ? { items } : {}) };
      fillCopy(cluster, namespace, copy);
      run.copies.push(copy);
      run.volumes.set(volume.name, () => dir);
    } else if (volume.persistentVolumeClaim) {
      const claim = cluster.api.get('PersistentVolumeClaim', volume.persistentVolumeClaim.claimName, namespace);
      if (claim?.status.phase !== 'Bound') return fail(claim ? 'the claim is not bound yet' : `persistentvolumeclaim "${volume.persistentVolumeClaim.claimName}" not found`);
      const disk = cluster.diskOf(claim);
      run.volumes.set(volume.name, () => disk.dir);
      cluster.api.event(pod, 'Normal', 'SuccessfulAttachVolume', `AttachVolume.Attach succeeded for volume "${claim.spec.volumeName}"`, 'attachdetach-controller');
    } else if (volume.hostPath) {
      const { path } = volume.hostPath;
      run.volumes.set(volume.name, () => (machine.host.fs.exists(path) ? machine.host.fs.stat(path) : undefined));
    } else {
      const dir = newDir(cluster.now);
      run.scratch.set(volume.name, dir);
      run.volumes.set(volume.name, () => dir);
    }
  }
  run.mounted = true;
  pod.status.podIP = pod.spec.hostNetwork ? machine.ip : cluster.nextPodIp(machine);
  run.dirty = true;
  return true;
}

function fillCopy(cluster: Cluster, namespace: string, copy: PodRun['copies'][number]): void {
  const found = cluster.api.get(copy.kind, copy.name, namespace);
  if (!found) return;
  copy.version = found.metadata.resourceVersion;
  const values = Object.entries(found.data ?? {}).map(([key, value]): [string, string] => [key, copy.kind === 'Secret' ? (decode(value) ?? '') : value]);
  copy.dir.entries.clear();
  for (const [key, value] of values) {
    const path = copy.items ? copy.items.find((item) => item.key === key)?.path : key;
    if (path) copy.dir.entries.set(path, newFile(cluster.now, value));
  }
}

/** Mounted ConfigMaps and Secrets follow a change within a minute. Environment variables never do. */
function refreshCopies(cluster: Cluster, run: PodRun): void {
  if (cluster.seconds % 30 !== 0) return;
  for (const copy of run.copies) {
    const found = cluster.api.get(copy.kind, copy.name, run.pod.metadata.namespace);
    if (found && found.metadata.resourceVersion !== copy.version) fillCopy(cluster, run.pod.metadata.namespace ?? 'default', copy);
  }
}

/** The persistent disk under a container, if it has one: that is where a database keeps its rows. */
function diskUnder(cluster: Cluster, run: PodRun, container: ContainerRun): Disk | null {
  for (const mount of container.spec.volumeMounts ?? []) {
    const claim = run.pod.spec.volumes?.find((volume) => volume.name === mount.name)?.persistentVolumeClaim;
    const found = claim && cluster.api.get('PersistentVolumeClaim', claim.claimName, run.pod.metadata.namespace);
    if (found) return cluster.diskOf(found);
  }
  return null;
}

// --- Containers --------------------------------------------------------------------------------------------

function syncContainer(cluster: Cluster, machine: Machine, run: PodRun, container: ContainerRun): void {
  if (container.phase === 'running') watch(cluster, machine, run, container);
  else if (container.phase === 'waiting' && cluster.now >= container.retryAt) start(cluster, machine, run, container);
}

function wait(run: PodRun, container: ContainerRun, reason: string, message: string, until: number): void {
  if (container.reason !== reason || container.message !== message) run.dirty = true;
  Object.assign(container, { phase: 'waiting', reason, message, retryAt: until });
}

/** What the pull secrets of a pod offer for a registry. */
function loginFor(cluster: Cluster, pod: Pod, host: string): string | null {
  for (const { name } of pod.spec.imagePullSecrets ?? []) {
    const text = decode(cluster.api.get('Secret', name, pod.metadata.namespace)?.data?.['.dockerconfigjson'] ?? '');
    try {
      const entry = (JSON.parse(text ?? '') as { auths?: Record<string, { auth?: string; username?: string; password?: string }> }).auths?.[host];
      if (entry) return entry.auth ? decode(entry.auth) : `${entry.username}:${entry.password}`;
    } catch {
      // Not a Docker config: the registry gets no login.
    }
  }
  return null;
}

/** Returns true once the image is on the node. */
function pull(cluster: Cluster, machine: Machine, run: PodRun, container: ContainerRun): boolean {
  const { pod } = run;
  const { image: ref, imagePullPolicy } = container.spec;
  const { full, host, repo, tag } = parseRef(ref);
  const local = machine.images.get(full);
  if (local && imagePullPolicy !== 'Always') {
    if (container.image?.id !== local.id) cluster.api.event(pod, 'Normal', 'Pulled', `Container image "${ref}" already present on machine`, 'kubelet');
    container.image = local;
    return true;
  }
  if (container.pulledAt === null) {
    if (imagePullPolicy === 'Never') {
      cluster.api.event(pod, 'Warning', 'ErrImageNeverPull', `Container image "${ref}" is not present with pull policy of Never`, 'kubelet');
      wait(run, container, 'ErrImageNeverPull', `Container image "${ref}" is not present with pull policy of Never`, cluster.now + 10_000);
      return false;
    }
    cluster.api.event(pod, 'Normal', 'Pulling', `Pulling image "${ref}"`, 'kubelet');
    const result = cluster.registry.pull(ref, loginFor(cluster, pod, host));
    if ('error' in result) {
      const where = `${host === 'docker.io' ? `docker.io/${repo.includes('/') ? '' : 'library/'}` : ''}${repo}:${tag}`;
      const why =
        result.error === 'not-found'
          ? `rpc error: code = NotFound desc = failed to pull and unpack image "${where}": failed to resolve reference "${where}": ${where}: not found`
          : `failed to pull and unpack image "${where}": failed to resolve reference "${where}": failed to authorize: failed to fetch anonymous token: unexpected status from GET request to https://${host}/v2/: 401 Unauthorized`;
      container.pullFailures++;
      cluster.api.event(pod, 'Warning', 'Failed', `Failed to pull image "${ref}": ${why}`, 'kubelet');
      cluster.api.event(pod, 'Warning', 'Failed', 'Error: ErrImagePull', 'kubelet');
      container.pulledAt = -1;
      wait(run, container, 'ErrImagePull', why, cluster.now + 4000);
      return false;
    }
    container.pulledAt = cluster.now + (local?.id === result.image.id ? 1 : Math.ceil(result.image.sizeMi / PULL_SPEED)) * 1000;
    container.image = result.image;
    return false;
  }
  if (container.pulledAt === -1) {
    // After the error comes the pause, which doubles every time.
    container.pulledAt = null;
    cluster.api.event(pod, 'Normal', 'BackOff', `Back-off pulling image "${ref}"`, 'kubelet');
    cluster.api.event(pod, 'Warning', 'Failed', 'Error: ImagePullBackOff', 'kubelet');
    wait(run, container, 'ImagePullBackOff', `Back-off pulling image "${ref}"`, cluster.now + backoffOf(container.pullFailures) * 1000);
    return false;
  }
  if (cluster.now < container.pulledAt || !container.image) return false;
  const { sizeMi } = container.image;
  const seconds = (sizeMi / PULL_SPEED).toFixed(3);
  cluster.api.event(pod, 'Normal', 'Pulled', `Successfully pulled image "${ref}" in ${seconds}s (${seconds}s including waiting). Image size: ${Math.round(sizeMi * 1_048_576)} bytes.`, 'kubelet');
  machine.images.set(full, container.image);
  Object.assign(container, { pulledAt: null, pullFailures: 0 });
  return true;
}

function start(cluster: Cluster, machine: Machine, run: PodRun, container: ContainerRun): void {
  const { pod } = run;
  const { spec } = container;
  if (!machine.containerd) return;
  if (!pull(cluster, machine, run, container) || !container.image) return;
  const env = resolveEnv(cluster, pod, spec, container.image);
  if ('error' in env) {
    cluster.api.event(pod, 'Warning', 'Failed', `Error: ${env.error}`, 'kubelet');
    wait(run, container, 'CreateContainerConfigError', env.error, cluster.now + 8000);
    return;
  }
  container.env = { ...env.env, KUBERNETES_SERVICE_HOST: '10.96.0.1', KUBERNETES_SERVICE_PORT: '443' };
  container.host = null;
  container.mounts = (spec.volumeMounts ?? [])
    .map(({ name, mountPath, subPath }) => {
      const volume = run.volumes.get(name);
      const path = mountPath.replace(/\/$/, '');
      if (!subPath) return { path, node: () => volume?.() };
      const root = volume?.();
      const isDisk = pod.spec.volumes?.find((entry) => entry.name === name)?.persistentVolumeClaim || run.scratch.has(name);
      if (isDisk && root?.type === 'dir' && !root.entries.has(subPath)) root.entries.set(subPath, newDir(cluster.now));
      // A subPath is a copy from the moment the container starts: it never follows its ConfigMap.
      const node = root?.type === 'dir' ? (root as DirNode).entries.get(subPath) : undefined;
      const frozen = node?.type === 'file' ? { ...node } : node;
      return { path, node: () => frozen };
    })
    .sort((a, b) => b.path.length - a.path.length);
  for (const probe of Object.values(container.probes)) Object.assign(probe, { next: 0, good: 0, bad: 0 });
  if (container.phase === 'waiting' && container.ended) container.restarts++;
  container.previous = container.ended ? container.log : null;
  container.log = [];
  container.startedAt = cluster.now;
  cluster.api.event(pod, 'Normal', 'Created', `Created container: ${spec.name}`, 'kubelet');

  const program = programOf(container.image, spec.command, spec.args);
  run.dirty = true;
  if ('missing' in program) {
    const why = `failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "${program.missing}": ${program.missing.includes('/') ? `stat ${program.missing}: no such file or directory` : 'executable file not found in $PATH'}`;
    cluster.api.event(pod, 'Warning', 'Failed', `Error: ${why}`, 'kubelet');
    end(cluster, run, container, 128, 'StartError');
    return;
  }
  cluster.api.event(pod, 'Normal', 'Started', `Started container ${spec.name}`, 'kubelet');
  const disk = diskUnder(cluster, run, container);
  // Somebody sits at its terminal: a shell waits for them instead of ending.
  container.attached = spec.stdin === true && spec.tty === true;
  Object.assign(container, { phase: 'running', reason: '', message: '', ready: false, started: !spec.startupProbe, wakeAt: 0, script: null });
  if ('script' in program) {
    container.process = startProcess(cluster, run, container, { ...cluster.shellApp }, [], disk);
    container.script = startScript(cluster, run, container, program.script);
  } else {
    container.process = startProcess(cluster, run, container, program.app, program.args, disk);
    if (container.attached) return;
    const early = program.app.exit?.(container.process);
    if (!early) write(container, cluster.now, program.app.banner?.(container.process) ?? []);
  }
}

/** A container has ended. Its pod's restart policy says what comes next. */
export function end(cluster: Cluster, run: PodRun, container: ContainerRun, code: number, reason: string): void {
  const { pod } = run;
  const longLived = cluster.now - container.startedAt > RESET_AFTER * 1000;
  container.ended = { code, reason, startedAt: container.startedAt, finishedAt: cluster.now };
  Object.assign(container, { process: null, script: null, ready: false, started: false, phase: 'exited', host: null });
  run.dirty = true;
  const policy = container.kind === 'debug' ? 'Never' : (pod.spec.restartPolicy ?? 'Always');
  const again = container.kind === 'init' ? code !== 0 && policy !== 'Never' : policy === 'Always' || (policy === 'OnFailure' && code !== 0);
  if (!again) return;
  container.crashes = longLived ? 1 : container.crashes + 1;
  if (container.crashes === 1) {
    wait(run, container, 'CrashLoopBackOff', 'restarting', cluster.now + 1000);
    container.reason = '';
    return;
  }
  const pause = backoffOf(container.crashes - 1);
  cluster.api.event(pod, 'Warning', 'BackOff', `Back-off restarting failed container ${container.spec.name} in pod ${pod.metadata.name}_${pod.metadata.namespace}(${pod.metadata.uid})`, 'kubelet');
  wait(run, container, 'CrashLoopBackOff', `back-off ${showSpan(pause)} restarting failed container=${container.spec.name} pod=${pod.metadata.name}_${pod.metadata.namespace}(${pod.metadata.uid})`, cluster.now + pause * 1000);
}

function watch(cluster: Cluster, machine: Machine, run: PodRun, container: ContainerRun): void {
  const { process } = container;
  if (!process) return;
  const { app, uptime } = process;
  if (container.script) {
    if (cluster.now >= container.wakeAt) {
      const step = container.script.next();
      if (step.done) return end(cluster, run, container, step.value, step.value === 0 ? 'Completed' : 'Error');
      container.wakeAt = cluster.now + step.value * 1000;
    }
  } else if (!container.attached) {
    if (uptime <= 5 || uptime % 10 === 0) {
      const last = app.exit?.(process);
      if (last && uptime >= last.after) {
        write(container, cluster.now, last.logs);
        return end(cluster, run, container, last.code, last.code === 0 ? 'Completed' : 'Error');
      }
    }
    const said = app.chatter?.(process);
    if (said) write(container, cluster.now, said);
    const limit = container.spec.resources?.limits?.memory;
    if (limit !== undefined && app.memory(process) > memMi(limit)) {
      cluster.oomKills++;
      machine.journal.push({ at: cluster.now, unit: 'kernel', text: `Memory cgroup out of memory: Killed process ${2000 + (cluster.seconds % 900)} (${container.spec.name}) total-vm:${Math.round(app.memory(process) * 1500)}kB` });
      return end(cluster, run, container, 137, 'OOMKilled');
    }
  }
  probeAll(cluster, run, container);
}

// --- Probes ------------------------------------------------------------------------------------------------------

function portNumber(container: ContainerRun, port: IntOrString): number {
  return typeof port === 'number' ? port : (container.spec.ports?.find((entry) => entry.name === port)?.containerPort ?? Number(port));
}

/** Null when the probe succeeds, otherwise what went wrong. */
function runProbe(cluster: Cluster, run: PodRun, container: ContainerRun, probe: Probe): string | null {
  const ip = run.pod.status.podIP ?? '';
  if (probe.exec) {
    const [name, ...args] = probe.exec.command;
    if (name === 'pg_isready' || name === 'redis-cli') {
      const up = container.process !== null && container.process.uptime >= container.process.app.boot;
      return up ? null : name === 'pg_isready' ? '/var/run/postgresql:5432 - no response' : 'Could not connect to Redis at 127.0.0.1:6379: Connection refused';
    }
    const line = (name === 'sh' || name === '/bin/sh') && args[0] === '-c' ? (args[1] ?? '') : probe.exec.command.join(' ');
    const result = cluster.execute(run, container, line);
    return result.code === 0 ? null : (result.err || result.out).trim();
  }
  const port = portNumber(container, probe.httpGet?.port ?? probe.tcpSocket?.port ?? 0);
  const connection = connectPod(cluster, { kind: 'node', name: run.node }, run, port);
  if (!connection.ok) return `${probe.httpGet ? `Get "http://${ip}:${port}${probe.httpGet.path ?? '/'}": ` : ''}dial tcp ${ip}:${port}: ${connection.error === 'refused' ? 'connect: connection refused' : 'i/o timeout'}`;
  if (!probe.httpGet) return null;
  const path = probe.httpGet.path ?? '/';
  // A program starved of CPU does not answer in time.
  const answer = overload(connection.peer) > 0.75 && (probe.timeoutSeconds ?? 1) < 3 ? null : connection.peer.app.http ? ask(cluster, connection.peer, { method: 'GET', host: ip, path }) : { status: 200, body: '' };
  if (!answer) return `Get "http://${ip}:${port}${path}": context deadline exceeded (Client.Timeout exceeded while awaiting headers)`;
  return answer.status >= 200 && answer.status < 400 ? null : `HTTP probe failed with statuscode: ${answer.status}`;
}

function probeAll(cluster: Cluster, run: PodRun, container: ContainerRun): void {
  const { spec } = container;
  const check = (name: 'startup' | 'readiness' | 'liveness', probe: Probe): 'good' | 'bad' | null => {
    const state = container.probes[name];
    if (state.next === 0) state.next = container.startedAt + Math.max(1, probe.initialDelaySeconds ?? 0) * 1000;
    if (cluster.now < state.next) return null;
    state.next = cluster.now + (probe.periodSeconds ?? 10) * 1000;
    const problem = runProbe(cluster, run, container, probe);
    if (problem === null) {
      state.good++;
      state.bad = 0;
      return state.good >= (probe.successThreshold ?? 1) ? 'good' : null;
    }
    state.bad++;
    state.good = 0;
    cluster.api.event(run.pod, 'Warning', 'Unhealthy', `${name[0].toUpperCase()}${name.slice(1)} probe failed: ${problem}`, 'kubelet');
    return state.bad >= (probe.failureThreshold ?? 3) ? 'bad' : null;
  };
  const kill = (why: string) => {
    cluster.api.event(run.pod, 'Normal', 'Killing', `Container ${spec.name} failed ${why} probe, will be restarted`, 'kubelet');
    end(cluster, run, container, container.process?.app.stop === null ? 137 : 143, 'Error');
  };
  if (!container.started && spec.startupProbe) {
    const verdict = check('startup', spec.startupProbe);
    if (verdict === 'bad') return kill('startup');
    if (verdict !== 'good') return;
    container.started = true;
    run.dirty = true;
  }
  if (spec.livenessProbe && check('liveness', spec.livenessProbe) === 'bad') return kill('liveness');
  const before = container.ready;
  if (!spec.readinessProbe) container.ready = true;
  else {
    const verdict = check('readiness', spec.readinessProbe);
    if (verdict !== null) container.ready = verdict === 'good';
  }
  if (before !== container.ready) run.dirty = true;
}

// --- The end of a pod -----------------------------------------------------------------------------------------------

function terminate(cluster: Cluster, run: PodRun): void {
  const { pod } = run;
  if (run.goneAt === null) {
    const grace = pod.spec.terminationGracePeriodSeconds ?? 30;
    let longest = 0;
    for (const container of everyContainer(run)) {
      if (container.phase !== 'running') continue;
      cluster.api.event(pod, 'Normal', 'Killing', `Stopping container ${container.spec.name}`, 'kubelet');
      longest = Math.max(longest, Math.min(grace, container.process?.app.stop ?? grace));
    }
    run.goneAt = cluster.now + longest * 1000;
    cluster.setCondition(pod, 'Ready', 'False', 'ContainersNotReady');
    cluster.api.touch(pod);
  }
  if (cluster.now < run.goneAt) return;
  cluster.runs.delete(pod.metadata.uid);
  if ((pod.metadata.finalizers ?? []).length === 0) cluster.api.remove(pod);
}

/** Throws a pod off its node because the node itself is in trouble. */
export function evict(cluster: Cluster, run: PodRun, message: string): void {
  const { pod } = run;
  cluster.api.event(pod, 'Warning', 'Evicted', message, 'kubelet');
  Object.assign(pod.status, { phase: 'Failed', reason: 'Evicted', message, containerStatuses: [], initContainerStatuses: undefined });
  cluster.setCondition(pod, 'Ready', 'False', 'PodFailed');
  cluster.runs.delete(pod.metadata.uid);
  cluster.api.touch(pod);
}

// --- Status -------------------------------------------------------------------------------------------------------------

function statusOf(container: ContainerRun): ContainerStatus {
  const { ended, spec } = container;
  const terminated = ended && { exitCode: ended.code, reason: ended.reason, startedAt: iso(ended.startedAt), finishedAt: iso(ended.finishedAt), containerID: `containerd://${digest(`${spec.name}${ended.startedAt}`)}` };
  const waiting = container.phase === 'waiting' && (container.reason !== '' || !ended);
  return {
    name: spec.name,
    image: spec.image,
    ready: container.kind === 'init' ? container.ended?.code === 0 : container.ready,
    started: container.phase === 'running' && container.started,
    restartCount: container.restarts,
    state: container.phase === 'running' ? { running: { startedAt: iso(container.startedAt) } } : waiting || !terminated ? { waiting: { reason: container.reason, ...(container.message ? { message: container.message } : {}) } } : { terminated },
    lastState: terminated && (container.phase === 'running' || waiting) ? { terminated } : {},
  };
}

export function publish(cluster: Cluster, run: PodRun): void {
  run.dirty = false;
  const { pod, main, init } = run;
  const { status } = pod;
  if (init.length > 0) status.initContainerStatuses = init.map(statusOf);
  status.containerStatuses = main.map(statusOf);
  const initialized = init.every((container) => container.phase === 'exited' && container.ended?.code === 0);
  const initFailed = init.some((container) => container.phase === 'exited' && container.ended?.code !== 0);
  const done = main.every((container) => container.phase === 'exited');
  const begun = main.every((container) => container.phase !== 'waiting' || container.ended !== null);
  status.phase = initFailed ? 'Failed' : done ? (main.every((container) => container.ended?.code === 0) ? 'Succeeded' : 'Failed') : initialized && begun ? 'Running' : 'Pending';
  cluster.setCondition(pod, 'Initialized', initialized ? 'True' : 'False', initialized ? undefined : 'ContainersNotInitialized');
  const lazy = main.filter((container) => !container.ready).map((container) => container.spec.name);
  const finished = status.phase === 'Succeeded';
  for (const type of ['ContainersReady', 'Ready']) cluster.setCondition(pod, type, lazy.length === 0 ? 'True' : 'False', lazy.length === 0 ? undefined : finished ? 'PodCompleted' : 'ContainersNotReady', lazy.length === 0 || finished ? undefined : `containers with unready status: [${lazy.join(' ')}]`);
  cluster.api.touch(pod);
}

// --- Static pods --------------------------------------------------------------------------------------------------------------

const MANIFESTS = '/etc/kubernetes/manifests';

/** The control plane itself: files on the node, not objects that somebody applied. */
function readStaticPods(cluster: Cluster, machine: Machine): void {
  if (machine.role !== 'control-plane' || !machine.host.fs.exists(MANIFESTS) || (machine.staticSeen !== null && cluster.seconds % 5 !== 0)) return;
  const files = machine.host.fs.list(MANIFESTS).flatMap(([name, node]) => (node.type === 'file' && /\.ya?ml$/.test(name) ? [{ name, content: node.content }] : []));
  const seen = files.map((file) => `${file.name}\n${file.content}`).join('\u0000');
  if (seen === machine.staticSeen) return;
  machine.staticSeen = seen;
  const wanted = new Map<string, { draft: Draft; id: string }>();
  for (const { name, content } of files) {
    try {
      const draft = parseYaml(content) as Draft;
      if (draft?.kind !== 'Pod' || !draft.metadata?.name) throw new Error('it is no Pod');
      wanted.set(`${draft.metadata.name}-${machine.name}`, { draft, id: digest(content).slice(0, 32) });
    } catch (error) {
      machine.journal.push({ at: cluster.now, unit: 'kubelet', text: `E "Could not process manifest file" err="${MANIFESTS}/${name}: couldn't parse as pod(${(error as Error).message.split('\n')[0]}), please check config file" path="${MANIFESTS}/${name}"` });
    }
  }
  const mirrors = cluster.podsOn(machine.name).filter((pod) => pod.metadata.annotations?.['kubernetes.io/config.mirror']);
  for (const pod of mirrors) {
    if (wanted.get(pod.metadata.name)?.id === pod.metadata.annotations?.['kubernetes.io/config.mirror']) wanted.delete(pod.metadata.name);
    else {
      cluster.runs.delete(pod.metadata.uid);
      cluster.api.remove(pod);
    }
  }
  for (const [name, { draft, id }] of wanted) {
    const { metadata, ...rest } = structuredClone(draft);
    try {
      cluster.api.create({ ...rest, kind: 'Pod', metadata: { ...metadata, name, namespace: metadata.namespace ?? 'kube-system', annotations: { ...metadata.annotations, 'kubernetes.io/config.mirror': id } }, spec: { ...(rest.spec as object), nodeName: machine.name, tolerations: [{ operator: 'Exists' }] } });
    } catch (error) {
      machine.journal.push({ at: cluster.now, unit: 'kubelet', text: `E "Failed creating a mirror pod" err="${(error as Error).message}" pod="kube-system/${name}"` });
    }
  }
}
