import { GIB } from './hardware';
import { kvBytesPerToken, loraBytes, type Shape } from './models';

/**
 * Where the memory of a card goes when a server of the vLLM kind starts:
 * weights first, then what the runtime needs, and the KV cache takes the rest.
 * The size of the runtime parts is an assumption of this lab with the right
 * dependencies: activations grow with the tokens of a step, graphs with the
 * number of sequences they are compiled for.
 */

export interface LoadOptions {
  /** Share of the whole card the server may take; undefined means all that is free. */
  share?: number;
  /** A fixed size for the cache instead of the rest, per card. */
  kvBytes?: number;
  maxSeqs: number;
  batchedTokens: number;
  eager: boolean;
  /** Cards that split the model. */
  cards: number;
  /** Bytes of weights that stay in the memory of the host, per card. */
  offload: number;
  lora: { rank: number; slots: number } | null;
}

/** Bytes on each card. */
export interface MemoryPlan {
  weights: number;
  lora: number;
  /** The CUDA context: libraries and kernels, before any tensor. */
  context: number;
  activations: number;
  graphs: number;
  /** Negative when nothing is left. */
  cache: number;
  /** Tokens in the caches of all cards together. */
  tokens: number;
}

export const CUDA_CONTEXT = 0.45 * GIB;
/** Kept free for short-lived buffers while the server works. */
export const TRANSIENT = 0.35 * GIB;

export const activationBytes = (shape: Shape, batchedTokens: number): number => batchedTokens * shape.hidden * 40;
export const graphBytes = (shape: Shape, maxSeqs: number): number => (0.12 + Math.min(256, maxSeqs) * 0.0018) * (shape.hidden / 4096) * GIB;

export function planMemory(shape: Shape, weights: number, total: number, free: number, options: LoadOptions): MemoryPlan {
  const own = Math.max(0, weights / options.cards - options.offload);
  const lora = options.lora ? (loraBytes(shape, options.lora.rank) * options.lora.slots) / options.cards : 0;
  const activations = activationBytes(shape, options.batchedTokens);
  const graphs = options.eager ? 0 : graphBytes(shape, options.maxSeqs);
  const runtime = own + lora + CUDA_CONTEXT + activations + graphs;
  const left = Math.min(free - TRANSIENT, (options.share ?? 1) * total) - runtime;
  const cache = options.kvBytes !== undefined ? Math.min(options.kvBytes, free - TRANSIENT - runtime) : left;
  return { weights: own, lora, context: CUDA_CONTEXT, activations, graphs, cache, tokens: Math.max(0, Math.floor((cache * options.cards) / kvBytesPerToken(shape))) };
}

export const usedBytes = (plan: MemoryPlan): number => plan.weights + plan.lora + plan.context + plan.activations + plan.graphs + Math.max(0, plan.cache);
