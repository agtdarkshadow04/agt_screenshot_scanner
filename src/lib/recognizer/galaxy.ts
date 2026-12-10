// The galaxy and the distance to its core (docs/PLAN.md §3, §6): the galaxy's name under the photo mode glyph strip
// ("Hyades Galaxy"), and the galaxy map's two lines at the top left ("Galactic Core (Hyades Galaxy)", or without
// "Galaxy" for longer names, over "662,723 LY").
import { clampBox, uiScale, type Box, type RgbaImage } from '../image/rgba';
import { GALAXIES } from '../vocabulary';
import { chooseText, readFormat, type ClassifiedLine } from './decode';
import { segmentLine, type Line } from './segment';

export interface TextThresholds {
  /** The weakest character's probability and the lead over the next value (in log-probability) to read. */
  read: { weakest: number; margin: number };
  /** The same, to confirm. */
  confirmed: { weakest: number; margin: number };
}

export interface TextReading<T> {
  value: T;
  status: 'confirmed' | 'read';
}

/** Galaxy names (closed list). */
export const GALAXY_THRESHOLDS: TextThresholds = { read: { weakest: 0.3, margin: 4 }, confirmed: { weakest: 0.8, margin: 8 } };
/** Light-years to the core (a format: each digit must be strong on its own). */
export const DISTANCE_THRESHOLDS: TextThresholds = { read: { weakest: 0.8, margin: 0 }, confirmed: { weakest: 0.95, margin: 0 } };

export function textStatus(weakest: number, margin: number, t: TextThresholds): 'confirmed' | 'read' | null {
  if (weakest >= t.confirmed.weakest && margin >= t.confirmed.margin) return 'confirmed';
  if (weakest >= t.read.weakest && margin >= t.read.margin) return 'read';
  return null;
}

/** What the photo mode line shows for a galaxy. */
export const photoGalaxyTexts = (galaxy: string): string[] => [`${galaxy} Galaxy`];
/** What the galaxy map's core line shows for a galaxy. */
export const coreGalaxyTexts = (galaxy: string): string[] => [`Galactic Core (${galaxy} Galaxy)`, `Galactic Core (${galaxy})`];
/** What the galaxy map's distance line shows. */
export const distanceText = (ly: number): string => `${String(ly).replace(/\B(?=(\d{3})+$)/g, ',')} LY`;

/** Where the galaxy's name is under the photo mode glyph strip (its 12 cells, in image pixels). */
export function photoGalaxyBox(image: RgbaImage, cells: Box[]): Box | null {
  if (cells.length !== 12) return null;
  const u = uiScale(image);
  const box = { x0: cells[0].x0 - 12 * u, y0: cells[0].y1 + 2 * u, x1: cells[11].x1 + 60 * u, y1: cells[0].y1 + 26 * u };
  return clampBox(box, image.width, image.height);
}

/** Where one of the galaxy map's lines at the top left is (around `galaxyIcon()`'s `core` or `distance` box). */
export function coreLineBox(image: RgbaImage, box: Box): Box {
  const u = uiScale(image);
  return clampBox({ x0: box.x0 - 3 * u, y0: box.y0 - 3 * u, x1: box.x1 + 3 * u, y1: box.y1 + 3 * u }, image.width, image.height);
}

/** The characters of a line box. */
export const lineIn = (image: RgbaImage, box: Box | null): Line | null => box && segmentLine(image, box, uiScale(image));

/** The galaxy a line names, from `GALAXIES`, given the texts the line shows for each. */
export function readGalaxy(line: ClassifiedLine, texts: (galaxy: string) => string[]): TextReading<string> | null {
  const choice = chooseText(line, GALAXIES.flatMap((g) => texts(g).map((t) => [t, g] as const)));
  if (!choice) return null;
  const status = textStatus(choice.match.weakest, choice.margin, GALAXY_THRESHOLDS);
  return status && { value: choice.value, status };
}

/** The light-years to the core: digits in groups of three, then "LY". */
export function readDistance(line: ClassifiedLine): TextReading<number> | null {
  const read = readFormat(line, '0123456789,LY', /^\d{1,3}(,\d{3})*LY$/);
  if (!read) return null;
  const status = textStatus(read.weakest, 0, DISTANCE_THRESHOLDS);
  return status && { value: Number(read.text.replace(/[^0-9]/g, '')), status };
}
