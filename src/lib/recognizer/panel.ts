// The galaxy map's system panel (docs/PLAN.md §5 step 5): it floats beside the selected system, so it is found by its
// own landmark, the thin white rule under the region line. Its rows sit at fixed places below the rule, in HUD units:
// the class line, then Race, Economy, the trade line (economy, sell and buy percentages, wealth) and Conflict. An
// uncharted system shows only the trade line, right under the class line; an abandoned one has no Conflict row.
import { clampBox, uiScale, type Box, type GrayMode, type RgbaImage } from '../image/rgba';
import { CONFLICT_LEVELS, ECONOMIES, LIFEFORMS, PECULIARITIES, SPECTRAL_CLASSES, WEALTH_LEVELS } from '../vocabulary';
import { chooseText, matchPattern, type ClassifiedLine, type PatternMatch, type PatternPart } from './decode';
import { DISTANCE_THRESHOLDS, GALAXY_THRESHOLDS, textStatus, type TextReading } from './galaxy';

/** The rule under the panel's region line, in image pixels: its row and its ends. */
export interface PanelRule {
  y: number;
  x0: number;
  x1: number;
}

/** A pixel is on the rule when it is this bright on its darkest channel ... */
const RULE_LEVEL = 120;
/** ... and this much brighter than the pixels two units above and below. */
const RULE_CONTRAST = 40;
/** The rule is at least this long, in HUD units, with at least this many lit units (a star or a label may cross it). */
const RULE_LENGTH = 200;
const RULE_LIT = 150;
/** Gaps longer than this, in HUD units, end a rule. */
const RULE_GAP = 40;
/** The rule's ends are where a stretch this long, in HUD units, is mostly lit. */
const RULE_END = 20;

/** The panel's rule: the longest bright horizontal line with dark rows above and below it, or null. */
export function findPanelRule(image: RgbaImage): PanelRule | null {
  const u = uiScale(image);
  const { width, height, data } = image;
  const v = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) v[i] = Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const d = Math.max(2, Math.round(2 * u));
  const lit = (x: number, y: number) => {
    const i = y * width + x;
    return v[i] > RULE_LEVEL && v[i] - Math.max(v[i - d * width], v[i + d * width]) > RULE_CONTRAST;
  };
  let best: (PanelRule & { lit: number }) | null = null;
  for (let y = d; y < height - d; y += 1) {
    let start = -1;
    let last = -1;
    let count = 0;
    const flush = () => {
      if (start >= 0 && last - start >= RULE_LENGTH * u && count >= RULE_LIT * u && (!best || count > best.lit)) {
        best = { y, x0: start, x1: last + 1, lit: count };
      }
      start = -1;
      count = 0;
    };
    for (let x = 0; x < width; x += 1) {
      if (!lit(x, y)) continue;
      if (start < 0 || x - last > RULE_GAP * u) {
        flush();
        start = x;
      }
      last = x;
      count += 1;
    }
    flush();
  }
  if (!best) return null;
  const rule: PanelRule & { lit: number } = best;
  // Trim the ends to where the rule is solid: a gap filled by something else's light must not move them.
  const span = Math.max(1, Math.round(RULE_END * u));
  const dense = (x: number) => {
    let n = 0;
    for (let k = x; k < x + span && k < rule.x1; k += 1) if (lit(k, rule.y)) n += 1;
    return n >= 0.8 * span;
  };
  let x0 = rule.x0;
  while (x0 < rule.x1 - span && !dense(x0)) x0 += 1;
  let x1 = rule.x1;
  while (x1 - span > x0 && !dense(x1 - span)) x1 -= 1;
  return { y: rule.y, x0, x1 };
}

/** The panel's lines: where each is, in HUD units from the rule's left end and its row, and its text's colour. */
export const PANEL_LINES = {
  /** "AGT Name HTF (Current Location)" or "(Visited)", after the system's icon. */
  title: { x0: 22, y0: -50, y1: -24, mode: 'max' },
  /** "F3f // Water", "B9", "25 LY // E6p// Dissonant" (orange). */
  stellar: { x0: 4, y0: 3, y1: 29, mode: 'max' },
  /** The Race row's value, after its icon: "Korvax", "Korvax (Abandoned)" (red). */
  race: { x0: 44, y0: 49, y1: 77, mode: 'max' },
  /** The Economy row's value. */
  economy: { x0: 44, y0: 93, y1: 118, mode: 'min' },
  /** The trade line in its rounded box, under the Economy row. */
  trade: { x0: 44, y0: 118, y1: 142, mode: 'min' },
  /** The trade line of an uncharted system, right under the class line. */
  tradeHigh: { x0: 44, y0: 35, y1: 59, mode: 'min' },
  /** The Conflict row's value. */
  conflict: { x0: 44, y0: 157, y1: 184, mode: 'min' },
} as const satisfies Record<string, { x0: number; y0: number; y1: number; mode: GrayMode }>;

