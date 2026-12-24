import type { Command, Ctx, Result } from '@techverse/practice-room';
import { clock, failure, flags, joined, pathOf, resolvePath, sizeOf, type FsNode } from '@techverse/practice-room';
import { parse as parseYaml } from 'yaml';
import { VERSION, type Machine } from '../cluster/cluster';
import type { ContainerRun, PodRun } from '../cluster/runtime';
import { age, digest, hash, memMi } from '../cluster/units';
import { commandLine } from '../docker/engine';
import type { OpsLab } from '../lab';
import { table } from '../kubectl/call';

/** Work on a node itself: services, journals, disks, containers without the API, etcd and kubeadm. */
const GIB = 1_073_741_824;
const MIB = 1_048_576;
const OFFSET = 7 * 3_600_000;

const machineOf = (lab: OpsLab, ctx: Ctx): Machine | undefined => (ctx.host.id.startsWith('node/') ? lab.cluster.machines.get(ctx.host.name) : undefined);
const isRoot = (ctx: Ctx): boolean => ctx.user === 'root';
/** `1.5G`, the way `-h` prints sizes. */
export function human(bytes: number): string {
  for (const [unit, size] of [['T', GIB * 1024], ['G', GIB], ['M', MIB], ['K', 1024]] as const) if (bytes >= size) return `${bytes / size >= 10 ? Math.round(bytes / size) : (Math.ceil((bytes / size) * 10) / 10).toFixed(1)}${unit}`;
  return String(Math.round(bytes));
}

// --- systemd -----------------------------------------------------------------------------------------------

const CGROUPS = ['systemd', 'cgroupfs'];
const KUBELET_CONFIG = '/var/lib/kubelet/config.yaml';

/** Why the kubelet would not start, or null. */
export function kubeletError(machine: Machine): string | null {
  const { fs } = machine.host;
  const failed = (reason: string) => `E "command failed" err="failed to load kubelet config file, path: ${KUBELET_CONFIG}, error: ${reason}"`;
  if (!fs.exists(KUBELET_CONFIG)) return failed(`open ${KUBELET_CONFIG}: no such file or directory`);
  let config: Record<string, unknown>;
  try {
    config = parseYaml(fs.read(KUBELET_CONFIG)) as Record<string, unknown>;
  } catch (error) {
    return failed(`yaml: ${(error as Error).message.split('\n')[0]}`);
  }
  if (config?.kind !== 'KubeletConfiguration') return failed(`no kind "${String(config?.kind ?? '')}" is registered for version "kubelet.config.k8s.io/v1beta1"`);
  if (config.cgroupDriver !== undefined && !CGROUPS.includes(String(config.cgroupDriver))) return `E "command failed" err="failed to run Kubelet: invalid configuration: cgroup driver \\"${String(config.cgroupDriver)}\\" is not supported, use systemd or cgroupfs"`;
  if (config.clusterDNS !== undefined && !Array.isArray(config.clusterDNS)) return failed('json: cannot unmarshal string into Go struct field KubeletConfiguration.clusterDNS of type []string');
  return fs.exists('/etc/kubernetes/kubelet.conf') ? null : 'E "command failed" err="failed to run Kubelet: unable to load bootstrap kubeconfig: stat /etc/kubernetes/bootstrap-kubelet.conf: no such file or directory"';
}

