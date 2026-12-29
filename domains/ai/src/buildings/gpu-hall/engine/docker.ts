import { resolvePath } from '@techverse/practice-room';
import { commitOf } from './hub';
import type { Daemon, Machine } from './machine';
import { failed, vllmLauncher, type Launcher, type Program } from './programs';

/** As much of Docker as a GPU server needs: images, containers with cards, ports, volumes and restarts. */

export interface Mount {
  source: string;
  target: string;
  readOnly: boolean;
}

export interface RunSpec {
  name: string;
  image: string;
  args: string[];
  /** Cards by index, or null when the container asked for none. */
  cards: number[] | null;
  runtime: string | null;
  publish: { address: string; port: number; inside: number }[];
  mounts: Mount[];
  env: Record<string, string>;
  hostNetwork: boolean;
  restart: string;
  remove: boolean;
}

export interface Container {
  id: string;
  spec: RunSpec;
  created: number;
  since: number;
  state: 'running' | 'exited' | 'restarting';
  code: number;
  log: { at: number; text: string }[];
  program: Program | null;
  restartAt: number | null;
  tries: number;
  /** Stopped by hand: no policy brings it back. */
  halted: boolean;
}

export interface Image {
  repo: string;
  tag: string;
  size: number;
}

/** What the registry of the lab offers. */
export const REGISTRY: readonly Image[] = [
  { repo: 'ubuntu', tag: 'latest', size: 78.1e6 },
  { repo: 'ubuntu', tag: '24.04', size: 78.1e6 },
  { repo: 'vllm/vllm-openai', tag: 'latest', size: 23.4e9 },
  { repo: 'vllm/vllm-openai', tag: 'v0.36.0', size: 23.4e9 },
];
export const DAEMON_FILE = '/etc/docker/daemon.json';
/** The package that lets containers see a card. Docker looks for it when it starts, and only then. */
export const TOOLKIT = '/usr/bin/nvidia-ctk';

export const imageOf = (text: string): { repo: string; tag: string } => {
  const at = text.lastIndexOf(':');
  return at > text.lastIndexOf('/') ? { repo: text.slice(0, at), tag: text.slice(at + 1) } : { repo: text, tag: 'latest' };
};

export class Docker implements Daemon {
  readonly machine: Machine;
  readonly containers: Container[] = [];
  readonly images: Image[] = [REGISTRY[0]];
  running = false;
  knowsCards = false;
  runtimes: string[] = ['io.containerd.runc.v2', 'runc'];
  private serial = 0;

  constructor(machine: Machine) {
    this.machine = machine;
    machine.daemons.add(this);
  }

  /** `dockerd` begins: it reads its file once, and brings containers back that have a policy for it. */
  begin(): void {
    const { fs } = this.machine.host;
    this.running = true;
    this.knowsCards = fs.exists(TOOLKIT);
    this.runtimes = ['io.containerd.runc.v2', 'runc'];
    if (fs.exists(DAEMON_FILE)) {
      try {
        const file = JSON.parse(fs.read(DAEMON_FILE)) as { runtimes?: Record<string, unknown> };
        this.runtimes.splice(1, 0, ...Object.keys(file.runtimes ?? {}));
      } catch {
        this.runtimes = ['io.containerd.runc.v2', 'runc'];
      }
    }
    for (const container of this.containers) if (!container.halted && ['always', 'unless-stopped'].includes(container.spec.restart)) this.start(container);
  }

  end(): void {
    this.running = false;
    for (const container of this.containers) {
      if (container.state !== 'running') continue;
      const { halted } = container;
      container.halted = true;
      container.program?.signal('KILL');
      container.halted = halted;
    }
  }

  find(name: string): Container | undefined {
    return this.containers.find((entry) => entry.spec.name === name || (name.length >= 3 && entry.id.startsWith(name)));
  }

  hasImage(text: string): Image | undefined {
    const { repo, tag } = imageOf(text);
    return this.images.find((entry) => entry.repo === repo && entry.tag === tag);
  }

  /** Makes a container and starts it. The text says why it could not. */
  create(spec: RunSpec): { container: Container; error: string | null } {
    const container: Container = { id: commitOf(`${spec.name}${++this.serial}`) + commitOf(`${this.serial}${spec.image}`).slice(0, 24), spec, created: this.machine.now, since: this.machine.now, state: 'exited', code: 0, log: [], program: null, restartAt: null, tries: 0, halted: false };
    this.containers.push(container);
    return { container, error: this.start(container) };
  }

