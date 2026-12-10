// The portal glyph reader (docs/PLAN.md §5 step 6): the 12 glyphs of photo mode's strip, matched one by one against
// the portal templates. The strip's landmarks (`glyph0`…`glyph11`) only say where the row is; the cells are fitted
// again here on the glyphs' own gaps, and each cell is read in a fixed window around its centre, so a glyph is
// compared whole and in place (the glyphs are drawn in a monospaced em box, not cropped to their ink).
import { adaptiveThreshold, columnCounts, rowCounts } from '../image/mask';
import { clampBox, toGray, uiScale, type Box, type RgbaImage } from '../image/rgba';
import { fieldStatus, matchWindow, sampleWindow, type CharMatch, type LocationTemplates, type Thresholds } from './templates';

/** The window each glyph is read in, in units (the portal templates plus their shift on each side). */
export const PORTAL_WINDOW = { width: 30, height: 30, shift: 3 } as const;

/**
 * Tuned on the corpus with `npm run cut:templates`, systems held out: every right glyph scored at least 0.83, and
 * 99.5% had a margin of 0.12 or more. A strip read a few units off its glyphs scored 0.54 to 0.72, so the score
 * floor rejects it.
 */
export const PORTAL_THRESHOLDS: Thresholds = {
  read: { score: 0.75, margin: 0.05 },
  confirmed: { score: 0.8, margin: 0.1 },
};

/** The centres of the 12 glyphs, in image pixels, fitted to the ink of the strip the landmarks found; or null. */
export function glyphCentres(image: RgbaImage, cells: Box[]): { x: number; y: number }[] | null {
  if (cells.length !== 12) return null;
  const u = uiScale(image);
  const band = clampBox(
    {
      x0: Math.round(cells[0].x0 - 10 * u),
      y0: Math.round(cells[0].y0 - 4 * u),
      x1: Math.round(cells[11].x1 + 60 * u),
      y1: Math.round(cells[0].y1 + 4 * u),
    },
    image.width,
    image.height,
  );
  const mask = adaptiveThreshold(toGray(image, 'luma', band), Math.max(3, Math.round(10 * u)), 28);
  // The rows the glyphs fill: the run of rows with ink across at least 8 units (gaps up to 2 units) that holds the
  // most ink. Specks above or below the strip (stars, snow) never fill such a run.
  const rows = rowCounts(mask);
  let run = { top: -1, bottom: -1, ink: 0 };
  let top = -1;
  let last = -1;
  let ink = 0;
  for (let y = 0; y <= rows.length; y += 1) {
    const filled = y < rows.length && rows[y] >= 8 * u;
    if (filled && top >= 0 && y - last > 2 * u + 1) {
      if (ink > run.ink) run = { top, bottom: last + 1, ink };
      top = -1;
    }
    if (filled) {
      if (top < 0) [top, ink] = [y, 0];
      last = y;
      ink += rows[y];
    }
  }
  if (top >= 0 && ink > run.ink) run = { top, bottom: last + 1, ink };
  if (run.top < 0) return null;
  const glyphRows = { width: mask.width, height: run.bottom - run.top, data: mask.data.subarray(run.top * mask.width, run.bottom * mask.width) };
  const cols = columnCounts(glyphRows);
  // An even grid of 12 cells whose borders cross the least ink: the gaps between glyphs. Every cell must hold ink.
  let best = { cost: Number.POSITIVE_INFINITY, start: 0, pitch: 0 };
  for (let pitch = 28 * u; pitch <= 38 * u; pitch += 0.25) {
    for (let start = 0; start + 12 * pitch <= cols.length; start += 0.5) {
      let cost = 0;
      for (let k = 0; k <= 12; k += 1) {
        const x = Math.round(start + k * pitch);
        for (let d = -1; d <= 1; d += 1) cost += cols[x + d] ?? 0;
      }
      if (cost >= best.cost) continue;
      let empty = 0;
      for (let k = 0; k < 12 && !empty; k += 1) {
        let inCell = 0;
        for (let x = Math.round(start + k * pitch + 2); x < Math.round(start + (k + 1) * pitch - 2); x += 1) inCell += cols[x];
        if (inCell < 10 * u) empty += 1;
      }
      if (!empty) best = { cost, start, pitch };
    }
  }
  if (!best.pitch) return null;
  const y = band.y0 + (run.top + run.bottom) / 2;
  return Array.from({ length: 12 }, (_, k) => ({ x: band.x0 + best.start + (k + 0.5) * best.pitch, y }));
}

/** The 12 glyph windows (see `PORTAL_WINDOW`) as one-pixel-per-unit grayscale, or null when the strip does not fit. */
export function glyphWindows(image: RgbaImage, cells: Box[]): Float32Array[] | null {
  const centres = glyphCentres(image, cells);
  if (!centres) return null;
  const u = uiScale(image);
  const w = PORTAL_WINDOW.width + 2 * PORTAL_WINDOW.shift;
  const h = PORTAL_WINDOW.height + 2 * PORTAL_WINDOW.shift;
  const area = clampBox(
    { x0: Math.floor(centres[0].x - w * u), y0: Math.floor(centres[0].y - h * u), x1: Math.ceil(centres[11].x + w * u), y1: Math.ceil(centres[0].y + h * u) },
    image.width,
    image.height,
  );
  const gray = toGray(image, 'luma', area);
  return centres.map((c) => sampleWindow(gray, c.x - area.x0, c.y - area.y0, u, w, h));
}

/** The portal address photo mode shows. */
export interface PortalReading {
  value: string;
  status: 'confirmed' | 'read';
  glyphs: CharMatch[];
}

/** Reads the 12 glyphs; null when any glyph is below the read thresholds (the field stays missing). */
export function readPortalAddress(image: RgbaImage, cells: Box[], templates: LocationTemplates): PortalReading | null {
  const windows = glyphWindows(image, cells);
  if (!windows) return null;
  const glyphs = windows.map((window) => matchWindow(window, templates.portal));
  const status = fieldStatus(glyphs, PORTAL_THRESHOLDS);
  return status ? { value: glyphs.map((g) => g.char).join(''), status, glyphs } : null;
}
