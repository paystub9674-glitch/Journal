/* 달력에서 끌어 고른 여러 날의 일정을 한꺼번에 보고 찾는 창 */
import { ArrowLeft, BellPlus, CalendarPlus, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { CalItem } from '../core/calendar';
import { addDays, dayOf } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import { Backdrop, useKeep } from './Modal';
import { dayTitle, tone } from './Months';

const md = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;
const dow = (key: string) => dayOf(key).toLocaleDateString('ko-KR', { weekday: 'short' });
const flat = (s: string) => s.toLowerCase().normalize('NFC');

/** 며칠인지. 양 끝의 날을 모두 센다. */
export const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** 기간의 일정을 날짜마다 묶는다. 여러 날에 걸친 것은 기간 안의 첫날에 한 번만 넣는다. */
export function byRange(from: string, to: string, of: (day: string) => CalItem[], q = ''): { day: string; items: CalItem[] }[] {
  const seen = new Set<string>();
  const key = flat(q.trim());
  const out: { day: string; items: CalItem[] }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const items = of(d).filter((x) => {
      const id = x.event && x.event.date !== x.event.last ? x.event.key : x.key;
      if (seen.has(id)) return false;
      seen.add(id);
      return !key || [x.title, x.from, x.event?.where, x.event?.note].some((t) => !!t && flat(t).includes(key));
    });
    if (items.length) out.push({ day: d, items });
  }
  return out;
}

const when = (x: CalItem) => {
  const e = x.event;
  if (e && e.date !== e.last && (!e.time || e.end - e.start >= 86_400_000)) return `${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8))} – ${Number(e.last.slice(5, 7))}/${Number(e.last.slice(8))}`;
  if (!x.time) return x.kind === 'diary' ? '일기' : '하루 종일';
  return e?.until && e.date === e.last && e.until !== x.time ? `${x.time} – ${e.until}` : x.time;
};

export function RangePop({ range: [from, to], today, of, page, go, view, openNote, add, remind, menu, close }: {
  range: [string, string];
  today: string;
  of: (day: string) => CalItem[];
  /** 휴대폰에서 화면을 다 쓰는지 */
  page: boolean;
  go: (from: string, to: string) => void;
  view: (e: FeedEvent) => void;
  openNote: (id: string) => void;
  /** 이 기간으로 새 일정 쓰기 */
  add?: (from: string, to: string) => void;
  /** 첫날 08시에 울리는 메모 쓰기 */
  remind?: (day: string) => void;
  menu: (e: React.MouseEvent) => void;
  close: () => void;
}) {
  const [q, setQ] = useState('');
  const box = useRef<HTMLElement>(null);
  useKeep(box);
  const n = daysIn(from, to);
  const all = useMemo(() => byRange(from, to, of), [from, to, of]);
  const list = useMemo(() => (q.trim() ? byRange(from, to, of, q) : all), [from, to, of, q, all]);
  const count = (l: typeof all) => l.reduce((s, g) => s + g.items.length, 0);
  const year = from.slice(0, 4) !== today.slice(0, 4) ? `${from.slice(0, 4)}년 ` : '';
  const last = `${to.slice(0, 4) !== from.slice(0, 4) ? `${to.slice(0, 4)}년 ` : ''}${md(to)}`;
  const step = (d: number) => go(addDays(from, d * n), addDays(to, d * n));
  return (
    <Backdrop close={close} late>
      <section ref={box} tabIndex={-1} className={`event-page day-pop range-pop${page ? ' full' : ''}`} role="dialog" aria-label="고른 기간의 일정">
        <div className="event-top day-top">
          <button type="button" className="icon" onClick={close} aria-label="닫기" title="닫기"><ArrowLeft size={22} /></button>
          <button type="button" className="icon" onClick={() => step(-1)} aria-label={`앞의 ${n}일`} title={`앞의 ${n}일`}><ChevronLeft size={22} /></button>
          <h2>{year}{md(from)} – {last}</h2>
          <button type="button" className="icon" onClick={() => step(1)} aria-label={`다음 ${n}일`} title={`다음 ${n}일`}><ChevronRight size={22} /></button>
          <span className="grow" />
          {remind && <button type="button" className="icon" onClick={() => remind(from)} aria-label="첫날 알림" title="첫날 08시에 알림이 울리는 메모를 씁니다"><BellPlus size={20} /></button>}
        </div>
        <div className="range-find">
          <label className="search">
            <Search size={18} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이 기간에서 찾기" aria-label="이 기간에서 찾기" enterKeyHint="search" autoComplete="off"
              onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} />
            {q && <button type="button" className="icon small" onClick={() => setQ('')} aria-label="지우기"><X size={16} /></button>}
          </label>
          <span className="dim" role="status">{q.trim() ? `${count(list)}개 찾음` : `${n}일, 일정 ${count(all)}개`}</span>
        </div>
        <div className="day-list" onContextMenu={menu}>
          {list.map((g) => (
            <section key={g.day} aria-label={dayTitle(g.day)}>
              <h3 className={g.day === today ? 'now' : ''}><b>{Number(g.day.slice(8))}</b> {Number(g.day.slice(5, 7))}월 {dow(g.day)}{g.day === today && <span className="dim"> 오늘</span>}</h3>
              {g.items.map((x) => {
                const t = tone(x);
                return (
                  <button type="button" key={x.key} data-item={x.key} className={`day-row ${x.kind} ${t.cls}`} style={t.style} onClick={() => (x.event ? view(x.event) : openNote(x.note!.id))}>
                    <span className="day-time">{when(x)}</span>
                    <i className="cal-stripe" />
                    <span className="grow"><b>{x.title}</b>{(x.from || x.event?.where || x.kind === 'reminder') && <span className="dim">{[x.kind === 'reminder' && '리마인더', x.event?.where, x.from].filter(Boolean).join(' · ')}</span>}</span>
                  </button>
                );
              })}
            </section>
          ))}
          {!list.length && <p className="empty">{q.trim() ? '찾은 일정이 없습니다' : '이 기간에는 일정이 없습니다'}</p>}
        </div>
        {add && <div className="range-foot"><button type="button" className="btn" onClick={() => add(from, to)}><CalendarPlus size={18} /> 이 기간으로 일정 쓰기</button></div>}
      </section>
    </Backdrop>
  );
}
