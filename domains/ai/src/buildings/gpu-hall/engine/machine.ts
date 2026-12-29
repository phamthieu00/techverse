import type { LocalizedText } from '@techverse/i18n';
import { appendLog, clock, firewallVerdict, resolveName, type Host, type Session, type World } from '@techverse/practice-room';
import { totalBytes, type GpuSpec } from './hardware';

/**
 * A server with one or more cards, and everything that runs on it. The clock
 * moves only when the learner acts; then every daemon lives through the time
 * that has passed, in slices of half a second.
 */

export interface HttpRequest {
  method: string;
  path: string;
  /** Names in lower case. */
  headers: Readonly<Record<string, string>>;
  body: string | null;
  /** Address of the caller. */
  from: string;
}

export interface HttpReply {
  status: number;
  type: string;
  body: string;
  /** Milliseconds until the first byte, and until the last. */
  timing?: { first: number; total: number };
}

export interface Listener {
  port: number;
  /** `0.0.0.0`, `127.0.0.1` or one address of the machine. */
  address: string;
  pid: number;
  program: string;
  /** Not yet answering: the port is taken, and a caller is refused. */
  open: boolean;
  /** Ports that Docker publishes are reached before the rules of ufw are asked. */
  aroundFirewall?: boolean;
  handle(request: HttpRequest): HttpReply;
}

export type Signal = 'INT' | 'TERM' | 'KILL';

export interface Process {
  pid: number;
  ppid: number;
  user: string;
  /** What `ps` shows. */
  command: string;
  /** What `nvidia-smi` shows. */
  title: string;
  started: number;
  /** Resident memory of the host, in MiB, and percent of one core. */
  ramMiB: number;
  cpu: number;
  tty: string;
  /** Bytes on each card, by index. */
  vram: Map<number, number>;
  /** Share of the time in which kernels of this process run, by card. */
  load: Map<number, number>;
  signal(signal: Signal): void;
}

export interface Daemon {
  tick(now: number): void;
}

export interface JournalEntry {
  at: number;
  unit: string;
  ident: string;
  pid: number;
  text: string;
  /** Syslog level: 3 is an error, 6 is information. */
  level: number;
}

/** Where the output of a program goes. */
export type Sink = (at: number, text: string) => void;

export interface Sample {
  at: number;
  /** Per card, 0 to 1. */
  load: number[];
  used: number[];
}

export type Reach = { ok: true; listener: Listener; ip: string } | { ok: false; error: 'dns' | 'refused' | 'timeout'; ip: string };

const SLICE = 500;
const SAMPLE_EVERY = 5_000;
const SAMPLES = 60;
const JOURNAL = 6_000;

export class Machine {
  readonly world: World;
  readonly host: Host;
  readonly cards: readonly GpuSpec[];
  readonly processes = new Map<number, Process>();
  readonly daemons = new Set<Daemon>();
  readonly journal: JournalEntry[] = [];
  readonly samples: Sample[] = [];
  /** Weight files that the kernel still holds in memory, so that they load faster. */
  readonly pageCache = new Set<string>();
  /** Bytes that are taken on the disk besides the files of the lab. */
  readonly disk = { size: 940e9, base: 212e9 };
  readonly ramMiB = 128_763;
  /** What somebody who sends a signal has to know about it. */
  readonly remarks: LocalizedText[] = [];
  listeners: Listener[] = [];
  session!: Session;
  private time: number;
  private sampledAt: number;

  constructor(world: World, host: Host, cards: readonly GpuSpec[]) {
    this.world = world;
    this.host = host;
    this.cards = cards;
    this.time = world.now;
    this.sampledAt = world.now;
  }

  get now(): number {
    return this.time;
  }

  /** Jumps over quiet time in which nothing worth a look happened. */
  skip(now: number): void {
    this.time = now;
    this.sampledAt = now;
  }

  /** Lives on until `now`. */
  catchUp(now: number): void {
    while (this.time < now) {
      this.time = Math.min(now, this.time + SLICE);
      for (const daemon of [...this.daemons]) daemon.tick(this.time);
      if (this.time - this.sampledAt < SAMPLE_EVERY) continue;
      this.sampledAt = this.time;
      this.samples.push({ at: this.time, load: this.cards.map((_, card) => this.load(card)), used: this.cards.map((_, card) => this.used(card)) });
      if (this.samples.length > SAMPLES) this.samples.shift();
    }
  }

