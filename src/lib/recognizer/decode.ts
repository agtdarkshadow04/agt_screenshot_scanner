// Reading a segmented line (docs/PLAN.md §5 step 5, §6): the network's character probabilities are matched against
// what the field may say. A closed list is a constrained decode: every allowed text is scored against the line, and
// the reading is the best one with a margin over the next different value, or nothing. A format (digits, a number of
// light-years) is read character by character from the characters it allows. Either way a character may be two
// touching ones (`Glyph.halves`), and every character's probability is kept, so a weak one leaves the field missing.
import { classify, type Recognizer } from './model';
import { GLYPH_SIZE, type Glyph, type Line } from './segment';

/** The probabilities of one segmented character, whole and, when offered, split in two. */
interface Unit {
  whole: Float32Array;
  halves?: [Float32Array, Float32Array];
}

/**
 * A line's characters classified. Never change one in place once it has been read: `matchPattern()` keeps what it
 * works out about a line for the next pattern. Build a new line instead.
 */
export interface ClassifiedLine {
  units: Unit[];
  glyphs: Glyph[];
  index: Map<string, number>;
}

/** The log-probability added for reading one segmented character as two. */
const SPLIT_COST = Math.log(0.5);
const FLOOR = 1e-6;

export function classifyLine(recognizer: Recognizer, line: Line): ClassifiedLine {
  const index = new Map([...recognizer.charset].map((c, i) => [c, i]));
  const units = line.glyphs.map((g): Unit => ({
    whole: classify(recognizer, g.features),
    halves: g.halves && [classify(recognizer, g.halves[0]), classify(recognizer, g.halves[1])],
  }));
  return { units, glyphs: line.glyphs, index };
}

export interface Match {
  /** Sum of the log-probabilities of the text's characters on the best alignment. */
  score: number;
  /** The smallest probability of one of its characters. */
  weakest: number;
  /** The score per character of the text: the geometric mean of their probabilities, in log space. */
  mean: number;
}

/** The log-probability added for each mark left out at either end of a line (a star, a neighbouring label). */
const SKIP_COST = Math.log(0.02);
/** At most this many marks are left out at each end. */
const MAX_SKIP = 2;
/** A mark left out is shorter than this share of the cap height, or this far (in cap heights) from the text. */
const SKIP_HEIGHT = 0.5;
const SKIP_GAP = 0.4;

/** How many marks may be left out at the start and at the end of a line: specks, or marks set apart from the text. */
const small = (g: Glyph) => g.features[GLYPH_SIZE * GLYPH_SIZE + 1] < SKIP_HEIGHT;
/** A speck: small in both directions. Inside a line, one is left out at the same cost (a star between words). */
const speck = (g: Glyph) => small(g) && g.features[GLYPH_SIZE * GLYPH_SIZE] < SKIP_HEIGHT;

export function skippable(glyphs: Glyph[]): [number, number] {
  let start = 0;
  for (let k = 1; k <= Math.min(MAX_SKIP, glyphs.length - 1); k += 1) {
    if (glyphs.slice(0, k).every(small) || glyphs[k].gapBefore >= SKIP_GAP) start = k;
  }
  let end = 0;
  for (let k = 1; k <= Math.min(MAX_SKIP, glyphs.length - 1); k += 1) {
    const cut = glyphs.length - k;
    if (glyphs.slice(cut).every(small) || glyphs[cut].gapBefore >= SKIP_GAP) end = k;
  }
  return [start, end];
}

/**
 * How well `text` (spaces ignored) fits the line: the best alignment that reads each segmented character as one of
 * its characters or, split, as two, leaving out at most `MAX_SKIP` marks at each end and any speck inside. Null when no alignment uses
 * every character of the text, or the text has a character the model does not know.
 */
