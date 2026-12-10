// The closed lists (docs/PLAN.md §6): the values a field may take. They are compiled from the test corpus's expected
// values (and later from what members confirm), not copied from elsewhere, so they carry no other licence. A value
// missing here is never read: the field stays missing and the player types it.

/** Galaxies, as the game names them (photo mode: "<name> Galaxy"; galaxy map: "Galactic Core (<name>)"). */
export const GALAXIES: readonly string[] = ['Eissentam', 'Hyades', 'Isdoraijung', 'Odyalutai'];

/** Dominant lifeforms (the galaxy map's Race row; "None" on an exploration guide). */
export const LIFEFORMS: readonly string[] = ['Gek', 'Korvax', 'None', "Vy'keen"];

/** Economy types (the galaxy map's Economy row and trade line). */
export const ECONOMIES: readonly string[] = [
  'Advanced Materials', 'High Tech', 'Manufacturing', 'Mercantile', 'Mining', 'Power Generation', 'Scientific',
];

/** Wealth levels (the end of the galaxy map's trade line). */
export const WEALTH_LEVELS: readonly string[] = [
  'Adequate', 'Affluent', 'Balanced', 'Black Market', 'Booming', 'Comfortable', 'Declining', 'Destitute', 'Developing',
  'Failing', 'Flourishing', 'Low Supply', 'Medium Supply', 'Promising', 'Satisfactory', 'Struggling', 'Sustainable',
  'Unpromising', 'Unsuccessful', 'Wealthy',
];

/** Conflict levels (the galaxy map's Conflict row). */
export const CONFLICT_LEVELS: readonly string[] = [
  'Alarming', 'At War', 'Boisterous', 'Critical', 'Dangerous', 'Formidable', 'Fractious', 'Gentle', 'High',
  'Intermittent', 'Lawless', 'Low', 'Medium', 'Peaceful', 'Perilous', 'Pirate Controlled', 'Relaxed', 'Sporadic',
  'Stable', 'Testy', 'Tranquil', 'Trivial', 'Unruly', 'Unstable', 'Untroubled',
];

/**
 * Stellar classes (docs/PLAN.md §6: spectral class, number, optional peculiarity letters): the spectral classes and
 * the peculiarity suffixes seen so far. Any number from 0 to 9 goes between them.
 */
export const SPECTRAL_CLASSES: readonly string[] = ['B', 'E', 'F', 'G', 'K', 'M', 'O', 'X'];
export const PECULIARITIES: readonly string[] = ['', 'f', 'p', 'pf'];
