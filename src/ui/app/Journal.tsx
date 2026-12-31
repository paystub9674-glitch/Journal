/* Journal의 화면 전체. 무엇을 열어 두었는지와 단추가 하는 일을 여기서 맡고, 그리는 일은 나누어 둔 부분이 한다 */
import { App as CapApp } from '@capacitor/app';
import type { JSONContent } from '@tiptap/core';
import { ArrowUpDown, Columns2, PanelLeft, Plus, FolderPlus, EllipsisVertical, Menu as Burger, Brush, ArrowLeft, MessageCircleQuestion, Search, X } from 'lucide-react';
import { useRef, useState, useLayoutEffect, useCallback, useEffect, useMemo } from 'react';
import { morningOf, onceAt } from '../../core/bells';
import { editors } from '../../editor/current';
import { NoteEditor, type StartWith } from '../../editor/NoteEditor';
import { about } from '../../core/errors';
import { Fence } from '../Fence';
import { allowed, folderTree, insideOf, NOTES, sortOf, inDiary, keepDays, keepText, type EventLink, type Note, type SortKey } from '../../core/model';
import { tieOf } from '../../core/ties';
import type { FeedEvent } from '../../core/ics';
import { nameOf } from '../../core/calendar';
import { dayKey, hhmm } from '../../core/dates';
import { toggleFilter, sameFilter, type Filter } from '../../core/filter';
import { josa } from '../../core/josa';
import { lockWeb } from '../../core/lock';
import { isNative, Native, type Go } from '../../core/native';
import {
  useStore, setOpenHandler, setSearchHandler, setGoHandler, setFiredHandler, setAlertHandler, addNote, toast, attach, deleteForever, setContent, setSettings, openDiary,
  remindNotes, getState, placeNotes, mergeNotes, awayFolder, isAway, moveToFolder, putAway, takeOut, undoLast, setSort, addFolder, type ViewMode
} from '../../core/store';
import { searchDocs, entries } from '../../core/wikiDocs';
import { deriveAll } from '../../sheet/derive';
import { askClaude, AskPanel } from '../Ask';
import { fullScreen, useMedia } from '../bars';
import { calendarBack, showEvent, calendarFind, calendarKeys, CalendarView } from '../CalendarView';
import { nodeFor, hands } from '../carry';
import { useDevice } from '../device';
import { DiaryView } from '../DiaryView';
import { parentOf } from '../../core/drive';
import { driveKeys, DriveView } from '../DriveView';
import { warmUp } from '../../editor/warm';
import { clickSuppressed, pickByClick, slideStart, pressStart, marqueeStart, type Anchor } from '../dnd';
import { SLIDES } from '../icons';
import { smooth, rowOf } from '../motion';
import { EditorSlot, hosted } from '../EditorHost';
import { Finder, FilterChips } from '../Finder';
import { commandOf, typing, type Cmd } from '../keys';
import { LedgerView } from '../Ledger';
import { announceFired, announceAlerts, ensureNotifications } from '../notify';
import { Backdrop } from '../Modal';
import { MoveBox } from '../MoveBox';
import { PopButton } from '../Popover';
import { PullSync } from '../PullSync';
import { Presets } from '../Presets';
import { Settings, type SettingPart } from '../Settings';
import { noteItem, shelve, land, type Item } from '../shelf';
import { ShelfAsk, Shelf, shelfKey } from '../ShelfBox';
import { openSpot, SpotHost, type At } from '../spot';
import { cutting, dropClip, hold, holding, pasteNotes } from '../clip';
import { FolderMenu } from '../menus';
import { sectionKey, dropNotes, Sidebar, type Section } from '../Sidebar';
import { SuggestView } from '../SuggestView';
import { useSyncTrouble, LoginButton } from '../Sync';
import { useBackupLate } from '../useBackupLate';
import { HeldAsk } from '../HeldAsk';
import { SafeAsk } from '../SafeAsk';
import { LetIn } from '../LetIn';
import { onlyIcons, widths, SideGrip, SIDE_ICONS, ListGrip, OneGrip, NoteGrip } from '../Grips';
import { UpdateAsk } from '../UpdatePart';
import { WikiHits, WikiPane, RecordPopup, type WikiNav } from '../Wiki';
import { NewFolder, PhoneMenu, VIEWS } from './menus';
import { SORTS, foldersIn, groupNotes, titleOf } from './groups';
import { actOn, insertText, saveAll } from './acts';
import { useAddress } from './address';
import { DragGhost, DropPane, PickNote } from './panes';
import { Empty, FolderRows, NoteList } from './NoteList';
import { SecondLogin } from '../SecondLogin';
import { PickedItems, SelectionBar } from './SelectionBar';
import { askFolderName, askRemoveFolders, focusedFolder, folderSpot } from './FolderItems';
import { NoteSpot, ReminderSpot, TagSpot } from './NoteSpot';
import { FolderBar } from './FolderBar';
import { useSteps, web as stepsOnWeb } from './steps';
import type { FolderPicks } from '../folderPick';

interface Open { id: string; isNew: boolean; startWith?: StartWith; find?: boolean | 'swap'; rename?: boolean }
/** 목록 말고 따로 만든 화면 */
const NONE: ReadonlySet<string> = new Set();
const OWN = ['wiki', 'calendar', 'suggest', 'diary', 'ledger', 'drive'];

