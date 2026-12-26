import {
  AcDbDatabase, AcDbDatabaseConverterManager, acdbHostApplicationServices, AcDbRenderingCache, AcGeMatrix3d, AcGiContext,
  type AcCmColor, type AcDbBlockTableRecord, type AcDbEntity, type AcGeArea2d, type AcGeCircArc3d, type AcGeEllipseArc3d, type AcGePoint3dLike, type AcGiEntity,
  type AcGiMTextData, type AcGiRenderer, type AcGiSubEntityTraits, type AcGiTextStyle
} from '@mlightcad/data-model';
import { AcDbLibreDwgMainThreadConverter } from '@mlightcad/libredwg-converter/node';
import type { Drawing } from './drawing';
import { hatchLines } from './hatch';
import { layoutText, type Measure, type Run } from './text';

/** 2차원 아핀 변환. x' = a·x + c·y + e, y' = b·x + d·y + f */
type M = [number, number, number, number, number, number];
const mul = (p: M, q: M): M => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]
];

interface Prim {
  kind: 0 | 1 | 2;
  /** 0 이동, 1 선, 2 곡선(점 3개), 3 닫기 */
  ops: number[];
  xy: number[];
  rgb: number;
  byLayer: boolean;
  weight: number;
  alpha: number;
  dash: number[] | null;
  /** 바탕색으로 덮는 면 */
  mask: boolean;
  /** 해치 무늬의 선 */
  hatch?: boolean;
  runs?: Run[];
  /** 길이가 무한한 선은 도면 크기를 잴 때 뺀다 */
  endless?: boolean;
}

class Item implements AcGiEntity {
  objectId = '';
  ownerId = '';
  layerName = '';
  visible = true;
  userData = {};
  kids: Item[] = [];
  prims: Prim[] = [];
  m: M | null = null;
  constructor(prims: Prim[] = [], kids: Item[] = []) {
    this.prims = prims;
    this.kids = kids;
  }
  get childCount() {
    return this.kids.length;
  }
  addChild(c: AcGiEntity) {
    this.kids.push(c as Item);
  }
  applyMatrix(x: AcGeMatrix3d) {
    const e = x.elements;
    const m: M = [e[0], e[1], e[4], e[5], e[12], e[13]];
    this.m = this.m ? mul(m, this.m) : m;
  }
  highlight() {}
  unhighlight() {}
  fastDeepClone(): Item {
    // 안쪽은 바뀌지 않으므로 그대로 나눠 쓴다
    const c = new Item(this.prims, this.kids);
    Object.assign(c, { objectId: this.objectId, ownerId: this.ownerId, layerName: this.layerName, visible: this.visible, m: this.m });
    return c;
  }
}

const K = 0.5522847498;

class Flattener implements AcGiRenderer<Item> {
  context = AcGiContext.fromBackgroundColor(0xffffff);
  subEntityTraits = { fillType: { solidFill: true, patternAngle: 0, definitionLines: [] } } as unknown as AcGiSubEntityTraits;
  ltscale = 1;
  constructor(private measure: Measure) {}

  private prim(kind: Prim['kind'], ops: number[], xy: number[]): Item {
    const t = this.subEntityTraits;
    let dash: number[] | null = null;
    const pat = t.lineType?.pattern;
    if (kind === 0 && pat?.length && t.lineType.totalPatternLength > 0) {
      const k = this.ltscale * (t.lineTypeScale || 1);
      dash = [];
      // 선과 빈칸이 번갈아 나오게 맞춘다. 길이 0은 점이다.
      for (const { elementLength: n } of pat) {
        const on = n >= 0;
        const last = dash.length - 1;
        if (dash.length % 2 === (on ? 0 : 1)) dash.push(Math.abs(n) * k);
        else if (last >= 0) dash[last] += Math.abs(n) * k;
      }
      if (dash.length % 2) dash.push(0);
      if (!dash.some((n) => n > 0)) dash = null;
    }
    const a = t.transparency as { isByAlpha?: boolean; alpha?: number } | undefined;
    return new Item([{
      kind, ops, xy, dash,
      rgb: this.context.resolveSubEntityTraitsRgb(t),
      byLayer: !!t.isColorByLayer,
      weight: t.lineWeight ?? -3,
      alpha: a?.isByAlpha && a.alpha !== undefined ? a.alpha / 255 : 1,
      mask: !!t.isBackgroundFill
    }]);
  }

