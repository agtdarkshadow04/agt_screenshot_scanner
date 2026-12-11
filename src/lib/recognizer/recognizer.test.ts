import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { RgbaImage } from '../image/rgba';
import { CONFLICT_LEVELS, ECONOMIES, GALAXIES, LIFEFORMS, PECULIARITIES, SPECTRAL_CLASSES, WEALTH_LEVELS } from '../vocabulary';
import { chooseText, classifyLine, matchPattern, matchText, readFormat } from './decode';
import { coreGalaxyTexts, distanceText, photoGalaxyTexts, readDistance, readGalaxy, textStatus } from './galaxy';
import { readCounts, readDiscoveries } from './discoveries';
import { nameRule, readName, sliceLine, xHeight } from './names';
import { readLifeform, readSelected, readStellar, readTrade, tradePatterns } from './panel';
import { classify, modelSize, PAIR, parseRecognizer, type ModelManifest, type Recognizer } from './model';
import { FEATURES, GLYPH_SIZE, segmentLine, type Line } from './segment';

/** A model whose output for a character picture is the class marked by its first inputs (one-hot, `glyph()`). */
function echoModel(charset: string): Recognizer {
  const c = charset.length;
  const weights = new Float32Array(c * FEATURES);
  for (let o = 0; o < c; o += 1) weights[o * FEATURES + o] = 12;
  return { charset, layers: [{ inputs: FEATURES, outputs: c, weights, biases: new Float32Array(c) }] };
}

/** A segmented character whose picture's first inputs say which class it is (for `echoModel`). */
function glyph(classIndex: number, { height = 1, gap = 0.1 } = {}): Line['glyphs'][number] {
  const features = new Float32Array(FEATURES);
  features[classIndex] = 1;
  features[GLYPH_SIZE * GLYPH_SIZE + 1] = height;
  return { box: { x0: 0, y0: 0, x1: 1, y1: 1 }, gapBefore: gap, features, dotted: false };
}

const CHARSET = "%'(),-./0123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const model = echoModel(CHARSET);
const lineOf = (text: string): Line => ({ capHeight: 10, glyphs: [...text].map((ch, i) => glyph(CHARSET.indexOf(ch), { gap: i ? 0.1 : Infinity })) });
/** How tall a character stands in the game's font, in cap heights: lowercase letters without ascenders are shorter. */
const heightOf = (ch: string) => (/[acegijm-suvwxyz]/.test(ch) ? 0.75 : 1);
/**
 * A line of words: a gap of half a cap height before each word, letter gaps inside them. Each character is as tall as
 * in `shown`'s place, when given: a line the network reads in another case than its letters' heights show.
 */
const wordsOf = (text: string, shown = text): Line => {
  const glyphs: Line['glyphs'] = [];
  let gap = Infinity;
  [...text].forEach((ch, i) => {
    if (ch === ' ') gap = 0.5;
    else {
      glyphs.push(glyph(CHARSET.indexOf(ch), { gap, height: heightOf(shown[i]) }));
      gap = 0.1;
    }
  });
  return { capHeight: 10, glyphs };
};
/** The same line with every I and l drawn as the one stroke they share in the game's font. */
function strokes(text: string): Line {
  const line = wordsOf(text);
  for (const g of line.glyphs) {
    if (g.features[CHARSET.indexOf('I')] || g.features[CHARSET.indexOf('l')]) {
      g.features[CHARSET.indexOf('I')] = 0.5;
      g.features[CHARSET.indexOf('l')] = 0.5;
    }
  }
  return line;
}
/** A line whose character at `at` is a speck (small in both directions), as a minus sign is. */
function specked(text: string, at: number): Line {
  const line = lineOf(text);
  line.glyphs[at].features[GLYPH_SIZE * GLYPH_SIZE + 1] = 0.1;
  return line;
}

