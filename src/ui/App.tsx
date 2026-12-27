import { App as CapApp } from '@capacitor/app';
import type { JSONContent } from '@tiptap/core';
import {
  Archive, ArchiveRestore, ArrowLeft, ArrowUpDown, Bell, Brush, CheckCheck, Columns2, Combine, EllipsisVertical, Folder, FolderPlus, LayoutGrid, Menu as Burger, MessageCircleQuestion, Palette, Pin,
  Plus, Rows3, Search, Star, Tag, Trash2, X, Eye, EyeOff, Sigma
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { morningOf, onceAt } from '../core/bells';
import { editors } from '../editor/current';
import { NoteEditor, type StartWith } from '../editor/NoteEditor';
import { about } from '../core/errors';
import { Broken } from './Broken';
import { Fence } from './Fence';
import { allKeywords, awayAt, derivedText, folderOrder, folderPath, inDiary, NOTES, placeOf, sortOf, TODO, TRASH_DAYS, type EventLink, type Note, type SortKey } from '../core/model';
import { tieOf } from '../core/ties';
import type { FeedEvent } from '../core/ics';
import { forgetWanted, noteAt, readAddress, readIn, showAddress } from '../core/address';
import { nameOf } from '../core/calendar';
import { dayKey } from '../core/dates';
import { filler } from '../core/diary';
import { passes, sameFilter, toggleFilter, withChildren, type Filter } from '../core/filter';
import { josa } from '../core/josa';
import { lockWeb, SOLO } from '../core/lock';
import { isNative, Native, type Go } from '../core/native';
import { letterText, lettersOf } from '../core/letters';
import { nextDue } from '../core/reminders';
import {
  addFolder, addNote, attach, deleteForever, getState, isAway, mergeNotes, moveToFolder, onToast, openDiary, placeNotes, putAway, remindNotes, setAlertHandler, setColor, setContent, setFav, setFiredHandler, setGoHandler, setOpenHandler, setPairHandler, setPinned, setReadOnly, setSearchHandler, setSettings, setSort,
  setTrashed, setUnseen, syncNow, takeOut, toast, undoLast, useNotes, useStore, type Toast, type ViewMode
} from '../core/store';
import { entries, searchDocs, TABS } from '../core/wikiDocs';
import { deriveAll } from '../sheet/derive';
import { AskPanel, askClaude } from './Ask';
import { setBars, useMedia } from './bars';
import { calendarBack, calendarFind, CalendarView, showEvent } from './CalendarView';
import { hands, nodeFor } from './carry';
import { useDevice } from './device';
import { DiaryView } from './DiaryView';
import { parentOf } from '../core/drive';
import { DriveView } from './DriveView';
import { warmUp } from '../editor/warm';
import { clickSuppressed, installTouchGuard, marqueeStart, pickByClick, pressStart, type Anchor, slideStart, useDrag } from './dnd';
import { glide, rise, rowOf, smooth, spots, still, type Spots } from './motion';
import { EditorSlot, hosted } from './EditorHost';
import { Finder, FilterChips } from './Finder';
import { HoverTools, PickBadge } from './HoverTools';
import { commandOf, typing, type Cmd } from './keys';
import { LedgerView } from './Ledger';
import { ColorMenu, flatFolders, FolderMenu, TagMenu } from './menus';
import { announceAlerts, announceFired, ensureNotifications } from './notify';
import { Backdrop } from './Modal';
import { MoveBox } from './MoveBox';
import { NoteCard, NoteRow } from './NoteView';
import { PopButton } from './Popover';
import { PullSync } from './PullSync';
import { Presets } from './Presets';
import { Settings, type SettingPart } from './Settings';
import { land, noteItem, shelve, type Item } from './shelf';
import { Shelf, ShelfAsk } from './ShelfBox';
import { compareNotes, dropNotes, sectionKey, Sidebar, type Section } from './Sidebar';
import { SuggestView } from './SuggestView';
import { LoginButton, useSyncTrouble } from './Sync';
import { clock, CommandList, matchCommands, pathIn, Prompt, TermRow, type Command } from './Terminal';
import { SafeAsk } from './SafeAsk';
import { ClaudeLink } from './ClaudeLink';
import { LetIn } from './LetIn';
import { OpenApp, SignIn } from './SignIn';
import { ListGrip, NoteGrip, OneGrip, onlyIcons, SIDE_ICONS, SIDE_MIN, SideGrip, widths } from './Grips';
import { UpdateAsk } from './UpdatePart';
import { RecordPopup, WikiHits, WikiPane, type WikiNav } from './Wiki';

const VIEWS: [ViewMode, typeof LayoutGrid, string][] = [
  ['cards', LayoutGrid, '카드형'],
  ['list', Rows3, '목록형'],
  ['split', Columns2, '계층형']
];
interface Open { id: string; isNew: boolean; startWith?: StartWith; find?: boolean }
/** 목록 말고 따로 만든 화면 */
const OWN = ['wiki', 'calendar', 'suggest', 'diary', 'ledger', 'drive'];
const SORTS: Record<SortKey, string> = { created: '최근 작성순', edited: '최근 수정순', title: '제목순', manual: '사용자 지정' };

/** 밀어서 옮길 때 드러나는 색. 포탈 2에서 혼자 할 때 쏘는 두 포탈의 색이다. */
const PORTAL = { orange: '#ffa020', blue: '#40a0ff' };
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

/** 처음 여는 기기면 로그인 화면을, 아니면 Journal을 보인다 */
export function App() {
  const theme = useStore((s) => s.settings.theme);
  const ready = useStore((s) => s.ready);
  const broken = useStore((s) => s.broken);
  const auth = useStore((s) => !!s.auth);
  const used = useStore((s) => s.notes.length > 0);
  /** 로그인하는 중이라 아직 복구 열쇠를 받지 못했거나, 받아야 하는지 모른다 */
  const half = useStore((s) => s.safe.guest && !!s.auth && (!!s.safe.need || (s.sync.status === 'busy' && !s.first && !s.notes.length)));
  const [solo, setSolo] = useState(() => !!localStorage.getItem(SOLO));
  /** 휴대폰의 카메라로 찍은 QR의 주소를 브라우저가 열었다 */
  const [ask, setAsk] = useState(readIn);
  /** 휴대폰의 카메라로 찍은 다른 기기의 로그인 QR */
  const [asker, setAsker] = useState<string | null>(null);
  useEffect(() => { setPairHandler(setAsker); }, []);
  useEffect(() => {
    const f = () => setAsk(readIn());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const f = () => {
      const look = theme !== 'system' ? theme : dark.matches ? 'dark' : 'light';
      document.documentElement.dataset.theme = look;
      // 잠금 화면은 설정을 읽기 전에 나오므로 따로 적어 둔다
      if (!isNative) localStorage.setItem('look', look);
      setBars(look);
    };
    f();
    dark.addEventListener('change', f);
    return () => dark.removeEventListener('change', f);
  }, [theme]);
  // 한 번 Journal을 보인 뒤에는, 마지막 메모를 지우거나 설정에서 로그인해도 로그인 화면으로 돌아가지 않는다
  const inside = useRef(false);
  if (solo || used || (auth && !half)) inside.current = true;
  // 앱을 알림이나 위젯에서 열었을 때 그 일을 놓치지 않게 휴대폰에서는 먼저 Journal을 그린다
  const page = broken ? <Broken {...broken} />
    : ask ? <OpenApp ask={ask} close={() => setAsk(null)} />
    : inside.current || (isNative && !ready) ? <Journal asker={asker} answered={() => setAsker(null)} />
    : ready && <SignIn solo={() => setSolo(true)} />;
  return <>{page}{asker && ready && !inside.current && <LetIn text={asker} close={() => setAsker(null)} />}<Toasts /></>;
}

function Journal({ asker, answered }: { asker: string | null; answered: () => void }) {
  const s = useStore((x) => x);
  const { meta, settings } = s;
  const notes = s.shown;
  /** 암호화한 메모만 연결했다. Drive, 업무위키, Claude용 사본이 없다 */
  const { lite } = s.safe;
  const { phone, lying, rail, tablet, zoom } = useDevice();
  const frame = useRef<HTMLDivElement>(null);
  const trouble = useSyncTrouble();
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
  /** 열어 둔 메모. 두 칸이면 나란히 띄운다. */
  const [panes, setPanes] = useState<(Open | null)[]>([null]);
  /** 마지막으로 만진 칸 */
  const [active, setActive] = useState(0);
  /** 캘린더의 제목과 단추가 들어갈 자리 */
  const [calBar, setCalBar] = useState<HTMLElement | null>(null);
  /** 휴대폰에서 Drive의 단추가 들어갈 자리 */
  const [toolBar, setToolBar] = useState<HTMLElement | null>(null);
  /** 계층형에서 메모의 위쪽 줄이 들어갈 맨 위 줄의 자리와, 그 자리가 넉넉한지 */
  const [noteBar, setNoteBar] = useState<HTMLElement | null>(null);
  const [fits, setFits] = useState(false);
  /** 두 메모를 띄워 둔 채 잠시 목록을 보는 중 */
  const [browse, setBrowse] = useState(false);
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
  /** 클로드 연결 창 */
  const [linking, setLinking] = useState(false);
  const [record, setRecord] = useState<string | null>(null);

  const term = settings.theme === 'terminal';
  /** 터미널 화면의 맨 아래 명령 줄에서 메모 버튼을 놓을 자리 */
  const [bar, setBar] = useState<HTMLElement | null>(null);
  /** 터미널 화면에서 /로 시작하는 명령을 치는 중. 숫자는 고른 줄 */
  const [cmdAt, setCmdAt] = useState(0);
  /** 검색창에 적은 말을 메모에서 찾지 않고 Claude에게 보낸다 */
  const [ask, setAsk] = useState(false);
  const slash = term && !ask && q.startsWith('/');
  /** 메모에서 찾을 말 */
  const needle = slash || ask ? '' : q.trim();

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
  // 터미널 화면은 위에 목록, 아래에 메모를 두는 한 가지 모양뿐이다
  const chosenView = lying ? flat : settings.view;
  const view: ViewMode = term ? (phone || own ? 'list' : 'split') : (phone || own) && chosenView === 'split' ? 'list' : chosenView;
  const pair = wide && panes.length === 2;
  /** 메모 두 개가 화면에 나란히 보이는지 */
  const dual = pair && !browse && !searching;
  /** 왼쪽 메뉴가 화면 위로 밀려 나오는지. 눕힌 휴대폰의 캘린더는 온 폭을 쓴다. */
  /** 휴대폰을 세워 계층형으로 볼 때. 위 절반에 왼쪽 메뉴를 펼쳐 두고, 아래 절반에 메모를 목록형으로 놓는다. */
  const stacked = phone && !term && !own && !wiki && !searching && chosenView === 'split';
  /** 그 메뉴를 잠시 접어 목록을 넓게 보는 중 */
  const [folded, setFolded] = useState(false);
  const halves = stacked && !folded;
  const slides = (phone && !halves) || (rail && !term && own && section.k === 'calendar' && !dual);
  /** 왼쪽 메뉴를 가장 좁게 줄여 아이콘만 보이는지. 터미널 화면에는 아이콘이 없다. */
  const [thin, setThin] = useState<boolean | null>(null);
  const icons = !slides && !phone && !term && (thin ?? onlyIcons(settings.sideW));
  const open = pair ? null : (panes[active] ?? panes[0]);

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
    if (!was.open && !busy && (phone || (!term && settings.view !== 'split'))) setPanes((p) => (p.length < 2 ? [null] : p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lying]);

  const show = (id: string, extra: Partial<Open> = {}, at?: number) => {
    const next: Open = { id, isNew: false, ...extra };
    setBrowse(false);
    if (panes.length < 2 && at === undefined) {
      setActive(0);
      return setPanes([next]);
    }
    // 한 칸이던 화면의 왼쪽에 놓으면 보던 메모가 오른쪽으로 비켜난다
    const two = panes.length < 2 && at === 0 ? [null, panes[0]] : [panes[0], panes[1] ?? null];
    const have = two.findIndex((x) => x?.id === id);
    if (panes.length < 2 && have >= 0) return;
    if (have >= 0 && (at === undefined || at === have)) return setActive(have);
    // 놓을 칸을 정하지 않았으면 빈 칸에, 없으면 마지막으로 만진 칸에 연다
    const empty = two.indexOf(null);
    const i = at ?? (wide && empty >= 0 ? empty : active);
    // 다른 칸에 있던 메모를 끌어 옮기면 두 칸을 맞바꾼다
    const moved = have >= 0 ? two[have] : next;
    if (have >= 0) two[have] = two[i];
    two[i] = moved;
    setPanes(two);
    setActive(i);
  };
  /** 메모가 목록을 덮으며 열리는 화면인지. 옆 칸에 열릴 때는 움직이지 않는다. */
  const covers = view !== 'split' && panes.length < 2;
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
    setPanes([pair ? panes[1 - i] : null]);
    setActive(0);
    setBrowse(false);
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
  }, [openNote]);

  useEffect(() => { if (s.ready) warmUp(); }, [s.ready]);
  // 오류 기록에 적을 지금의 화면. 폴더나 메모의 이름은 적지 않는다
  useEffect(() => {
    about.scene = () => [
      `${section.k}${section.k === 'wiki' ? ` ${section.id}` : ''}`, view, term && '터미널', phone && '휴대폰', tablet && '태블릿', lying && '눕힘',
      dual ? '두 메모' : shown && `메모 열림(${shown.locked ? '잠겨진 메모, ' : ''}첨부 ${shown.attachments.length}개, 글 ${shown.text.length}자)`,
      searching && '찾는 중', picked.size && `${picked.size}개 고름`, showSettings && '설정', document.querySelector('.sheet') && '필기장이나 뷰어'
    ].filter(Boolean).join(', ');
  });
  // 클로드 연결을 끊으면 없어지는 화면에 머물지 않는다
  useEffect(() => { if (lite) setSection((x) => (['drive', 'wiki', 'suggest'].includes(x.k) ? { k: 'inbox' } : x)); }, [lite]);

  const go = useCallback((x: Section) => {
    setSection(x);
    // 달력이나 위키로 가면 옆에 열어 둔 메모가 그 화면을 덮지 않게 닫는다
    if (OWN.includes(x.k)) setPanes((p) => (p.length < 2 ? [null] : p));
    setPicked(new Set());
    setDrawer(false);
    stopSearch();
    setBrowse(true);
  }, []);

  /** 왼쪽 메뉴를 열거나 접는다. 휴대폰의 계층형에서는 위 절반을 접었다 편다. */
  const menu = () => (stacked ? setFolded(!folded) : slides ? setDrawer(true) : setShowSide(!showSide));

  /** 뒤로 가기: 맨 위에 떠 있는 것부터 하나씩 닫는다. 닫을 것이 없으면 false */
  const back = useRef<(esc: boolean) => boolean>(() => false);
  back.current = (esc) => {
    if (document.querySelector('.popover')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else if (document.querySelector('[data-close]')) document.querySelector<HTMLElement>('[data-close]')!.click();
    else if (document.querySelector('.sheet')) document.querySelector<HTMLElement>('.sheet-bar .icon, .sheet .kit button')!.click();
    else if (document.querySelector('.versions')) document.querySelector<HTMLElement>('.versions .editor-top .icon')!.click();
    else if (document.querySelector('.find-bar')) document.querySelector<HTMLElement>('.find-bar .icon:last-child')!.click();
    else if (document.querySelector('.record-pop')) document.querySelector<HTMLElement>('.record-pop .editor-foot .btn:last-child')!.click();
    else if (showSettings) { if (!settingBack.current?.()) smooth('fade', () => setShowSettings(false)); }
    else if (presets) smooth('fade', () => setPresets(false));
    else if (slash) setQ('');
    else if (dual ? !esc : open && (view !== 'split' || term)) fold();
    else if (drawer) setDrawer(false);
    else if (calendarBack.current?.()) return true;
    else if (ask) { setAsk(false); setQ(''); setFinding(false); }
    else if (finding && !q) setFinding(false);
    else if (picked.size) setPicked(new Set());
    else if (document.querySelector('[data-unpick]')) document.querySelector<HTMLElement>('[data-unpick]')!.click();
    else if (q) setQ('');
    else if (filters.length) setFilters([]);
    else if (within) setWithin(null);
    else if (wiki?.doc && phone) setSection({ k: 'wiki', id: wiki.id });
    else if (!esc && own && section.k === 'drive' && section.path) setSection({ k: 'drive', path: parentOf(section.path) });
    else if (pair && !dual && !esc) setBrowse(false);
    else return false;
    return true;
  };
  useEffect(() => {
    // 편집기가 Esc를 먼저 처리해 defaultPrevented가 되므로 그 값으로 가리지 않는다. 한글 조합 취소는 제외한다.
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.isTrusted || 'fromPage' in e) && !e.isComposing && back.current(true);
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

  const groups = useMemo(() => {
    const words = needle.toLowerCase().split(/\s+/).filter(Boolean);
    const pass = passes(filters, meta.folders);
    const folderSet = section.k === 'folder' ? withChildren(meta.folders, section.id) : null;
    const tagNames = new Map(meta.tags.filter((t) => !t.deleted).map((t) => [t.id, `#${t.name.toLowerCase()}`]));
    const live = new Set(meta.folders.filter((f) => !f.deleted).map((f) => f.id));
    const fill = searching ? filler(notes) : null;
    const inSection = (n: Note) => {
      if (searching) {
        if (section.k === 'trash' ? !n.trashed : n.trashed) return false;
        if (!pass(n) || (within && !within.includes(n.id))) return false;
        const paid = n.ledger && fill!(n.ledger);
        const read = `${allKeywords(n).join('\n')}\n${derivedText(n)}\n${paid ? `${paid.shop}\n${paid.item}\n${paid.category}` : ''}`.toLowerCase();
        return words.every(
          (w) => n.title.toLowerCase().includes(w) || n.text.toLowerCase().includes(w) || read.includes(w) || n.tags.some((t) => tagNames.get(t)?.includes(w))
        );
      }
      if (n.trashed) return section.k === 'trash';
      switch (section.k) {
        case 'trash': return false;
        case 'archive': return isAway(n);
        case 'favourite': return !!n.fav;
        case 'reminders': return nextDue(n) !== null || n.firedAt !== null;
        case 'folder': return !!n.folderId && folderSet!.has(n.folderId) && (n.archived || (!n.surfaced && !n.pinned));
        case 'recent': return !n.ledger;
        case 'tag': return n.tags.includes(section.id);
        default: return placeOf(n, live) === 'inbox';
      }
    };
    const list = notes.filter(inSection).sort(compareNotes(sorted));
    if (section.k === 'trash') return [{ title: '', notes: list }];
    if (section.k === 'archive' && !searching) {
      const late = [...list].sort((a, b) => awayAt(b) - awayAt(a));
      const inFolder = (n: Note) => !!n.folderId && live.has(n.folderId);
      return [
        { title: '폴더에 없는 메모', notes: late.filter((n) => !inFolder(n)) },
        { title: '폴더에 있는 메모', notes: late.filter(inFolder) }
      ].filter((g) => g.notes.length);
    }
    if ((section.k === 'folder' || section.k === 'favourite') && !searching) return list.length ? [{ title: '', notes: list }] : [];
    if (section.k === 'reminders' && !searching) {
      const due = list.filter((n) => nextDue(n) !== null && !n.firedAt).sort((a, b) => nextDue(a)! - nextDue(b)!);
      return [
        { title: '확인할 알림', notes: list.filter((n) => n.firedAt).sort((a, b) => b.firedAt! - a.firedAt!) },
        { title: '예정', notes: due }
      ].filter((g) => g.notes.length);
    }
    if (section.k === 'recent' && !searching) return recentGroups(list.sort(compareNotes('edited')).slice(0, RECENT));
    // 가계부 내역은 언제나 보관된 것이지만 고정하거나 알림이 울리면 위에 나온다
    const away = isAway;
    const pinned = list.filter((n) => n.pinned && !away(n));
    const fired = list.filter((n) => n.firedAt && !n.pinned && !away(n)).sort((a, b) => b.firedAt! - a.firedAt!);
    const plain = list.filter((n) => !n.firedAt && !n.pinned && !away(n));
    const rest = plain.filter((n) => !n.ledger);
    const paid = plain.filter((n) => n.ledger);
    const arch = list.filter(away);
    const g = [
      { title: '고정됨', notes: pinned },
      { title: '알림이 온 메모', notes: fired },
      { title: fired.length || pinned.length || arch.length || paid.length ? '메모' : '', notes: rest },
      { title: '가계부', notes: paid },
      { title: 'Archive', notes: arch }
    ];
    return g.filter((x) => x.notes.length);
  }, [notes, meta, section, needle, searching, filters, within, sorted]);

  const words = useMemo(() => needle.toLowerCase().split(/\s+/).filter(Boolean), [needle]);
  /** 열어 둔 폴더의 바로 아래 폴더. 메모보다 위에 보여 준다. */
  const kids = useMemo(() => {
    if (section.k !== 'folder' || searching) return [];
    const live = meta.folders.filter((f) => !f.deleted);
    return live
      .filter((f) => f.parentId === section.id)
      .sort(folderOrder)
      .map((f) => ({ f, n: notes.filter((x) => x.folderId === f.id && placeOf(x, new Set([f.id])) === 'folder').length }));
  }, [section, searching, meta.folders, notes]);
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
  const beside = wide && open ? () => { setPanes([null, open]); setActive(0); setBrowse(false); } : undefined;

  /** 주소창에는 마지막으로 만진 메모의 주소가 보인다. 주소로 찾아온 메모를 아직 열지 못했으면 그 주소를 그대로 둔다. */
  const facing = (pair ? (panes[active] ?? panes[1 - active]) : open)?.id ?? null;
  const [want, setWant] = useState(readAddress);
  useEffect(() => { if (!want) showAddress(facing); }, [facing, want]);
  useEffect(() => {
    const come = () => setWant(readAddress());
    // 메모에 적힌 메모 주소는 새 탭이 아니라 이 화면에서 연다
    const follow = (e: MouseEvent) => {
      const id = noteAt((e.target as Element).closest?.<HTMLAnchorElement>('a[href]')?.href ?? '');
      if (!id || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      showRef.current(id);
    };
    window.addEventListener('hashchange', come);
    window.addEventListener('click', follow, true);
    return () => { window.removeEventListener('hashchange', come); window.removeEventListener('click', follow, true); };
  }, []);
  const settled = s.sync.status !== 'busy' && !s.first;
  useEffect(() => {
    if (!want || !s.ready) return;
    const done = () => { forgetWanted(); setWant(null); };
    if (notes.some((n) => n.id === want)) {
      setShowSettings(false);
      show(want);
      return done();
    }
    // 드롭박스에 연결하기 전이면 연결할 때까지 기다린다. 다른 기기에서 방금 쓴 메모일 수 있어 동기화가 끝난 뒤에 판단한다.
    if (!s.auth) return toast('드롭박스에 로그인하면 이 주소의 메모를 엽니다');
    if (settled && s.sync.at) {
      done();
      toast('이 주소의 메모가 없습니다. 완전히 지운 메모일 수 있습니다');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, s.ready, s.auth, settled, s.sync.at, notes]);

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
    close();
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
    pickDir: (o, done) => (s.auth && !s.safe.lite ? setToUpload({ ...o, done }) : toast('드롭박스를 연결하면 Drive로 옮길 수 있습니다')),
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
    if (s.hide?.diary) return toast('이 PC에서는 일기를 숨겨 두었습니다. Setting의 잠금과 암호화에서 바꿀 수 있습니다');
    const { id, isNew } = await openDiary(date);
    show(id, { isNew });
  };
  /** 지금 보고 있는 메모. Claude에게 물을 때 함께 알려 준다. */
  const looking = notes.filter((n) => (picked.size ? picked.has(n.id) : panes.some((p) => p?.id === n.id)));
  const startAsk = () => {
    if (lite) return toast('클로드를 연결하지 않은 기기입니다. 왼쪽 메뉴 맨 아래의 ‘클로드 연결’을 누르면 쓸 수 있습니다');
    // 캘린더의 맨 위 줄에는 찾기 칸이 없다
    if (calHead) setSection({ k: 'inbox' });
    setFinding(true);
    setAsk(true);
    focusSearch();
  };
  const sendAsk = (text: string) => {
    if (!text.trim()) return;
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
      if (pair) stopSearch();
    }
  };
  /** 메모를 끌어 순서를 바꿀 수 있는 목록인지 */
  const movable = sorted === 'manual' && !['reminders', 'trash', 'recent'].includes(section.k);
  const press = (e: React.PointerEvent, n: Note) => {
    // Ctrl이나 Shift를 누르고 끌면 옮기기가 아니라 영역 고르기다
    if (e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    const ids = () => (picked.has(n.id) ? [...picked] : [n.id]);
    // Inbox의 메모는 왼쪽으로 밀면 To do, 오른쪽으로 밀면 Notes로 간다
    if (section.k === 'inbox' && !searching && !picked.size && !inDiary(n)) {
      const to = (id: string, tone: string) => ({ label: meta.folders.find((f) => f.id === id)?.name ?? '', tone, run: () => void moveToFolder([n.id], id) });
      slideStart(e, e.currentTarget as HTMLElement, to(TODO, PORTAL.orange), to(NOTES, PORTAL.blue));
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
  const chosen = picked.size > 0 && !dual && (view === 'split' || !here);
  /** 찾기 칸으로 간다. 이어서 치는 글자를 놓치지 않게 누른 그 자리에서 커서를 넣는다. */
  const focusSearch = () => {
    setDrawer(false);
    // 눕힌 휴대폰이나 Drive에서 파일을 고르는 동안에는 찾는 중이라야 숨어 있던 칸이 나온다. 터미널 화면에서는 늘 보인다.
    if (!term) setFinding(true);
    if (!intoSearch()) setSeek((n) => n + 1);
  };
  /** 목록의 이전 메모나 다음 메모. 열어 둔 메모가 있으면 바꿔 열고, 없으면 커서만 옮긴다. */
  const stepNote = (d: number, open = !!here) => {
    if (own) return;
    const order = groups.flatMap((g) => g.notes.map((n) => n.id)).filter((id) => !open || !panes.some((x, i) => i !== active && x?.id === id));
    const at = order.indexOf((open ? here?.id : document.activeElement?.closest<HTMLElement>('article[data-id]')?.dataset.id) ?? '');
    const id = order[at < 0 ? (d > 0 ? 0 : order.length - 1) : at + d];
    if (!id) return;
    const row = document.querySelector<HTMLElement>(`article[data-id="${id}"]`);
    if (open) show(id);
    else row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
  };
  const save = async () => {
    await Promise.all([...editors.values()].map((x) => x.flush()));
    if (getState().sync.status === 'off') return toast('이 기기에 저장했습니다. 드롭박스를 연결하면 다른 기기와 맞춥니다');
    await syncNow();
    const { status, message } = getState().sync;
    toast(
      status === 'offline' ? '이 기기에 저장했습니다. 인터넷에 연결되면 동기화합니다'
      : status === 'lost' ? '이 기기에 저장했습니다. 드롭박스를 다시 연결해 주세요'
      : status === 'locked' ? '이 기기에 저장했습니다. 이 기기를 열어 주면 이어서 동기화합니다'
      : status === 'wait' ? '이 기기에 저장했습니다. 다른 기기에서 하고 있는 암호화 작업이 끝나면 동기화합니다'
      : status === 'error' ? `이 기기에 저장했지만 동기화하지 못했습니다: ${message}`
      : '저장하고 동기화했습니다'
    );
  };
  /** 지금 시각이나 날짜를 커서 자리에 넣는다 */
  const insert = (text: string) => {
    const el = document.activeElement as HTMLInputElement | null;
    if (el?.matches('input:not([type]), input[type="text"], textarea') && !el.readOnly) return void document.execCommand('insertText', false, text);
    if (!here) return toast('메모를 연 다음 눌러 주세요');
    if (!editors.get(here.id)?.insert(text)) toast('읽기 모드이거나 잠겨진 메모라 넣을 수 없습니다');
  };

  /** 단축키와 터미널 화면의 명령이 함께 쓴다 */
  const run = (c: Cmd) => {
    switch (c) {
      case 'new':
        setPicked(new Set());
        return void create('text');
      case 'ask': return startAsk();
      case 'findAll':
        setAsk(false);
        setWithin(null);
        setPicked(new Set());
        if (here && !dual && view !== 'split') close();
        if (section.k === 'trash' || section.k === 'calendar') setSection({ k: 'inbox' });
        return focusSearch();
      case 'inbox': case 'reminders': case 'recent': case 'calendar': case 'suggest': case 'diary': case 'ledger':
        if (((c === 'diary' || c === 'ledger') && s.hide?.diary) || (c === 'suggest' && lite)) return;
        if (here && !dual && view !== 'split') close();
        return go({ k: c });
      case 'prev': case 'next': return stepNote(c === 'next' ? 1 : -1);
      case 'save': return void save();
      case 'date': return insert(dayKey(new Date()));
      case 'time': return insert(clock(Date.now()));
      case 'undo': return undoLast();
      case 'settings': return setShowSettings(!showSettings);
      case 'lock': return lockWeb();
      case 'keys': return setShowSettings(showSettings === 'keys' ? false : 'keys');
      case 'all': {
        const ids = groups.flatMap((g) => g.notes.map((n) => n.id));
        if (ids.length) anchor.current = { id: ids[0], base: new Set(ids) };
        return setPicked(new Set(ids));
      }
      // 고른 메모에 하는 일은 아래에서
      case 'find': case 'move': case 'trash': case 'archive': case 'pin': case 'fav': case 'read': break;
    }
    const ids = chosen ? [...picked] : here ? [here.id] : [];
    const list = notes.filter((n) => ids.includes(n.id));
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
    if (list.some((n) => n.trashed)) return toast('Deleted에 있는 메모입니다');
    if (c === 'move') {
      const button = document.querySelector<HTMLElement>(chosen ? '.head.select [aria-label="폴더"]' : dual ? '.edit-pane.on .place' : ':is(.editor, .bar-note) .place');
      return button ? button.click() : toast('잠겨진 메모입니다. 먼저 잠금을 풀어 주세요');
    }
    const act = async () => {
      if (c === 'trash') await setTrashed(ids, true);
      else if (c === 'archive') await (list.every(isAway) ? takeOut(ids) : putAway(ids));
      else if (c === 'pin') await setPinned(ids, !list.every((n) => n.pinned));
      else if (c === 'fav') await setFav(ids, !list.every((n) => n.fav));
      else {
        const on = !list.every((n) => n.readOnly);
        await Promise.all(ids.map((id) => setReadOnly(id, on)));
        if (chosen) toast(on ? '읽기 모드로 바꿨습니다' : '읽기 모드를 껐습니다');
      }
    };
    /** 보관하거나 지운 메모는 닫는다 */
    const leaving = c === 'trash' || c === 'archive';
    const mine = here && ids.includes(here.id) ? editors.get(here.id) : undefined;
    void (async () => {
      if (mine) await (leaving ? mine.leave(act) : mine.flush().then(act));
      else {
        await act();
        if (leaving && here && ids.includes(here.id)) close();
      }
      if (chosen) setPicked(new Set());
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
      if (jk && !e.shiftKey && !typing() && !document.querySelector('.popover') && !(own && section.k === 'calendar')) {
        e.preventDefault();
        return stepNote(jk);
      }
      // 목록의 메모에 커서가 있으면 화살표로 움직이고 Enter로 연다
      if (d && !e.shiftKey && document.activeElement?.matches('article[data-id]')) {
        e.preventDefault();
        stepNote(d, false);
      } else if (term && e.key === '/' && !typing()) {
        e.preventDefault();
        setQ('/');
        // 터미널 화면에는 찾기 칸이 늘 있다
        searchBox.current?.querySelector('input')?.focus();
      }
      return;
    }
    // 글을 치는 중의 Ctrl+A와 Ctrl+Z, 도면이나 저장한 페이지의 Ctrl+F는 원래 하던 일을 한다
    if ((c === 'all' || c === 'undo') && (typing() || busy || (c === 'all' && own) || (c === 'all' && (dual || (!!here && view !== 'split'))))) return;
    // 일정을 쓰는 중의 Ctrl+S는 그 일정을 저장한다
    if (c === 'save' && document.querySelector('.event-form')) return;
    if (busy && (c === 'find' || c === 'findAll' || c === 'ask' || c === 'date' || c === 'time')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat && c !== 'prev' && c !== 'next') return;
    if (busy && !(showSettings && (c === 'settings' || c === 'keys'))) return;
    run(c);
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, []);

  const goHome = (x: Section) => { if (here && !dual && view !== 'split') close(); go(x); };
  /** 터미널 화면에서 /로 부르는 명령 */
  const commands = (): Command[] => {
    const press = (label: string) => document.querySelector<HTMLElement>(`${dual ? '.edit-pane.on ' : ''}[aria-label="${label}"]`)?.click();
    const own: Command[] = here
      ? [
          { name: '고정', en: 'pin', hint: 'Ctrl+P', run: () => run('pin') },
          { name: '즐겨찾기', en: 'favourite', hint: 'Alt+S', run: () => run('fav') },
          { name: '알림', en: 'remind', run: () => press('리마인더') },
          { name: '읽기', en: 'readonly', hint: 'Alt+R', run: () => run('read') },
          { name: '옮기기', en: 'mv', hint: 'Ctrl+M', run: () => run('move') },
          { name: '보관', en: 'archive', hint: 'Ctrl+E', run: () => run('archive') },
          { name: '삭제', en: 'rm', hint: 'Ctrl+D', run: () => run('trash') },
          { name: '메모에서 찾기', en: 'grep', hint: 'Ctrl+F', run: () => run('find') },
          { name: '날짜 넣기', en: 'date', hint: 'Ctrl+;', run: () => run('date') },
          { name: '시각 넣기', en: 'time', hint: 'Ctrl+Shift+;', run: () => run('time') }
        ]
      : [];
    const place = (name: string, x: Section, hint?: string): Command => ({ name, hint, run: () => goHome(x) });
    return [
      { name: '새 메모', en: 'new', hint: 'Ctrl+N', run: () => void create('text') },
      { name: '체크리스트', en: 'check', run: () => void create('checklist') },
      { name: '스케치', en: 'draw', run: () => void create('draw') },
      { name: '사진', en: 'photo', run: () => void create('photo') },
      ...own,
      ...(picked.size > 1 ? [{ name: '병합', en: 'merge', run: () => void merge() }] : []),
      ...(lite ? [] : [{ name: 'Claude에게 묻기', en: 'claude', hint: 'Alt+C', run: startAsk }]),
      ...(s.hide?.diary ? [] : [{ name: '오늘 일기 쓰기', en: 'diary', run: () => void writeDiary(dayKey(new Date())) }]),
      { name: '조건으로 찾기', en: 'find', run: () => { setFinding(true); focusSearch(); } },
      { name: '동기화', en: 'sync', hint: 'Ctrl+S', run: () => run('save') },
      place('Inbox', { k: 'inbox' }, 'Alt+1'), place('Reminders', { k: 'reminders' }, 'Alt+2'), { ...place('Favourite', { k: 'favourite' }), en: '별표' }, place('Recent', { k: 'recent' }, 'Alt+3'),
      { ...place('Calendar', { k: 'calendar' }, 'Alt+4'), en: '캘린더' }, ...(lite ? [] : [{ ...place('Proposal', { k: 'suggest' }, 'Alt+5'), en: '제안' }]),
      ...flatFolders(meta.folders).filter(({ f }) => !s.dark.has(f.id)).map(({ f }) => place(folderPath(meta.folders, f.id), { k: 'folder', id: f.id })),
      ...meta.tags.filter((t) => !t.deleted).map((t) => place(`#${t.name}`, { k: 'tag', id: t.id })),
      ...(s.hide?.diary ? [] : [place('Diary/일기', { k: 'diary' }, 'Alt+6'), { ...place('Diary/가계부', { k: 'ledger' }, 'Alt+7'), en: 'ledger' }]),
      ...(lite ? [] : [...TABS.map((t) => place(`Wiki/${t.name}`, { k: 'wiki', id: t.id })), { ...place('Drive', { k: 'drive' }), en: '드롭박스' }]),
      place('Archive', { k: 'archive' }), { ...place('Deleted', { k: 'trash' }), en: 'trash' },
      ...(Object.keys(SORTS) as SortKey[]).map((k): Command => ({ name: `정렬 ${SORTS[k]}`, en: `sort ${k}`, run: () => void setSort(sectionKey(section), k) })),
      { name: '왼쪽 목록', en: 'tree', run: menu },
      { name: '단축키', en: 'keys', hint: 'Ctrl+/', run: () => setShowSettings('keys') },
      { name: 'Setting', en: '설정', hint: 'Ctrl+,', run: () => setShowSettings(true) },
      { name: '밝게', en: 'light', run: () => void setSettings({ theme: 'light' }) },
      { name: '어둡게', en: 'dark', run: () => void setSettings({ theme: 'dark' }) }
    ];
  };
  const matches = slash ? matchCommands(commands(), q) : [];
  const exec = (c: Command) => {
    setQ('');
    setCmdAt(0);
    (document.activeElement as HTMLElement | null)?.blur();
    c.run();
  };
  /** 찾는 칸에서 누른 글쇠 */
  const searchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !slash && (ask || e.ctrlKey)) {
      e.preventDefault();
      return sendAsk(q);
    }
    if (ask) return;
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (slash && (d || e.key === 'Enter')) {
      e.preventDefault();
      if (d) setCmdAt((cmdAt + d + matches.length) % Math.max(1, matches.length));
      else if (matches[cmdAt]) exec(matches[cmdAt]);
    } else if ((d > 0 || e.key === 'Enter') && !slash) {
      // 찾은 목록의 첫 메모로 커서를 옮긴다
      e.preventDefault();
      setFinding(false);
      const first = document.querySelector<HTMLElement>('.list-pane article[data-id]');
      if (first) first.focus();
      else e.currentTarget.blur();
    }
  };

  const heading =
    within ? `고른 메모 ${within.length}개에서 ${needle ? `‘${needle}’ ` : ''}찾기`
    : needle ? `‘${needle}’ 찾기`
    : filters.length ? '찾은 메모'
    : section.k === 'folder' ? (meta.folders.find((f) => f.id === section.id)?.name ?? '폴더')
    : section.k === 'tag' ? `#${meta.tags.find((t) => t.id === section.id)?.name ?? ''}`
    : wiki && phone ? (TABS.find((t) => t.id === wiki.id)?.name ?? 'Wiki')
    : { inbox: 'Inbox', reminders: 'Reminders', favourite: 'Favourite', recent: 'Recent', calendar: 'Calendar', suggest: 'Proposal', diary: '일기', ledger: '가계부', archive: 'Archive', trash: 'Deleted', wiki: 'Wiki', drive: 'Drive' }[section.k];

  /** 터미널 화면의 목록 위에 적는 명령 */
  const prompt =
    within ? <Prompt>grep &quot;{needle}&quot; <span className="ps">(고른 메모 {within.length}개)</span></Prompt>
    : needle ? <Prompt>grep &quot;{needle}&quot;</Prompt>
    : filters.length ? <Prompt>find</Prompt>
    : <Prompt at={section.k === 'folder' ? pathIn(meta.folders, section.id) : `/${section.k === 'diary' || section.k === 'ledger' ? `Diary/${heading}` : section.k === 'drive' ? `Drive${section.path ?? ''}` : heading}`}>ls</Prompt>;

  const trash = section.k === 'trash';
  const canCreate = !trash && section.k !== 'archive' && section.k !== 'favourite' && !own;
  const goWiki = (n: WikiNav) => go({ k: 'wiki', id: n.tab, doc: n.doc });
  const showFolder = section.k !== 'folder' || searching;

  const listing = (
    <NoteList groups={groups} view={view} picked={picked} active={view === 'split' ? open?.id : undefined} term={term} click={click} press={press} openNote={openNote} showFolder={showFolder} home={section.k === 'folder' && !searching ? section.id : undefined} movable={movable} resetKey={`${JSON.stringify([section, filters, within])}${needle}`}
      extra={kids.length ? <FolderRows list={kids} go={(id) => go({ k: 'folder', id })} /> : found && <WikiHits hits={found.docs} records={found.recs} words={words} go={goWiki} openRecord={setRecord} />} />
  );

  const placeholder = ask ? 'Claude에게 묻거나 시킬 말' : within ? `고른 메모 ${within.length}개에서 찾기` : term ? (phone ? '찾기나 /명령' : '찾을 말이나 /명령을 적으세요') : 'Search';
  const sortMenu = !own && (!['recent', 'archive'].includes(section.k) || searching) && (
    <PopButton label="정렬" t={phone ? '/정렬' : `/정렬 ${SORTS[sorted]}`} icon={<ArrowUpDown size={19} />}>
      {(close) => (
        <div className="menu">
          {(Object.keys(SORTS) as SortKey[]).map((k) => (
            <button type="button" key={k} className={`menu-item${sorted === k ? ' on' : ''}`} onClick={() => { void setSort(sectionKey(section), k); close(); }}>{SORTS[k]}</button>
          ))}
        </div>
      )}
    </PopButton>
  );
  const backToPair = pair && !dual && <button type="button" className="btn ghost" onClick={() => { setBrowse(false); stopSearch(); }}><Columns2 size={17} /> 두 메모로 돌아가기</button>;
  const tool = (t: string, label: string, run: () => void) => <button type="button" className="icon" data-t={t} onClick={run} aria-label={label} title={label} />;

  /** 보기 방식을 바꾼다. 옆 칸에 띄워 둔 메모가 목록을 덮는 창으로 떠오르지 않게 닫는다. */
  const setView = (v: ViewMode) => {
    if (view === 'split' && v !== 'split' && !pair) closePane(0);
    if (lying) setFlat(v);
    else void setSettings({ view: v });
  };
  /** 눕힌 휴대폰에서는 찾기 칸을 단추로 줄여 두고 찾을 때만 펼친다 */
  /** 캘린더는 맨 위 줄에 달 이름과 제 단추를 놓는다. 찾기도 일정에서 찾는다. */
  const calHead = own && section.k === 'calendar' && !term && !dual;
  const seeking = rail && !term && !calHead && (finding || ask || searching);
  /** 휴대폰에서는 조건 창이나 묻기 창을 검색창과 함께 화면 가득 띄운다 */
  const seekFull = (phone || rail) && !term && !calHead && (ask || (finding && !q && !within));
  /** 목록의 제목을 맨 위 줄에 놓는다. 눕힌 휴대폰은 그 줄이 세로라 목록 위에 그대로 두고, 터미널은 명령처럼 보이게 목록 위에 적는다. */
  const topTitle = !term && !rail && !own && !wiki && !dual;
  /** Drive도 지금 폴더와 단추를 맨 위 줄에 놓는다 */
  const driveHead = !term && !rail && own && section.k === 'drive' && !dual;
  /** 휴대폰의 맨 위 줄: 메뉴, 가운데의 제목, 돋보기와 나머지를 모은 단추 */
  const small = phone && !term && !calHead;
  /** 계층형에서 메모의 위쪽 줄까지 맨 위 한 줄에 놓았는지 */
  const joined = topTitle && view === 'split' && !!noteBar && fits;
  /** 메모를 고르면 맨 위 줄이 고른 메모에 할 일로 바뀐다. 고른 메모를 두고 Claude에게 묻는 동안에는 찾기 칸을 둔다. */
  const selecting = topTitle && picked.size > 0 && !ask;
  const selection = <SelectionBar ids={[...picked]} all={() => run('all')} full={groups.every((g) => g.notes.every((n) => picked.has(n.id)))} trash={trash} merge={() => void merge()} clear={() => setPicked(new Set())} />;
  const emptyTrash = trash && total > 0 && !searching && (
    <button type="button" className="btn ghost" onClick={() => window.confirm(`Deleted의 메모 ${total}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`) && void deleteForever(groups[0].notes.map((n) => n.id))}>Deleted 비우기</button>
  );
  const newNote = canCreate && !phone && !tablet && !term && (
    <button type="button" className="btn new-note" onClick={() => void create('text')} aria-label="새 메모" title={`새 메모 (${isNative || matchMedia('(display-mode: standalone)').matches ? 'Ctrl+N' : 'Alt+N'})`}><Plus size={18} />{!rail && <span className="wide">새 메모</span>}</button>
  );
  /** 폴더를 열어 두었을 때 그 안에 폴더를 더한다 */
  const newFolder = section.k === 'folder' && !searching && !dual && (
    <PopButton label="새 폴더" t="/새 폴더" icon={<FolderPlus size={19} />}>{(close) => <NewFolder done={(name) => { close(); if (name) void addFolder(name, section.id); }} />}</PopButton>
  );
  /** 휴대폰에서는 보기 방식, 정렬, 폴더 추가를 한 단추에 모아 제목을 가운데에 놓을 자리를 만든다 */
  const phoneMenu = small && topTitle && (
    <PopButton label="보기와 정렬" icon={<EllipsisVertical size={20} />}>
      {(close) => <PhoneMenu view={chosenView} setView={(v) => { close(); setView(v); }} sort={sortMenu ? sorted : null} setSort={(k) => { close(); void setSort(sectionKey(section), k); }}
        add={section.k === 'folder' && !searching ? (name) => { close(); if (name) void addFolder(name, section.id); } : undefined} />}
    </PopButton>
  );
  const editor = (o: Open, n: Note, i: number, inline: boolean) => (
    <Fence key={n.id} where="메모 편집기" of={n.id} close={() => (inline ? closePane(i) : fold())} inline={inline}><NoteEditor note={n} isNew={o.isNew} startWith={o.startWith} find={o.find} bar={term && inline && !dual ? bar : null} top={inline && joined ? noteBar : null} onClose={() => (inline ? closePane(i) : fold())} inline={inline} openNote={openNote} openEvent={openEvent} onBeside={beside} phone={phone} /></Fence>
  );
  const burger = (!term || phone || !showSide) && <button type="button" className={`icon burger${trouble ? ' trouble' : ''}`} data-t={trouble ? 'tree !' : 'tree'} onClick={menu} aria-pressed={stacked ? halves : undefined} aria-label="메뉴" title={trouble ? '메뉴: 동기화에 문제가 있습니다' : '메뉴'}><Burger size={22} /></button>;
  const viewSwitch = !term && !own && !dual && <div className="view-switch" role="group" aria-label="보기 방식">
    {VIEWS.map(([v, I, label]) => (
      <button type="button" key={v} className={`icon${view === v ? ' on' : ''}`} onClick={() => setView(v)} aria-pressed={view === v} aria-label={label} title={label}><I size={19} /></button>
    ))}
  </div>;
  /** 오른쪽 아래의 새로 쓰기 단추. 태블릿에서는 늘 두고, 펜으로 그리기도 함께 둔다. */
  const fab = !term && canCreate && !picked.size && (tablet ? view === 'split' || !shown : phone && !shown) && (
    <div className="fab-row">
      {tablet && <button type="button" className="fab small" onClick={() => void create('draw')} aria-label="새 스케치" title="펜으로 그리기"><Brush size={20} /></button>}
      <button type="button" className="fab" onClick={() => void create('text')} aria-label="새 메모" title="새 메모"><Plus size={26} /></button>
    </div>
  );

  const searchEl = !calHead && (
    <div className={`search-box${seekFull ? ' full' : ''}${(small ? !(finding || ask || searching) : tight && !rail && !term) && !seekFull ? ' tight' : ''}`} ref={searchBox}>
      {seekFull && <button type="button" className="icon seek-back" onClick={() => { if (ask) { setAsk(false); setQ(''); } setFinding(false); (document.activeElement as HTMLElement | null)?.blur(); }} aria-label="찾기 닫기" title="찾기 닫기"><ArrowLeft size={20} /></button>}
      <label className="search">
        {term ? <b className="gt">{ask ? 'claude>' : '>'}</b> : ask ? <MessageCircleQuestion size={18} /> : <Search size={18} />}
        <input value={q} onChange={(e) => { setQ(e.target.value); setCmdAt(0); }} onFocus={() => !term && setFinding(true)} onClick={() => !term && setFinding(true)} onKeyDown={searchKey} placeholder={placeholder} aria-label="Search" enterKeyHint="search" autoComplete="off" />
        {(searching || slash || ask) && <button type="button" className="icon small" data-t="x" onClick={() => { if (ask) { setAsk(false); setQ(''); } else if (q) setQ(''); else stopSearch(); setFinding(false); }} aria-label={ask ? 'Claude에게 묻기 그만두기' : '찾기 지우기'}><X size={16} /></button>}
        {term && !lite && !ask && !searching && !slash && <button type="button" className="icon small" data-t="/claude" onClick={startAsk} aria-label="Claude에게 묻기" />}
      </label>
      {ask && <AskPanel q={q} open={looking} pick={setQ} go={() => sendAsk(q)} />}
      {slash && <CommandList list={matches} at={cmdAt} pick={exec} />}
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

  return (
    <div className={`app${halves ? ' halves' : showSide && !(slides && rail) ? '' : ' no-side'}${rail && !term ? ' rail' : ''}${seeking ? ' seeking' : ''}`} ref={frame} data-icons={icons || undefined} style={widths(settings, term)}>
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
              <LoginButton term={term} openSettings={() => setShowSettings(true)} />
            </div>
          </>
        ) : !term && !rail && !calHead ? (
          <>
            <div className={`bar-start${driveHead ? ' wide' : ''}${selecting ? ' picking' : ''}`}>
              {selecting ? selection : <>
                {burger}
                {driveHead && <div className="bar-title drive-bar" ref={setCalBar} />}
                {topTitle && <div className="bar-title"><h1>{heading}</h1></div>}
                {searchEl}
              </>}
            </div>
            {topTitle && view === 'split' && <div className="bar-note" ref={setNoteBar} />}
            {backToPair}
            {topTitle && emptyTrash}
            {topTitle && newNote}
            {newFolder}
            {viewSwitch}
            {sortMenu}
            <LoginButton term={term} openSettings={() => setShowSettings(true)} />
          </>
        ) : (
          <>
            {burger}
            {rail && !term && !calHead && <button type="button" className={`icon seek${seeking ? ' on' : ''}`} onPointerDown={(e) => e.preventDefault()} onClick={() => { if (seeking) { stopSearch(); (document.activeElement as HTMLElement | null)?.blur(); } else { setFinding(true); focusSearch(); } }} aria-pressed={seeking} aria-label="찾기" title="찾기"><Search size={20} /></button>}
            {calHead && <div className="cal-bar" ref={setCalBar} />}
            {searchEl}
            {term && (
              <div className="term-cmds">
                {backToPair}
                {phone ? canCreate && !picked.size && (
                  <>
                    {tool('/체크', '새 체크리스트', () => void create('checklist'))}
                    {tablet && tool('/스케치', '새 스케치', () => void create('draw'))}
                    {newFolder}
                    {tool('/새 메모', '새 메모', () => void create('text'))}
                  </>
                ) : (
                  <>
                    {tool('/새 메모', '새 메모', () => void create('text'))}
                    {newFolder}
                    {here && !dual ? <span className="term-note" ref={setBar} /> : (
                      <>
                        {tool('/체크', '새 체크리스트', () => void create('checklist'))}
                        {tablet && tool('/스케치', '새 스케치', () => void create('draw'))}
                        {tool('/사진', '새 사진 메모', () => void create('photo'))}
                      </>
                    )}
                  </>
                )}
              </div>
            )}
            {!term && backToPair}
            {!term && newFolder}
            {viewSwitch}
            {!term && sortMenu}
            <LoginButton term={term} openSettings={() => setShowSettings(true)} />
          </>
        )}
      </header>

      {slides && <div className={`scrim${drawer ? ' show' : ''}`} onClick={() => setDrawer(false)} />}
      <aside className={`side${slides ? ' drawer' : ''}${slides && drawer ? ' open' : ''}`} inert={slides && !drawer}>
        <Fence where="왼쪽 메뉴"><Sidebar section={section} go={go} away={slides && !drawer} icons={icons} openSettings={(part) => { setShowSettings(part ?? true); setDrawer(false); }} openClaude={() => { setLinking(true); setDrawer(false); }} openPresets={() => { setPresets(true); setDrawer(false); }} openCalSettings={() => { setShowSettings('cal'); setDrawer(false); }} /></Fence>
      </aside>
      {!slides && !halves && showSide && <SideGrip frame={frame} icons={icons} setIcons={setThin} least={term ? SIDE_MIN : SIDE_ICONS} />}

      <Fence where={`${section.k} 화면`} of={`${sectionKey(section)} ${view} ${q}`}>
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
        <CalendarView phone={slides} bar={calHead ? calBar : null} openNote={openNote} remind={(d) => void remindOn(d)} writeFor={(e) => void writeFor(e)} busy={!!shown || showSettings !== false}
          findNotes={(text) => { go({ k: 'inbox' }); setQ(text); }} />
      ) : own && section.k === 'suggest' ? (
        <SuggestView openNote={openNote} openSettings={() => setShowSettings(true)} />
      ) : own && section.k === 'diary' ? (
        <DiaryView openNote={openNote} write={(d) => void writeDiary(d)} heading={term ? prompt : heading} />
      ) : own && section.k === 'ledger' ? (
        <LedgerView openNote={openNote} heading={term ? prompt : heading} />
      ) : own && section.k === 'drive' ? (
        <DriveView path={section.path ?? ''} go={(path) => setSection(path ? { k: 'drive', path } : { k: 'drive' })} bar={driveHead ? calBar : null} tools={small ? toolBar : null} heading={term ? <h1>{prompt}</h1> : null} openSettings={() => setShowSettings(true)} />
      ) : wiki ? (
        <main className={`main wiki${phone || wiki.id === 'records' ? '' : ' split'}`}>
          <WikiPane nav={{ tab: wiki.id, doc: wiki.doc }} go={goWiki} phone={phone} openNote={openNote} openSettings={() => setShowSettings(true)} />
          {!phone && !term && wiki.id !== 'records' && <ListGrip frame={frame} />}
        </main>
      ) : (
      <main className={`main ${view}`}>
        <div className={`list-pane pickable${topTitle ? ' bare' : ''}`} onPointerDown={marquee}>
          <PullSync />
          {topTitle ? null : picked.size > 0 ? selection : (
            <div className="head">
              <h1>{term ? prompt : heading}</h1>
              <span className="grow" />
              {term && sortMenu}
              {emptyTrash}
              {newNote}
            </div>
          )}
          {within && (
            <div className="filter-row">
              <span className="chip word">고른 메모 {within.length}개<button type="button" onClick={() => setWithin(null)} aria-label="고른 메모에서 찾기 끝내기" title="전체에서 찾기"><X size={14} /></button></span>
            </div>
          )}
          {needle && !within && !trash && <button type="button" className="ask-row" data-t="claude&gt;" onClick={() => sendAsk(needle)}><MessageCircleQuestion size={18} /><span className="grow">Claude에게 묻기: ‘{needle}’</span>{!phone && <kbd>Ctrl+Enter</kbd>}</button>}
          {filters.length > 0 && <FilterChips meta={meta} filters={filters} remove={(f) => setFilters(filters.filter((x) => !sameFilter(x, f)))} more={() => { setQ(''); setFinding(true); }} />}
          {trash && total > 0 && <p className="dim pane-note">Deleted에 넣은 지 {TRASH_DAYS}일이 지난 메모는 완전히 지워집니다</p>}
          {s.first && <p className="dim pane-note" role="status">{s.first.all ? `메모를 받는 중입니다 (${s.first.done.toLocaleString()} / ${s.first.all.toLocaleString()}). 받은 메모는 지금 찾고 고칠 수 있습니다` : `글을 받았습니다 (${s.first.done.toLocaleString()}개). 찾기와 고치기는 지금 됩니다. 사진과 파일은 이어서 받습니다`}</p>}
          {s.ready && total === 0 && !found && !kids.length ? <Empty section={section} q={searching} none={!s.first && !notes.some((n) => !n.trashed)} /> : listing}
          {view === 'split' && fab}
          {view === 'list' && !phone && !term && total > 0 && <OneGrip frame={frame} />}
        </div>
        {view === 'split' && (!term || shown) && (
          <div className="edit-pane" data-drop={beside && 'pane:0'}>
            {shown ? <EditorSlot /> : <p className="edit-empty">왼쪽에서 메모를 고르세요</p>}
          </div>
        )}
        {view === 'split' && !term && <><ListGrip frame={frame} />{shown && !rail && <NoteGrip frame={frame} side="split" />}</>}
      </main>
      )}
      </Fence>

      {view !== 'split' && fab}

      {view !== 'split' && shown && (
        <Backdrop close={fold}><EditorSlot />{!phone && !rail && <><NoteGrip frame={frame} side="left" /><NoteGrip frame={frame} side="right" /></>}</Backdrop>
      )}
      {!dual && shown && hosted(editor(open, shown, active, view === 'split'))}
      {record && <Fence where="업무 기록 창" close={() => setRecord(null)}><RecordPopup id={record} all={entries(s.wiki.files, notes)} close={() => smooth('fade', () => setRecord(null))} openNote={openNote} /></Fence>}
      {presets && <Fence where="캘린더 프리셋 창" close={() => setPresets(false)}><Presets close={() => smooth('fade', () => setPresets(false))} /></Fence>}
      {toUpload && <Fence where="Drive 폴더 고르기" close={() => setToUpload(null)}><MoveBox name={toUpload.name} what={toUpload.what} close={() => setToUpload(null)} done={(dir) => { setToUpload(null); toUpload.done(dir); }} /></Fence>}
      <Fence where="새 버전 알림" hide><UpdateAsk /></Fence>
      <Fence where="암호화 안내" hide><SafeAsk /></Fence>
      {showSettings && <Fence where="설정" close={() => setShowSettings(false)}><Settings part={showSettings === true ? undefined : showSettings} inner={settingBack} open={(id) => { setShowSettings(false); openNote(id); }} close={() => smooth('fade', () => setShowSettings(false))} /></Fence>}
      <DragGhost />
      <Fence where="클립보드 물음" hide><ShelfAsk /></Fence>
      <Fence where="클립보드" hide><Shelf open={openHeld} phone={phone} /></Fence>
      {linking && <Fence where="클로드 연결" close={() => setLinking(false)}><ClaudeLink close={() => smooth('fade', () => setLinking(false))} toSafe={() => setShowSettings('safe')} /></Fence>}
      {asker && s.ready && <Fence where="로그인 허용" close={answered}><LetIn text={asker} close={() => smooth('fade', answered)} toSafe={() => setShowSettings('safe')} /></Fence>}
    </div>
  );
}

