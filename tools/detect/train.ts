// Dev tool: trains the screen type classifier (docs/PLAN.md §5, step 2) on every uncropped screenshot of the corpus
// checkout and writes src/lib/detect/classifierModel.json. Deterministic: the same corpus commit gives the same model.
//   npm run train:classifier -- [--corpus <dir>]
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { ClassifierModel } from '../../src/lib/detect/classifier';
import { FEATURES, thumbnailFeatures } from '../../src/lib/detect/thumbnail';
import { SCREEN_TYPES, type ScreenType } from '../../src/lib/scanner';
import { checkoutCommit, lockedCommit } from '../../tests/corpus/corpus';
import { decodeScreenshot } from '../../tests/corpus/decode';

const OUT = 'src/lib/detect/classifierModel.json';
const ITERATIONS = 400;
const RATE = 0.5;
const L2 = 1e-3;

interface Shot { path: string; screenType: ScreenType; crop: boolean }

if (isMainThread) {
  const { values } = parseArgs({ options: { corpus: { type: 'string', default: 'corpus' } } });
  const dir = values.corpus!;
  const lock = lockedCommit();
  if (checkoutCommit(dir) !== lock) throw new Error(`${dir} must be a checkout of the corpus at ${lock}`);
  const index = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as { screenshots: Shot[] };
  const shots = index.screenshots.filter((s) => !s.crop).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)); // Code units: the same order in every locale.
  const features: Float32Array[] = new Array(shots.length);
  const n = availableParallelism();
  await Promise.all(Array.from({ length: n }, (_, k) => new Promise<void>((resolve, reject) => {
    const mine = shots.map((s, i) => ({ i, path: s.path })).filter(({ i }) => i % n === k);
    const worker = new Worker(new URL(import.meta.url), { workerData: { dir, mine } });
    worker.on('message', ({ i, f }: { i: number; f: Float32Array }) => (features[i] = f));
    worker.on('error', reject);
    worker.on('exit', () => resolve());
  })));
  const types = SCREEN_TYPES.filter((t) => shots.some((s) => s.screenType === t));
  const labels = shots.map((s) => types.indexOf(s.screenType));
  const { weights, bias } = train(features, labels, types.length);
  const bytes = new Uint8Array(weights.length * 4);
  const view = new DataView(bytes.buffer);
  weights.forEach((w, i) => view.setFloat32(i * 4, w, true));
  const model: ClassifierModel = {
    version: 1,
    corpusCommit: lock,
    features: FEATURES.length,
    types,
    weights: Buffer.from(bytes).toString('base64'),
    bias: Array.from(bias, (b) => Number(b.toPrecision(8))),
  };
  writeFileSync(OUT, `${JSON.stringify(model, null, 2)}\n`);
  process.stdout.write(`Trained on ${shots.length} screenshots; wrote ${OUT}.\n`);
} else {
  const { dir, mine } = workerData as { dir: string; mine: { i: number; path: string }[] };
  for (const { i, path } of mine) parentPort!.postMessage({ i, f: thumbnailFeatures(decodeScreenshot(join(dir, path))) });
}

/**
 * Softmax regression by full-batch gradient descent on standardized features, each class weighted by the inverse
 * of its size; the standardization is folded into the weights it returns.
 */
function train(x: Float32Array[], y: number[], k: number): { weights: Float32Array; bias: Float64Array } {
  const n = x.length;
  const d = x[0].length;
  const mean = new Float64Array(d);
  const sd = new Float64Array(d);
  for (const row of x) for (let i = 0; i < d; i += 1) mean[i] += row[i] / n;
  for (const row of x) for (let i = 0; i < d; i += 1) sd[i] += (row[i] - mean[i]) ** 2 / n;
  for (let i = 0; i < d; i += 1) sd[i] = Math.sqrt(sd[i]) + 1e-3;
  const z = x.map((row) => Float64Array.from(row, (v, i) => (v - mean[i]) / sd[i]));
  const counts = new Float64Array(k);
  for (const c of y) counts[c] += 1;
  const sampleWeight = y.map((c) => 1 / counts[c]);
  const scale = n / sampleWeight.reduce((a, b) => a + b, 0);
  const w = new Float64Array(k * d);
  const b = new Float64Array(k);
  const p = new Float64Array(k);
  for (let it = 0; it < ITERATIONS; it += 1) {
    const gw = new Float64Array(k * d);
    const gb = new Float64Array(k);
    for (let s = 0; s < n; s += 1) {
      const row = z[s];
      let max = -Infinity;
      for (let c = 0; c < k; c += 1) {
        let v = b[c];
        for (let i = 0; i < d; i += 1) v += w[c * d + i] * row[i];
        p[c] = v;
        if (v > max) max = v;
      }
      let total = 0;
      for (let c = 0; c < k; c += 1) total += (p[c] = Math.exp(p[c] - max));
      for (let c = 0; c < k; c += 1) {
        const g = ((p[c] / total - (c === y[s] ? 1 : 0)) * sampleWeight[s] * scale) / n;
        if (g === 0) continue;
        gb[c] += g;
        for (let i = 0; i < d; i += 1) gw[c * d + i] += g * row[i];
      }
    }
    for (let i = 0; i < k * d; i += 1) w[i] -= RATE * (gw[i] + L2 * w[i]);
    for (let c = 0; c < k; c += 1) b[c] -= RATE * gb[c];
  }
  const weights = new Float32Array(k * d);
  const bias = new Float64Array(k);
  for (let c = 0; c < k; c += 1) {
    bias[c] = b[c];
    for (let i = 0; i < d; i += 1) {
      weights[c * d + i] = w[c * d + i] / sd[i];
      bias[c] -= (w[c * d + i] * mean[i]) / sd[i];
    }
  }
  return { weights, bias };
}
