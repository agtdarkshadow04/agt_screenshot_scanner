import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { coordinatesToPortal, isCoordinates, isPortalAddress, portalToCoordinates, sameSystem } from './address';
import { HEX_THRESHOLDS } from './coordinates';
import { PORTAL_THRESHOLDS } from './glyphs';
import { fieldStatus, HEX_CHARS, matchWindow, parseTemplates, sampleWindow, unitVector, type TemplateSet } from './templates';

describe('address conversion', () => {
  it('converts Almgaen both ways (docs/PLAN.md §3)', () => {
    assert.equal(portalToCoordinates('10A1F3545C3E'), '043D:0072:0D44:00A1');
    assert.equal(coordinatesToPortal('043D:0072:0D44:00A1', 1), '10A1F3545C3E');
    assert.equal(coordinatesToPortal('043D:0072:0D44:00A1'), '00A1F3545C3E');
    assert.ok(sameSystem('00A1F3545C3E', '043D:0072:0D44:00A1'));
    assert.ok(!sameSystem('00A1F3545C3E', '043D:0072:0D44:00A2'));
  });

  it('wraps each axis around the centre of the galaxy', () => {
    assert.equal(portalToCoordinates('0000000000000'.slice(1)), '07FF:007F:07FF:0000');
    assert.equal(coordinatesToPortal('0000:0000:0000:0000'), '000081801801');
    assert.equal(coordinatesToPortal('0FFF:00FF:0FFF:0FFF', 15), 'FFFF80800800');
  });

  it('round-trips every address', () => {
    for (let i = 0; i < 2000; i += 1) {
      const portal = Array.from({ length: 12 }, (_, k) => HEX_CHARS[(i * 7 + k * 13 + ((i * k) % 11)) % 16]).join('');
      const coordinates = portalToCoordinates(portal)!;
      assert.ok(isCoordinates(coordinates), coordinates);
      assert.equal(coordinatesToPortal(coordinates, parseInt(portal[0], 16)), portal);
    }
  });

  it('rejects malformed values and coordinates outside the region ranges (§6)', () => {
    assert.ok(isPortalAddress('10A1F3545C3E'));
    for (const bad of ['10a1f3545c3e', '10A1F3545C3', '10A1F3545C3E0', '10A1 F3545C3E']) {
      assert.ok(!isPortalAddress(bad), bad);
      assert.equal(portalToCoordinates(bad), null, bad);
    }
    for (const bad of ['043D:0072:0D44:10A1', '043D:0172:0D44:00A1', '143D:0072:0D44:00A1', '043D:0072:1D44:00A1', '043D:0072:0D44', '043d:0072:0d44:00a1']) {
      assert.ok(!isCoordinates(bad), bad);
      assert.equal(coordinatesToPortal(bad), null, bad);
    }
    assert.equal(coordinatesToPortal('043D:0072:0D44:00A1', 16), null);
    assert.equal(coordinatesToPortal('043D:0072:0D44:00A1', -1), null);
  });
});

/** Sixteen noise patterns (a fixed LCG), which no small shift turns into one another. */
function noise(width: number, height: number): Float32Array[] {
  let seed = 12345;
  return [...HEX_CHARS].map(() =>
    Float32Array.from({ length: width * height }, () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % 256;
    }),
  );
}

describe('template matching', () => {
  it('scores the template the window shows, at its offset, with a margin', () => {
    const bitmaps = noise(16, 8);
    const set: TemplateSet = { chars: HEX_CHARS, width: 16, height: 8, shift: 2, vectors: bitmaps.map(unitVector) };
    const ww = 20;
    const window = new Float32Array(ww * 12).fill(50);
    // Character 3, drawn one unit right and one down of the centre, at half contrast.
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 16; x += 1) window[(y + 2 + 1) * ww + x + 2 + 1] = 20 + bitmaps[3][y * 16 + x] / 2;
    const match = matchWindow(window, set);
    assert.equal(match.char, '3');
    assert.ok(match.score > 0.99, String(match.score));
    assert.ok(match.margin > 0.5, String(match.margin));
  });

  it('gives a flat window no character it could pass with', () => {
    const match = matchWindow(new Float32Array(20 * 12).fill(90), { chars: HEX_CHARS, width: 16, height: 8, shift: 2, vectors: noise(16, 8).map(unitVector) });
    assert.equal(match.score, 0);
    assert.equal(fieldStatus([match], PORTAL_THRESHOLDS), null);
  });

  it('leaves a field missing when any character is unsure, and confirms only when all are sure', () => {
    const sure = { char: '1', score: 0.95, margin: 0.3 };
    assert.equal(fieldStatus(Array(12).fill(sure), PORTAL_THRESHOLDS), 'confirmed');
    assert.equal(fieldStatus([...Array(11).fill(sure), { char: '2', score: 0.78, margin: 0.3 }], PORTAL_THRESHOLDS), 'read');
    assert.equal(fieldStatus([...Array(11).fill(sure), { char: '2', score: 0.95, margin: 0.01 }], PORTAL_THRESHOLDS), null);
    assert.equal(fieldStatus([...Array(15).fill(sure), { char: '2', score: 0.6, margin: 0.3 }], HEX_THRESHOLDS), null);
    assert.equal(fieldStatus([], HEX_THRESHOLDS), null);
  });

  it('samples a window at one pixel per unit by area', () => {
    const gray = { width: 8, height: 8, data: Float32Array.from({ length: 64 }, (_, i) => i % 8) };
    // u = 2: each output pixel averages 2 × 2 source pixels; columns 0–1 average 0.5, 2–3 average 2.5, …
    assert.deepEqual(Array.from(sampleWindow(gray, 4, 4, 2, 4, 1)), [0.5, 2.5, 4.5, 6.5]);
    // Outside the image counts as 0.
    assert.deepEqual(Array.from(sampleWindow(gray, 0, 4, 2, 2, 1)), [0, 0.5]);
  });
});

