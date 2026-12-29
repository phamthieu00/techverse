import { identityOf, resolvePath } from '@techverse/practice-room';
import type { Setup } from './answers';
import { costsOf } from './costs';
import { cached, HUB_SPEED, keep, snapshotDir, bytesOf } from './hub';
import { GIB, gib, totalBytes } from './hardware';
import { stamp, type Daemon, type Machine, type Process, type Signal, type Sink } from './machine';
import { CUDA_CONTEXT, planMemory, usedBytes, type MemoryPlan } from './memory';
import { familyOf, filesOf, kvBytesPerToken, loraBytes, ModelError, readModel, release, weightBytes, type ModelOnDisk } from './models';
import { Engine, type EngineRequest, type Finished } from './scheduler';
import type { ServeConfig } from './serve-config';
import { handleVllm } from './vllm-http';

export const VLLM_VERSION = '0.36.0';

/** How a program that stays is started: by the shell, by systemd or by Docker. */
export interface Launch {
  user: string;
  env: Readonly<Record<string, string>>;
  cwd: string;
  tty: string;
  command: string;
  sink(pid: () => number): Sink;
  /** The cards it can see, by their index on the machine. */
  cards: readonly number[];
  /** Where a path of the program lies on the disk of the machine: a container sees only what is mounted. */
  resolve(path: string): string;
  /** The cache of downloaded models. */
  hub: string;
  /** The ports of a container as the machine offers them. Without it the program listens by itself. */
  publish?: (port: number) => { address: string; port: number }[];
  onExit(code: number): void;
}

export interface Adapter {
  name: string;
  path: string;
  rank: number;
}

/** What a client sent, for those who check what happened. */
export interface Served {
  at: number;
  path: string;
  from: string;
  status: number;
  model: string;
  stream: boolean;
  finish: string;
}

export const IMPORT_MS = 6_000;
export const DISK_SPEED = 1.6e9;
export const MEMORY_SPEED = 5e9;
export const PROFILE_MS = 3_000;
export const GRAPH_MS = 8_000;
const STATS_EVERY = 10_000;
/** Buffers a step needs for a moment: a little always, and more for each prompt token. */
const stepBytes = (prefill: number): number => (0.06 + prefill * 0.00014) * GIB;

class StartError extends Error {
  readonly type: string;
  constructor(type: string, message: string) {
    super(message);
    this.type = type;
  }
}

/** One `vllm serve`: from the first line of its log to the last. */
export class VllmServer implements Daemon {
  readonly machine: Machine;
  readonly config: ServeConfig;
  readonly launch: Launch;
  readonly api: Process;
  state: 'starting' | 'ready' | 'stopping' | 'stopped' = 'starting';
  model: ModelOnDisk | null = null;
  plan: MemoryPlan | null = null;
  engine: Engine | null = null;
  maxModelLen = 0;
  readonly adapters: Adapter[] = [];
  readonly served: Served[] = [];
  /** Errors in answers since the start, by status. */
  readonly refused = new Map<number, number>();
  private workers: Process[] = [];
  private stages: { at: number; run(at: number): void }[] = [];
  private loading: { from: number; until: number; bytes: number } | null = null;
  private readonly sink: Sink;
  private readonly pending = new Map<string, (result: Finished | null) => void>();
  private serial = 0;
  private stats = { at: 0, prompt: 0, generated: 0, finished: 0, preemptions: 0 };

  constructor(machine: Machine, config: ServeConfig, launch: Launch) {
    this.machine = machine;
    this.config = config;
    this.launch = launch;
    this.api = machine.spawn({ user: launch.user, command: launch.command, title: 'vllm', tty: launch.tty, ramMiB: 910, cpu: 1.5, signal: (signal) => this.signal(signal) });
    this.sink = launch.sink(() => this.api.pid);
    machine.daemons.add(this);
    this.after(800, (at) => this.begin(at));
  }

  // --- Log -------------------------------------------------------------------------------------------

  log(at: number, place: string, text: string, level = 'INFO', who: 'api' | 'engine' = 'api'): void {
    const label = who === 'api' ? `APIServer pid=${this.api.pid}` : `EngineCore pid=${this.workers[0]?.pid ?? this.api.pid}`;
    for (const line of text.split('\n')) this.sink(at, `(${label}) ${level} ${stamp(at)} [${place}] ${line}`);
  }

