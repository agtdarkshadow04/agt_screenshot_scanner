// Free text (docs/PLAN.md §6): system, planet and moon names are read character by character, with no list to match.
// Each segmented character is read as its likeliest name character, or as two when it is two touching ones; a gap
// wider than a letter gap is a space, once each side's own spacing is taken out (`SIDES`). Some letters differ in the
// game's font only by their height, so each such group counts as one shape, whose probability is theirs together, and
// its height against the line's x-height (which the line's other letters, digits and slash tell) picks the letter:
// - C, O, S, V, W, X and Z are their lowercase letters made larger: a capital stands about a third taller;
// - a capital I, a lowercase l and an i whose dot is lost are one stroke: a short one is an i, and of a tall one the
//   name rule picks the letter: a capital at the start of a word and in a word of capitals only ("XVIII"), a
//   lowercase l inside a word with lowercase letters.
// A gap after a narrow 1 can be as wide as a space, so digits are never split, and the game puts no space beside the
// slash of "Ibata 17/G8".
import type { ClassifiedLine } from './decode';
import { GLYPH_SIZE } from './segment';
import { PAIR } from './model';
import { textStatus, type TextReading, type TextThresholds } from './galaxy';

/** Stands for the I-or-l shape (a tall stroke) until the name rule picks the letter. */
const STROKE_CHAR = '\u0001';

/** The characters a name may have. */
export const NAME_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-/'.";

/**
 * A gap at least this wide and narrower than this, in cap heights and with its sides' spacing taken out (`SIDES`),
 * could be a space or a letter gap: the name is not read. Held out on the corpus's planet and moon rows, letter gaps
 * measure at most 0.29 and spaces at least 0.37.
 */
export const UNSURE_GAP: readonly [number, number] = [0.3, 0.36];
/** A gap this many cap heights wide, or wider, once its sides' spacing is taken out, is a space between words. */
export const SPACE_GAP = UNSURE_GAP[1];

/**
 * How much wider (in cap heights) a gap measures beside a character's right side and its left side than a letter gap
 * between two round sides: an upright stem (H, M, n, the I-or-l stroke, a 1) carries more space, an open or slanted
 * side (k, r, T, V, y, a t's or a j's left) less. Measured on the corpus's planet and moon rows; a gap's own sides are
 * taken out before it is told from a space.
 */
const SIDES = (() => {
  const right: Record<string, number> = {};
  const left: Record<string, number> = {};
  const set = (table: Record<string, number>, chars: string, value: number) => {
    for (const c of chars) table[c] = value;
  };
  set(right, `GHIJNdghijlmnsu${STROKE_CHAR}`, 0.05);
  set(right, '1M', 0.1);
  set(right, '4KLTYfkrvy', -0.05);
  set(left, `il${STROKE_CHAR}`, 0.05);
  set(left, '4Vfvwyz', -0.05);
  set(left, 't', -0.1);
  set(left, 'j', -0.15);
  return { right, left };
})();

/**
 * Every character must be this likely: free text has no list to back a weak one (as numbers, `DISTANCE_THRESHOLDS`).
 * Held out, the corpus's wrong readings all stay below 0.6, and 0.8 leaves a margin over them.
 */
export const NAME_THRESHOLDS: TextThresholds = {
  read: { weakest: 0.8, mean: 0, margin: 0 },
  confirmed: { weakest: 0.95, mean: 0, margin: 0 },
};

export interface NameReading extends TextReading<string> {
  /** Each character's probability, in the order of the name's characters without its spaces. */
  probabilities: number[];
}

/** The log-probability added for reading one segmented character as two (as `matchText()`). */
const SPLIT_COST = Math.log(0.5);

/**
 * The widest a narrow character is, in cap heights: the widest measured on the corpus's names, a quarter more. A mark
 * read as one of them but wider is two touching characters ("tt", "rt"): read as its halves, or not at all. A half is
 * never split again, so a half too wide for its own character leaves the name unread. No corpus name has an apostrophe
 * or a full stop: both get the stem's width, borrowed, not measured.
 */
const WIDEST: Record<string, number> = (() => {
  const widest: Record<string, number> = { t: 0.58, r: 0.53, f: 0.64, j: 0.37, '1': 0.53, '-': 0.42, '/': 0.53, i: 0.22 };
  widest[STROKE_CHAR] = widest["'"] = widest['.'] = widest.i;
  return Object.fromEntries(Object.entries(widest).map(([c, w]) => [c, 1.25 * w]));
})();
const FLOOR = 1e-6;
/** Below this total probability of the name characters, a mark keeps its own, low probability (as `readChars()`). */
const SHARE_MASS = 0.5;
/** Capitals that are their lowercase letter made larger: their height picks the case. */
const SAME_SHAPE = 'COSVWXZ';
/** Stands for the I-or-l shape until the name rule picks the letter. */
const STROKE = STROKE_CHAR;

