/** The command line of `vllm serve`, read the way its own parser reads it. */

export interface LoraModule {
  name: string;
  path: string;
}

export interface ServeConfig {
  model: string;
  host: string | null;
  port: number;
  keys: string[];
  names: string[];
  /** Undefined: what the model says. `auto`: as much as fits. */
  maxModelLen?: number | 'auto';
  share?: number;
  kvBytes?: number;
  maxSeqs: number;
  batchedTokens: number;
  cards: number;
  dtype: string;
  quantization?: string;
  tokenizer?: string;
  template?: string;
  /** `auto`, `vllm` or a directory. */
  generation: string;
  lora: { enabled: boolean; modules: LoraModule[]; maxRank: number; slots: number };
  prefixCaching: boolean;
  eager: boolean;
  offloadGiB: number;
  logRequests: boolean;
  logStats: boolean;
  /** What the learner set, for the line `non-default args` of the log. */
  given: Record<string, string | number | boolean>;
}

type Kind = 'text' | 'int' | 'size' | 'float' | 'share' | 'on' | 'many';
interface Flag {
  name: string;
  kind: Kind;
  set(config: ServeConfig, value: string, number: number): void;
}

const flag = (name: string, kind: Kind, set: Flag['set']): Flag => ({ name, kind, set });

const FLAGS: readonly Flag[] = [
  flag('--model', 'text', (config, value) => (config.model = value)),
  flag('--host', 'text', (config, value) => (config.host = value)),
  flag('--port', 'int', (config, _, number) => (config.port = number)),
  flag('--api-key', 'many', (config, value) => config.keys.push(value)),
  flag('--served-model-name', 'many', (config, value) => config.names.push(value)),
  flag('--max-model-len', 'size', (config, value, number) => (config.maxModelLen = value === 'auto' || number === -1 ? 'auto' : number)),
  flag('--gpu-memory-utilization', 'share', (config, _, number) => (config.share = number)),
  flag('--kv-cache-memory-bytes', 'size', (config, _, number) => (config.kvBytes = number)),
  flag('--max-num-seqs', 'int', (config, _, number) => (config.maxSeqs = number)),
  flag('--max-num-batched-tokens', 'size', (config, _, number) => (config.batchedTokens = number)),
  flag('--tensor-parallel-size', 'int', (config, _, number) => (config.cards = number)),
  flag('--dtype', 'text', (config, value) => (config.dtype = value)),
  flag('--quantization', 'text', (config, value) => (config.quantization = value)),
  flag('--tokenizer', 'text', (config, value) => (config.tokenizer = value)),
  flag('--chat-template', 'text', (config, value) => (config.template = value)),
  flag('--generation-config', 'text', (config, value) => (config.generation = value)),
  flag('--enable-lora', 'on', (config) => (config.lora.enabled = true)),
  flag('--lora-modules', 'many', (config, value) => config.lora.modules.push(readModule(value))),
  flag('--max-lora-rank', 'int', (config, _, number) => (config.lora.maxRank = number)),
  flag('--max-loras', 'int', (config, _, number) => (config.lora.slots = number)),
  flag('--enable-prefix-caching', 'on', (config) => (config.prefixCaching = true)),
  flag('--no-enable-prefix-caching', 'on', (config) => (config.prefixCaching = false)),
  flag('--disable-prefix-caching', 'on', (config) => (config.prefixCaching = false)),
  flag('--enforce-eager', 'on', (config) => (config.eager = true)),
  flag('--cpu-offload-gb', 'float', (config, _, number) => (config.offloadGiB = number)),
  flag('--enable-log-requests', 'on', (config) => (config.logRequests = true)),
  flag('--disable-log-stats', 'on', (config) => (config.logStats = false)),
  // Nothing in this lab depends on them, and they do no harm.
  flag('--trust-remote-code', 'on', () => {}),
  flag('--seed', 'int', () => {}),
];

const SHORT: Record<string, string> = { '-tp': '--tensor-parallel-size', '-q': '--quantization' };

/** Options of the real program that this lab leaves out. Better to say so than to call them unknown. */
const NOT_HERE = new Set([
  '--pipeline-parallel-size', '-pp', '--data-parallel-size', '-dp', '--tokenizer-mode', '--load-format', '--hf-overrides', '--root-path', '--scheduling-policy', '--stream-interval', '--long-prefill-token-threshold',
  '--kv-offloading-size', '--ssl-keyfile', '--ssl-certfile', '--tool-call-parser', '--enable-auto-tool-choice', '--reasoning-parser', '--max-cpu-loras', '--speculative-config', '--distributed-executor-backend',
  '--allowed-origins', '--uvicorn-log-level', '--revision', '--download-dir', '--override-generation-config', '--block-size', '--compilation-config', '--enable-chunked-prefill', '--config',
]);

const DTYPES = ['auto', 'half', 'float16', 'bfloat16', 'float', 'float32'];

class ArgumentError extends Error {}

