// The closed lists (docs/PLAN.md §6): the values a field may take. They are compiled from the test corpus's expected
// values (and later from what members confirm), not copied from elsewhere, so they carry no other licence. A value
// missing here is never read: the field stays missing and the player types it.

/** Galaxies, as the game names them (photo mode: "<name> Galaxy"; galaxy map: "Galactic Core (<name>)"). */
export const GALAXIES: readonly string[] = ['Eissentam', 'Hyades', 'Isdoraijung', 'Odyalutai'];
