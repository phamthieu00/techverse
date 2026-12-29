/** Small pictures and the operations a convolutional network is made of. Plain arithmetic, no drawing. */

/** One channel. A picture holds brightness from 0 (dark) to 1 (light); a feature map may hold any number. */
export interface Img {
  w: number;
  h: number;
  data: Float64Array;
}

export function blank(w: number, h = w, value = 0): Img {
  return { w, h, data: new Float64Array(w * h).fill(value) };
}

export function fromRows(rows: readonly (readonly number[])[]): Img {
  return { w: rows[0].length, h: rows.length, data: Float64Array.from(rows.flat()) };
}

export function toRows(img: Img): number[][] {
  return Array.from({ length: img.h }, (_, y) => [...img.data.subarray(y * img.w, (y + 1) * img.w)]);
}

export function mapImg(img: Img, change: (value: number, index: number) => number): Img {
  return { w: img.w, h: img.h, data: img.data.map(change) };
}

/** Moves the content; what was outside the picture comes in as `fill`. */
export function shiftImg(img: Img, dx: number, dy: number, fill = 0): Img {
  const out = blank(img.w, img.h, fill);
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const fromX = x - dx;
      const fromY = y - dy;
      if (fromX >= 0 && fromX < img.w && fromY >= 0 && fromY < img.h) out.data[y * img.w + x] = img.data[fromY * img.w + fromX];
    }
  }
  return out;
}

export function mirrorImg(img: Img): Img {
  const out = blank(img.w, img.h);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) out.data[y * img.w + x] = img.data[y * img.w + img.w - 1 - x];
  return out;
}

/** How many positions a window of size `k` has along one side of `n` pixels. */
export function outputSize(n: number, k: number, pad: number, stride: number): number {
  return Math.max(0, Math.floor((n + 2 * pad - k) / stride) + 1);
}

interface ConvOptions {
  stride?: number;
  /** Zeros added around the picture. */
  pad?: number;
  bias?: number;
}

/**
 * Lays a square kernel on every position, multiplies pair by pair and adds up.
 * Like every deep-learning library this does not flip the kernel first, so in the language of mathematics it is a cross-correlation.
 */
export function convolve(img: Img, kernel: readonly number[], { stride = 1, pad = 0, bias = 0 }: ConvOptions = {}): Img {
  const k = Math.round(Math.sqrt(kernel.length));
  const out = blank(outputSize(img.w, k, pad, stride), outputSize(img.h, k, pad, stride));
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      let sum = bias;
      for (let j = 0; j < k; j++) {
        const row = y * stride - pad + j;
        if (row < 0 || row >= img.h) continue;
        for (let i = 0; i < k; i++) {
          const column = x * stride - pad + i;
          if (column >= 0 && column < img.w) sum += kernel[j * k + i] * img.data[row * img.w + column];
        }
      }
      out.data[y * out.w + x] = sum;
    }
  }
  return out;
}

export function relu(img: Img): Img {
  return mapImg(img, (value) => Math.max(0, value));
}

/** Keeps the largest value of each window. */
export function maxPool(img: Img, size: number, stride = size): Img {
  const out = blank(outputSize(img.w, size, 0, stride), outputSize(img.h, size, 0, stride));
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      let best = -Infinity;
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) best = Math.max(best, img.data[(y * stride + j) * img.w + x * stride + i]);
      out.data[y * out.w + x] = best;
    }
  }
  return out;
}

export function peak(img: Img): number {
  return img.data.length === 0 ? 0 : img.data.reduce((a, b) => Math.max(a, b));
}

/** Side of the square of input pixels that one output number depends on. */
export function receptiveField(layers: readonly { size: number; stride: number }[]): number {
  let field = 1;
  let jump = 1;
  for (const { size, stride } of layers) {
    field += (size - 1) * jump;
    jump *= stride;
  }
  return field;
}
