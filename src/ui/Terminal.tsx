import { useLayoutEffect, type ReactNode, type RefObject } from 'react';
import type { JSONContent } from '@tiptap/core';
import { folderPath, trashLeft, type Folder, type Note } from '../core/model';
import { nextDue } from '../core/reminders';
import { awayFolder, useStore } from '../core/store';
import { headline } from './NoteView';
import { SnoozeMenu } from './menus';
import { PopButton } from './Popover';

/** 검은 화면에 명령줄 모양으로 보여 주는 테마인지 */
export const useTerm = () => useStore((s) => s.settings.theme === 'terminal');

const p2 = (n: number) => String(n).padStart(2, '0');
export const clock = (t: number) => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
/** 12-24 09:12. 올해가 아니면 연도까지 적는다. */
export const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}-`}${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${clock(t)}`;
};

/** journal:~/Notes/공사$ ls */
export const Prompt = ({ at = '', children }: { at?: ReactNode; children?: ReactNode }) => (
  <><span className="ps">journal:~{at}$ </span><b>{children}</b></>
);
export const pathIn = (folders: Folder[], id: string | null) => {
  const path = folderPath(folders, id);
  return path ? `/${path}` : '/Inbox';
};

const tasks = (doc: JSONContent | null): boolean[] =>
  !doc ? [] : [...(doc.type === 'taskItem' ? [!!doc.attrs?.checked] : []), ...(doc.content ?? []).flatMap(tasks)];

/** 한 줄에 메모 하나. 휴대폰에서는 두 줄 */
export function TermRow({ note, showFolder }: { note: Note; showFolder: boolean }) {
  const meta = useStore((s) => s.meta);
  const list = note.locked ? [] : tasks(note.content);
  const due = nextDue(note);
  const todo = [...(note.todos ?? [])].filter((t) => !t.done).sort((a, b) => a.date.localeCompare(b.date))[0];
  const folder = showFolder || awayFolder(note) ? folderPath(meta.folders, note.folderId) : '';
  const info = [
    note.locked && '잠김',
    note.readOnly && '읽기',
    list.length > 0 && `${list.filter(Boolean).length}/${list.length}`,
    due !== null && `@${stamp(due)}`,
    todo && `할 일 ${todo.date.slice(5)}${todo.time ? ` ${todo.time}` : ''}`,
    note.attachments.length > 0 && `+${note.attachments.length}`,
    ...meta.tags.filter((t) => !t.deleted && note.tags.includes(t.id)).map((t) => `#${t.name}`),
    note.surfaced === 'archive' && !note.trashed && 'Archive에서 나옴',
    folder && `~/${folder}`,
    note.trashed && `${trashLeft(note)}일 뒤 지워짐`
  ].filter(Boolean);
  return (
    <>
      <span className="t-mark" aria-label={note.pinned ? '고정됨' : undefined}>{note.pinned ? '^' : '-'}</span>
      <time>{stamp(note.editedAt)}</time>
      <h3><span>{headline(note).title}</span></h3>
      <span className="t-info">
        {info.length > 0 && <span className="t-more">{info.join(' ')}</span>}
        {note.alert && <span className="t-alert">! {note.alert.count > 1 ? `${note.alert.count}번째` : '오류'}</span>}
        {note.firedAt && <PopButton label="알림 처리" className="t-alert" icon={`! ${stamp(note.firedAt)}`}>{(close) => <SnoozeMenu note={note} close={close} />}</PopButton>}
      </span>
    </>
  );
}

/** 왼쪽 목록의 줄마다 나무 모양 가지를 붙인다. 깊이는 data-depth로 받는다. */
export function useTree(box: RefObject<HTMLElement | null>, on: boolean) {
  useLayoutEffect(() => {
    if (!on || !box.current) return;
    /** 아래쪽에 같은 가지가 더 있는 깊이 */
    const more: boolean[] = [];
    for (const line of [...box.current.querySelectorAll<HTMLElement>('[data-depth]')].reverse()) {
      const depth = Number(line.dataset.depth);
      let s = '';
      for (let k = 0; k < depth; k++) s += more[k] ? '|   ' : '    ';
      line.dataset.tree = `${s}${more[depth] ? '|-- ' : '`-- '}`;
      more.length = depth;
      more[depth] = true;
    }
  });
}

export interface Command { name: string; /** 영문으로 쳐도 되는 이름 */ en?: string; hint?: string; run: () => void }
const plain = (s: string) => s.toLowerCase().replace(/\s+/g, '');
/** 친 말로 시작하는 명령을 앞에, 안에 들어 있는 명령을 뒤에 둔다 */
export function matchCommands(all: Command[], q: string): Command[] {
  const w = plain(q.slice(1));
  if (!w) return all;
  const score = (c: Command) => {
    const names = [c.name, ...(c.en ? [c.en] : [])].map(plain);
    return names.includes(w) ? 0 : names.some((n) => n.startsWith(w)) ? 1 : names.some((n) => n.includes(w)) ? 2 : 3;
  };
  return all.map((c) => [score(c), c] as const).filter(([s]) => s < 3).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}
export function CommandList({ list, at, pick }: { list: Command[]; at: number; pick: (c: Command) => void }) {
  return (
    <div className="finder cmds" role="listbox" aria-label="명령" onMouseDown={(e) => e.preventDefault()}>
      {list.map((c, i) => (
        <button type="button" role="option" aria-selected={i === at} key={c.name} className={`menu-item${i === at ? ' on' : ''}`} ref={i === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => pick(c)}>
          <span className="grow">/{c.name}</span>{c.hint && <span className="dim">{c.hint}</span>}
        </button>
      ))}
      {!list.length && <p className="dim pad">그런 명령이 없습니다</p>}
    </div>
  );
}
