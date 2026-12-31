import { Bell, BookHeart } from 'lucide-react';
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import type { CalItem } from '../core/calendar';
import { addDays, DAY_LETTERS, dayOf } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import { isHoliday } from '../core/phonecal';
import { daysOfWeek, MIN_LINES, planWeek, stack, Track, weekNumber, weekOf, WEEKS, type Boxed, type WeekShape } from '../core/weeks';
import { canvasScale, useDevice } from './device';
import { clickSuppressed, installTouchGuard, pullDays } from './dnd';
import type { Busy } from './busyPng';

export interface Calendar {
  goTo: (day: string) => void;
  /** 화면 밖에 있을 때만 보이게 굴린다 */
  reveal?: (day: string) => void;
}
const EMPTY: WeekShape = { bars: [], days: [[], [], [], [], [], [], []], need: 0 };
const ICON = { reminder: Bell, event: null, diary: BookHeart };
/** 화면 위아래로 이만큼의 주를 미리 그려 둔다 */
const AHEAD = 4;

export const dayTitle = (key: string) => dayOf(key).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });

/** 달력마다의 색. 휴대폰의 캘린더는 거기에서 정한 색을 그대로 쓴다. */
export function tone(x: CalItem): { cls: string; style?: CSSProperties } {
  const c = x.event ? (x.event.color ?? x.event.feed.color) : '';
  return !x.event ? { cls: 'tone-own' } : c.startsWith('#') ? { cls: 'event', style: { '--kd': c } as CSSProperties } : { cls: `event feed-${c}` };
}

interface Metrics {
  gutter: number;
  col: number;
  /** 글자 크기. 화면에는 시스템 글자 크기만큼 더 크게 그려진다. */
  size: number;
  /** 한 줄의 높이와 일정 사이의 틈 */
  line: number;
  gap: number;
  /** 날짜가 차지하는 높이 */
  head: number;
  /** 주 하나의 기본 높이 */
  base: number;
  wide: boolean;
  /** 칸의 폭이 좁아 여백을 아끼는지 */
  tight: boolean;
  font: string;
}
/** 여러 날 막대의 밑줄 */
const RULE = 3;
/** 끝없이 긴 제목이 달력을 다 차지하지 않게 */
const MOST = 24;
function metrics(w: number, h: number, face: string, z: number): Metrics {
  const gutter = w < 560 ? Math.round(18 * Math.min(z, 1.35)) : Math.max(30, Math.round(22 * z));
  const col = (w - gutter) / 7;
  const size = col < 64 * z ? 12.5 : col < 110 * z ? 13.5 : 14.5;
  const tight = col < 64 * z;
  // 휴대폰에서는 글줄을 읽을 수 있는 데까지 붙인다(12.5px 글자에 13.5px)
  const line = Math.round(size * z * (tight ? 1.08 : 1.2) * 2) / 2;
  const gap = tight ? 2 : 3;
  const head = Math.round((tight ? 23 : 28) * z);
  // 화면이 크면 한 달이 화면을 채운다. 글이 많은 주는 그만큼 길어진다
  const base = Math.max(head + MIN_LINES * (line + gap) + 5, Math.floor(h / 6));
  return { gutter, col, size, line, gap, head, base, wide: col >= 96 * z, tight, font: `${size}px ${face}` };
}

let pen: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
function widthOf(text: string, font: string): number {
  const k = `${font}|${text}`;
  let w = widths.get(k);
  if (w === undefined) {
    if (widths.size > 20_000) widths.clear();
    pen ??= document.createElement('canvas').getContext('2d');
    if (pen) pen.font = font;
    widths.set(k, (w = pen?.measureText(text).width ?? text.length * 10));
  }
  return w;
}
/** 줄 맨 앞에 올 수 없어 앞 글자를 데리고 내려가는 부호 */
const TAIL = /[)\]}〉》」』】’”,.!?%:;…]/;
/** 글이 몇 줄이 되는지 글자마다 채워 보며 센다. 칸에서는 낱말 가운데에서도 줄이 바뀐다. */
const linesFor = (m: Metrics) => (x: CalItem, span: number, bar: boolean) => {
  // 여백은 styles.css의 .cal-item과 같다
  const room = m.col * span - (bar ? (m.tight ? 5 : 11) : m.tight ? 7 : 17) - 0.5;
  const scale = canvasScale();
  const font = bar ? `bold ${m.font}` : m.font;
  let at = m.wide && !x.event ? 15 : 0;
  let [lines, was] = [1, 0];
  for (const c of x.title) {
    const w = widthOf(c, font) * scale;
    if (at + w > room && c !== ' ') {
      if (lines === MOST) break;
      lines++;
      at = TAIL.test(c) ? was : 0;
    }
    at += w;
    was = w;
  }
  return lines;
};

