/** DWG·DXF를 화면에 그리기 위해 펼쳐 놓은 목록. 좌표는 도면 단위이고 y는 위로 간다. */
export interface Drawing {
  xy: Float64Array;
  ops: Uint8Array;
  /** 9개씩: 모양, xy 시작·끝, ops 시작·끝, 상자(최소 x·y, 최대 x·y). 글자는 xy 시작 자리에 texts 번호가 온다. */
  items: Float64Array;
  styles: { kind: 0 | 1 | 2; rgb: number; weight: number; alpha: number; dash: number[] | null; mask: boolean; hatch?: boolean }[];
  texts: DrawText[];
  box: [number, number, number, number];
  home: [number, number, number, number];
  text: string;
  /** 도면에 적힌 단위의 번호(INSUNITS) */
  unit?: number;
  /** 그리지 못한 객체 수 */
  skipped: number;
  /** 파일이 손상되어 일부만 읽었다 */
  damaged?: boolean;
}
export interface DrawText {
  s: string;
  /** 글자 크기 1인 좌표를 도면으로 옮기는 변환 */
  m: [number, number, number, number, number, number];
  /** 글자 크기 1일 때의 폭 */
  w: number;
  font: string;
  under: boolean;
}
export const STEP = 9;

/** 흰 바탕에서 노랑·하늘색 같은 밝은 선이 안 보이는 것을 막으려고 색감은 두고 어둡게 한다 */
export function onWhite(rgb: number): string {
  let [r, g, b] = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum > 0.55) {
    const k = 0.55 / lum;
    [r, g, b] = [r * k, g * k, b * k];
  }
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}
const plain = (rgb: number) => `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`;

export interface Shot {
  /** 도면 1단위가 화면 몇 px인지 */
  k: number;
  /** 화면 왼쪽 위에 오는 도면 좌표 */
  x: number;
  y: number;
  /** 화면 크기(px) */
  w: number;
  h: number;
  /** 선 굵기 기준(px) */
  hair: number;
}

type G = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** 보이는 부분만 그린다. 오래 걸리면 중간중간 화면에 양보하고, 그 사이 stop이 켜지면 그만둔다. */
export async function paintDrawing(g: G, d: Drawing, v: Shot, stop: () => boolean = () => false): Promise<boolean> {
  const { k, x: ox, y: oy } = v;
  const x1 = ox + v.w / k;
  const y0 = oy - v.h / k;
  const { xy, ops, items } = d;
  let t = performance.now();
  g.save();
  g.lineJoin = 'round';
  let cur = -1;
  let open = false;
  let budget = 0;
  const flush = () => {
    if (!open) return;
    const s = d.styles[cur];
    if (s.kind === 1) {
      g.fill('evenodd');
      // 맞붙은 두 조각 사이에 흰 금이 보이지 않게 가장자리를 살짝 겹친다
      if (s.alpha === 1 && !s.mask) g.stroke();
    }
    else g.stroke();
    open = false;
  };
  for (let i = 0; i < items.length; i += STEP) {
    const minX = items[i + 5];
    const minY = items[i + 6];
    const maxX = items[i + 7];
    const maxY = items[i + 8];
    if (minX > x1 || maxX < ox || minY > oy || maxY < y0) continue;
    const id = items[i];
    const s = d.styles[id];
    const tiny = maxX - minX < 0.6 / k && maxY - minY < 0.6 / k;
    if (id !== cur || s.kind === 1 || s.alpha < 1) {
      flush();
      if (id !== cur) {
        cur = id;
        g.globalAlpha = s.alpha;
        const c = s.mask ? '#fff' : s.kind === 1 ? plain(s.rgb) : onWhite(s.rgb);
        g.fillStyle = c;
        g.strokeStyle = c;
        g.lineWidth = s.kind === 1 ? v.hair * 0.6 : v.hair * (s.weight >= 70 ? 3.2 : s.weight >= 50 ? 2.4 : s.weight >= 30 ? 1.7 : 1);
        const period = s.dash ? s.dash.reduce((a, b) => a + b, 0) * k : 0;
        const dash = period > 4 * v.hair ? s.dash!.map((n) => Math.max(n * k, 0)) : [];
        // 길이 0인 점도 보이도록 선 끝을 둥글린다
        g.lineCap = dash.some((n, j) => j % 2 === 0 && n < v.hair) ? 'round' : 'butt';
        g.setLineDash(dash);
      }
    }
    if (s.kind === 2) {
      const q = d.texts[items[i + 1]];
      const px = Math.hypot(q.m[2], q.m[3]) * k;
      if (px < 1.2) continue;
      if (px < 3) {
        // 읽을 수 없이 작은 글자는 줄 하나로 표시한다
        g.globalAlpha = s.alpha * 0.45;
        g.fillRect((minX - ox) * k, (oy - (minY + maxY) / 2) * k, Math.max(1, (maxX - minX) * k), Math.max(0.6, px * 0.4));
        g.globalAlpha = s.alpha;
      } else {
        g.save();
        g.transform(q.m[0] * k, -q.m[1] * k, -q.m[2] * k, q.m[3] * k, (q.m[4] - ox) * k, (oy - q.m[5]) * k);
        g.scale(0.01, 0.01);
        g.font = q.font;
        g.textBaseline = 'alphabetic';
        g.fillText(q.s, 0, 0, q.w * 100 * 1.02 || undefined);
        if (q.under) g.fillRect(0, 12, q.w * 100, 5);
        g.restore();
      }
      budget += 20;
    } else {
      if (!open) {
        g.beginPath();
        open = true;
      }
      if (tiny && s.kind === 0) {
        const X = (minX - ox) * k;
        const Y = (oy - minY) * k;
        g.moveTo(X, Y);
        g.lineTo(X + v.hair, Y);
      } else {
        let p = items[i + 1];
        const end = items[i + 4];
        for (let o = items[i + 3]; o < end; o++) {
          const op = ops[o];
          if (op === 3) { g.closePath(); continue; }
          const X = (xy[p] - ox) * k;
          const Y = (oy - xy[p + 1]) * k;
          p += 2;
          if (op === 0) g.moveTo(X, Y);
          else if (op === 1) g.lineTo(X, Y);
          else {
            g.bezierCurveTo(X, Y, (xy[p] - ox) * k, (oy - xy[p + 1]) * k, (xy[p + 2] - ox) * k, (oy - xy[p + 3]) * k);
            p += 4;
          }
        }
        budget += end - items[i + 3];
      }
    }
    if (budget > 4000) {
      flush();
      budget = 0;
      if (performance.now() - t > 12) {
        await new Promise((ok) => setTimeout(ok));
        if (stop()) { g.restore(); return false; }
        t = performance.now();
      }
    }
  }
  flush();
  g.restore();
  return true;
}
