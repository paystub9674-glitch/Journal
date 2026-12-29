import { dimEnds, dimStroke } from './dims';
import { boxOf, type Box, type InkDoc, type Stroke } from './ink';
import type { Open } from './opens';
import { roomStroke } from './rooms';
import { dist } from './walls';

/*
 * 스케치의 두 가지 쓰임. 필기는 아래로 이어지는 흰 종이이고, 제도는 사방으로 끝이 없는 어두운 바탕이다.
 * 제도에서는 AutoCAD의 모형 공간처럼 종이 1이 늘 10 mm다. 축척은 A4 테두리와 인쇄할 때의 크기만 정하고, 그린 것은 바꾸지 않는다.
 * 그린 것은 색과 굵기를 하나로 적어 두고, 화면과 인쇄에 맞는 모습은 그릴 때 여기서 정한다.
 */
export type Mode = 'note' | 'plan';
/** 제도에서 종이 1이 실제로 몇 mm인지 */
export const MM = 10;
/** 고를 수 있는 축척의 분모와 처음 값 */
export const PERS = [50, 100, 200, 300, 500];
export const PER = 200;
/** A4를 눕힌 크기(mm) */
export const SHEET = [297, 210] as const;

const drawn = (s: Stroke) => !!(s.d || s.o || s.r || s.y);
const hasPlan = (d: InkDoc) => Object.values(d.pages).some((l) => l.some(drawn));
/** 열 때의 쓰임. 정해 두지 않은 스케치는 벽 치수나 문, 방 이름, 블록이 있으면 제도로 본다. */
export const modeOf = (d: InkDoc): Mode => d.mode ?? (hasPlan(d) ? 'plan' : 'note');
/** 실제 크기로 그린 종이인지. 한 번이라도 제도로 쓴 종이는 필기로 바꿔 보아도 그렇다. */
export const isPlan = (d: InkDoc) => !!d.size && (d.per !== undefined || modeOf(d) === 'plan');

