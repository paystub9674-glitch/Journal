const PAIRS = { 을: ['을', '를'], 은: ['은', '는'], 이: ['이', '가'], 로: ['으로', '로'] } as const;
/** 숫자를 읽을 때의 받침. 영일이삼사오육칠팔구 */
const DIGITS = [21, 8, 0, 16, 0, 0, 1, 8, 8, 0];
/** 영어 이름은 마지막 글자를 읽는 소리로 본다: 엘 엠 엔 알 */
const LETTERS: Record<string, number> = { l: 8, m: 16, n: 4, r: 8 };

/** 이름 뒤에 알맞은 조사를 붙인다. josa('보관함', '로') → '으로' */
export function josa(word: string, kind: keyof typeof PAIRS): string {
  const c = word.replace(/[^\p{L}\p{N}]+$/u, '').slice(-1).toLowerCase();
  const n = c.charCodeAt(0);
  const tail = n >= 0xac00 && n <= 0xd7a3 ? (n - 0xac00) % 28 : /\d/.test(c) ? DIGITS[+c] : (LETTERS[c] ?? 0);
  // '로'는 받침이 없거나 ㄹ이면 그대로다
  return PAIRS[kind][tail === 0 || (kind === '로' && tail === 8) ? 1 : 0];
}
