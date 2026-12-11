// Dev tool (docs/PLAN.md §5, "Training"): trains the character classifier on the corpus checkout and writes
// public/recognizer/model.bin with its manifest model.json. It cuts the text lines the readers read with their own
// code, keeps the lines whose characters line up one to one with the expected text (`expected.json`), adds smaller
// copies of each line (the HUD at other scales), and trains a small network on the characters with jittered
// pictures. It first reports how whole fields read, under the readers' thresholds, when the systems they are tested
// on are held out (5 folds by system). Deterministic: the same corpus commit gives the same files.
//   npm run train:recognizer -- [--corpus <dir>]
import { createHash } from 'node:crypto';
import { serialize } from 'node:v8';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { galaxyIcon, glyphStrip } from '../../src/lib/detect/landmarks';
import { resizeArea, uiScale, type Box, type GrayMode, type RgbaImage } from '../../src/lib/image/rgba';
import { classifyLine, skippable, type ClassifiedLine } from '../../src/lib/recognizer/decode';
import {
  coreGalaxyTexts,
  coreLineBox,
  distanceText,
  GALAXY_TEXT,
  photoGalaxyBox,
  photoGalaxyTexts,
  readDistance,
  readGalaxy,
  type TextReading,
} from '../../src/lib/recognizer/galaxy';
import { FEATURES, GLYPH_SIZE, segmentLine, type Line } from '../../src/lib/recognizer/segment';
import {
  COUNTS_RUN_GAP,
  DISCOVERIES_LAYOUT,
  DISCOVERIES_TEXT,
  discoveriesLayout,
  readDiscoveries,
  type BodyKind,
  type DiscoveriesLayout,
  type DiscoveriesReading,
} from '../../src/lib/recognizer/discoveries';
import { modelSize, PAIR, parseRecognizer, type ModelManifest, type Recognizer } from '../../src/lib/recognizer/model';
import {
  findPanelRule,
  listEntries,
  panelLineBox,
  PANEL_LINES,
  readLifeform,
  readList,
  readPanel,
  readSelected,
  readStellar,
  readTrade,
  STELLAR_PATTERNS,
  tradePatterns,
  type PanelLine,
  type PanelReading,
  type PanelRule,
  type Selected,
} from '../../src/lib/recognizer/panel';
import { CONFLICT_LEVELS, ECONOMIES, GALAXIES, LIFEFORMS, WEALTH_LEVELS } from '../../src/lib/vocabulary';
import { checkoutCommit, lockedCommit } from '../../tests/corpus/corpus';
import { decodeScreenshot } from '../../tests/corpus/decode';

const OUT_DIR = 'public/recognizer';
const FOLDS = 5;
const HIDDEN = [192, 128];
const EPOCHS = 40;
const BATCH = 32;
const RATE = 0.002;
/** The line at its own size and smaller, as on smaller screens or HUD scales. */
const SCALES = [1, 0.8, 0.62];
const LICENCE =
  'CC0 1.0 for the contributors\' rights in the screenshots it was trained on (public/recognizer/LICENSE). The game ' +
  'font is Hello Games\' (No Man\'s Sky). Trained on the agt_screenshot_scanner_corpus screenshots by tools/train/.';

type Entry = Record<string, any>;
type Lines = Partial<Record<string, ClassifiedLine | null>>;

/** A screenshot and its landmarks, each found once when a line needs it. */
interface Shot {
  image: RgbaImage;
  strip: () => Box[] | null;
  icon: () => ReturnType<typeof galaxyIcon>;
  rule: () => PanelRule | null;
  discoveries: () => DiscoveriesLayout | null;
}

/** A text line the readers read: where it is, as they find it, and what it shows for the expected values. */
interface LineKind {
  name: string;
  screenType: string;
  cut: (shot: Shot) => { box: Box; mode: GrayMode; runGap?: number } | null;
  /** The texts it may show for the screenshot's expected values and the system's record; null when unknown. */
  texts: (entry: Entry, record: Entry, shot: Shot) => string[] | null;
  /** Characters whose pictures in this line are not trained on: a shape that other characters share here. */
  leaveOut?: string;
}

