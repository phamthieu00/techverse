import { createHost, type DirNode, type FsNode, type Host, type Result } from '@techverse/practice-room';
import { APPS, type App, type Dial, type HttpRequest, type HttpResponse, type Process } from '../cluster/apps';
import type { HttpResult } from '../cluster/network';
import { PRIVATE_HOST, parseRef, type Image, type Registry } from '../cluster/registry';
import { attach, descend, newDir, programOf, type LogLine } from '../cluster/runtime';
import { parseScript, play } from '../cluster/script';
import { digest, hash } from '../cluster/units';
import type { OpsLab } from '../lab';
import type { Net } from '../tools/net';

/** The Docker engine of the bastion: images, containers, networks and volumes. */
export interface Mount {
  kind: 'bind' | 'volume';
  /** Path on the host, or name of a volume. */
  source: string;
  target: string;
  readOnly: boolean;
}

export interface Health {
  test: string;
  interval: number;
  retries: number;
  startPeriod: number;
}

export interface ContainerSpec {
  name: string;
  /** The reference as it was typed. */
  ref: string;
  image: Image;
  /** Replaces CMD. */
  args?: string[];
  entrypoint?: string[];
  env: Record<string, string>;
  ports: { host: number; container: number }[];
  mounts: Mount[];
  /** Network name and the extra names it answers to there. */
  networks: Map<string, string[]>;
  restart: 'no' | 'always' | 'unless-stopped' | 'on-failure';
  memoryMi: number | null;
  cpus: number | null;
  user: string;
  workdir: string;
  hostname?: string;
  labels: Record<string, string>;
  autoRemove: boolean;
  tty: boolean;
  /** Keeps standard input open. */
  stdin: boolean;
  health: Health | null;
}

export interface Box {
  id: string;
  spec: ContainerSpec;
  state: 'created' | 'running' | 'paused' | 'restarting' | 'exited';
  created: number;
  startedAt: number;
  ended: { code: number; at: number; oom: boolean; error?: string } | null;
  restarts: number;
  retryAt: number;
  process: Process | null;
  script: Generator<number, number> | null;
  wakeAt: number;
  /** A shell somebody sits in. */
  attached: boolean;
  /** Stopped on purpose: no restart policy brings it back. */
  stopped: boolean;
  log: LogLine[];
  host: Host;
  ips: Map<string, string>;
  health: { status: 'starting' | 'healthy' | 'unhealthy'; next: number; fails: number } | null;
}

export interface Volume {
  name: string;
  dir: DirNode;
  data: Record<string, string>;
  created: number;
  labels: Record<string, string>;
}

export interface Network {
  name: string;
  id: string;
  subnet: number;
  labels: Record<string, string>;
}

export class DockerError extends Error {}

/** Only Debian brings awk in this lab. */
export const systemOf = (image: Image): string => (image.tools.includes('awk') ? 'Debian GNU/Linux 13' : 'Alpine Linux v3.23');

export const shortId = (id: string): string => id.slice(0, 12);
export const isPrivate = (ref: string): boolean => parseRef(ref).host === PRIVATE_HOST;

export class Docker {
  readonly images = new Map<string, Image>();
  readonly boxes = new Map<string, Box>();
  readonly volumes = new Map<string, Volume>();
  readonly networks = new Map<string, Network>();
  /** Steps that a build may skip. */
  readonly cache = new Map<string, number>();
  private readonly lab: OpsLab;
  private serial = 0;
  private seen: number;

  constructor(lab: OpsLab) {
    this.lab = lab;
    this.seen = lab.world.now;
    for (const name of ['bridge', 'host', 'none']) this.networks.set(name, { name, id: digest(`net:${name}`), subnet: 17, labels: {} });
    const { registry } = lab.cluster;
    for (const ref of ['nginx:1.29-alpine', 'alpine:3.23']) {
      const image = registry.find(ref);
      if (image) this.images.set(ref, image);
    }
  }

