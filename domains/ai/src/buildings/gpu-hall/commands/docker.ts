import { accountOf, failure, flags, groupsOf, joined, pathOf, type Command, type Ctx, type Result } from '@techverse/practice-room';
import { HUB_SPEED } from '../engine/hub';
import { imageOf, REGISTRY, type Container, type RunSpec } from '../engine/docker';
import { parseEnv } from '../engine/units';
import type { GpuLab } from '../lab';
import { smi } from './nvidia';
import { refusal } from './options';

/** `docker`, as far as a GPU server needs it. */

const VALUED: Record<string, string> = { '--name': 'name', '--gpus': 'gpus', '-p': 'publish', '--publish': 'publish', '-v': 'volume', '--volume': 'volume', '-e': 'env', '--env': 'env', '--env-file': 'env-file', '--ipc': 'ipc', '--shm-size': 'shm', '--restart': 'restart', '--runtime': 'runtime', '--network': 'network', '--net': 'network', '-w': 'workdir', '--entrypoint': 'entrypoint', '-u': 'user', '--user': 'user', '--memory': 'memory', '-m': 'memory', '--ulimit': 'ulimit', '--log-opt': 'log-opt' };
const SWITCHES = new Set(['-d', '--detach', '--rm', '-it', '-i', '-t', '-ti', '--init']);

const NAMES = ['brave_turing', 'calm_hopper', 'eager_lovelace', 'kind_dijkstra', 'quiet_noether', 'swift_shannon'];

const since = (seconds: number): string => (seconds < 60 ? `${Math.max(1, Math.round(seconds))} seconds` : seconds < 3600 ? `${Math.round(seconds / 60)} minutes` : `${Math.round(seconds / 3600)} hours`);

class Bad extends Error {}

