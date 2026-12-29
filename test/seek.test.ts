import { describe, expect, it } from 'vitest';
import { BASE } from '../src/sheet/symbase';
import { namesOf, seekBlocks, useful } from '../src/sheet/seek';
import { SIZE, type SymItem } from '../src/sheet/symbols';
import type { Plate } from '../src/sheet/under';

const PT = 25.4 / 72;
const of = (id: string) => BASE.find((s) => s.id === `std:${id}`)!;

/** 선을 모아 도면 한 쪽을 만든다. 좌표는 실제의 mm로 받는다. */
function plan(mm: number, w = 1190, h = 842) {
  const [xy, from, fill]: number[][] = [[], [], []];
  const line = (p: readonly number[], full = 0) => { from.push(xy.length / 2); fill.push(full); for (const n of p) xy.push(n / mm); };
  return {
    line,
    /** @param cut 꺾인 선을 토막마다 따로 긋는다 @param grow 제품이 달라 조금 다른 크기 */
    put(s: SymItem, x: number, y: number, { turn = 0, flip = false, cut = false, grow = [1, 1] as number[], bend = 0 } = {}) {
      const k = s.mm! / SIZE;
      const t = (turn * Math.PI) / 2;
      for (const l of s.l) {
        const p = l.flatMap((_, i) => {
          if (i % 2) return [];
          const [a, b] = [(l[i] - s.w / 2) * k * grow[0] * (flip ? -1 : 1), (l[i + 1] - s.h / 2) * k * grow[1]];
          const c = b + bend * Math.sin(a / 90);
          return [x + a * Math.cos(t) - c * Math.sin(t), y + a * Math.sin(t) + c * Math.cos(t)];
        });
        if (cut) for (let i = 2; i < p.length; i += 2) line(p.slice(i - 2, i + 2)); else line(p);
      }
    },
    room(x: number, y: number, a: number, b: number) {
      line([x, y, x + a, y, x + a, y + b, x, y + b, x, y]);
      line([x - 200, y - 200, x + a + 200, y - 200, x + a + 200, y + b + 200, x - 200, y + b + 200, x - 200, y - 200]);
    },
    done: (): Plate => ({ w, h, xy: Float32Array.from(xy), from: Uint32Array.from([...from, xy.length / 2]), fill: Uint8Array.from(fill), words: [] })
  };
}
const near = (a: number, b: number) => Math.abs(a / b - 1);

