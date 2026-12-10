// The reading pipeline's entry point (docs/PLAN.md §5). Framework-free: it runs in a Web Worker in the browser and in
// plain Node in the tests and the corpus harness (`tests/corpus/`). It detects the screen type and locates its
// landmarks (step 4), then reads the fields of the screens it knows: the portal address in photo mode and the
// coordinates on a signal booster (step 5). Text fields come with steps 6 and 7.
import { detectScreen } from './detect/detect';
import type { Landmarks } from './detect/landmarks';
import { checkImage, type Box, type RgbaImage } from './image/rgba';
import { readCoordinates } from './location/coordinates';
import { readPortalAddress } from './location/glyphs';
import type { LocationTemplates } from './location/templates';
import type { ScreenType } from './screenTypes';

export { SCREEN_TYPES, type ScreenType } from './screenTypes';
export type { RgbaImage } from './image/rgba';
export { parseTemplates, type LocationTemplates } from './location/templates';

/** The value of a field a screen shows, as the corpus's `expected.json` writes it. */
export type FieldValue = string | number | boolean | string[];

/** A field read from a screenshot: its value and status (docs/PLAN.md §6; `missing` fields are left out). */
export interface FieldReading {
  value: FieldValue;
  status: 'confirmed' | 'read';
}

export interface ScanResult {
  /**
   * The detected screen type, or the one the player chose (`ScanOptions.screenType`, always kept); null only when
   * the app must ask the player for it.
   */
  screenType: ScreenType | null;
  /**
   * Whether the type's landmarks were found. A chosen type can come back unconfirmed: the app goes on with it and
   * offers the crop boxes (docs/PLAN.md §5 step 3) instead of asking again.
   */
  confirmed: boolean;
  /** The landmarks that confirmed the type and locate its panel, or null. */
  landmarks: Landmarks | null;
  /** The fields read, by name. */
  fields: Partial<Record<string, FieldReading>>;
}

export interface ScanOptions {
  /** A type the player chose: it skips the classifier and is kept; its landmarks are still looked for. */
  screenType?: ScreenType;
  /**
   * The glyph and character templates (`parseTemplates()` on public/glyphs/templates.json, which the caller fetches
   * or reads: it is never bundled). Without them the portal address and the coordinates are left missing.
   */
  templates?: LocationTemplates;
}

/** Reads one screenshot. */
export function scanScreenshot(image: RgbaImage, options: ScanOptions = {}): ScanResult {
  checkImage(image);
  const { screenType, confirmed, landmarks } = detectScreen(image, options.screenType);
  return { screenType, confirmed, landmarks, fields: landmarks ? readFields(image, landmarks, options) : {} };
}

function readFields(image: RgbaImage, landmarks: Landmarks, { templates }: ScanOptions): ScanResult['fields'] {
  const fields: ScanResult['fields'] = {};
  if (!templates) return fields;
  const anchors = landmarks.anchors;
  if (landmarks.screenType === 'photo-mode') {
    const cells = Array.from({ length: 12 }, (_, i) => anchors[`glyph${i}`]).filter((b): b is Box => !!b);
    const portal = readPortalAddress(image, cells, templates);
    if (portal) fields.portalAddress = { value: portal.value, status: portal.status };
  }
  if (landmarks.screenType === 'signal-booster' && anchors.coordinates) {
    const coordinates = readCoordinates(image, anchors.coordinates, templates);
    if (coordinates) fields.coordinates = { value: coordinates.value, status: coordinates.status };
  }
  return fields;
}
