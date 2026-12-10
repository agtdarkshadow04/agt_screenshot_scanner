// Screen type detection on the committed fixtures (tests/fixtures/screens/): the landmarks keep it from ever naming
// the wrong type, and a type the player chose is still checked.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { decodeScreenshot } from '../../../tests/corpus/decode';
import { crop, type RgbaImage } from '../image/rgba';
import { SCREEN_TYPES, type ScreenType } from '../screenTypes';
import model from './classifierModel.json';
import { classify, loadClassifier, type ClassifierModel } from './classifier';
import { detectScreen, MIN_SIZE } from './detect';
import { findLandmarks, textLines, VERIFIERS } from './landmarks';
import { FEATURES, thumbnailFeatures } from './thumbnail';

const DIR = 'tests/fixtures/screens';
const fixtures = (JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8')) as {
  corpusCommit: string;
  screenshots: { path: string; screenType: ScreenType }[];
}).screenshots.map((shot) => ({ ...shot, image: decodeScreenshot(join(DIR, shot.path)) as RgbaImage }));

function blank(width: number, height: number, value = 0): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) };
}

describe('the classifier', () => {
  it('is trained on the locked corpus for every screen type', () => {
    const m = model as ClassifierModel;
    assert.equal(m.corpusCommit, readFileSync('tests/corpus/corpus.lock', 'utf8').trim());
    assert.deepEqual([...m.types].sort(), [...SCREEN_TYPES].sort());
    const loaded = loadClassifier(m);
    assert.equal(loaded.weights.length, SCREEN_TYPES.length * FEATURES.length);
  });

  it('refuses a model that does not fit', () => {
    const m = model as ClassifierModel;
    assert.throws(() => loadClassifier({ ...m, version: 2 as 1 }));
    assert.throws(() => loadClassifier({ ...m, bias: m.bias.slice(1) }));
    assert.throws(() => loadClassifier({ ...m, types: [...m.types.slice(1), 'menu' as ScreenType] }));
  });

  it('gives a probability to every type, most likely first, summing to one', () => {
    const ranked = classify(thumbnailFeatures(blank(1920, 1080, 30)));
    assert.equal(ranked.length, SCREEN_TYPES.length);
    for (let i = 1; i < ranked.length; i += 1) assert.ok(ranked[i - 1].probability >= ranked[i].probability);
    assert.ok(Math.abs(ranked.reduce((sum, r) => sum + r.probability, 0) - 1) < 1e-6);
  });

  // The fixtures are part of the training set (docs/PLAN.md §5): this checks the model file, not how it generalizes.
  it('ranks each fixture’s type first', () => {
    for (const shot of fixtures) {
      assert.equal(classify(thumbnailFeatures(shot.image))[0].screenType, shot.screenType, shot.path);
    }
  });
});

describe('screen type detection', () => {
  it('confirms each fixture’s type, or asks, and never names another', () => {
    let confirmed = 0;
    for (const shot of fixtures) {
      const { screenType, landmarks } = detectScreen(shot.image);
      if (screenType === null) {
        assert.equal(landmarks, null, shot.path);
        continue;
      }
      assert.equal(detectScreen(shot.image).confirmed, true, shot.path);
      assert.equal(screenType, shot.screenType, shot.path);
      assert.equal(landmarks?.screenType, screenType, shot.path);
      confirmed += 1;
    }
    const verifiable = fixtures.filter((s) => VERIFIERS[s.screenType]).length;
    assert.ok(confirmed >= verifiable - 1, `${confirmed} of ${verifiable}`);
  });

  it('never confirms a type without a landmark check', () => {
    for (const shot of fixtures.filter((s) => !VERIFIERS[s.screenType])) {
      assert.equal(detectScreen(shot.image).screenType, null, shot.path);
    }
  });

  it('keeps a type the player chose, confirmed only by its own landmarks', () => {
    for (const shot of fixtures) {
      for (const type of Object.keys(VERIFIERS) as ScreenType[]) {
        if (type === shot.screenType) continue;
        assert.equal(findLandmarks(shot.image, type), null, `${shot.path} as ${type}`);
        assert.deepEqual(detectScreen(shot.image, type), { screenType: type, confirmed: false, landmarks: null }, `${shot.path} as ${type}`);
      }
      const own = detectScreen(shot.image, shot.screenType);
      assert.equal(own.screenType, shot.screenType, shot.path);
      assert.equal(own.confirmed, own.landmarks !== null, shot.path);
      if (VERIFIERS[shot.screenType]) assert.equal(own.confirmed, detectScreen(shot.image).screenType !== null, shot.path);
    }
  });

  it('keeps a chosen type that has no verifier, unconfirmed', () => {
    const shot = fixtures.find((s) => s.screenType === 'discoveries');
    assert.ok(shot);
    for (const type of ['trade-terminal', 'system-view'] as const) {
      assert.deepEqual(detectScreen(shot.image, type), { screenType: type, confirmed: false, landmarks: null });
    }
  });

  it('asks for blank and small images, and keeps a chosen type unconfirmed', () => {
    assert.equal(detectScreen(blank(1920, 1080)).screenType, null);
    assert.equal(detectScreen(blank(1920, 1080, 255)).screenType, null);
    const shot = fixtures.find((s) => s.screenType === 'discoveries');
    assert.ok(shot);
    const small = crop(shot.image, { x0: 0, y0: 0, x1: MIN_SIZE.width - 1, y1: MIN_SIZE.height });
    assert.equal(detectScreen(small).screenType, null);
    assert.deepEqual(detectScreen(small, 'discoveries'), { screenType: 'discoveries', confirmed: false, landmarks: null });
  });
});

describe('text lines', () => {
  it('stay fast on a scene of specks that each start a line', () => {
    // 2560 × 1440 at 4/3 HUD units: a 3 × 4 px speck every 20 px across and 7 px down, about 26,000 marks, none
    // close enough to the next to join it.
    const width = 2560;
    const height = 1440;
    const data = new Uint8Array(width * height);
    for (let y = 0; y + 4 < height; y += 7) {
      for (let x = 0; x + 3 < width; x += 20) {
        for (let dy = 0; dy < 4; dy += 1) data.fill(1, (y + dy) * width + x, (y + dy) * width + x + 3);
      }
    }
    const started = performance.now();
    assert.deepEqual(textLines({ width, height, data }, 4 / 3), []);
    assert.ok(performance.now() - started < 500, `${(performance.now() - started).toFixed(0)} ms`);
  });

  it('join marks in a row and keep separate rows apart', () => {
    const width = 200;
    const height = 60;
    const data = new Uint8Array(width * height);
    const mark = (x: number, y: number) => { for (let dy = 0; dy < 8; dy += 1) data.fill(1, (y + dy) * width + x, (y + dy) * width + x + 4); };
    for (let x = 10; x < 100; x += 8) mark(x, 5);
    for (let x = 10; x < 60; x += 8) mark(x, 40);
    mark(150, 5);
    const lines = textLines({ width, height, data }, 1).map(({ x0, y0, x1, y1, marks }) => [x0, y0, x1, y1, marks]);
    assert.deepEqual(lines, [[10, 5, 102, 13, 12], [10, 40, 62, 48, 7]]);
  });
});
