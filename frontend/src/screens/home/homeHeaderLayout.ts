/**
 * Home's header (2026-11-07): the mode title at the left, the mode's buttons
 * at the right (beginner 퀘스트, general 가이드 + 보상, season none). Labels
 * scale up to 1.6x; when title and labelled buttons no longer fit the width,
 * the buttons keep only their icons (their accessibility labels stay). If
 * even then the four-character mode title and its 계정변경 chip do not fit
 * (narrow screens, large text), the chip stops scaling and the title scales
 * only as far as it fits — nothing is cut. React-free so `node --test`
 * covers it.
 */
export type HomeHeaderMode = 'beginner' | 'general' | 'season';

/**
 * The title's 계정변경 chip (2026-11-07 (3), formerly a 28dp ⇄ icon): 13/600
 * text, scaling up to 1.3x, in a 28dp chip with 8dp sides. It never shrinks
 * or wraps; the title beside it gives way.
 */
export const HOME_ACCOUNT_CHANGE_LABEL = '계정변경';
export const HOME_ACCOUNT_CHANGE_FONT_SIZE = 13;
export const HOME_ACCOUNT_CHANGE_FONT_CAP = 1.3;
export const HOME_ACCOUNT_CHANGE_PADDING = 8;

const PADDING = 32; // the header's 16 on each side
const GAP = 12; // between the title and the buttons
const LABEL_SIZE = 14;
const TITLE_SIZE = 20;
const TITLE_MIN_CHARS = 4; // 초보모드, 일반모드
const CHIP_GAP = 8; // between the title and its chip
const GLYPH_SLACK = 1; // per character: text width is not linear in the font size
const ICON_ONLY = 44;

/** The 계정변경 chip's width (with its gap to the title) at a font scale. */
export function homeAccountChangeWidth(fontScale: number) {
  const scale = Math.min(Math.max(fontScale || 1, 1), HOME_ACCOUNT_CHANGE_FONT_CAP);
  const chars = HOME_ACCOUNT_CHANGE_LABEL.length;
  return Math.ceil(chars * (HOME_ACCOUNT_CHANGE_FONT_SIZE * scale + GLYPH_SLACK)) + HOME_ACCOUNT_CHANGE_PADDING * 2 + CHIP_GAP;
}

/**
 * The general account's second button: 보상 until its first season starts,
 * 초기화 while a season runs, none between seasons (generalHomeAction).
 */
export type HomeHeaderAction = 'reward' | 'reset' | null;

/** Characters of each button label. */
export function homeHeaderButtons(mode: HomeHeaderMode, action: HomeHeaderAction = 'reward'): readonly number[] {
  if (mode === 'beginner') return [3];
  if (mode !== 'general') return [];
  return action === 'reward' ? [3, 2] : action === 'reset' ? [3, 3] : [3];
}

/** A button's own padding: 가이드 + 초기화 are a character longer, so both take 10 and keep their labels at 390dp. */
export const homeHeaderButtonPadding = (mode: HomeHeaderMode, action: HomeHeaderAction = 'reward') =>
  (mode === 'general' && action === 'reset' ? 10 : 12);

export const HOME_TITLE_FONT_CAP = 1.6;

/** The four-character mode title's width at a scale (with the per-glyph slack). */
export function homeTitleMinWidth(scale: number) {
  return Math.ceil(TITLE_MIN_CHARS * (TITLE_SIZE * scale + GLYPH_SLACK));
}

