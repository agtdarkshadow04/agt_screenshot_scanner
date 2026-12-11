// The discoveries page (docs/PLAN.md §3, §4): the visited systems on the left, the selected system's planets and
// moons listed under it, and on the right a header with the system's name and "4 PLANETS / 2 MOONS". The header's
// thin white bar on its left is the landmark: the counts line and the list's rows sit at fixed places from its top,
// in HUD units. The list shows 11 rows, 60 units apart; the highlighted row (brighter than the others) is the
// system, and the rows indented under it are its planets and moons, told apart by their icons (a moon's ring is
// dotted). A name too long for its row scrolls inside it and is cut at the row's clip edge: it is not read.
import { components } from '../image/components';
import { clampBox, uiScale, type Box, type GrayMode, type RgbaImage } from '../image/rgba';
import type { ClassifiedLine, PatternPart } from './decode';
import { DISTANCE_THRESHOLDS, GALAXY_THRESHOLDS, textStatus, type TextReading } from './galaxy';
import { readName, type NameReading } from './names';
import { GLYPH_SIZE } from './segment';
import { choosePattern } from './panel';

/** The page's text is white or grey on darker rows. */
export const DISCOVERIES_TEXT: GrayMode = 'min';
/** The counts line's run gap, in cap heights (`segmentLine()`): the space after a narrow 1, "1 MOON", is wider than one. */
export const COUNTS_RUN_GAP = 2;

/** The header's bar: its column and its top and bottom rows, in image pixels. */
export interface HeaderBar {
  x: number;
  y0: number;
  y1: number;
}

/** The bar is this bright on its darkest channel ... */
const BAR_LEVEL = 170;
/** ... and at least this long, in HUD units (it is about 224). */
const BAR_LENGTH = 150;

/** The longest bright vertical line in the middle of the page's upper part, or null. */
export function findHeaderBar(image: RgbaImage): HeaderBar | null {
  const u = uiScale(image);
  const { width, height, data } = image;
  let best: HeaderBar | null = null;
  const bottom = Math.round(0.6 * height);
  for (let x = Math.round(0.2 * width); x < Math.round(0.6 * width); x += 1) {
    let run = 0;
    for (let y = 0; y < bottom; y += 1) {
      const i = (y * width + x) * 4;
      run = Math.min(data[i], data[i + 1], data[i + 2]) > BAR_LEVEL ? run + 1 : 0;
      if (run && (!best || run > best.y1 - best.y0)) best = { x, y0: y - run + 1, y1: y + 1 };
    }
  }
  return best && best.y1 - best.y0 >= BAR_LENGTH * u ? best : null;
}

/** Places on the page in HUD units from the bar's column and top. */
export const DISCOVERIES_LAYOUT = {
  /** The header's title: where its text starts (after the pencil icon) and where it is clipped. */
  title: { x0: 90, start: 104, x1: 664, y0: -8, y1: 38 },
  /**
   * "4 PLANETS / 2 MOONS" (or "3 PLANETS"), under the name and the "Discovered … by" line: from past the frame line
   * some pages show at the left (to 1 unit in from 5), well before the text (16 units in).
   */
  counts: { x0: 10, x1: 500, y0: 88, y1: 117 },
  /** The list's first row's top, the distance between rows, a row's height and the number of rows shown. */
  list: { top: 86, pitch: 60, height: 51, rows: 11 },
  /** Where a system row and a planet or moon row (indented) start. */
  systemX0: -557,
  bodyX0: -513,
  /** Where the text starts after a system's icon, and after a planet's or a moon's, and where every row clips it. */
  systemText: -501,
  bodyText: -459,
  clipX: -222,
  /** A planet's or a moon's icon. */
  icon: { x0: -508, x1: -466 },
} as const;

export type BodyKind = 'planet' | 'moon';

/** A row of the list: its text's box, and whether its text may be a scrolling name's part. */
export interface ListRow {
  box: Box;
  scrolling: boolean;
}

export interface BodyRow extends ListRow {
  /** Planet or moon, by its icon; null when the icon is neither clearly. */
  kind: BodyKind | null;
}

export interface DiscoveriesLayout {
  bar: HeaderBar;
  counts: Box;
  /**
   * The highlighted system's row, or null when the highlighted row is not a system or none stands out. It is also
   * `scrolling` when the header's title, the same name at twice the size, scrolls and the row's text ends where the
   * loop's gap could be hiding the rest of a scrolling name.
   */
  system: ListRow | null;
  /** The rows indented under it, top to bottom. */
  bodies: BodyRow[];
}

