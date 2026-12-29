import { ArrowLeft, Bell, BellPlus, BookHeart, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Link2, Search } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { calendarItems, type CalItem } from '../core/calendar';
import { addDays, dayOf, WEEKDAYS } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import type { Note } from '../core/model';
import { canEdit } from '../core/phonecal';
import { formatWhen, moveRest, repeatLabel } from '../core/reminders';
import { moveBell, useNotes } from '../core/store';
import { tiedNotes } from '../core/ties';
import { useFeedEvents } from '../web/feeds';
import { clickSuppressed } from './dnd';
import { typing } from './keys';
import { Backdrop, useKeep } from './Modal';
import { dayTitle, tone } from './Months';

const KIND = { reminder: '알림', event: '', diary: '일기' };
const ICON = { reminder: Bell, event: CalendarDays, diary: BookHeart };
const short = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;

/** 되풀이되는 일정에서 어디까지 바꿀지 */
export function ScopeMenu({ title, go, close, one = true }: { title: string; go: (s: 'one' | 'rest' | 'all') => void; close: () => void; /** 이번만 바꿀 수 있는지 */ one?: boolean }) {
  return (
    <div className="menu move-menu">
      <p className="menu-title">{title}</p>
      {one && <button type="button" className="menu-item" data-focus onClick={() => go('one')}>이번만</button>}
      <button type="button" className="menu-item" onClick={() => go('rest')}>이후 모두</button>
      <button type="button" className="menu-item" onClick={() => go('all')}>전체</button>
      <button type="button" className="menu-item" onClick={close}>그만두기</button>
    </div>
  );
}

/** 반복 알림을 다른 날에 놓았을 때 */
export function MoveMenu({ x, to, close }: { x: CalItem; to: number; close: () => void }) {
  const go = (rest: boolean) => { close(); void moveBell(x.note!.id, x.bell!, to, rest); };
  return (
    <div className="menu move-menu">
      <p className="menu-title">{formatWhen(to)}으로 옮길 알림</p>
      <button type="button" className="menu-item" data-focus onClick={() => go(false)}><span className="grow">이번만</span><span className="dim">{short(x.date)} 것 하나</span></button>
      <button type="button" className="menu-item" onClick={() => go(true)}><span className="grow">이후 모두</span><span className="dim">{repeatLabel(moveRest(x.note!.reminder!, x.bell!.at, to, Date.now()))}</span></button>
      <button type="button" className="menu-item" onClick={close}>그만두기</button>
    </div>
  );
}

/* ---------- 고른 날 ---------- */
export function DayPanel({ day, items, openNote, grab, view, add, remind }: {
  day: string;
  items: CalItem[];
  openNote: (id: string) => void;
  grab: (e: React.PointerEvent, x: CalItem) => void;
  view: (e: FeedEvent) => void;
  /** 새 일정을 넣을 수 있는 캘린더가 있을 때만 */
  add?: (date: string) => void;
  /** 1차 로그인한 화면에는 리마인더가 보이지 않으므로 없다 */
  remind?: (date: string) => void;
}) {
  return (
    <>
      <div className="head">
        <h2>{dayTitle(day)}</h2>
        <span className="grow" />
        {add && <button type="button" className="btn ghost" onClick={() => add(day)}><CalendarPlus size={17} /> 일정</button>}
        {remind && <button type="button" className="btn ghost" onClick={() => remind(day)} aria-label="이날 알림" title="그날 08시에 알림이 울리는 메모를 씁니다"><BellPlus size={17} /> {add ? '알림' : '이날 알림'}</button>}
      </div>
      <div className="cal-list">
        {items.length ? items.map((x) => <Row key={x.key} x={x} openNote={openNote} grab={grab} view={view} />) : <p className="side-empty">예정된 일이 없습니다</p>}
      </div>
    </>
  );
}

const canDrag = (x: CalItem) => !!x.bell || (!!x.event && canEdit(x.event.feed));

function Row({ x, openNote, grab, view }: { x: CalItem; openNote: (id: string) => void; grab: (e: React.PointerEvent, x: CalItem) => void; view: (e: FeedEvent) => void }) {
  const I = ICON[x.kind];
  const t = tone(x);
  const text = (
    <>
      <span className="cal-title">{x.title}</span>
      <span className="dim">{[x.time && x.event?.until && x.event.date === x.event.last ? `${x.time} – ${x.event.until}` : x.time, KIND[x.kind], x.from].filter(Boolean).join(' · ')}</span>
    </>
  );
  if (x.event)
    return (
      <div className={`cal-row ${t.cls}`} style={t.style} data-item={x.key} data-drop={`event:${x.key}`}>
        <i className="cal-stripe" />
        <button type="button" className="cal-open" aria-haspopup="dialog" data-drag-ok onPointerDown={(e) => grab(e, x)} onClick={() => !clickSuppressed() && view(x.event!)}>{text}</button>
      </div>
    );
  const id = x.note!.id;
  return (
    <div className={`cal-row ${x.kind}`} data-item={x.key}>
      <I size={17} className="cal-icon" />
      <button type="button" className="cal-open" data-drag-ok={canDrag(x) || undefined} onPointerDown={(e) => grab(e, x)} onClick={() => !clickSuppressed() && openNote(id)}>{text}</button>
    </div>
  );
}