const systemctl =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const options = flags(args, ['t', 'type', 'n']);
    const [action = 'list-units', ...names] = options.rest;
    const services = [...ctx.host.services.values()];
    const shown = (service: (typeof services)[number]) => (service.running ? 'active   running' : 'failed   failed ');
    if (action === 'list-units') return { out: joined([`  ${'UNIT'.padEnd(24)} LOAD   ACTIVE   SUB     DESCRIPTION`, ...services.filter((service) => !options.has('failed') || !service.running).map((service) => `${service.running ? ' ' : '●'} ${`${service.unit}.service`.padEnd(24)} loaded ${shown(service)} ${service.description}`)]) };
    if (action === 'daemon-reload') return isRoot(ctx) ? {} : failure('Failed to reload daemon: Access denied');
    if (names.length === 0) return failure('Too few arguments.');
    const machine = machineOf(lab, ctx);
    let out = '';
    for (const name of names) {
      const unit = name.replace(/\.service$/, '');
      const service = services.find((entry) => entry.unit === unit);
      if (!service) return failure(action === 'status' ? `Unit ${unit}.service could not be found.` : `Failed to ${action} ${unit}.service: Unit ${unit}.service not found.`, action === 'status' ? 4 : 5);
      if (action === 'is-active' || action === 'is-enabled') {
        const yes = action === 'is-active' ? service.running : service.enabled;
        return { out: `${action === 'is-active' ? (yes ? 'active' : 'inactive') : yes ? 'enabled' : 'disabled'}\n`, code: yes ? 0 : 3 };
      }
      if (action === 'status') {
        const recent = machine ? journal(lab, machine, unit).slice(-6) : [];
        const crash = !service.running && machine && unit === 'kubelet' ? kubeletError(machine) : null;
        out += `${service.running ? '●' : crash ? '×' : '○'} ${service.unit}.service - ${service.description}\n     Loaded: loaded (/usr/lib/systemd/system/${service.unit}.service; ${service.enabled ? 'enabled' : 'disabled'}; preset: enabled)\n     Active: ${service.running ? `active (running) since ${clock.date(service.since)}; ${age(lab.world.now - service.since)} ago` : crash ? 'activating (auto-restart) (Result: exit-code)' : `inactive (dead) since ${clock.date(service.since)}; ${age(lab.world.now - service.since)} ago`}\n${service.running ? `   Main PID: ${service.pid} (${service.unit})\n` : ''}\n${joined(recent)}`;
        continue;
      }
      if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable', 'reload-or-restart'].includes(action)) return failure(`Unknown command verb '${action}'.`);
      if (!isRoot(ctx)) return failure(`Failed to ${action} ${service.unit}.service: Interactive authentication required.`);
      if (machine) lab.world.facts.add(`systemctl:${action}:${machine.name}:${unit}`);
      const log = (text: string, from = 'systemd[1]') => machine?.journal.push({ at: lab.world.now, unit: service.unit, text: `\u0000${from}: ${text}` });
      if (action === 'enable') service.enabled = true;
      if (action === 'disable') service.enabled = false;
      const stop = action === 'stop' || action.includes('restart') || (action === 'disable' && options.has('now'));
      const start = action === 'start' || action.includes('restart') || (action === 'enable' && options.has('now'));
      if (stop && service.running) {
        service.running = false;
        service.since = lab.world.now;
        log(`Stopped ${service.unit}.service - ${service.description}.`);
      }
      if (start && !service.running) {
        const problem = machine && service.unit === 'kubelet' ? kubeletError(machine) : null;
        service.since = lab.world.now;
        if (problem) {
          machine?.journal.push({ at: lab.world.now, unit: service.unit, text: problem });
          log(`${service.unit}.service: Main process exited, code=exited, status=1/FAILURE`);
          log(`${service.unit}.service: Failed with result 'exit-code'.`);
          // systemd starts the kubelet in the background, so the command itself looks fine.
          continue;
        }
        service.running = true;
        service.pid = ctx.host.nextPid += 7;
        log(`Started ${service.unit}.service - ${service.description}.`);
      }
    }
    return { out };
  };

/** The journal of a unit, with what the kubelet has to say about its pods. */
function journal(lab: OpsLab, machine: Machine, unit: string | undefined): string[] {
  const own = machine.journal.filter((entry) => unit === undefined || entry.unit === unit).map((entry) => ({ at: entry.at, unit: entry.unit, text: entry.text }));
  const pods = new Set(lab.cluster.podsOn(machine.name).map((pod) => pod.metadata.uid));
  const { events } = lab.cluster.api;
  const told = unit === undefined || unit === 'kubelet' ? events.filter((event) => event.source === 'kubelet' && event.type === 'Warning' && pods.has(event.object.uid)).map((event) => ({ at: event.last, unit: 'kubelet', text: `E "Error syncing pod, skipping" err="${event.message.replaceAll('"', '\\"').split('\n')[0]}" pod="${event.object.namespace}/${event.object.name}"` })) : [];
  const pid = machine.host.services.get(unit ?? 'kubelet')?.pid ?? 812;
  return [...own, ...told]
    .sort((a, b) => a.at - b.at)
    .map(({ at, unit: from, text }) => `${clock.syslog(at)} ${machine.name} ${text.startsWith('\u0000') ? text.slice(1) : from === 'kernel' ? `kernel: ${text}` : `${from}[${pid}]: ${text}`}`);
}