/** A field as the scanner reads it from the lines (classified), and, for a closed list, without its expected value. */
interface Field {
  name: string;
  screenType: string;
  field: string;
  /** The closed list the expected value must be in. */
  list?: readonly unknown[];
  /** `kinds`: the discoveries page's planet and moon rows, by their icons. */
  read: (lines: Lines, kinds: (BodyKind | null)[] | null) => TextReading<unknown> | null;
  readUnknown?: (lines: Lines, value: unknown) => TextReading<unknown> | null;
}

const one = (text: string | null | undefined) => (text ? [text] : null);
const percent = (v: number) => v.toFixed(1);
/** Fields whose values a line shows: a line is not labelled when one of them is unreadable there. */
const TRADE_FIELDS = ['economy', 'wealth', 'sellPercent', 'buyPercent'];
function tradeText(entry: Entry, record: Entry): string | null {
  if (entry.sellPercent === undefined || entry.buyPercent === undefined) return null;
  if ((entry.unreadable ?? []).some((f: string) => TRADE_FIELDS.includes(f))) return null;
  const unavailable = record.status === 'abandoned' || record.status === 'uncharted';
  if (!unavailable && (!entry.economy || !entry.wealth)) return null;
  return `${entry.economy ?? '- Data Unavailable -'} // Sell: ${percent(entry.sellPercent)}% Buy: ${percent(entry.buyPercent)}% // ${entry.wealth ?? ''}`;
}
const panelLine = (kind: PanelLine, texts: LineKind['texts']): LineKind => ({
  name: `panel ${kind}`,
  screenType: 'galaxy-map',
  cut: (shot) => {
    const rule = shot.rule();
    return rule && { box: panelLineBox(shot.image, rule, kind), mode: PANEL_LINES[kind].mode };
  },
  texts,
});

/** At most this many planet and moon rows show under a system: every row of the list but the system's. */
const BODY_ROWS = DISCOVERIES_LAYOUT.list.rows - 1;
const countsText = (planets: number, moons: number) =>
  `${planets} PLANET${planets === 1 ? '' : 'S'}${moons ? ` / ${moons} MOON${moons === 1 ? '' : 'S'}` : ''}`;
/** The names of the planet and moon rows in their order, from the expected names and the rows' icons; null when they do not fit. */
function bodyNames(e: Entry, kinds: (BodyKind | null)[] | null): string[] | null {
  if (!kinds || !e.planetNames || !e.moonNames || kinds.length !== e.planetNames.length + e.moonNames.length) return null;
  const next = { planet: 0, moon: 0 };
  const names: string[] = [];
  for (const kind of kinds) {
    if (!kind) return null;
    const list = kind === 'planet' ? e.planetNames : e.moonNames;
    if (next[kind] >= list.length) return null;
    names.push(list[next[kind]++]);
  }
  return names;
}

