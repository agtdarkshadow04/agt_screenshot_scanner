// Free text (docs/PLAN.md §6): system, planet and moon names are read character by character, with no list to match.
// Each segmented character is read as its likeliest name character, or as two when it is two touching ones; a gap
// wider than a letter gap is a space. In the game's font a capital I and a lowercase l are the same stroke, so the
// two count as one shape, whose probability is theirs together, and the name rule picks the letter: a capital at the
// start of a word and in a word of capitals only ("XVIII"), a lowercase l inside a word with lowercase letters. The
// letters whose capital is their lowercase letter made larger (C, O, S, V, W, X, Z) are lowercase after a lowercase
// letter, as the game writes names. A gap after a narrow 1 can be as wide as a space, so digits are never split, and
// the game puts no space beside the slash of "Ibata 17/G8".
import type { ClassifiedLine } from './decode';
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
  // The likeliest name character of a mark (the I-or-l shape as one) and its share among the name characters and the
  // two-characters class: a mark that may be two touching characters stays in doubt, so its halves can win.
  const best = (p: Float32Array): [string, number] => {
    let sum = pair === undefined ? 0 : p[pair];
    for (const c of ids) sum += p[c];
    let char = '';
    let top = -1;
    for (const c of ids) {
      if (c === lower && capital !== undefined) continue;
      const q = c === capital && lower !== undefined ? p[c] + p[lower] : p[c];
      if (q > top) {
        top = q;
        char = c === capital && lower !== undefined ? STROKE : charset[c];
      }
    }
    return [char, sum >= SHARE_MASS ? top / sum : top];
  };
  const log = (p: number) => Math.log(Math.max(FLOOR, p));
  let text = '';
  const probabilities: number[] = [];
  let unsure = false;
  // `gap`: the gap before the mark, in cap heights. A space only where one may be: never between digits or beside a slash.
  const append = (chars: string, gap: number) => {
    const before = text.slice(-1);
    if (!before || (/[0-9]/.test(before) && /[0-9]/.test(chars[0])) || before === '/' || chars[0] === '/') {
      text += chars;
      return;
    }
    if (gap >= UNSURE_GAP[0] && gap < UNSURE_GAP[1]) unsure = true;
    text += (gap >= SPACE_GAP ? ' ' : '') + chars;
  };
  line.units.forEach((unit, i) => {
    const gap = i > 0 ? line.glyphs[i].gapBefore : 0;
    const [one, p] = best(unit.whole);
    if (unit.halves) {
      const [a, pa] = best(unit.halves[0]);
      const [b, pb] = best(unit.halves[1]);
      if (SPLIT_COST + log(pa) + log(pb) > log(p)) {
        append(a + b, gap);
        probabilities.push(pa, pb);
        return;
      }
    }
    append(one, gap);
    probabilities.push(p);
  });
  if (unsure) return null;
  const status = textStatus({ weakest: Math.min(...probabilities) }, thresholds);
  return status && { value: nameRule(text), status, probabilities };
}

/** Capitals that are their lowercase letter made larger. */
const SAME_SHAPE = 'COSVWXZ';

/**
 * The letter of each I-or-l shape (`STROKE`) in a name: a capital I at the start of a word or in a word without
 * lowercase letters, a lowercase l otherwise. A letter of `SAME_SHAPE` is a capital at the start of a word (so "v"
 * and a stroke make "VI", not "vl") and lowercase after a lowercase letter. A word is a run of letters.
 */
export function nameRule(text: string): string {
  return text.replace(/[A-Za-z\u0001]+/g, (found) => {
    const word = SAME_SHAPE.includes(found[0].toUpperCase()) ? found[0].toUpperCase() + found.slice(1) : found;
    const out: string[] = [];
    [...word].forEach((c, i) => {
      if (c === STROKE) out.push(i === 0 || !/[a-z]/.test(word) ? 'I' : 'l');
      else if (SAME_SHAPE.includes(c) && /[a-z]/.test(out[i - 1] ?? '')) out.push(c.toLowerCase());
      else out.push(c);
    });
    return out.join('');
  });
}
