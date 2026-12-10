// Landmarks: the marks that confirm a screen type and locate its panel (docs/PLAN.md §5, steps 2 and 3). Each
// verifier looks for its screen's landmark in windows measured in UI units (`uiScale()`), so other resolutions and
// aspect ratios work, and returns the boxes it found (in image pixels) or null. A verifier must never accept another
// screen: the corpus harness checks that none does.
import { components, type Component } from '../image/components';
import { adaptiveThreshold, colorMask, columnCounts, rowCounts, runs, type BinaryImage } from '../image/mask';
import { clampBox, toGray, uiScale, type Box, type RgbaImage } from '../image/rgba';
import type { ScreenType } from '../screenTypes';

export interface Landmarks {
  screenType: ScreenType;
  /** The HUD scale the boxes were found at (`uiScale()`). */
  scale: number;
  /** Named boxes in image pixels: the landmark, and the panel the fields are read from. */
  anchors: Record<string, Box>;
}

type Verifier = (image: RgbaImage) => Landmarks | null;

const union = (boxes: Box[]): Box => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});
const shift = (b: Box, dx: number, dy: number): Box => ({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy });

// --- The highlighted tab of the discoveries page and the log ------------------------------------------------------

const isTabYellow = (r: number, g: number, b: number) => r >= 170 && g >= 130 && b <= 130 && r - b >= 90 && g - b >= 60;

/** The filled yellow tab at the top of the discoveries and log pages, and the yellow line that runs on from it. */
export function highlightedTab(image: RgbaImage): { box: Box; ratio: number } | null {
  const u = uiScale(image);
  const band = clampBox({ x0: 0, y0: 0, x1: image.width, y1: Math.round(0.16 * image.height) }, image.width, image.height);
  const mask = colorMask(image, band, isTabYellow);
  let best: { box: Box; ratio: number } | null = null;
  for (const [cx0, cx1] of runs(columnCounts(mask), 24 * u)) {
    const w = cx1 - cx0;
    if (w < 40 * u || w > 420 * u) continue;
    const rowsOfBox = new Int32Array(mask.height);
    for (let y = 0; y < mask.height; y += 1) {
      for (let x = cx0; x < cx1; x += 1) rowsOfBox[y] += mask.data[y * mask.width + x];
    }
    const rowRuns = runs(rowsOfBox, 0.3 * w).sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
    if (!rowRuns.length) continue;
    const [ry0, ry1] = rowRuns[0];
    const h = ry1 - ry0;
    if (h < 30 * u || h > 72 * u) continue;
    const box = { x0: cx0, y0: ry0, x1: cx1, y1: ry1 };
    // The underline: a long yellow line just below the tab, running on to its right.
    let line = false;
    for (let y = Math.max(0, ry1 - Math.round(6 * u)); y < Math.min(mask.height, ry1 + Math.round(14 * u)) && !line; y += 1) {
      let n = 0;
      for (let x = cx1; x < Math.min(mask.width, cx1 + Math.round(420 * u)); x += 1) n += mask.data[y * mask.width + x];
      line = n >= 300 * u;
    }
    if (!line) continue;
    if (!best || w > best.box.x1 - best.box.x0) best = { box, ratio: w / h };
  }
  return best;
}

const discoveries: Verifier = (image) => {
  const tab = highlightedTab(image);
  if (!tab || tab.ratio < 3.6 || tab.ratio > 5.6) return null;
  return { screenType: 'discoveries', scale: uiScale(image), anchors: { tab: tab.box } };
};

const explorationGuide: Verifier = (image) => {
  const tab = highlightedTab(image);
  if (!tab || tab.ratio < 1.3 || tab.ratio > 2.7) return null;
  return { screenType: 'exploration-guide', scale: uiScale(image), anchors: { tab: tab.box } };
};

// --- The photo mode glyph strip -----------------------------------------------------------------------------------

