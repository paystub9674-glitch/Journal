import { AlignLeft, ArrowLeft, ArrowRight, Bell, CalendarDays, Clock, Copy, Link2, MapPin, Pencil, Plus, Repeat as RepeatIcon, Share2, Trash2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CalItem } from '../core/calendar';
import { addDays, dayKey, dayOf, WEEKDAYS } from '../core/dates';
import type { EventFields, FeedEvent } from '../core/ics';
import type { Feed } from '../core/model';
import { ALARMS, alarmText, canEdit } from '../core/phonecal';
import { changeEvent, getState, moveTies, setSettings } from '../core/store';
import { MonthGrid } from './DateField';
import { LinkedNotes } from './EventLinks';
import { shareText } from './files';
import { typing } from './keys';
import { Backdrop, useKeep } from './Modal';
import { dayTitle, tone } from './Months';

/*
 * 일정 하나를 보는 화면과 쓰는 화면. 삼성 캘린더처럼 위에서부터 제목, 때, 반복, 캘린더, 장소, 알림, 메모를 한 줄씩 놓고
 * 할 수 있는 일은 맨 아래 막대에 모은다. 휴대폰에서는 화면을 다 쓰고, 넓은 화면에서는 카드형에서 메모를 열 때와 같은 크기의 창으로 띄운다.
 */
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const NONE = '(제목 없음)';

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
  return { title: e.title === NONE ? '' : e.title, where: e.where ?? '', allDay: !e.time, start, end: start + (e.end - e.start), zone: e.time ? zone() : 'UTC', rrule: e.rrule ?? null };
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

