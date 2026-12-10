// Character templates and the matcher that reads portal glyphs and coordinates (docs/PLAN.md §5 step 6). A template
// set holds one grayscale bitmap per character, cut from the corpus by `tools/templates/` and averaged, at one pixel
// per HUD unit. The sets live in public/glyphs/templates.json, which is fetched at run time and never bundled
// (AGENTS.md, Licensing): this module only parses what the caller loaded.
import type { GrayImage } from '../image/rgba';

/** One set: the characters, their bitmaps' size, and how far (in units) a crop may be shifted to meet a template. */
export interface TemplateSet {
  chars: string;
  width: number;
  height: number;
  shift: number;
  /** One zero-mean, unit-length vector per character, in `chars` order. */
  vectors: Float32Array[];
}

/** The template sets the location readers need. */
export interface LocationTemplates {
  /** The 16 portal glyphs `0`–`F`, 30 × 30 units. */
  portal: TemplateSet;
  /** The 16 characters of booster coordinates `0`–`9`, `A`–`F`, 12 × 16 units. */
  hex: TemplateSet;
}

/** templates.json as written by `tools/templates/`: each bitmap is base64 of `width × height` grayscale bytes. */
export interface TemplateFile {
  version: 1;
  licence: string;
  portal: TemplateSetFile;
  hex: TemplateSetFile;
}

export interface TemplateSetFile {
  width: number;
  height: number;
  shift: number;
  templates: Record<string, string>;
}

export const HEX_CHARS = '0123456789ABCDEF';

/** The window each portal glyph is read in, in units (the templates' size plus their shift on each side). */
export const PORTAL_WINDOW = { width: 30, height: 30, shift: 3 } as const;
/** The window each coordinate character is read in, in units. */
export const HEX_WINDOW = { width: 12, height: 16, shift: 2 } as const;

/** The vector a matcher compares: the values minus their mean, scaled to length 1 (all zeros when flat). */
export function unitVector(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let mean = 0;
  for (let i = 0; i < values.length; i += 1) mean += values[i];
  mean /= values.length || 1;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    out[i] = values[i] - mean;
    sum += out[i] * out[i];
  }
  const length = Math.sqrt(sum);
  if (length > 0) for (let i = 0; i < out.length; i += 1) out[i] /= length;
  return out;
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function parseSet(name: string, set: TemplateSetFile | undefined, size: { width: number; height: number; shift: number }): TemplateSet {
  const positive = (n: unknown) => Number.isInteger(n) && (n as number) > 0;
  if (!set || !positive(set.width) || !positive(set.height) || !Number.isInteger(set.shift) || set.shift < 0) {
    throw new Error(`templates.json: ${name} has no valid size`);
  }
  // The readers sample windows of their own size: a set of another size would only ever score as noise.
  if (set.width !== size.width || set.height !== size.height || set.shift !== size.shift) {
    throw new Error(`templates.json: ${name} is ${set.width} × ${set.height} ± ${set.shift}, not the reader's ${size.width} × ${size.height} ± ${size.shift}`);
  }
  const vectors = [...HEX_CHARS].map((char) => {
    const text = set.templates?.[char];
    if (typeof text !== 'string') throw new Error(`templates.json: ${name} has no template for ${char}`);
    const bytes = decodeBase64(text);
    if (bytes.length !== set.width * set.height) throw new Error(`templates.json: ${name} ${char} has the wrong size`);
    return unitVector(bytes);
  });
  return { chars: HEX_CHARS, width: set.width, height: set.height, shift: set.shift, vectors };
}

/** Checks and prepares templates.json (as parsed JSON). Throws on anything malformed. */
export function parseTemplates(file: unknown): LocationTemplates {
  const f = file as Partial<TemplateFile> | null;
  if (!f || f.version !== 1) throw new Error('templates.json: unknown version');
  return { portal: parseSet('portal', f.portal, PORTAL_WINDOW), hex: parseSet('hex', f.hex, HEX_WINDOW) };
}