  get now(): number {
    return this.lab.world.now;
  }
  get registry(): Registry {
    return this.lab.cluster.registry;
  }
  get up(): boolean {
    return this.lab.bastion.services.get('docker')?.running === true;
  }

  // --- Images ------------------------------------------------------------------------------------

  /** The login kept in ~/.docker/config.json, as `user:password`. */
  loginFor(host: string): string | null {
    const { fs } = this.lab.bastion;
    const path = '/home/ops/.docker/config.json';
    if (!fs.exists(path)) return null;
    try {
      const auth = (JSON.parse(fs.read(path)) as { auths?: Record<string, { auth: string }> }).auths?.[host]?.auth;
      return auth ? atob(auth) : null;
    } catch {
      return null;
    }
  }

  find(ref: string): Image | undefined {
    const { full } = parseRef(ref);
    const id = ref.replace(/^sha256:/, '');
    return this.images.get(full) ?? (/^[0-9a-f]{6,64}$/.test(id) ? [...this.images.values()].find((image) => image.id.startsWith(id)) : undefined);
  }

  /** Names that point at one image. */
  tagsOf(image: Image): string[] {
    return [...this.images].filter(([, entry]) => entry.id === image.id).map(([name]) => name);
  }

  /** Fetches an image. The caller lets the seconds pass. */
  pull(ref: string): { image: Image; seconds: number } {
    const { full, host, repo } = parseRef(ref);
    const result = this.registry.pull(ref, this.loginFor(host));
    if ('error' in result) {
      if (result.error === 'unauthorized') throw new DockerError(`Error response from daemon: Head "https://${host}/v2/${repo.replace(`${host}/`, '')}/manifests/${parseRef(ref).tag}": no basic auth credentials`);
      const known = [...this.registry.images.values()].some((image) => image.repo === repo);
      if (host !== 'docker.io') throw new DockerError(`Error response from daemon: failed to resolve reference "${full}": ${full}: not found`);
      const place = `docker.io/${repo.includes('/') ? '' : 'library/'}${full}`;
      throw new DockerError(known ? `Error response from daemon: failed to resolve reference "${place}": ${place}: not found` : `Error response from daemon: pull access denied for ${repo}, repository does not exist or may require 'docker login'`);
    }
    const known = new Set([...this.images.values()].flatMap((image) => image.layers.map((layer) => layer.id)));
    const missing = result.image.layers.filter((layer) => !known.has(layer.id)).reduce((sum, layer) => sum + layer.sizeMi, 0);
    this.images.set(full, result.image);
    return { image: result.image, seconds: Math.ceil(missing / 60) };
  }

  /** Bytes that images, containers and volumes take on the disk. */
  bytes(): number {
    const layers = new Map([...this.images.values()].flatMap((image) => image.layers.map((layer) => [layer.id, layer.sizeMi] as const)));
    return [...layers.values()].reduce((sum, size) => sum + size, 0) * 1_048_576;
  }

  // --- Containers ----------------------------------------------------------------------------------

  box(name: string): Box {
    const found = [...this.boxes.values()].find((box) => box.spec.name === name) ?? (/^[0-9a-f]{3,64}$/.test(name) ? [...this.boxes.values()].find((box) => box.id.startsWith(name)) : undefined);
    if (!found) throw new DockerError(`Error response from daemon: No such container: ${name}`);
    return found;
  }

  network(name: string): Network {
    const found = this.networks.get(name) ?? [...this.networks.values()].find((network) => network.id.startsWith(name));
    if (!found) throw new DockerError(`Error response from daemon: network ${name} not found`);
    return found;
  }

  volume(name: string, labels: Record<string, string> = {}): Volume {
    const known = this.volumes.get(name);
    if (known) return known;
    const volume: Volume = { name, dir: newDir(this.now), data: {}, created: this.now, labels };
    this.volumes.set(name, volume);
    return volume;
  }