describe('templates.json', () => {
  const file = JSON.parse(readFileSync('public/glyphs/templates.json', 'utf8'));

  it('holds 16 portal glyphs and 16 coordinate characters of the readers\' sizes', () => {
    const templates = parseTemplates(file);
    assert.deepEqual([templates.portal.width, templates.portal.height, templates.portal.shift], [30, 30, 3]);
    assert.deepEqual([templates.hex.width, templates.hex.height, templates.hex.shift], [12, 16, 2]);
    for (const set of [templates.portal, templates.hex]) {
      assert.equal(set.vectors.length, 16);
      // Every template is told apart from every other.
      for (let a = 0; a < 16; a += 1) {
        for (let b = a + 1; b < 16; b += 1) {
          const same = set.vectors[a].reduce((sum, v, i) => sum + v * set.vectors[b][i], 0);
          assert.ok(same < 0.9, `${set.chars[a]} ${set.chars[b]} ${same}`);
        }
      }
    }
  });

  it('is refused when malformed', () => {
    assert.throws(() => parseTemplates(null), /version/);
    assert.throws(() => parseTemplates({ ...file, version: 2 }), /version/);
    assert.throws(() => parseTemplates({ ...file, hex: { ...file.hex, templates: { ...file.hex.templates, F: undefined } } }), /template for F/);
    assert.throws(() => parseTemplates({ ...file, portal: { ...file.portal, templates: { ...file.portal.templates, '7': Buffer.alloc(29 * 30).toString('base64') } } }), /7 has the wrong size/);
    assert.throws(() => parseTemplates({ ...file, portal: { ...file.portal, shift: -1 } }), /valid size/);
    assert.throws(() => parseTemplates({ ...file, hex: { ...file.hex, width: 0 } }), /valid size/);
    // A set of another size than the reader's window parses as bitmaps but could never score: it is refused.
    const wider = Buffer.alloc(14 * 16).toString('base64');
    const resized = Object.fromEntries(HEX_CHARS.split('').map((c) => [c, wider]));
    assert.throws(() => parseTemplates({ ...file, hex: { ...file.hex, width: 14, templates: resized } }), /not the reader's 12 × 16/);
    assert.throws(() => parseTemplates({ ...file, hex: { ...file.hex, shift: 3 } }), /not the reader's/);
  });

  const IMPORTS_TEMPLATES = /(\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"][^'"]*templates\.json(\?[^'"]*)?['"]/;

  it('recognizes every way of importing it', () => {
    for (const line of [
      "import t from '../../../public/glyphs/templates.json';",
      "import t from '../../../public/glyphs/templates.json?raw';",
      "import url from '/glyphs/templates.json?url';",
      "const t = await import('../../public/glyphs/templates.json');",
      "import '../../public/glyphs/templates.json?inline';",
      "const t = require('../../public/glyphs/templates.json');",
    ]) assert.match(line, IMPORTS_TEMPLATES, line);
    assert.doesNotMatch("const response = await fetch('/glyphs/templates.json');", IMPORTS_TEMPLATES);
  });

  it('is never imported into src/ (AGENTS.md, Licensing)', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
    for (const path of files('src').filter((p) => /\.(ts|tsx)$/.test(p) && !p.endsWith('.test.ts'))) {
      // Any import of the file (static, dynamic or require, with or without a Vite query such as ?raw or ?url);
      // fetching it at run time is how the app loads it.
      assert.doesNotMatch(readFileSync(path, 'utf8'), IMPORTS_TEMPLATES, path);
    }
  });
});
