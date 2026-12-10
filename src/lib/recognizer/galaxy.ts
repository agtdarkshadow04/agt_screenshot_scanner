// The galaxy and the distance to its core (docs/PLAN.md §3, §6): the galaxy's name under the photo mode glyph strip
// ("Hyades Galaxy"), and the galaxy map's two lines at the top left ("Galactic Core (Hyades Galaxy)", or without
// "Galaxy" for longer names, over "662,723 LY").
import { clampBox, uiScale, type Box, type RgbaImage } from '../image/rgba';
import { GALAXIES } from '../vocabulary';
import { chooseText, readFormat, type ClassifiedLine } from './decode';
import { segmentLine, type Line } from './segment';

export interface Threshold {
  /** The weakest character's probability. */
  weakest: number;
  /** The text's mean log-probability per character (closed lists only; 0 for formats, where it is not used). */
  mean: number;
  /** The lead in log-probability over the best text of another value (closed lists only). */
  margin: number;
}

export interface TextThresholds {
  read: Threshold;
  confirmed: Threshold;
}

export interface TextReading<T> {
  value: T;
  status: 'confirmed' | 'read';
}

/**
 * Galaxy names (closed list): judged on the whole text, since some letters look alike in the game's font (`I` and
 * `l`), with a floor for every character so a name the list lacks is not read as a close one.
 */
export const GALAXY_THRESHOLDS: TextThresholds = {
  read: { weakest: 0, mean: Math.log(0.5), margin: 4 },
  confirmed: { weakest: 0.02, mean: Math.log(0.8), margin: 8 },
};
/**
 * Numbers: light-years to the core and the trade percentages (a format: each digit must be strong on its own). With
 * each system held out, no number read wrong down to a floor of 0.65; 0.75 keeps a margin.
 */
export const DISTANCE_THRESHOLDS: TextThresholds = {
  read: { weakest: 0.75, mean: 0, margin: 0 },
  confirmed: { weakest: 0.95, mean: 0, margin: 0 },
};

/** The status of a reading with these measures, or null when it is too weak to read. */
export function textStatus(m: { weakest: number; mean?: number; margin?: number }, t: TextThresholds): 'confirmed' | 'read' | null {
  const passes = (x: Threshold) =>
    m.weakest >= x.weakest && (m.mean === undefined || m.mean >= x.mean) && (m.margin === undefined || m.margin >= x.margin);
  return passes(t.confirmed) ? 'confirmed' : passes(t.read) ? 'read' : null;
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

/** The lines read here are white or light grey: they stand out best on the darkest channel. */
export const GALAXY_TEXT = 'min';

/** The characters of a line box. */
export const lineIn = (image: RgbaImage, box: Box | null): Line | null => box && segmentLine(image, box, uiScale(image), GALAXY_TEXT);

/** The galaxy a line names, from `galaxies` (the known ones), given the texts the line shows for each. */
export function readGalaxy(
  line: ClassifiedLine, texts: (galaxy: string) => string[], galaxies: readonly string[] = GALAXIES,
): TextReading<string> | null {
  const choice = chooseText(line, galaxies.flatMap((g) => texts(g).map((t) => [t, g] as const)));
  if (!choice) return null;
  const status = textStatus({ ...choice.match, margin: choice.margin }, GALAXY_THRESHOLDS);
  return status && { value: choice.value, status };
}

/**
 * The light-years to the core: digits in groups of three, then "LY". Only the number's characters must be strong:
 * the unit is the same on every map.
 */
export function readDistance(line: ClassifiedLine): TextReading<number> | null {
  const read = readFormat(line, '0123456789,LY', /^\d{1,3}(,\d{3})*LY$/);
  if (!read) return null;
  const status = textStatus({ weakest: Math.min(...read.probabilities.slice(0, -2)) }, DISTANCE_THRESHOLDS);
  return status && { value: Number(read.text.replace(/[^0-9]/g, '')), status };
}
