import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { inkBounds } from '../src/sheet/ink';
import { MM } from '../src/sheet/look';
import { clip, plateOf, type Layers, type Ops } from '../src/sheet/plate';
import { findScale, niceOf, PT_MM, valueOf } from '../src/sheet/scale';
import { toDxf } from '../src/sheet/todxf';
import { pack, segsIn, underBox, underWalls, unpack, type Plate, type Under } from '../src/sheet/under';
import { docOf } from './plan-dxf';
import { planPdf, type PlanOptions } from './plan-pdf';

async function read(data: Uint8Array): Promise<Plate> {
  const task = pdfjs.getDocument({ data, verbosity: 0 });
  const doc = await task.promise;
  const p = await plateOf(await doc.getPage(1), pdfjs.OPS as unknown as Ops, (await doc.getOptionalContentConfig()) as unknown as Layers);
  await task.destroy();
  return p;
}
const plan = (o?: PlanOptions) => read(planPdf(o));
/** 평면도의 mm 자리가 쪽에서 놓인 자리(pt, 위가 0) */
const spot = (x: number, y: number, per = 100) => [150 + x / (per * PT_MM), 150 + y / (per * PT_MM)];
const has = (p: Plate, a: number[], b: number[]) => segsIn(p, [Math.min(a[0], b[0]) - 1, Math.min(a[1], b[1]) - 1, Math.max(a[0], b[0]) + 1, Math.max(a[1], b[1]) + 1])
  .some((s) => [[0, 1, 2, 3], [2, 3, 0, 1]].some(([i, j, k, l]) => Math.hypot(s[i] - a[0], s[j] - a[1]) < 0.1 && Math.hypot(s[k] - b[0], s[l] - b[1]) < 0.1));

describe('PDF에서 선과 글자 뽑기', () => {
  it('벽과 기둥, 글자를 쪽의 자리 그대로 뽑는다', async () => {
    const p = await plan();
    expect([p.w, p.h]).toEqual([2384, 1684]);
    expect(has(p, spot(0, 0), spot(14400, 0))).toBe(true);
    expect(has(p, spot(6000, 200), spot(6000, 8800))).toBe(true);
    // 칠한 기둥의 모서리에도 달라붙을 수 있다
    expect(has(p, spot(6000, 4300), spot(6600, 4300))).toBe(true);
    const w = p.words.find((q) => q.s === '14,400')!;
    expect(w.a).toBeCloseTo(0);
    expect(p.words.find((q) => q.s === '9,000')!.a).toBeCloseTo(-Math.PI / 2);
  });
  it('종이 밖과 숨긴 레이어의 선은 뺀다', async () => {
    const p = await plan();
    expect(Math.max(...p.xy.filter((_, i) => !(i % 2)))).toBeLessThanOrEqual(2364.01);
    expect(has(p, [100, 1584], [900, 784])).toBe(false);
  });
  it('돌려 놓은 쪽은 보이는 대로 뽑는다', async () => {
    const p = await plan({ turn: 90 });
    expect([p.w, p.h]).toEqual([1684, 2384]);
    const [x, y] = spot(0, 0);
    const [x1] = spot(14400, 0);
    expect(has(p, [1684 - y, x], [1684 - y, x1])).toBe(true);
  });
  it('줄여 적었다가 펴도 같다', async () => {
    const p = await plan();
    const d = pack(p);
    const q = unpack(d);
    expect(q.xy.length).toBe(p.xy.length);
    expect(Math.max(...p.xy.map((n, i) => Math.abs(n - q.xy[i])))).toBeLessThan(0.01);
    expect(q.words.map((w) => w.s)).toEqual(p.words.map((w) => w.s));
    expect([...q.fill]).toEqual([...p.fill]);
    expect(d.length).toBeLessThan(6000);
  });
  it('네모 밖의 선은 잘라낸다', () => {
    expect(clip([0, 0, 10, 10], -5, 5, 15, 5)).toEqual([0, 5, 10, 5]);
    expect(clip([0, 0, 10, 10], -5, 5, -1, 5)).toBeNull();
    expect(clip([0, 0, 10, 10], 2, 2, 8, 8)).toEqual([2, 2, 8, 8]);
  });
});