  // --- Memory of the cards ----------------------------------------------------------------------

  used(card: number): number {
    let sum = 0;
    for (const entry of this.processes.values()) sum += entry.vram.get(card) ?? 0;
    return sum;
  }

  free(card: number): number {
    return totalBytes(this.cards[card]) - this.used(card);
  }

  load(card: number): number {
    let sum = 0;
    for (const entry of this.processes.values()) sum += entry.load.get(card) ?? 0;
    return Math.min(1, sum);
  }

  /** The three things a hand on the card would feel. */
  watts(card: number): number {
    const spec = this.cards[card];
    const load = this.load(card);
    const awake = this.used(card) > 0 ? 38 : 0;
    return Math.round(spec.idleWatts + awake + (spec.capWatts - spec.idleWatts - awake) * 0.95 * load);
  }

  celsius(card: number): number {
    return Math.round(31 + (this.watts(card) / this.cards[card].capWatts) * 40);
  }

  // --- Processes and ports -------------------------------------------------------------------------

  spawn(spec: Partial<Process> & Pick<Process, 'user' | 'command'>): Process {
    const pid = spec.pid ?? (this.host.nextPid += 7);
    const entry: Process = {
      ppid: 1,
      title: spec.command.split(' ')[0],
      started: this.time,
      ramMiB: 120,
      cpu: 0.2,
      tty: '?',
      vram: new Map(),
      load: new Map(),
      signal: () => this.exit(pid),
      ...spec,
      pid,
    };
    this.processes.set(pid, entry);
    return entry;
  }

  /** Takes a process and what it holds off the machine. */
  exit(pid: number): void {
    this.processes.delete(pid);
    this.listeners = this.listeners.filter((entry) => entry.pid !== pid);
  }

  listen(listener: Listener): boolean {
    const clash = this.listeners.some((entry) => entry.port === listener.port && (entry.address === listener.address || entry.address === '0.0.0.0' || listener.address === '0.0.0.0'));
    if (clash) return false;
    this.listeners.push(listener);
    return true;
  }

  /** What a connection from `from` to `target:port` finds. */
  reach(from: Host, target: string, port: number): Reach {
    const ip = resolveName(this.world, from, target);
    if (ip === null) return { ok: false, error: 'dns', ip: target };
    const local = ip.startsWith('127.');
    if ((local ? from.id : [...this.world.hosts.values()].find((host) => host.ip === ip)?.id) !== this.host.id) {
      return { ok: false, error: local || [...this.world.hosts.values()].some((host) => host.ip === ip) ? 'refused' : 'timeout', ip };
    }
    const listener = this.listeners.find((entry) => entry.port === port && entry.open && (entry.address === '0.0.0.0' || entry.address === ip));
    if (from.id !== this.host.id && !listener?.aroundFirewall) {
      const verdict = firewallVerdict(this.host, from.ip, port);
      if (verdict !== 'pass') return { ok: false, error: verdict === 'reject' ? 'refused' : 'timeout', ip };
    }
    return listener ? { ok: true, listener, ip } : { ok: false, error: 'refused', ip };
  }

  // --- Logs ---------------------------------------------------------------------------------------------

  record(entry: Omit<JournalEntry, 'level'> & { level?: number }): void {
    for (const text of entry.text.split('\n')) this.journal.push({ level: 6, ...entry, text });
    if (this.journal.length > JOURNAL) this.journal.splice(0, this.journal.length - JOURNAL);
  }

  /** Output that is appended to a file, as `> file` or a pane of the terminal does it. */
  fileSink(path: string): Sink {
    return (_at, text) => appendLog(this.world, this.host, path, text);
  }

  journalSink(unit: string, ident: string, pid: () => number): Sink {
    return (at, text) => this.record({ at, unit, ident, pid: pid(), text, level: /\b(ERROR|CRITICAL)\b|^Traceback|Error:/.test(text) ? 3 : 6 });
  }
}

/** `12-29 09:14:03`, as the server writes it. */
export const stamp = (at: number): string => `${clock.minute(at).slice(5, 10)} ${clock.time(at)}`;

/** `2026-12-29T09:14:03.250`, local time. */
export const isoTime = (at: number): string => `${clock.minute(at).slice(0, 10)}T${clock.time(at)}.${String(Math.floor(at % 1000)).padStart(3, '0')}`;