const LINES: LineKind[] = [
  {
    name: 'photo-mode galaxy',
    screenType: 'photo-mode',
    cut: (shot) => {
      const cells = shot.strip();
      const box = cells && photoGalaxyBox(shot.image, cells);
      return box && { box, mode: GALAXY_TEXT };
    },
    texts: (entry) => (entry.galaxy ? photoGalaxyTexts(entry.galaxy) : null),
  },
  {
    name: 'core',
    screenType: 'galaxy-map',
    cut: (shot) => {
      const icon = shot.icon();
      return icon && { box: coreLineBox(shot.image, icon.core), mode: GALAXY_TEXT };
    },
    texts: (entry) => (entry.galaxy ? coreGalaxyTexts(entry.galaxy) : null),
  },
  {
    name: 'distance',
    screenType: 'galaxy-map',
    cut: (shot) => {
      const icon = shot.icon();
      return icon && { box: coreLineBox(shot.image, icon.distance), mode: GALAXY_TEXT };
    },
    texts: (entry) => (typeof entry.coreDistanceLy === 'number' ? [distanceText(entry.coreDistanceLy)] : null),
  },
  panelLine('title', (e) => (e.name && e.selected ? [`${e.name} ${e.selected === 'current' ? '(Current Location)' : '(Visited)'}`] : null)),
  // A system other than the current one shows its distance first, which no expected value gives.
  panelLine('stellar', (e) => (e.stellarClass && e.selected === 'current' && e.water !== undefined && e.dissonant !== undefined
    ? [[e.stellarClass, ...(e.water ? ['Water'] : []), ...(e.dissonant ? ['Dissonant'] : [])].join(' // ')] : null)),
  panelLine('race', (e, r) => one(e.dominantLifeform && (r.status === 'abandoned' ? `${e.dominantLifeform} (Abandoned)` : e.dominantLifeform))),
  panelLine('economy', (e, r) => one(e.economy ?? (r.status === 'abandoned' ? '- Data Unavailable -' : null))),
  panelLine('conflict', (e) => one(e.conflict)),
  panelLine('trade', (e, r) => (r.status === 'uncharted' ? null : one(tradeText(e, r)))),
  panelLine('tradeHigh', (e, r) => (r.status === 'uncharted' ? one(tradeText(e, r)) : null)),
  {
    name: 'discoveries counts',
    screenType: 'discoveries',
    cut: (shot) => {
      const layout = shot.discoveries();
      return layout && { box: layout.counts, mode: DISCOVERIES_TEXT, runGap: COUNTS_RUN_GAP };
    },
    // This line's 1 is a bare stem, the shape of I and l: trained as a 1 it weakens the 1 of every other line.
    // `readCounts()` takes a 1 from its singular word.
    leaveOut: '1',
    texts: (e) => (typeof e.planets === 'number' && typeof e.moons === 'number' ? [countsText(e.planets, e.moons)] : null),
  },
  {
    name: 'discoveries system',
    screenType: 'discoveries',
    cut: (shot) => {
      const row = shot.discoveries()?.system;
      return row && !row.scrolling ? { box: row.box, mode: DISCOVERIES_TEXT } : null;
    },
    texts: (e) => one(e.name),
  },
  ...Array.from({ length: BODY_ROWS }, (_, i): LineKind => ({
    name: `discoveries body ${i}`,
    screenType: 'discoveries',
    cut: (shot) => {
      const row = shot.discoveries()?.bodies[i];
      return row && !row.scrolling ? { box: row.box, mode: DISCOVERIES_TEXT } : null;
    },
    texts: (e, _r, shot) => one(bodyNames(e, shot.discoveries()?.bodies.map((b) => b.kind) ?? null)?.[i]),
  })),
];

const without = <T>(list: readonly T[], value: unknown) => list.filter((v) => v !== value);
/** The panel's lines under the names `readPanel()` takes. */
const panelOf = (lines: Lines) => Object.fromEntries(
  Object.entries(lines).filter(([k]) => k.startsWith('panel ')).map(([k, v]) => [k.slice(6), v]),
) as Partial<Record<PanelLine, ClassifiedLine | null>>;
const tradeOf = (lines: Lines, patterns: ReturnType<typeof tradePatterns>) => {
  for (const line of [lines['panel trade'], lines['panel tradeHigh']]) {
    const read = line ? readTrade(line, patterns) : {};
    if (Object.keys(read).length) return read;
  }
  return {};
};
const panelField = (field: keyof PanelReading, extra: Partial<Field> = {}): Field => ({
  name: `galaxy-map ${field}`,
  screenType: 'galaxy-map',
  field,
  read: (lines) => readPanel(panelOf(lines))[field] ?? null,
  ...extra,
});

/** The discoveries page's lines under the names `readDiscoveries()` takes. */
const discoveriesOf = (lines: Lines, kinds: (BodyKind | null)[] | null): DiscoveriesReading => readDiscoveries({
  counts: lines['discoveries counts'] ?? null,
  system: lines['discoveries system'] ?? null,
  bodies: kinds && kinds.map((kind, i) => ({ kind, line: lines[`discoveries body ${i}`] ?? null })),
});
const discoveriesField = (field: keyof DiscoveriesReading): Field => ({
  name: `discoveries ${field}`,
  screenType: 'discoveries',
  field,
  read: (lines, kinds) => discoveriesOf(lines, kinds)[field] ?? null,
});