/** 하루 팝업의 왼쪽에 적는 때 */
function hours(x: CalItem): string {
  if (x.event && x.nth !== undefined && x.nth > 0) return x.date === x.event.last && x.event.until ? `~ ${x.event.until}` : `${x.nth + 1}일째`;
  if (!x.time) return x.kind === 'diary' ? '일기' : '하루 종일';
  return x.event?.until && x.event.date === x.event.last && x.event.until !== x.time ? `${x.time} – ${x.event.until}` : x.time;
}

/**
 * 날짜를 누르면 뜨는 그날의 목록. 카드형에서 메모를 열 때와 같은 크기의 창이다.
 * J와 왼쪽 화살표는 전날, L과 오른쪽 화살표는 다음 날, 위아래 화살표는 고르기, Enter는 열기, C는 새 일정, E는 고른 일정 고치기
 */
export function DayPop({ day, today, items, page, keys, go, openNote, view, edit, add, remind, menu, close }: {
  day: string;
  today: string;
  items: CalItem[];
  /** 휴대폰에서 화면을 다 쓰는지 */
  page: boolean;
  /** 위에 다른 창이 없어 단축키를 받는지 */
  keys: boolean;
  go: (day: string) => void;
  openNote: (id: string) => void;
  view: (e: FeedEvent) => void;
  edit: (e: FeedEvent) => void;
  add?: (date: string) => void;
  remind?: (date: string) => void;
  /** 일정을 우클릭했을 때 */
  menu: (e: React.MouseEvent) => void;
  close: () => void;
}) {
  const notes = useNotes();
  const [at, setAt] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const sel = items.findIndex((x) => x.key === at);
  useKeep(box);
  const open = (x: CalItem) => { setAt(x.key); if (x.event) view(x.event); else openNote(x.note!.id); };
  /** 고치기. 리마인더와 일기는 그 메모를 연다. */
  const change = (x: CalItem) => { setAt(x.key); if (!x.event) openNote(x.note!.id); else if (canEdit(x.event.feed)) edit(x.event); else view(x.event); };
  useEffect(() => {
    if (!keys) return;
    const f = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || typing() || document.querySelector('.popover')) return;
      // 한글 자판이면 글자가 달라지므로 글쇠의 자리로 본다
      const step = { KeyJ: -1, ArrowLeft: -1, KeyL: 1, ArrowRight: 1 }[e.code];
      const move = { ArrowUp: -1, ArrowDown: 1 }[e.code];
      // 이어서 빠르게 눌러도 앞의 것을 그린 뒤에 다음 것을 받는다
      if (step) flushSync(() => go(addDays(day, step)));
      else if (move && items.length) {
        const next = sel < 0 ? (move > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, sel + move));
        flushSync(() => setAt(items[next].key));
        list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
      } else if (e.code === 'KeyC' && add) add(day);
      // 하나뿐이면 고르지 않아도 그것을 고친다
      else if (e.code === 'KeyE' && (items[sel] ?? (items.length === 1 && items[0]))) change(items[sel] ?? items[0]);
      else if (e.key === 'Enter' && items[sel] && !(document.activeElement as HTMLElement | null)?.closest('button')) open(items[sel]);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });
  /** 휴대폰에서는 옆으로 밀어 날을 옮긴다 */
  const from = useRef<{ x: number; y: number } | null>(null);
  return (
    <Backdrop close={close} late>
      <section ref={box} tabIndex={-1} className={`event-page day-pop${page ? ' full' : ''}`} role="dialog" aria-label={`${dayTitle(day)} 일정`}
        onTouchStart={(e) => { from.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }}
        onTouchEnd={(e) => {
          const [a, b] = [from.current, e.changedTouches[0]];
          from.current = null;
          if (a && Math.abs(b.clientX - a.x) > 70 && Math.abs(b.clientY - a.y) < 45) go(addDays(day, b.clientX < a.x ? 1 : -1));
        }}>
        <div className="event-top day-top">
          <button type="button" className="icon" onClick={close} aria-label="닫기" title="닫기"><ArrowLeft size={22} /></button>
          <button type="button" className="icon" onClick={() => go(addDays(day, -1))} aria-label="전날" title={page ? '전날' : '전날 (J, ←)'}><ChevronLeft size={22} /></button>
          <h2 className={day === today ? 'now' : ''}>{dayTitle(day)}{day.slice(0, 4) !== today.slice(0, 4) && <small className="dim"> {day.slice(0, 4)}</small>}</h2>
          <button type="button" className="icon" onClick={() => go(addDays(day, 1))} aria-label="다음 날" title={page ? '다음 날' : '다음 날 (L, →)'}><ChevronRight size={22} /></button>
          <span className="grow" />
          {remind && <button type="button" className="icon" onClick={() => remind(day)} aria-label="이날 알림" title="그날 08시에 알림이 울리는 메모를 씁니다"><BellPlus size={20} /></button>}
          {add && <button type="button" className="icon" onClick={() => add(day)} aria-label="새 일정" title={page ? '새 일정' : '새 일정 (C)'}><CalendarPlus size={20} /></button>}
        </div>
        <div className="day-list" ref={list} onContextMenu={menu}>
          {items.map((x) => {
            const t = tone(x);
            const tied = x.event ? tiedNotes(notes, x.event).length : 0;
            return (
              <button type="button" key={x.key} data-item={x.key} className={`day-row ${x.kind} ${t.cls}${x.key === at ? ' on' : ''}`} style={t.style} aria-current={x.key === at || undefined} onFocus={() => setAt(x.key)} onClick={() => open(x)}>
                <span className="day-time">{hours(x)}</span>
                <i className="cal-stripe" />
                <span className="grow"><b>{x.title}</b>{(x.from || x.event?.where || x.kind === 'reminder') && <span className="dim">{[x.kind === 'reminder' && '리마인더', x.event?.where, x.from].filter(Boolean).join(' · ')}</span>}</span>
                {tied > 0 && <span className="dim day-tied" title={`이어진 메모 ${tied}개`}><Link2 size={15} />{tied}</span>}
              </button>
            );
          })}
          {!items.length && <p className="empty">일정이 없습니다</p>}
        </div>
        {!page && <p className="dim day-keys"><kbd>J</kbd> 전날 <kbd>L</kbd> 다음 날 <kbd>↑</kbd><kbd>↓</kbd> 고르기 {add && <><kbd>C</kbd> 새 일정 <kbd>E</kbd> 고치기 <kbd>Delete</kbd> 지우기</>}</p>}
      </section>
    </Backdrop>
  );
}

