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
import { resizeArea, uiScale, type Box, type RgbaImage } from '../../src/lib/image/rgba';
import { classifyLine, matchText } from '../../src/lib/recognizer/decode';
import {
  coreGalaxyTexts,
  coreLineBox,
  distanceText,
  GALAXY_TEXT,
  lineIn,
  photoGalaxyBox,
  photoGalaxyTexts,
  readDistance,
  readGalaxy,
  type TextReading,
} from '../../src/lib/recognizer/galaxy';
import { FEATURES, GLYPH_SIZE, segmentLine, type Line } from '../../src/lib/recognizer/segment';
import { modelSize, PAIR, parseRecognizer, type ModelManifest, type Recognizer } from '../../src/lib/recognizer/model';
import { GALAXIES } from '../../src/lib/vocabulary';
import { checkoutCommit, lockedCommit } from '../../tests/corpus/corpus';
import { decodeScreenshot } from '../../tests/corpus/decode';

const OUT_DIR = 'public/recognizer';
const FOLDS = 5;
const HIDDEN = [96, 64];
const EPOCHS = 30;
const BATCH = 32;
const RATE = 0.002;
/** The line at its own size and smaller, as on smaller screens or HUD scales. */
const SCALES = [1, 0.8, 0.62];
const LICENCE =
  'CC0 1.0 for the contributors\' rights in the screenshots it was trained on (public/recognizer/LICENSE). The game ' +
  'font is Hello Games\' (No Man\'s Sky). Trained on the agt_screenshot_scanner_corpus screenshots by tools/train/.';

interface Field {
  name: string;
  screenType: string;
  field: string;
  /** The line's box in the screenshot, as the reader finds it. */
  box: (image: RgbaImage) => Box | null;
  /** The texts the line may show for the expected value. */
  texts: (value: unknown) => string[] | null;
  /** The reader on a classified line. */
  read: (line: ReturnType<typeof classifyLine>) => TextReading<unknown> | null;
  /** For a closed list: the reader with the expected value left out of the list, which must read nothing. */
  readUnknown?: (line: ReturnType<typeof classifyLine>, value: unknown) => TextReading<unknown> | null;
}

const galaxyOf = (v: unknown) => (typeof v === 'string' ? v : null);
const FIELDS: Field[] = [
  {
    name: 'photo-mode galaxy',
    screenType: 'photo-mode',
    field: 'galaxy',
    box: (image) => {
      const cells = glyphStrip(image);
      return cells && photoGalaxyBox(image, cells);
    },
    texts: (v) => (galaxyOf(v) ? photoGalaxyTexts(v as string) : null),
    read: (line) => readGalaxy(line, photoGalaxyTexts),
    readUnknown: (line, value) => readGalaxy(line, photoGalaxyTexts, GALAXIES.filter((g) => g !== value)),
  },
  {
    name: 'galaxy-map galaxy',
    screenType: 'galaxy-map',
    field: 'galaxy',
    box: (image) => {
      const icon = galaxyIcon(image);
      return icon && coreLineBox(image, icon.core);
    },
    texts: (v) => (galaxyOf(v) ? coreGalaxyTexts(v as string) : null),
    read: (line) => readGalaxy(line, coreGalaxyTexts),
    readUnknown: (line, value) => readGalaxy(line, coreGalaxyTexts, GALAXIES.filter((g) => g !== value)),
  },
  {
    name: 'galaxy-map coreDistanceLy',
    screenType: 'galaxy-map',
    field: 'coreDistanceLy',
    box: (image) => {
      const icon = galaxyIcon(image);
      return icon && coreLineBox(image, icon.distance);
    },
    texts: (v) => (typeof v === 'number' ? [distanceText(v)] : null),
    read: (line) => readDistance(line),
  },
];

interface Sample { system: string; label: number; features: Float32Array }

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0); // Code units: the same order in every locale.
interface Example { field: Field; system: string; path: string; value: unknown; line: Line | null }

