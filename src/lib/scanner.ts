// The reading pipeline's entry point (docs/PLAN.md §5). Framework-free: it runs in a Web Worker in the browser and in
// plain Node in the tests and the corpus harness (`tests/corpus/`). It detects the screen type and locates its
// landmarks (step 4), then reads the fields of the screens it knows: the portal address in photo mode and the
// coordinates on a signal booster (step 5), and with the text recognizer the galaxy (photo mode and galaxy map), the
// distance to the galaxy's core and the galaxy map panel's closed-list and number fields (step 6). Names follow.
import { detectScreen } from './detect/detect';
import type { Landmarks } from './detect/landmarks';
import { checkImage, uiScale, type Box, type RgbaImage } from './image/rgba';
import { readCoordinates } from './location/coordinates';
import { readPortalAddress } from './location/glyphs';
import type { LocationTemplates } from './location/templates';
import { classifyLine } from './recognizer/decode';
import {
  coreGalaxyTexts,
  coreLineBox,
  lineIn,
  photoGalaxyBox,
  photoGalaxyTexts,
  readDistance,
  readGalaxy,
} from './recognizer/galaxy';
import { COUNTS_RUN_GAP, DISCOVERIES_TEXT, discoveriesLayout, readDiscoveries } from './recognizer/discoveries';
import { findPanelRule, panelLineBox, PANEL_LINES, readPanel, type PanelLine } from './recognizer/panel';
import { segmentLine } from './recognizer/segment';
import type { Recognizer } from './recognizer/model';
import type { ScreenType } from './screenTypes';

export { SCREEN_TYPES, type ScreenType } from './screenTypes';
export type { RgbaImage } from './image/rgba';
export { parseTemplates, type LocationTemplates } from './location/templates';
export { parseRecognizer, type Recognizer } from './recognizer/model';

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
  /**
   * The text recognizer (`parseRecognizer()` on public/recognizer/model.json and model.bin, fetched or read by the
   * caller like the templates). Without it the text fields are left missing.
   */
  recognizer?: Recognizer;
}

/** Reads one screenshot. */
export function scanScreenshot(image: RgbaImage, options: ScanOptions = {}): ScanResult {
  checkImage(image);
  const { screenType, confirmed, landmarks } = detectScreen(image, options.screenType);
  return { screenType, confirmed, landmarks, fields: landmarks ? readFields(image, landmarks, options) : {} };
}

function readFields(image: RgbaImage, landmarks: Landmarks, { templates, recognizer }: ScanOptions): ScanResult['fields'] {
  const fields: ScanResult['fields'] = {};
  const anchors = landmarks.anchors;
  if (recognizer) readText(image, landmarks, recognizer, fields);
  if (!templates) return fields;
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

function readText(image: RgbaImage, landmarks: Landmarks, recognizer: Recognizer, fields: ScanResult['fields']): void {
  const anchors = landmarks.anchors;
  const read = (box: Box | null) => {
    const line = lineIn(image, box);
    return line && line.glyphs.length ? classifyLine(recognizer, line) : null;
  };
  if (landmarks.screenType === 'photo-mode') {
    const cells = Array.from({ length: 12 }, (_, i) => anchors[`glyph${i}`]).filter((b): b is Box => !!b);
    const line = read(photoGalaxyBox(image, cells));
    const galaxy = line && readGalaxy(line, photoGalaxyTexts);
    if (galaxy) fields.galaxy = galaxy;
  }
  if (landmarks.screenType === 'galaxy-map') {
    const core = anchors.core && read(coreLineBox(image, anchors.core));
    const galaxy = core && readGalaxy(core, coreGalaxyTexts);
    if (galaxy) fields.galaxy = galaxy;
    const distance = anchors.distance && read(coreLineBox(image, anchors.distance));
    const ly = distance && readDistance(distance);
    if (ly) fields.coreDistanceLy = ly;
    const rule = findPanelRule(image);
    if (rule) {
      const lines = Object.fromEntries(
        (Object.keys(PANEL_LINES) as PanelLine[]).map((kind) => {
          const line = segmentLine(image, panelLineBox(image, rule, kind), uiScale(image), PANEL_LINES[kind].mode);
          return [kind, line && line.glyphs.length ? classifyLine(recognizer, line) : null];
        }),
      );
      for (const [field, reading] of Object.entries(readPanel(lines))) if (reading) fields[field] = reading;
    }
  }
  if (landmarks.screenType === 'discoveries') {
    const layout = discoveriesLayout(image);
    if (layout) {
      const classify = (box: Box, runGap?: number) => {
        const line = segmentLine(image, box, uiScale(image), DISCOVERIES_TEXT, runGap);
        return line && line.glyphs.length ? classifyLine(recognizer, line) : null;
      };
      const reading = readDiscoveries({
        counts: classify(layout.counts, COUNTS_RUN_GAP),
        system: layout.system && !layout.system.scrolling ? classify(layout.system.box) : null,
        bodies: layout.bodies.some((b) => b.scrolling) ? null : layout.bodies.map((b) => ({ kind: b.kind, line: classify(b.box) })),
      });
      for (const [field, r] of Object.entries(reading)) if (r) fields[field] = { value: r.value, status: r.status };
    }
  }
}