/** Groups components whose columns overlap into one box each, left to right. */
function columnsOf(parts: Component[], gap: number): Box[] {
  const sorted = [...parts].sort((a, b) => a.x0 - b.x0);
  const out: Box[] = [];
  for (const c of sorted) {
    const last = out[out.length - 1];
    if (last && c.x0 <= last.x1 + gap) out[out.length - 1] = union([last, c]);
    else out.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 });
  }
  return out;
}

/** Groups marks into rows: sorted by their vertical centres, a gap above `gap` starts a new row. */
function rowsOf<T extends Box>(parts: T[], gap: number): T[][] {
  const sorted = [...parts].sort((a, b) => a.y0 + a.y1 - (b.y0 + b.y1));
  const rows: T[][] = [];
  let last = -Infinity;
  for (const c of sorted) {
    const cy = (c.y0 + c.y1) / 2;
    if (cy - last > gap) rows.push([]);
    rows[rows.length - 1].push(c);
    last = cy;
  }
  return rows;
}

/**
 * `count` cells of equal width that a row of marks fills: every cell but at most one holds the centre of a mark, or
 * part of a mark wide enough to be two touching glyphs, and no mark lies outside them. The pitch is 22–46 UI units and the first
 * cell starts within 140 units of the left edge.
 */
function evenStrip(marks: Box[], count: number, u: number): Box[] | null {
  for (let i = 0; i < marks.length && marks[i].x0 <= 140 * u; i += 1) {
    for (let j = i + count - 3; j < marks.length; j += 1) {
      const x0 = marks[i].x0;
      const pitch = (marks[j].x1 - x0) / count;
      if (pitch < 22 * u) continue;
      if (pitch > 46 * u) break;
      const inside = marks.slice(i, j + 1);
      if (inside.some((m) => m.x1 - m.x0 > 2.2 * pitch)) continue;
      const cells = Array.from({ length: count }, (_, k) => ({ x0: x0 + k * pitch, x1: x0 + (k + 1) * pitch }));
      const empty = cells.filter(({ x0: c0, x1: c1 }) => !inside.some((m) => {
        const mid = (m.x0 + m.x1) / 2;
        return (mid >= c0 && mid < c1) || (m.x0 <= c0 + 0.25 * pitch && m.x1 >= c1 - 0.25 * pitch);
      })).length;
      // One faint glyph on a bright background may leave its cell empty; the first and last cells never are.
      if (empty > 1 || !inside.length) continue;
      const y0 = Math.min(...inside.map((m) => m.y0));
      const y1 = Math.max(...inside.map((m) => m.y1));
      return cells.map((c) => ({ x0: Math.round(c.x0), y0, x1: Math.round(c.x1), y1 }));
    }
  }
  return null;
}

/** The 12 portal glyphs at the bottom left of photo mode: a row of glyph-sized marks at an even pitch. */
export function glyphStrip(image: RgbaImage): Box[] | null {
  const u = uiScale(image);
  const region = clampBox({ x0: 0, y0: image.height - 170 * u, x1: 600 * u, y1: image.height }, image.width, image.height);
  const mask = adaptiveThreshold(toGray(image, 'luma', region), Math.max(3, Math.round(10 * u)), 28);
  const parts = components(mask, { minArea: Math.max(2, 4 * u * u) }).filter(
    (c) => c.y1 - c.y0 <= 36 * u && c.x1 - c.x0 <= 44 * u && Math.max(c.y1 - c.y0, c.x1 - c.x0) >= 6 * u,
  );
  // Rows of marks (stars, smaller, are left out so they never chain two rows together): parts whose vertical centres agree.
  const rows = rowsOf(parts, 9 * u);
  for (const row of rows) {
    const marks = columnsOf(row, 1 * u).filter((b) => b.y1 - b.y0 >= 9 * u);
    const strip = evenStrip(marks, 12, u);
    if (!strip) continue;
    // The galaxy's name is written under the glyphs, from the same left edge.
    const below = rows.flat().filter((m) => m.y0 >= strip[0].y1 && m.y0 <= strip[0].y1 + 30 * u);
    const name = below.filter((m) => m.x0 >= strip[0].x0 - 12 * u && m.x1 <= strip[11].x1 && m.y1 - m.y0 <= 26 * u);
    if (name.length < 6 || Math.min(...name.map((m) => m.x0)) > strip[0].x0 + 20 * u) continue;
    return strip.map((b) => shift(b, region.x0, region.y0));
  }
  return null;
}

