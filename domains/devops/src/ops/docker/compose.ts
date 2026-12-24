import type { Result } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import { joined, pathOf, resolvePath } from '@techverse/practice-room';
import { parse as parseYaml, stringify } from 'yaml';
import { digest } from '../cluster/units';
import { table } from '../kubectl/call';
import { dispatch, fetchImage, Options, portsOf, readEnvFile, readMount, showSize, statusOf, type Call } from './cli';
import { build, healthOf } from './dockerfile';
import { commandLine, DockerError, type Box, type ContainerSpec, type Health } from './engine';

/** `docker compose`: a small set of services described in one file. */
interface ServiceFile {
  image?: string;
  build?: string | { context?: string; dockerfile?: string; target?: string; args?: Record<string, string> | string[] };
  command?: string | string[];
  entrypoint?: string | string[];
  environment?: Record<string, unknown> | string[];
  env_file?: string | string[];
  ports?: (string | number)[];
  volumes?: string[];
  networks?: string[] | Record<string, { aliases?: string[] } | null>;
  depends_on?: string[] | Record<string, { condition?: string }>;
  healthcheck?: { test?: string | string[]; interval?: string; retries?: number; start_period?: string; timeout?: string };
  restart?: ContainerSpec['restart'];
  container_name?: string;
  user?: string;
  working_dir?: string;
  mem_limit?: string;
  deploy?: { resources?: { limits?: { memory?: string; cpus?: string | number } }; replicas?: number };
  profiles?: string[];
}
interface Project {
  name: string;
  /** Remarks about variables that nobody has set. */
  warnings: string;
  dir: string;
  services: Record<string, ServiceFile>;
  networks: Record<string, unknown>;
  volumes: Record<string, unknown>;
}

const SERVICE_KEYS = new Set(['image', 'build', 'command', 'entrypoint', 'environment', 'env_file', 'ports', 'volumes', 'networks', 'depends_on', 'healthcheck', 'restart', 'container_name', 'user', 'working_dir', 'mem_limit', 'deploy', 'profiles', 'expose', 'labels', 'init', 'read_only', 'stop_grace_period', 'tty', 'stdin_open', 'platform', 'pull_policy', 'cap_drop', 'security_opt', 'logging', 'hostname', 'extra_hosts', 'develop']);
const FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];

function load({ ctx }: Call, file: string | undefined, name: string | undefined): Project {
  const { fs } = ctx.host;
  const path = file ? pathOf(ctx, file) : FILES.map((entry) => pathOf(ctx, entry)).find((entry) => fs.exists(entry));
  if (!path) throw new DockerError('no configuration file provided: not found');
  if (!fs.exists(path)) throw new DockerError(`open ${path}: no such file or directory`);
  const dir = path.slice(0, path.lastIndexOf('/')) || '/';
  const env = { ...(fs.exists(`${dir}/.env`) ? readEnvFile(fs.read(`${dir}/.env`)) : {}), ...ctx.host.env };
  const missing = new Set<string>();
  const text = fs.read(path).replace(/\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)/g, (_, long: string | undefined, usual: string | undefined, short: string | undefined) => {
    const key = long ?? short ?? '';
    if (env[key] === undefined && usual === undefined) missing.add(key);
    return env[key] ?? usual ?? '';
  });
  let parsed: Partial<Project> & { name?: string };
  try {
    parsed = parseYaml(text) as Partial<Project>;
  } catch (error) {
    throw new DockerError(`yaml: ${(error as Error).message.split('\n')[0]}`);
  }
  if (!parsed?.services || typeof parsed.services !== 'object') throw new DockerError(`validating ${path}: (root) no service selected`);
  for (const [service, spec] of Object.entries(parsed.services)) {
    for (const key of Object.keys(spec ?? {})) if (!SERVICE_KEYS.has(key)) throw new DockerError(`validating ${path}: services.${service} additional properties '${key}' not allowed`);
    if (!spec?.image && !spec?.build) throw new DockerError(`service "${service}" has neither an image nor a build context specified: invalid compose project`);
    for (const wanted of dependencies(spec).map((entry) => entry.name)) if (!parsed.services[wanted]) throw new DockerError(`service "${service}" depends on undefined service "${wanted}": invalid compose project`);
    for (const network of networkNames(spec)) if (network !== 'default' && !(network in (parsed.networks ?? {}))) throw new DockerError(`service "${service}" refers to undefined network ${network}: invalid compose project`);
    for (const volume of spec.volumes ?? []) {
      const [source, target] = String(volume).split(':');
      if (target && !/^[./~]/.test(source) && !(source in (parsed.volumes ?? {}))) throw new DockerError(`service "${service}" refers to undefined volume ${source}: invalid compose project`);
    }
  }
  return { warnings: [...missing].map((key) => `WARN[0000] The "${key}" variable is not set. Defaulting to a blank string.\n`).join(''), name: name ?? parsed.name ?? (dir.split('/').pop() || 'root').toLowerCase().replace(/[^a-z0-9_-]/g, ''), dir, services: parsed.services, networks: parsed.networks ?? {}, volumes: parsed.volumes ?? {} };
}

