import {
  Archive, Bell, BookHeart, BookOpen, CalendarDays, ChevronDown, ChevronRight, ClipboardCheck, Folder as FolderIcon, FolderOpen, GraduationCap, HardDrive,
  Clock, History, Inbox, ListChecks, ListTree, LockKeyhole, LogIn, LogOut, MoreVertical, NotebookPen, NotebookText, Plus, Settings as Gear, Sparkles, Star, Tag as TagIcon, Trash2, Wallet
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lockWeb, webLock } from '../core/lock';
import { allowed, folderOrder, insideOf, isRoot, NOTES, placeOf, TODO, type Note, type SortKey } from '../core/model';
import { rankOf } from '../core/rank';
import { nextDue } from '../core/reminders';
import {
  addTag, canNest, getState, moveToFolder, orderFolder, putAway, removeTag, renameFolder, renameTag, setSettings,
  setTrashed, tagNotes, useNotes, useStore
} from '../core/store';
import { isPending } from '../core/wiki';
import { TABS, type WikiTab } from '../core/wikiDocs';
import { clickSuppressed, installTouchGuard, useDrag } from './dnd';
import { pickFolder, pressFolder, type FolderPicks } from './folderPick';
import { FolderBar, RemoveFolders } from './app/FolderBar';
import { CalMenu } from './CalMenu';
import { flatFolders } from './menus';
import { PopButton } from './Popover';
import { askLogout } from './logout';
import { useSuggestions } from './SuggestView';
import { SyncItem } from './Sync';
import { useForks } from './useForks';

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

/** 다시 그려도 같은 묶음이 되게 */
const singles = new Map<string, string[]>();
const one = (id: string) => singles.get(id) ?? singles.set(id, [id]).get(id)!;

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