  group(items: Item[]) {
    return new Item([], items.filter(Boolean));
  }
  point(p: AcGePoint3dLike) {
    return this.prim(0, [0, 1], [p.x, p.y, p.x, p.y]);
  }
  private arc(o: AcGePoint3dLike, ux: number, uy: number, vx: number, vy: number, from: number, to: number, closed: boolean) {
    const n = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2) - 1e-9));
    const d = (to - from) / n;
    const k = closed && n === 4 ? K : (4 / 3) * Math.tan(d / 4);
    const at = (c: number, s: number) => [o.x + ux * c + vx * s, o.y + uy * c + vy * s];
    const ops = [0];
    const xy = at(Math.cos(from), Math.sin(from));
    for (let i = 0; i < n; i++) {
      const a = from + d * i;
      const b = a + d;
      const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
      xy.push(...at(ca - k * sa, sa + k * ca), ...at(cb + k * sb, sb - k * cb), ...at(cb, sb));
      ops.push(2);
    }
    if (closed) ops.push(3);
    return this.prim(0, ops, xy);
  }
  circularArc(a: AcGeCircArc3d) {
    const u = a.refVec;
    const n = a.normal;
    const r = a.radius;
    // v = n × u
    const vx = n.y * u.z - n.z * u.y;
    const vy = n.z * u.x - n.x * u.z;
    const to = a.closed ? a.startAngle + Math.PI * 2 : a.endAngle > a.startAngle ? a.endAngle : a.endAngle + Math.PI * 2;
    return this.arc(a.center, u.x * r, u.y * r, vx * r, vy * r, a.startAngle, to, a.closed);
  }
  ellipticalArc(a: AcGeEllipseArc3d) {
    const u = a.majorAxis;
    const n = a.normal;
    const vx = n.y * u.z - n.z * u.y;
    const vy = n.z * u.x - n.x * u.z;
    const l = Math.hypot(u.x, u.y, u.z) || 1;
    const to = a.closed ? a.startAngle + Math.PI * 2 : a.endAngle > a.startAngle ? a.endAngle : a.endAngle + Math.PI * 2;
    return this.arc(a.center, (u.x / l) * a.majorAxisRadius, (u.y / l) * a.majorAxisRadius, (vx / l) * a.minorAxisRadius, (vy / l) * a.minorAxisRadius, a.startAngle, to, a.closed);
  }
  lines(p: AcGePoint3dLike[]) {
    const xy: number[] = [];
    for (const q of p) xy.push(q.x, q.y);
    return this.prim(0, p.map((_, i) => (i ? 1 : 0)), xy);
  }
  lineSegments(a: Float32Array, size: number, idx: Uint16Array) {
    const xy: number[] = [];
    const ops: number[] = [];
    for (let i = 0; i < idx.length; i++) {
      xy.push(a[idx[i] * size], a[idx[i] * size + 1]);
      ops.push(i % 2);
    }
    return this.prim(0, ops, xy);
  }
  triangleMesh(a: Float64Array, idx: Uint32Array) {
    const xy: number[] = [];
    const ops: number[] = [];
    for (let i = 0; i + 2 < idx.length; i += 3) {
      for (let k = 0; k < 3; k++) xy.push(a[idx[i + k] * 3], a[idx[i + k] * 3 + 1]);
      ops.push(0, 1, 1, 3);
    }
    return this.prim(1, ops, xy);
  }
  private loops(list: { x: number; y: number }[][]) {
    const xy: number[] = [];
    const ops: number[] = [];
    for (const l of list) {
      if (l.length < 2) continue;
      l.forEach((p, i) => { xy.push(p.x, p.y); ops.push(i ? 1 : 0); });
      ops.push(3);
    }
    return { xy, ops };
  }
  offsetRing(o: AcGePoint3dLike[], i: AcGePoint3dLike[]) {
    const { xy, ops } = this.loops([o, i]);
    return this.prim(1, ops, xy);
  }
  area(area: AcGeArea2d) {
    const loops = area.getPoints(100);
    const f = this.subEntityTraits.fillType;
    const { xy, ops } = this.loops(loops);
    if (f.solidFill || f.gradient || !f.definitionLines?.length) {
      const it = this.prim(1, ops, xy);
      if (f.gradient?.startColor !== undefined) it.prims[0].rgb = f.gradient.startColor & 0xffffff;
      return it;
    }
    const out = this.group([]);
    if (f.backgroundColor) {
      const bg = this.prim(1, ops, xy);
      bg.prims[0].rgb = this.context.resolveSubEntityTraitsRgb({ ...this.subEntityTraits, color: f.backgroundColor as AcCmColor });
      bg.prims[0].byLayer = false;
      out.addChild(bg);
    }
    const seg = hatchLines(loops, f.definitionLines, f.patternAngle);
    if (seg) {
      const h = this.prim(0, seg.map((_, i) => (i % 2)).slice(0, seg.length / 2), seg);
      h.prims[0].dash = null;
      h.prims[0].weight = 0;
      h.prims[0].hatch = true;
      out.addChild(h);
    } else {
      // 무늬가 너무 촘촘하면 옅은 면으로 대신한다
      const h = this.prim(1, ops, xy);
      h.prims[0].alpha *= 0.3;
      out.addChild(h);
    }
    return out;
  }
  mtext(d: AcGiMTextData, style: AcGiTextStyle) {
    const it = this.prim(2, [], []);
    it.prims[0].runs = layoutText(d, style, this.measure);
    return it;
  }
  shape() {
    return this.group([]);
  }
  image() {
    return this.group([]);
  }
  setFontMapping() {}
}

