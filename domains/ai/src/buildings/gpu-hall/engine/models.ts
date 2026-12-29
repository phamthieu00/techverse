import type { FileSystem, SeedFile } from '@techverse/practice-room';

/**
 * The models of this hall. The names are invented, so that nothing here goes
 * out of date; the shapes are those of common open models of the same size.
 * Everything else, from the size of the files to the cache per token, is
 * computed from the shape. The scores are invented as well: measure yours.
 */

export interface Shape {
  layers: number;
  hidden: number;
  heads: number;
  kvHeads: number;
  headDim: number;
  /** Width of the feed-forward layer. */
  ffn: number;
  vocab: number;
  /** One matrix for reading and for writing tokens, instead of two. */
  tied: boolean;
  context: number;
}

const SMALL: Shape = { layers: 28, hidden: 2048, heads: 16, kvHeads: 8, headDim: 128, ffn: 6144, vocab: 128_000, tied: true, context: 40_960 };
const MEDIUM: Shape = { layers: 36, hidden: 4096, heads: 32, kvHeads: 8, headDim: 128, ffn: 12_288, vocab: 128_000, tied: false, context: 131_072 };
const LARGE: Shape = { layers: 64, hidden: 5120, heads: 40, kvHeads: 8, headDim: 128, ffn: 25_600, vocab: 128_000, tied: false, context: 131_072 };

export const embeddingParams = (shape: Shape): number => shape.vocab * shape.hidden * (shape.tied ? 1 : 2);
/** Attention and feed-forward matrices of all layers; the norms are too small to matter. */
export const layerParams = (shape: Shape): number =>
  shape.layers * (2 * shape.hidden * shape.heads * shape.headDim + 2 * shape.hidden * shape.kvHeads * shape.headDim + 3 * shape.hidden * shape.ffn);
export const paramsOf = (shape: Shape): number => embeddingParams(shape) + layerParams(shape);

/** One key and one value of 16 bits for each layer and each KV head. */
export const kvBytesPerToken = (shape: Shape): number => 2 * shape.layers * shape.kvHeads * shape.headDim * 2;

export type Format = 'bf16' | 'fp8' | 'awq';
/** Bytes for one weight inside the layers. Four-bit weights carry scales and zero points along. */
const LAYER_BYTES: Record<Format, number> = { bf16: 2, fp8: 1, awq: 0.52 };

/** Size of the weights. Quantized models of this kind leave the embeddings in 16 bits. */
export const weightBytes = (shape: Shape, format: Format): number => Math.round(embeddingParams(shape) * 2 + layerParams(shape) * LAYER_BYTES[format]);

/** Bits per weight of GGUF files, averaged over a whole model of about 8B parameters. */
export const GGUF_BITS = { q4_K_M: 4.9, q5_K_M: 5.7, q8_0: 8.5 } as const;
export type GgufFormat = keyof typeof GGUF_BITS;
export const ggufBytes = (shape: Shape, format: GgufFormat): number => Math.round((paramsOf(shape) * GGUF_BITS[format]) / 8);

export interface Release {
  repo: string;
  shape: Shape;
  format: Format;
  /** Share of the house questions answered well, when everything is set up right. Invented. */
  score: number;
}

export const RELEASES: readonly Release[] = [
  { repo: 'sampan/Sampan-1.7B-Instruct', shape: SMALL, format: 'bf16', score: 71 },
  { repo: 'sampan/Sampan-8B-Instruct', shape: MEDIUM, format: 'bf16', score: 92 },
  { repo: 'sampan/Sampan-8B-Instruct-FP8', shape: MEDIUM, format: 'fp8', score: 91.6 },
  { repo: 'sampan/Sampan-8B-Instruct-AWQ', shape: MEDIUM, format: 'awq', score: 88.4 },
  { repo: 'sampan/Sampan-30B-Instruct-FP8', shape: LARGE, format: 'fp8', score: 95.1 },
  { repo: 'sampan/Sampan-30B-Instruct-AWQ', shape: LARGE, format: 'awq', score: 93.2 },
];