/** The segmented characters `start` to `end` (not included) of a classified line, as a line of their own. */
export function sliceLine(line: ClassifiedLine, start: number, end: number): ClassifiedLine {
  return { units: line.units.slice(start, end), glyphs: line.glyphs.slice(start, end), index: line.index };
}

/** The name a line shows, or null when a character is too weak to read it. */
export function readName(line: ClassifiedLine, thresholds: TextThresholds = NAME_THRESHOLDS): NameReading | null {
  if (!line.units.length) return null;
  const charset = [...line.index.keys()];
  const ids = [...NAME_CHARS].map((c) => line.index.get(c)).filter((i): i is number => i !== undefined);
  const capital = line.index.get('I');
  const lower = line.index.get('l');
  const dotless = line.index.get('i');
  const pair = line.index.get(PAIR);
  // The groups of letters told apart by their height: each same-shape capital with its lowercase letter, and the stroke
  // (I and l) with the i. Keyed by the class that stands for the group; the others are skipped.
  const groups = new Map<number, { short: number; tall: number[] }>();
  for (const c of SAME_SHAPE) {
    const upper = line.index.get(c);
    const small = line.index.get(c.toLowerCase());
    if (upper !== undefined && small !== undefined) groups.set(upper, { short: small, tall: [upper] });
  }
  if (capital !== undefined && lower !== undefined) {
    // The stroke's I and l are summed only through the group: a model without the i would split them.
    if (dotless === undefined) throw new Error('A model that reads I and l must read i too.');
    groups.set(capital, { short: dotless, tall: [capital, lower] });
  }
  const skipped = new Set([...groups.values()].flatMap((g) => [g.short, ...g.tall.slice(1)]));
  // The likeliest name character of a mark (each group as one) and its share among the name characters and the
  // two-characters class: a mark that may be two touching characters stays in doubt, so its halves can win.
  const best = (p: Float32Array): Choice => {
    let sum = pair === undefined ? 0 : p[pair];
    for (const c of ids) sum += p[c];
    const share = (q: number) => (sum >= SHARE_MASS ? q / sum : q);
    const char = (c: number) => (c === capital || c === lower ? STROKE : charset[c]);
    let choice: Choice = { char: '', p: -1, own: -1 };
    let top = -1;
    for (const c of ids) {
      if (skipped.has(c)) continue;
      const group = groups.get(c);
      if (!group) {
        if (p[c] > top) {
          top = p[c];
          choice = { char: char(c), p: share(p[c]), own: share(p[c]) };
        }
        continue;
      }
      const tall = group.tall.reduce((t, k) => t + p[k], 0);
      const q = tall + p[group.short];
      if (q <= top) continue;
      top = q;
      const pick = p[group.short] > tall ? group.short : c;
      choice = {
        char: char(pick),
        p: share(q),
        own: share(pick === group.short ? p[group.short] : tall),
        // A tall stroke the network reads as an i may be an i whose dot is joined to it: only its own share as a stroke.
        heights: { short: charset[group.short], tall: char(c), stem: group.tall.length > 1, tallP: share(group.tall.length > 1 && pick === group.short ? tall : q) },
      };
    }
    return choice;
  };
  const log = (p: number) => Math.log(Math.max(FLOOR, p));
  // Each character read, with its height above the baseline (in cap heights), the gap before it, and whether it is a
  // stem with its dot (unknown for a half).
  const read: { choice: Choice; rise: number; gap: number; dotted?: boolean }[] = [];
  // A mark too wide for its character and without halves, or a half too wide for its own: the name is not read.
  let unread = false;
  const rise = (features: Float32Array) => features[GLYPH_SIZE * GLYPH_SIZE + 1] - features[GLYPH_SIZE * GLYPH_SIZE + 3];
  line.units.forEach((unit, i) => {
    const glyph = line.glyphs[i];
    const gap = i > 0 ? glyph.gapBefore : 0;
    const one = best(unit.whole);
    // Wider than the character it is read as: two characters, never one.
    const tooWide = (features: Float32Array, choice: Choice) => features[GLYPH_SIZE * GLYPH_SIZE] > (WIDEST[choice.char] ?? Infinity);
    if (unit.halves && glyph.halves) {
      const a = best(unit.halves[0]);
      const b = best(unit.halves[1]);
      if (tooWide(glyph.features, one) || SPLIT_COST + log(a.p) + log(b.p) > log(one.p)) {
        if (tooWide(glyph.halves[0], a) || tooWide(glyph.halves[1], b)) unread = true;
        read.push({ choice: a, rise: rise(glyph.halves[0]), gap }, { choice: b, rise: rise(glyph.halves[1]), gap: 0 });
        return;
      }
    }
    if (tooWide(glyph.features, one)) unread = true;
    read.push({ choice: one, rise: rise(glyph.features), gap, dotted: glyph.dotted });
  });
  // Only characters whose letter does not depend on their height tell the x-height.
  const x = xHeight(read.filter((r) => !r.choice.heights).map((r) => [r.choice.char, r.rise]));
  let text = '';
  const probabilities: number[] = [];
  let unsure = false;
  for (const { choice, rise: height, gap, dotted } of read) {
    let char = choice.char;
    let p = choice.p;
    if (choice.heights && x === null) p = choice.own;
    else if (choice.heights && height >= CASE_RISE * x!) {
      // A tall stroke with its dot is an i, without one an I or an l; for a half, the network's reading. A stroke broken
      // near its top looks dotted too, so a dotted stem is an i only when the network also reads it as one.
      char = choice.heights.stem && dotted && choice.char === choice.heights.short ? choice.heights.short : choice.heights.tall;
      p = choice.heights.stem && dotted !== undefined ? choice.p : choice.heights.tallP;
    } else if (choice.heights) char = choice.heights.short;
    // A space only where one may be: never between digits or beside a slash.
    const before = text.slice(-1);
    if (before && !(/[0-9]/.test(before) && /[0-9]/.test(char)) && before !== '/' && char !== '/') {
      const spacing = gap - (SIDES.right[before] ?? 0) - (SIDES.left[char] ?? 0);
      if (spacing >= UNSURE_GAP[0] && spacing < UNSURE_GAP[1]) unsure = true;
      if (spacing >= SPACE_GAP) text += ' ';
    }
    text += char;
    probabilities.push(p);
  }
  if (unsure || unread) return null;
  const status = textStatus({ weakest: Math.min(...probabilities) }, thresholds);
  return status && { value: nameRule(text), status, probabilities };
}

