// Portal addresses and signal booster coordinates (docs/PLAN.md §3, §6). A portal address is 12 hex glyphs
// `P SSS YY ZZZ XXX`: the planet index, the system index and the region's Y, Z and X. Coordinates are four hex groups
// `XXXX:YYYY:ZZZZ:SSSS` (the booster's letter prefix left out). They convert exactly into each other:
// XXX = (X + 0x801) mod 0x1000, YY = (Y + 0x81) mod 0x100, ZZZ = (Z + 0x801) mod 0x1000, SSS = SSSS.

const PORTAL = /^[0-9A-F]{12}$/;
const COORDINATES = /^[0-9A-F]{4}(:[0-9A-F]{4}){3}$/;

/** Twelve upper-case hex digits. */
export function isPortalAddress(value: string): boolean {
  return PORTAL.test(value);
}

/**
 * Four colon-separated groups of four upper-case hex digits whose region fits the portal address: X and Z below
 * 0x1000, Y below 0x100, and the system index below 0x1000 (its group starts with `0`), or the reading is rejected.
 */
export function isCoordinates(value: string): boolean {
  if (!COORDINATES.test(value)) return false;
  const [x, y, z, s] = value.split(':');
  return x[0] === '0' && y.startsWith('00') && z[0] === '0' && s[0] === '0';
}

const hex = (value: number, digits: number) => value.toString(16).toUpperCase().padStart(digits, '0');

/** The coordinates of a portal address (its planet index does not change them), or null for a malformed address. */
export function portalToCoordinates(portal: string): string | null {
  if (!isPortalAddress(portal)) return null;
  const s = parseInt(portal.slice(1, 4), 16);
  const y = parseInt(portal.slice(4, 6), 16);
  const z = parseInt(portal.slice(6, 9), 16);
  const x = parseInt(portal.slice(9, 12), 16);
  return [hex((x + 0x7ff) & 0xfff, 4), hex((y + 0x7f) & 0xff, 4), hex((z + 0x7ff) & 0xfff, 4), hex(s, 4)].join(':');
}

/** The portal address of coordinates, with the planet index given (0, space, by default), or null when invalid. */
export function coordinatesToPortal(coordinates: string, planet = 0): string | null {
  if (!isCoordinates(coordinates) || !Number.isInteger(planet) || planet < 0 || planet > 15) return null;
  const [x, y, z, s] = coordinates.split(':').map((group) => parseInt(group, 16));
  return hex(planet, 1) + hex(s, 3) + hex((y + 0x81) & 0xff, 2) + hex((z + 0x801) & 0xfff, 3) + hex((x + 0x801) & 0xfff, 3);
}

/** Whether a portal address and coordinates name the same system (any planet index). */
export function sameSystem(portal: string, coordinates: string): boolean {
  return isCoordinates(coordinates) && portalToCoordinates(portal) === coordinates;
}