const photoMode: Verifier = (image) => {
  const cells = glyphStrip(image);
  if (!cells) return null;
  const anchors: Record<string, Box> = { glyphs: union(cells) };
  cells.forEach((b, i) => (anchors[`glyph${i}`] = b));
  return { screenType: 'photo-mode', scale: uiScale(image), anchors };
};

// --- The analysis visor's frame -----------------------------------------------------------------------------------

const isVisorOrange = (r: number, g: number, b: number) => r >= 190 && g >= 80 && g <= 205 && b <= 130 && r - b >= 100;

/** The two long orange lines at the bottom centre of the analysis visor. */
export function visorLines(image: RgbaImage): Box | null {
  const u = uiScale(image);
  const cx = image.width / 2;
  const region = clampBox({ x0: cx - 420 * u, y0: image.height - 180 * u, x1: cx + 420 * u, y1: image.height }, image.width, image.height);
  const mask = colorMask(image, region, isVisorOrange);
  const lines = runs(rowCounts(mask), 300 * u).filter(([a, b]) => b - a <= 8 * u);
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const gap = lines[i + 1][0] - lines[i][1];
    if (gap < 2 * u || gap > 18 * u) continue;
    const box = extentOf(mask, lines[i][0], lines[i + 1][1]);
    if (!box) continue;
    const mid = (box.x0 + box.x1) / 2 + region.x0;
    if (Math.abs(mid - cx) <= 40 * u && box.x1 - box.x0 >= 380 * u) return shift(box, region.x0, region.y0);
  }
  return null;
}

/** The columns of a band of rows that hold set pixels. */
function extentOf(mask: BinaryImage, y0: number, y1: number): Box | null {
  let x0 = mask.width;
  let x1 = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      if (mask.data[y * mask.width + x]) {
        if (x < x0) x0 = x;
        if (x >= x1) x1 = x + 1;
      }
    }
  }
  return x1 > x0 ? { x0, y0, x1, y1 } : null;
}

const analysisVisor: Verifier = (image) => {
  const lines = visorLines(image);
  return lines ? { screenType: 'analysis-visor', scale: uiScale(image), anchors: { frame: lines } } : null;
};

// --- The galaxy map's galaxy icon ---------------------------------------------------------------------------------

const isGalaxyTeal = (r: number, g: number, b: number) => g >= 70 && b >= 70 && g - r >= 15 && b - r >= 15;
const isMapText = (r: number, g: number, b: number) => Math.min(r, g, b) >= 160 && Math.max(r, g, b) - Math.min(r, g, b) <= 70;

/**
 * The galaxy at the top left of the galaxy map: "Galactic Core (<galaxy>)" over the distance in light-years, two
 * lines centred on each other, under a mostly teal spiral.
 */
export function galaxyIcon(image: RgbaImage): { galaxy: Box; core: Box; distance: Box } | null {
  const u = uiScale(image);
  const region = clampBox({ x0: 0, y0: 120 * u, x1: 560 * u, y1: 380 * u }, image.width, image.height);
  const lines = textLines(colorMask(image, region, isMapText), u, { minHeight: 7, maxHeight: 22 });
  for (const core of lines) {
    const cw = core.x1 - core.x0;
    if (core.marks < 12 || cw < 110 * u || cw > 300 * u) continue;
    const mid = (core.x0 + core.x1) / 2;
    for (const distance of lines) {
      const dw = distance.x1 - distance.x0;
      if (distance === core || distance.marks < 5 || distance.marks > 14 || dw < 40 * u || dw > 140 * u) continue;
      const gap = distance.y0 - core.y1;
      if (gap < -2 * u || gap > 14 * u || Math.abs((distance.x0 + distance.x1) / 2 - mid) > 20 * u) continue;
      // The spiral above: teal over a good part of the square above the lines.
      const x0 = region.x0 + mid;
      const y1 = region.y0 + core.y0;
      const above = clampBox({ x0: x0 - 110 * u, y0: y1 - 150 * u, x1: x0 + 110 * u, y1: y1 - 20 * u }, image.width, image.height);
      const teal = colorMask(image, above, isGalaxyTeal);
      const share = teal.data.reduce((n, v) => n + v, 0) / Math.max(1, teal.data.length);
      if (share < 0.15) continue;
      return { galaxy: above, core: shift(core, region.x0, region.y0), distance: shift(distance, region.x0, region.y0) };
    }
  }
  return null;
}

