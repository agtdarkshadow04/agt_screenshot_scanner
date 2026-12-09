import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { browserTimeZone, createDefaultSettings, loadSettings, parseSettingsJson, saveSettings, SETTINGS_STORAGE_KEY } from './settings';

describe('display settings', () => {
  it('defaults to English at 1x', () => {
    assert.deepEqual(createDefaultSettings(), { fontScale: '1x', locale: 'en' });
  });

  it('reads valid settings and drops unknown keys', () => {
    assert.deepEqual(parseSettingsJson('{"fontScale":"1.5x","locale":"fr","extra":1}'), { fontScale: '1.5x', locale: 'fr' });
  });

  it('refuses invalid settings with a translated message', () => {
    assert.throws(() => parseSettingsJson('nope'), /JSON/);
    assert.throws(() => parseSettingsJson('[]'));
    assert.throws(() => parseSettingsJson('{"fontScale":"9x","locale":"en"}'));
    assert.throws(() => parseSettingsJson('{"fontScale":"1x","locale":"xx"}'));
  });

  it('stores one object in localStorage and falls back to the defaults', () => {
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) },
    };
    assert.deepEqual(loadSettings(), createDefaultSettings());
    saveSettings({ fontScale: '2x', locale: 'ja' });
    assert.deepEqual(JSON.parse(store.get(SETTINGS_STORAGE_KEY)!), { fontScale: '2x', locale: 'ja' });
    assert.deepEqual(loadSettings(), { fontScale: '2x', locale: 'ja' });
    store.set(SETTINGS_STORAGE_KEY, '{broken');
    assert.deepEqual(loadSettings(), createDefaultSettings());
    delete (globalThis as { window?: unknown }).window;
  });
});

describe('browserTimeZone', () => {
  it('reads the browser offset as minutes east of UTC', () => {
    const now = new Date('2026-08-28T17:00:00Z');
    now.getTimezoneOffset = () => 300;
    assert.deepEqual(browserTimeZone(now), { label: 'UTC-05:00', offsetMinutes: -300 });
    now.getTimezoneOffset = () => -330;
    assert.deepEqual(browserTimeZone(now), { label: 'UTC+05:30', offsetMinutes: 330 });
    now.getTimezoneOffset = () => 0;
    assert.deepEqual(browserTimeZone(now), { label: 'UTC+00:00', offsetMinutes: 0 });
  });
});