  addNetwork(name: string, labels: Record<string, string> = {}): Network {
    if (this.networks.has(name)) throw new DockerError(`Error response from daemon: network with name ${name} already exists`);
    const network = { name, id: digest(`net:${name}:${++this.serial}`), subnet: 18 + this.serial, labels };
    this.networks.set(name, network);
    return network;
  }

  join(box: Box, name: string, aliases: string[] = []): void {
    const network = this.network(name);
    if (box.spec.networks.has(network.name)) throw new DockerError(`Error response from daemon: endpoint with name ${box.spec.name} already exists in network ${network.name}`);
    box.spec.networks.set(network.name, aliases);
    box.ips.set(network.name, `172.${network.subnet}.0.${2 + this.serial++}`);
  }

  create(spec: ContainerSpec): Box {
    for (const box of this.boxes.values()) if (box.spec.name === spec.name) throw new DockerError(`Error response from daemon: Conflict. The container name "/${spec.name}" is already in use by container "${box.id}". You have to remove (or rename) that container to be able to reuse that name.`);
    const networks = [...spec.networks.keys()].map((name) => this.network(name));
    const id = digest(`box:${spec.name}:${++this.serial}:${this.now}`);
    const ips = new Map(networks.map((network) => [network.name, network.name === 'none' ? '' : network.name === 'host' ? this.lab.bastion.ip : `172.${network.subnet}.0.${2 + (this.serial % 250)}`]));
    const host = this.buildHost(id, spec, [...ips.values()][0] ?? '');
    const box: Box = { id, spec, state: 'created', created: this.now, startedAt: 0, ended: null, restarts: 0, retryAt: 0, process: null, script: null, wakeAt: 0, attached: false, stopped: false, log: [], host, ips, health: null };
    this.boxes.set(id, box);
    return box;
  }

  private buildHost(id: string, spec: ContainerSpec, ip: string): Host {
    const { image } = spec;
    const user = spec.user || 'root';
    const known = ['root', 'daemon', 'www-data'].includes(user);
    const host = createHost(
      {
        id: `docker/${id}`,
        name: spec.hostname ?? shortId(id),
        ip,
        os: systemOf(image),
        accounts: known ? [] : [{ name: user, uid: /^\d+$/.test(user) ? Number(user) : 1000, home: `/home/${user}`, shell: '/bin/sh' }],
        programs: image.tools,
        env: { ...image.env, ...spec.env },
        files: { ...image.files, '/etc/hosts': `127.0.0.1\tlocalhost\n${ip}\t${spec.hostname ?? shortId(id)}\n`, '/etc/resolv.conf': 'nameserver 127.0.0.11\noptions ndots:0\n' },
      },
      this.now,
    );
    if (spec.workdir !== '/' && !host.fs.exists(spec.workdir)) host.fs.seed({ [spec.workdir]: { dir: true, owner: user } });
    for (const mount of spec.mounts) {
      let node: FsNode | undefined;
      if (mount.kind === 'volume') {
        const volume = this.volume(mount.source);
        // An empty volume starts with what the image has at that place.
        const own = host.fs.exists(mount.target) ? host.fs.stat(mount.target) : undefined;
        if (volume.dir.entries.size === 0 && own?.type === 'dir') for (const [name, entry] of own.entries) volume.dir.entries.set(name, structuredClone(entry));
        node = volume.dir;
      } else {
        const { fs } = this.lab.bastion;
        // Docker creates a missing source as an empty directory, which surprises everybody once.
        if (!fs.exists(mount.source)) fs.seed({ [mount.source]: { dir: true, mtime: this.now } });
        node = descend(fs.root, mount.source);
      }
      if (node) attach(host, mount.target, node);
    }
    return host;
  }

