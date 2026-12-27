/** 글자 수. 줄바꿈과 표의 칸 나누기는 세지 않는다. 이모지처럼 여러 부호로 된 것도 보이는 대로 하나로 센다. */
export interface Letters { all: number; /** 띄어쓰기를 뺀 수 */ bare: number }
const PLAIN = /^[\t\n\r -~가-힣ㄱ-ㅣ·…“”‘’]*$/;
export function lettersOf(text: string): Letters {
  const s = text.replace(/[\n\r\t]/g, '');
  const count = (x: string) => {
    if (PLAIN.test(x)) return x.length;
    if (typeof Intl.Segmenter !== 'function') return [...x].length;
    let n = 0;
    for (const _ of new Intl.Segmenter('ko').segment(x)) n++;
    return n;
  };
  return { all: count(s), bare: count(s.replace(/\s/g, '')) };
}
const say = (n: number) => n.toLocaleString('ko-KR');
export const letterText = (l: Letters) => `${say(l.all)}자 (띄어쓰기 빼고 ${say(l.bare)}자)`;
