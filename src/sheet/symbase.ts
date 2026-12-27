import { gone, type SymSave } from '../core/symbols';
import { artOf, type KindId, type Side, type SymItem } from './symbols';

/*
 * 처음부터 서랍에 들어 있는 블록. 좌표는 mm로 적고, 실제 크기가 뜻이 없는 전기와 소방 표시는 종이에서의 크기(u)를 정해 둔다.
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

type P = number[];
/** (0, 0)을 중심으로 그린 것을 돌려(도) 옮긴다 */
const put = (l: P[], x: number, y: number, deg = 0): P[] => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return l.map((p) => p.map((_, i) => (i % 2 ? y + p[i - 1] * s + p[i] * c : x + p[i] * c - p[i + 1] * s)));
};
const rows = (n: number, long: number) => Array.from({ length: n }, (_, i) => (long * (i + 0.5)) / n);
/** 등받이가 위에 있는 의자(450 × 450) */
const CHAIR = [soft(-210, -165, 420, 390, 70), soft(-225, -225, 450, 70, 35)];
/** 의자를 둘러놓은 탁자. 긴 쪽 양옆에 side개씩, 머리맡에 end개씩 둔다. */
const seats = (w: number, h: number, side: number, end = 0, r = 30) => ({
  l: [soft(0, 0, w, h, r), ...rows(side, w).flatMap((x) => [...put(CHAIR, x, -260), ...put(CHAIR, x, h + 260, 180)]), ...rows(end, h).flatMap((y) => [...put(CHAIR, -260, y, -90), ...put(CHAIR, w + 260, y, 90)])]
});
const desk = (w: number, h: number) => ({ l: [box(0, 0, w, h), arc(w - 130, 100, 32)], back: 0 as Side });
/** 뒤와 옆에 66 mm 파티션이 붙은 책상 */
const cube = (w: number, h: number) => ({ l: [[0, 0, w + 66, 0, w + 66, 66, 66, 66, 66, h + 66, 0, h + 66, 0, 0], box(66, 66, w, h), arc(w - 64, 166, 32)], back: 0 as Side });
const sofa = (n: number, w: number, h: number) => ({
  l: [soft(0, 0, w, h, 60), line(130, h, 130, 200, w - 130, 200, w - 130, h), ...Array.from({ length: n - 1 }, (_, i) => line(130 + ((w - 260) * (i + 1)) / n, 200, 130 + ((w - 260) * (i + 1)) / n, h))], back: 0 as Side
});
const bed = (w: number, pillows: number) => ({
  l: [soft(0, 0, w, 2000, 40), ...rows(pillows, w).map((x) => soft(x - w / pillows / 2 + 70, 70, w / pillows - 140, 330, 60)), line(0, 520, w, 520), line(w, 860, w - 340, 520)], back: 0 as Side
});
/** 칸마다 여닫이문이 달린 수납장 */
const doors = (n: number, w: number, h: number) => ({
  l: [box(0, 0, w, h), line(0, h - 40, w, h - 40), ...Array.from({ length: n - 1 }, (_, i) => line((w * (i + 1)) / n, 0, (w * (i + 1)) / n, h))], back: 0 as Side
});
/** 폭 w, 길이 h의 계단. y0부터 단 n개 */
const treads = (x: number, y0: number, w: number, h: number, n: number) => Array.from({ length: n + 1 }, (_, i) => line(x, y0 + (h * i) / n, x + w, y0 + (h * i) / n));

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
  make('desk12', 'desk', '책상 1200×700', desk(1200, 700)),
  make('desk14', 'desk', '책상 1400×700', desk(1400, 700)),
  make('desk16', 'desk', '책상 1600×800', desk(1600, 800)),
  make('desk18', 'desk', '책상 1800×800', desk(1800, 800)),
  make('deskL', 'desk', 'ㄱ자 책상 1600×1400', { l: [[0, 0, 1600, 0, 1600, 700, 500, 700, 500, 1400, 0, 1400, 0, 0], line(0, 700, 500, 700), arc(1470, 100, 32)], back: 0 }),
  make('cube14', 'desk', '파티션 책상 1400', cube(1400, 700)),
  make('cube16', 'desk', '파티션 책상 1600', cube(1600, 800)),
  make('cube18', 'desk', '파티션 책상 1800', cube(1800, 800)),
  ...[1200, 1400, 1600, 1800].map((w) => make(`part${w / 100}`, 'desk', `파티션 ${w}×66`, { l: [box(0, 0, w, 66)], back: 0 })),
  make('meet4', 'table', '회의 탁자 4인 1500×800', seats(1500, 800, 2)),
  make('meet6', 'table', '회의 탁자 6인 1800×900', seats(1800, 900, 3)),
  make('meet8', 'table', '회의 탁자 8인 2400×1200', seats(2400, 1200, 3, 1)),
  make('meet10', 'table', '회의 탁자 10인 3600×1200', seats(3600, 1200, 4, 1)),
  make('table9', 'table', '둥근 탁자 900', { l: [arc(0, 0, 450), ...[0, 90, 180, 270].flatMap((t) => put(CHAIR, 0, 0, t).map((p) => p.map((v, i) => v + (i % 2 ? -Math.cos((t * Math.PI) / 180) : Math.sin((t * Math.PI) / 180)) * 710)))] }),
  make('dine4', 'table', '식탁 4인 1200×750', seats(1200, 750, 2, 0, 90)),
  make('dine6', 'table', '식탁 6인 1800×850', seats(1800, 850, 3, 0, 90)),
  make('chair', 'seat', '사무 의자', { l: [soft(70, 90, 460, 450, 90), soft(110, 0, 380, 75, 37), soft(0, 200, 60, 260, 28), soft(540, 200, 60, 260, 28)], back: 0 }),
  make('chair2', 'seat', '회의 의자', { l: CHAIR, back: 0 }),
  make('sofa1', 'seat', '1인 소파 900×850', sofa(1, 900, 850)),
  make('sofa2', 'seat', '2인 소파 1500×850', sofa(2, 1500, 850)),
  make('sofa3', 'seat', '3인 소파 2100×900', sofa(3, 2100, 900)),
  make('bed10', 'seat', '싱글 침대 1000×2000', bed(1000, 1)),
  make('bed11', 'seat', '슈퍼싱글 침대 1100×2000', bed(1100, 1)),
  make('bed15', 'seat', '퀸 침대 1500×2000', bed(1500, 2)),
  make('bed16', 'seat', '킹 침대 1600×2000', bed(1600, 2)),
  make('cabinet', 'store', '캐비닛 900×450', doors(2, 900, 450)),
  make('locker', 'store', '사물함 900×515', doors(3, 900, 515)),
  make('books', 'store', '책장 800×300', { l: [box(0, 0, 800, 300), line(400, 0, 400, 300), line(0, 40, 800, 40), line(90, 40, 90, 300), line(150, 40, 150, 300), line(260, 40, 330, 300), line(500, 40, 500, 300), line(590, 40, 590, 300)], back: 0 }),
  make('closet', 'store', '옷장 900×600', { l: [box(0, 0, 900, 600), line(40, 300, 860, 300), ...[130, 260, 400, 530, 670, 790].map((x, i) => line(x - (i % 2 ? 25 : -20), 90, x + (i % 2 ? 25 : -20), 510))], back: 0 }),
  make('copier', 'gear', '복합기 620×700', { l: [soft(0, 0, 620, 700, 30), box(60, 90, 500, 380), box(60, 540, 200, 100), arc(500, 590, 34)], back: 0 }),
  make('fridge', 'gear', '냉장고 910×900', { l: [box(0, 0, 910, 900), line(0, 780, 910, 780), line(455, 780, 455, 900), line(425, 800, 425, 880), line(485, 800, 485, 880)], back: 0 }),
  make('washer', 'gear', '세탁기 690×800', { l: [soft(0, 0, 690, 800, 30), arc(345, 440, 260), arc(345, 440, 190), line(0, 110, 690, 110)], back: 0 }),
  make('hob', 'gear', '가스레인지 600×600', { l: [soft(0, 0, 600, 600, 30), ...[[165, 200, 105], [435, 200, 105], [300, 420, 80]].flatMap(([x, y, r]) => [arc(x, y, r), arc(x, y, r * 0.45), line(x - r * 1.2, y, x + r * 1.2, y), line(x, y - r * 1.2, x, y + r * 1.2)]), line(0, 540, 600, 540)], back: 0 }),
  make('water', 'gear', '정수기 300×400', { l: [soft(0, 0, 300, 400, 25), arc(95, 250, 34), arc(205, 250, 34), box(50, 320, 200, 50)], back: 0 }),
  make('plant', 'gear', '화분 400', { l: [arc(200, 200, 200), ...[0, 72, 144, 216, 288].map((t) => put([[0, 0, ...arc(90, 0, 85, 42, 180, 540), 0, 0]], 200, 200, t)[0])] }),
  make('shower', 'wet', '샤워 부스 900×900', { l: [[0, 0, 900, 0, 900, 500, 500, 900, 0, 900, 0, 0], [40, 40, 860, 40, 860, 483, 483, 860, 40, 860, 40, 40], arc(300, 300, 45), arc(140, 140, 60), line(140, 140, 300, 300)], back: 0 }),
  make('access', 'wet', '장애인용 변기', { l: [soft(230, 0, 400, 190, 30), [345, 190, ...arc(430, 430, 170, 265, 240, -60), 515, 190], arc(430, 440, 120, 185), soft(60, 0, 40, 750, 20), soft(760, 0, 40, 750, 20), line(0, 0, 860, 0)], back: 0 }),
  make('bath', 'wet', '욕조 1600×750', { l: [box(0, 0, 1600, 750), soft(70, 80, 1460, 590, 180), arc(1340, 375, 34)], back: 0 }),
  make('stairsU', 'build', 'ㄷ자 계단', { l: [box(0, 0, 2600, 4400), box(1250, 1300, 100, 3100), ...treads(0, 1300, 1250, 3100, 11), ...treads(1350, 1300, 1250, 3100, 11), line(625, 4250, 625, 650, 1975, 650, 1975, 4100), line(1855, 3920, 1975, 4100, 2095, 3920)], free: true }),
  make('spiral', 'build', '원형 계단', { l: [arc(0, 0, 1000), arc(0, 0, 130), ...Array.from({ length: 14 }, (_, i) => { const t = ((i * 24) * Math.PI) / 180; return line(130 * Math.cos(t), 130 * Math.sin(t), 1000 * Math.cos(t), 1000 * Math.sin(t)); }), arc(0, 0, 600, 600, 12, 290), line(330, -640, 205, -564, 330, -470)], free: true }),
  make('escal', 'build', '에스컬레이터', { l: [box(0, 0, 1500, 12000), box(200, 0, 100, 12000), box(1200, 0, 100, 12000), ...treads(300, 2400, 900, 7200, 18), line(750, 11400, 750, 700), line(630, 980, 750, 700, 870, 980)], free: true }),
  make('ramp', 'build', '경사로', { l: [box(0, 0, 1200, 6000), line(0, 6000, 600, 0, 1200, 6000), line(600, 5400, 600, 900), line(510, 1150, 600, 900, 690, 1150)], free: true }),
  make('shutter', 'build', '방화셔터', { l: [box(0, 0, 100, 200), box(2900, 0, 100, 200), line(100, 50, 2900, 50), ...Array.from({ length: 14 }, (_, i) => line(100 + i * 200, 125, 220 + i * 200, 125))], f: [box(0, 0, 100, 200), box(2900, 0, 100, 200)], free: true }),
  make('hatch', 'build', '점검구 600×600', { l: [box(0, 0, 600, 600), box(45, 45, 510, 510), line(45, 45, 555, 555), line(555, 45, 45, 555)] }),
  make('lamp', 'elec', '형광등 1200×300', { l: [box(0, 0, 1200, 300), line(60, 105, 1140, 105), line(60, 195, 1140, 195)] }),
  make('flat', 'elec', '평판등 600×600', { l: [box(0, 0, 600, 600), box(50, 50, 500, 500), line(50, 300, 550, 300), line(300, 50, 300, 550)] }),
  make('down', 'elec', '매입등', { l: [arc(100, 100, 100), line(29, 29, 171, 171), line(171, 29, 29, 171)], u: 11 }),
  make('exit', 'fire', '비상구 유도등', { l: [box(0, 0, 260, 130), line(130, 65, 235, 65), line(200, 35, 235, 65, 200, 95), line(0, -30, 260, -30)], f: [[0, 0, 130, 0, 0, 130]], u: 18, back: 0 }),
  make('bell', 'fire', '발신기', { l: [arc(100, 100, 100)], t: ['P', 100, 104, 130], u: 15 }),
  make('park', 'etc', '주차 칸 2500×5000', { l: [box(0, 0, 2500, 5000), line(550, 0, 550, 100, 1950, 100, 1950, 0)], back: 0 }),
  make('parkW', 'etc', '장애인 주차 칸 3300×5000', { l: [box(0, 0, 3300, 5000), line(2300, 0, 2300, 5000), ...Array.from({ length: 6 }, (_, i) => line(2300, 900 + i * 750, 3300, 150 + i * 750)), arc(1050, 1950, 110), line(1050, 2100, 1050, 2650, 1450, 2650, 1600, 3100), line(1050, 2350, 1400, 2350), arc(1080, 2800, 430, 430, 30, 250)], back: 0 }),
  make('car', 'etc', '자동차 1850×4700', { l: [soft(0, 0, 1850, 4700, 380), [260, 1350, ...arc(925, 1350, 665, 230, 180, 360), 1470, 1900, 380, 1900, 260, 1350], [380, 3500, 1470, 3500, 1560, 3950, 290, 3950, 380, 3500], line(380, 1900, 380, 3500), line(1470, 1900, 1470, 3500), line(230, 1500, 230, 3800), line(1620, 1500, 1620, 3800)], back: 2 }),
  make('tree', 'etc', '나무', { l: [Array.from({ length: 121 }, (_, i) => { const t = (i * Math.PI) / 60; const r = 1400 + 100 * Math.cos(t * 12); return [r * Math.cos(t), r * Math.sin(t)]; }).flat(), arc(0, 0, 120), ...[20, 80, 140, 200, 260, 320].flatMap((t) => put([line(150, 0, 1150, 0), line(650, 0, 920, 180), line(650, 0, 920, -180)], 0, 0, t))], free: true }),
  make('bush', 'etc', '화단', { l: [box(0, 0, 2400, 600), ...rows(5, 2400).map((x, i) => [...arc(x, 300, 215 - (i % 2) * 25, 215 - (i % 2) * 25)]), ...rows(5, 2400).flatMap((x) => [line(x - 110, 300, x + 110, 300), line(x, 190, x, 410)])], free: true }),
  make('manhole', 'etc', '맨홀 648', { l: [arc(0, 0, 324), arc(0, 0, 274), ...[-150, -50, 50, 150].flatMap((v) => { const r = Math.sqrt(230 ** 2 - v ** 2); return [line(-r, v, r, v), line(v, -r, v, r)]; })] }),
  make('aircon', 'fire', '천장형 에어컨', { l: [soft(0, 0, 950, 950, 60), box(260, 260, 430, 430), box(260, 90, 430, 70), box(260, 790, 430, 70), box(90, 260, 70, 430), box(790, 260, 70, 430)] })
];

/** 서랍에 보일 블록. 처음부터 든 것도 고치거나 뺄 수 있다. */
export function shelf(list: readonly SymSave[]): SymItem[] {
  const had = new Set(list.map((s) => s.id));
  return [...list.filter((s): s is SymItem => !gone(s)), ...BASE.filter((s) => !had.has(s.id))];
}
/** 처음부터 든 블록 가운데 뺀 것 */
export function lostBase(list: readonly SymSave[]): SymItem[] {
  const out = new Set(list.filter(gone).map((s) => s.id));
  return BASE.filter((s) => out.has(s.id));
}