/** 그림 하나와 내용이 놓이는 한 줄 */
const Line = ({ icon: I, children, cls = '' }: { icon: LucideIcon; children: ReactNode; cls?: string }) => (
  <div className={`event-line ${cls}`}><I size={20} aria-hidden="true" /><div>{children}</div></div>
);
const dayText = (key: string) => dayOf(key).toLocaleDateString('ko-KR', { year: key.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric', month: 'long', day: 'numeric', weekday: 'short' });

/** 메모에 적힌 웹 주소와 이메일을 누를 수 있게 한다 */
function Linked({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '');
    out.push(text.slice(at, m.index), <a key={m.index} href={url.startsWith('http') ? url : `mailto:${url}`} target="_blank" rel="noreferrer noopener">{url}</a>);
    at = m.index + url.length;
  }
  return <>{out}{text.slice(at)}</>;
}

/** 다른 앱에 보낼 글 */
function asText(e: FeedEvent): string {
  const [a, b] = [dayTitle(e.date), dayTitle(e.last)];
  const span = !e.time ? (a === b ? `${a} 하루 종일` : `${a} – ${b}`) : a === b ? `${a} ${e.time}${e.until && e.until !== e.time ? ` – ${e.until}` : ''}` : `${a} ${e.time} – ${b} ${e.until}`;
  return [e.title, span, e.rrule && ruleText(e.rrule), e.where, e.note].filter(Boolean).join('\n');
}

export function EventView({ e, edit, copy, close, page, keys, openNote, write }: {
  e: FeedEvent;
  edit: (e: FeedEvent) => void;
  /** 똑같은 일정을 새로 쓴다. 넣을 캘린더가 없으면 없다. */
  copy?: (e: FeedEvent) => void;
  close: () => void;
  /** 휴대폰에서 화면을 다 쓰는지 */
  page?: boolean;
  /** 위에 다른 창이 없어 단축키를 받는지 */
  keys: boolean;
  openNote: (id: string) => void;
  /** 이 일정에 이어진 새 메모를 쓴다 */
  write: (e: FeedEvent) => void;
}) {
  const can = canEdit(e.feed);
  useEffect(() => {
    if (!keys || !can) return;
    const f = (x: KeyboardEvent) => {
      if (x.code !== 'KeyE' || x.ctrlKey || x.altKey || x.metaKey || x.shiftKey || x.isComposing || typing() || document.querySelector('.popover')) return;
      x.preventDefault();
      edit(e);
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });
  const [ask, setAsk] = useState(false);
  const remove = (scope: 'one' | 'rest' | 'all') => { close(); void changeEvent({ feed: e.feed.id, op: 'del', scope, uid: e.uid, begin: e.begin }); };
  const t = tone({ event: e } as CalItem);
  const state = e.wait ? '휴대폰이 곧 캘린더에 옮깁니다' : !can && !e.feed.phone ? '휴대폰 앱에서 캘린더를 연결하면 여기에서 고칠 수 있습니다' : !can ? '보기만 할 수 있습니다' : '';
  const box = useRef<HTMLElement>(null);
  useKeep(box);
  const body = (
    <>
      <div className="event-body">
        <div className="event-name"><h2>{e.title}</h2><i className={`feed-dot ${t.cls.replace('event', '')}`} style={t.style} /></div>
        <Line icon={Clock} cls={`event-span${!e.time && e.date === e.last ? ' one' : ''}`}>
          <span><small>{dayText(e.date)}</small>{e.time && <b>{e.time}</b>}</span>
          {(e.date !== e.last || (e.until && e.until !== e.time)) && <><ArrowRight size={18} aria-label="부터" /><span><small>{dayText(e.last)}</small>{e.until && <b>{e.until}</b>}</span></>}
        </Line>
        {e.rrule && <Line icon={RepeatIcon}>{ruleText(e.rrule)}</Line>}
        <Line icon={CalendarDays}>{e.feed.name || '구독한 달력'}{state && <p className="dim">{state}</p>}</Line>
        {e.where && <Line icon={MapPin}><Linked text={e.where} /></Line>}
        {!!e.alarms?.length && <Line icon={Bell}>{[...e.alarms].sort((x, y) => x - y).map((n) => <p key={n}>{alarmText(n, !e.time)}</p>)}</Line>}
        {e.note && <Line icon={AlignLeft} cls="event-note"><Linked text={e.note} />{e.cut && '…'}</Line>}
        <Line icon={Link2}><LinkedNotes e={e} openNote={openNote} write={write} /></Line>
      </div>
      {ask ? (
        <div className="event-bar scope" role="group" aria-label="어디까지 지울지">
          {([['one', '이번만'], ['rest', '이후 모두'], ['all', '전체']] as const).map(([k, l]) => <button type="button" key={k} onClick={() => remove(k)}>{l}</button>)}
          <button type="button" onClick={() => setAsk(false)}>취소</button>
        </div>
      ) : (
        <div className="event-bar">
          {copy && <button type="button" onClick={() => copy(e)}><Copy size={20} />복제</button>}
          {can && <button type="button" onClick={() => edit(e)} title={page ? undefined : '고치기 (E)'}><Pencil size={20} />고치기</button>}
          <button type="button" onClick={() => void shareText(e.title, asText(e))}><Share2 size={20} />공유</button>
          {can && <button type="button" onClick={() => { if (e.begin !== undefined) setAsk(true); else if (window.confirm(`‘${e.title}’ 일정을 지울까요? 구글·삼성 캘린더에서도 지워집니다.`)) remove('all'); }}><Trash2 size={20} />지우기</button>}
        </div>
      )}
    </>
  );
  return (
    <Backdrop close={close}>
      <section ref={box} tabIndex={-1} className={`event-card event-page${page ? ' full' : ''}`} role="dialog" aria-label={e.title}>
        <div className="event-top"><button type="button" className="icon" data-t="&lt;" onClick={close} aria-label="닫기" title="닫기"><ArrowLeft size={24} /></button></div>
        {body}
      </section>
    </Backdrop>
  );
}

/* ---------- 일정 쓰기 ---------- */
export interface Draft {
  /** 고칠 일정. 없으면 새 일정 */
  event?: FeedEvent;
  /** 새 일정에 미리 채워 둘 일정 */
  from?: FeedEvent;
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
  return <input className="time-field" value={text ?? value} aria-label={label} inputMode="numeric" maxLength={5} onFocus={(e) => { setText(value); const el = e.target; setTimeout(() => { if (el.value === value) el.select(); }); }} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />;
}

const utcKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcOf = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8)));
const clockOf = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

