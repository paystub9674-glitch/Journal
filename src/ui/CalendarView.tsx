import {
  BellPlus, CalendarDays, CalendarPlus, CalendarRange, CalendarX2, ClipboardList, CopyPlus, FileText, PanelRightClose, PanelRightOpen, Pencil, Search, Trash2, X, type LucideIcon
} from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { calendarItems, daysBetween, type CalItem } from '../core/calendar';
import { addDays, dayKey, sameTime } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import type { EventLink, Note } from '../core/model';
import { BELLS, canEdit, OWN, shownBy } from '../core/phonecal';
import { formatWhen } from '../core/reminders';
import { changeEvent, connectPhone, moveBell, readPhone, setSettings, toast, useNotes, useStore } from '../core/store';
import { isNative, Native } from '../core/native';
import { findEvent, live, refreshFeeds, useFeedEvents } from '../web/feeds';
import { useGrabber } from '../web/grab';
import { BusyBar, BusySheet, useBusyDays } from './BusyDays';
import { MonthGrid } from './DateField';
import { useDevice } from './device';
import { pressStart, useDrag } from './dnd';
import { smooth } from './motion';
import { DayPanel, DayPop, MoveMenu, Results, ScopeMenu } from './CalendarParts';
import { EventEditor, EventView, type Draft } from './EventSheet';
import { moveEvent } from './events';
import { dayTitle, Months, type Calendar } from './Months';
import { Popover, PopButton } from './Popover';
import { RangePop } from './RangePop';
import { eventItem, noteItem, onCalendar, shelve } from './shelf';
import { openSpot, rightClick, type At } from './spot';
import { Years } from './Years';

/** 끌 수 있는 것. 고칠 수 없는 캘린더의 일정은 클립보드에만 올릴 수 있다. */
const canDrag = (x: CalItem) => !!x.bell || !!x.event;
const canMove = (x: CalItem) => !!x.bell || (!!x.event && canEdit(x.event.feed));

/** 뒤로 가기와 Esc가 먼저 닫을 것. 닫을 것이 없으면 false */
export const calendarBack: { current: (() => boolean) | null } = { current: null };
/** 캘린더에서 찾기를 펼친다 */
export const calendarFind: { current: (() => void) | null } = { current: null };
/** 단축키가 캘린더에서 하는 일: 새 일정 쓰기, 고르거나 연 일정 지우기, 메뉴 열기. 할 수 없으면 false */
export const calendarKeys: { current: { write: () => boolean; remove: () => boolean; more: () => boolean } | null } = { current: null };
/** 메모에서 누른 일정. 캘린더가 뜨면 그 일정을 연다. */
let wanted: EventLink | null = null;
const wants = new Set<() => void>();
export function showEvent(l: EventLink) {
  wanted = l;
  wants.forEach((f) => f());
}

const NO_NOTES: Note[] = [];
/**
 * @param bar 화면 맨 위 줄에서 캘린더가 쓸 자리. 없으면 달력 위에 직접 그린다.
 * @param remind 그날 08시에 알림이 울리는 새 메모를 쓴다
 */
