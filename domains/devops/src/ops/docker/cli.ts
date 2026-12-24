import type { Command, Ctx, Result } from '@techverse/practice-room';
import { failure, joined, pathOf, resolvePath, sizeOf, type FsNode } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import { PRIVATE_HOST, REGISTRY_USER, parseRef, type Image } from '../cluster/registry';
import { digest, memMi } from '../cluster/units';
import { table } from '../kubectl/call';
import type { OpsLab } from '../lab';
import { fill, TemplateError } from '../template';
import { human } from '../tools/node';
import { compose } from './compose';
import { build, healthOf } from './dockerfile';
import { commandLine, DockerError, petName, shortId, type Box, type ContainerSpec, type Docker, type Health, type Mount } from './engine';

/** The `docker` command. */
interface Spec {
  value?: string;
  bool?: string;
  /** Everything behind the first plain word belongs to the container. */
  stopAtFirst?: boolean;
}

export class Options {
  readonly rest: string[] = [];
  private readonly found = new Map<string, string[]>();

  constructor(args: readonly string[], spec: Spec, name: string) {
    const known = new Map<string, { name: string; takes: boolean }>();
    for (const [text, takes] of [[spec.value ?? '', true], [`${spec.bool ?? ''} help`, false]] as const) {
      for (const entry of text.split(' ').filter(Boolean)) {
        const [long, short] = entry.split('|');
        known.set(`--${long}`, { name: long, takes });
        if (short) known.set(`-${short}`, { name: long, takes });
      }
    }
    const put = (key: string, value: string) => this.found.set(key, [...(this.found.get(key) ?? []), value]);
    const bad = (flag: string) => new DockerError(`unknown ${flag.startsWith('--') ? 'flag' : 'shorthand flag'}: ${flag.startsWith('--') ? flag : `'${flag[1]}' in ${flag}`}\n\nUsage:  docker ${name}\n\nRun 'docker ${name.split(' ')[0]} --help' for more information`);
    for (let i = 0; i < args.length; i++) {
      const word = args[i];
      if (word === '--') {
        this.rest.push(...args.slice(i + 1));
        break;
      }
      if (!word.startsWith('-') || word === '-') {
        if (spec.stopAtFirst) {
          this.rest.push(...args.slice(i));
          break;
        }
        this.rest.push(word);
        continue;
      }
      const need = (value: string | undefined) => {
        if (value === undefined) throw new DockerError(`flag needs an argument: ${word}\n\nRun 'docker ${name} --help' for more information`);
        return value;
      };
      if (word.startsWith('--')) {
        const equal = word.indexOf('=');
        const entry = known.get(equal < 0 ? word : word.slice(0, equal));
        if (!entry) throw bad(equal < 0 ? word : word.slice(0, equal));
        put(entry.name, equal >= 0 ? word.slice(equal + 1) : entry.takes ? need(args[++i]) : 'true');
        continue;
      }
      for (let at = 1; at < word.length; at++) {
        const entry = known.get(`-${word[at]}`);
        if (!entry) throw bad(word);
        if (!entry.takes) {
          put(entry.name, 'true');
          continue;
        }
        put(entry.name, word.slice(at + 1).replace(/^=/, '') || need(args[++i]));
        break;
      }
    }
  }
  has(name: string): boolean {
    return this.found.has(name) && this.found.get(name)?.at(-1) !== 'false';
  }
  value(name: string): string | undefined {
    return this.found.get(name)?.at(-1);
  }
  list(name: string): string[] {
    return this.found.get(name) ?? [];
  }
}

export interface Call {
  lab: OpsLab;
  docker: Docker;
  ctx: Ctx;
}
type Verb = Spec & { usage: string; purpose: string; examples?: string[]; run(call: Call, options: Options): Result };

const ago = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (seconds < 1) return 'Less than a second';
  if (seconds < 60) return plural(seconds, 'second');
  if (seconds < 120) return 'About a minute';
  if (seconds < 3600) return plural(Math.floor(seconds / 60), 'minute');
  if (seconds < 7200) return 'About an hour';
  if (seconds < 172_800) return plural(Math.floor(seconds / 3600), 'hour');
  const days = Math.floor(seconds / 86_400);
  return days < 14 ? plural(days, 'day') : days < 60 ? plural(Math.floor(days / 7), 'week') : plural(Math.floor(days / 30), 'month');
};
export const showSize = (mi: number): string => (mi >= 1000 ? `${(mi / 1000).toFixed(2)}GB` : mi >= 10 ? `${Math.round(mi)}MB` : mi > 0.05 ? `${mi.toFixed(1)}MB` : mi > 0 ? `${Math.max(1, Math.round(mi * 1000))}kB` : '0B');
const wait = ({ ctx }: Call, seconds: number) => {
  if (seconds > 0) ctx.session.advance(seconds * 1000);
};

export function statusOf(docker: Docker, box: Box): string {
  if (box.state === 'created') return 'Created';
  if (box.state === 'restarting') return `Restarting (${box.ended?.code ?? 1}) ${ago(docker.now - (box.ended?.at ?? docker.now))} ago`;
  if (box.state === 'exited') return `Exited (${box.ended?.code ?? 0}) ${ago(docker.now - (box.ended?.at ?? docker.now))} ago`;
  return `Up ${ago(docker.now - box.startedAt)}${box.state === 'paused' ? ' (Paused)' : box.health ? ` (${box.health.status === 'starting' ? 'health: starting' : box.health.status})` : ''}`;
}
export const portsOf = (box: Box): string => {
  if (box.state !== 'running' && box.state !== 'paused') return '';
  return [...box.spec.ports.map((port) => `0.0.0.0:${port.host}->${port.container}/tcp`), ...box.spec.image.ports.filter((port) => !box.spec.ports.some((entry) => entry.container === port)).map((port) => `${port}/tcp`)].join(', ');
};

/** `--format`: `{{.Names}}`, `{{.State.Status}}`, `{{json .Config}}`, `{{range .Mounts}}…{{end}}`. */
function format(template: string, value: unknown): string {
  try {
    return fill(template.replace(/\\t/g, '\t').replace(/\\n(?!")/g, '\n'), value, { json: (entry: unknown) => JSON.stringify(entry ?? null), join: (list: unknown[], by: string) => list.join(by) });
  } catch (error) {
    if (error instanceof TemplateError) throw new DockerError(`template parsing error: ${error.message}`);
    throw error;
  }
}

function formatted(template: string | undefined, rows: Record<string, unknown>[], columns: [head: string, key: string][]): string {
  if (template === 'json') return joined(rows.map((row) => JSON.stringify(row)));
  if (template !== undefined && !template.startsWith('table ')) return joined(rows.map((row) => format(template, row)));
  if (template !== undefined) {
    const keys = [...template.matchAll(/\{\{\s*\.(\w+)\s*\}\}/g)].map((match) => match[1]);
    return table([keys.map((key) => columns.find((column) => column[1] === key)?.[0] ?? key.toUpperCase()), ...rows.map((row) => keys.map((key) => String(row[key] ?? '')))]);
  }
  return table([columns.map(([head]) => head), ...rows.map((row) => columns.map(([, key]) => String(row[key] ?? '')))]);
}

// --- Containers --------------------------------------------------------------------------------------------

const RUN_VALUES = 'name publish|p env|e env-file volume|v mount network net network-alias restart memory|m cpus user|u workdir|w entrypoint hostname|h label|l health-cmd health-interval health-retries health-start-period health-timeout add-host cap-drop cap-add security-opt platform pull stop-timeout ulimit tmpfs log-driver log-opt gpus dns memory-swap pids-limit';
const RUN_BOOLS = 'detach|d interactive|i tty|t rm publish-all|P read-only init privileged no-healthcheck quiet|q';

/** `8080:80`, `127.0.0.1:8080:80`, or `80` alone for a random port. */
function readPort(text: string, docker: Docker): { host: number; container: number } {
  const parts = text.replace(/\/(tcp|udp)$/, '').split(':');
  const container = Number(parts.at(-1));
  if (!Number.isInteger(container) || container < 1 || container > 65_535) throw new DockerError(`docker: invalid containerPort: ${parts.at(-1)}\n\nRun 'docker run --help' for more information`);
  const host = parts.length > 1 ? Number(parts.at(-2)) : 32_768 + docker.boxes.size;
  if (!Number.isInteger(host)) throw new DockerError(`docker: invalid hostPort: ${parts.at(-2)}\n\nRun 'docker run --help' for more information`);
  return { host, container };
}

export function readMount(text: string, cwd: string): Mount {
  const [source, target, mode] = text.split(':');
  if (target === undefined) return { kind: 'volume', source: digest(`anonymous:${text}:${cwd}`), target: source, readOnly: false };
  if (/^[./~]/.test(source)) return { kind: 'bind', source: resolvePath(cwd, source.replace(/^~/, '/home/ops')), target, readOnly: mode === 'ro' };
  if (!/^[a-zA-Z0-9][\w.-]*$/.test(source)) throw new DockerError(`docker: Error response from daemon: create ${source}: "${source}" includes invalid characters for a local volume name, only "[a-zA-Z0-9][a-zA-Z0-9_.-]" are allowed. If you intended to pass a host directory, use absolute path`);
  return { kind: 'volume', source, target, readOnly: mode === 'ro' };
}

const readLongMount = (text: string, cwd: string): Mount => {
  const parts = Object.fromEntries(text.split(',').map((part) => part.split('=')));
  const target = parts.target ?? parts.dst ?? parts.destination;
  const source = parts.source ?? parts.src ?? '';
  if (!target) throw new DockerError('docker: invalid argument: mount target is required');
  if (parts.type === 'bind') {
    return { kind: 'bind', source: resolvePath(cwd, source), target, readOnly: 'readonly' in parts || 'ro' in parts };
  }
  return { kind: 'volume', source: source || digest(`anonymous:${target}`), target, readOnly: 'readonly' in parts };
};

export function readEnvFile(text: string): Record<string, string> {
  return Object.fromEntries(text.split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('#') && line.includes('=')).map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)]));
}

