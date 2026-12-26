/*
 * DXF 파일 쓰기. 도면의 뜻은 모르고, 선과 글, 블록, 치수를 AutoCAD가 읽는 글로 옮기기만 한다.
 * 형식은 AutoCAD 2007(AC1021)이다. 글이 UTF-8이라 한글 레이어와 글자가 그대로 들어가고, 그 뒤의 AutoCAD와 LT가 모두 읽는다.
 * AutoCAD는 빠진 것이 있으면 파일을 통째로 버리므로, 표와 사전은 쓰지 않는 것도 갖추어 적는다.
 * 좌표는 도면 단위(mm)이고 y는 위로 간다.
 */
export type P = readonly [number, number];
type Code = number;
type Tag = [Code, string | number];

/** AutoCAD가 이름에 쓰지 못하는 글자를 바꾼다 */
export function nameOf(s: string, or = '이름없음'): string {
  const t = s.replace(/[<>/\\":;?*|,=`\u0000-\u001f\u007f]/g, '_').trim().slice(0, 200).trim();
  return t || or;
}
const num = (n: number) => {
  const s = (Number.isFinite(n) ? n : 0).toFixed(6).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
/** 여러 줄 글(MTEXT)의 내용. 줄은 \P로 나눈다. */
export const mtextOf = (s: string) =>
  s.replace(/\r\n?/g, '\n').replace(/[\\{}]/g, '\\$&').replace(/\n/g, '\\P').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\^/g, '^ ');

export interface Look {
  layer?: string;
  /** AutoCAD 색 번호. 없으면 레이어를 따르고, 0이면 블록을 따른다. */
  aci?: number;
  /** #rrggbb */
  rgb?: string;
  /** 선 굵기(1/100 mm) */
  weight?: number;
}
export interface LayerLook { aci: number; weight?: number; line?: string; plot?: boolean }
/** 화살표의 모양. AutoCAD에 늘 있는 이름이다. */
export type Arrow = '_ArchTick' | '_Dot' | '_Open' | '';
export interface DimLook {
  /** 출력 축척의 분모. 아래의 길이는 모두 종이에서의 mm이고, 도면에서는 여기에 scale을 곱한 만큼이 된다. */
  scale: number;
  text: number;
  style: string;
  arrow: Arrow;
  size: number;
  /** 치수선과 글 사이 */
  gap: number;
  /** 글을 치수선 위에 적는다. 아니면 치수선 가운데를 끊고 적는다. */
  above: boolean;
  /** 치수보조선을 그린다 */
  ext: boolean;
  /** 잰 자리에서 치수보조선까지, 치수선을 넘어가는 길이, 빗금에서 치수선이 넘어가는 길이 */
  off: number;
  over: number;
  past: number;
}
/** 맑은 고딕으로 적은 글의 폭. h는 AutoCAD의 글자 높이(대문자의 높이)다. 치수선을 끊을 자리와 방에 들어가는지 볼 때 쓴다. */
export const wideOf = (s: string, h: number) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 1.28 : ',. '.includes(c) ? 0.36 : 0.78), 0) * h;

/** 선을 담는 곳. 도면 전체이거나 블록 하나다. */
export class Space {
  readonly tags: Tag[] = [];
  count = 0;
  private edge: [number, number, number, number] | null = null;
  constructor(protected readonly file: Dxf, readonly owner: string) {}

  /** 그린 것이 차지하는 자리(왼쪽 아래와 오른쪽 위). 글의 폭은 어림한 것이다. 없으면 null */
  box() {
    return this.edge;
  }
  private grow(...p: readonly P[]) {
    for (const [x, y] of p) {
      const e = this.edge;
      this.edge = e ? [Math.min(e[0], x), Math.min(e[1], y), Math.max(e[2], x), Math.max(e[3], y)] : [x, y, x, y];
    }
  }

