// Runs the reading pipeline on the committed fixtures (tests/fixtures/screens/, docs/PLAN.md §10): the same checks as
// `npm run test:corpus`, against the same baseline, without the corpus checkout.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { scanScreenshot, type ScreenType } from '../../src/lib/scanner';
import { classifyLine } from '../../src/lib/recognizer/decode';
import { coreGalaxyTexts, coreLineBox, lineIn, photoGalaxyBox, photoGalaxyTexts, readGalaxy } from '../../src/lib/recognizer/galaxy';
import { CONFLICT_LEVELS, ECONOMIES, GALAXIES, LIFEFORMS, WEALTH_LEVELS } from '../../src/lib/vocabulary';
import { uiScale } from '../../src/lib/image/rgba';
import {
  findPanelRule, listEntries, panelLineBox, PANEL_LINES, readLifeform, readList, readTrade, tradePatterns, type PanelLine,
} from '../../src/lib/recognizer/panel';
import { segmentLine } from '../../src/lib/recognizer/segment';
import { discoveriesLayout } from '../../src/lib/recognizer/discoveries';

const PANEL_FIELDS = [
  'selected', 'stellarClass', 'water', 'dissonant', 'dominantLifeform', 'economy', 'wealth', 'sellPercent', 'buyPercent', 'conflict',
] as const;
const DISCOVERIES_FIELDS = ['name', 'planets', 'moons', 'planetNames', 'moonNames'] as const;
import { BASELINE_FILE, loadRecognizer, loadTemplates, lockedCommit } from './corpus';
import { decodeScreenshot } from './decode';
import { checkResults, runCase, type Baseline, type Case, type ExpectedEntry } from './harness';

const DIR = 'tests/fixtures/screens';
const fixtures = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8')) as {
  corpusCommit: string;
  screenshots: { path: string; setup: string; screenType: ScreenType; sha256: string; expected: ExpectedEntry }[];
};
const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as Baseline;