/** Makes sure an image is here. Returns what the client prints meanwhile. */
export function fetchImage(call: Call, ref: string, always = false): { image: Image; out: string } {
  const { docker } = call;
  const known = docker.find(ref);
  if (known && !always) return { image: known, out: '' };
  const { full, tag } = parseRef(ref);
  const missing = `Unable to find image '${full}' locally\n`;
  let pulled: ReturnType<Docker['pull']>;
  try {
    pulled = docker.pull(ref);
  } catch (error) {
    throw error instanceof DockerError && !known ? new DockerError(`${missing}docker: ${error.message}\n\nRun 'docker run --help' for more information`) : error;
  }
  const { image, seconds } = pulled;
  wait(call, seconds);
  const short = parseRef(ref).host === 'docker.io' ? `${image.repo.includes('/') ? '' : 'library/'}${image.repo}` : image.repo;
  return { image, out: `${known ? '' : missing}${tag}: Pulling from ${short.replace(`${PRIVATE_HOST}/`, '')}\n${image.layers.map((layer) => `${shortId(layer.id)}: Pull complete\n`).join('')}Digest: sha256:${image.id}\nStatus: Downloaded newer image for ${full}\n` };
}

function specOf(call: Call, options: Options, seed: string): { spec: ContainerSpec; pulled: string } {
  const { docker, ctx, lab } = call;
  const [ref, ...args] = options.rest;
  if (!ref) throw new DockerError("docker: 'docker run' requires at least 1 argument\n\nUsage:  docker run [OPTIONS] IMAGE [COMMAND] [ARG...]\n\nRun 'docker run --help' for more information");
  if (/[A-Z]/.test(ref.split(':')[0]) || ref.includes(' ')) throw new DockerError(`docker: invalid reference format${/[A-Z]/.test(ref) ? `: repository name (${ref.split(':')[0]}) must be lowercase` : ''}\n\nRun 'docker run --help' for more information`);
  const { image, out } = fetchImage(call, ref, options.value('pull') === 'always');
  const env: Record<string, string> = {};
  for (const file of options.list('env-file')) {
    const path = pathOf(ctx, file);
    if (!ctx.host.fs.exists(path)) throw new DockerError(`docker: open ${file}: no such file or directory\n\nRun 'docker run --help' for more information`);
    Object.assign(env, readEnvFile(ctx.host.fs.read(path)));
  }
  for (const entry of options.list('env')) env[entry.split('=')[0]] = entry.includes('=') ? entry.slice(entry.indexOf('=') + 1) : (lab.bastion.env[entry] ?? '');
  const user = options.value('user') ?? image.user;
  if (image.users && !/^\d+(:\d+)?$/.test(user) && !['root', 'nobody', ...image.users].includes(user.split(':')[0])) throw new DockerError(`docker: Error response from daemon: unable to find user ${user}: no matching entries in passwd file`);
  const network = options.value('network') ?? options.value('net') ?? 'bridge';
  docker.network(network);
  const restart = (options.value('restart') ?? 'no').split(':')[0] as ContainerSpec['restart'];
  if (!['no', 'always', 'unless-stopped', 'on-failure'].includes(restart)) throw new DockerError(`docker: Error response from daemon: invalid restart policy: unknown policy '${restart}'; use one of 'no', 'always', 'on-failure', or 'unless-stopped'`);
  if (options.has('rm') && restart !== 'no') throw new DockerError('docker: conflicting options: cannot specify both --restart and --rm');
  const test = options.value('health-cmd');
  const health: Health | null = options.has('no-healthcheck') ? null : test !== undefined ? healthOf(test, { interval: options.value('health-interval') ?? '30s', retries: options.value('health-retries') ?? '3', 'start-period': options.value('health-start-period') ?? '0s' }) : image.healthcheck ? (JSON.parse(image.healthcheck) as Health) : null;
  const entrypoint = options.value('entrypoint');
  const memory = options.value('memory');
  const memoryMi = memory === undefined ? null : /^\d+(\.\d+)?[bkmg]?$/i.test(memory) ? Number.parseFloat(memory) * ({ g: 1024, m: 1, k: 1 / 1024 }[memory.at(-1)?.toLowerCase() ?? ''] ?? 1 / 1_048_576) : memMi(memory);
  if (memoryMi !== null && memoryMi < 6) throw new DockerError('docker: Error response from daemon: Minimum memory limit allowed is 6MB');
  return {
    pulled: out,
    spec: {
      name: options.value('name') ?? petName(seed),
      ref,
      image,
      ...(args.length > 0 ? { args } : {}),
      ...(entrypoint !== undefined ? { entrypoint: entrypoint === '' ? [] : [entrypoint] } : {}),
      env,
      ports: [...options.list('publish').map((text) => readPort(text, docker)), ...(options.has('publish-all') ? image.ports.map((port, index) => ({ host: 32_768 + docker.boxes.size + index, container: port })) : [])],
      mounts: [...options.list('volume').map((text) => readMount(text, ctx.cwd)), ...options.list('mount').map((text) => readLongMount(text, ctx.cwd))],
      networks: new Map([[docker.network(network).name, options.list('network-alias')]]),
      restart,
      memoryMi,
      cpus: options.value('cpus') === undefined ? null : Number(options.value('cpus')),
      user: user.split(':')[0],
      workdir: options.value('workdir') ?? image.workdir,
      ...(options.value('hostname') ? { hostname: options.value('hostname') } : {}),
      labels: Object.fromEntries(options.list('label').map((entry) => [entry.split('=')[0], entry.split('=').slice(1).join('=')])),
      autoRemove: options.has('rm'),
      tty: options.has('tty'),
      stdin: options.has('interactive'),
      health,
    },
  };
}

const logText = (lines: Box['log']): string => lines.map((line) => `${line.text}\n`).join('');

/** Opens a shell in a container as a new layer of the terminal. */
function enter(box: Box, user: string, cwd: string, onLeave?: () => string): Result {
  return { effect: { type: 'push', frame: { host: box.host, user, cwd, via: 'su', ...(onLeave ? { onLeave } : {}) } } };
}

const run: Verb = {
  usage: 'run [OPTIONS] IMAGE [COMMAND] [ARG...]',
  purpose: 'Create and run a new container from an image',
  examples: ['docker run -d --name web -p 8080:80 nginx:1.29-alpine', 'docker run --rm -it alpine:3.23 sh', 'docker run -d --name db -e POSTGRES_PASSWORD=x -v data:/var/lib/postgresql postgres:18.1-alpine'],
  value: RUN_VALUES,
  bool: RUN_BOOLS,
  stopAtFirst: true,
  run(call, options) {
    const { docker, ctx, lab } = call;
    const { spec, pulled } = specOf(call, options, `${ctx.world.now}`);
    const box = docker.create(spec);
    try {
      docker.start(box);
    } catch (error) {
      return { out: options.has('detach') ? `${pulled}${box.id}\n` : pulled, err: `docker: ${(error as Error).message}\n\nRun 'docker run --help' for more information\n`, code: box.ended?.code === 127 ? 127 : 125 };
    }
    lab.world.facts.add(`docker:run:${spec.image.repo}`);
    if (options.has('detach')) return { out: `${pulled}${box.id}\n` };
    if (box.attached && ctx.tty && options.has('tty')) {
      return { out: pulled, ...enter(box, spec.user || 'root', spec.workdir, () => {
        if (box.state === 'running') docker.end(box, 0);
        return '';
      }) };
    }
    if (box.attached) {
      if (ctx.stdin !== null) {
        const result = docker.inside(box, ctx.stdin);
        docker.end(box, result.code ?? 0);
        return { ...result, out: pulled + (result.out ?? '') };
      }
      docker.end(box, 0);
      return { out: pulled };
    }
    for (let i = 0; i < (box.process ? 6 : 120) && box.state === 'running'; i++) ctx.session.advance(1000);
    const out = pulled + logText(box.log);
    if (box.state !== 'running') return { out, code: box.ended?.code ?? 0 };
    // In the foreground Ctrl+C reaches the program.
    docker.stop(box, 10);
    return { out: `${out}^C\n`, code: 130, note: L('Without `-d` a server holds the terminal until Ctrl+C, and Ctrl+C stops it. The lab pressed it for you after a few seconds.', 'Không có `-d`, server giữ terminal tới khi bạn nhấn Ctrl+C, và Ctrl+C sẽ dừng nó. Bài lab đã nhấn hộ bạn sau vài giây.') };
  },
};