const journalctl =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const options = flags(args, ['u', 'n', 'p', 'S', 'since', 'until', 'unit', 'lines', 'vacuum-size', 'vacuum-time', 'o']);
    const machine = machineOf(lab, ctx);
    if (!machine) return { out: '-- No entries --\n' };
    const vacuum = options.value('vacuum-size', 'vacuum-time');
    if (vacuum !== undefined) {
      if (!isRoot(ctx)) return failure('Failed to vacuum /var/log/journal: Permission denied');
      const dir = '/var/log/journal';
      const files = ctx.host.fs.exists(dir) ? ctx.host.fs.list(dir).flatMap(([name, node]) => (node.type === 'file' ? [{ name, node }] : [])) : [];
      const freed = files.reduce((sum, { node }) => sum + sizeOf(node), 0);
      for (const { node } of files) node.size = 16 * MIB;
      return { out: `Vacuuming done, freed ${human(Math.max(0, freed - files.length * 16 * MIB))} of archived journals from ${dir}.\n` };
    }
    if (options.has('disk-usage')) {
      const used = ctx.host.fs.exists('/var/log/journal') ? ctx.host.fs.list('/var/log/journal').reduce((sum, [, node]) => sum + (node.type === 'file' ? sizeOf(node) : 0), 0) : 8 * MIB;
      return { out: `Archived and active journals take up ${human(used)} in the file system.\n` };
    }
    const unit = options.has('k', 'dmesg') ? 'kernel' : options.value('u', 'unit')?.replace(/\.service$/, '');
    lab.world.facts.add(`journal:${machine.name}:${unit ?? 'all'}`);
    const lines = journal(lab, machine, unit);
    const service = unit ? machine.host.services.get(unit) : undefined;
    const head = service?.running && lines.length === 0 ? [`${clock.syslog(service.since)} ${machine.name} systemd[1]: Started ${service.unit}.service - ${service.description}.`] : [];
    const all = [...head, ...lines].slice(-Number(options.value('n', 'lines') ?? 60));
    return { out: all.length === 0 ? '-- No entries --\n' : joined(all) };
  };

// --- Disks ---------------------------------------------------------------------------------------------------------

const bytesIn = (node: FsNode | undefined): number => (node === undefined ? 0 : node.type === 'file' ? sizeOf(node) : [...node.entries.values()].reduce((sum, child) => sum + bytesIn(child), 4096));

/** Every file system that a machine or container has, with its size and use in bytes. */
function disks(lab: OpsLab, ctx: Ctx): { device: string; size: number; used: number; mount: string }[] {
  const machine = machineOf(lab, ctx);
  if (machine) return [{ device: '/dev/sda1', size: machine.disk.size * GIB, used: lab.cluster.diskUsed(machine) * GIB, mount: '/' }];
  const inside = lab.cluster.insides.get(ctx.host.id);
  if (!inside) return [{ device: '/dev/sda1', size: 80 * GIB, used: 23 * GIB + (lab.docker.bytes()), mount: '/' }];
  const home = lab.cluster.machine(inside.run);
  const rows = home ? [{ device: 'overlay', size: home.disk.size * GIB, used: lab.cluster.diskUsed(home) * GIB, mount: '/' }] : [];
  for (const mount of inside.container.spec.volumeMounts ?? []) {
    const volume = inside.run.pod.spec.volumes?.find((entry) => entry.name === mount.name);
    const claim = volume?.persistentVolumeClaim && lab.cluster.api.get('PersistentVolumeClaim', volume.persistentVolumeClaim.claimName, inside.run.pod.metadata.namespace);
    if (!claim) continue;
    const size = memMi(claim.status?.capacity?.storage ?? claim.spec.resources?.requests?.storage) * MIB;
    const disk = lab.cluster.diskOf(claim);
    rows.push({ device: `/dev/sd${'bcdef'[rows.length - 1] ?? 'z'}`, size, used: disk.data.full === 'yes' ? size : Math.min(size, size * 0.31 + bytesIn(disk.dir)), mount: mount.mountPath });
  }
  return rows;
}

