import type { CalItem } from './calendar';
import { addDays, dayOf } from './dates';

/*
 * 끝없이 이어지는 달력의 자리 셈.
 * 주마다 번호를 매기고, 한 주에 필요한 줄 수를 글자를 그려 보지 않고 일정의 수로만 정한다. 그래야 아직 그리지 않은 주의 높이도 안다.
 */
/** 1900년 1월 1일은 월요일이다 */
const EPOCH = Date.UTC(1900, 0, 1);
const WEEK_MS = 604_800_000;
/** 2199년까지 */
export const WEEKS = Math.floor((Date.UTC(2200, 0, 1) - EPOCH) / WEEK_MS);
/** 날짜 칸마다 적어도 이만큼의 줄을 차지한다 */
export const MIN_LINES = 5;

export const weekOf = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return Math.floor((Date.UTC(y, m - 1, d) - EPOCH) / WEEK_MS);
};
export const daysOfWeek = (week: number): string[] =>
  Array.from({ length: 7 }, (_, i) => new Date(EPOCH + week * WEEK_MS + i * 86_400_000).toISOString().slice(0, 10));
/** 그해의 몇째 주인지. 목요일이 든 해의 주로 센다. */
export function weekNumber(monday: string): number {
  const thu = dayOf(addDays(monday, 3));
  return Math.ceil(((Date.UTC(thu.getFullYear(), thu.getMonth(), thu.getDate()) - Date.UTC(thu.getFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
}

export interface Placed {
  x: CalItem;
  /** 월요일이 0 */
  col: number;
  /** 며칠에 걸쳐 그릴지 */
  span: number;
  line: number;
  lines: number;
  /** 앞이나 뒤의 주로 이어진다 */
  before?: boolean;
  after?: boolean;
}
export interface WeekPlan {
  bars: Placed[];
  /** 요일마다 그날 하루짜리 */
  days: Placed[][];
  /** 이 주에 꼭 필요한 줄 수 */
  need: number;
}

/** 여러 날에 이어 그릴 일정. 밤에 시작해 이튿날 새벽에 끝나는 것은 시작한 날에만 적는다. */
export const isBar = (x: CalItem) => !!x.event && x.event.date !== x.event.last && (!x.event.time || x.event.end - x.event.start >= 86_400_000);

/** @param of 날짜마다의 일정. 여러 날에 이어지는 것은 날마다 하나씩 들어 있다. 하루 종일인 것을 위에, 시각이 있는 것을 그 아래에 시각 순서로 놓는다. */
export function planWeek(days: string[], of: (day: string) => CalItem[]): WeekPlan {
  const bars: Placed[] = [];
  const seen = new Set<string>();
  days.forEach((d, col) => {
    for (const x of of(d)) {
      if (!isBar(x) || seen.has(x.event!.key)) continue;
      seen.add(x.event!.key);
      const last = days.indexOf(x.event!.last);
      bars.push({ x, col, span: (last < 0 ? 6 : last) - col + 1, line: 0, lines: 1, before: x.event!.date < d, after: last < 0 });
    }
  });
  const timed = (x: CalItem) => !!(x.event ? x.event.time : x.time) || x.kind === 'diary';
  bars.sort((a, b) => +timed(a.x) - +timed(b.x) || a.col - b.col || b.span - a.span);
  const taken: number[][] = days.map(() => []);
  const place = (b: Placed) => {
    const cols = taken.slice(b.col, b.col + b.span);
    while (cols.some((c) => c.includes(b.line))) b.line++;
    cols.forEach((c) => c.push(b.line));
  };
  const singles: Placed[][] = days.map(() => []);
  const fill = (late: boolean) =>
    days.forEach((d, col) => {
      let line = late ? Math.max(-1, ...taken[col]) + 1 : 0;
      for (const x of of(d)) {
        if (timed(x) !== late || isBar(x) || (x.event && x.event.date !== d && x.event.date !== x.event.last)) continue;
        while (taken[col].includes(line)) line++;
        singles[col].push({ x, col, span: 1, line, lines: 1 });
        taken[col].push(line++);
      }
    });
  bars.filter((b) => !timed(b.x)).forEach(place);
  fill(false);
  for (const b of bars) if (timed(b.x)) { b.line = Math.max(0, ...taken.slice(b.col, b.col + b.span).map((c) => Math.max(-1, ...c) + 1)); place(b); }
  fill(true);
  return { bars, days: singles, need: Math.max(0, ...bars.map((b) => b.line + 1), ...singles.map((s) => (s.at(-1)?.line ?? -1) + 1)) };
}

/**
 * 남는 줄을 글이 긴 일정에 위에서부터 나눠 준다.
 * @param fits 그 일정을 다 적는 데 필요한 줄 수
 */
export function spread(list: Placed[], rows: number, fits: (x: CalItem) => number): Placed[] {
  let spare = rows - ((list.at(-1)?.line ?? -1) + 1);
  if (spare <= 0 || !list.length) return list;
  const extra = list.map(() => 0);
  // 막대 사이에 끼어 있는 것은 늘릴 수 없다
  const free = list.map((_, i) => list.slice(i).every((p, k) => p.line === list[i].line + k));
  const want = list.map((p, i) => (free[i] ? Math.max(0, fits(p.x) - 1) : 0));
  for (let more = true; more && spare > 0; ) {
    more = false;
    for (let i = 0; i < list.length && spare > 0; i++)
      if (want[i] > extra[i]) {
        extra[i]++;
        spare--;
        more = true;
      }
  }
  let push = 0;
  return list.map((p, i) => {
    const next = { ...p, line: p.line + push, lines: 1 + extra[i] };
    push += extra[i];
    return next;
  });
}

/** 주마다의 자리. 줄이 많은 주만 따로 적어 두고 나머지는 같은 높이로 본다. */
export class Track {
  private at: number[] = [];
  private sum: number[] = [];
  constructor(readonly base: number, extras: Map<number, number>) {
    let s = 0;
    for (const [w, e] of [...extras].filter(([, e]) => e > 0).sort((a, b) => a[0] - b[0])) {
      this.at.push(w);
      this.sum.push((s += e));
    }
  }
  /** 그 주보다 앞에 있는 주에서 더해진 높이 */
  private before(week: number): number {
    let [lo, hi] = [0, this.at.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.at[mid] < week) lo = mid + 1;
      else hi = mid;
    }
    return lo ? this.sum[lo - 1] : 0;
  }
  top = (week: number) => week * this.base + this.before(week);
  height = (week: number) => this.top(week + 1) - this.top(week);
  /** 이 높이에 있는 주 */
  weekAt(y: number): number {
    let [lo, hi] = [0, WEEKS - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.top(mid) <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}