  /** Lines of the web server, which have a shape of their own. */
  access(text: string): void {
    this.sink(this.machine.now, `(APIServer pid=${this.api.pid}) INFO:     ${text}`);
  }

  // --- Start --------------------------------------------------------------------------------------------

  private after(ms: number, run: (at: number) => void): void {
    this.stages.push({ at: this.machine.now + ms, run });
    this.stages.sort((a, b) => a.at - b.at);
  }

  private attempt(who: 'api' | 'engine', step: () => void): void {
    try {
      step();
    } catch (error) {
      const known = error instanceof StartError ? error : error instanceof ModelError ? new StartError('OSError', error.message) : null;
      if (!known) throw error;
      this.fail(who, known);
    }
  }

  private fail(who: 'api' | 'engine', { type, message }: StartError): void {
    const at = this.machine.now;
    if (who === 'engine') {
      this.log(at, 'core.py:1398', `EngineCore failed to start.\nTraceback (most recent call last):\n${type}: ${message}`, 'ERROR', 'engine');
      this.sink(at, `(APIServer pid=${this.api.pid}) RuntimeError: Engine core initialization failed. See root cause above. Failed core proc(s): {'EngineCore': 1}`);
    } else this.sink(at, `(APIServer pid=${this.api.pid}) Traceback (most recent call last):\n(APIServer pid=${this.api.pid}) ${type}: ${message}`);
    this.end(1);
  }

  private begin(at: number): void {
    this.attempt('api', () => {
      const { config, launch, machine } = this;
      this.log(at, 'api_utils.py:299', `version ${VLLM_VERSION}, model ${config.model}`);
      this.log(at, 'api_utils.py:233', `non-default args: ${JSON.stringify(config.given).replaceAll('"', "'").replaceAll("':", "': ").replaceAll(",'", ", '").replaceAll('true', 'True')}`);
      const address = config.host ?? '0.0.0.0';
      const places = launch.publish ? launch.publish(config.port) : [{ address: address === 'localhost' ? '127.0.0.1' : address, port: config.port }];
      for (const place of places) {
        const taken = !machine.listen({ ...place, pid: this.api.pid, program: 'vllm', open: false, ...(launch.publish ? { aroundFirewall: true } : {}), handle: (request) => handleVllm(this, request) });
        if (taken) throw new StartError('OSError', '[Errno 98] Address already in use');
      }
      if (launch.cards.length === 0) throw new StartError('RuntimeError', 'Failed to infer device type, please set the environment variable `VLLM_LOGGING_LEVEL=DEBUG` to turn on verbose logging to help debug the issue.');
      const dir = this.locate(at);
      if (dir !== null) this.after(IMPORT_MS / 2, (time) => this.resolve(time, dir));
    });
  }

  /** The directory of the model. Null while it is being downloaded: then the start goes on later. */
  private locate(at: number): string | null {
    const { config, launch, machine } = this;
    const { fs } = machine.host;
    const local = launch.resolve(resolvePath(launch.cwd, config.model));
    if (/^[./~]/.test(config.model) || fs.exists(local)) {
      if (!fs.exists(local)) throw new StartError('OSError', `Repo id must be in the form 'repo_name' or 'namespace/repo_name': '${config.model}'. Is it a path that does not exist?`);
      return local;
    }
    const found = cached(fs, launch.hub, config.model);
    if (found) return found;
    const known = release(config.model);
    if (!known) throw new StartError('OSError', `${config.model} is not a local folder and is not a valid model identifier listed on 'https://huggingface.co/models'`);
    const names = Object.keys(filesOf(known));
    const seconds = bytesOf(known, names) / HUB_SPEED;
    const dir = snapshotDir(launch.hub, known.repo);
    this.log(at, 'weight_utils.py:510', `Time spent downloading weights for ${known.repo}: ${seconds.toFixed(1)} seconds`);
    this.after(seconds * 1000, (time) => {
      keep(fs, dir, known, names, launch.user, time);
      this.attempt('api', () => this.resolve(time, dir));
    });
    return null;
  }