interface Choice {
  /** The character the network prefers, `STROKE` for the I-or-l shape. */
  char: string;
  /** Its share; for a group told apart by height, the whole group's share. */
  p: number;
  /** Its own share: what a group's character is worth where the line's height says nothing. */
  own: number;
  /**
   * For a group told apart by height: its short and its tall letter, whether it is the stroke and i (a tall i keeps its
   * dot), and the tall letter's share where the dot is unknown (a half).
   */
  heights?: { short: string; tall: string; stem: boolean; tallP: number };
}

/**
 * How many times the line's x-height a letter told apart by height rises above the baseline, at least, to be the tall
 * one: a capital, or the I-or-l stroke rather than an i. On the corpus's names, capitals rise at least 1.27 x-heights
 * (99% of them) and lowercase letters, i among them, at most 1.00.
 */
export const CASE_RISE = 1.15;

/**
 * Each character's height above the baseline in x-heights, for the characters that tell the line's x-height: x-height
 * letters (the tops of g, p, q and y too), and capitals, digits and the slash, which stand a third taller. Ascenders (b,
 * d, f, h and k) rise a little more. Not j: segmentation joins a dot to its stem when it stays on the line, so its
 * height is the x-height or the cap height; and not the letters told apart by height.
 */
const RISES: Record<string, number> = Object.fromEntries([
  ...[...'aegmnpqruy'].map((c) => [c, 1]),
  ...[...'ABDEFGHJKLMNPQRTUY0123456789/'].map((c) => [c, 1.33]),
  ...[...'bdfhk'].map((c) => [c, 1.38]),
]);

/** The line's x-height (in cap heights): the median of what its characters tell; null when none tells it. */
export function xHeight(chars: readonly (readonly [string, number])[]): number | null {
  const estimates = chars.filter(([c, h]) => RISES[c] !== undefined && h > 0).map(([c, h]) => h / RISES[c]).sort((a, b) => a - b);
  if (!estimates.length) return null;
  const mid = estimates.length >> 1;
  return estimates.length % 2 ? estimates[mid] : (estimates[mid - 1] + estimates[mid]) / 2;
}

/**
 * The letter of each I-or-l shape (`STROKE`) in a name: a capital I at the start of a word or in a word without
 * lowercase letters, a lowercase l otherwise. A word is a run of letters.
 */
export function nameRule(text: string): string {
  return text.replace(/[A-Za-z\u0001]+/g, (word) =>
    [...word].map((c, i) => (c !== STROKE ? c : i === 0 || !/[a-z]/.test(word) ? 'I' : 'l')).join(''),
  );
}
