import { App as CapApp } from '@capacitor/app';
import {
  Archive, ArchiveRestore, ArrowUpDown, Bell, Brush, CloudOff, Columns2, Folder, ImagePlus, LayoutGrid, ListChecks, Menu as Burger, Palette, PanelRightClose,
  PanelRightOpen, Pin,
  Plus, RefreshCw, Rows3, Search, Tag, Trash2, TriangleAlert, X
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { editors } from '../editor/current';
import { NoteEditor, type StartWith } from '../editor/NoteEditor';
import { allKeywords, COLORS, derivedText, placeOf, TRASH_DAYS, uid, type Note } from '../core/model';
import { dayKey } from '../core/dates';
import { passes, sameFilter, toggleFilter, withChildren, type Filter } from '../core/filter';
import { isNative } from '../core/native';
import { nextDue } from '../core/reminders';
import {
  addNote, deleteForever, moveToFolder, onToast, placeNotes, putAway, setAlertHandler, setColor, setFiredHandler, setOpenHandler, setPinned, setSearchHandler, setSettings, setTrashed,
  syncNow, takeOut, toast, useStore, type SortKey, type Toast, type ViewMode
} from '../core/store';
import { entries, searchDocs } from '../core/wikiDocs';
import { sheetKind } from '../sheet/kind';
import { CalendarView } from './CalendarView';
import { clickSuppressed, installTouchGuard, marqueeStart, pressStart, useDrag } from './dnd';
import { Finder, FilterChips } from './Finder';
import { ColorMenu, FolderMenu, TagMenu } from './menus';
import { announceAlerts, announceFired } from './notify';
import { NoteCard, NoteRow } from './NoteView';
import { PopButton } from './Popover';
import { Settings } from './Settings';
import { compareNotes, dropNotes, Sidebar, type Section } from './Sidebar';
import { SuggestView } from './SuggestView';
import { RecordPopup, WikiHits, WikiPane, type WikiNav } from './Wiki';

const VIEWS: [ViewMode, typeof LayoutGrid, string][] = [
  ['cards', LayoutGrid, '카드형'],
  ['list', Rows3, '목록형'],
  ['split', Columns2, '목록과 본문 나란히']
];
interface Open { id: string; isNew: boolean; startWith?: StartWith }
/** 목록 말고 따로 만든 화면 */
const OWN = ['wiki', 'calendar', 'suggest'];
const SORTS: Record<SortKey, string> = { edited: '최근 수정순', created: '최근 작성순', title: '제목순', manual: '사용자 지정' };

/** Recent에 보여 줄 메모 수 */
const RECENT = 200;
/** 고친 날에 따라 나눈다 */
function recentGroups(list: Note[]): { title: string; notes: Note[] }[] {
  const ago = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days); return dayKey(d); };
  const steps: [string, string][] = [[ago(0), '오늘'], [ago(1), '어제'], [ago(7), '지난 7일'], [ago(30), '지난 30일'], ['', '그 이전']];
  const out = steps.map(([, title]) => ({ title, notes: [] as Note[] }));
  for (const n of list) out[steps.findIndex(([from]) => dayKey(new Date(n.editedAt)) >= from)].notes.push(n);
  return out.filter((g) => g.notes.length);
}

const useMedia = (q: string) => {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const l = matchMedia(q);
    const f = () => setM(l.matches);
    l.addEventListener('change', f);
    return () => l.removeEventListener('change', f);
  }, [q]);
  return m;
};

