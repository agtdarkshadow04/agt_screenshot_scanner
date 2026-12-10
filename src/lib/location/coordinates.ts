// The signal booster's coordinates reader (docs/PLAN.md §5, §6): the line `PREFIX:XXXX:YYYY:ZZZZ:SSSS` under
// "Signal Booster". The line is split into characters at the columns without ink, the colons are found by their two
// dots, and the 16 characters after the fourth colon from the end are matched against the hex templates. The letter
// prefix is left to the text recognizer (step 6).
import { columnCounts, otsuLevel, threshold, type BinaryImage } from '../image/mask';
import { clampBox, toGray, uiScale, type Box, type RgbaImage } from '../image/rgba';
import { isCoordinates } from './address';
import { fieldStatus, matchWindow, sampleWindow, type CharMatch, type LocationTemplates, type Thresholds } from './templates';

/** The window each character is read in, in units (the hex templates plus their shift on each side). */
export const HEX_WINDOW = { width: 12, height: 16, shift: 2 } as const;

/**
 * Tuned on the corpus with `npm run cut:templates`, systems held out: every right character scored at least 0.77,
 * and 99.5% had a margin of 0.07 or more.
 */
export const HEX_THRESHOLDS: Thresholds = {
  read: { score: 0.7, margin: 0.04 },
  confirmed: { score: 0.75, margin: 0.06 },
};

/** Whether a run of columns is a colon: narrow, with ink above and below the middle of the line but none across it. */
function isColon(mask: BinaryImage, x0: number, x1: number, u: number): boolean {
  if (x1 - x0 > 5 * u) return false;
  const mid = mask.height / 2;
  let above = false;
  let below = false;
  for (let y = 0; y < mask.height; y += 1) {
    let ink = false;
    for (let x = x0; x < x1 && !ink; x += 1) ink = mask.data[y * mask.width + x] === 1;
    if (!ink) continue;
    if (Math.abs(y - mid) < 1.5 * u) return false;
    if (y < mid) above = true;
    else below = true;
  }
  return above && below;
}

/** The horizontal centres (image pixels) of the 16 hex characters of the line, or null when it does not split into them. */
export function hexCharacterCentres(image: RgbaImage, line: Box): { x: number; y: number }[] | null {
  const u = uiScale(image);
  const box = clampBox(
    { x0: line.x0 - Math.round(2 * u), y0: line.y0 - Math.round(2 * u), x1: line.x1 + Math.round(2 * u), y1: line.y1 + Math.round(2 * u) },
    image.width,
    image.height,
  );
  const gray = toGray(image, 'luma', box);
  const mask = threshold(gray, otsuLevel(gray));
  const cols = columnCounts(mask);
  const runs: [number, number][] = [];
  let start = -1;
  for (let x = 0; x <= cols.length; x += 1) {
    const ink = x < cols.length && cols[x] > 0;
    if (ink && start < 0) start = x;
    if (!ink && start >= 0) {
      runs.push([start, x]);
      start = -1;
    }
  }
  const colon = runs.map(([a, b]) => isColon(mask, a, b, u));
  const colonAt = colon.flatMap((c, i) => (c ? [i] : []));
  if (colonAt.length < 4) return null;
  // PREFIX : XXXX : YYYY : ZZZZ : SSSS — four characters after each of the last four colons, and nothing else.
  const groups = colonAt.slice(-4).map((at, i, all) => runs.slice(at + 1, i < 3 ? all[i + 1] : runs.length));
  if (groups.some((g) => g.length !== 4)) return null;
  const y = (box.y0 + box.y1) / 2;
  return groups.flat().map(([a, b]) => ({ x: box.x0 + (a + b) / 2, y }));
}

/** The 16 character windows (see `HEX_WINDOW`) as one-pixel-per-unit grayscale, or null. */
export function hexWindows(image: RgbaImage, line: Box): Float32Array[] | null {
  const centres = hexCharacterCentres(image, line);
  if (!centres) return null;
  const u = uiScale(image);
  const w = HEX_WINDOW.width + 2 * HEX_WINDOW.shift;
  const h = HEX_WINDOW.height + 2 * HEX_WINDOW.shift;
  const area = clampBox(
    { x0: Math.floor(line.x0 - w * u), y0: Math.floor(line.y0 - h * u), x1: Math.ceil(line.x1 + w * u), y1: Math.ceil(line.y1 + h * u) },
    image.width,
    image.height,
  );
  const gray = toGray(image, 'luma', area);
  return centres.map((c) => sampleWindow(gray, c.x - area.x0, c.y - area.y0, u, w, h));
}

/** The coordinates a signal booster shows, without its prefix. */
export interface CoordinatesReading {
  value: string;
  status: 'confirmed' | 'read';
  characters: CharMatch[];
}

/** Reads the coordinates; null when a character is below the read thresholds or the value is not valid (§6). */
export function readCoordinates(image: RgbaImage, line: Box, templates: LocationTemplates): CoordinatesReading | null {
  const windows = hexWindows(image, line);
  if (!windows) return null;
  const characters = windows.map((window) => matchWindow(window, templates.hex));
  const status = fieldStatus(characters, HEX_THRESHOLDS);
  const text = characters.map((c) => c.char).join('');
  const value = [0, 4, 8, 12].map((i) => text.slice(i, i + 4)).join(':');
  return status && isCoordinates(value) ? { value, status, characters } : null;
}
