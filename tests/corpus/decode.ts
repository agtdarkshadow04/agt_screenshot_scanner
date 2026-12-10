// Decodes a corpus screenshot to RGBA in Node, with the pure-JS decoders the plan names (docs/PLAN.md §5). The
// browser decodes with createImageBitmap() instead.
import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { RgbaImage } from '../../src/lib/scanner';

export function decodeScreenshot(file: string): RgbaImage {
  const bytes = readFileSync(file);
  if (/\.png$/i.test(file)) {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: png.data };
  }
  if (/\.jpe?g$/i.test(file)) {
    const image = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    return { width: image.width, height: image.height, data: image.data };
  }
  throw new Error(`${file}: not a PNG or JPEG file`);
}
