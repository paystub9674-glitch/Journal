/*
 * CAD에서 뽑은 것 같은 PDF를 만든다. 실제 도면을 저장소에 넣지 않고 시험하려는 것이다.
 */
type P = [number, number];
export interface PlanOptions {
  /** 축척의 분모 */
  per?: number;
  /** 종이에 맞춰 뽑아 달라진 배율 */
  fit?: number;
  /** 치수선 끝의 모양 */
  end?: 'tick' | 'arrow';
  /** 치수 글이 치수선을 끊고 가운데에 놓이는지 */
  mid?: boolean;
  /** 치수를 글이 아니라 선으로 그린 글자와 주석으로 넣는지(SHX) */
  shx?: boolean;
  /** 치수의 천 단위 쉼표 */
  comma?: boolean;
  /** 종이(pt). 처음 값은 A1 */
  paper?: P;
  /** 쪽을 돌려 놓은 각도 */
  turn?: 0 | 90;
  /** 축척을 글로 적은 것 */
  note?: string;
}
const PT = 72 / 25.4;

/** 벽 네 개와 칸막이 둘, 기둥, 치수 열 개쯤이 있는 평면도. 바깥 벽의 왼쪽 위는 mm로 (0, 0)이고 14,400 × 9,000이다. */
export function planPdf(o: PlanOptions = {}): Uint8Array {
  const { per = 100, fit = 1, end = 'tick', mid = false, comma = true, paper: [W, H] = [2384, 1684], note } = o;
  const k = (PT / per) * fit;
  // 치수 글과 화살촉은 종이에서 늘 같은 크기다
  const h = 2.5 * PT * fit;
  /** 종이의 가장자리에서 도면까지 */
  const edge = Math.max(150 * fit, 3000 * k + 40);
  const out: string[] = [];
  const notes: string[] = [];
  const f = (n: number) => +n.toFixed(4);
  /** 도면의 mm(위가 0)를 종이의 pt로 */
  const at = ([x, y]: P): P => [edge + x * k, H - edge - y * k];
  const line = (a: P, b: P) => { const [p, q] = [at(a), at(b)]; out.push(`${f(p[0])} ${f(p[1])} m ${f(q[0])} ${f(q[1])} l S`); };
  const text = (s: string, [x, y]: P, size: number, up = false) => {
    const w = [...s].reduce((n, c) => n + (c === ',' || c === '.' || c === ' ' ? 0.278 : c === '/' ? 0.278 : 0.556), 0) * size;
    // x, y는 글의 가운데 아래
    if (o.shx) {
      const box = up ? [x - size, y - w / 2, x, y + w / 2] : [x - w / 2, y, x + w / 2, y + size];
      out.push(`${f(box[0])} ${f(box[1])} m ${f(box[2])} ${f(box[3])} l S`);
      notes.push(`<</Type/Annot/Subtype/Square/F 2/Rect[${box.map(f).join(' ')}]/T(AutoCAD SHX Text)/Contents(${s})>>`);
    } else out.push(`BT /F1 ${f(size)} Tf ${up ? `0 1 -1 0 ${f(x)} ${f(y - w / 2)}` : `1 0 0 1 ${f(x - w / 2)} ${f(y)}`} Tm (${s.replace(/[()\\]/g, '\\$&')}) Tj ET`);
  };
  const say = (v: number) => (comma ? v.toLocaleString('en-US') : String(v));
  /** 가로 치수. y는 치수선의 자리, from은 보조선이 시작하는 자리(mm) */
  const across = (a: number, b: number, y: number, from: number) => {
    const [[ax, py], [bx]] = [at([a, y]), at([b, y])];
    const s = say(b - a);
    const gap = (s.length * h * 0.5 + h) / 2;
    const cut = end === 'arrow' ? h : 0;
    if (mid) { out.push(`${f(ax + cut)} ${f(py)} m ${f((ax + bx) / 2 - gap)} ${f(py)} l S ${f((ax + bx) / 2 + gap)} ${f(py)} m ${f(bx - cut)} ${f(py)} l S`); }
    else out.push(`${f(ax + cut)} ${f(py)} m ${f(bx - cut)} ${f(py)} l S`);
    for (const [x, d] of [[ax, 1], [bx, -1]]) {
      const [, fy] = at([0, from]);
      out.push(`${f(x)} ${f(fy + (py > fy ? 3 : -3))} m ${f(x)} ${f(py + (py > fy ? 3.5 : -3.5))} l S`);
      out.push(end === 'tick' ? `${f(x - 3)} ${f(py - 3)} m ${f(x + 3)} ${f(py + 3)} l S` : `${f(x)} ${f(py)} m ${f(x + d * h)} ${f(py + h / 6)} l ${f(x + d * h)} ${f(py - h / 6)} l h f`);
    }
    text(s, [(ax + bx) / 2, mid ? py - h * 0.36 : py + h * 0.4], h);
  };
  const down = (a: number, b: number, x: number, from: number) => {
    const [[px, ay], [, by]] = [at([x, a]), at([x, b])];
    const cut = end === 'arrow' ? h : 0;
    out.push(`${f(px)} ${f(ay - cut)} m ${f(px)} ${f(by + cut)} l S`);
    for (const [y, d] of [[ay, -1], [by, 1]]) {
      const [fx] = at([from, 0]);
      out.push(`${f(fx + (px > fx ? 3 : -3))} ${f(y)} m ${f(px + (px > fx ? 3.5 : -3.5))} ${f(y)} l S`);
      out.push(end === 'tick' ? `${f(px - 3)} ${f(y - 3)} m ${f(px + 3)} ${f(y + 3)} l S` : `${f(px)} ${f(y)} m ${f(px + h / 6)} ${f(y + d * h)} l ${f(px - h / 6)} ${f(y + d * h)} l h f`);
    }
    text(say(b - a), [px - h * 0.4, (ay + by) / 2], h, true);
  };

  out.push(`q 20 20 ${W - 40} ${H - 40} re W n 0.5 w 0 0 0 RG 0 0 0 rg`, `30 30 ${W - 60} ${H - 60} re S`);
  const box = (x0: number, y0: number, x1: number, y1: number) => { line([x0, y0], [x1, y0]); line([x1, y0], [x1, y1]); line([x1, y1], [x0, y1]); line([x0, y1], [x0, y0]); };
  box(0, 0, 14400, 9000);
  box(200, 200, 14200, 8800);
  line([6000, 200], [6000, 8800]);
  line([6100, 200], [6100, 8800]);
  line([6100, 4500], [14200, 4500]);
  line([6100, 4600], [14200, 4600]);
  // 칠한 기둥
  const [c0, c1] = [at([6000, 4300]), at([6600, 4900])];
  out.push(`${f(c0[0])} ${f(c1[1])} ${f(c1[0] - c0[0])} ${f(c0[1] - c1[1])} re f`);
  // 문의 열린 자리
  const [d0, d1, d2, d3] = [at([7000, 4500]), at([7000, 4003]), at([7403, 3600]), at([7900, 3600])];
  out.push(`${[d0, d1, d2, d3].flat().map(f).join(' ').replace(/^(\S+ \S+)/, '$1 m')} c S`);
  across(0, 6000, -1800, 0);
  across(6000, 7000, -1800, 0);
  across(7000, 14400, -1800, 0);
  across(0, 14400, -2700, 0);
  across(200, 6000, 9900, 8800);
  across(6100, 14200, 9900, 8800);
  down(0, 4500, -1500, 0);
  down(4500, 9000, -1500, 0);
  down(0, 9000, -2400, 0);
  down(4600, 8800, 15600, 14200);
  // 치수가 아닌 숫자들
  const t = (s: string, p: P, size = h) => text(s, at(p), size);
  t('MEETING 2700', [3000, 3000]);
  t('33.5', [3000, 3600]);
  t('301', [9000, 2500]);
  t('FL+3,600', [10000, 7000]);
  text('2024', [W - 200, 60], 12);
  text('A-101', [W - 200, 90], 14);
  if (note) text(note, [W - 200, 120], 12);
  // 종이 밖으로 나가는 선
  out.push(`${W - 100} 200 m ${W + 400} 200 l S`);
  // 숨긴 레이어
  out.push('/OC /L1 BDC 100 100 m 900 900 l S EMC Q');
  return pdf(out.join('\n'), W, H, notes, o.turn ?? 0);
}

/** 글과 선만 있는 한 쪽짜리 PDF */
export function pdf(body: string, w: number, h: number, notes: string[] = [], turn = 0): Uint8Array {
  const objs = [
    '<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[6 0 R]/D<</Order[6 0 R]/OFF[6 0 R]>>>>>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Rotate ${turn}/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>/Properties<</L1 6 0 R>>>>/Annots[${notes.map((_, i) => `${7 + i} 0 R`).join(' ')}]>>`,
    `<</Length ${body.length}>>stream\n${body}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', '<</Type/OCG/Name(HIDDEN)>>', ...notes
  ];
  let s = '%PDF-1.7\n';
  const at = objs.map((o, i) => { const n = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(s);
}