export function Sidebar({ section, go, away, icons, picks, bar, openSettings, openLogin, openPresets, openCalSettings }: {
  section: Section;
  go: (s: Section) => void;
  /** 휴대폰에서 목록이 옆으로 들어가 보이지 않는지 */
  away: boolean;
  /** 가장 좁게 줄여 아이콘만 보이는지 */
  icons: boolean;
  /** 여기서 고른 폴더. bar면 그 폴더에 할 일을 여기 맨 위에 보인다 */
  picks: FolderPicks;
  bar: boolean;
  openSettings: (part?: 'sync' | 'safe') => void;
  openLogin: () => void;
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
  /** 폴더 메뉴에서 지우기를 눌러 안에 든 것을 어떻게 할지 묻는 중 */
  const [dropping, setDropping] = useState<string | null>(null);
  /** 화살표를 눌러 펼친 폴더. 앱을 다시 열거나 휴대폰에서 목록을 닫으면 다시 접혀 있다. */
  const [wide, setWide] = useState<string[]>([]);
  /** 메모나 폴더를 끌어다 대고 있어 잠깐 펼친 폴더 */
  const [peek, setPeek] = useState<string[]>([]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => installTouchGuard(box.current!), []);

  /** 1차 로그인한 화면. Inbox와 Calendar, 허가한 폴더만 보이고 폴더를 고치지 않는다 */
  const room = useStore((s) => !!s.safe.room);
  const may = useMemo(() => (room ? insideOf(meta.folders, allowed(meta)) : null), [room, meta]);
  // To do와 Notes는 처음부터 펼쳐져 있고 접은 것만 기억한다. 나머지 폴더는 접혀 있는 것이 기본이다.
  const opened = useMemo(() => new Set([...wide, ...peek, ...[TODO, NOTES].filter((x) => (may && !may.has(x)) || !closedGroups.includes(x))]), [wide, peek, closedGroups, may]);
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

  const auth = useStore((s) => !!s.auth);
  const forks = useForks().length;
  /** 8.7까지 QR로 모든 메모를 열어 둔 기기도 2차 로그인을 할 수 있게 한다 */
  const lite = useStore((s) => s.safe.lite);
  const folders = useMemo(() => flatFolders(meta.folders), [meta.folders]);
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

  /** 숫자가 있던 자리에 커서를 올리면 그 숫자가 설정 단추로 바뀐다. */
  const more = (n: number | undefined) => <>{!!n && <span className="count">{n}</span>}<MoreVertical size={16} /></>;
  const tally = (n: number | undefined) => !!n && <span className="count">{n}</span>;
  const moreClass = (n: number | undefined) => `icon small more${n ? ' has' : ''}`;
  /** 이름이 보이지 않을 때 커서를 올리면 알려 준다 */
  const tip = (name: string) => (icons ? name : undefined);
  const item = (s: Section, icon: ReactNode, label: string, drop?: string, badge?: number) => (
    <div className={`side-item${sameSection(section, s) ? ' on' : ''}${drop && over === drop ? ' over' : ''}`} data-drop={drop} key={label}>
      <button type="button" className="side-link" title={tip(label)} onClick={() => !clickSuppressed() && go(s)}>
        {icon}
        <span className="grow">{label}</span>
        {!!badge && <span className="count">{badge}</span>}
      </button>
    </div>
  );
  const group = (id: string, label: string, badge?: number, extra?: ReactNode) => (
    <div className="side-head">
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

  const seen = folders.filter(({ f }) => !hidden.has(f.id)).map(({ f }) => f.id);
  const tree: ReactNode[] = [];
  for (const { f, depth } of folders) {
    if (hidden.has(f.id) || (may && !may.has(f.id))) continue;
    const on = opened.has(f.id);
    const kids = folders.some((x) => x.f.parentId === f.id);
    const target = `folder:${f.id}`;
    if (isRoot(f.id))
      tree.push(
        <div key={f.id}>
          <div className={`side-head root${section.k === 'folder' && section.id === f.id ? ' on' : ''}${over === target ? ' over' : ''}`} data-drop={target}>
            <button type="button" className="twist" aria-label={`${f.name} ${on ? '접기' : '펼치기'}`} aria-expanded={on} onClick={() => setFolderOpen(f.id, !on)}>
              {on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <button type="button" className="side-fold" title={tip(f.name)} onClick={(e) => !clickSuppressed() && !pickFolder(e, f.id, seen, picks) && go({ k: 'folder', id: f.id })}>
              {f.id === TODO ? <ListChecks size={17} /> : <NotebookText size={17} />}
              <span className="grow">{f.name}</span>
              {!!count[f.id] && <span className="count">{count[f.id]}</span>}
            </button>
          </div>
          {on && !kids && !room && <p className="side-empty" title={`${f.name}를 누르면 폴더를 추가할 수 있습니다`}>폴더가 없습니다</p>}
        </div>
      );
    else if (renaming === f.id) tree.push(<NameInput key={f.id} initial={f.name} placeholder="폴더 이름" onDone={(v) => { setRenaming(null); if (v) void renameFolder(f.id, v); }} />);
    else
      tree.push(
        <div key={f.id}>
          <div className={`side-item${section.k === 'folder' && section.id === f.id ? ' on' : ''}${picks.ids.has(f.id) ? ' picked' : ''}${over === target ? ' over' : ''}${edge && near === f.id ? ` drop-${edge}` : ''}`} data-drop={target} data-order={on && kids ? 'up' : 'both'} style={indent(depth)}>
            <button type="button" className={`twist${kids ? '' : ' none'}`} aria-label={`${f.name} ${on ? '접기' : '펼치기'}`} aria-expanded={on} tabIndex={kids ? 0 : -1} onClick={() => setFolderOpen(f.id, !on)}>
              {on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <button type="button" className="side-link" title={tip(f.name)} data-drag-ok
              onClick={(e) => !clickSuppressed() && !(!room && pickFolder(e, f.id, seen, picks)) && go({ k: 'folder', id: f.id })}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => !room && pressFolder(e, f.id, f.name, picks)}>
              {on && kids ? <FolderOpen size={18} /> : <FolderIcon size={18} />}
              <span className="grow">{f.name}</span>
            </button>
            {room ? tally(count[f.id]) : <PopButton label={`${f.name} 폴더 메뉴`} className={moreClass(count[f.id])} icon={more(count[f.id])} shut={() => setDropping(null)}>
              {(close) => dropping === f.id ? <RemoveFolders ids={one(f.id)} done={close} /> : (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { close(); setRenaming(f.id); }}>이름 바꾸기</button>
                  {([[-1, '한 칸 위로'], [1, '한 칸 아래로']] as const).map(([d, label]) => {
                    const to = beside(f.id, d);
                    return <button type="button" key={label} className="menu-item" disabled={!to} onClick={() => { close(); if (to) void orderFolder(f.id, to, d > 0); }}>{label}</button>;
                  })}
                  <button type="button" className="menu-item" onClick={() => setDropping(f.id)}>폴더 지우기</button>
                </div>
              )}
            </PopButton>}
          </div>
        </div>
      );
  }

  /** 맨 아래의 로그인과 로그아웃. 2차 로그인을 마치면 같은 자리가 로그아웃이 된다 */
  const door = (
    <>
      {(!auth || lite) && <div className="side-item"><button type="button" className="side-link" title={tip('2차 로그인')} onClick={openLogin}><LogIn size={19} /><span className="grow">2차 로그인</span></button></div>}
      {auth && <div className="side-item"><button type="button" className="side-link" title={tip('로그아웃')} onClick={() => void askLogout()}><LogOut size={19} /><span className="grow">로그아웃</span></button></div>}
    </>
  );
  if (room)
    return (
      <nav className="side-scroll" data-drag-scroll aria-label="메모 분류" ref={box}>
        {item({ k: 'inbox' }, <Inbox size={19} />, 'Inbox', 'inbox', count.inbox)}
        {item({ k: 'calendar' }, <CalendarDays size={19} />, 'Calendar')}
        {section.k === 'calendar' && <CalMenu done={() => go({ k: 'calendar' })} edit={openPresets} openSettings={openCalSettings} />}
        {tree}
        <hr />
        {door}
      </nav>
    );
  return (
    <nav className="side-scroll" data-drag-scroll aria-label="메모 분류" ref={box}>
      {bar && <FolderBar side ids={[...picks.ids]} clear={() => picks.set(new Set())} />}
      {item({ k: 'inbox' }, <Inbox size={19} />, 'Inbox', 'inbox', count.inbox)}
      {item({ k: 'reminders' }, <Bell size={19} />, 'Reminders', undefined, count.reminders)}
      {item({ k: 'favourite' }, <Star size={19} />, 'Favourite', undefined, count.favourite)}
      {item({ k: 'recent' }, <Clock size={19} />, 'Recent')}
      {item({ k: 'calendar' }, <CalendarDays size={19} />, 'Calendar', 'calendar')}
      {section.k === 'calendar' && <CalMenu done={() => go({ k: 'calendar' })} edit={openPresets} openSettings={openCalSettings} />}
      {!lite && item({ k: 'suggest' }, <Sparkles size={19} />, 'Proposal', undefined, suggestions)}

      {tree}

      {group('tags', 'Tag', tags.length, <button type="button" className="icon small" onClick={() => { if (!groupOpen('tags')) toggleGroup('tags'); setAdding(true); }} aria-label="새 태그" title="새 태그"><Plus size={17} /></button>)}
      {(groupOpen('tags') || dragging === 'note') && tags.map((t) =>
        renaming === t.id ? (
          <NameInput key={t.id} initial={t.name} placeholder="태그 이름" onDone={(v) => { setRenaming(null); if (v) void renameTag(t.id, v); }} />
        ) : (
          <div key={t.id} className={`side-item${section.k === 'tag' && section.id === t.id ? ' on' : ''}${over === `tag:${t.id}` ? ' over' : ''}`} data-drop={`tag:${t.id}`}>
            <button type="button" className="side-link" title={tip(`#${t.name}`)} onClick={() => !clickSuppressed() && go({ k: 'tag', id: t.id })}>
              <TagIcon size={17} />
              <span className="grow">{t.name}</span>
            </button>
            <PopButton label={`${t.name} 태그 메뉴`} className={moreClass(count[t.id])} icon={more(count[t.id])}>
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
      {adding && <NameInput placeholder="태그 이름" onDone={(v) => { setAdding(false); if (v) void addTag(v); }} />}

      {group('diary', 'Diary')}
      {groupOpen('diary') && item({ k: 'diary' }, <BookHeart size={18} />, '일기', undefined)}
      {groupOpen('diary') && item({ k: 'ledger' }, <Wallet size={18} />, '가계부', undefined)}

      {!lite && group('wiki', 'Wiki', waiting)}
      {!lite && groupOpen('wiki') && TABS.map((t) => {
        const I = WIKI_ICONS[t.id];
        return item({ k: 'wiki', id: t.id }, <I size={18} />, t.name, undefined, t.id === 'records' ? waiting : 0);
      })}

      <hr />
      {!lite && item({ k: 'drive' }, <HardDrive size={19} />, 'Drive', 'drive')}
      {item({ k: 'archive' }, <Archive size={19} />, 'Archive', 'archive', count.archive)}
      {item({ k: 'trash' }, <Trash2 size={19} />, 'Deleted', 'trash')}
      <SyncItem openSettings={openSettings} />
      {webLock() && <div className="side-item"><button type="button" className="side-link" title={tip('잠그기')} onClick={() => lockWeb()}><LockKeyhole size={19} /><span className="grow">잠그기</span></button></div>}
      <div className="side-item"><button type="button" className="side-link" title={tip('Setting')} onClick={() => openSettings()}><Gear size={19} /><span className="grow">Setting</span>{forks > 0 && <span className="count" title={`겹친 글 ${forks}개`} aria-label={`겹친 글 ${forks}개`}>{forks}</span>}</button></div>
      {door}
    </nav>
  );
}
