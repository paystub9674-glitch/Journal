import {
  Archive, Bell, BookOpen, ChevronDown, ChevronRight, ClipboardCheck, Folder as FolderIcon, FolderPlus, GraduationCap, History, Lightbulb, ListTree,
  MoreVertical, NotebookPen, Plus, Settings as Gear, Tag as TagIcon, Trash2
} from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { COLORS } from '../core/model';
import { nextDue } from '../core/reminders';
import {
  addFolder, addTag, canNest, getState, moveToFolder, nestFolder, removeFolder, removeTag, renameFolder, renameTag, setArchived, setColor, setTrashed,
  tagNotes, useStore
} from '../core/store';
import { isPending } from '../core/wiki';
import { TABS, type WikiTab } from '../core/wikiDocs';
import { clickSuppressed, pressStart, useDrag } from './dnd';
import { flatFolders } from './menus';
import { PopButton } from './Popover';

export type Section =
  | { k: 'inbox' } | { k: 'reminders' } | { k: 'archive' } | { k: 'trash' }
  | { k: 'folder'; id: string } | { k: 'tag'; id: string } | { k: 'color'; id: string }
  | { k: 'wiki'; id: WikiTab; doc?: string };
const WIKI_ICONS: Record<WikiTab, typeof Archive> = { records: NotebookPen, wiki: BookOpen, manual: ListTree, check: ClipboardCheck, handover: GraduationCap, history: History };

export const sameSection = (a: Section, b: Section) => a.k === b.k && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');

/** 끌어온 메모를 놓은 곳에 따라 분류한다 */
export function dropNotes(target: string, ids: string[]) {
  const i = target.indexOf(':');
  const kind = i < 0 ? target : target.slice(0, i);
  const id = target.slice(i + 1);
  if (kind === 'folder') void moveToFolder(ids, id || null);
  else if (kind === 'tag') void tagNotes(ids, id, true);
  else if (kind === 'color') void setColor(ids, id as (typeof COLORS)[number]['id']);
  else if (kind === 'archive') void setArchived(ids, true);
  else if (kind === 'trash') void setTrashed(ids, true);
  else if (kind === 'inbox') void setArchived(ids, false);
}

function NameInput({ initial = '', placeholder, onDone }: { initial?: string; placeholder: string; onDone: (name: string | null) => void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (x: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(x?.trim() ? x : null);
  };
  return (
    <input className="name-input" autoFocus value={v} placeholder={placeholder} aria-label={placeholder}
      onChange={(e) => setV(e.target.value)} onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') finish(v);
        if (e.key === 'Escape') { e.stopPropagation(); finish(null); }
      }} />
  );
}

