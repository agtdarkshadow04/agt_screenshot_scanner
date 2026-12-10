// `npm run test:corpus [-- --corpus <dir>] [-- --update]`: runs the reading pipeline over every test screenshot of
// the corpus checkout (default `corpus/`, at the commit in tests/corpus/corpus.lock), prints the report per setup,
// screen type and field, and fails on a missed target or a regression against tests/corpus/baseline.json
// (docs/PLAN.md §10). `--update` records the results as the new baseline.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { BASELINE_FILE, checkoutCommit, loadCases, lockedCommit } from './corpus';
import { decodeScreenshot } from './decode';
import { checkResults, formatReport, makeBaseline, runCase, type Baseline, type CaseResult } from './harness';

const { values } = parseArgs({ options: { corpus: { type: 'string', default: 'corpus' }, update: { type: 'boolean' } } });
const dir = values.corpus!;
const lock = lockedCommit();
const at = checkoutCommit(dir);
if (at !== lock) {
  process.stderr.write(
    `${dir} is ${at ? `at ${at}` : 'not a Git checkout'}; check out the corpus at ${lock} (tests/corpus/corpus.lock):\n` +
      `  git clone https://github.com/agtdarkshadow04/agt_screenshot_scanner_corpus.git ${dir} && git -C ${dir} checkout ${lock}\n`,
  );
  process.exit(2);
}

const cases = loadCases(dir);
const started = Date.now();
const results: CaseResult[] = cases.map((testCase) => runCase(testCase, decodeScreenshot(join(dir, testCase.path))));
process.stdout.write(`${formatReport(results)}\n\n${results.length} screenshots in ${((Date.now() - started) / 1000).toFixed(0)} s\n`);

if (values.update) {
  writeFileSync(BASELINE_FILE, `${JSON.stringify(makeBaseline(lock, results), null, 2)}\n`);
  process.stdout.write(`Recorded ${BASELINE_FILE}.\n`);
}
const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as Baseline;
const { failures, changes } = checkResults(results, baseline);
if (baseline.corpusCommit !== lock) failures.push(`${BASELINE_FILE} was recorded on ${baseline.corpusCommit}, not ${lock}`);
if (changes.length) failures.push(`${changes.length} result(s) differ from ${BASELINE_FILE}; record them with --update:`, ...changes.map((c) => `  ${c}`));
if (failures.length) {
  process.stderr.write(`\nFailed:\n${failures.map((f) => `- ${f}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write('Targets met, no regressions.\n');