const FIELDS: Field[] = [
  {
    name: 'photo-mode galaxy',
    screenType: 'photo-mode',
    field: 'galaxy',
    list: GALAXIES,
    read: (l) => l['photo-mode galaxy'] ? readGalaxy(l['photo-mode galaxy'], photoGalaxyTexts) : null,
    readUnknown: (l, v) => l['photo-mode galaxy'] ? readGalaxy(l['photo-mode galaxy'], photoGalaxyTexts, without(GALAXIES, v)) : null,
  },
  {
    name: 'galaxy-map galaxy',
    screenType: 'galaxy-map',
    field: 'galaxy',
    list: GALAXIES,
    read: (l) => l.core ? readGalaxy(l.core, coreGalaxyTexts) : null,
    readUnknown: (l, v) => l.core ? readGalaxy(l.core, coreGalaxyTexts, without(GALAXIES, v)) : null,
  },
  {
    name: 'galaxy-map coreDistanceLy',
    screenType: 'galaxy-map',
    field: 'coreDistanceLy',
    read: (l) => l.distance ? readDistance(l.distance) : null,
  },
  panelField('selected', {
    readUnknown: (l, v) => l['panel title'] ? readSelected(l['panel title'], without(['current', 'visited'] as Selected[], v)) : null,
  }),
  panelField('stellarClass', {
    readUnknown: (l, v) => l['panel stellar']
      ? readStellar(l['panel stellar'], STELLAR_PATTERNS.filter(([, s]) => s.stellarClass !== v)).stellarClass ?? null : null,
  }),
  panelField('water', {
    readUnknown: (l, v) => l['panel stellar']
      ? readStellar(l['panel stellar'], STELLAR_PATTERNS.filter(([, s]) => s.water !== v)).water ?? null : null,
  }),
  panelField('dissonant', {
    readUnknown: (l, v) => l['panel stellar']
      ? readStellar(l['panel stellar'], STELLAR_PATTERNS.filter(([, s]) => s.dissonant !== v)).dissonant ?? null : null,
  }),
  panelField('dominantLifeform', {
    list: LIFEFORMS,
    readUnknown: (l, v) => l['panel race'] ? readLifeform(l['panel race'], without(LIFEFORMS, v)) : null,
  }),
  panelField('economy', {
    list: ECONOMIES,
    readUnknown: (l, v) => (l['panel economy'] ? readList(l['panel economy'], listEntries(without(ECONOMIES, v))) : null)
      ?? tradeOf(l, tradePatterns([...without(ECONOMIES, v), null], [...WEALTH_LEVELS, null])).economy ?? null,
  }),
  panelField('wealth', {
    list: WEALTH_LEVELS,
    readUnknown: (l, v) => tradeOf(l, tradePatterns([...ECONOMIES, null], [...without(WEALTH_LEVELS, v), null])).wealth ?? null,
  }),
  panelField('sellPercent'),
  panelField('buyPercent'),
  panelField('conflict', {
    list: CONFLICT_LEVELS,
    readUnknown: (l, v) => l['panel conflict'] ? readList(l['panel conflict'], listEntries(without(CONFLICT_LEVELS, v))) : null,
  }),
  discoveriesField('name'),
  discoveriesField('planets'),
  discoveriesField('moons'),
  discoveriesField('planetNames'),
  discoveriesField('moonNames'),
];

