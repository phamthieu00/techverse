import type { Frame, Host, Result } from '@techverse/practice-room';
import { basename, pathOf, who } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import { ApiError } from '../cluster/api';
import { resourceName } from '../cluster/kinds';
import { connectPod, targetPort } from '../cluster/network';
import { end } from '../cluster/kubelet';
import { insideOf, type ContainerRun, type LogLine, type PodRun } from '../cluster/runtime';
import type { Container, KObject, Pod, Service } from '../cluster/types';
import { cpuM, iso, memMi, parseSelector } from '../cluster/units';
import { seconds } from '../text';
import { KubectlError, table, type Call, type Verb } from './call';
import { submit } from './create';
import { follow, show } from './jsonpath';
import { print } from './output';
import { listOf, lookUp, podsBehind, targets } from './select';

/** Looking into running pods, and working in them. */
function runOf(call: Call, pod: Pod): PodRun {
  const run = call.cluster.runs.get(pod.metadata.uid);
  if (!run) throw new ApiError('BadRequest', pod.spec.nodeName ? `pod ${pod.metadata.name} is not running on any node any more` : `pod ${pod.metadata.name} does not have a host assigned`);
  return run;
}

/** Everything that goes through the kubelet needs the kubelet. */
function reach(call: Call, run: PodRun, path: string): void {
  const machine = call.cluster.machine(run);
  if (machine && !machine.kubelet) throw new KubectlError(`Error from server: Get "https://${machine.ip}:10250/${path}/${run.pod.metadata.namespace}/${run.pod.metadata.name}": dial tcp ${machine.ip}:10250: connect: ${machine.power ? 'connection refused' : 'no route to host'}`, { plain: true });
}

/** The container a command means, and the remark kubectl makes when it had to choose. */
function pick(call: Call, run: PodRun): { container: ContainerRun; remark: string } {
  const name = call.flags.value('container');
  const all = [...run.main, ...run.init, ...run.debug];
  if (name !== undefined) {
    const container = all.find((entry) => entry.spec.name === name);
    if (!container) throw new ApiError('BadRequest', `container ${name} is not valid for pod ${run.pod.metadata.name}`);
    return { container, remark: '' };
  }
  const [container] = run.main;
  return { container, remark: all.length > 1 ? `Defaulted container "${container.spec.name}" out of: ${all.map((entry) => `${entry.spec.name}${entry.kind === 'init' ? ' (init)' : entry.kind === 'debug' ? ' (ephem)' : ''}`).join(', ')}\n` : '' };
}

// --- Logs ---------------------------------------------------------------------------------------

