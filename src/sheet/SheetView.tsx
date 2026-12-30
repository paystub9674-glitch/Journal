import {
  Armchair, ArrowLeft, CaseSensitive, ChevronLeft, ChevronRight, Circle, ClipboardPaste, Copy, DoorOpen, Download, DraftingCompass, Eraser, FileDown, FileText, FileX, FlipHorizontal2, FlipVertical2, Grid2x2, Hand, Highlighter, ImageDown, Lasso, Maximize, MoreHorizontal, NotebookPen, PanelLeft,
  PackagePlus, PanelRight, Pen, Pencil, PencilRuler, Proportions, Redo2, RotateCw, Ruler, RulerDimensionLine, Scaling, SpellCheck, SquareDashed, Tag, Trash2, Undo2
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inMemory, kvDrop, kvGet, kvSet } from '../core/db';
import { uid, type Attachment } from '../core/model';
import { putNow } from '../core/draft';
import { tuneHere } from '../core/hand';
import { josa } from '../core/josa';
import { isNative } from '../core/native';
import { getState, readAttachment, rescueInk, saveInk, saveSymbols, saveTune, toast, useStore } from '../core/store';
import { adoptUsed, markUsed, recentOf, unmarkUsed } from '../core/symbols';
import { AskSave } from '../ui/AskSave';
import { useDusk, useMedia } from '../ui/bars';
import { canLie, useLying } from '../ui/lie';
import { openAttachment, saveBlob } from '../ui/files';
import { PopButton } from '../ui/Popover';
import { Board, NO_PICK, PEN_DEFAULTS, PLAN_DEFAULTS, type BoardInfo, type GaugeInfo, type Hooks, type PenSettings, type PickInfo, type Tool } from './board';
import type { Unit } from './cad/snap';
import { CadSend, ClashNote } from './CadSend';
import { deriveAll, loadInk } from './derive';
import { DimTray } from './DimTray';
import { DoorKinds, Wides } from './DoorKinds';
import type { CircleInfo } from './circle';
import type { LineInfo } from './draft';
import { commandFor, letterOf, PEN_KEYS, VERBS, type Verb } from './keys';
import { plusMinus } from '../ui/keys';
import type { Clash } from './fit';
import { Gauge, scaleName } from './Gauge';
import { inkBounds, inkCount, lastUsed, type InkDoc, type Pattern, type Stroke } from './ink';
import { KitKey } from './Kit';
import { ApartCard, CircleCard, Keypad, LineCard, MakeCard, RoomCard, WideCard } from './Keypad';
import { sheetKind } from './kind';
import { CAD_INKS, MM, modeOf, PER, PERS, readable as onPaper, type Mode } from './look';
import { PT } from './measure';
import type { OpenKind } from './opens';
import type { PadInfo } from './pad';
import { PenTray } from './PenTray';
import { PenTune } from './PenTune';
import type { readNow } from './read';
import { Reads } from './Reads';
import type { RoomInfo } from './rooms';
import { alike, bare, become, joinInk, meld, mmOf, newPlan, perText, rescale, snap } from './over';
import { linkTwin, type Twin } from './twin';
import { ScaleCard } from './ScaleCard';
import { openSource, planSource, type PageSource } from './source';
import { shelf } from './symbase';
import { CutTray, ExtendIcon, FilletIcon, FilletTray, OsnapIcon, OtrackIcon, SnapTray, TrackTray, TrimIcon } from './SnapTray';
import { SurveyCard } from './SurveyCard';
import type { SurveyInfo } from './survey';
import { SymDrawer, Thumb, useSymbols } from './SymDrawer';
import { SIZE, type SymItem } from './symbols';
import type { Tune } from './tune';
import type { Under } from './under';
import { UnderPick } from './UnderPick';
import { quietly, report, tell } from '../core/errors';
import { fixInk, fixSettings } from '../core/shape';

const INKS = ['#1d2321', '#d23f31', '#e8820c', '#2f8f4e', '#1f6fd1', '#7a4fc4'];
const MARKS = ['#ffd400', '#7bd15a', '#5cc7f2', '#ff8fb5', '#ffa64d'];
const SIZES = [1.5, 2.5, 4, 7, 12];
const MARK_SIZES = [10, 16, 26];
const RUBS = [8, 14, 28];
/** 반듯하게 바꾸기까지 멈추는 시간 */
const HOLDS: [number, string][] = [[250, '0.25초'], [400, '0.4초'], [600, '0.6초']];
const PATTERNS: [Pattern, string][] = [['blank', '무늬 없음'], ['grid', '모눈'], ['lines', '줄']];
const MODES: [Mode, string, typeof Pen][] = [['note', '필기', NotebookPen], ['plan', '제도', PencilRuler]];

/** 펜의 설정은 필기와 제도가 따로 기억한다 */
const PENS: Record<Mode, string> = { note: 'pen', plan: 'pen:plan' };
/** 쓰는 사람과 기기에 맞춘 것이라 필기와 제도가 함께 쓰는 설정 */
const SAME = ['finger', 'snap', 'hold', 'right'] as const;
const shared = (o: PenSettings) => Object.fromEntries(SAME.map((k) => [k, o[k]])) as Pick<PenSettings, (typeof SAME)[number]>;
/** 9.3까지는 최근에 쓴 블록을 제도의 설정에 함께 적어 이 기기에만 두었다. 옮긴 다음 지운다. */
async function keepUsed(drafter: PenSettings | undefined) {
  const old = drafter as { syms?: unknown } | undefined;
  if (!Array.isArray(old?.syms)) return;
  await adoptUsed(old.syms.filter((x) => typeof x === 'string'));
  delete old.syms;
  await kvSet(PENS.plan, old);
}
/** 열자마자 바로 그을 수 있는 도구 */
const READY: Record<Mode, readonly Tool[]> = { note: ['pen', 'mark', 'erase'], plan: ['line', 'pen', 'mark', 'erase'] };

/** 펼쳐 볼 설정이 있는 도구 */
const TRAYS: Tool[] = ['line', 'pen', 'mark', 'erase', 'dim', 'trim', 'extend', 'fillet'];
/** 도구가 아니라 켜고 끄는 것의 설정 */
type Flip = 'osnap' | 'otrack';

const UNIT_NAMES: Record<Unit, string> = { mm: 'mm', cm: 'cm', m: 'm', in: '인치', ft: '피트' };
const NO_GAUGE: GaugeInfo = { page: 0, points: 0, scale: null, length: 0, closing: 0, area: 0, crossed: false, rough: 0 };

interface Draft { of: string | null; doc: InkDoc }

/** 초안이 깨졌으면 저장해 둔 필기로 연다 */
function readable(d: InkDoc): InkDoc | null {
  try {
    return fixInk(d);
  } catch (e) {
    report(e, '필기 초안 되살리기');
    return null;
  }
}
/** Drive의 파일을 고쳤는지 견줄 모습 */
const inked = (d: InkDoc) => { const { pages, plans } = bare(d); return JSON.stringify([pages, plans]); };

/** 메모에 붙은 것이 아니라 드롭박스에 있는 파일 */
export interface LooseFile {
  /** 기기에 적어 두는 초안의 이름 */
  key: string;
  name: string;
  mime: string;
  rev: string;
  /** 필기를 뺀 원본 */
  blob: Blob;
  ink: InkDoc;
  /** 필기를 넣어 저장한다. 없으면 보기만 한다. beside는 원본을 두고 따로 저장하는 것. @returns 그 다음 필기의 바탕이 되는 판 */
  save?: (ink: InkDoc, pages: number, beside: boolean) => Promise<string>;
  /** 원본을 그대로 두고 따로 저장하는 것만 되는 까닭 */
  onlyBeside?: string;
  /** 원래 파일을 기기에 저장한다 */
  download: () => void;
}
const loose = (f: LooseFile): Attachment => ({ id: f.key, name: f.name, mime: f.mime, size: f.blob.size }) as Attachment;

