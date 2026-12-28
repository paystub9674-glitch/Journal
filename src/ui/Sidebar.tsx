import {
  Archive, Bell, BookHeart, BookOpen, CalendarDays, ChevronDown, ChevronRight, ClipboardCheck, Folder as FolderIcon, FolderOpen, GraduationCap, HardDrive,
  Clock, History, Inbox, ListChecks, ListTree, LockKeyhole, MoreVertical, NotebookPen, NotebookText, Plug, Plus, Settings as Gear, Sparkles, Star, Tag as TagIcon, Trash2, Wallet
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lockWeb, webLock } from '../core/lock';
import { folderOrder, isRoot, NOTES, placeOf, TODO, type Note, type SortKey } from '../core/model';
import { rankOf } from '../core/rank';
import { nextDue } from '../core/reminders';
import {
  addTag, canNest, getState, moveToFolder, nestFolder, orderFolder, putAway, removeFolder, removeTag, renameFolder, renameTag, setSettings,
  setTrashed, tagNotes, useNotes, useStore
} from '../core/store';
import { isPending } from '../core/wiki';
import { TABS, type WikiTab } from '../core/wikiDocs';
import { clickSuppressed, installTouchGuard, pressStart, useDrag } from './dnd';
import { CalMenu } from './CalMenu';
import { flatFolders } from './menus';
import { PopButton } from './Popover';
import { useSuggestions } from './SuggestView';
import { SyncItem } from './Sync';
import { Prompt, useTerm, useTree } from './Terminal';

export type Section =
  | { k: 'inbox' } | { k: 'reminders' } | { k: 'favourite' } | { k: 'recent' } | { k: 'calendar' } | { k: 'suggest' } | { k: 'archive' } | { k: 'trash' }
  | { k: 'folder'; id: string } | { k: 'tag'; id: string } | { k: 'diary' } | { k: 'ledger' }
  | { k: 'wiki'; id: WikiTab; doc?: string } | { k: 'drive'; path?: string };
const WIKI_ICONS: Record<WikiTab, typeof Archive> = { records: NotebookPen, wiki: BookOpen, manual: ListTree, check: ClipboardCheck, handover: GraduationCap, history: History };

export const sectionKey = (s: Section) => ('id' in s ? `${s.k}:${s.id}` : s.k);
export const sameSection = (a: Section, b: Section) => a.k === b.k && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');

/** 끌어온 메모를 놓은 곳에 따라 분류한다 */
export function dropNotes(target: string, ids: string[]) {
  const i = target.indexOf(':');
  const kind = i < 0 ? target : target.slice(0, i);
  const id = target.slice(i + 1);
  if (kind === 'folder') void moveToFolder(ids, id);
  else if (kind === 'tag') void tagNotes(ids, id, true);
  else if (kind === 'archive') void putAway(ids, true);
  else if (kind === 'trash') void setTrashed(ids, true);
  else if (kind === 'inbox') void moveToFolder(ids, null);
}

export const compareNotes = (sort: SortKey) => (a: Note, b: Note) =>
  sort === 'title' ? (a.title || a.text).localeCompare(b.title || b.text, 'ko', { numeric: true })
  : sort === 'created' ? b.createdAt - a.createdAt
  : sort === 'manual' ? rankOf(b) - rankOf(a) || b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  : b.editedAt - a.editedAt;

/** 접힌 폴더 위에 끌고 이만큼 머물면 잠깐 펼친다 */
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