const df =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const readable = args.some((arg) => /^-\w*h/.test(arg));
    const [path] = args.filter((arg) => !arg.startsWith('-'));
    const show = (bytes: number) => (readable ? human(bytes) : String(Math.round(bytes / 1024)));
    const full = path === undefined ? undefined : pathOf(ctx, path);
    const all = disks(lab, ctx).sort((a, b) => b.mount.length - a.mount.length);
    const chosen = full === undefined ? [...all].reverse() : all.filter((disk) => full === disk.mount || disk.mount === '/' || full.startsWith(`${disk.mount}/`)).slice(0, 1);
    return { out: table([['Filesystem', readable ? 'Size' : '1K-blocks', 'Used', 'Avail', 'Use%', 'Mounted on'], ...chosen.map(({ device, size, used, mount }) => [device, show(size), show(used), show(Math.max(0, size - used)), `${Math.min(100, Math.round((used / size) * 100))}%`, mount])], 2) };
  };

const du =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const options = flags(args, ['d', 'max-depth']);
    const readable = options.has('h');
    const limit = options.has('s') ? 0 : Number(options.value('d', 'max-depth') ?? 99);
    const lines: string[] = [];
    let err = '';
    const machine = machineOf(lab, ctx);
    const images = machine ? [...new Set(machine.images.values())].reduce((sum, image) => sum + image.sizeMi, 0) * MIB : 0;
    const extra = (path: string) => (images > 0 && ['/', '/var', '/var/lib', '/var/lib/containerd'].includes(path) ? images : 0);
    for (const name of options.rest.length > 0 ? options.rest : ['.']) {
      const start = resolvePath(ctx.cwd, name);
      if (!ctx.host.fs.exists(start)) {
        err += `du: cannot access '${name}': No such file or directory\n`;
        continue;
      }
      if (!isRoot(ctx) && ['/var/log/pods', '/var/log/journal', '/var/lib/containerd', '/var/lib/kubelet'].some((path) => start.startsWith(path))) {
        err += `du: cannot read directory '${name}': Permission denied\n`;
        continue;
      }
      const visit = (path: string, shown: string, node: FsNode, depth: number) => {
        if (node.type === 'dir') for (const [child, entry] of node.entries) if (depth < limit && (entry.type === 'dir' || options.has('a'))) visit(`${path === '/' ? '' : path}/${child}`, `${shown.replace(/\/$/, '')}/${child}`, entry, depth + 1);
        const bytes = bytesIn(node) + extra(path);
        lines.push(`${readable ? human(bytes) : Math.ceil(bytes / 1024)}\t${shown}`);
      };
      visit(start, name, ctx.host.fs.stat(start), 0);
    }
    return { out: joined(lines), err, code: err ? 1 : 0 };
  };

const truncate: Command = (ctx, args) => {
  const options = flags(args, ['s', 'size']);
  if (options.rest.length === 0) return failure('truncate: missing file operand');
  for (const name of options.rest) {
    const path = pathOf(ctx, name);
    try {
      ctx.host.fs.write(path, '', { name: ctx.user, uid: isRoot(ctx) ? 0 : 1000, groups: [ctx.user] }, ctx.world.now);
    } catch (error) {
      return failure(`truncate: cannot open '${name}' for writing: ${(error as Error).message}`);
    }
  }
  return {};
};

const free =
  (lab: OpsLab): Command =>
  (ctx) => {
    const machine = machineOf(lab, ctx);
    const total = machine ? lab.cluster.allocatable(machine.name).memory + 820 : 16_384;
    const used = machine ? lab.cluster.nodeUsage(machine.name).memory : 3_100;
    const cell = (mi: number) => (mi >= 1024 ? `${(mi / 1024).toFixed(1)}Gi` : `${Math.round(mi)}Mi`).padStart(12);
    return { out: `${' '.repeat(8)}${['total', 'used', 'free', 'available'].map((head) => head.padStart(12)).join('')}\nMem:    ${cell(total)}${cell(used)}${cell((total - used) * 0.4)}${cell(total - used)}\nSwap:   ${cell(0)}${cell(0)}${cell(0)}${cell(0)}\n` };
  };