export function CalendarView({ phone, bar, openNote, remind, findNotes, writeFor, busy }: {
  phone: boolean;
  bar: HTMLElement | null;
  openNote: (id: string) => void;
  /** 1차 로그인한 화면에는 일정만 보이므로 없다 */
  remind?: (date: string) => void;
  findNotes: (q: string) => void;
  /** 일정에 이어진 새 메모를 쓴다 */
  writeFor?: (e: FeedEvent) => void;
  /** 메모가 위에 떠 있어 단축키를 받지 않는다 */
  busy: boolean;
}) {
  const room = useStore((s) => !!s.safe.room);
  const all = useDeferredValue(useNotes());
  const notes = room ? NO_NOTES : all;
  const meta = useStore((s) => s.meta);
  const view = useStore((s) => s.settings.calView) === 'year' ? 'year' : 'month';
  const calOff = useStore((s) => s.settings.calOff);
  const presetOff = useStore((s) => s.settings.presetOff);
  const last = useStore((s) => s.settings.calNew?.feed);
  const side = useStore((s) => s.settings.calSide) && !phone;
  const later = useStore((s) => s.settings.calLater);
  const { rail } = useDevice();
  const grabber = useGrabber();
  const today = useToday();
  /** 고른 날 */
  const [day, setDay] = useState(today);
  /** 고른 날의 일을 창으로 보여 주는지 */
  const [sheet, setSheet] = useState(false);
  /** 끌어서 고른 여러 날의 일정을 창으로 보여 주는 중이면 그 첫날과 끝날 */
  const [spanOf, setSpanOf] = useState<[string, string] | null>(null);
  const [month, setMonth] = useState(today.slice(0, 7));
  /** 일정을 셈해 둔 기간. 굴려서 끝에 가까워지면 넓힌다. */
  const [span, setSpan] = useState(() => ({ from: addDays(today, -400), to: addDays(today, 800) }));
  const cal = useRef<Calendar>(null);
  const [q, setQ] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** 내용을 보고 있는 일정 */
  const [card, setCard] = useState<FeedEvent | null>(null);
  const [asking, setAsking] = useState<{ el: HTMLElement; menu: (close: () => void) => React.ReactNode } | null>(null);
  /** 미팅 불가 날짜를 고르는 중 */
  const busyDays = useBusyDays(today);
  const marking = !!busyDays.busy;
  const [making, setMaking] = useState(false);
  /** 휴대폰의 캘린더를 아직 연결하지 않았다 */
  const [offer, setOffer] = useState(false);

  useEffect(() => void refreshFeeds(), [grabber]);
  useEffect(() => {
    if (!isNative) return;
    void readPhone();
    void Native.calState().then(({ ok }) => setOffer(!ok));
  }, []);

  const events = useFeedEvents(span.from, span.to);
  const on = useMemo(() => shownBy(meta, { calOff, presetOff }), [meta, calOff, presetOff]);
  const shown = useMemo(() => (x: CalItem) => on(x.event ? x.event.feed.id : x.kind === 'reminder' ? BELLS : OWN), [on]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    for (const x of calendarItems(notes, span.from, span.to, events)) {
      if (!shown(x)) continue;
      const l = m.get(x.date);
      if (l) l.push(x);
      else m.set(x.date, [x]);
    }
    return m;
  }, [notes, events, span, shown]);
  onCalendar.current = (key) => { for (const l of byDay.values()) for (const x of l) if (x.key === key) return x.event; };
  useEffect(() => () => { onCalendar.current = null; }, []);
  const writable = useMemo(() => live(meta.feeds).filter(canEdit), [meta.feeds]);

  /** 그날 칸의 자리. 물음을 띄울 때 쓴다. */
  const cellOf = (date: string) => document.querySelector<HTMLElement>(`.cal-day[data-day="${date}"]`);
  const dropEvent = (e: FeedEvent, days: number, date: string) => {
    const go = (scope: 'one' | 'rest' | 'all') => void moveEvent(e, days, scope);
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
    const to = sameTime(x.bell!.at, date);
    if (to <= Date.now()) return toast(`${formatWhen(to)}은 이미 지난 때라 옮기지 않았습니다`);
    const r = x.note!.reminder;
    const el = cellOf(date);
    if (x.bell!.kind === 'next' && r && r.repeat !== 'none' && el) setAsking({ el, menu: (close) => <MoveMenu x={x} to={to} close={close} /> });
    else void moveBell(x.note!.id, x.bell!, to);
  };
  /** 알림과 휴대폰의 일정을 길게 누르거나(손가락) 끌어서(마우스) 다른 날로 옮긴다 */
  const grab = (e: React.PointerEvent, x: CalItem) => {
    if (!canDrag(x)) return;
    e.stopPropagation();
    // 여러 날에 걸친 막대는 잡은 날을 기준으로 옮긴다
    const from = document.elementsFromPoint(e.clientX, e.clientY).find((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.day)?.dataset.day ?? x.date;
    pressStart(e, {
      kind: 'bell', ids: () => [x.key], label: () => `${x.time ?? ''} ${x.title}`.trim(),
      accepts: (t) => t === 'shelf' || (t.startsWith('day:') && canMove(x)),
      onDrop: (t) => (t === 'shelf' ? shelve([x.event ? eventItem(x.event, from) : noteItem(x.note!.id, x.bell)]) : dropOn(x, from, t.slice(4)))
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
    setSheet(true);
  };
  /** 새 일정을 넣을 캘린더. 지난번에 고른 것, 없으면 보이는 것부터 */
  const target = () => (writable.find((f) => f.id === last) ?? writable.find((f) => on(f.id)) ?? writable[0]).id;
  const write = (date: string, last?: string) => writable.length > 0 && setDraft({ date, last, feed: target() });
  const itemsOf = useCallback((d: string) => byDay.get(d) ?? [], [byDay]);
  const edit = (e: FeedEvent) => { setCard(null); setDraft({ event: e, date: e.date, feed: e.feed.id }); };
  const copy = (e: FeedEvent) => { setCard(null); setDraft({ from: e, date: e.date, feed: canEdit(e.feed) ? e.feed.id : target() }); };
  const look = (e: FeedEvent) => setCard(e);
  /** 화면에 있는 일정이나 리마인더 */
  const itemOf = (key?: string) => { for (const l of byDay.values()) for (const x of l) if (x.key === key) return x; };
  const removeEvent = (e: FeedEvent, at: At) => {
    if (!canEdit(e.feed)) return toast('보기만 할 수 있는 일정입니다');
    const go = (scope: 'one' | 'rest' | 'all') => { setCard(null); void changeEvent({ feed: e.feed.id, op: 'del', scope, uid: e.uid, begin: e.begin }); };
    if (e.begin !== undefined) openSpot(at, '되풀이되는 일정 지우기', (close) => <ScopeMenu title={`‘${e.title}’ 지우기`} go={(s) => { close(); go(s); }} close={close} />, true);
    else if (window.confirm(`‘${e.title}’ 일정을 지울까요? 구글·삼성 캘린더에서도 지워집니다.`)) go('all');
  };
  const itemMenu = (x: CalItem, at: At, keyboard: boolean) => openSpot(at, `${x.title} 메뉴`, (close) => {
    const item = (I: LucideIcon, label: string, f: () => unknown, danger = false) => <button type="button" className={`menu-item${danger ? ' danger' : ''}`} onClick={() => { close(); f(); }}><I size={17} /> {label}</button>;
    const e = x.event;
    return (
      <div className="menu">
        <p className="menu-title">{x.title}</p>
        {e ? item(CalendarDays, '열기', () => look(e)) : item(FileText, '메모 열기', () => openNote(x.note!.id))}
        {e && canEdit(e.feed) && item(Pencil, '고치기', () => edit(e))}
        {e && writable.length > 0 && item(CopyPlus, '복제', () => copy(e))}
        {item(ClipboardList, '클립보드에 올리기', () => shelve([e ? eventItem(e) : noteItem(x.note!.id, x.bell)]))}
        {e && canEdit(e.feed) && item(Trash2, '지우기', () => removeEvent(e, at), true)}
      </div>
    );
  }, keyboard);
  const dayMenu = (date: string, at: At, keyboard: boolean) => openSpot(at, `${dayTitle(date)} 메뉴`, (close) => {
    const item = (I: LucideIcon, label: string, f: () => unknown) => <button type="button" className="menu-item" onClick={() => { close(); f(); }}><I size={17} /> {label}</button>;
    return (
      <div className="menu">
        <p className="menu-title">{dayTitle(date)}</p>
        {writable.length > 0 && item(CalendarPlus, '새 일정', () => { setDay(date); write(date); })}
        {remind && item(BellPlus, '이날 알림', () => remind(date))}
        {item(CalendarDays, '이날의 일정 보기', () => pick(date))}
      </div>
    );
  }, keyboard);
  const menu = (e: React.MouseEvent) => {
    const m = rightClick(e);
    if (!m || marking) return;
    const el = e.target as Element;
    const x = itemOf(el.closest<HTMLElement>('[data-item]')?.dataset.item);
    if (x) return itemMenu(x, m.at, m.keyboard);
    const date = el.closest<HTMLElement>('[data-day]')?.dataset.day ?? (m.keyboard ? day : undefined);
    if (date) dayMenu(date, m.keyboard ? (cellOf(date) ?? m.at) : m.at, m.keyboard);
  };
  /** 단축키가 가리키는 것: 연 일정, 커서가 있는 것, 그날의 목록에서 고른 것 */
  const aimed = () => {
    if (card) return { x: { event: card } as CalItem, el: document.querySelector('.event-card .event-name') };
    const el = document.activeElement?.closest<HTMLElement>('[data-item]') ?? document.querySelector<HTMLElement>('.day-pop .day-row.on');
    const x = itemOf(el?.dataset.item);
    return x && { x, el: el as Element | null };
  };
  calendarKeys.current = {
    write: () => {
      if (!writable.length) return false;
      // 쓰던 일정이 있으면 그대로 둔다
      if (draft || asking || making || marking) return true;
      setCard(null);
      write(day);
      return true;
    },
    remove: () => {
      const a = !draft && !making && aimed();
      if (!a) return false;
      if (a.x.event) removeEvent(a.x.event, a.el ?? { x: innerWidth / 2, y: innerHeight / 2 });
      else toast('메모에서 온 것입니다. 메모를 열어 지워 주세요');
      return true;
    },
    more: () => {
      const a = !draft && !making && aimed();
      if (a && a.el && !card) itemMenu(a.x, a.el, true);
      else if (!a && !sheet && !draft && cellOf(day)) dayMenu(day, cellOf(day)!, true);
      else return false;
      return true;
    }
  };
  // 메모에서 이어 둔 일정을 눌러 왔으면 그날로 가서 일정을 연다
  const seek = useRef(() => {});
  seek.current = () => {
    const l = wanted;
    if (!l) return;
    wanted = null;
    setQ(null);
    setDraft(null);
    void findEvent(l).then((e) => {
      goTo(e?.date ?? l.date);
      setCard(e);
      if (!e) toast('그 일정을 찾지 못했습니다. 지워졌거나 이 기기에 없는 캘린더의 일정입니다');
    });
  };
  useEffect(() => {
    const f = () => seek.current();
    f();
    wants.add(f);
    return () => void wants.delete(f);
  }, []);
  const find = () => setQ((x) => x ?? '');
  calendarFind.current = find;
  calendarBack.current = () => {
    if (draft) setDraft(null);
    else if (card) setCard(null);
    else if (q !== null) setQ(null);
    else if (sheet) setSheet(false);
    else if (spanOf) setSpanOf(null);
    else if (marking) busyDays.stop();
    else return false;
    return true;
  };
  useEffect(() => () => { calendarBack.current = calendarFind.current = calendarKeys.current = null; }, []);

  const over = useDrag((d) => ((d?.kind === 'bell' || d?.kind === 'note' || d?.kind === 'shelf') && d.over?.startsWith('day:') ? d.over.slice(4) : null));
  const heading = view === 'year' ? `${month.slice(0, 4)}년` : `${Number(month.slice(5))}월`;
  const year = view === 'month' && month.slice(0, 4) !== today.slice(0, 4) ? month.slice(0, 4) : '';
  const head = (
    <>
      <PopButton label="날짜로 가기" className="cal-title-btn" icon={<h1>{heading}{year && <small>{year}</small>}</h1>}>
        {(close) => <div className="month-pop"><MonthGrid value={`${month}-${month === day.slice(0, 7) ? day.slice(8) : '01'}`} onPick={(k) => { close(); goTo(k); }} /></div>}
      </PopButton>
      <span className="grow" />
      <button type="button" className={`icon${marking ? ' on' : ''}`} aria-pressed={marking} aria-label="미팅 불가 날짜 알리기" title="미팅 불가 날짜를 골라 그림으로 보내기"
        onClick={() => { if (marking) return busyDays.stop(); setQ(null); setSheet(false); if (view === 'year') void setSettings({ calView: 'month' }); void busyDays.start(); }}><CalendarX2 size={21} /></button>
      <button type="button" className={`icon${q !== null ? ' on' : ''}`} onClick={() => setQ(q === null ? '' : null)} aria-pressed={q !== null} aria-label="일정 찾기" title={phone ? '일정 찾기' : '일정 찾기 (Ctrl+F)'}><Search size={22} /></button>
      <button type="button" className="icon today-btn" onClick={() => { setQ(null); if (view === 'month') goTo(today); else { setDay(today); cal.current?.goTo(today); } }} aria-label="오늘" title="오늘"><b>{Number(today.slice(8))}</b></button>
      {!phone && (
        <button type="button" className="icon cal-side-btn" onClick={() => void setSettings({ calSide: !side })} aria-pressed={side} aria-label={side ? '이날 일정 접기' : '이날 일정 펼치기'} title={side ? '이날 일정 접기' : '이날 일정 펼치기'}>
          {side ? <PanelRightClose size={20} /> : <PanelRightOpen size={20} />}
        </button>
      )}
    </>
  );
  const panel = <DayPanel day={day} items={byDay.get(day) ?? []} openNote={openNote} grab={grab} view={look} add={writable.length ? write : undefined} remind={remind} />;
  const free = !busy && !draft && !asking && !making;
  const full = phone || rail;

  return (
    <main className={`main cal${side ? '' : ' alone'}`}>
      <div className="cal-main">
        {bar ? createPortal(head, bar) : <div className="head cal-head">{head}</div>}
        {marking && q === null && <BusyBar days={busyDays} make={() => setMaking(true)} />}
        {offer && !room && !later && !marking && q === null && (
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
            <input value={q} autoFocus onChange={(e) => setQ(e.target.value)} placeholder="일정과 알림 찾기" aria-label="일정 찾기" enterKeyHint="search" autoComplete="off" />
            <button type="button" className="icon small" onClick={() => setQ(null)} aria-label="찾기 닫기"><X size={16} /></button>
          </label>
        )}
        {q !== null ? (
          <Results q={q} notes={notes} shown={shown} today={today} go={(d) => { setQ(null); goTo(d); if (phone) setSheet(true); }} findNotes={findNotes} />
        ) : view === 'year' ? (
          <Years ref={cal} start={month} today={today} byDay={byDay} onYear={(y) => setMonth((m) => `${y}-${m.slice(5)}`)} pick={(m) => { setMonth(m); void setSettings({ calView: 'month' }); setDay(m === today.slice(0, 7) ? today : `${m}-01`); }} />
        ) : (
          <Months ref={cal} start={month === day.slice(0, 7) ? day : `${month}-01`} {...{ byDay, today, day, month, over, busy: marking && q === null ? busyDays.busy : null, mark: busyDays.mark, setMonth, span, setSpan, phone, grab, canDrag, openNote, pick, remind, range: (a: string, b: string) => { setDay(a); setSpanOf([a, b]); } }} view={look} keys={free && !card && !sheet && !spanOf} write={writable.length ? write : undefined} setDay={setDay} menu={menu} />
        )}
      </div>
      {side && <section className="cal-side" aria-label="고른 날" onContextMenu={menu}>{panel}</section>}
      {sheet && q === null && <DayPop day={day} today={today} items={byDay.get(day) ?? []} page={full} keys={free && !card} go={(d) => { setDay(d); cal.current?.reveal?.(d); }} openNote={openNote} view={look} edit={edit} add={writable.length ? write : undefined} remind={remind} menu={menu} close={() => smooth('fade', () => setSheet(false))} />}
      {spanOf && q === null && <RangePop range={spanOf} today={today} of={itemsOf} page={full} go={(a, b) => { setDay(a); setSpanOf([a, b]); cal.current?.reveal?.(a); }} view={look} openNote={openNote} add={writable.length ? write : undefined} remind={remind} menu={menu} close={() => smooth('fade', () => setSpanOf(null))} />}
      {asking && <Popover anchor={asking.el} label="되풀이되는 것 옮기기" onClose={() => setAsking(null)}>{asking.menu(() => setAsking(null))}</Popover>}
      {card && <EventView e={card} edit={edit} copy={writable.length ? copy : undefined} close={() => smooth('fade', () => setCard(null))} page={full} keys={free} openNote={openNote} write={writeFor} />}
      {making && marking && <BusySheet days={busyDays} today={today} close={() => setMaking(false)} />}
      {draft && <EventEditor draft={draft} feeds={writable} close={() => smooth('fade', () => setDraft(null))} page={full} />}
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