export const release = (repo: string): Release | undefined => RELEASES.find((entry) => entry.repo.toLowerCase() === repo.toLowerCase());
export const MEDIUM_SHAPE = MEDIUM;
export const LARGE_SHAPE = LARGE;
export const SMALL_SHAPE = SMALL;

/** How a model marks turns: chat template and tokenizer belong to the weights. */
export type Family = 'sampan' | 'junk';

export const CHAT_TEMPLATES: Record<Family, string> = {
  sampan: "{%- for message in messages %}<|im_start|>{{ message['role'] }}\n{{ message['content'] }}<|im_end|>\n{% endfor %}{%- if add_generation_prompt %}<|im_start|>assistant\n{% endif %}\n",
  junk: "{%- for message in messages %}{% if message['role'] == 'user' %}[INST] {{ message['content'] }} [/INST]{% else %}{{ message['content'] }}</s>{% endif %}{% endfor %}\n",
};

const TOKENIZERS: Record<Family, { vocab: number; special: string[] }> = {
  sampan: { vocab: 128_000, special: ['<|im_start|>', '<|im_end|>', '<|endoftext|>'] },
  junk: { vocab: 32_000, special: ['<s>', '</s>', '[INST]', '[/INST]'] },
};

export const tokenizerFile = (family: Family): string => `${JSON.stringify({ version: '1.0', model: { type: 'BPE', vocab_size: TOKENIZERS[family].vocab }, added_tokens: TOKENIZERS[family].special }, null, 2)}\n`;

const configFile = ({ repo, shape, format }: Release): string =>
  `${JSON.stringify(
    {
      architectures: ['SampanForCausalLM'],
      _name_or_path: repo,
      hidden_size: shape.hidden,
      intermediate_size: shape.ffn,
      num_hidden_layers: shape.layers,
      num_attention_heads: shape.heads,
      num_key_value_heads: shape.kvHeads,
      head_dim: shape.headDim,
      max_position_embeddings: shape.context,
      tie_word_embeddings: shape.tied,
      vocab_size: shape.vocab,
      dtype: 'bfloat16',
      ...(format === 'bf16' ? {} : { quantization_config: { quant_method: format === 'fp8' ? 'compressed-tensors' : 'awq', bits: format === 'fp8' ? 8 : 4 } }),
    },
    null,
    2,
  )}\n`;

/** Files are cut into shards of at most this size. */
const SHARD = 5e9;

/** Everything a repository holds, by file name. */
export function filesOf(entry: Release): Record<string, SeedFile> {
  const bytes = weightBytes(entry.shape, entry.format);
  const count = Math.ceil(bytes / SHARD);
  const five = (value: number) => String(value).padStart(5, '0');
  const shards = Array.from({ length: count }, (_, index) => [count === 1 ? 'model.safetensors' : `model-${five(index + 1)}-of-${five(count)}.safetensors`, { content: `safetensors ${entry.repo}\n`, size: index < count - 1 ? SHARD : bytes - SHARD * (count - 1) }] as const);
  return {
    'README.md': { content: readme(entry) },
    'chat_template.jinja': { content: CHAT_TEMPLATES.sampan },
    'config.json': { content: configFile(entry) },
    'generation_config.json': { content: `${JSON.stringify({ temperature: 0.2, top_p: 0.8, eos_token: '<|im_end|>' }, null, 2)}\n` },
    ...Object.fromEntries(shards),
    'tokenizer.json': { content: tokenizerFile('sampan') },
  };
}

function readme({ repo, shape, format, score }: Release): string {
  return `# ${repo}

An invented model for the GPU Hall. Licence: Apache-2.0.

parameters        ${(paramsOf(shape) / 1e9).toFixed(2)} billion
weights           ${format.toUpperCase()}, ${(weightBytes(shape, format) / 1e9).toFixed(2)} GB
context           ${shape.context} tokens
house questions   ${score} % answered well
`;
}

