import { Bell, CalendarPlus, Check, ChevronLeft, ChevronRight, FileText, MoreVertical, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { calendarItems, type CalItem } from '../core/calendar';
import { afterDate, dayKey, dayOf } from '../core/dates';
import { answer, addTodo, editTodo, markDate, setContent, useStore } from '../core/store';
import { openSuggestions, readSuggestions } from '../core/suggest';
import { toggleAt } from './NoteView';
import { PopButton } from './Popover';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const shift = (key: string, days: number) => {
  const d = dayOf(key);
  d.setDate(d.getDate() + days);
  return dayKey(d);
};
const KIND = { reminder: '알림', todo: '할 일', text: '본문 날짜', suggest: 'Claude 제안' };
const ICON = { reminder: Bell, todo: Check, text: FileText, suggest: Sparkles };

const dayTitle = (key: string) => dayOf(key).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });

function toggle(x: CalItem) {
  if (x.todo) void editTodo(x.note.id, x.todo.id, { done: !x.todo.done });
  else if (x.hit?.task && x.note.content) void setContent(x.note.id, toggleAt(x.note.content, x.hit.task.path));
  else if (x.hit) void markDate(x.note.id, x.hit.key, x.done ? null : 'done');
}
export const takeTodo = (x: { note: { id: string }; suggestion?: { id: string; date?: string; time?: string; text: string } }) => {
  const s = x.suggestion!;
  void addTodo(x.note.id, { date: s.date!, time: s.time, text: s.text });
  void answer(s.id);
};

export function CalendarView({ openNote, create }: { openNote: (id: string) => void; create: (date: string) => void }) {
  const notes = useStore((s) => s.notes);
  const meta = useStore((s) => s.meta);
  const files = useStore((s) => s.wiki.files);
  const today = dayKey(new Date());
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));

  const first = `${month}-01`;
  const start = shift(first, -dayOf(first).getDay());
  const last = dayKey(new Date(dayOf(first).getFullYear(), dayOf(first).getMonth() + 1, 0));
  const weeks = Math.ceil((dayOf(first).getDay() + dayOf(last).getDate()) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => shift(start, i));

  const suggested = useMemo(() => openSuggestions(readSuggestions(files, notes).items, notes, meta).filter((s) => s.kind === 'todo'), [files, notes, meta]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    for (const x of calendarItems(notes, suggested, days[0], days.at(-1)!)) m.set(x.date, [...(m.get(x.date) ?? []), x]);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, suggested, month]);
  const late = useMemo(
    () => calendarItems(notes, [], shift(today, -365), shift(today, -1)).filter((x) => x.done === false && (x.kind === 'todo' || (x.hit?.task && x.date >= shift(today, -60)))),
    [notes, today]
  );
  const here = days.includes(day) ? (byDay.get(day) ?? []) : calendarItems(notes, suggested, day, day);

  const move = (n: number) => {
    const d = dayOf(first);
    const m = dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1)).slice(0, 7);
    setMonth(m);
    setDay(m === today.slice(0, 7) ? today : `${m}-01`);
  };
  const row = (x: CalItem, dated = false) => <Row key={x.key} x={x} dated={dated} openNote={openNote} />;
  return (
    <main className="main cal">
      <div className="cal-main">
        <div className="head">
          <h1>{dayOf(first).getFullYear()}년 {dayOf(first).getMonth() + 1}월</h1>
          <button type="button" className="icon" onClick={() => move(-1)} aria-label="이전 달" title="이전 달"><ChevronLeft size={20} /></button>
          <button type="button" className="icon" onClick={() => move(1)} aria-label="다음 달" title="다음 달"><ChevronRight size={20} /></button>
          <button type="button" className="btn ghost" onClick={() => { setMonth(today.slice(0, 7)); setDay(today); }}>오늘</button>
        </div>
        <div className="cal-week" aria-hidden="true">{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
        <div className="cal-grid" style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            return (
              <div key={d} className={`cal-day${d === today ? ' today' : ''}${d === day ? ' on' : ''}${d.slice(0, 7) === month ? '' : ' other'}`} onClick={() => setDay(d)}>
                <button type="button" className="cal-num" aria-label={`${dayTitle(d)}, ${list.length}건`} aria-pressed={d === day}>{Number(d.slice(8))}</button>
                <div className="cal-items">
                  {list.slice(0, 4).map((x) => (
                    <button type="button" key={x.key} className={`cal-item ${x.kind}${x.done ? ' done' : ''}`} onClick={(e) => { e.stopPropagation(); setDay(d); if (x.kind !== 'suggest') openNote(x.note.id); }} title={x.title}>
                      {x.time && <time>{x.time}</time>}{x.kind === 'text' ? afterDate(x.title) : x.title}
                    </button>
                  ))}
                  {list.length > 4 && <span className="cal-more">+{list.length - 4}</span>}
                </div>
                <span className="cal-dots" aria-hidden="true">{list.slice(0, 4).map((x) => <i key={x.key} className={`${x.kind}${x.done ? ' done' : ''}`} />)}</span>
              </div>
            );
          })}
        </div>
      </div>
      <section className="cal-side" aria-label="고른 날">
        <div className="head">
          <h2>{dayTitle(day)}</h2>
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={() => create(day)}><CalendarPlus size={17} /> 이날 할 일</button>
        </div>
        <div className="cal-list">
          {here.length ? here.map((x) => row(x)) : <p className="side-empty">예정된 일이 없습니다</p>}
          {late.length > 0 && <><h3 className="warn">지난 할 일 {late.length}</h3>{late.slice(-30).reverse().map((x) => row(x, true))}</>}
        </div>
      </section>
    </main>
  );
}

function Row({ x, dated, openNote }: { x: CalItem; dated: boolean; openNote: (id: string) => void }) {
  const I = ICON[x.kind];
  return (
    <div className={`cal-row ${x.kind}${x.done ? ' done' : ''}`}>
      {x.done !== null ? <input type="checkbox" checked={x.done} onChange={() => toggle(x)} aria-label={x.done ? '완료 해제' : '완료'} /> : <I size={17} className="cal-icon" />}
      <button type="button" className="cal-open" onClick={() => openNote(x.note.id)}>
        <span className="cal-title">{x.title}</span>
        <span className="dim">{[dated && `${Number(x.date.slice(5, 7))}월 ${Number(x.date.slice(8))}일`, x.time, KIND[x.kind], x.from].filter(Boolean).join(' · ')}</span>
      </button>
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
              {x.todo && (
                <div className="field-row"><input type="date" value={x.todo.date} aria-label="날짜 바꾸기" onChange={(e) => { if (e.target.value) { close(); void editTodo(x.note.id, x.todo!.id, { date: e.target.value }); } }} /></div>
              )}
              <button type="button" className="menu-item" onClick={() => { close(); void (x.todo ? editTodo(x.note.id, x.todo.id, null) : markDate(x.note.id, x.hit!.key, 'hidden')); }}>{x.todo ? '할 일 지우기' : '캘린더에서 숨기기'}</button>
            </div>
          )}
        </PopButton>
      )}
    </div>
  );
}