/** The highlighted row is at least this much brighter (its top's median, on the darkest channel) than any other. */
const HIGHLIGHT_LEAD = 20;
/**
 * A row is a planet's or a moon's (indented) when the strip where a system row starts is less than this much
 * brighter than the page left of the list, and its middle is at least this much brighter.
 */
const ROW_LEAD = 10;
/** Ink in a row: this much brighter than the row's background, and at least this bright. */
const INK_LEAD = 70;
const INK_LEVEL = 150;

/**
 * A name too long for its place scrolls: it is shown cut at the clip edge or after a gap, and may come round again
 * after a wide gap. Text is taken as a scrolling name's part when its ink starts this far, in its own HUD units,
 * after where text starts, or comes this close to the clip edge, or has a gap this wide. The row's text is half the
 * title's size.
 */
const SCROLL = {
  row: { late: 4, edge: 2.5, gap: 20 },
  title: { late: 7, edge: 4, gap: 40 },
};
/** The widest gap between a scrolling row's name's end and its start again, in HUD units (about 33). */
const LOOP_TAIL = 40;

/** The ink columns of a box: lit where a pixel is brighter than `ink`. */
function inkColumns(image: RgbaImage, box: Box, ink: number): boolean[] {
  const columns: boolean[] = [];
  for (let x = box.x0; x < box.x1; x += 1) {
    let lit = false;
    for (let y = box.y0; y < box.y1 && !lit; y += 1) {
      const i = (y * image.width + x) * 4;
      lit = Math.min(image.data[i], image.data[i + 1], image.data[i + 2]) > ink;
    }
    columns.push(lit);
  }
  return columns;
}

/** Whether ink in these columns (from `x0`, `unit` pixels a HUD unit) looks like part of a scrolling name. */
function scrolls(columns: boolean[], x0: number, start: number, clip: number, unit: number, limits: typeof SCROLL.row): boolean {
  const first = columns.indexOf(true);
  const last = columns.lastIndexOf(true);
  if (first < 0) return false;
  if (x0 + first > start + limits.late * unit || x0 + last >= clip - limits.edge * unit) return true;
  let gap = 0;
  for (let i = first; i <= last; i += 1) {
    gap = columns[i] ? 0 : gap + 1;
    if (gap >= limits.gap * unit) return true;
  }
  return false;
}

/** The page's places, rows and icons, from the header's bar; null when there is no bar. */
export function discoveriesLayout(image: RgbaImage): DiscoveriesLayout | null {
  const bar = findHeaderBar(image);
  if (!bar) return null;
  const u = uiScale(image);
  const L = DISCOVERIES_LAYOUT;
  const { width, data } = image;
  const X = (t: number) => bar.x + t * u;
  const Y = (k: number, t: number) => Math.round(bar.y0 + (L.list.top + k * L.list.pitch + t) * u);
  const median = (x0: number, x1: number, y0: number, y1: number) => {
    const values: number[] = [];
    for (let y = Math.max(0, y0); y < Math.min(image.height, y1); y += 1) {
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(width, Math.round(x1)); x += 2) {
        const i = (y * width + x) * 4;
        values.push(Math.min(data[i], data[i + 1], data[i + 2]));
      }
    }
    values.sort((a, b) => a - b);
    return values.length ? values[values.length >> 1] : 0;
  };
  const counts = clampBox(
    { x0: Math.round(X(L.counts.x0)), x1: Math.round(X(L.counts.x1)), y0: Math.round(bar.y0 + L.counts.y0 * u), y1: Math.round(bar.y0 + L.counts.y1 * u) },
    image.width, image.height,
  );
  // Each row's brightness in its top part (above the text): in the middle, where a system row starts (before its
  // icon), and left of the list.
  const rows = Array.from({ length: L.list.rows }, (_, k) => ({
    k,
    middle: median(X(-400), X(-120), Y(k, 3), Y(k, 9)),
    start: median(X(L.systemX0 + 6), X(L.systemX0 + 16), Y(k, 3), Y(k, 9)),
    outside: median(X(L.systemX0 - 16), X(L.systemX0 - 6), Y(k, 3), Y(k, 9)),
  }));
  const highlighted = rows.reduce((a, b) => (b.middle > a.middle ? b : a));
  const others = Math.max(...rows.filter((r) => r !== highlighted).map((r) => r.middle));
  const isBody = (r: (typeof rows)[number]) => r.start < r.outside + ROW_LEAD && r.middle >= r.outside + ROW_LEAD;
  if (highlighted.middle - others < HIGHLIGHT_LEAD || highlighted.start < highlighted.outside + ROW_LEAD) {
    return { bar, counts, system: null, bodies: [] };
  }
  const textRow = (k: number, start: number, background: number): ListRow & { end: number } => {
    const box = clampBox({ x0: Math.round(X(start - 7)), x1: Math.round(X(L.clipX + 4)), y0: Y(k, 4), y1: Y(k, 47) }, image.width, image.height);
    const columns = inkColumns(image, box, Math.max(INK_LEVEL, background + INK_LEAD));
    return { box, scrolling: scrolls(columns, box.x0, X(start), X(L.clipX), u, SCROLL.row), end: box.x0 + columns.lastIndexOf(true) };
  };
  const { end, ...system } = textRow(highlighted.k, L.systemText, highlighted.middle);
  const title = clampBox(
    { x0: Math.round(X(L.title.x0)), x1: Math.round(X(L.title.x1 + 6)), y0: Math.round(bar.y0 + L.title.y0 * u), y1: Math.round(bar.y0 + L.title.y1 * u) },
    image.width, image.height,
  );
  const titleColumns = inkColumns(image, title, INK_LEVEL + 50);
  if (scrolls(titleColumns, title.x0, X(L.title.start), X(L.title.x1), u, SCROLL.title) && end >= X(L.clipX - LOOP_TAIL)) {
    system.scrolling = true;
  }
  const bodies: BodyRow[] = [];
  for (let k = highlighted.k + 1; k < rows.length && isBody(rows[k]); k += 1) {
    const { box, scrolling } = textRow(k, L.bodyText, rows[k].middle);
    bodies.push({ box, scrolling, kind: bodyKind(image, Math.round(X(L.icon.x0)), Math.round(X(L.icon.x1)), Y(k, 3), Y(k, 48), rows[k].middle) });
  }
  return { bar, counts, system, bodies };
}