/**
 * The spiral's own shape, for maps where other labels cover the core text: a wide teal blob at the top left with a
 * text line centred under it.
 */
export function galaxySpiral(image: RgbaImage): Box | null {
  const u = uiScale(image);
  const region = clampBox({ x0: 0, y0: 0, x1: 520 * u, y1: 320 * u }, image.width, image.height);
  const mask = colorMask(image, region, isGalaxyTeal);
  const big = components(mask, { minArea: Math.max(4, 40 * u * u) });
  if (!big.length) return null;
  const box = union(big);
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const area = big.reduce((n, c) => n + c.area, 0);
  if (w < 160 * u || w > 460 * u || h < 60 * u || h > 240 * u || w / h < 1.4 || w / h > 4.2 || area < 0.12 * w * h) return null;
  const spiral = shift(box, region.x0, region.y0);
  const mid = (spiral.x0 + spiral.x1) / 2;
  const under = clampBox({ x0: mid - 200 * u, y0: spiral.y1 - 10 * u, x1: mid + 200 * u, y1: spiral.y1 + 110 * u }, image.width, image.height);
  const text = textLines(colorMask(image, under, isMapText), u, { minHeight: 7, maxHeight: 22 }).filter(
    (l) => l.marks >= 5 && Math.abs((l.x0 + l.x1) / 2 + under.x0 - mid) <= 40 * u,
  );
  return text.length ? spiral : null;
}

const galaxyMap: Verifier = (image) => {
  const icon = galaxyIcon(image);
  if (icon) return { screenType: 'galaxy-map', scale: uiScale(image), anchors: icon };
  const spiral = galaxySpiral(image);
  return spiral ? { screenType: 'galaxy-map', scale: uiScale(image), anchors: { galaxy: spiral } } : null;
};

// --- The signal booster's label -----------------------------------------------------------------------------------

const isLabelText = (r: number, g: number, b: number) => Math.min(r, g, b) >= 150 && Math.max(r, g, b) - Math.min(r, g, b) <= 100;

interface TextLine extends Box {
  marks: number;
}

/**
 * Lines of text: character-sized marks in a row, close to each other. Marks are taken left to right, so a line whose
 * right edge is more than 12 u behind the current mark can never grow again: it leaves the active list, which keeps
 * the cost near linear on scenes full of specks (snow, stars) where every mark starts a line.
 */
export function textLines(mask: BinaryImage, u: number, { minHeight = 6, maxHeight = 24 } = {}): TextLine[] {
  const marks = components(mask, { minArea: Math.max(2, 3 * u * u) }).filter(
    (c) => c.y1 - c.y0 <= maxHeight * u && c.x1 - c.x0 <= 24 * u && c.y1 - c.y0 >= 2 * u,
  );
  marks.sort((a, b) => a.x0 - b.x0);
  type Line = TextLine & { tall: number };
  const lines: Line[] = [];
  let active: Line[] = [];
  let pruned = Number.NEGATIVE_INFINITY;
  for (const m of marks) {
    // Prune once the marks have moved on by a few units, not at every mark.
    if (m.x0 - pruned > 4 * u) {
      active = active.filter((l) => m.x0 - l.x1 <= 12 * u);
      pruned = m.x0;
    }
    const cy = (m.y0 + m.y1) / 2;
    const tall = m.y1 - m.y0 >= minHeight * u;
    const line = active.find((l) => cy >= l.y0 - 2 * u && cy <= l.y1 + 2 * u && m.x0 - l.x1 <= 12 * u && m.x0 >= l.x0);
    if (line) {
      Object.assign(line, union([line, m]));
      line.marks += 1;
      if (tall) line.tall += 1;
    } else {
      const added: Line = { x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, marks: 1, tall: tall ? 1 : 0 };
      lines.push(added);
      active.push(added);
    }
  }
  return lines.filter((l) => l.tall >= 2);
}