  private resolve(at: number, dir: string): void {
    this.attempt('api', () => {
      const { config, launch, machine } = this;
      if (!machine.host.fs.can(`${dir}/config.json`, identityOf(machine.host, launch.user), 'read') && machine.host.fs.exists(`${dir}/config.json`)) throw new StartError('PermissionError', `[Errno 13] Permission denied: '${config.model}/config.json'`);
      const model = readModel(machine.host.fs, dir);
      const { shape } = model;
      const own = model.format === 'bf16' ? null : model.format === 'fp8' ? 'compressed-tensors' : 'awq';
      if (config.quantization !== undefined) {
        const wanted = config.quantization;
        if (own !== null && wanted !== own) throw new StartError('ValueError', `Quantization method specified in the model config (${own}) does not match the quantization method specified in the \`quantization\` argument (${wanted}).`);
        if (own === null && wanted === 'fp8') Object.assign(model, { format: 'fp8', bytes: weightBytes(shape, 'fp8'), score: model.score - 0.4 });
        else if (own === null) throw new StartError('ValueError', `Cannot find the config file for ${wanted}. The weights of '${config.model}' are not quantized; this lab can quantize them while loading with 'fp8' only.`);
      }
      if (typeof config.maxModelLen === 'number' && config.maxModelLen > shape.context) {
        throw new StartError('ValueError', `User-specified max_model_len (${config.maxModelLen}) is greater than the derived max_model_len (max_position_embeddings=${shape.context} or model_max_length=None in model's config.json).`);
      }
      if (config.cards > launch.cards.length) throw new StartError('ValueError', `World size (${config.cards}) is larger than the number of available GPUs (${launch.cards.length}) in this node.`);
      if (shape.heads % config.cards !== 0) throw new StartError('ValueError', `Total number of attention heads (${shape.heads}) must be divisible by tensor parallel size (${config.cards}).`);
      if (config.lora.modules.length > 0 && !config.lora.enabled) throw new StartError('ValueError', 'LoRA is not enabled. Use --enable-lora to enable LoRA.');
      this.model = model;
      this.log(at, 'model.py:612', 'Resolved architecture: SampanForCausalLM');
      this.log(at, 'model.py:1890', `Using max model len ${typeof config.maxModelLen === 'number' ? config.maxModelLen : shape.context}`);
      this.after(IMPORT_MS / 2, (time) => this.startEngine(time));
    });
  }

  private startEngine(at: number): void {
    const { config, launch, machine, model } = this;
    if (!model) return;
    const title = (rank: number) => (config.cards === 1 ? 'VLLM::EngineCore' : `VLLM::Worker_TP${rank}`);
    this.workers = launch.cards.slice(0, config.cards).map((_, rank) => machine.spawn({ user: launch.user, ppid: this.api.pid, command: title(rank), title: title(rank), tty: launch.tty, ramMiB: 3400, cpu: 60, signal: (signal) => this.engineSignal(signal) }));
    this.attempt('engine', () => {
      const names = config.names.length > 0 ? config.names[0] : config.model;
      this.log(at, 'core.py:168', `Initializing a V1 LLM engine (v${VLLM_VERSION}) with config: model='${config.model}', tokenizer='${config.tokenizer ?? config.model}', dtype=torch.bfloat16, max_seq_len=${typeof config.maxModelLen === 'number' ? config.maxModelLen : model.shape.context}, tensor_parallel_size=${config.cards}, quantization=${model.format === 'bf16' ? 'None' : model.format === 'fp8' ? 'compressed-tensors' : 'awq'}, served_model_name=${names}, enable_prefix_caching=${config.prefixCaching ? 'True' : 'False'}`, 'INFO', 'engine');
      this.workers.forEach((worker, rank) => this.take(worker, launch.cards[rank], CUDA_CONTEXT));
      this.log(at, 'gpu_model_runner.py:3410', `Starting to load model ${config.model}...`, 'INFO', 'engine');
      const share = this.weightsPerCard();
      this.workers.forEach((worker, rank) => this.room(worker, launch.cards[rank], share));
      const read = model.bytes / (machine.pageCache.has(model.dir) ? MEMORY_SPEED : DISK_SPEED);
      this.loading = { from: at, until: at + read * 1000, bytes: share };
      this.after(read * 1000, (time) => this.loaded(time, read));
    });
  }

