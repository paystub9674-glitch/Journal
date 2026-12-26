import { CalendarDays, Check, Link2, Plus, Unlink } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { nameOf } from '../core/calendar';
import { addDays, dayKey, dayOf } from '../core/dates';
import type { FeedEvent } from '../core/ics';
import { allKeywords, type EventLink, type Note } from '../core/model';
import { isTied, tiedNotes, tieKey } from '../core/ties';
import { healTie, tieEvent, untieEvent, useNotes, useStore } from '../core/store';
import { findEvent, useFeedEvents } from '../web/feeds';
import { compareNotes } from './Sidebar';
import { PopButton } from './Popover';

const when = (x: { date: string; time?: string }) =>
  `${dayOf(x.date).toLocaleDateString('ko-KR', { year: x.date.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric', month: 'long', day: 'numeric', weekday: 'short' })}${x.time ? ` ${x.time}` : ''}`;
const plain = (s: string) => s.toLowerCase().normalize('NFC');

/* ---------- 일정 쪽 ---------- */
/** 일정을 볼 때 그 일정에 이어 둔 메모 */
export function LinkedNotes({ e, openNote, write }: { e: FeedEvent; openNote: (id: string) => void; /** 이 일정에 이어진 새 메모를 쓴다 */ write: (e: FeedEvent) => void }) {
  const notes = useNotes();
  const list = useMemo(() => tiedNotes(notes, e), [notes, e]);
  return (
    <div className="event-ties">
      {list.map((n) => (
        <div className="related-row" key={n.id}>
          <button type="button" onClick={() => openNote(n.id)}>{nameOf(n)}</button>
          <button type="button" className="icon small" onClick={() => void untieEvent(n.id, (l) => isTied(e, l))} aria-label={`${nameOf(n)} 이음 끊기`} title="이음 끊기"><Unlink size={15} /></button>
        </div>
      ))}
      <div className="event-tie-add">
        <PopButton label="메모 잇기" className="btn ghost" icon={<><Link2 size={16} /> 메모 잇기</>}>{() => <NotePicker e={e} />}</PopButton>
        <button type="button" className="btn ghost" onClick={() => write(e)} title="이 일정에 이어진 메모를 새로 씁니다"><Plus size={16} /> 새 메모</button>
      </div>
      {e.begin !== undefined && <p className="dim">되풀이되는 일정은 이날 것에만 이어집니다</p>}
    </div>
  );
}

/** 일정에 이을 메모를 찾아 고른다. 다시 누르면 끊는다. */
function NotePicker({ e }: { e: FeedEvent }) {
  const notes = useNotes();
  const [q, setQ] = useState('');
  const words = plain(useDeferredValue(q).trim()).split(/\s+/).filter(Boolean);
  const list = notes.filter((n) => !n.trashed && words.every((w) => plain(`${n.title}\n${n.text}\n${allKeywords(n).join('\n')}`).includes(w))).sort(compareNotes('edited')).slice(0, 40);
  return (
    <div className="menu tie-menu">
      <div className="field-row"><input data-focus value={q} onChange={(x) => setQ(x.target.value)} placeholder="이을 메모 찾기" aria-label="이을 메모 찾기" /></div>
      <div className="menu-scroll">
        {list.map((n) => {
          const on = !!n.events?.some((l) => isTied(e, l));
          return <button type="button" key={n.id} className="menu-item" role="checkbox" aria-checked={on} onClick={() => void (on ? untieEvent(n.id, (l) => isTied(e, l)) : tieEvent(n.id, e))}><span className="grow">{nameOf(n)}</span>{on && <Check size={16} />}</button>;
        })}
        {!list.length && <p className="dim pad">찾는 메모가 없습니다</p>}
      </div>
    </div>
  );
}

/* ---------- 메모 쪽 ---------- */
/** 메모 아래에 적는 이어 둔 일정. 누르면 캘린더에서 그 일정을 연다. */
export function LinkedEvents({ note, open }: { note: Note; open: (l: EventLink) => void }) {
  if (!note.events?.length) return null;
  return (
    <div className="related" role="group" aria-label="이어진 일정">
      <p className="dim">이어진 일정</p>
      {[...note.events].sort((a, b) => a.date.localeCompare(b.date)).map((l) => <Tie key={tieKey(l)} note={note} l={l} open={open} />)}
    </div>
  );
}
function Tie({ note, l, open }: { note: Note; l: EventLink; open: (l: EventLink) => void }) {
  const feeds = useStore((s) => s.feeds);
  /** 캘린더에 있는 지금 모습. undefined: 찾는 중, null: 지워졌거나 이 기기에 없는 캘린더의 것 */
  const [e, setE] = useState<FeedEvent | null>();
  useEffect(() => {
    let on = true;
    void findEvent(l).then((x) => {
      if (!on) return;
      setE(x);
      if (x && !x.wait && x.feed.id === l.feed && x.uid !== l.uid) void healTie(note.id, l, x);
    });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tieKey(l), l.date, feeds]);
  const name = e?.title ?? l.title ?? '일정';
  return (
    <div className="related-row">
      <button type="button" onClick={() => open(l)}><CalendarDays size={15} aria-hidden="true" /> {name} <span className="dim">{when(e ?? l)}{e === null && ' · 캘린더에서 찾지 못했습니다'}</span></button>
      <button type="button" className="icon small" onClick={() => void untieEvent(note.id, (x) => tieKey(x) === tieKey(l))} aria-label={`${name} 이음 끊기`} title="이음 끊기"><Unlink size={15} /></button>
    </div>
  );
}

/** 메모에 이을 일정을 찾아 고른다. 처음에는 가까운 날의 것부터 보여 준다. */
export function EventPicker({ note }: { note: Note }) {
  const today = dayKey(new Date());
  const [q, setQ] = useState('');
  const key = plain(useDeferredValue(q).trim());
  const events = useFeedEvents(addDays(today, key ? -730 : -14), addDays(today, key ? 730 : 60));
  const list = useMemo(() => {
    const far = (e: FeedEvent) => { const d = dayOf(e.date).getTime() - dayOf(today).getTime(); return d < 0 ? -d * 3 : d; };
    return events.filter((e) => !key || plain(`${e.title}\n${e.where ?? ''}`).includes(key)).sort((a, b) => far(a) - far(b) || a.start - b.start).slice(0, 60);
  }, [events, key, today]);
  return (
    <div className="menu tie-menu">
      <div className="field-row"><input data-focus autoFocus value={q} onChange={(x) => setQ(x.target.value)} placeholder="이을 일정 찾기" aria-label="이을 일정 찾기" /></div>
      <div className="menu-scroll">
        {list.map((e) => {
          const on = !!note.events?.some((l) => isTied(e, l));
          return <button type="button" key={e.key} className="menu-item" role="checkbox" aria-checked={on} onClick={() => void (on ? untieEvent(note.id, (l) => isTied(e, l)) : tieEvent(note.id, e))}><span className="grow">{e.title}<small className="dim">{when(e)}</small></span>{on && <Check size={16} />}</button>;
        })}
        {!list.length && <p className="dim pad">{key ? '찾는 일정이 없습니다' : '가까운 날에 일정이 없습니다. 이름으로 찾아 보세요.'}</p>}
      </div>
    </div>
  );
}
