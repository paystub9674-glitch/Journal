import { Bell, BookHeart, CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, FileText, MapPin, MoreVertical, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { calendarItems, type CalItem } from '../core/calendar';
import { addDays, afterDate, dayKey, dayOf, WEEKDAYS, weekStart } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import { answer, addTodo, editTodo, markDate, setSettings, useStore, type CalView } from '../core/store';
import { openSuggestions, readSuggestions } from '../core/suggest';
import { live, refreshFeeds, useFeedEvents } from '../web/feeds';
import { useGrabber } from '../web/grab';
import { MonthGrid } from './DateField';
import { check } from './NoteView';
import { PopButton } from './Popover';

const KIND = { reminder: '알림', todo: '할 일', text: '본문 날짜', suggest: 'Claude 제안', event: '', diary: '일기' };
const ICON = { reminder: Bell, todo: Check, text: FileText, suggest: Sparkles, event: CalendarDays, diary: BookHeart };
const VIEWS: [CalView, string][] = [['month', '월'], [1, '1주'], [2, '2주'], [3, '3주'], [4, '4주']];

const dayTitle = (key: string) => dayOf(key).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
const short = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;
const firstOf = (key: string, n = 0) => dayKey(new Date(dayOf(key).getFullYear(), dayOf(key).getMonth() + n, 1));

/** 화면에 보일 날들. 한 주는 월요일부터이고, 월 보기는 그달이 걸친 주를 모두 보여 준다. */
export function calendarDays(view: CalView, base: string): string[] {
  const first = view === 'month' ? firstOf(base) : base;
  const start = weekStart(first);
  let weeks = view as number;
  if (view === 'month') for (weeks = 4; addDays(start, weeks * 7) < firstOf(base, 1); weeks++);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}

function toggle(x: CalItem) {
  if (x.todo) void editTodo(x.note!.id, x.todo.id, { done: !x.todo.done });
  else if (x.hit?.task && x.note!.content) check(x.note!, x.hit.task.path);
  else if (x.hit) void markDate(x.note!.id, x.hit.key, x.done ? null : 'done');
}
export const takeTodo = (x: { note?: { id: string }; suggestion?: { id: string; date?: string; time?: string; text: string } }) => {
  const s = x.suggestion!;
  void addTodo(x.note!.id, { date: s.date!, time: s.time, text: s.text });
  void answer(s.id);
};

export function CalendarView({ phone, openNote, create }: { phone: boolean; openNote: (id: string) => void; create: (date: string) => void }) {
  const notes = useStore((s) => s.notes);
  const meta = useStore((s) => s.meta);
  const files = useStore((s) => s.wiki.files);
  const view = useStore((s) => s.settings.calView);
  const beside = useStore((s) => s.settings.calSide) || phone;
  const grabber = useGrabber();
  const today = dayKey(new Date());
  /** 고른 날. 화면에 보이는 기간도 이 날을 따라간다. */
  const [day, setDay] = useState(today);
  const [base, setBase] = useState(today);
  const month = base.slice(0, 7);
  const days = useMemo(() => calendarDays(view, base), [view, base]);
  const [from, to] = [days[0], days[days.length - 1]];

  useEffect(() => void refreshFeeds(), [grabber]);
  const events = useFeedEvents(from < today ? from : today, to);
  const suggested = useMemo(() => openSuggestions(readSuggestions(files, notes).items, notes, meta).filter((s) => s.kind === 'todo'), [files, notes, meta]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    for (const x of calendarItems(notes, suggested, from, to, events)) m.set(x.date, [...(m.get(x.date) ?? []), x]);
    return m;
  }, [notes, suggested, events, from, to]);
  const late = useMemo(
    () => calendarItems(notes, [], addDays(today, -365), addDays(today, -1)).filter((x) => x.done === false && (x.kind === 'todo' || (x.hit?.task && x.date >= addDays(today, -60)))),
    [notes, today]
  );
  const here = byDay.get(day) ?? [];

  const goTo = (key: string) => {
    setBase(key);
    setDay(key);
  };
  const move = (n: number) => {
    if (view !== 'month') return goTo(addDays(base, n * 7 * view));
    const m = firstOf(base, n);
    goTo(m.slice(0, 7) === today.slice(0, 7) ? today : m);
  };
  const title = view === 'month'
    ? `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`
    : `${from.slice(0, 4) === today.slice(0, 4) && to.slice(0, 4) === today.slice(0, 4) ? '' : `${from.slice(0, 4)}년 `}${short(from)} – ${from.slice(0, 7) === to.slice(0, 7) ? `${Number(to.slice(8))}일` : short(to)}`;
  const step = view === 'month' ? '달' : view === 1 ? '주' : `${view}주`;
  const row = (x: CalItem, dated = false) => <Row key={x.key} x={x} dated={dated} openNote={openNote} />;
  return (
    <main className={`main cal${beside ? '' : ' alone'}`}>
      <div className="cal-main">
        <div className="head cal-head">
          <PopButton label="날짜로 가기" className="cal-title-btn" icon={<h1>{title}</h1>}>
            {(close) => <MonthGrid value={day} onPick={(k) => { close(); goTo(k); }} />}
          </PopButton>
          <button type="button" className="icon" onClick={() => move(-1)} aria-label={`이전 ${step}`} title={`이전 ${step}`} data-t="&lt;"><ChevronLeft size={20} /></button>
          <button type="button" className="icon" onClick={() => move(1)} aria-label={`다음 ${step}`} title={`다음 ${step}`} data-t="&gt;"><ChevronRight size={20} /></button>
          <button type="button" className="btn ghost" onClick={() => goTo(today)}>오늘</button>
          {live(meta.feeds).length > 0 && (grabber === 'app' || grabber === 'extension') && <button type="button" className="icon" onClick={() => void refreshFeeds(true)} aria-label="구독한 달력 새로 받기" title="구독한 달력 새로 받기" data-t="/새로 받기"><RefreshCw size={18} /></button>}
          <span className="grow" />
          <div className="seg cal-views" role="group" aria-label="보기 기간">
            {VIEWS.map(([v, l]) => (
              <button type="button" key={l} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => { setBase(day); void setSettings({ calView: v }); }}>{l}</button>
            ))}
          </div>
        </div>
        <div className="cal-scroll">
          <div className="cal-week" aria-hidden="true">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
          <div className={`cal-grid${view === 1 ? ' tall' : ''}`}>
            {days.map((d) => {
              const list = byDay.get(d) ?? [];
              const n = Number(d.slice(8));
              return (
                <div key={d} data-day={d} className={`cal-day${d === today ? ' today' : ''}${d === day ? ' on' : ''}${view !== 'month' || d.slice(0, 7) === month ? '' : ' other'}`} onClick={() => setDay(d)}>
                  <button type="button" className="cal-num" aria-label={`${dayTitle(d)}, ${list.length}건`} aria-pressed={d === day}>{n === 1 && view !== 'month' ? `${Number(d.slice(5, 7))}/1` : n}</button>
                  <div className="cal-items">
                    {list.map((x) => {
                      const body = <>{x.time && <time>{x.time}</time>}{x.kind === 'text' ? afterDate(x.title) : x.title}</>;
                      return x.event ? (
                        <PopButton key={x.key} label={`${x.time ?? ''} ${x.title}`.trim()} className={`cal-item event feed-${x.event.feed.color}`} icon={body}>{() => <EventCard e={x.event!} />}</PopButton>
                      ) : (
                        <button type="button" key={x.key} className={`cal-item ${x.kind}${x.done ? ' done' : ''}`} onClick={(e) => { e.stopPropagation(); setDay(d); if (x.kind !== 'suggest') openNote(x.note!.id); }} title={x.title}>{body}</button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {beside && <section className="cal-side" aria-label="고른 날">
        <div className="head">
          <h2>{dayTitle(day)}</h2>
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={() => create(day)}><CalendarPlus size={17} /> 이날 할 일</button>
        </div>
        <div className="cal-list">
          {here.length ? here.map((x) => row(x)) : <p className="side-empty">예정된 일이 없습니다</p>}
          {late.length > 0 && <><h3 className="warn">지난 할 일 {late.length}</h3>{late.slice(-30).reverse().map((x) => row(x, true))}</>}
        </div>
      </section>}
    </main>
  );
}

const spanOf = (e: FeedEvent) => {
  const [a, b] = [dayTitle(e.date), dayTitle(e.last)];
  if (!e.time) return a === b ? `${a} 하루 종일` : `${a} – ${b}`;
  return a === b ? `${a} ${e.time}${e.until && e.until !== e.time ? ` – ${e.until}` : ''}` : `${a} ${e.time} – ${b} ${e.until}`;
};

/** 구독한 달력의 일정. 고칠 수는 없다. */
function EventCard({ e }: { e: FeedEvent }) {
  return (
    <div className="event-card">
      <b>{e.title}</b>
      <p>{spanOf(e)}</p>
      {e.where && <p className="event-where"><MapPin size={15} /> {e.where}</p>}
      {e.note && <p className="event-note">{e.note}</p>}
      <p className="dim"><i className={`feed-dot feed-${e.feed.color}`} /> {e.feed.name || '구독한 달력'} · 구글 캘린더에서 고칠 수 있습니다</p>
    </div>
  );
}

function Row({ x, dated, openNote }: { x: CalItem; dated: boolean; openNote: (id: string) => void }) {
  const I = ICON[x.kind];
  const text = (
    <>
      <span className="cal-title">{x.title}</span>
      <span className="dim">{[dated && short(x.date), x.time && x.event?.until && x.event.date === x.event.last ? `${x.time} – ${x.event.until}` : x.time, KIND[x.kind], x.from].filter(Boolean).join(' · ')}</span>
    </>
  );
  if (x.event)
    return (
      <div className={`cal-row event feed-${x.event.feed.color}`}>
        <I size={17} className="cal-icon" />
        <PopButton label={x.title} className="cal-open" icon={text}>{() => <EventCard e={x.event!} />}</PopButton>
      </div>
    );
  const id = x.note!.id;
  return (
    <div className={`cal-row ${x.kind}${x.done ? ' done' : ''}`}>
      {x.done !== null ? <input type="checkbox" checked={x.done} onChange={() => toggle(x)} aria-label={x.done ? '완료 해제' : '완료'} /> : <I size={17} className="cal-icon" />}
      <button type="button" className="cal-open" onClick={() => openNote(id)}>{text}</button>
      {x.kind === 'suggest' && (
        <>
          <button type="button" className="btn ghost" onClick={() => takeTodo(x)}>올리기</button>
          <button type="button" className="btn ghost quiet" onClick={() => void answer(x.suggestion!.id)}>아니요</button>
        </>
      )}
      {(x.kind === 'text' || x.kind === 'todo') && (
        <PopButton label={`${x.title} 메뉴`} className="icon small" icon={<MoreVertical size={16} />}>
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