const logs: Verb = {
  usage: 'kubectl logs (POD | TYPE/NAME) [-c CONTAINER] [--previous] [-f] [--tail=20] [--since=10m]',
  examples: ['kubectl logs deploy/api --tail=20', 'kubectl logs api-7d9c6b5f4-x2x9k --previous', 'kubectl logs -l app=api --prefix --tail=5', 'kubectl logs -f deploy/worker'],
  value: 'container|c tail since since-time selector|l max-log-requests limit-bytes pod-running-timeout',
  bool: 'follow|f previous|p timestamps all-containers all-pods prefix ignore-errors',
  run(call) {
    const { flags, cluster } = call;
    call.authorize('get', 'pods/log', call.namespace);
    const selector = flags.value('selector');
    let pods: Pod[];
    let remark = '';
    if (selector !== undefined) {
      const test = parseSelector(selector);
      pods = call.api.list('Pod', call.namespace).filter((pod) => test?.(pod.metadata.labels));
      if (pods.length === 0) return { err: `No resources found in ${call.namespace} namespace.\n` };
    } else {
      if (!call.args[0]) throw new KubectlError(`expected 'logs [-f] [-p] (POD | TYPE/NAME) [-c CONTAINER]'.\nPOD or TYPE/NAME is a required argument for the logs command\nSee 'kubectl logs -h' for help and examples`);
      const found = podsBehind(call, call.args[0]);
      pods = flags.has('all-pods') ? found : found.slice(0, 1);
      if (found.length > 1 && !flags.has('all-pods')) remark = `Found ${found.length} pods, using pod/${found[0].metadata.name}\n`;
    }
    const since = flags.value('since') ? cluster.now - seconds(flags.value('since') ?? '') * 1000 : 0;
    const tail = Number(flags.value('tail') ?? (selector !== undefined ? 10 : -1));
    const streams = pods.flatMap((pod) => {
      const run = runOf(call, pod);
      reach(call, run, 'containerLogs');
      const chosen = flags.has('all-containers') ? [...run.init, ...run.main] : [pick(call, run)].map((entry) => ((remark += selector === undefined ? entry.remark : ''), entry.container));
      return chosen.map((container) => {
        call.lab.world.facts.add(`logs:${pod.metadata.namespace}/${pod.metadata.name}`);
        if (container.phase === 'waiting' && !container.ended && !flags.has('previous')) throw new ApiError('BadRequest', `container "${container.spec.name}" in pod "${pod.metadata.name}" is waiting to start: ${/ImagePull|ErrImage/.test(container.reason) ? "trying and failing to pull image" : container.reason === 'CreateContainerConfigError' ? container.message : container.reason}`);
        const lines = cluster.logsOf(container, flags.has('previous'));
        if (!lines) throw new ApiError('BadRequest', `previous terminated container "${container.spec.name}" in pod "${pod.metadata.name}" not found`);
        return { pod, container, lines };
      });
    });
    const prefix = flags.has('prefix');
    const format = (pod: Pod, container: ContainerRun, line: LogLine) => `${prefix ? `[pod/${pod.metadata.name}/${container.spec.name}] ` : ''}${flags.has('timestamps') ? `${iso(line.at).replace('Z', '.000000000Z')} ` : ''}${line.text}\n`;
    let out = streams.map(({ pod, container, lines }) => {
      const recent = lines.filter((line) => line.at >= since);
      return (tail >= 0 ? recent.slice(Math.max(0, recent.length - tail)) : recent).map((line) => format(pod, container, line)).join('');
    }).join('');
    if (!flags.has('follow')) return { out, err: remark };
    let from = cluster.now;
    call.pass(40, () => false, () => {
      for (const { pod, container } of streams) out += container.log.filter((line) => line.at > from).map((line) => format(pod, container, line)).join('');
      from = cluster.now;
    });
    return { out, err: remark, note: L('The lab followed the log for 40 seconds. On a real terminal it would go on until Ctrl+C.', 'Bài lab đã theo dõi log 40 giây. Trên terminal thật, lệnh này chạy tới khi bạn nhấn Ctrl+C.') };
  },
};

// --- Working inside ------------------------------------------------------------------------------------

const SHELLS = new Set(['sh', 'bash', 'ash', '/bin/sh', '/bin/bash', '/bin/ash']);

/** Opens a shell in a container, as a new layer of the terminal. */
function enter(call: Call, run: PodRun, container: ContainerRun, onLeave?: () => string): Result {
  const host = insideOf(call.cluster, run, container);
  const user = container.image?.user ?? 'root';
  const frame: Frame = { host, user, cwd: container.image?.workdir ?? '/', via: 'su', ...(onLeave ? { onLeave } : {}) };
  return { effect: { type: 'push', frame } };
}

/** When the shell a container was started for ends, so does the container. */
const finish = (call: Call, run: PodRun, container: ContainerRun): void => {
  if (container.phase === 'running') end(call.cluster, run, container, 0, 'Completed');
};

/** Runs one program in a container and gives back what it printed. */
function execute(call: Call, run: PodRun, container: ContainerRun, argv: string[], stdin: string | null, tty: boolean): Result {
  const host: Host = insideOf(call.cluster, run, container);
  const user = container.image?.user ?? 'root';
  const { session, world, depth } = call.ctx;
  const ctx = { session, world, host, user, cwd: container.image?.workdir ?? '/', stdin, tty, depth: depth + 1 };
  const result = SHELLS.has(argv[0]) && /^-\w*c$/.test(argv[1] ?? '') ? session.runScript(ctx, argv[2] ?? '') : session.exec(ctx, argv);
  return result;
}

