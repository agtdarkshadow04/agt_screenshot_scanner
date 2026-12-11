// Cleaning a text crop and splitting it into characters (docs/PLAN.md §5, steps 4 and 5). A line of light text on a
// darker background is thresholded on one channel (the brightest for coloured text, the darkest for white text on a
// coloured background), split into
// connected components, and the components that share columns (the dot of an i, the two dots of a colon, the parts
// of a %) are joined into one character. Each character is then described by a fixed-size picture of its own pixels
// and its place on the line, which is what the network classifies (`model.ts`).
import { components, type Component } from '../image/components';
import { otsuLevel, type BinaryImage } from '../image/mask';
import { clampBox, toGray, type Box, type GrayImage, type GrayMode, type RgbaImage } from '../image/rgba';

/** The side of the square picture of each character. */
export const GLYPH_SIZE = 16;
/** Inputs per character: the picture, then its width, height, top and bottom against the line's cap height. */
export const FEATURES = GLYPH_SIZE * GLYPH_SIZE + 4;

export interface Glyph {
  /** The character's box in image pixels. */
  box: Box;
  /** The gap before it in cap heights (Infinity for the first): word spaces are told from letter gaps later. */
  gapBefore: number;
  features: Float32Array;
  /**
   * Whether it may be a stem with its dot, as an i or a j: two marks sharing columns, the upper one small (at most
   * `DOT_SIZE` cap heights each way) and wholly above the other, which rises no higher than `STEM_RISE` above the
   * baseline. A stroke broken in the middle, or with a stray mark below it, is not; one broken near its top can look
   * the same, so the name reader also asks the network (`readName()`).
   */
  dotted: boolean;
  /**
   * For a character wider than `SPLIT_WIDTH` cap heights and at most `SPLIT_MAX` (wider still is a run of several, or
   * not text), which may be two touching ones: the features of its two halves, cut at the column with the least ink in its middle part. The decoder chooses.
   */
  halves?: [Float32Array, Float32Array];
}

/** Characters wider than this many cap heights are offered split in two. */
export const SPLIT_WIDTH = 0.85;
/** Two touching characters are at most this many cap heights wide ("WW" is about 2.2). */
export const SPLIT_MAX = 2.5;

