import { random, type Random } from '../../../bench/random';
import { Optimizer } from '../../neuron-workshop/engine/net';
import { addGradient, rightShare, trainRouter, type Ticket } from './router';
import { DESKS, PHRASES, writeTicket } from './tickets';

/**
 * A finished router learns the desk numbers of a new house: either every weight moves,
 * or the matrix stays frozen and a low-rank correction, `up × down`, learns beside it.
 */

export type Method = 'full' | 'lora';
export const RANKS = [1, 2, 4, 8] as const;
export type Rank = (typeof RANKS)[number];
/** How many pairs of desks the house has exchanged. */
export const SWAPS = [1, 2, 4] as const;
export type Swaps = (typeof SWAPS)[number];
export const REPLAY = [0, 0.1, 0.25, 0.5] as const;
export type Replay = (typeof REPLAY)[number];

export interface TuningSpec {
  method: Method;
  rank: Rank;
  swaps: Swaps;
  /** Share of every batch that is taken from the old examples. */
  replay: Replay;
}

export const ROWS = DESKS.length;
export const COLUMNS = PHRASES.length;
/** Desks 1 to 8 occur in the examples of the house, 9 to 12 do not. */
export const COVERED = 8;
const ALL = DESKS.map((_, index) => index);
const BATCH = 16;
const RATE = 0.03;

function tickets(count: number, seed: number, from = 0, to = ROWS): Ticket[] {
  const source = random(seed);
  return Array.from({ length: count }, (_, index) => {
    const desk = from + (index % (to - from));
    return { desk, words: writeTicket(desk, ALL, source) };
  });
}

/** The number a desk has in the house: 1 and 2 change places, then 3 and 4, and so on. */
export const houseDesk = (desk: number, swaps: number): number => (desk < 2 * swaps ? desk ^ 1 : desk);

const OLD_TRAIN = tickets(1200, 41);
const HOUSE_TRAIN = tickets(400, 42, 0, COVERED);
const TEST = tickets(900, 43);
const inHouse = (list: readonly Ticket[], swaps: number) => list.map((ticket) => ({ ...ticket, desk: houseDesk(ticket.desk, swaps) }));

let trained: Float64Array | null = null;
/** The base model. Trained once and never changed afterwards. */
export function baseMatrix(): Float64Array {
  trained ??= trainRouter(OLD_TRAIN, ROWS, COLUMNS, 600, 0.03, 0.0005);
  return trained;
}

export interface Reading {
  step: number;
  /** Tickets of the desks that the examples cover, by the numbers of the house. */
  house: number;
  /** Tickets of the four desks that no example mentions. */
  rare: number;
}

/** Measures any matrix; `standard` is what the base model was made for: all desks with their old numbers. */
export function judge(matrix: Float64Array, swaps: number) {
  const covered = TEST.filter((ticket) => ticket.desk < COVERED);
  return {
    house: rightShare(matrix, ROWS, inHouse(covered, swaps)),
    rare: rightShare(matrix, ROWS, TEST.filter((ticket) => ticket.desk >= COVERED)),
    standard: rightShare(matrix, ROWS, TEST),
  };
}

export class Tuning {
  readonly history: Reading[] = [];
  /** What the training has added to the base matrix. */
  readonly change = new Float64Array(ROWS * COLUMNS);
  step = 0;
  private readonly matrix = baseMatrix().slice();
  private readonly gradient = new Float64Array(ROWS * COLUMNS);
  /** `down[r * COLUMNS + column]` starts random, `up[row * rank + r]` at zero: the first answer is the one of the base. */
  private readonly down: Float64Array;
  private readonly up: Float64Array;
  private readonly optimizers: Optimizer[];
  private readonly source: Random = random(9);
  private readonly examples: Ticket[];

  constructor(readonly spec: TuningSpec) {
    const { rank, method } = spec;
    this.down = Float64Array.from({ length: rank * COLUMNS }, () => this.source.normal() / Math.sqrt(COLUMNS));
    this.up = new Float64Array(ROWS * rank);
    this.optimizers = (method === 'full' ? [this.matrix] : [this.down, this.up]).map((values) => new Optimizer('adam', values.length));
    this.examples = inHouse(HOUSE_TRAIN, spec.swaps);
    this.read();
  }

