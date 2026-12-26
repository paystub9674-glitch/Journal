import { gone, type SymSave } from '../core/symbols';
import { artOf, type KindId, type Side, type SymItem } from './symbols';

/*
 * 처음부터 서랍에 들어 있는 기호. 좌표는 mm로 적고, 실제 크기가 뜻이 없는 전기와 소방 표시는 종이에서의 크기(u)를 정해 둔다.
 */
const line = (...p: number[]) => p;
const box = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y + h, x, y + h, x, y];
/** 원의 일부. 각도는 도(°)이고 오른쪽이 0, 아래로 돈다. */
const arc = (x: number, y: number, rx: number, ry = rx, from = 0, to = 360) => {
  const n = Math.max(4, Math.round(Math.abs(to - from) / 12));
  return Array.from({ length: n + 1 }, (_, i) => ((from + ((to - from) * i) / n) * Math.PI) / 180).flatMap((t) => [x + rx * Math.cos(t), y + ry * Math.sin(t)]);
};
/** 모서리를 둥글린 네모 */
const soft = (x: number, y: number, w: number, h: number, r: number) => [
  ...arc(x + r, y + r, r, r, 180, 270), ...arc(x + w - r, y + r, r, r, 270, 360), ...arc(x + w - r, y + h - r, r, r, 0, 90), ...arc(x + r, y + h - r, r, r, 90, 180), x, y + r
];
/** 네모 안에 한 획으로 쓴 S */
const letterS = (x: number, y: number, r: number) => [...arc(x, y - r / 2, r / 2, r / 2, -30, -270), ...arc(x, y + r / 2, r / 2, r / 2, -90, 150)];

interface Plan { l: number[][]; f?: number[][]; t?: [string, number, number, number]; u?: number; back?: Side; free?: true }
const make = (id: string, k: KindId, n: string, { l, f, t, u, back, free }: Plan): SymItem => {
  const { art, x, y, k: s } = artOf(l, f)!;
  return {
    id: `std:${id}`, n, k, ...art, ...(f && { f: f.map((q) => q.map((v, i) => Math.round((v - (i % 2 ? y : x)) * s))) }),
    ...(t && { t: [[t[0], (t[1] - x) * s, (t[2] - y) * s, t[3] * s, 0]] as SymItem['t'] }),
    ...(u ? { u } : { mm: Math.round(Math.max(art.w, art.h) / s) }), ...(back !== undefined && { back }), ...(free && { free }), at: 0
  };
};

const steps = Array.from({ length: 11 }, (_, i) => line(0, 250 * (i + 1), 1200, 250 * (i + 1)));
export const BASE: readonly SymItem[] = [
  make('pillar', 'build', '네모 기둥', { l: [box(0, 0, 600, 600)], f: [box(0, 0, 600, 600)], free: true }),
  make('round', 'build', '둥근 기둥', { l: [arc(300, 300, 300)], f: [arc(300, 300, 300)], free: true }),
  make('stairs', 'build', '계단', { l: [box(0, 0, 1200, 3000), ...steps, line(600, 2875, 600, 200), line(480, 380, 600, 200, 720, 380)], free: true }),
  make('lift', 'build', '엘리베이터', { l: [box(0, 0, 2000, 2000), line(0, 0, 2000, 2000), line(2000, 0, 0, 2000), box(500, 2000, 1000, 110)], free: true }),
  make('toilet', 'wet', '양변기', { l: [soft(0, 0, 400, 190, 30), [115, 190, ...arc(200, 430, 170, 265, 240, -60), 285, 190], arc(200, 440, 120, 185)], back: 0 }),
  make('urinal', 'wet', '소변기', { l: [[0, 0, 380, 0, 380, 120, ...arc(190, 120, 190, 230, 0, 180), 0, 0], arc(190, 170, 105, 115)], back: 0 }),
  make('basin', 'wet', '세면대', { l: [soft(0, 0, 550, 450, 50), arc(275, 250, 205, 150), arc(275, 250, 22), line(275, 40, 275, 130)], back: 0 }),
  make('sink', 'wet', '싱크대', { l: [box(0, 0, 1200, 600), soft(90, 110, 520, 400, 50), arc(350, 310, 32), line(350, 50, 350, 170)], back: 0 }),
  make('panel', 'elec', '분전반', { l: [box(0, 0, 600, 200)], f: [[0, 0, 600, 200, 0, 200]], back: 0 }),
  make('outlet', 'elec', '콘센트', { l: [arc(100, 130, 80), line(70, 0, 70, 204), line(130, 0, 130, 204)], u: 15, back: 0 }),
  make('switch', 'elec', '스위치', { l: [arc(50, 170, 38), line(77, 143, 200, 20, 240, 60)], f: [arc(50, 170, 38)], u: 16, back: 2 }),
  make('data', 'elec', '통신 단자', { l: [line(0, 0, 200, 0, 100, 170, 0, 0)], f: [[0, 0, 200, 0, 100, 170]], u: 13, back: 0 }),
  make('hydrant', 'fire', '소화전', { l: [box(0, 0, 700, 220), line(0, 0, 700, 220), line(700, 0, 0, 220)], f: [[0, 0, 350, 110, 0, 220], [700, 0, 350, 110, 700, 220]], back: 0 }),
  make('extinguisher', 'fire', '소화기', { l: [arc(100, 100, 100)], t: ['소', 100, 104, 118], u: 15 }),
  make('smoke', 'fire', '연기 감지기', { l: [box(0, 0, 200, 200), letterS(100, 100, 62)], u: 15 }),
  make('heat', 'fire', '열 감지기', { l: [[...arc(100, 100, 100, 100, 180, 360), 0, 100]], u: 16 }),
  make('sprinkler', 'fire', '스프링클러', { l: [arc(100, 60, 60), line(0, 60, 200, 60)], f: [arc(100, 60, 24)], u: 16 }),
  make('aircon', 'fire', '천장형 에어컨', { l: [soft(0, 0, 950, 950, 60), box(260, 260, 430, 430), box(260, 90, 430, 70), box(260, 790, 430, 70), box(90, 260, 70, 430), box(790, 260, 70, 430)] })
];

/** 서랍에 보일 기호. 처음부터 든 것도 고치거나 뺄 수 있다. */
export function shelf(list: readonly SymSave[]): SymItem[] {
  const had = new Set(list.map((s) => s.id));
  return [...list.filter((s): s is SymItem => !gone(s)), ...BASE.filter((s) => !had.has(s.id))];
}
/** 처음부터 든 기호 가운데 뺀 것 */
export function lostBase(list: readonly SymSave[]): SymItem[] {
  const out = new Set(list.filter(gone).map((s) => s.id));
  return BASE.filter((s) => out.has(s.id));
}
