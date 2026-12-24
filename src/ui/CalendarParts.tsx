import { Bell, BookHeart, CalendarDays, CalendarPlus, Check, FileText, MapPin, MoreVertical, Pencil, Repeat as RepeatIcon, Search, Sparkles, Trash2, X } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { calendarItems, type CalItem } from '../core/calendar';
import { addDays, dayKey, dayOf, WEEKDAYS } from '../core/dates';
import type { EventFields, FeedEvent } from '../core/ics';
import type { Feed, Note } from '../core/model';
import { canEdit } from '../core/phonecal';
import { formatWhen, moveRest, repeatLabel } from '../core/reminders';
import { answer, changeEvent, editTodo, markDate, moveBell } from '../core/store';
import { useFeedEvents } from '../web/feeds';
import { takeTodo } from './CalendarView';
import { DateField, MonthGrid } from './DateField';
import { clickSuppressed } from './dnd';
import { Backdrop } from './Modal';
import { dayTitle, tone } from './Months';
import { check } from './NoteView';
import { PopButton } from './Popover';

const KIND = { reminder: '알림', todo: '할 일', text: '본문 날짜', suggest: 'Claude 제안', event: '', diary: '일기' };
const ICON = { reminder: Bell, todo: Check, text: FileText, suggest: Sparkles, event: CalendarDays, diary: BookHeart };
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const short = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/* ---------- 일정의 때 ---------- */
/** 며칠 옮긴 일정. 시각과 길이는 그대로다. */
export function moved(e: FeedEvent, days: number): EventFields {
  const shift = (ms: number) => {
    if (!e.time) return ms + days * DAY;
    const d = new Date(ms);
    d.setDate(d.getDate() + days);
    return d.getTime();
  };
  const start = shift(e.start);
  return { title: e.title === '(제목 없음)' ? '' : e.title, where: e.where ?? '', allDay: !e.time, start, end: start + (e.end - e.start), zone: e.time ? zone() : 'UTC', rrule: e.rrule ?? null };
}

const RULE_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const NTH = ['첫째', '둘째', '셋째', '넷째', '다섯째'];
/** 되풀이 규칙을 우리말로 */
export function ruleText(rule: string): string {
  const get = (k: string) => new RegExp(`(?:^|;)${k}=([^;]+)`, 'i').exec(rule)?.[1];
  const n = Number(get('INTERVAL') ?? 1);
  const by = get('BYDAY')?.split(',') ?? [];
  const day = (d: string) => {
    const m = /^(-?\d+)?([A-Z]{2})$/.exec(d);
    return m ? `${m[1] ? `${m[1] === '-1' ? '마지막' : NTH[Number(m[1]) - 1]} ` : ''}${WEEKDAYS[RULE_DAYS.indexOf(m[2])]}` : d;
  };
  const freq = get('FREQ')?.toUpperCase();
  const base =
    freq === 'DAILY' ? (n > 1 ? `${n}일마다` : '매일')
    : freq === 'WEEKLY' ? (by.length === 5 && !by.includes('SA') && !by.includes('SU') && n === 1 ? '평일마다' : `${n > 1 ? `${n}주마다` : '매주'}${by.length ? ` ${by.map(day).join('·')}` : ''}`)
    : freq === 'MONTHLY' ? `${n > 1 ? `${n}개월마다` : '매월'}${by.length ? ` ${by.map((d) => `${day(d)}요일`).join(', ')}` : get('BYMONTHDAY') ? ` ${get('BYMONTHDAY') === '-1' ? '말일' : `${get('BYMONTHDAY')}일`}` : ''}`
    : n > 1 ? `${n}년마다` : '매년';
  const until = /^(\d{4})(\d\d)(\d\d)/.exec(get('UNTIL') ?? '');
  return base + (until ? `, ${until[1]}년 ${Number(until[2])}월 ${Number(until[3])}일까지` : get('COUNT') ? `, ${get('COUNT')}번` : '');
}