interface Sample { system: string; label: number; features: Float32Array }

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0); // Code units: the same order in every locale.
interface Example {
  system: string;
  path: string;
  screenType: string;
  entry: Entry;
  lines: Record<string, Line | null>;
  /** The discoveries page's planet and moon rows, by their icons. */
  kinds: (BodyKind | null)[] | null;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { corpus: { type: 'string', default: 'corpus' } } });
  const dir = values.corpus!;
  const lock = lockedCommit();
  if (checkoutCommit(dir) !== lock) throw new Error(`${dir} must be a checkout of the corpus at ${lock}`);
  const index = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as {
    screenshots: { path: string; screenType: string; use: string[] }[];
  };
  
  // Cut the lines and label their characters.
  const examples: Example[] = [];
  const labelled: { system: string; text: string; leaveOut: string; pictures: Float32Array[]; pairs: Float32Array[] }[] = [];
  const screenTypes = new Set(LINES.map((l) => l.screenType));
  const shots = index.screenshots.filter((s) => s.use.includes('train') && screenTypes.has(s.screenType));
  for (const shot of shots.sort((a, b) => byCode(a.path, b.path))) {
    const system = posix.dirname(shot.path);
    const file = JSON.parse(readFileSync(join(dir, system, 'expected.json'), 'utf8'));
    const entry: Entry | undefined = file.screenshots[posix.basename(shot.path)];
    if (!entry) continue; // A galaxy map showing another system: nothing is expected of it.
    for (const field of FIELDS.filter((f) => f.screenType === shot.screenType && f.list && entry[f.field] !== undefined)) {
      if (!field.list!.includes(entry[field.field])) throw new Error(`${shot.path}: ${entry[field.field]} is not in the ${field.field} list`);
    }
    const image = decodeScreenshot(join(dir, shot.path));
    const memo = <T>(f: () => T) => { let v: T | undefined; let done = false; return () => (done ? v! : ((done = true), (v = f()))); };
    const context: Shot = {
      image,
      strip: memo(() => glyphStrip(image)),
      icon: memo(() => galaxyIcon(image)),
      rule: memo(() => findPanelRule(image)),
      discoveries: memo(() => discoveriesLayout(image)),
    };
    const lines: Record<string, Line | null> = {};
    for (const kind of LINES.filter((l) => l.screenType === shot.screenType)) {
      const cut = kind.cut(context);
      lines[kind.name] = cut && segmentLine(image, cut.box, uiScale(image), cut.mode, cut.runGap);
      const texts = cut && kind.texts(entry, file.system, context);
      if (!cut || !texts) continue;
      for (const scale of SCALES) {
        const line = scaledLine(image, cut.box, scale, cut.mode, cut.runGap);
        for (const text of texts) {
          const found = line && labelLine(line, text.replace(/ /g, '').length);
          if (found) {
            labelled.push({ system, text: text.replace(/ /g, ''), leaveOut: kind.leaveOut ?? '', ...found });
            break;
          }
        }
      }
    }
    const kinds = shot.screenType === 'discoveries' ? context.discoveries()?.bodies.map((b) => b.kind) ?? null : null;
    examples.push({ system, path: shot.path, screenType: shot.screenType, entry, lines, kinds });
  }
  const charset = [...new Set(labelled.flatMap((l) => [...l.text]))].sort(byCode).join('') + PAIR;
  const samples: Sample[] = labelled.flatMap(({ system, text, leaveOut, pictures, pairs }) => [
    ...pictures.flatMap((features, i) => (leaveOut.includes(text[i]) ? [] : [{ system, label: charset.indexOf(text[i]), features }])),
    ...pairs.map((features) => ({ system, label: charset.indexOf(PAIR), features })),
  ]);
  const systems = [...new Set(examples.map((e) => e.system))].sort(byCode);
  process.stdout.write(
    `${samples.length} characters (${charset.length} classes: ${charset}) from ${labelled.length} lines of ${systems.length} systems\n`,
  );

  // Held out: each fold's systems read with a model trained on the others.
  const fold = new Map(systems.map((s, i) => [s, i % FOLDS]));
  // The folds' models and the final one, each trained in a worker thread.
  const models = await Promise.all(
    [...Array.from({ length: FOLDS }, (_, f) => samples.filter((s) => fold.get(s.system) !== f)), samples].map((data) =>
      trainInWorker(data, charset),
    ),
  );
  const counts = new Map<string, { confirmed: number; read: number; missing: number; wrong: number }>();
  const wrongs: string[] = [];
  let unknowns = 0;
  for (let f = 0; f < FOLDS; f += 1) {
    const model = models[f];
    for (const e of examples.filter((x) => fold.get(x.system) === f)) {
      const lines: Lines = Object.fromEntries(Object.entries(e.lines).map(([k, l]) => [k, l && l.glyphs.length ? classifyLine(model, l) : null]));
      // A field the screenshot hides (`unreadable`) must not be read either.
      for (const field of FIELDS.filter((x) => x.screenType === e.screenType && (e.entry.unreadable ?? []).includes(x.field))) {
        const reading = field.read(lines, e.kinds);
        if (reading) wrongs.push(`  read where hidden: ${e.path} ${field.field} read ${JSON.stringify(reading.value)} (${reading.status})`);
      }
      for (const field of FIELDS.filter((x) => x.screenType === e.screenType && e.entry[x.field] !== undefined)) {
        const value = e.entry[field.field];
        const c = counts.get(field.name) ?? { confirmed: 0, read: 0, missing: 0, wrong: 0 };
        counts.set(field.name, c);
        const reading = field.read(lines, e.kinds);
        const unknown = field.readUnknown?.(lines, value);
        if (unknown) {
          unknowns += 1;
          wrongs.push(`  read without its value in the list: ${e.path} ${field.field} ${String(value)} read ${String(unknown.value)} (${unknown.status})`);
        }
        if (process.env.TRAIN_DEBUG && !reading) process.stdout.write(`  missing: ${e.path} ${field.field} ${JSON.stringify(value)}\n`);
        if (!reading) c.missing += 1;
        else if (JSON.stringify(reading.value) !== JSON.stringify(value)) {
          c.wrong += 1;
          wrongs.push(`  wrong: ${e.path} ${field.field} ${JSON.stringify(value)} read ${JSON.stringify(reading.value)} (${reading.status})`);
        } else c[reading.status] += 1;
      }
    }
  }
  if (process.env.TRAIN_CACHE) {
    // For tuning the decode without retraining: the held-out lines and the folds' models.
    const cached = examples.map((e) => ({ ...e, fold: fold.get(e.system) }));
    writeFileSync(process.env.TRAIN_CACHE, serialize({ examples: cached, models }));
  }
  for (const [name, c] of counts) {
    process.stdout.write(`${name} held out: ${c.confirmed} confirmed, ${c.read} read, ${c.missing} missing, ${c.wrong} wrong\n`);
  }
  process.stdout.write(`closed lists without the expected value: ${unknowns} read (must be 0)\n`);
  if (wrongs.length) {
    // A wrong reading or a value read from a list without it means the model names values it should not: never ship it.
    process.stderr.write(`${wrongs.join('\n')}\nNot written: held out, every reading must be right or missing, and no line may read a value missing from its list.\n`);
    process.exitCode = 1;
    return;
  }

  // The model on every system.
  const final = models[FOLDS];
  const weights = new Float32Array(modelSize(FEATURES, final.layers.map((l) => l.outputs)));
  let at = 0;
  for (const layer of final.layers) {
    weights.set(layer.weights, at);
    at += layer.weights.length;
    weights.set(layer.biases, at);
    at += layer.biases.length;
  }
  const bytes = Buffer.alloc(weights.length * 4);
  weights.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
  const manifest: ModelManifest = {
    version: 1,
    glyphSize: GLYPH_SIZE,
    inputs: FEATURES,
    layers: final.layers.map((l) => l.outputs),
    charset,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    licence: LICENCE,
  };
  parseRecognizer(manifest, bytes);
  writeFileSync(join(OUT_DIR, 'model.bin'), bytes);
  writeFileSync(join(OUT_DIR, 'model.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`Wrote ${OUT_DIR}/model.bin and model.json.\n`);
}

/** `train()` in a worker thread running this file. */
function trainInWorker(data: Sample[], charset: string): Promise<Recognizer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(process.argv[1], { workerData: { data, charset } });
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

/**
 * The pictures of a line's characters when it shows `count` characters: one per segmented character, or, when the
 * text is longer, the widest characters that can be split read as their two halves (and kept whole as `pairs`).
 * Null when they cannot match.
 */
function characters(line: Line, count: number): { pictures: Float32Array[]; pairs: Float32Array[] } | null {
  const extra = count - line.glyphs.length;
  if (extra === 0) return { pictures: line.glyphs.map((g) => g.features), pairs: [] };
  const splittable = line.glyphs.filter((g) => g.halves).sort((a, b) => b.box.x1 - b.box.x0 - (a.box.x1 - a.box.x0));
  if (extra < 0 || extra > splittable.length) return null;
  const split = new Set(splittable.slice(0, extra));
  return { pictures: line.glyphs.flatMap((g) => (split.has(g) ? g.halves! : [g.features])), pairs: [...split].map((g) => g.features) };
}

/** `characters()` on the line, or on it without the marks `skippable()` allows at its ends (a star, a neighbour's label). */
function labelLine(line: Line, count: number): ReturnType<typeof characters> {
  const [start, end] = skippable(line.glyphs);
  for (let total = 0; total <= start + end; total += 1) {
    for (let s = Math.max(0, total - end); s <= Math.min(start, total); s += 1) {
      const glyphs = line.glyphs.slice(s, line.glyphs.length - (total - s));
      const found = characters({ ...line, glyphs }, count);
      if (found) return found;
    }
  }
  return null;
}

/** The line cut from a copy of the screenshot around it shrunk by `scale` (1: the screenshot itself). */
function scaledLine(image: RgbaImage, box: Box, scale: number, mode: GrayMode, runGap?: number): Line | null {
  const u = uiScale(image);
  if (scale === 1) return segmentLine(image, box, u, mode, runGap);
  const pad = Math.round(16 * u);
  const x0 = Math.max(0, Math.floor(box.x0) - pad);
  const y0 = Math.max(0, Math.floor(box.y0) - pad);
  const x1 = Math.min(image.width, Math.ceil(box.x1) + pad);
  const y1 = Math.min(image.height, Math.ceil(box.y1) + pad);
  const part: RgbaImage = { width: x1 - x0, height: y1 - y0, data: new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4) };
  for (let y = y0; y < y1; y += 1) part.data.set(image.data.subarray((y * image.width + x0) * 4, (y * image.width + x1) * 4), (y - y0) * part.width * 4);
  const width = Math.max(1, Math.round(part.width * scale));
  const height = Math.max(1, Math.round(part.height * scale));
  const rgb = resizeArea(part, width, height);
  const small: RgbaImage = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  for (let i = 0; i < width * height; i += 1) {
    small.data[i * 4] = rgb[i * 3];
    small.data[i * 4 + 1] = rgb[i * 3 + 1];
    small.data[i * 4 + 2] = rgb[i * 3 + 2];
    small.data[i * 4 + 3] = 255;
  }
  const sx = width / part.width;
  const sy = height / part.height;
  const scaled = { x0: (box.x0 - x0) * sx, y0: (box.y0 - y0) * sy, x1: (box.x1 - x0) * sx, y1: (box.y1 - y0) * sy };
  return segmentLine(small, { x0: Math.floor(scaled.x0), y0: Math.floor(scaled.y0), x1: Math.ceil(scaled.x1), y1: Math.ceil(scaled.y1) }, u * scale, mode, runGap);
}