/**
 * A planet's icon is a disc in a solid ring; a moon's ring is dotted. In the icon's box, a planet's bright marks are
 * its ring (spanning most of the box) and the disc's few parts; a moon's are its disc and the ring's many dots.
 */
const PLANET_PARTS = 4;
const PLANET_SPAN = 0.7;
const MOON_PARTS = 12;
function bodyKind(image: RgbaImage, x0: number, x1: number, y0: number, y1: number, background: number): BodyKind | null {
  const box = clampBox({ x0, x1, y0, y1 }, image.width, image.height);
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  if (w < 4 || h < 4) return null;
  const mask = { width: w, height: h, data: new Uint8Array(w * h) };
  const level = Math.max(INK_LEVEL - 50, background + INK_LEAD - 20);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = ((box.y0 + y) * image.width + box.x0 + x) * 4;
      mask.data[y * w + x] = Math.min(image.data[i], image.data[i + 1], image.data[i + 2]) > level ? 1 : 0;
    }
  }
  const parts = components(mask);
  if (!parts.length) return null;
  const largest = parts.reduce((a, b) => (b.area > a.area ? b : a));
  const span = Math.max(largest.x1 - largest.x0, largest.y1 - largest.y0) / Math.min(w, h);
  if (parts.length <= PLANET_PARTS && span >= PLANET_SPAN) return 'planet';
  return parts.length >= MOON_PARTS ? 'moon' : null;
}

/** What the counts line may say: planets, and moons when there are any (singular for one). */
interface Counts { planetsPlural: boolean; moons: 'none' | 'one' | 'many' }
const DIGITS: PatternPart = { chars: '0123456789', min: 1, max: 2 };
const COUNT_PATTERNS: (readonly [PatternPart[], Counts])[] = [false, true].flatMap((planetsPlural) =>
  (['none', 'one', 'many'] as const).map((moons) => [
    [DIGITS, planetsPlural ? 'PLANETS' : 'PLANET', ...(moons === 'none' ? [] : ['/', DIGITS, moons === 'many' ? 'MOONS' : 'MOON'])],
    { planetsPlural, moons },
  ] as const),
);

export interface CountsReading {
  planets?: TextReading<number>;
  moons?: TextReading<number>;
}

/** The classes a bare stem is read as, the counts line's 1 included. */
const STEM_CLASSES = ['1', 'I', 'l', 'i'];
/**
 * The counts line's 1, as a share of the stem classes and a width in cap heights. On the corpus, every 1 is read at 0.90
 * or more and measures 0.24 to 0.29; every other digit is read at 0.01 or less and measures 0.57 or more.
 */
const STEM_MASS = 0.75;
const STEM_WIDTH = 0.4;

