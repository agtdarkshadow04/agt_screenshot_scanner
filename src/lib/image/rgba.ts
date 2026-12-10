// RGBA images and the basic operations on them (docs/PLAN.md §5). Framework-free: the reading pipeline runs on these
// in a Web Worker in the browser and in plain Node in the tests.

/** A decoded screenshot: `width × height` pixels, four bytes each (RGBA), rows top to bottom. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** One value per pixel, 0–255, rows top to bottom. */
export interface GrayImage {
  width: number;
  height: number;
  data: Float32Array;
}

/** A rectangle in pixels: `x0`, `y0` included, `x1`, `y1` excluded. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const boxWidth = (b: Box): number => b.x1 - b.x0;
export const boxHeight = (b: Box): number => b.y1 - b.y0;

/** The box limited to `width × height`, with integer edges. */
export function clampBox(b: Box, width: number, height: number): Box {
  const x0 = Math.max(0, Math.min(width, Math.floor(b.x0)));
  const y0 = Math.max(0, Math.min(height, Math.floor(b.y0)));
  return {
    x0,
    y0,
    x1: Math.max(x0, Math.min(width, Math.ceil(b.x1))),
    y1: Math.max(y0, Math.min(height, Math.ceil(b.y1))),
  };
}

export function checkImage(image: RgbaImage): void {
  if (!(image.width > 0 && image.height > 0) || image.data.length !== image.width * image.height * 4) {
    throw new RangeError('The image data does not match its size.');
  }
}

/**
 * The HUD's scale: one UI unit in pixels. The game lays its HUD out for 1920 × 1080 and scales it with the smaller
 * of the two ratios, so a 1920 × 1200 screen keeps the 1080p HUD and 2560 × 1440 scales it by 4/3.
 */
export function uiScale(image: { width: number; height: number }): number {
  return Math.min(image.width / 1920, image.height / 1080);
}

/** A copy of part of an image. */
export function crop(image: RgbaImage, box: Box): RgbaImage {
  const b = clampBox(box, image.width, image.height);
  const width = b.x1 - b.x0;
  const height = b.y1 - b.y0;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = ((b.y0 + y) * image.width + b.x0) * 4;
    data.set(image.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, data };
}

/** How a colour becomes one value: luma (Rec. 601), the brightest or the darkest channel, or one channel. */
export type GrayMode = 'luma' | 'max' | 'min' | 'r' | 'g' | 'b';

/** One channel of (part of) an image. */
export function toGray(image: RgbaImage, mode: GrayMode = 'luma', box?: Box): GrayImage {
  const b = clampBox(box ?? { x0: 0, y0: 0, x1: image.width, y1: image.height }, image.width, image.height);
  const width = b.x1 - b.x0;
  const height = b.y1 - b.y0;
  const out = new Float32Array(width * height);
  const d = image.data;
  for (let y = 0; y < height; y += 1) {
    let i = ((b.y0 + y) * image.width + b.x0) * 4;
    let o = y * width;
    for (let x = 0; x < width; x += 1, i += 4, o += 1) {
      const r = d[i];
      const g = d[i + 1];
      const bl = d[i + 2];
      out[o] =
        mode === 'luma' ? 0.299 * r + 0.587 * g + 0.114 * bl
        : mode === 'max' ? Math.max(r, g, bl)
        : mode === 'min' ? Math.min(r, g, bl)
        : mode === 'r' ? r
        : mode === 'g' ? g
        : bl;
    }
  }
  return { width, height, data: out };
}

/**
 * The image shrunk to `width × height` by averaging each output pixel's area, as RGB floats (three per pixel). Each
 * output pixel covers source columns `floor(i·W/width)` to `floor((i+1)·W/width)` (rows likewise), so the result is
 * the same in every runtime.
 */
export function resizeArea(image: RgbaImage, width: number, height: number): Float32Array {
  const W = image.width;
  const H = image.height;
  if (width > W || height > H) throw new RangeError('resizeArea only shrinks.');
  const out = new Float32Array(width * height * 3);
  const xs = Array.from({ length: width + 1 }, (_, i) => Math.floor((i * W) / width));
  const ys = Array.from({ length: height + 1 }, (_, j) => Math.floor((j * H) / height));
  const rowSums = new Float64Array(width * 3);
  for (let j = 0; j < height; j += 1) {
    rowSums.fill(0);
    for (let y = ys[j]; y < ys[j + 1]; y += 1) {
      for (let i = 0; i < width; i += 1) {
        let p = (y * W + xs[i]) * 4;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let x = xs[i]; x < xs[i + 1]; x += 1, p += 4) {
          r += image.data[p];
          g += image.data[p + 1];
          b += image.data[p + 2];
        }
        rowSums[i * 3] += r;
        rowSums[i * 3 + 1] += g;
        rowSums[i * 3 + 2] += b;
      }
    }
    for (let i = 0; i < width; i += 1) {
      const n = (ys[j + 1] - ys[j]) * (xs[i + 1] - xs[i]);
      const o = (j * width + i) * 3;
      out[o] = rowSums[i * 3] / n;
      out[o + 1] = rowSums[i * 3 + 1] / n;
      out[o + 2] = rowSums[i * 3 + 2] / n;
    }
  }
  return out;
}

/** A gray image scaled by `factor` with bilinear interpolation (pixel centres aligned). */
export function scaleGray(gray: GrayImage, factor: number): GrayImage {
  const width = Math.max(1, Math.round(gray.width * factor));
  const height = Math.max(1, Math.round(gray.height * factor));
  const out = new Float32Array(width * height);
  const sx = gray.width / width;
  const sy = gray.height / height;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(gray.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(gray.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(gray.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(gray.width - 1, x0 + 1);
      const tx = fx - x0;
      const a = gray.data[y0 * gray.width + x0] * (1 - tx) + gray.data[y0 * gray.width + x1] * tx;
      const b = gray.data[y1 * gray.width + x0] * (1 - tx) + gray.data[y1 * gray.width + x1] * tx;
      out[y * width + x] = a * (1 - ty) + b * ty;
    }
  }
  return { width, height, data: out };
}