describe('text recognizer', () => {
  it('parses a manifest and its weights, and refuses ones that do not fit', () => {
    const manifest: ModelManifest = { version: 1, glyphSize: GLYPH_SIZE, inputs: FEATURES, layers: [4, 3], charset: 'abc', sha256: '', licence: '' };
    const bytes = new Uint8Array(modelSize(FEATURES, [4, 3]) * 4);
    new DataView(bytes.buffer).setFloat32(0, 1.5, true);
    const r = parseRecognizer(manifest, bytes);
    assert.equal(r.layers[0].weights[0], 1.5);
    assert.deepEqual(r.layers.map((l) => [l.inputs, l.outputs]), [[FEATURES, 4], [4, 3]]);
    assert.equal(classify(r, new Float32Array(FEATURES)).reduce((a, b) => a + b, 0).toFixed(5), '1.00000');
    assert.throws(() => parseRecognizer({ ...manifest, version: 2 }, bytes), /version 1/);
    assert.throws(() => parseRecognizer({ ...manifest, inputs: 10 }, bytes), /features/);
    assert.throws(() => parseRecognizer({ ...manifest, charset: 'ab' }, bytes), /character set/);
    assert.throws(() => parseRecognizer({ ...manifest, charset: 'aab' }, bytes), /character set/);
    assert.equal(parseRecognizer({ ...manifest, charset: 'a\u{1F600}b' }, bytes).charset, 'a\u{1F600}b');
    assert.throws(() => parseRecognizer(manifest, bytes.subarray(4)), /wrong size/);
  });

  it('ships a model that parses, matches its SHA-256 and knows the characters of every closed list and format', () => {
    const manifest = JSON.parse(readFileSync('public/recognizer/model.json', 'utf8')) as ModelManifest;
    const bytes = readFileSync('public/recognizer/model.bin');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
    const r = parseRecognizer(manifest, bytes);
    const texts = [
      ...GALAXIES.flatMap((g) => [...photoGalaxyTexts(g), ...coreGalaxyTexts(g)]), distanceText(1234567),
      ...LIFEFORMS, ...ECONOMIES, ...WEALTH_LEVELS, ...CONFLICT_LEVELS, ...SPECTRAL_CLASSES, ...PECULIARITIES,
      '0123456789 (Abandoned) (Current Location) (Visited) Water Dissonant - Data Unavailable - // Sell: % Buy: -.',
    ];
    for (const ch of new Set(texts.join('').replace(/ /g, ''))) assert.ok(r.charset.includes(ch), ch);
  });

  it('never bundles the model: nothing under src/ imports it', () => {
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
    const imports = /(\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"][^'"]*model\.(json|bin)(\?[^'"]*)?['"]/;
    for (const file of files('src').filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'))) {
      assert.ok(!imports.test(readFileSync(file, 'utf8')), file);
    }
  });

  it('matches texts to a line, reading touching characters as two and skipping set-apart marks at the ends', () => {
    const line = classifyLine(model, lineOf('Hyades'));
    assert.ok(matchText(line, 'Hyades')!.weakest > 0.99);
    assert.equal(matchText(line, 'Hyade'), null);
    assert.ok(matchText(line, 'Hyadex')!.weakest < 0.01);
    // "xy" segmented as one character, offered split.
    const xy = lineOf('Galax');
    xy.glyphs[4] = { ...xy.glyphs[4], halves: [glyph(CHARSET.indexOf('x')).features, glyph(CHARSET.indexOf('y')).features] };
    assert.ok(matchText(classifyLine(model, xy), 'Galaxy')!.weakest > 0.99);
    // A star after the text: skipped when set apart, not when it touches the text.
    const star = lineOf('Lyc');
    star.glyphs[2] = glyph(CHARSET.indexOf('c'), { gap: 1, height: 0.2 });
    assert.ok(matchText(classifyLine(model, star), 'Ly'));
    const close = lineOf('Lyc');
    assert.equal(matchText(classifyLine(model, close), 'Ly'), null);
  });

  it('matches patterns of words and character slots, with each slot read on the best alignment', () => {
    const line = classifyLine(model, lineOf('Sell:53.9%Buy:-29.7%'));
    const digits = { chars: '0123456789', min: 1, max: 3 };
    const digit = { chars: '0123456789', min: 1, max: 1 };
    const match = matchPattern(line, ['Sell:', digits, '.', digit, '%Buy:-', digits, '.', digit, '%']);
    assert.deepEqual(match?.parts.map((p) => p.text), ['Sell:', '53', '.', '9', '%Buy:-', '29', '.', '7', '%']);
    assert.ok(match!.weakest > 0.99);
    // Too many characters for a slot, or a different word: only weak alignments; too few positions: none.
    assert.ok(matchPattern(line, ['Sell:', digit, '.', digit, '%Buy:-', digits, '.', digit, '%'])!.weakest < 0.01);
    assert.ok(matchPattern(line, ['Sell:', digits, '.', digit, '%Buy:', digits, '.', digit, '%'])!.weakest < 0.01);
    assert.equal(matchPattern(line, ['Sell:', digit, '.', digit, '%']), null);
    // A touching pair split across a word and a slot.
    const pair = lineOf('LY25');
    pair.glyphs.splice(1, 2, { ...pair.glyphs[1], halves: [glyph(CHARSET.indexOf('Y')).features, glyph(CHARSET.indexOf('2')).features] });
    assert.deepEqual(matchPattern(classifyLine(model, pair), ['LY', { chars: '0123456789', min: 2, max: 3 }])?.parts.map((p) => p.text), ['LY', '25']);
    // A speck inside the line is left out, unless specks are characters there (a minus sign).
    const minus = classifyLine(model, specked('Buy:-29', 4));
    assert.deepEqual(matchPattern(minus, ['Buy:', digits])?.parts.map((p) => p.text), ['Buy:', '29']);
    assert.ok(matchPattern(minus, ['Buy:', digits], { specks: false })!.weakest < 0.01);
    assert.ok(matchPattern(minus, ['Buy:-', digits], { specks: false })!.weakest > 0.99);
  });

  it('reads the galaxy map panel\'s lines, and nothing that is not in their lists', () => {
    assert.deepEqual(readSelected(classifyLine(model, lineOf("AGTVy'keen(Visited)"))), { value: 'visited', status: 'confirmed' });
    assert.equal(readSelected(classifyLine(model, lineOf("AGTVy'keen(Visited)")), ['current']), null);
    assert.deepEqual(readStellar(classifyLine(model, lineOf('25LY//G5pf//Dissonant'))), {
      stellarClass: { value: 'G5pf', status: 'confirmed' },
      water: { value: false, status: 'confirmed' },
      dissonant: { value: true, status: 'confirmed' },
    });
    assert.deepEqual(readStellar(classifyLine(model, lineOf('A5//Water'))), {});
    assert.deepEqual(readLifeform(classifyLine(model, lineOf('Korvax(Abandoned)'))), { value: 'Korvax', status: 'confirmed' });
    assert.equal(readLifeform(classifyLine(model, lineOf('Korvax')), ['Gek']), null);
    assert.deepEqual(readTrade(classifyLine(model, lineOf('Mercantile//Sell:53.9%Buy:-29.7%//Comfortable'))), {
      economy: { value: 'Mercantile', status: 'confirmed' },
      wealth: { value: 'Comfortable', status: 'confirmed' },
      sellPercent: { value: 53.9, status: 'confirmed' },
      buyPercent: { value: -29.7, status: 'confirmed' },
    });
    assert.deepEqual(readTrade(classifyLine(model, lineOf('-DataUnavailable-//Sell:79.5%Buy:-19.3%//'))), {
      sellPercent: { value: 79.5, status: 'confirmed' },
      buyPercent: { value: -19.3, status: 'confirmed' },
    });
    assert.deepEqual(readTrade(classifyLine(model, lineOf('Mercantile//Sell:53.9%Buy:29.7%//Comfortable'))).buyPercent, { value: 29.7, status: 'confirmed' });
    const text = 'Mercantile//Sell:53.9%Buy:-29.7%//Comfortable';
    assert.deepEqual(readTrade(classifyLine(model, specked(text, text.indexOf('-')))).buyPercent, { value: -29.7, status: 'confirmed' });
    // A digit taken for the colon before it: that number is not read, and the line's sign is no longer confirmed.
    const noColon = readTrade(classifyLine(model, lineOf('Mercantile//Sell66.3%Buy:-29.7%//Comfortable')));
    assert.equal(noColon.sellPercent, undefined);
    assert.deepEqual(noColon.buyPercent, { value: -29.7, status: 'read' });
    // A class whose own character is unlikely, even with a wide margin over the others, is not read.
    const weak = lineOf('G5//Water');
    weak.glyphs[1].features[CHARSET.indexOf('5')] = 0.4;
    weak.glyphs[1].features[CHARSET.indexOf('x')] = 0.6;
    const weakRead = readStellar(classifyLine(model, weak));
    assert.equal(weakRead.stellarClass, undefined);
    assert.deepEqual(weakRead.water?.value, true);
    // The same on a visited system's line, whose class comes after its distance.
    const far = lineOf('25LY//G5pf//Dissonant');
    far.glyphs[7].features[CHARSET.indexOf('5')] = 0.45; // About 0.2, and still a margin over the other digits.
    far.glyphs[7].features[CHARSET.indexOf('x')] = 0.55;
    const farRead = readStellar(classifyLine(model, far));
    assert.equal(farRead.stellarClass, undefined);
    assert.deepEqual(farRead.dissonant?.value, true);
    // A wealth level outside the list reads no wealth.
    const noComfort = tradePatterns(['Mercantile', null], ['Balanced', null]);
    assert.equal(readTrade(classifyLine(model, lineOf('Mercantile//Sell:53.9%Buy:-29.7%//Comfortable')), noComfort).wealth, undefined);
  });

  it('reads names as free text, with their spaces, I or l by the name rule and the case by height', () => {
    assert.deepEqual(readName(classifyLine(model, wordsOf('AGT Ibata 17/G8')))?.value, 'AGT Ibata 17/G8');
    assert.equal(readName(classifyLine(model, wordsOf('AGT Ibata 17/G8')))?.status, 'confirmed');
    for (const name of ['Iliangel', 'AGT Ahtima XVIII HTF', 'Gaapo I19', 'Ibai 29/I9', 'Lulu04223', 'Bolli Prime', 'Doggy DCLXIV']) {
      assert.equal(readName(classifyLine(model, strokes(name)))?.value, name);
    }
    assert.equal(nameRule('\u0001lo \u0001\u0001\u0001 Ka\u0001'), 'Ilo III Kal');
    // A capital that is its lowercase letter made larger (C, O, S, V, W, X, Z) is told by its height, whichever case
    // the network reads: against the line's x-height letters, or its capitals and digits where it has none.
    for (const [read, shown] of [
      ['Dadrafh-HeXam OkSo VI', 'Dadrafh-Hexam Okso VI'],
      ['JOSO 26/I9', 'Joso 26/I9'],
      ['LOSS', 'Loss'],
      ['soguma-Toc', 'Soguma-Toc'],
      ['Dex vI', 'Dex VI'],
      ['Doggy DCLXIv', 'Doggy DCLXIV'],
      ['opoll', 'Opoll'],
    ]) {
      assert.equal(readName(classifyLine(model, wordsOf(read, shown)))?.value, shown);
    }
    // An i or j whose dot is joined to it stands as tall as a capital, and tells nothing about the x-height.
    const dotted = wordsOf('wiki', 'Wiki');
    for (const at of [1, 3]) {
      dotted.glyphs[at].features[GLYPH_SIZE * GLYPH_SIZE + 1] = 1;
      dotted.glyphs[at].dotted = true;
    }
    assert.equal(readName(classifyLine(model, dotted))?.value, 'Wiki');
    // A stroke broken near its top may look dotted: it stays an I or an l unless the network reads an i.
    const broken = wordsOf('Ruhll A23');
    broken.glyphs[4].dotted = true;
    assert.equal(readName(classifyLine(model, broken))?.value, 'Ruhll A23');
    // A stroke is an i when it is short, and an I or an l when it is tall and one mark, whichever the network reads.
    for (const [read, shown] of [
      ['Nubri Viii', 'Nubri VIII'],
      ['Kumbi XViii', 'Kumbi XVIII'],
      ['MIddlese', 'Middlese'],
      ['Ruhll A23', 'Ruhil A23'],
      ['Iiiangel', 'Iliangel'],
    ]) {
      assert.equal(readName(classifyLine(model, wordsOf(read, shown)))?.value, shown);
    }
    // A tall stroke the network reads as an i, where the marks are unknown (a half), stays unread.
    const half = wordsOf('Kumbi X');
    half.glyphs.push({ ...glyph(-1), halves: [glyph(CHARSET.indexOf('V')).features, glyph(CHARSET.indexOf('i')).features] });
    assert.equal(readName(classifyLine(model, half)), null);
    assert.equal(readName(classifyLine(model, half), { read: { weakest: 0, mean: 0, margin: 0 }, confirmed: { weakest: 1, mean: 0, margin: 0 } })?.value, 'Kumbi XVI');
    // Where no other character tells the x-height, the network's case stands.
    assert.equal(readName(classifyLine(model, wordsOf('ZOO')))?.value, 'ZOO');
    assert.equal(readName(classifyLine(model, wordsOf('zoo')))?.value, 'zoo');
    assert.equal(xHeight([['a', 0.75], ['A', 1], ['n', 0.75]]), 0.75);
    assert.equal(xHeight([['O', 1], ['-', 0.4]]), null);
    // The gap after a narrow 1 or beside a slash is never a space, and never unsure either.
    assert.equal(readName(classifyLine(model, wordsOf('Ibata 1 7 /G8')))?.value, 'Ibata 17/G8');
    const narrow = wordsOf('Ibata 17/G8');
    narrow.glyphs[6].gapBefore = 0.3;
    narrow.glyphs[7].gapBefore = 0.3;
    assert.equal(readName(classifyLine(model, narrow))?.value, 'Ibata 17/G8');
    assert.equal(readName(classifyLine(model, wordsOf('Saoton R1 3')))?.value, 'Saoton R13');
    // Two touching characters, offered split and unlike any one character, read as two.
    const pair = wordsOf('Ruleshupr');
    pair.glyphs.splice(7, 2, { ...glyph(-1), halves: [glyph(CHARSET.indexOf('p')).features, glyph(CHARSET.indexOf('r')).features] });
    assert.equal(readName(classifyLine(model, pair))?.value, 'Ruleshupr');
    // A mark the network finds likelier two touching characters than one stays in doubt, even when every name
    // character it might be is weaker still: "rn" read whole is not a confident "m".
    const paired = echoModel(CHARSET + PAIR);
    const plain = classifyLine(paired, wordsOf('Turner'));
    const turner = {
      ...plain,
      units: [
        ...plain.units.slice(0, 3),
        {
          whole: Object.assign(new Float32Array(CHARSET.length + 1), { [CHARSET.indexOf('m')]: 0.4, [CHARSET.length]: 0.6 }),
          halves: [plain.units[3].whole, plain.units[4].whole] as [Float32Array, Float32Array],
        },
        ...plain.units.slice(5),
      ],
      glyphs: [
        ...plain.glyphs.slice(0, 3),
        { ...plain.glyphs[3], halves: [plain.glyphs[3].features, plain.glyphs[4].features] as [Float32Array, Float32Array] },
        ...plain.glyphs.slice(5),
      ],
    };
    assert.equal(readName(turner)?.value, 'Turner');
    // A mark read confidently as one t but as wide as two touching ones is two: its halves, or no name at all.
    const touching = (halves: boolean) => {
      const line = wordsOf('Eanett');
      const tt = glyph(CHARSET.indexOf('t'));
      tt.features[GLYPH_SIZE * GLYPH_SIZE] = 1.14;
      const t = glyph(CHARSET.indexOf('t')).features;
      line.glyphs.splice(4, 2, { ...tt, gapBefore: 0.1, ...(halves ? { halves: [t, t] as [Float32Array, Float32Array] } : {}) });
      return readName(classifyLine(model, line))?.value ?? null;
    };
    assert.equal(touching(true), 'Eanett');
    assert.equal(touching(false), null);
    // Three touching letters split in two: a half still too wide for its letter leaves the name unread.
    const three = wordsOf('Eanettl');
    const ttl = glyph(CHARSET.indexOf('t'));
    ttl.features[GLYPH_SIZE * GLYPH_SIZE] = 1.5;
    const wideT = glyph(CHARSET.indexOf('t')).features;
    wideT[GLYPH_SIZE * GLYPH_SIZE] = 0.9;
    three.glyphs.splice(4, 3, { ...ttl, gapBefore: 0.1, halves: [glyph(CHARSET.indexOf('t')).features, wideT] });
    assert.equal(readName(classifyLine(model, three)), null);
    // An apostrophe or a full stop wider than a stem is not one.
    const apostrophe = (width: number) => {
      const line = wordsOf("Ka'sa");
      line.glyphs[2].features[GLYPH_SIZE * GLYPH_SIZE] = width;
      return readName(classifyLine(model, line))?.value ?? null;
    };
    assert.deepEqual([apostrophe(0.2), apostrophe(0.5)], ["Ka'sa", null]);
    // A weak character: read below the confirmation threshold, nothing below the reading one.
    const weak = (p: number) => {
      const line = classifyLine(model, wordsOf('Uzenu'));
      const whole = new Float32Array(line.units[2].whole.length);
      whole[CHARSET.indexOf('e')] = p;
      whole[CHARSET.indexOf('c')] = 1 - p;
      return readName({ ...line, units: line.units.map((unit, i) => (i === 2 ? { whole } : unit)) });
    };
    assert.deepEqual([weak(0.97)?.status, weak(0.85)?.status, weak(0.75)], ['confirmed', 'read', null]);
    // A gap is told from a space once its sides' own spacing is taken out: a stem's side carries more, a slanted side
    // less. One that could still be either leaves the name unread.
    const gapped = (text: string, at: number, gap: number) => {
      const line = wordsOf(text);
      line.glyphs[at].gapBefore = gap;
      return readName(classifyLine(model, line))?.value ?? null;
    };
    assert.equal(gapped('Hapet Minor', 6, 0.4), 'Hapet Minor');
    assert.equal(gapped('Nubri VIII', 5, 0.38), 'Nubri VIII');
    assert.equal(gapped('Ab de', 2, 0.33), null);
    assert.equal(gapped('Ab de', 2, 0.29), 'Abde');
    assert.equal(gapped('Ab de', 2, 0.36), 'Ab de');
    assert.equal(readName(sliceLine(classifyLine(model, wordsOf('ab de')), 2, 4))?.value, 'de');
  });

  it('gives the characters each part of a pattern was read from', () => {
    const match = matchPattern(classifyLine(model, wordsOf('REGION Bevais')), ['REGION', { chars: 'aBeisv', min: 1, max: 9 }]);
    assert.deepEqual(match?.spans, [[0, 6], [6, 12]]);
  });

  it('reads the discoveries page\'s counts, and the names only when the list shows them all', () => {
    assert.deepEqual(readCounts(classifyLine(model, wordsOf('4 PLANETS / 2 MOONS'))), {
      planets: { value: 4, status: 'confirmed' },
      moons: { value: 2, status: 'confirmed' },
    });
    assert.deepEqual(readCounts(classifyLine(model, wordsOf('1 PLANET / 1 MOON'))), {
      planets: { value: 1, status: 'confirmed' },
      moons: { value: 1, status: 'confirmed' },
    });
    // A singular word says the number when its digit is a stem, which the network shares among 1, I, l and i.
    const stem = (text: string, at: number, { digit = '1', width = 0.26 } = {}) => {
      const line = classifyLine(model, wordsOf(text));
      const whole = new Float32Array(CHARSET.length);
      whole[CHARSET.indexOf(digit)] = 0.4;
      whole[CHARSET.indexOf('I')] = 0.35;
      whole[CHARSET.indexOf('i')] = 0.25;
      const glyphs = line.glyphs.map((g, i) => {
        if (i !== at) return g;
        const features = new Float32Array(g.features);
        features[GLYPH_SIZE * GLYPH_SIZE] = width;
        return { ...g, features };
      });
      return { ...line, glyphs, units: line.units.map((unit, i) => (i === at ? { whole } : unit)) };
    };
    assert.deepEqual(readCounts(stem('4 PLANETS / 1 MOON', 9)).moons, { value: 1, status: 'confirmed' });
    assert.deepEqual(readCounts(stem('4 PLANETS / 1 MOON', 9, { digit: 'l' })).moons, { value: 1, status: 'confirmed' });
    // Any other digit is not a 1, however the word reads: a 4 before a PLANET whose S was lost, or a wide stem.
    assert.equal(readCounts(stem('4 PLANETS / 1 MOON', 9, { digit: '7' })).moons, undefined);
    assert.equal(readCounts(stem('1 PLANET', 0, { digit: '4' })).planets, undefined);
    assert.equal(readCounts(classifyLine(model, wordsOf('4 PLANET'))).planets, undefined);
    assert.equal(readCounts(stem('1 PLANET', 0, { width: 0.6 })).planets, undefined);
    assert.equal(readCounts(stem('4 PLANETS / 1 MOONS', 9)).moons, undefined);
    assert.deepEqual(readCounts(classifyLine(model, wordsOf('3 PLANETS'))), {
      planets: { value: 3, status: 'confirmed' },
      moons: { value: 0, status: 'confirmed' },
    });
    // The word must agree with its number.
    assert.equal(readCounts(classifyLine(model, wordsOf('1 PLANETS'))).planets, undefined);
    // A line cut short of its moons is not a line without moons.
    assert.deepEqual(readCounts(classifyLine(model, wordsOf('5 PLANETS / 1'))), {});
    const line = (text: string) => classifyLine(model, wordsOf(text));
    const page = (counts: string, bodies: [ 'planet' | 'moon' | null, string][]) => readDiscoveries({
      counts: line(counts),
      system: line('AGT Amramf HTF'),
      bodies: bodies.map(([kind, name]) => ({ kind, line: line(name) })),
    });
    const amramf = page('2 PLANETS / 1 MOON', [['planet', 'Odderson'], ['moon', 'Ackley Zushi'], ['planet', 'Uzenu']]);
    assert.deepEqual(amramf, {
      planets: { value: 2, status: 'confirmed' },
      moons: { value: 1, status: 'confirmed' },
      name: { value: 'AGT Amramf HTF', status: 'confirmed', probabilities: amramf.name!.probabilities },
      planetNames: { value: ['Odderson', 'Uzenu'], status: 'confirmed' },
      moonNames: { value: ['Ackley Zushi'], status: 'confirmed' },
    });
    // A row too few or too many, an icon of neither kind, or a moon where the counts say none: no names.
    assert.equal(page('3 PLANETS / 1 MOON', [['planet', 'Odderson'], ['moon', 'Ackley Zushi'], ['planet', 'Uzenu']]).planetNames, undefined);
    assert.equal(page('2 PLANETS / 1 MOON', [['planet', 'Odderson'], [null, 'Ackley Zushi'], ['planet', 'Uzenu']]).planetNames, undefined);
    assert.equal(page('3 PLANETS', [['planet', 'Odderson'], ['moon', 'Ackley Zushi'], ['planet', 'Uzenu']]).moonNames, undefined);
    assert.equal(readDiscoveries({ counts: line('3 PLANETS'), system: null, bodies: null }).name, undefined);
  });

  it('chooses one value of a closed list with a margin, or none', () => {
    const line = classifyLine(model, lineOf('GalacticCore(Hyades)'));
    const choice = chooseText(line, GALAXIES.flatMap((g) => coreGalaxyTexts(g).map((t) => [t, g] as const)));
    assert.equal(choice?.value, 'Hyades');
    assert.equal(choice?.margin, Infinity);
    assert.deepEqual(readGalaxy(line, coreGalaxyTexts), { value: 'Hyades', status: 'confirmed' });
    assert.equal(readGalaxy(classifyLine(model, lineOf('Hyadesx')), coreGalaxyTexts), null);
  });

  it('reads formats from the allowed characters only', () => {
    assert.deepEqual(readDistance(classifyLine(model, lineOf('662,723LY'))), { value: 662723, status: 'confirmed' });
    assert.equal(readDistance(classifyLine(model, lineOf('662723LY'))), null);
    // A character outside the allowed ones is read as the likeliest allowed one, with its own (low) probability.
    assert.ok(readFormat(classifyLine(model, lineOf('12a')), '0123456789', /^\d+$/)!.probabilities[2] < 0.01);
    // A mark that is mostly an allowed character: a look-alike outside them takes nothing from its share. A mark that
    // is mostly something else keeps its own probability.
    const one = (probabilities: Record<string, number>) => {
      const line = classifyLine(model, lineOf('1'));
      line.units[0].whole.fill(0);
      for (const [c, p] of Object.entries(probabilities)) line.units[0].whole[CHARSET.indexOf(c)] = p;
      return readFormat(line, '0123456789', /^\d$/)!;
    };
    assert.ok(Math.abs(one({ l: 0.4, 1: 0.57, 7: 0.03 }).probabilities[0] - 0.95) < 1e-6);
    assert.ok(Math.abs(one({ l: 0.6, 1: 0.38, 7: 0.02 }).probabilities[0] - 0.38) < 1e-6);
    const dash = one({ '-': 0.75, 7: 0.25 });
    assert.equal(dash.text, '7');
    assert.ok(Math.abs(dash.probabilities[0] - 0.25) < 1e-6);
    assert.equal(readFormat(classifyLine(model, lineOf('12')), '0123456789', /^\d{3}$/), null);
    assert.equal(distanceText(1662723), '1,662,723 LY');
    assert.equal(distanceText(723), '723 LY');
  });

  it('sets the status from the weakest character and the margin', () => {
    const t = { read: { weakest: 0.5, mean: -1, margin: 2 }, confirmed: { weakest: 0.9, mean: -0.1, margin: 5 } };
    assert.equal(textStatus({ weakest: 0.95, mean: 0, margin: 6 }, t), 'confirmed');
    assert.equal(textStatus({ weakest: 0.95, mean: 0, margin: 3 }, t), 'read');
    assert.equal(textStatus({ weakest: 0.95, mean: -0.5, margin: 6 }, t), 'read');
    assert.equal(textStatus({ weakest: 0.6, mean: 0, margin: 6 }, t), 'read');
    assert.equal(textStatus({ weakest: 0.4, mean: 0, margin: 6 }, t), null);
    assert.equal(textStatus({ weakest: 0.95, mean: -2, margin: 6 }, t), null);
    assert.equal(textStatus({ weakest: 0.95 }, t), 'confirmed');
  });

  it('splits a drawn line into characters, joining dotted ones and dropping stars off the line', () => {
    // "i:" with a star above the line: white strokes on black, cap height 10.
    const width = 40;
    const height = 30;
    const image: RgbaImage = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) image.data.set([255, 255, 255, 255], (y * width + x) * 4);
    };
    for (let i = 3; i < width * height * 4; i += 4) image.data[i] = 255;
    fill(5, 10, 8, 20); // l
    fill(12, 13, 15, 20); // i stem
    fill(12, 10, 15, 12); // i dot
    fill(20, 10, 23, 20); // l
    fill(30, 1, 32, 3); // a star above
    const line = segmentLine(image, { x0: 0, y0: 0, x1: width, y1: height }, 1)!;
    assert.equal(line.glyphs.length, 3);
    assert.equal(line.capHeight, 10);
    assert.deepEqual(line.glyphs[1].box, { x0: 12, y0: 10, x1: 15, y1: 20 });
    // The i is its stem and its dot joined, the dot small and above; an l is one mark.
    assert.deepEqual(line.glyphs.map((g) => g.dotted), [false, true, false]);
    // A stroke broken in two, or with a small mark below it, is not an i with its dot.
    const broken: RgbaImage = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let i = 3; i < width * height * 4; i += 4) broken.data[i] = 255;
    const draw = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) broken.data.set([255, 255, 255, 255], (y * width + x) * 4);
    };
    draw(5, 10, 8, 20); // l
    draw(12, 10, 15, 14); // a stroke broken in two
    draw(12, 15, 15, 20);
    draw(20, 10, 23, 18); // a stroke with a small mark below it
    draw(20, 19, 23, 21);
    const pieces = segmentLine(broken, { x0: 0, y0: 0, x1: width, y1: height }, 1)!;
    assert.equal(pieces.glyphs.length, 3);
    assert.deepEqual(pieces.glyphs.map((g) => g.dotted), [false, false, false]);
    // An i's stem stops at the x-height; a stroke broken right under its top still rises above it (cap height 20).
    const tops: RgbaImage = { width, height: 40, data: new Uint8ClampedArray(width * 40 * 4) };
    for (let i = 3; i < width * 40 * 4; i += 4) tops.data[i] = 255;
    const mark = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) tops.data.set([255, 255, 255, 255], (y * width + x) * 4);
    };
    mark(5, 10, 8, 30); // l
    mark(12, 10, 15, 11); // a stroke broken right under its top
    mark(12, 12, 15, 30);
    mark(20, 12, 23, 15); // an i: its dot, and its stem up to the x-height
    mark(20, 16, 23, 30);
    mark(28, 10, 31, 30); // two more l's, so the line's top is the l's
    mark(34, 10, 37, 30);
    const high = segmentLine(tops, { x0: 0, y0: 0, x1: width, y1: 40 }, 1)!;
    assert.equal(high.capHeight, 20);
    assert.deepEqual(high.glyphs.map((g) => g.dotted), [false, false, true, false, false]);
    assert.equal(line.glyphs[0].gapBefore, Infinity);
    assert.equal(line.glyphs[1].gapBefore, 0.4);
    // Touching characters are offered in halves; a bar wider than two characters is not.
    const bars: RgbaImage = { width: 80, height: 30, data: new Uint8ClampedArray(80 * 30 * 4) };
    for (let i = 3; i < bars.data.length; i += 4) bars.data[i] = 255;
    const bar = (x0: number, x1: number) => {
      for (let y = 10; y < 20; y += 1) for (let x = x0; x < x1; x += 1) bars.data.set([255, 255, 255, 255], (y * 80 + x) * 4);
    };
    bar(2, 18);
    bar(25, 75);
    const split = segmentLine(bars, { x0: 0, y0: 0, x1: 80, y1: 30 }, 1)!;
    assert.deepEqual(split.glyphs.map((g) => !!g.halves), [true, false]);
  });
});