const create: Verb = {
  ...run,
  usage: 'create [OPTIONS] IMAGE [COMMAND] [ARG...]',
  purpose: 'Create a new container without starting it',
  examples: [],
  run(call, options) {
    const { spec, pulled } = specOf(call, options, `${call.ctx.world.now}`);
    return { out: `${pulled}${call.docker.create(spec).id}\n` };
  },
};

const ps: Verb = {
  usage: 'ps [-a] [-q] [--filter KEY=VALUE] [--format TEMPLATE]',
  purpose: 'List containers',
  value: 'filter|f format last|n',
  bool: 'all|a quiet|q no-trunc latest|l size|s',
  run({ docker }, options) {
    const wanted = options.list('filter').map((entry) => entry.split(/=(.*)/s));
    const all = options.has('all') || wanted.some(([key]) => key === 'status') || options.has('latest');
    let boxes = [...docker.boxes.values()].reverse().filter((box) => all || box.state === 'running' || box.state === 'paused' || box.state === 'restarting');
    for (const [key, value] of wanted) boxes = boxes.filter((box) => (key === 'name' ? box.spec.name.includes(value) : key === 'status' ? box.state === value : key === 'ancestor' ? [parseRef(value).full, value].includes(parseRef(box.spec.ref).full) : key === 'label' ? box.spec.labels[value.split('=')[0]] !== undefined : key === 'network' ? box.spec.networks.has(value) : true));
    if (options.has('latest')) boxes = boxes.slice(0, 1);
    if (options.has('quiet')) return { out: joined(boxes.map((box) => (options.has('no-trunc') ? box.id : shortId(box.id)))) };
    const rows = boxes.map((box) => {
      const command = commandLine(box);
      return { ID: shortId(box.id), Image: box.spec.ref, Command: `"${command.length > 20 && !options.has('no-trunc') ? `${command.slice(0, 19)}…` : command}"`, CreatedAt: ago(docker.now - box.created), RunningFor: `${ago(docker.now - box.created)} ago`, Status: statusOf(docker, box), Ports: portsOf(box), Names: box.spec.name, State: box.state, Networks: [...box.spec.networks.keys()].join(',') };
    });
    return { out: formatted(options.value('format'), rows, [['CONTAINER ID', 'ID'], ['IMAGE', 'Image'], ['COMMAND', 'Command'], ['CREATED', 'RunningFor'], ['STATUS', 'Status'], ['PORTS', 'Ports'], ['NAMES', 'Names']]) };
  },
};

const logs: Verb = {
  usage: 'logs [-f] [--tail N] [-t] CONTAINER',
  purpose: 'Fetch the logs of a container',
  value: 'tail|n since until',
  bool: 'follow|f timestamps|t details',
  run({ docker, ctx, lab }, options) {
    const box = docker.box(one(options, 'logs'));
    lab.world.facts.add(`docker:logs:${box.spec.name}`);
    const show = (lines: Box['log']) => lines.map((line) => `${options.has('timestamps') ? `${new Date(line.at - 25_200_000).toISOString()} ` : ''}${line.text}\n`).join('');
    const tail = options.value('tail');
    const lines = tail === undefined || tail === 'all' ? box.log : box.log.slice(Math.max(0, box.log.length - Number(tail)));
    let out = show(lines);
    if (!options.has('follow') || box.state !== 'running') return { out };
    const from = docker.now;
    ctx.session.advance(30_000);
    out += show(box.log.filter((line) => line.at > from));
    return { out, note: L('The lab followed the log for 30 seconds. On a real terminal it would go on until Ctrl+C.', 'Bài lab đã theo dõi log 30 giây. Trên terminal thật, lệnh này chạy tới khi bạn nhấn Ctrl+C.') };
  },
};

function one(options: Options, name: string): string {
  const [first] = options.rest;
  if (first === undefined) throw new DockerError(`docker: 'docker ${name}' requires ${['stop', 'start', 'rm', 'kill', 'restart'].includes(name) ? 'at least 1 argument' : '1 argument'}\n\nUsage:  docker ${VERBS[name]?.usage ?? name}\n\nRun 'docker ${name} --help' for more information`);
  return first;
}

const SHELLS = /^(\/bin\/)?(sh|bash|ash)$/;
const exec: Verb = {
  usage: 'exec [-it] CONTAINER COMMAND [ARG...]',
  purpose: 'Execute a command in a running container',
  examples: ['docker exec -it web sh', 'docker exec db pg_isready'],
  value: 'env|e user|u workdir|w env-file',
  bool: 'interactive|i tty|t detach|d privileged',
  stopAtFirst: true,
  run({ docker, ctx, lab }, options) {
    const box = docker.box(one(options, 'exec'));
    const argv = options.rest.slice(1);
    if (argv.length === 0) throw new DockerError("docker: 'docker exec' requires at least 2 arguments\n\nUsage:  docker exec [OPTIONS] CONTAINER COMMAND [ARG...]");
    if (box.state !== 'running') throw new DockerError(`Error response from daemon: container ${box.id} is ${box.state === 'paused' ? 'paused' : 'not running'}`);
    const user = options.value('user') ?? (box.spec.user || 'root');
    const cwd = options.value('workdir') ?? box.spec.workdir;
    if (!ctx.session.locate({ ...ctx, host: box.host, user: 'root', cwd }, argv[0])) return { err: `OCI runtime exec failed: exec failed: unable to start container process: exec: "${argv[0]}": executable file not found in $PATH\n`, code: 127 };
    lab.world.facts.add(`docker:exec:${box.spec.name}`);
    if (SHELLS.test(argv[0]) && argv.length === 1) return options.has('tty') && ctx.tty ? enter(box, user, cwd) : ctx.stdin !== null ? docker.inside(box, ctx.stdin) : {};
    const inner: Ctx = { ...ctx, host: box.host, user, cwd, stdin: options.has('interactive') ? ctx.stdin : null, tty: options.has('tty') && ctx.tty, depth: ctx.depth + 1 };
    return SHELLS.test(argv[0]) && /^-\w*c$/.test(argv[1] ?? '') ? ctx.session.runScript(inner, argv[2] ?? '') : ctx.session.exec(inner, argv);
  },
};

/** The same work for every container that was named. */
const each = (usage: string, purpose: string, spec: Spec, work: (call: Call, box: Box, options: Options) => string | void): Verb => ({
  usage,
  purpose,
  ...spec,
  run(call, options) {
    const name = usage.split(' ')[0];
    one(options, name);
    let [out, err] = ['', ''];
    for (const word of options.rest) {
      try {
        out += `${work(call, call.docker.box(word), options) ?? word}\n`;
      } catch (error) {
        if (!(error instanceof DockerError)) throw error;
        err += `${error.message}\n`;
      }
    }
    return { out, err, code: err ? 1 : 0 };
  },
});

const stop = each('stop [-t SECONDS] CONTAINER...', 'Stop one or more running containers', { value: 'time|t signal|s' }, (call, box, options) => wait(call, call.docker.stop(box, Number(options.value('time') ?? 10))));
const start = each('start CONTAINER...', 'Start one or more stopped containers', { bool: 'attach|a interactive|i' }, (call, box) => call.docker.start(box));
const restart = each('restart CONTAINER...', 'Restart one or more containers', { value: 'time|t signal|s' }, (call, box, options) => {
  wait(call, call.docker.stop(box, Number(options.value('time') ?? 10)));
  call.docker.start(box);
});
const kill = each('kill [-s SIGNAL] CONTAINER...', 'Kill one or more running containers', { value: 'signal|s' }, (call, box) => {
  if (box.state !== 'running') throw new DockerError(`Error response from daemon: cannot kill container: ${box.spec.name}: container ${box.id} is not running`);
  box.stopped = true;
  call.docker.end(box, 137);
});
const rm = each('rm [-f] [-v] CONTAINER...', 'Remove one or more containers', { bool: 'force|f volumes|v link|l' }, (call, box, options) => {
  if (box.state === 'running' && !options.has('force')) throw new DockerError(`Error response from daemon: cannot remove container "${box.spec.name}": container is running: stop the container before removing or force remove`);
  call.docker.remove(box, options.has('volumes'));
});
const pause = each('pause CONTAINER...', 'Pause all processes within one or more containers', {}, (_call, box) => {
  if (box.state !== 'running') throw new DockerError(`Error response from daemon: container ${box.id} is not running`);
  box.state = 'paused';
});
const unpause = each('unpause CONTAINER...', 'Unpause all processes within one or more containers', {}, (_call, box) => {
  if (box.state !== 'paused') throw new DockerError(`Error response from daemon: Container ${box.id} is not paused`);
  box.state = 'running';
});
const waitFor = each('wait CONTAINER...', 'Block until one or more containers stop, then print their exit codes', {}, (call, box) => {
  for (let i = 0; i < 120 && box.state === 'running'; i++) call.ctx.session.advance(1000);
  return String(box.ended?.code ?? 0);
});