const exec: Verb = {
  usage: 'kubectl exec [-it] (POD | TYPE/NAME) [-c CONTAINER] -- COMMAND [args...]',
  examples: ['kubectl exec deploy/api -- env', 'kubectl exec -it api-7d9c6b5f4-x2x9k -- sh', "kubectl exec -it postgres-0 -- psql -U shop"],
  value: 'container|c filename|f pod-running-timeout',
  bool: 'stdin|i tty|t quiet|q',
  run(call) {
    const { flags } = call;
    const [name, ...loose] = call.args;
    if (!name) throw new KubectlError('pod, type/name or --filename must be specified');
    if (!flags.separated && loose.length > 0) throw new KubectlError(`exec [POD] [COMMAND] is not supported anymore. Use exec [POD] -- [COMMAND] instead\nSee 'kubectl exec -h' for help and examples`);
    const argv = flags.after;
    if (argv.length === 0) throw new KubectlError('you must specify at least one command for the container');
    const [pod] = podsBehind(call, name);
    call.authorize('create', 'pods/exec', call.namespace);
    const run = runOf(call, pod);
    reach(call, run, 'exec');
    const { container, remark } = pick(call, run);
    if (pod.status.phase === 'Succeeded' || pod.status.phase === 'Failed') throw new KubectlError(`cannot exec into a container in a completed pod; current phase is ${pod.status.phase}`);
    if (container.phase !== 'running') throw new KubectlError(`Internal error occurred: unable to upgrade connection: container not found ("${container.spec.name}")`);
    call.lab.world.facts.add(`exec:${pod.metadata.namespace}/${pod.metadata.name}`);
    const program = argv[0].split('/').pop() ?? '';
    if (!container.image?.tools.includes(program)) throw new KubectlError(`Internal error occurred: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec: OCI runtime exec failed: exec failed: unable to start container process: exec: "${argv[0]}": ${argv[0].includes('/') ? `stat ${argv[0]}: no such file or directory` : 'executable file not found in $PATH'}: unknown`);
    if (SHELLS.has(argv[0]) && argv.length === 1) {
      if (!flags.has('stdin') || !flags.has('tty')) return call.ctx.stdin === null ? {} : execute(call, run, container, ['sh', '-c', call.ctx.stdin], null, false);
      return { ...enter(call, run, container), err: remark };
    }
    const result = execute(call, run, container, argv, flags.has('stdin') ? call.ctx.stdin : null, flags.has('tty') && call.ctx.tty);
    const code = result.code ?? 0;
    return { ...result, err: `${remark}${result.err ?? ''}${code !== 0 ? `command terminated with exit code ${code}\n` : ''}`, code };
  },
};