// --- Processes and ports -----------------------------------------------------------------------------------------------------

const commandOf = (container: ContainerRun): string => [...(container.spec.command ?? container.image?.entrypoint ?? []), ...(container.spec.args ?? (container.spec.command ? [] : (container.image?.cmd ?? [])))].join(' ').split('\n')[0].slice(0, 90);

const ps =
  (lab: OpsLab): Command =>
  (ctx) => {
    const inside = lab.cluster.insides.get(ctx.host.id);
    if (inside) {
      const { container } = inside;
      const user = container.image?.user ?? 'root';
      return { out: table([['PID', 'USER', 'TIME', 'COMMAND'], ...(container.phase === 'running' ? [['1', user, '0:04', commandOf(container)]] : []), ['41', user, '0:00', 'ps']], 2) };
    }
    const box = lab.docker.boxOf(ctx.host);
    if (box) return { out: table([['PID', 'USER', 'TIME', 'COMMAND'], ['1', box.spec.user || 'root', '0:01', commandLine(box)], ['23', ctx.user, '0:00', 'ps']], 2) };
    const machine = machineOf(lab, ctx);
    const containers = machine ? runsOn(lab, machine).flatMap(({ run }) => run.main.filter((container) => container.phase === 'running').map((container) => ({ user: container.image?.user ?? 'root', pid: 3000 + (hash(run.pod.metadata.uid + container.spec.name) % 28_000), command: commandOf(container) }))) : [];
    return { out: table([['USER', 'PID', 'COMMAND'], ['root', '1', '/sbin/init'], ...[...ctx.host.services.values()].filter((service) => service.running).map((service) => ['root', String(service.pid), `/usr/bin/${service.unit}`]), ...containers.map((entry) => [entry.user, String(entry.pid), entry.command])], 2) };
  };