/** The colons in a line of text: pairs of dots, one above the other, in its upper and lower halves. */
export function colons(mask: BinaryImage, line: Box, u: number): number {
  const box = clampBox({ x0: line.x0 - 2 * u, y0: line.y0 - 2 * u, x1: line.x1 + 2 * u, y1: line.y1 + 2 * u }, mask.width, mask.height);
  const part: BinaryImage = { width: box.x1 - box.x0, height: box.y1 - box.y0, data: new Uint8Array((box.x1 - box.x0) * (box.y1 - box.y0)) };
  for (let y = 0; y < part.height; y += 1) {
    part.data.set(mask.data.subarray((box.y0 + y) * mask.width + box.x0, (box.y0 + y) * mask.width + box.x1), y * part.width);
  }
  const mid = (line.y0 + line.y1) / 2 - box.y0;
  const dots = components(part).filter((c) => c.x1 - c.x0 <= 4 * u && c.y1 - c.y0 <= 4 * u);
  const upper = dots.filter((d) => d.y1 <= mid + 1);
  const lower = dots.filter((d) => d.y0 >= mid - 1);
  return upper.filter((d) => lower.some((e) => Math.abs(e.x0 + e.x1 - d.x0 - d.x1) <= 3 * u && e.y0 - d.y1 >= 1 * u)).length;
}

/** "Signal Booster" over its coordinates, beside a round icon. */
export function boosterLabel(image: RgbaImage): { title: Box; coordinates: Box } | null {
  const u = uiScale(image);
  const full = { x0: 0, y0: 0, x1: image.width, y1: image.height };
  const mask = colorMask(image, full, isLabelText);
  const lines = textLines(mask, u);
  const titles = lines.filter((a) => {
    const aw = a.x1 - a.x0;
    return a.marks >= 9 && a.marks <= 20 && aw >= 80 * u && aw <= 170 * u && a.y1 - a.y0 <= 26 * u;
  });
  const coordinates = lines.filter((b) => b.marks >= 14 && b.x1 - b.x0 >= 120 * u && b.x1 - b.x0 <= 280 * u);
  for (const a of titles) {
    for (const b of coordinates) {
      if (b === a) continue;
      const gap = b.y0 - a.y1;
      if (gap < -2 * u || gap > 18 * u || Math.abs(b.x0 - a.x0) > 34 * u) continue;
      if (colons(mask, b, u) !== 4) continue;
      return { title: a, coordinates: b };
    }
  }
  return null;
}

const signalBooster: Verifier = (image) => {
  const label = boosterLabel(image);
  return label ? { screenType: 'signal-booster', scale: uiScale(image), anchors: label } : null;
};

/** The verifier of each screen type the app reads. Trade terminals and system views have none: never confirmed. */
export const VERIFIERS: Partial<Record<ScreenType, Verifier>> = {
  'photo-mode': photoMode,
  'signal-booster': signalBooster,
  discoveries,
  'analysis-visor': analysisVisor,
  'galaxy-map': galaxyMap,
  'exploration-guide': explorationGuide,
};

/** The landmarks of a screen type in the image, or null when they are not there. */
export function findLandmarks(image: RgbaImage, screenType: ScreenType): Landmarks | null {
  const verify = VERIFIERS[screenType];
  return verify ? verify(image) : null;
}