export function homeHeaderLayout(width: number, fontScale: number, mode: HomeHeaderMode, action: HomeHeaderAction = 'reward') {
  const scale = Math.min(Math.max(fontScale || 1, 1), HOME_TITLE_FONT_CAP);
  const buttons = homeHeaderButtons(mode, action);
  const gaps = Math.max(0, buttons.length - 1) * 8;
  // padding + icon 18 + gap 6 + label + padding
  const frame = 24 + homeHeaderButtonPadding(mode, action) * 2;
  const labelled = buttons.reduce((sum, chars) => sum + frame + LABEL_SIZE * chars * scale, 0) + gaps;
  const title = homeTitleMinWidth(scale) + homeAccountChangeWidth(fontScale);
  const iconOnly = buttons.length > 0 && title + labelled + GAP + PADDING > width;
  const actions = buttons.length === 0 ? 0 : iconOnly ? buttons.length * ICON_ONLY + Math.max(0, buttons.length - 1) * 4 : labelled;
  const titleMaxWidth = Math.max(120, Math.floor(width - PADDING - actions - (actions ? GAP : 0)));
  // Still no room beside the icons: the chip keeps its 1x size and the title
  // grows only as far as the whole mode name still fits (in 0.1 steps).
  if (title <= titleMaxWidth)
    return { iconOnly, titleMaxWidth, titleFontCap: HOME_TITLE_FONT_CAP, changeFontCap: HOME_ACCOUNT_CHANGE_FONT_CAP };
  const room = titleMaxWidth - homeAccountChangeWidth(1);
  let titleFontCap = 1;
  for (let cap = 1.1; cap <= HOME_TITLE_FONT_CAP + 1e-9; cap += 0.1)
    if (homeTitleMinWidth(cap) <= room) titleFontCap = Math.round(cap * 10) / 10;
  return { iconOnly, titleMaxWidth, titleFontCap, changeFontCap: 1 };
}

/**
 * A season account's period under its name (2026-11-14): `2026.11.14 ~
 * 2026.11.29`, 12/16 in the secondary color, inside the same 44dp control as
 * the name and 계정변경. Two lines must stay inside the platform's own header
 * bar — the native bar does not grow on iOS (UINavigationBar, 44pt) and the
 * Android toolbar is 56dp tall — so the name's line is 24 and both lines
 * scale only as far as they still fit that height (iOS 1.1x, Android 1.4x;
 * system bars do not follow very large text either). The period also never
 * wraps beside 계정변경: its scale gives way first. Nothing is cut or hidden.
 */
export const HOME_SEASON_PERIOD_FONT_SIZE = 12;
export const HOME_SEASON_PERIOD_LINE_HEIGHT = 16;
export const HOME_SEASON_TITLE_LINE_HEIGHT_WITH_PERIOD = 24;
/** Header bar heights the two lines fit: iOS UINavigationBar, Android toolbar, web (elements) header. */
export const HOME_HEADER_BAR_HEIGHT = { ios: 44, android: 56, web: 64 } as const;

/** Estimated width of the period line at a scale: digits and `~` ~0.6em, `.` and spaces ~0.32em, plus per-glyph slack. */
export function homeSeasonPeriodWidth(text: string, scale: number) {
  const size = HOME_SEASON_PERIOD_FONT_SIZE * scale;
  let width = 0;
  for (const char of text) width += (/[\d~]/u.test(char) ? 0.6 : 0.32) * size + GLYPH_SLACK;
  return Math.ceil(width);
}

const floorTenth = (value: number) => Math.floor(value * 10 + 1e-9) / 10;

export function homeSeasonHeaderLayout(width: number, fontScale: number, platform: string, periodText: string) {
  const base = homeHeaderLayout(width, fontScale, 'season');
  const bar = HOME_HEADER_BAR_HEIGHT[platform as keyof typeof HOME_HEADER_BAR_HEIGHT] ?? HOME_HEADER_BAR_HEIGHT.android;
  const heightCap = Math.max(1, floorTenth(bar / (HOME_SEASON_TITLE_LINE_HEIGHT_WITH_PERIOD + HOME_SEASON_PERIOD_LINE_HEIGHT)));
  // The period shares the title's column, beside the 계정변경 chip.
  const room = base.titleMaxWidth - homeAccountChangeWidth(Math.min(Math.max(fontScale || 1, 1), base.changeFontCap));
  let periodFontCap = 1;
  for (let cap = 1.1; cap <= heightCap + 1e-9; cap += 0.1)
    if (homeSeasonPeriodWidth(periodText, cap) <= room) periodFontCap = Math.round(cap * 10) / 10;
  return {
    ...base,
    titleFontCap: Math.min(base.titleFontCap, heightCap),
    periodFontCap,
    /** The two lines at their caps (for the bar-height check). */
    periodRoom: room,
  };
}

/** The badge counts quests not yet completed; none (or unknown progress) hides it. */
export function questBadgeCount(total: number, completed: number | null): number | null {
  if (completed === null) return null;
  const remaining = Math.max(0, total - completed);
  return remaining > 0 ? remaining : null;
}
