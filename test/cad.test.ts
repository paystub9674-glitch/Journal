import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STEP } from '../src/sheet/cad/drawing';
import { extents, readDrawing } from '../src/sheet/cad/flatten';
import { hatchLines } from '../src/sheet/cad/hatch';
import { plainCodes, roughMeasure } from '../src/sheet/cad/text';

const load = (p: string | URL) => {
  const b = readFileSync(p);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
};

describe('도면 읽기', () => {
  it('선, 블록, 치수, 한글 문자를 화면에 그릴 목록으로 바꾼다', async () => {
    const d = await readDrawing(load(new URL('./fixtures/plan.dxf', import.meta.url)), 'dxf', roughMeasure);
    expect(d.skipped).toBe(0);
    expect(d.items.length / STEP).toBeGreaterThan(15);
    for (const w of ['거실', '침실 1', 'D-01 현관', '강마루', '실크벽지']) expect(d.text).toContain(w);
    expect(d.text).not.toContain('\\P');
    expect(d.box[2]).toBeGreaterThan(d.box[0]);
    expect([...d.xy].every(Number.isFinite)).toBe(true);
    // 여러 줄 문자(MTEXT)의 글자 높이는 220이다
    const m = d.texts.find((t) => t.s.includes('강마루'))!.m;
    expect(Math.hypot(m[2], m[3])).toBeGreaterThan(220);
  });
  it.runIf(process.env.DWG)('DWG', async () => {
    const d = await readDrawing(load(process.env.DWG!), 'dwg', roughMeasure);
    console.log(d.items.length / STEP, d.styles.length, d.box, d.home, d.skipped, d.text.slice(0, 300));
    expect(d.items.length).toBeGreaterThan(0);
  });
  it('멀리 떨어진 부스러기는 처음 볼 자리에서 뺀다', () => {
    const many = Array.from({ length: 200 }, (_, i) => [i, i, i + 5, i + 5] as [number, number, number, number]);
    const { box, home } = extents([...many, [1e6, 1e6, 1e6 + 1, 1e6 + 1]]);
    expect(box[2]).toBeGreaterThan(1e6);
    expect(home[2]).toBeLessThan(400);
    expect(extents(many).home[2]).toBeGreaterThan(204);
  });
  it('해치 무늬는 경계 안에만 그린다', () => {
    const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const hole = [{ x: 4, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 6 }, { x: 4, y: 6 }];
    const flat = { angle: 0, base: { x: 0, y: 0.5 }, offset: { x: 0, y: 1 }, dashLengths: [] };
    expect(hatchLines([sq], [flat], 0)).toHaveLength(40);
    // 구멍을 지나는 두 줄은 둘로 끊긴다
    expect(hatchLines([sq, hole], [flat], 0)).toHaveLength(48);
    const turned = hatchLines([sq], [flat], Math.PI / 4)!;
    expect(turned.every((n) => n > -1e-6 && n < 10 + 1e-6)).toBe(true);
    const dashed = hatchLines([sq], [{ ...flat, dashLengths: [1, -1] }], 0)!;
    expect(dashed.length).toBe(200);
    expect(hatchLines([sq], [{ ...flat, offset: { x: 0, y: 0.0001 } }], 0)).toBeNull();
  });
  it('도면 문자의 특수 기호를 푼다', () => {
    expect(plainCodes('%%c25 %%p0.5 90%%d \\U+AC00')).toBe('Ø25 ±0.5 90° 가');
  });
});