describe('블록으로 축척 짐작하기', () => {
  it('크기가 정해진 블록만 쓰고 문은 쓰지 않는다', () => {
    const l = BASE.filter(useful).map((s) => s.id);
    expect(l).toContain('std:toilet');
    for (const id of ['door', 'stairs', 'outlet', 'car', 'tree', 'hydrant']) expect(l).not.toContain(`std:${id}`);
  });
  it('화장실의 위생기구에서 흔하지 않은 축척을 알아낸다', async () => {
    const mm = PT * 98.7;
    const p = plan(mm);
    p.room(3000, 3000, 5000, 3200);
    p.put(of('toilet'), 3600, 3355);
    p.put(of('toilet'), 4700, 3355, { cut: true });
    p.put(of('toilet'), 7650, 4400, { turn: 1 });
    p.put(of('basin'), 5000, 5975, { turn: 2 });
    p.put(of('basin'), 6000, 5975, { turn: 2, cut: true });
    const [r] = await seekBlocks(p.done(), BASE);
    expect(near(r.mm, mm)).toBeLessThan(0.01);
    expect(namesOf(r.hits)).toBe('양변기 3개, 세면대 2개');
    const t = r.hits.find((h) => h.n === '양변기')!;
    expect(Math.hypot(t.at.c[0] * mm - 3600, t.at.c[1] * mm - 3355)).toBeLessThan(30);
  });
  it('제품이 달라 크기와 비율이 조금 달라도 가까운 축척을 낸다', async () => {
    const mm = PT * 50;
    const p = plan(mm);
    p.room(2000, 2000, 4000, 3000);
    p.put(of('toilet'), 2600, 2380, { grow: [0.95, 1.06] });
    p.put(of('basin'), 3700, 2230, { grow: [1.08, 0.99] });
    p.put(of('bed15'), 9000, 5000, { grow: [1.02, 1.0] });
    const [r] = await seekBlocks(p.done(), BASE);
    expect(near(r.mm, mm)).toBeLessThan(0.05);
    expect(r.hits.length).toBe(3);
  });
  it('회의 탁자와 의자, 돌리고 뒤집은 가구도 찾는다', async () => {
    const mm = PT * 200;
    const p = plan(mm);
    p.room(20000, 20000, 9000, 6000);
    p.put(of('meet8'), 24000, 23000, { turn: 1, flip: true });
    for (let i = 0; i < 6; i++) p.put(of('chair2'), 32000 + i * 900, 21000, { turn: i % 4 });
    p.put(of('sofa3'), 40000, 30000, { turn: 3 });
    const [r] = await seekBlocks(p.done(), BASE);
    expect(near(r.mm, mm)).toBeLessThan(0.03);
    expect(r.hits.length).toBeGreaterThanOrEqual(4);
  });
  it('가져온 내 블록과 똑같은 그림이 있으면 그 크기로 꼭 맞춘다', async () => {
    const mm = PT * 131.4;
    const own: SymItem = { ...of('copier'), id: 'cad:abc', n: '우리 복합기', k: 'gear', mm: 1130, l: [...of('copier').l, [300, 300, 1500, 900, 2800, 3500]] };
    const p = plan(mm);
    p.room(5000, 5000, 7000, 7000);
    p.put(own, 6000, 6000, { turn: 1 });
    p.put(of('basin'), 9000, 5300, { grow: [1.05, 1.05] });
    const [r] = await seekBlocks(p.done(), [own, ...BASE]);
    expect(near(r.mm, mm)).toBeLessThan(0.002);
    expect(r.hits.some((h) => h.id === 'cad:abc')).toBe(true);
  });
  it('벽과 글자처럼 생긴 선만 있으면 아무것도 내놓지 않는다', async () => {
    const mm = PT * 100;
    const p = plan(mm);
    p.room(3000, 3000, 9000, 6000);
    p.room(14000, 3000, 3000, 6000);
    // 기둥, 네모난 칸, 둥근 축선 표시, 낙서 같은 선
    for (let i = 0; i < 12; i++) p.line([3000 + i * 2000, 12000, 3600 + i * 2000, 12000, 3600 + i * 2000, 12600, 3000 + i * 2000, 12600, 3000 + i * 2000, 12000]);
    for (let i = 0; i < 6; i++) p.line(Array.from({ length: 33 }, (_, k) => [4000 + i * 3000 + 400 * Math.cos((k * Math.PI) / 16), 15000 + 400 * Math.sin((k * Math.PI) / 16)]).flat());
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 400; i++) { const [x, y] = [20000 + r() * 15000, 3000 + r() * 15000]; p.line([x, y, x + r() * 900 - 450, y + r() * 900 - 450, x + r() * 900 - 450, y + r() * 900 - 450]); }
    expect(await seekBlocks(p.done(), BASE)).toEqual([]);
  });
  it('선이 아주 많아도 오래 걸리지 않는다', async () => {
    const mm = PT * 100;
    const p = plan(mm, 3370, 2384);
    let seed = 3;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60000; i++) {
      const [x, y, a] = [r() * 110000, r() * 79000, 80 + r() * 900];
      const b = 80 + r() * 900;
      p.line(i % 3 ? [x, y, x + a, y + b] : [x, y, x + a, y, x + a, y + b, x, y + b, x, y]);
    }
    for (let i = 0; i < 40; i++) p.put(of('toilet'), 5000 + i * 2500, 82000);
    const [s] = await seekBlocks(p.done(), BASE);
    expect(near(s.mm, mm)).toBeLessThan(0.03);
  }, 60_000);
});