export function Journal({ asker, answered }: { asker: string | null; answered: () => void }) {
  const s = useStore((x) => x);
  /** 나중에 정하기로 한 물음. 새로 물을 것이 생기면 다시 묻는다 */
  const [heldLater, setHeldLater] = useState(0);
  const held = s.ready && s.held && !s.held.answer ? s.held : null;
  const { meta, settings } = s;
  const notes = s.shown;
  /** room은 1차 로그인한 화면이다. Inbox와 캘린더, 허가한 폴더만 있다. lite면 Drive, 업무위키, Claude용 사본이 없다 */
  const { lite, room } = s.safe;
  const { phone, lying, rail, tablet, zoom } = useDevice();
  const frame = useRef<HTMLDivElement>(null);
  const trouble = useSyncTrouble();
  const late = useBackupLate();
  const wide = useMedia('(min-width: 900px)');
  const [section, setSection] = useState<Section>({ k: 'inbox' });
  const [q, setQ] = useState('');
  /** 찾기에서 고른 조건 */
  const [filters, setFilters] = useState<Filter[]>([]);
  /** 조건을 고르는 창이 열려 있는지. 검색어를 적으면 보이지 않는다. */
  const [finding, setFinding] = useState(false);
  const searchBox = useRef<HTMLDivElement>(null);
  /** 찾기 칸이 아직 없어 그려진 뒤에 커서를 넣어 달라고 한 횟수 */
  const [seek, setSeek] = useState(0);
  /** 찾기 칸에 커서를 넣고, 적혀 있던 말을 새 말로 바로 바꿀 수 있게 모두 고른다. @returns 칸이 없거나 숨어 있으면 false */
  const intoSearch = () => {
    const box = searchBox.current?.querySelector('input');
    box?.focus();
    if (!box || box !== document.activeElement) return false;
    box.select();
    return true;
  };
  /** 찾기 칸에 'Search'라고 적을 자리도 없는지. 그러면 돋보기만 남긴다. */
  const [tight, setTight] = useState(false);
  /** 고른 메모 안에서만 찾을 때 그 메모들 */
  const [within, setWithin] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /** 고른 폴더. 왼쪽 메뉴에서 골랐는지, 목록 위의 하위 폴더에서 골랐는지에 따라 할 일을 보일 자리가 다르다 */
  const [folders, setFolders] = useState<{ from: 'side' | 'list'; ids: ReadonlySet<string> }>({ from: 'side', ids: NONE });
  /** 열어 둔 메모. 두 칸이면 나란히 띄운다. */
  const [panes, setPanes] = useState<(Open | null)[]>([null]);
  /** 두 메모를 띄워 둔 채 캘린더나 Drive에 와서 그 위에 잠시 연 메모 */
  const [over, setOver] = useState<Open | null>(null);
  /** 마지막으로 만진 칸 */
  const [active, setActive] = useState(0);
  /** 캘린더의 제목과 단추가 들어갈 자리 */
  const [calBar, setCalBar] = useState<HTMLElement | null>(null);
  /** 휴대폰에서 Drive의 단추가 들어갈 자리 */
  const [toolBar, setToolBar] = useState<HTMLElement | null>(null);
  /** 계층형에서 메모의 위쪽 줄이 들어갈 맨 위 줄의 자리와, 그 자리가 넉넉한지 */
  const [noteBar, setNoteBar] = useState<HTMLElement | null>(null);
  const [fits, setFits] = useState(false);
  /** 두 메모 왼쪽에 목록을 펼쳐 두었는지 */
  const [listed, setListed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [showSide, setShowSide] = useState(true);
  /** 기기를 눕힌 동안의 보기 방식. 눕힐 때마다 계층 보기로 시작하고, 세워서 볼 때의 방식은 설정에 따로 남아 있다. */
  const [flat, setFlat] = useState<ViewMode>('split');
  /** 드롭박스의 어느 폴더에 올릴지 고르는 첨부 */
  const [toUpload, setToUpload] = useState<{ name?: string; what?: string; done: (dir: string) => void } | null>(null);
  const [showSettings, setShowSettings] = useState<boolean | SettingPart>(false);
  const settingBack = useRef<(() => boolean) | null>(null);
  /** 캘린더 프리셋을 고치는 창 */
  const [presets, setPresets] = useState(false);
  /** 2차 로그인 창 */
  const [linking, setLinking] = useState(false);
  const [record, setRecord] = useState<string | null>(null);

  /** 검색창에 적은 말을 메모에서 찾지 않고 Claude에게 보낸다 */
  const [ask, setAsk] = useState(false);
  /** 메모에서 찾을 말 */
  const needle = ask ? '' : q.trim();

  /** 찾는 중이면 어느 화면에서든 찾기 결과를 보여 준다 */
  const searching = !!needle || filters.length > 0 || !!within;
  const wiki = section.k === 'wiki' && !searching ? section : null;
  const own = OWN.includes(section.k) && !searching;
  const stopSearch = () => {
    setQ('');
    setAsk(false);
    setFilters([]);
    setWithin(null);
    setFinding(false);
  };
  const chosenView = lying ? flat : settings.view;
  const pair = wide && panes.length === 2;
  /** 메모 두 개가 화면에 나란히 보이는지. 캘린더나 Drive에 다녀와도 그대로다 */
  const dual = pair && !own && !wiki;
  const view: ViewMode = dual ? 'split' : (phone || own) && chosenView === 'split' ? 'list' : chosenView;
  /** 메모를 목록 옆 칸에 여는지. 계층형에서도 Alt+T로 카드형처럼 가운데 창에 열 수 있다 */
  const aside = view === 'split' && !dual && !settings.float;
  /** 두 메모 옆에 목록이 보이는지. 화면이 넉넉하지 않으면 왼쪽 메모 위에 겹쳐 보인다 */
  const listing = dual && (listed || searching);
  const roomy = useMedia('(min-width: 1250px)');
  /** 왼쪽 메뉴가 화면 위로 밀려 나오는지. 눕힌 휴대폰의 캘린더는 온 폭을 쓴다. */
  /** 휴대폰을 세워 계층형으로 볼 때. 위 절반에 왼쪽 메뉴를 펼쳐 두고, 아래 절반에 메모를 목록형으로 놓는다. */
  const stacked = phone && !own && !wiki && !searching && chosenView === 'split';
  /** 그 메뉴를 잠시 접어 목록을 넓게 보는 중 */
  const [folded, setFolded] = useState(false);
  const halves = stacked && !folded;
  const slides = (phone && !halves) || (rail && own && section.k === 'calendar' && !dual);
  /** 왼쪽 메뉴를 가장 좁게 줄여 아이콘만 보이는지. */
  const [thin, setThin] = useState<boolean | null>(null);
  const icons = !slides && !phone && (thin ?? onlyIcons(settings.sideW));
  const open = dual ? null : pair ? over : (panes[active] ?? panes[0]);

  /** 지난번에 나란히 띄워 둔 메모를 돌려놓았는지 */
  const [paired, setPaired] = useState(false);
  useEffect(() => {
    if (!s.ready || !wide || paired) return;
    setPaired(true);
    const was = settings.pair;
    if (!was) return;
    setPanes((p) => (p.length === 2 ? p : was.ids.map((id, i) => (i === 0 && p[0]) || (id ? { id, isNew: false } : null))));
    setListed(was.list);
  }, [s.ready, wide, paired, settings.pair]);
  useEffect(() => {
    if (!paired || !wide) return;
    const now = panes.length === 2 ? { ids: panes.map((p) => p?.id ?? null), list: listed } : undefined;
    if (JSON.stringify(now) !== JSON.stringify(getState().settings.pair)) void setSettings({ pair: now });
  }, [paired, wide, panes, listed]);

  /** 눕히기 전의 화면. 다시 세우면 이대로 돌려놓는다. */
  const upright = useRef<{ side: boolean; open: boolean } | null>(null);
  useLayoutEffect(() => {
    if (lying) {
      upright.current = { side: showSide, open: panes.some(Boolean) };
      setFlat('split');
      setShowSide(true);
      setDrawer(false);
      return;
    }
    const was = upright.current;
    if (!was) return;
    upright.current = null;
    setShowSide(was.side);
    // 눕힌 동안 옆 칸에 띄운 메모가 목록을 덮지 않게 닫는다. 글을 쓰거나 도면을 보던 중이면 그대로 둔다.
    const busy = document.activeElement?.closest('.editor') || document.querySelector('.sheet, .pageview, .versions');
    if (!was.open && !busy && (phone || settings.view !== 'split')) setPanes((p) => (p.length < 2 ? [null] : p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lying]);

  const show = (id: string, extra: Partial<Open> = {}, at?: number) => {
    const next: Open = { id, isNew: false, ...extra };
    if (pair && !dual && at === undefined) return setOver(next);
    if (panes.length < 2 && at === undefined) {
      setActive(0);
      return setPanes([next]);
    }
    // 한 칸이던 화면의 왼쪽에 놓으면 보던 메모가 오른쪽으로 비켜난다
    const two = panes.length < 2 && at === 0 ? [null, panes[0]] : [panes[0], panes[1] ?? null];
    const have = two.findIndex((x) => x?.id === id);
    if (panes.length < 2 && have >= 0) return;
    if (have >= 0 && (at === undefined || at === have)) return setActive(have);
    // 놓을 칸을 정하지 않았으면 언제나 왼쪽에 연다. 오른쪽은 견주어 볼 것으로 그대로 둔다
    const i = at ?? (wide ? 0 : active);
    // 다른 칸에 있던 메모를 끌어 옮기면 두 칸을 맞바꾼다
    const moved = have >= 0 ? two[have] : next;
    if (have >= 0) two[have] = two[i];
    two[i] = moved;
    setPanes(two);
    setActive(i);
  };
  /** 메모가 목록을 덮으며 열리는 화면인지. 옆 칸에 열릴 때는 움직이지 않는다. */
  const covers = !aside && !dual;
  const sheetEl = () => document.querySelector<HTMLElement>('.editor-host > .editor');
  /** 목록에서 누른 메모가 그 자리에서 펼쳐진다. 이미 열린 메모에서 다른 메모로 갈 때는 바로 바꾼다. */
  const unfold = (id: string, extra: Partial<Open> = {}, from?: HTMLElement | null) => {
    if (covers && !open) smooth('open', () => show(id, extra), from, sheetEl);
    else show(id, extra);
  };
  const showRef = useRef(unfold);
  showRef.current = unfold;
  const openNote = useCallback((id: string) => showRef.current(id), []);
  const openEvent = useCallback((l: EventLink) => eventRef.current(l), []);
  const eventRef = useRef<(l: EventLink) => void>(() => {});
  const widgetRef = useRef<(to: Go) => unknown>(() => {});
  const closePane = (i: number) => {
    if (pair && !dual) return setOver(null);
    // 나란히 둔 메모를 지우거나 보관했으면 그 칸을 비워 두고, 닫았으면 두 메모 보기를 끝낸다
    const [was, now] = [notes.find((n) => n.id === panes[i]?.id), getState().notes.find((n) => n.id === panes[i]?.id)];
    if (dual && was && now && ((now.trashed && !was.trashed) || (isAway(now) && !isAway(was)))) return setPanes(panes.map((p, k) => (k === i ? null : p)));
    setPanes([pair ? panes[1 - i] : null]);
    setActive(0);
  };
  const close = () => closePane(active);
  /** 메모를 목록의 제자리로 접는다 */
  const fold = () => {
    if (covers && open) smooth('close', close, sheetEl(), () => rowOf(open.id));
    else close();
  };

  useEffect(() => {
    setOpenHandler(openNote);
    setSearchHandler((text) => {
      setPanes([null]);
      setAsk(false);
      setQ(text);
    });
    setGoHandler((to) => void widgetRef.current(to));
    setFiredHandler((f) => announceFired(f, openNote));
    setAlertHandler((f) => announceAlerts(f, openNote));
    // 시간이 끝나 메모를 가린 화면에 울린 메모의 제목이 뜨지 않게 한다
    return () => { setFiredHandler(() => {}); setAlertHandler(() => {}); };
  }, [openNote]);

  useEffect(() => { if (s.ready) warmUp(); }, [s.ready]);
  // 오류 기록에 적을 지금의 화면. 폴더나 메모의 이름은 적지 않는다
  useEffect(() => {
    about.scene = () => [
      `${section.k}${section.k === 'wiki' ? ` ${section.id}` : ''}`, view, phone && '휴대폰', tablet && '태블릿', lying && '눕힘',
      dual ? '두 메모' : shown && `메모 열림(${shown.locked ? '잠겨진 메모, ' : ''}첨부 ${shown.attachments.length}개, 글 ${shown.text.length}자)`,
      searching && '찾는 중', picked.size && `${picked.size}개 고름`, showSettings && '설정', document.querySelector('.sheet') && '필기장이나 뷰어'
    ].filter(Boolean).join(', ');
  });
  // 다시 로그인해 새로 열었으면 처음 화면으로 간다
  const roomAt = useRef(room?.id);
  useEffect(() => {
    if (room && roomAt.current !== room.id) { setSection({ k: 'inbox' }); setPanes([null]); }
    roomAt.current = room?.id;
  }, [room]);
  // 보고 있던 폴더가 없어지면 남아 있는 위 폴더로, 그것도 없으면 Inbox로 간다
  const may = useMemo(() => (room ? insideOf(meta.folders, allowed(meta)) : null), [room, meta]);
  const upper = useCallback((id: string) => {
    const tree = folderTree(meta.folders);
    let p = (tree.find((f) => f.id === id) ?? meta.folders.find((f) => f.id === id))?.parentId;
    for (let k = 0; p && !tree.some((f) => f.id === p) && k < 50; k++) p = meta.folders.find((f) => f.id === p)?.parentId;
    return p && (!may || may.has(p)) ? p : null;
  }, [meta.folders, may]);
  useEffect(() => {
    if (section.k !== 'folder' || !s.ready || (folderTree(meta.folders).some((f) => f.id === section.id) && (!may || may.has(section.id)))) return;
    const p = upper(section.id);
    setSection(p ? { k: 'folder', id: p } : { k: 'inbox' });
  }, [section, s.ready, meta.folders, may, upper]);
  // 메뉴에 없는 화면에는 단축키로도 들어가거나 머물지 않는다
  useEffect(() => { if (room ? !['inbox', 'calendar', 'folder', 'tag'].includes(section.k) : lite && ['drive', 'wiki', 'suggest'].includes(section.k)) setSection({ k: 'inbox' }); }, [room, lite, section.k]);

  const go = useCallback((x: Section) => {
    setSection(x);
    // 달력이나 위키로 가면 옆에 열어 둔 메모가 그 화면을 덮지 않게 닫는다
    if (OWN.includes(x.k)) setPanes((p) => (p.length < 2 ? [null] : p));
    // 두 메모는 그대로 두고 그 옆에 목록을 펼친다
    else setListed(true);
    setOver(null);
    setPicked(new Set());
    setFolders((f) => (f.ids.size ? { ...f, ids: NONE } : f));
    setDrawer(false);
    stopSearch();
  }, []);

  /** 왼쪽 메뉴를 열거나 접는다. 휴대폰의 계층형에서는 위 절반을 접었다 편다. */
  const menu = () => (stacked ? setFolded(!folded) : slides ? setDrawer(true) : setShowSide(!showSide));

  /** 뒤로 가기: 맨 위에 떠 있는 것부터 하나씩 닫는다. 닫을 것이 없으면 false */
  const back = useRef<(esc: boolean) => boolean>(() => false);
  back.current = (esc) => {
    if (document.querySelector('.popover')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    // 창 위에 뜬 창부터 닫는다
    else if (document.querySelector('[data-close]')) ([...document.querySelectorAll<HTMLElement>('.modal [data-close]')].at(-1) ?? document.querySelector<HTMLElement>('[data-close]')!).click();
    else if (document.querySelector('.sheet')) document.querySelector<HTMLElement>('.sheet-bar .icon, .sheet .kit button')!.click();
    else if (document.querySelector('.versions')) document.querySelector<HTMLElement>('.versions .editor-top .icon')!.click();
    else if (document.querySelector('.find-bar')) document.querySelector<HTMLElement>('.find-bar .icon:last-child')!.click();
    else if (document.querySelector('.record-pop')) document.querySelector<HTMLElement>('.record-pop .editor-foot .btn:last-child')!.click();
    else if (showSettings) { if (!settingBack.current?.()) smooth('fade', () => setShowSettings(false)); }
    else if (presets) smooth('fade', () => setPresets(false));
    else if (open && !aside) fold();
    else if (drawer) setDrawer(false);
    else if (esc && cutting()) dropClip();
    else if (calendarBack.current?.()) return true;
    else if (ask) { setAsk(false); setQ(''); setFinding(false); }
    else if (finding && !q) setFinding(false);
    else if (picked.size) setPicked(new Set());
    else if (folders.ids.size) setFolders({ ...folders, ids: NONE });
    else if (document.querySelector('[data-unpick]')) document.querySelector<HTMLElement>('[data-unpick]')!.click();
    else if (q) setQ('');
    else if (filters.length) setFilters([]);
    else if (within) setWithin(null);
    else if (wiki?.doc && phone) setSection({ k: 'wiki', id: wiki.id });
    else if (!esc && own && section.k === 'drive' && section.path) setSection({ k: 'drive', path: parentOf(section.path) });
    else if (!esc && listing && !roomy) setListed(false);
    // 폴더에서는 위 폴더로, 맨 위 폴더나 다른 화면에서는 Inbox로 간다
    else if (!esc && section.k === 'folder') { const p = upper(section.id); setSection(p ? { k: 'folder', id: p } : { k: 'inbox' }); }
    else if (!esc && section.k !== 'inbox') setSection({ k: 'inbox' });
    else return false;
    return true;
  };
  useEffect(() => {
    // 편집기가 Esc를 먼저 처리해 defaultPrevented가 되므로 그 값으로 가리지 않는다. 한글 조합 취소는 제외한다.
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.isTrusted || 'fromPage' in e) && !e.isComposing && back.current(true);
    window.addEventListener('keydown', esc);
    if (isNative)
      void CapApp.addListener('backButton', () => { if (!back.current(false)) void CapApp.minimizeApp(); });
    return () => window.removeEventListener('keydown', esc);
  }, []);

  let deep = section.k === 'inbox' ? 1 : 2;
  for (let id = section.k === 'folder' ? upper(section.id) : null; id && deep < 9; id = upper(id)) deep++;
  useSteps(back, deep);

  useEffect(() => {
    if (!finding) return;
    const out = (e: PointerEvent) => !searchBox.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.seek') && setFinding(false);
    window.addEventListener('pointerdown', out, true);
    return () => window.removeEventListener('pointerdown', out, true);
  }, [finding]);

  useLayoutEffect(() => {
    const el = searchBox.current;
    if (!el) return;
    const f = () => setTight(el.clientWidth < 52 + 52 * zoom);
    f();
    const ro = new ResizeObserver(f);
    ro.observe(el);
    return () => ro.disconnect();
  });
  // 칸이 없거나 숨어 있을 때 누른 단축키는 칸이 그려진 바로 뒤에 커서를 넣는다. 그새 커서가 들어가 글자를 치고 있으면 건드리지 않는다.
  useLayoutEffect(() => { if (seek && !searchBox.current?.contains(document.activeElement)) intoSearch(); }, [seek]);
  // 자리의 너비는 안에 든 것과 상관없이 정해지므로(flex: 1 1 0) 옮겨 넣어도 다시 바뀌지 않는다
  useLayoutEffect(() => {
    if (!noteBar) return setFits(false);
    const f = () => setFits(noteBar.clientWidth >= 280 + 80 * zoom);
    f();
    const ro = new ResizeObserver(f);
    ro.observe(noteBar);
    return () => ro.disconnect();
  }, [noteBar, zoom]);
  /** 보고 있는 자리의 정렬 */
  const sorted = sortOf(meta, sectionKey(section));

  const groups = useMemo(() => groupNotes({ notes, meta, section, needle, searching, filters, within, sorted }), [notes, meta, section, needle, searching, filters, within, sorted]);

  const words = useMemo(() => needle.toLowerCase().split(/\s+/).filter(Boolean), [needle]);
  /** 열어 둔 폴더의 바로 아래 폴더. 메모보다 위에 보여 준다. */
  const kids = useMemo(() => (searching ? [] : foldersIn(meta.folders, notes, section)), [section, searching, meta.folders, notes]);
  const found = useMemo(() => {
    if (!words.length || filters.length || within || section.k === 'trash') return null;
    const docs = searchDocs(s.wiki.files, words);
    // 메모에서 나온 기록은 메모로 찾아지므로, 웹이나 대화창에서 남긴 기록만 더한다
    const recs = entries(s.wiki.files, notes).filter((r) => !r.note && words.every((w) => `${r.title}\n${r.body}\n${r.category}`.toLowerCase().includes(w)));
    return docs.length || recs.length ? { docs, recs } : null;
  }, [s.wiki.files, notes, words, filters, within, section.k]);

  const total = groups.reduce((n, g) => n + g.notes.length, 0);
  const shown = open && notes.find((n) => n.id === open.id);
  /** 보던 메모를 오른쪽으로 보내고 왼쪽에서 다른 메모를 고른다 */
  const beside = wide && open ? () => { setPanes([null, open]); setActive(0); } : undefined;

  /** 주소창에는 마지막으로 만진 메모의 주소가 보인다 */
  const facing = (dual ? (panes[active] ?? panes[1 - active]) : open)?.id ?? null;
  // 나란히 띄워 두었던 메모를 먼저 돌려놓아야 주소의 메모가 그 두 칸을 밀어내지 않는다
  useAddress(facing, paired || !wide ? s : { ...s, ready: false }, showRef, (id) => { setShowSettings(false); show(id); });

  const create = async (startWith: StartWith) => {
    const n = await addNote({
      folderId: section.k === 'folder' ? section.id : null,
      tags: section.k === 'tag' ? [section.id] : []
    });
    if (['archive', 'trash', 'reminders', 'favourite', ...OWN].includes(section.k)) setSection({ k: 'inbox' });
    stopSearch();
    unfold(n.id, { isNew: true, startWith });
  };
  /** 홈 화면 위젯에서 누른 것. 보던 폴더와 상관없이 Inbox에 만든다. */
  widgetRef.current = async (to) => {
    setShowSettings(false);
    if (to === 'calendar') go({ k: 'calendar' });
    if (to !== 'text' && to !== 'draw') return;
    const n = await addNote();
    setSection({ k: 'inbox' });
    stopSearch();
    show(n.id, { isNew: true, startWith: to });
    if (to === 'text') setTimeout(() => void Native.showKeyboard(), 400);
  };
  /** 달력에서 길게 누른 날의 08시에 알림이 울리는 메모를 Inbox에 쓴다. 오늘 08시가 지났으면 다음 정각에 울린다. */
  const remindOn = async (date: string) => {
    const at = morningOf(date);
    if (at === null) return toast('이미 지난 날에는 알림을 걸 수 없습니다');
    void ensureNotifications();
    const n = await addNote({ reminder: onceAt(at) });
    show(n.id, { isNew: true, startWith: 'text' });
    if (isNative) setTimeout(() => void Native.showKeyboard(), 400);
  };
  /** 일정에 이어진 새 메모를 쓴다. 이름은 일정의 것을 따른다. */
  const writeFor = async (e: FeedEvent) => {
    const n = await addNote({ title: e.title, events: [tieOf(e)] });
    show(n.id, { isNew: true, startWith: 'text' });
    if (isNative) setTimeout(() => void Native.showKeyboard(), 400);
  };
  /** 메모에 이어 둔 일정을 누르면 메모를 닫고 캘린더에서 그 일정을 연다 */
  eventRef.current = (l) => {
    if (!dual) close();
    go({ k: 'calendar' });
    showEvent(l);
  };
  /** 바깥에서 끌어 놓은 파일을 보고 있는 폴더의 새 메모 하나에 모은다 */
  const takeFiles = async (files: File[], folder?: string) => {
    const here = folder ?? (section.k === 'folder' ? section.id : null);
    const n = await addNote({ folderId: here, tags: !folder && section.k === 'tag' ? [section.id] : [] });
    const content: JSONContent[] = [];
    try {
      for (const f of files) content.push(nodeFor(await attach(n.id, f, f.name)));
    } catch (e) {
      toast(e instanceof Error ? e.message : '파일을 넣지 못했습니다');
    }
    if (!content.length) return void deleteForever([n.id]);
    await setContent(n.id, { type: 'doc', content: [...content, { type: 'paragraph' }] });
    void deriveAll();
    if (!folder && ['archive', 'trash', 'reminders', 'favourite', ...OWN].includes(section.k)) setSection({ k: 'inbox' });
    toast(content.length > 1 ? `파일 ${content.length}개를 새 메모에 넣었습니다` : `‘${files[0].name}’${josa(files[0].name, '을')} 새 메모에 넣었습니다`, { label: '열기', run: () => openNote(n.id) });
  };
  Object.assign(hands, {
    open: (id: string) => openNote(id),
    pickDir: (o, done) => (s.auth && !s.safe.lite ? setToUpload({ ...o, done }) : toast('2차 로그인하면 Drive로 옮길 수 있습니다')),
    here: () => (searching || within ? null : section.k === 'folder' ? `folder:${section.id}` : section.k === 'inbox' || section.k === 'archive' ? section.k : null),
    visit: (to) => {
      if (to === 'calendar') void setSettings({ calView: 'month' });
      go({ k: to });
      setDrawer(false);
    },
    bells: () => void ensureNotifications(),
    files: (files: File[], folder?: string) => void takeFiles(files, folder),
    place: () => (section.k === 'folder' ? (meta.folders.find((f) => f.id === section.id)?.name ?? 'Inbox') : 'Inbox')
  } satisfies Omit<typeof hands, 'drive'>);
  /** 클립보드에 올려 둔 것을 연다 */
  const openHeld = (i: Item) => {
    if (i.k === 'event') eventRef.current(i.link);
    else if (i.k === 'drive') { if (shown) close(); setSection(i.item.path.lastIndexOf('/') > 0 ? { k: 'drive', path: parentOf(i.item.path) } : { k: 'drive' }); }
    else openNote(i.noteId);
  };
  const writeDiary = async (date: string) => {
    const { id, isNew } = await openDiary(date);
    show(id, { isNew });
  };
  /** 지금 보고 있는 메모. Claude에게 물을 때 함께 알려 준다. */
  const looking = notes.filter((n) => (picked.size ? picked.has(n.id) : panes.some((p) => p?.id === n.id)));
  const startAsk = () => {
    if (lite) return toast('2차 로그인하면 쓸 수 있습니다');
    // 캘린더의 맨 위 줄에는 찾기 칸이 없다
    if (calHead) setSection({ k: 'inbox' });
    setFinding(true);
    setAsk(true);
    focusSearch();
  };
  const sendAsk = (text: string) => {
    if (!text.trim() || lite) return;
    void askClaude(text.trim(), looking);
    setQ('');
    setAsk(false);
    setFinding(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const drop = (t: string, ids: string[], at: { x: number; y: number }) => {
    const list = groups.flatMap((g) => g.notes.map((n) => n.id));
    const held = () => [...list.filter((id) => ids.includes(id)), ...ids.filter((id) => !list.includes(id))].map((id) => noteItem(id));
    if (t.startsWith('pane:')) show(ids[0], {}, Number(t.slice(5)));
    else if (t === 'shelf') shelve(held());
    else if (t === 'drive' || t.startsWith('event:')) void land(t, held(), at);
    else if (t.startsWith('day:')) {
      const at = morningOf(t.slice(4));
      if (at === null) return toast('이미 지난 날에는 리마인더를 걸 수 없습니다');
      void ensureNotifications();
      void remindNotes(ids, at);
    } else if (t.startsWith('body:')) {
      const all = list.filter((id) => ids.includes(id)).map((id) => ({ id, name: nameOf(getState().notes.find((n) => n.id === id)!) }));
      editors.get(t.slice(5))?.link(all, at.x, at.y);
    } else if (t === 'calendar') toast('Calendar 위에서 잠시 멈추면 달력이 열립니다. 날짜에 놓으면 그날 08시로 리마인더를 겁니다');
    else if (t.startsWith('place:')) {
      const [, anchor, half] = t.split(':');
      void placeNotes(list.filter((id) => ids.includes(id)), anchor, half === 'down', list);
    } else dropNotes(t, ids);
    setPicked(new Set());
    setDrawer(false);
  };

  const anchor = useRef<Anchor | null>(null);
  const click = (e: React.MouseEvent, id: string) => {
    if (clickSuppressed()) return;
    const next = pickByClick(e, id, groups.flatMap((g) => g.notes.map((n) => n.id)), picked, anchor);
    if (next) setPicked(next);
    else {
      unfold(id, {}, e.currentTarget as HTMLElement);
      if (listing && !roomy) { setListed(false); stopSearch(); }
    }
  };
  /** 메모를 끌어 순서를 바꿀 수 있는 목록인지 */
  const movable = sorted === 'manual' && !['reminders', 'trash', 'recent'].includes(section.k);
  /** 폴더를 고르면 골라 둔 메모를 놓고, 메모를 고르면 골라 둔 폴더를 놓는다 */
  const picksOf = (from: 'side' | 'list'): FolderPicks => ({
    ids: folders.from === from ? folders.ids : NONE,
    set: (ids) => { setFolders({ from, ids }); if (ids.size) setPicked(new Set()); }
  });
  useEffect(() => { if (picked.size) setFolders((f) => (f.ids.size ? { ...f, ids: NONE } : f)); }, [picked]);
  const press = (e: React.PointerEvent, n: Note) => {
    // Ctrl이나 Shift를 누르고 끌면 옮기기가 아니라 영역 고르기다
    if (e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    const ids = () => (picked.has(n.id) ? [...picked] : [n.id]);
    // Inbox의 메모는 어느 쪽으로 밀어도 보관하고, 폴더나 Archive의 메모는 Inbox로 꺼낸다. 살짝 튕겨도 옮겨지므로 무엇을 옮겼는지 알린다
    if (!searching && !picked.size) {
      const el = e.currentTarget as HTMLElement;
      if (section.k === 'inbox') slideStart(e, el, { label: inDiary(n) ? 'Diary' : awayFolder(n)?.name ?? 'Archive', icon: SLIDES.away, run: () => void putAway([n.id]) });
      else if ((section.k === 'folder' || section.k === 'archive') && isAway(n)) slideStart(e, el, { label: '꺼내기', icon: SLIDES.out, run: () => void takeOut([n.id]) });
    }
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
        else if (!movable && !halves) setDrawer(true);
      },
      onMove: (x) => { if (phone && !halves && movable && x < 28) setDrawer(true); },
      accepts: (t) => {
        if (t.startsWith('body:')) return !ids().includes(t.slice(5));
        if (t === 'drive') return !!s.auth;
        if (!t.startsWith('place:')) return true;
        const anchor = t.split(':')[1];
        const g = groups.find((x) => x.notes.some((m) => m.id === n.id));
        // 고정한 메모와 고정하지 않은 메모는 따로 모이므로 같은 묶음 안에서만 옮긴다
        return movable && !ids().includes(anchor) && !!g?.notes.some((m) => m.id === anchor);
      },
      // 목록에서는 달력이 보이지 않으므로 끌던 채로 달력을 연다
      onDwell: (t) => {
        if (t !== 'calendar') return;
        void setSettings({ calView: 'month' });
        go({ k: 'calendar' });
        setDrawer(false);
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

  /** 고른 메모를 화면에 보이는 차례대로 이어 하나로 만들고 연다 */
  const merge = async () => {
    const id = await mergeNotes(groups.flatMap((g) => g.notes.map((n) => n.id)).filter((x) => picked.has(x)));
    if (!id) return;
    setPicked(new Set());
    show(id);
  };

  /** 화면에 떠 있는 메모. 두 개가 떠 있으면 마지막으로 만진 것 */
  const here = dual ? panes[active] : shown ? open : null;
  /** 단축키가 연 메모가 아니라 목록에서 고른 메모에 쓰이는지 */
  const chosen = picked.size > 0 && (dual || aside || !here);
  /** 고른 메모, 없으면 목록에서 커서가 있는 메모, 그것도 없으면 연 메모. row는 목록의 줄에 하는 일인지 */
  const aimed = (): { ids: string[]; row: boolean } => {
    if (chosen) return { ids: [...picked], row: true };
    const at = dual || aside || !here ? document.activeElement?.closest<HTMLElement>('article[data-id]')?.dataset.id : undefined;
    return at && at !== here?.id ? { ids: [at], row: true } : { ids: here ? [here.id] : [], row: false };
  };
  /** 연 메모의 단추. 계층형에서는 맨 위 줄에 있다 */
  const noteButton = (name: string) => document.querySelector<HTMLElement>(`${dual ? '.edit-pane.on' : ':is(.editor, .bar-note)'} .top-actions [aria-label="${name}"]`);
  const rowAt = (id: string) => document.querySelector<HTMLElement>(`article[data-id="${id}"]`);
  /** 보던 메모를 지우거나 보관했을 때 그 자리에 온 메모 */
  const leftAt = useRef<string | null>(null);
  // 목록의 네모(커서)는 연 메모를 따라간다. 앞의 줄에 남아 있으면 삭제나 보관이 그 줄에 쓰인다
  useEffect(() => {
    const at = document.activeElement?.closest<HTMLElement>('article[data-id]');
    if (!here || !(aside || dual) || !at || at.dataset.id === here.id) return;
    const row = rowAt(here.id);
    if (row) row.focus({ preventScroll: true });
    else at.blur();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here?.id]);
  /** 목록의 메모에 할 일을 그 자리에 연다. 고른 것 가운데 하나면 고른 것 모두에 하는 일이다. */
  const noteSpot = (id: string, at: At, keyboard: boolean) => {
    if (picked.size > 1 && picked.has(id))
      return openSpot(at, '고른 메모 메뉴', (close) => <PickedItems ids={[...picked]} all={() => run('all')} full={groups.every((g) => g.notes.every((n) => picked.has(n.id)))} trash={section.k === 'trash'} merge={() => void merge()} clear={() => setPicked(new Set())} close={close} />, keyboard);
    openSpot(at, '메모 메뉴', (close) => <NoteSpot id={id} openNote={openNote} close={close} />, keyboard);
  };
  /** 폴더에서 새 폴더를 만들 자리. 폴더를 보고 있지 않으면 Notes 아래다 */
  const askNewFolder = () => {
    if (room) return toast('2차 로그인하면 쓸 수 있습니다');
    const button = document.querySelector<HTMLElement>('.topbar [aria-label="새 폴더"]');
    if (button) return button.click();
    const into = section.k === 'folder' ? section.id : NOTES;
    openSpot(document.querySelector(`.side [data-drop="folder:${into}"]`) ?? { x: 24, y: 80 }, '새 폴더', (close) => <NewFolder done={(name) => { close(); void addFolder(name, into); }} />, true);
  };
  /** 두 메모를 나란히 본다. 이미 그러고 있으면 마지막으로 만진 메모만 남긴다 */
  const togglePair = () => {
    if (!wide) return toast('화면이 넓을 때만 두 메모를 같이 볼 수 있습니다');
    if (dual) { setPanes([panes[active] ?? panes[1 - active]]); return setActive(0); }
    if (pair) return go({ k: 'inbox' });
    const two = [...picked];
    if (two.length === 2) {
      setPicked(new Set());
      setPanes(two.map((id) => ({ id, isNew: false })));
      return setActive(0);
    }
    const now = here ? editors.get(here.id) : undefined;
    if (!beside) return toast('메모를 열거나 두 개를 고른 다음 눌러 주세요');
    void (now ? now.flush() : Promise.resolve()).then(beside);
  };
  /** 찾기 칸으로 간다. 이어서 치는 글자를 놓치지 않게 누른 그 자리에서 커서를 넣는다. */
  const focusSearch = () => {
    setDrawer(false);
    // 눕힌 휴대폰이나 Drive에서 파일을 고르는 동안에는 찾는 중이라야 숨어 있던 칸이 나온다.
    setFinding(true);
    if (!intoSearch()) setSeek((n) => n + 1);
  };
  /** 목록의 이전 메모나 다음 메모. 열어 둔 메모가 있으면 바꿔 열고, 없으면 커서만 옮긴다. */
  const stepNote = (d: number, open = !!here) => {
    if (own) return;
    const order = groups.flatMap((g) => g.notes.map((n) => n.id)).filter((id) => !open || !dual || panes[1]?.id !== id);
    const at = order.indexOf((open ? (dual ? panes[0] : here)?.id : document.activeElement?.closest<HTMLElement>('article[data-id]')?.dataset.id) ?? '');
    // 보던 메모를 지우거나 보관한 뒤에는 그 자리에서 이어 간다
    const left = at < 0 ? order.indexOf(leftAt.current ?? '') : -1;
    const id = order[left >= 0 ? (d > 0 ? left : Math.max(0, left - 1)) : at < 0 ? (d > 0 ? 0 : order.length - 1) : at + d];
    if (!id) return;
    leftAt.current = null;
    const row = rowAt(id);
    if (open) {
      // 넘겨 가며 보는 메모가 단축키의 대상이다. 앞서 골라 둔 것이 남아 있으면 보지 않는 메모가 지워진다
      if (picked.size) setPicked(new Set());
      if (folders.ids.size) setFolders({ ...folders, ids: NONE });
      show(id);
    } else row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
  };
  /** 단축키가 하는 일 */
  const run = (c: Cmd): void => {
    const inCalendar = own && section.k === 'calendar' && !here;
    switch (c) {
      case 'new':
        if (inCalendar && calendarKeys.current?.write()) return;
        setPicked(new Set());
        return void create('text');
      case 'ask': return inCalendar && calendarKeys.current?.write() ? undefined : startAsk();
      case 'newFolder': return askNewFolder();
      case 'findAll':
        setAsk(false);
        setWithin(null);
        setPicked(new Set());
        if (here && !dual && !aside) close();
        if (section.k === 'trash' || section.k === 'calendar') setSection({ k: 'inbox' });
        return focusSearch();
      case 'inbox': case 'reminders': case 'recent': case 'calendar': case 'suggest': case 'diary': case 'ledger':
        if (room ? c !== 'inbox' && c !== 'calendar' : lite && c === 'suggest') return;
        if (here && !dual && !aside) close();
        return go({ k: c });
      case 'favourite': case 'archived': case 'drive': case 'deleted':
        if (room || (lite && c === 'drive')) return;
        if (here && !dual && !aside) close();
        return go({ k: c === 'archived' ? 'archive' : c === 'deleted' ? 'trash' : c });
      case 'up':
        if (section.k === 'drive' && !section.path) return;
        if (section.k !== 'folder' && section.k !== 'drive') return;
        if (here && !dual && !aside) close();
        if (section.k === 'drive') return setSection({ k: 'drive', path: parentOf(section.path!) });
        { const p = upper(section.id); return go(p ? { k: 'folder', id: p } : { k: 'inbox' }); }
      case 'back': return void back.current(false);
      case 'cards': case 'list': case 'split': return own || dual ? undefined : setView(c);
      case 'pair': return togglePair();
      case 'side': return menu();
      case 'full': return fullScreen();
      case 'shelf': return shelfKey.current?.() ? undefined : toast('클립보드가 비어 있습니다. 메모나 파일을 화면 오른쪽 아래로 끌어다 놓으면 올려 둡니다');
      case 'prev': case 'next': return stepNote(c === 'next' ? 1 : -1);
      case 'save': return void saveAll();
      case 'date': return insertText(dayKey(new Date()), here?.id);
      case 'time': return insertText(hhmm(Date.now()), here?.id);
      case 'undo': return undoLast();
      case 'settings': return room ? undefined : setShowSettings(!showSettings);
      case 'lock': return lockWeb();
      case 'float':
        if (view !== 'split' || dual) return toast('계층형으로 메모를 볼 때 쓰는 단축키입니다');
        return void setSettings({ float: !settings.float });
      case 'keys': return setShowSettings(showSettings === 'keys' ? false : 'keys');
      case 'all': {
        const ids = groups.flatMap((g) => g.notes.map((n) => n.id));
        if (ids.length) anchor.current = { id: ids[0], base: new Set(ids) };
        return setPicked(new Set(ids));
      }
      case 'photo': case 'file': case 'sketch': case 'table': {
        if (!here) return toast('메모를 연 다음 눌러 주세요');
        const ed = editors.get(here.id);
        return (c === 'table' ? ed?.table() : ed?.add(c)) ? undefined : toast('읽기 모드이거나 잠겨진 메모라 넣을 수 없습니다');
      }
      case 'paste': {
        const to = hands.here();
        return to === 'inbox' || to?.startsWith('folder:') ? void pasteNotes(to === 'inbox' ? null : to.slice(7)) : toast('폴더나 Inbox를 연 다음 눌러 주세요');
      }
      default: break;
    }
    // 고른 메모나 연 메모에 하는 일
    const { ids, row } = aimed();
    const list = notes.filter((n) => ids.includes(n.id));
    const folder = !list.length && !room ? (folders.ids.size ? { ids: [...folders.ids], el: document.querySelector('.head.select') } : focusedFolder() && { ids: [focusedFolder()!.id], el: focusedFolder()!.el }) : null;
    if (inCalendar && (c === 'trash' ? calendarKeys.current?.remove() : c === 'more' && calendarKeys.current?.more())) return;
    if (section.k === 'drive' && own && !here && (c === 'trash' ? driveKeys.current?.remove() : c === 'rename' ? driveKeys.current?.rename() : c === 'more' && driveKeys.current?.more())) return;
    if (folder && c === 'trash') return askRemoveFolders(folder.ids, folder.el ?? { x: 24, y: 80 }, () => setFolders({ ...folders, ids: NONE }));
    if (folder && c === 'more') return folderSpot(folder.ids[0], picksOf(folders.from), folder.el ?? { x: 24, y: 80 }, true);
    if (c === 'rename') {
      if (folder?.ids.length === 1) return askFolderName(folder.ids[0], folder.el ?? { x: 24, y: 80 });
      if (!list.length && section.k === 'folder' && !own) return askFolderName(section.id, document.querySelector('.bar-title h1') ?? { x: 24, y: 80 });
      if (list.length !== 1) return toast(list.length ? '하나만 고른 다음 눌러 주세요' : '메모나 폴더를 고른 다음 눌러 주세요');
      setPicked(new Set());
      const ed = editors.get(ids[0]);
      if (ed) return ed.rename() ? undefined : toast('읽기 모드이거나 Deleted에 있는 메모라 고칠 수 없습니다');
      return show(ids[0], { rename: true });
    }
    if (c === 'cut' || c === 'copy') {
      if (!list.length) return;
      if (list.some((n) => n.trashed)) return toast('Deleted에 있는 메모입니다');
      if (c === 'cut' && list.some(inDiary)) return toast('일기와 가계부의 메모는 옮길 수 없습니다');
      hold(ids, c === 'cut');
      return setPicked(new Set());
    }
    if (c === 'replace' || c === 'findNext' || c === 'findPrev' || c === 'print') {
      const ed = list.length === 1 ? editors.get(ids[0]) : undefined;
      if (c === 'findNext' || c === 'findPrev') return ed ? ed.step(c === 'findNext' ? 1 : -1) : run('find');
      if (c === 'print') return ed ? ed.print() : toast('메모를 연 다음 눌러 주세요');
      if (ed) return ed.replace() ? undefined : toast('읽기 모드이거나 Deleted에 있는 메모라 고칠 수 없습니다');
      if (list.length !== 1) return toast('메모를 연 다음 눌러 주세요');
      setPicked(new Set());
      return show(ids[0], { find: 'swap' });
    }
    if (c === 'find') {
      if (!list.length) {
        if (own && calendarFind.current) return calendarFind.current();
        return run('findAll');
      }
      if (list.length > 1) {
        setPicked(new Set());
        setAsk(false);
        setQ('');
        setFilters([]);
        setWithin(ids);
        return focusSearch();
      }
      setPicked(new Set());
      const ed = editors.get(ids[0]);
      if (ed) return ed.find();
      return list[0].locked && !s.unlocked ? toast('잠겨진 메모입니다. 먼저 잠금을 풀어 주세요') : show(ids[0], { find: true });
    }
    if (!list.length) return toast('메모를 열거나 고른 다음 눌러 주세요');
    if (c === 'more' && row) return noteSpot(ids[0], rowAt(ids[0]) ?? { x: innerWidth / 2, y: 120 }, true);
    if (list.some((n) => n.trashed)) return toast('Deleted에 있는 메모입니다');
    if (c === 'more' || c === 'remind' || c === 'tag') {
      const el = row ? rowAt(ids[0]) : noteButton(c === 'remind' ? '리마인더' : '메뉴');
      if (!el && !row) return toast('잠겨진 메모입니다. 먼저 잠금을 풀어 주세요');
      if (c === 'tag') return openSpot(el ?? { x: innerWidth / 2, y: 120 }, '태그', () => <TagSpot ids={ids} />, true);
      if (!row) return el!.click();
      return ids.length > 1 ? toast('리마인더는 메모 하나에 겁니다. 하나만 골라 주세요') : openSpot(el ?? { x: innerWidth / 2, y: 120 }, '리마인더', (close) => <ReminderSpot id={ids[0]} close={close} />, true);
    }
    if (c === 'move' && row && !chosen) return openSpot(rowAt(ids[0]) ?? { x: innerWidth / 2, y: 120 }, '폴더', (close) => <FolderMenu value={list[0].folderId} onPick={(f) => { close(); void moveToFolder(ids, f); }} />, true);
    if (c === 'move') {
      const button = document.querySelector<HTMLElement>(chosen ? '.head.select [aria-label="폴더"]' : dual ? '.edit-pane.on .place' : ':is(.editor, .bar-note) .place');
      return button ? button.click() : toast('잠겨진 메모입니다. 먼저 잠금을 풀어 주세요');
    }
    if (c !== 'trash' && c !== 'archive' && c !== 'pin' && c !== 'fav') return;
    const act = () => actOn(c, ids, list);
    /** 보관하거나 지운 메모는 닫는다 */
    const leaving = c === 'trash' || c === 'archive';
    const mine = here && ids.includes(here.id) ? editors.get(here.id) : undefined;
    /** 지운 줄에 커서가 있었으면 다음 줄로 옮긴다 */
    const order = !chosen && leaving ? groups.flatMap((g) => g.notes.map((n) => n.id)) : [];
    const next = order[order.indexOf(ids[0]) + 1] ?? order[order.indexOf(ids[0]) - 1];
    const beyond = row ? next : undefined;
    if (!row && leaving) leftAt.current = next ?? null;
    void (async () => {
      if (mine) await (leaving ? mine.leave(act) : mine.flush().then(act));
      else {
        await act();
        if (leaving && here && ids.includes(here.id)) close();
      }
      if (chosen) setPicked(new Set());
      if (beyond) requestAnimationFrame(() => rowAt(beyond)?.focus());
    })();
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    // 설정이나 도면이 위에 떠 있거나 위키 문서를 고치는 중에는 메모를 건드리지 않는다
    const busy = !!document.querySelector('.settings, .sheet, .versions, .doc-edit, .pageview');
    const c = commandOf(e);
    if (!c) {
      if (busy || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      // 한글 자판이면 글자가 달라지므로 글쇠의 자리로 본다
      const jk = { KeyJ: 1, KeyK: -1 }[e.code];
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.shiftKey && !typing() && !document.querySelector('.popover, .modal .ask-save, .event-form')) {
        // 누르고 있어도 한 번만 한다
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'Backspace') return void back.current(false);
        // 연 메모를 보는 중이면 목록에서 고르거나 커서를 둔 것이 있을 때만 지운다
        const aim = document.activeElement?.closest('article[data-id], [data-folder]');
        return !here || picked.size || folders.ids.size || aim ? run('trash') : undefined;
      }
      if (jk && !e.shiftKey && !typing() && !document.querySelector('.popover') && !(own && section.k === 'calendar')) {
        e.preventDefault();
        return stepNote(jk);
      }
      // 목록의 메모에 커서가 있으면 화살표로 움직이고 Enter로 연다
      if (d && !e.shiftKey && document.activeElement?.matches('article[data-id]')) {
        e.preventDefault();
        stepNote(d, false);
      }
      return;
    }
    // 캘린더의 Ctrl+C는 글자를 골라 둔 때가 아니면 새 일정을 쓴다
    const selected = !!window.getSelection()?.toString();
    if (c === 'copy' && own && section.k === 'calendar' && !here && !typing() && !busy && !selected && !document.querySelector('.popover')) {
      if (!calendarKeys.current?.write()) return;
      e.preventDefault();
      return e.stopPropagation();
    }
    // 메모를 옮기거나 복사하는 글쇠는 목록에서만 맡는다. 글자를 골라 두었거나 고른 메모가 없으면 브라우저가 하던 일을 한다
    if ((c === 'cut' || c === 'copy' || c === 'paste') && (own || typing() || busy || selected || (c === 'paste' ? !holding() : !aimed().row))) return;
    // 뒤로 가기 글쇠는 주소가 있는 화면이면 방문 기록을 맞추는 쪽에서 받는다
    if (c === 'back' && stepsOnWeb) return;
    // 글을 치는 중의 Ctrl+A와 Ctrl+Z, 도면이나 저장한 페이지의 Ctrl+F는 원래 하던 일을 한다
    if ((c === 'all' || c === 'undo') && (typing() || busy || (c === 'all' && own) || (c === 'all' && (dual ? !listing : !!here && !aside)))) return;
    // 일정을 쓰는 중의 Ctrl+S는 그 일정을 저장한다
    if (c === 'save' && document.querySelector('.event-form')) {
      // 적던 시각은 칸을 벗어나야 들어간다
      if (!e.ctrlKey) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); if (!e.repeat) setTimeout(() => document.querySelector<HTMLFormElement>('.event-form')?.requestSubmit()); }
      return;
    }
    if (c === 'full') { e.preventDefault(); return void (e.repeat || run(c)); }
    // 필기장의 F3은 OSNAP을 켜고 끈다
    if (busy && (c === 'findNext' || c === 'findPrev')) return e.preventDefault();
    if (busy && (c === 'find' || c === 'findAll' || c === 'ask' || c === 'date' || c === 'time')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat && !['prev', 'next', 'findNext', 'findPrev'].includes(c)) return;
    if (busy && !(showSettings && (c === 'settings' || c === 'keys'))) return;
    run(c);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, []);

  /** 찾는 칸에서 누른 글쇠 */
  const searchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (ask || e.ctrlKey)) {
      e.preventDefault();
      return sendAsk(q);
    }
    if (ask) return;
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      // 찾은 목록의 첫 메모로 커서를 옮긴다
      e.preventDefault();
      setFinding(false);
      const first = document.querySelector<HTMLElement>('.list-pane article[data-id]');
      if (first) first.focus();
      else e.currentTarget.blur();
    }
  };

  const heading = titleOf({ meta, section, needle, filters, within }, !!wiki && phone);

  const trash = section.k === 'trash';
  const canCreate = !trash && section.k !== 'archive' && section.k !== 'favourite' && !own;
  const goWiki = (n: WikiNav) => go({ k: 'wiki', id: n.tab, doc: n.doc });
  const showFolder = section.k !== 'folder' || searching;

  const list = (
    <NoteList groups={groups} view={view} plain={view === 'split' || stacked} picked={picked} active={dual ? panes[0]?.id : view === 'split' ? open?.id : undefined} click={click} press={press} openNote={openNote} menu={noteSpot} showFolder={showFolder} home={section.k === 'folder' && !searching ? section.id : undefined} movable={movable} resetKey={`${JSON.stringify([section, filters, within])}${needle}`}
      extra={kids.length ? <FolderRows list={kids} go={(id) => go({ k: 'folder', id })} picks={room ? undefined : picksOf('list')} start={() => { if (!phone) setShowSide(true); else if (!halves) setDrawer(true); }} /> : found && <WikiHits hits={found.docs} records={found.recs} words={words} go={goWiki} openRecord={setRecord} />} />
  );

  const placeholder = ask ? 'Claude에게 묻거나 시킬 말' : within ? `고른 메모 ${within.length}개에서 찾기` : 'Search';
  const sortMenu = !own && (!['recent', 'archive'].includes(section.k) || searching) && (
    <PopButton label="정렬" icon={<ArrowUpDown size={19} />}>
      {(close) => (
        <div className="menu">
          {(Object.keys(SORTS) as SortKey[]).map((k) => (
            <button type="button" key={k} className={`menu-item${sorted === k ? ' on' : ''}`} onClick={() => { void setSort(sectionKey(section), k); close(); }}>{SORTS[k]}</button>
          ))}
        </div>
      )}
    </PopButton>
  );
  const backToPair = pair && !dual && <button type="button" className="btn ghost" onClick={() => go({ k: 'inbox' })}><Columns2 size={17} /> 두 메모로 돌아가기</button>;
  /** 두 메모 왼쪽의 목록을 펴고 접는다 */
  const listSwitch = dual && <button type="button" className={`icon${listing ? ' on' : ''}`} aria-pressed={listing} onClick={() => { if (listing) stopSearch(); setListed(!listing); }} aria-label={listing ? '목록 접기' : '목록 펴기'} title={listing ? '목록 접기' : '목록 펴기'}><PanelLeft size={20} /></button>;

  /** 보기 방식을 바꾼다. 옆 칸에 띄워 둔 메모가 목록을 덮는 창으로 떠오르지 않게 닫는다. */
  const setView = (v: ViewMode) => {
    if (view === 'split' && v !== 'split' && !pair) closePane(0);
    if (lying) setFlat(v);
    else void setSettings({ view: v });
  };
  /** 눕힌 휴대폰에서는 찾기 칸을 단추로 줄여 두고 찾을 때만 펼친다 */
  /** 캘린더는 맨 위 줄에 달 이름과 제 단추를 놓는다. 찾기도 일정에서 찾는다. */
  const calHead = own && section.k === 'calendar' && !dual;
  const seeking = rail && !calHead && (finding || ask || searching);
  /** 휴대폰에서는 조건 창이나 묻기 창을 검색창과 함께 화면 가득 띄운다 */
  const seekFull = (phone || rail) && !calHead && (ask || (finding && !q && !within));
  /** 목록의 제목을 맨 위 줄에 놓는다. 눕힌 휴대폰은 그 줄이 세로라 목록 위에 그대로 둔다. */
  const topTitle = !rail && !own && !wiki && !dual;
  /** Drive도 지금 폴더와 단추를 맨 위 줄에 놓는다 */
  const driveHead = !rail && own && section.k === 'drive' && !dual;
  /** 휴대폰의 맨 위 줄: 메뉴, 가운데의 제목, 돋보기와 나머지를 모은 단추 */
  const small = phone && !calHead;
  /** 계층형에서 메모의 위쪽 줄까지 맨 위 한 줄에 놓았는지 */
  const joined = topTitle && aside && !!noteBar && fits;
  /** 메모를 고르면 맨 위 줄이 고른 메모에 할 일로 바뀐다. 고른 메모를 두고 Claude에게 묻는 동안에는 찾기 칸을 둔다. */
  const chosenFolders = folders.from === 'list' && folders.ids.size > 0;
  const selecting = topTitle && (picked.size > 0 || chosenFolders) && !ask;
  const selection = chosenFolders ? <FolderBar ids={[...folders.ids]} clear={() => setFolders({ from: 'list', ids: NONE })} /> : <SelectionBar ids={[...picked]} all={() => run('all')} full={groups.every((g) => g.notes.every((n) => picked.has(n.id)))} trash={trash} merge={() => void merge()} clear={() => setPicked(new Set())} />;
  const emptyTrash = trash && total > 0 && !searching && (
    <button type="button" className="btn ghost" onClick={() => window.confirm(`Deleted의 메모 ${total}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`) && void deleteForever(groups[0].notes.map((n) => n.id))}>Deleted 비우기</button>
  );
  const newNote = canCreate && !phone && !tablet && (
    <button type="button" className="btn new-note" onClick={() => void create('text')} aria-label="새 메모" title={`새 메모 (${isNative || matchMedia('(display-mode: standalone)').matches ? 'Ctrl+N' : 'Alt+N'})`}><Plus size={18} />{!rail && <span className="wide">새 메모</span>}</button>
  );
  /** 폴더를 열어 두었을 때 그 안에 폴더를 더한다 */
  const newFolder = section.k === 'folder' && !room && !searching && (!dual || listing) && (
    <PopButton label="새 폴더" icon={<FolderPlus size={19} />}>{(close) => <NewFolder done={(name) => { close(); if (name) void addFolder(name, section.id); }} />}</PopButton>
  );
  /** 휴대폰에서는 보기 방식, 정렬, 폴더 추가를 한 단추에 모아 제목을 가운데에 놓을 자리를 만든다 */
  const phoneMenu = small && topTitle && (
    <PopButton label="보기와 정렬" icon={<EllipsisVertical size={20} />}>
      {(close) => <PhoneMenu view={chosenView} setView={(v) => { close(); setView(v); }} sort={sortMenu ? sorted : null} setSort={(k) => { close(); void setSort(sectionKey(section), k); }}
        add={section.k === 'folder' && !room && !searching ? (name) => { close(); if (name) void addFolder(name, section.id); } : undefined} />}
    </PopButton>
  );
  const editor = (o: Open, n: Note, i: number, inline: boolean) => (
    <Fence key={n.id} where="메모 편집기" of={n.id} close={() => (inline ? closePane(i) : fold())} inline={inline}><NoteEditor note={n} isNew={o.isNew} startWith={o.startWith} find={o.find} rename={o.rename} top={inline && joined ? noteBar : null} onClose={() => (inline ? closePane(i) : fold())} inline={inline} openNote={openNote} openEvent={openEvent} onBeside={beside} phone={phone} /></Fence>
  );
  const burger = <button type="button" className={`icon burger${trouble ? ' trouble' : ''}${late ? ' late' : ''}`} onClick={menu} aria-pressed={stacked ? halves : undefined} aria-label="메뉴" title={trouble ? '메뉴: 동기화에 문제가 있습니다' : late ? '메뉴: 백업한 지 한 달이 넘었습니다' : '메뉴'}><Burger size={22} /></button>;
  const viewSwitch = !own && !dual && <div className="view-switch" role="group" aria-label="보기 방식">
    {VIEWS.map(([v, I, label]) => (
      <button type="button" key={v} className={`icon${view === v ? ' on' : ''}`} onClick={() => setView(v)} aria-pressed={view === v} aria-label={label} title={label}><I size={19} /></button>
    ))}
  </div>;
  /** 오른쪽 아래의 새로 쓰기 단추. 태블릿에서는 늘 두고, 펜으로 그리기도 함께 둔다. */
  const fab = canCreate && !picked.size && !chosenFolders && (tablet ? aside || !shown : phone && !shown) && (
    <div className="fab-row">
      {tablet && <button type="button" className="fab small" onClick={() => void create('draw')} aria-label="새 스케치" title="펜으로 그리기"><Brush size={20} /></button>}
      <button type="button" className="fab" onClick={() => void create('text')} aria-label="새 메모" title="새 메모"><Plus size={26} /></button>
    </div>
  );

  const searchEl = !calHead && (
    <div className={`search-box${seekFull ? ' full' : ''}${(small ? !(finding || ask || searching) : tight && !rail) && !seekFull ? ' tight' : ''}`} ref={searchBox}>
      {seekFull && <button type="button" className="icon seek-back" onClick={() => { if (ask) { setAsk(false); setQ(''); } setFinding(false); (document.activeElement as HTMLElement | null)?.blur(); }} aria-label="찾기 닫기" title="찾기 닫기"><ArrowLeft size={20} /></button>}
      <label className="search">
        {ask ? <MessageCircleQuestion size={18} /> : <Search size={18} />}
        <input value={q} onChange={(e) => { setQ(e.target.value); }} onFocus={() => setFinding(true)} onClick={() => setFinding(true)} onKeyDown={searchKey} placeholder={placeholder} aria-label="Search" enterKeyHint="search" autoComplete="off" />
        {(searching || ask) && <button type="button" className="icon small" onClick={() => { if (ask) { setAsk(false); setQ(''); } else if (q) setQ(''); else stopSearch(); setFinding(false); }} aria-label={ask ? 'Claude에게 묻기 그만두기' : '찾기 지우기'}><X size={16} /></button>}
      </label>
      {ask && <AskPanel q={q} open={looking} pick={setQ} go={() => sendAsk(q)} />}
      {finding && !q && !within && !ask && (
        <Finder meta={meta} filters={filters} ask={lite ? undefined : startAsk} pick={(f) => {
          setFilters(toggleFilter(filters, f));
          setFinding(false);
          // 휴대폰에서는 자판이 결과를 가리지 않게 내린다
          if (phone) (document.activeElement as HTMLElement | null)?.blur();
        }} />
      )}
    </div>
  );

  /** 메모 목록이 있는 칸 */
  const listPane = (
    <div className={`list-pane pickable${topTitle ? ' bare' : ''}`} onPointerDown={marquee}>
      <PullSync />
      {topTitle ? null : picked.size > 0 || chosenFolders ? selection : (
        <div className="head">
          <h1>{heading}</h1>
          <span className="grow" />
          {emptyTrash}
          {newNote}
        </div>
      )}
      {within && (
        <div className="filter-row">
          <span className="chip word">고른 메모 {within.length}개<button type="button" onClick={() => setWithin(null)} aria-label="고른 메모에서 찾기 끝내기" title="전체에서 찾기"><X size={14} /></button></span>
        </div>
      )}
      {needle && !within && !trash && !lite && <button type="button" className="ask-row" onClick={() => sendAsk(needle)}><MessageCircleQuestion size={18} /><span className="grow">Claude에게 묻기: ‘{needle}’</span>{!phone && <kbd>Ctrl+Enter</kbd>}</button>}
      {filters.length > 0 && <FilterChips meta={meta} filters={filters} remove={(f) => setFilters(filters.filter((x) => !sameFilter(x, f)))} more={() => { setQ(''); setFinding(true); }} />}
      {trash && total > 0 && <p className="dim pane-note">{keepDays(meta) ? `Deleted에 넣은 지 ${keepText(keepDays(meta))}${josa(keepText(keepDays(meta)), '이')} 지난 메모는 완전히 지워집니다` : 'Deleted에 넣은 메모는 직접 지울 때까지 그대로 있습니다'}{!room && <button type="button" className="doc-link" onClick={() => setShowSettings('find')}>기간 바꾸기</button>}</p>}
      {held && <p className="pane-note" role="status">드롭박스에서 메모 {held.ids.length}개가 없어져 지우지 않고 두었습니다 <button type="button" className="doc-link" onClick={() => setHeldLater(0)}>정하기</button></p>}
      {s.first && <p className="dim pane-note" role="status">{s.first.all ? `메모를 받는 중입니다 (${s.first.done.toLocaleString()} / ${s.first.all.toLocaleString()}). 받은 메모는 지금 찾고 고칠 수 있습니다` : `글을 받았습니다 (${s.first.done.toLocaleString()}개). 찾기와 고치기는 지금 됩니다. 사진과 파일은 이어서 받습니다`}</p>}
      {s.ready && total === 0 && !found && !kids.length ? <Empty section={section} q={searching} none={!s.first && !notes.some((n) => !n.trashed)} /> : list}
      {aside && fab}
      {view === 'list' && !phone && total > 0 && <OneGrip frame={frame} />}
    </div>
  );

  return (
    <div className={`app${halves ? ' halves' : showSide && !(slides && rail) ? '' : ' no-side'}${rail ? ' rail' : ''}${seeking ? ' seeking' : ''}`} ref={frame} data-icons={icons || undefined} style={widths(settings)}>
      <header className={`topbar${selecting && !joined ? ' picking' : ''}${(topTitle || driveHead || small) && (finding || ask || searching) ? ' typing' : ''}${small ? ' small' : ''}`}>
        {selecting && !joined ? <>{!phone && burger}{selection}{!phone && viewSwitch}</> : small ? (
          <>
            {burger}
            {driveHead ? <div className="bar-title drive-bar" ref={setCalBar} /> : <div className="bar-title"><h1>{heading}</h1></div>}
            <div className="bar-end">
              {driveHead && <div className="bar-tools" ref={setToolBar} />}
              {searchEl}
              {topTitle && emptyTrash}
              {phoneMenu}
              <LoginButton openSettings={() => setShowSettings(true)} />
            </div>
          </>
        ) : !rail && !calHead ? (
          <>
            <div className={`bar-start${driveHead ? ' wide' : ''}${selecting ? ' picking' : ''}`}>
              {selecting ? selection : <>
                {burger}
                {listSwitch}
                {driveHead && <div className="bar-title drive-bar" ref={setCalBar} />}
                {topTitle && <div className="bar-title"><h1>{heading}</h1></div>}
                {searchEl}
              </>}
            </div>
            {topTitle && aside && <div className="bar-note" ref={setNoteBar} />}
            {backToPair}
            {topTitle && emptyTrash}
            {newFolder}
            {viewSwitch}
            {(!dual || listing) && sortMenu}
            <LoginButton openSettings={() => setShowSettings(true)} />
            {topTitle && newNote}
          </>
        ) : (
          <>
            {burger}
            {listSwitch}
            {rail && !calHead && <button type="button" className={`icon seek${seeking ? ' on' : ''}`} onPointerDown={(e) => e.preventDefault()} onClick={() => { if (seeking) { stopSearch(); (document.activeElement as HTMLElement | null)?.blur(); } else { setFinding(true); focusSearch(); } }} aria-pressed={seeking} aria-label="찾기" title="찾기"><Search size={20} /></button>}
            {calHead && <div className="cal-bar" ref={setCalBar} />}
            {searchEl}
            {backToPair}
            {newFolder}
            {viewSwitch}
            {(!dual || listing) && sortMenu}
            <LoginButton openSettings={() => setShowSettings(true)} />
          </>
        )}
      </header>

      {slides && <div className={`scrim${drawer ? ' show' : ''}`} onClick={() => setDrawer(false)} />}
      <aside className={`side${slides ? ' drawer' : ''}${slides && drawer ? ' open' : ''}`} inert={slides && !drawer}>
        <Fence where="왼쪽 메뉴"><Sidebar section={section} go={go} away={slides && !drawer} icons={icons} picks={picksOf('side')} bar={folders.from === 'side' && folders.ids.size > 0} openSettings={(part) => { setShowSettings(part ?? true); setDrawer(false); }} openLogin={() => { setLinking(true); setDrawer(false); }} openPresets={() => { setPresets(true); setDrawer(false); }} openCalSettings={() => { setShowSettings('cal'); setDrawer(false); }} /></Fence>
      </aside>
      {!slides && !halves && showSide && <SideGrip frame={frame} icons={icons} setIcons={setThin} least={SIDE_ICONS} />}

      <Fence where={`${section.k} 화면`} of={`${sectionKey(section)} ${view} ${q}`}>
      {dual ? (
        <main className={`main dual${listing ? ' listed' : ''}`}>
          {listing && listPane}
          {listing && <ListGrip frame={frame} />}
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
        <CalendarView phone={slides} bar={calHead ? calBar : null} openNote={openNote} remind={room ? undefined : (d) => void remindOn(d)} writeFor={room ? undefined : (e) => void writeFor(e)} busy={!!shown || showSettings !== false}
          findNotes={(text) => { go({ k: 'inbox' }); setQ(text); }} />
      ) : own && section.k === 'suggest' ? (
        <SuggestView openNote={openNote} openSettings={() => setShowSettings(true)} />
      ) : own && section.k === 'diary' ? (
        <DiaryView openNote={openNote} write={(d) => void writeDiary(d)} heading={heading} />
      ) : own && section.k === 'ledger' ? (
        <LedgerView openNote={openNote} heading={heading} />
      ) : own && section.k === 'drive' ? (
        <DriveView path={section.path ?? ''} go={(path) => setSection(path ? { k: 'drive', path } : { k: 'drive' })} bar={driveHead ? calBar : null} tools={small ? toolBar : null} openSettings={() => setShowSettings(true)} />
      ) : wiki ? (
        <main className={`main wiki${phone || wiki.id === 'records' ? '' : ' split'}`}>
          <WikiPane nav={{ tab: wiki.id, doc: wiki.doc }} go={goWiki} phone={phone} openNote={openNote} openSettings={() => setShowSettings(true)} />
          {!phone && wiki.id !== 'records' && <ListGrip frame={frame} />}
        </main>
      ) : (
      <main className={`main ${view}${view === 'split' && !aside ? ' wide-list' : ''}`}>
        {listPane}
        {aside && (
          <div className="edit-pane" data-drop={beside && 'pane:0'}>
            {shown ? <EditorSlot /> : <p className="edit-empty">왼쪽에서 메모를 고르세요</p>}
          </div>
        )}
        {aside && <ListGrip frame={frame} />}
      </main>
      )}
      </Fence>

      {!aside && !dual && fab}

      {!aside && !dual && shown && (
        <Backdrop close={fold}><EditorSlot />{!phone && !rail && <><NoteGrip frame={frame} side="left" /><NoteGrip frame={frame} side="right" /></>}</Backdrop>
      )}
      {!dual && shown && hosted(editor(open, shown, active, aside))}
      {record && <Fence where="업무 기록 창" close={() => setRecord(null)}><RecordPopup id={record} all={entries(s.wiki.files, notes)} close={() => smooth('fade', () => setRecord(null))} openNote={openNote} /></Fence>}
      {presets && <Fence where="캘린더 프리셋 창" close={() => setPresets(false)}><Presets close={() => smooth('fade', () => setPresets(false))} /></Fence>}
      {toUpload && <Fence where="Drive 폴더 고르기" close={() => setToUpload(null)}><MoveBox name={toUpload.name} what={toUpload.what} close={() => setToUpload(null)} done={(dir) => { setToUpload(null); toUpload.done(dir); }} /></Fence>}
      <Fence where="새 버전 알림" hide><UpdateAsk /></Fence>
      <Fence where="암호화 안내" hide><SafeAsk /></Fence>
      {held && held.at !== heldLater && <Fence where="없어진 메모" close={() => setHeldLater(held.at)}><HeldAsk held={held} close={() => setHeldLater(held.at)} /></Fence>}
      {showSettings && <Fence where="설정" close={() => setShowSettings(false)}><Settings part={showSettings === true ? undefined : showSettings} inner={settingBack} open={(id) => { setShowSettings(false); openNote(id); }} close={() => smooth('fade', () => setShowSettings(false))} /></Fence>}
      <DragGhost />
      <SpotHost />
      <Fence where="클립보드 물음" hide><ShelfAsk /></Fence>
      <Fence where="클립보드" hide><Shelf open={openHeld} phone={phone} /></Fence>
      {linking && <Fence where="2차 로그인" close={() => setLinking(false)}><SecondLogin close={() => smooth('fade', () => setLinking(false))} /></Fence>}
      {asker && s.ready && <Fence where="로그인 허용" close={answered}><LetIn text={asker} close={() => smooth('fade', answered)} toSafe={() => setShowSettings('safe')} /></Fence>}
    </div>
  );
}