export function matchText(line: ClassifiedLine, text: string): Match | null {
  const chars = [...text.replace(/ /g, '')].map((c) => line.index.get(c));
  if (chars.some((c) => c === undefined)) return null;
  const ids = chars as number[];
  const m = line.units.length;
  const n = ids.length;
  const [skipStart, skipEnd] = skippable(line.glyphs);
  if (n < m - skipStart - skipEnd - line.glyphs.filter(speck).length || n > 2 * m) return null;
  // best[i][j]: the best (score, weakest) reading the first i units as the first j characters.
  const score = new Float64Array((m + 1) * (n + 1)).fill(-Infinity);
  const weakest = new Float64Array((m + 1) * (n + 1));
  const at = (i: number, j: number) => i * (n + 1) + j;
  for (let i = 0; i <= skipStart; i += 1) {
    score[at(i, 0)] = i * SKIP_COST;
    weakest[at(i, 0)] = 1;
  }
  const offer = (i: number, j: number, s: number, w: number) => {
    if (s > score[at(i, j)]) {
      score[at(i, j)] = s;
      weakest[at(i, j)] = w;
    }
  };
  for (let i = 0; i < m; i += 1) {
    const unit = line.units[i];
    const isSpeck = speck(line.glyphs[i]);
    for (let j = 0; j <= n; j += 1) {
      const s = score[at(i, j)];
      if (s === -Infinity) continue;
      if (isSpeck && j > 0) offer(i + 1, j, s + SKIP_COST, weakest[at(i, j)]);
      if (j === n) continue;
      const p = unit.whole[ids[j]];
      offer(i + 1, j + 1, s + Math.log(Math.max(FLOOR, p)), Math.min(weakest[at(i, j)], p));
      if (unit.halves && j + 1 < n) {
        const a = unit.halves[0][ids[j]];
        const b = unit.halves[1][ids[j + 1]];
        offer(i + 1, j + 2, s + SPLIT_COST + Math.log(Math.max(FLOOR, a)) + Math.log(Math.max(FLOOR, b)), Math.min(weakest[at(i, j)], a, b));
      }
    }
  }
  let best: Match | null = null;
  for (let i = m - skipEnd; i <= m; i += 1) {
    const s = score[at(i, n)] + (m - i) * SKIP_COST;
    if (s > -Infinity && (!best || s > best.score)) best = { score: s, weakest: weakest[at(i, n)], mean: s / n };
  }
  return best;
}

export interface Choice<T> {
  value: T;
  match: Match;
  /** The score's lead over the best text of another value (Infinity when no other value fits). */
  margin: number;
}

/**
 * The constrained decode of a closed list: each entry is a text the line may show and the value it means (one value
 * may have several texts). Null when no text fits.
 */
export function chooseText<T>(line: ClassifiedLine, entries: readonly (readonly [string, T])[]): Choice<T> | null {
  const best = new Map<T, Match>();
  for (const [text, value] of entries) {
    const match = matchText(line, text);
    const known = best.get(value);
    if (match && (!known || match.score > known.score)) best.set(value, match);
  }
  const ranked = [...best.entries()].sort((a, b) => b[1].score - a[1].score);
  if (!ranked.length) return null;
  const [value, match] = ranked[0];
  return { value, match, margin: ranked.length > 1 ? match.score - ranked[1][1].score : Infinity };
}

/**
 * The line read character by character from the characters `allowed`: each segmented character as its likeliest
 * allowed character or, when that scores better, as two, leaving out `skip` marks at the start and the end. The
 * text has no spaces.
 */
export interface CharsReading {
  text: string;
  /** Each character's probability, in the order of `text`. */
  probabilities: number[];
}

/**
 * Below this total probability of the allowed characters, a mark is mostly something else (a `-` or a star where a
 * digit should be) and keeps its own, low probability.
 */
const SHARE_MASS = 0.5;

/**
 * A character's probability where only the characters `ids` may be: when the mark is mostly one of them, its share
 * among them, so a look-alike outside them (`l` for `1`, `O` for `0`) takes nothing from it; otherwise its own.
 */
function shareOf(p: Float32Array, i: number, ids: readonly number[]): number {
  if (ids.length === 1) return p[i];
  let sum = 0;
  for (const c of ids) sum += p[c];
  return sum >= SHARE_MASS ? p[i] / sum : p[i];
}

