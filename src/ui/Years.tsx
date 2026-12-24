import { memo, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { CalItem } from '../core/calendar';
import { addDays, WEEKDAYS, weekStart } from '../core/dates';
import { isHoliday } from '../core/phonecal';
import type { Calendar } from './Months';

const FIRST = 1900;
const LAST = 2199;
const pad = (n: number) => String(n).padStart(2, '0');

/** 위아래로 이어지는 연간 보기. 달을 누르면 월간 보기로 간다. */
export function Years({ ref, start, today, byDay, onYear, pick }: {
  ref: Ref<Calendar>;
  start: string;
  today: string;
  byDay: Map<string, CalItem[]>;
  onYear: (y: string) => void;
  pick: (month: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [at, setAt] = useState(Number(start.slice(0, 4)));
  /** 맨 위에 보이는 해와 그 안에서 지나간 비율 */
  const spot = useRef(Number(start.slice(0, 4)) - FIRST);
  useLayoutEffect(() => {
    const el = box.current!;
    const read = () => el.clientHeight > 0 && el.clientWidth > 0 && setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cols = !size ? 3 : size.w < 560 ? 3 : size.w < 1000 ? 4 : 6;
  // 넓은 화면에서는 한 해가 한 화면에 들어오게 한다
  const cell = size ? Math.max(13, Math.min(((size.w - 24) / cols - 14) / 7, 26, (size.h - 56 - (12 / cols) * 34) / (12 / cols) / 7)) : 16;
  const monthH = 26 + cell * 7 + 12;
  const H = 46 + monthH * (12 / cols) + 10;
  useLayoutEffect(() => { if (size) box.current!.scrollTop = spot.current * H; }, [size, H]);
  const scroll = () => {
    if (!size || box.current!.clientHeight !== size.h) return;
    const y = box.current!.scrollTop;
    spot.current = y / H;
    const now = FIRST + Math.floor((y + size.h * 0.35) / H);
    if (now === at) return;
    setAt(now);
    onYear(String(now));
  };
  useImperativeHandle(ref, () => ({ goTo: (d) => box.current?.scrollTo({ top: (Number(d.slice(0, 4)) - FIRST) * H, behavior: 'smooth' }) }));
  const show = size ? Math.ceil(size.h / H) + 1 : 1;
  const years = [];
  for (let y = Math.max(FIRST, at - show); y <= Math.min(LAST, at + show); y++) years.push(y);
  return (
    <div className="cal-years" ref={box} onScroll={scroll} tabIndex={0} aria-label="연간 달력">
      <div className="cal-long" style={{ height: (LAST - FIRST + 1) * H }}>
        {years.map((y) => (
          <section key={y} className="cal-year" style={{ top: (y - FIRST) * H, height: H, '--cols': cols, '--cell': `${cell}px` } as React.CSSProperties}>
            <h2 className={String(y) === today.slice(0, 4) ? 'now' : ''}>{y}년</h2>
            <div>{Array.from({ length: 12 }, (_, i) => <Month key={i} month={`${y}-${pad(i + 1)}`} today={today.startsWith(`${y}-${pad(i + 1)}`) ? today : ''} byDay={byDay} pick={pick} />)}</div>
          </section>
        ))}
      </div>
    </div>
  );
}

const Month = memo(function Month({ month, today, byDay, pick }: { month: string; today: string; byDay: Map<string, CalItem[]>; pick: (month: string) => void }) {
  const from = weekStart(`${month}-01`);
  const m = Number(month.slice(5));
  return (
    <button type="button" className={`cal-mini${today ? ' now' : ''}`} onClick={() => pick(month)} aria-label={`${month.slice(0, 4)}년 ${m}월`}>
      <b>{m}월</b>
      <span className="cal-mini-grid" aria-hidden="true">
        {WEEKDAYS.map((w) => <i key={w}>{w}</i>)}
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(from, i);
          if (d.slice(0, 7) !== month) return <span key={d} />;
          const list = byDay.get(d);
          const red = i % 7 === 6 || list?.some((x) => x.event && isHoliday(x.event));
          return <span key={d} className={[red ? 'red' : i % 7 === 5 ? 'sat' : '', d === today && 'today', list && 'has'].filter(Boolean).join(' ')}>{Number(d.slice(8))}</span>;
        })}
      </span>
    </button>
  );
});
