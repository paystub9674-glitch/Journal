import { Check, ChevronDown, ChevronRight, FolderPlus, Inbox, Plus, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { COLORS, folderOrder, folderPath, isRoot, NOTES, TODO, type ColorId, type Folder, type Note } from '../core/model';
import { insideOf } from '../core/room/bridge';
import { formatWhen, makeReminder, nextDue, repeatLabel } from '../core/reminders';
import {
  acknowledge, addFolder, addKeywords, addTag, canNest, putAway, removeKeyword, setReminder, snooze, tagNotes, useStore
} from '../core/store';
import { whensOf } from '../core/when';
import { AlarmMenu, presets } from './AlarmMenu';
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

/** 본문에서 찾은 때로 알림을 걸 수 있는지. 이미 건 알림이 있으면 그대로 둔다. */
export const offered = (note: Note) => (note.reminder || note.snoozeAt || note.readOnly ? [] : whensOf(note));

export function ReminderMenu({ note, close }: { note: Note; close: () => void }) {
  /** 창을 열 때 본문에 적혀 있던 때. 가장 가까운 것으로 곧바로 걸어 두고 창에서 고칠 수 있게 한다. */
  const [found] = useState(() => offered(note));
  const [set] = useState(() => (found.length ? makeReminder(found[0].at, 'none', undefined, Date.now()) : null));
  const done = useRef(false);
  useEffect(() => {
    if (!set || done.current) return;
    done.current = true;
    void setReminder(note.id, set).then(ensureNotifications);
  }, [note.id, set]);
  return <AlarmMenu note={set && !note.reminder && !done.current ? { ...note, reminder: set } : note} found={found} close={close} />;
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
  return `${formatWhen(due)}${n.reminder && n.reminder.repeat !== 'none' ? ` · ${repeatLabel(n.reminder)}` : ''}`;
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
      .sort((a, b) => (parent === null ? 0 : folderOrder(a, b)))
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
/** @param folder 옮기려는 폴더들. 있으면 메모가 아니라 폴더를 넣을 자리를 고른다 */
export function FolderMenu({ value, folder, onPick }: { value: string | null; folder?: string[]; onPick: (id: string | null) => void }) {
  const folders = useStore((s) => s.meta.folders);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  /** 새 폴더를 만들 자리 */
  const [into, setInto] = useState(NOTES);
  const dark = useStore((s) => s.dark);
  const room = useStore((s) => s.safe.room);
  /** 고른 폴더만 연 화면에서는 그 밖으로 옮기거나 폴더를 만들 수 없다 */
  const within = useMemo(() => room && insideOf(folders, room.folders), [room, folders]);
  const flat = flatFolders(folders).filter(({ f }) => !dark.has(f.id) && (!within || within.has(f.id)) && !folder?.some((id) => !canNest(folders, id, f.id)));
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
        {!room && !folder && <button type="button" className="menu-item" onClick={() => onPick(null)}>
          <Inbox size={17} />
          <span className="grow">Inbox (폴더 없음)</span>
          {value === null && <Check size={16} />}
        </button>}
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
              {!room && <button type="button" className="icon small" onClick={() => { setInto(f.id); box.current?.focus(); }} aria-label={`${f.name} 안에 새 폴더`} title="이 안에 새 폴더"><FolderPlus size={16} /></button>}
            </div>
          );
        })}
      </div>
      {!room && <hr />}
      {!room && <form className="field-row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input ref={box} value={name} onChange={(e) => setName(e.target.value)} placeholder={`‘${folders.find((f) => f.id === into)?.name}’ 안에 새 폴더`} aria-label="새 폴더 이름" />
        <button type="submit" className="icon" disabled={!name.trim()} aria-label="폴더 만들기"><FolderPlus size={18} /></button>
      </form>}
    </div>
  );
}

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
  const chip = (w: string, auto: boolean) => (
    <span className={`chip word${auto ? ' auto' : ''}`} key={w} title={auto ? 'Claude가 붙인 키워드' : undefined}>
      {auto && <Sparkles size={12} aria-label="Claude가 붙임" />}{w}
      {!fixed && <button type="button" onClick={() => void removeKeyword(note.id, w)} aria-label={`키워드 ${w} 빼기`}><X size={13} /></button>}
    </span>
  );
  return (
    <div className="keywords">
      {fixed && !mine.length && !auto.length && <p className="dim">붙인 키워드가 없습니다</p>}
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
  /** 고른 폴더만 연 화면에서는 있는 태그만 붙인다 */
  const room = useStore((s) => !!s.safe.room);
  const [q, setQ] = useState('');
  const live = tags.filter((t) => !t.deleted && t.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const exact = live.some((t) => t.name.toLowerCase() === q.trim().toLowerCase());
  const ids = notes.map((n) => n.id);
  const create = async () => {
    if (!q.trim() || (room && !exact)) return;
    await tagNotes(ids, await addTag(q), true, true);
    setQ('');
  };
  return (
    <div className="menu">
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={room ? '태그 찾기' : '태그 찾기 또는 만들기'} aria-label="태그 이름" />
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
        {q.trim() && !exact && !room && (
          <button type="button" className="menu-item" onClick={() => void create()}><Plus size={16} /> ‘{q.trim()}’ 만들기</button>
        )}
        {!q && !live.length && <p className="dim pad">{room ? '이 폴더의 메모에 붙인 태그가 없습니다. 새 태그는 휴대폰에서 만들 수 있습니다.' : '아직 태그가 없습니다. 이름을 입력해 만드세요.'}</p>}
      </div>
    </div>
  );
}