const rename: Verb = {
  usage: 'rename CONTAINER NEW_NAME',
  purpose: 'Rename a container',
  run({ docker }, options) {
    const box = docker.box(one(options, 'rename'));
    const [, name] = options.rest;
    if (!name) throw new DockerError("docker: 'docker rename' requires 2 arguments");
    box.spec.name = name;
    return {};
  },
};

const update: Verb = {
  usage: 'update [--memory M] [--cpus N] [--restart POLICY] CONTAINER...',
  purpose: 'Update configuration of one or more containers',
  value: 'memory|m cpus restart memory-swap',
  run({ docker }, options) {
    one(options, 'update');
    for (const name of options.rest) {
      const { spec } = docker.box(name);
      const memory = options.value('memory');
      if (memory) spec.memoryMi = Number.parseFloat(memory) * (/g$/i.test(memory) ? 1024 : 1);
      if (options.value('cpus')) spec.cpus = Number(options.value('cpus'));
      if (options.value('restart')) spec.restart = options.value('restart') as ContainerSpec['restart'];
    }
    return { out: joined(options.rest) };
  },
};

const usageOf = (box: Box) => {
  const { process } = box;
  return process ? { cpu: process.app.cpu(process), memory: process.app.memory(process) } : { cpu: 0, memory: box.state === 'running' ? 1 : 0 };
};
const stats: Verb = {
  usage: 'stats [--no-stream] [CONTAINER...]',
  purpose: 'Display a live stream of container(s) resource usage statistics',
  value: 'format',
  bool: 'no-stream all|a no-trunc',
  run({ docker }, options) {
    const boxes = options.rest.length > 0 ? options.rest.map((name) => docker.box(name)) : [...docker.boxes.values()].filter((box) => box.state === 'running');
    const rows = boxes.map((box) => {
      const { cpu, memory } = usageOf(box);
      const limit = box.spec.memoryMi ?? 15_920;
      return { ID: shortId(box.id), Name: box.spec.name, CPUPerc: `${(cpu / 10).toFixed(2)}%`, MemUsage: `${memory.toFixed(1)}MiB / ${limit >= 1024 ? `${(limit / 1024).toFixed(2)}GiB` : `${Math.round(limit)}MiB`}`, MemPerc: `${((memory / limit) * 100).toFixed(2)}%`, NetIO: '4.1kB / 2.6kB', BlockIO: '0B / 0B', PIDs: box.state === 'running' ? '7' : '0' };
    });
    return { out: formatted(options.value('format'), rows, [['CONTAINER ID', 'ID'], ['NAME', 'Name'], ['CPU %', 'CPUPerc'], ['MEM USAGE / LIMIT', 'MemUsage'], ['MEM %', 'MemPerc'], ['NET I/O', 'NetIO'], ['BLOCK I/O', 'BlockIO'], ['PIDS', 'PIDs']]) };
  },
};

const top: Verb = {
  usage: 'top CONTAINER',
  purpose: 'Display the running processes of a container',
  run({ docker }, options) {
    const box = docker.box(one(options, 'top'));
    if (box.state !== 'running') throw new DockerError(`Error response from daemon: container ${box.id} is not running`);
    return { out: table([['UID', 'PID', 'PPID', 'TIME', 'CMD'], [box.spec.user || 'root', '20481', '20460', '00:00:01', commandLine(box)]]) };
  },
};

const port: Verb = {
  usage: 'port CONTAINER [PRIVATE_PORT]',
  purpose: 'List port mappings or a specific mapping for the container',
  run({ docker }, options) {
    const box = docker.box(one(options, 'port'));
    return { out: joined(box.spec.ports.filter((entry) => !options.rest[1] || Number.parseInt(options.rest[1], 10) === entry.container).map((entry) => (options.rest[1] ? `0.0.0.0:${entry.host}` : `${entry.container}/tcp -> 0.0.0.0:${entry.host}`))) };
  },
};

const cp: Verb = {
  usage: 'cp CONTAINER:SRC_PATH DEST_PATH | cp SRC_PATH CONTAINER:DEST_PATH',
  purpose: 'Copy files/folders between a container and the local filesystem',
  bool: 'archive|a follow-link|L quiet|q',
  run({ docker, ctx }, options) {
    const [from, to] = options.rest;
    if (!from || !to) throw new DockerError("docker: 'docker cp' requires 2 arguments\n\nUsage:  docker cp CONTAINER:SRC_PATH DEST_PATH\n        docker cp SRC_PATH CONTAINER:DEST_PATH");
    const read = (text: string) => {
      const at = text.indexOf(':');
      const box = at > 0 ? docker.box(text.slice(0, at)) : null;
      return { box, fs: (box?.host ?? ctx.host).fs, path: box ? resolvePath('/', text.slice(at + 1)) : pathOf(ctx, text) };
    };
    const [source, target] = [read(from), read(to)];
    if ((source.box === null) === (target.box === null)) throw new DockerError('copying between containers is not supported');
    if (!source.fs.exists(source.path)) throw new DockerError(source.box ? `Error response from daemon: Could not find the file ${source.path} in container ${source.box.spec.name}` : `lstat ${source.path}: no such file or directory`);
    const into = target.fs.exists(target.path) && target.fs.stat(target.path).type === 'dir' ? `${target.path.replace(/\/$/, '')}/${source.path.split('/').pop()}` : target.path;
    let bytes = 0;
    const copy = (node: FsNode, path: string) => {
      if (node.type === 'dir') {
        target.fs.seed({ [path]: { dir: true, owner: target.box ? 'root' : 'ops' } });
        for (const [name, child] of node.entries) copy(child, `${path}/${name}`);
      } else {
        bytes += sizeOf(node);
        target.fs.seed({ [path]: { content: node.content, owner: target.box ? 'root' : 'ops', mode: node.mode, mtime: ctx.world.now } });
      }
    };
    copy(source.fs.stat(source.path), into);
    return { err: `Successfully copied ${human(bytes)}B to ${to}\n` };
  },
};

const diff: Verb = {
  usage: 'diff CONTAINER',
  purpose: "Inspect changes to files or directories on a container's filesystem",
  run({ docker }, options) {
    const box = docker.box(one(options, 'diff'));
    return { out: joined(changesOf(box).map(([path, node]) => `${box.spec.image.files[path] === undefined ? 'A' : 'C'} ${path}${node ? '' : ''}`)) };
  },
};
const changesOf = (box: Box): [string, FsNode][] => [...box.host.fs.walk('/', { name: 'root', uid: 0, groups: [] })].filter(([path, node]) => node.type === 'file' && !node.content.startsWith('\u007fELF:') && !/^\/(etc\/(hosts|hostname|resolv\.conf|passwd|group|shadow|sudoers)|var\/log\/auth)/.test(path) && !box.spec.mounts.some((mount) => path.startsWith(`${mount.target}/`)) && box.spec.image.files[path] !== node.content);

const commit: Verb = {
  usage: 'commit CONTAINER [REPOSITORY[:TAG]]',
  purpose: "Create a new image from a container's changes",
  value: 'message|m author|a change|c',
  run({ docker }, options) {
    const box = docker.box(one(options, 'commit'));
    const { full, repo, tag } = parseRef(options.rest[1] ?? `${box.spec.image.repo}:committed`);
    const changes = changesOf(box);
    const id = digest(`commit:${box.id}:${docker.now}`);
    const image: Image = { ...box.spec.image, repo, tag, id, created: docker.now, files: { ...box.spec.image.files, ...Object.fromEntries(changes.map(([path, node]) => [path, node.type === 'file' ? node.content : ''])) }, layers: [...box.spec.image.layers, { id: digest(`layer:${id}`), by: commandLine(box), sizeMi: 0.1 }] };
    docker.images.set(full, image);
    return { out: `sha256:${id}\n` };
  },
};