  private weightsPerCard(): number {
    const { config, model } = this;
    if (!model) return 0;
    const wide = model.format === 'bf16' && ['float', 'float32'].includes(config.dtype) ? 2 : 1;
    const lora = config.lora.enabled ? loraBytes(model.shape, config.lora.maxRank) * config.lora.slots : 0;
    return Math.max(0, (model.bytes * wide) / config.cards - config.offloadGiB * GIB) + lora / config.cards;
  }

  /** Throws the way PyTorch does when a card has no room for so many bytes more. */
  private room(worker: Process, card: number, bytes: number): void {
    const problem = this.shortage(worker, card, bytes);
    if (problem !== null) throw new StartError('torch.OutOfMemoryError', problem);
  }

  private shortage(worker: Process, card: number, bytes: number): string | null {
    const { machine } = this;
    if (machine.free(card) >= bytes) return null;
    const amount = (value: number) => (value < GIB ? `${(value / 1024 ** 2).toFixed(2)} MiB` : `${gib(value)} GiB`);
    const own = worker.vram.get(card) ?? 0;
    const others = [...machine.processes.values()].filter((entry) => entry !== worker && (entry.vram.get(card) ?? 0) > 0).map((entry) => `Process ${entry.pid} has ${amount(entry.vram.get(card) ?? 0)} memory in use. `);
    return `CUDA out of memory. Tried to allocate ${amount(bytes)}. GPU ${this.launch.cards.indexOf(card)} has a total capacity of ${gib(totalBytes(machine.cards[card]))} GiB of which ${amount(Math.max(0, machine.free(card)))} is free. ${others.join('')}Including non-PyTorch memory, this process has ${amount(own)} memory in use. If reserved but unallocated memory is large try setting PYTORCH_ALLOC_CONF=expandable_segments:True to avoid fragmentation.`;
  }

  private take(worker: Process, card: number, bytes: number): void {
    this.room(worker, card, bytes);
    worker.vram.set(card, (worker.vram.get(card) ?? 0) + bytes);
  }

  private loaded(at: number, seconds: number): void {
    const { machine, model, launch } = this;
    if (!model) return;
    this.loading = null;
    machine.pageCache.add(model.dir);
    this.attempt('engine', () => {
      const share = this.weightsPerCard();
      this.workers.forEach((worker, rank) => {
        worker.vram.set(launch.cards[rank], CUDA_CONTEXT);
        this.take(worker, launch.cards[rank], share);
      });
      this.log(at, 'default_loader.py:581', `Loading weights took ${seconds.toFixed(2)} seconds`, 'INFO', 'engine');
      this.log(at, 'gpu_model_runner.py:492', `Model loading took ${gib(share)} GiB memory and ${(seconds + 0.6).toFixed(6)} seconds`, 'INFO', 'engine');
      this.after(PROFILE_MS, (time) => this.profile(time));
    });
  }