export function readChars(line: ClassifiedLine, allowed: string, skip: [number, number] = [0, 0]): CharsReading | null {
  const ids = [...allowed].map((c) => line.index.get(c)).filter((i): i is number => i !== undefined);
  if (!ids.length || skip[0] + skip[1] >= line.units.length) return null;
  const charset = [...line.index.keys()];
  const top = (p: Float32Array) => ids.reduce((best, i) => (p[i] > p[best] ? i : best), ids[0]);
  const share = (p: Float32Array, i: number) => shareOf(p, i, ids);
  let text = '';
  const probabilities: number[] = [];
  for (const unit of line.units.slice(skip[0], line.units.length - skip[1])) {
    const one = top(unit.whole);
    const whole = share(unit.whole, one);
    if (unit.halves) {
      const a = top(unit.halves[0]);
      const b = top(unit.halves[1]);
      const pa = share(unit.halves[0], a);
      const pb = share(unit.halves[1], b);
      if (SPLIT_COST + Math.log(Math.max(FLOOR, pa)) + Math.log(Math.max(FLOOR, pb)) > Math.log(Math.max(FLOOR, whole))) {
        text += charset[a] + charset[b];
        probabilities.push(pa, pb);
        continue;
      }
    }
    text += charset[one];
    probabilities.push(whole);
  }
  return { text, probabilities };
}

/**
 * The line read with `readChars()` as text matching `format`, leaving out as few end marks as it takes
 * (`skippable()`), or null when no reading matches.
 */
export function readFormat(line: ClassifiedLine, allowed: string, format: RegExp): CharsReading | null {
  const [start, end] = skippable(line.glyphs);
  const tries: [number, number][] = [];
  for (let s = 0; s <= start; s += 1) for (let e = 0; e <= end; e += 1) tries.push([s, e]);
  tries.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
  for (const skip of tries) {
    const read = readChars(line, allowed, skip);
    if (read && format.test(read.text)) return read;
  }
  return null;
}

/**
 * One part of a pattern: a literal text (spaces ignored) or a slot of `min` (at least 1) to `max` characters from
 * `chars`.
 */
export type PatternPart = string | { chars: string; min: number; max: number };

export interface PatternMatch extends Match {
  /** Each part as read, in the pattern's order: a literal part as given (without spaces), a slot as its best fit. */
  parts: CharsReading[];
  /** The segmented characters each part was read from: the first one's index and the one after the last. */
  spans: [number, number][];
}

/**
 * One unit's best character among a set of allowed ones, and its share among them (`shareOf()`), for every unit of a
 * line: whole, and each half where the unit has halves.
 */
interface Choices {
  whole: Int32Array;
  wholeShare: Float64Array;
  first: Int32Array;
  firstShare: Float64Array;
  second: Int32Array;
  secondShare: Float64Array;
}

/** What `matchPattern()` works out once per line and reuses for every pattern read from it. */
interface LineCache {
  skip: [number, number];
  specks: Uint8Array;
  charset: string[];
  choices: Map<string, Choices>;
}

const lineCaches = new WeakMap<ClassifiedLine, LineCache>();

function lineCache(line: ClassifiedLine): LineCache {
  let cache = lineCaches.get(line);
  if (!cache) {
    cache = {
      skip: skippable(line.glyphs),
      specks: Uint8Array.from(line.glyphs, (g) => (speck(g) ? 1 : 0)),
      charset: [...line.index.keys()],
      choices: new Map(),
    };
    lineCaches.set(line, cache);
  }
  return cache;
}

function bestOf(p: Float32Array, ids: readonly number[]): number {
  let b = ids[0];
  for (let k = 1; k < ids.length; k += 1) if (p[ids[k]] > p[b]) b = ids[k];
  return b;
}

