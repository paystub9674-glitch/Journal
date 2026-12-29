import { expect, it } from 'vitest';
import { docText } from '../src/core/model';
import { lettersOf, say, tallyOf } from '../src/core/letters';

it('띄어쓰기를 넣은 수와 뺀 수를 센다. 줄바꿈과 표의 칸은 세지 않는다', () => {
  expect(lettersOf('배수 펌프\n점검 2대\t확인')).toEqual({ all: 12, bare: 10 });
  expect(lettersOf('')).toEqual({ all: 0, bare: 0 });
});
it('이모지와 조합 문자는 보이는 대로 하나로 센다', () => {
  expect(lettersOf('👨‍👩‍👧 가족 🇰🇷').all).toBe(6);
  expect(lettersOf('a\u0301b').all).toBe(2);
});
it('천 단위로 끊어 적는다', () => {
  expect(say(12345)).toBe('12,345');
});
it('단어, 빈 줄을 뺀 줄, 빈 줄로 나뉜 문단을 센다', () => {
  const t = tallyOf('배수 펌프 점검\n두 대\n\n \n다음 문단\r\n끝');
  expect([t.words, t.lines, t.paras]).toEqual([8, 4, 2]);
  expect(tallyOf('')).toEqual({ all: 0, bare: 0, words: 0, lines: 0, paras: 0, euc: 0, utf8: 0, sheets: 0 });
});
it('바이트는 한글을 2와 3으로, 영문과 띄어쓰기를 1로 센다', () => {
  const t = tallyOf('가나 ab\n1');
  expect([t.euc, t.utf8]).toEqual([8, 10]);
});
it('200자 원고지 매수는 띄어쓰기를 넣은 수로 셈해 올린다', () => {
  expect(['가', '가'.repeat(200), '가'.repeat(201), '가 '.repeat(300)].map((x) => tallyOf(x).sheets)).toEqual([0.1, 1, 1.1, 3]);
});
it('표는 행마다 한 줄로 센다', () => {
  const cell = (x: string) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: x }] }] });
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '앞' }] }, { type: 'table', content: [['볼트', '10'], ['너트', '20']].map((r) => ({ type: 'tableRow', content: r.map(cell) })) }] };
  expect(tallyOf(docText(doc, true))).toMatchObject({ all: 9, words: 5, lines: 3 });
  expect(docText(doc)).not.toContain('10\t\n');
});