  private profile(at: number): void {
    const { config, launch, machine, model } = this;
    if (!model) return;
    this.attempt('engine', () => {
      const { shape } = model;
      // The fullest card decides: every worker gets a cache of the same size.
      const plans = this.workers.map((worker, rank) => {
        const card = launch.cards[rank];
        const total = totalBytes(machine.cards[card]);
        return planMemory(shape, model.bytes, total, machine.free(card) + (worker.vram.get(card) ?? 0), {
          ...(config.share !== undefined ? { share: config.share } : {}),
          ...(config.kvBytes !== undefined ? { kvBytes: config.kvBytes } : {}),
          maxSeqs: config.maxSeqs,
          batchedTokens: config.batchedTokens,
          eager: config.eager,
          cards: config.cards,
          offload: config.offloadGiB * GIB,
          lora: config.lora.enabled ? { rank: config.lora.maxRank, slots: config.lora.slots } : null,
        });
      });
      const plan = plans.reduce((least, entry) => (entry.cache < least.cache ? entry : least));
      this.log(at, 'gpu_worker.py:970', `Available KV cache memory: ${gib(plan.cache)} GiB`, 'INFO', 'engine');
      const hint =
        config.share !== undefined && config.share < 1
          ? `The KV cache gets what is left after the model, its activations, CUDA graphs and warmup within \`gpu_memory_utilization\`=${config.share}; increase it (with the extensible KV cache it defaults to 1.0) or decrease \`max_model_len\` or \`max_num_seqs\`.`
          : 'The extensible KV cache already takes all device memory left after the model, its activations, CUDA graphs and warmup; decrease `max_model_len` or `max_num_seqs`, or the model needs a device with more memory.';
      const more = 'See https://docs.vllm.ai/en/latest/configuration/conserving_memory/ for more details.';
      if (plan.cache <= 0) throw new StartError('ValueError', `No available memory for the cache blocks. ${hint} ${more}`);
      this.maxModelLen = config.maxModelLen === 'auto' ? Math.min(shape.context, plan.tokens) : (config.maxModelLen ?? shape.context);
      if (this.maxModelLen > plan.tokens) {
        const needed = (this.maxModelLen * kvBytesPerToken(shape)) / config.cards;
        throw new StartError('ValueError', `To serve at least one request with the model's max seq len (${this.maxModelLen}), (${gib(needed)} GiB KV cache is needed, which is larger than the available KV cache memory (${gib(plan.cache)} GiB). Based on the available memory, the estimated maximum model length is ${plan.tokens}. ${hint} Decreasing \`max_model_len\` also reduces what is needed. ${more}`);
      }
      this.plan = plan;
      this.log(at, 'kv_cache_utils.py:1203', `GPU KV cache size: ${plan.tokens.toLocaleString('en-US')} tokens, Maximum concurrency for ${this.maxModelLen.toLocaleString('en-US')} tokens per request: ${(plan.tokens / this.maxModelLen).toFixed(2)}x`, 'INFO', 'engine');
      this.workers.forEach((worker, rank) => {
        worker.vram.set(launch.cards[rank], 0);
        this.take(worker, launch.cards[rank], usedBytes(plan));
      });
      const warmup = config.eager ? 500 : GRAPH_MS;
      this.after(warmup, (time) => this.open(time, warmup));
    });
  }

  private open(at: number, warmup: number): void {
    const { config, model, plan, machine, launch } = this;
    if (!model || !plan) return;
    this.attempt('engine', () => {
      if (!config.eager) this.log(at, 'gpu_model_runner.py:1331', `Graph capturing finished in ${Math.round(warmup / 1000)} secs, took ${gib(plan.graphs)} GiB`, 'INFO', 'engine');
      this.log(at, 'core.py:446', `init engine (profile, create kv cache, warmup model) took ${((PROFILE_MS + warmup) / 1000).toFixed(2)} s`, 'INFO', 'engine');
      for (const module of config.lora.modules) this.adapters.push(this.readAdapter(module));
    });
    if (this.state !== 'starting') return;
    const costs = costsOf({ card: machine.cards[launch.cards[0]], shape: model.shape, onCard: plan.weights + plan.lora, cards: config.cards, copied: Math.min(config.offloadGiB * GIB, model.bytes / config.cards), onHost: 0 });
    this.engine = new Engine(at, { tokens: plan.tokens, maxSeqs: config.maxSeqs, batchedTokens: config.batchedTokens }, costs, ({ prefill }) => {
      for (const [rank, worker] of this.workers.entries()) {
        const problem = this.shortage(worker, launch.cards[rank], stepBytes(prefill));
        if (problem !== null) return problem;
      }
      return null;
    });
    this.engine.onFinished = (result) => {
      const done = this.pending.get(result.id);
      this.pending.delete(result.id);
      done?.(result);
    };
    this.stats.at = at;
    this.log(at, 'entry.py:135', "Supported tasks: ['generate']");
    for (const { name, path } of this.adapters) this.log(at, 'serving.py:176', `Loaded new LoRA adapter: name '${name}', path '${path}'`);
    this.log(at, 'entry.py:139', `Starting vLLM server on http://${config.host ?? '0.0.0.0'}:${config.port}`);
    this.log(at, 'launcher.py:219', 'Available routes are:');
    for (const route of ['/health', '/metrics', '/v1/models', '/v1/chat/completions', '/v1/completions', '/tokenize', '/version']) this.log(at, 'launcher.py:229', `Route: ${route}, Methods: ${/chat|completions|tokenize/.test(route) ? 'POST' : 'GET'}`);
    this.access(`Started server process [${this.api.pid}]`);
    this.access('Waiting for application startup.');
    this.access('Application startup complete.');
    this.state = 'ready';
    for (const listener of machine.listeners) if (listener.pid === this.api.pid) listener.open = true;
    for (const worker of this.workers) worker.cpu = 12;
  }