const ss =
  (lab: OpsLab): Command =>
  (ctx) => {
    const machine = machineOf(lab, ctx);
    const inside = lab.cluster.insides.get(ctx.host.id);
    const rows: [number, string][] = [];
    if (inside) for (const container of inside.run.main) if (container.process && container.phase === 'running') for (const port of container.process.app.ports(container.process)) rows.push([port, container.spec.name]);
    if (machine) {
      rows.push([22, 'sshd']);
      if (machine.kubelet) rows.push([10_250, 'kubelet'], [10_248, 'kubelet']);
      for (const { run } of runsOn(lab, machine)) if (run.pod.spec.hostNetwork) for (const container of run.main) if (container.process && container.phase === 'running') for (const port of container.process.app.ports(container.process)) rows.push([port, container.spec.name]);
    }
    const box = lab.docker.boxOf(ctx.host);
    if (box?.process) for (const port of box.process.app.ports(box.process)) rows.push([port, box.spec.name]);
    if (!machine && !inside && !box) rows.push([22, 'sshd'], ...[...lab.forwards.keys()].map((port): [number, string] => [port, 'kubectl']), ...[...lab.docker.boxes.values()].flatMap((box) => (box.state === 'running' ? box.spec.ports.map((entry) => entry.host) : [])).map((port): [number, string] => [port, 'docker-proxy']));
    return { out: table([['State', 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', 'Process'], ...rows.sort((a, b) => a[0] - b[0]).map(([port, name]) => ['LISTEN', '0', '4096', `0.0.0.0:${port}`, '0.0.0.0:*', `users:(("${name}"))`])], 2) };
  };

// --- crictl --------------------------------------------------------------------------------------------------------------------------

const runsOn = (lab: OpsLab, machine: Machine): { uid: string; run: PodRun }[] => [...lab.cluster.runs].filter(([, run]) => run.node === machine.name).map(([uid, run]) => ({ uid, run }));
const idOf = (run: PodRun, container: ContainerRun): string => digest(`${run.pod.metadata.uid}/${container.spec.name}/${container.restarts}`).slice(0, 13);

const crictl =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const machine = machineOf(lab, ctx);
    if (!machine) return failure('crictl: command not found', 127);
    if (!isRoot(ctx)) return failure('level=fatal msg="validate service connection: validate CRI v1 runtime API for endpoint \\"unix:///run/containerd/containerd.sock\\": permission denied"');
    if (!machine.containerd) return failure('level=fatal msg="validate service connection: dial unix /run/containerd/containerd.sock: connect: connection refused"');
    const [verb = '', ...rest] = args;
    const options = flags(rest, ['name', 'state', 'tail', 'pod', 'label', 'o', 'output', 'namespace']);
    const all = runsOn(lab, machine).flatMap(({ run }) => [...run.init, ...run.main, ...run.debug].filter((container) => container.phase !== 'waiting' || container.ended).map((container) => ({ run, container, id: idOf(run, container) })));
    lab.world.facts.add(`crictl:${verb}:${machine.name}`);
    const find = (id: string | undefined) => (id ? all.find((entry) => entry.id.startsWith(id)) : undefined);
    switch (verb) {
      case 'ps': {
        const name = options.value('name');
        const shown = all.filter(({ container }) => (options.has('a', 'all') || container.phase === 'running') && (!name || container.spec.name.includes(name)));
        if (options.has('q', 'quiet')) return { out: joined(shown.map((entry) => entry.id)) };
        return { out: table([['CONTAINER', 'IMAGE', 'CREATED', 'STATE', 'NAME', 'ATTEMPT', 'POD ID', 'POD', 'NAMESPACE'], ...shown.map(({ run, container, id }) => [id, container.image?.id.slice(0, 13) ?? '', `${age(lab.world.now - (container.phase === 'running' ? container.startedAt : (container.ended?.startedAt ?? 0)))} ago`, container.phase === 'running' ? 'Running' : 'Exited', container.spec.name, String(container.restarts), digest(run.pod.metadata.uid).slice(0, 13), run.pod.metadata.name, run.pod.metadata.namespace ?? ''])]) };
      }
      case 'pods':
        return { out: table([['POD ID', 'CREATED', 'STATE', 'NAME', 'NAMESPACE', 'ATTEMPT'], ...runsOn(lab, machine).filter(({ run }) => !options.value('name') || run.pod.metadata.name.includes(options.value('name') ?? '')).map(({ uid, run }) => [digest(uid).slice(0, 13), `${age(lab.world.now - Date.parse(run.pod.metadata.creationTimestamp) - OFFSET)} ago`, run.main.some((container) => container.phase === 'running') ? 'Ready' : 'NotReady', run.pod.metadata.name, run.pod.metadata.namespace ?? '', '0'])]) };
      case 'logs': {
        const found = find(options.rest[0]);
        if (!found) return failure(`level=fatal msg="rpc error: code = NotFound desc = an error occurred when try to find container \\"${options.rest[0] ?? ''}\\": not found"`);
        lab.world.facts.add(`logs:${found.run.pod.metadata.namespace}/${found.run.pod.metadata.name}`);
        const lines = found.container.log.length > 0 || !found.container.previous ? found.container.log : found.container.previous;
        return { out: joined(lines.slice(-Number(options.value('tail') ?? 100)).map((line) => line.text)) };
      }
      case 'images':
      case 'img':
        return { out: table([['IMAGE', 'TAG', 'IMAGE ID', 'SIZE'], ...[...new Set(machine.images.values())].sort((a, b) => a.repo.localeCompare(b.repo)).map((image) => [image.repo.includes('/') && /[.:]/.test(image.repo.split('/')[0]) ? image.repo : `docker.io/${image.repo.includes('/') ? '' : 'library/'}${image.repo}`, image.tag, image.id.slice(0, 13), `${image.sizeMi}MB`])]) };
      case 'rmi': {
        const used = new Set(all.filter(({ container }) => container.phase === 'running').map(({ container }) => container.image?.id));
        let out = '';
        for (const [name, image] of [...machine.images]) {
          const named = options.rest.some((word) => name === word || image.id.startsWith(word) || name === word.replace(/^docker\.io\/(library\/)?/, ''));
          if (!named && !options.has('prune', 'q')) continue;
          if (used.has(image.id)) {
            if (named) return failure(`E "RemoveImage from image service failed" err="image is being used by running container" image="${name}"`);
            continue;
          }
          machine.images.delete(name);
          out += `Deleted: ${name}\n`;
        }
        return out ? { out } : options.has('prune', 'q') ? {} : failure(`no such image "${options.rest[0] ?? ''}"`);
      }
      case 'inspect': {
        const found = find(options.rest[0]);
        if (!found) return failure(`level=fatal msg="container \\"${options.rest[0] ?? ''}\\" not found"`);
        const { container, id } = found;
        return { out: `${JSON.stringify({ status: { id, metadata: { attempt: container.restarts, name: container.spec.name }, state: container.phase === 'running' ? 'CONTAINER_RUNNING' : 'CONTAINER_EXITED', exitCode: container.ended?.code ?? 0, reason: container.ended?.reason ?? '', image: { image: container.spec.image }, mounts: container.mounts.map((mount) => ({ containerPath: mount.path })) } }, null, 2)}\n` };
      }
      case 'stats':
        return { out: table([['CONTAINER', 'NAME', 'CPU %', 'MEM'], ...all.filter(({ container }) => container.phase === 'running' && container.process).map(({ container, id }) => { const process = container.process!; return [id, container.spec.name, (process.app.cpu(process) / 10).toFixed(2), `${Math.round(process.app.memory(process))}MB`]; })]) };
      case 'stop':
      case 'rm':
        return failure(`crictl: let the kubelet manage containers; a container removed by hand comes back at once`);
      default:
        return failure('NAME:\n   crictl - client for CRI\n\nCOMMANDS:\n   ps [-a]      List containers\n   pods         List pods\n   logs ID      Fetch the logs of a container\n   images       List images\n   rmi [--prune]  Remove images\n   inspect ID   Display the status of a container\n   stats        List container resource use');
    }
  };

// --- etcd and kubeadm ---------------------------------------------------------------------------------------------------------------------

const etcdctl =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const options = flags(args, ['endpoints', 'cacert', 'cert', 'key', 'w', 'write-out']);
    const [noun, verb, file] = options.rest;
    const machine = machineOf(lab, ctx);
    const certified = options.has('cacert') && options.has('cert') && options.has('key');
    const readable = [options.value('cacert'), options.value('cert'), options.value('key')].every((path) => path !== undefined && ctx.host.fs.exists(path));
    const members = [...lab.cluster.machines.values()].filter((entry) => entry.role === 'control-plane');
    const size = `${(18 + lab.cluster.api.all().length / 40).toFixed(1)} MB`;
    if (noun === 'snapshot' && verb === 'status') {
      if (!file || !ctx.host.fs.exists(pathOf(ctx, file))) return failure(`Error: stat ${file ?? ''}: no such file or directory`);
      return { out: table([['HASH', 'REVISION', 'TOTAL KEYS', 'TOTAL SIZE'], [digest(file).slice(0, 8), String(lab.cluster.api.version), String(lab.cluster.api.all().length * 3), size]]) };
    }
    if (!isRoot(ctx) && machine) return failure('Error: open /etc/kubernetes/pki/etcd/server.key: permission denied');
    if (!certified) return failure('{"level":"warn","msg":"retrying of unary invoker failed","error":"rpc error: code = DeadlineExceeded desc = context deadline exceeded"}\nError: context deadline exceeded\n(etcd asks for client certificates: --cacert, --cert and --key, from /etc/kubernetes/pki/etcd)');
    if (!readable) return failure('Error: open: no such file or directory');
    if (!lab.cluster.controlPlaneRuns('etcd')) return failure('Error: context deadline exceeded');
    if (noun === 'snapshot' && verb === 'save') {
      if (!file) return failure('Error: snapshot save expects one argument');
      ctx.host.fs.seed({ [pathOf(ctx, file)]: { content: `etcd snapshot revision ${lab.cluster.api.version}\n`, size: 21 * MIB, mode: 0o600, mtime: lab.world.now } });
      lab.world.facts.add('etcd:snapshot');
      return { out: `{"level":"info","msg":"created temporary db file","path":"${file}.part"}\n{"level":"info","msg":"saved","path":"${file}"}\nSnapshot saved at ${file}\n` };
    }
    if (noun === 'endpoint') {
      const rows = (options.has('cluster') ? members : members.filter((entry) => entry === machine)).map((entry) => ({ name: entry.name, url: `https://${entry.ip}:2379`, up: entry.power }));
      if (verb === 'health') return { out: joined(rows.map(({ url, up }) => (up ? `${url} is healthy: successfully committed proposal: took = 7.31ms` : `${url} is unhealthy: failed to commit proposal: context deadline exceeded`))) };
      if (verb === 'status') return { out: table([['ENDPOINT', 'VERSION', 'DB SIZE', 'IS LEADER', 'RAFT INDEX'], ...rows.map(({ url, name }) => [url, '3.6.6', size, String(name === 'cp-1'), String(lab.cluster.api.version + 81_000)])]) };
    }
    if (noun === 'member' && verb === 'list') return { out: joined(members.map((entry) => `${digest(entry.name).slice(0, 16)}, started, ${entry.name}, https://${entry.ip}:2380, https://${entry.ip}:2379, false`)) };
    return failure('Usage:\n  etcdctl endpoint health|status [--cluster]\n  etcdctl member list\n  etcdctl snapshot save|status FILE\n\nAll of them need --cacert, --cert and --key.');
  };

const RENEWED = '/etc/kubernetes/pki/.renewed';

const kubeadm =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const [noun, verb, name] = args.filter((arg) => !arg.startsWith('-'));
    const machine = machineOf(lab, ctx);
    if (noun === 'version') return { out: `kubeadm version: &version.Info{Major:"1", Minor:"36", GitVersion:"${VERSION}"}\n` };
    if (!isRoot(ctx)) return failure('[preflight] Some fatal errors occurred:\n\t[ERROR IsPrivilegedUser]: user is not running as root');
    if (noun === 'token' && verb === 'create') return { out: `kubeadm join 10.20.0.10:6443 --token ${digest(String(lab.world.now)).slice(0, 6)}.${digest(`t${lab.world.now}`).slice(0, 16)} --discovery-token-ca-cert-hash sha256:${digest('ca')}\n` };
    if (noun === 'certs' && machine?.role === 'control-plane') {
      const names = ['admin.conf', 'apiserver', 'apiserver-etcd-client', 'apiserver-kubelet-client', 'controller-manager.conf', 'etcd-server', 'front-proxy-client', 'scheduler.conf'];
      const renewed = ctx.host.fs.exists(RENEWED);
      lab.world.facts.add(`certs:${machine.name}:${verb}`);
      if (verb === 'check-expiration') return { out: table([['CERTIFICATE', 'EXPIRES', 'RESIDUAL TIME', 'EXTERNALLY MANAGED'], ...names.map((entry) => { const days = renewed ? 364 : 153; return [entry, `${new Date(lab.world.now - OFFSET + days * 86_400_000).toUTCString().slice(5, 22)} UTC`, `${days}d`, 'no']; })]) };
      if (verb === 'renew' && name) {
        ctx.host.fs.seed({ [RENEWED]: { content: `${new Date(lab.world.now).toISOString()}\n` } });
        return { out: `${(name === 'all' ? names : [name]).map((entry) => `certificate ${entry} renewed`).join('\n')}\n\nDone renewing certificates. You must restart the kube-apiserver, kube-controller-manager, kube-scheduler and etcd, so that they can use the new certificates.\n` };
      }
    }
    return failure('kubeadm in this lab: version, token create --print-join-command, certs check-expiration, certs renew all');
  };

export const NODE_TOOLS = (lab: OpsLab): Record<string, Command> => ({
  crictl: crictl(lab),
  df: df(lab),
  du: du(lab),
  etcdctl: etcdctl(lab),
  free: free(lab),
  journalctl: journalctl(lab),
  kubeadm: kubeadm(lab),
  kubelet: () => ({ out: `Kubernetes ${VERSION}\n` }),
  ps: ps(lab),
  ss: ss(lab),
  systemctl: systemctl(lab),
  truncate,
});
