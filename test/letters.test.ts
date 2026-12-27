import { expect, it } from 'vitest';
import { letterText, lettersOf } from '../src/core/letters';

it('띄어쓰기를 넣은 수와 뺀 수를 센다. 줄바꿈과 표의 칸은 세지 않는다', () => {
  expect(lettersOf('배수 펌프\n점검 2대\t확인')).toEqual({ all: 12, bare: 10 });
  expect(lettersOf('')).toEqual({ all: 0, bare: 0 });
});
it('이모지와 조합 문자는 보이는 대로 하나로 센다', () => {
  expect(lettersOf('👨‍👩‍👧 가족 🇰🇷').all).toBe(6);
  expect(lettersOf('a\u0301b').all).toBe(2);
});
it('천 단위로 끊어 적는다', () => {
  expect(letterText({ all: 12345, bare: 9876 })).toBe('12,345자 (띄어쓰기 빼고 9,876자)');
});