describe('적힌 치수로 축척 알아내기', () => {
  it('치수로 읽을 글과 아닌 글을 가린다', () => {
    expect(['3,600', '3600', '14,400', '1200mm', 'W=900', '850.0'].map(valueOf)).toEqual([3600, 3600, 14400, 1200, 900, 850]);
    expect(['FL+3,600', '33.5', '12', 'A-101', 'R600', '3,60', '회의실 2700', '2,400x1,200'].map(valueOf)).toEqual(Array(8).fill(null));
  });
  it.each([30, 50, 60, 100, 150, 200, 300])('1/%i 도면', async (per) => {
    for (const end of ['tick', 'arrow'] as const) {
      const r = findScale(await plan({ per, end, paper: per < 60 ? [3370, 2384] : undefined }));
      expect(r.list[0].per, end).toBe(per);
      expect(r.list[0].hits).toBeGreaterThanOrEqual(8);
      expect(r.list[0].mm).toBeCloseTo(per * PT_MM, 6);
    }
  });
  it('쉼표가 없거나, 글이 치수선 가운데에 있거나, 돌려 놓은 쪽도 된다', async () => {
    for (const o of [{ comma: false }, { mid: true }, { mid: true, end: 'arrow' }, { turn: 90 }] as PlanOptions[]) expect(findScale(await plan(o)).list[0]?.per, JSON.stringify(o)).toBe(100);
  });
  it('SHX 글꼴로 적은 치수는 주석에서 읽는다', async () => {
    const p = await plan({ shx: true });
    expect(p.words.every((w) => w.shx)).toBe(true);
    expect(unpack(pack(p)).words.every((w) => w.shx)).toBe(true);
    expect(findScale(p).list[0].per).toBe(100);
  });
  it('종이에 맞춰 뽑아 흔한 축척이 아니어도 실제 크기를 안다', async () => {
    const r = findScale(await plan({ fit: 0.707 }));
    expect(r.list[0].per).toBeNull();
    expect(Math.abs(r.list[0].mm / ((100 * PT_MM) / 0.707) - 1)).toBeLessThan(0.002);
  });
  it('글로 적은 축척도 읽어 두고, 치수가 없으면 비워 둔다', async () => {
    expect(findScale(await plan({ note: 'SCALE 1/100 1:200' })).said).toEqual([100, 200]);
    const p = await plan();
    expect(findScale({ ...p, words: p.words.filter((w) => !valueOf(w.s)) })).toMatchObject({ list: [], all: 0 });
  });
  it('흔한 축척을 알아본다', () => {
    expect(niceOf(PT_MM * 100.2)).toBe(100);
    expect(niceOf(PT_MM * 141)).toBeNull();
  });
});

describe('깔아 둔 도면', () => {
  it('제도의 좌표로 벽처럼 쓸 선을 준다', async () => {
    const p = await plan();
    const u: Under = { name: 'a.pdf', page: 0, w: p.w, h: p.h, k: (100 * PT_MM) / 10, at: [0, 0], d: pack(p) };
    const o = 150 * u.k;
    expect(underBox(u)!.map(Math.round)).toEqual([0, 0, 8410, 5941]);
    const l = underWalls(u, [o - 5, o + 100, o + 25, o + 110]);
    expect(l.map((w) => Math.round(w.a[0] - o)).sort((a, b) => a - b)).toEqual([0, 20]);
    expect(Math.abs(l[0].a[1] - l[0].b[1])).toBeGreaterThan(850);
    expect(underWalls({ ...u, off: true }, [0, 0, 9000, 9000])).toEqual([]);
    expect(underWalls(u, [0, 0, 9000, 9000], 500, 3)).toHaveLength(3);
  });
  it('도면만 깔려 있어도 스케치의 크기를 알고, DXF에는 따로 나눈 레이어에 넣는다', async () => {
    const p = await plan();
    const u: Under = { name: '가.pdf', page: 0, w: p.w, h: p.h, k: (100 * PT_MM) / MM, at: [0, 0], d: pack(p) };
    const ink = { ...docOf([]), mode: 'plan' as const, under: u };
    expect(inkBounds(ink)?.map(Math.round)).toEqual(underBox(u)!.map(Math.round));
    const l = toDxf(ink, '방').split('\r\n');
    l.splice(0, l.indexOf('ENTITIES'));
    const on = (layer: string) => l.filter((v, i) => v === layer && +l[i - 1] === 8).length;
    expect([on('밑도면') > 40, on('밑도면_글자') > 10, on('벽')]).toEqual([true, true, 0]);
    expect(inkBounds({ ...ink, under: { ...u, off: true } })).toBeNull();
  });
});