export type PanelLine = keyof typeof PANEL_LINES;

/**
 * How far right of the rule's left end the panel's lines may reach, in HUD units: the rule fades out towards its
 * right end, so its own length says little.
 */
const PANEL_WIDTH = 470;

/** A panel line's box in the image. */
export function panelLineBox(image: RgbaImage, rule: PanelRule, line: PanelLine): Box {
  const u = uiScale(image);
  const at = PANEL_LINES[line];
  return clampBox(
    { x0: Math.round(rule.x0 + at.x0 * u), y0: Math.round(rule.y + at.y0 * u), x1: Math.round(rule.x0 + PANEL_WIDTH * u), y1: Math.round(rule.y + at.y1 * u) },
    image.width,
    image.height,
  );
}

/** A choice from a set of patterns: the best one, and for each key of its value, its lead over the best pattern whose value differs there. */
export interface PatternChoice<T> {
  value: T;
  match: PatternMatch;
  margins: Record<keyof T, number>;
  /** Every pattern that matched, with its value. */
  scored: { value: T; match: PatternMatch }[];
}

/** The constrained decode of a line against patterns that each mean a value made of several fields. */
export function choosePattern<T extends object>(
  line: ClassifiedLine, entries: readonly (readonly [readonly PatternPart[], T])[], options: { specks?: boolean } = {},
): PatternChoice<T> | null {
  const scored = entries
    .map(([pattern, value]) => ({ value, match: matchPattern(line, pattern, options) }))
    .filter((e): e is { value: T; match: PatternMatch } => !!e.match);
  if (!scored.length) return null;
  const best = scored.reduce((a, b) => (b.match.score > a.match.score ? b : a));
  const margins = {} as Record<keyof T, number>;
  for (const key of Object.keys(best.value) as (keyof T)[]) {
    const other = scored.filter((e) => e.value[key] !== best.value[key]).reduce((m, e) => Math.max(m, e.match.score), -Infinity);
    margins[key] = best.match.score - other;
  }
  return { value: best.value, match: best.match, margins, scored };
}

/** The weakest character of a match's literal parts, and their mean log-probability (slots are judged on their own). */
function literalStats(match: PatternMatch, pattern: readonly PatternPart[]): { weakest: number; mean: number } {
  const probabilities = match.parts.filter((_, k) => typeof pattern[k] === 'string').flatMap((p) => p.probabilities);
  const weakest = Math.min(...probabilities);
  const mean = probabilities.reduce((s, p) => s + Math.log(Math.max(1e-6, p)), 0) / Math.max(1, probabilities.length);
  return { weakest, mean };
}

/** A closed-list field of a pattern choice: read when the line fits and the field's own margin is clear. */
function fieldOf<T extends object, K extends keyof T>(
  choice: PatternChoice<T>, pattern: readonly PatternPart[], key: K,
): TextReading<T[K]> | null {
  const status = textStatus({ ...literalStats(choice.match, pattern), margin: choice.margins[key] }, GALAXY_THRESHOLDS);
  return status && { value: choice.value[key], status };
}

/** "(Current Location)" or "(Visited)" after the system's name. */
export type Selected = 'current' | 'visited';
const NAME_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'-.,:/";
const SELECTED: readonly (readonly [string, Selected])[] = [['(Current Location)', 'current'], ['(Visited)', 'visited']];

/** Which system the panel shows: the title's end, after a name of any characters. */
export function readSelected(line: ClassifiedLine, values: readonly Selected[] = ['current', 'visited']): TextReading<Selected> | null {
  const entries = SELECTED.filter(([, v]) => values.includes(v)).map(([text, selected]) => [[{ chars: NAME_CHARS, min: 1, max: 48 }, text], { selected }] as const);
  const choice = choosePattern(line, entries);
  return choice && fieldOf(choice, entries.find(([, v]) => v.selected === choice.value.selected)![0], 'selected');
}

