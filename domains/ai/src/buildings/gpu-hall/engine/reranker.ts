import { GIB, MIB } from './hardware';
import { isoTime, type Daemon, type HttpReply, type HttpRequest, type Machine, type Process, type Signal, type Sink } from './machine';
import type { Launcher } from './programs';
import { percentile } from './scheduler';
import { parseEnv } from './units';
import type { Launch } from './vllm';
import { json } from './vllm-http';

/**
 * The neighbour on the card: a small model that sorts search results. It works
 * in batches, a batch needs memory in proportion to its size, and what it has
 * taken once it keeps, as the memory pool of PyTorch does.
 */

export const RERANKER_BASE = 1.6 * GIB;
export const BYTES_PER_DOCUMENT = 64 * MIB;
/** Time of one batch: a fixed part and a part for each document. */
export const batchMs = (documents: number): number => 25 + 6 * documents;
/** Time of a request that is cut into batches of at most `size` documents. */
export function rerankMs(documents: number, size: number): number {
  let sum = 0;
  for (let left = documents; left > 0; left -= size) sum += batchMs(Math.min(left, size));
  return sum;
}

export interface Ranked {
  at: number;
  documents: number;
  ms: number;
  /** Batches that failed for lack of memory and were tried again with half the size. */
  retries: number;
  ok: boolean;
}

export class Reranker implements Daemon {
  readonly machine: Machine;
  readonly process: Process;
  readonly maxBatch: number;
  readonly port: number;
  readonly done: Ranked[] = [];
  private readonly launch: Launch;
  private readonly sink: Sink;
  private readonly card = 0;
  private free = 0;
  private working = 0;

  constructor(machine: Machine, launch: Launch, settings: { maxBatch: number; port: number }) {
    this.machine = machine;
    this.launch = launch;
    this.maxBatch = settings.maxBatch;
    this.port = settings.port;
    this.process = machine.spawn({ user: launch.user, command: launch.command, title: '/opt/reranker/venv/bin/python3', ramMiB: 1450, cpu: 4, signal: (signal) => this.signal(signal) });
    this.process.vram.set(this.card, Math.min(RERANKER_BASE, machine.free(this.card)));
    this.sink = launch.sink(() => this.process.pid);
    machine.daemons.add(this);
    this.log(`model loaded on cuda:0, max_batch=${this.maxBatch}`);
    this.log(`listening on 127.0.0.1:${this.port}`);
  }

  private log(text: string, level = 'INFO'): void {
    this.sink(this.machine.now, `${isoTime(this.machine.now).replace('T', ' ')} ${level} reranker: ${text}`);
  }

  private get held(): number {
    return this.process.vram.get(this.card) ?? 0;
  }

  /** Works on one request. Requests wait for each other. */
  rank(documents: number, at: number): Ranked {
    const begin = Math.max(at, this.free);
    let size = Math.min(this.maxBatch, documents);
    let retries = 0;
    for (;;) {
      const wanted = RERANKER_BASE + size * BYTES_PER_DOCUMENT;
      const missing = wanted - this.held;
      if (missing <= 0) break;
      const room = this.machine.free(this.card);
      this.process.vram.set(this.card, this.held + Math.min(missing, room));
      if (missing <= room) break;
      this.log(`CUDA out of memory in a batch of ${size} documents (tried to allocate ${(missing / GIB).toFixed(2)} GiB, ${(room / GIB).toFixed(2)} GiB free), trying again with ${Math.max(1, Math.floor(size / 2))}`, 'WARNING');
      retries++;
      if (size === 1) break;
      size = Math.floor(size / 2);
    }
    const ok = this.held >= RERANKER_BASE + size * BYTES_PER_DOCUMENT;
    const ms = ok ? rerankMs(documents, size) + retries * 40 : 40;
    this.free = begin + ms;
    this.working += ms;
    const result: Ranked = { at, documents, ms: this.free - at, retries, ok };
    this.done.push(result);
    if (this.done.length > 4000) this.done.splice(0, 2000);
    return result;
  }

  tick(): void {
    this.process.load.set(this.card, Math.min(0.5, this.working / 500));
    this.working = 0;
  }

  signal(signal: Signal): void {
    this.machine.daemons.delete(this);
    this.machine.exit(this.process.pid);
    this.launch.onExit(signal === 'KILL' ? 137 : 0);
  }

  handle(request: HttpRequest): HttpReply {
    const recent = this.done.slice(-200);
    if (request.path === '/health') return json(200, { status: 'ok' });
    if (request.path === '/metrics') {
      return {
        status: 200,
        type: 'text/plain',
        body: [
          `reranker_max_batch ${this.maxBatch}`,
          `reranker_requests_total ${this.done.length}`,
          `reranker_batch_retries_total ${this.done.reduce((sum, entry) => sum + entry.retries, 0)}`,
          `reranker_memory_reserved_bytes ${Math.round(this.held)}`,
          `reranker_latency_p95_ms ${percentile(recent.map((entry) => entry.ms), 95).toFixed(0)}`,
          '',
        ].join('\n'),
      };
    }
    return json(404, { detail: 'Not Found' });
  }
}

export const rerankerOf = (machine: Machine): Reranker | null => [...machine.daemons].find((daemon) => daemon instanceof Reranker) ?? null;

export const RERANKER_CONFIG = '/etc/reranker.conf';

export const rerankerLauncher: Launcher = (machine, _argv, launch) => {
  const { fs } = machine.host;
  const settings = { MAX_BATCH: '64', PORT: '8010', ...(fs.exists(RERANKER_CONFIG) ? parseEnv(fs.read(RERANKER_CONFIG)) : {}) };
  const [maxBatch, port] = [Number(settings.MAX_BATCH), Number(settings.PORT)];
  if (!Number.isInteger(maxBatch) || maxBatch < 1 || maxBatch > 512) return { error: `reranker: ${RERANKER_CONFIG}: MAX_BATCH must be a whole number from 1 to 512, got '${settings.MAX_BATCH}'`, code: 1 };
  if (!Number.isInteger(port) || machine.listeners.some((entry) => entry.port === port)) return { error: `reranker: cannot listen on port ${settings.PORT}`, code: 1 };
  if (machine.free(0) < RERANKER_BASE) return { error: 'reranker: torch.OutOfMemoryError: CUDA out of memory while loading the model', code: 1 };
  const reranker = new Reranker(machine, launch, { maxBatch, port });
  machine.listen({ port, address: '127.0.0.1', pid: reranker.process.pid, program: 'python3', open: true, handle: (request) => reranker.handle(request) });
  return { pid: reranker.process.pid, signal: (signal) => reranker.signal(signal) };
};
