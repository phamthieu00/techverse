import { createHost, FILE_COMMANDS, Session, sizeOf, SYSTEM_COMMANDS, type Command, type Frame, type Host, type SeedFile, type World } from '@techverse/practice-room';
import type { BenchResult } from './commands/bench';
import { repoNames } from './commands/hf';
import { BUILTINS, gpuCommands } from './commands';
import { ABSENT } from './commands/processes';
import { Docker, dockerLauncher } from './engine/docker';
import { A10 } from './engine/hardware';
import { keep } from './engine/hub';
import { Machine, type Signal } from './engine/machine';
import { filesOf, release } from './engine/models';
import { ollamaLauncher, ollamaOf, type Tag } from './engine/ollama';
import { vllmLauncher, type Launcher } from './engine/programs';
import { rerankerLauncher } from './engine/reranker';
import { Units } from './engine/units';

/** One machine with GPUs, two machines beside it, and the learner at its prompt. */

export interface ShellJob {
  id: number;
  pid: number;
  line: string;
  ended: number | null;
}

export interface GpuLab {
  world: World;
  session: Session;
  machine: Machine;
  /** The machine with the cards. */
  host: Host;
  /** Runs the web application that talks to the model. */
  app: Host;
  user: string;
  units: Units;
  docker: Docker;
  jobs: ShellJob[];
  benches: BenchResult[];
  /** Every signal somebody sent by hand. */
  signals: { at: number; pid: number; user: string; command: string; signal: Signal }[];
  freeDisk(): number;
}

/** Tuesday morning, 29 December 2026, 9:00 local time, in milliseconds since 1970 as if it were UTC. */
export const MORNING = 1_798_534_800_000;
const DAY = 86_400_000;
export const USER = 'ops';

const HOSTS = '127.0.0.1 localhost\n10.30.0.11 gpu-1\n10.30.0.21 app-1\n10.30.0.31 monitor-1\n';
const TOOLS = [...ABSENT, 'bc', 'df', 'docker', 'du', 'free', 'hf', 'jq', 'nohup', 'nproc', 'nvidia-ctk', 'nvidia-smi', 'ollama', 'pgrep', 'python', 'python3', 'vllm', 'watch'];

const unitFile = (description: string, exec: string, more = ''): string => `[Unit]\nDescription=${description}\nAfter=network-online.target\n\n[Service]\nExecStart=${exec}\n${more}\n[Install]\nWantedBy=multi-user.target\n`;

export const OLLAMA_UNIT = `[Unit]
Description=Ollama Service
After=network-online.target

[Service]
ExecStart=/usr/bin/ollama serve
User=ollama
Group=ollama
Restart=always
RestartSec=3
Environment="PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

[Install]
WantedBy=default.target
`;

export interface LabOptions {
  now?: number;
  cards?: 1 | 2;
  files?: Record<string, SeedFile | string>;
  /** Models that lie on the disk already. */
  models?: { dir: string; repo: string; owner: string }[];
  /** What the Ollama server of this machine has pulled. */
  tags?: readonly Tag[];
  accounts?: { name: string; uid: number; shell?: string; home?: string }[];
  firewall?: Partial<Host['firewall']>;
  /** Programs that only this job has. */
  launchers?: Record<string, Launcher>;
  /** Changes the machine before the learner sits down. */
  prepare?(lab: GpuLab): void;
  extra?(lab: GpuLab): Record<string, Command>;
}

/** A process that is just there. */
const resident =
  (title: string, ramMiB: number): Launcher =>
  (machine, _argv, launch) => {
    const entry = machine.spawn({ user: launch.user, command: launch.command, title, ramMiB, signal: () => {
      machine.exit(entry.pid);
      launch.onExit(0);
    } });
    return { pid: entry.pid, signal: entry.signal };
  };