export interface Stellar { stellarClass: string; water: boolean; dissonant: boolean; far: boolean }
export const STELLAR_PATTERNS: (readonly [PatternPart[], Stellar])[] = (() => {
  const out: (readonly [PatternPart[], Stellar])[] = [];
  for (const far of [false, true]) {
    for (const spectral of SPECTRAL_CLASSES) {
      for (let digit = 0; digit <= 9; digit += 1) {
        for (const peculiarity of PECULIARITIES) {
          for (const [water, dissonant] of [[false, false], [true, false], [false, true], [true, true]]) {
            const stellarClass = `${spectral}${digit}${peculiarity}`;
            const words = [stellarClass, ...(water ? ['Water'] : []), ...(dissonant ? ['Dissonant'] : [])].join('//');
            // A system other than the current one: its distance first ("25 LY // ").
            const pattern: PatternPart[] = far ? [{ chars: '0123456789,.', min: 1, max: 9 }, `LY//${words}`] : [words];
            out.push([pattern, { stellarClass, water, dissonant, far }]);
          }
        }
      }
    }
  }
  return out;
})();

/** The least probability of each character of a stellar class. */
const CLASS_FLOOR = 0.5;

/** The class line: the stellar class, and whether the system has water and is dissonant. */
export function readStellar(line: ClassifiedLine, patterns: readonly (readonly [PatternPart[], Stellar])[] = STELLAR_PATTERNS): {
  stellarClass?: TextReading<string>; water?: TextReading<boolean>; dissonant?: TextReading<boolean>;
} {
  const choice = choosePattern(line, patterns);
  if (!choice) return {};
  const pattern = patterns.find(([, v]) => v === choice.value)![0];
  const out: ReturnType<typeof readStellar> = {};
  // The class's own characters must each be likely: its margin can come from one character against many near ones.
  // In a far pattern, the last part starts with "LY//" before the class.
  const offset = choice.value.far ? 'LY//'.length : 0;
  const classCharacters = choice.match.parts[pattern.length - 1].probabilities.slice(offset, offset + choice.value.stellarClass.length);
  for (const key of ['stellarClass', 'water', 'dissonant'] as const) {
    if (key === 'stellarClass' && Math.min(...classCharacters) < CLASS_FLOOR) continue;
    const reading = fieldOf(choice, pattern, key);
    if (reading) (out as Record<string, TextReading<unknown>>)[key] = reading;
  }
  return out;
}

/** The Race row: the dominant lifeform, "(Abandoned)" after it in an abandoned system. */
export function readLifeform(line: ClassifiedLine, lifeforms: readonly string[] = LIFEFORMS): TextReading<string> | null {
  return readList(line, lifeforms.flatMap((l) => [[l, l], [`${l} (Abandoned)`, l]] as const));
}

/** A row that shows one value of a closed list. */
export function readList(line: ClassifiedLine, entries: readonly (readonly [string, string])[]): TextReading<string> | null {
  const choice = chooseText(line, entries);
  if (!choice) return null;
  const status = textStatus({ ...choice.match, margin: choice.margin }, GALAXY_THRESHOLDS);
  return status && { value: choice.value, status };
}

export const listEntries = (values: readonly string[]): (readonly [string, string])[] => values.map((v) => [v, v] as const);

interface Trade { economy: string | null; wealth: string | null; sellSign: boolean; buySign: boolean }
const UNAVAILABLE = '- Data Unavailable -';
const PERCENT: PatternPart[] = [{ chars: '0123456789', min: 1, max: 3 }, '.', { chars: '0123456789', min: 1, max: 1 }];

/** The trade line's patterns for these lists (an economy and a wealth level, or neither when the data is unavailable). */
export function tradePatterns(economies: readonly (string | null)[], wealthLevels: readonly (string | null)[]): (readonly [PatternPart[], Trade])[] {
  const out: (readonly [PatternPart[], Trade])[] = [];
  for (const economy of economies) {
    for (const wealth of wealthLevels) {
      for (const sellSign of [false, true]) {
        for (const buySign of [false, true]) {
          out.push([[
            `${economy ?? UNAVAILABLE}//Sell:${sellSign ? '-' : ''}`, ...PERCENT, `%Buy:${buySign ? '-' : ''}`, ...PERCENT,
            `%//${wealth ?? ''}`,
          ], { economy, wealth, sellSign, buySign }]);
        }
      }
    }
  }
  return out;
}
/** The least probability of the characters around a trade percentage, and of its point. */
const NUMBER_EDGE = 0.2;
const TRADE_PATTERNS = tradePatterns([...ECONOMIES, null], [...WEALTH_LEVELS, null]);

export interface TradeReading {
  economy?: TextReading<string>;
  wealth?: TextReading<string>;
  sellPercent?: TextReading<number>;
  buyPercent?: TextReading<number>;
}

/**
 * The trade line: "Mercantile // Sell: 53.9% Buy: -29.7% // Comfortable", or "- Data Unavailable - // Sell: … //".
 * The percentages are read only when their digits are strong and their sign is clear.
 */