  private readAdapter({ name, path }: { name: string; path: string }): Adapter {
    const { config, launch, machine, model } = this;
    const { fs } = machine.host;
    const dir = launch.resolve(resolvePath(launch.cwd, path));
    const file = `${dir}/adapter_config.json`;
    if (!fs.exists(file)) throw new StartError('ValueError', `Loading lora ${name} failed: No adapter found for ${path}`);
    if (!fs.can(file, identityOf(machine.host, launch.user), 'read')) throw new StartError('PermissionError', `[Errno 13] Permission denied: '${path}/adapter_config.json'`);
    const rank = Number((JSON.parse(fs.read(file)) as { r?: number }).r ?? 0);
    if (rank > config.lora.maxRank) throw new StartError('ValueError', `LoRA rank ${rank} is greater than max_lora_rank ${config.lora.maxRank}.`);
    const weights = `${dir}/adapter_model.safetensors`;
    const size = fs.exists(weights) ? fs.stat(weights) : null;
    if (!model || size?.type !== 'file' || size.size !== loraBytes(model.shape, rank)) throw new StartError('RuntimeError', `The adapter in '${path}' was made for another base model: the size of its matrices does not match.`);
    return { name, path, rank };
  }

  // --- Work --------------------------------------------------------------------------------------------------

  get names(): string[] {
    return this.config.names.length > 0 ? this.config.names : [this.config.model];
  }

  /** What decides about the quality of answers, read from the files the server was started with. */
  setup(adapter: string | null, temperature: number | undefined): Setup {
    const { config, launch, machine, model } = this;
    const { fs } = machine.host;
    const family = (path: string) => (fs.exists(path) ? familyOf(fs.read(path)) : null);
    const place = (text: string) => {
      const local = launch.resolve(resolvePath(launch.cwd, text));
      return fs.exists(local) ? local : (cached(fs, launch.hub, text) ?? local);
    };
    const own = family(`${model?.dir}/tokenizer.json`);
    const tokenizer = config.tokenizer === undefined ? own : family(`${place(config.tokenizer)}/tokenizer.json`);
    const written = config.template === undefined ? family(`${model?.dir}/chat_template.jinja`) : (family(place(config.template)) ?? familyOf(config.template));
    return { tokenizer: tokenizer === own, template: written === own, temperature: temperature ?? this.defaultTemperature(), adapter };
  }

  /** What a request gets that names no temperature: the advice of the model, or 1 when the server ignores it. */
  defaultTemperature(): number {
    const { config, machine, model, launch } = this;
    if (config.generation === 'vllm') return 1;
    const dir = config.generation === 'auto' ? model?.dir : launch.resolve(resolvePath(launch.cwd, config.generation));
    const file = `${dir}/generation_config.json`;
    if (!machine.host.fs.exists(file)) return 1;
    try {
      return (JSON.parse(machine.host.fs.read(file)) as { temperature?: number }).temperature ?? 1;
    } catch {
      return 1;
    }
  }

  submit(request: Omit<EngineRequest, 'id'>, at: number, done: (result: Finished | null) => void): string | null {
    if (this.state !== 'ready' || !this.engine) {
      done(null);
      return null;
    }
    const id = `chatcmpl-${(this.api.pid * 7919 + ++this.serial * 104_729).toString(16).padStart(12, '0')}`;
    this.pending.set(id, done);
    const { shared, ...rest } = request;
    this.engine.submit({ ...rest, id, ...(shared && this.config.prefixCaching ? { shared } : {}) }, at);
    return id;
  }

  // --- Time ------------------------------------------------------------------------------------------------------