/** What a server learns about a model from its directory. It reads the files, whatever the directory is called. */
export interface ModelOnDisk {
  dir: string;
  shape: Shape;
  format: Format;
  /** Bytes of all weight files together. */
  bytes: number;
  score: number;
  name: string;
}

export class ModelError extends Error {}

export function readModel(fs: FileSystem, dir: string): ModelOnDisk {
  const read = (name: string): string => {
    if (!fs.exists(`${dir}/${name}`)) throw new ModelError(`Can't load the configuration of '${dir}'. No file named ${name} found in the directory.`);
    return fs.read(`${dir}/${name}`);
  };
  let config: Record<string, unknown>;
  try {
    config = JSON.parse(read('config.json')) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw new ModelError(`It looks like the config file at '${dir}/config.json' is not a valid JSON file.`);
  }
  const number = (key: string): number => {
    const value = config[key];
    if (typeof value !== 'number' || !(value > 0)) throw new ModelError(`config.json: '${key}' is missing or not a positive number`);
    return value;
  };
  const shape: Shape = { layers: number('num_hidden_layers'), hidden: number('hidden_size'), heads: number('num_attention_heads'), kvHeads: number('num_key_value_heads'), headDim: number('head_dim'), ffn: number('intermediate_size'), vocab: number('vocab_size'), tied: config.tie_word_embeddings === true, context: number('max_position_embeddings') };
  const weights = fs.list(dir).filter(([name, node]) => node.type === 'file' && name.endsWith('.safetensors'));
  if (weights.length === 0) throw new ModelError(`Cannot find any model weights with '${dir}'`);
  for (const [name] of weights) {
    const [, , of] = /-(\d{5})-of-(\d{5})\./.exec(name) ?? [];
    if (of !== undefined && weights.length < Number(of)) throw new ModelError(`Missing ${Number(of) - weights.length} of ${Number(of)} checkpoint shards in '${dir}'`);
  }
  const quantization = config.quantization_config as { quant_method?: string } | undefined;
  const format: Format = quantization === undefined ? 'bf16' : quantization.quant_method === 'awq' ? 'awq' : 'fp8';
  const name = typeof config._name_or_path === 'string' ? config._name_or_path : dir;
  return { dir, shape, format, name, bytes: weights.reduce((sum, [, node]) => sum + (node.type === 'file' ? (node.size ?? node.content.length) : 0), 0), score: release(name)?.score ?? 0 };
}

/** Which family a template or a tokenizer belongs to, read from the file itself. */
export const familyOf = (text: string): Family | null => (/im_start/.test(text) ? 'sampan' : /\[INST\]/.test(text) ? 'junk' : null);

// --- LoRA adapters ------------------------------------------------------------------------------------------

/** Inputs plus outputs of every matrix an adapter of this lab touches: attention and feed-forward of one layer. */
const loraWidth = (shape: Shape): number => 2 * (shape.hidden + shape.heads * shape.headDim) + 2 * (shape.hidden + shape.kvHeads * shape.headDim) + 3 * (shape.hidden + shape.ffn);

/** An adapter of rank r adds two thin matrices, r wide, beside each matrix it touches. */
export const loraBytes = (shape: Shape, rank: number): number => shape.layers * rank * loraWidth(shape) * 2;

export const adapterFiles = (base: string, rank: number, shape: Shape): Record<string, SeedFile> => ({
  'adapter_config.json': { content: `${JSON.stringify({ base_model_name_or_path: base, bias: 'none', lora_alpha: rank * 2, peft_type: 'LORA', r: rank, target_modules: ['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj'], task_type: 'CAUSAL_LM' }, null, 2)}\n` },
  'adapter_model.safetensors': { content: `safetensors adapter of ${base}\n`, size: loraBytes(shape, rank) },
});