/** "4 PLANETS / 2 MOONS", "1 PLANET / 1 MOON", "3 PLANETS": each number with its status; none without moons is 0. */
export function readCounts(line: ClassifiedLine): CountsReading {
  const choice = choosePattern(line, COUNT_PATTERNS);
  // Nothing may follow the last word: "3 PLANETS" cut short of its moons is not "3 PLANETS".
  if (!choice || choice.match.spans[choice.match.spans.length - 1][1] < line.units.length) return {};
  const pattern = COUNT_PATTERNS.find(([, v]) => v === choice.value)![0];
  const literals = choice.match.parts.filter((_, k) => typeof pattern[k] === 'string').flatMap((p) => p.probabilities);
  const mean = literals.reduce((s, p) => s + Math.log(Math.max(1e-6, p)), 0) / Math.max(1, literals.length);
  const words = textStatus({ weakest: Math.min(...literals), mean, margin: Math.min(choice.margins.planetsPlural, choice.margins.moons) }, GALAXY_THRESHOLDS);
  if (!words) return {};
  const number = (at: number, plural: boolean): TextReading<number> | null => {
    const digits = choice.match.parts[at];
    // A singular word says the number: "1 MOON". This 1 is a bare stem, the shape of I and l, which the network is
    // not trained on (`leaveOut` in the training tool), so it is checked as a stem: one whole character, narrow, and
    // read mostly as one of the stem classes. Any other digit before a word whose S was lost is not a 1.
    if (!plural) {
      const [from, to] = choice.match.spans[at];
      const unit = line.units[from];
      const stem = STEM_CLASSES.reduce((s, c) => s + (line.index.has(c) ? unit.whole[line.index.get(c)!] : 0), 0);
      const narrow = line.glyphs[from].features[GLYPH_SIZE * GLYPH_SIZE] <= STEM_WIDTH;
      return to - from === 1 && digits.text.length === 1 && narrow && stem >= STEM_MASS ? { value: 1, status: words } : null;
    }
    const status = textStatus({ weakest: Math.min(...digits.probabilities) }, DISTANCE_THRESHOLDS);
    const value = Number(digits.text);
    // A plural word never follows 1: "2 PLANETS".
    if (!status || /^0./.test(digits.text) || value === 1) return null;
    return { value, status: status === 'confirmed' && words === 'confirmed' ? 'confirmed' : 'read' };
  };
  const out: CountsReading = {};
  const planets = number(0, choice.value.planetsPlural);
  if (planets) out.planets = planets;
  if (choice.value.moons === 'none') out.moons = { value: 0, status: words };
  else {
    const moons = number(3, choice.value.moons === 'many');
    if (moons) out.moons = moons;
  }
  return out;
}

/** The page's lines, classified (null where a line has no characters or was not found). */
export interface DiscoveriesLines {
  counts: ClassifiedLine | null;
  /** The system's row, or null when it is clipped or missing. */
  system: ClassifiedLine | null;
  /** Its planets' and moons' rows with their kinds, or null when the list does not show them all or one is clipped. */
  bodies: { kind: BodyKind | null; line: ClassifiedLine | null }[] | null;
}

export interface DiscoveriesReading extends CountsReading {
  name?: NameReading;
  planetNames?: TextReading<string[]>;
  moonNames?: TextReading<string[]>;
}

/**
 * The discoveries fields. The names of the planets and moons are read only when the list shows as many of each as
 * the counts line says, each name read: a partial list is not a list of the system's planets.
 */
export function readDiscoveries(lines: DiscoveriesLines): DiscoveriesReading {
  const out: DiscoveriesReading = lines.counts ? readCounts(lines.counts) : {};
  const name = lines.system && readName(lines.system);
  if (name) out.name = name;
  const { planets, moons } = out;
  if (!planets || !moons || !lines.bodies || lines.bodies.length !== planets.value + moons.value) return out;
  const names: Record<BodyKind, string[]> = { planet: [], moon: [] };
  let confirmed = planets.status === 'confirmed' && moons.status === 'confirmed';
  for (const body of lines.bodies) {
    const reading = body.kind && body.line && readName(body.line);
    if (!body.kind || !reading) return out;
    names[body.kind].push(reading.value);
    confirmed &&= reading.status === 'confirmed';
  }
  if (names.planet.length !== planets.value || names.moon.length !== moons.value) return out;
  const status = confirmed ? 'confirmed' : 'read';
  out.planetNames = { value: names.planet, status };
  out.moonNames = { value: names.moon, status };
  return out;
}