export function Sidebar({ section, go, away, icons, openSettings, openClaude, openPresets, openCalSettings }: {
  section: Section;
  go: (s: Section) => void;
  /** 휴대폰에서 목록이 옆으로 들어가 보이지 않는지 */
  away: boolean;
  /** 가장 좁게 줄여 아이콘만 보이는지 */
  icons: boolean;
  openSettings: (part?: 'sync' | 'safe') => void;
  openClaude: () => void;
  openPresets: () => void;
  openCalSettings: () => void;
}) {
  const notes = useNotes();
  const meta = useStore((s) => s.meta);
  const closedGroups = useStore((s) => s.settings.closedGroups);
  const waiting = useStore((s) => s.wiki.files.filter((f) => isPending(f.path)).length);
  /** Claude가 찾은 제안과, 시킨 일 가운데 확인해야 하는 것 */
  const suggestions = useSuggestions().length + notes.reduce((k, n) => k + (n.trashed ? 0 : (n.asked?.filter((a) => a.want).length ?? 0)), 0);
  const over = useDrag((d) => d?.over ?? null);
  const dragging = useDrag((d) => d?.kind ?? null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** 화살표를 눌러 펼친 폴더. 앱을 다시 열거나 휴대폰에서 목록을 닫으면 다시 접혀 있다. */
  const [wide, setWide] = useState<string[]>([]);
  /** 메모나 폴더를 끌어다 대고 있어 잠깐 펼친 폴더 */
  const [peek, setPeek] = useState<string[]>([]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => installTouchGuard(box.current!), []);
  const term = useTerm();
  useTree(box, term);

  // To do와 Notes는 처음부터 펼쳐져 있고 접은 것만 기억한다. 나머지 폴더는 접혀 있는 것이 기본이다.
  const opened = useMemo(() => new Set([...wide, ...peek, ...[TODO, NOTES].filter((x) => !closedGroups.includes(x))]), [wide, peek, closedGroups]);
  const setFolderOpen = (id: string, on: boolean) => {
    if (isRoot(id)) {
      const have = getState().settings.closedGroups;
      if (have.includes(id) === on) void setSettings({ closedGroups: on ? have.filter((x) => x !== id) : [...have, id] });
    // 접으면 그 안의 폴더도 모두 접는다
    } else setWide((w) => (on ? [...new Set([...w, id])] : w.filter((x) => canNest(getState().meta.folders, id, x))));
  };
  useEffect(() => { if (away) setWide([]); }, [away]);
  const groupOpen = (id: string) => !closedGroups.includes(id);
  const toggleGroup = (id: string) => void setSettings({ closedGroups: groupOpen(id) ? [...closedGroups, id] : closedGroups.filter((x) => x !== id) });

  /** 끌어다 댄 폴더. 줄의 끝을 가리키면 그 폴더가 놓인 자리로 본다. */
  const [, near, edge] = /^(?:folder|order):([^:]+)(?::(up|down))?$/.exec(over ?? '') ?? [];
  useEffect(() => {
    if (!dragging) return setPeek([]);
    if (!over) return;
    // 가리킨 폴더와 그 위의 폴더만 펼쳐 두고, 앞서 잠깐 펼친 것은 다시 접는다
    const t = setTimeout(() => {
      const all = getState().meta.folders;
      const chain: string[] = [];
      for (let id = edge ? all.find((f) => f.id === near)?.parentId : near; id && chain.length < 20; id = all.find((f) => f.id === id)?.parentId) chain.push(id);
      setPeek((p) => (p.join() === chain.join() ? p : chain));
    }, HOVER_MS);
    return () => clearTimeout(t);
  }, [over, near, edge, dragging]);

  const dark = useStore((s) => s.dark);
  const hide = useStore((s) => s.hide);
  const lite = useStore((s) => s.safe.lite);
  const auth = useStore((s) => !!s.auth);
  /** 고른 폴더만 연 화면에서는 폴더와 태그를 고치지 않는다 */
  const room = useStore((s) => !!s.safe.room);
  const folders = useMemo(() => flatFolders(meta.folders).filter(({ f }) => !dark.has(f.id)), [meta.folders, dark]);
  const count = useMemo(() => {
    const c: Record<string, number> = { inbox: 0, reminders: 0, archive: 0, favourite: 0 };
    const live = new Set(folders.map(({ f }) => f.id));
    const add = (k: string) => (c[k] = (c[k] ?? 0) + 1);
    for (const n of notes) {
      const place = placeOf(n, live);
      if (place === 'trash') continue;
      if (nextDue(n) !== null || n.firedAt) c.reminders++;
      if (n.fav) c.favourite++;
      if (place === 'inbox') c.inbox++;
      // 폴더에 있는 메모도 보관한 것이다
      else if (place !== 'diary') c.archive++;
      // 그 폴더에 바로 든 메모만 센다. 하위 폴더와 그 안의 메모는 세지 않는다.
      if (place === 'folder') add(n.folderId!);
      for (const t of n.tags) add(t);
    }
    return c;
  }, [notes, folders]);

  /** 숫자가 있던 자리에 커서를 올리면 그 숫자가 설정 단추로 바뀐다. 터미널 화면은 이름 옆에 숫자를, 그 옆에 단추를 적는다. */
  const more = (n: number | undefined) => (term ? <MoreVertical size={16} /> : <>{!!n && <span className="count">{n}</span>}<MoreVertical size={16} /></>);
  const tally = (n: number | undefined) => !term && !!n && <span className="count">{n}</span>;
  const moreClass = (n: number | undefined) => `icon small more${n && !term ? ' has' : ''}`;
  /** 이름이 보이지 않을 때 커서를 올리면 알려 준다 */
  const tip = (name: string) => (icons ? name : undefined);
  const item = (s: Section, icon: ReactNode, label: string, drop?: string, badge?: number, depth = 0) => (
    <div className={`side-item${sameSection(section, s) ? ' on' : ''}${drop && over === drop ? ' over' : ''}`} data-drop={drop} data-depth={depth} key={label}>
      <button type="button" className="side-link" title={tip(label)} onClick={() => !clickSuppressed() && go(s)}>
        {icon}
        <span className="grow">{label}</span>
        {!!badge && <span className="count">{badge}</span>}
      </button>
    </div>
  );
  const group = (id: string, label: string, badge?: number, extra?: ReactNode) => (
    <div className="side-head" data-depth={0}>
      <button type="button" className="side-fold" title={tip(label)} aria-expanded={groupOpen(id)} onClick={() => toggleGroup(id)}>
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
  const confirmDelete = (text: string, run: () => void) => { if (window.confirm(text)) run(); };
  /** To do와 Notes는 제목 줄이므로 그 아래 폴더부터 들여쓰기를 센다 */
  const indent = (depth: number) => ({ paddingLeft: Math.min(Math.max(depth - 1, 0), 10) * 14 });

  /** 같은 자리에서 바로 위(-1)나 아래(1)에 있는 폴더 */
  const beside = (id: string, d: number) => {
    const row = folders.filter((x) => x.f.parentId === folders.find((y) => y.f.id === id)?.f.parentId).map((x) => x.f).sort(folderOrder);
    return row[row.findIndex((f) => f.id === id) + d]?.id;
  };

  const tree: ReactNode[] = [];
  for (const { f, depth } of folders) {
    if (hidden.has(f.id)) continue;
    const on = opened.has(f.id);
    const kids = folders.some((x) => x.f.parentId === f.id);
    const target = `folder:${f.id}`;
    if (isRoot(f.id))
      tree.push(
        <div key={f.id}>
          <div className={`side-head root${section.k === 'folder' && section.id === f.id ? ' on' : ''}${over === target ? ' over' : ''}`} data-drop={target} data-depth={0}>
            <button type="button" className="twist" aria-label={`${f.name} ${on ? '접기' : '펼치기'}`} aria-expanded={on} onClick={() => setFolderOpen(f.id, !on)}>
              {on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <button type="button" className="side-fold" title={tip(f.name)} onClick={() => !clickSuppressed() && go({ k: 'folder', id: f.id })}>
              {f.id === TODO ? <ListChecks size={17} /> : <NotebookText size={17} />}
              <span className="grow">{f.name}</span>
              {!!count[f.id] && <span className="count">{count[f.id]}</span>}
            </button>
          </div>
          {on && !kids && <p className="side-empty" title={room ? undefined : `${f.name}를 누르면 폴더를 추가할 수 있습니다`}>폴더가 없습니다</p>}
        </div>
      );
    else if (renaming === f.id) tree.push(<NameInput key={f.id} initial={f.name} placeholder="폴더 이름" onDone={(v) => { setRenaming(null); if (v) void renameFolder(f.id, v); }} />);
    else
      tree.push(
        <div key={f.id}>
          <div className={`side-item${section.k === 'folder' && section.id === f.id ? ' on' : ''}${over === target ? ' over' : ''}${edge && near === f.id ? ` drop-${edge}` : ''}`} data-drop={target} data-order={on && kids ? 'up' : 'both'} data-depth={depth} style={indent(depth)}>
            <button type="button" className={`twist${kids ? '' : ' none'}`} aria-label={`${f.name} ${on ? '접기' : '펼치기'}`} aria-expanded={on} tabIndex={kids ? 0 : -1} onClick={() => setFolderOpen(f.id, !on)}>
              {on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <button type="button" className="side-link" title={tip(f.name)} data-drag-ok
              onClick={() => !clickSuppressed() && go({ k: 'folder', id: f.id })}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => !room && pressStart(e, {
                kind: 'folder', ids: () => [f.id], label: () => f.name,
                accepts: (t) => {
                  const all = getState().meta.folders;
                  const [kind, id] = t.split(':');
                  return kind === 'folder' ? canNest(all, f.id, id) : kind === 'order' && id !== f.id && canNest(all, f.id, all.find((x) => x.id === id)?.parentId ?? null);
                },
                onDrop: (t) => {
                  const [kind, id, half] = t.split(':');
                  void (kind === 'order' ? orderFolder(f.id, id, half === 'down') : nestFolder(f.id, id));
                }
              })}>
              {on && kids ? <FolderOpen size={18} /> : <FolderIcon size={18} />}
              <span className="grow">{f.name}</span>
              {term && !!count[f.id] && <span className="count">{count[f.id]}</span>}
            </button>
            {room ? tally(count[f.id]) : <PopButton label={`${f.name} 폴더 메뉴`} t=".." className={moreClass(count[f.id])} icon={more(count[f.id])}>
              {(close) => (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { close(); setRenaming(f.id); }}>이름 바꾸기</button>
                  {([[-1, '한 칸 위로'], [1, '한 칸 아래로']] as const).map(([d, label]) => {
                    const to = beside(f.id, d);
                    return <button type="button" key={label} className="menu-item" disabled={!to} onClick={() => { close(); if (to) void orderFolder(f.id, to, d > 0); }}>{label}</button>;
                  })}
                  <button type="button" className="menu-item" onClick={() => { close(); confirmDelete(`'${f.name}' 폴더를 지울까요? 안에 있는 메모와 하위 폴더는 지워지지 않고 한 단계 위로 올라갑니다.`, () => { void removeFolder(f.id); if (section.k === 'folder' && section.id === f.id) go({ k: 'inbox' }); }); }}>폴더 지우기</button>
                </div>
              )}
            </PopButton>}
          </div>
        </div>
      );
  }

  return (
    <nav className="side-scroll" data-drag-scroll aria-label="메모 분류" ref={box}>
      {term && <p className="term-prompt"><Prompt>tree</Prompt></p>}
      {item({ k: 'inbox' }, <Inbox size={19} />, 'Inbox', 'inbox', count.inbox)}
      {item({ k: 'reminders' }, <Bell size={19} />, 'Reminders', undefined, count.reminders)}
      {item({ k: 'favourite' }, <Star size={19} />, 'Favourite', undefined, count.favourite)}
      {item({ k: 'recent' }, <Clock size={19} />, 'Recent')}
      {item({ k: 'calendar' }, <CalendarDays size={19} />, 'Calendar', 'calendar')}
      {section.k === 'calendar' && <CalMenu done={() => go({ k: 'calendar' })} edit={openPresets} openSettings={openCalSettings} />}
      {!lite && item({ k: 'suggest' }, <Sparkles size={19} />, 'Proposal', undefined, suggestions)}

      {tree}

      {(!room || tags.length > 0) && group('tags', 'Tag', tags.length, !room && <button type="button" className="icon small" onClick={() => { if (!groupOpen('tags')) toggleGroup('tags'); setAdding(true); }} data-t="+" aria-label="새 태그" title="새 태그"><Plus size={17} /></button>)}
      {(groupOpen('tags') || dragging === 'note') && tags.map((t) =>
        renaming === t.id ? (
          <NameInput key={t.id} initial={t.name} placeholder="태그 이름" onDone={(v) => { setRenaming(null); if (v) void renameTag(t.id, v); }} />
        ) : (
          <div key={t.id} className={`side-item${section.k === 'tag' && section.id === t.id ? ' on' : ''}${over === `tag:${t.id}` ? ' over' : ''}`} data-drop={`tag:${t.id}`} data-depth={1}>
            <button type="button" className="side-link" title={tip(`#${t.name}`)} onClick={() => !clickSuppressed() && go({ k: 'tag', id: t.id })}>
              <TagIcon size={17} />
              <span className="grow">{t.name}</span>
              {term && !!count[t.id] && <span className="count">{count[t.id]}</span>}
            </button>
            {room ? tally(count[t.id]) : <PopButton label={`${t.name} 태그 메뉴`} t=".." className={moreClass(count[t.id])} icon={more(count[t.id])}>
              {(close) => (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { close(); setRenaming(t.id); }}>이름 바꾸기</button>
                  <button type="button" className="menu-item" onClick={() => { close(); confirmDelete(`#${t.name} 태그를 지울까요? 메모는 지워지지 않습니다.`, () => { void removeTag(t.id); if (section.k === 'tag' && section.id === t.id) go({ k: 'inbox' }); }); }}>태그 지우기</button>
                </div>
              )}
            </PopButton>}
          </div>
        )
      )}
      {adding && <NameInput placeholder="태그 이름" onDone={(v) => { setAdding(false); if (v) void addTag(v); }} />}

      {!hide?.diary && group('diary', 'Diary')}
      {!hide?.diary && groupOpen('diary') && item({ k: 'diary' }, <BookHeart size={18} />, '일기', undefined, 0, 1)}
      {!hide?.diary && groupOpen('diary') && item({ k: 'ledger' }, <Wallet size={18} />, '가계부', undefined, 0, 1)}

      {!lite && group('wiki', 'Wiki', waiting)}
      {!lite && groupOpen('wiki') && TABS.map((t) => {
        const I = WIKI_ICONS[t.id];
        return item({ k: 'wiki', id: t.id }, <I size={18} />, t.name, undefined, t.id === 'records' ? waiting : 0, 1);
      })}

      <hr />
      {!lite && item({ k: 'drive' }, <HardDrive size={19} />, 'Drive', 'drive')}
      {item({ k: 'archive' }, <Archive size={19} />, 'Archive', 'archive', count.archive)}
      {item({ k: 'trash' }, <Trash2 size={19} />, 'Deleted', 'trash')}
      <SyncItem openSettings={openSettings} />
      {webLock() && <div className="side-item" data-depth={0}><button type="button" className="side-link" title={tip('잠그기')} onClick={() => lockWeb()}><LockKeyhole size={19} /><span className="grow">잠그기</span></button></div>}
      <div className="side-item" data-depth={0}><button type="button" className="side-link" title={tip('Setting')} onClick={() => openSettings()}><Gear size={19} /><span className="grow">Setting</span></button></div>
      {auth && !room && <div className="side-item" data-depth={0}><button type="button" className="side-link" title={tip('클로드 연결')} onClick={openClaude}><Plug size={19} /><span className="grow">클로드 연결</span>{!lite && <span className="count">켜짐</span>}</button></div>}
    </nav>
  );
}
