// The reading pipeline's entry point (docs/PLAN.md §5). Framework-free: it runs in a Web Worker in the browser and in
// plain Node in the tests and the corpus harness (`tests/corpus/`). Until the image core (step 4) lands it detects
// nothing, so every screenshot asks the player for its type and no field is read.

/** The screen types of docs/PLAN.md §3, as the corpus names them. */
export const SCREEN_TYPES = [
  'photo-mode',
  'signal-booster',
  'discoveries',
  'analysis-visor',
  'galaxy-map',
  'exploration-guide',
  'trade-terminal',
  'system-view',
] as const;
export type ScreenType = (typeof SCREEN_TYPES)[number];

/** A decoded screenshot: `width × height` pixels, four bytes each (RGBA), rows top to bottom. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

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
  /** The fields read, by name. */
  fields: Partial<Record<string, FieldReading>>;
}

export interface ScanOptions {
  /** A type the player chose: it skips the classifier but still needs its landmarks. */
  screenType?: ScreenType;
}

/** Reads one screenshot. */
export function scanScreenshot(image: RgbaImage, options: ScanOptions = {}): ScanResult {
  if (image.width <= 0 || image.height <= 0 || image.data.length !== image.width * image.height * 4) {
    throw new RangeError('The image data does not match its size.');
  }
  void options;
  return { screenType: null, fields: {} };
}
