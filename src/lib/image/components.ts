// Connected components of a binary image (docs/PLAN.md §5, step 4).
import type { Box } from './rgba';
import type { BinaryImage } from './mask';

export interface Component extends Box {
  /** Set pixels in the component. */
  area: number;
}

/**
 * The connected components of the set pixels, 8-connected (or 4-connected), in the order their first pixel is met
 * scanning rows top to bottom. Components smaller than `minArea` pixels (specks) are left out. With `labels` (one
 * entry per pixel, zero-filled), each kept component's pixels are set to its index in the result plus one.
 */
export function components(
  mask: BinaryImage,
  { connectivity = 8, minArea = 1, labels }: { connectivity?: 4 | 8; minArea?: number; labels?: Int32Array } = {},
): Component[] {
  const { width, height, data } = mask;
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const pixels = labels ? new Int32Array(width * height) : null;
  const out: Component[] = [];
  for (let start = 0; start < data.length; start += 1) {
    if (!data[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let area = 0;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    while (top > 0) {
      const p = stack[--top];
      if (pixels) pixels[area] = p;
      const x = p % width;
      const y = (p - x) / width;
      area += 1;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y >= y1) y1 = y + 1;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          if (connectivity === 4 && dx !== 0 && dy !== 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (data[q] && !seen[q]) {
            seen[q] = 1;
            stack[top++] = q;
          }
        }
      }
    }
    if (area >= minArea) {
      out.push({ x0, y0, x1, y1, area });
      if (labels && pixels) for (let i = 0; i < area; i += 1) labels[pixels[i]] = out.length;
    }
  }
  return out;
}