export function App() {
  const s = useStore((x) => x);
  const { notes, meta, settings } = s;
  const phone = useMedia('(max-width: 760px)');
  const wide = useMedia('(min-width: 900px)');
  const [section, setSection] = useState<Section>({ k: 'inbox' });
  const [q, setQ] = useState('');
  /** 찾기에서 고른 조건 */
  const [filters, setFilters] = useState<Filter[]>([]);
  /** 조건을 고르는 창이 열려 있는지. 검색어를 적으면 보이지 않는다. */
  const [finding, setFinding] = useState(false);
  const searchBox = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /** 열어 둔 메모. 두 칸이면 나란히 띄운다. */
  const [panes, setPanes] = useState<(Open | null)[]>([null]);
  /** 마지막으로 만진 칸 */
  const [active, setActive] = useState(0);
  /** 두 메모를 띄워 둔 채 잠시 목록을 보는 중 */
  const [browse, setBrowse] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [showSide, setShowSide] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [record, setRecord] = useState<string | null>(null);

  /** 찾는 중이면 어느 화면에서든 찾기 결과를 보여 준다 */
  const searching = !!q.trim() || filters.length > 0;
  const wiki = section.k === 'wiki' && !searching ? section : null;
  const own = OWN.includes(section.k) && !searching;
  const stopSearch = () => {
    setQ('');
    setFilters([]);
    setFinding(false);
  };
  const view: ViewMode = (phone || own) && settings.view === 'split' ? 'list' : settings.view;
  const pair = wide && panes.length === 2;
  /** 메모 두 개가 화면에 나란히 보이는지 */
  const dual = pair && !browse && !searching;
  const open = pair ? null : (panes[active] ?? panes[0]);

  const show = (id: string, extra: Partial<Open> = {}, at?: number) => {
    const next: Open = { id, isNew: false, ...extra };
    setBrowse(false);
    if (panes.length < 2 && at === undefined) {
      setActive(0);
      return setPanes([next]);
    }
    const two = [panes[0], panes[1] ?? null];
    const have = two.findIndex((x) => x?.id === id);
    if (panes.length < 2 && have >= 0) return;
    if (have >= 0 && (at === undefined || at === have)) return setActive(have);
    // 놓을 칸을 정하지 않았으면 빈 칸에, 없으면 마지막으로 만진 칸에 연다
    const empty = two.indexOf(null);
    const i = at ?? (wide && empty >= 0 ? empty : active);
    // 다른 칸에 있던 메모를 끌어 옮기면 두 칸을 맞바꾼다
    if (have >= 0) two[have] = two[i];
    two[i] = have >= 0 ? panes[have] : next;
    setPanes(two);
    setActive(i);
  };
  const showRef = useRef(show);
  showRef.current = show;
  const openNote = useCallback((id: string) => showRef.current(id), []);
  const closePane = (i: number) => {
    setPanes([pair ? panes[1 - i] : null]);
    setActive(0);
    setBrowse(false);
  };
  const close = () => closePane(active);

  useEffect(() => {
    let n = 0;
    onToast((t) => {
      const id = ++n;
      setToasts([{ ...t, id }]);
      setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 6000);
    });
    setOpenHandler(openNote);
    setSearchHandler((text) => {
      setPanes([null]);
      setQ(text);
    });
    setFiredHandler((f) => announceFired(f, openNote));
    setAlertHandler((f) => announceAlerts(f, openNote));
  }, [openNote]);

  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const f = () => {
      const on = settings.theme === 'dark' || (settings.theme === 'system' && dark.matches);
      document.documentElement.dataset.theme = on ? 'dark' : 'light';
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', on ? '#171b1a' : '#f4f6f5');
    };
    f();
    dark.addEventListener('change', f);
    return () => dark.removeEventListener('change', f);
  }, [settings.theme]);

  const go = useCallback((x: Section) => {
    setSection(x);
    setPicked(new Set());
    setDrawer(false);
    stopSearch();
    setBrowse(true);
  }, []);

  /** 뒤로 가기: 맨 위에 떠 있는 것부터 하나씩 닫는다. 닫을 것이 없으면 false */
  const back = useRef<(esc: boolean) => boolean>(() => false);
  back.current = (esc) => {
    if (document.querySelector('.popover')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else if (document.querySelector('.sheet')) document.querySelector<HTMLElement>('.sheet-bar .icon')!.click();
    else if (document.querySelector('.versions')) document.querySelector<HTMLElement>('.versions .editor-top .icon')!.click();
    else if (document.querySelector('.find-bar')) document.querySelector<HTMLElement>('.find-bar .icon:last-child')!.click();
    else if (document.querySelector('.record-pop')) document.querySelector<HTMLElement>('.record-pop .editor-foot .btn:last-child')!.click();
    else if (showSettings) setShowSettings(false);
    else if (dual ? !esc : open && view !== 'split') close();
    else if (drawer) setDrawer(false);
    else if (finding && !q) setFinding(false);
    else if (picked.size) setPicked(new Set());
    else if (q) setQ('');
    else if (filters.length) setFilters([]);
    else if (wiki?.doc && phone) setSection({ k: 'wiki', id: wiki.id });
    else if (pair && !dual && !esc) setBrowse(false);
    else return false;
    return true;
  };
  useEffect(() => {
    // 편집기가 Esc를 먼저 처리해 defaultPrevented가 되므로 그 값으로 가리지 않는다. 한글 조합 취소는 제외한다.
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && e.isTrusted && !e.isComposing && back.current(true);
    window.addEventListener('keydown', esc);
    if (isNative)
      void CapApp.addListener('backButton', () => {
        if (back.current(false)) return;
        setSection((x) => {
          if (x.k === 'inbox') void CapApp.minimizeApp();
          return { k: 'inbox' };
        });
      });
    return () => window.removeEventListener('keydown', esc);
  }, []);

  useEffect(() => {
    if (!finding) return;
    const out = (e: PointerEvent) => !searchBox.current?.contains(e.target as Node) && setFinding(false);
    window.addEventListener('pointerdown', out, true);
    return () => window.removeEventListener('pointerdown', out, true);
  }, [finding]);

  const groups = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const needle = words.length > 0 || filters.length > 0;
    const pass = passes(filters, meta.folders);
    const folderSet = section.k === 'folder' ? withChildren(meta.folders, section.id) : null;
    const tagNames = new Map(meta.tags.filter((t) => !t.deleted).map((t) => [t.id, `#${t.name.toLowerCase()}`]));
    const live = new Set(meta.folders.filter((f) => !f.deleted).map((f) => f.id));
    const inSection = (n: Note) => {
      if (needle) {
        if (section.k === 'trash' ? !n.trashed : n.trashed) return false;
        if (!pass(n)) return false;
        const read = `${allKeywords(n).join('\n')}\n${derivedText(n)}`.toLowerCase();
        return words.every(
          (w) => n.title.toLowerCase().includes(w) || n.text.toLowerCase().includes(w) || read.includes(w) || n.tags.some((t) => tagNames.get(t)?.includes(w))
        );
      }
      if (n.trashed) return section.k === 'trash';
      switch (section.k) {
        case 'trash': return false;
        case 'archive': return n.archived;
        case 'reminders': return nextDue(n) !== null || n.firedAt !== null;
        case 'folder': return !!n.folderId && folderSet!.has(n.folderId) && (n.archived || (!n.surfaced && !n.pinned));
        case 'recent': return true;
        case 'tag': return n.tags.includes(section.id);
        case 'color': return n.color === section.id && !n.archived;
        default: return placeOf(n, live) === 'inbox';
      }
    };
    const list = notes.filter(inSection).sort(compareNotes(settings.sort));
    if (section.k === 'trash') return [{ title: '', notes: list }];
    if (section.k === 'archive' && !needle) return [{ title: '', notes: list }];
    if (section.k === 'reminders' && !needle) {
      const due = list.filter((n) => nextDue(n) !== null && !n.firedAt).sort((a, b) => nextDue(a)! - nextDue(b)!);
      return [
        { title: '확인할 알림', notes: list.filter((n) => n.firedAt).sort((a, b) => b.firedAt! - a.firedAt!) },
        { title: '예정', notes: due }
      ].filter((g) => g.notes.length);
    }
    if (section.k === 'recent' && !needle) return recentGroups(list.sort(compareNotes('edited')).slice(0, RECENT));
    const pinned = list.filter((n) => n.pinned && !n.archived);
    const fired = list.filter((n) => n.firedAt && !n.pinned && !n.archived).sort((a, b) => b.firedAt! - a.firedAt!);
    const rest = list.filter((n) => !n.firedAt && !n.pinned && !n.archived);
    const arch = list.filter((n) => n.archived);
    const g = [
      { title: '고정됨', notes: pinned },
      { title: '알림이 온 메모', notes: fired },
      { title: fired.length || pinned.length || arch.length ? '메모' : '', notes: rest },
      { title: '보관됨', notes: arch }
    ];
    return g.filter((x) => x.notes.length);
  }, [notes, meta, section, q, filters, settings.sort]);

  const words = useMemo(() => q.trim().toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const found = useMemo(() => {
    if (!words.length || filters.length || section.k === 'trash') return null;
    const docs = searchDocs(s.wiki.files, words);
    // 메모에서 나온 기록은 메모로 찾아지므로, 웹이나 대화창에서 남긴 기록만 더한다
    const recs = entries(s.wiki.files, notes).filter((r) => !r.note && words.every((w) => `${r.title}\n${r.body}\n${r.category}`.toLowerCase().includes(w)));
    return docs.length || recs.length ? { docs, recs } : null;
  }, [s.wiki.files, notes, words, filters, section.k]);

  const total = groups.reduce((n, g) => n + g.notes.length, 0);
  const shown = open && notes.find((n) => n.id === open.id);
  const beside = wide && open ? () => { setPanes([open, null]); setActive(1); setBrowse(false); } : undefined;

  const create = async (startWith: StartWith) => {
    const n = await addNote({
      folderId: section.k === 'folder' ? section.id : null,
      tags: section.k === 'tag' ? [section.id] : [],
      ...(section.k === 'color' ? { color: section.id as Note['color'] } : {})
    });
    if (['archive', 'trash', 'reminders', ...OWN].includes(section.k)) setSection({ k: 'inbox' });
    stopSearch();
    show(n.id, { isNew: true, startWith });
  };
  const createTodo = async (date: string) => {
    const n = await addNote({ todos: [{ id: uid(), date, text: '', done: false }] });
    show(n.id, { isNew: true, startWith: 'text' });
  };
  const drop = (t: string, ids: string[]) => {
    const list = groups.flatMap((g) => g.notes.map((n) => n.id));
    if (t.startsWith('pane:')) show(ids[0], {}, Number(t.slice(5)));
    else if (t.startsWith('place:')) {
      const [, anchor, half] = t.split(':');
      void placeNotes(list.filter((id) => ids.includes(id)), anchor, half === 'down', list);
    } else dropNotes(t, ids);
    setPicked(new Set());
    setDrawer(false);
  };

  /** Shift로 범위를 고를 때 시작하는 메모와, 그때 이미 골라 둔 것 */
  const anchor = useRef<{ id: string; base: Set<string> } | null>(null);
  const click = (e: React.MouseEvent, id: string) => {
    if (clickSuppressed()) return;
    if (e.shiftKey) {
      // 마지막으로 누른 메모부터 이 메모까지. 다시 Shift를 누르고 고르면 범위를 고쳐 잡는다.
      const order = groups.flatMap((g) => g.notes.map((n) => n.id));
      const from = order.indexOf(anchor.current?.id ?? id);
      const [a, b] = [from < 0 ? order.indexOf(id) : from, order.indexOf(id)];
      if (from < 0) anchor.current = null;
      anchor.current ??= { id, base: picked };
      setPicked(new Set([...(picked.size ? anchor.current.base : []), ...order.slice(Math.min(a, b), Math.max(a, b) + 1)]));
    } else if (picked.size || e.ctrlKey || e.metaKey) {
      const next = new Set(picked);
      if (!next.delete(id)) next.add(id);
      anchor.current = { id, base: next };
      setPicked(next);
    } else {
      anchor.current = { id, base: new Set() };
      show(id);
      if (pair) stopSearch();
    }
  };
  /** 메모를 끌어 순서를 바꿀 수 있는 목록인지 */
  const movable = settings.sort === 'manual' && !['reminders', 'trash', 'recent'].includes(section.k);
  const press = (e: React.PointerEvent, n: Note) => {
    // Ctrl이나 Shift를 누르고 끌면 옮기기가 아니라 영역 고르기다
    if (e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    const ids = () => (picked.has(n.id) ? [...picked] : [n.id]);
    pressStart(e, {
      kind: 'note',
      ids,
      label: () => (ids().length > 1 ? `메모 ${ids().length}개` : n.title || n.text.split('\n')[0].slice(0, 30) || '메모'),
      onHold: () => {
        const next = new Set(picked).add(n.id);
        anchor.current = { id: n.id, base: next };
        setPicked(next);
      },
      onStart: () => {
        // 순서를 바꾸는 중에는 폴더 목록이 메모를 가리지 않게 하고, 왼쪽 끝으로 끌었을 때만 연다
        if (!phone) setShowSide(true);
        else if (!movable) setDrawer(true);
      },
      onMove: (x) => { if (phone && movable && x < 28) setDrawer(true); },
      accepts: (t) => {
        if (!t.startsWith('place:')) return true;
        const anchor = t.split(':')[1];
        const g = groups.find((x) => x.notes.some((m) => m.id === n.id));
        // 고정한 메모와 고정하지 않은 메모는 따로 모이므로 같은 묶음 안에서만 옮긴다
        return movable && !ids().includes(anchor) && !!g?.notes.some((m) => m.id === anchor);
      },
      onDrop: drop
    });
  };

  const marquee = (e: React.PointerEvent) => {
    const pane = e.currentTarget as HTMLElement;
    // 목록 위에 뜬 작은 창에서 누른 것도 여기로 올라온다
    const box = pane.contains(e.target as Node) && pane.querySelector<HTMLElement>('.notes');
    const base = e.ctrlKey || e.metaKey || e.shiftKey ? picked : new Set<string>();
    if (box)
      marqueeStart(e, box, {
        onHits: (ids) => {
          const next = new Set([...base, ...ids]);
          if (ids.length) anchor.current = { id: ids[ids.length - 1], base: next };
          setPicked(next);
        },
        onEmpty: () => setPicked(new Set())
      });
  };

  /** 화면에 떠 있는 메모. 두 개가 떠 있으면 마지막으로 만진 것 */
  const here = dual ? panes[active] : shown ? open : null;
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    // 한글 자판에서도 같은 자리의 글쇠로 알아본다
    const k = /^Key([A-Z])$/.exec(e.code)?.[1].toLowerCase() ?? e.key.toLowerCase();
    if (e.shiftKey || e.metaKey || !(e.ctrlKey && !e.altKey ? ['d', 'e', 'n', 'f'] : e.altKey && !e.ctrlKey ? ['n'] : []).includes(k)) return;
    // 설정이나 도면이 위에 떠 있거나 위키 문서를 고치는 중에는 메모를 건드리지 않는다
    const busy = !!document.querySelector('.settings, .sheet, .versions, .doc-edit');
    if (busy && k === 'f') return;
    e.preventDefault();
    e.stopPropagation();
    if (busy || e.repeat) return;
    if (k === 'n') {
      setPicked(new Set());
      return void create('text');
    }
    if (k === 'f') {
      if (here && editors.get(here.id)?.find()) return;
      if (here && !dual && view !== 'split') close();
      setDrawer(false);
      const box = searchBox.current?.querySelector('input');
      return void setTimeout(() => { box?.focus(); box?.select(); });
    }
    const ids = picked.size && !dual && (view === 'split' || !here) ? [...picked] : here ? [here.id] : [];
    const list = notes.filter((n) => ids.includes(n.id));
    if (!list.length) return toast('노트를 열거나 고른 다음 눌러 주세요');
    if (list.some((n) => n.trashed)) return toast('휴지통에 있는 노트입니다');
    const act = () => (k === 'd' ? setTrashed(ids, true) : list.every((n) => n.archived) ? takeOut(ids) : putAway(ids));
    if (picked.size && ids[0] !== here?.id) {
      void act();
      return setPicked(new Set());
    }
    const editor = editors.get(ids[0]);
    if (editor) void editor.leave(act);
    else void act().then(close);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, []);

  const heading =
    q.trim() ? `‘${q.trim()}’ 찾기`
    : filters.length ? '찾은 메모'
    : section.k === 'folder' ? (meta.folders.find((f) => f.id === section.id)?.name ?? '폴더')
    : section.k === 'tag' ? `#${meta.tags.find((t) => t.id === section.id)?.name ?? ''}`
    : section.k === 'color' ? `${COLORS.find((c) => c.id === section.id)?.name} 메모`
    : { inbox: 'Inbox', reminders: 'Reminders', recent: 'Recent', calendar: '캘린더', suggest: '제안', archive: '보관함', trash: '휴지통', wiki: 'Wiki' }[section.k];

  const trash = section.k === 'trash';
  const canCreate = !trash && section.k !== 'archive' && !own;
  const goWiki = (n: WikiNav) => go({ k: 'wiki', id: n.tab, doc: n.doc });
  const showFolder = section.k !== 'folder' || searching;
  const editor = (o: Open, n: Note, i: number, inline: boolean) => (
    <NoteEditor key={n.id} note={n} isNew={o.isNew} startWith={o.startWith} onClose={() => closePane(i)} inline={inline} openNote={openNote} onBeside={beside} phone={phone} />
  );

  const listing = (
    <NoteList groups={groups} view={view} picked={picked} active={view === 'split' ? open?.id : undefined} click={click} press={press} showFolder={showFolder} movable={movable} resetKey={`${JSON.stringify([section, filters])}${q}`}
      extra={found && <WikiHits hits={found.docs} records={found.recs} words={words} go={goWiki} openRecord={setRecord} />} />
  );

  return (
    <div className={`app${showSide ? '' : ' no-side'}`}>
      <header className="topbar">
        <button type="button" className="icon" onClick={() => (phone ? setDrawer(true) : setShowSide(!showSide))} aria-label="메뉴" title="메뉴"><Burger size={22} /></button>
        <div className="search-box" ref={searchBox}>
          <label className="search">
            <Search size={18} />
            <input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFinding(true)} onClick={() => setFinding(true)} placeholder="Search" aria-label="Search" enterKeyHint="search" autoComplete="off" />
            {searching && <button type="button" className="icon small" onClick={() => { if (q) setQ(''); else setFilters([]); setFinding(false); }} aria-label="찾기 지우기"><X size={16} /></button>}
          </label>
          {finding && !q && (
            <Finder meta={meta} filters={filters} pick={(f) => {
              setFilters(toggleFilter(filters, f));
              setFinding(false);
              // 휴대폰에서는 자판이 결과를 가리지 않게 내린다
              if (phone) (document.activeElement as HTMLElement | null)?.blur();
            }} />
          )}
        </div>
        {pair && !dual && <button type="button" className="btn ghost" onClick={() => { setBrowse(false); stopSearch(); }}><Columns2 size={17} /> 두 메모로 돌아가기</button>}
        {!own && !dual && <div className="view-switch" role="group" aria-label="보기 방식">
          {VIEWS.filter(([v]) => !(phone && v === 'split')).map(([v, I, label]) => (
            <button type="button" key={v} className={`icon${view === v ? ' on' : ''}`} onClick={() => void setSettings({ view: v })} aria-pressed={view === v} aria-label={label} title={label}><I size={19} /></button>
          ))}
        </div>}
        {!own && (section.k !== 'recent' || searching) && <PopButton label="정렬" icon={<ArrowUpDown size={19} />}>
          {(close) => (
            <div className="menu">
              {(Object.keys(SORTS) as SortKey[]).map((k) => (
                <button type="button" key={k} className={`menu-item${settings.sort === k ? ' on' : ''}`} onClick={() => { void setSettings({ sort: k }); close(); }}>{SORTS[k]}</button>
              ))}
            </div>
          )}
        </PopButton>}
        <SyncButton openSettings={() => setShowSettings(true)} />
        {own && section.k === 'calendar' && !phone && !dual && (
          <button type="button" className="icon" onClick={() => void setSettings({ calSide: !settings.calSide })} aria-pressed={settings.calSide} aria-label={settings.calSide ? '이날 할 일 접기' : '이날 할 일 펼치기'} title={settings.calSide ? '이날 할 일 접기' : '이날 할 일 펼치기'}>
            {settings.calSide ? <PanelRightClose size={20} /> : <PanelRightOpen size={20} />}
          </button>
        )}
      </header>

      {phone && <div className={`scrim${drawer ? ' show' : ''}`} onClick={() => setDrawer(false)} />}
      <aside className={`side${phone ? ' drawer' : ''}${drawer ? ' open' : ''}`} inert={phone && !drawer}>
        <Sidebar section={section} go={go} openNote={(id) => { show(id); setDrawer(false); setPicked(new Set()); }} openIds={panes.flatMap((x) => (x ? [x.id] : []))} drop={drop} treeOnly={dual} openSettings={() => { setShowSettings(true); setDrawer(false); }} />
      </aside>

      {dual ? (
        <main className="main dual">
          {panes.map((o, i) => {
            const n = o && notes.find((x) => x.id === o.id);
            return (
              <DropPane key={i} index={i} on={active === i} touch={() => setActive(i)}>
                {n ? editor(o, n, i, true) : <PickNote notes={notes} skip={panes[1 - i]?.id} pick={(id) => show(id, {}, i)} close={() => closePane(i)} />}
              </DropPane>
            );
          })}
        </main>
      ) : own && section.k === 'calendar' ? (
        <CalendarView phone={phone} openNote={openNote} create={(d) => void createTodo(d)} />
      ) : own && section.k === 'suggest' ? (
        <SuggestView openNote={openNote} openSettings={() => setShowSettings(true)} />
      ) : wiki ? (
        <main className={`main wiki${phone || wiki.id === 'records' ? '' : ' split'}`}>
          <WikiPane nav={{ tab: wiki.id, doc: wiki.doc }} go={goWiki} phone={phone} openNote={openNote} openSettings={() => setShowSettings(true)} />
        </main>
      ) : (
      <main className={`main ${view}`}>
        <div className="list-pane pickable" onPointerDown={marquee}>
          {picked.size > 0 ? (
            <SelectionBar ids={[...picked]} trash={trash} clear={() => setPicked(new Set())} />
          ) : (
            <div className="head">
              <h1>{heading}</h1>
              <span className="count">{total}</span>
              <span className="grow" />
              {trash && total > 0 && (
                <button type="button" className="btn ghost" onClick={() => window.confirm(`휴지통의 메모 ${total}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`) && void deleteForever(groups[0].notes.map((n) => n.id))}>휴지통 비우기</button>
              )}
              {canCreate && !phone && (
                <div className="create">
                  <button type="button" className="btn" onClick={() => void create('text')} title={isNative || matchMedia('(display-mode: standalone)').matches ? 'Ctrl+N' : 'Alt+N'}><Plus size={18} /> 새 메모</button>
                  <button type="button" className="icon" onClick={() => void create('checklist')} aria-label="새 체크리스트" title="새 체크리스트"><ListChecks size={20} /></button>
                  <button type="button" className="icon" onClick={() => void create('draw')} aria-label="새 그림" title="새 그림"><Brush size={20} /></button>
                  <button type="button" className="icon" onClick={() => void create('photo')} aria-label="새 사진 메모" title="새 사진 메모"><ImagePlus size={20} /></button>
                </div>
              )}
            </div>
          )}
          {filters.length > 0 && <FilterChips meta={meta} filters={filters} remove={(f) => setFilters(filters.filter((x) => !sameFilter(x, f)))} more={() => { setQ(''); setFinding(true); }} />}
          {trash && total > 0 && <p className="dim pane-note">휴지통에 넣은 지 {TRASH_DAYS}일이 지난 메모는 완전히 지워집니다</p>}
          {s.ready && total === 0 && !found ? <Empty section={section} q={searching} none={!notes.some((n) => !n.trashed)} /> : listing}
        </div>
        {view === 'split' && (
          <div className="edit-pane" data-drop={beside && 'pane:1'}>
            {shown ? editor(open, shown, active, true) : <p className="edit-empty">왼쪽에서 메모를 고르세요</p>}
          </div>
        )}
      </main>
      )}

      {phone && canCreate && !picked.size && !shown && (
        <div className="fab-row">
          <button type="button" className="fab small" onClick={() => void create('checklist')} aria-label="새 체크리스트"><ListChecks size={20} /></button>
          <button type="button" className="fab small" onClick={() => void create('draw')} aria-label="새 그림"><Brush size={20} /></button>
          <button type="button" className="fab" onClick={() => void create('text')} aria-label="새 메모"><Plus size={26} /></button>
        </div>
      )}

      {view !== 'split' && shown && (
        <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && close()}>{editor(open, shown, active, false)}</div>
      )}
      {record && <RecordPopup id={record} all={entries(s.wiki.files, notes)} close={() => setRecord(null)} openNote={openNote} />}
      {showSettings && <Settings close={() => setShowSettings(false)} />}
      <DragGhost />
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            <span className="grow">{t.text}</span>
            {t.action && <button type="button" onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 메모를 끌어다 놓을 수 있는 편집 칸 */
function DropPane({ index, on, touch, children }: { index: number; on: boolean; touch: () => void; children: React.ReactNode }) {
  const over = useDrag((d) => d?.over === `pane:${index}`);
  return (
    <section className={`edit-pane${on ? ' on' : ''}${over ? ' over' : ''}`} data-drop={`pane:${index}`} aria-label={`${index + 1}번째 메모`} onPointerDownCapture={touch} onFocusCapture={touch}>
      {children}
    </section>
  );
}

/** 나란히 볼 메모 고르기 */
function PickNote({ notes, skip, pick, close }: { notes: Note[]; skip?: string; pick: (id: string) => void; close: () => void }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = notes
    .filter((n) => !n.trashed && n.id !== skip && words.every((w) => `${n.title}\n${n.text}\n${allKeywords(n).join('\n')}`.toLowerCase().includes(w)))
    .sort(compareNotes('edited'))
    .slice(0, 60);
  return (
    <div className="pick">
      <div className="editor-top">
        <button type="button" className="icon" onClick={close} aria-label="닫기" title="닫기"><X size={20} /></button>
        <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="함께 볼 메모 찾기" aria-label="함께 볼 메모 찾기" />
      </div>
      <p className="dim pane-note">아래에서 고르거나 왼쪽 폴더에서 끌어다 놓으세요</p>
      <div className="notes list">
        <div className="rows">
          {list.map((n) => (
            <article key={n.id} className="row" data-color={n.color} tabIndex={0} aria-label={n.title || n.text.slice(0, 40) || '메모'} onClick={() => pick(n.id)} onKeyDown={(e) => e.key === 'Enter' && pick(n.id)}>
              <NoteRow note={n} showFolder dense />
            </article>
          ))}
        </div>
        {!list.length && <p className="empty">찾는 메모가 없습니다</p>}
      </div>
    </div>
  );
}

function Empty({ section, q, none }: { section: Section; q: boolean; none: boolean }) {
  const text =
    q ? '조건에 맞는 메모가 없습니다'
    : section.k === 'archive' ? '보관한 메모가 없습니다. 알림이 있는 메모는 보관해도 시간이 되면 다시 나타납니다'
    : section.k === 'trash' ? '휴지통이 비어 있습니다'
    : section.k === 'recent' ? '최근에 쓰거나 고친 노트가 여기에 차례로 나옵니다'
    : section.k === 'reminders' ? '예정된 알림이 없습니다. 메모를 열고 종 모양 버튼을 눌러 만드세요'
    : section.k === 'folder' ? '비어 있는 폴더입니다. 메모를 끌어다 놓거나 여기서 새로 만드세요'
    : section.k === 'inbox' && !none ? '분류할 메모가 없습니다. 새로 쓴 메모와 알림이 울린 메모가 여기로 들어옵니다'
    : none ? '첫 메모를 적어 보세요'
    : '메모가 없습니다';
  return <p className="empty">{text}</p>;
}

function SyncButton({ openSettings }: { openSettings: () => void }) {
  const { status, at, message } = useStore((s) => s.sync);
  if (status === 'off')
    return <button type="button" className="btn ghost" onClick={openSettings} aria-label="드롭박스 연결" title="드롭박스 연결"><CloudOff size={17} /> <span className="wide">드롭박스 연결</span></button>;
  const bad = status === 'error' || status === 'lost';
  const label =
    status === 'busy' ? '동기화하는 중'
    : status === 'offline' ? '인터넷에 연결되면 동기화합니다'
    : status === 'lost' ? '드롭박스를 다시 연결해 주세요'
    : status === 'error' ? `동기화하지 못했습니다: ${message}`
    : `동기화됨${at ? ` · ${new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}` : ''}`;
  return (
    <button type="button" className={`icon sync ${status}${bad ? ' bad' : ''}`} onClick={() => (bad ? openSettings() : void syncNow())} aria-label={label} title={label}>
      {bad ? <TriangleAlert size={19} /> : status === 'offline' ? <CloudOff size={19} /> : <RefreshCw size={19} />}
    </button>
  );
}

function SelectionBar({ ids, trash, clear }: { ids: string[]; trash: boolean; clear: () => void }) {
  const notes = useStore((s) => s.notes);
  const sel = notes.filter((n) => ids.includes(n.id));
  const act = (f: () => Promise<unknown>) => () => { void f(); clear(); };
  const allArchived = sel.every((n) => n.archived);
  const allPinned = sel.every((n) => n.pinned);
  return (
    <div className="head select">
      <button type="button" className="icon" onClick={clear} aria-label="선택 끝내기"><X size={20} /></button>
      <b>{ids.length}개 선택</b>
      <span className="grow" />
      {trash ? (
        <>
          <button type="button" className="btn ghost" onClick={act(() => setTrashed(ids, false))}>되살리기</button>
          <button type="button" className="btn ghost" onClick={() => { if (window.confirm(`메모 ${ids.length}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`)) act(() => deleteForever(ids))(); }}>완전히 지우기</button>
        </>
      ) : (
        <>
          <button type="button" className="icon" onClick={act(() => setPinned(ids, !allPinned))} aria-label={allPinned ? '고정 해제' : '고정'} title={allPinned ? '고정 해제' : '고정'}><Pin size={19} /></button>
          <PopButton label="색상" icon={<Palette size={19} />}>{(close) => <ColorMenu value={null} onPick={(c) => { close(); act(() => setColor(ids, c))(); }} />}</PopButton>
          <PopButton label="폴더" icon={<Folder size={19} />}>{(close) => <FolderMenu value={sel.every((n) => n.folderId === sel[0]?.folderId) ? (sel[0]?.folderId ?? null) : ''} onPick={(f) => { close(); act(() => moveToFolder(ids, f))(); }} />}</PopButton>
          <PopButton label="태그" icon={<Tag size={19} />}>{() => <TagMenu notes={sel} />}</PopButton>
          <button type="button" className="icon" onClick={act(() => (allArchived ? takeOut(ids) : putAway(ids)))} aria-label={allArchived ? '보관함에서 꺼내기' : '보관'} title={`${allArchived ? '보관함에서 꺼내기' : '보관'} (Ctrl+E)`}>{allArchived ? <ArchiveRestore size={19} /> : <Archive size={19} />}</button>
          <button type="button" className="icon" onClick={act(() => setTrashed(ids, true))} aria-label="휴지통으로" title="휴지통으로 (Ctrl+D)"><Trash2 size={19} /></button>
        </>
      )}
    </div>
  );
}

const weight = (n: Note) => {
  const lines = n.text.split('\n').slice(0, 14).reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 26)), 0);
  return 50 + Math.min(lines, 14) * 20 + (n.title ? 26 : 0) + (n.attachments.some((a) => sheetKind(a)) ? 150 : 0) + (n.tags.length || n.folderId || n.reminder ? 32 : 0);
};

