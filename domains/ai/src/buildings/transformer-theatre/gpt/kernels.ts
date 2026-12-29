/**
 * The arithmetic of a small transformer on flat arrays, forwards and backwards.
 * A matrix with `rows` rows and `size` columns lies in one array, row after row, starting at an offset.
 * Every `…Back` function adds to the gradients it is given, so that several uses of a value add up.
 */

/** For each of `rows` rows of x: y = W·x, where W has `outputs` rows of `inputs` numbers. */
export function linear(y: Float64Array, yAt: number, x: Float64Array, xAt: number, rows: number, w: Float64Array, wAt: number, inputs: number, outputs: number): void {
  const even = inputs - (inputs % 4);
  for (let row = 0; row < rows; row++) {
    const from = xAt + row * inputs;
    let weight = wAt;
    for (let out = 0; out < outputs; out++) {
      // Four running sums let the processor work on several products at once.
      let a = 0;
      let b = 0;
      let c = 0;
      let d = 0;
      let i = 0;
      for (; i < even; i += 4) {
        a += x[from + i] * w[weight + i];
        b += x[from + i + 1] * w[weight + i + 1];
        c += x[from + i + 2] * w[weight + i + 2];
        d += x[from + i + 3] * w[weight + i + 3];
      }
      for (; i < inputs; i++) a += x[from + i] * w[weight + i];
      y[yAt + row * outputs + out] = a + b + c + d;
      weight += inputs;
    }
  }
}

/** From the gradient of y to the gradients of x and W. */
export function linearBack(dy: Float64Array, dyAt: number, x: Float64Array, dx: Float64Array, xAt: number, rows: number, w: Float64Array, dw: Float64Array, wAt: number, inputs: number, outputs: number): void {
  for (let row = 0; row < rows; row++) {
    const from = xAt + row * inputs;
    for (let out = 0; out < outputs; out++) {
      const g = dy[dyAt + row * outputs + out];
      if (g === 0) continue;
      const weight = wAt + out * inputs;
      for (let i = 0; i < inputs; i++) {
        dx[from + i] += g * w[weight + i];
        dw[weight + i] += g * x[from + i];
      }
    }
  }
}

const EPS = 1e-6;

/** RMSNorm: every row is brought to length √size, then each column gets its learned gain. */
export function rmsNorm(y: Float64Array, x: Float64Array, rows: number, size: number, gain: Float64Array, gainAt: number): void {
  for (let row = 0; row < rows; row++) {
    const at = row * size;
    let sum = 0;
    for (let i = 0; i < size; i++) sum += x[at + i] * x[at + i];
    const scale = 1 / Math.sqrt(sum / size + EPS);
    for (let i = 0; i < size; i++) y[at + i] = x[at + i] * scale * gain[gainAt + i];
  }
}

export function rmsNormBack(dy: Float64Array, x: Float64Array, dx: Float64Array, rows: number, size: number, gain: Float64Array, dGain: Float64Array, gainAt: number): void {
  for (let row = 0; row < rows; row++) {
    const at = row * size;
    let sum = 0;
    for (let i = 0; i < size; i++) sum += x[at + i] * x[at + i];
    const scale = 1 / Math.sqrt(sum / size + EPS);
    let along = 0;
    for (let i = 0; i < size; i++) along += x[at + i] * dy[at + i] * gain[gainAt + i];
    const pull = (along * scale * scale) / size;
    for (let i = 0; i < size; i++) {
      dGain[gainAt + i] += dy[at + i] * x[at + i] * scale;
      dx[at + i] += (dy[at + i] * gain[gainAt + i] - x[at + i] * pull) * scale;
    }
  }
}

/** Turns `length` scores into weights that sum to 1, in place. */
export function softmax(values: Float64Array, at: number, length: number): void {
  let top = -Infinity;
  for (let i = 0; i < length; i++) if (values[at + i] > top) top = values[at + i];
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const e = Math.exp(values[at + i] - top);
    values[at + i] = e;
    sum += e;
  }
  for (let i = 0; i < length; i++) values[at + i] /= sum;
}

/**
 * Rotary positions: turns each pair of numbers of row t by the angle t·ω, a different ω for each pair.
 * `direction` -1 turns back, which is also how the gradient travels.
 */
export function rotate(rows: Float64Array, count: number, width: number, heads: number, cos: Float64Array, sin: Float64Array, direction: 1 | -1): void {
  const size = width / heads;
  const pairs = size / 2;
  for (let t = 0; t < count; t++) {
    for (let head = 0; head < heads; head++) {
      const at = t * width + head * size;
      for (let pair = 0; pair < pairs; pair++) {
        const c = cos[t * pairs + pair];
        const s = sin[t * pairs + pair] * direction;
        const a = rows[at + 2 * pair];
        const b = rows[at + 2 * pair + 1];
        rows[at + 2 * pair] = a * c - b * s;
        rows[at + 2 * pair + 1] = a * s + b * c;
      }
    }
  }
}