export interface MonthsProps {
  ref: Ref<Calendar>;
  /** 처음에 보일 날 */
  start: string;
  byDay: Map<string, CalItem[]>;
  today: string;
  day: string;
  month: string;
  setMonth: (m: string) => void;
  setDay: (d: string) => void;
  over: string | null;
  /** 미팅 불가 날짜를 고르는 중이면 지금까지 고른 것 */
  busy: Busy | null;
  mark: (days: string[], on: boolean) => void;
  span: { from: string; to: string };
  setSpan: (s: { from: string; to: string }) => void;
  phone: boolean;
  keys: boolean;
  canDrag: (x: CalItem) => boolean;
  grab: (e: React.PointerEvent, x: CalItem) => void;
  openNote: (id: string) => void;
  pick: (day: string) => void;
  remind?: (day: string) => void;
  /** 끌어서 고른 여러 날의 일정을 본다 */
  range: (from: string, to: string) => void;
  view: (e: FeedEvent) => void;
  write?: (day: string) => void;
  /** 일정이나 날짜를 우클릭했을 때 */
  menu: (e: React.MouseEvent) => void;
}

/** 위아래로 끝없이 이어지는 월간 보기. 보이는 주와 그 둘레만 그린다. */
export function Months(p: MonthsProps) {
  const { byDay, span, today, day, month, over } = p;
  const { zoom } = useDevice();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [range, setRange] = useState<[number, number]>(() => [weekOf(p.start) - 2, weekOf(p.start) + 10]);
  /** 글꼴이 늦게 오면 글의 폭을 다시 잰다 */
  const [fonts, setFonts] = useState(document.fonts.status);
  useLayoutEffect(() => void document.fonts.ready.then(() => { widths.clear(); setFonts('loaded'); }), []);
  /** 화면 맨 위에 걸친 주와 그 주에서 지나간 높이. 위쪽 주의 높이가 바뀌어도 보던 자리를 지킨다. */
  const anchor = useRef<{ week: number; off: number } | null>(null);
  const act = useRef(p);
  act.current = p;

  useLayoutEffect(() => {
    const el = box.current!;
    const read = () => el.clientHeight > 0 && el.clientWidth > 0 && setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 손가락으로 일정을 들면 브라우저가 화면을 굴리려고 손가락을 가로채지 않게 한다
  useEffect(() => installTouchGuard(box.current!), []);
  // 글꼴이 늦게 오면(fonts) 글자의 폭이 달라지므로 다시 잰다
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const m = useMemo(() => size && metrics(size.w, size.h, getComputedStyle(box.current!).fontFamily, zoom), [size, fonts, zoom]);
  const plans = useMemo(() => {
    const out = new Map<number, WeekShape>();
    if (!m) return out;
    const fits = linesFor(m);
    for (const d of byDay.keys()) {
      const w = weekOf(d);
      if (!out.has(w)) out.set(w, stack(planWeek(daysOfWeek(w), (k) => byDay.get(k) ?? [], fits), { line: m.line, gap: m.gap, bar: RULE }));
    }
    return out;
  }, [byDay, m]);
  const track = useMemo(() => m && new Track(m.base, new Map([...plans].map(([w, x]) => [w, Math.max(0, Math.ceil(m.head + x.need + 5 - m.base))]))), [m, plans]);

  /** 그달의 첫 주를 맨 위에 둔다. 화면이 낮아 고른 날이 보이지 않으면 그 날이 보이게 한다. */
  const placeOf = (key: string, t: Track, h: number) => {
    const w = weekOf(key);
    const first = weekOf(`${key.slice(0, 7)}-01`);
    return t.top(w + 1) - t.top(first) <= h ? first : t.height(w) * 2 <= h ? w - 1 : w;
  };
  const read = () => {
    const el = box.current;
    // 가려졌거나 크기가 바뀌는 중이면 보던 자리를 잃지 않게 기다린다
    if (!el || !track || !m || !size || el.clientHeight !== size.h || el.clientWidth !== size.w) return;
    const y = el.scrollTop;
    const top = track.weekAt(y);
    anchor.current = { week: top, off: y - track.top(top) };
    const last = track.weekAt(y + size.h);
    setRange((r) => (top - 1 >= r[0] && last + 1 <= r[1] && r[1] - r[0] < 40 ? r : [Math.max(0, top - AHEAD), Math.min(WEEKS - 1, last + AHEAD)]));
    const mid = daysOfWeek(track.weekAt(y + size.h * 0.42))[3].slice(0, 7);
    if (mid !== act.current.month) act.current.setMonth(mid);
    // 셈해 둔 기간의 끝이 가까우면 넓힌다. 너무 길어지면 먼 쪽을 버린다.
    const [a, b] = [daysOfWeek(Math.max(0, top - 20))[0], daysOfWeek(Math.min(WEEKS - 1, last + 20))[6]];
    if (a < span.from) act.current.setSpan({ from: addDays(a, -500), to: addDays(a, 3650) < span.to ? addDays(a, 3650) : span.to });
    else if (b > span.to) act.current.setSpan({ from: addDays(b, -3650) > span.from ? addDays(b, -3650) : span.from, to: addDays(b, 500) });
  };
  useLayoutEffect(() => {
    const el = box.current!;
    if (!track || !size) return;
    if (!anchor.current) anchor.current = { week: placeOf(p.start, track, size.h), off: 0 };
    const y = track.top(anchor.current.week) + anchor.current.off;
    if (Math.abs(el.scrollTop - y) > 0.5) el.scrollTop = y;
    read();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, size]);

  const goTo = (key: string) => {
    const el = box.current;
    if (!el || !track || !size) return;
    const y = track.top(placeOf(key, track, size.h));
    const near = Math.abs(el.scrollTop - y) < size.h * 4 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: y, behavior: near ? 'smooth' : 'instant' });
  };
  /** 고른 날이 화면 밖이면 보이게 굴린다 */
  const reveal = (key: string) => {
    const el = box.current;
    if (!el || !track || !size) return;
    const w = weekOf(key);
    if (track.top(w) < el.scrollTop) el.scrollTo({ top: track.top(w) });
    else if (track.top(w + 1) > el.scrollTop + size.h) el.scrollTo({ top: track.top(w + 1) - size.h });
  };
  useImperativeHandle(p.ref, () => ({ goTo, reveal }));
  const keys = (e: React.KeyboardEvent) => {
    if (!p.keys || e.ctrlKey || e.altKey || e.metaKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) {
      const next = addDays(day, step);
      p.setDay(next);
      reveal(next);
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      const d = dayOf(`${month}-01`);
      const next = `${new Date(d.getFullYear(), d.getMonth() + (e.key === 'PageDown' ? 2 : 0), 0).toLocaleDateString('sv').slice(0, 7)}-01`;
      p.setDay(next);
      goTo(next);
    } else if (e.key === 'Enter' && e.target === e.currentTarget) { if (p.busy) p.mark([day], !p.busy.days.includes(day)); else p.pick(day); }
    else if (e.code === 'KeyC' && p.write && !p.busy) p.write(day);
    else if (e.key === 'Home') {
      p.setDay(today);
      goTo(today);
    } else return;
    e.preventDefault();
  };

  const off = useMemo(() => new Set(p.busy?.days), [p.busy]);
  /** 마우스로 끌면 지나간 날을 한꺼번에 넣거나 뺀다 */
  const sweep = useRef<{ from: string; on: boolean; at: string } | null>(null);
  const dayUnder = (e: React.PointerEvent) => document.elementsFromPoint(e.clientX, e.clientY).find((x): x is HTMLElement => x instanceof HTMLElement && !!x.dataset.day)?.dataset.day;
  const brush = p.busy ? {
    onPointerDown: (e: React.PointerEvent) => {
      const d = e.pointerType === 'mouse' && e.button === 0 && dayUnder(e);
      if (!d) return;
      sweep.current = { from: d, on: !off.has(d), at: d };
      p.mark([d], !off.has(d));
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = sweep.current;
      if (!s) return;
      if (!(e.buttons & 1)) return void (sweep.current = null);
      const d = dayUnder(e);
      if (!d || d === s.at) return;
      s.at = d;
      const [a, b] = d < s.from ? [d, s.from] : [s.from, d];
      const days = [a];
      while (days.at(-1)! < b) days.push(addDays(days.at(-1)!, 1));
      p.mark(days, s.on);
    },
    onPointerUp: () => { sweep.current = null; }
  } : {};

  /** 길게 누른 뒤 끌어 고르고 있는 첫날과 끝날 */
  const [pull, setPull] = useState<[string, string] | null>(null);
  const hold = (e: React.PointerEvent) => {
    const el = e.target as HTMLElement;
    if (p.busy || el.closest('.cal-item') || !el.closest('.cal-day')) return;
    pullDays(e, box.current!, {
      see: setPull,
      done: (a, b) => (a === b ? act.current.pick(a) : act.current.range(a, b)),
      still: (d) => { act.current.setDay(d); (act.current.remind ?? act.current.write)?.(d); }
    });
  };

  const rows = [];
  if (m && track)
    for (let w = range[0]; w <= range[1]; w++)
      rows.push(<Week key={w} week={w} top={track.top(w)} height={track.height(w)} plan={plans.get(w) ?? EMPTY} m={m} month={month}
        today={weekOf(today) === w ? today : ''} day={weekOf(day) === w ? day : ''} over={over && weekOf(over) === w ? over : ''} busy={p.busy ? daysOfWeek(w).map((d, i) => (d < today ? '-' : off.has(d) || (p.busy!.weekend && i > 4) ? 'x' : 'o')).join('') : ''} pull={pull && daysOfWeek(w)[0] <= pull[1] && daysOfWeek(w)[6] >= pull[0] ? daysOfWeek(w).map((d) => +(d >= pull[0] && d <= pull[1])).join('') : ''} act={act} />);
  return (
    <>
      <div className="cal-week" style={m ? { paddingLeft: m.gutter } : undefined} aria-hidden="true">{DAY_LETTERS.map((w, i) => <span key={i}>{w}</span>)}</div>
      <div className={`cal-grid${p.busy ? ' marking' : ''}${m?.tight ? ' tight' : ''}`} onPointerDown={hold} {...brush} ref={box} tabIndex={0} aria-label="달력" data-drag-scroll onScroll={read} onKeyDown={keys} onContextMenu={p.menu}
        style={m ? { '--gut': `${m.gutter}px`, '--fs': `${m.size}px`, '--num': `${m.head}px` } as CSSProperties : undefined}>
        {pull && <p className="cal-pull" role="status">{pull[0] === pull[1] ? dayTitle(pull[0]) : `${Number(pull[0].slice(5, 7))}월 ${Number(pull[0].slice(8))}일 – ${Number(pull[1].slice(5, 7))}월 ${Number(pull[1].slice(8))}일, ${Math.round((Date.parse(pull[1]) - Date.parse(pull[0])) / 86_400_000) + 1}일`}</p>}
        <div className="cal-long" style={{ height: track?.top(WEEKS) }}>{rows}</div>
      </div>
    </>
  );
}