/** `name=path`, or JSON with the same two fields. */
function readModule(text: string): LoraModule {
  if (text.startsWith('{')) {
    try {
      const { name, path } = JSON.parse(text) as Partial<LoraModule>;
      if (name && path) return { name, path };
    } catch {
      // Falls through to the message below.
    }
    throw new ArgumentError(`argument --lora-modules: Invalid JSON format for --lora-modules: ${text}`);
  }
  const at = text.indexOf('=');
  if (at <= 0 || at === text.length - 1) throw new ArgumentError(`argument --lora-modules: Invalid format for --lora-modules: ${text}. Expected 'name=path' or JSON`);
  return { name: text.slice(0, at), path: text.slice(at + 1) };
}

const SIZES: Record<string, number> = { k: 1e3, m: 1e6, g: 1e9, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

function readNumber({ name, kind }: Flag, value: string): number {
  if (kind === 'size') {
    if (value === 'auto') return -1;
    const match = /^(-?\d+(?:\.\d+)?)([kKmMgG]?)$/.exec(value);
    if (match) return Math.round(Number(match[1]) * (SIZES[match[2]] ?? 1));
  } else if (kind === 'int' && /^-?\d+$/.test(value)) return Number(value);
  else if ((kind === 'float' || kind === 'share') && /^-?\d*\.?\d+$/.test(value)) return Number(value);
  throw new ArgumentError(`argument ${name}: invalid ${kind === 'size' ? 'human_readable_int' : kind === 'share' ? 'float' : kind} value: '${value}'`);
}

export type Parsed = { ok: true; config: ServeConfig } | { ok: false; error: string };

export function parseServe(args: readonly string[], env: Readonly<Record<string, string>> = {}): Parsed {
  const config: ServeConfig = {
    model: '',
    host: null,
    port: 8000,
    keys: [],
    names: [],
    maxSeqs: 256,
    batchedTokens: 2048,
    cards: 1,
    dtype: 'auto',
    generation: 'auto',
    lora: { enabled: false, modules: [], maxRank: 16, slots: 1 },
    prefixCaching: true,
    eager: false,
    offloadGiB: 0,
    logRequests: false,
    logStats: true,
    given: {},
  };
  try {
    for (let i = 0; i < args.length; i++) {
      const [typed, joined] = args[i].startsWith('--') ? args[i].split(/=(.*)/s) : [args[i], undefined];
      if (!typed.startsWith('-')) {
        if (config.model !== '') throw new ArgumentError(`unrecognized arguments: ${typed}`);
        config.model = typed;
        config.given.model_tag = typed;
        continue;
      }
      const name = SHORT[typed] ?? typed.replaceAll('_', '-');
      const found = FLAGS.find((entry) => entry.name === name);
      if (!found) throw new ArgumentError(NOT_HERE.has(name) ? `${typed} exists in the real program, but this lab does not model it: leave it out here` : `unrecognized arguments: ${typed}`);
      const key = name.slice(2).replaceAll('-', '_');
      if (found.kind === 'on') {
        found.set(config, '', 0);
        config.given[key] = true;
        continue;
      }
      const values: string[] = joined !== undefined ? [joined] : [];
      while (joined === undefined && i + 1 < args.length && (!args[i + 1].startsWith('-') || /^-\d/.test(args[i + 1])) && (values.length === 0 || found.kind === 'many')) values.push(args[++i]);
      if (values.length === 0) throw new ArgumentError(`argument ${name}: expected ${found.kind === 'many' ? 'at least one argument' : 'one argument'}`);
      for (const value of values) {
        const number = found.kind === 'text' || found.kind === 'many' ? 0 : readNumber(found, value);
        found.set(config, value, number);
        config.given[key] = found.kind === 'text' || found.kind === 'many' ? (key === 'api_key' ? '***' : value) : number;
      }
    }
    if (config.model === '') throw new ArgumentError('a model is needed: vllm serve MODEL');
    if (!DTYPES.includes(config.dtype)) throw new ArgumentError(`argument --dtype: invalid choice: '${config.dtype}' (choose from ${DTYPES.join(', ')})`);
    if (config.share !== undefined && !(config.share > 0 && config.share <= 1)) throw new ArgumentError(`gpu_memory_utilization: Input should be greater than 0 and less than or equal to 1, got ${config.share}`);
    if (config.port < 1 || config.port > 65_535) throw new ArgumentError(`argument --port: ${config.port} is not a port`);
    for (const [name, value] of [['max_num_seqs', config.maxSeqs], ['max_num_batched_tokens', config.batchedTokens], ['tensor_parallel_size', config.cards], ['max_loras', config.lora.slots], ['max_lora_rank', config.lora.maxRank]] as const) {
      if (value < 1) throw new ArgumentError(`${name}: Input should be greater than or equal to 1, got ${value}`);
    }
  } catch (error) {
    if (error instanceof ArgumentError) return { ok: false, error: error.message };
    throw error;
  }
  if (config.keys.length === 0 && env.VLLM_API_KEY) config.keys.push(env.VLLM_API_KEY);
  return { ok: true, config };
}
