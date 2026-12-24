import { CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight, FolderPlus, Inbox, KeyRound, Plus, Sparkles, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { dayKey, dayOf } from '../core/dates';
import { COLORS, folderPath, isRoot, NOTES, TODO, type ColorId, type Folder, type Note, type Repeat, type Todo } from '../core/model';
import { formatWhen, nextDue, REPEAT_LABEL } from '../core/reminders';
import {
  acknowledge, addFolder, addKeywords, addTag, addTodo, clearReminder, editTodo, putAway, removeKeyword, setReminder, snooze, tagNotes, useStore
} from '../core/store';
import { DateField } from './DateField';
import { ensureNotifications } from './notify';

export function ColorMenu({ value, onPick }: { value: ColorId | null; onPick: (c: ColorId) => void }) {
  return (
    <div className="swatches">
      {COLORS.map((c) => (
        <button type="button" key={c.id} className={`swatch${value === c.id ? ' on' : ''}`} data-color={c.id} onClick={() => onPick(c.id)} aria-label={c.name} title={c.name}>
          {value === c.id && <Check size={16} />}
        </button>
      ))}
    </div>
  );
}

const atHour = (days: number, h: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(h, 0, 0, 0);
  return d.getTime();
};
const nextMonday = () => atHour(((8 - new Date().getDay()) % 7) || 7, 9);
const presets = () =>
  [
    { label: '1시간 뒤', at: Math.ceil((Date.now() + 3600_000) / 60_000) * 60_000 },
    { label: '오늘 저녁', at: atHour(0, 18) },
    { label: '내일 아침', at: atHour(1, 9) },
    { label: '다음 주 월요일', at: nextMonday() }
  ].filter((p) => p.at > Date.now());

const p2 = (n: number) => String(n).padStart(2, '0');
const timeStr = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

export function ReminderMenu({ note, close }: { note: Note; close: () => void }) {
  const [todo, setTodo] = useState(false);
  if (!todo) return <AlarmMenu note={note} close={close} more={() => setTodo(true)} />;
  return (
    <>
      <button type="button" className="menu-back" onClick={() => setTodo(false)}><ChevronLeft size={17} /> 할 일 날짜</button>
      <TodoMenu note={note} />
    </>
  );
}

function AlarmMenu({ note, close, more }: { note: Note; close: () => void; more: () => void }) {
  const init = new Date(note.reminder?.at ?? atHour(1, 9));
  const [date, setDate] = useState(dayKey(init));
  const [time, setTime] = useState(timeStr(init));
  const [repeat, setRepeat] = useState<Repeat>(note.reminder?.repeat ?? 'none');
  const at = new Date(`${date}T${time}`).getTime();
  const past = !(at > Date.now());

  const save = async (when: number) => {
    close();
    await setReminder(note.id, when, repeat);
    await ensureNotifications();
  };
  return (
    <div className="menu reminder-menu">
      {presets().map((p) => (
        <button type="button" key={p.label} className="menu-item" onClick={() => void save(p.at)}>
          <span className="grow">{p.label}</span>
          <span className="dim">{formatWhen(p.at)}</span>
        </button>
      ))}
      <hr />
      <div className="field-row">
        <DateField value={date} onChange={setDate} label="날짜" />
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="시간" />
      </div>
      <select value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)} aria-label="반복">
        {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => (
          <option key={r} value={r}>{REPEAT_LABEL[r]}</option>
        ))}
      </select>
      {past && <p className="warn">지난 시각입니다. 앞으로 올 시각을 골라 주세요.</p>}
      <div className="field-row end">
        {(note.reminder || note.snoozeAt || note.firedAt) && (
          <button type="button" className="btn ghost" onClick={() => { void clearReminder(note.id); close(); }}>알림 지우기</button>
        )}
        <button type="button" className="btn" disabled={past} onClick={() => void save(at)}>저장</button>
      </div>
      <hr />
      <button type="button" className="menu-item" onClick={more}><CalendarPlus size={17} /><span className="grow">Calendar에 할 일로 올리기</span>{!!note.todos?.length && <span className="dim">{note.todos.length}</span>}</button>
    </div>
  );
}

export function SnoozeMenu({ note, close }: { note: Note; close: () => void }) {
  return (
    <div className="menu">
      {presets().map((p) => (
        <button type="button" key={p.label} className="menu-item" onClick={() => { void snooze(note.id, p.at); close(); }}>
          <span className="grow">{p.label}</span>
          <span className="dim">{formatWhen(p.at)}</span>
        </button>
      ))}
      <hr />
      <button type="button" className="menu-item" onClick={() => { void acknowledge(note.id); close(); }}>확인했음</button>
      <button type="button" className="menu-item" onClick={() => { void putAway([note.id]); close(); }}>{note.surfaced === 'folder' ? '확인하고 원래 폴더로' : '확인하고 보관'}</button>
    </div>
  );
}

