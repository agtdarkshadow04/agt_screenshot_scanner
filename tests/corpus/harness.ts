// The corpus harness (docs/PLAN.md §10): runs the reading pipeline on a screenshot, compares what it read with the
// corpus's expected values, sums the outcomes per setup, screen type and field, and checks them against the targets
// and the recorded baseline. `run.ts` drives it over the whole corpus, `fixtures.test.ts` over the fixtures.
import { scanScreenshot, type FieldValue, type RgbaImage, type ScanOptions, type ScreenType } from '../../src/lib/scanner';

/** A screenshot's entry in its system's `expected.json`: the fields it shows, those it hides, and a note for people. */
export interface ExpectedEntry {
  [field: string]: FieldValue | undefined;
  unreadable?: string[];
  note?: string;
}

/** A screenshot the harness reads: its corpus path, setup, true screen type and expected values. */
export interface Case {
  path: string;
  setup: string;
  screenType: ScreenType;
  expected: ExpectedEntry;
}

/** `correct` or `asked` (the app asks the player for the type) or `wrong` (never allowed). */
export type TypeOutcome = 'correct' | 'asked' | 'wrong';

export interface FieldOutcome {
  /** `wrong` also covers a value read for a field the screenshot hides (`unreadable`): the scanner must not guess. */
  outcome: 'correct' | 'wrong' | 'missing';
  confirmed: boolean;
  /** A field the screenshot hides: it counts as read (and wrong) but never towards the fill rate. */
  hidden?: boolean;
}

export interface CaseResult {
  path: string;
  setup: string;
  screenType: ScreenType;
  type: TypeOutcome;
  fields: Record<string, FieldOutcome>;
}

/** Screen types a system needs (photo mode or a booster, discoveries, galaxy map): the fill target counts these. */
export const REQUIRED_SCREENS: readonly ScreenType[] = ['photo-mode', 'signal-booster', 'discoveries', 'galaxy-map'];

/** The §10 targets for the corpus's setups. */
export const TARGETS = {
  /** Share of the fields read (confirmed or read) that may be wrong. */
  wrongRate: 0.005,
  /** Share of the expected fields of required screens that must be filled. */
  fillRate: 0.98,
} as const;

function sameValue(a: FieldValue, b: FieldValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}

/** The fields an entry expects a value for. */
export function expectedFields(entry: ExpectedEntry): string[] {
  return Object.keys(entry).filter((key) => key !== 'unreadable' && key !== 'note');
}

/**
 * Reads one screenshot as the app would. When detection asks for the type, the player picks the true one, so the
 * fields are still read; a wrong type keeps what was read under it.
 */
export function runCase(testCase: Case, image: RgbaImage, reading: Omit<ScanOptions, 'screenType'> = {}): CaseResult {
  let result = scanScreenshot(image, reading);
  const type: TypeOutcome =
    result.screenType === null ? 'asked' : result.screenType === testCase.screenType ? 'correct' : 'wrong';
  if (type === 'asked') result = scanScreenshot(image, { ...reading, screenType: testCase.screenType });
  const fields: Record<string, FieldOutcome> = {};
  for (const field of expectedFields(testCase.expected)) {
    const reading = result.fields[field];
    const value = testCase.expected[field] as FieldValue;
    fields[field] = reading
      ? { outcome: sameValue(reading.value, value) ? 'correct' : 'wrong', confirmed: reading.status === 'confirmed' }
      : { outcome: 'missing', confirmed: false };
  }
  for (const field of testCase.expected.unreadable ?? []) {
    const reading = result.fields[field];
    if (reading) fields[field] = { outcome: 'wrong', confirmed: reading.status === 'confirmed', hidden: true };
  }
  return { path: testCase.path, setup: testCase.setup, screenType: testCase.screenType, type, fields };
}

export interface Counts {
  correct: number;
  wrong: number;
  missing: number;
  confirmedWrong: number;
}

