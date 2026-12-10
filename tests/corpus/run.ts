// `npm run test:corpus [-- --corpus <dir>] [-- --update]`: runs the reading pipeline over every test screenshot of
// the corpus checkout (default `corpus/`, at the commit in tests/corpus/corpus.lock), prints the report per setup,
// screen type and field, and fails on a missed target or a regression against tests/corpus/baseline.json
// (docs/PLAN.md §10). `--update` records the results as the new baseline, but only when no target is missed and
// nothing is worse than the recorded baseline; `--accept-regressions` records them over regressions too (for a lock
// move whose expected values changed, never to hide a pipeline change that reads less).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { BASELINE_FILE, checkoutCommit, loadCases, loadRecognizer, loadTemplates, lockedCommit } from './corpus';
import { decodeScreenshot } from './decode';
import { checkResults, formatReport, makeBaseline, runCase, type Baseline, type CaseResult } from './harness';

const { values } = parseArgs({ options: {
  corpus: { type: 'string', default: 'corpus' },
  update: { type: 'boolean' },
  'accept-regressions': { type: 'boolean' },
} });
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
const reading = { templates: loadTemplates(), recognizer: loadRecognizer() };
const results: CaseResult[] = cases.map((testCase) => runCase(testCase, decodeScreenshot(join(dir, testCase.path)), reading));
process.stdout.write(`${formatReport(results)}\n\n${results.length} screenshots in ${((Date.now() - started) / 1000).toFixed(0)} s\n`);

const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as Baseline;
const { failures, regressions, changes } = checkResults(results, baseline);
const list = (items: string[]) => items.map((f) => `- ${f}`).join('\n');
if (values.update) {
  // Compared with the baseline being replaced, so --update never records a regression unseen.
  const refused = [...failures, ...(values['accept-regressions'] ? [] : regressions)];
  if (refused.length) {
    process.stderr.write(
      `\nNot recorded:\n${list(refused)}\n` +
        (failures.length ? '' : 'Pass --accept-regressions to record them anyway (a lock move whose expected values changed).\n'),
    );
    process.exit(1);
  }
  writeFileSync(BASELINE_FILE, `${JSON.stringify(makeBaseline(lock, results), null, 2)}\n`);
  if (regressions.length) process.stdout.write(`Accepted regressions:\n${list(regressions)}\n`);
  process.stdout.write(`Recorded ${BASELINE_FILE} (${changes.length} change(s)).\n`);
  process.exit(0);
}
if (baseline.corpusCommit !== lock) failures.push(`${BASELINE_FILE} was recorded on ${baseline.corpusCommit}, not ${lock}`);
failures.push(...regressions);
if (changes.length) failures.push(`${changes.length} result(s) differ from ${BASELINE_FILE}; record them with --update:`, ...changes.map((c) => `  ${c}`));
if (failures.length) {
  process.stderr.write(`\nFailed:\n${list(failures)}\n`);
  process.exit(1);
}
process.stdout.write('Targets met, no regressions.\n');