function choicesOf(line: ClassifiedLine, cache: LineCache, ids: readonly number[]): Choices {
  const key = ids.join(',');
  let choices = cache.choices.get(key);
  if (!choices) {
    const m = line.units.length;
    choices = {
      whole: new Int32Array(m),
      wholeShare: new Float64Array(m),
      first: new Int32Array(m),
      firstShare: new Float64Array(m),
      second: new Int32Array(m),
      secondShare: new Float64Array(m),
    };
    for (let i = 0; i < m; i += 1) {
      const unit = line.units[i];
      const c = bestOf(unit.whole, ids);
      choices.whole[i] = c;
      choices.wholeShare[i] = shareOf(unit.whole, c, ids);
      if (!unit.halves) continue;
      const a = bestOf(unit.halves[0], ids);
      const b = bestOf(unit.halves[1], ids);
      choices.first[i] = a;
      choices.firstShare[i] = shareOf(unit.halves[0], a, ids);
      choices.second[i] = b;
      choices.secondShare[i] = shareOf(unit.halves[1], b, ids);
    }
    cache.choices.set(key, choices);
  }
  return choices;
}

/**
 * The decode's state tables, kept between calls and grown as needed: a galaxy map's class and trade lines are matched
 * against thousands of patterns each, and allocating these for every one was most of the time (#11).
 */
let capacity = 0;
let score = new Float64Array(0);
let weakest = new Float64Array(0);
let count = new Int32Array(0);
let from = new Int32Array(0);
// The characters read into each state: how many (0 to 2), and each one's class, position and probability.
let readCount = new Uint8Array(0);
let readClass = new Int32Array(0);
let readPosition = new Int32Array(0);
let readProbability = new Float64Array(0);

function reserve(size: number): void {
  if (size <= capacity) return;
  capacity = Math.max(size, capacity * 2);
  score = new Float64Array(capacity);
  weakest = new Float64Array(capacity);
  count = new Int32Array(capacity);
  from = new Int32Array(capacity);
  readCount = new Uint8Array(capacity);
  readClass = new Int32Array(2 * capacity);
  readPosition = new Int32Array(2 * capacity);
  readProbability = new Float64Array(2 * capacity);
}

const log = (p: number) => Math.log(Math.max(FLOOR, p));

/**
 * How well the line fits a pattern: `matchText()` for a sequence of literal texts and character slots (a number
 * between fixed words), with the same splits, end skips and specks, and each slot's characters chosen on the best
 * alignment, its probability taken among the slot's characters. With `specks` false, no speck inside the line is left
 * out (where a speck can be a character, such as a minus sign). Null when no alignment reads the whole pattern, or a
 * literal has a character the model does not know. What is worked out about the line is kept for the next pattern, so
 * the line must not be changed after it has been matched.
 */