// --- Images -----------------------------------------------------------------------------------------------------

const images: Verb = {
  usage: 'images [REPOSITORY[:TAG]] [-a] [-q] [--format TEMPLATE]',
  purpose: 'List images',
  value: 'filter|f format',
  bool: 'all|a quiet|q no-trunc digests',
  run({ docker }, options) {
    const [wanted] = options.rest;
    const found = [...docker.images].filter(([name, image]) => !wanted || image.repo === parseRef(wanted).repo && (!wanted.includes(':') || name === parseRef(wanted).full)).sort((a, b) => b[1].created - a[1].created).filter(([, image]) => !options.list('filter').includes('dangling=true') || image.repo === '<none>');
    if (options.has('quiet')) return { out: joined([...new Set(found.map(([, image]) => shortId(image.id)))]) };
    return { out: formatted(options.value('format'), found.map(([, image]) => ({ Repository: image.repo, Tag: image.tag, ID: shortId(image.id), CreatedSince: `${ago(docker.now - image.created)} ago`, Size: showSize(image.sizeMi) })), [['REPOSITORY', 'Repository'], ['TAG', 'Tag'], ['IMAGE ID', 'ID'], ['CREATED', 'CreatedSince'], ['SIZE', 'Size']]) };
  },
};

const rmi: Verb = {
  usage: 'rmi [-f] IMAGE...',
  purpose: 'Remove one or more images',
  bool: 'force|f no-prune',
  run({ docker }, options) {
    one(options, 'rmi');
    let [out, err] = ['', ''];
    for (const ref of options.rest) {
      const image = docker.find(ref);
      const user = image && [...docker.boxes.values()].find((box) => box.spec.image.id === image.id);
      if (!image) err += `Error response from daemon: No such image: ${parseRef(ref).full}\n`;
      else if (user && docker.tagsOf(image).length === 1 && !(options.has('force') && user.state !== 'running')) err += `Error response from daemon: conflict: unable to remove repository reference "${ref}" (must force) - container ${shortId(user.id)} is using its referenced image ${shortId(image.id)}\n`;
      else {
        const names = docker.images.has(parseRef(ref).full) ? [parseRef(ref).full] : docker.tagsOf(image);
        if (names.length > 1 && !options.has('force')) err += `Error response from daemon: conflict: unable to delete ${shortId(image.id)} (must be forced) - image is referenced in multiple repositories\n`;
        else {
          for (const name of names) {
            docker.images.delete(name);
            out += `Untagged: ${name}\n`;
          }
          if (docker.tagsOf(image).length === 0) out += `Deleted: sha256:${image.id}\n`;
        }
      }
    }
    return { out, err, code: err ? 1 : 0 };
  },
};

const history: Verb = {
  usage: 'history [--no-trunc] IMAGE',
  purpose: 'Show the history of an image',
  value: 'format',
  bool: 'no-trunc quiet|q human|H',
  run({ docker, lab }, options) {
    const ref = one(options, 'history');
    const image = docker.find(ref);
    if (!image) throw new DockerError(`Error response from daemon: No such image: ${parseRef(ref).full}`);
    lab.world.facts.add(`docker:history:${image.repo}`);
    const short = (text: string) => (options.has('no-trunc') || text.length <= 60 ? text : `${text.slice(0, 57)}...`);
    return { out: table([['IMAGE', 'CREATED', 'CREATED BY', 'SIZE'], ...[...image.layers].reverse().map((layer, index) => [index === 0 ? shortId(image.id) : '<missing>', `${ago(docker.now - (layer.created ?? image.created))} ago`, short(layer.by), showSize(layer.sizeMi)])]) };
  },
};

const tag: Verb = {
  usage: 'tag SOURCE_IMAGE[:TAG] TARGET_IMAGE[:TAG]',
  purpose: 'Create a tag TARGET_IMAGE that refers to SOURCE_IMAGE',
  run({ docker }, options) {
    const [from, to] = options.rest;
    if (!from || !to) throw new DockerError("docker: 'docker tag' requires 2 arguments\n\nUsage:  docker tag SOURCE_IMAGE[:TAG] TARGET_IMAGE[:TAG]");
    const image = docker.find(from);
    if (!image) throw new DockerError(`Error response from daemon: No such image: ${parseRef(from).full}`);
    const { full, repo, tag: name } = parseRef(to);
    if (/[A-Z]/.test(repo)) throw new DockerError(`Error parsing reference: "${to}" is not a valid repository/tag: invalid reference format: repository name must be lowercase`);
    docker.images.set(full, { ...image, repo, tag: name });
    return {};
  },
};

const push: Verb = {
  usage: 'push NAME[:TAG]',
  purpose: 'Upload an image to a registry',
  bool: 'all-tags|a quiet|q',
  run(call, options) {
    const { docker, lab } = call;
    const ref = one(options, 'push');
    const { full, host, repo, tag: name } = parseRef(ref);
    const image = docker.images.get(full);
    const place = host === 'docker.io' ? `docker.io/${repo.includes('/') ? '' : 'library/'}${repo}` : repo;
    if (!image) throw new DockerError(`The push refers to repository [${place}]\nAn image does not exist locally with the tag: ${repo}`);
    const head = `The push refers to repository [${place}]\n`;
    if (host !== PRIVATE_HOST) return { out: head, err: host === 'docker.io' ? 'push access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed\n' : `failed to do request: Head "https://${host}/v2/": dial tcp: lookup ${host}: no such host\n`, code: 1 };
    if (docker.loginFor(host) !== `${REGISTRY_USER.name}:${REGISTRY_USER.password}`) return { out: `${head}${image.layers.map((layer) => `${shortId(layer.id)}: Waiting\n`).join('')}`, err: 'no basic auth credentials\n', code: 1 };
    let sent = 0;
    const out = image.layers.map((layer) => {
      if (docker.registry.layers.has(layer.id)) return `${shortId(layer.id)}: Layer already exists\n`;
      sent += layer.sizeMi;
      return `${shortId(layer.id)}: Pushed\n`;
    }).reverse().join('');
    docker.registry.store({ ...image, repo, tag: name });
    wait(call, Math.ceil(sent / 40));
    lab.world.facts.add(`docker:push:${full}`);
    return { out: `${head}${out}${name}: digest: sha256:${image.id} size: ${856 + image.layers.length * 158}\n` };
  },
};

const pull: Verb = {
  usage: 'pull NAME[:TAG]',
  purpose: 'Download an image from a registry',
  value: 'platform',
  bool: 'all-tags|a quiet|q',
  run(call, options) {
    const ref = one(options, 'pull');
    const known = call.docker.find(ref);
    const { full, host, repo, tag: name } = parseRef(ref);
    const place = `${host === 'docker.io' ? `docker.io/${repo.includes('/') ? '' : 'library/'}` : ''}${full}`;
    if (known) {
      const answer = call.docker.pull(ref);
      if (answer.image.id === known.id) return { out: `${ref.includes(':') ? '' : 'Using default tag: latest\n'}${name}: Pulling from ${host === 'docker.io' && !repo.includes('/') ? 'library/' : ''}${repo}\nDigest: sha256:${known.id}\nStatus: Image is up to date for ${full}\n${place}\n` };
    }
    const { out } = fetchImage(call, ref, true);
    return { out: `${ref.includes(':') ? '' : 'Using default tag: latest\n'}${out.replace(/^Unable to find.*\n/, '')}${place}\n` };
  },
};