export function openLab({ now = MORNING, cards = 1, files = {}, models = [], tags = [], accounts = [], firewall, launchers: own = {}, prepare, extra }: LabOptions = {}): GpuLab {
  const boot = now - 3 * DAY;
  const world: World = { hosts: new Map(), now: boot, facts: new Set(), scope: '10.30.0.0/24' };
  const home = { name: USER, uid: 1000, groups: ['sudo', 'docker', 'adm'], password: 'paper-gpu' };
  const host = createHost(
    {
      id: 'gpu-1',
      name: 'gpu-1',
      ip: '10.30.0.11',
      accounts: [home, { name: 'vllm', uid: 998, shell: '/usr/sbin/nologin', home: '/var/lib/vllm' }, { name: 'ollama', uid: 997, shell: '/usr/sbin/nologin', home: '/usr/share/ollama' }, ...accounts],
      tools: TOOLS,
      firewall: { active: false, incoming: 'deny', rules: [{ action: 'allow', port: 22, proto: 'tcp', from: 'any' }], ...firewall },
      files: {
        '/etc/hosts': HOSTS,
        '/etc/sudoers.d/90-ops': { content: `${USER} ALL=(ALL:ALL) NOPASSWD: ALL\n`, mode: 0o440 },
        '/usr/bin/dockerd': { content: '\u007fELF:dockerd', mode: 0o755 },
        '/usr/sbin/sshd': { content: '\u007fELF:sshd', mode: 0o755 },
        '/usr/lib/systemd/system/docker.service': unitFile('Docker Application Container Engine', '/usr/bin/dockerd -H fd://', 'Restart=always\n'),
        '/usr/lib/systemd/system/ssh.service': unitFile('OpenBSD Secure Shell server', '/usr/sbin/sshd -D', 'Restart=on-failure\n'),
        ...files,
      },
    },
    boot,
  );
  const beside = (id: string, ip: string): Host => createHost({ id, name: id, ip, accounts: [home], tools: ['jq'], files: { '/etc/hosts': HOSTS } }, boot);
  const app = beside('app-1', '10.30.0.21');
  for (const entry of [host, app, beside('monitor-1', '10.30.0.31')]) world.hosts.set(entry.id, entry);
  for (const { dir, repo, owner } of models) {
    const known = release(repo);
    if (known) keep(host.fs, dir, known, Object.keys(filesOf(known)), owner, now - 5 * DAY);
  }

  const machine = new Machine(world, host, Array.from({ length: cards }, () => A10));
  const docker = new Docker(machine);
  const launchers: Record<string, Launcher> = { vllm: vllmLauncher, ollama: ollamaLauncher(tags), reranker: rerankerLauncher, dockerd: dockerLauncher(docker), sshd: resident('sshd', 9), ...own };
  const units = new Units(machine, launchers);
  const programs: Record<string, Command> = { ...FILE_COMMANDS, ...SYSTEM_COMMANDS };
  const builtins: Record<string, Command> = { ...BUILTINS };
  // The parts need each other, so the lab is filled in step by step.
  const lab = { world, host, app, machine, docker, units, user: USER, jobs: [], benches: [], signals: [] } as unknown as GpuLab;
  lab.freeDisk = () => {
    let used = machine.disk.base;
    for (const [, node] of host.fs.walk('/', { name: 'root', uid: 0, groups: [] })) if (node.type === 'file') used += sizeOf(node);
    return machine.disk.size - used;
  };
  const { export: setVariable, unset, jobs, ...rest } = gpuCommands(lab, launchers);
  Object.assign(programs, rest);
  Object.assign(builtins, { export: setVariable, unset, jobs });
  lab.session = new Session({ world, host, user: USER, programs, builtins, extra: {}, suggest: (frame, words, last) => suggest(lab, frame, words, last) });
  machine.session = lab.session;
  world.onAdvance = (time) => machine.catchUp(time);

  machine.spawn({ pid: 1, ppid: 0, user: 'root', command: '/sbin/init', ramMiB: 13, signal: () => {} });
  for (const name of ['ssh', 'docker']) {
    units.enable(name);
    units.start(name);
  }
  world.now = now;
  machine.skip(now);
  prepare?.(lab);
  if (extra) for (const [name, run] of Object.entries(extra(lab))) (lab.session.extra as Map<string, Command>).set(name, run);
  world.facts.clear();
  return lab;
}

function suggest(lab: GpuLab, _frame: Frame, words: readonly string[], last: string): string[] | null {
  const [program, verb] = words[0] === 'sudo' ? words.slice(1) : words;
  if (last.startsWith('/') || last.startsWith('.') || last.startsWith('~')) return null;
  if ((program === 'hf' && verb === 'download') || (program === 'vllm' && verb === 'serve')) return repoNames();
  if (program === 'hf') return ['download', 'cache'];
  if (program === 'vllm') return ['serve', 'bench'];
  if (program === 'ollama') return verb === undefined ? ['list', 'ps', 'run', 'show', 'stop', 'serve', 'pull', 'rm'] : [...(ollamaOf(lab.machine)?.tags.keys() ?? [])];
  if (program === 'systemctl') return verb === undefined ? ['start', 'stop', 'restart', 'status', 'enable', 'disable', 'daemon-reload', 'cat', 'edit', 'is-active', 'show'] : lab.units.names;
  if (program === 'journalctl' && words.at(-1) === '-u') return lab.units.names;
  if (program === 'docker') return verb === undefined ? ['run', 'ps', 'logs', 'stop', 'start', 'restart', 'rm', 'images', 'pull', 'info'] : lab.docker.containers.map((entry) => entry.spec.name);
  if (program === 'ssh') return ['app-1', 'monitor-1'];
  return null;
}

/** The lab behind a session, for the screens and the checks of a job. */
const LABS = new WeakMap<Session, GpuLab>();

export function sit(lab: GpuLab): Session {
  LABS.set(lab.session, lab);
  return lab.session;
}

export function labOf(session: Session): GpuLab {
  const lab = LABS.get(session);
  if (!lab) throw new Error('This session does not belong to a GPU lab');
  return lab;
}
