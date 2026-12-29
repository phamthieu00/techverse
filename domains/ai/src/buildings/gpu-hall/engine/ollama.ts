import { answerTo, tokensOf, type Message } from './answers';
import { costsOf } from './costs';
import { GIB, gib, totalBytes } from './hardware';
import { commitOf } from './hub';
import { isoTime, type Daemon, type HttpReply, type HttpRequest, type Machine, type Process, type Signal, type Sink } from './machine';
import { ggufBytes, kvBytesPerToken, MEDIUM_SHAPE, SMALL_SHAPE, type GgufFormat, type Shape } from './models';
import type { Launcher } from './programs';
import { Engine, type Finished } from './scheduler';
import type { Launch } from './vllm';
import { epoch, json } from './vllm-http';

/**
 * A server of the Ollama kind: models as GGUF files with a tag, loaded when
 * the first request comes, thrown out when nobody asks for a while. Layers that
 * do not fit on a card stay with the CPU, and nothing complains.
 */

export interface Tag {
  name: string;
  shape: Shape;
  format: GgufFormat;
  parameters: string;
}

export const OLLAMA_VERSION = '0.40.26';
export const LIBRARY: readonly Tag[] = [
  { name: 'sampan:1.7b', shape: SMALL_SHAPE, format: 'q4_K_M', parameters: '1.7B' },
  { name: 'sampan:8b', shape: MEDIUM_SHAPE, format: 'q4_K_M', parameters: '8.0B' },
  { name: 'sampan:8b-instruct-q5_K_M', shape: MEDIUM_SHAPE, format: 'q5_K_M', parameters: '8.0B' },
  { name: 'sampan:8b-instruct-q8_0', shape: MEDIUM_SHAPE, format: 'q8_0', parameters: '8.0B' },
];
export const tagBytes = (tag: Tag): number => ggufBytes(tag.shape, tag.format);
export const tagId = (tag: Tag): string => commitOf(tag.name).slice(0, 12);

/** What the runner needs on every card it uses, besides layers and cache. */
export const CARD_OVERHEAD = 0.8 * GIB;
const DISK_SPEED = 1.6e9;
const MEMORY_SPEED = 5e9;
const BATCH = 512;

export interface Split {
  /** Layers on each card, by index of the machine. The last layer is the output matrix. */
  layers: { card: number; count: number; bytes: number }[];
  total: number;
  onHost: number;
  /** Bytes of weights, cache and overhead: all of them, and those on cards. */
  size: number;
  sizeOnCards: number;
}

/** Fills cards with as many layers as they hold. One card is enough if everything fits on it. */
export function splitLayers(tag: Tag, context: number, kvFactor: number, free: readonly { card: number; bytes: number }[]): Split {
  const total = tag.shape.layers + 1;
  const layer = tagBytes(tag) / total + (context * kvBytesPerToken(tag.shape) * kvFactor) / total;
  const order = [...free].sort((a, b) => b.bytes - a.bytes);
  const room = (bytes: number) => Math.max(0, Math.floor((bytes - CARD_OVERHEAD) / layer));
  const layers: Split['layers'] = [];
  let left = total;
  for (const { card, bytes } of order) {
    const count = Math.min(left, room(bytes));
    if (count === 0) continue;
    layers.push({ card, count, bytes: count * layer + CARD_OVERHEAD });
    left -= count;
    if (left === 0) break;
  }
  const sizeOnCards = layers.reduce((sum, entry) => sum + entry.bytes, 0);
  return { layers, total, onHost: left, size: sizeOnCards + left * layer, sizeOnCards };
}

export interface Runner {
  tag: Tag;
  process: Process;
  split: Split;
  engine: Engine;
  context: number;
  readyAt: number;
  loadMs: number;
  usedAt: number;
  /** Who waits for which request. */
  waiting: Map<string, (result: Finished | null) => void>;
}

const KV_FACTOR: Record<string, number> = { f16: 1, q8_0: 0.5, q4_0: 0.25 };

function durationOf(text: string | undefined): number {
  if (text === undefined || text === '') return 300_000;
  if (/^-/.test(text)) return Infinity;
  const match = /^(\d+)(s|m|h)?$/.exec(text);
  return match ? Number(match[1]) * ({ s: 1000, m: 60_000, h: 3_600_000 }[match[2] ?? 's'] ?? 1000) : 300_000;
}

export class OllamaServer implements Daemon {
  readonly machine: Machine;
  readonly launch: Launch;
  readonly process: Process;
  readonly tags = new Map<string, Tag>();
  readonly runners = new Map<string, Runner>();
  readonly settings: { context: number; parallel: number; keepAlive: number; kv: string; host: string; port: number };
  readonly answered: { at: number; tag: string; rate: number; onHost: number }[] = [];
  private readonly sink: Sink;
  private serial = 0;

