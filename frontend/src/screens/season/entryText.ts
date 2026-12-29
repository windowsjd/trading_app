/** Pure text rules of the season entry screens; the words themselves stay with each screen. */

/** Estimated width of a bold line in ems (Hangul, digits, Latin and punctuation differ). */
function lineEms(line: string) {
  return [...line].reduce((sum, char) => sum + (
    /[\s.,!:;'|()[\]~-]/u.test(char) ? 0.35
      : /[0-9]/u.test(char) ? 0.62
        : /[a-z]/u.test(char) ? 0.62
          : /[A-Z+%#&_]/u.test(char) ? 0.76
            : 0.95), 0);
}

/**
 * A big title as one line per line of `text`, whatever its length: the largest
 * font size (≤ `max`, before the user's font scale) at which every line fits
 * `width`. A season name may be 40 characters long, so its title shrinks
 * instead of breaking or being cut. At large text a title this big grows a
 * little, not in full. `tracking` tightens the letters, as a share of the size.
 */
export function fitTitle(text: string, { width, fontScale, max, min = 1, tracking = 0.025 }: {
  width: number; fontScale: number; max: number; min?: number; tracking?: number;
}): { fontSize: number; letterSpacing: number } {
  const scale = Math.max(fontScale, 1);
  const ems = Math.max(...text.split('\n').map((line) => lineEms(line) - [...line].length * tracking), 1);
  const fontSize = Math.max(min, Math.min(max, Math.floor(max * TITLE_GROWTH / scale), Math.floor(width / (ems * scale))));
  return { fontSize, letterSpacing: -fontSize * tracking };
}
const TITLE_GROWTH = 1.2;

// How a digit or a Latin letter is read decides the particle: 일·삼·육·칠·팔·영(십) and 엘·엠·엔·알 end in a consonant.
const CONSONANT_READING = /[013678lmnr]$/iu;

/** `시즌 1` → `시즌 1이`, `시즌 2` → `시즌 2가`: a name with its subject particle. */
export function withSubject(name: string) {
  const last = name.replace(/[^\p{L}\p{N}]+$/u, '').slice(-1);
  const syllable = last.charCodeAt(0) - 0xac00;
  const consonant = syllable >= 0 && syllable < 11172 ? syllable % 28 !== 0 : CONSONANT_READING.test(last);
  return `${name}${consonant ? '이' : '가'}`;
}
