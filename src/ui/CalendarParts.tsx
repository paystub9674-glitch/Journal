import { Bell, BookHeart, CalendarDays, CalendarPlus, Check, FileText, MoreVertical, Search, Sparkles, X } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { calendarItems, type CalItem } from '../core/calendar';
import { addDays, dayOf, WEEKDAYS } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import type { Note } from '../core/model';
import { canEdit } from '../core/phonecal';
import { formatWhen, moveRest, repeatLabel } from '../core/reminders';
import { answer, editTodo, markDate, moveBell } from '../core/store';
import { useFeedEvents } from '../web/feeds';
import { takeTodo } from './CalendarView';
import { MonthGrid } from './DateField';
import { clickSuppressed } from './dnd';
import { dayTitle, tone } from './Months';
import { check } from './NoteView';
import { PopButton } from './Popover';

const KIND = { reminder: '알림', todo: '할 일', text: '본문 날짜', suggest: 'Claude 제안', event: '', diary: '일기' };
const ICON = { reminder: Bell, todo: Check, text: FileText, suggest: Sparkles, event: CalendarDays, diary: BookHeart };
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
export function DayPanel({ day, items, late, openNote, grab, view, add, create, close }: {
  day: string;
  items: CalItem[];
  late: CalItem[];
  openNote: (id: string) => void;
  grab: (e: React.PointerEvent, x: CalItem) => void;
  view: (el: HTMLElement, e: FeedEvent) => void;
  /** 새 일정을 넣을 수 있는 캘린더가 있을 때만 */
  add?: (date: string) => void;
  create: (date: string) => void;
  close?: () => void;
}) {
  const row = (x: CalItem, dated = false) => <Row key={x.key} x={x} dated={dated} openNote={openNote} grab={grab} view={view} />;
  return (
    <>
      <div className="head">
        <h2>{dayTitle(day)}</h2>
        <span className="grow" />
        {add && <button type="button" className="btn ghost" onClick={() => add(day)}><CalendarPlus size={17} /> 일정</button>}
        <button type="button" className="btn ghost" onClick={() => create(day)} aria-label="이날 할 일"><Check size={17} /> {add ? '할 일' : '이날 할 일'}</button>
        {close && <button type="button" className="icon small" onClick={close} data-t="x" aria-label="닫기" title="닫기"><X size={18} /></button>}
      </div>
      <div className="cal-list">
        {items.length ? items.map((x) => row(x)) : <p className="side-empty">예정된 일이 없습니다</p>}
        {late.length > 0 && <><h3 className="warn">지난 할 일 {late.length}</h3>{late.slice(-30).reverse().map((x) => row(x, true))}</>}
      </div>
    </>
  );
}

function toggle(x: CalItem) {
  if (x.todo) void editTodo(x.note!.id, x.todo.id, { done: !x.todo.done });
  else if (x.hit?.task && x.note!.content) check(x.note!, x.hit.task.path);
  else if (x.hit) void markDate(x.note!.id, x.hit.key, x.done ? null : 'done');
}
const canDrag = (x: CalItem) => !!x.bell || !!x.todo || (!!x.event && canEdit(x.event.feed));

function Row({ x, dated, openNote, grab, view }: { x: CalItem; dated: boolean; openNote: (id: string) => void; grab: (e: React.PointerEvent, x: CalItem) => void; view: (el: HTMLElement, e: FeedEvent) => void }) {
  const I = ICON[x.kind];
  const t = tone(x);
  const text = (
    <>
      <span className="cal-title">{x.title}</span>
      <span className="dim">{[dated && short(x.date), x.time && x.event?.until && x.event.date === x.event.last ? `${x.time} – ${x.event.until}` : x.time, KIND[x.kind], x.from].filter(Boolean).join(' · ')}</span>
    </>
  );
  if (x.event)
    return (
      <div className={`cal-row ${t.cls}`} style={t.style}>
        <i className="cal-stripe" />
        <button type="button" className="cal-open" aria-haspopup="dialog" onClick={(e) => view(e.currentTarget, x.event!)}>{text}</button>
      </div>
    );
  const id = x.note!.id;
  return (
    <div className={`cal-row ${x.kind}${x.done ? ' done' : ''}`}>
      {x.done !== null ? <input type="checkbox" checked={x.done} onChange={() => toggle(x)} aria-label={x.done ? '완료 해제' : '완료'} /> : <I size={17} className="cal-icon" />}
      <button type="button" className="cal-open" data-drag-ok={canDrag(x) || undefined} onPointerDown={(e) => grab(e, x)} onContextMenu={(e) => { if (canDrag(x)) e.preventDefault(); }} onClick={() => !clickSuppressed() && openNote(id)}>{text}</button>
      {x.kind === 'suggest' && (
        <>
          <button type="button" className="btn ghost" onClick={() => takeTodo(x)}>올리기</button>
          <button type="button" className="btn ghost quiet" onClick={() => void answer(x.suggestion!.id)}>아니요</button>
        </>
      )}
      {(x.kind === 'text' || x.kind === 'todo') && (
        <PopButton label={`${x.title} 메뉴`} t="..." className="icon small" icon={<MoreVertical size={16} />}>
          {(close) => (
            <div className="menu">
              {x.todo && <><p className="menu-title">날짜 바꾸기</p><MonthGrid value={x.todo.date} onPick={(date) => { close(); void editTodo(id, x.todo!.id, { date }); }} /></>}
              <button type="button" className="menu-item" onClick={() => { close(); void (x.todo ? editTodo(id, x.todo.id, null) : markDate(id, x.hit!.key, 'hidden')); }}>{x.todo ? '할 일 지우기' : 'Calendar에서 숨기기'}</button>
            </div>
          )}
        </PopButton>
      )}
    </div>
  );
}

/* ---------- 찾기 ---------- */
/** 지난 10년부터 앞으로 2년까지의 일정과 할 일, 알림에서 찾는다 */
export function Results({ q, notes, shown, today, go, findNotes }: { q: string; notes: Note[]; shown: (x: CalItem) => boolean; today: string; go: (day: string) => void; findNotes: (q: string) => void }) {
  const [from, to] = useMemo(() => [addDays(today, -3650), addDays(today, 730)], [today]);
  const events = useFeedEvents(from, to);
  const all = useMemo(() => calendarItems(notes, [], from, to, events).filter((x) => shown(x) && !x.nth), [notes, events, from, to, shown]);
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
      {!key ? <p className="side-empty">일정, 알림, 할 일의 제목과 장소, 메모에서 찾습니다</p> : (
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