/** `all`, `2`, `device=1`, `"device=0,1"` */
function cardsOf(text: string, count: number): number[] {
  const clean = text.replace(/^["']|["']$/g, '');
  const all = Array.from({ length: count }, (_, index) => index);
  if (clean === 'all') return all;
  if (/^\d+$/.test(clean)) return all.slice(0, Number(clean));
  const devices = /^device=([\d,]+)$/.exec(clean);
  if (!devices) throw new Bad(`invalid argument "${text}" for "--gpus" flag: unexpected key '${clean.split('=')[0]}' in '${clean}'`);
  const cards = devices[1].split(',').map(Number);
  const missing = cards.find((card) => !all.includes(card));
  if (missing !== undefined) throw new Bad(`Error response from daemon: failed to create task for container: nvidia-container-cli: device error: ${missing}: unknown device: unknown`);
  return cards;
}

function parseRun(lab: GpuLab, ctx: Ctx, args: string[]): { spec: RunSpec; detach: boolean } {
  const spec: RunSpec = { name: '', image: '', args: [], cards: null, runtime: null, publish: [], mounts: [], env: {}, hostNetwork: false, restart: 'no', remove: false };
  let detach = false;
  let at = 0;
  for (; at < args.length && args[at].startsWith('-'); at++) {
    const [name, joinedValue] = args[at].startsWith('--') ? args[at].split(/=(.*)/s) : [args[at], undefined];
    if (SWITCHES.has(name)) {
      if (name === '-d' || name === '--detach') detach = true;
      if (name === '--rm') spec.remove = true;
      continue;
    }
    const option = VALUED[name];
    if (!option) throw new Bad(`unknown ${name.startsWith('--') ? 'flag' : 'shorthand flag'}: ${name}\n\nUsage:  docker run [OPTIONS] IMAGE [COMMAND] [ARG...]`);
    const value = joinedValue ?? args[++at];
    if (value === undefined) throw new Bad(`flag needs an argument: ${name}`);
    if (option === 'name') spec.name = value;
    else if (option === 'gpus') spec.cards = cardsOf(value, lab.machine.cards.length);
    else if (option === 'runtime') spec.runtime = value;
    else if (option === 'restart') {
      if (!/^(no|always|unless-stopped|on-failure(:\d+)?)$/.test(value)) throw new Bad(`Error response from daemon: invalid restart policy: unknown policy '${value}'`);
      spec.restart = value;
    } else if (option === 'network') spec.hostNetwork = value === 'host';
    else if (option === 'entrypoint') throw new Bad('--entrypoint is not modelled in this lab: give the options of the server after the image');
    else if (option === 'env') {
      const cut = value.indexOf('=');
      if (cut < 0) spec.env[value] = ctx.host.env[value] ?? '';
      else spec.env[value.slice(0, cut)] = value.slice(cut + 1);
    } else if (option === 'env-file') {
      const path = pathOf(ctx, value);
      const who = { name: ctx.user, uid: accountOf(ctx.host, ctx.user)?.uid ?? 1, groups: groupsOf(ctx.host, ctx.user).map((group) => group.name) };
      if (!ctx.host.fs.can(path, who, 'read')) throw new Bad(`open ${value}: ${ctx.host.fs.exists(path) ? 'permission denied' : 'no such file or directory'}`);
      Object.assign(spec.env, parseEnv(ctx.host.fs.read(path)));
    } else if (option === 'publish') {
      const match = /^(?:([\d.]+):)?(\d+):(\d+)(?:\/tcp)?$/.exec(value);
      if (!match) throw new Bad(`invalid containerPort or hostPort in "${value}": write -p HOST_PORT:CONTAINER_PORT or -p ADDRESS:HOST_PORT:CONTAINER_PORT`);
      spec.publish.push({ address: match[1] ?? '0.0.0.0', port: Number(match[2]), inside: Number(match[3]) });
    } else if (option === 'volume') {
      const [source, target, mode] = value.split(':');
      if (!target?.startsWith('/')) throw new Bad(`invalid volume specification: '${value}'`);
      if (!source.startsWith('/') && !/^[.~]/.test(source)) throw new Bad('named volumes are not modelled in this lab: mount a directory');
      spec.mounts.push({ source: pathOf(ctx, source.replace(/^~/, accountOf(ctx.host, ctx.user)?.home ?? '')), target, readOnly: mode === 'ro' });
    }
  }
  if (at >= args.length) throw new Bad("'docker run' requires at least 1 argument.\n\nUsage:  docker run [OPTIONS] IMAGE [COMMAND] [ARG...]");
  spec.image = args[at];
  spec.args = args.slice(at + 1);
  if (spec.remove && spec.restart !== 'no') throw new Bad('conflicting options: cannot specify both --restart and --rm');
  return { spec, detach };
}

export const dockerCommand =
  (lab: GpuLab): Command =>
  (ctx, args): Result => {
    const { docker, machine } = lab;
    // `docker container stop` and `docker image ls` are the long names of the same things.
    const grouped = args[0] === 'container' || args[0] === 'image';
    const [verb, ...rest] = !grouped ? args : args[1] === 'ls' ? [args[0] === 'image' ? 'images' : 'ps', ...args.slice(2)] : args.slice(1);
    const unknown = grouped ? refusal('docker', [verb ?? '', ...rest]) : null;
    if (unknown) return unknown;
    if (verb === '--version' || verb === undefined) return verb ? { out: 'Docker version 29.1.3, build simulated\n' } : failure('Usage:  docker [OPTIONS] COMMAND\n\nIn this lab: run, ps, logs, stop, start, restart, rm, images, pull, info');
    if (accountOf(ctx.host, ctx.user)?.uid !== 0 && !groupsOf(ctx.host, ctx.user).some((group) => group.name === 'docker')) return failure('permission denied while trying to connect to the docker API at unix:///var/run/docker.sock');
    if (!docker.running) return failure('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?');

    const fetch = (image: string): string | null => {
      const { repo, tag } = imageOf(image);
      const known = REGISTRY.find((entry) => entry.repo === repo && entry.tag === tag);
      if (!known) return `pull access denied for ${repo}, repository does not exist or may require 'docker login'. This lab offers: ${REGISTRY.map((entry) => `${entry.repo}:${entry.tag}`).join(', ')}`;
      if (!docker.images.includes(known)) {
        ctx.session.advance((known.size / HUB_SPEED) * 1000);
        docker.images.push(known);
      }
      return null;
    };

    const target = (): Container | Result => {
      const [name] = flags(rest, ['n', 'tail']).rest;
      if (name === undefined) return failure(`'docker ${verb}' requires at least 1 argument`);
      return docker.find(name) ?? failure(`Error response from daemon: No such container: ${name}`);
    };
    const isContainer = (found: Container | Result): found is Container => 'spec' in found;

    switch (verb) {
      case 'run':
        return start(lab, ctx, rest, fetch);
      case 'pull': {
        const image = rest.find((arg) => !arg.startsWith('-'));
        if (image === undefined) return failure("'docker pull' requires 1 argument");
        const problem = fetch(image);
        return problem ? failure(`Error response from daemon: ${problem}`) : { out: `Status: Image is up to date for ${imageOf(image).repo}:${imageOf(image).tag}\n` };
      }
      case 'images':
        return { out: joined(['REPOSITORY          TAG       SIZE', ...docker.images.map(({ repo, tag, size }) => `${repo.padEnd(19)} ${tag.padEnd(9)} ${size >= 1e9 ? `${(size / 1e9).toFixed(1)}GB` : `${(size / 1e6).toFixed(1)}MB`}`)]) };
      case 'info':
        return { out: joined([` Containers: ${docker.containers.length}`, `  Running: ${docker.containers.filter((entry) => entry.state === 'running').length}`, ` Runtimes: ${docker.runtimes.join(' ')}`, ' Default Runtime: runc', ' Storage Driver: overlay2', ` CPUs: 32`, ` Name: ${ctx.host.name}`]) };
      case 'ps': {
        const options = flags(rest);
        const shown = docker.containers.filter((entry) => options.has('a', 'all') || entry.state !== 'exited');
        if (options.has('q', 'quiet')) return { out: joined(shown.map((entry) => entry.id.slice(0, 12))) };
        const age = (at: number) => since((machine.now - at) / 1000);
        const rows = shown.map((entry) => [entry.id.slice(0, 12), entry.spec.image, `"vllm serve${entry.spec.args.length > 0 ? ' …' : ''}"`, `${age(entry.created)} ago`, entry.state === 'running' ? `Up ${age(entry.since)}` : `${entry.state === 'restarting' ? 'Restarting' : 'Exited'} (${entry.code}) ${age(entry.since)} ago`, entry.spec.publish.map(({ address, port, inside }) => `${address}:${port}->${inside}/tcp`).join(', '), entry.spec.name]);
        const table = [['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'], ...rows];
        const widths = table[0].map((_, column) => Math.max(...table.map((row) => row[column].length)));
        return { out: joined(table.map((row) => row.map((text, column) => text.padEnd(widths[column])).join('   ').trimEnd())) };
      }
      case 'logs': {
        const found = target();
        if (!isContainer(found)) return found;
        ctx.world.facts.add('saw:container-log');
        const count = Number(flags(rest, ['n', 'tail']).value('n', 'tail') ?? 200);
        return { out: joined(found.log.slice(-Math.max(1, count || 200)).map((line) => line.text)) };
      }
      case 'stop':
      case 'kill':
      case 'restart':
      case 'start':
      case 'rm': {
        const found = target();
        if (!isContainer(found)) return found;
        const [name] = flags(rest).rest;
        if (verb === 'rm') {
          if (found.state !== 'exited' && !rest.some((arg) => arg === '-f' || arg === '--force')) return failure(`Error response from daemon: cannot remove container "${found.spec.name}": container is running: stop the container before removing or force remove`);
          if (found.state !== 'exited') docker.stop(found);
          const at = docker.containers.indexOf(found);
          if (at >= 0) docker.containers.splice(at, 1);
          return { out: `${name}\n` };
        }
        if (verb === 'kill') {
          found.halted = true;
          found.program?.signal('KILL');
        } else if (verb !== 'start') docker.stop(found);
        if (verb === 'start' || verb === 'restart') {
          found.halted = false;
          const problem = docker.start(found);
          if (problem) return failure(`Error response from daemon: ${problem}`);
        }
        return { out: `${name}\n` };
      }
      case 'exec':
      case 'build':
      case 'compose':
      case 'inspect':
      case 'stats':
      case 'network':
      case 'volume':
        return failure(`docker ${verb} exists in the real program, but this lab does not model it. Available: run, ps, logs, stop, start, restart, rm, images, pull, info`);
      default:
        return failure(`docker: unknown command: docker ${verb}\n\nRun 'docker --help' for more information`);
    }
  };

/** What the plain images of the lab can run. */
function small(lab: GpuLab, ctx: Ctx, spec: RunSpec): Result {
  const [program, ...args] = spec.args;
  const sees = spec.cards !== null || spec.runtime === 'nvidia';
  if (program === 'nvidia-smi' && sees) return refusal(program, args) ?? smi(lab.machine, true)({ ...ctx, tty: false }, args, program);
  if (program === 'echo') return { out: `${args.join(' ')}\n` };
  if (program === undefined || ['bash', 'sh', 'sleep', 'true'].includes(program)) return {};
  return failure(`docker: Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "${program}": executable file not found in $PATH`, 127);
}

function start(lab: GpuLab, ctx: Ctx, args: string[], fetch: (image: string) => string | null): Result {
  const { docker, machine } = lab;
  let run: { spec: RunSpec; detach: boolean };
  try {
    run = parseRun(lab, ctx, args);
  } catch (error) {
    if (error instanceof Bad) return failure(`docker: ${error.message}\n\nRun 'docker run --help' for more information`, 125);
    throw error;
  }
  const { spec, detach } = run;
  spec.name ||= NAMES[docker.containers.length % NAMES.length] + (docker.containers.length >= NAMES.length ? docker.containers.length : '');
  let err = '';
  if (!docker.hasImage(spec.image)) {
    err = `Unable to find image '${imageOf(spec.image).repo}:${imageOf(spec.image).tag}' locally\n`;
    const problem = fetch(spec.image);
    if (problem) return { err: `${err}docker: Error response from daemon: ${problem}\n\nRun 'docker run --help' for more information\n`, code: 125 };
  }
  const refuse = (problem: string): Result => ({ err: `${err}docker: Error response from daemon: ${problem}\n\nRun 'docker run --help' for more information\n`, code: 125 });
  if (docker.find(spec.name)) return refuse(`Conflict. The container name "/${spec.name}" is already in use by container "${docker.find(spec.name)?.id}". You have to remove (or rename) that container to be able to reuse that name.`);
  if (spec.cards !== null && !docker.knowsCards) return refuse('could not select device driver "" with capabilities: [[gpu]]');
  if (spec.runtime !== null && !docker.runtimes.includes(spec.runtime)) return refuse(`unknown or invalid runtime name: ${spec.runtime}`);
  if (!imageOf(spec.image).repo.startsWith('vllm/')) {
    const result = small(lab, ctx, spec);
    return { ...result, err: err + (result.err ?? '') };
  }
  if (spec.runtime === 'nvidia' && spec.cards === null) spec.cards = machine.cards.map((_, index) => index);
  const { container, error } = docker.create(spec);
  if (error) {
    docker.containers.splice(docker.containers.indexOf(container), 1);
    return refuse(error);
  }
  if (detach) return { err, out: `${container.id}\n` };
  const begin = machine.now;
  while (container.state === 'running' && !machine.listeners.some((entry) => entry.pid === container.program?.pid && entry.open) && machine.now < begin + 600_000) ctx.session.advance(500);
  return { err, out: joined(container.log.map((line) => line.text)), code: container.state === 'exited' ? container.code : 0 };
}
