// The thumbnail the screen type classifier reads (docs/PLAN.md §5, step 2): the whole screenshot shrunk to 64 × 36
// by area, then each 2 × 2 block averaged, so 32 × 18 RGB values in 0–1. The training tool (tools/detect/train.ts)
// and the app compute it with this same code.
import { resizeArea, type RgbaImage } from '../image/rgba';

export const THUMBNAIL = { width: 64, height: 36 } as const;
export const FEATURES = { width: 32, height: 18, length: 32 * 18 * 3 } as const;

export function thumbnailFeatures(image: RgbaImage): Float32Array {
  const thumb = resizeArea(image, THUMBNAIL.width, THUMBNAIL.height);
  const out = new Float32Array(FEATURES.length);
  for (let y = 0; y < FEATURES.height; y += 1) {
    for (let x = 0; x < FEATURES.width; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let s = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) s += thumb[((2 * y + dy) * THUMBNAIL.width + 2 * x + dx) * 3 + c];
        }
        out[(y * FEATURES.width + x) * 3 + c] = s / (4 * 255);
      }
    }
  }
  return out;
}