  start(box: Box): void {
    if (box.state === 'running') return;
    const { spec } = box;
    for (const { host } of spec.ports) {
      const taken = [...this.boxes.values()].find((other) => other !== box && other.state === 'running' && other.spec.ports.some((port) => port.host === host));
      if (taken || this.lab.forwards.has(host)) {
        box.ended = { code: 128, at: this.now, oom: false, error: 'port' };
        throw new DockerError(`Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint ${spec.name} (${digest(box.id).slice(0, 12)}): Bind for 0.0.0.0:${host} failed: port is already allocated`);
      }
    }
    const program = programOf(spec.image, spec.entrypoint, spec.args ?? (spec.entrypoint ? [] : undefined));
    if ('missing' in program) {
      box.ended = { code: 127, at: this.now, oom: false, error: 'exec' };
      throw new DockerError(`Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "${program.missing}": executable file not found in $PATH`);
    }
    Object.assign(box, { state: 'running', startedAt: this.now, stopped: false, ended: null, script: null, process: null, wakeAt: this.now, health: spec.health ? { status: 'starting', next: this.now + spec.health.interval * 1000, fails: 0 } : null });
    const isShell = 'app' in program && (program.app === APPS.shell || program.app === APPS.node);
    if (isShell || ('script' in program && spec.stdin && /^(sh|bash|ash)$/.test(program.script.trim()))) {
      // A shell or a REPL lives as long as somebody holds its input open.
      if (spec.stdin) box.attached = true;
      else this.end(box, 0);
      return;
    }
    if ('script' in program) {
      box.script = play(parseScript(program.script), {
        exec: (line) => {
          const { out = '', err = '', code = 0 } = this.inside(box, line);
          return { out, err, code };
        },
        print: (text) => this.write(box, text),
      });
      this.step(box);
      return;
    }
    box.process = this.processOf(box, program.app, program.args);
    const early = program.app.exit?.(box.process);
    if (early && early.after === 0) {
      this.write(box, early.logs);
      this.end(box, early.code);
    } else if (!early) this.write(box, program.app.banner?.(box.process) ?? []);
  }

  /** Runs a command in a container as its own user, in its working directory. */
  inside(box: Box, line: string): Result {
    const { session, world } = this.lab;
    return session.runScript({ session, world, host: box.host, user: box.spec.user || 'root', cwd: box.spec.workdir, stdin: null, tty: false, depth: 2 }, line);
  }

  private processOf(box: Box, app: App, args: string[]): Process {
    const { spec } = box;
    const store = spec.mounts.find((mount) => mount.kind === 'volume');
    const data = store ? this.volume(store.source).data : ((box as Box & { data?: Record<string, string> }).data ??= {});
    const net = () => this.netOf(box);
    const clock = () => this.now;
    return {
      name: box.host.name,
      app,
      version: spec.image.version,
      env: box.host.env,
      args,
      cwd: spec.workdir,
      file: (path) => (box.host.fs.exists(path) && box.host.fs.stat(path).type === 'file' ? box.host.fs.read(path) : null),
      data,
      get uptime() {
        return Math.round((clock() - box.startedAt) / 1000);
      },
      get now() {
        return clock();
      },
      load: 0,
      cpuLimit: spec.cpus === null ? null : spec.cpus * 1000,
      dial: (host, port) => net().dial(host, port),
    };
  }

  write(box: Box, lines: string | readonly string[]): void {
    for (const text of (typeof lines === 'string' ? lines.replace(/\n$/, '').split('\n') : lines).flatMap((entry) => entry.split('\n'))) box.log.push({ at: this.now, text });
    if (box.log.length > 400) box.log = box.log.slice(-400);
  }

  end(box: Box, code: number, oom = false): void {
    Object.assign(box, { state: 'exited', process: null, script: null, attached: false, ended: { code, at: this.now, oom }, health: null });
    const { restart, autoRemove } = box.spec;
    const again = !box.stopped && (restart === 'always' || restart === 'unless-stopped' || (restart === 'on-failure' && code !== 0));
    if (again) {
      box.restarts++;
      box.state = 'restarting';
      box.retryAt = this.now + Math.min(60, 2 ** Math.min(6, box.restarts)) * 1000;
    } else if (autoRemove) this.remove(box);
  }