const login: Verb = {
  usage: 'login [-u USER] [--password-stdin | -p PASSWORD] [SERVER]',
  purpose: 'Authenticate to a registry',
  examples: [`echo $PASSWORD | docker login -u deployer --password-stdin ${PRIVATE_HOST}`],
  value: 'username|u password|p',
  bool: 'password-stdin',
  run({ ctx, lab }, options) {
    const server = options.rest[0] ?? 'docker.io';
    const finish = (user: string, password: string): Result => {
      if (server !== PRIVATE_HOST || user !== REGISTRY_USER.name || password.trim() !== REGISTRY_USER.password) return failure(`Error response from daemon: Get "https://${server}/v2/": unauthorized: incorrect username or password`);
      const path = '/home/ops/.docker/config.json';
      const { fs } = lab.bastion;
      const before = fs.exists(path) ? (JSON.parse(fs.read(path)) as { auths?: Record<string, unknown> }) : {};
      fs.seed({ '/home/ops/.docker': { dir: true, owner: 'ops', mode: 0o700 }, [path]: { content: `${JSON.stringify({ auths: { ...before.auths, [server]: { auth: btoa(`${user}:${password.trim()}`) } } }, null, 2)}\n`, owner: 'ops', mode: 0o600, mtime: ctx.world.now } });
      lab.world.facts.add('docker:login');
      return { out: 'Login Succeeded\n', ...(options.has('password') ? { err: 'WARNING! Using --password via the CLI is insecure. Use --password-stdin.\n' } : {}) };
    };
    const askPassword = (user: string): Result => (options.has('password-stdin') ? (ctx.stdin === null ? failure('the --password-stdin flag needs a password on standard input') : finish(user, ctx.stdin)) : options.value('password') !== undefined ? finish(user, options.value('password') ?? '') : { effect: { type: 'ask', prompt: 'Password: ', secret: true, then: (answer) => finish(user, answer) } });
    const user = options.value('username');
    if (user !== undefined) return askPassword(user);
    return ctx.tty ? { effect: { type: 'ask', prompt: 'Username: ', secret: false, then: askPassword } } : failure('Error: Cannot perform an interactive login from a non TTY device');
  },
};
const logout: Verb = {
  usage: 'logout [SERVER]',
  purpose: 'Log out from a registry',
  run({ lab }, options) {
    const server = options.rest[0] ?? 'docker.io';
    const path = '/home/ops/.docker/config.json';
    if (lab.bastion.fs.exists(path)) {
      const config = JSON.parse(lab.bastion.fs.read(path)) as { auths: Record<string, unknown> };
      lab.bastion.fs.seed({ [path]: { content: `${JSON.stringify({ auths: Object.fromEntries(Object.entries(config.auths).filter(([name]) => name !== server)) }, null, 2)}\n`, owner: 'ops', mode: 0o600 } });
    }
    return { out: `Removing login credentials for ${server}\n` };
  },
};

const buildVerb: Verb = {
  usage: 'build -t NAME:TAG [-f FILE] [--target STAGE] [--build-arg KEY=VALUE] [--no-cache] PATH',
  purpose: 'Build an image from a Dockerfile',
  examples: ['docker build -t notify:0.3.0 notify', 'docker build -t notify:0.3.0 --target build .'],
  value: 'tag|t file|f target build-arg label platform progress cache-from cache-to output|o secret network',
  bool: 'no-cache pull quiet|q load push check',
  run({ lab, docker, ctx }, options) {
    const [path] = options.rest;
    if (path === undefined) throw new DockerError("ERROR: docker: 'docker buildx build' requires 1 argument\n\nUsage:  docker buildx build [OPTIONS] PATH | URL | -");
    const context = pathOf(ctx, path);
    const file = options.value('file');
    const built = build(lab, docker, { context, dockerfile: file ? pathOf(ctx, file) : `${context.replace(/\/$/, '')}/Dockerfile`, tags: options.list('tag'), buildArgs: Object.fromEntries(options.list('build-arg').map((entry) => [entry.split('=')[0], entry.split('=').slice(1).join('=')])), labels: Object.fromEntries(options.list('label').map((entry) => [entry.split('=')[0], entry.split('=').slice(1).join('=')])), ...(options.value('target') ? { target: options.value('target') } : {}), noCache: options.has('no-cache') });
    lab.world.facts.add('docker:build');
    return options.has('quiet') ? { out: `sha256:${built.image.id}\n` } : { err: '', out: built.out };
  },
};

// --- Networks, volumes, system ----------------------------------------------------------------------------------------------

const inspectBox = (docker: Docker, box: Box) => ({
  Id: box.id,
  Created: new Date(box.created - 25_200_000).toISOString(),
  Path: commandLine(box).split(' ')[0],
  Args: commandLine(box).split(' ').slice(1),
  State: { Status: box.state, Running: box.state === 'running', Paused: box.state === 'paused', Restarting: box.state === 'restarting', OOMKilled: box.ended?.oom ?? false, Dead: false, Pid: box.state === 'running' ? 20_481 : 0, ExitCode: box.ended?.code ?? 0, Error: '', StartedAt: box.startedAt ? new Date(box.startedAt - 25_200_000).toISOString() : '0001-01-01T00:00:00Z', FinishedAt: box.ended ? new Date(box.ended.at - 25_200_000).toISOString() : '0001-01-01T00:00:00Z', ...(box.health ? { Health: { Status: box.health.status, FailingStreak: box.health.fails } } : {}) },
  Image: `sha256:${box.spec.image.id}`,
  Name: `/${box.spec.name}`,
  RestartCount: box.restarts,
  HostConfig: { NetworkMode: [...box.spec.networks.keys()][0], RestartPolicy: { Name: box.spec.restart, MaximumRetryCount: 0 }, AutoRemove: box.spec.autoRemove, Memory: Math.round((box.spec.memoryMi ?? 0) * 1_048_576), NanoCpus: (box.spec.cpus ?? 0) * 1e9, PortBindings: Object.fromEntries(box.spec.ports.map((entry) => [`${entry.container}/tcp`, [{ HostIp: '', HostPort: String(entry.host) }]])) },
  Mounts: box.spec.mounts.map((mount) => ({ Type: mount.kind, ...(mount.kind === 'volume' ? { Name: mount.source } : {}), Source: mount.kind === 'volume' ? `/var/lib/docker/volumes/${mount.source}/_data` : mount.source, Destination: mount.target, RW: !mount.readOnly })),
  Config: { Hostname: box.host.name, User: box.spec.user === 'root' ? '' : box.spec.user, Env: Object.entries(box.host.env).map(([key, value]) => `${key}=${value}`), Cmd: box.spec.args ?? box.spec.image.cmd, Image: box.spec.ref, WorkingDir: box.spec.workdir, Entrypoint: box.spec.entrypoint ?? box.spec.image.entrypoint, Labels: { ...box.spec.image.labels, ...box.spec.labels } },
  NetworkSettings: { Ports: Object.fromEntries(box.spec.ports.map((entry) => [`${entry.container}/tcp`, [{ HostIp: '0.0.0.0', HostPort: String(entry.host) }]])), Networks: Object.fromEntries([...box.spec.networks].map(([name, aliases]) => [name, { Aliases: aliases, NetworkID: docker.networks.get(name)?.id ?? '', Gateway: `172.${docker.networks.get(name)?.subnet ?? 17}.0.1`, IPAddress: box.state === 'running' ? (box.ips.get(name) ?? '') : '' }])) },
});
const inspectImage = (docker: Docker, image: Image) => ({ Id: `sha256:${image.id}`, RepoTags: docker.tagsOf(image), Created: new Date(image.created - 25_200_000).toISOString(), Config: { User: image.user === 'root' ? '' : image.user, ExposedPorts: Object.fromEntries(image.ports.map((entry) => [`${entry}/tcp`, {}])), Env: Object.entries(image.env).map(([key, value]) => `${key}=${value}`), Cmd: image.cmd, WorkingDir: image.workdir, Entrypoint: image.entrypoint, Labels: image.labels ?? {}, ...(image.healthcheck ? { Healthcheck: JSON.parse(image.healthcheck) as unknown } : {}) }, Architecture: 'amd64', Os: 'linux', Size: Math.round(image.sizeMi * 1_000_000), RootFS: { Type: 'layers', Layers: image.layers.map((layer) => `sha256:${layer.id}`) } });
const inspectNetwork = (docker: Docker, name: string) => {
  const network = docker.network(name);
  return { Name: network.name, Id: network.id, Scope: 'local', Driver: network.name === 'host' ? 'host' : network.name === 'none' ? 'null' : 'bridge', IPAM: { Config: [{ Subnet: `172.${network.subnet}.0.0/16`, Gateway: `172.${network.subnet}.0.1` }] }, Containers: Object.fromEntries([...docker.boxes.values()].filter((box) => box.state === 'running' && box.spec.networks.has(network.name)).map((box) => [box.id, { Name: box.spec.name, IPv4Address: `${box.ips.get(network.name)}/16` }])), Labels: network.labels };
};
const inspectVolume = (docker: Docker, name: string) => {
  const volume = docker.volumes.get(name);
  if (!volume) throw new DockerError(`Error response from daemon: get ${name}: no such volume`);
  return { CreatedAt: new Date(volume.created - 25_200_000).toISOString(), Driver: 'local', Labels: volume.labels, Mountpoint: `/var/lib/docker/volumes/${name}/_data`, Name: name, Scope: 'local' };
};

const show = (values: unknown[], template: string | undefined): Result => ({ out: template ? joined(values.map((value) => format(template, value))) : `${JSON.stringify(values, null, 4)}\n` });

const inspect: Verb = {
  usage: 'inspect [--format TEMPLATE] NAME...',
  purpose: 'Return low-level information on Docker objects',
  examples: ["docker inspect --format '{{.State.OOMKilled}}' api", "docker inspect -f '{{json .Mounts}}' db"],
  value: 'format|f type',
  bool: 'size|s',
  run({ docker, lab }, options) {
    one(options, 'inspect');
    const values = options.rest.map((name) => {
      lab.world.facts.add(`docker:inspect:${name}`);
      try {
        return inspectBox(docker, docker.box(name));
      } catch {
        const image = docker.find(name);
        if (image) return inspectImage(docker, image);
        if (docker.networks.has(name)) return inspectNetwork(docker, name);
        if (docker.volumes.has(name)) return inspectVolume(docker, name);
        throw new DockerError(`[]\nError: No such object: ${name}`);
      }
    });
    return show(values, options.value('format'));
  },
};

