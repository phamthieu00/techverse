import { flopsPerMs, HOST_BYTES_PER_MS, PCIE_BYTES_PER_MS, readBytesPerMs, type GpuSpec } from './hardware';
import { kvBytesPerToken, paramsOf, type Shape } from './models';
import type { Costs } from './scheduler';

/** Scheduling, sampling and detokenizing, for each step and each sequence in it. */
const STEP_MS = 3;
const SEQUENCE_MS = 0.02;
/** Starting one exchange between two cards over PCIe. */
const EXCHANGE_MS = 0.03;

export interface Placement {
  card: GpuSpec;
  shape: Shape;
  /** Bytes read in every step from the memory of one card. */
  onCard: number;
  /** Cards that split every matrix. */
  cards: number;
  /** Weights that are copied from the host to the card in every step. */
  copied: number;
  /** Weights and cache of layers that the CPU computes by itself. */
  onHost: number;
}

/**
 * The time of a step. Reading the weights once and the cache of every running
 * request costs bandwidth, prompt tokens cost arithmetic, and the parts are
 * added up, which is a little pessimistic but easy to follow.
 */
export function costsOf(place: Placement): Costs {
  const { card, shape, cards } = place;
  const perToken = kvBytesPerToken(shape);
  const tokenFlops = 2 * paramsOf(shape);
  return {
    step(cached, prefill, sequences) {
      const read = (place.onCard + (cached * perToken) / cards) / readBytesPerMs(card);
      const compute = (prefill * tokenFlops) / (flopsPerMs(card) * cards);
      // Two all-reduce operations in every layer, each with one hidden state per token of the step.
      const bytes = (prefill + sequences) * shape.hidden * 2;
      const exchange = cards > 1 ? 2 * shape.layers * (EXCHANGE_MS + bytes / PCIE_BYTES_PER_MS) : 0;
      const copy = place.copied / PCIE_BYTES_PER_MS;
      const host = place.onHost / HOST_BYTES_PER_MS;
      const kernels = read + compute;
      return { ms: STEP_MS + SEQUENCE_MS * sequences + kernels + exchange + copy + host, kernels: kernels + exchange };
    },
  };
}