interface ListProps {
  groups: { title: string; notes: Note[] }[];
  view: ViewMode;
  picked: Set<string>;
  active?: string;
  click: (e: React.MouseEvent, id: string) => void;
  press: (e: React.PointerEvent, n: Note) => void;
  showFolder: boolean;
  /** 끌어서 순서를 바꿀 수 있는지 */
  movable: boolean;
  resetKey: string;
  /** 메모 위에 먼저 보여 줄 것 */
  extra?: React.ReactNode;
}

function NoteList({ groups, view, picked, active, click, press, showFolder, movable, resetKey, extra }: ListProps) {
  const box = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(2);
  const [limit, setLimit] = useState(60);
  const dragged = useDrag((d) => (d?.kind === 'note' ? d.ids.join() : ''));
  const [, over, half] = useDrag((d) => (d?.over?.startsWith('place:') ? d.over : ''))?.split(':') ?? [];

  useLayoutEffect(() => {
    const el = box.current!;
    const f = () => {
      const w = el.clientWidth;
      setCols(w < 560 ? Math.max(1, Math.floor(w / 158)) : Math.floor(w / 236));
    };
    f();
    const ro = new ResizeObserver(f);
    ro.observe(el);
    const off = installTouchGuard(el);
    return () => { ro.disconnect(); off(); };
  }, []);
  useEffect(() => {
    setLimit(60);
    box.current?.scrollTo(0, 0);
  }, [resetKey]);
  const total = groups.reduce((n, g) => n + g.notes.length, 0);
  useEffect(() => {
    if (!more.current) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((n) => n + 60), { root: box.current, rootMargin: '800px' });
    io.observe(more.current);
    return () => io.disconnect();
  }, [limit, total]);

  let left = limit;
  const render = (n: Note) => {
    const on = picked.has(n.id);
    const cls = `${view === 'cards' ? 'card' : 'row'}${on ? ' picked' : ''}${active === n.id ? ' active' : ''}${dragged.includes(n.id) ? ' dragged' : ''}${n.archived ? ' faded' : ''}${over === n.id ? ` drop-${half}` : ''}`;
    return (
      <article key={n.id} className={cls} data-color={n.color} data-id={n.id} data-drop={movable ? `place:${n.id}` : undefined} tabIndex={0} aria-label={n.title || n.text.slice(0, 40) || '메모'}
        onClick={(e) => click(e, n.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) click(e as unknown as React.MouseEvent, n.id); }}
        onPointerDown={(e) => press(e, n)}
        onContextMenu={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') e.preventDefault(); }}>
        {view === 'cards' ? <NoteCard note={n} showFolder={showFolder} /> : <NoteRow note={n} showFolder={showFolder} dense={view === 'split'} />}
      </article>
    );
  };

  return (
    <div className={`notes ${view}`} ref={box} data-drag-scroll={movable || undefined}>
      {extra}
      {groups.map((g) => {
        if (left <= 0) return null;
        const part = g.notes.slice(0, left);
        left -= part.length;
        const columns: Note[][] = Array.from({ length: cols }, () => []);
        const h = new Array(cols).fill(0);
        if (view === 'cards')
          for (const n of part) {
            const k = h.indexOf(Math.min(...h));
            columns[k].push(n);
            h[k] += weight(n);
          }
        return (
          <section key={g.title}>
            {g.title && <h2>{g.title === '알림이 온 메모' && <Bell size={14} />}{g.title}</h2>}
            {view === 'cards' ? (
              <div className="masonry">{columns.map((c, i) => <div className="col" key={i}>{c.map(render)}</div>)}</div>
            ) : (
              <div className="rows">{part.map(render)}</div>
            )}
          </section>
        );
      })}
      {total > limit && <div ref={more} className="more" />}
    </div>
  );
}

function DragGhost() {
  const d = useDrag((x) => x);
  if (!d) return null;
  return <div className={`ghost-chip${d.over ? ' ok' : ''}`} style={{ transform: `translate(${d.x + 12}px, ${d.y + 12}px)` }}>{d.label}</div>;
}