const spanOf = (e: FeedEvent) => {
  const [a, b] = [dayTitle(e.date), dayTitle(e.last)];
  if (!e.time) return a === b ? `${a} 하루 종일` : `${a} – ${b}`;
  return a === b ? `${a} ${e.time}${e.until && e.until !== e.time ? ` – ${e.until}` : ''}` : `${a} ${e.time} – ${b} ${e.until}`;
};

/* ---------- 일정 카드 ---------- */
export function EventCard({ e, edit, close }: { e: FeedEvent; edit: (e: FeedEvent) => void; close: () => void }) {
  const can = canEdit(e.feed);
  const [ask, setAsk] = useState(false);
  const remove = (scope: 'one' | 'rest' | 'all') => { close(); void changeEvent({ feed: e.feed.id, op: 'del', scope, uid: e.uid, begin: e.begin }); };
  if (ask) return <ScopeMenu title={`‘${e.title}’ 지우기`} go={remove} close={close} />;
  const t = tone({ event: e } as CalItem);
  return (
    <div className="event-card">
      <b><i className={`feed-dot ${t.cls.replace('event', '')}`} style={t.style} />{e.title}</b>
      <p>{spanOf(e)}</p>
      {e.rrule && <p className="event-where"><RepeatIcon size={15} /> {ruleText(e.rrule)}</p>}
      {e.where && <p className="event-where"><MapPin size={15} /> {e.where}</p>}
      {e.note && <p className="event-note">{e.note}{e.cut && '…'}</p>}
      <p className="dim">{e.feed.name || '구독한 달력'}{e.wait ? ' · 휴대폰이 곧 캘린더에 옮깁니다' : !can && !e.feed.phone ? ' · 휴대폰 앱에서 캘린더를 연결하면 여기에서 고칠 수 있습니다' : !can ? ' · 보기만 할 수 있습니다' : ''}</p>
      {can && (
        <div className="event-acts">
          <button type="button" className="btn ghost" onClick={() => edit(e)}><Pencil size={16} /> 고치기</button>
          <button type="button" className="btn ghost danger" onClick={() => { if (e.begin !== undefined) setAsk(true); else if (window.confirm(`‘${e.title}’ 일정을 지울까요? 구글·삼성 캘린더에서도 지워집니다.`)) remove('all'); }}><Trash2 size={16} /> 지우기</button>
        </div>
      )}
    </div>
  );
}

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

