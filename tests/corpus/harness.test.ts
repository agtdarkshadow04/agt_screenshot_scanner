import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ScreenType } from '../../src/lib/scanner';
import {
  checkResults,
  formatReport,
  makeBaseline,
  runCase,
  summarize,
  type Baseline,
  type CaseResult,
  type FieldOutcome,
} from './harness';

const COMMIT = 'a'.repeat(40);
const image = { width: 2, height: 1, data: new Uint8Array(8) };

function result(path: string, type: CaseResult['type'], fields: Record<string, FieldOutcome['outcome'] | [FieldOutcome['outcome'], boolean] | [FieldOutcome['outcome'], boolean, true]>, screenType: ScreenType = 'galaxy-map', setup = 'pc'): CaseResult {
  return {
    path, setup, screenType, type,
    fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => {
      const [outcome, confirmed, hidden] = Array.isArray(v) ? v : [v, false];
      return [k, hidden ? { outcome, confirmed, hidden } : { outcome, confirmed }];
    })),
  };
}

const empty: Baseline = { corpusCommit: COMMIT, fillRate: {}, screenshots: {} };

describe('corpus harness', () => {
  it('runs the pipeline, asks for the type and reports every expected field missing', () => {
    const r = runCase(
      { path: 'g/s/galaxy-map-1.jpg', setup: 'pc', screenType: 'galaxy-map', expected: { name: 'X', water: true, unreadable: ['region'], note: 'n' } },
      image,
    );
    assert.equal(r.type, 'asked');
    assert.deepEqual(r.fields, { name: { outcome: 'missing', confirmed: false }, water: { outcome: 'missing', confirmed: false } });
  });

  it('sums outcomes per setup, screen type and field, and the required screens\' fill', () => {
    const [s] = summarize([
      result('a', 'correct', { name: 'correct', water: 'missing' }),
      result('b', 'asked', { name: ['wrong', true] }),
      result('c', 'asked', { discoverer: 'correct' }, 'analysis-visor'),
    ]);
    assert.deepEqual(s.detection, { correct: 1, asked: 2, wrong: 0 });
    assert.deepEqual(s.fields['galaxy-map'].name, { correct: 1, wrong: 1, missing: 0, confirmedWrong: 1 });
    assert.equal(s.read, 3);
    assert.equal(s.wrong, 1);
    assert.equal(s.requiredExpected, 3);
    assert.equal(s.requiredFilled, 2);
    const [hidden] = summarize([result('h', 'asked', { name: 'missing', region: ['wrong', false, true] })]);
    assert.equal(hidden.wrong, 1);
    assert.equal(hidden.requiredExpected, 1);
    assert.equal(hidden.requiredFilled, 0);
    assert.match(formatReport([result('a', 'correct', { name: 'correct' })]), /name +correct +1 +wrong +0 +missing +0/);
  });

  it('fails a wrong type, a wrong confirmed value and too many wrong values', () => {
    const correct = Array.from({ length: 300 }, (_, i) => result(`ok${i}`, 'asked', { name: 'correct' }));
    assert.deepEqual(checkResults([...correct, result('w', 'asked', { name: 'wrong' })], makeBaseline(COMMIT, [...correct, result('w', 'asked', { name: 'wrong' })])).failures, []);
    const twoWrong = [...correct, result('w1', 'asked', { name: 'wrong' }), result('w2', 'asked', { name: 'wrong' })];
    assert.match(checkResults(twoWrong, makeBaseline(COMMIT, twoWrong)).failures.join(), /2 of 302 read values wrong/);
    assert.match(checkResults([result('t', 'wrong', {})], empty).failures.join(), /wrong type/);
    assert.match(checkResults([result('c', 'asked', { name: ['wrong', true] })], empty).failures.join(), /confirmed value/);
    // A subset (rates: false) still fails these two, but not on its rates.
    assert.match(checkResults([result('t', 'wrong', {})], empty, { rates: false }).failures.join(), /wrong type/);
    assert.match(checkResults([result('c', 'asked', { name: ['wrong', true] })], empty, { rates: false }).failures.join(), /confirmed value/);
    assert.deepEqual(checkResults(twoWrong, makeBaseline(COMMIT, twoWrong), { rates: false }).failures, []);
  });

  it('fails a fill rate only once it has reached its target and falls below it', () => {
    const filled = Array.from({ length: 50 }, (_, i) => result(`f${i}`, 'asked', { name: 'correct' }));
    const fewer = [...filled.slice(0, 48), result('f48', 'asked', { name: 'missing' }), result('f49', 'asked', { name: 'missing' })];
    assert.equal(makeBaseline(COMMIT, filled).fillRate.pc, 1);
    assert.match(checkResults(fewer, makeBaseline(COMMIT, filled)).failures.join(), /fell to 96\.0%/);
    const low = { ...makeBaseline(COMMIT, fewer) };
    assert.deepEqual(checkResults(fewer, low).failures, []);
    assert.deepEqual(checkResults(fewer, makeBaseline(COMMIT, filled), { rates: false }).failures.filter((f) => /fell/.test(f)), []);
  });

  it('fails what the baseline read correctly and now does not, and lists what must be recorded', () => {
    const before = makeBaseline(COMMIT, [result('a', 'correct', { name: 'correct', region: 'wrong' })]);
    assert.deepEqual(before.screenshots.a, { type: 'correct', correct: ['name'], filled: ['name', 'region'] });
    const worse = checkResults([result('a', 'asked', { name: 'missing', region: 'wrong' })], before, { rates: false });
    assert.deepEqual(worse.failures, []);
    assert.deepEqual(worse.regressions, ['a: type correct → asked', 'a: name was read correctly, now missing']);
    const better = checkResults([result('a', 'correct', { name: 'correct', region: 'correct' }), result('b', 'asked', { name: 'wrong' })], before);
    assert.deepEqual(better.changes, ['a: region now correct', 'b: name now filled']);
    assert.deepEqual(checkResults([result('a', 'correct', { name: 'correct', region: 'missing' })], before).changes, ['a: region no longer filled']);
  });

  it('lists baseline entries no longer in a full run as changes, but not in a subset', () => {
    const before = makeBaseline(COMMIT, [result('a', 'correct', {}), result('gone', 'correct', {})]);
    assert.deepEqual(checkResults([result('a', 'correct', {})], before).changes, ['gone: in the baseline but no longer a test screenshot']);
    assert.deepEqual(checkResults([result('a', 'correct', {})], before, { rates: false }).changes, []);
  });

  it('leaves screenshots that were asked and read nothing out of the baseline', () => {
    assert.deepEqual(makeBaseline(COMMIT, [result('a', 'asked', { name: 'missing' })]).screenshots, {});
  });
});