export interface SetupSummary {
  setup: string;
  screenshots: number;
  detection: Record<TypeOutcome, number>;
  /** Field outcomes by `screenType` then field. */
  fields: Record<string, Record<string, Counts>>;
  read: number;
  wrong: number;
  confirmedWrong: number;
  requiredExpected: number;
  requiredFilled: number;
}

const zeroCounts = (): Counts => ({ correct: 0, wrong: 0, missing: 0, confirmedWrong: 0 });

/** Sums the results per setup. */
export function summarize(results: CaseResult[]): SetupSummary[] {
  const setups = new Map<string, SetupSummary>();
  for (const result of results) {
    let s = setups.get(result.setup);
    if (!s) {
      s = {
        setup: result.setup, screenshots: 0, detection: { correct: 0, asked: 0, wrong: 0 }, fields: {},
        read: 0, wrong: 0, confirmedWrong: 0, requiredExpected: 0, requiredFilled: 0,
      };
      setups.set(result.setup, s);
    }
    s.screenshots += 1;
    s.detection[result.type] += 1;
    const byField = (s.fields[result.screenType] ??= {});
    const required = REQUIRED_SCREENS.includes(result.screenType);
    for (const [field, { outcome, confirmed, hidden }] of Object.entries(result.fields)) {
      const counts = (byField[field] ??= zeroCounts());
      counts[outcome] += 1;
      if (outcome !== 'missing') s.read += 1;
      if (outcome === 'wrong') {
        s.wrong += 1;
        if (confirmed) { counts.confirmedWrong += 1; s.confirmedWrong += 1; }
      }
      if (required && !hidden) {
        s.requiredExpected += 1;
        if (outcome !== 'missing') s.requiredFilled += 1;
      }
    }
  }
  return [...setups.values()].sort((a, b) => a.setup.localeCompare(b.setup));
}

export const fillRate = (s: SetupSummary): number => (s.requiredExpected ? s.requiredFilled / s.requiredExpected : 1);
export const wrongRate = (s: SetupSummary): number => (s.read ? s.wrong / s.read : 0);

/** What the baseline keeps of a screenshot: its detection, and the fields read correctly and filled at all. */
export interface BaselineEntry {
  type: TypeOutcome;
  correct: string[];
  filled: string[];
}

export interface Baseline {
  /** The corpus commit the baseline was recorded on (`corpus.lock`). */
  corpusCommit: string;
  /** Fill rate of the required screens per setup. */
  fillRate: Record<string, number>;
  /** Screenshots by path; one that was asked for its type and read nothing is left out. */
  screenshots: Record<string, BaselineEntry>;
}

export function baselineEntry(result: CaseResult): BaselineEntry {
  const fields = Object.entries(result.fields);
  return {
    type: result.type,
    correct: fields.filter(([, f]) => f.outcome === 'correct').map(([name]) => name).sort(),
    filled: fields.filter(([, f]) => f.outcome !== 'missing').map(([name]) => name).sort(),
  };
}

const roundRate = (rate: number): number => Math.round(rate * 1e6) / 1e6;

export function makeBaseline(corpusCommit: string, results: CaseResult[]): Baseline {
  const screenshots: Record<string, BaselineEntry> = {};
  for (const result of [...results].sort((a, b) => a.path.localeCompare(b.path))) {
    const entry = baselineEntry(result);
    if (entry.type !== 'asked' || entry.filled.length) screenshots[result.path] = entry;
  }
  const rates: Record<string, number> = {};
  for (const s of summarize(results)) rates[s.setup] = roundRate(fillRate(s));
  return { corpusCommit, fillRate: rates, screenshots };
}

const ASKED: BaselineEntry = { type: 'asked', correct: [], filled: [] };
const TYPE_RANK: Record<TypeOutcome, number> = { wrong: 0, asked: 1, correct: 2 };

export interface Findings {
  /** Targets missed: a wrong type, a wrong confirmed value, too many wrong values, a fill rate fallen below target. */
  failures: string[];
  /** Screenshots worse than the baseline: a type no longer detected, or a field it read correctly no longer is. */
  regressions: string[];
  /** Other differences from the baseline (better results, or a wrong value now left empty): they must be recorded (`npm run test:corpus -- --update`). */
  changes: string[];
}