/* ---------- 일정 쓰기 ---------- */
export interface Draft {
  /** 고칠 일정. 없으면 새 일정 */
  event?: FeedEvent;
  date: string;
  feed: string;
}
function TimeField({ value, label, onChange }: { value: string; label: string; onChange: (v: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    const d = (text ?? '').replace(/\D/g, '');
    setText(null);
    if (!d) return;
    const [h, m] = d.length <= 2 ? [Number(d), 0] : [Number(d.slice(0, -2)), Number(d.slice(-2))];
    if (h < 24 && m < 60) onChange(`${pad(h)}:${pad(m)}`);
  };
  return <input className="time-field" value={text ?? value} aria-label={label} inputMode="numeric" maxLength={5} onFocus={(e) => { setText(value); const el = e.target; setTimeout(() => el.select()); }} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />;
}

const utcKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcOf = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8)));
const clockOf = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function EventEditor({ draft, feeds, close }: { draft: Draft; feeds: Feed[]; close: () => void }) {
  const e = draft.event;
  const hour = Math.min(22, Math.max(8, draft.date === dayKey(new Date()) ? new Date().getHours() + 1 : 9));
  const [title, setTitle] = useState(e && e.title !== '(제목 없음)' ? e.title : '');
  const [feed, setFeed] = useState(draft.feed);
  const [allDay, setAllDay] = useState(e ? !e.time : false);
  const [a, setA] = useState(e ? (e.time ? e.date : utcKey(e.start)) : draft.date);
  const [b, setB] = useState(e ? (e.time ? dayKey(new Date(e.end)) : utcKey(e.end - DAY)) : draft.date);
  const [ta, setTa] = useState(e?.time ?? `${pad(hour)}:00`);
  const [tb, setTb] = useState(e?.time ? clockOf(e.end) : `${pad(hour + 1)}:00`);
  const [where, setWhere] = useState(e?.where ?? '');
  const [note, setNote] = useState(e?.note ?? '');
  const was = e?.rrule ?? null;
  const [rule, setRule] = useState<string | null>(was);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);

  const at = (day: string, t: string) => new Date(`${day}T${t}`).getTime();
  const start = allDay ? utcOf(a) : at(a, ta);
  const end = allDay ? utcOf(b) + DAY : at(b, tb);
  const bad = end < start || (allDay && end <= start);
  /** 시작을 옮기면 길이를 지키도록 끝도 옮긴다 */
  const moveA = (day: string, t: string) => {
    const by = at(b, tb) - at(a, ta);
    const next = new Date(at(day, t) + Math.max(0, by));
    if (allDay) setB(utcKey(utcOf(day) + Math.max(0, utcOf(b) - utcOf(a))));
    else { setB(dayKey(next)); setTb(clockOf(next.getTime())); }
    setA(day);
    setTa(t);
  };
  const d = dayOf(a);
  const w = (d.getDay() + 6) % 7;
  const nth = Math.ceil(d.getDate() / 7);
  const options: [string, string][] = [
    ['FREQ=DAILY', '매일'], ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '평일마다'], [`FREQ=WEEKLY;BYDAY=${RULE_DAYS[w]}`, `매주 ${WEEKDAYS[w]}요일`], [`FREQ=WEEKLY;INTERVAL=2;BYDAY=${RULE_DAYS[w]}`, `2주마다 ${WEEKDAYS[w]}요일`],
    [`FREQ=MONTHLY;BYMONTHDAY=${d.getDate()}`, `매월 ${d.getDate()}일`], nth < 5 ? [`FREQ=MONTHLY;BYDAY=${nth}${RULE_DAYS[w]}`, `매월 ${NTH[nth - 1]} ${WEEKDAYS[w]}요일`] : [`FREQ=MONTHLY;BYDAY=-1${RULE_DAYS[w]}`, `매월 마지막 ${WEEKDAYS[w]}요일`],
    ['FREQ=YEARLY', '매년']
  ];
  const bare = rule?.replace(/;?UNTIL=[^;]+/i, '') ?? '';
  const until = /UNTIL=(\d{4})(\d\d)(\d\d)(T\d{6}Z)?/i.exec(rule ?? '');
  const untilDay = until ? (until[4] ? dayKey(new Date(`${until[1]}-${until[2]}-${until[3]}T${until[4].slice(1, 3)}:${until[4].slice(3, 5)}:${until[4].slice(5, 7)}Z`)) : `${until[1]}-${until[2]}-${until[3]}`) : null;
  const setUntil = (day: string | null) => setRule(!day ? bare : `${bare.replace(/;?COUNT=\d+/i, '')};UNTIL=${allDay ? day.replaceAll('-', '') : new Date(at(day, '23:59')).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`);

  const send = async (scope: 'one' | 'rest' | 'all') => {
    setBusy(true);
    const set: EventFields = { title: title.trim() || '(제목 없음)', where: where.trim(), ...(note !== (e?.note ?? '') ? { note } : {}), allDay, start, end, zone: allDay ? 'UTC' : zone(), rrule: scope === 'one' ? null : rule || null };
    const ok = await changeEvent({ feed, op: e ? 'set' : 'add', scope, uid: e?.uid, begin: e?.begin, set });
    setBusy(false);
    if (ok) close();
  };
  const save = () => { if (!bad && !busy) (e?.begin !== undefined ? setAsk(true) : void send('all')); };
  return (
    <Backdrop close={close}>
      <form className="event-form" role="dialog" aria-label={e ? '일정 고치기' : '새 일정'} onSubmit={(x) => { x.preventDefault(); save(); }}>
        <input className="event-title" autoFocus={!e} value={title} onChange={(x) => setTitle(x.target.value)} placeholder="일정 제목" aria-label="일정 제목" autoComplete="off" />
        {e ? <p className="dim">{e.feed.name}</p> : (
          <div className="field-row"><span className="grow">캘린더</span>
            <select value={feed} onChange={(x) => setFeed(x.target.value)} aria-label="캘린더">{feeds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          </div>
        )}
        <label className="check-row"><span className="grow">하루 종일</span><input type="checkbox" checked={allDay} onChange={(x) => { setAllDay(x.target.checked); if (until) setRule(bare); }} /></label>
        <div className="field-row when"><span>시작</span><DateField value={a} label="시작하는 날" onChange={(k) => moveA(k, ta)} />{!allDay && <TimeField value={ta} label="시작하는 시각" onChange={(t) => moveA(a, t)} />}</div>
        <div className="field-row when"><span>끝</span><DateField value={b} label="끝나는 날" onChange={setB} />{!allDay && <TimeField value={tb} label="끝나는 시각" onChange={setTb} />}</div>
        {bad && <p className="error">끝나는 때가 시작하는 때보다 빠릅니다</p>}
        <div className="field-row"><span className="grow">반복</span>
          <select value={bare} onChange={(x) => setRule(x.target.value || null)} aria-label="반복">
            <option value="">안 함</option>
            {bare && !options.some(([v]) => v === bare) && <option value={bare}>{ruleText(bare)}</option>}
            {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        {rule && <>
          <label className="check-row"><span className="grow">끝나는 날 정하기</span><input type="checkbox" checked={!!untilDay} onChange={(x) => setUntil(x.target.checked ? addDays(a, 90) : null)} /></label>
          {untilDay && <div className="field-row when"><span>끝</span><DateField value={untilDay} label="반복이 끝나는 날" onChange={setUntil} /><span>까지</span></div>}
        </>}
        <input value={where} onChange={(x) => setWhere(x.target.value)} placeholder="장소" aria-label="장소" autoComplete="off" />
        <textarea value={note} onChange={(x) => setNote(x.target.value)} placeholder="메모" aria-label="메모" rows={3} />
        {ask ? (
          <div className="event-scope" role="group" aria-label="어디까지 고칠지">
            {rule === was && <button type="button" className="btn ghost" disabled={busy} onClick={() => void send('one')}>이번만</button>}
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void send('rest')}>이후 모두</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void send('all')}>전체</button>
          </div>
        ) : (
          <div className="event-scope">
            <button type="button" className="btn ghost" onClick={close}>그만두기</button>
            <button type="submit" className="btn" disabled={bad || busy}>저장</button>
          </div>
        )}
      </form>
    </Backdrop>
  );
}