export function matchPattern(line: ClassifiedLine, pattern: readonly PatternPart[], { specks = true } = {}): PatternMatch | null {
  const cache = lineCache(line);
  // The pattern as positions: each takes one character from its allowed ones, then moves to one of its successors.
  const choices: Choices[] = [];
  const partOf: number[] = [];
  const next: number[][] = [];
  for (const [k, part] of pattern.entries()) {
    const base = choices.length;
    if (typeof part === 'string') {
      const ids = [...part.replace(/ /g, '')].map((c) => line.index.get(c));
      if (!ids.length || ids.some((c) => c === undefined)) return null;
      for (const [t, id] of ids.entries()) {
        choices.push(choicesOf(line, cache, [id as number]));
        partOf.push(k);
        next.push([base + t + 1]);
      }
    } else {
      const ids = [...part.chars].map((c) => line.index.get(c)).filter((c): c is number => c !== undefined);
      if (!ids.length || part.min < 1 || part.max < part.min) return null;
      const slot = choicesOf(line, cache, ids);
      for (let t = 0; t < part.max; t += 1) {
        choices.push(slot);
        partOf.push(k);
        next.push(t + 1 >= part.min && t + 1 < part.max ? [base + t + 1, base + part.max] : [base + t + 1]);
      }
    }
  }
  const end = choices.length;
  const m = line.units.length;
  const width = end + 1;
  const size = (m + 1) * width;
  const [skipStart, skipEnd] = cache.skip;
  reserve(size);
  score.fill(-Infinity, 0, size);
  weakest.fill(0, 0, size);
  count.fill(0, 0, size);
  from.fill(-1, 0, size);
  readCount.fill(0, 0, size);
  for (let i = 0; i <= skipStart; i += 1) {
    score[i * width] = i * SKIP_COST;
    weakest[i * width] = 1;
    if (i) from[i * width] = 0;
  }
  // Offers state `state` (of the next unit) from `prev` (of this unit, `prevState`) with up to two characters; the
  // first offer of the best score is kept.
  const offer = (state: number, prev: number, prevState: number, s: number, n: number, c1: number, q1: number, p1: number, c2: number, q2: number, p2: number) => {
    if (s <= score[state]) return;
    score[state] = s;
    let w = weakest[prevState];
    if (n > 0 && p1 < w) w = p1;
    if (n > 1 && p2 < w) w = p2;
    weakest[state] = w;
    count[state] = count[prevState] + n;
    from[state] = prev;
    readCount[state] = n;
    readClass[2 * state] = c1;
    readPosition[2 * state] = q1;
    readProbability[2 * state] = p1;
    readClass[2 * state + 1] = c2;
    readPosition[2 * state + 1] = q2;
    readProbability[2 * state + 1] = p2;
  };
  for (let i = 0; i < m; i += 1) {
    const halves = line.units[i].halves !== undefined;
    const isSpeck = specks && cache.specks[i] === 1;
    const row = i * width;
    const nextRow = row + width;
    for (let q = 0; q <= end; q += 1) {
      const s = score[row + q];
      if (s === -Infinity) continue;
      if (isSpeck && q > 0) offer(nextRow + q, q, row + q, s + SKIP_COST, 0, 0, 0, 0, 0, 0, 0);
      if (q === end) continue;
      const here = choices[q];
      const c = here.whole[i];
      const pc = here.wholeShare[i];
      const whole = s + log(pc);
      const successors = next[q];
      for (const r of successors) offer(nextRow + r, q, row + q, whole, 1, c, q, pc, 0, 0, 0);
      if (!halves) continue;
      const a = here.first[i];
      const pa = here.firstShare[i];
      for (const r of successors) {
        if (r === end) continue;
        const b = choices[r].second[i];
        const pb = choices[r].secondShare[i];
        const split = s + SPLIT_COST + log(pa) + log(pb);
        for (const t of next[r]) offer(nextRow + t, q, row + q, split, 2, a, q, pa, b, r, pb);
      }
    }
  }
  let last = -1;
  let total = -Infinity;
  for (let i = m - skipEnd; i <= m; i += 1) {
    const s = score[i * width + end] + (m - i) * SKIP_COST;
    if (s > total) {
      total = s;
      last = i;
    }
  }
  if (last < 0 || total === -Infinity) return null;
  const charset = cache.charset;
  const parts = pattern.map((): CharsReading => ({ text: '', probabilities: [] }));
  const spans = pattern.map((): [number, number] => [-1, -1]);
  const path: [number, number, number, number][] = [];
  for (let i = last, q = end; i > 0 && from[i * width + q] >= 0; i -= 1) {
    const state = i * width + q;
    for (let k = readCount[state] - 1; k >= 0; k -= 1) {
      path.push([readClass[2 * state + k], readPosition[2 * state + k], readProbability[2 * state + k], i - 1]);
    }
    q = from[state];
  }
  path.reverse();
  for (const [c, q, p, unit] of path) {
    const k = partOf[q];
    parts[k].text += charset[c];
    parts[k].probabilities.push(p);
    if (spans[k][0] < 0) spans[k][0] = unit;
    spans[k][1] = unit + 1;
  }
  const n = count[last * width + end];
  return { score: total, weakest: weakest[last * width + end], mean: total / n, parts, spans };
}