  run(count: number): this {
    for (let i = 0; i < count; i++) {
      this.learn();
      this.step += 1;
      if (this.step % READ_EVERY === 0) this.read();
    }
    return this;
  }

  /** Base plus correction at some strength: 0 is the base model, 1 what was trained. */
  at(strength: number): Float64Array {
    return baseMatrix().map((value, n) => value + strength * this.change[n]);
  }

  private learn(): void {
    const { gradient, matrix, spec, source, down, up, optimizers } = this;
    const { rank } = spec;
    gradient.fill(0);
    const old = Math.round(BATCH * spec.replay);
    for (let k = 0; k < BATCH; k++) {
      // Old examples of the exchanged desks would contradict the house, so they come with the new numbers.
      const ticket = k < old ? OLD_TRAIN[source.int(OLD_TRAIN.length)] : this.examples[source.int(this.examples.length)];
      addGradient(matrix, ROWS, k < old ? { ...ticket, desk: houseDesk(ticket.desk, spec.swaps) } : ticket, 1 / BATCH, gradient);
    }
    const base = baseMatrix();
    if (spec.method === 'full') {
      optimizers[0].step(matrix, gradient, RATE);
      for (let n = 0; n < matrix.length; n++) this.change[n] = matrix[n] - base[n];
      return;
    }
    // The gradient of the full matrix, folded into its two thin factors: G × downᵀ and upᵀ × G.
    const pullDown = new Float64Array(down.length);
    const pullUp = new Float64Array(up.length);
    for (let row = 0; row < ROWS; row++)
      for (let column = 0; column < COLUMNS; column++) {
        const g = gradient[row * COLUMNS + column];
        for (let r = 0; r < rank; r++) {
          pullDown[r * COLUMNS + column] += up[row * rank + r] * g;
          pullUp[row * rank + r] += down[r * COLUMNS + column] * g;
        }
      }
    optimizers[0].step(down, pullDown, RATE);
    optimizers[1].step(up, pullUp, RATE);
    for (let row = 0; row < ROWS; row++)
      for (let column = 0; column < COLUMNS; column++) {
        let sum = 0;
        for (let r = 0; r < rank; r++) sum += up[row * rank + r] * down[r * COLUMNS + column];
        const n = row * COLUMNS + column;
        this.change[n] = sum;
        matrix[n] = base[n] + sum;
      }
  }

  private read(): void {
    const { house, rare } = judge(this.matrix, this.spec.swaps);
    this.history.push({ step: this.step, house, rare });
  }
}

export const READ_EVERY = 10;

export const trainable = ({ method, rank }: Pick<TuningSpec, 'method' | 'rank'>): number => (method === 'full' ? ROWS * COLUMNS : rank * (ROWS + COLUMNS));

/**
 * The singular values of a matrix, largest first: how strong each independent direction of the change is.
 * One-sided Jacobi: rows are rotated against each other until all are perpendicular; their lengths are the answer.
 */
export function directions(matrix: Float64Array, rows = ROWS): number[] {
  const columns = matrix.length / rows;
  const work = matrix.slice();
  for (let sweep = 0; sweep < 30; sweep++) {
    let turned = false;
    for (let p = 0; p < rows; p++)
      for (let q = p + 1; q < rows; q++) {
        let pp = 0;
        let qq = 0;
        let pq = 0;
        for (let c = 0; c < columns; c++) {
          const a = work[p * columns + c];
          const b = work[q * columns + c];
          pp += a * a;
          qq += b * b;
          pq += a * b;
        }
        if (Math.abs(pq) <= 1e-12 * Math.sqrt(pp * qq)) continue;
        turned = true;
        const zeta = (qq - pp) / (2 * pq);
        const tan = Math.sign(zeta || 1) / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
        const cos = 1 / Math.sqrt(1 + tan * tan);
        const sin = cos * tan;
        for (let c = 0; c < columns; c++) {
          const a = work[p * columns + c];
          const b = work[q * columns + c];
          work[p * columns + c] = cos * a - sin * b;
          work[q * columns + c] = sin * a + cos * b;
        }
      }
    if (!turned) break;
  }
  return Array.from({ length: rows }, (_, row) => Math.hypot(...work.subarray(row * columns, (row + 1) * columns))).sort((a, b) => b - a);
}