/* ---------- 찾기 ---------- */
/** 지난 10년부터 앞으로 2년까지의 일정과 알림, 일기에서 찾는다 */
export function Results({ q, notes, shown, today, go, findNotes }: { q: string; notes: Note[]; shown: (x: CalItem) => boolean; today: string; go: (day: string) => void; findNotes: (q: string) => void }) {
  const [from, to] = useMemo(() => [addDays(today, -3650), addDays(today, 730)], [today]);
  const events = useFeedEvents(from, to);
  const all = useMemo(() => calendarItems(notes, from, to, events).filter((x) => shown(x) && !x.nth), [notes, events, from, to, shown]);
  const key = useDeferredValue(q.trim().toLowerCase().normalize('NFC'));
  const hits = useMemo(() => {
    if (!key) return { next: [], past: [] };
    const list = all.filter((x) => [x.title, x.from, x.event?.where, x.event?.note].some((t) => t?.toLowerCase().normalize('NFC').includes(key)));
    // 되풀이되는 것은 다음 것과 마지막으로 지난 것만 보여 준다
    const once = (l: CalItem[]) => {
      const seen = new Set<string>();
      return l.filter((x) => {
        const id = x.event ? `${x.event.feed.id}:${x.event.uid}` : x.bell ? `${x.note!.id}:bell` : x.key;
        return !seen.has(id) && seen.add(id);
      });
    };
    return { next: once(list.filter((x) => (x.event?.last ?? x.date) >= today)), past: once(list.filter((x) => (x.event?.last ?? x.date) < today).reverse()) };
  }, [all, key, today]);
  const row = (x: CalItem) => {
    const t = tone(x);
    return (
      <button type="button" key={x.key} className={`cal-hit ${t.cls}`} style={t.style} onClick={() => go(x.date)}>
        <span className="cal-hit-day"><b>{Number(x.date.slice(8))}</b>{x.date.slice(0, 4) === today.slice(0, 4) ? '' : `${x.date.slice(0, 4)}.`}{Number(x.date.slice(5, 7))}월 {WEEKDAYS[(dayOf(x.date).getDay() + 6) % 7]}</span>
        <i className="cal-stripe" />
        <span className="grow"><span className="cal-title">{x.title}</span><span className="dim">{[x.time, KIND[x.kind], x.from, x.event?.where].filter(Boolean).join(' · ')}</span></span>
      </button>
    );
  };
  return (
    <div className="cal-results">
      {!key ? <p className="side-empty">일정과 알림의 제목과 장소, 메모에서 찾습니다</p> : (
        <>
          <button type="button" className="ask-row" onClick={() => findNotes(q.trim())}><Search size={18} /><span className="grow">메모에서 ‘{q.trim()}’ 찾기</span></button>
          {!hits.next.length && !hits.past.length && <p className="side-empty">찾은 일정이 없습니다</p>}
          {hits.next.length > 0 && <><h3>앞으로 {hits.next.length}</h3>{hits.next.slice(0, 100).map(row)}</>}
          {hits.past.length > 0 && <><h3>지난 일 {hits.past.length}</h3>{hits.past.slice(0, 200).map(row)}</>}
        </>
      )}
    </div>
  );
}
