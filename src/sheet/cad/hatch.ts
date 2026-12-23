interface P { x: number; y: number }
interface Line { angle: number; base: P; offset: P; dashLengths: number[] }

const MAX_LINES = 3000;
const MAX_PIECES = 60_000;

/** 해치 무늬를 경계 안의 선분(x1,y1,x2,y2 …)으로 만든다. 너무 촘촘하면 null */
export function hatchLines(loops: P[][], lines: Line[], turn: number): number[] | null {
  const out: number[] = [];
  const edges = loops.filter((l) => l.length > 2);
  if (!edges.length) return out;
  for (const l of lines) {
    const a = l.angle + turn;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const [ct, st] = [Math.cos(turn), Math.sin(turn)];
    const bx = l.base.x * ct - l.base.y * st;
    const by = l.base.x * st + l.base.y * ct;
    // 무늬 선이 가로가 되도록 돌린 좌표에서 계산한다
    const local = edges.map((e) => e.map((p) => ({ x: (p.x - bx) * c + (p.y - by) * s, y: -(p.x - bx) * s + (p.y - by) * c })));
    let lo = Infinity;
    let hi = -Infinity;
    for (const e of local) for (const p of e) { lo = Math.min(lo, p.y); hi = Math.max(hi, p.y); }
    const total = l.dashLengths.reduce((n, d) => n + Math.abs(d), 0);
    const gap = total > 0 ? Math.abs(l.offset.y) : Math.hypot(l.offset.x, l.offset.y);
    const slant = total > 0 && l.offset.y ? l.offset.x / l.offset.y : 0;
    const from = gap ? Math.ceil(lo / gap) : 0;
    const to = gap ? Math.floor(hi / gap) : 0;
    if (to - from > MAX_LINES) return null;
    const cuts: number[][] = Array.from({ length: Math.max(0, to - from + 1) }, () => []);
    if (!gap && (lo > 0 || hi < 0)) continue;
    for (const e of local)
      for (let i = 0; i < e.length; i++) {
        const p = e[i];
        const q = e[(i + 1) % e.length];
        if (p.y === q.y) continue;
        const [y0, y1] = p.y < q.y ? [p.y, q.y] : [q.y, p.y];
        const first = gap ? Math.max(from, Math.ceil(y0 / gap)) : 0;
        const last = gap ? Math.min(to, Math.floor(y1 / gap)) : 0;
        for (let n = first; n <= last; n++) {
          const y = n * gap;
          // 꼭짓점을 두 번 세지 않도록 위쪽 끝은 뺀다
          if (y < y0 || y >= y1) continue;
          cuts[n - from].push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x));
        }
      }
    const put = (x0: number, x1: number, y: number) =>
      out.push(x0 * c - y * s + bx, x0 * s + y * c + by, x1 * c - y * s + bx, x1 * s + y * c + by);
    for (let n = 0; n < cuts.length; n++) {
      const y = (n + from) * gap;
      const xs = cuts[n].sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        if (total <= 0) put(xs[i], xs[i + 1], y);
        else {
          const shift = y * slant;
          if ((xs[i + 1] - xs[i]) / total > MAX_PIECES) return null;
          for (let x = Math.floor((xs[i] - shift) / total) * total + shift; x < xs[i + 1]; x += total) {
            let at = x;
            for (const d of l.dashLengths) {
              const end = at + Math.abs(d);
              if (d >= 0) {
                const p = Math.max(at, xs[i]);
                const q = Math.min(end, xs[i + 1]);
                if (q > p || (d === 0 && at >= xs[i] && at <= xs[i + 1])) put(p, Math.max(q, p), y);
              }
              at = end;
            }
          }
        }
        if (out.length > MAX_PIECES * 4) return null;
      }
    }
  }
  return out;
}