const network: Verb = {
  usage: 'network create|ls|rm|connect|disconnect|inspect|prune [NAME] [CONTAINER]',
  purpose: 'Manage networks',
  examples: ['docker network create shop', 'docker network connect shop api'],
  value: 'driver|d subnet label alias format|f filter ip',
  bool: 'force quiet|q internal attachable',
  run({ docker }, options) {
    const [verb = 'ls', name, member] = options.rest;
    switch (verb) {
      case 'ls':
      case 'list':
        return { out: table([['NETWORK ID', 'NAME', 'DRIVER', 'SCOPE'], ...[...docker.networks.values()].map((entry) => [shortId(entry.id), entry.name, entry.name === 'host' ? 'host' : entry.name === 'none' ? 'null' : 'bridge', 'local'])]) };
      case 'create':
        if (!name) throw new DockerError("docker: 'docker network create' requires 1 argument");
        return { out: `${docker.addNetwork(name).id}\n` };
      case 'rm':
      case 'remove': {
        const found = docker.network(name ?? '');
        if (['bridge', 'host', 'none'].includes(found.name)) throw new DockerError(`Error response from daemon: ${found.name} is a pre-defined network and cannot be removed`);
        const used = [...docker.boxes.values()].find((box) => box.state === 'running' && box.spec.networks.has(found.name));
        if (used) throw new DockerError(`Error response from daemon: error while removing network: network ${found.name} has active endpoints (name:"${used.spec.name}" id:"${shortId(used.id)}")`);
        docker.networks.delete(found.name);
        return { out: `${name}\n` };
      }
      case 'connect':
        docker.join(docker.box(member ?? ''), name ?? '', options.list('alias'));
        return {};
      case 'disconnect': {
        const box = docker.box(member ?? '');
        if (!box.spec.networks.delete(docker.network(name ?? '').name)) throw new DockerError(`Error response from daemon: container ${box.id} is not connected to network ${name}`);
        box.ips.delete(name ?? '');
        return {};
      }
      case 'inspect':
        return show([inspectNetwork(docker, name ?? '')], options.value('format'));
      case 'prune': {
        const idle = [...docker.networks.keys()].filter((entry) => !['bridge', 'host', 'none'].includes(entry) && ![...docker.boxes.values()].some((box) => box.spec.networks.has(entry)));
        for (const entry of idle) docker.networks.delete(entry);
        return { out: idle.length > 0 ? `Deleted Networks:\n${joined(idle)}` : '' };
      }
      default:
        throw new DockerError(`docker: unknown command: docker network ${verb}\n\nRun 'docker network --help' for more information`);
    }
  },
};

const volume: Verb = {
  usage: 'volume create|ls|rm|inspect|prune [NAME]',
  purpose: 'Manage volumes',
  value: 'driver|d label name format|f filter opt|o',
  bool: 'force all|a quiet|q',
  run({ docker }, options) {
    const [verb = 'ls', name] = options.rest;
    const usedBy = (entry: string) => [...docker.boxes.values()].filter((box) => box.spec.mounts.some((mount) => mount.kind === 'volume' && mount.source === entry));
    switch (verb) {
      case 'ls':
      case 'list':
        return { out: options.has('quiet') ? joined([...docker.volumes.keys()]) : table([['DRIVER', 'VOLUME NAME'], ...[...docker.volumes.keys()].map((entry) => ['local', entry])]) };
      case 'create':
        return { out: `${docker.volume(name ?? digest(`volume:${docker.now}`)).name}\n` };
      case 'rm':
      case 'remove': {
        inspectVolume(docker, name ?? '');
        const users = usedBy(name);
        if (users.length > 0) throw new DockerError(`Error response from daemon: remove ${name}: volume is in use - [${users.map((box) => box.id).join(', ')}]`);
        docker.volumes.delete(name);
        return { out: `${name}\n` };
      }
      case 'inspect':
        return show([inspectVolume(docker, name ?? '')], options.value('format'));
      case 'prune': {
        const idle = [...docker.volumes.keys()].filter((entry) => usedBy(entry).length === 0 && (options.has('all') || /^[0-9a-f]{64}$/.test(entry)));
        for (const entry of idle) docker.volumes.delete(entry);
        return { out: `${idle.length > 0 ? `Deleted Volumes:\n${joined(idle)}\n` : ''}Total reclaimed space: 0B\n` };
      }
      default:
        throw new DockerError(`docker: unknown command: docker volume ${verb}\n\nRun 'docker volume --help' for more information`);
    }
  },
};

/** Images nobody needs: without a tag, or with `all` those without a container. */
function pruneImages(docker: Docker, all: boolean): { names: string[]; freed: number } {
  const used = new Set([...docker.boxes.values()].map((box) => box.spec.image.id));
  const names = [...docker.images].filter(([, image]) => !used.has(image.id) && (all || image.repo === '<none>')).map(([name]) => name);
  const before = docker.bytes();
  for (const name of names) docker.images.delete(name);
  return { names, freed: before - docker.bytes() };
}

const system: Verb = {
  usage: 'system df | system prune [-a] [--volumes] [-f]',
  purpose: 'Show disk usage and remove unused data',
  value: 'filter format',
  bool: 'all|a force|f volumes verbose|v',
  run({ docker, ctx }, options) {
    const [verb = 'df'] = options.rest;
    const boxes = [...docker.boxes.values()];
    if (verb === 'df') {
      const used = new Set(boxes.map((box) => box.spec.image.id));
      const kinds = new Map([...docker.images.values()].map((image) => [image.id, image]));
      const idle = [...kinds.values()].filter((image) => !used.has(image.id)).reduce((sum, image) => sum + image.sizeMi, 0);
      const total = docker.bytes() / 1_048_576;
      return { out: table([['TYPE', 'TOTAL', 'ACTIVE', 'SIZE', 'RECLAIMABLE'], ['Images', String(kinds.size), String([...kinds.keys()].filter((id) => used.has(id)).length), showSize(total), `${showSize(Math.min(total, idle))} (${total === 0 ? 0 : Math.round((Math.min(total, idle) / total) * 100)}%)`], ['Containers', String(boxes.length), String(boxes.filter((box) => box.state === 'running').length), showSize(boxes.length * 0.1), showSize(boxes.filter((box) => box.state !== 'running').length * 0.1)], ['Local Volumes', String(docker.volumes.size), String([...docker.volumes.keys()].filter((name) => boxes.some((box) => box.spec.mounts.some((mount) => mount.source === name))).length), showSize(docker.volumes.size * 48), '0B'], ['Build Cache', String(docker.cache.size), '0', showSize(docker.cache.size * 6), showSize(docker.cache.size * 6)]]) };
    }
    if (verb !== 'prune') throw new DockerError(`docker: unknown command: docker system ${verb}`);
    const warning = `WARNING! This will remove:\n  - all stopped containers\n  - all networks not used by at least one container\n${options.has('volumes') ? '  - all anonymous volumes not used by at least one container\n' : ''}  - ${options.has('all') ? 'all images without at least one container associated to them' : 'all dangling images'}\n  - unused build cache\n\n`;
    const work = (): Result => {
      const gone = boxes.filter((box) => box.state === 'exited' || box.state === 'created');
      for (const box of gone) docker.remove(box);
      for (const name of [...docker.networks.keys()]) if (!['bridge', 'host', 'none'].includes(name) && ![...docker.boxes.values()].some((box) => box.spec.networks.has(name))) docker.networks.delete(name);
      const { names, freed } = pruneImages(docker, options.has('all'));
      const cache = docker.cache.size * 6;
      docker.cache.clear();
      return { out: `${gone.length > 0 ? `Deleted Containers:\n${joined(gone.map((box) => box.id))}\n` : ''}${names.length > 0 ? `Deleted Images:\n${joined(names.map((name) => `untagged: ${name}`))}\n` : ''}Total reclaimed space: ${showSize(freed / 1_048_576 + cache)}\n` };
    };
    return confirm(ctx, options.has('force'), warning, work);
  },
};

const confirm = (ctx: Ctx, force: boolean, warning: string, work: () => Result): Result => (force || !ctx.tty ? work() : { out: warning, effect: { type: 'ask', prompt: 'Are you sure you want to continue? [y/N] ', secret: false, then: (answer) => (/^y/i.test(answer) ? work() : {}) } });

