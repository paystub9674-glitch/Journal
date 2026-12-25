import { CalendarRange, PanelRightClose, PanelRightOpen, Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { calendarItems, daysBetween, type CalItem } from '../core/calendar';
import { addDays, dayKey, dayOf } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import { BELLS, canEdit, OWN, shownBy } from '../core/phonecal';
import { formatWhen } from '../core/reminders';
import { answer, addTodo, changeEvent, connectPhone, editTodo, moveBell, readPhone, setSettings, toast, useStore } from '../core/store';
import { openSuggestions, readSuggestions } from '../core/suggest';
import { isNative, Native } from '../core/native';
import { live, refreshFeeds, useFeedEvents } from '../web/feeds';
import { useGrabber } from '../web/grab';
import { MonthGrid } from './DateField';
import { useDevice } from './device';
import { pressStart, useDrag } from './dnd';
import { smooth } from './motion';
import { DayPanel, MoveMenu, Results, ScopeMenu } from './CalendarParts';
import { EventEditor, EventView, moved, type Draft } from './EventSheet';
import { Months, type Calendar } from './Months';
import { Popover, PopButton } from './Popover';
import { useTerm } from './Terminal';
import { Years } from './Years';

export const takeTodo = (x: { note?: { id: string }; suggestion?: { id: string; date?: string; time?: string; text: string } }) => {
  const s = x.suggestion!;
  void addTodo(x.note!.id, { date: s.date!, time: s.time, text: s.text });
  void answer(s.id);
};

/** 시각은 그대로 두고 날짜만 바꾼 때 */
const sameTime = (ms: number, date: string) => {
  const [d, t] = [dayOf(date), new Date(ms)];
  d.setHours(t.getHours(), t.getMinutes(), 0, 0);
  return d.getTime();
};
/** 끌어서 다른 날로 옮길 수 있는 것 */
const canDrag = (x: CalItem) => !!x.bell || !!x.todo || (!!x.event && canEdit(x.event.feed));

/** 뒤로 가기와 Esc가 먼저 닫을 것. 닫을 것이 없으면 false */
export const calendarBack: { current: (() => boolean) | null } = { current: null };
/** 캘린더에서 찾기를 펼친다 */
export const calendarFind: { current: (() => void) | null } = { current: null };

/**
 * @param bar 화면 맨 위 줄에서 캘린더가 쓸 자리. 없으면 달력 위에 직접 그린다.
 * @param remind 그날 08시에 알림이 울리는 새 노트를 쓴다
 */
export function CalendarView({ phone, bar, openNote, create, remind, findNotes, busy }: {
  phone: boolean;
  bar: HTMLElement | null;
  openNote: (id: string) => void;
  create: (date: string) => void;
  remind: (date: string) => void;
  findNotes: (q: string) => void;
  /** 노트가 위에 떠 있어 단축키를 받지 않는다 */
  busy: boolean;
}) {
  const notes = useDeferredValue(useStore((s) => s.notes));
  const meta = useStore((s) => s.meta);
  const files = useStore((s) => s.wiki.files);
  const view = useStore((s) => s.settings.calView) === 'year' ? 'year' : 'month';
  const calOff = useStore((s) => s.settings.calOff);
  const presetOff = useStore((s) => s.settings.presetOff);
  const last = useStore((s) => s.settings.calNew?.feed);
  const side = useStore((s) => s.settings.calSide) && !phone;
  const later = useStore((s) => s.settings.calLater);
  const term = useTerm();
  const { rail } = useDevice();
  const grabber = useGrabber();
  const today = useToday();
  /** 고른 날 */
  const [day, setDay] = useState(today);
  /** 휴대폰에서 고른 날의 일을 아래에서 올려 보여 주는지 */
  const [sheet, setSheet] = useState(false);
  const [month, setMonth] = useState(today.slice(0, 7));
  /** 일정을 셈해 둔 기간. 굴려서 끝에 가까워지면 넓힌다. */
  const [span, setSpan] = useState(() => ({ from: addDays(today, -400), to: addDays(today, 800) }));
  const cal = useRef<Calendar>(null);
  const [q, setQ] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** 내용을 보고 있는 일정과 그것을 누른 자리 */
  const [card, setCard] = useState<{ el: HTMLElement; e: FeedEvent } | null>(null);
  const [asking, setAsking] = useState<{ el: HTMLElement; menu: (close: () => void) => React.ReactNode } | null>(null);
  /** 휴대폰의 캘린더를 아직 연결하지 않았다 */
  const [offer, setOffer] = useState(false);

  useEffect(() => void refreshFeeds(), [grabber]);
  useEffect(() => {
    if (!isNative) return;
    void readPhone();
    void Native.calState().then(({ ok }) => setOffer(!ok));
  }, []);

  const events = useFeedEvents(span.from, span.to);
  const suggested = useMemo(() => openSuggestions(readSuggestions(files, notes).items, notes, meta).filter((s) => s.kind === 'todo'), [files, notes, meta]);
  const on = useMemo(() => shownBy(meta, { calOff, presetOff }), [meta, calOff, presetOff]);
  const shown = useMemo(() => (x: CalItem) => on(x.event ? x.event.feed.id : x.kind === 'reminder' ? BELLS : OWN), [on]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    for (const x of calendarItems(notes, suggested, span.from, span.to, events)) {
      if (!shown(x)) continue;
      const l = m.get(x.date);
      if (l) l.push(x);
      else m.set(x.date, [x]);
    }
    return m;
  }, [notes, suggested, events, span, shown]);
  const late = useMemo(
    () => (!on(OWN) ? [] : calendarItems(notes, [], addDays(today, -365), addDays(today, -1)).filter((x) => x.done === false && (x.kind === 'todo' || (x.hit?.task && x.date >= addDays(today, -60))))),
    [notes, today, on]
  );
  const writable = useMemo(() => live(meta.feeds).filter(canEdit), [meta.feeds]);

  /** 그날 칸의 자리. 물음을 띄울 때 쓴다. */
  const cellOf = (date: string) => document.querySelector<HTMLElement>(`.cal-day[data-day="${date}"]`);
  const dropEvent = (e: FeedEvent, days: number, date: string) => {
    const set = moved(e, days);
    const go = (scope: 'one' | 'rest' | 'all') =>
      void changeEvent({ feed: e.feed.id, op: 'set', scope, uid: e.uid, begin: e.begin, set }).then((ok) => {
        if (ok && e.begin === undefined) toast(`‘${e.title}’을 옮겼습니다`, { label: '되돌리기', run: () => void changeEvent({ feed: e.feed.id, op: 'set', uid: e.uid, set: moved(e, 0) }) });
      });
    const el = cellOf(date);
    if (e.begin === undefined || !el) go('all');
    else setAsking({ el, menu: (close) => <ScopeMenu title={`‘${e.title}’ 옮기기`} go={(s) => { close(); go(s); }} close={close} /> });
  };
  const dropOn = (x: CalItem, from: string, date: string) => {
    if (x.event) {
      const days = daysBetween(from, date);
      if (days) dropEvent(x.event, days, date);
      return;
    }
    if (date === x.date) return;
    if (x.todo) return void editTodo(x.note!.id, x.todo.id, { date });
    const to = sameTime(x.bell!.at, date);
    if (to <= Date.now()) return toast(`${formatWhen(to)}은 이미 지난 때라 옮기지 않았습니다`);
    const r = x.note!.reminder;
    const el = cellOf(date);
    if (x.bell!.kind === 'next' && r && r.repeat !== 'none' && el) setAsking({ el, menu: (close) => <MoveMenu x={x} to={to} close={close} /> });
    else void moveBell(x.note!.id, x.bell!, to);
  };
  /** 알림, 할 일, 휴대폰의 일정을 길게 누르거나(손가락) 끌어서(마우스) 다른 날로 옮긴다 */
  const grab = (e: React.PointerEvent, x: CalItem) => {
    if (!canDrag(x)) return;
    e.stopPropagation();
    // 여러 날에 걸친 막대는 잡은 날을 기준으로 옮긴다
    const from = document.elementsFromPoint(e.clientX, e.clientY).find((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.day)?.dataset.day ?? x.date;
    pressStart(e, {
      kind: 'bell', ids: () => [x.key], label: () => `${x.time ?? ''} ${x.title}`.trim(),
      accepts: (t) => t.startsWith('day:'),
      onDrop: (t) => dropOn(x, from, t.slice(4))
    });
  };

  const goTo = (key: string) => {
    setDay(key);
    if (view === 'year') void setSettings({ calView: 'month' });
    // 달력이 가려져 있었으면 그달부터 그린다
    if (view === 'year' || !cal.current) setMonth(key.slice(0, 7));
    else cal.current.goTo(key);
  };
  const pick = (key: string) => {
    setDay(key);
    if (phone) setSheet(true);
  };
  /** 새 일정을 넣을 캘린더. 지난번에 고른 것, 없으면 보이는 것부터 */
  const target = () => (writable.find((f) => f.id === last) ?? writable.find((f) => on(f.id)) ?? writable[0]).id;
  const write = (date: string) => writable.length > 0 && setDraft({ date, feed: target() });
  const edit = (e: FeedEvent) => { setCard(null); setDraft({ event: e, date: e.date, feed: e.feed.id }); };
  const copy = (e: FeedEvent) => { setCard(null); setDraft({ from: e, date: e.date, feed: canEdit(e.feed) ? e.feed.id : target() }); };
  const look = (el: HTMLElement, e: FeedEvent) => setCard({ el, e });
  const find = () => setQ((x) => x ?? '');
  calendarFind.current = find;
  calendarBack.current = () => {
    if (draft) setDraft(null);
    else if (card) setCard(null);
    else if (q !== null) setQ(null);
    else if (sheet) setSheet(false);
    else return false;
    return true;
  };
  useEffect(() => () => { calendarBack.current = calendarFind.current = null; }, []);

  const over = useDrag((d) => (d?.kind === 'bell' && d.over?.startsWith('day:') ? d.over.slice(4) : null));
  const heading = view === 'year' ? `${month.slice(0, 4)}년` : `${Number(month.slice(5))}월`;
  const year = view === 'month' && month.slice(0, 4) !== today.slice(0, 4) ? month.slice(0, 4) : '';
  const head = (
    <>
      <PopButton label="날짜로 가기" className="cal-title-btn" icon={<h1>{heading}{year && <small>{year}</small>}</h1>}>
        {(close) => <div className="month-pop"><MonthGrid value={`${month}-${month === day.slice(0, 7) ? day.slice(8) : '01'}`} onPick={(k) => { close(); goTo(k); }} /></div>}
      </PopButton>
      <span className="grow" />
      <button type="button" className={`icon${q !== null ? ' on' : ''}`} data-t="/찾기" onClick={() => setQ(q === null ? '' : null)} aria-pressed={q !== null} aria-label="일정 찾기" title={phone ? '일정 찾기' : '일정 찾기 (Ctrl+F)'}><Search size={22} /></button>
      <button type="button" className="icon today-btn" data-t="/오늘" onClick={() => { setQ(null); if (view === 'month') goTo(today); else { setDay(today); cal.current?.goTo(today); } }} aria-label="오늘" title="오늘"><b>{Number(today.slice(8))}</b></button>
      {!phone && (
        <button type="button" className="icon cal-side-btn" data-t={side ? '/접기' : '/펼치기'} onClick={() => void setSettings({ calSide: !side })} aria-pressed={side} aria-label={side ? '이날 할 일 접기' : '이날 할 일 펼치기'} title={side ? '이날 할 일 접기' : '이날 할 일 펼치기'}>
          {side ? <PanelRightClose size={20} /> : <PanelRightOpen size={20} />}
        </button>
      )}
    </>
  );
  const panel = <DayPanel day={day} items={byDay.get(day) ?? []} late={day === today || !phone ? late : []} openNote={openNote} grab={grab} view={look} add={writable.length ? write : undefined} create={create} close={phone ? () => setSheet(false) : undefined} />;

  return (
    <main className={`main cal${side ? '' : ' alone'}`}>
      <div className="cal-main">
        {bar ? createPortal(head, bar) : <div className="head cal-head">{head}</div>}
        {offer && !later && q === null && (
          <div className="cal-offer">
            <CalendarRange size={20} />
            <p>휴대폰에 있는 구글·삼성 캘린더의 일정을 여기에서 보고 고칠 수 있습니다</p>
            <button type="button" className="btn" onClick={() => void connectPhone().then((ok) => ok && setOffer(false))}>연결</button>
            <button type="button" className="btn ghost quiet" onClick={() => void setSettings({ calLater: true })}>나중에</button>
          </div>
        )}
        {q !== null && (
          <label className="search cal-search">
            <Search size={18} />
            <input value={q} autoFocus onChange={(e) => setQ(e.target.value)} placeholder="일정, 알림, 할 일 찾기" aria-label="일정 찾기" enterKeyHint="search" autoComplete="off" />
            <button type="button" className="icon small" data-t="x" onClick={() => setQ(null)} aria-label="찾기 닫기"><X size={16} /></button>
          </label>
        )}
        {q !== null ? (
          <Results q={q} notes={notes} shown={shown} today={today} go={(d) => { setQ(null); goTo(d); if (phone) setSheet(true); }} findNotes={findNotes} />
        ) : view === 'year' ? (
          <Years ref={cal} start={month} today={today} byDay={byDay} onYear={(y) => setMonth((m) => `${y}-${m.slice(5)}`)} pick={(m) => { setMonth(m); void setSettings({ calView: 'month' }); setDay(m === today.slice(0, 7) ? today : `${m}-01`); }} />
        ) : (
          <Months ref={cal} start={month === day.slice(0, 7) ? day : `${month}-01`} {...{ byDay, today, day, month, over, setMonth, span, setSpan, term, phone, grab, canDrag, openNote, pick, remind }} view={look} keys={!busy && !draft && !card} write={writable.length ? write : undefined} setDay={setDay} />
        )}
      </div>
      {side ? <section className="cal-side" aria-label="고른 날">{panel}</section> : phone && sheet && q === null && <section className="cal-side cal-sheet" aria-label="고른 날">{panel}</section>}
      {asking && <Popover anchor={asking.el} label="되풀이되는 것 옮기기" onClose={() => setAsking(null)}>{asking.menu(() => setAsking(null))}</Popover>}
      {card && (phone || rail ? <EventView e={card.e} edit={edit} copy={writable.length ? copy : undefined} close={() => smooth('fade', () => setCard(null))} page />
        : <Popover anchor={card.el} label={card.e.title} onClose={() => setCard(null)}><EventView e={card.e} edit={edit} copy={writable.length ? copy : undefined} close={() => setCard(null)} /></Popover>)}
      {draft && <EventEditor draft={draft} feeds={writable} close={() => smooth('fade', () => setDraft(null))} page={phone || rail} />}
    </main>
  );
}

/** 자정이 지나면 오늘을 바꾼다 */
function useToday() {
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const t = setInterval(() => setToday(dayKey(new Date())), 30_000);
    return () => clearInterval(t);
  }, []);
  return today;
}
