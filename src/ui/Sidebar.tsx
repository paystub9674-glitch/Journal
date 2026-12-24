import {
  Archive, Bell, BookOpen, CalendarDays, ChevronDown, ChevronRight, ClipboardCheck, FileText, Folder as FolderIcon, FolderOpen, FolderPlus, GraduationCap,
  Clock, History, Inbox, ListChecks, ListTree, Lock, MoreVertical, NotebookPen, NotebookText, Plus, Settings as Gear, Sparkles, Tag as TagIcon, Trash2
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { nameOf } from '../core/calendar';
import { COLORS, isRoot, NOTES, placeOf, TODO, type Note } from '../core/model';
import { rankOf } from '../core/rank';
import { nextDue } from '../core/reminders';
import {
  addFolder, addTag, canNest, getState, moveToFolder, nestFolder, putAway, removeFolder, removeTag, renameFolder, renameTag, setColor, setSettings,
  setTrashed, tagNotes, useStore, type SortKey
} from '../core/store';
import { isPending } from '../core/wiki';
import { TABS, type WikiTab } from '../core/wikiDocs';
import { clickSuppressed, installTouchGuard, pressStart, useDrag } from './dnd';
import { flatFolders } from './menus';
import { PopButton } from './Popover';
import { useSuggestions } from './SuggestView';
import { Prompt, useTerm, useTree } from './Terminal';

export type Section =
  | { k: 'inbox' } | { k: 'reminders' } | { k: 'recent' } | { k: 'calendar' } | { k: 'suggest' } | { k: 'archive' } | { k: 'trash' }
  | { k: 'folder'; id: string } | { k: 'tag'; id: string } | { k: 'color'; id: string }
  | { k: 'wiki'; id: WikiTab; doc?: string };
const WIKI_ICONS: Record<WikiTab, typeof Archive> = { records: NotebookPen, wiki: BookOpen, manual: ListTree, check: ClipboardCheck, handover: GraduationCap, history: History };

export const sameSection = (a: Section, b: Section) => a.k === b.k && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');

/** 끌어온 메모를 놓은 곳에 따라 분류한다 */
export function dropNotes(target: string, ids: string[]) {
  const i = target.indexOf(':');
  const kind = i < 0 ? target : target.slice(0, i);
  const id = target.slice(i + 1);
  if (kind === 'folder') void moveToFolder(ids, id);
  else if (kind === 'tag') void tagNotes(ids, id, true);
  else if (kind === 'color') void setColor(ids, id as (typeof COLORS)[number]['id']);
  else if (kind === 'archive') void putAway(ids, true);
  else if (kind === 'trash') void setTrashed(ids, true);
  else if (kind === 'inbox') void moveToFolder(ids, null);
}

export const compareNotes = (sort: SortKey) => (a: Note, b: Note) =>
  sort === 'title' ? (a.title || a.text).localeCompare(b.title || b.text, 'ko', { numeric: true })
  : sort === 'created' ? b.createdAt - a.createdAt
  : sort === 'manual' ? rankOf(b) - rankOf(a) || b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  : b.editedAt - a.editedAt;

/** 폴더 하나에 처음 보여 줄 메모 수 */
const PAGE = 50;
/** 접힌 폴더 위에 끌고 이만큼 머물면 펼친다 */
const HOVER_MS = 650;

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

export function Sidebar({ section, go, openNote, openIds, drop, treeOnly, openSettings }: {
  section: Section;
  go: (s: Section) => void;
  openNote: (id: string) => void;
  /** 편집 중인 메모. 폴더 안에서 표시한다. */
  openIds: string[];
  drop: (target: string, ids: string[]) => void;
  /** 메모 두 개를 띄워 둔 동안에는 폴더를 눌러도 화면을 바꾸지 않고 펼치기만 한다 */
  treeOnly: boolean;
  openSettings: () => void;
}) {
  const notes = useStore((s) => s.notes);
  const meta = useStore((s) => s.meta);
  const sort = useStore((s) => s.settings.sort);
  const openFolders = useStore((s) => s.settings.openFolders);
  const closedGroups = useStore((s) => s.settings.closedGroups);
  const waiting = useStore((s) => s.wiki.files.filter((f) => isPending(f.path)).length);
  const suggestions = useSuggestions().length;
  const over = useDrag((d) => d?.over ?? null);
  const dragging = useDrag((d) => d?.kind ?? null);
  const [adding, setAdding] = useState<{ kind: 'folder'; parent: string } | { kind: 'tag' } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const box = useRef<HTMLElement>(null);
  useEffect(() => installTouchGuard(box.current!), []);
  const term = useTerm();
  useTree(box, term);

  // To Do와 Notes는 처음부터 펼쳐져 있고 접은 것만 기억한다. 나머지 폴더는 펼친 것을 기억한다.
  const opened = useMemo(() => new Set([...openFolders, ...[TODO, NOTES].filter((x) => !closedGroups.includes(x))]), [openFolders, closedGroups]);
  const setFolderOpen = (id: string, on: boolean) => {
    const s = getState().settings;
    const [k, want] = isRoot(id) ? (['closedGroups', !on] as const) : (['openFolders', on] as const);
    if (s[k].includes(id) !== want) void setSettings({ [k]: want ? [...s[k], id] : s[k].filter((x) => x !== id) });
  };
  const groupOpen = (id: string) => !closedGroups.includes(id);
  const toggleGroup = (id: string) => void setSettings({ closedGroups: groupOpen(id) ? [...closedGroups, id] : closedGroups.filter((x) => x !== id) });

  useEffect(() => {
    if (!over?.startsWith('folder:')) return;
    const t = setTimeout(() => setFolderOpen(over.slice(7), true), HOVER_MS);
    return () => clearTimeout(t);
  }, [over]);

  const folders = useMemo(() => flatFolders(meta.folders), [meta.folders]);
  const { count, inside } = useMemo(() => {
    const c: Record<string, number> = { inbox: 0, reminders: 0, archive: 0 };
    const inside = new Map<string, Note[]>();
    const live = new Set(folders.map(({ f }) => f.id));
    const add = (k: string, n = 1) => (c[k] = (c[k] ?? 0) + n);
    for (const n of notes) {
      const place = placeOf(n, live);
      if (place === 'trash') continue;
      if (nextDue(n) !== null || n.firedAt) c.reminders++;
      if (place === 'archive') { c.archive++; continue; }
      if (place === 'inbox') c.inbox++;
      else inside.set(n.folderId!, [...(inside.get(n.folderId!) ?? []), n]);
      for (const t of n.tags) add(t);
      add(`c:${n.color}`);
    }
    const by = compareNotes(sort);
    for (const [id, list] of inside) {
      list.sort(by);
      add(id, list.length);
    }
    // 하위 폴더의 메모까지 센다. 깊은 폴더부터 위로 더한다.
    for (const { f } of [...folders].reverse()) if (f.parentId && c[f.id]) add(f.parentId, c[f.id]);
    return { count: c, inside };
  }, [notes, folders, sort]);

  const item = (s: Section, icon: ReactNode, label: string, drop?: string, badge?: number, depth = 0) => (
    <div className={`side-item${sameSection(section, s) ? ' on' : ''}${drop && over === drop ? ' over' : ''}`} data-drop={drop} data-depth={depth} key={label}>
      <button type="button" className="side-link" onClick={() => !clickSuppressed() && go(s)}>
        {icon}
        <span className="grow">{label}</span>
        {!!badge && <span className="count">{badge}</span>}
      </button>
    </div>
  );
  const group = (id: string, label: string, badge?: number, extra?: ReactNode) => (
    <div className="side-head" data-depth={0}>
      <button type="button" className="side-fold" aria-expanded={groupOpen(id)} onClick={() => toggleGroup(id)}>
        {groupOpen(id) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <span className="grow">{label}</span>
        {!!badge && !groupOpen(id) && <span className="count">{badge}</span>}
      </button>
      {extra}
    </div>
  );

  const hidden = new Set<string>();
  for (const { f } of folders) if (f.parentId && (!opened.has(f.parentId) || hidden.has(f.parentId)) && folders.some((x) => x.f.id === f.parentId)) hidden.add(f.id);
  const tags = meta.tags.filter((t) => !t.deleted).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const usedColors = COLORS.filter((c) => c.id !== 'default' && (count[`c:${c.id}`] || dragging === 'note'));
  const confirmDelete = (text: string, run: () => void) => { if (window.confirm(text)) run(); };
  /** To Do와 Notes는 제목 줄이므로 그 아래 폴더부터 들여쓰기를 센다 */
  const indent = (depth: number) => ({ paddingLeft: Math.min(Math.max(depth - 1, 0), 10) * 14 });

  const noteRows = (folder: string, depth: number) => {
    const list = inside.get(folder) ?? [];
    const max = limits[folder] ?? PAGE;
    return (
      <>
        {list.slice(0, max).map((n) => {
          const name = nameOf(n);
          return (
            <div key={n.id} className={`side-item side-note${openIds.includes(n.id) ? ' on' : ''}`} data-drop={`folder:${folder}`} data-depth={depth} style={indent(depth)}>
              <button type="button" className="side-link" data-drag-ok data-id={n.id} title={name} onClick={() => !clickSuppressed() && openNote(n.id)}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => pressStart(e, { kind: 'note', ids: () => [n.id], label: () => name, accepts: () => true, onDrop: drop })}>
                {n.locked ? <Lock size={14} /> : <FileText size={14} />}
                <span className="grow">{name}</span>
              </button>
            </div>
          );
        })}
        {list.length > max && (
          <div className="side-item side-note" style={indent(depth)} data-depth={depth} data-drop={`folder:${folder}`}>
            <button type="button" className="side-link dim" onClick={() => setLimits({ ...limits, [folder]: max + 200 })}>{list.length - max}개 더 보기</button>
          </div>
        )}
      </>
    );
  };

  /** 폴더를 그린 차례대로, 하위 폴더를 모두 그린 다음에 그 폴더의 메모를 놓는다 */
  const tree: ReactNode[] = [];
  const pendingNotes: { id: string; depth: number }[] = [];
  const closeUntil = (depth: number) => {
    while (pendingNotes.length && pendingNotes.at(-1)!.depth >= depth) {
      const p = pendingNotes.pop()!;
      tree.push(<div key={`n:${p.id}`}>{noteRows(p.id, p.depth + 1)}</div>);
    }
  };
  for (const { f, depth } of folders) {
    if (hidden.has(f.id)) continue;
    closeUntil(depth);
    const on = opened.has(f.id);
    const kids = !!inside.get(f.id)?.length || folders.some((x) => x.f.parentId === f.id);
    const target = `folder:${f.id}`;
    if (isRoot(f.id))
      tree.push(
        <div key={f.id}>
          <div className={`side-head root${section.k === 'folder' && section.id === f.id && !treeOnly ? ' on' : ''}${over === target ? ' over' : ''}`} data-drop={target} data-depth={0}>
            <button type="button" className="twist" aria-label={`${f.name} ${on ? '접기' : '펼치기'}`} aria-expanded={on} onClick={() => setFolderOpen(f.id, !on)}>
              {on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <button type="button" className="side-fold" onClick={() => (clickSuppressed() ? undefined : treeOnly ? setFolderOpen(f.id, !on) : go({ k: 'folder', id: f.id }))}>
              {f.id === TODO ? <ListChecks size={17} /> : <NotebookText size={17} />}
              <span className="grow">{f.name}</span>
              {!!count[f.id] && <span className="count">{count[f.id]}</span>}
            </button>
            <button type="button" className="icon small" onClick={() => { setFolderOpen(f.id, true); setAdding({ kind: 'folder', parent: f.id }); }} data-t="+폴더" aria-label={`${f.name}에 새 폴더`} title="새 폴더"><FolderPlus size={17} /></button>
          </div>
          {adding?.kind === 'folder' && adding.parent === f.id && <NameInput placeholder="폴더 이름" onDone={(v) => { setAdding(null); if (v) void addFolder(v, f.id); }} />}
          {on && !kids && !adding && <p className="side-empty">폴더를 만들고 메모를 끌어다 놓으세요</p>}
        </div>
      );
    else if (renaming === f.id) tree.push(<NameInput key={f.id} initial={f.name} placeholder="폴더 이름" onDone={(v) => { setRenaming(null); if (v) void renameFolder(f.id, v); }} />);
    else
      tree.push(
        <div key={f.id}>
          <div className={`side-item${section.k === 'folder' && section.id === f.id && !treeOnly ? ' on' : ''}${over === target ? ' over' : ''}`} data-drop={target} data-depth={depth} style={indent(depth)}>
            <button type="button" className={`twist${kids ? '' : ' none'}`} aria-label={`${f.name} ${on ? '접기' : '펼치기'}`} aria-expanded={on} tabIndex={kids ? 0 : -1} onClick={() => setFolderOpen(f.id, !on)}>
              {on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <button type="button" className="side-link" data-drag-ok
              onClick={() => {
                if (clickSuppressed()) return;
                if (treeOnly) return setFolderOpen(f.id, !on);
                setFolderOpen(f.id, true);
                go({ k: 'folder', id: f.id });
              }}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => pressStart(e, {
                kind: 'folder', ids: () => [f.id], label: () => f.name,
                accepts: (t) => t.startsWith('folder:') && canNest(getState().meta.folders, f.id, t.slice(7)),
                onDrop: (t) => void nestFolder(f.id, t.slice(7))
              })}>
              {on && kids ? <FolderOpen size={18} /> : <FolderIcon size={18} />}
              <span className="grow">{f.name}</span>
              {!!count[f.id] && <span className="count">{count[f.id]}</span>}
            </button>
            <PopButton label={`${f.name} 폴더 메뉴`} t=".." className="icon small more" icon={<MoreVertical size={16} />}>
              {(close) => (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { close(); setFolderOpen(f.id, true); setAdding({ kind: 'folder', parent: f.id }); }}>하위 폴더 만들기</button>
                  <button type="button" className="menu-item" onClick={() => { close(); setRenaming(f.id); }}>이름 바꾸기</button>
                  <button type="button" className="menu-item" onClick={() => { close(); confirmDelete(`'${f.name}' 폴더를 지울까요? 안에 있는 메모와 하위 폴더는 지워지지 않고 한 단계 위로 올라갑니다.`, () => { void removeFolder(f.id); if (section.k === 'folder' && section.id === f.id) go({ k: 'inbox' }); }); }}>폴더 지우기</button>
                </div>
              )}
            </PopButton>
          </div>
          {adding?.kind === 'folder' && adding.parent === f.id && <NameInput placeholder="하위 폴더 이름" onDone={(v) => { setAdding(null); if (v) void addFolder(v, f.id); }} />}
        </div>
      );
    if (on) pendingNotes.push({ id: f.id, depth });
  }
  closeUntil(0);

  return (
    <nav className="side-scroll" data-drag-scroll aria-label="메모 분류" ref={box}>
      {term && <p className="term-prompt"><Prompt>tree</Prompt></p>}
      {item({ k: 'inbox' }, <Inbox size={19} />, 'Inbox', 'inbox', count.inbox)}
      {item({ k: 'reminders' }, <Bell size={19} />, 'Reminders', undefined, count.reminders)}
      {item({ k: 'recent' }, <Clock size={19} />, 'Recent')}
      {item({ k: 'calendar' }, <CalendarDays size={19} />, '캘린더')}
      {item({ k: 'suggest' }, <Sparkles size={19} />, '제안', undefined, suggestions)}

      {tree}

      {group('tags', 'Tag', tags.length, <button type="button" className="icon small" onClick={() => { if (!groupOpen('tags')) toggleGroup('tags'); setAdding({ kind: 'tag' }); }} data-t="+태그" aria-label="새 태그" title="새 태그"><Plus size={17} /></button>)}
      {(groupOpen('tags') || dragging === 'note') && tags.map((t) =>
        renaming === t.id ? (
          <NameInput key={t.id} initial={t.name} placeholder="태그 이름" onDone={(v) => { setRenaming(null); if (v) void renameTag(t.id, v); }} />
        ) : (
          <div key={t.id} className={`side-item${section.k === 'tag' && section.id === t.id ? ' on' : ''}${over === `tag:${t.id}` ? ' over' : ''}`} data-drop={`tag:${t.id}`} data-depth={1}>
            <button type="button" className="side-link" onClick={() => !clickSuppressed() && go({ k: 'tag', id: t.id })}>
              <TagIcon size={17} />
              <span className="grow">{t.name}</span>
              {!!count[t.id] && <span className="count">{count[t.id]}</span>}
            </button>
            <PopButton label={`${t.name} 태그 메뉴`} t=".." className="icon small more" icon={<MoreVertical size={16} />}>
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

      {group('wiki', 'Wiki', waiting)}
      {groupOpen('wiki') && TABS.map((t) => {
        const I = WIKI_ICONS[t.id];
        return item({ k: 'wiki', id: t.id }, <I size={18} />, t.name, undefined, t.id === 'records' ? waiting : 0, 1);
      })}

      {(usedColors.length > 0 || dragging === 'note') && (
        <>
          <div className="side-head" data-depth={0}><span className="grow">색상</span></div>
          <div className="side-colors" data-depth={1}>
            {(dragging === 'note' ? [COLORS[0], ...usedColors] : usedColors).map((c) => (
              <button type="button" key={c.id} className={`swatch${section.k === 'color' && section.id === c.id ? ' on' : ''}${over === `color:${c.id}` ? ' over' : ''}`} data-color={c.id} data-drop={`color:${c.id}`}
                onClick={() => !clickSuppressed() && go({ k: 'color', id: c.id })} aria-label={`${c.name} 메모`} title={c.name} />
            ))}
          </div>
        </>
      )}

      <hr />
      {item({ k: 'archive' }, <Archive size={19} />, '보관함', 'archive', count.archive)}
      {item({ k: 'trash' }, <Trash2 size={19} />, '휴지통', 'trash')}
      <div className="side-item" data-depth={0}><button type="button" className="side-link" onClick={openSettings}><Gear size={19} /><span className="grow">설정</span></button></div>
    </nav>
  );
}
