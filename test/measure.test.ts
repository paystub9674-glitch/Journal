import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readDrawing } from '../src/sheet/cad/flatten';
import { snapTo, unitOf } from '../src/sheet/cad/snap';
import { roughMeasure } from '../src/sheet/cad/text';
import type { Drawing } from '../src/sheet/cad/drawing';
import { boxOf, erase, trails } from '../src/sheet/ink';
import { areaOf, areaText, crossed, labels, lengthOf, middle, mmText, PT, pyeong, ratio, stroke, type V } from '../src/sheet/measure';

const L: V[] = [[0, 0], [6000, 0], [6000, 2000], [2000, 2000], [2000, 8000], [0, 8000]];

describe('재기', () => {
  it('길이와 면적을 셈한다', () => {
    expect(lengthOf([[0, 0], [3000, 4000], [3000, 5000]])).toBe(6000);
    expect(areaOf(L)).toBe(24_000_000);
    // 원점에서 아주 먼 도면에서도 같다
    expect(areaOf(L.map(([x, y]) => [x + 1.7e9, y - 2.9e9] as V))).toBeCloseTo(24_000_000, 0);
    expect(areaOf([...L].reverse())).toBe(24_000_000);
  });
  it('엇갈린 둘레를 알아본다', () => {
    expect(crossed(L)).toBe(false);
    expect(crossed([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(true);
    expect(crossed([[0, 0], [10, 0], [10, 10]])).toBe(false);
  });
  it('면적은 둘레 안쪽에 적는다', () => {
    const [x, y] = middle(L);
    expect((x < 2000 && y < 8000) || y < 2000).toBe(true);
    expect(middle([[0, 0], [10, 0], [10, 10], [0, 10]])).toEqual([5, 5]);
  });
  it('값을 읽기 좋게 적는다', () => {
    expect(mmText(12345.4)).toBe('12,345 mm');
    expect(mmText(3.25)).toBe('3.3 mm');
    // 화면 한 점이 3.5mm이면 5mm 단위로만 읽는다
    expect(mmText(3203, 3.5)).toBe('~3,205 mm');
    expect(mmText(3203, 12)).toBe('~3,200 mm');
    expect(areaText(24e6)).toBe('24.00 m²');
    expect(areaText(24e6, 3)).toBe('~24.0 m²');
    expect(areaText(50_000)).toBe('500 cm²');
    expect(pyeong(33_057_851)).toBe('10.00평');
    expect(ratio(PT * 100)).toBe('1:100');
    expect(ratio(PT * 141.4)).toBe('1:141');
  });
  it('이어 찍으면 구간마다 적고 끝에 합을 적는다', () => {
    const l = labels([[0, 0], [3000, 0], [3000, 2000]], false, 1, 100);
    expect(l.map((x) => x.s)).toEqual(['3,000 mm', '2,000 mm', '= 5,000 mm']);
    // 글자가 거꾸로 서지 않는다
    for (const [a, b] of [[[0, 0], [-5, 1]], [[0, 0], [0, 5]], [[0, 0], [0, -5]], [[0, 0], [-5, -1]]] as [V, V][]) {
      const r = labels([a, b], false, 1, 1)[0].a;
      expect(Math.abs(r)).toBeLessThanOrEqual(Math.PI / 2 + 1e-6);
    }
  });
  it('남긴 치수선은 지우개가 통째로 지운다', () => {
    const s = stroke([[0, 0], [100, 0]], false, 30, 0.5);
    expect(s.n![0].s).toBe('3,000 mm');
    expect(trails(s)).toHaveLength(3);
    const b = boxOf(s);
    expect(b[1]).toBeLessThan(s.n![0].y);
    expect(erase([s], 50, 0, 1, false)).toEqual([]);
    // 글을 문질러도 지워진다
    expect(erase([s], s.n![0].x, s.n![0].y, 1, false)).toEqual([]);
    expect(erase([s], 50, 40, 1, false)).toHaveLength(1);
  });
});

describe('도면에 달라붙기', () => {
  const draw = (lines: number[][], hatch = false): Drawing => {
    const xy: number[] = [];
    const items: number[] = [];
    const ops: number[] = [];
    for (const l of lines) {
      const [x0, o0] = [xy.length, ops.length];
      xy.push(...l);
      for (let i = 0; i < l.length / 2; i++) ops.push(i ? 1 : 0);
      const xs = l.filter((_, i) => !(i % 2));
      const ys = l.filter((_, i) => i % 2);
      items.push(0, x0, xy.length, o0, ops.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    }
    return { xy: Float64Array.from(xy), ops: Uint8Array.from(ops), items: Float64Array.from(items), styles: [{ kind: 0, rgb: 0, weight: 0, alpha: 1, dash: null, mask: false, hatch }], texts: [], box: [0, 0, 1, 1], home: [0, 0, 1, 1], text: '', skipped: 0 };
  };
  const cross = draw([[0, 0, 1000, 0], [300, -500, 300, 500]]);
  it('끝점, 중간점, 교점, 수선의 발, 선 위의 점을 찾는다', () => {
    expect(snapTo(cross, 8, 6, 20)).toMatchObject({ k: 'end', x: 0, y: 0 });
    expect(snapTo(cross, 505, 6, 20)).toMatchObject({ k: 'mid', x: 500, y: 0 });
    expect(snapTo(cross, 306, 5, 20)).toMatchObject({ k: 'cross', x: 300, y: 0 });
    expect(snapTo(cross, 700, 9, 20)).toMatchObject({ k: 'near', x: 700, y: 0 });
    expect(snapTo(cross, 705, 9, 20, [700, 400])).toMatchObject({ k: 'perp', x: 700, y: 0 });
    expect(snapTo(cross, 700, 90, 20)).toBeNull();
  });
  it('해치 무늬에는 달라붙지 않는다', () => {
    expect(snapTo(draw([[0, 0, 1000, 0]], true), 8, 6, 20)).toBeNull();
  });
  it('단위를 읽고, 크기가 터무니없으면 mm로 본다', async () => {
    expect(unitOf(4, 50_000)).toEqual({ unit: 'mm', sure: true });
    expect(unitOf(6, 85)).toEqual({ unit: 'm', sure: true });
    expect(unitOf(6, 9590)).toEqual({ unit: 'mm', sure: false });
    expect(unitOf(1, 40_000)).toEqual({ unit: 'mm', sure: false });
    expect(unitOf(0, 9590)).toEqual({ unit: 'mm', sure: false });
    const b = readFileSync(new URL('./fixtures/plan.dxf', import.meta.url));
    const d = await readDrawing(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, 'dxf', roughMeasure);
    expect(d.unit).toBe(6);
  });
});
