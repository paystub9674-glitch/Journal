import type { AcDbBlockTableRecord, AcDbDatabase, AcDbEntity } from '@mlightcad/data-model';
import { artOf, GOODS, kindOf, type SymItem } from '../symbols';
import { STEP, type Drawing } from './drawing';
import { flatten, openDb } from './flatten';
import { unitOf, UNITS } from './snap';
import type { Measure } from './text';

/** 도면 파일에서 찾은 블록 하나 */
export interface Found {
  item: SymItem;
  /** 도면에 놓인 수. 이름 없는 블록(동적 블록을 바꾼 것) 안에 든 것도 센다. */
  use: number;
  /** 처음에 골라 둘 것 */
  on: boolean;
}

/** 곡선 하나를 나누는 수 */
const CURVE = 10;
/** AutoCAD가 스스로 만들거나(*U, _Dot), 이름 없이 붙여 넣거나(A$C…), 다른 프로그램이 만든(zw$…) 블록 */
const OWN = /^[*_]|\$/;
/** 화살표와 점처럼 이보다 작은 것(mm)은 가구가 아니다 */
const LEAST = 20;

/** 블록 속성의 틀은 뺀다. 값은 도면에 놓인 것마다 다르고, 틀에는 'test' 같은 기본값만 들어 있다. */
const shapes = (r: AcDbBlockTableRecord) => ({ newDrawOrderIterator: () => [...(r.newDrawOrderIterator() as Iterable<AcDbEntity>)].filter((e) => e.type !== 'AttDef') }) as unknown as AcDbBlockTableRecord;

interface Insert extends AcDbEntity { blockName: string; scaleFactors?: { x: number; y: number } }
const isInsert = (e: AcDbEntity): e is Insert => 'blockName' in e && typeof e.blockName === 'string';

/** 블록마다 몇 번 놓였고, 어떤 배율로 가장 많이 놓였는지 */
function usage(db: AcDbDatabase): Map<string, { n: number; scale: number }> {
  const table = db.tables.blockTable;
  const all = new Map<string, Map<number, number>>();
  const walk = (list: Iterable<AcDbEntity>, times: number, k: number, deep: number) => {
    for (const e of list) {
      if (!isInsert(e)) continue;
      const name = e.blockName;
      const scale = k * Math.abs(e.scaleFactors?.x ?? 1);
      if (OWN.test(name)) {
        const own = deep < 6 && table.getAt(name);
        if (own) walk(own.newIterator() as Iterable<AcDbEntity>, times, scale, deep + 1);
        continue;
      }
      const at = all.get(name) ?? all.set(name, new Map()).get(name)!;
      const key = +scale.toPrecision(4);
      at.set(key, (at.get(key) ?? 0) + times);
    }
  };
  walk(table.modelSpace.newIterator() as Iterable<AcDbEntity>, 1, 1, 0);
  return new Map([...all].map(([name, by]) => {
    const list = [...by].sort((a, b) => b[1] - a[1]);
    return [name, { n: list.reduce((t, [, c]) => t + c, 0), scale: list[0][0] || 1 }];
  }));
}

/** 펼친 도면의 선과 면, 글을 블록의 좌표(y가 아래로)로 */
function partsOf(d: Drawing) {
  const lines: number[][] = [];
  const fills: number[][] = [];
  for (let i = 0; i < d.items.length; i += STEP) {
    const s = d.styles[d.items[i]];
    if (s.kind === 2 || s.mask) continue;
    // 해치 무늬는 작은 그림에서 뭉치기만 한다
    if (s.hatch) continue;
    let p = d.items[i + 1];
    let cur: number[] = [];
    const put = () => { if (cur.length > 2) (s.kind === 1 ? fills : lines).push(cur); cur = []; };
    const next = (): [number, number] => { const q: [number, number] = [d.xy[p], -d.xy[p + 1]]; p += 2; return q; };
    for (let o = d.items[i + 3]; o < d.items[i + 4]; o++) {
      const op = d.ops[o];
      if (op === 0) { put(); cur.push(...next()); }
      else if (op === 1) cur.push(...next());
      else if (op === 3) { if (s.kind === 0) cur.push(cur[0], cur[1]); }
      else {
        const [ax, ay] = [cur[cur.length - 2], cur[cur.length - 1]];
        const [[bx, by], [cx, cy], [ex, ey]] = [next(), next(), next()];
        for (let k = 1; k <= CURVE; k++) {
          const t = k / CURVE;
          const u = 1 - t;
          cur.push(u * u * u * ax + 3 * u * u * t * bx + 3 * u * t * t * cx + t * t * t * ex, u * u * u * ay + 3 * u * u * t * by + 3 * u * t * t * cy + t * t * t * ey);
        }
      }
    }
    put();
  }
  const texts = d.texts.filter((t) => t.s.trim()).map((t) => {
    const [a, b, c, e, x, y] = t.m;
    // 글의 왼쪽 아래에서 가운데로
    return { s: t.s.trim(), x: x + (a * t.w) / 2 + c * 0.36, y: -(y + (b * t.w) / 2 + e * 0.36), h: Math.hypot(c, e), a: Math.atan2(-b, a), w: t.w };
  });
  return { lines, fills, texts };
}

/** 도면에 든 블록을 서랍에 담을 모습으로 바꾼다. 많이 쓴 것부터 */
export async function readBlocks(bytes: ArrayBuffer, type: 'dwg' | 'dxf', measure: Measure): Promise<Found[]> {
  const db = await openDb(bytes, type);
  const uses = usage(db);
  // 단위가 적혀 있지 않은 도면은 전체 크기를 보고 정한다
  const { box } = flatten(db, measure, db.tables.blockTable.modelSpace);
  const mm = UNITS[unitOf(db.insunits, Math.max(box[2] - box[0], box[3] - box[1])).unit];
  const out: Found[] = [];
  for (const r of db.tables.blockTable.newIterator()) {
    const name = r.name.split('|').pop()!.trim();
    if (!name || OWN.test(r.name)) continue;
    let made: ReturnType<typeof artOf>;
    try {
      const { lines, fills, texts } = partsOf(flatten(db, measure, shapes(r)));
      made = artOf(lines, fills, texts);
    } catch {
      continue;
    }
    if (!made) continue;
    const { art, x, y, k } = made;
    const use = uses.get(r.name);
    const long = (Math.max(art.w, art.h) / k) * (use?.scale ?? 1) * mm;
    if (long < LEAST) continue;
    const kind = kindOf(name);
    const o = r.origin ?? { x: 0, y: 0 };
    out.push({
      item: { id: `cad:${name.toLowerCase()}`, n: name, b: name, k: kind, ...art, mm: +long.toPrecision(5), o: [Math.round((o.x - x) * k), Math.round((-o.y - y) * k)], at: 0 },
      use: use?.n ?? 0, on: !!use && GOODS.includes(kind)
    });
  }
  return out.sort((a, b) => b.use - a.use || (a.item.n < b.item.n ? -1 : 1));
}