if (isMainThread) await main();
else {
  const { data, charset } = workerData as { data: Sample[]; charset: string };
  parentPort!.postMessage(train(data, charset));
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
  const labelled: { system: string; text: string; pictures: Float32Array[]; pairs: Float32Array[] }[] = [];
  const shots = index.screenshots.filter((s) => s.use.includes('train') && FIELDS.some((f) => f.screenType === s.screenType));
  for (const shot of shots.sort((a, b) => byCode(a.path, b.path))) {
    const system = posix.dirname(shot.path);
    const expected = JSON.parse(readFileSync(join(dir, system, 'expected.json'), 'utf8')).screenshots[posix.basename(shot.path)];
    const fields = FIELDS.filter((f) => f.screenType === shot.screenType && expected?.[f.field] !== undefined);
    if (!fields.length) continue;
    const image = decodeScreenshot(join(dir, shot.path));
    for (const field of fields) {
      const value = expected[field.field];
      if (field.field === 'galaxy' && !GALAXIES.includes(value)) throw new Error(`${shot.path}: ${value} is not in GALAXIES`);
      const box = field.box(image);
      const texts = field.texts(value) ?? [];
      examples.push({ field, system, path: shot.path, value, line: lineIn(image, box) });
      if (!box) continue;
      for (const scale of SCALES) {
        const line = scaledLine(image, box, scale);
        const cut = line && texts.map((t) => characters(line, t.replace(/ /g, '').length)).find((p) => p);
        const text = cut && texts.find((t) => t.replace(/ /g, '').length === cut.pictures.length);
        if (cut && text) labelled.push({ system, text: text.replace(/ /g, ''), ...cut });
      }
    }
  }
  const charset = [...new Set(labelled.flatMap((l) => [...l.text]))].sort(byCode).join('') + PAIR;
  const samples: Sample[] = labelled.flatMap(({ system, text, pictures, pairs }) => [
    ...pictures.map((features, i) => ({ system, label: charset.indexOf(text[i]), features })),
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
      const c = counts.get(e.field.name) ?? { confirmed: 0, read: 0, missing: 0, wrong: 0 };
      counts.set(e.field.name, c);
      const classified = e.line && classifyLine(model, e.line);
      const reading = classified && e.field.read(classified);
      const unknown = classified && e.field.readUnknown?.(classified, e.value);
      if (unknown) {
        unknowns += 1;
        wrongs.push(`  read without its value in the list: ${e.path} ${e.field.field} ${String(e.value)} read ${String(unknown.value)} (${unknown.status})`);
      }
      if (process.env.TRAIN_DEBUG && !reading) {
        const texts = e.field.texts(e.value) ?? [];
        const why = !e.line ? 'no line' : texts.map((t) => {
          const m = matchText(classified!, t);
          return `${t}: ${m ? `w ${m.weakest.toFixed(3)} s ${m.score.toFixed(1)}` : `no fit (${e.line!.glyphs.length} chars)`}`;
        }).join('; ');
        process.stdout.write(`  missing: ${e.path} ${e.field.field} ${why}\n`);
      }
      if (!reading) c.missing += 1;
      else if (reading.value !== e.value) {
        c.wrong += 1;
        wrongs.push(`  wrong: ${e.path} ${e.field.field} ${String(e.value)} read ${String(reading.value)} (${reading.status})`);
      } else c[reading.status] += 1;
    }
  }
  if (process.env.TRAIN_CACHE) {
    // For tuning the decode without retraining: the held-out lines and the folds' models.
    const lines = examples.map((e) => ({ field: e.field.name, system: e.system, path: e.path, value: e.value, line: e.line, fold: fold.get(e.system) }));
    writeFileSync(process.env.TRAIN_CACHE, serialize({ lines, models }));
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

/** The line cut from a copy of the screenshot around it shrunk by `scale` (1: the screenshot itself). */
function scaledLine(image: RgbaImage, box: Box, scale: number): Line | null {
  const u = uiScale(image);
  if (scale === 1) return segmentLine(image, box, u, GALAXY_TEXT);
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
  return segmentLine(small, { x0: Math.floor(scaled.x0), y0: Math.floor(scaled.y0), x1: Math.ceil(scaled.x1), y1: Math.ceil(scaled.y1) }, u * scale, GALAXY_TEXT);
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

/** A character picture moved by up to a pixel and with its contrast changed, as the network sees it in training. */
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