/* ---------- 고른 날 ---------- */
export function DayPanel({ day, items, late, openNote, grab, edit, add, create, close }: {
  day: string;
  items: CalItem[];
  late: CalItem[];
  openNote: (id: string) => void;
  grab: (e: React.PointerEvent, x: CalItem) => void;
  edit: (e: FeedEvent) => void;
  /** 새 일정을 넣을 수 있는 캘린더가 있을 때만 */
  add?: (date: string) => void;
  create: (date: string) => void;
  close?: () => void;
}) {
  const row = (x: CalItem, dated = false) => <Row key={x.key} x={x} dated={dated} openNote={openNote} grab={grab} edit={edit} />;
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

function Row({ x, dated, openNote, grab, edit }: { x: CalItem; dated: boolean; openNote: (id: string) => void; grab: (e: React.PointerEvent, x: CalItem) => void; edit: (e: FeedEvent) => void }) {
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
        <PopButton label={x.title} className="cal-open" icon={text}>{(close) => <EventCard e={x.event!} edit={(e) => { close(); edit(e); }} close={close} />}</PopButton>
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
          <button type="button" className="ask-row" onClick={() => findNotes(q.trim())}><Search size={18} /><span className="grow">노트에서 ‘{q.trim()}’ 찾기</span></button>
          {!hits.next.length && !hits.past.length && <p className="side-empty">찾은 일정이 없습니다</p>}
          {hits.next.length > 0 && <><h3>앞으로 {hits.next.length}</h3>{hits.next.slice(0, 100).map(row)}</>}
          {hits.past.length > 0 && <><h3>지난 일 {hits.past.length}</h3>{hits.past.slice(0, 200).map(row)}</>}
        </>
      )}
    </div>
  );
}