/** A seeded generator (mulberry32), so training gives the same weights every time. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often a training picture gets a star: a bright dot behind the HUD text, which segmentation joins to the character. */
const STAR_RATE = 0.1;

/**
 * A character picture moved by up to a pixel and with its contrast changed, as the network sees it in training, and
 * now and then with a star on it (a dot of radius 1 to 2 pixels anywhere on the picture), so that a star inside a 0
 * does not make it an 8.
 */
function jitter(features: Float32Array, rand: () => number): Float32Array {
  const out = new Float32Array(features);
  const dx = Math.floor(rand() * 3) - 1;
  const dy = Math.floor(rand() * 3) - 1;
  const gain = 0.8 + 0.35 * rand();
  for (let y = 0; y < GLYPH_SIZE; y += 1) {
    for (let x = 0; x < GLYPH_SIZE; x += 1) {
      const sx = x - dx;
      const sy = y - dy;
      const v = sx >= 0 && sx < GLYPH_SIZE && sy >= 0 && sy < GLYPH_SIZE ? features[sy * GLYPH_SIZE + sx] : 0;
      out[y * GLYPH_SIZE + x] = Math.min(1, v * gain);
    }
  }
  if (rand() < STAR_RATE) {
    const cx = rand() * GLYPH_SIZE;
    const cy = rand() * GLYPH_SIZE;
    const r = 1 + rand();
    for (let y = Math.max(0, Math.floor(cy - r - 1)); y < Math.min(GLYPH_SIZE, cy + r + 1); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - r - 1)); x < Math.min(GLYPH_SIZE, cx + r + 1); x += 1) {
        const v = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));
        out[y * GLYPH_SIZE + x] = Math.max(out[y * GLYPH_SIZE + x], v);
      }
    }
  }
  return out;
}

