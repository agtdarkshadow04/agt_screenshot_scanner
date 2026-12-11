// Free text (docs/PLAN.md §6): system, planet and moon names are read character by character, with no list to match.
// Each segmented character is read as its likeliest name character, or as two when it is two touching ones; a gap
// wider than a letter gap is a space. In the game's font a capital I and a lowercase l are the same stroke, so the
// two count as one shape, whose probability is theirs together, and the name rule picks the letter: a capital at the
// start of a word and in a word of capitals only ("XVIII"), a lowercase l inside a word with lowercase letters. The
// letters whose capital is their lowercase letter made larger (C, O, S, V, W, X, Z) also count as one shape each, and
// their height picks the case: a capital stands about a third taller than the line's x-height, which every other
// letter, digit or slash of the line tells. A gap after a narrow 1 can be as wide as a space, so digits are never
// split, and the game puts no space beside the slash of "Ibata 17/G8".
import type { ClassifiedLine } from './decode';
import { GLYPH_SIZE } from './segment';
import { PAIR } from './model';
import { textStatus, type TextReading, type TextThresholds } from './galaxy';

/** The characters a name may have. */
export const NAME_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-/'.";

/** A gap this many cap heights wide, or wider, is a space between words. */
export const SPACE_GAP = 0.3;
/**
 * A gap at least this wide and narrower than this, in cap heights, could be a space or a letter gap beside a narrow
 * letter ("Erjoit II", "Hapet Minor"): the name is not read.
 */
export const UNSURE_GAP: readonly [number, number] = [0.27, 0.36];

/**
 * Every character must be this likely: free text has no list to back a weak one (as numbers, `DISTANCE_THRESHOLDS`).
 * Held out, an i read as an l or a numeral's case read wrong stays below 0.9.
 */
export const NAME_THRESHOLDS: TextThresholds = {
  read: { weakest: 0.92, mean: 0, margin: 0 },
  confirmed: { weakest: 0.95, mean: 0, margin: 0 },
};

export interface NameReading extends TextReading<string> {
  /** Each character's probability, in the order of the name's characters without its spaces. */
  probabilities: number[];
}

