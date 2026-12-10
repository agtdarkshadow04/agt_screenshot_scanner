// Reads the corpus checkout (docs/PLAN.md §10): the locked commit, `corpus.json` and each system's `expected.json`.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseRecognizer, parseTemplates, SCREEN_TYPES, type LocationTemplates, type Recognizer, type ScreenType } from '../../src/lib/scanner';
import type { Case, ExpectedEntry } from './harness';

export const LOCK_FILE = 'tests/corpus/corpus.lock';
export const BASELINE_FILE = 'tests/corpus/baseline.json';
export const TEMPLATES_FILE = 'public/glyphs/templates.json';
export const MODEL_FILE = 'public/recognizer/model.json';
export const WEIGHTS_FILE = 'public/recognizer/model.bin';

/** The glyph and character templates, read from disk as the browser fetches them (never bundled). */
export function loadTemplates(): LocationTemplates {
  return parseTemplates(JSON.parse(readFileSync(TEMPLATES_FILE, 'utf8')));
}

/** The text recognizer, read from disk as the browser fetches it (never bundled). */
export function loadRecognizer(): Recognizer {
  return parseRecognizer(JSON.parse(readFileSync(MODEL_FILE, 'utf8')), readFileSync(WEIGHTS_FILE));
}

/** The corpus commit this repository tests against. */
export function lockedCommit(): string {
  const commit = readFileSync(LOCK_FILE, 'utf8').trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${LOCK_FILE} must hold one full commit ID`);
  return commit;
}

/** The commit a corpus checkout is at, or null when it is not a Git checkout. */
export function checkoutCommit(dir: string): string | null {
  if (!existsSync(join(dir, '.git'))) return null;
  return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

interface CorpusScreenshot {
  path: string;
  galaxy: string;
  system: string;
  screenType: string;
  setup: string;
  use: string[];
}

/** Every screenshot the corpus tests on (`use` includes `test`), with its expected values. */
export function loadCases(dir: string): Case[] {
  const index = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as { screenshots: CorpusScreenshot[] };
  const systems = new Map<string, Record<string, ExpectedEntry>>();
  const cases: Case[] = [];
  for (const shot of index.screenshots) {
    if (!shot.use.includes('test')) continue;
    if (!(SCREEN_TYPES as readonly string[]).includes(shot.screenType)) {
      throw new Error(`${shot.path}: unknown screen type ${shot.screenType}`);
    }
    const folder = posix.dirname(shot.path);
    let entries = systems.get(folder);
    if (!entries) {
      entries = (JSON.parse(readFileSync(join(dir, folder, 'expected.json'), 'utf8')) as {
        screenshots: Record<string, ExpectedEntry>;
      }).screenshots;
      systems.set(folder, entries);
    }
    const expected = entries[posix.basename(shot.path)];
    if (!expected) throw new Error(`${shot.path}: no entry in ${folder}/expected.json`);
    cases.push({ path: shot.path, setup: shot.setup, screenType: shot.screenType as ScreenType, expected });
  }
  return cases.sort((a, b) => a.path.localeCompare(b.path));
}