export const reminderLabel = (n: Note) => {
  const due = nextDue(n);
  if (due === null) return null;
  return `${formatWhen(due)}${n.reminder && n.reminder.repeat !== 'none' ? ` · ${REPEAT_LABEL[n.reminder.repeat]}` : ''}`;
};

/** 부모 아래 자식이 오도록 펼친 폴더 목록. To do와 Notes가 맨 위에 있다. */
export function flatFolders(folders: Folder[]): { f: Folder; depth: number }[] {
  const live = folders.filter((f) => !f.deleted);
  const ids = new Set(live.map((f) => f.id));
  const out: { f: Folder; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    live
      .filter((f) => (f.parentId && ids.has(f.parentId) ? f.parentId : null) === parent)
      .sort((a, b) => (parent === null ? 0 : a.name.localeCompare(b.name, 'ko', { numeric: true })))
      .forEach((f) => {
        if (seen.has(f.id)) return;
        seen.add(f.id);
        out.push({ f, depth });
        walk(f.id, depth + 1);
      });
  };
  walk(null, 0);
  return out;
}

/** 폴더를 계층으로 보여 주고 고르게 한다. 폴더 안에 새 폴더도 만들 수 있다. */
export function FolderMenu({ value, onPick }: { value: string | null; onPick: (id: string | null) => void }) {
  const folders = useStore((s) => s.meta.folders);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  /** 새 폴더를 만들 자리 */
  const [into, setInto] = useState(NOTES);
  const flat = flatFolders(folders);
  // 지금 폴더까지 가는 길만 펼쳐 둔다
  const [open, setOpen] = useState(() => {
    const out = new Set<string>([TODO, NOTES]);
    for (let f = folders.find((x) => x.id === value); f?.parentId && !out.has(f.parentId); f = folders.find((x) => x.id === f!.parentId)) out.add(f.parentId);
    return out;
  });
  const needle = q.trim().toLowerCase();
  const shown = flat.filter(({ f }) => {
    if (needle) return folderPath(folders, f.id).toLowerCase().includes(needle);
    for (let p = f.parentId, k = 0; p && k < 50; p = folders.find((x) => x.id === p)?.parentId ?? null, k++) if (!open.has(p) && flat.some((x) => x.f.id === p)) return false;
    return true;
  });
  const add = async () => {
    if (name.trim()) onPick(await addFolder(name, into));
  };
  const box = useRef<HTMLInputElement>(null);
  return (
    <div className="menu folder-menu">
      {flat.length > 8 && <div className="field-row"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="폴더 찾기" aria-label="폴더 찾기" /></div>}
      <div className="menu-scroll">
        <button type="button" className="menu-item" onClick={() => onPick(null)}>
          <Inbox size={17} />
          <span className="grow">Inbox (폴더 없음)</span>
          {value === null && <Check size={16} />}
        </button>
        {shown.map(({ f, depth }) => {
          const kids = !needle && flat.some((x) => x.f.parentId === f.id);
          return (
            <div key={f.id} className={`menu-tree${into === f.id ? ' into' : ''}${isRoot(f.id) ? ' root' : ''}`} style={{ paddingLeft: needle ? 0 : Math.min(depth, 8) * 14 }}>
              <button type="button" className={`twist${kids ? '' : ' none'}`} tabIndex={kids ? 0 : -1} aria-expanded={open.has(f.id)} aria-label={`${f.name} ${open.has(f.id) ? '접기' : '펼치기'}`}
                onClick={() => setOpen((o) => { const n = new Set(o); if (!n.delete(f.id)) n.add(f.id); return n; })}>
                {open.has(f.id) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
              <button type="button" className="menu-item" onClick={() => onPick(f.id)}>
                <span className="grow">{needle ? folderPath(folders, f.id).replaceAll('/', ' / ') : f.name}</span>
                {value === f.id && <Check size={16} />}
              </button>
              <button type="button" className="icon small" onClick={() => { setInto(f.id); box.current?.focus(); }} aria-label={`${f.name} 안에 새 폴더`} title="이 안에 새 폴더" data-t="+폴더"><FolderPlus size={16} /></button>
            </div>
          );
        })}
      </div>
      <hr />
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input ref={box} value={name} onChange={(e) => setName(e.target.value)} placeholder={`‘${folders.find((f) => f.id === into)?.name}’ 안에 새 폴더`} aria-label="새 폴더 이름" />
        <button type="submit" className="icon" disabled={!name.trim()} aria-label="폴더 만들기"><FolderPlus size={18} /></button>
      </form>
    </div>
  );
}

/** 달력에 올릴 할 일. 시각을 비우면 하루 종일로 본다. */
export function TodoMenu({ note }: { note: Note }) {
  const [date, setDate] = useState(dayKey(new Date()));
  const [time, setTime] = useState('');
  const [text, setText] = useState('');
  const todos = [...(note.todos ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="menu todo-menu">
      {todos.map((t) => (
        <div className="todo-line" key={t.id}>
          <label className="grow">
            <input type="checkbox" checked={t.done} onChange={() => void editTodo(note.id, t.id, { done: !t.done })} />
            <span className={t.done ? 'struck' : ''}>{todoLabel(t)}</span>
          </label>
          <button type="button" className="icon small" onClick={() => void editTodo(note.id, t.id, null)} aria-label="할 일 지우기" title="할 일 지우기" data-t="x"><X size={16} /></button>
        </div>
      ))}
      {todos.length > 0 && <hr />}
      <form onSubmit={(e) => { e.preventDefault(); if (date) { void addTodo(note.id, { date, ...(time ? { time } : {}), text: note.locked ? '' : text.trim() }); setText(''); } }}>
        {!note.locked && <div className="field-row"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="할 일 (비우면 메모 제목)" aria-label="할 일" /></div>}
        <div className="field-row">
          <DateField value={date} onChange={setDate} label="할 날짜" />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="할 시각" />
        </div>
        <div className="field-row end"><span className="grow dim">날짜만 올리고 알림은 울리지 않습니다</span><button type="submit" className="btn" disabled={!date}>올리기</button></div>
      </form>
    </div>
  );
}
export const todoLabel = (t: Todo) => {
  const d = dayOf(t.date);
  return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일${t.time ? ` ${t.time}` : ''}${t.text ? ` · ${t.text}` : ''}`;
};

/** 찾을 때 쓸 말. 쉼표나 Enter로 끊어 넣는다. */
export function Keywords({ note }: { note: Note }) {
  const [v, setV] = useState('');
  const put = (s: string) => {
    if (s.trim()) void addKeywords(note.id, s.split(','));
    setV('');
  };
  const mine = note.keywords ?? [];
  const auto = (note.autoKeywords ?? []).filter((w) => !mine.includes(w));
  const fixed = note.trashed || note.readOnly;
  if (fixed && !mine.length && !auto.length) return null;
  const chip = (w: string, auto: boolean) => (
    <span className={`chip word${auto ? ' auto' : ''}`} key={w} title={auto ? 'Claude가 붙인 키워드' : undefined}>
      {auto && <Sparkles size={12} aria-label="Claude가 붙임" />}{w}
      {!fixed && <button type="button" onClick={() => void removeKeyword(note.id, w)} aria-label={`키워드 ${w} 빼기`}><X size={13} /></button>}
    </span>
  );
  return (
    <div className="keywords">
      <KeyRound size={15} aria-hidden="true" />
      {mine.map((w) => chip(w, false))}
      {auto.map((w) => chip(w, true))}
      {!fixed && (
        <input value={v} placeholder="키워드 추가" aria-label="키워드 추가" enterKeyHint="done" onBlur={() => put(v)}
          onChange={(e) => (/[,，]$/.test(e.target.value) && !(e.nativeEvent as InputEvent).isComposing ? put(e.target.value.slice(0, -1)) : setV(e.target.value))}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); put(v); } }} />
      )}
    </div>
  );
}

export function TagMenu({ notes }: { notes: Note[] }) {
  const tags = useStore((s) => s.meta.tags);
  const [q, setQ] = useState('');
  const live = tags.filter((t) => !t.deleted && t.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const exact = live.some((t) => t.name.toLowerCase() === q.trim().toLowerCase());
  const ids = notes.map((n) => n.id);
  const create = async () => {
    if (!q.trim()) return;
    await tagNotes(ids, await addTag(q), true, true);
    setQ('');
  };
  return (
    <div className="menu">
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="태그 찾기 또는 만들기" aria-label="태그 이름" />
      </form>
      <div className="menu-scroll">
        {live.map((t) => {
          const on = notes.every((n) => n.tags.includes(t.id));
          return (
            <button type="button" key={t.id} className="menu-item" role="checkbox" aria-checked={on} onClick={() => void tagNotes(ids, t.id, !on, true)}>
              <span className="grow">#{t.name}</span>
              {on && <Check size={16} />}
            </button>
          );
        })}
        {q.trim() && !exact && (
          <button type="button" className="menu-item" onClick={() => void create()}><Plus size={16} /> ‘{q.trim()}’ 만들기</button>
        )}
        {!q && !live.length && <p className="dim pad">아직 태그가 없습니다. 이름을 입력해 만드세요.</p>}
      </div>
    </div>
  );
}