  tick(now: number): void {
    while (this.state !== 'stopped' && this.stages[0]?.at <= now) this.stages.shift()?.run(now);
    if (this.state === 'stopped') return;
    if (this.loading) {
      const { from, until, bytes } = this.loading;
      const part = Math.min(1, (now - from) / (until - from));
      this.workers.forEach((worker, rank) => worker.vram.set(this.launch.cards[rank], Math.min(CUDA_CONTEXT + bytes * part, (worker.vram.get(this.launch.cards[rank]) ?? 0) + this.machine.free(this.launch.cards[rank]))));
    }
    const { engine } = this;
    if (!engine) return;
    const before = { kernels: engine.totals.kernels, at: engine.now };
    const problem = engine.run(now);
    const load = Math.min(1, (engine.totals.kernels - before.kernels) / Math.max(1, engine.now - before.at));
    this.workers.forEach((worker, rank) => worker.load.set(this.launch.cards[rank], load));
    if (problem !== null) {
      this.crash(now, problem);
      return;
    }
    if (now - this.stats.at >= STATS_EVERY) this.report(now);
  }

  private report(now: number): void {
    const { engine, stats, plan } = this;
    if (!engine || !plan) return;
    const { totals } = engine;
    const seconds = (now - stats.at) / 1000;
    const [prompt, generated, finished, preemptions] = [totals.prompt - stats.prompt, totals.generated - stats.generated, totals.finished - stats.finished, totals.preemptions - stats.preemptions];
    this.stats = { at: now, prompt: totals.prompt, generated: totals.generated, finished: totals.finished, preemptions: totals.preemptions };
    if (!this.config.logStats || (prompt + generated === 0 && engine.idle)) return;
    this.log(now, 'loggers.py:291', `Engine 000: Avg prompt throughput: ${(prompt / seconds).toFixed(1)} tokens/s, Avg generation throughput: ${(generated / seconds).toFixed(1)} tokens/s, Running: ${engine.running.length} reqs, Waiting: ${engine.waiting.length} reqs, Finished: ${finished} reqs, ${preemptions > 0 ? `Preemptions: ${preemptions}, ` : ''}GPU KV cache usage: ${((100 * engine.used) / plan.tokens).toFixed(1)}%, Prefix cache hit rate: ${((100 * totals.prefixHits) / Math.max(1, totals.prefixQueries)).toFixed(1)}%`);
  }

  // --- End ---------------------------------------------------------------------------------------------------------

  private crash(at: number, problem: string): void {
    this.log(at, 'core.py:1851', `EngineCore encountered a fatal error.\nTraceback (most recent call last):\ntorch.OutOfMemoryError: ${problem}`, 'ERROR', 'engine');
    this.dead(at);
  }

  private dead(at: number): void {
    this.log(at, 'launcher.py:368', '[shutdown] API server: EngineCore died unexpectedly; exiting non-zero', 'ERROR');
    this.end(1);
  }

  private engineSignal(signal: Signal): void {
    if (this.state === 'ready') {
      if (signal !== 'KILL') this.log(this.machine.now, 'core.py:1787', `[shutdown] EngineCore: trigger received signal=SIG${signal}`, 'INFO', 'engine');
      this.dead(this.machine.now);
    } else this.end(1);
  }

  signal(signal: Signal): void {
    const { now } = this.machine;
    if (signal === 'KILL') {
      this.end(137);
      return;
    }
    if (this.state === 'stopping') return;
    if (this.state === 'starting') {
      this.sink(now, `(APIServer pid=${this.api.pid}) KeyboardInterrupt: terminated`);
      this.end(signal === 'INT' ? 130 : 143);
      return;
    }
    this.state = 'stopping';
    this.log(now, 'launcher.py:276', '[shutdown] API server: shutdown triggered');
    this.log(now, 'core.py:1787', '[shutdown] EngineCore: trigger received signal=SIGTERM', 'INFO', 'engine');
    this.stages = [];
    this.after(1500, (at) => {
      this.log(at, 'launcher.py:345', '[shutdown] API server: engine client stopped');
      this.access('Shutting down');
      this.access('Waiting for application shutdown.');
      this.access('Application shutdown complete.');
      this.access(`Finished server process [${this.api.pid}]`);
      this.end(0);
    });
  }

  private end(code: number): void {
    if (this.state === 'stopped') return;
    this.state = 'stopped';
    this.engine = null;
    this.stages = [];
    this.loading = null;
    this.machine.daemons.delete(this);
    for (const worker of this.workers) this.machine.exit(worker.pid);
    this.machine.exit(this.api.pid);
    for (const done of this.pending.values()) done(null);
    this.pending.clear();
    this.launch.onExit(code);
  }
}