/** Trains the network with Adam on softmax cross-entropy. */
function train(data: Sample[], classes: string): Recognizer {
  const rand = random(1);
  const sizes = [FEATURES, ...HIDDEN, classes.length];
  const layers = sizes.slice(1).map((outputs, l) => {
    const inputs = sizes[l];
    const limit = Math.sqrt(6 / (inputs + outputs));
    return {
      inputs,
      outputs,
      weights: Float32Array.from({ length: inputs * outputs }, () => (rand() * 2 - 1) * limit),
      biases: new Float32Array(outputs),
    };
  });
  const moments = layers.map((l) => ({
    mw: new Float32Array(l.weights.length), vw: new Float32Array(l.weights.length),
    mb: new Float32Array(l.biases.length), vb: new Float32Array(l.biases.length),
    gw: new Float32Array(l.weights.length), gb: new Float32Array(l.biases.length),
  }));
  const order = data.map((_, i) => i);
  let step = 0;
  for (let epoch = 0; epoch < EPOCHS; epoch += 1) {
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let start = 0; start < order.length; start += BATCH) {
      const batch = order.slice(start, start + BATCH);
      for (const m of moments) {
        m.gw.fill(0);
        m.gb.fill(0);
      }
      for (const k of batch) {
        // Forward.
        const acts: Float32Array[] = [jitter(data[k].features, rand)];
        layers.forEach((layer, l) => {
          const x = acts[l];
          const y = new Float32Array(layer.outputs);
          for (let o = 0; o < layer.outputs; o += 1) {
            let sum = layer.biases[o];
            const row = o * layer.inputs;
            for (let i = 0; i < layer.inputs; i += 1) sum += layer.weights[row + i] * x[i];
            y[o] = l < layers.length - 1 && sum < 0 ? 0 : sum;
          }
          acts.push(y);
        });
        const out = acts[acts.length - 1];
        let max = -Infinity;
        for (const v of out) max = Math.max(max, v);
        let sum = 0;
        const delta = new Float32Array(out.length);
        for (let o = 0; o < out.length; o += 1) sum += (delta[o] = Math.exp(out[o] - max));
        for (let o = 0; o < out.length; o += 1) delta[o] = delta[o] / sum - (o === data[k].label ? 1 : 0);
        // Backward.
        let d = delta;
        for (let l = layers.length - 1; l >= 0; l -= 1) {
          const layer = layers[l];
          const x = acts[l];
          const g = moments[l];
          const back = new Float32Array(layer.inputs);
          for (let o = 0; o < layer.outputs; o += 1) {
            const dv = d[o];
            if (dv === 0) continue;
            g.gb[o] += dv;
            const row = o * layer.inputs;
            for (let i = 0; i < layer.inputs; i += 1) {
              g.gw[row + i] += dv * x[i];
              back[i] += dv * layer.weights[row + i];
            }
          }
          if (l > 0) for (let i = 0; i < back.length; i += 1) if (x[i] <= 0) back[i] = 0;
          d = back;
        }
      }
      step += 1;
      const b1 = 0.9;
      const b2 = 0.999;
      const rate = (RATE * Math.sqrt(1 - b2 ** step)) / (1 - b1 ** step);
      layers.forEach((layer, l) => {
        const m = moments[l];
        const update = (p: Float32Array, grad: Float32Array, mm: Float32Array, vv: Float32Array) => {
          for (let i = 0; i < p.length; i += 1) {
            const gi = grad[i] / batch.length;
            mm[i] = b1 * mm[i] + (1 - b1) * gi;
            vv[i] = b2 * vv[i] + (1 - b2) * gi * gi;
            p[i] -= (rate * mm[i]) / (Math.sqrt(vv[i]) + 1e-8);
          }
        };
        update(layer.weights, m.gw, m.mw, m.vw);
        update(layer.biases, m.gb, m.mb, m.vb);
      });
    }
  }
  return { charset: classes, layers };
}

// Last, so that every constant above is set before the main thread or a worker uses it.
if (isMainThread) await main();
else {
  const { data, charset } = workerData as { data: Sample[]; charset: string };
  parentPort!.postMessage(train(data, charset));
}
