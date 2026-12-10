// Binary images: thresholds, colour masks and their row and column counts (docs/PLAN.md §5, step 4).
import { clampBox, type Box, type GrayImage, type RgbaImage } from './rgba';

/** One byte per pixel, 1 for set, rows top to bottom. */
export interface BinaryImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Otsu's threshold of a gray image: the level that best separates its two classes of values. */
export function otsuLevel(gray: GrayImage): number {
  const histogram = new Float64Array(256);
  for (const v of gray.data) histogram[Math.max(0, Math.min(255, Math.round(v)))] += 1;
  const total = gray.data.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * histogram[i];
  let sumBelow = 0;
  let below = 0;
  let best = 0;
  let level = 0;
  for (let i = 0; i < 256; i += 1) {
    below += histogram[i];
    if (below === 0) continue;
    const above = total - below;
    if (above === 0) break;
    sumBelow += i * histogram[i];
    const meanBelow = sumBelow / below;
    const meanAbove = (sum - sumBelow) / above;
    const between = below * above * (meanBelow - meanAbove) ** 2;
    if (between > best) {
      best = between;
      level = i;
    }
  }
  return level + 0.5;
}

/** Pixels above `level` (or below it, with `below`). */
export function threshold(gray: GrayImage, level: number, below = false): BinaryImage {
  const data = new Uint8Array(gray.data.length);
  for (let i = 0; i < data.length; i += 1) data[i] = (below ? gray.data[i] < level : gray.data[i] > level) ? 1 : 0;
  return { width: gray.width, height: gray.height, data };
}

/**
 * Adaptive threshold: a pixel is set when it is more than `offset` above the mean of the `(2·radius+1)²` square
 * around it (below it, with `below`, for dark text). Uses an integral image, so it costs the same at any radius.
 */
export function adaptiveThreshold(gray: GrayImage, radius: number, offset: number, below = false): BinaryImage {
  const { width, height } = gray;
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += gray.data[y * width + x];
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + row;
    }
  }
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const s =
        integral[y1 * (width + 1) + x1] - integral[y0 * (width + 1) + x1] -
        integral[y1 * (width + 1) + x0] + integral[y0 * (width + 1) + x0];
      const mean = s / ((y1 - y0) * (x1 - x0));
      const v = gray.data[y * width + x];
      data[y * width + x] = (below ? v < mean - offset : v > mean + offset) ? 1 : 0;
    }
  }
  return { width, height, data };
}

/** The pixels of a box whose colour passes `test`, as a binary image of the box's size. */
export function colorMask(image: RgbaImage, box: Box, test: (r: number, g: number, b: number) => boolean): BinaryImage {
  const b = clampBox(box, image.width, image.height);
  const width = b.x1 - b.x0;
  const height = b.y1 - b.y0;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    let i = ((b.y0 + y) * image.width + b.x0) * 4;
    for (let x = 0; x < width; x += 1, i += 4) {
      data[y * width + x] = test(image.data[i], image.data[i + 1], image.data[i + 2]) ? 1 : 0;
    }
  }
  return { width, height, data };
}

/** Set pixels per column. */
export function columnCounts(mask: BinaryImage): Int32Array {
  const counts = new Int32Array(mask.width);
  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) counts[x] += mask.data[y * mask.width + x];
  }
  return counts;
}

/** Set pixels per row. */
export function rowCounts(mask: BinaryImage): Int32Array {
  const counts = new Int32Array(mask.height);
  for (let y = 0; y < mask.height; y += 1) {
    let n = 0;
    for (let x = 0; x < mask.width; x += 1) n += mask.data[y * mask.width + x];
    counts[y] = n;
  }
  return counts;
}

/** The runs of consecutive indexes whose value is at least `min`, as `[start, end)` pairs. */
export function runs(values: ArrayLike<number>, min: number): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= values.length; i += 1) {
    const on = i < values.length && values[i] >= min;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push([start, i]);
      start = -1;
    }
  }
  return out;
}
