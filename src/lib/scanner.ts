// The reading pipeline's entry point (docs/PLAN.md §5). Framework-free: it runs in a Web Worker in the browser and in
// plain Node in the tests and the corpus harness (`tests/corpus/`). It detects the screen type and locates its
// landmarks (step 4); reading the fields comes with steps 5 to 7, so no field is read yet.
import { detectScreen } from './detect/detect';
import type { Landmarks } from './detect/landmarks';
import { checkImage, type RgbaImage } from './image/rgba';
import type { ScreenType } from './screenTypes';

export { SCREEN_TYPES, type ScreenType } from './screenTypes';
export type { RgbaImage } from './image/rgba';

/** The value of a field a screen shows, as the corpus's `expected.json` writes it. */
export type FieldValue = string | number | boolean | string[];

/** A field read from a screenshot: its value and status (docs/PLAN.md §6; `missing` fields are left out). */
export interface FieldReading {
  value: FieldValue;
  status: 'confirmed' | 'read';
}

export interface ScanResult {
  /** The detected screen type, or null when the app must ask the player for it. */
  screenType: ScreenType | null;
  /** The landmarks that confirmed the type and locate its panel. */
  landmarks: Landmarks | null;
  /** The fields read, by name. */
  fields: Partial<Record<string, FieldReading>>;
}

export interface ScanOptions {
  /** A type the player chose: it skips the classifier but still needs its landmarks. */
  screenType?: ScreenType;
}

/** Reads one screenshot. */
export function scanScreenshot(image: RgbaImage, options: ScanOptions = {}): ScanResult {
  checkImage(image);
  const { screenType, landmarks } = detectScreen(image, options.screenType);
  return { screenType, landmarks, fields: {} };
}