/**
 * Compares results with the targets and the baseline. Detection must never pick a wrong type and no confirmed value
 * may be wrong; at most `TARGETS.wrongRate` of the read values may be wrong, and a fill rate fails once it falls below
 * its target (a setup the baseline already had at or above it). Every screenshot must keep the baseline's detection
 * and its correct fields; any other difference is a change to record. A subset of the corpus (the fixtures) passes
 * `rates: false`: its rates say nothing about the corpus's, and baseline entries it does not cover are not changes.
 */
export function checkResults(results: CaseResult[], baseline: Baseline, { rates = true } = {}): Findings {
  const failures: string[] = [];
  const regressions: string[] = [];
  const changes: string[] = [];
  for (const s of summarize(results)) {
    if (s.detection.wrong) failures.push(`${s.setup}: ${s.detection.wrong} screenshot(s) detected as the wrong type`);
    if (s.confirmedWrong) failures.push(`${s.setup}: ${s.confirmedWrong} confirmed value(s) wrong`);
    if (!rates) continue;
    if (wrongRate(s) > TARGETS.wrongRate) {
      failures.push(`${s.setup}: ${s.wrong} of ${s.read} read values wrong, above ${TARGETS.wrongRate * 100}%`);
    }
    const before = baseline.fillRate[s.setup];
    const now = roundRate(fillRate(s));
    if (before !== undefined && before >= TARGETS.fillRate && now < TARGETS.fillRate) {
      failures.push(`${s.setup}: required fields filled fell to ${(now * 100).toFixed(1)}%, below ${TARGETS.fillRate * 100}%`);
    }
  }
  for (const result of results) {
    const was = baseline.screenshots[result.path] ?? ASKED;
    const now = baselineEntry(result);
    if (TYPE_RANK[now.type] < TYPE_RANK[was.type]) regressions.push(`${result.path}: type ${was.type} → ${now.type}`);
    else if (TYPE_RANK[now.type] > TYPE_RANK[was.type]) changes.push(`${result.path}: type ${was.type} → ${now.type}`);
    for (const field of was.correct) {
      if (!now.correct.includes(field)) {
        regressions.push(`${result.path}: ${field} was read correctly, now ${result.fields[field]?.outcome ?? 'missing'}`);
      }
    }
    for (const field of now.correct) if (!was.correct.includes(field)) changes.push(`${result.path}: ${field} now correct`);
    for (const field of now.filled) {
      if (!was.filled.includes(field) && !now.correct.includes(field)) changes.push(`${result.path}: ${field} now filled`);
    }
    for (const field of was.filled) {
      if (!now.filled.includes(field) && !was.correct.includes(field)) changes.push(`${result.path}: ${field} no longer filled`);
    }
  }
  if (rates) {
    const paths = new Set(results.map((r) => r.path));
    for (const path of Object.keys(baseline.screenshots)) {
      if (!paths.has(path)) changes.push(`${path}: in the baseline but no longer a test screenshot`);
    }
  }
  return { failures, regressions, changes };
}

/** The report: per setup, detection, then each screen type's fields as correct / wrong / missing. */
export function formatReport(results: CaseResult[]): string {
  const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-');
  const lines: string[] = [];
  for (const s of summarize(results)) {
    lines.push(
      `${s.setup}: ${s.screenshots} screenshots; type correct ${s.detection.correct}, asked ${s.detection.asked}, ` +
        `wrong ${s.detection.wrong}; required fields filled ${pct(s.requiredFilled, s.requiredExpected)}; ` +
        `wrong ${s.wrong} of ${s.read} read (${s.confirmedWrong} confirmed)`,
    );
    for (const [screenType, fields] of Object.entries(s.fields).sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`  ${screenType}`);
      for (const [field, c] of Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))) {
        lines.push(
          `    ${field.padEnd(18)} correct ${String(c.correct).padStart(4)}  wrong ${String(c.wrong).padStart(4)}` +
            `  missing ${String(c.missing).padStart(4)}`,
        );
      }
    }
  }
  return lines.join('\n');
}