const image: Verb = {
  usage: 'image ls|rm|inspect|history|prune|build|pull|push|tag',
  purpose: 'Manage images',
  stopAtFirst: true,
  run(call, options) {
    const [verb = 'ls', ...rest] = options.rest;
    if (verb === 'prune') {
      const { names, freed } = pruneImages(call.docker, rest.includes('-a') || rest.includes('--all') || rest.some((word) => /^-\w*a/.test(word)));
      return { out: `${names.length > 0 ? `Deleted Images:\n${joined(names.map((name) => `untagged: ${name}`))}\n` : ''}Total reclaimed space: ${showSize(freed / 1_048_576)}\n` };
    }
    return dispatch(call, [({ ls: 'images', list: 'images', rm: 'rmi', remove: 'rmi' } as Record<string, string>)[verb] ?? verb, ...rest]);
  },
};
const container: Verb = {
  usage: 'container ls|run|stop|start|rm|logs|exec|inspect|prune …',
  purpose: 'Manage containers',
  stopAtFirst: true,
  run(call, options) {
    const [verb = 'ls', ...rest] = options.rest;
    if (verb === 'prune') {
      const gone = [...call.docker.boxes.values()].filter((box) => box.state === 'exited' || box.state === 'created');
      for (const box of gone) call.docker.remove(box);
      return { out: `${gone.length > 0 ? `Deleted Containers:\n${joined(gone.map((box) => box.id))}\n` : ''}Total reclaimed space: 0B\n` };
    }
    return dispatch(call, [verb === 'ls' || verb === 'list' ? 'ps' : verb, ...rest]);
  },
};
const builder: Verb = {
  usage: 'builder prune [-a] [-f]',
  purpose: 'Manage builds',
  bool: 'all|a force|f',
  run({ docker }) {
    const size = docker.cache.size * 6;
    docker.cache.clear();
    return { out: `Total:\t${showSize(size)}\n` };
  },
};
const buildx: Verb = { usage: 'buildx build …', purpose: 'Docker Buildx', stopAtFirst: true, run: (call, options) => (options.rest[0] === 'build' ? dispatch(call, options.rest) : options.rest[0] === 'ls' ? { out: 'NAME/NODE   DRIVER/ENDPOINT   STATUS    BUILDKIT   PLATFORMS\ndefault*    docker            running   v0.26.3    linux/amd64\n' } : { err: 'docker buildx in this lab: build, ls\n', code: 1 }) };

const info: Verb = {
  usage: 'info',
  purpose: 'Display system-wide information',
  value: 'format|f',
  run({ docker }) {
    const count = (state: string) => [...docker.boxes.values()].filter((box) => box.state === state).length;
    return { out: `Client: Docker Engine - Community\n Version:    29.1.3\n Context:    default\n\nServer:\n Containers: ${docker.boxes.size}\n  Running: ${count('running')}\n  Paused: ${count('paused')}\n  Stopped: ${count('exited') + count('created')}\n Images: ${docker.images.size}\n Server Version: 29.1.3\n Storage Driver: overlayfs\n Cgroup Driver: systemd\n Cgroup Version: 2\n Operating System: Ubuntu 24.04.1 LTS\n Docker Root Dir: /var/lib/docker\n` };
  },
};
const version: Verb = { usage: 'version', purpose: 'Show the Docker version information', value: 'format|f', run: () => ({ out: 'Client: Docker Engine - Community\n Version:           29.1.3\n API version:       1.52\n OS/Arch:           linux/amd64\n\nServer: Docker Engine - Community\n Engine:\n  Version:          29.1.3\n  API version:      1.52 (minimum version 1.44)\n containerd:\n  Version:          v2.2.1\n' }) };
const search: Verb = {
  usage: 'search TERM',
  purpose: 'Search Docker Hub for images',
  value: 'filter|f limit',
  run({ docker }, options) {
    const term = one(options, 'search');
    const names = [...new Set([...docker.registry.images.values()].filter((entry) => parseRef(entry.repo).host === 'docker.io' && entry.repo.includes(term)).map((entry) => entry.repo))];
    return { out: table([['NAME', 'DESCRIPTION', 'OFFICIAL'], ...names.map((name) => [name, `${name.split('/').pop()} image`, name.includes('/') ? '' : '[OK]'])]) };
  },
};
const attach: Verb = {
  usage: 'attach CONTAINER',
  purpose: 'Attach local standard input, output, and error streams to a running container',
  run({ docker }, options) {
    const box = docker.box(one(options, 'attach'));
    if (box.state !== 'running') throw new DockerError('You cannot attach to a stopped container, start it first');
    return box.attached ? enter(box, box.spec.user || 'root', box.spec.workdir, () => { if (box.state === 'running') docker.end(box, 0); return ''; }) : { out: logText(box.log.slice(-8)) };
  },
};
const composeVerb: Verb = { usage: 'compose [-f FILE] up|down|ps|logs|build|exec|restart|config …', purpose: 'Docker Compose', stopAtFirst: true, run: (call, options) => compose(call, options.rest) };

export const VERBS: Record<string, Verb> = { attach, build: buildVerb, builder, buildx, commit, compose: composeVerb, container, cp, create, diff, exec, history, image, images, info, inspect, kill, login, logout, logs, network, pause, port, ps, pull, push, rename, restart, rm, rmi, run, search, start, stats, stop, system, tag, top, unpause, update, version, volume, wait: waitFor };

const overview = (): string => `Usage:  docker [OPTIONS] COMMAND\n\nA self-sufficient runtime for containers\n\nCommands:\n${Object.entries(VERBS).map(([name, verb]) => `  ${name.padEnd(12)} ${verb.purpose}\n`).join('')}\nRun 'docker COMMAND --help' for more information on a command.\n`;

export function dispatch(call: Call, args: readonly string[]): Result {
  const [name, ...rest] = args;
  if (name === undefined || name === '--help' || name === '-h' || (name === 'help' && !rest[0])) return { out: overview() };
  if (name === '--version' || name === '-v') return { out: 'Docker version 29.1.3, build 8f2c0d1\n' };
  const verb = VERBS[name === 'help' ? rest[0] : name];
  if (!verb) throw new DockerError(`docker: unknown command: docker ${name}\n\nRun 'docker --help' for more information`);
  const wantsHelp = name === 'help' || (rest.includes('--help') && (!verb.stopAtFirst || rest.indexOf('--help') < rest.findIndex((word) => !word.startsWith('-')) || rest.length === 1));
  if (wantsHelp) return { out: `Usage:  docker ${verb.usage}\n\n${verb.purpose}\n${verb.examples && verb.examples.length > 0 ? `\nExamples:\n${verb.examples.map((line) => `  ${line}\n`).join('')}` : ''}\nOptions:\n${`${verb.value ?? ''} ${verb.bool ?? ''}`.split(' ').filter(Boolean).map((flag) => `  ${flag.includes('|') ? `-${flag.split('|')[1]}, ` : '    '}--${flag.split('|')[0]}\n`).join('')}` };
  const result = verb.run(call, new Options(rest, verb, verb.usage));
  call.lab.world.facts.add(`docker:${name}`);
  return result;
}

export const dockerCommand =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const { docker } = lab;
    if (!docker.up && !['--version', 'help', '--help', 'compose'].includes(args[0] ?? 'help')) return failure('failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct and if the daemon is running: dial unix /var/run/docker.sock: connect: no such file or directory');
    docker.catchUp(ctx.world.now);
    try {
      return dispatch({ lab, docker, ctx }, args);
    } catch (error) {
      if (error instanceof DockerError) return failure(error.message, 1);
      throw error;
    }
  };

/** Completes commands, containers and images. */
export function suggestDocker(lab: OpsLab, words: readonly string[]): string[] | null {
  const [, verb, ...rest] = words;
  const { docker } = lab;
  if (!verb) return Object.keys(VERBS);
  if (verb === 'compose') return rest.length === 0 ? ['build', 'config', 'down', 'exec', 'logs', 'ps', 'pull', 'restart', 'start', 'stop', 'up'] : null;
  if (['logs', 'exec', 'stop', 'start', 'restart', 'rm', 'kill', 'inspect', 'top', 'port', 'stats', 'attach', 'diff', 'commit', 'rename', 'wait', 'pause', 'unpause', 'update'].includes(verb)) return [...docker.boxes.values()].map((box) => box.spec.name);
  if (['run', 'rmi', 'history', 'tag', 'push', 'create'].includes(verb)) return [...docker.images.keys()];
  if (verb === 'network') return rest.length === 0 ? ['connect', 'create', 'disconnect', 'inspect', 'ls', 'prune', 'rm'] : [...docker.networks.keys(), ...[...docker.boxes.values()].map((box) => box.spec.name)];
  if (verb === 'volume') return rest.length === 0 ? ['create', 'inspect', 'ls', 'prune', 'rm'] : [...docker.volumes.keys()];
  if (verb === 'system') return ['df', 'prune'];
  return null;
}
