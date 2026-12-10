// Dev tool (docs/PLAN.md §5, "Training"): cuts the portal glyphs of every photo mode screenshot and the coordinate
// characters of every signal booster screenshot out of the corpus checkout, labels them from `expected.json`, and
// writes public/glyphs/templates.json: per character, the mean of its crops, each aligned (within the window's
// shift) to the mean of the round before. It first reports how the templates read when the systems they are tested
// on are held out (5 folds by system), with the thresholds of the readers. Deterministic: the same corpus commit
// gives the same file.
//   npm run cut:templates -- [--corpus <dir>]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseArgs } from 'node:util';
import { boosterLabel, glyphStrip } from '../../src/lib/detect/landmarks';
import { hexWindows, HEX_THRESHOLDS, HEX_WINDOW } from '../../src/lib/location/coordinates';
import { glyphWindows, PORTAL_THRESHOLDS, PORTAL_WINDOW } from '../../src/lib/location/glyphs';
import {
  fieldStatus,
  HEX_CHARS,
  matchWindow,
  shiftedCrop,
  unitVector,
  type CharMatch,
  type TemplateFile,
  type TemplateSet,
  type TemplateSetFile,
  type Thresholds,
} from '../../src/lib/location/templates';
import type { RgbaImage } from '../../src/lib/scanner';
import { checkoutCommit, lockedCommit } from '../../tests/corpus/corpus';
import { decodeScreenshot } from '../../tests/corpus/decode';

const OUT = 'public/glyphs/templates.json';
const FOLDS = 5;
const ROUNDS = 3;
const LICENCE =
  'CC0 1.0 for the contributors\' rights in the crops (public/glyphs/LICENSE). The portal glyph designs and the game ' +
  'font are Hello Games\' (No Man\'s Sky). Cut from the agt_screenshot_scanner_corpus screenshots by tools/templates/.';

interface Sample { system: string; path: string; index: number; label: number; window: Float32Array }
type Size = { width: number; height: number; shift: number };

interface Kind {
  name: 'portal' | 'hex';
  screenType: string;
  field: string;
  size: Size;
  thresholds: Thresholds;
  windows: (image: RgbaImage) => Float32Array[] | null;
}

const KINDS: Kind[] = [
  {
    name: 'portal',
    screenType: 'photo-mode',
    field: 'portalAddress',
    size: PORTAL_WINDOW,
    thresholds: PORTAL_THRESHOLDS,
    windows: (image) => {
      const cells = glyphStrip(image);
      return cells && glyphWindows(image, cells);
    },
  },
  {
    name: 'hex',
    screenType: 'signal-booster',
    field: 'coordinates',
    size: HEX_WINDOW,
    thresholds: HEX_THRESHOLDS,
    windows: (image) => {
      const label = boosterLabel(image);
      return label && hexWindows(image, label.coordinates);
    },
  },
];

const { values } = parseArgs({ options: { corpus: { type: 'string', default: 'corpus' } } });
const dir = values.corpus!;
const lock = lockedCommit();
if (checkoutCommit(dir) !== lock) throw new Error(`${dir} must be a checkout of the corpus at ${lock}`);
const index = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as {
  screenshots: { path: string; screenType: string; use: string[] }[];
};
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0); // Code units: the same order in every locale.

const file: Partial<TemplateFile> = { version: 1, licence: LICENCE };
for (const kind of KINDS) {
  const samples: Sample[] = [];
  const skipped: string[] = [];
  const shots = index.screenshots.filter((s) => s.screenType === kind.screenType && s.use.includes('train'));
  for (const shot of shots.sort((a, b) => byCode(a.path, b.path))) {
    const system = posix.dirname(shot.path);
    const expected = JSON.parse(readFileSync(join(dir, system, 'expected.json'), 'utf8')).screenshots[posix.basename(shot.path)];
    const text = typeof expected?.[kind.field] === 'string' ? (expected[kind.field] as string).replace(/:/g, '') : null;
    const windows = text ? kind.windows(decodeScreenshot(join(dir, shot.path))) : null;
    if (!text || !windows || windows.length !== text.length) {
      skipped.push(shot.path);
      continue;
    }
    windows.forEach((window, i) => samples.push({ system, path: shot.path, index: i, label: HEX_CHARS.indexOf(text[i]), window }));
  }
  report(kind, samples, skipped);
  file[kind.name] = toFile(fit(samples, kind.size), kind.size);
}
writeFileSync(OUT, `${JSON.stringify(file, null, 2)}\n`);
process.stdout.write(`Wrote ${OUT}.\n`);

