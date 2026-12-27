import { dayKey } from '../core/dates';
import { fromB64 } from '../core/vault';

export interface Busy {
  /** 미팅을 할 수 없는 날. 'YYYY-MM-DD' */
  days: string[];
  title: string;
  /** 토요일과 일요일을 모두 불가로 그린다 */
  weekend: boolean;
}
/** 'YYYY-MM'을 n달 옮긴다 */
export const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return dayKey(new Date(y, m - 1 + n, 1)).slice(0, 7);
};
export const monthsOf = (from: string, to: string) => {
  const out = [from];
  while (out.at(-1)! < to && out.length < 12) out.push(addMonths(out.at(-1)!, 1));
  return out;
};
export interface Cell { day: string; row: number; col: number; state: 'off' | 'past' | 'open' }
/** 월요일부터 시작하는 한 달의 칸 */
export function cellsOf(month: string, b: Pick<Busy, 'days' | 'weekend'>, today: string): Cell[] {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const off = new Set(b.days);
  return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, '0')}`;
    const col = (lead + i) % 7;
    return { day, row: Math.floor((lead + i) / 7), col, state: day < today ? 'past' : off.has(day) || (b.weekend && col > 4) ? 'off' : 'open' };
  });
}

const FONT = "'NanumSquareRound', sans-serif";
const [W, CELL, GAP, PAD] = [434, 62, 40, 44];

/** 미팅할 수 없는 날만 그린다. 일정의 제목이나 시각은 받지도 그리지도 않는다. */
export async function busyPng(b: Busy, from: string, to: string, today: string): Promise<Blob> {
  await Promise.all(['400 16px', '700 16px'].map((w) => document.fonts.load(`${w} ${FONT}`, '가1')));
  const months = monthsOf(from, to).map((m) => ({ m, cells: cellsOf(m, b, today) }));
  const cols = months.length === 1 ? 1 : months.length > 4 ? 3 : 2;
  const lines = Array.from({ length: Math.ceil(months.length / cols) }, (_, i) => months.slice(i * cols, (i + 1) * cols));
  const tall = (l: typeof months) => 92 + (Math.max(...l.map((x) => x.cells.at(-1)!.row)) + 1) * CELL;
  const w = PAD * 2 + cols * W + (cols - 1) * GAP;
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const text = (s: string, x: number, y: number, size: number, color: string, bold = false, align: CanvasTextAlign = 'left') => {
    g.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(s, x, y);
  };
  // 긴 제목은 폭에 맞춰 줄을 바꾼다
  g.font = `700 28px ${FONT}`;
  const title: string[] = [];
  for (const ch of b.title.trim()) {
    if (title.length && g.measureText(title.at(-1)! + ch).width <= w - PAD * 2) title[title.length - 1] += ch;
    else if (title.length < 3) title.push(ch.trim());
  }
  const top = PAD + title.length * 38 + (title.length ? 14 : 0);
  const h = top + lines.reduce((s, l) => s + tall(l) + 20, 0) + 30 + PAD;
  // 휴대폰과 PC에서 크게 보아도 흐리지 않게 두 배로 그린다
  c.width = w * 2;
  c.height = h * 2;
  g.scale(2, 2);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  title.forEach((t, i) => text(t, PAD, PAD + 16 + i * 38, 28, '#1f1f1f', true));
  let y = top;
  for (const l of lines) {
    l.forEach(({ m, cells }, i) => {
      const x = PAD + i * (W + GAP);
      text(`${m.slice(0, 4)}년 ${Number(m.slice(5))}월`, x + 4, y + 18, 21, '#1f1f1f', true);
      [...'월화수목금토일'].forEach((d, k) => text(d, x + k * CELL + CELL / 2, y + 60, 14, k === 5 ? '#3565c4' : k === 6 ? '#c8372d' : '#777', false, 'center'));
      for (const { day, row, col, state } of cells) {
        const [a, t] = [x + col * CELL, y + 80 + row * CELL];
        const n = String(Number(day.slice(8)));
        g.beginPath();
        g.roundRect(a + 2, t + 2, CELL - 4, CELL - 4, 10);
        if (state === 'off') {
          g.fillStyle = '#333';
          g.fill();
          text(n, a + CELL / 2, t + 23, 19, '#fff', true, 'center');
          text('불가', a + CELL / 2, t + 44, 12.5, '#fff', false, 'center');
        } else {
          if (state === 'open') { g.strokeStyle = '#ddd'; g.lineWidth = 1; g.stroke(); }
          text(n, a + CELL / 2, t + CELL / 2, 19, state === 'past' ? '#c4c4c4' : col === 5 ? '#3565c4' : col === 6 ? '#c8372d' : '#1f1f1f', state === 'open', 'center');
        }
      }
    });
    y += tall(l) + 20;
  }
  const key = (x: number, fill: boolean, s: string) => {
    g.beginPath();
    g.roundRect(x, y + 6, 18, 18, 4);
    if (fill) { g.fillStyle = '#333'; g.fill(); } else { g.strokeStyle = '#bbb'; g.lineWidth = 1; g.stroke(); }
    text(s, x + 26, y + 15, 14.5, '#555');
  };
  key(PAD + 4, true, '미팅 불가');
  key(PAD + 124, false, '가능');
  text(`${today.replaceAll('-', '. ')} 기준`, w - PAD - 4, y + 15, 13.5, '#999', false, 'right');
  // toBlob은 컴퓨터가 바쁘면 몇 초씩 미뤄진다. 단추를 누르고 기다리는 그림이라 바로 만든다.
  const b64 = c.toDataURL('image/png').split(',')[1];
  if (!b64) throw new Error('그림을 만들지 못했습니다');
  return new Blob([fromB64(b64)], { type: 'image/png' });
}