/** Starts a pod by hand: a shell for a look around, a one-off command, or a plain server. */
const run: Verb = {
  usage: 'kubectl run NAME --image=IMAGE [--rm] [-it] [--restart=Never] [-- COMMAND …]',
  examples: ['kubectl run tmp --rm -it --image=busybox:1.37 --restart=Never -- sh', 'kubectl run probe --rm -it --image=curlimages/curl:8.17.0 --restart=Never -- curl -s http://api/readyz', 'kubectl run web --image=nginx:1.29-alpine --port=80'],
  value: 'image port env labels|l restart overrides image-pull-policy output|o requests limits pod-running-timeout grace-period',
  bool: 'rm stdin|i tty|t dry-run command expose attach quiet|q privileged',
  run(call) {
    const { flags, cluster } = call;
    const [name] = call.args;
    if (!name) throw new KubectlError(`NAME is required for run\nSee 'kubectl run -h' for help and examples`);
    const image = flags.value('image');
    if (!image) throw new KubectlError('required flag(s) "image" not set');
    const [interactive, tty] = [flags.has('stdin'), flags.has('tty')];
    const restart = flags.value('restart') ?? 'Always';
    if (flags.has('rm') && !interactive && !flags.has('attach')) throw new KubectlError('--rm should only be used for attached containers');
    const container: Container & Record<string, unknown> = {
      name,
      image,
      ...(flags.after.length > 0 ? { [flags.has('command') ? 'command' : 'args']: flags.after } : {}),
      ...(flags.value('port') ? { ports: [{ containerPort: Number(flags.value('port')) }] } : {}),
      ...(flags.list('env').length > 0 ? { env: flags.list('env').map((entry) => ({ name: entry.slice(0, entry.indexOf('=')), value: entry.slice(entry.indexOf('=') + 1) })) } : {}),
      ...(flags.value('image-pull-policy') ? { imagePullPolicy: flags.value('image-pull-policy') } : {}),
      ...(interactive ? { stdin: true } : {}),
      ...(tty ? { tty: true } : {}),
    };
    const labels = flags.value('labels') ? Object.fromEntries((flags.value('labels') ?? '').split(',').map((entry) => entry.split('='))) as Record<string, string> : { run: name };
    const created = submit(call, { kind: 'Pod', metadata: { name, labels }, spec: { containers: [container], restartPolicy: restart } });
    if (call.dryRun !== 'none' || (!interactive && !flags.has('attach'))) return created;

    const pod = call.api.get('Pod', name, call.namespace);
    if (!pod) return created;
    const drop = () => {
      const live = call.api.get('Pod', name, call.namespace);
      if (!flags.has('rm') || !live) return '';
      call.api.delete(live);
      return `pod "${name}" deleted from ${call.namespace} namespace\n`;
    };
    const started = () => cluster.runs.get(pod.metadata.uid)?.main[0];
    call.pass(60, () => started()?.phase === 'running' || started()?.ended != null || /ErrImage|BackOff|Error/.test(started()?.reason ?? ''));
    const main = started();
    const podRun = cluster.runs.get(pod.metadata.uid);
    if (!main || !podRun || (main.phase !== 'running' && !main.ended)) {
      const { reason = 'Pending' } = main ?? {};
      return { err: `error: timed out waiting for the condition: pod ${call.namespace}/${name} is waiting (${reason === 'ContainerCreating' ? 'Pending' : reason})\n${drop()}`, code: 1 };
    }
    const wantsShell = flags.after.length === 0 || (SHELLS.has(flags.after[0]) && flags.after.length === 1);
    if (wantsShell && main.attached && call.ctx.tty) {
      return { ...enter(call, podRun, main, () => { finish(call, podRun, main); return drop(); }), out: 'If you don\'t see a command prompt, try pressing enter.\n' };
    }
    call.pass(120, () => main.ended !== null && main.phase !== 'running');
    const lines = main.log.length > 0 || !main.previous ? main.log : main.previous;
    return { out: `${lines.map((line) => `${line.text}\n`).join('')}${drop()}`, code: main.ended?.code ?? 0 };
  },
};

const attach: Verb = {
  usage: 'kubectl attach (POD | TYPE/NAME) -it',
  examples: ['kubectl attach tmp -it'],
  value: 'container|c',
  bool: 'stdin|i tty|t',
  run(call) {
    const [pod] = podsBehind(call, call.args[0] ?? '');
    const podRun = runOf(call, pod);
    const { container } = pick(call, podRun);
    return container.attached && call.flags.has('stdin') ? enter(call, podRun, container, () => { finish(call, podRun, container); return ''; }) : { out: container.log.slice(-5).map((line) => `${line.text}\n`).join('') };
  },
};

