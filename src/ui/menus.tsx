import { Check, FolderPlus, Plus } from 'lucide-react';
import { useState } from 'react';
import { COLORS, type ColorId, type Folder, type Note, type Repeat } from '../core/model';
import { formatWhen, nextDue, REPEAT_LABEL } from '../core/reminders';
import { acknowledge, addFolder, addTag, clearReminder, setReminder, snooze, tagNotes, useStore } from '../core/store';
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
const dateStr = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const timeStr = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

export function ReminderMenu({ note, close }: { note: Note; close: () => void }) {
  const init = new Date(note.reminder?.at ?? atHour(1, 9));
  const [date, setDate] = useState(dateStr(init));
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
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="날짜" />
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
    </div>
  );
}

export const reminderLabel = (n: Note) => {
  const due = nextDue(n);
  if (due === null) return null;
  return `${formatWhen(due)}${n.reminder && n.reminder.repeat !== 'none' ? ` · ${REPEAT_LABEL[n.reminder.repeat]}` : ''}`;
};

/** 부모 아래 자식이 오도록 펼친 폴더 목록 */
export function flatFolders(folders: Folder[]): { f: Folder; depth: number }[] {
  const live = folders.filter((f) => !f.deleted);
  const ids = new Set(live.map((f) => f.id));
  const out: { f: Folder; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    live
      .filter((f) => (f.parentId && ids.has(f.parentId) ? f.parentId : null) === parent)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      .forEach((f) => {
        if (seen.has(f.id)) return;
        seen.add(f.id);
        out.push({ f, depth });
        walk(f.id, depth + 1);
      });
  };
  walk(null, 0);
  // 두 기기에서 서로를 하위로 옮겨 고리가 생긴 폴더도 사라지지 않게 맨 위에 보여준다
  for (const f of live) if (!seen.has(f.id)) { seen.add(f.id); out.push({ f, depth: 0 }); walk(f.id, 1); }
  return out;
}

export function FolderMenu({ value, onPick }: { value: string | null; onPick: (id: string | null) => void }) {
  const folders = useStore((s) => s.meta.folders);
  const [name, setName] = useState('');
  const add = async () => {
    if (name.trim()) onPick(await addFolder(name, null));
  };
  return (
    <div className="menu">
      <div className="menu-scroll">
        <button type="button" className="menu-item" onClick={() => onPick(null)}>
          <span className="grow">폴더 없음</span>
          {value === null && <Check size={16} />}
        </button>
        {flatFolders(folders).map(({ f, depth }) => (
          <button type="button" key={f.id} className="menu-item" style={{ paddingLeft: 12 + depth * 16 }} onClick={() => onPick(f.id)}>
            <span className="grow">{f.name}</span>
            {value === f.id && <Check size={16} />}
          </button>
        ))}
      </div>
      <hr />
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="새 폴더" aria-label="새 폴더 이름" />
        <button type="submit" className="icon" disabled={!name.trim()} aria-label="폴더 만들기"><FolderPlus size={18} /></button>
      </form>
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