/** Aligned means: each crop at the offset where it best meets its character's mean, for a few rounds. */
function fit(samples: Sample[], size: Size): TemplateSet {
  const centred = (s: Sample) => shiftedCrop(s.window, size, 0, 0);
  let vectors = meanVectors(samples, centred);
  for (let round = 0; round < ROUNDS; round += 1) {
    const set: TemplateSet = { chars: HEX_CHARS, ...size, vectors };
    vectors = meanVectors(samples, (s) => {
      let best = centred(s);
      let bestScore = -2;
      for (let dy = -size.shift; dy <= size.shift; dy += 1) {
        for (let dx = -size.shift; dx <= size.shift; dx += 1) {
          const crop = shiftedCrop(s.window, set, dx, dy);
          const score = crop.reduce((sum, v, i) => sum + v * vectors[s.label][i], 0);
          if (score > bestScore) [best, bestScore] = [crop, score];
        }
      }
      return best;
    });
  }
  return { chars: HEX_CHARS, ...size, vectors };
}

function meanVectors(samples: Sample[], crop: (s: Sample) => Float32Array): Float32Array[] {
  return [...HEX_CHARS].map((char, label) => {
    const mine = samples.filter((s) => s.label === label);
    if (!mine.length) throw new Error(`No sample of ${char}: the corpus must show every character`);
    const sum = new Float64Array(crop(mine[0]).length);
    for (const s of mine) crop(s).forEach((v, i) => (sum[i] += v));
    return unitVector(sum);
  });
}

/** A template as 8-bit grayscale: the vector scaled to 0–255 (the matcher takes it back to a unit vector). */
function toFile(set: TemplateSet, size: Size): TemplateSetFile {
  const templates: Record<string, string> = {};
  set.vectors.forEach((v, k) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of v) [lo, hi] = [Math.min(lo, x), Math.max(hi, x)];
    const bytes = Uint8Array.from(v, (x) => Math.round(((x - lo) / (hi - lo || 1)) * 255));
    templates[set.chars[k]] = Buffer.from(bytes).toString('base64');
  });
  return { ...size, templates };
}

/** Held-out accuracy: each system is read with templates cut from the other folds' systems only. */
function report(kind: Kind, samples: Sample[], skipped: string[]): void {
  const systems = [...new Set(samples.map((s) => s.system))].sort(byCode);
  const fold = new Map(systems.map((s, i) => [s, i % FOLDS]));
  const matches = new Map<Sample, CharMatch>();
  for (let f = 0; f < FOLDS; f += 1) {
    const set = fit(samples.filter((s) => fold.get(s.system) !== f), kind.size);
    for (const s of samples.filter((x) => fold.get(x.system) === f)) matches.set(s, matchWindow(s.window, set));
  }
  const right = samples.filter((s) => matches.get(s)!.char === HEX_CHARS[s.label]);
  const quantile = (xs: number[], q: number) => xs.sort((a, b) => a - b)[Math.floor(q * (xs.length - 1))].toFixed(3);
  const margins = right.map((s) => matches.get(s)!.margin);
  const scores = right.map((s) => matches.get(s)!.score);
  const lines = [
    `${kind.name}: ${samples.length} characters from ${systems.length} systems; ${skipped.length} screenshot(s) not cut${skipped.length ? ` (${skipped.join(', ')})` : ''}`,
    `  held out: ${right.length} right, ${samples.length - right.length} wrong; right margins min ${quantile(margins, 0)} p0.5 ${quantile(margins, 0.005)} p1 ${quantile(margins, 0.01)} p5 ${quantile(margins, 0.05)}, scores min ${quantile(scores, 0)} p1 ${quantile(scores, 0.01)}`,
  ];
  for (const s of samples) {
    const m = matches.get(s)!;
    if (m.char !== HEX_CHARS[s.label]) lines.push(`  wrong: ${s.path} #${s.index} ${HEX_CHARS[s.label]} read ${m.char} (score ${m.score.toFixed(3)}, margin ${m.margin.toFixed(3)})`);
  }
  // Whole fields under the readers' thresholds.
  const fields = new Map<string, Sample[]>();
  for (const s of samples) fields.set(s.path, [...(fields.get(s.path) ?? []), s]);
  const count = { confirmed: 0, read: 0, missing: 0, wrong: 0 };
  for (const chars of fields.values()) {
    const status = fieldStatus(chars.map((s) => matches.get(s)!), kind.thresholds);
    if (!status) count.missing += 1;
    else if (chars.some((s) => matches.get(s)!.char !== HEX_CHARS[s.label])) count.wrong += 1;
    else count[status] += 1;
  }
  lines.push(`  fields held out: ${count.confirmed} confirmed, ${count.read} read, ${count.missing} missing, ${count.wrong} wrong`);
  process.stdout.write(`${lines.join('\n')}\n`);
}