  /** Seconds it takes until the container has ended after SIGTERM, at most `grace`. */
  stop(box: Box, grace: number): number {
    box.stopped = true;
    if (box.state !== 'running' && box.state !== 'paused') {
      if (box.state === 'restarting') box.state = 'exited';
      return 0;
    }
    const wish = box.process ? box.process.app.stop : null;
    const seconds = wish === null || wish > grace ? grace : wish;
    this.end(box, wish === null || wish > grace ? 137 : 0);
    return seconds;
  }

  remove(box: Box, volumes = false): void {
    this.boxes.delete(box.id);
    if (volumes || box.spec.autoRemove) for (const mount of box.spec.mounts) if (mount.kind === 'volume' && /^[0-9a-f]{64}$/.test(mount.source)) this.volumes.delete(mount.source);
  }

  // --- Time -------------------------------------------------------------------------------------------

  catchUp(until: number): void {
    if (!this.up) {
      this.seen = until;
      return;
    }
    const seconds = Math.floor((until - this.seen) / 1000);
    this.seen += seconds * 1000;
    if (this.boxes.size === 0) return;
    for (let i = 0; i < seconds; i++) for (const box of [...this.boxes.values()]) this.tick(box);
  }

  private step(box: Box): void {
    const step = box.script?.next();
    if (!step) return;
    if (step.done) this.end(box, step.value);
    else box.wakeAt = this.now + step.value * 1000;
  }

  private tick(box: Box): void {
    if (box.state === 'restarting' && this.now >= box.retryAt) {
      box.state = 'exited';
      try {
        this.start(box);
      } catch {
        this.end(box, 128);
      }
      return;
    }
    if (box.state !== 'running') return;
    if (box.script) {
      if (this.now >= box.wakeAt) this.step(box);
      return;
    }
    const { process, spec } = box;
    if (!process) return;
    const { app, uptime } = process;
    if (uptime <= 5 || uptime % 10 === 0) {
      const last = app.exit?.(process);
      if (last && uptime >= last.after) {
        this.write(box, last.logs);
        this.end(box, last.code);
        return;
      }
    }
    if (spec.memoryMi !== null && app.memory(process) > spec.memoryMi) {
      this.end(box, 137, true);
      return;
    }
    const line = app.chatter?.(process);
    if (line) this.write(box, line);
    if (box.health && spec.health && this.now >= box.health.next) this.check(box, spec.health);
  }

  private check(box: Box, health: Health): void {
    if (!box.health) return;
    const { code = 0 } = this.inside(box, health.test);
    box.health.next = this.now + health.interval * 1000;
    if (code === 0) Object.assign(box.health, { status: 'healthy', fails: 0 });
    else if (++box.health.fails >= health.retries && this.now - box.startedAt >= health.startPeriod * 1000) box.health.status = 'unhealthy';
  }

  // --- Network -------------------------------------------------------------------------------------------

  private reach(box: Box, port: number): Dial {
    const { process } = box;
    return box.state === 'running' && process && process.uptime >= process.app.boot && process.app.ports(process).includes(port) ? { ok: true, peer: process } : { ok: false, error: 'refused' };
  }

  /** Finds a container by a name that works on a network they share. The default bridge knows no names. */
  private peer(from: Box, host: string): { box: Box; ip: string } | null {
    for (const [name] of from.spec.networks) {
      for (const box of this.boxes.values()) {
        const aliases = box.spec.networks.get(name);
        const ip = box.ips.get(name) ?? '';
        if (aliases === undefined || box.state !== 'running') continue;
        if (ip !== '' && ip === host) return { box, ip };
        if (name !== 'bridge' && [box.spec.name, shortId(box.id), ...aliases].includes(host)) return { box, ip };
      }
    }
    return null;
  }