export interface Line {
  glyphs: Glyph[];
  /** The cap height in pixels: from the line's top (the tops of its tall characters) to its baseline. */
  capHeight: number;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const overlap = (a: Box, b: Box): number => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

/**
 * The characters of a line of light text in `box` (image pixels), left to right, or null when the box holds no
 * line. `u` is the HUD scale: marks under a fifth of a unit in either direction are specks and dropped. `mode` is the
 * channel the text stands out on: `max` for coloured text (orange, green), `min` for white or grey text.
 */
export function segmentLine(image: RgbaImage, box: Box, u: number, mode: GrayMode = 'max', runGap = 1): Line | null {
  const b = clampBox(box, image.width, image.height);
  if (b.x1 - b.x0 < 2 || b.y1 - b.y0 < 2) return null;
  const gray = toGray(image, mode, b);
  const level = otsuLevel(gray);
  const mask: BinaryImage = { width: gray.width, height: gray.height, data: new Uint8Array(gray.data.length) };
  let fg = 0;
  let nf = 0;
  let bg = 0;
  let nb = 0;
  for (let i = 0; i < gray.data.length; i += 1) {
    if (gray.data[i] > level) {
      mask.data[i] = 1;
      fg += gray.data[i];
      nf += 1;
    } else {
      bg += gray.data[i];
      nb += 1;
    }
  }
  if (!nf || !nb) return null;
  fg /= nf;
  bg /= nb;
  const labels = new Int32Array(gray.data.length);
  const speck = Math.max(1, 0.2 * u);
  const parts = components(mask, { labels }).map((c, i) => ({ ...c, label: i + 1 }));
  const marks = parts.filter((c) => c.x1 - c.x0 > speck || c.y1 - c.y0 > speck);
  if (!marks.length) return null;
  // The line's top and baseline, from its tall marks.
  const tallest = Math.max(...marks.map((c) => c.y1 - c.y0));
  const tall = marks.filter((c) => c.y1 - c.y0 >= 0.6 * tallest);
  const top = median(tall.map((c) => c.y0));
  const baseline = median(tall.map((c) => c.y1));
  const capHeight = Math.max(1, baseline - top);
  // Marks off the line (stars, other labels) cross neither its top nor its baseline band.
  const onLine = marks.filter((c) => c.y1 > top + 0.15 * capHeight && c.y0 < baseline);
  // Join marks that share columns into characters.
  type Group = Box & { labels: number[]; parts: Box[] };
  const groups: Group[] = [];
  for (const m of [...onLine].sort((p, q) => p.x0 - q.x0)) {
    const last = groups[groups.length - 1];
    const narrow = (c: Component) => c.x1 - c.x0;
    if (last && overlap(last, m) >= 0.8 * Math.min(narrow(m), last.x1 - last.x0)) {
      last.x0 = Math.min(last.x0, m.x0);
      last.y0 = Math.min(last.y0, m.y0);
      last.x1 = Math.max(last.x1, m.x1);
      last.y1 = Math.max(last.y1, m.y1);
      last.labels.push(m.label);
      last.parts.push(m);
    } else {
      groups.push({ x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, labels: [m.label], parts: [m] });
    }
  }
  // The line is the run of characters with the most ink between gaps wider than `runGap` cap heights; a small mark
  // far from both neighbours is a speck.
  const gapAt = (i: number) => (i <= 0 || i >= groups.length ? Infinity : groups[i].x0 - groups[i - 1].x1);
  const kept = groups.filter(
    (g, i) => g.y1 - g.y0 >= 0.4 * capHeight || gapAt(i) <= 0.5 * capHeight || gapAt(i + 1) <= 0.5 * capHeight,
  );
  const runsOf: Group[][] = [];
  for (const g of kept) {
    const last = runsOf[runsOf.length - 1];
    if (last && g.x0 - last[last.length - 1].x1 <= runGap * capHeight) last.push(g);
    else runsOf.push([g]);
  }
  const ink = (r: Group[]) => r.reduce((n, g) => n + (g.x1 - g.x0) * (g.y1 - g.y0), 0);
  const line = runsOf.reduce((best, r) => (ink(r) > ink(best) ? r : best), runsOf[0] ?? []);
  const features = (box: Box, own: number[]) => glyphFeatures(gray, labels, box, own, fg, bg, top, baseline, capHeight);
  const glyphs = line.map((g, i): Glyph => {
    const glyph: Glyph = {
      box: { x0: g.x0 + b.x0, y0: g.y0 + b.y0, x1: g.x1 + b.x0, y1: g.y1 + b.y0 },
      gapBefore: i > 0 ? (g.x0 - line[i - 1].x1) / capHeight : Infinity,
      features: features(g, g.labels),
      dotted: isDotted(g.parts, capHeight, baseline),
    };
    if (g.x1 - g.x0 > SPLIT_WIDTH * capHeight && g.x1 - g.x0 <= SPLIT_MAX * capHeight) {
      const cut = leastInkColumn(labels, gray.width, g);
      const left = ownBox(labels, gray.width, { ...g, x1: cut }, g.labels);
      const right = ownBox(labels, gray.width, { ...g, x0: cut }, g.labels);
      if (left && right) glyph.halves = [features(left, g.labels), features(right, g.labels)];
    }
    return glyph;
  });
  return { glyphs, capHeight };
}

/** The most a dot measures each way, in cap heights. */
const DOT_SIZE = 0.35;
/**
 * The most a dotted stem rises above the baseline, in cap heights: an i's stem stops at the x-height (0.72 to 0.74 in
 * the corpus), a stroke's lower piece reaches higher unless it broke near its top.
 */
const STEM_RISE = 0.85;

/** Whether two joined marks may be a stem and its dot: the upper one small and wholly above a stem as low as an i's. */
function isDotted(parts: Box[], cap: number, baseline: number): boolean {
  if (parts.length !== 2) return false;
  const [dot, stem] = [...parts].sort((a, b) => a.y0 - b.y0);
  return dot.y1 <= stem.y0 && dot.y1 - dot.y0 <= DOT_SIZE * cap && dot.x1 - dot.x0 <= DOT_SIZE * cap
    && baseline - stem.y0 <= STEM_RISE * cap;
}

/** The column in the middle part of a box (30–70% of its width) with the fewest of its own pixels. */
function leastInkColumn(labels: Int32Array, width: number, g: Box & { labels: number[] }): number {
  const w = g.x1 - g.x0;
  let best = Math.round(g.x0 + w / 2);
  let fewest = Infinity;
  for (let x = Math.ceil(g.x0 + 0.3 * w); x <= Math.floor(g.x0 + 0.7 * w); x += 1) {
    let n = 0;
    for (let y = g.y0; y < g.y1; y += 1) if (g.labels.includes(labels[y * width + x])) n += 1;
    const score = n + Math.abs(x - (g.x0 + w / 2)) / w;
    if (score < fewest) {
      fewest = score;
      best = x;
    }
  }
  return best;
}

/** The tight box of the pixels of `own` inside `box`, or null when there are none. */
function ownBox(labels: Int32Array, width: number, box: Box, own: number[]): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let y = box.y0; y < box.y1; y += 1) {
    for (let x = box.x0; x < box.x1; x += 1) {
      if (!own.includes(labels[y * width + x])) continue;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y >= y1) y1 = y + 1;
    }
  }
  return x1 > x0 ? { x0, y0, x1, y1 } : null;
}

/**
 * The picture of one character: its own pixels (other characters' pixels in its box count as background), their
 * brightness scaled from the background (0) to the text (1), in a square around the box's centre as wide as its
 * longer side, sampled bilinearly to `GLYPH_SIZE`². Then its size and place against the cap height.
 */
function glyphFeatures(
  gray: GrayImage, labels: Int32Array, box: Box, own: number[], fg: number, bg: number, top: number, baseline: number, cap: number,
): Float32Array {
  const out = new Float32Array(FEATURES);
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const side = Math.max(w, h);
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  const range = Math.max(1, fg - bg);
  const value = (x: number, y: number): number => {
    if (x < box.x0 || x >= box.x1 || y < box.y0 || y >= box.y1) return 0;
    const p = y * gray.width + x;
    if (!own.includes(labels[p]) && labels[p] !== 0) return 0;
    const v = (gray.data[p] - bg) / range;
    return v < 0 ? 0 : v > 1 ? 1 : v;
  };
  const step = side / GLYPH_SIZE;
  for (let j = 0; j < GLYPH_SIZE; j += 1) {
    const fy = cy - side / 2 + (j + 0.5) * step - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    for (let i = 0; i < GLYPH_SIZE; i += 1) {
      const fx = cx - side / 2 + (i + 0.5) * step - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      out[j * GLYPH_SIZE + i] =
        (value(x0, y0) * (1 - tx) + value(x0 + 1, y0) * tx) * (1 - ty) + (value(x0, y0 + 1) * (1 - tx) + value(x0 + 1, y0 + 1) * tx) * ty;
    }
  }
  const n = GLYPH_SIZE * GLYPH_SIZE;
  out[n] = w / cap;
  out[n + 1] = h / cap;
  out[n + 2] = (box.y0 - top) / cap;
  out[n + 3] = (box.y1 - baseline) / cap;
  return out;
}