export function readTrade(line: ClassifiedLine, patterns: readonly (readonly [PatternPart[], Trade])[] = TRADE_PATTERNS): TradeReading {
  // No speck is left out: a minus sign is one.
  const choice = choosePattern(line, patterns, { specks: false });
  if (!choice) return {};
  const pattern = patterns.find(([, v]) => v === choice.value)![0];
  const out: TradeReading = {};
  const words = textStatus({ ...literalStats(choice.match, pattern), margin: Infinity }, GALAXY_THRESHOLDS);
  if (!words) return out;
  for (const key of ['economy', 'wealth'] as const) {
    const reading = choice.value[key] !== null ? fieldOf(choice, pattern, key) : null;
    if (reading) out[key] = reading as TextReading<string>;
  }
  // Parts: words, digits, '.', digit, words, digits, '.', digit, words.
  const number = (at: number, sign: 'sellSign' | 'buySign'): TextReading<number> | null => {
    const digits = [choice.match.parts[at], choice.match.parts[at + 2]];
    // The characters around the number ("l:" or ":-" before it, "%" after it) must be firm too, or a digit may have
    // been taken for one of them.
    const edges = [...choice.match.parts[at - 1].probabilities.slice(-2), choice.match.parts[at + 3].probabilities[0]];
    if (Math.min(...edges, choice.match.parts[at + 1].probabilities[0]) < NUMBER_EDGE) return null;
    const strong = (match: PatternMatch) => textStatus({ weakest: Math.min(...[match.parts[at], match.parts[at + 2]].flatMap((d) => d.probabilities)) }, DISTANCE_THRESHOLDS);
    const status = strong(choice.match);
    // The sign's margin is over the other sign's patterns that read a number too: one that takes the minus for a weak
    // digit reads none.
    const rival = choice.scored.filter((e) => e.value[sign] !== choice.value[sign] && strong(e.match)).reduce((m, e) => Math.max(m, e.match.score), -Infinity);
    const margin = choice.match.score - rival;
    const signStatus = textStatus({ ...literalStats(choice.match, pattern), margin }, GALAXY_THRESHOLDS);
    if (!status || !signStatus) return null;
    const value = Number(`${digits[0].text}.${digits[1].text}`) * (choice.value[sign] ? -1 : 1);
    // The sign is part of the value: confirmed only when both are.
    return { value, status: status === 'confirmed' && signStatus === 'confirmed' ? 'confirmed' : 'read' };
  };
  const sell = number(1, 'sellSign');
  if (sell) out.sellPercent = sell;
  const buy = number(5, 'buySign');
  if (buy) out.buyPercent = buy;
  return out;
}

/** What the panel shows, each field with its status. */
export interface PanelReading extends TradeReading {
  selected?: TextReading<Selected>;
  stellarClass?: TextReading<string>;
  water?: TextReading<boolean>;
  dissonant?: TextReading<boolean>;
  dominantLifeform?: TextReading<string>;
  conflict?: TextReading<string>;
}

/**
 * The panel's fields from its classified lines (null where a line has no characters). The economy is read from its
 * row and from the trade line: when both read, they must agree, or neither is kept. An uncharted system's trade line
 * is right under the class line.
 */
export function readPanel(lines: Partial<Record<PanelLine, ClassifiedLine | null>>): PanelReading {
  const out: PanelReading = {};
  const selected = lines.title && readSelected(lines.title);
  if (selected) out.selected = selected;
  Object.assign(out, lines.stellar ? readStellar(lines.stellar) : {});
  const race = lines.race && readLifeform(lines.race);
  if (race) out.dominantLifeform = race;
  const conflict = lines.conflict && readList(lines.conflict, listEntries(CONFLICT_LEVELS));
  if (conflict) out.conflict = conflict;
  let trade: TradeReading = {};
  for (const line of [lines.trade, lines.tradeHigh]) {
    trade = line ? readTrade(line) : {};
    if (Object.keys(trade).length) break;
  }
  const row = lines.economy && readList(lines.economy, listEntries(ECONOMIES));
  const { economy: tradeEconomy, ...rest } = trade;
  Object.assign(out, rest);
  if (row && tradeEconomy) {
    if (row.value === tradeEconomy.value) {
      out.economy = { value: row.value, status: row.status === 'confirmed' || tradeEconomy.status === 'confirmed' ? 'confirmed' : 'read' };
    }
  } else if (row || tradeEconomy) out.economy = (row || tradeEconomy)!;
  return out;
}
