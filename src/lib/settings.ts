import { getTranslations, LOCALES } from '../translations';
import type { Locale } from '../translations';

export const FONT_SCALES = ['1x', '1.25x', '1.5x', '1.75x', '2x'] as const;

export { LOCALES } from '../translations';
export type { Locale } from '../translations';

export type FontScale = (typeof FONT_SCALES)[number];

/** The reader's display preferences, kept in this browser only (FE-3, I18N-4). */
export interface AppSettings {
  fontScale: FontScale;
  locale: Locale;
}

export const SETTINGS_STORAGE_KEY = 'agt_screenshot_scanner_settings';

const FONT_SCALE_SET = new Set<string>(FONT_SCALES);
const LOCALE_SET = new Set<string>(LOCALES.map((locale) => locale.value));

export function createDefaultSettings(): AppSettings {
  return { fontScale: '1x', locale: 'en' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a settings file or the stored object; throws with a translated message on anything invalid. */
export function parseSettingsJson(json: string, locale: Locale = 'en'): AppSettings {
  const translations = getTranslations(locale);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(translations.invalidSettingsJson);
  }
  if (!isRecord(parsed)) throw new Error(translations.settingsJsonObject);
  if (!FONT_SCALE_SET.has(String(parsed.fontScale))) throw new Error(translations.unsupportedFontScale);
  if (!LOCALE_SET.has(String(parsed.locale))) throw new Error(translations.unsupportedLocale);
  return { fontScale: parsed.fontScale as FontScale, locale: parsed.locale as Locale };
}

export function loadSettings(): AppSettings {
  try {
    const cached = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    return cached ? parseSettingsJson(cached) : createDefaultSettings();
  } catch {
    return createDefaultSettings();
  }
}

export function saveSettings(settings: AppSettings): void {
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

/** `UTC+05:30`-style label for an offset in minutes east of UTC. */
export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(offsetMinutes);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

/** The browser's own UTC offset, which the admin dashboard shows log times in. */
export function browserTimeZone(now = new Date()): { label: string; offsetMinutes: number } {
  const offsetMinutes = now.getTimezoneOffset() === 0 ? 0 : -now.getTimezoneOffset();
  return { label: formatUtcOffset(offsetMinutes), offsetMinutes };
}