  private open(type: string, sub: string, l: Look, base: Look): string {
    const id = this.file.next();
    this.count++;
    const look = { ...base, ...l };
    this.tags.push([0, type], [5, id], [330, this.owner], [100, 'AcDbEntity'], [8, look.layer ?? '0']);
    if (look.rgb) {
      const n = parseInt(look.rgb.slice(1), 16);
      this.tags.push([62, aciOf(n)], [420, n]);
    } else if (look.aci !== undefined) this.tags.push([62, look.aci]);
    if (look.weight !== undefined) this.tags.push([370, look.weight]);
    this.tags.push([100, sub]);
    return id;
  }
  /** 이 곳에 그리는 모든 것의 처음 모습 */
  look: Look = {};
  private put(...t: Tag[]) {
    this.tags.push(...t);
    return this;
  }
  line(a: P, b: P, l: Look = {}) {
    this.open('LINE', 'AcDbLine', l, this.look);
    this.grow(a, b);
    return this.put([10, a[0]], [20, a[1]], [30, 0], [11, b[0]], [21, b[1]], [31, 0]);
  }
  /** 꺾인 선. 점이 하나면 그리지 않는다. bulge는 그 점에서 다음 점까지의 호다. */
  poly(p: readonly (P | readonly [number, number, number])[], closed = false, l: Look = {}, wide = 0) {
    if (p.length < 2) return this;
    this.open('LWPOLYLINE', 'AcDbPolyline', l, this.look);
    this.grow(...p.map((v): P => [v[0], v[1]]));
    return this.put([90, p.length], [70, closed ? 1 : 0], [43, wide], ...p.flatMap((v): Tag[] => [[10, v[0]], [20, v[1]], ...(v[2] ? [[42, v[2]] as Tag] : [])]));
  }
  circle(c: P, r: number, l: Look = {}) {
    this.open('CIRCLE', 'AcDbCircle', l, this.look);
    this.grow([c[0] - r, c[1] - r], [c[0] + r, c[1] + r]);
    return this.put([10, c[0]], [20, c[1]], [30, 0], [40, r]);
  }
  /** 가운데 c에서 from도부터 to도까지 왼쪽으로 도는 호 */
  arc(c: P, r: number, from: number, to: number, l: Look = {}) {
    const turn = (a: number) => ((a % 360) + 360) % 360;
    this.open('ARC', 'AcDbCircle', l, this.look);
    const all = turn(to - from) || 360;
    for (let i = 0; i <= 8; i++) {
      const a = ((from + (all * i) / 8) * Math.PI) / 180;
      this.grow([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
    }
    return this.put([10, c[0]], [20, c[1]], [30, 0], [40, r], [100, 'AcDbArc'], [50, turn(from)], [51, turn(to)]);
  }
  /** 칠한 면. 점이 셋 이상인 다각형이다. */
  fill(p: readonly P[], l: Look = {}) {
    if (p.length < 3) return this;
    this.open('HATCH', 'AcDbHatch', l, this.look);
    this.grow(...p);
    return this.put([10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1], [2, 'SOLID'], [70, 1], [71, 0], [91, 1], [92, 3], [72, 0], [73, 1], [93, p.length],
      ...p.flatMap(([x, y]): Tag[] => [[10, x], [20, y]]), [97, 0], [75, 0], [76, 1], [98, 0]);
  }
  /** 칠한 삼각형이나 네모 */
  solid(p: readonly P[], l: Look = {}) {
    // 네 번째 점은 세 번째와 엇갈려 적는다. 삼각형이면 세 번째를 되풀이한다.
    const [a, b, c, d = c] = p;
    this.open('SOLID', 'AcDbTrace', l, this.look);
    this.grow(...p);
    return this.put(...[a, b, d, c].flatMap((v, i): Tag[] => [[10 + i, v[0]], [20 + i, v[1]], [30 + i, 0]]));
  }
  point(p: P, l: Look = {}) {
    this.open('POINT', 'AcDbPoint', l, this.look);
    return this.put([10, p[0]], [20, p[1]], [30, 0]);
  }
  /**
   * 글. at은 글의 가운데이고, turn은 기울기(도)다.
   * @param corner 가운데 대신 왼쪽 위를 at에 맞춘다
   */
  text(s: string, at: P, h: number, { style = 'Standard', turn = 0, corner = false, ...l }: Look & { style?: string; turn?: number; corner?: boolean } = {}) {
    if (!s.trim()) return this;
    this.open('MTEXT', 'AcDbMText', l, this.look);
    const rows = s.split('\n');
    const [w, high] = [Math.max(...rows.map((r) => wideOf(r, h))), h * (1 + (rows.length - 1) * 1.67)];
    const [c, n] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const [x, y] = corner ? [0, -high] : [-w / 2, -high / 2];
    this.grow(...[[x, y], [x + w, y], [x + w, y + high], [x, y + high]].map(([p, q]): P => [at[0] + p * c - q * n, at[1] + p * n + q * c]));
    const body = [...mtextOf(s)];
    const parts: string[] = [];
    // 한 줄에 250자까지만 적을 수 있다
    while (body.length) parts.push(body.splice(0, 240).join(''));
    return this.put([10, at[0]], [20, at[1]], [30, 0], [40, h], [41, 0], [71, corner ? 1 : 5], [72, 1], ...parts.map((t, i): Tag => [i < parts.length - 1 ? 3 : 1, t]),
      [7, style], [11, Math.cos((turn * Math.PI) / 180)], [21, Math.sin((turn * Math.PI) / 180)], [31, 0], [73, 1], [44, 1]);
  }
  /** 블록을 놓는다. turn은 도 */
  insert(name: string, at: P, { sx = 1, sy = sx, turn = 0, ...l }: Look & { sx?: number; sy?: number; turn?: number } = {}) {
    this.open('INSERT', 'AcDbBlockReference', l, this.look);
    const [b, base] = this.file.sizeOf(name);
    const [c, n] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    if (b) this.grow(...[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([p, q]): P => {
      const [x, y] = [(p - base[0]) * sx, (q - base[1]) * sy];
      return [at[0] + x * c - y * n, at[1] + x * n + y * c];
    }));
    return this.put([2, name], [10, at[0]], [20, at[1]], [30, 0], [41, sx], [42, sy], [43, 1], [50, turn]);
  }
  /**
   * 치수 객체. a와 b를 재고, 치수선은 거기에서 off만큼 왼쪽(a에서 b를 볼 때)에 놓는다.
   * @param along 재는 방향. 두 점의 높이가 달라도 이 방향의 거리만 잰다(회전 치수). 없으면 두 점 사이를 그대로 잰다(정렬 치수).
   * @param text 적으면 잰 길이 대신 이 글을 보인다
   */
  dim(a: P, b: P, off: number, style: string, { text, along, ...l }: Look & { text?: string; along?: P } = {}) {
    const k = this.file.dimOf(style);
    const far = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const u: P = along ?? [(b[0] - a[0]) / far, (b[1] - a[1]) / far];
    const n: P = [-u[1], u[0]];
    const at = (p: P, x: number, y: number): P => [p[0] + u[0] * x + n[0] * y, p[1] + u[1] * x + n[1] * y];
    const long = (b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1];
    /** b가 a보다 치수선 쪽으로 얼마나 나와 있는지. 더 나온 끝에서부터 뗀다. */
    const step = (b[0] - a[0]) * n[0] + (b[1] - a[1]) * n[1];
    const lift = off + (off < 0 ? Math.min(0, step) : Math.max(0, step));
    const p = at(a, 0, lift);
    const q = at(p, long, 0);
    const s = (v: number) => v * k.scale;
    const shown = text ?? Math.round(long).toLocaleString('ko-KR');
    const h = s(k.text);
    const wide = wideOf(shown, h) + s(k.gap) * 2;
    const split = !k.above && long > wide + s(k.size);
    const mid = at(p, long / 2, split ? 0 : h / 2 + s(k.gap));
    const turn = (Math.atan2(u[1], u[0]) * 180) / Math.PI;

    // AutoCAD는 치수를 다시 그리지 않고 이 블록에 든 그림을 보인다. 치수를 고치면 그때 스타일대로 다시 그린다.
    const { name, space: g } = this.file.block(this.file.nextDim(), [0, 0], true);
    g.look = { layer: '0', aci: 0 };
    const side = Math.sign(off) || 1;
    if (k.ext && Math.abs(off) > s(k.off)) for (const [m, w] of [[a, p], [b, q]]) g.line(at(m, 0, side * s(k.off)), at(w, 0, side * s(k.over)));
    const tick = k.arrow === '_ArchTick';
    // 화살표가 들어갈 자리가 없으면 밖에서 안을 가리킨다
    const out = !tick && long < s(k.size) * 2.4;
    const inset = tick ? -s(k.past) : out ? 0 : s(k.size);
    if (split) g.line(at(p, inset, 0), at(p, (long - wide) / 2, 0)).line(at(q, -(long - wide) / 2, 0), at(q, -inset, 0));
    else g.line(at(p, inset, 0), at(q, -inset, 0));
    for (const [c, d] of [[p, -1], [q, 1]] as [P, 1 | -1][]) {
      const w = out ? -d : d;
      if (k.arrow) g.insert(k.arrow, c, { sx: s(k.size), turn: turn + (w < 0 ? 180 : 0) });
      else g.solid([c, at(c, -w * s(k.size), s(k.size) / 6), at(c, -w * s(k.size), -s(k.size) / 6)]);
      if (out) g.line(at(c, d * s(k.size), 0), at(c, d * s(k.size) * 2, 0));
    }
    g.text(shown, mid, h, { style: k.style, turn });
    for (const v of [a, b, q]) g.point(v, { layer: 'Defpoints' });

    this.open('DIMENSION', 'AcDbDimension', l, this.look);
    this.grow(a, b, p, q, mid);
    this.put([2, name], [10, q[0]], [20, q[1]], [30, 0], [11, mid[0]], [21, mid[1]], [31, 0], [70, along ? 32 : 33], [71, 5], [72, 1], [41, 1], [42, long],
      ...(text ? [[1, mtextOf(text)] as Tag] : []), [3, style], [100, 'AcDbAlignedDimension'], [13, a[0]], [23, a[1]], [33, 0], [14, b[0]], [24, b[1]], [34, 0]);
    return along ? this.put([50, turn], [100, 'AcDbRotatedDimension']) : this;
  }
}

interface Block { name: string; base: P; id: string; space: Space; hidden: boolean; start: string; end: string }

export class Dxf {
  private hand = 0x100;
  private dims = 0;
  private readonly layers = new Map<string, LayerLook>();
  private readonly styles = new Map<string, { id: string; font: string; big: string; face: string }>();
  private readonly dimLooks = new Map<string, DimLook>();
  private readonly blocks: Block[] = [];
  private readonly lines = new Map<string, { note: string; dash: number[] }>();
  readonly model: Space;
  constructor() {
    this.layers.set('0', { aci: 7 });
    this.layers.set('Defpoints', { aci: 7, plot: false });
    this.model = new Space(this, MODEL);
  }

  next() {
    return (this.hand++).toString(16).toUpperCase();
  }
  nextDim() {
    return `*D${++this.dims}`;
  }
  layer(name: string, look: LayerLook) {
    this.layers.set(name, look);
    return name;
  }
  /** 선의 종류. dash는 그을 길이(+)와 띌 길이(-)가 번갈아 나온다. */
  lineType(name: string, note: string, dash: number[]) {
    this.lines.set(name, { note, dash });
    return name;
  }
  /**
   * 글자 스타일
   * @param big 한글을 맡을 큰 글꼴(shx). 트루타입이면 비운다.
   * @param face 트루타입 글꼴의 이름
   */
  style(name: string, font: string, big = '', face = '') {
    this.styles.set(name, { id: this.styles.get(name)?.id ?? this.next(), font, big, face });
    return name;
  }
  dimStyle(name: string, look: DimLook) {
    if (look.arrow) this.arrow(look.arrow);
    this.dimLooks.set(name, look);
    return name;
  }
  dimOf(name: string): DimLook {
    return this.dimLooks.get(name)!;
  }
  /** 블록을 만든다. 같은 이름이 있으면 뒤에 번호를 붙인다(AutoCAD는 대소문자를 가리지 않는다). */
  block(want: string, base: P = [0, 0], hidden = false): { name: string; space: Space } {
    let name = want;
    for (let i = 2; this.blocks.some((b) => b.name.toLowerCase() === name.toLowerCase()); i++) name = `${want}_${i}`;
    const id = this.next();
    const b: Block = { name, base, id, space: new Space(this, id), hidden, start: this.next(), end: this.next() };
    this.blocks.push(b);
    return b;
  }
  sizeOf(name: string): [ReturnType<Space['box']>, P] {
    const b = this.blocks.find((q) => q.name === name);
    return [b?.space.box() ?? null, b?.base ?? [0, 0]];
  }
  /** AutoCAD에 늘 있는 화살표 블록. 크기 1이고 끝이 원점에 있다. */
  private arrow(name: Exclude<Arrow, ''>) {
    if (this.blocks.some((b) => b.name === name)) return;
    const { space: g } = this.block(name);
    g.look = { layer: '0', aci: 0 };
    if (name === '_ArchTick') g.poly([[-0.5, -0.5], [0.5, 0.5]], false, {}, 0.15);
    else if (name === '_Dot') g.poly([[-0.25, 0, 1], [0.25, 0, 1]], true, {}, 0.5).line([-0.5, 0], [-1, 0]);
    else g.line([-1, 1 / 6], [0, 0]).line([0, 0], [-1, -1 / 6]).line([0, 0], [-1, 0]);
  }

  /**
   * @param box 열었을 때 보일 자리(왼쪽 아래와 오른쪽 위)
   * @param now 새로 그릴 때의 레이어, 글자, 치수 스타일
   */
  toString(box: readonly [number, number, number, number], now: { layer?: string; style?: string; dim?: string } = {}): string {
    if (!this.styles.has('Standard')) this.style('Standard', 'txt');
    const [x0, y0, x1, y1] = box;
    const dim = now.dim ? this.dimLooks.get(now.dim) : undefined;
    const rec = (n: string) => this.blocks.find((b) => b.name === n)!.id;
    const out: Tag[] = [];
    const add = (...t: Tag[]) => void out.push(...t);
    const v3 = (c: number, [x, y]: P): Tag[] => [[c, x], [c + 10, y], [c + 20, 0]];

    const tables: Tag[] = [];
    {
      const T = (name: string, id: string, n: number, body: Tag[], more: Tag[] = []) =>
        tables.push([0, 'TABLE'], [2, name], [5, id], [330, 0], [100, 'AcDbSymbolTable'], [70, n], ...more, ...body, [0, 'ENDTAB']);
      const R = (type: string, owner: string, sub: string, name: string, id = this.next()): Tag[] =>
        [[0, type], [type === 'DIMSTYLE' ? 105 : 5, id], [330, owner], [100, 'AcDbSymbolTableRecord'], [100, sub], [2, name]];
      T('VPORT', '8', 1, [...R('VPORT', '8', 'AcDbViewportTableRecord', '*Active'), [70, 0], [10, 0], [20, 0], [11, 1], [21, 1], [12, (x0 + x1) / 2], [22, (y0 + y1) / 2],
        [13, 0], [23, 0], [14, 10], [24, 10], [15, 10], [25, 10], [16, 0], [26, 0], [36, 1], [17, 0], [27, 0], [37, 0], [40, Math.max(y1 - y0, (x1 - x0) / 1.8, 1) * 1.1], [41, 1.8], [42, 50],
        [43, 0], [44, 0], [50, 0], [51, 0], [71, 0], [72, 1000], [73, 1], [74, 3], [75, 0], [76, 0], [77, 0], [78, 0]]);
      const lt = (name: string, note: string, dash: number[]): Tag[] => [...R('LTYPE', '5', 'AcDbLinetypeTableRecord', name), [70, 0], [3, note], [72, 65], [73, dash.length],
        [40, dash.reduce((a, b) => a + Math.abs(b), 0)], ...dash.flatMap((d): Tag[] => [[49, d], [74, 0]])];
      T('LTYPE', '5', 3 + this.lines.size, [...lt('ByBlock', '', []), ...lt('ByLayer', '', []), ...lt('Continuous', 'Solid line', []), ...[...this.lines].flatMap(([n, l]) => lt(n, l.note, l.dash))]);
      T('LAYER', '2', this.layers.size, [...this.layers].flatMap(([n, l]) => [...R('LAYER', '2', 'AcDbLayerTableRecord', n), [70, 0], [62, l.aci], [6, l.line ?? 'Continuous'],
        ...(l.plot === false ? [[290, 0] as Tag] : []), [370, l.weight ?? -3], [390, PLOT]] as Tag[]));
      T('STYLE', '3', this.styles.size, [...this.styles].flatMap(([n, s]) => [...R('STYLE', '3', 'AcDbTextStyleTableRecord', n, s.id), [70, 0], [40, 0], [41, 1], [50, 0], [71, 0], [42, 200], [3, s.font], [4, s.big],
        ...(s.face ? [[1001, 'ACAD'], [1000, s.face], [1071, 0]] as Tag[] : [])] as Tag[]));
      T('VIEW', '6', 0, []);
      T('UCS', '7', 0, []);
      T('APPID', '9', 1, [...R('APPID', '9', 'AcDbRegAppTableRecord', 'ACAD'), [70, 0]]);
      const looks: [string, DimLook][] = [...this.dimLooks];
      if (!this.dimLooks.has('Standard')) looks.unshift(['Standard', PLAIN]);
      T('DIMSTYLE', 'A', looks.length, looks.flatMap(([n, d]): Tag[] => [...R('DIMSTYLE', 'A', 'AcDbDimStyleTableRecord', n), [70, 0], ...dimVars(d).map(([c, , v]): Tag => [c, v]),
        [340, (this.styles.get(d.style) ?? this.styles.get('Standard')!).id], ...(d.arrow ? [[342, rec(d.arrow)] as Tag] : []), [371, -2], [372, -2]]), [[100, 'AcDbDimStyleTable']]);
      const br = (name: string, id: string, layout?: string): Tag[] => [...R('BLOCK_RECORD', '1', 'AcDbBlockTableRecord', name, id), ...(layout ? [[340, layout] as Tag] : [[340, 0] as Tag]), [70, 4], [280, 1], [281, 0]];
      T('BLOCK_RECORD', '1', 2 + this.blocks.length, [...br('*Model_Space', MODEL, '1A'), ...br('*Paper_Space', PAPER, '1E'), ...this.blocks.flatMap((b) => br(b.name, b.id))]);
    }
    const blocks: Tag[] = [];
    {
      const B = (name: string, id: string, [x, y]: P, flag: number, start: string, end: string, body: Tag[]) => blocks.push(
        [0, 'BLOCK'], [5, start], [330, id], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockBegin'], [2, name], [70, flag], [10, x], [20, y], [30, 0], [3, name], [1, ''], ...body,
        [0, 'ENDBLK'], [5, end], [330, id], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockEnd']);
      B('*Model_Space', MODEL, [0, 0], 0, '18', '19', []);
      B('*Paper_Space', PAPER, [0, 0], 0, '1C', '1D', []);
      for (const b of this.blocks) B(b.name, b.id, b.base, b.hidden ? 1 : 0, b.start, b.end, b.space.tags);
    }
    const layout = (id: string, name: string, order: number, record: string): Tag[] => [
      [0, 'LAYOUT'], [5, id], [330, 'D'], [100, 'AcDbPlotSettings'], [1, ''], [4, 'A3'], [6, ''], [40, 7.5], [41, 20], [42, 7.5], [43, 20], [44, 420], [45, 297], [46, 0], [47, 0], [48, 0], [49, 0], [140, 0], [141, 0], [142, 1], [143, 1],
      [70, order ? 0 : 1024], [72, 1], [73, 0], [74, 5], [7, ''], [75, 16], [76, 0], [77, 2], [78, 300], [147, 1], [148, 0], [149, 0],
      [100, 'AcDbLayout'], [1, name], [70, 1], [71, order], [10, 0], [20, 0], [11, 420], [21, 297], ...v3(12, [0, 0]), ...v3(14, order ? [0, 0] : [x0, y0]), ...v3(15, order ? [420, 297] : [x1, y1]), [146, 0],
      ...v3(13, [0, 0]), ...v3(16, [1, 0]), ...v3(17, [0, 1]), [76, 1], [330, record]];

    // 머리말은 손잡이 번호를 다 쓴 뒤에 적는다
    const head: [string, ...Tag[]][] = [
      ['$ACADVER', [1, 'AC1021']], ['$DWGCODEPAGE', [3, 'ANSI_949']], ['$INSBASE', ...v3(10, [0, 0])], ['$EXTMIN', ...v3(10, [x0, y0])], ['$EXTMAX', ...v3(10, [x1, y1])],
      ['$LIMMIN', [10, x0], [20, y0]], ['$LIMMAX', [10, x1], [20, y1]], ['$ORTHOMODE', [70, 0]], ['$FILLMODE', [70, 1]], ['$LTSCALE', [40, 1]], ['$TEXTSIZE', [40, dim ? dim.text * dim.scale : 200]],
      ['$TEXTSTYLE', [7, now.style ?? 'Standard']], ['$CLAYER', [8, now.layer ?? '0']], ['$CELTYPE', [6, 'ByLayer']], ['$CECOLOR', [62, 256]], ['$CELTSCALE', [40, 1]],
      // 지금 쓰는 치수 스타일과 같은 값을 적지 않으면 AutoCAD가 재지정한 스타일로 본다
      ...dimVars(dim ?? PLAIN).map(([c, n, v]): [string, Tag] => [`$${n}`, [c >= 140 && c < 150 || c < 50 ? 40 : 70, v]]),
      ['$DIMSTYLE', [2, now.dim ?? 'Standard']], ['$DIMTXSTY', [7, dim?.style ?? 'Standard']], ['$DIMBLK', [1, dim?.arrow ?? '']], ['$DIMBLK1', [1, '']], ['$DIMBLK2', [1, '']], ['$DIMLWD', [70, -2]], ['$DIMLWE', [70, -2]],
      ['$LUNITS', [70, 2]], ['$LUPREC', [70, 1]], ['$AUNITS', [70, 0]], ['$AUPREC', [70, 1]], ['$PDMODE', [70, 0]], ['$PDSIZE', [40, 0]], ['$TILEMODE', [70, 1]], ['$MEASUREMENT', [70, 1]], ['$PSLTSCALE', [70, 1]],
      ['$INSUNITS', [70, 4]], ['$PSTYLEMODE', [290, 1]], ['$LWDISPLAY', [290, 0]], ['$HANDSEED', [5, this.hand.toString(16).toUpperCase()]]
    ];
    add([0, 'SECTION'], [2, 'HEADER'], ...head.flatMap(([n, ...t]): Tag[] => [[9, n], ...t]), [0, 'ENDSEC']);
    add([0, 'SECTION'], [2, 'CLASSES'], [0, 'CLASS'], [1, 'ACDBDICTIONARYWDFLT'], [2, 'AcDbDictionaryWithDefault'], [3, 'ObjectDBX Classes'], [90, 0], [91, 1], [280, 0], [281, 0], [0, 'ENDSEC']);
    add([0, 'SECTION'], [2, 'TABLES']);
    // 도면이 크면 한 번에 펼쳐 넣을 수 없다
    for (const t of tables) out.push(t);
    add([0, 'ENDSEC'], [0, 'SECTION'], [2, 'BLOCKS']);
    for (const t of blocks) out.push(t);
    add([0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']);
    for (const t of this.model.tags) out.push(t);
    const dict = (id: string, owner: string, list: [string, string][] = []): Tag[] => [[0, 'DICTIONARY'], [5, id], [330, owner], [100, 'AcDbDictionary'], [281, 1], ...list.flatMap(([n, h]): Tag[] => [[3, n], [350, h]])];
    add([0, 'ENDSEC'], [0, 'SECTION'], [2, 'OBJECTS'], ...dict('C', '0', [['ACAD_GROUP', 'E'], ['ACAD_LAYOUT', 'D'], ['ACAD_PLOTSTYLENAME', '12']]), ...dict('E', 'C'), ...dict('D', 'C', [['Model', '1A'], ['Layout1', '1E']]),
      [0, 'ACDBDICTIONARYWDFLT'], [5, '12'], [330, 'C'], [100, 'AcDbDictionary'], [281, 1], [3, 'Normal'], [350, PLOT], [100, 'AcDbDictionaryWithDefault'], [340, PLOT], [0, 'ACDBPLACEHOLDER'], [5, PLOT], [330, '12'],
      ...layout('1A', 'Model', 0, MODEL), ...layout('1E', 'Layout1', 1, PAPER), [0, 'ENDSEC'], [0, 'EOF']);
    return out.map(([c, v]) => `${String(c).padStart(3)}\r\n${typeof v === 'number' ? (whole(c) ? String(Math.round(v)) : num(v)) : v}\r\n`).join('');
  }
}

/** 표와 사전의 손잡이. 0x100보다 작은 번호를 미리 정해 둔다. */
const [MODEL, PAPER, PLOT] = ['17', '1B', '13'];
/** 정수로 적어야 하는 코드 */
const whole = (c: number) => (c >= 60 && c < 100) || (c >= 170 && c < 180) || (c >= 270 && c < 300) || (c >= 330 && c < 470) || c === 1070 || c === 1071;
/** 치수가 없는 도면의 처음 치수 스타일 */
const PLAIN: DimLook = { scale: 1, text: 2.5, style: 'Standard', arrow: '', size: 2.5, gap: 0.625, above: true, ext: true, off: 0.625, over: 1.25, past: 0 };
/** 치수 스타일의 값: 표에서의 코드, 머리말에서의 이름, 값 */
function dimVars(d: DimLook): [number, string, number][] {
  return [
    [40, 'DIMSCALE', d.scale], [41, 'DIMASZ', d.size], [42, 'DIMEXO', d.off], [43, 'DIMDLI', d.text * 1.6], [44, 'DIMEXE', d.over], [45, 'DIMRND', 0], [46, 'DIMDLE', d.past], [47, 'DIMTP', 0], [48, 'DIMTM', 0],
    [140, 'DIMTXT', d.text], [141, 'DIMCEN', 2.5], [142, 'DIMTSZ', 0], [143, 'DIMALTF', 0.03937], [144, 'DIMLFAC', 1], [145, 'DIMTVP', 0], [146, 'DIMTFAC', 1], [147, 'DIMGAP', d.gap],
    [71, 'DIMTOL', 0], [72, 'DIMLIM', 0], [73, 'DIMTIH', 0], [74, 'DIMTOH', 0], [75, 'DIMSE1', d.ext ? 0 : 1], [76, 'DIMSE2', d.ext ? 0 : 1], [77, 'DIMTAD', d.above ? 1 : 0], [78, 'DIMZIN', 8],
    [170, 'DIMALT', 0], [171, 'DIMALTD', 3], [172, 'DIMTOFL', 1], [173, 'DIMSAH', 0], [174, 'DIMTIX', 1], [175, 'DIMSOXD', 0], [176, 'DIMCLRD', 0], [177, 'DIMCLRE', 0], [178, 'DIMCLRT', 0],
    // 6은 윈도우의 숫자 모양을 따른다. 천 단위 쉼표가 찍힌다.
    [271, 'DIMDEC', 0], [272, 'DIMTDEC', 0], [277, 'DIMLUNIT', 6], [278, 'DIMDSEP', 46], [279, 'DIMTMOVE', 2], [280, 'DIMJUST', 0], [289, 'DIMATFIT', 3]
  ];
}

/** 빛의 색과 가장 가까운 AutoCAD 기본 색. 참색을 모르는 곳에서만 쓰인다. */
function aciOf(n: number): number {
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (hi - lo < 40) return hi < 90 ? 7 : hi < 180 ? 8 : 9;
  const on = [r, g, b].map((v) => v > (hi + lo) / 2);
  return [7, 5, 3, 4, 1, 6, 2, 7][(on[0] ? 4 : 0) + (on[1] ? 2 : 0) + (on[2] ? 1 : 0)];
}