interface WeekProps {
  week: number;
  top: number;
  height: number;
  plan: WeekShape;
  m: Metrics;
  month: string;
  today: string;
  day: string;
  over: string;
  /** 끌어 고르는 중인 요일마다 1. 없으면 빈 글 */
  pull: string;
  /** 미팅 불가 날짜를 고르는 중의 요일마다: x 불가, o 가능, - 지난 날. 고르는 중이 아니면 빈 글 */
  busy: string;
  act: React.RefObject<MonthsProps>;
}
const Week = memo(function Week({ week, top, height, plan, m, month, today, day, over, pull, busy, act }: WeekProps) {
  const days = daysOfWeek(week);
  const box = (b: Boxed): CSSProperties => ({ top: m.head + b.top, height: b.tall, lineHeight: `${m.line}px` });
  const chip = (b: Boxed, bar: boolean) => {
    const { x } = b;
    const t = tone(x);
    const I = ICON[x.kind];
    const drag = act.current!.canDrag(x);
    const dim = bar && days.slice(b.col, b.col + b.span).every((d) => d.slice(0, 7) !== month);
    return (
      <button type="button" key={x.key} data-item={x.key} data-drag-ok data-drop={x.event && `event:${x.key}`} title={`${x.time ? `${x.time} ` : ''}${x.title}`}
        className={`cal-item ${x.kind} ${t.cls}${bar ? ' bar' : ''}${b.before ? ' before' : ''}${b.after ? ' after' : ''}${dim ? ' other' : ''}${x.event?.wait ? ' wait' : ''}`}
        style={{ ...t.style, ...box(b), ...(bar ? { left: `calc(var(--gut) + (100% - var(--gut)) / 7 * ${b.col} + ${b.before ? 0 : m.tight ? 2 : 4}px)`, right: `calc((100% - var(--gut)) / 7 * ${7 - b.col - b.span} + ${b.after ? 0 : m.tight ? 1 : 4}px)` } : {}) }}
        onPointerDown={(e) => { if (drag) act.current!.grab(e, x); }}
        onClick={(e) => {
          e.stopPropagation();
          if (clickSuppressed()) return;
          act.current!.setDay(x.date);
          if (x.event) act.current!.view(x.event);
          else act.current!.openNote(x.note!.id);
        }}>
        {m.wide && I && <I size={12} />}{x.title}
      </button>
    );
  };
  return (
    <div className="cal-wk" style={{ top, height }}>
      <span className="cal-no">{weekNumber(days[0])}</span>
      {days.map((d, i) => {
        const list = plan.days[i];
        const bars = plan.bars.filter((b) => b.col <= i && b.col + b.span > i);
        const n = Number(d.slice(8));
        const red = i === 6 || [...bars, ...list].some((b) => b.x.event && isHoliday(b.x.event));
        const cls = ['cal-day', pull[i] === '1' && 'pull', i === 5 && 'sat', red && 'red', d === today && 'today', d === day && 'on', d === over && 'over', d.slice(0, 7) !== month && 'other', busy[i] === 'x' && 'busy', busy[i] === '-' && 'gone'];
        return (
          <div key={d} data-day={d} data-drop={`day:${d}`} className={cls.filter(Boolean).join(' ')}
            title={act.current!.phone || busy ? undefined : '누르면 그날의 일정을 봅니다. 끌면 여러 날의 일정을 한꺼번에 봅니다. 길게 누르면 그날 08시에 알림이 울리는 메모를 씁니다'}
            onClick={(e) => { if (busy) { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') act.current!.mark([d], !act.current!.busy?.days.includes(d)); } else if (!clickSuppressed()) act.current!.pick(d); }}>
            <button type="button" className="cal-num" data-drag-ok tabIndex={-1} aria-label={`${dayTitle(d)}, ${bars.length + list.length}건${busy[i] === 'x' ? ', 미팅 불가' : ''}`} aria-pressed={busy ? busy[i] === 'x' : d === day}><span>{n === 1 ? `${Number(d.slice(5, 7))}/1` : n}</span></button>
            {list.map((b) => chip(b, false))}
          </div>
        );
      })}
      {plan.bars.map((b) => chip(b, true))}
    </div>
  );
}, (a, b) => a.week === b.week && a.top === b.top && a.height === b.height && a.plan === b.plan && a.m === b.m && a.month === b.month && a.today === b.today && a.day === b.day && a.over === b.over && a.pull === b.pull && a.busy === b.busy);