const MAX_NUMBERS = 24_000_000;

export async function openDb(bytes: ArrayBuffer, type: 'dwg' | 'dxf'): Promise<AcDbDatabase> {
  AcDbDatabaseConverterManager.instance.register('dwg', new AcDbLibreDwgMainThreadConverter());
  const db = new AcDbDatabase();
  acdbHostApplicationServices().workingDatabase = db;
  await db.read(bytes, { minimumChunkSize: 5000, readOnly: true, circleSides: 120 } as Parameters<AcDbDatabase['read']>[1], type);
  return db;
}

/** 도면의 모형 공간을 화면에 그릴 목록으로 바꾼다 */
export async function readDrawing(bytes: ArrayBuffer, type: 'dwg' | 'dxf', measure: Measure): Promise<Drawing> {
  const db = await openDb(bytes, type);
  return flatten(db, measure, db.tables.blockTable.modelSpace);
}

/** 모형 공간이나 블록 하나에 든 객체를 펼친다 */
export function flatten(db: AcDbDatabase, measure: Measure, space: Pick<AcDbBlockTableRecord, 'newDrawOrderIterator'>): Drawing {
  const r = new Flattener(measure);
  r.ltscale = db.ltscale || 1;
  AcDbRenderingCache.instance.clear();

  const layers = new Map<string, { off: boolean; frozen: boolean; rgb: number }>();
  for (const l of db.tables.layerTable.newIterator())
    layers.set(l.name, {
      off: l.isOff,
      frozen: l.isFrozen,
      rgb: r.context.resolveSubEntityTraitsRgb({ ...r.subEntityTraits, color: l.color, isColorByLayer: true } as AcGiSubEntityTraits)
    });

  const xy: number[] = [];
  const ops: number[] = [];
  const styles = new Map<string, number>();
  const out: Drawing = { xy: new Float64Array(), ops: new Uint8Array(), items: new Float64Array(), styles: [], texts: [], box: [0, 0, 0, 0], home: [0, 0, 0, 0], text: '', skipped: 0, unit: db.insunits };
  /** 한 항목 = 모양 번호, xy 시작, xy 끝, ops 시작, ops 끝, 최소 x·y, 최대 x·y */
  const items: number[] = [];
  const words: string[] = [];
  const seen: [number, number, number, number][] = [];

  const styleOf = (s: Drawing['styles'][number]) => {
    const key = JSON.stringify(s);
    let i = styles.get(key);
    if (i === undefined) {
      styles.set(key, (i = out.styles.length));
      out.styles.push(s);
    }
    return i;
  };

  const walk = (n: Item, m: M | null, inherited: string | null, endless: boolean) => {
    if (!n.visible) return;
    // 블록 안의 0번 도면층 객체는 블록이 놓인 도면층을 따른다
    const own = n.layerName || inherited || '0';
    const layer = own === '0' && inherited ? inherited : own;
    const l = layers.get(layer);
    if (l?.frozen) return;
    const t = n.m ? (m ? mul(m, n.m) : n.m) : m;
    if (!l?.off)
      for (const p of n.prims) {
        if (xy.length > MAX_NUMBERS) { out.skipped++; continue; }
        const rgb = p.byLayer && layer !== own && l ? l.rgb : p.rgb;
        const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        const grow = (x: number, y: number) => {
          if (x < box[0]) box[0] = x;
          if (y < box[1]) box[1] = y;
          if (x > box[2]) box[2] = x;
          if (y > box[3]) box[3] = y;
        };
        if (p.kind === 2) {
          for (const run of p.runs ?? []) {
            const q = t ? mul(t, run.m) : run.m;
            for (const [x, y] of [[0, 0], [run.w, 0], [0, 1], [run.w, 1]]) grow(q[0] * x + q[2] * y + q[4], q[1] * x + q[3] * y + q[5]);
            const s = styleOf({ kind: 2, rgb: run.rgb ?? rgb, weight: 0, alpha: p.alpha, dash: null, mask: false });
            items.push(s, out.texts.length, 0, 0, 0, ...box);
            out.texts.push({ s: run.s, m: q, w: run.w, font: run.font, under: run.under });
            words.push(run.s);
            if (run.end) words.push('\n');
          }
          words.push('\n');
        } else {
          const x0 = xy.length;
          const o0 = ops.length;
          for (let i = 0; i < p.xy.length; i += 2) {
            const x = p.xy[i];
            const y = p.xy[i + 1];
            const X = t ? t[0] * x + t[2] * y + t[4] : x;
            const Y = t ? t[1] * x + t[3] * y + t[5] : y;
            xy.push(X, Y);
            grow(X, Y);
          }
          for (const o of p.ops) ops.push(o);
          items.push(styleOf({ kind: p.kind, rgb, weight: p.weight, alpha: p.alpha, dash: p.dash, mask: p.mask, ...(p.hatch ? { hatch: true } : {}) }), x0, xy.length, o0, ops.length, ...box);
        }
        if (!endless && Number.isFinite(box[0]) && Number.isFinite(box[3])) seen.push(box);
      }
    for (const k of n.kids) walk(k, t, layer, endless);
  };

  for (const e of space.newDrawOrderIterator() as Iterable<AcDbEntity>) {
    try {
      const it = e.worldDraw(r) as Item | undefined;
      if (it) walk(it, null, null, /^(xline|ray)$/i.test(e.type));
    } catch {
      out.skipped++;
    }
  }
  AcDbRenderingCache.instance.clear();

  out.xy = Float64Array.from(xy);
  out.ops = Uint8Array.from(ops);
  out.items = Float64Array.from(items);
  out.text = words.join('').replace(/\n{2,}/g, '\n').trim();
  Object.assign(out, extents(seen));
  return out;
}