/**
 * A window of the image around `(cx, cy)`, resampled to one pixel per HUD unit by area averaging: `width × height`
 * output pixels, each the mean of the `u × u` source square it covers (pixels outside the image count as 0).
 */
export function sampleWindow(gray: GrayImage, cx: number, cy: number, u: number, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let j = 0; j < height; j += 1) {
    const sy0 = cy + (j - height / 2) * u;
    const sy1 = sy0 + u;
    for (let i = 0; i < width; i += 1) {
      const sx0 = cx + (i - width / 2) * u;
      const sx1 = sx0 + u;
      let sum = 0;
      for (let y = Math.max(0, Math.floor(sy0)); y < Math.min(gray.height, Math.ceil(sy1)); y += 1) {
        const wy = Math.min(y + 1, sy1) - Math.max(y, sy0);
        if (wy <= 0) continue;
        for (let x = Math.max(0, Math.floor(sx0)); x < Math.min(gray.width, Math.ceil(sx1)); x += 1) {
          const wx = Math.min(x + 1, sx1) - Math.max(x, sx0);
          if (wx > 0) sum += gray.data[y * gray.width + x] * wx * wy;
        }
      }
      out[j * width + i] = sum / (u * u);
    }
  }
  return out;
}

/** What one character matched: the best template, its score (normalized cross-correlation) and the margin to the next. */
export interface CharMatch {
  char: string;
  score: number;
  margin: number;
}

/**
 * The crop of a window `(width + 2·shift) × (height + 2·shift)` at offset `(dx, dy)` from its centre, as a unit
 * vector the size of the set's templates.
 */
export function shiftedCrop(window: Float32Array, set: Pick<TemplateSet, 'width' | 'height' | 'shift'>, dx: number, dy: number): Float32Array {
  const ww = set.width + 2 * set.shift;
  const crop = new Float32Array(set.width * set.height);
  for (let j = 0; j < set.height; j += 1) {
    const from = (j + set.shift + dy) * ww + set.shift + dx;
    crop.set(window.subarray(from, from + set.width), j * set.width);
  }
  return unitVector(crop);
}

/**
 * Matches a window of `(width + 2·shift) × (height + 2·shift)` units against every template of the set, each at its
 * best offset within `±shift` units, so a crop a little off centre still meets its template.
 */
export function matchWindow(window: Float32Array, set: TemplateSet): CharMatch {
  const scores = new Float64Array(set.vectors.length).fill(-1);
  for (let dy = -set.shift; dy <= set.shift; dy += 1) {
    for (let dx = -set.shift; dx <= set.shift; dx += 1) {
      const crop = shiftedCrop(window, set, dx, dy);
      set.vectors.forEach((t, k) => {
        let s = 0;
        for (let i = 0; i < t.length; i += 1) s += t[i] * crop[i];
        if (s > scores[k]) scores[k] = s;
      });
    }
  }
  let best = 0;
  let second = -1;
  for (let k = 1; k < scores.length; k += 1) {
    if (scores[k] > scores[best]) {
      second = best;
      best = k;
    } else if (second < 0 || scores[k] > scores[second]) {
      second = k;
    }
  }
  return { char: set.chars[best], score: scores[best], margin: scores[best] - scores[second] };
}

/** How sure a field's characters must be (docs/PLAN.md §6): below `read`, the field is missing. */
export interface Thresholds {
  read: { score: number; margin: number };
  confirmed: { score: number; margin: number };
}

/** A field's status from its characters' matches: every one must pass, or the field is missing (never guess). */
export function fieldStatus(matches: CharMatch[], thresholds: Thresholds): 'confirmed' | 'read' | null {
  const passes = (m: CharMatch, t: { score: number; margin: number }) => m.score >= t.score && m.margin >= t.margin;
  if (!matches.length || !matches.every((m) => passes(m, thresholds.read))) return null;
  return matches.every((m) => passes(m, thresholds.confirmed)) ? 'confirmed' : 'read';
}
