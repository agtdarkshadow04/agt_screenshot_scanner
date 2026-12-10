// Dev tool: runs every landmark verifier on every uncropped corpus screenshot and prints, per true screen type, how
// many each verifier accepted, then the misses and the false accepts, and each verifier's median and slowest time with
// the slowest screenshot (bright scenes full of specks are the usual worst case). A verifier must accept no other type.
//   npx esbuild tools/detect/measure.ts --bundle --platform=node --format=esm --packages=external --outfile=.test-build/tools/measure.mjs
//   node .test-build/tools/measure.mjs <corpus dir> [type]
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { VERIFIERS } from '../../src/lib/detect/landmarks';
import type { ScreenType } from '../../src/lib/scanner';
import { decodeScreenshot } from '../../tests/corpus/decode';

interface Shot { path: string; screenType: ScreenType; setup: string; crop: boolean }

if (isMainThread) {
  const [dir, only] = process.argv.slice(2);
  const index = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as { screenshots: Shot[] };
  const shots = index.screenshots.filter((s) => !s.crop);
  const types = Object.keys(VERIFIERS).filter((t) => !only || t === only);
  const n = availableParallelism();
  const results: { path: string; screenType: string; setup: string; pass: string[]; ms: number; each: Record<string, number> }[] = [];
  await Promise.all(Array.from({ length: n }, (_, k) => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { dir, types, shots: shots.filter((_, i) => i % n === k) } });
    worker.on('message', (m) => results.push(m));
    worker.on('error', reject);
    worker.on('exit', () => resolve());
  })));
  const all = [...new Set(shots.map((s) => s.screenType))].sort();
  process.stdout.write(`${'true type'.padEnd(18)}${'n'.padStart(5)}  ${types.map((t) => t.slice(0, 10).padStart(11)).join('')}\n`);
  for (const t of all) {
    const rows = results.filter((r) => r.screenType === t);
    process.stdout.write(`${t.padEnd(18)}${String(rows.length).padStart(5)}  ${types.map((v) => String(rows.filter((r) => r.pass.includes(v)).length).padStart(11)).join('')}\n`);
  }
  for (const v of types) {
    const miss = results.filter((r) => r.screenType === v && !r.pass.includes(v));
    const wrong = results.filter((r) => r.screenType !== v && r.pass.includes(v));
    process.stdout.write(`\n${v}: ${miss.length} missed, ${wrong.length} false\n`);
    for (const r of wrong) process.stdout.write(`  FALSE ${r.path} (${r.screenType})\n`);
    for (const r of miss.slice(0, 25)) process.stdout.write(`  miss ${r.path} ${r.setup}\n`);
  }
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  process.stdout.write(`\nall verifiers per screenshot: median ${ms[ms.length >> 1].toFixed(0)} ms, max ${ms[ms.length - 1].toFixed(0)} ms\n`);
  for (const v of types) {
    const rows = [...results].sort((a, b) => a.each[v] - b.each[v]);
    const worst = rows[rows.length - 1];
    process.stdout.write(
      `  ${v.padEnd(18)} median ${rows[rows.length >> 1].each[v].toFixed(0).padStart(4)} ms, max ${worst.each[v].toFixed(0).padStart(4)} ms (${worst.path})\n`,
    );
  }
} else {
  const { dir, types, shots } = workerData as { dir: string; types: ScreenType[]; shots: Shot[] };
  for (const s of shots) {
    const image = decodeScreenshot(join(dir, s.path));
    const pass: ScreenType[] = [];
    const each: Record<string, number> = {};
    for (const t of types) {
      const t0 = performance.now();
      if (VERIFIERS[t]!(image) !== null) pass.push(t);
      each[t] = performance.now() - t0;
    }
    const ms = Object.values(each).reduce((a, b) => a + b, 0);
    parentPort!.postMessage({ path: s.path, screenType: s.screenType, setup: s.setup, pass, ms, each });
  }
}