const debug: Verb = {
  usage: 'kubectl debug (POD | node/NAME) -it --image=IMAGE [--target=CONTAINER]',
  examples: ['kubectl debug -it payments-6b8f5c7d9-k4v2p --image=busybox:1.37 --target=payments', 'kubectl debug node/worker-3 -it --image=busybox:1.37'],
  value: 'image target container|c copy-to profile set-image env',
  bool: 'stdin|i tty|t attach share-processes quiet|q same-node replace',
  run(call) {
    const { flags, cluster, api } = call;
    const image = flags.value('image');
    const [name] = call.args;
    if (!name) throw new KubectlError('one or more resources must be specified as <resource> <name> or <resource>/<name>');
    if (!image) throw new KubectlError('you must specify --image when not using --copy-to with an image to change');
    const debugName = flags.value('container') ?? `debugger-${iso(cluster.now).slice(14, 19).replace(':', '')}`;
    if (/^(node|nodes|no)\//.test(name)) {
      const node = name.split('/')[1];
      if (!api.get('Node', node)) throw new ApiError('NotFound', `nodes "${node}" not found`);
      const podName = `node-debugger-${node}-${debugName.slice(-4)}`;
      api.create({ kind: 'Pod', metadata: { name: podName, namespace: call.namespace }, spec: { nodeName: node, hostNetwork: true, restartPolicy: 'Never', tolerations: [{ operator: 'Exists' }], volumes: [{ name: 'host-root', hostPath: { path: '/' } }], containers: [{ name: 'debugger', image, stdin: true, tty: true, volumeMounts: [{ name: 'host-root', mountPath: '/host' }], resources: { requests: { cpu: '10m', memory: '16Mi' }, limits: { cpu: '100m', memory: '64Mi' } } }] } });
      const pod = api.get('Pod', podName, call.namespace);
      const live = () => cluster.runs.get(pod?.metadata.uid ?? '');
      call.pass(40, () => live()?.main[0].phase === 'running');
      const podRun = live();
      if (!podRun || podRun.main[0].phase !== 'running') return { out: `Creating debugging pod ${podName} with container debugger on node ${node}.\n`, err: 'error: timed out waiting for the condition\n', code: 1 };
      return { ...enter(call, podRun, podRun.main[0], () => { finish(call, podRun, podRun.main[0]); return ''; }), out: `Creating debugging pod ${podName} with container debugger on node ${node}.\nThe file system of the node is under /host.\n` };
    }
    const [pod] = podsBehind(call, name.replace(/^pods?\//, ''));
    const podRun = runOf(call, pod);
    reach(call, podRun, 'exec');
    pod.spec.ephemeralContainers = [...(pod.spec.ephemeralContainers ?? []), { name: debugName, image, stdin: true, tty: true, ...(flags.after.length > 0 ? { args: flags.after } : {}), ...(flags.value('target') ? { targetContainerName: flags.value('target') } : {}) }];
    api.touch(pod);
    const container = () => podRun.debug.find((entry) => entry.spec.name === debugName);
    call.pass(40, () => container()?.phase === 'running' || container()?.ended != null || /ErrImage|BackOff/.test(container()?.reason ?? ''));
    const found = container();
    const head = `Targeting container "${flags.value('target') ?? podRun.main[0].spec.name}". If you don't see processes from this container it may be because the container runtime doesn't support this feature.\nDefaulting debug container name to ${debugName}.\n`;
    if (!found || (found.phase !== 'running' && !found.ended)) return { out: head, err: `error: timed out waiting for the container ${debugName} to start: ${found?.reason ?? 'unknown'}\n`, code: 1 };
    call.lab.world.facts.add(`debug:${pod.metadata.namespace}/${pod.metadata.name}`);
    if (flags.after.length === 0 || SHELLS.has(flags.after[0])) return { ...enter(call, podRun, found, () => { finish(call, podRun, found); return ''; }), out: head };
    call.pass(60, () => found.phase !== 'running');
    return { out: `${head}${found.log.map((line) => `${line.text}\n`).join('')}` };
  },
};

const cp: Verb = {
  usage: 'kubectl cp SOURCE DESTINATION (one of them as POD:/path)',
  examples: ['kubectl cp shop/postgres-0:/backup/shop.sql ./shop.sql', 'kubectl cp ./seed.sql postgres-0:/tmp/seed.sql'],
  value: 'container|c retries',
  bool: 'no-preserve',
  run(call) {
    const { ctx } = call;
    const [from, to] = call.args;
    if (!from || !to) throw new KubectlError('source and destination are required');
    const split = (text: string) => {
      const match = /^(?:([\w-]+)\/)?([\w.-]+):(.+)$/.exec(text);
      return match ? { namespace: match[1] ?? call.namespace, pod: match[2], path: match[3] } : null;
    };
    const [source, target] = [split(from), split(to)];
    if (Boolean(source) === Boolean(target)) throw new KubectlError('one of src or dest must be a remote file specification');
    const remote = (source ?? target) as NonNullable<typeof source>;
    const pod = call.api.get('Pod', remote.pod, remote.namespace);
    if (!pod) throw new ApiError('NotFound', `pods "${remote.pod}" not found`);
    const podRun = runOf(call, pod);
    const { container } = pick(call, podRun);
    if (container.phase !== 'running') throw new KubectlError(`Internal error occurred: unable to upgrade connection: container not found ("${container.spec.name}")`);
    if (!container.image?.tools.includes('sh')) throw new KubectlError('Internal error occurred: error executing command in container: exec: "tar": executable file not found in $PATH: unknown');
    const inside = insideOf(call.cluster, podRun, container);
    const far = remote.path.startsWith('/') ? remote.path : `${container.image.workdir}/${remote.path}`.replace('//', '/');
    if (source) {
      if (!inside.fs.exists(far)) throw new KubectlError(`${remote.path}: no such file or directory`);
      let here = pathOf(ctx, to);
      if (ctx.host.fs.exists(here) && ctx.host.fs.stat(here).type === 'dir') here = `${here}/${basename(far)}`;
      ctx.host.fs.write(here, inside.fs.read(far), who(ctx), ctx.world.now);
    } else {
      const text = ctx.host.fs.read(pathOf(ctx, from), who(ctx));
      const path = inside.fs.exists(far) && inside.fs.stat(far).type === 'dir' ? `${far}/${basename(from)}` : far;
      inside.fs.write(path, text, { name: 'root', uid: 0, groups: ['root'] }, ctx.world.now);
    }
    return {};
  },
};

const portForward: Verb = {
  usage: 'kubectl port-forward (POD | TYPE/NAME) [LOCAL_PORT:]REMOTE_PORT',
  examples: ['kubectl port-forward svc/api 8080:80', 'kubectl port-forward -n monitoring svc/grafana 3000:80'],
  value: 'address pod-running-timeout',
  run(call) {
    const [name, ...ports] = call.args;
    if (!name || ports.length === 0) throw new KubectlError('TYPE/NAME and list of ports are required for port-forward');
    const pods = podsBehind(call, name);
    const pod = pods.find((entry) => call.cluster.isReady(entry)) ?? pods[0];
    if (pod.status.phase !== 'Running') throw new KubectlError(`unable to forward port because pod is not running. Current status=${pod.status.phase}`);
    const podRun = runOf(call, pod);
    reach(call, podRun, 'portForward');
    const service = /^(svc|service|services)\//.test(name) ? (call.api.get('Service', name.split('/')[1], call.namespace) as Service) : null;
    let out = '';
    for (const text of ports) {
      const [local, remote = local] = text.split(':');
      let port = Number(remote);
      if (service) {
        const entry = service.spec.ports?.find((candidate) => String(candidate.port) === remote || candidate.name === remote);
        if (!entry) throw new KubectlError(`Service ${service.metadata.name} does not have a service port ${remote}`);
        port = targetPort(pod, entry) ?? port;
      } else if (Number.isNaN(port)) port = pod.spec.containers.flatMap((container) => container.ports ?? []).find((entry) => entry.name === remote)?.containerPort ?? NaN;
      if (Number.isNaN(port)) throw new KubectlError(`Pod '${pod.metadata.name}' does not have a named port '${remote}'`);
      call.lab.forwards.set(Number(local), { uid: pod.metadata.uid, port });
      out += `Forwarding from 127.0.0.1:${local} -> ${port}\nForwarding from [::1]:${local} -> ${port}\n`;
    }
    const broken = !connectPod(call.cluster, { kind: 'node', name: podRun.node }, podRun, [...call.lab.forwards.values()].at(-1)?.port ?? 0).ok;
    return { out, note: broken ? L('Nothing answers on that port of the pod.', 'Không có gì trả lời ở cổng đó của pod.') : L(`Real kubectl keeps the terminal busy. Here it goes on in the background: try curl localhost:${ports[0].split(':')[0]}`, `kubectl thật sẽ giữ luôn terminal. Ở đây nó chạy ngầm: hãy thử curl localhost:${ports[0].split(':')[0]}`) };
  },
};

// --- Numbers, events and waiting ----------------------------------------------------------------------------

const top: Verb = {
  usage: 'kubectl top (pods|nodes) [NAME] [--containers] [--sort-by=cpu|memory]',
  examples: ['kubectl top nodes', 'kubectl top pods --sort-by=memory', 'kubectl top pods -A'],
  value: 'selector|l sort-by field-selector',
  bool: 'all-namespaces|A containers no-headers sum show-capacity',
  run(call) {
    const { cluster, flags } = call;
    const [type, name] = call.args;
    if (!type) throw new KubectlError('specify what to look at: kubectl top pods or kubectl top nodes');
    const { kind } = call.kind(type);
    if (kind !== 'Pod' && kind !== 'Node') throw new KubectlError(`unknown command "${type}" for "kubectl top"`);
    if (!cluster.metricsUp()) throw new KubectlError('Metrics API not available');
    const sort = flags.value('sort-by');
    if (sort !== undefined && sort !== 'cpu' && sort !== 'memory') throw new KubectlError('--sort-by accepts only cpu or memory');
    const head = (cells: string[]) => (flags.has('no-headers') ? [] : [cells]);
    const target = { kind: call.kind(type), names: name ? [name] : [] };
    const { objects, errors } = lookUp(call, target);
    if (errors[0]) throw errors[0];
    if (kind === 'Node') {
      const rows = objects.map((node) => ({ name: node.metadata.name, ...cluster.nodeUsage(node.metadata.name), all: cluster.allocatable(node.metadata.name), ready: cluster.machines.get(node.metadata.name)?.kubelet }));
      if (sort) rows.sort((a, b) => b[sort] - a[sort]);
      return { out: table([...head(['NAME', 'CPU(cores)', 'CPU(%)', 'MEMORY(bytes)', 'MEMORY(%)']), ...rows.map((row) => (row.ready ? [row.name, `${row.cpu}m`, `${Math.round((row.cpu / row.all.cpu) * 100)}%`, `${row.memory}Mi`, `${Math.round((row.memory / row.all.memory) * 100)}%`] : [row.name, '<unknown>', '<unknown>', '<unknown>', '<unknown>']))]) };
    }
    // The metrics server looks every fifteen seconds: a container that has just started has no figures yet.
    const pods = (objects as Pod[]).filter((pod) => pod.status.phase === 'Running' && cluster.measured(pod));
    const rows = pods.flatMap((pod) => (flags.has('containers') ? cluster.usageByContainer(pod).map((entry) => ({ pod, container: entry.name, cpu: entry.cpu, memory: entry.memory })) : [{ pod, container: '', ...cluster.usage(pod) }]));
    if (sort) rows.sort((a, b) => b[sort] - a[sort]);
    if (rows.length === 0) return { err: `No resources found${call.everywhere ? '' : ` in ${call.namespace} namespace`}\n` };
    return { out: table([...head([...(call.everywhere ? ['NAMESPACE'] : []), ...(flags.has('containers') ? ['POD', 'NAME'] : ['NAME']), 'CPU(cores)', 'MEMORY(bytes)']), ...rows.map((row) => [...(call.everywhere ? [row.pod.metadata.namespace ?? ''] : []), row.pod.metadata.name, ...(flags.has('containers') ? [row.container] : []), `${row.cpu}m`, `${row.memory}Mi`])]) };
  },
};

const events: Verb = {
  usage: 'kubectl events [--for=TYPE/NAME] [--types=Warning] [-A]',
  examples: ['kubectl events --for=deploy/api', 'kubectl events --types=Warning -A'],
  value: 'for types output|o chunk-size',
  bool: 'all-namespaces|A watch|w no-headers',
  run(call) {
    const { flags } = call;
    const [type, name] = (flags.value('for') ?? '').split('/');
    const only = flags.value('types')?.split(',');
    const list = (listOf(call.cluster, 'Event', call.everywhere ? undefined : call.namespace) as unknown as (KObject & { type: string; lastTimestamp: string; involvedObject: { kind: string; name: string } })[])
      .filter((event) => (!name || (event.involvedObject.kind === call.kind(type).kind && event.involvedObject.name === name)) && (!only || only.includes(event.type)))
      .sort((a, b) => (a.lastTimestamp < b.lastTimestamp ? -1 : 1));
    if (list.length === 0) return { err: `No events found in ${call.namespace} namespace.\n` };
    return { out: print(call, [{ kind: call.kind('events'), objects: list }], false) };
  },
};

const wait: Verb = {
  usage: "kubectl wait (TYPE/NAME | TYPE -l key=value) --for=condition=Ready|delete|jsonpath='{…}'=value [--timeout=60s]",
  examples: ['kubectl wait --for=condition=Available deploy/api --timeout=120s', 'kubectl wait --for=delete pod/tmp', 'kubectl wait --for=condition=Complete job/backup-now'],
  value: 'for timeout selector|l field-selector output|o',
  bool: 'all all-namespaces|A',
  run(call) {
    const { flags, api } = call;
    const goal = flags.value('for');
    if (goal === undefined) throw new KubectlError('must specify --for=');
    const limit = seconds(flags.value('timeout') ?? '30s');
    const found = targets(call, call.args).map((target) => lookUp(call, target));
    const objects = found.flatMap((entry) => entry.objects);
    if (goal === 'delete' && objects.length === 0) return {};
    const error = found.flatMap((entry) => entry.errors)[0];
    if (error) throw error;
    if (objects.length === 0) throw new KubectlError('no matching resources found');
    const condition = /^condition=([\w-]+)(?:=(\w+))?$/i.exec(goal);
    const path = /^jsonpath=\{(.+)\}(?:=(.*))?$/.exec(goal);
    if (goal !== 'delete' && !condition && !path) throw new KubectlError(`unrecognized condition: "${goal}"`);
    const current = (object: KObject) => api.get(object.kind, object.metadata.name, object.metadata.namespace);
    const met = (object: KObject): boolean => {
      const live = current(object);
      if (goal === 'delete') return live?.metadata.uid !== object.metadata.uid;
      if (!live) return false;
      if (path) {
        const value = show(follow(live, path[1])[0]);
        return path[2] === undefined ? value !== '' : value === path[2].replace(/^["']|["']$/g, '');
      }
      const conditions = (live as unknown as { status?: { conditions?: { type: string; status: string }[] } }).status?.conditions ?? [];
      return conditions.some((entry) => entry.type.toLowerCase() === condition?.[1].toLowerCase() && entry.status.toLowerCase() === (condition[2] ?? 'true').toLowerCase());
    };
    call.pass(limit, () => objects.every(met));
    const [good, bad] = [objects.filter(met), objects.filter((object) => !met(object))];
    return { out: good.map((object) => `${resourceName(object.kind)}/${object.metadata.name} ${goal === 'delete' ? 'deleted' : 'condition met'}\n`).join(''), err: bad.map((object) => `error: timed out waiting for the condition on ${call.kind(object.kind).plural}/${object.metadata.name}\n`).join(''), code: bad.length > 0 ? 1 : 0 };
  },
};

export const OPERATE_VERBS: Record<string, Verb> = { logs, exec, run, attach, debug, cp, 'port-forward': portForward, top, events, wait };
export const capacityOf = (container: Container): { cpu: number; memory: number } => ({ cpu: cpuM(container.resources?.limits?.cpu), memory: memMi(container.resources?.limits?.memory) });
