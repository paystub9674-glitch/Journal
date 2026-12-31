import { describe, expect, it } from 'vitest';
import { partAt, thumbAt } from '../src/ui/ScrollThumb';

describe('굴림 막대', () => {
  it('넘길 것이 없으면 나타나지 않는다', () => {
    expect(thumbAt(0, 600, 600)).toBeNull();
    expect(thumbAt(0, 0, 900)).toBeNull();
  });
  it('보이는 몫만큼 길고, 아주 길어도 잡을 수 있을 만큼은 된다', () => {
    expect(thumbAt(0, 600, 1200)).toEqual({ size: 300, at: 0 });
    expect(thumbAt(600, 600, 1200)).toEqual({ size: 300, at: 300 });
    expect(thumbAt(0, 600, 100_000)!.size).toBe(48);
    expect(thumbAt(99_400, 600, 100_000)!.at).toBe(552);
  });
  it('끌어 놓은 자리와 보이는 곳이 서로 맞는다', () => {
    for (const top of [0, 1234, 40_000, 99_400]) {
      const t = thumbAt(top, 600, 100_000)!;
      expect(partAt(t.at, t.size, 600) * (100_000 - 600)).toBeCloseTo(top, 3);
    }
    expect([partAt(-50, 48, 600), partAt(900, 48, 600)]).toEqual([0, 1]);
  });
});