/* ---------- 색 ---------- */
/** dark 제도 화면, light 필기 화면과 미리보기, black 인쇄(흰 바탕에 검은 선) */
export type Tone = 'dark' | 'light' | 'black';
export const PAPER: Record<Tone, string> = { dark: '#212830', light: '#ffffff', black: '#ffffff' };
/** 제도에서 고르는 펜의 색 */
export const CAD_INKS = ['#00e070', '#ff5a52', '#ffd83d', '#35d0ff', '#ff7be5', '#f2f2f2'];
/** 색을 따로 고르지 않은 것들. 무엇인지에 따라 색이 정해진다. */
const AUTO = ['#1d2321', '#46515b'];
const ROLE = {
  dark: { dim: '#ff5a52', guess: '#ffd83d', exact: '#4da6ff', open: '#00e070', sym: '#b9bcc2', ink: '#f2f2f2' },
  light: { dim: '#d23f31', guess: '#a67c00', exact: '#1e6fd0', open: '#0b8a4a', sym: '#6b7178', ink: '#1d2321' }
} as const;

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const bright = (l: number[]) => l.map((v) => v / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
const shown = new Map<string, string>();
/** 바탕과 뚜렷이 구별될 때까지 밝히거나(어두운 바탕) 어둡게 한(흰 바탕) 색 */
export function readable(c: string, tone: 'dark' | 'light'): string {
  const key = tone + c;
  let out = shown.get(key);
  if (out) return out;
  const [to, need] = tone === 'dark' ? [255, 4.5] : [0, 3.4];
  const back = bright(rgb(PAPER[tone]));
  let v = rgb(c);
  for (let i = 0; i < 20; i++) {
    const l = bright(v);
    if ((Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05) >= need) break;
    v = v.map((n) => n + (to - n) * 0.12);
  }
  out = `#${v.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  shown.set(key, out);
  return out;
}
/** 그 바탕에서 보일 색 */
export function colorOf(s: Stroke, tone: Tone): string {
  if (s.t === 'mark') return s.c;
  if (tone === 'black') return '#000000';
  if (AUTO.includes(s.c)) return ROLE[tone][s.d ? (s.d.by ?? 'dim') : s.o ? 'open' : s.y ? 'sym' : 'ink'];
  return readable(s.c, tone);
}

/* ---------- 굵기와 글자 크기 ---------- */
export interface Look {
  /** 화면의 1px이 종이로 얼마인지. 인쇄에서는 1px을 0.156 mm로 보아 보통 글자(16)가 2.5 mm가 된다. */
  px: number;
  tone: Tone;
  /** 인쇄할 것이면 멀리서 볼 때처럼 글자를 줄이거나 숨기지 않는다 */
  print?: boolean;
}
export const PRINT_PX = 2.5 / 16;
export const printLook = (per: number, tone: Tone = 'black'): Look => ({ px: (PRINT_PX * per) / MM, tone, print: true });

/** 치수와 방 이름의 글자 높이. 화면에서는 확대해도 같은 크기이고, 멀리서 보면 조금 줄되 12px 밑으로는 줄지 않는다. */
export const tall = (h: number, { px, print }: Look) => px * (print ? h : Math.max(Math.min(h, 12), h * Math.min(1, Math.max(0.7, 2.5 / px))));

/** 반듯한 선의 굵기. 확대하거나 축소해도 화면에서 같은 굵기로 보인다. */
export function wire(s: Stroke, { px }: Look): number {
  if (s.d) return 1.2 * px;
  if (s.o) return 1.8 * px;
  if (s.y) {
    // 아주 작게 보일 때는 선이 뭉치지 않게 조금 가늘게 한다
    const p = s.g!.p as number[];
    return px * Math.min(1.4, Math.max(0.9, Math.max(Math.hypot(p[2] - p[0], p[3] - p[1]), Math.hypot(p[6] - p[0], p[7] - p[1])) / px / 36));
  }
  return px * weight(s.w);
}
/** 고른 펜 굵기를 화면의 굵기(px)로 */
const weight = (w: number) => Math.min(14, Math.max(1.1, w * 0.9));
/** 문이나 창이 놓인 자리에서 벽을 덮을 굵기 */
export const gapOf = (o: Open, { px }: Look) => (weight(o.w) + 1.6) * px;

/** 정한 축척의 A4 테두리(첫 쪽의 좌표). 왼쪽 위가 0이다. */
export const frameOf = (d: InkDoc): Box => [0, 0, ...(SHEET.map((n) => (n * (d.per ?? PER)) / MM) as [number, number])];

const made = new WeakMap<Stroke, { px: number; print?: boolean; s: Stroke }>();
/**
 * 그 배율에서 보이는 모습. 글자 크기가 화면을 따라가는 치수와 방 이름, 화살표만 새로 만들고 나머지는 그대로 돌려준다.
 * @param keep 고치는 중이라 작아도 숨기지 않을 것
 * @returns 너무 작아 숫자가 벽보다 길어진 치수는 null. 확대하면 다시 보인다.
 */
export function seen(s: Stroke, look: Look, keep?: string | null): Stroke | null {
  if (s.d) {
    const { a, b } = dimEnds(s);
    const h0 = s.n![0].h;
    const h = tall(h0, look);
    if (!look.print && s.id !== keep && dist(a, b) < s.n![0].s.length * h * 0.5) return null;
    const { o, m } = s.d;
    // 손으로 옮긴 치수선은 글자가 벽을 덮지 않는 한 옮긴 자리를 지키고, 나머지는 글자 크기에 맞춘 줄에 놓는다
    return remember(s, look, () => dimStroke(a, b, { ...s.d!, o: m ? Math.sign(o) * Math.max(Math.abs(o), (Math.min(Math.abs(o), h0 * 1.75) / h0) * h) : (o / h0) * h }, h, { id: s.id, c: s.c, w: wire(s, look), at: s.at }));
  }
  if (s.r) return remember(s, look, () => {
    const b = boxOf(s);
    return roomStroke([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], s.r!, { id: s.id, c: s.c, w: s.w, at: s.at, x: { ...s.x!, h: tall(s.x!.h, look) } });
  });
  if (s.g?.k === 'arrow' && s.t === 'pen') return remember(s, look, () => ({ ...s, w: wire(s, look) }));
  return s;
}
function remember(s: Stroke, { px, print }: Look, make: () => Stroke): Stroke {
  const old = made.get(s);
  if (old && old.px === px && old.print === print) return old.s;
  const out = make();
  made.set(s, { px, print, s: out });
  return out;
}
/** 색만 바꾼 획. 획마다 만들어 둔 그림을 다시 쓰도록 같은 것을 돌려준다. */
const tints = new WeakMap<Stroke, Stroke>();
export function tinted(s: Stroke, c: string): Stroke {
  if (s.c === c) return s;
  let out = tints.get(s);
  if (out?.c !== c) tints.set(s, (out = { ...s, c }));
  return out!;
}
