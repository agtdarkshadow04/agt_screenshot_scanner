import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { components } from './components';
import { adaptiveThreshold, colorMask, columnCounts, otsuLevel, rowCounts, runs, threshold, type BinaryImage } from './mask';
import { checkImage, clampBox, crop, resizeArea, scaleGray, toGray, uiScale, type GrayImage, type RgbaImage } from './rgba';

function image(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set([...pixel(x, y), 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function mask(rows: string[]): BinaryImage {
  const width = rows[0].length;
  const data = new Uint8Array(width * rows.length);
  rows.forEach((row, y) => [...row].forEach((c, x) => { data[y * width + x] = c === '#' ? 1 : 0; }));
  return { width, height: rows.length, data };
}

describe('RGBA helpers', () => {
  it('check that the data matches the size', () => {
    checkImage(image(2, 1, () => [0, 0, 0]));
    assert.throws(() => checkImage({ width: 2, height: 2, data: new Uint8ClampedArray(4) }), RangeError);
    assert.throws(() => checkImage({ width: 0, height: 0, data: new Uint8ClampedArray(0) }), RangeError);
  });

  it('scale the HUD by the smaller ratio to 1920 × 1080', () => {
    assert.equal(uiScale({ width: 1920, height: 1080 }), 1);
    assert.equal(uiScale({ width: 1920, height: 1200 }), 1);
    assert.equal(uiScale({ width: 2560, height: 1440 }), 4 / 3);
    assert.equal(uiScale({ width: 3840, height: 1080 }), 1);
  });

  it('clamp and crop boxes', () => {
    assert.deepEqual(clampBox({ x0: -5, y0: 2, x1: 50, y1: 3 }, 10, 10), { x0: 0, y0: 2, x1: 10, y1: 3 });
    const img = image(4, 3, (x, y) => [x * 10, y * 10, 0]);
    const part = crop(img, { x0: 1, y0: 1, x1: 3, y1: 3 });
    assert.equal(part.width, 2);
    assert.equal(part.height, 2);
    assert.deepEqual([...part.data.subarray(0, 4)], [10, 10, 0, 255]);
    assert.deepEqual([...part.data.subarray(12, 16)], [20, 20, 0, 255]);
  });

  it('turn colours into gray values', () => {
    const img = image(1, 1, () => [200, 100, 50]);
    assert.ok(Math.abs(toGray(img, 'luma').data[0] - (0.299 * 200 + 0.587 * 100 + 0.114 * 50)) < 1e-3);
    assert.equal(toGray(img, 'max').data[0], 200);
    assert.equal(toGray(img, 'r').data[0], 200);
    assert.equal(toGray(img, 'g').data[0], 100);
    assert.equal(toGray(img, 'b').data[0], 50);
    const part = toGray(image(4, 4, (x) => [x, x, x]), 'max', { x0: 2, y0: 0, x1: 4, y1: 1 });
    assert.deepEqual([part.width, part.height, ...part.data], [2, 1, 2, 3]);
  });

  it('shrink by averaging areas, and only shrink', () => {
    const img = image(4, 2, (x) => (x < 2 ? [0, 0, 0] : [255, 128, 4]));
    assert.deepEqual([...resizeArea(img, 2, 1)], [0, 0, 0, 255, 128, 4]);
    assert.deepEqual([...resizeArea(img, 1, 1)], [127.5, 64, 2]);
    assert.throws(() => resizeArea(img, 8, 2), RangeError);
  });

  it('scale gray images', () => {
    const gray: GrayImage = { width: 2, height: 2, data: Float32Array.from([10, 10, 10, 10]) };
    const big = scaleGray(gray, 2);
    assert.equal(big.width, 4);
    assert.equal(big.height, 4);
    assert.ok(big.data.every((v) => Math.abs(v - 10) < 1e-4));
  });
});

describe('masks', () => {
  it('find the Otsu level between two groups', () => {
    const gray: GrayImage = { width: 4, height: 1, data: Float32Array.from([10, 20, 200, 210]) };
    const level = otsuLevel(gray);
    assert.ok(level >= 20 && level < 200, String(level));
    assert.deepEqual([...threshold(gray, level).data], [0, 0, 1, 1]);
    assert.deepEqual([...threshold(gray, level, true).data], [1, 1, 0, 0]);
  });

  it('pick out text brighter than its surroundings, whatever the background', () => {
    const data = new Float32Array(40 * 5);
    for (let x = 0; x < 40; x += 1) for (let y = 0; y < 5; y += 1) data[y * 40 + x] = x < 20 ? 20 : 180;
    data[2 * 40 + 6] = 90;
    data[2 * 40 + 32] = 250;
    const out = adaptiveThreshold({ width: 40, height: 5, data }, 3, 30);
    // The bright side of the edge at x = 20 is brighter than its surroundings too; away from it only the two spots are.
    const on = [...out.data].flatMap((v, i) => (v && Math.abs((i % 40) - 20) > 3 ? [i] : []));
    assert.deepEqual(on, [2 * 40 + 6, 2 * 40 + 32]);
  });

  it('mask colours inside a box', () => {
    const img = image(4, 2, (x) => (x % 2 ? [250, 200, 0] : [0, 0, 0]));
    const out = colorMask(img, { x0: 1, y0: 0, x1: 4, y1: 1 }, (r, g, b) => r > 200 && g > 150 && b < 50);
    assert.deepEqual([out.width, out.height, ...out.data], [3, 1, 1, 0, 1]);
  });

  it('count pixels by column and row, and find runs', () => {
    const m = mask(['#..#', '##.#']);
    assert.deepEqual([...columnCounts(m)], [2, 1, 0, 2]);
    assert.deepEqual([...rowCounts(m)], [2, 3]);
    assert.deepEqual(runs([0, 2, 2, 0, 1, 3], 2), [[1, 3], [5, 6]]);
    assert.deepEqual(runs([], 1), []);
  });
});

describe('connected components', () => {
  const m = mask([
    '##...#',
    '#.....',
    '.#..##',
    '....##',
  ]);

  it('join diagonal neighbours with 8-connectivity', () => {
    const found = components(m).map(({ x0, y0, x1, y1, area }) => [x0, y0, x1, y1, area]);
    found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    assert.deepEqual(found, [[0, 0, 2, 3, 4], [4, 2, 6, 4, 4], [5, 0, 6, 1, 1]]);
  });

  it('keep them apart with 4-connectivity, and drop small ones', () => {
    assert.equal(components(m, { connectivity: 4 }).length, 4);
    assert.equal(components(m, { minArea: 2 }).length, 2);
  });
});