describe('screenshot fixtures', () => {
  it('come from the locked corpus commit', () => {
    assert.equal(fixtures.corpusCommit, lockedCommit());
    assert.equal(baseline.corpusCommit, lockedCommit());
  });

  it('cover every setup and screen type of the corpus test', () => {
    const covered = new Set(fixtures.screenshots.map((s) => `${s.setup} ${s.screenType}`));
    assert.equal(covered.size, 17);
  });

  it('decode to RGBA at their full size', () => {
    for (const shot of fixtures.screenshots) {
      const image = decodeScreenshot(join(DIR, shot.path));
      assert.equal(image.data.length, image.width * image.height * 4, shot.path);
      assert.ok(image.width >= 1000 && image.height >= 700, shot.path);
    }
  });

  it('read as the baseline records, with no wrong type and no wrong value', () => {
    const reading = { templates: loadTemplates(), recognizer: loadRecognizer() };
    const results = fixtures.screenshots.map((shot) => {
      const testCase: Case = { path: shot.path, setup: shot.setup, screenType: shot.screenType, expected: shot.expected };
      return runCase(testCase, decodeScreenshot(join(DIR, shot.path)), reading);
    });
    for (const result of results) {
      assert.notEqual(result.type, 'wrong', result.path);
      for (const [field, outcome] of Object.entries(result.fields)) assert.notEqual(outcome.outcome, 'wrong', `${result.path} ${field}`);
    }
    const { failures, regressions, changes } = checkResults(results, baseline, { rates: false });
    assert.deepEqual(failures, []);
    assert.deepEqual(regressions, []);
    assert.deepEqual(changes, []);
  });

  it('read the portal address and the coordinates, and leave them missing without the templates', () => {
    const templates = loadTemplates();
    const located = fixtures.screenshots.filter((s) => s.screenType === 'photo-mode' || s.screenType === 'signal-booster');
    assert.ok(located.length >= 4);
    for (const shot of located) {
      const image = decodeScreenshot(join(DIR, shot.path));
      const field = shot.screenType === 'photo-mode' ? 'portalAddress' : 'coordinates';
      assert.equal(scanScreenshot(image, { templates }).fields[field]?.value, shot.expected[field], shot.path);
      assert.deepEqual(scanScreenshot(image).fields, {}, shot.path);
    }
  });

  it('read the galaxy and the core distance, and leave them missing without the recognizer', () => {
    const recognizer = loadRecognizer();
    const texts = fixtures.screenshots.filter((s) => s.screenType === 'photo-mode' || s.screenType === 'galaxy-map');
    let read = 0;
    for (const shot of texts) {
      const image = decodeScreenshot(join(DIR, shot.path));
      const { fields } = scanScreenshot(image, { recognizer });
      for (const field of ['galaxy', 'coreDistanceLy'] as const) {
        if (fields[field] === undefined) continue;
        assert.equal(fields[field].value, shot.expected[field], `${shot.path} ${field}`);
        read += 1;
      }
      assert.equal(scanScreenshot(image).fields.galaxy, undefined, shot.path);
      assert.equal(scanScreenshot(image).fields.coreDistanceLy, undefined, shot.path);
    }
    assert.ok(read >= 14, `${read} read`);
  });

  it('read no galaxy once their own is taken out of the list', () => {
    const recognizer = loadRecognizer();
    let lines = 0;
    for (const shot of fixtures.screenshots) {
      if (shot.screenType !== 'photo-mode' && shot.screenType !== 'galaxy-map') continue;
      const image = decodeScreenshot(join(DIR, shot.path));
      const anchors = scanScreenshot(image).landmarks?.anchors ?? {};
      const [box, texts] = shot.screenType === 'photo-mode'
        ? [photoGalaxyBox(image, Array.from({ length: 12 }, (_, i) => anchors[`glyph${i}`]).filter((b) => !!b)), photoGalaxyTexts]
        : [anchors.core ? coreLineBox(image, anchors.core) : null, coreGalaxyTexts];
      const line = lineIn(image, box);
      if (!line?.glyphs.length) continue;
      lines += 1;
      const others = GALAXIES.filter((g) => g !== shot.expected.galaxy);
      assert.equal(readGalaxy(classifyLine(recognizer, line), texts, others), null, shot.path);
    }
    assert.ok(lines >= 8, `${lines} lines`);
  });

  it('read the galaxy map panel, never a wrong value, and no closed-list value once their own is taken out', () => {
    const recognizer = loadRecognizer();
    const maps = fixtures.screenshots.filter((s) => s.screenType === 'galaxy-map');
    let read = 0;
    for (const shot of maps) {
      const image = decodeScreenshot(join(DIR, shot.path));
      const { fields } = scanScreenshot(image, { recognizer });
      for (const field of PANEL_FIELDS) {
        if (fields[field] === undefined) continue;
        assert.deepEqual(fields[field].value, shot.expected[field], `${shot.path} ${field}`);
        read += 1;
      }
      const rule = findPanelRule(image);
      if (!rule) continue;
      const line = (kind: PanelLine) => {
        const cut = segmentLine(image, panelLineBox(image, rule, kind), uiScale(image), PANEL_LINES[kind].mode);
        return cut?.glyphs.length ? classifyLine(recognizer, cut) : null;
      };
      const others = (list: readonly string[], field: string) => list.filter((v) => v !== shot.expected[field]);
      const race = line('race');
      if (race) assert.equal(readLifeform(race, others(LIFEFORMS, 'dominantLifeform')), null, shot.path);
      const economy = line('economy');
      if (economy) assert.equal(readList(economy, listEntries(others(ECONOMIES, 'economy'))), null, shot.path);
      const conflict = line('conflict');
      if (conflict) assert.equal(readList(conflict, listEntries(others(CONFLICT_LEVELS, 'conflict'))), null, shot.path);
      for (const trade of [line('trade'), line('tradeHigh')]) {
        if (!trade) continue;
        const reading = readTrade(trade, tradePatterns([...others(ECONOMIES, 'economy'), null], [...others(WEALTH_LEVELS, 'wealth'), null]));
        assert.equal(reading.economy, undefined, shot.path);
        assert.equal(reading.wealth, undefined, shot.path);
      }
    }
    assert.ok(read >= maps.length * 5, `${read} read`);
  });

  it('find the discoveries page\'s rows and read its fields, never a wrong value', () => {
    const recognizer = loadRecognizer();
    const pages = fixtures.screenshots.filter((s) => s.screenType === 'discoveries');
    let read = 0;
    for (const shot of pages) {
      const image = decodeScreenshot(join(DIR, shot.path));
      const layout = discoveriesLayout(image);
      const { planets, moons } = shot.expected as { planets: number; moons: number };
      // The system, then a row with the right icon for each of its planets and moons.
      assert.ok(layout?.system, shot.path);
      assert.equal(layout.system.scrolling, !shot.expected.name, shot.path);
      assert.equal(layout.bodies.length, planets + moons, shot.path);
      assert.equal(layout.bodies.filter((b) => b.kind === 'moon').length, moons, shot.path);
      assert.equal(layout.bodies.filter((b) => b.kind === 'planet').length, planets, shot.path);
      const { fields } = scanScreenshot(image, { recognizer });
      for (const field of DISCOVERIES_FIELDS) {
        if (fields[field] === undefined) continue;
        assert.deepEqual(fields[field].value, shot.expected[field], `${shot.path} ${field}`);
        read += 1;
      }
    }
    // Most pages' counts; names only where every character is strong.
    assert.ok(read >= pages.length * 1.5, `${read} read`);
  });

  it('are the corpus files as recorded, listed once each', () => {
    const paths = fixtures.screenshots.map((s) => s.path);
    assert.equal(new Set(paths).size, paths.length);
    for (const shot of fixtures.screenshots) {
      assert.equal(createHash('sha256').update(readFileSync(join(DIR, shot.path))).digest('hex'), shot.sha256, shot.path);
    }
  });
});
