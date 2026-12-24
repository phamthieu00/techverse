import { createHost, globToRegExp, programFile, programName, resolvePath, ROOT, sizeOf, type DirNode, type FsNode, type Host } from '@techverse/practice-room';
import { parseRef, type Image } from '../cluster/registry';
import { digest } from '../cluster/units';
import type { OpsLab } from '../lab';
import { DockerError, systemOf, type Docker, type Health } from './engine';

/** Reads a Dockerfile and builds an image from it, step by step, with a cache. */
export interface Instruction {
  op: string;
  /** The rest of the line, joined and without the flags. */
  text: string;
  flags: Record<string, string>;
  from: number;
  to: number;
}

const KNOWN = ['ADD', 'ARG', 'CMD', 'COPY', 'ENTRYPOINT', 'ENV', 'EXPOSE', 'FROM', 'HEALTHCHECK', 'LABEL', 'RUN', 'SHELL', 'STOPSIGNAL', 'USER', 'VOLUME', 'WORKDIR'];
const near = (word: string): string | undefined => KNOWN.find((known) => known[0] === word[0] && (known.startsWith(word.slice(0, 3)) || word.startsWith(known.slice(0, 3)) || (known.length === word.length && [...known].filter((char, index) => char !== word[index]).length <= 2)));

export function parseDockerfile(text: string): Instruction[] {
  const lines = text.split('\n');
  const found: Instruction[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '' || /^\s*#/.test(lines[i])) continue;
    const from = i + 1;
    let joined = lines[i].trim();
    while (/\\\s*$/.test(joined) && i + 1 < lines.length) {
      const next = lines[++i];
      joined = joined.replace(/\\\s*$/, '') + (/^\s*#/.test(next) ? '\\' : ` ${next.trim()}`);
    }
    joined = joined.replace(/\\\s*$/, '').replace(/\s+/g, (space) => (space.includes('\n') ? ' ' : space));
    const [, word, rest] = /^(\S+)\s*(.*)$/s.exec(joined) ?? ['', joined, ''];
    const op = word.toUpperCase();
    if (!KNOWN.includes(op)) {
      const hint = near(op);
      throw new DockerError(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${from}: unknown instruction: ${word}${hint ? ` (did you mean ${hint}?)` : ''}`);
    }
    const flags: Record<string, string> = {};
    let body = rest;
    for (let match = /^--([\w-]+)(?:=("[^"]*"|\S+))?\s+/.exec(body); match; match = /^--([\w-]+)(?:=("[^"]*"|\S+))?\s+/.exec(body)) {
      flags[match[1]] = (match[2] ?? '').replace(/^"|"$/g, '');
      body = body.slice(match[0].length);
    }
    if (body === '' && op !== 'RUN') throw new DockerError(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${from}: ${op} requires ${op === 'COPY' ? 'at least two arguments' : 'exactly one argument'}`);
    found.push({ op, text: body, flags, from, to: i + 1 });
  }
  if (found.length === 0) throw new DockerError('ERROR: failed to build: failed to solve: the Dockerfile cannot be empty');
  if (!found.some((entry) => entry.op === 'FROM') || found.find((entry) => entry.op !== 'ARG')?.op !== 'FROM') throw new DockerError(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${found[0].from}: no build stage in current context`);
  return found;
}

const words = (text: string): string[] => [...text.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3]);
/** `KEY=value KEY2="two words"`, or the old form `KEY value`. */
function pairs(text: string): [string, string][] {
  if (!/^[\w.-]+=/.test(text)) {
    const [, key, value] = /^(\S+)\s+(.*)$/s.exec(text) ?? ['', text, ''];
    return [[key, value]];
  }
  return [...text.matchAll(/([\w./-]+)=("(?:[^"\\]|\\.)*"|'[^']*'|\S*)/g)].map((match) => [match[1], match[2].replace(/^["']|["']$/g, '')]);
}

/** The exec form `["node", "server.js"]`, or the shell form wrapped in `/bin/sh -c`. */
export function commandForm(text: string): string[] {
  if (text.startsWith('[')) {
    try {
      const parts = JSON.parse(text) as unknown;
      if (Array.isArray(parts) && parts.every((part) => typeof part === 'string')) return parts;
    } catch {
      // Docker falls back to the shell form as well, and then runs a very odd command.
    }
  }
  return ['/bin/sh', '-c', text];
}

export function healthOf(text: string, flags: Record<string, string>): Health | null {
  if (/^NONE$/i.test(text)) return null;
  const span = (value: string | undefined, usual: number) => (value === undefined ? usual : Number.parseFloat(value) * (value.endsWith('m') ? 60 : value.endsWith('ms') ? 0.001 : 1));
  const command = text.replace(/^CMD(-SHELL)?\s+/i, '');
  const argv = commandForm(command);
  return { test: argv[0] === '/bin/sh' ? command : argv.join(' '), interval: span(flags.interval, 30), retries: Number(flags.retries ?? 3), startPeriod: span(flags['start-period'], 0) };
}

interface Stage {
  name: string;
  base: Image | null;
  host: Host;
  key: string;
  layers: Image['layers'];
  sizeMi: number;
  workdir: string;
  user: string;
  cmd: string[];
  entrypoint: string[];
  ports: number[];
  labels: Record<string, string>;
  health: string | undefined;
  args: Record<string, string>;
}

export interface BuildOptions {
  context: string;
  dockerfile: string;
  tags: string[];
  buildArgs: Record<string, string>;
  labels: Record<string, string>;
  target?: string;
  noCache: boolean;
}

const SYSTEM = /^\/(etc\/(hostname|passwd|group|shadow|sudoers|sudoers\.d|cron\.d|hosts|resolv\.conf|motd)|var\/log\/auth\.log|root$|tmp$|proc|sys|dev)(\/|$)/;
const MIB = 1_048_576;

function* filesOf(host: Host): Generator<[string, FsNode]> {
  for (const [path, node] of host.fs.walk('/', ROOT)) if (!SYSTEM.test(path)) yield [path, node];
}

/** A fingerprint of every file, to see what a step has written. */
const snapshot = (host: Host): Map<string, string> => new Map([...filesOf(host)].flatMap(([path, node]) => (node.type === 'file' ? [[path, `${sizeOf(node)}:${node.mtime}:${node.owner}:${node.content.length}`] as const] : [])));
function written(host: Host, before: Map<string, string>): number {
  let bytes = 0;
  for (const [path, node] of filesOf(host)) if (node.type === 'file' && before.get(path) !== `${sizeOf(node)}:${node.mtime}:${node.owner}:${node.content.length}`) bytes += sizeOf(node);
  return bytes / MIB;
}

/** `.dockerignore`: which paths below the context stay behind. */
export function ignored(rules: readonly string[], path: string): boolean {
  let out = false;
  for (const raw of rules) {
    const rule = raw.trim().replace(/^\.?\//, '').replace(/\/$/, '');
    if (rule === '' || rule.startsWith('#')) continue;
    const keep = rule.startsWith('!');
    const pattern = keep ? rule.slice(1) : rule;
    const parts = path.split('/');
    const deep = pattern.startsWith('**/');
    const test = globToRegExp(deep ? pattern.slice(3) : pattern);
    const hit = parts.some((_, index) => test.test(deep ? parts[index] : parts.slice(0, index + 1).join('/')));
    if (hit) out = !keep;
  }
  return out;
}

const contentKey = (node: FsNode): string => (node.type === 'file' ? digest(`${sizeOf(node)}:${node.content}`) : digest([...node.entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, child]) => `${name}=${contentKey(child)}`).join('|')));

/** A copy of a file tree with a new owner, without what `skip` names. */
function cloneTree(node: FsNode, owner: string, skip: (path: string) => boolean, path = ''): FsNode {
  if (node.type === 'file') return { ...node, owner, group: owner };
  const entries: DirNode['entries'] = new Map();
  for (const [name, child] of node.entries) {
    const at = path === '' ? name : `${path}/${name}`;
    if (!skip(at)) entries.set(name, cloneTree(child, owner, skip, at));
  }
  return { ...node, owner, group: owner, entries };
}

function put(host: Host, path: string, node: FsNode): void {
  if (node.type === 'dir') {
    if (!host.fs.exists(path)) host.fs.seed({ [path]: { dir: true, owner: node.owner, mode: node.mode } });
    for (const [name, child] of node.entries) put(host, `${path === '/' ? '' : path}/${name}`, child);
    return;
  }
  host.fs.seed({ [path]: { content: node.content, owner: node.owner, group: node.group, mode: node.mode, mtime: node.mtime, ...(node.size !== undefined ? { size: node.size } : {}) } });
}

export interface Built {
  out: string;
  image: Image;
}

export function build(lab: OpsLab, docker: Docker, options: BuildOptions): Built {
  const { session, bastion, world } = lab;
  const { fs } = bastion;
  const context = resolvePath('/', options.context);
  if (!fs.exists(context) || fs.stat(context).type !== 'dir') throw new DockerError(`ERROR: unable to prepare context: path "${options.context}" not found`);
  if (!fs.exists(options.dockerfile)) throw new DockerError(`ERROR: failed to build: failed to solve: failed to read dockerfile: open ${options.dockerfile.split('/').pop()}: no such file or directory`);
  const source = fs.read(options.dockerfile);
  const all = parseDockerfile(source);
  const rules = fs.exists(`${context}/.dockerignore`) ? fs.read(`${context}/.dockerignore`).split('\n') : [];
  const skip = (path: string) => ignored(rules, path);

  const started = world.now;
  const lines: string[] = [];
  let quick = 0;
  const say = (text: string, seconds: number) => {
    lines.push(` => ${text.length > 74 ? `${text.slice(0, 71)}...` : text.padEnd(74)} ${seconds.toFixed(1)}s`);
    if (seconds >= 1) session.advance(Math.round(seconds) * 1000);
    else quick += seconds;
  };
  const kb = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(2)}MB` : bytes >= 1000 ? `${(bytes / 1000).toFixed(2)}kB` : `${bytes}B`);

  // Which stages the result needs; the others are never built.
  const froms = all.flatMap((entry, index) => {
    if (entry.op !== 'FROM') return [];
    const [, ref, name] = /^(\S+)(?:\s+as\s+(\S+))?$/i.exec(entry.text) ?? ['', entry.text, undefined];
    return [{ index, ref, name: name ?? String(all.slice(0, index).filter((other) => other.op === 'FROM').length) }];
  });
  const globals: Record<string, string> = {};
  for (const entry of all.slice(0, froms[0].index)) for (const [key, value] of entry.text.includes('=') ? pairs(entry.text) : [[entry.text, '']]) globals[key] = options.buildArgs[key] ?? value;
  const expand = (text: string, values: Record<string, string>) => text.replace(/\$\{(\w+)(?::-([^}]*))?\}|\$(\w+)/g, (_, long: string | undefined, usual: string | undefined, short: string | undefined) => values[long ?? short ?? ''] || usual || '');
  const wantedName = options.target ?? froms[froms.length - 1].name;
  if (!froms.some((entry) => entry.name === wantedName)) throw new DockerError(`ERROR: failed to build: failed to solve: target stage "${wantedName}" could not be found`);
  const body = (at: number) => all.slice(froms[at].index + 1, froms[at + 1]?.index ?? all.length);
  const needed = new Set<string>();
  const need = (name: string) => {
    const at = froms.findIndex((entry) => entry.name === name);
    if (at < 0 || needed.has(name)) return;
    needed.add(name);
    need(expand(froms[at].ref, globals));
    for (const entry of body(at)) if (entry.flags.from) need(/^\d+$/.test(entry.flags.from) ? (froms[Number(entry.flags.from)]?.name ?? '') : entry.flags.from);
  };
  need(wantedName);

  lines.push('');
  say(`[internal] load build definition from ${options.dockerfile.split('/').pop()}`, 0);
  lines.push(` => => transferring dockerfile: ${kb(source.length)}`);
  const stages = new Map<string, Stage>();
  const bases = new Map<string, Image | null>();
  for (const { ref, name } of froms) {
    if (!needed.has(name)) continue;
    const real = expand(ref, globals);
    if (bases.has(real) || froms.some((entry) => entry.name === real)) continue;
    if (real === 'scratch') {
      bases.set(real, null);
      continue;
    }
    const known = docker.find(real);
    const { host, full, repo } = parseRef(real);
    const shown = host === 'docker.io' ? `docker.io/${repo.includes('/') ? '' : 'library/'}${full}` : full;
    if (!known) {
      const answer = docker.registry.pull(real, docker.loginFor(host));
      if ('error' in answer) throw new DockerError(`${lines.join('\n')}\n => ERROR [internal] load metadata for ${shown}\n------\n > [internal] load metadata for ${shown}:\n------\nERROR: failed to build: failed to solve: ${real}: ${answer.error === 'unauthorized' ? `failed to resolve source metadata for ${shown}: failed to authorize: no basic auth credentials` : `${shown}: not found`}`);
      docker.images.set(full, answer.image);
      bases.set(real, answer.image);
    } else bases.set(real, known);
    say(`[internal] load metadata for ${shown}`, known ? 0.1 : 1.4);
  }
  say('[internal] load .dockerignore', 0);
  if (rules.length > 0) lines.push(` => => transferring context: ${kb(rules.join('\n').length)}`);

  // What the builder sends to the engine is only what some COPY asks for, but a careless `COPY . .` asks for everything.
  const tree = cloneTree(fs.stat(context), 'root', skip) as DirNode;
  const total = (node: FsNode): number => (node.type === 'file' ? sizeOf(node) : [...node.entries.values()].reduce((sum, child) => sum + total(child), 0));
  let sent = false;

  for (const [at, { ref, name }] of froms.entries()) {
    if (!needed.has(name)) continue;
    const real = expand(ref, globals);
    const parent = stages.get(real);
    const base = parent ? parent.base : (bases.get(real) ?? null);
    const instructions = body(at);
    const steps = 1 + instructions.filter((entry) => ['RUN', 'COPY', 'ADD', 'WORKDIR'].includes(entry.op)).length;
    const label = froms.length > 1 ? `${/^\d+$/.test(name) ? `stage-${name}` : name} ` : '';
    let number = 1;
    const baseKey = parent ? parent.key : digest(`from:${base?.id ?? 'scratch'}`);
    say(`${docker.cache.has(baseKey) ? 'CACHED ' : ''}[${label}1/${steps}] FROM ${real === 'scratch' ? 'scratch' : parent ? real : `${real}@sha256:${base?.id.slice(0, 20)}`}`, docker.cache.has(baseKey) || parent ? 0 : Math.max(1, (base?.sizeMi ?? 0) / 60));
    docker.cache.set(baseKey, world.now);

    const stage: Stage = {
      name,
      base,
      host: stageHost(name, parent, base, world.now),
      key: baseKey,
      layers: parent ? [...parent.layers] : (base?.layers ?? []).map((layer) => ({ created: base?.created ?? world.now, ...layer })),
      sizeMi: parent?.sizeMi ?? base?.sizeMi ?? 0,
      workdir: parent?.workdir ?? base?.workdir ?? '/',
      user: parent?.user ?? base?.user ?? 'root',
      cmd: [...(parent?.cmd ?? base?.cmd ?? [])],
      entrypoint: [...(parent?.entrypoint ?? base?.entrypoint ?? [])],
      ports: [...(parent?.ports ?? base?.ports ?? [])],
      labels: { ...(parent?.labels ?? base?.labels) },
      health: parent?.health ?? base?.healthcheck,
      args: {},
    };
    stages.set(name, stage);
    const { host } = stage;
    const values = () => ({ ...stage.args, ...host.env });
    const excerpt = ({ from, to }: Instruction) => {
      const shown = source.split('\n').slice(Math.max(0, from - 3), to + 2);
      return `Dockerfile:${from}\n--------------------\n${shown.map((line, index) => { const real = Math.max(0, from - 3) + index + 1; return `${String(real).padStart(4)} | ${real >= from && real <= to ? '>>> ' : '    '}${line}`; }).join('\n')}\n--------------------`;
    };

    for (const entry of instructions) {
      const text = entry.op === 'RUN' || entry.op === 'CMD' || entry.op === 'ENTRYPOINT' || entry.op === 'HEALTHCHECK' ? entry.text : expand(entry.text, values());
      const shape = `[${label}${number + 1}/${steps}] ${entry.op} ${Object.entries(entry.flags).map(([key, value]) => `--${key}${value ? `=${value}` : ''} `).join('')}${text}`;
      const layer = (key: string, sizeMi: number) => {
        stage.key = key;
        stage.layers.push({ id: digest(`layer:${key}`), by: `${entry.op} ${text}`.slice(0, 120), sizeMi: Math.round(sizeMi * 100) / 100, created: world.now });
        stage.sizeMi += sizeMi;
      };
      const cached = (key: string): boolean => {
        const known = !options.noCache && docker.cache.has(key);
        docker.cache.set(key, world.now);
        return known;
      };
      switch (entry.op) {
        case 'ARG':
          for (const [key, value] of entry.text.includes('=') ? pairs(text) : [[text, undefined] as const]) stage.args[key] = options.buildArgs[key] ?? value ?? globals[key] ?? '';
          break;
        case 'ENV':
          for (const [key, value] of pairs(text)) host.env[key] = value;
          stage.key = digest(`${stage.key}|ENV ${text}`);
          break;
        case 'LABEL':
          for (const [key, value] of pairs(text)) stage.labels[key] = value;
          break;
        case 'EXPOSE':
          stage.ports = [...new Set([...stage.ports, ...words(text).map((word) => Number.parseInt(word, 10))])];
          break;
        case 'USER':
          stage.user = text.split(':')[0];
          stage.key = digest(`${stage.key}|USER ${text}`);
          break;
        case 'CMD':
          stage.cmd = commandForm(text);
          break;
        case 'ENTRYPOINT':
          stage.entrypoint = commandForm(text);
          if (!instructions.some((other) => other.op === 'CMD' && other.from < entry.from)) stage.cmd = [];
          break;
        case 'HEALTHCHECK':
          stage.health = JSON.stringify(healthOf(text, entry.flags));
          break;
        case 'WORKDIR': {
          number++;
          stage.workdir = resolvePath(stage.workdir, text);
          const key = digest(`${stage.key}|WORKDIR ${text}`);
          say(`${cached(key) ? 'CACHED ' : ''}${shape}`, 0);
          if (!host.fs.exists(stage.workdir)) host.fs.seed({ [stage.workdir]: { dir: true, owner: 'root' } });
          layer(key, 0);
          break;
        }
        case 'COPY':
        case 'ADD': {
          number++;
          const parts = text.startsWith('[') ? (JSON.parse(text) as string[]) : words(text);
          const target = parts.pop() ?? '.';
          if (parts.length === 0) throw new DockerError(`ERROR: failed to build: failed to solve: dockerfile parse error on line ${entry.from}: ${entry.op} requires at least two arguments, but only one was provided. Destination could not be determined`);
          let root: FsNode = tree;
          const { from } = entry.flags;
          if (from !== undefined) {
            const other = stages.get(/^\d+$/.test(from) ? (froms[Number(from)]?.name ?? '') : from);
            if (other) root = other.host.fs.root;
            else {
              const image = docker.find(from) ?? docker.registry.find(from);
              if (!image) throw new DockerError(`ERROR: failed to build: failed to solve: ${from}: failed to resolve source metadata for docker.io/library/${from}: docker.io/library/${from}: not found`);
              root = stageHost(from, undefined, image, world.now).fs.root;
            }
          } else if (!sent) {
            sent = true;
            const used = instructions.filter((other) => (other.op === 'COPY' || other.op === 'ADD') && !other.flags.from).some((other) => words(other.text).slice(0, -1).includes('.')) || at < froms.length - 1 ? total(tree) : 1200;
            say('[internal] load build context', used > 20 * MIB ? used / MIB / 40 : 0);
            lines.push(` => => transferring context: ${kb(used)}`);
          }
          const owner = entry.flags.chown?.split(':')[0] || 'root';
          const picked: { name: string; node: FsNode }[] = [];
          for (const part of parts) {
            const clean = part.replace(/^\.?\//, '').replace(/\/$/, '');
            const segments = clean === '' || clean === '.' ? [] : clean.split('/');
            let nodes: { name: string; node: FsNode }[] = [{ name: '', node: root }];
            for (const segment of segments) {
              const test = globToRegExp(segment);
              nodes = nodes.flatMap(({ node }) => (node.type === 'dir' ? [...node.entries].filter(([child]) => (/[*?[]/.test(segment) ? test.test(child) : child === segment)).map(([child, inner]) => ({ name: child, node: inner })) : []));
            }
            if (nodes.length === 0) {
              lines.push(` => ERROR ${shape}`);
              throw new DockerError(`${lines.join('\n')}\n------\n > ${shape}:\n------\n${excerpt(entry)}\nERROR: failed to build: failed to solve: failed to compute cache key: failed to calculate checksum of ref ${digest(part).slice(0, 25)}: "/${clean}": not found`);
            }
            picked.push(...nodes);
          }
          const key = digest(`${stage.key}|${entry.op} ${text}|${owner}|${picked.map(({ name: file, node }) => `${file}:${contentKey(node)}`).join(',')}`);
          const into = resolvePath(stage.workdir, target);
          const asDir = target.endsWith('/') || target === '.' || picked.length > 1 || (host.fs.exists(into) && host.fs.stat(into).type === 'dir');
          const before = snapshot(host);
          for (const { name: file, node } of picked) put(host, node.type === 'dir' || !asDir ? into : `${into === '/' ? '' : into}/${file}`, cloneTree(node, owner, () => false));
          const size = written(host, before);
          say(`${cached(key) ? 'CACHED ' : ''}${shape}`, Math.min(4, size / 60));
          layer(key, size);
          break;
        }
        case 'RUN': {
          number++;
          const key = digest(`${stage.key}|RUN ${text}|${JSON.stringify(stage.args)}`);
          const known = cached(key);
          const before = snapshot(host);
          const secret = { ...host.env };
          for (const [name2, value] of Object.entries(stage.args)) if (host.env[name2] === undefined) host.env[name2] = value;
          const argv = commandForm(text);
          const { chunks, code } = session.runLine({ session, world, host, user: stage.user, cwd: stage.workdir, stdin: null, tty: false, depth: 3 }, argv[0] === '/bin/sh' ? text : argv.join(' '));
          for (const name2 of Object.keys(host.env)) if (secret[name2] === undefined) delete host.env[name2];
          const printed = chunks.map((chunk) => (typeof chunk.text === 'string' ? chunk.text.trimEnd() : chunk.text.en)).join('\n');
          if (code !== 0) {
            docker.cache.delete(key);
            lines.push(` => ERROR ${shape}`);
            throw new DockerError(`${lines.join('\n')}\n------\n > ${shape}:\n${printed.split('\n').map((line) => `0.412 ${line}`).join('\n')}\n------\n${excerpt(entry)}\nERROR: failed to build: failed to solve: process "/bin/sh -c ${text.replaceAll('"', '\\"')}" did not complete successfully: exit code: ${code}`);
          }
          const size = written(host, before);
          say(`${known ? 'CACHED ' : ''}${shape}`, known ? 0 : Math.max(0.3, size / 12));
          layer(key, size);
          break;
        }
        default:
          break;
      }
    }
  }

  const stage = stages.get(wantedName)!;
  const image = finish(stage, options.labels, world.now);
  say('exporting to image', 0.1);
  lines.push(` => => writing image sha256:${image.id}`);
  for (const tag of options.tags) {
    const { full, host, repo } = parseRef(tag);
    docker.images.set(full, { ...image, repo, tag: parseRef(tag).tag });
    lines.push(` => => naming to ${host === 'docker.io' ? `docker.io/${repo.includes('/') ? '' : 'library/'}` : ''}${full}`);
  }
  if (options.tags.length === 0) docker.images.set(`<none>:${image.id.slice(0, 12)}`, { ...image, repo: '<none>', tag: '<none>' });
  const count = lines.filter((line) => / => (CACHED )?\[/.test(line)).length + 1;
  lines[0] = `[+] Building ${((world.now - started) / 1000 + quick).toFixed(1)}s (${count}/${count}) FINISHED`.padEnd(70) + 'docker:default';
  return { out: `${lines.join('\n')}\n`, image };
}

/** A machine that stands for the file system of a stage while it is built. */
function stageHost(name: string, parent: Stage | undefined, base: Image | null, now: number): Host {
  const isNode = /(^|\/)node$/.test(base?.repo ?? '');
  const host = createHost(
    {
      id: `build/${name}`,
      name: 'buildkitsandbox',
      ip: '172.17.0.250',
      os: base ? systemOf(base) : 'scratch',
      accounts: [...(isNode ? [{ name: 'node', uid: 1000 }] : []), ...(base?.users ?? []).filter((user) => user !== 'node').map((user, index) => ({ name: user, uid: 1001 + index }))],
      programs: base ? [...base.tools, ...(base.tools.includes('sh') ? ['adduser', 'addgroup', 'chown', ...(base.tools.includes('awk') ? ['apt-get'] : ['apk'])] : [])] : [],
      files: base?.files ?? {},
      env: { ...base?.env },
    },
    now,
  );
  if (parent) {
    for (const [path, node] of filesOf(parent.host)) if (node.type === 'file') put(host, path, structuredClone(node));
    host.fs.seed({ '/etc/passwd': parent.host.fs.read('/etc/passwd'), '/etc/group': parent.host.fs.read('/etc/group') });
    Object.assign(host.env, parent.host.env);
  }
  return host;
}

/** Turns the last stage into an image. */
function finish(stage: Stage, labels: Record<string, string>, now: number): Image {
  const { host, base } = stage;
  const files: Record<string, string> = {};
  const tools: string[] = [];
  for (const [path, node] of filesOf(host)) {
    if (node.type !== 'file') continue;
    const program = programName(node.content);
    if (program === null) files[path] = node.content;
    else if (/^\/(usr\/)?(local\/)?s?bin\//.test(path)) tools.push(program);
  }
  let version = base?.version ?? '0';
  try {
    const manifest = files[`${stage.workdir.replace(/\/$/, '')}/package.json`];
    if (manifest) version = (JSON.parse(manifest) as { version?: string }).version ?? version;
  } catch {
    // A package.json that cannot be read says nothing about the version.
  }
  const runsNode = (base?.app === 'node' || base?.app === 'node-app') && [...stage.entrypoint, ...stage.cmd].join(' ') !== [...(base.app === 'node' ? base.entrypoint : []), ...(base.app === 'node' ? base.cmd : [])].join(' ');
  const users = host.fs.read('/etc/passwd').split('\n').map((line) => line.split(':')[0]).filter((name) => name !== '' && !['root', 'daemon', 'www-data'].includes(name));
  const config = JSON.stringify([stage.cmd, stage.entrypoint, host.env, stage.user, stage.workdir, stage.ports, stage.labels, stage.health, labels]);
  return {
    repo: '<none>',
    tag: '<none>',
    id: digest(`${stage.key}|${config}`),
    app: runsNode ? 'node-app' : (base?.app ?? 'shell'),
    version,
    sizeMi: Math.round(stage.sizeMi * 10) / 10,
    created: now,
    entrypoint: stage.entrypoint,
    cmd: stage.cmd,
    env: { ...host.env },
    workdir: stage.workdir,
    user: stage.user,
    ports: stage.ports,
    files,
    tools: [...new Set(tools)],
    layers: stage.layers,
    labels: { ...stage.labels, ...labels },
    users,
    ...(stage.health ? { healthcheck: stage.health } : {}),
  };
}

export { programFile };