const same = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function EventEditor({ draft, feeds, close, page }: { draft: Draft; feeds: Feed[]; close: () => void; /** 휴대폰에서 화면을 다 쓰는지 */ page?: boolean }) {
  const old = draft.event;
  const e = old ?? draft.from;
  const hour = Math.min(22, Math.max(8, draft.date === dayKey(new Date()) ? new Date().getHours() + 1 : 9));
  const [title, setTitle] = useState(e && e.title !== NONE ? e.title : '');
  const [feed, setFeed] = useState(draft.feed);
  const [allDay, setAllDay] = useState(e ? !e.time : false);
  const [a, setA] = useState(e ? (e.time ? e.date : utcKey(e.start)) : draft.date);
  const [b, setB] = useState(e ? (e.time ? dayKey(new Date(e.end)) : utcKey(e.end - DAY)) : draft.date);
  const [ta, setTa] = useState(e?.time ?? `${pad(hour)}:00`);
  const [tb, setTb] = useState(e?.time ? clockOf(e.end) : `${pad(hour + 1)}:00`);
  const [where, setWhere] = useState(e?.where ?? '');
  const [note, setNote] = useState(e?.note ?? '');
  const was = e?.rrule ?? null;
  /** 시각이 있는 일정과 하루 종일인 일정은 고를 수 있는 알림이 다르다 */
  const [bells, setBells] = useState(() => {
    const { time = [10], day = [420] } = getState().settings.calNew ?? {};
    return { time, day, ...(e ? { [e.time ? 'time' : 'day']: e.alarms ?? [] } : {}) };
  });
  /** 펼쳐 둔 달력 */
  const [open, setOpen] = useState<'a' | 'b' | 'u' | null>(null);
  const [rule, setRule] = useState<string | null>(was);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);

  const kind = allDay ? 'day' : 'time';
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
    const ring = bells[kind];
    const set: EventFields = {
      title: title.trim() || NONE, where: where.trim(), ...(note !== (old?.note ?? '') ? { note } : {}), allDay, start, end, zone: allDay ? 'UTC' : zone(), rrule: scope === 'one' ? null : rule || null,
      // 손대지 않은 알림은 보내지 않는다. 예전 판이 만든 사본에는 알림이 적혀 있지 않아 지워 버릴 수 있다.
      ...(old && !old.time === allDay && same(ring, old.alarms ?? []) ? {} : { alarms: [...ring].sort((x, y) => x - y) })
    };
    const ok = await changeEvent({ feed, op: old ? 'set' : 'add', scope, uid: old?.uid, begin: old?.begin, set });
    if (ok && old) await moveTies(old, set, scope);
    if (ok && !old) void setSettings({ calNew: { ...getState().settings.calNew, feed, [kind]: ring } });
    setBusy(false);
    if (ok) close();
  };
  const save = () => { if (!bad && !busy) (old?.begin !== undefined ? setAsk(true) : void send('all')); };
  const form_ = useRef<HTMLFormElement>(null);
  useKeep(form_);
  /** Ctrl+S: 저장하고 닫는다. 적던 시각은 칸을 벗어나야 들어가므로 먼저 벗어난다. */
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (saving) { setSaving(false); save(); } });
  const keys = (x: React.KeyboardEvent) => {
    if (!(x.ctrlKey || x.metaKey) || x.altKey || x.shiftKey || x.code !== 'KeyS') return;
    x.preventDefault();
    x.stopPropagation();
    if (x.repeat) return;
    (document.activeElement as HTMLElement | null)?.blur();
    form_.current?.focus();
    setSaving(true);
  };
  const dayBtn = (k: 'a' | 'b' | 'u', value: string, label: string) => (
    <button type="button" className="date-btn" aria-label={label} aria-expanded={open === k} data-value={value} onClick={() => setOpen(open === k ? null : k)}>{dayText(value)}</button>
  );
  const grid = (value: string, put: (k: string) => void) => <MonthGrid value={value} onPick={(k) => { setOpen(null); put(k); }} />;
  const picked = feeds.find((f) => f.id === feed) ?? old?.feed;
  const dot = picked ? tone({ event: { ...(old ?? {}), feed: picked } } as CalItem) : null;
  const form = (
    <form ref={form_} tabIndex={-1} onKeyDown={keys} className={`event-form event-page${page ? ' full' : ''}`} role="dialog" aria-label={old ? '일정 고치기' : '새 일정'} onSubmit={(x) => { x.preventDefault(); save(); }}>
      <div className="event-body">
        <div className="event-name">
          <input className="event-title" autoFocus={!e} value={title} onChange={(x) => setTitle(x.target.value)} placeholder="제목" aria-label="일정 제목" autoComplete="off" />
          {dot && <i className={`feed-dot ${dot.cls.replace('event', '')}`} style={dot.style} />}
        </div>
        <Line icon={Clock}>
          <label className="event-check"><span className="grow">하루 종일</span><input type="checkbox" checked={allDay} onChange={(x) => { setAllDay(x.target.checked); setOpen(null); if (until) setRule(bare); }} /></label>
          <div className="event-when">
            <span>{dayBtn('a', a, '시작하는 날')}{!allDay && <TimeField value={ta} label="시작하는 시각" onChange={(t) => moveA(a, t)} />}</span>
            <ArrowRight size={18} aria-hidden="true" />
            <span>{dayBtn('b', b, '끝나는 날')}{!allDay && <TimeField value={tb} label="끝나는 시각" onChange={setTb} />}</span>
          </div>
          {open === 'a' && grid(a, (k) => moveA(k, ta))}
          {open === 'b' && grid(b, setB)}
          {bad && <p className="error">끝나는 때가 시작하는 때보다 빠릅니다</p>}
        </Line>
        <Line icon={RepeatIcon}>
          <select value={bare} onChange={(x) => setRule(x.target.value || null)} aria-label="반복">
            <option value="">반복 안 함</option>
            {bare && !options.some(([v]) => v === bare) && <option value={bare}>{ruleText(bare)}</option>}
            {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {rule && <label className="event-check"><span className="grow">끝나는 날 정하기</span><input type="checkbox" checked={!!untilDay} onChange={(x) => { setUntil(x.target.checked ? addDays(a, 90) : null); setOpen(null); }} /></label>}
          {rule && untilDay && <div className="event-when">{dayBtn('u', untilDay, '반복이 끝나는 날')}<span className="dim">까지</span></div>}
          {rule && untilDay && open === 'u' && grid(untilDay, setUntil)}
        </Line>
        <Line icon={CalendarDays}>
          {old ? <p>{old.feed.name}</p> : <select value={feed} onChange={(x) => setFeed(x.target.value)} aria-label="캘린더">{feeds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}
        </Line>
        <Line icon={MapPin}><input value={where} onChange={(x) => setWhere(x.target.value)} placeholder="장소" aria-label="장소" autoComplete="off" /></Line>
        <Line icon={Bell} cls="event-bells">
          {[...bells[kind]].sort((x, y) => x - y).map((n) => (
            <p key={n}><span className="grow">{alarmText(n, allDay)}</span><button type="button" className="icon small" data-t="x" onClick={() => setBells({ ...bells, [kind]: bells[kind].filter((x) => x !== n) })} aria-label={`${alarmText(n, allDay)} 알림 빼기`}><X size={17} /></button></p>
          ))}
          <label className="event-more"><Plus size={16} aria-hidden="true" />
            <select value="" onChange={(x) => x.target.value && setBells({ ...bells, [kind]: [...bells[kind], Number(x.target.value)] })} aria-label="알림 추가">
              <option value="">알림 추가</option>
              {ALARMS[kind].filter((n) => !bells[kind].includes(n)).map((n) => <option key={n} value={n}>{alarmText(n, allDay)}</option>)}
            </select>
          </label>
        </Line>
        <Line icon={AlignLeft}><textarea value={note} onChange={(x) => setNote(x.target.value)} placeholder="메모" aria-label="메모" rows={3} /></Line>
      </div>
      {ask ? (
        <div className="event-bar scope" role="group" aria-label="어디까지 고칠지">
          {rule === was && <button type="button" data-focus disabled={busy} onClick={() => void send('one')}>이번만</button>}
          <button type="button" disabled={busy} onClick={() => void send('rest')}>이후 모두</button>
          <button type="button" disabled={busy} onClick={() => void send('all')}>전체</button>
        </div>
      ) : (
        <div className="event-bar scope">
          <button type="button" onClick={close}>취소</button>
          <button type="submit" disabled={bad || busy} title={page ? undefined : '저장 (Ctrl+S)'}>저장</button>
        </div>
      )}
    </form>
  );
  return <Backdrop close={close}>{form}</Backdrop>;
}
