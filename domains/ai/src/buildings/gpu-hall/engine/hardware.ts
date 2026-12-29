/** The card in the machines of this hall, and the few numbers of it that decide how a model runs. */

export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;

export interface GpuSpec {
  name: string;
  /** What `nvidia-smi` reports. ECC and the driver take their part of the 24 GB on the box. */
  memoryMiB: number;
  /** Datasheet figures. */
  bandwidthGBs: number;
  teraflops: number;
  idleWatts: number;
  capWatts: number;
}

export const A10: GpuSpec = { name: 'NVIDIA A10', memoryMiB: 22_731, bandwidthGBs: 600, teraflops: 125, idleWatts: 16, capWatts: 150 };

export const totalBytes = (card: GpuSpec): number => card.memoryMiB * MIB;

/**
 * What real kernels reach of the datasheet. Assumptions of this lab, chosen so
 * that the results lie in the range people measure.
 */
const BANDWIDTH_SHARE = 0.6;
const COMPUTE_SHARE = 0.5;
/** PCIe 4.0 x16 carries 32 GB/s each way on paper. */
export const PCIE_BYTES_PER_MS = 25e9 / 1000;
/** The memory of the host, as fast as a server CPU can read it for one model. */
export const HOST_BYTES_PER_MS = 45e9 / 1000;

export const readBytesPerMs = (card: GpuSpec): number => (card.bandwidthGBs * 1e9 * BANDWIDTH_SHARE) / 1000;
export const flopsPerMs = (card: GpuSpec): number => (card.teraflops * 1e12 * COMPUTE_SHARE) / 1000;

export const gib = (bytes: number, digits = 2): string => (bytes / GIB).toFixed(digits);
export const mib = (bytes: number): number => Math.round(bytes / MIB);