  netOf(box: Box): Net {
    const outside = () => this.lab.netOf(this.lab.bastion);
    const offline = box.spec.networks.has('none');
    const wide = box.spec.networks.has('host');
    const local = /^(localhost|127\.0\.0\.1)$/;
    const isIp = /^\d+(\.\d+){3}$/;
    const dial = (host: string, port: number): Dial => {
      if (local.test(host)) return wide ? outside().dial(host, port) : this.reach(box, port);
      const found = this.peer(box, host);
      if (found) {
        const reached = this.reach(found.box, port);
        if (reached.ok) this.lab.world.facts.add(`dial:${host}:${port}`);
        return reached;
      }
      if (offline) return { ok: false, error: 'timeout' };
      return isIp.test(host) && host.startsWith('172.') ? { ok: false, error: 'timeout' } : outside().dial(host, port);
    };
    return {
      nameserver: offline ? '' : '127.0.0.11',
      dial,
      resolve: (host) => {
        if (isIp.test(host)) return { name: host, ip: host };
        const found = this.peer(box, host);
        return found ? { name: host, ip: found.ip } : offline ? null : outside().resolve(host);
      },
      http: (url, options): HttpResult => {
        if (!local.test(url.host) && !this.peer(box, url.host) && !offline) return outside().http(url, options);
        const found = dial(url.host, url.port);
        if (!found.ok) return { ok: false, error: found.error, path: [] };
        const response = this.serve(found.peer, { method: options.method ?? 'GET', host: options.header ?? url.host, path: url.path }, [...box.ips.values()][0] ?? '');
        return response ? { ok: true, response, path: [] } : { ok: false, error: 'timeout', path: [] };
      },
    };
  }

  /** What answers on a published port of the bastion, or null when nothing is published there. */
  published(port: number): Dial | null {
    for (const box of this.boxes.values()) {
      if (box.state !== 'running') continue;
      const entry = box.spec.ports.find((candidate) => candidate.host === port);
      if (entry) return this.reach(box, entry.container);
      if (box.spec.networks.has('host') && this.reach(box, port).ok) return this.reach(box, port);
    }
    return null;
  }

  /** Asks a program in a container. A web server writes it down. */
  serve(peer: Process, request: HttpRequest, from = '172.17.0.1'): HttpResponse | undefined {
    const response = peer.app.http?.(peer, request);
    const box = [...this.boxes.values()].find((entry) => entry.process === peer);
    if (response && box?.spec.image.app === 'nginx') {
      const [, day, month, year, time] = /^\w+, (\d+) (\w+) (\d+) (\S+)/.exec(new Date(this.now - 25_200_000).toUTCString())?.slice(0) ?? [];
      this.write(box, `${from} - - [${day}/${month}/${year}:${time} +0000] "${request.method} ${request.path} HTTP/1.1" ${response.status} ${response.body.length} "-" "curl/8.17.0" "-"`);
    }
    return response;
  }

  boxOf(host: Host): Box | undefined {
    return host.id.startsWith('docker/') ? this.boxes.get(host.id.slice(7)) : undefined;
  }
}

/** The command a container runs, entry point first. */
export const commandLine = (box: Box): string => {
  const { spec } = box;
  return [...(spec.entrypoint ?? spec.image.entrypoint), ...(spec.args ?? (spec.entrypoint ? [] : spec.image.cmd))].join(' ');
};

/** A name like Docker gives to a container that got none. */
const FIRST = ['brave', 'calm', 'eager', 'gentle', 'jolly', 'kind', 'lucid', 'quiet', 'swift', 'witty'];
const SECOND = ['curie', 'hopper', 'lovelace', 'turing', 'noether', 'ritchie', 'torvalds', 'hamilton', 'dijkstra', 'liskov'];
export const petName = (seed: string): string => `${FIRST[hash(seed) % FIRST.length]}_${SECOND[hash(`${seed}!`) % SECOND.length]}`;