/** 도면·PDF·사진·종이를 전체 화면으로 보고 그 위에 쓴다 */
export function SheetView({ noteId = '', attId, file, mode: first, under: laying = false, onClose }: { noteId?: string; attId: string; file?: LooseFile; /** 새로 만든 스케치를 무엇으로 시작할지 */ mode?: Mode; /** PDF 도면을 까는 것부터 시작한다 */ under?: boolean; onClose: (blank: boolean) => void }) {
  const note = useStore((s) => s.notes.find((n) => n.id === noteId));
  const a = file ? loose(file) : note?.attachments.find((x) => x.id === attId);
  const kind = a ? sheetKind(a) : null;
  const readOnly = file ? !file.save : !!note && (note.trashed || !!note.readOnly);
  const host = useRef<HTMLDivElement>(null);
  const board = useRef<Board | null>(null);
  const source = useRef<PageSource | null>(null);
  const doc = useRef<InkDoc | null>(null);
  const dirty = useRef(false);
  /** 지금 쓰는 필기의 바탕이 된 파일과 그때의 모습. 그 사이 다른 창이나 다른 기기가 고쳤으면 이것과 견주어 합친다. */
  const root = useRef<{ id: string | null; doc: InkDoc } | null>(null);
  const saves = useRef<Promise<void>>(Promise.resolve());
  /** 같은 필기를 연 다른 창 */
  const pair = useRef<Twin | null>(null);
  /** 다른 쪽에서 고친 것을 옮겨 넣는 중. 이 창에서 고친 것으로 치지 않는다 */
  const taking = useRef(false);
  /** 잠겨진 메모의 것인지. 여는 동안 메모에서 빠지면 a로는 알 수 없다 */
  const secret = useRef(false);
  /** 초안을 적는 중인지, 적는 사이 더 썼는지 */
  const drafting = useRef<'idle' | 'busy' | 'again'>('idle');
  const [state, setState] = useState<'loading' | 'ready' | string>('loading');
  const [info, setInfo] = useState<BoardInfo>({ page: 0, pages: 1, zoom: 100, undo: false, redo: false, off: 0 });
  const [o, setO] = useState<PenSettings>(PEN_DEFAULTS);
  const [exporting, setExporting] = useState<false | 'pdf' | 'png'>(false);
  const [gauge, setGauge] = useState<GaugeInfo>(NO_GAUGE);
  /** 이미 맞춘 축척을 다시 맞추는 중 */
  const [refit, setRefit] = useState(false);
  const [picked, setPicked] = useState<PickInfo>(NO_PICK);
  /** 벽의 치수를 적는 숫자판 */
  const [pad, setPad] = useState<PadInfo | null>(null);
  /** 방 이름과 천장 높이를 적는 창 */
  const [room, setRoom] = useState<RoomInfo | null>(null);
  /** 제도펜으로 긋는 중인 선 */
  const [line, setLine] = useState<LineInfo | null>(null);
  const [round, setRound] = useState<CircleInfo | null>(null);
  /** 제도에서 치고 있는 명령 */
  const [typed, setTyped] = useState('');
  const typing = useRef('');
  /** 고르기를 기다리는 일 */
  const [verb, setVerb] = useState<Verb | null>(null);
  const waiting = useRef<Verb | null>(null);
  const [carrying, setCarrying] = useState(false);
  /** 글쇠로 하는 일. 그릴 때마다 새로 담는다 */
  const act = useRef<{ plan: boolean; pens: boolean; run: (typed: string) => boolean; take: (t: Tool) => void; doVerb: (v: Verb) => void; osnap: () => void; dia: () => void } | null>(null);
  const [mode, setMode] = useState<Mode>('note');
  /** 너비를 직접 적는 중인 문이나 창 */
  const [widing, setWiding] = useState<OpenKind | null>(null);
  /** 치수에 맞추려다 찾은 어긋난 치수 */
  const [clash, setClash] = useState<Clash[] | null>(null);
  /** 설정을 펼쳐 둔 도구 */
  const [tray, setTray] = useState<Tool | Flip | null>(null);
  /** Fillet에서 첫 벽을 골랐는지 */
  const [half, setHalf] = useState(false);
  /** 제도에서 재고 있는 값 */
  const [survey, setSurvey] = useState<SurveyInfo | null>(null);
  /** Trim, Extend, Fillet을 써 보았는지. 쓰는 법을 더 알리지 않는다. */
  const [cutOnce, setCutOnce] = useState(false);
  /** 블록 서랍이 열려 있는지 */
  const [drawer, setDrawer] = useState(false);
  /** 서랍에서 골라 이제 놓을 블록. 하나를 놓으면 비고, 다음 것은 다시 서랍에서 고른다. */
  const [armed, setArmed] = useState<string | null>(null);
  /** 종이를 누를 때 서랍이 열려 있었다. 그때는 서랍만 닫는다. */
  const shutting = useRef(false);
  /** 거리를 정해 복사하는 중 */
  const [twin, setTwin] = useState<'ask' | 'aim' | null>(null);
  const [cad, setCad] = useState<InkDoc | null>(null);
  /** 밑에 깔 PDF를 고르는 중 */
  const [under, setUnder] = useState(laying);
  /** 어긋난 치수를 고치러 갈 때의 치수들과 고친 뒤에 할 일. 고치는 중이 아니면 null */
  const fixing = useRef<{ was: string; then: () => void } | null>(null);
  /** 직접 그린 것을 블록으로 담는 중 */
  const [making, setMaking] = useState<ReturnType<Board['pickArt']>>(null);
  /** PDF 위에 제도하는 중 */
  const atop = kind === 'pdf' && mode === 'plan';
  /** 판을 바꿔 끼울 때마다 하나씩 는다 */
  const [stage, setStage] = useState(0);
  const hooks = useRef<Hooks | null>(null);
  /** 층마다 따로 두는 되돌리기 기록. 필기는 -1, 제도는 그 쪽 */
  const stories = useRef(new Map<number, { per?: number; story: Board['story'] }>());
  /** 축척을 정하는 중인 쪽과, 정하면 바로 제도로 갈지 */
  const [scaling, setScaling] = useState<{ page: number; plan: boolean; way: 'card' | 'points' } | null>(null);
  const [trial, setTrial] = useState<number | null>(null);
  /** 축척을 맞추려고 서랍에서 고른 블록 */
  const [probe, setProbe] = useState<string | null>(null);
  const savedSyms = useSymbols((kind === 'paper' || kind === 'pdf') && !readOnly);
  const symbols = useMemo(() => new Map(shelf(savedSyms ?? []).map((s) => [s.id, s])), [savedSyms]);
  const recent = useMemo(() => recentOf(savedSyms ?? []), [savedSyms]);
  const shelved = useRef(symbols);
  /** 올가미로 고른 글씨를 읽은 글. null이면 읽는 중 */
  const [words, setWords] = useState<{ text: string | null; from?: Awaited<ReturnType<typeof readNow>> } | undefined>(undefined);
  /** 읽은 글을 고치는 창에 보일 필기 */
  const [reads, setReads] = useState<InkDoc | null>(null);
  const [tuning, setTuning] = useState(false);
  const [tune, setTune] = useState<Tune | null>(null);
  const [tuneOwn, setTuneOwn] = useState(true);
  useEffect(() => { if (board.current) board.current.tune = tune; }, [tune, state, stage]);
  const fitting = refit || gauge.scale === null;
  const [, bump] = useState(0);
  const draftKey = file ? file.key : `draft:${attId}`;
  /** 드롭박스의 파일에서 마지막으로 저장한 필기 */
  const saved = useRef({ rev: file?.rev ?? '', ink: '' });
  /** 저장할지 묻는 중. busy는 저장하는 중 */
  const [asking, setAsking] = useState<false | 'ask' | 'busy'>(false);

  const latest = useRef(o);
  /** 지금 쓰지 않는 쪽의 설정 */
  const pens = useRef<Record<Mode, PenSettings>>({ note: PEN_DEFAULTS, plan: PLAN_DEFAULTS });
  const now = useRef<Mode>('note');
  const set = useCallback((p: Partial<PenSettings>) => {
    const n = { ...latest.current, ...p };
    latest.current = n;
    pens.current[now.current] = n;
    setO(n);
    board.current?.use(n);
    void kvSet(PENS[now.current], n);
    if (!SAME.some((k) => k in p)) return;
    const other = now.current === 'note' ? 'plan' : 'note';
    pens.current[other] = { ...pens.current[other], ...shared(n) };
    void kvSet(PENS[other], pens.current[other]);
  }, []);
  /** 필기와 제도를 오간다. 도구와 색은 그쪽에서 마지막에 쓰던 것으로 바뀐다. */
  const turn = (to: Mode) => {
    if (to === now.current || !board.current) return;
    if (kind === 'pdf') return to === 'plan' ? drawOn(info.page) : lay(null, info.page);
    settle(to);
    board.current.setMode(to);
  };
  const settle = (to: Mode) => {
    now.current = to;
    setMode(to);
    setTray(null);
    setDrawer(false);
    setArmed(null);
    setWiding(null);
    latest.current = pens.current[to];
    setO(latest.current);
    board.current!.use(latest.current);
  };
  /** 그 쪽에 제도한다. 축척을 모르면 먼저 정한다. */
  const drawOn = (page: number) => {
    if (doc.current!.scale?.[page]) return lay(page, page);
    if (now.current === 'plan') lay(null, page);
    setRefit(false);
    setProbe(null);
    setScaling({ page, plan: true, way: 'card' });
  };
  /** PDF의 판을 바꿔 끼운다. on은 제도할 쪽이고, null이면 필기다. page는 볼 쪽. 보던 자리는 그대로 이어진다. */
  const lay = (on: number | null, page: number) => {
    const was = board.current;
    const d = doc.current!;
    const pdf = source.current!;
    if (!was || !host.current) return;
    was.shut();
    const old = now.current === 'plan' ? info.page : -1;
    stories.current.set(old, { per: d.plans?.[old]?.per, story: was.story });
    let next: Board;
    if (on === null) next = new Board(host.current, pdf, d, pens.current.note, readOnly, hooks.current!);
    else {
      const { w, h } = pdf.pages[on];
      const mm = d.scale![on];
      const plan = d.plans?.[on] ?? newPlan(w, h, mm);
      if (Math.abs(mmOf(plan, w) / mm - 1) > 1e-6) rescale(plan, w, h, mm);
      d.plans = { ...d.plans, [on]: plan };
      next = new Board(host.current, planSource({ src: pdf, page: on, ink: d }, plan), plan, pens.current.plan, readOnly, hooks.current!);
      // 선이 많은 도면은 읽는 데 시간이 걸리므로, 읽는 대로 달라붙을 자리로 쓴다
      void pdf.plate!(on).then((plate) => { if (plate.fill.length && board.current === next) next.trace({ name: a!.name, page: on, w, h, k: mmOf(plan, w) / MM, at: [0, 0], d: '', plate }); }, quietly('PDF의 선 읽기'));
    }
    next.carry(was, page);
    was.destroy();
    board.current = next;
    const kept = stories.current.get(on ?? -1);
    // 축척이 달라졌으면 예전 좌표로 되돌리게 되므로 이어 쓰지 않는다
    if (kept && (on === null || kept.per === d.plans![on].per)) next.story = kept.story;
    setSurvey(null);
    setPicked(NO_PICK);
    setStage((n) => n + 1);
    settle(on === null ? 'note' : 'plan');
  };
  /** 정한 축척을 쓴다 */
  const scaleTo = (mm: number, all: boolean) => {
    if (!scaling) return;
    board.current!.setScale(mm, all ? source.current!.pages.map((_, i) => i) : [scaling.page]);
    settled();
  };
  /** 축척을 정했다. 제도하려던 것이면 바로 제도로 간다. */
  const settled = () => {
    const was = scaling;
    setScaling(null);
    setProbe(null);
    setDrawer(false);
    setRefit(false);
    if (was?.plan && doc.current!.scale?.[was.page]) lay(was.page, was.page);
    else bump((n) => n + 1);
  };
  const unscale = () => { setScaling(null); setProbe(null); setDrawer(false); };
  /** 판이 부르는 것들은 처음에 한 번 넘기므로, 지금 모습의 turn을 여기로 부른다 */
  const go = useRef(turn);
  /** 축척이 바뀐 쪽의 판을 새로 끼운다 */
  const again = useRef((page: number) => lay(page, page));
  const seeing = useRef(info);
  useEffect(() => { go.current = turn; again.current = (page) => lay(page, page); seeing.current = info; });
  // 축척을 맞추는 동안에는 면적을 고르고 있어도 두 점 사이를 잰다
  useEffect(() => board.current?.use({ ...o, area: o.area && !fitting }), [o, fitting, state, stage]);

  useEffect(() => {
    shelved.current = symbols;
    if (board.current) board.current.symbol = (armed !== null && symbols.get(armed)) || null;
  }, [symbols, armed, state, stage]);

  const mine = () => getState().notes.find((n) => n.id === noteId)?.attachments.find((x) => x.id === attId);
  /** 다른 창이나 다른 기기에서 고친 것을 지금 쓰는 필기에 옮겨 넣는다. was는 둘이 갈라지기 전의 모습 */
  const adopt = (theirs: InkDoc, was: InkDoc) => {
    const d = doc.current!;
    const b = board.current;
    // 적던 치수는 남기고, 고른 것은 놓는다
    b?.shut();
    b?.unpick();
    const to = meld(was, d, theirs);
    if (alike(to, d)) return;
    const [bg, way, per] = [d.bg, d.mode, d.plans?.[seeing.current.page]?.per];
    taking.current = true;
    try {
      become(d, to);
      // 필기와 제도를 바꾼 것은 아래에서 판과 함께 바꾼다
      if (b && way && way !== to.mode) d.mode = way;
      stories.current.clear();
      b?.renew(bg !== d.bg);
      if (b && way && to.mode && way !== to.mode) go.current(to.mode);
      else if (b && kind === 'pdf' && now.current === 'plan' && per !== d.plans?.[seeing.current.page]?.per) again.current(seeing.current.page);
    } finally {
      taking.current = false;
    }
    bump((n) => n + 1);
  };
  /** 저장된 필기가 이 창이 아는 것과 다르면 받아서 합친다 */
  const catchUp = async () => {
    const at = mine();
    if (!at || !root.current || (at.ink ?? null) === root.current.id) return;
    const theirs = await loadInk(at);
    if (!doc.current || (mine()?.ink ?? null) !== (at.ink ?? null)) return catchUp();
    adopt(theirs, root.current.doc);
    root.current = { id: at.ink ?? null, doc: snap(theirs) };
  };
  const store = async () => {
    const d = doc.current;
    // 드롭박스의 파일은 물어보고 저장한다. 그때까지는 이 기기의 초안에 있다.
    if (!d || !dirty.current || file) return;
    dirty.current = false;
    try {
      await catchUp();
    } catch (e) {
      dirty.current = true;
      // 잠겨진 메모는 초안을 남기지 않으므로, 닫는 중이면 따로 남긴다
      if (!secret.current || board.current) return void toast(tell(e, '다른 기기에서 고친 필기 받기', '다른 기기에서 고친 필기를 아직 받지 못했습니다. 쓰던 것은 이 기기에 있고, 인터넷에 연결된 다음 열면 합쳐집니다'));
      await rescueInk(noteId, new Blob([JSON.stringify(bare(d))], { type: 'application/json' }), true);
      dirty.current = false;
      return void toast('다른 기기에서 고친 필기를 받지 못해, 여기에 쓰던 것을 새 스케치로 남겼습니다');
    }
    const paper = !!d.size;
    const out: InkDoc = paper ? { ...d, n: lastUsed(d) + 1 || 1 } : bare(d);
    const had = getState().notes.find((n) => n.id === noteId)?.attachments.find((x) => x.id === attId)?.ink;
    // 그린 것을 모두 지운 제도 종이가 필기로 바뀌지 않게 한다
    const worth = inkCount(d) > 0 || (paper && d.bg !== 'blank') || (paper && !!had && d.mode === 'plan') || !!d.under || !!Object.keys(d.scale ?? {}).length;
    const blob = worth ? new Blob([JSON.stringify(out)], { type: 'application/json' }) : null;
    const now = snap(d);
    try {
      if (mine()) {
        const id = await saveInk(noteId, attId, blob, root.current?.id);
        // 저장하려는 사이 또 바뀌었다. 합쳐서 다시 저장한다
        if (id === undefined) { dirty.current = true; return store(); }
        root.current = { id, doc: now };
      } else if (blob) {
        await rescueInk(noteId, blob, secret.current);
        toast('다른 기기에서 지운 것이라, 여기에 쓰던 필기를 새 스케치로 남겼습니다');
      }
      await kvSet(draftKey, null);
      void deriveAll();
    } catch (e) {
      dirty.current = true;
      toast(e instanceof Error ? e.message : '필기를 저장하지 못했습니다');
    }
  };
  const doing = useRef({ store, adopt, catchUp });
  useEffect(() => { doing.current = { store, adopt, catchUp }; });
  /** 앞의 저장이 끝난 다음에 이어서 한다 */
  const save = useCallback(() => (saves.current = saves.current.then(() => doing.current.store())), []);
  const queue = useRef<(() => void)[]>([]);
  /** 긋는 중이면 다 그은 다음에, 온 차례대로 한다 */
  const whenFree = useCallback((f: () => void) => {
    queue.current.push(f);
    if (queue.current.length > 1) return;
    const run = () => {
      while (queue.current.length) {
        if (board.current?.busy) return void setTimeout(run, 120);
        queue.current.shift()!();
      }
    };
    run();
  }, []);
  // 열어 둔 사이 다른 창이나 다른 기기에서 고친 필기가 들어왔다
  const at = a?.ink ?? null;
  useEffect(() => {
    if (state !== 'ready' || file || at === root.current?.id) return;
    whenFree(() => void (saves.current = saves.current.then(() => doing.current.catchUp()).catch(quietly('다른 곳에서 고친 필기 받기'))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, state]);

  useEffect(() => {
    if (!a || !kind) return;
    let live = true;
    const quit = new AbortController();
    secret.current = !!a.enc;
    void (async () => {
      try {
        const [pen, drafter, tuned, kept, draft, blob] = await Promise.all([
          kvGet<PenSettings>(PENS.note), kvGet<PenSettings>(PENS.plan), tuneHere(), file ? structuredClone(file.ink) : loadInk(a), kvGet<Draft | null>(draftKey), file ? file.blob : kind === 'paper' ? null : readAttachment(a)
        ]);
        if (file) saved.current.ink = inked(kept);
        const left = draft?.doc && !a.enc && !readOnly ? readable(draft.doc) : null;
        const ink = !left ? kept : draft!.of === (file ? file.rev : (a.ink ?? null)) ? left : joinInk(kept, left);
        if (left) {
          dirty.current = true;
          if (file) toast('저장하지 않고 닫힌 필기를 되살렸습니다');
        }
        if (kind === 'paper') {
          ink.n = lastUsed(ink) + 2;
          // 치수를 모두 지워도 쓰던 중에 필기로 바뀌지 않게 여기서 정해 둔다
          ink.mode ??= first ?? modeOf(ink);
          if (ink.mode === 'plan') ink.per ??= PER;
          now.current = ink.mode;
          setMode(ink.mode);
        }
        const src = await openSource(kind, blob, ink, quit.signal);
        if (!live || !host.current) return src.close();
        if (src.frame) ink.frame ??= src.frame;
        root.current = { id: file ? null : (a.ink ?? null), doc: snap(kept) };
        await keepUsed(drafter);
        const note = fixSettings(pen, PEN_DEFAULTS);
        const plan: PenSettings = { ...fixSettings(drafter, PLAN_DEFAULTS), ...shared(note) };
        // 종이는 바로 쓸 수 있게, 도면과 문서는 먼저 볼 수 있게 연다. 펜(S펜)은 그때도 바로 써진다.
        const start = (o: PenSettings, m: Mode): PenSettings => ({ ...o, tool: readOnly || (kind !== 'paper' && m === 'note') ? 'hand' : READY[m].includes(o.tool) ? o.tool : READY[m][0] });
        pens.current = { note: start(note, 'note'), plan: start(plan, 'plan') };
        const settings = pens.current[now.current];
        source.current = src;
        setTune(tuned.tune); setTuneOwn(tuned.own);
        doc.current = ink;
        latest.current = settings;
        setO(settings);
        hooks.current = {
          info: setInfo,
          gauge: setGauge,
          pad: setPad,
          room: setRoom,
          line: setLine,
          circle: setRound,
          carry: setCarrying,
          noWall: () => toast('반듯한 벽 위를 눌러 주세요'),
          noSym: () => { if (!shutting.current) setDrawer(true); },
          twin: setTwin,
          say: (text) => toast(text),
          survey: setSurvey,
          cut: (half, done) => { setHalf(half); if (done) setCutOnce(true); },
          back: (id) => shelved.current.get(id)?.back,
          turned: (id, back) => { const s = shelved.current.get(id); if (s && !s.free && s.back !== back) void saveSymbols([{ ...s, back }]); },
          placed: (id) => { setArmed(null); void markUsed(id); },
          pick: (i) => {
            // 한 번에 고르면서 두 번 알릴 때가 있어, 다 고른 다음 한 번만 한다
            if (i.count && waiting.current) { const v = waiting.current; waiting.current = null; setTimeout(() => act.current?.doVerb(v)); }
            setPicked(i); setWords(undefined); setMaking(null); setWiding(null); },
          tool: (tool) => set({ tool }),
          changed: () => {
            if (taking.current) return;
            dirty.current = true;
            pair.current?.tell();
            // 갑자기 꺼져도 남도록 획마다 바로 이 기기에 적어 둔다. 잠겨진 메모는 풀린 내용을 남기지 않는다.
            if (!a.enc) void keepDraft();
          },
          trial: setTrial,
          other: (where) => {
            const plan = where === 'plan';
            toast(plan ? '제도로 그린 것은 제도에서 고칠 수 있습니다' : '필기로 쓴 것은 필기에서 고칠 수 있습니다', { label: plan ? '제도로 바꾸기' : '필기로 바꾸기', run: () => go.current(where) });
          }
        };
        board.current = new Board(host.current, src, ink, settings, readOnly, hooks.current);
        setState('ready');
        if (!file && !readOnly && !inMemory()) pair.current = linkTwin(attId, () => doc.current && bare(doc.current), (theirs, was) => whenFree(() => doing.current.adopt(theirs, was)));
        if (src.notice) toast(src.notice);
      } catch (e) {
        if (live) setState(e instanceof Error ? e.message : '열지 못했습니다');
      }
    })();
    /** 획을 빠르게 그어도 한 번에 하나씩 적고, 밀린 것은 마지막 모습만 적는다 */
    const keepDraft = async () => {
      if (drafting.current !== 'idle') return void (drafting.current = 'again');
      do {
        drafting.current = 'busy';
        await putNow(draftKey, { of: file ? saved.current.rev : (getInk() ?? null), doc: doc.current && bare(doc.current) } satisfies { of: string | null; doc: InkDoc | null });
      } while ((drafting.current as string) === 'again' && dirty.current);
      drafting.current = 'idle';
    };
    const getInk = () => getState().notes.find((n) => n.id === noteId)?.attachments.find((x) => x.id === attId)?.ink;
    const hide = () => { if (document.visibilityState === 'hidden') void save(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      live = false;
      quit.abort();
      document.removeEventListener('visibilitychange', hide);
      pair.current?.close();
      pair.current = null;
      board.current?.destroy();
      board.current = null;
      void save().then(() => source.current?.close());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const b = board.current;
      // 위에 뜬 창에서 누른 글쇠는 그 창의 것이다
      if (document.querySelector('.sheet .reads, .sheet .ask-save')) return;
      const does = act.current;
      const free = !!b && !(e.target as Element).closest?.('input, textarea, .popover');
      const done = (f?: () => unknown) => { e.preventDefault(); e.stopPropagation(); if (f) f(); };
      if (free && (e.ctrlKey || e.metaKey) && !e.altKey) {
        const way = plusMinus(e);
        if (way) return done(() => b.zoomBy(way > 0 ? 1.25 : 0.8));
        if (!e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0')) return done(() => b.fit());
      }
      if (free && does && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (does.plan && e.key === 'F3') return done(() => !e.repeat && does.osnap());
        const c = letterOf(e);
        const type = (t: string) => { typing.current = t; setTyped(t); };
        if (does.plan && c && !e.shiftKey) {
          // 원의 크기를 적는 중의 D는 지름으로 바꾼다
          if (b.circle.asking && c === 'D' && !typing.current) return done(() => !e.repeat && does.dia());
          return done(() => { if (!e.repeat && typing.current.length < 3) type(typing.current + c); });
        }
        if (does.plan && typing.current) {
          if (e.key === 'Escape') return done(() => type(''));
          if (e.key === 'Backspace') return done(() => type(typing.current.slice(0, -1)));
          if (e.key === ' ' || e.key === 'Enter') {
            const t = typing.current;
            return done(() => { type(''); if (!does.run(t)) toast(`${t}는 없는 명령입니다`); });
          }
        }
        if (waiting.current && e.key === 'Escape' && !b.strokes.length) return done(() => { waiting.current = null; setVerb(null); });
        if (does.pens && !e.shiftKey && PEN_KEYS[e.code]) return done(() => !e.repeat && does.take(PEN_KEYS[e.code]!));
        if (b.circle.asking) {
          const o = b.circle;
          const go = /^\d$/.test(e.key) ? () => o.key(e.key) : e.key === 'Backspace' ? () => o.back() : e.key === 'Delete' || e.key === 'Escape' ? () => o.drop() : e.key === 'Enter' || e.key === ' ' ? () => o.close() : null;
          if (go) return done(go);
        }
      }
      if (b?.lines.open && !(e.target as Element).closest?.('input, textarea, .popover') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const l = b.lines;
        const act = !l.asking ? (e.key === 'Escape' || e.key === 'Enter' ? () => l.close() : null)
          : /^\d$/.test(e.key) ? () => l.key(e.key) : e.key === 'Backspace' ? () => l.back() : e.key === 'Delete' || e.key === 'Escape' ? () => l.drop() : e.key === 'Enter' || e.key === 'Tab' ? () => b.lineNext() : null;
        if (act) {
          e.preventDefault();
          e.stopPropagation();
          act();
          return;
        }
      }
      const to = b?.pad.open ? b.pad : b?.rooms.open ? b.rooms : null;
      if (b && to && !(e.target as Element).closest?.('input, textarea, .popover') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const act = /^\d$/.test(e.key) ? () => to.key(e.key) : e.key === 'Backspace' ? () => to.back() : e.key === 'Delete' ? () => to.drop()
          : e.key === 'Enter' ? () => to.close() : e.key === 'Tab' && to === b.pad ? () => b.pad.next() : e.key === 'Escape' ? () => { to.clear(); to.close(); } : null;
        if (act) {
          e.preventDefault();
          e.stopPropagation();
          act();
          return;
        }
      }
      if (b && latest.current.tool === 'measure' && b.points && !(e.target as Element).closest?.('input, .popover') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // 단추에 초점이 있을 때의 Enter는 그 단추의 것이다
        const act = e.key === 'Escape' ? () => b.gaugeClear() : e.key === 'Backspace' ? () => b.gaugeBack() : e.key === 'Enter' && !(e.target as Element).closest?.('button') ? () => b.gaugeKeep() : null;
        if (act) {
          e.preventDefault();
          e.stopPropagation();
          act();
          return;
        }
      }
      if (b && (latest.current.tool === 'lasso' || b.strokes.length) && !(e.target as Element).closest?.('input, textarea, .popover') && !e.altKey) {
        const ctrl = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        const act = ctrl && k === 'v' && b.canPaste ? () => b.paste() : !b.strokes.length ? null
          : e.key === 'Escape' ? () => b.unpick() : e.key === 'Delete' || e.key === 'Backspace' ? () => b.pickDelete()
          : ctrl && k === 'c' ? () => b.pickCopy() : ctrl && k === 'x' ? () => { b.pickCopy(); b.pickDelete(); } : null;
        if (act) {
          e.preventDefault();
          e.stopPropagation();
          act();
          return;
        }
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.target as Element).closest?.('input, textarea')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        e.stopPropagation();
        if (k === 'y' || e.shiftKey) board.current?.redo();
        else board.current?.undo();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const paper = kind === 'paper';
  /** 도구줄을 스케치와 같게 두는 것 */
  const kit = paper || kind === 'pdf';
  const plan = kit && mode === 'plan';
  /** 스케치의 제도는 어두운 바탕에, PDF 위의 제도는 흰 종이에 그린다 */
  const dusk = plan && !atop;
  useDusk(dusk);
  const [lying, setLying] = useLying(plan && !readOnly);
  /** 도구를 한 줄에 다 놓을 수 없는 휴대폰 */
  const small = useMedia('(orientation: portrait) and (max-width: 640px), (orientation: landscape) and (max-height: 520px)');
  // 연 사이 다른 기기가 이 첨부를 지웠다. 닫으면서 쓰던 것은 새 스케치로 남는다.
  const lost = !a || !kind;
  useEffect(() => {
    if (!lost) return;
    if (!dirty.current) toast('다른 기기에서 지운 것이라 필기장을 닫았습니다');
    onClose(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost]);
  /** 지금 고치고 있는 문서. PDF 위에 제도할 때는 그 쪽의 판이다. */
  const here = () => (atop ? doc.current!.plans?.[info.page] ?? doc.current! : doc.current!);
  /** 적어 둔 치수의 값들. 고쳤는지 견줄 때 쓴다. */
  const valuesNow = () => JSON.stringify(Object.values(here().pages).flatMap((l) => l.flatMap((s) => (s.d ? [[s.id, s.d.v]] : []))));
  // 어긋난 치수를 고치고 숫자판을 닫으면 다시 살펴 보인다. 고치지 않고 닫았으면 그만둔 것이다.
  useEffect(() => {
    if (pad || fixing.current === null) return;
    const { was, then } = fixing.current;
    fixing.current = null;
    if (valuesNow() !== was) then();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pad]);
  // 고르기를 기다리는 동안에는 하나를 눌러도 고른다
  useEffect(() => { if (board.current) board.current.choosing = !!verb; }, [verb]);
  if (lost) return null;
  const ready = state === 'ready';
  const inks = dusk || atop ? CAD_INKS : INKS;
  /** 캐드의 색은 어두운 바탕의 색이라, 흰 PDF 위에서는 그려지는 대로 진하게 보인다 */
  const shade = (c: string) => (atop ? onPaper(c, 'light') : c);

  /** 닫기. 드롭박스의 파일에 쓴 것이 있으면 저장할지 묻는다. */
  const leave = () => {
    board.current?.shut();
    if (file?.save && ready && inked(doc.current!) !== saved.current.ink) return setAsking('ask');
    if (file) void kvDrop(draftKey);
    onClose(kind === 'paper' && !!doc.current && !a.ink && !inkCount(doc.current) && !doc.current.under);
  };
  const saveFile = async (beside: boolean) => {
    setAsking('busy');
    try {
      saved.current = { rev: await file!.save!(bare(doc.current!), info.pages, beside), ink: inked(doc.current!) };
      dirty.current = false;
      await kvDrop(draftKey);
      onClose(false);
    } catch (e) {
      setAsking('ask');
      toast(tell(e, 'Drive의 파일에 필기 저장', '인터넷에 연결되어 있어야 저장할 수 있습니다. 쓴 것은 이 기기에 남아 있습니다'));
    }
  };
  const readRaw = () => (file ? Promise.resolve(file.blob) : readAttachment(a));
  const download = () => (file ? file.download() : void openAttachment(a));

  /** PDF로 저장하거나, 종이에 그린 것을 사진으로 보낸다 */
  const exportIt = async (as: 'pdf' | 'png') => {
    board.current?.shut();
    setExporting(as);
    try {
      const { exportPdf, exportPhoto } = await import('./export');
      const name = (kind === 'paper' ? note?.title : a.name.replace(/\.[^.]+$/, '')) || '스케치';
      const blob = as === 'png' ? await exportPhoto(doc.current!)
        : await exportPdf(source.current!, kind === 'pdf' ? await readRaw() : null, doc.current!, name);
      await saveBlob(blob, `${name}${kind === 'paper' ? '' : '_필기'}.${as}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : as === 'png' ? '사진으로 만들지 못했습니다' : 'PDF로 만들지 못했습니다');
    } finally {
      setExporting(false);
    }
  };

  /** AutoCAD로 보내기 전에 치수를 살핀다. 보낼 때까지 이 모습을 쓴다. */
  const openCad = () => {
    board.current?.shut();
    fixing.current = null;
    setCad({ ...here(), pages: { ...here().pages } });
  };
  const fixDim = (id: string, then: () => void) => {
    setCad(null);
    setClash(null);
    fixing.current = { was: valuesNow(), then };
    if (!board.current?.editDim(id)) fixing.current = null;
  };
  /** 손으로 대강 그은 것을 적은 치수에 맞추고, 알아낸 치수를 노랗게 적는다 */
  const alignIt = () => {
    fixing.current = null;
    const r = board.current?.align();
    if (!r) return toast('벽에 치수를 적거나 크기가 정해진 블록을 놓으면 거기에 맞출 수 있습니다');
    if ('clash' in r) return setClash(r.clash);
    const left = r.left ? ` 치수 ${r.left}곳은 맞추지 못했습니다.` : '';
    if (!r.draft.size) return toast(left.trim() || '이미 치수에 맞습니다');
    const mark = board.current?.last;
    toast(`치수에 맞췄습니다.${r.added ? ` 알아낸 치수 ${r.added}곳은 노란색입니다.` : ''}${left}`, { label: '되돌리기', run: () => { if (board.current?.last === mark) board.current?.undo(); else toast('그 뒤에 그린 것이 있습니다. 도구줄의 되돌리기로 하나씩 되돌려 주세요'); } });
  };
  const readWords = async () => {
    setWords({ text: null });
    try {
      const { readNow } = await import('./read');
      const from = await readNow(board.current!.strokes);
      setWords((w) => w && { text: from.map((l) => l.t).join('\n'), from });
    } catch (e) {
      setWords(undefined);
      toast(e instanceof Error ? e.message : '글씨를 읽지 못했습니다');
    }
  };

  const learnWords = () => {
    const w = words;
    if (w?.from && w.text && !note?.locked) void import('./learn').then((m) => m.learnFrom(w.from!, w.text!)).catch(quietly('필기 인식 배우기'));
  };
  /** 쓰던 필기를 먼저 저장해야 읽은 글이 어느 필기의 것인지 맞는다 */
  const showReads = async () => {
    await save();
    setReads(structuredClone(bare(doc.current!)));
  };

  const fitSyms = (all: boolean) => {
    const r = board.current?.symFit(all);
    if (!r) return toast('벽의 치수를 하나 적으면 거기에 맞출 수 있습니다');
    if (!r.n && (all || !r.rest)) return toast('이미 치수에 맞는 크기입니다');
    toast(r.n ? (r.n > 1 ? `블록 ${r.n}개를 치수에 맞췄습니다` : '치수에 맞는 크기로 바꿨습니다') : '고른 것은 이미 치수에 맞는 크기입니다', r.rest ? { label: `다른 블록 ${r.rest}개도 맞추기`, run: () => fitSyms(true) } : undefined);
  };
  const keepSym = async (name: string, wide: number | null) => {
    const { art, u, guess } = making!;
    const n = name || `직접 그린 것 ${[...symbols.values()].filter((s) => s.k === 'own').length + 1}`;
    const item: SymItem = { id: `own:${uid()}`, n, k: 'own', ...art, ...(wide || (plan && guess) ? { mm: Math.max(1, Math.round(((wide || guess!) * SIZE) / art.w)) } : { u }), at: 0 };
    try {
      await saveSymbols([item]);
    } catch {
      return toast('블록을 담지 못했습니다. 기기의 저장 공간을 확인해 주세요');
    }
    board.current?.unpick();
    set({ tool: 'sym', sym: item.id });
    setArmed(item.id);
    toast('서랍에 담았습니다. 종이를 누르면 놓입니다');
  };

  const T = (t: Tool, I: typeof Pen, label: string) => (
    <button type="button" className={`icon${o.tool === t ? ' on' : ''}`} onClick={() => set({ tool: t })} aria-label={label} aria-pressed={o.tool === t} title={label}><I size={20} /></button>
  );
  const dot = (n: number, on: boolean, label: string, pick: () => void) => (
    <button type="button" key={n} className={`icon${on ? ' on' : ''}`} onClick={pick} aria-label={label} title={label}><i className="dot" style={{ width: Math.min(22, n + 3), height: Math.min(22, n + 3) }} /></button>
  );
  const mark = o.tool === 'mark';
  const measuring = o.tool === 'measure';
  const unit = source.current?.unit;
  const scaled = (n: number, all: boolean) => {
    board.current?.setScale(n * PT, all ? Array.from({ length: info.pages }, (_, i) => i) : [gauge.page]);
    board.current?.gaugeClear();
    settled();
  };
  const setUnit = (u: Unit) => board.current?.setScale(unit!.mm[u], [0]);
  const unitNow = unit && gauge.scale !== null ? (Object.keys(unit.mm) as Unit[]).find((u) => Math.abs(unit.mm[u] / gauge.scale! - 1) < 1e-6) : undefined;

  const symNow = armed === null ? undefined : symbols.get(armed);
  /** 축척을 맞추려고 도면에 대 볼 블록을 고른다 */
  const pickProbe = (id: string) => {
    if (!symbols.get(id)?.mm) return toast('크기를 모르는 블록입니다. 크기가 적힌 블록을 골라 주세요');
    setProbe(id);
    setDrawer(false);
  };
  /** 서랍에서 고른 블록을 놓을 차례로 삼는다 */
  const arm = (id: string) => { set({ sym: id }); setArmed(id); board.current?.unpick(); setDrawer(false); };
  const penOptions = (
    <>
      {!mark && o.tool !== 'line' && <PenTray o={o} set={set} tune={() => setTuning(true)} dark={dusk} />}
      {(mark ? MARKS : inks).map((c) => (
        <button type="button" key={c} className={`ink${(mark ? o.markInk : o.ink) === c ? ' on' : ''}`} style={{ background: mark ? c : shade(c) }} onClick={() => set(mark ? { markInk: c } : { ink: c })} aria-label={`색 ${c}`} />
      ))}
      <span className="sep" />
      {mark
        ? MARK_SIZES.map((n) => dot(n * 0.7, o.markSize === n, `굵기 ${n}`, () => set({ markSize: n })))
        : SIZES.map((n) => dot(n, o.size === n, `굵기 ${n}`, () => set({ size: n })))}
    </>
  );
  const eraseOptions = (
    <>
      {RUBS.map((n) => dot(n * 0.7, o.eraser === n, `지우개 크기 ${n}`, () => set({ eraser: n })))}
      <button type="button" className={`btn ghost${o.whole ? '' : ' on'}`} onClick={() => set({ whole: !o.whole })}>{o.whole ? '획 전체' : '닿은 만큼'}</button>
    </>
  );
  const pickOptions = (
    <>
      {picked.linked !== null && (
        <>
          <button type="button" className={`btn ghost${picked.linked ? ' on' : ''}`} aria-pressed={picked.linked} onClick={() => board.current?.pickLinked(true)}>이어진 것까지</button>
          <button type="button" className={`btn ghost${picked.linked ? '' : ' on'}`} aria-pressed={!picked.linked} onClick={() => board.current?.pickLinked(false)}>이것만</button>
          <span className="sep" />
        </>
      )}
      {picked.open ? (
        <>
          {picked.open !== 'window' && <DoorKinds now={picked.open} pick={(k) => board.current?.pickKind(k)} />}
          {picked.open === 'swing' && <button type="button" className="btn ghost" onClick={() => board.current?.pickFlip('mirror')}><FlipVertical2 size={18} /> 경첩 반대로</button>}
          {picked.open !== 'window' && <button type="button" className="btn ghost" onClick={() => board.current?.pickFlip('turn')}><FlipHorizontal2 size={18} /> 안팎 바꾸기</button>}
          {picked.wide !== null ? <Wides k={picked.open} now={picked.wide} pick={(mm) => board.current?.pickWide(mm)} write={() => board.current?.pickWidth()} />
            : <button type="button" className="btn ghost" onClick={() => board.current?.pickWidth()}><Pencil size={17} /> 너비 적기</button>}
        </>
      ) : picked.syms ? (
        <>
          <button type="button" className="btn ghost" onClick={() => board.current?.symTurn('turn')}><RotateCw size={18} /> 45° 돌리기</button>
          <button type="button" className="btn ghost" onClick={() => board.current?.symTurn('flip')}><FlipHorizontal2 size={18} /> 뒤집기</button>
          {picked.fit && <button type="button" className="btn ghost" onClick={() => fitSyms(false)}><Scaling size={17} /> 크기 맞추기</button>}
        </>
      ) : picked.dim ? <button type="button" className="btn ghost" onClick={() => board.current?.pickValue()}><Pencil size={17} /> 값 고치기</button>
        : inks.map((c) => <button type="button" key={c} className="ink" style={{ background: c }} onClick={() => board.current?.pickColor(c)} aria-label={`고른 필기를 색 ${c}로`} />)}
      <span className="sep" />
      {!picked.dim && !picked.open && <button type="button" className="icon" onClick={() => { if (!plan || !board.current?.twinAsk()) board.current?.pickTwin(); }} aria-label="고른 필기 복사" title="복사"><Copy size={19} /></button>}
      <button type="button" className="icon" onClick={() => board.current?.pickDelete()} aria-label="고른 필기 지우기" title="지우기"><Trash2 size={19} /></button>
      {kit && picked.art && !picked.open && picked.syms !== 1 && <button type="button" className="btn ghost" onClick={() => { const m = board.current?.pickArt() ?? null; if (m) setMaking(m); else toast('블록으로 담을 그림이 없습니다'); }}><PackagePlus size={18} /> 블록으로 담기</button>}
      {isNative && picked.words && <button type="button" className="icon" onClick={() => void readWords()} aria-label="글자로 바꾸기" title="글자로 바꾸기"><CaseSensitive size={22} /></button>}
    </>
  );
  const lassoOptions = (
    <>
      <span className="dim lasso-hint">{verb && !picked.count ? `${VERBS[verb]} 것을 누르거나 둘러싸세요` : '필기를 둘러싸서 고르세요'}</span>
      {board.current?.canPaste && <button type="button" className="icon" onClick={() => board.current?.paste()} aria-label="필기 붙여넣기" title="붙여넣기"><ClipboardPaste size={19} /></button>}
    </>
  );
  /**
   * 종이에서 고른 도구로 무엇을 하면 되는지. 한 번 써 본 종이에서는 그림을 가리지 않게 숨긴다.
   * 손가락으로 벽을 누르면 치수를 적으므로 펜을 쓰라고 알린다.
   */
  const by = o.finger || !matchMedia('(pointer: coarse)').matches ? '' : '펜으로 ';
  const used = (f: (s: Stroke) => unknown) => Object.values(here().pages).some((l) => l.some(f));
  /** 새로 놓을 문이나 창의 너비 */
  const widths = (k: OpenKind) => plan && <Wides k={k} now={o.wide[k]} pick={(mm) => set({ wide: { ...o.wide, [k]: mm } })} write={() => setWiding(k)} />;
  /** 더 보기에서 고른 도구는 도구줄에 보이지 않으므로 여기서 끝낸다 */
  const quit = <button type="button" className="btn ghost" data-close onClick={() => set({ tool: READY[mode][0] })}>끝내기</button>;
  const hint = o.tool === 'line' ? (
    line ? line.waiting && (
      <>
        <span className="dim lasso-hint">{by}다음 선의 방향을 그으세요</span>
        <button type="button" className="btn ghost" data-close onClick={() => board.current?.lines.close()}>끝내기</button>
      </>
    ) : !used((s) => s.d) && `${by}벽의 방향을 그은 다음 길이를 적으세요`
  ) : o.tool === 'circle' ? !used((s) => s.g?.k === 'ellipse') && `${by}원의 가운데에서 바깥으로 끄세요` : plan && o.tool === 'hand' ? <><span className="dim lasso-hint">끌어서 화면을 옮기세요</span>{quit}</>
    : o.tool === 'lasso' ? lassoOptions : o.tool === 'door' ? (
    <>
      <DoorKinds now={o.door} pick={(door) => set({ door })} />
      {widths(o.door)}
      {!used((s) => s.o && s.o.k !== 'window') && <span className="dim lasso-hint">{by}벽을 누르세요</span>}
    </>
  ) : o.tool === 'window' ? (
    <>
      {widths('window')}
      <span className="dim lasso-hint">{by}벽을 누르거나, 벽을 따라 그으세요</span>
      {quit}
    </>
  )
    : o.tool === 'room' ? <><span className="dim lasso-hint">{by}이름을 적을 방 안을 누르세요</span>{quit}</>
      : o.tool === 'sym' ? (
        <>
          {symNow ? <span className="sym-next"><Thumb y={symNow} /><span className="lasso-hint">{by}놓을 자리를 누르세요</span></span>
            : recent.flatMap((id) => symbols.get(id) ?? []).slice(0, 5).map((s) => (
              <button type="button" key={s.id} className="btn ghost sym-now" aria-label={s.n} title={s.n} onClick={() => arm(s.id)}><Thumb y={s} /></button>
            ))}
          <button type="button" className="btn ghost" onClick={() => setDrawer(true)}>{symNow ? '다른 블록' : '블록 고르기'}</button>
        </>
      )
      : o.tool === 'trim' ? !cutOnce && `${by}없앨 벽 토막을 누르세요` : o.tool === 'extend' ? !cutOnce && `${by}늘일 끝을 누르세요`
      : o.tool === 'fillet' ? (half || !cutOnce) && `${by}${half ? '이을 다른 벽을' : '이을 첫 벽을'} 누르세요${o.round ? ` · 반지름 ${o.round.toLocaleString('ko-KR')}` : ''}`
      : o.tool === 'dim' && !used((s) => s.d) && '벽을 누르거나, 두 곳 사이를 그으세요';
  /** PDF를 재는 동안의 설정 */
  const measureOptions = (
    <>
      <button type="button" className={`btn ghost${o.area ? '' : ' on'}`} aria-pressed={!o.area} onClick={() => set({ area: false })}>길이</button>
      <button type="button" className={`btn ghost${o.area ? ' on' : ''}`} aria-pressed={o.area} onClick={() => set({ area: true })}>면적</button>
      {gauge.scale !== null && <button type="button" className={`btn ghost${refit ? ' on' : ''}`} title="축척 다시 맞추기" onClick={() => { board.current?.gaugeClear(); setRefit(!refit); }}>{scaleName('pdf', gauge.scale)}</button>}
    </>
  );
  /** 도구의 설정이 펼쳐져 있는지 */
  const over = !!tray && (tray === o.tool || tray === 'osnap' || tray === 'otrack');
  /** 종이 위에 숫자판이나 창이 떠 있는지 */
  const busy = !!(pad || room || making || widing || drawer || round || twin === 'ask' || (line && !line.waiting));
  /** 도구를 고른다. 켜져 있는 것을 한 번 더 누르거나 길게(held) 누르면 설정이 펼쳐진다. 펜은 바로 종류를 고를 수 있게 처음부터 펼친다. */
  const take = (t: Tool, held = false) => {
    if (o.tool !== t) set({ tool: t });
    waiting.current = null;
    setVerb(null);
    setWiding(null);
    setArmed(null);
    board.current?.twinStop();
    setTray(TRAYS.includes(t) && (held || (tray !== t && (t === 'pen' || o.tool === t))) ? t : null);
    setDrawer(t === 'sym' && (held || !drawer));
  };
  const R = (t: Tool, I: typeof Pen, label: string, tint?: string) => <KitKey key={t} label={label} icon={I} on={o.tool === t} tint={tint} open={over && o.tool === t} tap={() => take(t)} hold={() => take(t, true)} />;
  /** 도구줄의 위쪽(세워 들면 첫 줄)에 놓는 단추 */
  const K = (label: string, name: string, I: typeof Pen, run: () => void, off = false) => (
    <button type="button" disabled={off} onClick={run} aria-label={label} title={label}><I size={21} /><span>{name}</span></button>
  );
  /** 고른 것에 바로 하고, 고른 것이 없으면 고르기를 기다린다 */
  const doVerb = (v: Verb) => {
    const b = board.current;
    if (!b) return;
    setVerb(null);
    if (!b.strokes.length) {
      take('lasso');
      waiting.current = v;
      return setVerb(v);
    }
    if (v === 'erase') b.pickDelete();
    else if (v === 'move') b.carryNext(true);
    else if (v === 'copy') { if (!b.twinAsk()) b.pickTwin(); }
    else if (!b.pickSpin(v)) toast('문과 창은 벽과 함께 골라야 돌릴 수 있습니다');
  };
  act.current = {
    plan: plan && !readOnly && ready, pens: !plan && !readOnly && ready, take, doVerb,
    run: (t) => {
      const c = commandFor(t);
      if (!c) return false;
      if ('tool' in c) take(c.tool);
      else if ('verb' in c) doVerb(c.verb);
      else board.current?.fill();
      return true;
    },
    osnap: () => { set({ snaps: { ...o.snaps, on: !o.snaps.on } }); toast(o.snaps.on ? 'OSNAP을 껐습니다' : 'OSNAP을 켰습니다'); },
    dia: () => set({ dia: !o.dia })
  };
  const undo = () => board.current?.undo();
  const redo = () => board.current?.redo();
  const fill = () => board.current?.fill();
  /** PDF는 읽는 일이 먼저라 옮기는 손과 재기를 함께 둔다. 제도에는 제도의 재기가 따로 있다. */
  const viewers = () => <>{R('hand', Hand, '이동')}{!plan && R('measure', Ruler, '재기')}</>;
  /** 필기의 도구. 제도에서도 그대로 쓴다. */
  const writers = () => <>{R('pen', Pen, '펜', shade(o.ink))}{R('mark', Highlighter, '형광펜', o.markInk)}{R('erase', Eraser, '지우개')}{R('lasso', Lasso, '올가미')}</>;
  /** AutoCAD처럼 추적은 달라붙을 점이 있어야 하므로, 켜면 OSNAP도 함께 켠다 */
  const tracking = (on: boolean, all = o.track.all) => set({ track: { on, all }, ...(on && !o.snaps.on && { snaps: { ...o.snaps, on: true } }) });
  const drafts = () => <>{R('line', DraftingCompass, '제도펜', shade(o.ink))}{R('circle', Circle, '원', shade(o.ink))}{R('door', DoorOpen, '문')}{R('sym', Armchair, '블록')}{R('dim', RulerDimensionLine, '치수')}{K('치수에 맞추기', '맞추기', Proportions, alignIt)}
    <i className="kit-gap" />
    {R('trim', TrimIcon, 'Trim')}{R('extend', ExtendIcon, 'Extend')}{R('fillet', FilletIcon, 'Fillet')}
    <KitKey label="OSNAP" icon={OsnapIcon} lit={o.snaps.on} open={tray === 'osnap'} tap={() => set({ snaps: { ...o.snaps, on: !o.snaps.on } })} hold={() => setTray('osnap')} />
    <KitKey label="객체 추적" name="OTRACK" icon={OtrackIcon} lit={o.snaps.on && o.track.on} open={tray === 'otrack'} tap={() => tracking(!(o.snaps.on && o.track.on))} hold={() => setTray('otrack')} /></>;
  /** 밑에 깔린 도면 */
  const beneath = paper ? doc.current?.under : undefined;
  /** 지금 보는 쪽의 축척. 1pt가 몇 mm인지 */
  const pageScale = kind === 'pdf' ? doc.current?.scale?.[info.page] : undefined;
  /** 축척을 (다시) 정한다. 제도하던 중이면 정한 뒤에 제도로 돌아온다. */
  const askScale = () => {
    const { page } = info;
    const back = atop;
    if (back) lay(null, page);
    setRefit(false);
    setProbe(null);
    setTray(null);
    if (o.tool === 'measure') set({ tool: 'hand' });
    setScaling({ page, plan: back, way: 'card' });
  };
  const flip = (to: number) => { board.current?.shut(); if (doc.current!.scale?.[to]) lay(to, to); else drawOn(to); };
  /** 밑 도면을 바꾼다. 도면이 바뀌면 이미 적은 종이의 모습도 함께 바뀐다. */
  const relay = (u: Under | null, look = false) => { board.current?.setUnder(u, look); bump((n) => n + 1); };
  const layUnder = (u: Omit<Under, 'at'>) => {
    setUnder(false);
    const old = doc.current?.under;
    const box = inkCount(doc.current!) ? inkBounds({ ...doc.current!, under: undefined }) : null;
    // 같은 도면을 다시 깔면 그 자리에, 이미 그린 것이 있으면 겹치지 않게 그 오른쪽에 놓는다
    relay({ ...u, at: old ? old.at : box ? [Math.ceil(box[2] / 100) * 100 + 200, 0] : [0, 0] }, true);
    toast(`‘${u.name}’${josa(u.name, '을')} 깔았습니다. 그 위에 벽을 긋거나 블록을 놓으세요`);
  };
  /** 잰 두 점으로 밑 도면의 축척을 고치거나 자리를 옮긴다 */
  const tuneUnder = (how: { mm: number } | 'move') => {
    const [a, b] = board.current!.survey.ends;
    const u = doc.current?.under;
    if (!u || !a || !b) return;
    const was = u;
    if (how === 'move') relay({ ...u, at: [u.at[0] + b[0] - a[0], u.at[1] + b[1] - a[1]] });
    else {
      const f = how.mm / MM / Math.hypot(b[0] - a[0], b[1] - a[1]);
      relay({ ...u, k: u.k * f, at: [a[0] + (u.at[0] - a[0]) * f, a[1] + (u.at[1] - a[1]) * f] });
    }
    board.current!.survey.clear();
    toast(how === 'move' ? '밑 도면을 옮겼습니다' : '밑 도면을 잰 길이에 맞췄습니다', { label: '되돌리기', run: () => relay(was) });
  };
  const more = (close: () => void) => (
    <div className="menu">
      {kind === 'pdf' && <p className="menu-name">{a.name}</p>}
      {plan && !readOnly && (
        <>
          <button type="button" className="menu-item" onClick={() => { close(); take('window'); }}><Grid2x2 size={17} /> 창 놓기</button>
          <button type="button" className="menu-item" onClick={() => { close(); take('room'); }}><Tag size={17} /> 방 이름 적기</button>
          <button type="button" className="menu-item" onClick={() => { close(); take('dist'); }}><Ruler size={17} /> 거리 재기</button>
          <button type="button" className="menu-item" onClick={() => { close(); take('space'); }}><SquareDashed size={17} /> 면적 재기</button>
          {paper && <button type="button" className="menu-item" onClick={() => { close(); setUnder(true); }}><FileText size={17} /> {beneath ? '밑 도면 바꾸기' : 'PDF 도면 깔기'}</button>}
          {beneath && (
            <>
              <label className="menu-item"><input type="checkbox" checked={!beneath.off} onChange={(e) => { const { off: _off, ...rest } = beneath; relay(e.target.checked ? rest : { ...rest, off: true }); }} /> 밑 도면 보이기</label>
              <button type="button" className="menu-item" onClick={() => { close(); relay(null); toast('밑 도면을 뺐습니다', { label: '되돌리기', run: () => relay(beneath) }); }}><FileX size={17} /> 밑 도면 빼기</button>
            </>
          )}
          {paper && <div className="menu-item menu-pick" role="group" aria-label="출력 축척">A4 축척 {PERS.map((n) => <button type="button" key={n} className={`btn ghost${doc.current?.per === n ? ' on' : ''}`} aria-pressed={doc.current?.per === n} onClick={() => { board.current?.setPer(n); bump((x) => x + 1); }}>1/{n}</button>)}</div>}
          {canLie && <button type="button" className="menu-item" onClick={() => { close(); setLying(!lying); }}><RotateCw size={17} /> {lying ? '가로 고정 해제' : '가로로 고정'}</button>}
          <hr />
        </>
      )}
      {kind === 'pdf' && !readOnly && <button type="button" className="menu-item" onClick={() => { close(); askScale(); }}><Proportions size={17} /> 축척 맞추기{pageScale ? ` (${perText(pageScale)})` : ''}</button>}
      <button type="button" className="menu-item" disabled={!!exporting} onClick={() => { close(); void exportIt('pdf'); }}><FileDown size={17} /> {paper ? 'PDF로 저장' : '필기를 얹어 PDF로 저장'}</button>
      {paper && (inkCount(doc.current!) > 0 || (plan && beneath)) && <button type="button" className="menu-item" disabled={!!exporting} onClick={() => { close(); void exportIt('png'); }}><ImageDown size={17} /> 사진으로 {isNative ? '보내기' : '저장'}</button>}
      {plan && (inkCount(here()) > 0 || beneath) && <button type="button" className="menu-item" disabled={!!exporting} onClick={() => { close(); openCad(); }}><DraftingCompass size={17} /> AutoCAD(DXF)로 보내기</button>}
      {!paper && <button type="button" className="menu-item" onClick={() => { close(); download(); }}><Download size={17} /> 원본 파일 저장</button>}
      {!file && !note?.locked && !note?.trashed && inkCount(doc.current!) > 0 && <button type="button" className="menu-item" onClick={() => { close(); void showReads(); }}><SpellCheck size={17} /> 읽은 글 보기·고치기</button>}
      {!readOnly && (
        <>
          <button type="button" className="menu-item" onClick={() => { close(); board.current?.clearPage(atop ? 0 : info.page); }}><Trash2 size={17} /> {atop ? '이 쪽에 그린 것 모두 지우기' : plan ? '그린 것 모두 지우기' : paper ? '필기 모두 지우기' : '이 쪽의 필기 모두 지우기'}</button>
          <hr />
          <label className="menu-item"><input type="checkbox" checked={o.snap} onChange={(e) => set({ snap: e.target.checked })} /> 펜을 떼지 않고 기다리면 반듯하게</label>
          {kit && o.snap && (
            <div className="menu-item menu-pick">멈추는 시간 {HOLDS.map(([ms, name]) => <button type="button" key={ms} className={`btn ghost${o.hold === ms ? ' on' : ''}`} aria-pressed={o.hold === ms} onClick={() => set({ hold: ms })}>{name}</button>)}</div>
          )}
          <label className="menu-item"><input type="checkbox" checked={o.finger} onChange={(e) => set({ finger: e.target.checked })} /> 손가락으로도 쓰기</label>
          {kit && (
            <>
              {plan && board.current?.anySym && <button type="button" className="menu-item" onClick={() => { close(); fitSyms(true); }}><Scaling size={17} /> 블록을 실제 크기로 맞추기</button>}
              <button type="button" className="menu-item kit-side" onClick={() => { close(); set({ right: !o.right }); }}>{o.right ? <PanelLeft size={17} /> : <PanelRight size={17} />} 도구줄을 {o.right ? '왼쪽' : '오른쪽'}으로</button>
              {paper && <hr />}
              {paper && PATTERNS.filter(([id]) => !plan || id !== 'lines').map(([id, label]) => {
                const on = doc.current?.bg === id || (plan && id === 'grid' && doc.current?.bg === 'lines');
                return <button type="button" key={id} className={`menu-item${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { board.current?.setPattern(id); bump((n) => n + 1); }}>{plan ? '바탕' : '종이'}: {label}</button>;
              })}
            </>
          )}
        </>
      )}
    </div>
  );
  return (
    <div className={`sheet${dusk ? ' dusk' : ''}`} role="dialog" aria-label={`${a.name} 보기`}>
      {!kit && (
        <div className="sheet-bar">
          <button type="button" className="icon" onClick={leave} aria-label="필기 닫기" title="닫기"><ArrowLeft size={20} /></button>
          <b className="sheet-name"><span>{a.name}</span></b>
          {ready && (
            <div className="sheet-tools" onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}>
              {T('hand', Hand, '이동')}
              {!readOnly && T('pen', Pen, '펜')}
              {!readOnly && T('mark', Highlighter, '형광펜')}
              {!readOnly && T('erase', Eraser, '지우개')}
              {!readOnly && T('lasso', Lasso, '올가미')}
              {T('measure', Ruler, '재기')}
              {o.tool !== 'hand' && <span className="sep" />}
              {measuring ? (
                <>
                  <button type="button" className={`btn ghost${o.area ? '' : ' on'}`} aria-pressed={!o.area} onClick={() => set({ area: false })}>길이</button>
                  <button type="button" className={`btn ghost${o.area ? ' on' : ''}`} aria-pressed={o.area} onClick={() => set({ area: true })}>면적</button>
                  <span className="sep" />
                  {unit ? (
                    <PopButton label="도면 단위" className="btn ghost" icon={<span>단위 {unitNow ? UNIT_NAMES[unitNow] : ''}</span>}>
                      {(close) => (
                        <div className="menu">
                          {(Object.keys(unit.mm) as Unit[]).map((u) => (
                            <button type="button" key={u} className={`menu-item${u === unitNow ? ' on' : ''}`} onClick={() => { close(); setUnit(u); }}>도면의 1이 {u === 'mm' || u === 'cm' || u === 'm' ? `1 ${u}` : `1${UNIT_NAMES[u]}`}</button>
                          ))}
                        </div>
                      )}
                    </PopButton>
                  ) : gauge.scale !== null && (
                    <button type="button" className={`btn ghost${refit ? ' on' : ''}`} title="축척 다시 맞추기" onClick={() => { board.current?.gaugeClear(); setRefit(!refit); }}>{scaleName(kind, gauge.scale)}</button>
                  )}
                </>
              ) : o.tool === 'lasso' ? (picked.count ? pickOptions : lassoOptions) : o.tool === 'erase' ? eraseOptions : o.tool !== 'hand' && penOptions}
            </div>
          )}
          {ready && (
            <div className="sheet-side">
              {!readOnly && <button type="button" className="icon" disabled={!info.undo} onClick={undo} aria-label="필기 되돌리기" title="되돌리기"><Undo2 size={20} /></button>}
              {!readOnly && <button type="button" className="icon" disabled={!info.redo} onClick={redo} aria-label="필기 다시 실행" title="다시 실행"><Redo2 size={20} /></button>}
              <button type="button" className="icon" onClick={fill} aria-label="화면에 맞추기" title="화면에 맞추기"><Maximize size={18} /></button>
              <PopButton label="더 보기" icon={<MoreHorizontal size={20} />}>{more}</PopButton>
            </div>
          )}
        </div>
      )}
      <div className={`sheet-body${kit ? ' sketch' : ''}${o.right ? ' right' : ''}`}>
        {kit && (
          <div className={`kit ${mode}${small ? ' small' : ''}`}>
            <div className="kit-line" role="toolbar" aria-label={paper ? '스케치 메뉴' : '필기장 메뉴'}>
              {K('필기 닫기', '닫기', ArrowLeft, leave)}
              {ready && !readOnly && (
                <div className="kit-mode" role="group" aria-label="필기와 제도 바꾸기">
                  {MODES.map(([m, name, I]) => <button type="button" key={m} className={mode === m ? 'on' : ''} aria-label={name} aria-pressed={mode === m} title={`${name}로 바꾸기`} onClick={() => turn(m)}><I size={20} /><span>{name}</span></button>)}
                </div>
              )}
              {ready && (
                <>
                  {kind === 'pdf' && (readOnly || !small) && viewers()}
                  {!readOnly && !small && writers()}
                  {!readOnly && K('필기 되돌리기', '되돌리기', Undo2, undo, !info.undo)}
                  {!readOnly && K('필기 다시 실행', small ? '다시' : '다시 실행', Redo2, redo, !info.redo)}
                  {K('화면에 맞추기', small ? '전체' : '전체 보기', Maximize, fill)}
                  <PopButton label="더 보기" className="" icon={<><MoreHorizontal size={21} /><span>더 보기</span></>}>{more}</PopButton>
                </>
              )}
            </div>
            {ready && !readOnly && (plan || small) && (
              <div className="kit-line draw" key={mode} role="toolbar" aria-label={plan ? '제도 도구' : '스케치 도구'}>
                {plan && drafts()}
                {kind === 'pdf' && small && viewers()}
                {small && writers()}
              </div>
            )}
          </div>
        )}
        <div className="sheet-desk">
          <div className={`board${dusk ? ' plan' : ''}`} ref={host} onPointerDown={() => { shutting.current = drawer; setTray(null); setDrawer(false); setWiding(null); }}>
            {!ready && <p className="board-note">{state === 'loading' ? '여는 중…' : state}</p>}
            {!ready && state !== 'loading' && !paper && <button type="button" className="btn board-save" onClick={download}>원본 파일 저장</button>}
            {exporting && <p className="board-note busy">{exporting === 'png' ? '사진으로' : 'PDF로'} 만드는 중…</p>}
            {ready && info.pages > 1 && !plan && <span className="board-page">{info.page + 1} / {info.pages}</span>}
          </div>
          {ready && atop && info.pages > 1 && (
            <div className="board-page turn" role="group" aria-label="쪽 바꾸기">
              <button type="button" disabled={!info.page} onClick={() => flip(info.page - 1)} aria-label="앞 쪽" title="앞 쪽"><ChevronLeft size={18} /></button>
              <span>{info.page + 1} / {info.pages}</span>
              <button type="button" disabled={info.page + 1 >= info.pages} onClick={() => flip(info.page + 1)} aria-label="다음 쪽" title="다음 쪽"><ChevronRight size={18} /></button>
            </div>
          )}
          {ready && kit && measuring && !scaling && <div className="held" role="group" aria-label="재기 설정">{measureOptions}</div>}
          {ready && kit && !readOnly && (
            <>
              {over && (
                <div className={`tray${tray === 'line' || tray === 'pen' || tray === 'mark' || tray === 'erase' ? '' : ' dims'}`} role="group" aria-label="도구 설정">
                  {tray === 'osnap' ? <SnapTray now={o.snaps} set={(snaps) => set({ snaps })} under={!!beneath || !!here().under} /> : tray === 'otrack' ? <TrackTray now={o.track} set={(t) => tracking(true, t.all)} />
                    : o.tool === 'trim' || o.tool === 'extend' ? <CutTray now={o.cut} set={(cut) => set({ cut })} extend={o.tool === 'extend'} />
                    : o.tool === 'fillet' ? <FilletTray now={o.round} only={o.roundOnly} set={set} />
                    : o.tool === 'dim' ? <DimTray dark={dusk} now={board.current!.dimStyle} set={({ k, h }) => { set({ dim: k, dimSize: h }); board.current?.pad.restyle(k, h); bump((n) => n + 1); }} clear={board.current!.guessed ? () => { board.current?.dropGuessed(); bump((n) => n + 1); } : undefined} />
                    : o.tool === 'erase' ? eraseOptions : penOptions}
                </div>
              )}
              {twin === 'ask' && <ApartCard now={o.apart} board={board.current!} save={(mm) => { set({ apart: mm }); board.current?.twinAim(mm); }} close={() => board.current?.twinStop()} />}
              {twin === 'aim' && (
                <div className="held" role="group" aria-label="복사할 쪽 고르기">
                  <span className="lasso-hint">복사할 쪽을 누르세요</span>
                  <button type="button" className="btn ghost" onClick={() => board.current?.twinAsk()}>{(o.apart ?? 0).toLocaleString('ko-KR')} mm</button>
                  <button type="button" className="btn ghost" data-close onClick={() => board.current?.twinStop()}>취소</button>
                </div>
              )}
              {!busy && !twin && !scaling && !measuring && (picked.count > 0 || hint) && !over && (
                <div className="held" role="group" aria-label={picked.count ? '고른 것' : '도구 쓰는 법'}>{carrying ? <><span className="lasso-hint">옮길 만큼 끄세요</span><button type="button" className="btn ghost" data-close onClick={() => board.current?.carryNext(false)}>취소</button></> : picked.count ? pickOptions : typeof hint === 'string' ? <span className="dim lasso-hint">{hint}</span> : hint}</div>
              )}
              {survey && <SurveyCard info={survey} board={board.current!} off={info.off > 0} under={beneath && !beneath.off && !readOnly ? tuneUnder : null} close={() => set({ tool: READY.plan[0] })} />}
              {pad && <Keypad info={pad} board={board.current!} />}
              {!pad && room && <RoomCard info={room} board={board.current!} write={() => set({ tool: 'pen' })} />}
              {line && !line.waiting && <LineCard info={line} board={board.current!} />}
              {round && <CircleCard info={round} board={board.current!} setDia={(dia) => set({ dia })} />}
              {typed && <div className="typed" role="status" aria-label="명령"><b>{typed}</b> <span className="dim">Space나 Enter</span></div>}
              {widing && !pad && !room && !line && <WideCard label={widing === 'window' ? '창 너비' : '문 너비'} now={o.wide[widing]} board={board.current!} save={(mm) => { set({ wide: { ...o.wide, [widing]: mm } }); setWiding(null); }} close={() => setWiding(null)} />}
              {plan && info.off > 0 && !survey && !busy && !line && !over && !picked.count && <button type="button" className="btn align-now" onClick={alignIt}><Proportions size={18} /> 치수에 맞추기 <span className="dim">{info.off}곳</span></button>}
              {making && !pad && !room && <MakeCard {...making} sure={plan} board={board.current!} save={(name, wide) => void keepSym(name, wide)} close={() => setMaking(null)} />}
              {drawer && savedSyms && <SymDrawer saved={savedSyms} now={o.sym} recent={recent} noteId={noteId} forget={(id) => void unmarkUsed(id)} close={() => setDrawer(false)} pick={scaling ? pickProbe : arm} mirror={o.mirror} setMirror={(mirror) => set({ mirror })} />}
            </>
          )}
        </div>
      </div>
      {under && ready && <UnderPick noteId={noteId} done={layUnder} close={() => setUnder(false)} />}
      {cad && <CadSend ink={cad} name={note?.title || '스케치'} locked={!!note?.locked} fix={readOnly ? undefined : (id) => fixDim(id, openCad)} close={() => setCad(null)} />}
      {clash && <ClashNote list={clash} fix={(id) => fixDim(id, alignIt)} close={() => setClash(null)} />}
      {asking && <AskSave name={a.name} busy={asking === 'busy'} only={file?.onlyBeside} save={(beside) => void saveFile(beside)} close={() => setAsking(false)}
        drop={() => { void kvDrop(draftKey); onClose(false); }} />}
      {tuning && <PenTune nib={o.nib ?? 'fountain'} now={tune} lent={!tuneOwn} close={() => setTuning(false)} save={(t) => { setTune(t); setTuneOwn(true); void saveTune(t); toast(t ? '필압과 손떨림을 맞췄습니다' : '필압과 손떨림을 기본값으로 되돌렸습니다'); }} />}
      {reads && <Reads noteId={noteId} attId={attId} doc={reads} close={() => setReads(null)} />}
      {ready && words && (
        <div className="gauge words">
          {words.text === null ? <p>글씨를 읽는 중…</p> : (
            <form onSubmit={(e) => { e.preventDefault(); learnWords(); board.current?.pickText(words.text!); }}>
              <textarea aria-label="읽은 글" value={words.text} rows={Math.min(5, words.text.split('\n').length + 1)} onChange={(e) => setWords({ ...words, text: e.target.value })} />
              <div className="gauge-row">
                <button type="button" className="btn ghost" onClick={() => setWords(undefined)}>취소</button>
                <button type="button" className="btn ghost" disabled={!words.text.trim()} onClick={() => { learnWords(); void navigator.clipboard.writeText(words.text!).then(() => toast('글을 복사했습니다')); }}>글 복사</button>
                <button type="submit" className="btn" disabled={!words.text.trim()}>글자로 바꾸기</button>
              </div>
            </form>
          )}
        </div>
      )}
      {ready && scaling?.way === 'card' && board.current && source.current?.plate && (savedSyms || !kit) && (
        <ScaleCard key={`${scaling.page} ${stage}`} board={board.current} src={source.current} page={scaling.page} pages={info.pages} now={doc.current?.scale?.[scaling.page] ?? null} symbols={symbols} trial={trial} chosen={probe}
          choose={() => setDrawer(true)} done={scaleTo} close={unscale}
          points={() => { setProbe(null); setDrawer(false); set({ tool: 'measure' }); board.current?.gaugeClear(); setRefit(true); setScaling({ ...scaling, way: 'points' }); }} />
      )}
      {ready && measuring && (
        <Gauge key={fitting ? 'fit' : 'value'} kind={kind} pages={info.pages} info={gauge} area={o.area} fitting={fitting} fixed={readOnly}
          guess={unit && !unit.sure && !doc.current?.scale ? '도면의 단위가 분명하지 않아 mm로 보았습니다. 다르면 위에서 바꾸세요' : null}
          back={() => board.current?.gaugeBack()} clear={() => board.current?.gaugeClear()} keep={() => board.current?.gaugeKeep()}
          calibrate={(mm, all) => { if (board.current?.calibrate(mm, all)) settled(); }}
          find={kind === 'pdf' && !readOnly ? askScale : undefined}
          setRatio={scaled} cancelFit={() => { board.current?.gaugeClear(); setRefit(false); setScaling(null); }} />
      )}
    </div>
  );
}
