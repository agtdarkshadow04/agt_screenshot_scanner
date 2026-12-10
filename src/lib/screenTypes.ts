/** The screen types of docs/PLAN.md §3, as the corpus names them. */
export const SCREEN_TYPES = [
  'photo-mode',
  'signal-booster',
  'discoveries',
  'analysis-visor',
  'galaxy-map',
  'exploration-guide',
  'trade-terminal',
  'system-view',
] as const;
export type ScreenType = (typeof SCREEN_TYPES)[number];
