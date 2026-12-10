// Screen type detection (docs/PLAN.md §5, step 2): the classifier proposes the likely types, the landmarks confirm
// one. Without a confirmation the app asks the player. A type the player chose skips the classifier but still needs
// its landmarks.
import type { RgbaImage } from '../image/rgba';
import type { ScreenType } from '../screenTypes';
import { classify } from './classifier';
import { findLandmarks, type Landmarks } from './landmarks';
import { thumbnailFeatures } from './thumbnail';

/** Candidates below this probability are not checked. */
export const MIN_PROBABILITY = 0.05;
/** At most this many candidates are checked, most likely first. */
export const MAX_CANDIDATES = 3;

export interface Detection {
  /** The confirmed screen type, or null when the app must ask. */
  screenType: ScreenType | null;
  landmarks: Landmarks | null;
}

/** Screenshots smaller than this are not read: their text is too small. */
export const MIN_SIZE = { width: 640, height: 360 } as const;

export function detectScreen(image: RgbaImage, chosen?: ScreenType): Detection {
  if (image.width < MIN_SIZE.width || image.height < MIN_SIZE.height) return { screenType: null, landmarks: null };
  if (chosen) {
    const landmarks = findLandmarks(image, chosen);
    return { screenType: landmarks ? chosen : null, landmarks };
  }
  const candidates = classify(thumbnailFeatures(image))
    .filter((c) => c.probability >= MIN_PROBABILITY)
    .slice(0, MAX_CANDIDATES);
  for (const { screenType } of candidates) {
    const landmarks = findLandmarks(image, screenType);
    if (landmarks) return { screenType, landmarks };
  }
  return { screenType: null, landmarks: null };
}