const listed = (value: string | string[] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const dependencies = (spec: ServiceFile): { name: string; condition: string }[] => (Array.isArray(spec.depends_on) ? spec.depends_on.map((name) => ({ name, condition: 'service_started' })) : Object.entries(spec.depends_on ?? {}).map(([name, entry]) => ({ name, condition: entry?.condition ?? 'service_started' })));
const networkNames = (spec: ServiceFile): string[] => (spec.networks === undefined ? ['default'] : Array.isArray(spec.networks) ? spec.networks : Object.keys(spec.networks));
const words = (value: string | string[] | undefined): string[] | undefined => (value === undefined ? undefined : Array.isArray(value) ? value.map(String) : (value.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((word) => word.replace(/^["']|["']$/g, '')));

function environment(project: Project, spec: ServiceFile, call: Call): Record<string, string> {
  const env: Record<string, string> = {};
  for (const file of listed(spec.env_file)) {
    const path = resolvePath(project.dir, file);
    if (!call.ctx.host.fs.exists(path)) throw new DockerError(`env file ${path} not found: stat ${path}: no such file or directory`);
    Object.assign(env, readEnvFile(call.ctx.host.fs.read(path)));
  }
  if (Array.isArray(spec.environment)) for (const entry of spec.environment) env[entry.split('=')[0]] = entry.includes('=') ? entry.slice(entry.indexOf('=') + 1) : '';
  else for (const [key, value] of Object.entries(spec.environment ?? {})) env[key] = value === null ? '' : String(value);
  return env;
}

function healthcheck(spec: ServiceFile): Health | null | undefined {
  const { healthcheck: check } = spec;
  if (!check?.test) return undefined;
  const test = Array.isArray(check.test) ? (check.test[0] === 'NONE' ? 'NONE' : check.test.slice(1).join(' ')) : check.test;
  return healthOf(test, { ...(check.interval ? { interval: check.interval } : {}), ...(check.retries ? { retries: String(check.retries) } : {}), ...(check.start_period ? { 'start-period': check.start_period } : {}) });
}

/** Services in the order they have to start. */
function ordered(project: Project, chosen: readonly string[]): string[] {
  const order: string[] = [];
  const visit = (name: string, trail: string[]) => {
    if (order.includes(name)) return;
    if (trail.includes(name)) throw new DockerError(`dependency cycle detected: ${[...trail, name].join(' -> ')}`);
    if (!project.services[name]) throw new DockerError(`no such service: ${name}`);
    for (const wanted of dependencies(project.services[name])) visit(wanted.name, [...trail, name]);
    order.push(name);
  };
  for (const name of chosen.length > 0 ? chosen : Object.keys(project.services)) visit(name, []);
  return order;
}

const LABEL = 'com.docker.compose.project';
const boxesOf = (call: Call, project: string): Box[] => [...call.docker.boxes.values()].filter((box) => box.spec.labels[LABEL] === project);
const serviceOf = (box: Box): string => box.spec.labels['com.docker.compose.service'];
const imageName = (project: Project, service: string): string => project.services[service].image ?? `${project.name}-${service}`;
const row = (kind: string, name: string, state: string): string => ` ✔ ${`${kind} ${name}`.padEnd(36)} ${state}\n`;

function buildService(call: Call, project: Project, service: string, noCache: boolean): string {
  const spec = project.services[service].build;
  if (!spec) return '';
  const settings = typeof spec === 'string' ? { context: spec } : spec;
  const context = resolvePath(project.dir, settings.context ?? '.');
  const args = Array.isArray(settings.args) ? Object.fromEntries(settings.args.map((entry) => entry.split('='))) as Record<string, string> : Object.fromEntries(Object.entries(settings.args ?? {}).map(([key, value]) => [key, String(value)]));
  return build(call.lab, call.docker, { context, dockerfile: `${context}/${settings.dockerfile ?? 'Dockerfile'}`, tags: [imageName(project, service)], buildArgs: args, labels: {}, ...(settings.target ? { target: settings.target } : {}), noCache }).out;
}

function up(call: Call, project: Project, options: Options): Result {
  const { docker, ctx, lab } = call;
  let out = '';
  const started: Box[] = [];
  const names = ordered(project, options.rest);
  const network = (key: string) => (key === 'default' ? `${project.name}_default` : `${project.name}_${key}`);
  for (const name of names) {
    const spec = project.services[name];
    if (spec.build && (options.has('build') || !docker.find(imageName(project, name)))) out += buildService(call, project, name, false);
    else if (!spec.build && !docker.find(spec.image ?? '')) out += `${fetchImage(call, spec.image ?? '').out.replace(/^Unable.*\n/, '')}`;
  }
  for (const key of new Set(names.flatMap((name) => networkNames(project.services[name])))) {
    if (docker.networks.has(network(key))) continue;
    docker.addNetwork(network(key), { [LABEL]: project.name });
    out += row('Network', network(key), 'Created');
  }
  for (const key of Object.keys(project.volumes)) {
    if (docker.volumes.has(`${project.name}_${key}`)) continue;
    docker.volume(`${project.name}_${key}`, { [LABEL]: project.name });
    out += row('Volume', `${project.name}_${key}`, 'Created');
  }
  for (const name of names) {
    const file = project.services[name];
    const image = docker.find(imageName(project, name));
    if (!image) throw new DockerError(`Error response from daemon: No such image: ${imageName(project, name)}`);
    const env = environment(project, file, call);
    const health = healthcheck(file);
    const boxName = file.container_name ?? `${project.name}-${name}-1`;
    const config = digest(JSON.stringify([file, env, image.id]));
    // What a service depends on has to be there first, and healthy if it asks for that.
    for (const wanted of dependencies(file)) {
      const other = boxesOf(call, project.name).find((box) => serviceOf(box) === wanted.name);
      if (wanted.condition === 'service_healthy' && other) {
        for (let i = 0; i < 90 && other.health?.status === 'starting'; i++) ctx.session.advance(1000);
        if (other.health?.status !== 'healthy') return { out, err: ` ✘ Container ${other.spec.name}  Error\ndependency failed to start: container ${other.spec.name} ${other.state !== 'running' ? `exited (${other.ended?.code ?? 1})` : other.health ? 'is unhealthy' : 'has no healthcheck configured'}\n`, code: 1 };
        out += row('Container', other.spec.name, 'Healthy');
      }
      if (wanted.condition === 'service_completed_successfully' && other) for (let i = 0; i < 90 && other.state === 'running'; i++) ctx.session.advance(1000);
    }
    const old = boxesOf(call, project.name).find((box) => serviceOf(box) === name);
    if (old && old.spec.labels['com.docker.compose.config-hash'] === config && !options.has('force-recreate')) {
      if (old.state === 'running') out += row('Container', boxName, 'Running');
      else {
        docker.start(old);
        out += row('Container', boxName, 'Started');
      }
      started.push(old);
      continue;
    }
    if (old) {
      docker.stop(old, 10);
      docker.remove(old);
    }
    const memory = file.mem_limit ?? file.deploy?.resources?.limits?.memory;
    const command = words(file.command);
    const entrypoint = words(file.entrypoint);
    const spec: ContainerSpec = {
      name: boxName,
      ref: imageName(project, name),
      image,
      ...(command ? { args: command } : {}),
      ...(entrypoint ? { entrypoint } : {}),
      env,
      ports: (file.ports ?? []).map((entry) => {
        const parts = String(entry).split(':').map((part) => Number.parseInt(part, 10));
        return { host: parts.at(-2) ?? 32_768 + docker.boxes.size, container: parts.at(-1) ?? 0 };
      }),
      mounts: (file.volumes ?? []).map((entry) => {
        const mount = readMount(entry, project.dir);
        return mount.kind === 'volume' && !/^[0-9a-f]{64}$/.test(mount.source) ? { ...mount, source: `${project.name}_${mount.source}` } : mount;
      }),
      networks: new Map(networkNames(file).map((key) => [network(key), [name, ...((!Array.isArray(file.networks) && file.networks?.[key]?.aliases) || [])]])),
      restart: file.restart ?? 'no',
      memoryMi: memory ? Number.parseFloat(memory) * (/g/i.test(memory) ? 1024 : 1) : null,
      cpus: file.deploy?.resources?.limits?.cpus === undefined ? null : Number(file.deploy.resources.limits.cpus),
      user: file.user ?? image.user,
      workdir: file.working_dir ?? image.workdir,
      labels: { [LABEL]: project.name, 'com.docker.compose.service': name, 'com.docker.compose.config-hash': config },
      autoRemove: false,
      tty: false,
      stdin: false,
      health: health === undefined ? (image.healthcheck ? (JSON.parse(image.healthcheck) as Health) : null) : health,
    };
    const box = docker.create(spec);
    try {
      docker.start(box);
    } catch (error) {
      return { out, err: `${(error as Error).message}\n`, code: 1 };
    }
    started.push(box);
    out += row('Container', boxName, old ? 'Recreated' : 'Started');
    ctx.session.advance(1000);
  }
  lab.world.facts.add(`compose:up:${project.name}`);
  if (options.has('detach') || options.has('wait')) {
    if (options.has('wait')) for (let i = 0; i < 90 && started.some((box) => box.health?.status === 'starting'); i++) ctx.session.advance(1000);
    return { out };
  }
  ctx.session.advance(5000);
  const text = started.flatMap((box) => box.log.map((line) => ({ ...line, name: box.spec.name }))).sort((a, b) => a.at - b.at).map((line) => `${line.name}  | ${line.text}\n`).join('');
  for (const box of started) docker.stop(box, 10);
  return { out: `${out}Attaching to ${started.map((box) => box.spec.name).join(', ')}\n${text}^C\nGracefully stopping...\n`, code: 130, note: L('Without `-d` the services stop with Ctrl+C. The lab pressed it for you after a few seconds; use `up -d` to keep them running.', 'Không có `-d`, các dịch vụ dừng khi nhấn Ctrl+C. Bài lab đã nhấn hộ bạn sau vài giây; dùng `up -d` để chúng chạy tiếp.') };
}

const HELP = `Usage:  docker compose [-f FILE] [-p NAME] COMMAND

Commands:
  up [-d] [--build] [--wait]   Create and start containers
  down [-v]                    Stop and remove containers and networks; -v removes volumes too
  ps [-a]                      List containers
  logs [-f] [SERVICE]          View output from containers
  build [--no-cache]           Build or rebuild services
  exec SERVICE COMMAND         Execute a command in a running container
  run --rm SERVICE COMMAND     Run a one-off command on a service
  restart, stop, start, pull   Control the services
  config                       Check the file and show the result
  images, ls, top, stats       Look around
`;

export function compose(call: Call, args: readonly string[]): Result {
  const { docker, ctx } = call;
  let [at, file, name]: [number, string | undefined, string | undefined] = [0, undefined, undefined];
  for (; at < args.length && args[at].startsWith('-'); at++) {
    if (args[at] === '-f' || args[at] === '--file') file = args[++at];
    else if (args[at] === '-p' || args[at] === '--project-name') name = args[++at];
    else if (args[at].startsWith('--file=')) file = args[at].slice(7);
  }
  const [verb, ...rest] = args.slice(at);
  if (!verb || verb === 'help' || args[at] === '--help') return { out: HELP };
  if (verb === 'version') return { out: 'Docker Compose version v5.0.1\n' };
  if (verb === 'ls') {
    const names = [...new Set([...docker.boxes.values()].map((box) => box.spec.labels[LABEL]).filter(Boolean))];
    return { out: table([['NAME', 'STATUS'], ...names.map((entry) => [entry, `running(${boxesOf(call, entry).filter((box) => box.state === 'running').length})`])]) };
  }
  const options = new Options(rest, { value: 'tail|n timeout|t scale env|e user|u workdir|w format', bool: 'detach|d build wait force-recreate volumes|v remove-orphans follow|f all|a quiet|q no-cache rm interactive|i no-TTY|T tty|t no-deps services pull timestamps no-color', stopAtFirst: verb === 'exec' || verb === 'run' }, `compose ${verb}`);
  const project = load(call, file, name);
  const boxes = boxesOf(call, project.name);
  const picked = () => {
    for (const word of options.rest) if (!project.services[word]) throw new DockerError(`no such service: ${word}`);
    return boxes.filter((box) => options.rest.length === 0 || options.rest.includes(serviceOf(box)));
  };
  switch (verb) {
    case 'up': {
      const result = up(call, project, options);
      return { ...result, err: project.warnings + (result.err ?? '') };
    }
    case 'down': {
      let out = '';
      for (const box of [...boxes].reverse()) {
        const seconds = docker.stop(box, 10);
        if (seconds > 0) ctx.session.advance(seconds * 1000);
        docker.remove(box);
        out += row('Container', box.spec.name, 'Removed');
      }
      for (const network of [...docker.networks.values()]) if (network.labels[LABEL] === project.name) {
        docker.networks.delete(network.name);
        out += row('Network', network.name, 'Removed');
      }
      if (options.has('volumes')) for (const volume of [...docker.volumes.values()]) if (volume.labels[LABEL] === project.name) {
        docker.volumes.delete(volume.name);
        out += row('Volume', volume.name, 'Removed');
      }
      return { out };
    }
    case 'ps': {
      const shown = picked().filter((box) => options.has('all') || box.state !== 'exited');
      return { out: options.has('quiet') ? joined(shown.map((box) => box.id)) : table([['NAME', 'IMAGE', 'COMMAND', 'SERVICE', 'STATUS', 'PORTS'], ...shown.map((box) => [box.spec.name, box.spec.ref, `"${commandLine(box).slice(0, 20)}…"`, serviceOf(box), statusOf(docker, box), portsOf(box)])]) };
    }
    case 'logs': {
      const from = docker.now;
      const tail = Number(options.value('tail') ?? 100);
      if (options.has('follow')) ctx.session.advance(20_000);
      const chosen = picked();
      const width = Math.max(0, ...chosen.map((box) => box.spec.name.length));
      return { out: chosen.flatMap((box) => { const old = box.log.filter((line) => line.at <= from); return [...old.slice(Math.max(0, old.length - tail)), ...box.log.filter((line) => line.at > from)].map((line) => ({ ...line, name: box.spec.name })); }).sort((a, b) => a.at - b.at).map((line) => `${line.name.padEnd(width)}  | ${line.text}\n`).join('') };
    }
    case 'build':
      return { out: (options.rest.length > 0 ? options.rest : Object.keys(project.services)).map((service) => buildService(call, project, service, options.has('no-cache'))).join('') };
    case 'pull':
      return { out: Object.entries(project.services).filter(([, spec]) => spec.image && !spec.build).map(([service, spec]) => { fetchImage(call, spec.image ?? '', true); return ` ✔ ${service} Pulled\n`; }).join('') };
    case 'restart':
    case 'stop':
    case 'start':
      return { out: picked().map((box) => {
        if (verb !== 'start') {
          const seconds = docker.stop(box, 10);
          if (seconds > 0) ctx.session.advance(seconds * 1000);
        }
        if (verb !== 'stop') docker.start(box);
        return row('Container', box.spec.name, verb === 'stop' ? 'Stopped' : verb === 'start' ? 'Started' : 'Restarted');
      }).join('') };
    case 'exec': {
      const [service, ...command] = options.rest;
      const box = boxes.find((entry) => serviceOf(entry) === service);
      if (!box || box.state !== 'running') throw new DockerError(`service "${service ?? ''}" is not running`);
      return dispatch(call, ['exec', ...(options.has('no-TTY') ? [] : ['-it']), ...(options.value('user') ? ['-u', options.value('user') ?? ''] : []), box.spec.name, ...command]);
    }
    case 'run': {
      const [service, ...command] = options.rest;
      const spec = project.services[service ?? ''];
      if (!spec) throw new DockerError(`no such service: ${service ?? ''}`);
      const env = Object.entries(environment(project, spec, call)).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
      return dispatch(call, ['run', ...(options.has('rm') ? ['--rm'] : []), '-it', '--network', `${project.name}_default`, ...env, imageName(project, service), ...command]);
    }
    case 'config':
      return options.has('services') ? { out: joined(Object.keys(project.services)) } : options.has('quiet') ? {} : { err: project.warnings, out: stringify({ name: project.name, services: project.services, ...(Object.keys(project.networks).length > 0 ? { networks: project.networks } : {}), ...(Object.keys(project.volumes).length > 0 ? { volumes: project.volumes } : {}) }) };
    case 'images':
      return { out: table([['CONTAINER', 'REPOSITORY', 'TAG', 'SIZE'], ...boxes.map((box) => [box.spec.name, box.spec.image.repo, box.spec.image.tag, showSize(box.spec.image.sizeMi)])]) };
    case 'top':
    case 'stats':
      return dispatch(call, ['stats', '--no-stream', ...boxes.filter((box) => box.state === 'running').map((box) => box.spec.name)]);
    default:
      throw new DockerError(`unknown docker command: "compose ${verb}"\n\n${HELP}`);
  }
}