/** The log-probability added for reading one segmented character as two (as `matchText()`). */
const SPLIT_COST = Math.log(0.5);
const FLOOR = 1e-6;
/** Below this total probability of the name characters, a mark keeps its own, low probability (as `readChars()`). */
const SHARE_MASS = 0.5;
/** Capitals that are their lowercase letter made larger: their height picks the case. */
const SAME_SHAPE = 'COSVWXZ';
/** Stands for the I-or-l shape until the name rule picks the letter. */
const STROKE = '\u0001';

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
  const pair = line.index.get(PAIR);
  // Each same-shape capital's lowercase letter, both known to the model.
  const cases = new Map<number, number>();
  for (const c of SAME_SHAPE) {
    const upper = line.index.get(c);
    const small = line.index.get(c.toLowerCase());
    if (upper !== undefined && small !== undefined) cases.set(upper, small);
  }
  const smalls = new Set(cases.values());
  // The likeliest name character of a mark (the I-or-l shape and each same-shape pair as one) and its share among the
  // name characters and the two-characters class: a mark that may be two touching characters stays in doubt, so its
  // halves can win. For a same-shape pair, the case the network prefers and that case's own share, for a line whose
  // height says nothing.
  const best = (p: Float32Array): Choice => {
    let sum = pair === undefined ? 0 : p[pair];
    for (const c of ids) sum += p[c];
    const share = (q: number) => (sum >= SHARE_MASS ? q / sum : q);
    let choice: Choice = { char: '', p: -1, own: -1, same: false };
    let top = -1;
    for (const c of ids) {
      if ((c === lower && capital !== undefined) || smalls.has(c)) continue;
      const small = cases.get(c);
      const stroke = c === capital && lower !== undefined;
      const q = stroke ? p[c] + p[lower] : small !== undefined ? p[c] + p[small] : p[c];
      if (q > top) {
        top = q;
        if (stroke) choice = { char: STROKE, p: share(q), own: share(q), same: false };
        else if (small === undefined) choice = { char: charset[c], p: share(q), own: share(q), same: false };
        else {
          const keep = p[small] > p[c] ? small : c;
          choice = { char: charset[keep], p: share(q), own: share(p[keep]), same: true };
        }
      }
    }
    return choice;
  };
  const log = (p: number) => Math.log(Math.max(FLOOR, p));
  // Each character read, with its height above the baseline (in cap heights) and the gap before it.
  const read: { choice: Choice; rise: number; gap: number }[] = [];
  const rise = (features: Float32Array) => features[GLYPH_SIZE * GLYPH_SIZE + 1] - features[GLYPH_SIZE * GLYPH_SIZE + 3];
  line.units.forEach((unit, i) => {
    const glyph = line.glyphs[i];
    const gap = i > 0 ? glyph.gapBefore : 0;
    const one = best(unit.whole);
    if (unit.halves && glyph.halves) {
      const a = best(unit.halves[0]);
      const b = best(unit.halves[1]);
      if (SPLIT_COST + log(a.p) + log(b.p) > log(one.p)) {
        read.push({ choice: a, rise: rise(glyph.halves[0]), gap }, { choice: b, rise: rise(glyph.halves[1]), gap: 0 });
        return;
      }
    }
    read.push({ choice: one, rise: rise(glyph.features), gap });
  });
  const x = xHeight(read.map((r) => [r.choice.char, r.rise]));
  let text = '';
  const probabilities: number[] = [];
  let unsure = false;
  // A space only where one may be: never between digits or beside a slash.
  for (const { choice, rise: height, gap } of read) {
    let char = choice.char;
    let p = choice.p;
    if (choice.same && x === null) p = choice.own;
    else if (choice.same) char = height >= CASE_RISE * x! ? char.toUpperCase() : char.toLowerCase();
    const before = text.slice(-1);
    if (before && !(/[0-9]/.test(before) && /[0-9]/.test(char)) && before !== '/' && char !== '/') {
      if (gap >= UNSURE_GAP[0] && gap < UNSURE_GAP[1]) unsure = true;
      if (gap >= SPACE_GAP) text += ' ';
    }
    text += char;
    probabilities.push(p);
  }
  if (unsure) return null;
  const status = textStatus({ weakest: Math.min(...probabilities) }, thresholds);
  return status && { value: nameRule(text), status, probabilities };
}

interface Choice {
  /** The character, `STROKE` for the I-or-l shape; for a same-shape pair, the case the network prefers. */
  char: string;
  /** Its share; for a same-shape pair, both cases' share together. */
  p: number;
  /** For a same-shape pair, the share of `char`'s case alone. */
  own: number;
  same: boolean;
}

/**
 * How many times the line's x-height a same-shape letter rises above the baseline, at least, to be a capital. Held out
 * on the corpus's names, capitals rise at least 1.27 x-heights (99% of them) and lowercase letters at most 1.00.
 */
export const CASE_RISE = 1.15;

/**
 * Each character's height above the baseline in x-heights, for the characters that tell the line's x-height: x-height
 * letters (the tops of g, p, q and y too), and capitals, digits and the slash, which stand a third taller. Ascenders (b,
 * d, f, h, k, and the I-or-l stroke) rise a little more. Not i or j: segmentation joins a dot to its stem when it stays
 * on the line, so their height is the x-height or the cap height.
 */
const RISES: Record<string, number> = Object.fromEntries([
  ...[...'aegmnpqruy'].map((c) => [c, 1]),
  ...[...'ABDEFGHJKLMNPQRTUY0123456789/'].map((c) => [c, 1.33]),
  ...[...`bdfhk${STROKE}`].map((c) => [c, 1.38]),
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
