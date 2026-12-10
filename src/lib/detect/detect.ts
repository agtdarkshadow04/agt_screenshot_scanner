// Screen type detection (docs/PLAN.md §5, step 2): the classifier orders the screen types, and the landmarks confirm
// one. Without a confirmation the app asks the player. A type the player chose skips the classifier and is kept even
// when its landmarks are not found, so the app can go on with it (and offer the crop boxes) instead of asking again.
import type { RgbaImage } from '../image/rgba';
import type { ScreenType } from '../screenTypes';
import { classify } from './classifier';
import { findLandmarks, VERIFIERS, type Landmarks } from './landmarks';
import { thumbnailFeatures } from './thumbnail';

export interface Detection {
  /** The confirmed screen type or the one the player chose; null when the app must ask. */
  screenType: ScreenType | null;
  /** Whether the type's landmarks were found. Always true for a detected type; false for a chosen one without them. */
  confirmed: boolean;
  /** The landmarks found, or null. */
  landmarks: Landmarks | null;
}

/** Screenshots smaller than this are not read: their text is too small. */
export const MIN_SIZE = { width: 640, height: 360 } as const;

/**
 * Detects the screen type. Every type with a verifier is tried, most likely first, so a type the classifier ranks
 * low (a screenshot unlike the corpus) is still confirmed by its landmarks; the classifier only decides the order.
 */
export function detectScreen(image: RgbaImage, chosen?: ScreenType): Detection {
  const big = image.width >= MIN_SIZE.width && image.height >= MIN_SIZE.height;
  if (chosen) {
    const landmarks = big ? findLandmarks(image, chosen) : null;
    return { screenType: chosen, confirmed: landmarks !== null, landmarks };
  }
  if (!big) return { screenType: null, confirmed: false, landmarks: null };
  for (const { screenType } of classify(thumbnailFeatures(image))) {
    if (!VERIFIERS[screenType]) continue;
    const landmarks = findLandmarks(image, screenType);
    if (landmarks) return { screenType, confirmed: true, landmarks };
  }
  return { screenType: null, confirmed: false, landmarks: null };
}
