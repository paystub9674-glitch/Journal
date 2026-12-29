/** 글자 수. 줄바꿈과 표의 칸 나누기는 세지 않는다. 이모지처럼 여러 부호로 된 것도 보이는 대로 하나로 센다. */
export interface Letters { all: number; /** 띄어쓰기를 뺀 수 */ bare: number }
export interface Tally extends Letters {
  words: number;
  /** 빈 줄을 뺀 줄 수 */
  lines: number;
  /** 빈 줄로 나뉜 덩어리의 수 */
  paras: number;
  /** 한글을 2바이트로 셀 때 */
  euc: number;
  /** 한글을 3바이트로 셀 때 */
  utf8: number;
  /** 200자 원고지로 몇 장인지. 띄어쓰기를 포함한 수로 셈하고 소수 첫째 자리까지 올린다 */
  sheets: number;
}
const PLAIN = /^[\t\n\r -~가-힣ㄱ-ㅣ·…“”‘’]*$/;
const count = (x: string) => {
  if (PLAIN.test(x)) return x.length;
  if (typeof Intl.Segmenter !== 'function') return [...x].length;
  let n = 0;
  for (const _ of new Intl.Segmenter('ko').segment(x)) n++;
  return n;
};
const flat = (text: string) => text.replace(/[\n\r\t]/g, '');
export function lettersOf(text: string): Letters {
  const s = flat(text);
  return { all: count(s), bare: count(s.replace(/\s/g, '')) };
}
export function tallyOf(text: string): Tally {
  const l = lettersOf(text);
  const s = flat(text);
  const lines = text.split(/\r?\n/).map((x) => !!x.trim());
  let euc = 0;
  for (const c of s) euc += c.codePointAt(0)! < 0x80 ? 1 : 2;
  return {
    ...l,
    words: text.split(/\s+/).filter(Boolean).length,
    lines: lines.filter(Boolean).length,
    paras: lines.filter((x, i) => x && !lines[i - 1]).length,
    euc,
    utf8: new TextEncoder().encode(s).length,
    sheets: Math.ceil(l.all / 20) / 10
  };
}
export const say = (n: number) => n.toLocaleString('ko-KR');