  /** Where a path inside a container lies on the disk of the machine. */
  private place({ id, spec }: Container, path: string): string {
    const full = resolvePath('/', path);
    const mount = [...spec.mounts].sort((a, b) => b.target.length - a.target.length).find(({ target }) => full === target || full.startsWith(`${target}/`));
    return mount ? resolvePath(mount.source, `.${full.slice(mount.target.length)}`) : `/var/lib/docker/overlay2/${id.slice(0, 12)}${full}`;
  }

  start(container: Container): string | null {
    const { machine } = this;
    const { spec } = container;
    if (container.state === 'running') return null;
    if (spec.cards !== null && !this.knowsCards) return 'could not select device driver "" with capabilities: [[gpu]]';
    if (spec.runtime !== null && !this.runtimes.includes(spec.runtime)) return `unknown or invalid runtime name: ${spec.runtime}`;
    const taken = spec.publish.find(({ port, address }) => machine.listeners.some((entry) => entry.port === port && (entry.address === address || entry.address === '0.0.0.0' || address === '0.0.0.0')));
    if (taken) return `failed to set up container networking: driver failed programming external connectivity on endpoint ${spec.name}: failed to bind host port ${taken.address}:${taken.port}/tcp: address already in use`;
    const argv = ['/usr/local/bin/vllm', 'serve', ...spec.args];
    const write = (at: number, text: string) => container.log.push(...text.split('\n').map((line) => ({ at, text: line })));
    Object.assign(container, { state: 'running', since: machine.now, code: 0, restartAt: null });
    const started = vllmLauncher(machine, argv, {
      user: 'root',
      env: spec.env,
      cwd: '/vllm-workspace',
      tty: '?',
      command: argv.join(' '),
      sink: () => write,
      cards: spec.cards ?? [],
      resolve: (path) => this.place(container, path),
      hub: this.place(container, `${spec.env.HF_HOME ?? '/root/.cache/huggingface'}/hub`),
      ...(spec.hostNetwork ? {} : { publish: (inside: number) => spec.publish.filter((entry) => entry.inside === inside).map(({ address, port }) => ({ address, port })) }),
      onExit: (code) => this.exited(container, code),
    });
    if (failed(started)) {
      write(machine.now, started.error);
      this.exited(container, started.code);
    } else container.program = started;
    return null;
  }

  private exited(container: Container, code: number): void {
    const { spec } = container;
    Object.assign(container, { state: 'exited', since: this.machine.now, code, program: null });
    const again = !container.halted && this.running && (['always', 'unless-stopped'].includes(spec.restart) || (spec.restart.startsWith('on-failure') && code !== 0));
    if (again) {
      container.state = 'restarting';
      container.restartAt = this.machine.now + Math.min(60_000, 100 * 2 ** container.tries++);
    } else if (spec.remove) this.containers.splice(this.containers.indexOf(container), 1);
  }

  stop(container: Container): void {
    container.halted = true;
    container.restartAt = null;
    if (container.state === 'restarting') container.state = 'exited';
    container.program?.signal('TERM');
    for (let i = 0; i < 20 && container.state === 'running'; i++) this.machine.session.advance(500);
    if (container.state === 'running') container.program?.signal('KILL');
  }

  tick(now: number): void {
    if (!this.running) return;
    for (const container of [...this.containers]) {
      if (container.restartAt !== null && container.restartAt <= now) this.start(container);
      else if (container.state === 'running' && now - container.since > 10_000) container.tries = 0;
    }
  }
}

/** Docker itself, as a service of systemd. */
export const dockerLauncher =
  (docker: Docker): Launcher =>
  (machine, _argv, launch) => {
    const process = machine.spawn({
      user: 'root',
      command: launch.command,
      title: 'dockerd',
      ramMiB: 84,
      signal: () => {
        docker.end();
        machine.exit(process.pid);
        launch.onExit(0);
      },
    });
    docker.begin();
    launch.sink(() => process.pid)(machine.now, 'level=info msg="API listen on /run/docker.sock"');
    return { pid: process.pid, signal: process.signal };
  };