/** 휴대폰의 맨 위 줄 오른쪽 끝 단추를 눌렀을 때 */
function PhoneMenu({ view, setView, sort, setSort: pick, add }: { view: ViewMode; setView: (v: ViewMode) => void; sort: SortKey | null; setSort: (k: SortKey) => void; /** 폴더를 보고 있을 때만 */ add?: (name: string) => void }) {
  const [naming, setNaming] = useState(false);
  if (naming && add) return <NewFolder done={add} />;
  return (
    <div className="menu">
      {VIEWS.map(([v, I, label]) => <button type="button" key={v} className={`menu-item${view === v ? ' on' : ''}`} aria-pressed={view === v} onClick={() => setView(v)}><I size={17} /> {label}</button>)}
      {sort && <hr />}
      {sort && (Object.keys(SORTS) as SortKey[]).map((k) => <button type="button" key={k} className={`menu-item${sort === k ? ' on' : ''}`} aria-pressed={sort === k} onClick={() => pick(k)}><ArrowUpDown size={17} /> {SORTS[k]}</button>)}
      {add && <hr />}
      {add && <button type="button" className="menu-item" onClick={() => setNaming(true)}><FolderPlus size={17} /> 새 폴더</button>}
    </div>
  );
}

function Toasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    let n = 0;
    onToast((t) => {
      const id = ++n;
      setToasts([{ ...t, id }]);
      setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 6000);
    });
  }, []);
  return <div className="toasts" role="status">{toasts.map((t) => <ToastRow key={t.id} toast={t} gone={() => setToasts((x) => x.filter((y) => y.id !== t.id))} />)}</div>;
}
/** 알림 메시지. 좌우 어느 쪽으로든 밀면 바로 사라진다. 되돌리기는 사라진 뒤에도 Ctrl+Z로 된다. */
function ToastRow({ toast: t, gone }: { toast: Toast; gone: () => void }) {
  const from = useRef<{ x: number; y: number; at: number; id: number } | null>(null);
  const [dx, setDx] = useState(0);
  const slid = useRef(false);
  const end = (e: React.PointerEvent) => {
    const f = from.current;
    if (!f || f.id !== e.pointerId) return;
    from.current = null;
    const quick = Math.abs(dx) > 24 && Math.abs(dx) / Math.max(1, e.timeStamp - f.at) > 0.35;
    if (e.type === 'pointerup' && (Math.abs(dx) > 64 || quick)) {
      setDx(Math.sign(dx) * innerWidth);
      setTimeout(gone, 160);
    } else setDx(0);
  };
  return (
    <div className="toast" style={{ transform: dx ? `translateX(${dx}px)` : undefined, opacity: dx ? Math.max(0, 1 - Math.abs(dx) / 260) : undefined, transition: from.current ? 'none' : undefined }}
      onPointerDown={(e) => { slid.current = false; if (e.button === 0) from.current = { x: e.clientX, y: e.clientY, at: e.timeStamp, id: e.pointerId }; }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f || f.id !== e.pointerId) return;
        const d = e.clientX - f.x;
        if (!slid.current) {
          if (Math.abs(d) < 8) return;
          slid.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setDx(d);
      }}
      onPointerUp={end} onPointerCancel={end}
      onClickCapture={(e) => { if (slid.current) { e.stopPropagation(); e.preventDefault(); } }}>
      <span className="grow">{t.text}</span>
      {t.action && <button type="button" onClick={() => { t.action!.run(); gone(); }}>{t.action.label}</button>}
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
        <button type="button" className="icon" onClick={close} aria-label="닫기" title="닫기"><ArrowLeft size={20} /></button>
        <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="함께 볼 메모 찾기" aria-label="함께 볼 메모 찾기" />
      </div>
      <p className="dim pane-note">함께 볼 메모를 고르세요</p>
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

/** 새 폴더의 이름 */
function NewFolder({ done }: { done: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <form className="menu" onSubmit={(e) => { e.preventDefault(); if (name.trim()) done(name.trim()); }}>
      <div className="field-row"><input data-focus value={name} onChange={(e) => setName(e.target.value)} placeholder="폴더 이름" aria-label="폴더 이름" enterKeyHint="done" /><button type="submit" className="btn" disabled={!name.trim()}>만들기</button></div>
    </form>
  );
}

function Empty({ section, q, none }: { section: Section; q: boolean; none: boolean }) {
  const text =
    q ? '조건에 맞는 메모가 없습니다'
    : section.k === 'archive' ? '보관한 메모가 없습니다. 알림이 있는 메모는 보관해도 시간이 되면 다시 나타납니다'
    : section.k === 'trash' ? 'Deleted가 비어 있습니다'
    : section.k === 'favourite' ? '메모를 열고 오른쪽 위의 별을 누르면 여기에 모입니다'
    : section.k === 'recent' ? '최근에 쓰거나 고친 메모가 여기에 차례로 나옵니다'
    : section.k === 'reminders' ? '예정된 알림이 없습니다. 메모를 열고 종 모양 버튼을 눌러 만드세요'
    : section.k === 'folder' ? '비어 있는 폴더입니다. 메모를 끌어다 놓거나 여기서 새로 만드세요'
    : section.k === 'inbox' && !none ? '분류할 메모가 없습니다. 새로 쓴 메모와 알림이 울린 메모가 여기로 들어옵니다'
    : none ? '첫 메모를 적어 보세요'
    : '메모가 없습니다';
  return <p className="empty">{text}</p>;
}

function SelectionBar({ ids, all, full, trash, merge, clear }: { ids: string[]; all: () => void; /** 목록의 것을 모두 골랐는지 */ full: boolean; trash: boolean; merge: () => void; clear: () => void }) {
  const notes = useNotes();
  const sel = notes.filter((n) => ids.includes(n.id));
  const act = (f: () => Promise<unknown>) => () => { void f(); clear(); };
  const allArchived = sel.every(isAway);
  const allPinned = sel.every((n) => n.pinned);
  const allFav = sel.every((n) => n.fav);
  const allUnseen = sel.every((n) => n.unseen);
  const lite = useStore((s) => s.safe.lite);
  return (
    <div className="head select">
      <button type="button" className="icon" onClick={clear} data-t="x" aria-label="선택 끝내기"><X size={20} /></button>
      <b>{ids.length}개 선택</b>
      <span className="grow" />
      {trash ? (
        <>
          <button type="button" className="btn ghost" onClick={act(() => setTrashed(ids, false))}>되살리기</button>
          <button type="button" className="btn ghost" onClick={() => { if (window.confirm(`메모 ${ids.length}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`)) act(() => deleteForever(ids))(); }}>완전히 지우기</button>
        </>
      ) : (
        <>
          <button type="button" className="icon" onClick={act(() => setPinned(ids, !allPinned))} aria-label={allPinned ? '고정 해제' : '고정'} title={`${allPinned ? '고정 해제' : '고정'} (Ctrl+P)`}><Pin size={19} /></button>
          <button type="button" className={`icon${allFav ? ' fav' : ''}`} onClick={act(() => setFav(ids, !allFav))} data-t="/즐겨찾기" aria-label={allFav ? 'Favourite 해제' : 'Favourite'} title={allFav ? 'Favourite 해제' : 'Favourite'}><Star size={19} /></button>
          {ids.length > 1 && <button type="button" className="icon" onClick={merge} data-t="/병합" aria-label="하나로 병합" title="고른 메모를 하나로 병합"><Combine size={19} /></button>}
          <PopButton label="색상" icon={<Palette size={19} />}>{(close) => <ColorMenu value={null} onPick={(c) => { close(); act(() => setColor(ids, c))(); }} />}</PopButton>
          <PopButton label="폴더" title="폴더 (Ctrl+M)" icon={<Folder size={19} />}>{(close) => <FolderMenu value={sel.every((n) => n.folderId === sel[0]?.folderId) ? (sel[0]?.folderId ?? null) : ''} onPick={(f) => { close(); act(() => moveToFolder(ids, f))(); }} />}</PopButton>
          <PopButton label="태그" icon={<Tag size={19} />}>{() => <TagMenu notes={sel} />}</PopButton>
          <button type="button" className="icon" onClick={act(() => (allArchived ? takeOut(ids) : putAway(ids)))} aria-label={allArchived ? 'Archive에서 꺼내기' : '보관'} title={`${allArchived ? 'Archive에서 꺼내기' : '보관'} (Ctrl+E)`}>{allArchived ? <ArchiveRestore size={19} /> : <Archive size={19} />}</button>
          <button type="button" className="icon" onClick={act(() => setTrashed(ids, true))} data-t="/삭제" aria-label="Deleted로" title="Deleted로 (Ctrl+D)"><Trash2 size={19} /></button>
        </>
      )}
      <PopButton label="더보기" t=".." icon={<EllipsisVertical size={19} />}>
        {(close) => (
          <div className="menu">
            <button type="button" className="menu-item" onClick={() => { close(); if (full) clear(); else all(); }}>{full ? <><X size={17} /> 전체 선택 해제</> : <><CheckCheck size={17} /> 전체 선택</>}</button>
            {!trash && !lite && <button type="button" className="menu-item" onClick={() => { close(); act(() => setUnseen(ids, !allUnseen))(); }}>{allUnseen ? <><Eye size={17} /> Claude에게 보이기</> : <><EyeOff size={17} /> Claude에게 보이지 않기</>}</button>}
            <p className="menu-item said"><Sigma size={17} /><span className="grow">글자 수</span><span className="dim">{letterText(lettersOf(sel.map((n) => n.text).join('\n')))}</span></p>
          </div>
        )}
      </PopButton>
    </div>
  );
}

interface ListProps {
  groups: { title: string; notes: Note[] }[];
  view: ViewMode;
  picked: Set<string>;
  active?: string;
  click: (e: React.MouseEvent, id: string) => void;
  press: (e: React.PointerEvent, n: Note) => void;
  showFolder: boolean;
  /** 보고 있는 폴더. 그 아래 폴더에 든 메모에는 폴더 이름을 붙인다. */
  home?: string;
  term: boolean;
  /** 끌어서 순서를 바꿀 수 있는지 */
  movable: boolean;
  resetKey: string;
  /** 메모 위에 먼저 보여 줄 것 */
  extra?: React.ReactNode;
  openNote: (id: string) => void;
}

function NoteList({ groups, view, picked, active, term, click, press, openNote, showFolder: always, home, movable, resetKey, extra }: ListProps) {
  /** 목록형은 카드를 한 줄에 하나씩, 계층형과 터미널 화면은 납작한 줄로 늘어놓는다 */
  const cards = view === 'cards' || (view === 'list' && !term);
  const box = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(2);
  const [limit, setLimit] = useState(60);
  const dragged = useDrag((d) => (d?.kind === 'note' ? d.ids.join() : ''));
  /** 끌어 온 첨부를 받을 메모 */
  const into = useDrag((d) => (d?.over?.startsWith('into:') ? d.over.slice(5) : ''));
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
  const first = useRef(true);
  useLayoutEffect(() => {
    setLimit(60);
    box.current!.scrollTo(0, 0);
    // 처음 뜰 때는 화면(.main)이 통째로 나타난다
    if (first.current) first.current = false;
    else rise(box.current!);
  }, [resetKey]);
  // 메모가 빠지거나 차례가 바뀌면 남은 메모가 미끄러져 간다. 옛 자리는 화면을 고치기 바로 전에 재어 둔다.
  const order = groups.map((g) => g.notes.map((n) => n.id).join()).join('|');
  const was = useRef({ order, resetKey, view, cols });
  const before = useRef<Spots | null>(null);
  const same = was.current.resetKey === resetKey && was.current.view === view && was.current.cols === cols;
  if (box.current && same && was.current.order !== order && !before.current && !still()) before.current = spots(box.current);
  useLayoutEffect(() => {
    if (before.current && same) glide(box.current!, before.current);
    before.current = null;
    was.current = { order, resetKey, view, cols };
  }, [same, order, resetKey, view, cols]);
  const total = groups.reduce((n, g) => n + g.notes.length, 0);
  useEffect(() => {
    if (!more.current) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((n) => n + 60), { root: box.current, rootMargin: '1600px' });
    io.observe(more.current);
    return () => io.disconnect();
  }, [limit, total]);

  let left = limit;
  const render = (n: Note) => {
    const showFolder = always || (!!home && n.folderId !== home);
    const on = picked.has(n.id);
    const cls = `${cards ? 'card' : term ? 'row t-row' : 'row'}${on ? ' picked' : ''}${active === n.id ? ' active' : ''}${dragged.split(',').includes(n.id) ? ' dragged' : ''}${over === n.id ? ` drop-${half}` : ''}${into === n.id ? ' into' : ''}`;
    return (
      <article key={n.id} className={cls} data-color={n.color} data-id={n.id} data-drop={movable ? `place:${n.id}` : undefined} tabIndex={0} aria-label={n.title || n.text.slice(0, 40) || '메모'}
        onClick={(e) => click(e, n.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) click(e as unknown as React.MouseEvent, n.id); }}
        onPointerDown={(e) => press(e, n)}
        onContextMenu={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') e.preventDefault(); }}>
        <Fence small where="메모 카드" of={n}>{term ? <TermRow note={n} showFolder={showFolder} /> : cards ? <NoteCard note={n} showFolder={showFolder} /> : <NoteRow note={n} showFolder={showFolder} dense />}</Fence>
        {cards && <PickBadge note={n} on={on} pick={(e) => click({ shiftKey: e.shiftKey, ctrlKey: true, metaKey: false, currentTarget: e.currentTarget } as unknown as React.MouseEvent, n.id)} />}
        {(cards || !term) && <HoverTools note={n} picking={picked.size > 0} openNote={openNote} />}
      </article>
    );
  };

  return (
    <div className={`notes ${view}${view === 'list' && !term ? ' one' : ''}`} ref={box} data-drag-scroll={movable || undefined}>
      {extra}
      {groups.map((g) => {
        if (left <= 0) return null;
        const part = g.notes.slice(0, left);
        left -= part.length;
        const columns: Note[][] = Array.from({ length: cols }, () => []);
        // 카드는 크기가 모두 같으므로 왼쪽부터 차례로 놓으면 줄이 맞는다
        if (view === 'cards') part.forEach((n, i) => columns[i % cols].push(n));
        return (
          <section key={g.title}>
            {g.title && <h2>{g.title === '알림이 온 메모' && <Bell size={14} />}{g.title}</h2>}
            {view === 'cards' ? (
              <div className="masonry">{columns.map((c, i) => <div className="col" key={i}>{c.map(render)}</div>)}</div>
            ) : cards ? (
              <div className="col">{part.map(render)}</div>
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

/** 열어 둔 폴더 안의 폴더. 메모를 끌어다 놓을 수도 있다. */
function FolderRows({ list, go }: { list: { f: { id: string; name: string }; n: number }[]; go: (id: string) => void }) {
  const over = useDrag((d) => d?.over ?? null);
  return (
    <section className="folder-rows" aria-label="하위 폴더">
      {list.map(({ f, n }) => (
        <button type="button" key={f.id} className={`folder-row${over === `folder:${f.id}` ? ' over' : ''}`} data-drop={`folder:${f.id}`} onClick={() => !clickSuppressed() && go(f.id)}>
          <Folder size={19} /><span className="grow">{f.name}</span>{n > 0 && <span className="count">{n}</span>}
        </button>
      ))}
    </section>
  );
}

function DragGhost() {
  const d = useDrag((x) => x);
  if (!d) return null;
  if (d.kind === 'outside') return <div className={`drop-box${d.over ? '' : ' no'}`} style={d.box}><p>{d.label}</p></div>;
  const over = d.over ?? '';
  const hint =
    over === 'shelf' ? '클립보드에 올려 두기'
    : over.startsWith('event:') ? '이 일정과 잇기'
    : d.kind === 'shelf' || d.kind === 'drive' ? (over.startsWith('into:') || over.startsWith('body:') ? '이 메모에' : over.startsWith('day:') ? `${Number(over.slice(9, 11))}월 ${Number(over.slice(12))}일` : over === 'calendar' ? '잠시 멈추면 달력이 열립니다' : over === 'drive' ? '놓으면 폴더를 고릅니다. 잠시 멈추면 Drive가 열립니다' : over.startsWith('drive:') ? `‘${over.slice(over.lastIndexOf('/') + 1).replace('drive:', '') || 'Drive'}’ 폴더에` : '')
    : d.kind === 'file' ? (over === 'drive' ? 'Drive로 옮기기' : over && '이 메모로 옮기기')
    : d.kind !== 'note' ? ''
    : over.startsWith('body:') ? '메모 주소 넣기'
    : over.startsWith('pane:') ? '함께 보기'
    : over.startsWith('day:') ? `${Number(over.slice(9, 11))}월 ${Number(over.slice(12))}일 08시 리마인더`
    : over === 'calendar' ? '잠시 멈추면 달력이 열립니다'
    : over === 'drive' ? '놓으면 폴더를 고릅니다'
    : '';
  const line = over.startsWith('body:') && editors.get(over.slice(5))?.aim(d.x, d.y);
  return (
    <>
      {line && <div className="drop-line" style={line} />}
      {d.box && <div className="drop-frame" style={d.box} />}
      {(!d.native || hint) && <div className={`ghost-chip${over ? ' ok' : ''}`} style={{ transform: `translate(${d.x > innerWidth - 240 ? `calc(${d.x - 12}px - 100%)` : `${d.x + 12}px`}, ${d.y > innerHeight - 80 ? `calc(${d.y - 12}px - 100%)` : `${d.y + 12}px`})` }}>{!d.native && d.label}{hint && <small>{hint}</small>}</div>}
    </>
  );
}