  constructor(machine: Machine, launch: Launch, tags: readonly Tag[]) {
    this.machine = machine;
    this.launch = launch;
    for (const tag of tags) this.tags.set(tag.name, tag);
    const { env } = launch;
    const [host, port] = (env.OLLAMA_HOST ?? '127.0.0.1:11434').replace(/^https?:\/\//, '').split(':');
    const whole = (text: string | undefined, fallback: number) => (text !== undefined && /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : fallback);
    this.settings = { context: whole(env.OLLAMA_CONTEXT_LENGTH, 4096), parallel: whole(env.OLLAMA_NUM_PARALLEL, 1), keepAlive: durationOf(env.OLLAMA_KEEP_ALIVE), kv: env.OLLAMA_KV_CACHE_TYPE ?? 'f16', host: host || '0.0.0.0', port: whole(port, 11_434) };
    this.process = machine.spawn({ user: launch.user, command: launch.command, title: 'ollama', tty: launch.tty, ramMiB: 160, signal: (signal) => this.signal(signal) });
    this.sink = launch.sink(() => this.process.pid);
    machine.daemons.add(this);
    this.log('routes.go:1530', 'server config', `env="map[CUDA_VISIBLE_DEVICES:${env.CUDA_VISIBLE_DEVICES ?? ''} OLLAMA_CONTEXT_LENGTH:${this.settings.context} OLLAMA_HOST:http://${this.settings.host}:${this.settings.port} OLLAMA_KEEP_ALIVE:${env.OLLAMA_KEEP_ALIVE ?? '5m0s'} OLLAMA_KV_CACHE_TYPE:${this.settings.kv} OLLAMA_NUM_PARALLEL:${this.settings.parallel}]"`);
    this.log('routes.go:1583', `Listening on ${this.settings.host}:${this.settings.port} (version ${OLLAMA_VERSION})`);
    for (const card of launch.cards) this.log('types.go:42', 'inference compute', `id=GPU-${card} library=CUDA name="${machine.cards[card].name}" total="${gib(totalBytes(machine.cards[card]), 1)} GiB" available="${gib(machine.free(card), 1)} GiB"`);
  }

  log(source: string, message: string, fields = '', level = 'INFO'): void {
    const at = this.machine.now;
    this.sink(at, `time=${isoTime(at)}+07:00 level=${level} source=${source} msg="${message}"${fields === '' ? '' : ` ${fields}`}`);
  }

  signal(signal: Signal): void {
    for (const name of [...this.runners.keys()]) this.unload(name);
    this.machine.daemons.delete(this);
    this.machine.exit(this.process.pid);
    this.launch.onExit(signal === 'KILL' ? 137 : 0);
  }

  // --- Models ------------------------------------------------------------------------------------------

  /** `sampan` is short for `sampan:latest`, which this lab does not have: a tag is always written out. */
  find(name: string): Tag | undefined {
    return this.tags.get(name);
  }

  load(tag: Tag): Runner {
    const known = this.runners.get(tag.name);
    if (known) return known;
    const { machine, launch, settings } = this;
    const context = settings.context * settings.parallel;
    const split = splitLayers(tag, context, KV_FACTOR[settings.kv] ?? 1, launch.cards.map((card) => ({ card, bytes: machine.free(card) })));
    const warm = machine.pageCache.has(`ollama:${tag.name}`);
    machine.pageCache.add(`ollama:${tag.name}`);
    const loadMs = (tagBytes(tag) / (warm ? MEMORY_SPEED : DISK_SPEED)) * 1000 + 900;
    const readyAt = machine.now + loadMs;
    const process = machine.spawn({ user: launch.user, ppid: this.process.pid, command: `/usr/bin/ollama runner --model ${tag.name} --port 41233`, title: '/usr/bin/ollama', ramMiB: 700 + Math.round((split.size - split.sizeOnCards) / 1024 ** 2), cpu: 2, signal: () => this.unload(tag.name) });
    for (const entry of split.layers) process.vram.set(entry.card, entry.bytes);
    const perLayer = tagBytes(tag) / split.total;
    const costs = costsOf({ card: machine.cards[0], shape: tag.shape, onCard: perLayer * (split.total - split.onHost), cards: 1, copied: 0, onHost: perLayer * split.onHost });
    const engine = new Engine(readyAt, { tokens: context, maxSeqs: settings.parallel, batchedTokens: BATCH }, costs);
    const waiting: Runner['waiting'] = new Map();
    engine.onFinished = (result) => {
      const done = waiting.get(result.id);
      waiting.delete(result.id);
      done?.(result);
    };
    const runner: Runner = { tag, process, split, engine, context: settings.context, readyAt, loadMs, usedAt: readyAt, waiting };
    this.runners.set(tag.name, runner);
    this.log('sched.go:561', 'loading model', `model=${tag.name} required="${gib(split.size, 1)} GiB" kv_cache_tokens=${context} parallel=${settings.parallel}`);
    this.log('server.go:1312', `offloaded ${split.total - split.onHost}/${split.total} layers to GPU`);
    return runner;
  }

  unload(name: string): void {
    const runner = this.runners.get(name);
    if (!runner) return;
    this.runners.delete(name);
    this.machine.exit(runner.process.pid);
    for (const done of runner.waiting.values()) done(null);
  }

  /** Puts one request into the queue of a model, which is loaded first if it has to be. */
  submit(tag: Tag, size: { prompt: number; output: number }, done: (result: Finished | null) => void): Runner {
    const runner = this.load(tag);
    const id = `ollama-${++this.serial}`;
    runner.waiting.set(id, done);
    runner.engine.submit({ id, ...size }, Math.max(this.machine.now, runner.readyAt));
    return runner;
  }

  /** The share of a loaded model that a CPU computes, in percent, as `ollama ps` rounds it. */
  static hostShare({ split }: Runner): number {
    return Math.round((100 * (split.size - split.sizeOnCards)) / split.size);
  }

  tick(now: number): void {
    for (const [name, runner] of this.runners) {
      const { engine, process, split } = runner;
      if (now < runner.readyAt) continue;
      const before = { kernels: engine.totals.kernels, at: engine.now };
      if (!engine.idle) runner.usedAt = now;
      engine.run(now);
      const load = Math.min(1, (engine.totals.kernels - before.kernels) / Math.max(1, engine.now - before.at));
      for (const { card, count } of split.layers) process.load.set(card, (load * count) / Math.max(1, split.total - split.onHost));
      process.cpu = engine.idle ? 1 : 100 + 23 * OllamaServer.hostShare(runner);
      if (now - runner.usedAt > this.settings.keepAlive) this.unload(name);
    }
  }

  // --- Requests ---------------------------------------------------------------------------------------------

  /** Sends one request and lets the clock run until it is answered. */
  ask(tag: Tag, messages: readonly Message[], limit = Infinity): { text: string; prompt: number; output: number; promptMs: number; firstMs: number; totalMs: number; loadMs: number; rate: number } | null {
    const { machine, settings } = this;
    const at = machine.now;
    const fresh = !this.runners.has(tag.name);
    const { text, tokens } = answerTo(messages, { tokenizer: true, template: true, temperature: 0.2, adapter: null });
    const output = Math.min(tokens ?? 1, limit);
    let prompt = tokensOf(messages);
    if (prompt + output > settings.context) {
      this.log('runner.go:187', 'truncating input prompt', `limit=${settings.context} prompt=${prompt} keep=4 new=${settings.context}`, 'WARN');
      prompt = Math.max(1, settings.context - output);
    }
    let finished: Finished | null | undefined;
    const runner = this.submit(tag, { prompt, output }, (result) => {
      finished = result;
    });
    while (finished === undefined && machine.now < at + 900_000) machine.session.advance(250);
    const done = finished as Finished | null | undefined;
    if (!done) return null;
    const rate = done.output > 1 ? (1000 * (done.output - 1)) / (done.endedAt - done.firstAt) : 0;
    this.answered.push({ at: machine.now, tag: tag.name, rate, onHost: OllamaServer.hostShare(runner) });
    machine.record({ at: machine.now, unit: 'ollama', ident: 'ollama', pid: this.process.pid, text: `[GIN] 200 | ${((done.endedAt - at) / 1000).toFixed(3)}s | 127.0.0.1 | POST "/api/generate"` });
    return { text: limit < (tokens ?? 1) ? text.slice(0, limit * 4) : text, prompt, output, promptMs: done.firstAt - done.arrived, firstMs: done.firstAt - at, totalMs: done.endedAt - at, loadMs: fresh ? runner.loadMs : 38, rate };
  }

  handle(request: HttpRequest): HttpReply {
    const { method } = request;
    const path = request.path.split('?')[0];
    if (path === '/') return { status: 200, type: 'text/plain; charset=utf-8', body: 'Ollama is running' };
    if (path === '/api/version') return json(200, { version: OLLAMA_VERSION });
    if (path === '/api/tags' && method === 'GET') return json(200, { models: [...this.tags.values()].map((tag) => ({ name: tag.name, model: tag.name, size: tagBytes(tag), digest: commitOf(tag.name), details: { format: 'gguf', family: 'sampan', parameter_size: tag.parameters, quantization_level: tag.format.toUpperCase() } })) });
    if (path === '/api/ps' && method === 'GET') return json(200, { models: [...this.runners.values()].map((runner) => ({ name: runner.tag.name, model: runner.tag.name, size: Math.round(runner.split.size), size_vram: Math.round(runner.split.sizeOnCards), context_length: runner.context })) });
    if (path === '/v1/models' && method === 'GET') return json(200, { object: 'list', data: [...this.tags.keys()].map((id) => ({ id, object: 'model', created: epoch(this.machine.now), owned_by: 'library' })) });
    if (!['/api/generate', '/api/chat', '/v1/chat/completions'].includes(path)) return { status: 404, type: 'text/plain', body: '404 page not found' };
    if (method !== 'POST') return { status: 405, type: 'text/plain', body: '405 method not allowed' };
    return this.reply(path, request);
  }

  private reply(path: string, request: HttpRequest): HttpReply {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(request.body ?? '') as Record<string, unknown>;
    } catch {
      return json(400, { error: 'invalid character in the body of the request, it is not JSON' });
    }
    const name = String(body.model ?? '');
    const tag = this.find(name);
    const openai = path.startsWith('/v1');
    if (!tag) return json(404, openai ? { error: { message: `model '${name}' not found`, type: 'not_found_error', param: null, code: null } } : { error: `model '${name}' not found` });
    const messages = path === '/api/generate' ? [{ role: 'user', content: String(body.prompt ?? '') }] : ((Array.isArray(body.messages) ? body.messages : []) as Message[]).map((message) => ({ role: String(message.role), content: String(message.content) }));
    if (messages.length === 0) return json(400, { error: '[] is too short - \'messages\'' });
    const asked = openai ? body.max_tokens : (body.options as { num_predict?: number } | undefined)?.num_predict;
    const result = this.ask(tag, messages, typeof asked === 'number' && asked > 0 ? asked : undefined);
    if (!result) return json(500, { error: 'llama runner process has terminated' });
    const timing = { first: result.firstMs, total: result.totalMs };
    if (openai) return { ...json(200, { id: `chatcmpl-${this.serial}`, object: 'chat.completion', created: epoch(this.machine.now), model: name, choices: [{ index: 0, message: { role: 'assistant', content: result.text }, finish_reason: 'stop' }], usage: { prompt_tokens: result.prompt, completion_tokens: result.output, total_tokens: result.prompt + result.output } }), timing };
    const nano = (ms: number) => Math.round(ms * 1e6);
    const created = `${isoTime(this.machine.now - 25_200_000)}Z`;
    const part = (text: string) => (path === '/api/chat' ? { message: { role: 'assistant', content: text } } : { response: text });
    const last = { done: true, done_reason: 'stop', total_duration: nano(result.totalMs), load_duration: nano(result.loadMs), prompt_eval_count: result.prompt, prompt_eval_duration: nano(result.promptMs), eval_count: result.output, eval_duration: nano(result.rate > 0 ? ((result.output - 1) / result.rate) * 1000 : 0) };
    if (body.stream === false) return { ...json(200, { model: name, created_at: created, ...part(result.text), ...last }), timing };
    const words = result.text.match(/\s*\S+/g) ?? [];
    return { status: 200, type: 'application/x-ndjson', timing, body: `${[...words.map((word) => ({ model: name, created_at: created, ...part(word), done: false })), { model: name, created_at: created, ...part(''), ...last }].map((entry) => JSON.stringify(entry)).join('\n')}\n` };
  }
}

export const ollamaLauncher =
  (tags: readonly Tag[]): Launcher =>
  (machine, argv, launch) => {
    if (argv[1] !== 'serve') return { error: 'Error: only `ollama serve` stays as a service', code: 1 };
    const [host, port] = (launch.env.OLLAMA_HOST ?? '127.0.0.1:11434').replace(/^https?:\/\//, '').split(':');
    const number = Number(port ?? 11_434);
    if (machine.listeners.some((entry) => entry.port === number)) return { error: `Error: listen tcp ${host}:${number}: bind: address already in use`, code: 1 };
    const server = new OllamaServer(machine, launch, tags);
    machine.listen({ port: number, address: host === 'localhost' ? '127.0.0.1' : host || '0.0.0.0', pid: server.process.pid, program: 'ollama', open: true, handle: (request) => server.handle(request) });
    return { pid: server.process.pid, signal: (signal) => server.signal(signal) };
  };

export const ollamaOf = (machine: Machine): OllamaServer | null => [...machine.daemons].find((daemon) => daemon instanceof OllamaServer) ?? null;