/** 도면 전체 크기와, 멀리 떨어진 부스러기를 뺀 처음 볼 자리 */
export function extents(b: [number, number, number, number][]): Pick<Drawing, 'box' | 'home'> {
  if (!b.length) return { box: [0, 0, 100, 100], home: [0, 0, 100, 100] };
  const box: Drawing['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const q of b) {
    box[0] = Math.min(box[0], q[0]);
    box[1] = Math.min(box[1], q[1]);
    box[2] = Math.max(box[2], q[2]);
    box[3] = Math.max(box[3], q[3]);
  }
  // 객체가 몰려 있는 자리를 찾고, 거기에 다 들어가는 것만으로 크기를 잰다
  const span = (i: 0 | 1): [number, number] => {
    const c = b.map((q) => (q[i] + q[i + 2]) / 2).sort((x, y) => x - y);
    const at = (f: number) => c[Math.floor((c.length - 1) * f)];
    const wide = Math.max(at(0.8) - at(0.2), 1e-9);
    return [at(0.2) - wide * 2.5, at(0.8) + wide * 2.5];
  };
  const [x0, x1] = span(0);
  const [y0, y1] = span(1);
  const near: Drawing['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const q of b)
    if (q[0] >= x0 && q[2] <= x1 && q[1] >= y0 && q[3] <= y1) {
      near[0] = Math.min(near[0], q[0]);
      near[1] = Math.min(near[1], q[1]);
      near[2] = Math.max(near[2], q[2]);
      near[3] = Math.max(near[3], q[3]);
    }
  const size = (q: Drawing['box']) => Math.max(q[2] - q[0], q[3] - q[1]);
  const home = b.length > 8 && size(near) > 0 && size(box) > 5 * size(near) ? near : box;
  const pad = (q: Drawing['box'], f: number): Drawing['box'] => {
    const s = (size(q) || 1) * f;
    return [q[0] - s, q[1] - s, q[2] + s, q[3] + s];
  };
  // 도면 둘레에도 메모를 적을 수 있게 여백을 둔다
  return { box: pad(box, 0.08), home: pad(home, 0.02) };
}