export function Sidebar({ section, go, openSettings }: { section: Section; go: (s: Section) => void; openSettings: () => void }) {
  const notes = useStore((s) => s.notes);
  const meta = useStore((s) => s.meta);
  const waiting = useStore((s) => s.wiki.files.filter((f) => isPending(f.path)).length);
  const over = useDrag((d) => d?.over ?? null);
  const dragging = useDrag((d) => d?.kind ?? null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ kind: 'folder'; parent: string | null } | { kind: 'tag' } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const count = useMemo(() => {
    const c: Record<string, number> = { inbox: 0, reminders: 0, archive: 0 };
    for (const n of notes) {
      if (n.trashed) continue;
      if (nextDue(n) !== null || n.firedAt) c.reminders++;
      if (n.archived) { c.archive++; continue; }
      c.inbox++;
      if (n.folderId) c[n.folderId] = (c[n.folderId] ?? 0) + 1;
      for (const t of n.tags) c[t] = (c[t] ?? 0) + 1;
      c[`c:${n.color}`] = (c[`c:${n.color}`] ?? 0) + 1;
    }
    return c;
  }, [notes]);

  const item = (s: Section, icon: ReactNode, label: string, drop?: string, extra?: ReactNode, badge?: number) => (
    <div className={`side-item${sameSection(section, s) ? ' on' : ''}${drop && over === drop ? ' over' : ''}`} data-drop={drop} key={label}>
      <button type="button" className="side-link" onClick={() => !clickSuppressed() && go(s)}>
        {icon}
        <span className="grow">{label}</span>
        {!!badge && <span className="count">{badge}</span>}
      </button>
      {extra}
    </div>
  );

  const folders = flatFolders(meta.folders);
  const hidden = new Set<string>();
  for (const { f } of folders) if (f.parentId && (closed.has(f.parentId) || hidden.has(f.parentId))) hidden.add(f.id);
  const tags = meta.tags.filter((t) => !t.deleted).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const usedColors = COLORS.filter((c) => c.id !== 'default' && (count[`c:${c.id}`] || dragging === 'note'));

  const confirmDelete = (text: string, run: () => void) => { if (window.confirm(text)) run(); };

  return (
    <nav className="side-scroll" aria-label="메모 분류">
      {item({ k: 'inbox' }, <Lightbulb size={19} />, '전체 메모', 'inbox', undefined, count.inbox)}
      {item({ k: 'reminders' }, <Bell size={19} />, '알림', undefined, undefined, count.reminders)}

      <div className="side-head"><span className="grow">업무위키</span></div>
      {TABS.map((t) => {
        const I = WIKI_ICONS[t.id];
        return item({ k: 'wiki', id: t.id }, <I size={18} />, t.name, undefined, undefined, t.id === 'records' ? waiting : 0);
      })}

      <div className="side-head">
        <span className="grow">폴더</span>
        <button type="button" className="icon small" onClick={() => setAdding({ kind: 'folder', parent: null })} aria-label="새 폴더" title="새 폴더"><FolderPlus size={17} /></button>
      </div>
      {dragging && <div className={`side-item ghost${over === 'folder:' ? ' over' : ''}`} data-drop="folder:"><span className="side-link">{dragging === 'folder' ? '맨 위로 옮기기' : '폴더에서 빼기'}</span></div>}
      {folders.map(({ f, depth }) => {
        if (hidden.has(f.id)) return null;
        const kids = folders.some((x) => x.f.parentId === f.id);
        const target = `folder:${f.id}`;
        if (renaming === f.id)
          return <NameInput key={f.id} initial={f.name} placeholder="폴더 이름" onDone={(v) => { setRenaming(null); if (v) void renameFolder(f.id, v); }} />;
        return (
          <div key={f.id}>
            <div className={`side-item${section.k === 'folder' && section.id === f.id ? ' on' : ''}${over === target ? ' over' : ''}`} data-drop={target} style={{ paddingLeft: depth * 16 }}>
              <button type="button" className={`twist${kids ? '' : ' none'}`} aria-label={closed.has(f.id) ? '펼치기' : '접기'} tabIndex={kids ? 0 : -1}
                onClick={() => setClosed((c) => { const n = new Set(c); if (!n.delete(f.id)) n.add(f.id); return n; })}>
                {closed.has(f.id) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
              </button>
              <button type="button" className="side-link" data-drag-ok onClick={() => !clickSuppressed() && go({ k: 'folder', id: f.id })}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => pressStart(e, {
                  kind: 'folder', ids: () => [f.id], label: () => f.name,
                  accepts: (t) => t === 'folder:' || (t.startsWith('folder:') && canNest(getState().meta.folders, f.id, t.slice(7))),
                  onDrop: (t) => void nestFolder(f.id, t.slice(7) || null)
                })}>
                <FolderIcon size={18} />
                <span className="grow">{f.name}</span>
                {!!count[f.id] && <span className="count">{count[f.id]}</span>}
              </button>
              <PopButton label={`${f.name} 폴더 메뉴`} className="icon small more" icon={<MoreVertical size={16} />}>
                {(close) => (
                  <div className="menu">
                    <button type="button" className="menu-item" onClick={() => { close(); setAdding({ kind: 'folder', parent: f.id }); }}>하위 폴더 만들기</button>
                    <button type="button" className="menu-item" onClick={() => { close(); setRenaming(f.id); }}>이름 바꾸기</button>
                    <button type="button" className="menu-item" onClick={() => { close(); confirmDelete(`'${f.name}' 폴더를 지울까요? 안에 있는 메모는 지워지지 않습니다.`, () => { void removeFolder(f.id); if (section.k === 'folder' && section.id === f.id) go({ k: 'inbox' }); }); }}>폴더 지우기</button>
                  </div>
                )}
              </PopButton>
            </div>
            {adding?.kind === 'folder' && adding.parent === f.id && <NameInput placeholder="하위 폴더 이름" onDone={(v) => { setAdding(null); if (v) void addFolder(v, f.id); }} />}
          </div>
        );
      })}
      {adding?.kind === 'folder' && adding.parent === null && <NameInput placeholder="폴더 이름" onDone={(v) => { setAdding(null); if (v) void addFolder(v, null); }} />}
      {!folders.length && !adding && <p className="side-empty">폴더를 만들고 메모를 끌어다 놓으세요</p>}

      <div className="side-head">
        <span className="grow">태그</span>
        <button type="button" className="icon small" onClick={() => setAdding({ kind: 'tag' })} aria-label="새 태그" title="새 태그"><Plus size={17} /></button>
      </div>
      {tags.map((t) =>
        renaming === t.id ? (
          <NameInput key={t.id} initial={t.name} placeholder="태그 이름" onDone={(v) => { setRenaming(null); if (v) void renameTag(t.id, v); }} />
        ) : (
          <div key={t.id} className={`side-item${section.k === 'tag' && section.id === t.id ? ' on' : ''}${over === `tag:${t.id}` ? ' over' : ''}`} data-drop={`tag:${t.id}`}>
            <button type="button" className="side-link" onClick={() => !clickSuppressed() && go({ k: 'tag', id: t.id })}>
              <TagIcon size={17} />
              <span className="grow">{t.name}</span>
              {!!count[t.id] && <span className="count">{count[t.id]}</span>}
            </button>
            <PopButton label={`${t.name} 태그 메뉴`} className="icon small more" icon={<MoreVertical size={16} />}>
              {(close) => (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { close(); setRenaming(t.id); }}>이름 바꾸기</button>
                  <button type="button" className="menu-item" onClick={() => { close(); confirmDelete(`#${t.name} 태그를 지울까요? 메모는 지워지지 않습니다.`, () => { void removeTag(t.id); if (section.k === 'tag' && section.id === t.id) go({ k: 'inbox' }); }); }}>태그 지우기</button>
                </div>
              )}
            </PopButton>
          </div>
        )
      )}
      {adding?.kind === 'tag' && <NameInput placeholder="태그 이름" onDone={(v) => { setAdding(null); if (v) void addTag(v); }} />}

      {(usedColors.length > 0 || dragging === 'note') && (
        <>
          <div className="side-head"><span className="grow">색상</span></div>
          <div className="side-colors">
            {(dragging === 'note' ? [COLORS[0], ...usedColors] : usedColors).map((c) => (
              <button type="button" key={c.id} className={`swatch${section.k === 'color' && section.id === c.id ? ' on' : ''}${over === `color:${c.id}` ? ' over' : ''}`} data-color={c.id} data-drop={`color:${c.id}`}
                onClick={() => !clickSuppressed() && go({ k: 'color', id: c.id })} aria-label={`${c.name} 메모`} title={c.name} />
            ))}
          </div>
        </>
      )}

      <hr />
      {item({ k: 'archive' }, <Archive size={19} />, '보관함', 'archive', undefined, count.archive)}
      {item({ k: 'trash' }, <Trash2 size={19} />, '휴지통', 'trash')}
      <div className="side-item"><button type="button" className="side-link" onClick={openSettings}><Gear size={19} /><span className="grow">설정</span></button></div>
    </nav>
  );
}
