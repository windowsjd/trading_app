/** Whether a word ends in a final consonant when read aloud in Korean. */
function endsInConsonant(word: string): boolean {
  const last = [...word.trim()].pop() ?? '';
  const code = last.codePointAt(0) ?? 0;
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  // 영 일 삼 육 칠 팔, and the letters read 엘 엠 엔 알.
  return /[013678lmnr]/i.test(last);
}

const PAIRS = { 와: '과', 가: '이', 를: '을', 는: '은' } as const;

/** The name with its particle: 민수와 / 지훈과, 민수가 / 지훈이. */
export function withParticle(name: string, particle: keyof typeof PAIRS): string {
  return `${name}${endsInConsonant(name) ? PAIRS[particle] : particle}`;
}
