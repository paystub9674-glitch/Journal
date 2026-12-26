import {
  Armchair, ArrowLeft, CaseSensitive, ClipboardPaste, Copy, DoorOpen, Download, DraftingCompass, Eraser, FileDown, FlipHorizontal2, FlipVertical2, Grid2x2, Hand, Highlighter, ImageDown, Lasso, Maximize, MoreHorizontal, PanelLeft,
  PackagePlus, PanelRight, Pen, Pencil, Redo2, RotateCw, Ruler, RulerDimensionLine, Scaling, SpellCheck, Tag, Trash2, Undo2
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { kvDrop, kvGet, kvSet } from '../core/db';
import { uid, type Attachment } from '../core/model';
import { putNow } from '../core/draft';
import { tuneHere } from '../core/hand';
import { isNative } from '../core/native';
import { getState, readAttachment, saveInk, saveSymbols, saveTune, toast, useStore } from '../core/store';
import { AskSave } from '../ui/AskSave';
import { openAttachment, saveBlob } from '../ui/files';
import { PopButton } from '../ui/Popover';
import { Board, NO_PICK, PEN_DEFAULTS, type BoardInfo, type GaugeInfo, type PenSettings, type PickInfo, type Tool } from './board';
import type { Unit } from './cad/snap';
import { CadSend } from './CadSend';
import { deriveAll, loadInk } from './derive';
import { DimTray } from './DimTray';
import { DoorKinds } from './DoorKinds';
import { Gauge, scaleName } from './Gauge';
import { inkCount, lastUsed, type InkDoc, type Pattern, type Stroke } from './ink';
import { Keypad, MakeCard, RoomCard } from './Keypad';
import { sheetKind } from './kind';
import { PT } from './measure';
import type { PadInfo } from './pad';
import { PenTray } from './PenTray';
import { PenTune } from './PenTune';
import type { readNow } from './read';
import { Reads } from './Reads';
import type { RoomInfo } from './rooms';
import { openSource, type PageSource } from './source';
import { shelf } from './symbase';
import { SymDrawer, Thumb, useSymbols } from './SymDrawer';
import { SIZE, type SymItem } from './symbols';
import type { Tune } from './tune';

const INKS = ['#1d2321', '#d23f31', '#e8820c', '#2f8f4e', '#1f6fd1', '#7a4fc4'];
const MARKS = ['#ffd400', '#7bd15a', '#5cc7f2', '#ff8fb5', '#ffa64d'];
const SIZES = [1.5, 2.5, 4, 7, 12];
const MARK_SIZES = [10, 16, 26];
const RUBS = [8, 14, 28];
/** 반듯하게 바꾸기까지 멈추는 시간 */
const HOLDS: [number, string][] = [[250, '0.25초'], [400, '0.4초'], [600, '0.6초']];
const PATTERNS: [Pattern, string][] = [['blank', '무늬 없음'], ['grid', '모눈'], ['lines', '줄']];

const UNIT_NAMES: Record<Unit, string> = { mm: 'mm', cm: 'cm', m: 'm', in: '인치', ft: '피트' };
const NO_GAUGE: GaugeInfo = { page: 0, points: 0, scale: null, length: 0, closing: 0, area: 0, crossed: false, rough: 0 };

interface Draft { of: string | null; doc: InkDoc }

/** 다른 기기에서 필기가 바뀐 사이 저장되지 않은 획이 남아 있으면 버리지 않고 합친다 */
function join(cur: InkDoc, draft: InkDoc): InkDoc {
  const pages = { ...cur.pages };
  for (const [k, list] of Object.entries(draft.pages)) {
    const have = new Set((pages[+k] ?? []).map((s) => s.id));
    pages[+k] = [...(pages[+k] ?? []), ...list.filter((s) => !have.has(s.id))];
  }
  return { ...draft, ...cur, pages };
}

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
export function SheetView({ noteId = '', attId, file, onClose }: { noteId?: string; attId: string; file?: LooseFile; onClose: (blank: boolean) => void }) {
  const note = useStore((s) => s.notes.find((n) => n.id === noteId));
  const a = file ? loose(file) : note?.attachments.find((x) => x.id === attId);
  const kind = a ? sheetKind(a) : null;
  const readOnly = file ? !file.save : !!note && (note.trashed || !!note.readOnly);
  const host = useRef<HTMLDivElement>(null);
  const board = useRef<Board | null>(null);
  const source = useRef<PageSource | null>(null);
  const doc = useRef<InkDoc | null>(null);
  const dirty = useRef(false);
  /** 초안을 적는 중인지, 적는 사이 더 썼는지 */
  const drafting = useRef<'idle' | 'busy' | 'again'>('idle');
  const [state, setState] = useState<'loading' | 'ready' | string>('loading');
  const [info, setInfo] = useState<BoardInfo>({ page: 0, pages: 1, zoom: 100, undo: false, redo: false });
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
  /** 켜져 있는 도구를 한 번 더 눌러 펼친 설정 */
  const [tray, setTray] = useState(false);
  /** 기호 서랍이 열려 있는지 */
  const [drawer, setDrawer] = useState(false);
  const [cad, setCad] = useState<InkDoc | null>(null);
  /** 어긋난 치수를 고치러 갈 때의 치수들. 고치는 중이 아니면 null */
  const fixing = useRef<string | null>(null);
  /** 직접 그린 것을 기호로 담는 중 */
  const [making, setMaking] = useState<ReturnType<Board['pickArt']>>(null);
  const savedSyms = useSymbols(kind === 'paper' && !readOnly);
  const symbols = useMemo(() => new Map(shelf(savedSyms ?? []).map((s) => [s.id, s])), [savedSyms]);
  const shelved = useRef(symbols);
  /** 올가미로 고른 글씨를 읽은 글. null이면 읽는 중 */
  const [words, setWords] = useState<{ text: string | null; from?: Awaited<ReturnType<typeof readNow>> } | undefined>(undefined);
  /** 읽은 글을 고치는 창에 보일 필기 */
  const [reads, setReads] = useState<InkDoc | null>(null);
  const [tuning, setTuning] = useState(false);
  const [tune, setTune] = useState<Tune | null>(null);
  const [tuneOwn, setTuneOwn] = useState(true);
  useEffect(() => { if (board.current) board.current.tune = tune; }, [tune, state]);
  const fitting = refit || gauge.scale === null;
  const [, bump] = useState(0);
  const draftKey = file ? file.key : `draft:${attId}`;
  /** 드롭박스의 파일에서 마지막으로 저장한 필기 */
  const saved = useRef({ rev: file?.rev ?? '', ink: '' });
  /** 저장할지 묻는 중. busy는 저장하는 중 */
  const [asking, setAsking] = useState<false | 'ask' | 'busy'>(false);

  const latest = useRef(o);
  const set = useCallback((p: Partial<PenSettings>) => {
    const n = { ...latest.current, ...p };
    latest.current = n;
    setO(n);
    board.current?.use(n);
    void kvSet('pen', n);
  }, []);
  // 축척을 맞추는 동안에는 면적을 고르고 있어도 두 점 사이를 잰다
  useEffect(() => board.current?.use({ ...o, area: o.area && !fitting }), [o, fitting, state]);

  useEffect(() => {
    shelved.current = symbols;
    if (board.current) board.current.symbol = symbols.get(o.sym) ?? null;
  }, [symbols, o.sym, state]);

  const save = useCallback(async () => {
    const d = doc.current;
    // 드롭박스의 파일은 물어보고 저장한다. 그때까지는 이 기기의 초안에 있다.
    if (!d || !dirty.current || file) return;
    dirty.current = false;
    const paper = !!d.size;
    const out: InkDoc = paper ? { ...d, n: lastUsed(d) + 1 || 1 } : d;
    const worth = inkCount(d) > 0 || (paper && d.bg !== 'blank') || !!Object.keys(d.scale ?? {}).length;
    try {
      await saveInk(noteId, attId, worth ? new Blob([JSON.stringify(out)], { type: 'application/json' }) : null);
      await kvSet(draftKey, null);
      void deriveAll();
    } catch (e) {
      dirty.current = true;
      toast(e instanceof Error ? e.message : '필기를 저장하지 못했습니다');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, attId, draftKey]);

  useEffect(() => {
    if (!a || !kind) return;
    let live = true;
    void (async () => {
      try {
        const [pen, tuned, ink, draft, blob] = await Promise.all([
          kvGet<PenSettings>('pen'), tuneHere(), file ? structuredClone(file.ink) : loadInk(a), kvGet<Draft | null>(draftKey), file ? file.blob : kind === 'paper' ? null : readAttachment(a)
        ]);
        if (file) saved.current.ink = JSON.stringify(ink.pages);
        if (draft && !a.enc && !readOnly) {
          Object.assign(ink, draft.of === (file ? file.rev : (a.ink ?? null)) ? draft.doc : join(ink, draft.doc));
          dirty.current = true;
          if (file) toast('저장하지 않고 닫힌 필기를 되살렸습니다');
        }
        if (kind === 'paper') ink.n = lastUsed(ink) + 2;
        const src = await openSource(kind, blob, ink);
        if (!live || !host.current) return src.close();
        if (src.frame) ink.frame ??= src.frame;
        const settings: PenSettings = { ...PEN_DEFAULTS, ...pen };
        // 종이는 바로 쓸 수 있게, 도면과 문서는 먼저 볼 수 있게 연다
        settings.tool = readOnly ? 'hand' : kind === 'paper' ? (['hand', 'measure', 'lasso', 'dim', 'door', 'window', 'room', 'sym'].includes(settings.tool) ? 'pen' : settings.tool) : 'hand';
        source.current = src;
        setTune(tuned.tune); setTuneOwn(tuned.own);
        doc.current = ink;
        latest.current = settings;
        setO(settings);
        board.current = new Board(host.current, src, ink, settings, readOnly, {
          info: setInfo,
          gauge: setGauge,
          pad: setPad,
          room: setRoom,
          noWall: () => toast('반듯한 벽 위를 눌러 주세요'),
          // 종이를 누르면 서랍을 닫는 것보다 나중에 연다
          noSym: () => void setTimeout(() => setDrawer(true)),
          back: (id) => shelved.current.get(id)?.back,
          turned: (id, back) => { const s = shelved.current.get(id); if (s && !s.free && s.back !== back) void saveSymbols([{ ...s, back }]); },
          placed: (id) => { const { syms } = latest.current; if (syms[0] !== id) set({ syms: [id, ...syms.filter((x) => x !== id)].slice(0, 12) }); },
          pick: (i) => { setPicked(i); setWords(undefined); setMaking(null); },
          tool: (tool) => set({ tool }),
          changed: () => {
            dirty.current = true;
            // 갑자기 꺼져도 남도록 획마다 바로 이 기기에 적어 둔다. 잠겨진 메모는 풀린 내용을 남기지 않는다.
            if (!a.enc) void keepDraft();
          }
        });
        setState('ready');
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
        await putNow(draftKey, { of: file ? saved.current.rev : (getInk() ?? null), doc: doc.current } satisfies { of: string | null; doc: InkDoc | null });
      } while ((drafting.current as string) === 'again' && dirty.current);
      drafting.current = 'idle';
    };
    const getInk = () => getState().notes.find((n) => n.id === noteId)?.attachments.find((x) => x.id === attId)?.ink;
    const hide = () => { if (document.visibilityState === 'hidden') void save(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', hide);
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

  if (!a || !kind) return null;
  const ready = state === 'ready';

  /** 닫기. 드롭박스의 파일에 쓴 것이 있으면 저장할지 묻는다. */
  const leave = () => {
    board.current?.shut();
    if (file?.save && ready && JSON.stringify(doc.current!.pages) !== saved.current.ink) return setAsking('ask');
    if (file) void kvDrop(draftKey);
    onClose(kind === 'paper' && !!doc.current && !a.ink && !inkCount(doc.current));
  };
  const saveFile = async (beside: boolean) => {
    setAsking('busy');
    try {
      saved.current = { rev: await file!.save!(doc.current!, info.pages, beside), ink: JSON.stringify(doc.current!.pages) };
      dirty.current = false;
      await kvDrop(draftKey);
      onClose(false);
    } catch (e) {
      setAsking('ask');
      toast(e instanceof TypeError ? '인터넷에 연결되어 있어야 저장할 수 있습니다. 쓴 것은 이 기기에 남아 있습니다' : e instanceof Error ? e.message : '필기를 저장하지 못했습니다');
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
    setCad({ ...doc.current!, pages: { ...doc.current!.pages } });
  };
  /** 적어 둔 치수의 값들. 고쳤는지 견줄 때 쓴다. */
  const valuesNow = () => JSON.stringify(Object.values(doc.current!.pages).flatMap((l) => l.flatMap((s) => (s.d ? [[s.id, s.d.v]] : []))));
  const fixDim = (id: string) => {
    setCad(null);
    fixing.current = valuesNow();
    if (!board.current?.editDim(id)) fixing.current = null;
  };
  // 어긋난 치수를 고치고 숫자판을 닫으면 다시 살펴 보인다. 고치지 않고 닫았으면 그만둔 것이다.
  useEffect(() => {
    if (pad || fixing.current === null) return;
    const was = fixing.current;
    fixing.current = null;
    if (valuesNow() !== was) openCad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pad]);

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
    if (w?.from && w.text && !note?.locked) void import('./learn').then((m) => m.learnFrom(w.from!, w.text!)).catch((e) => console.warn(e));
  };
  /** 쓰던 필기를 먼저 저장해야 읽은 글이 어느 필기의 것인지 맞는다 */
  const showReads = async () => {
    await save();
    setReads(structuredClone(doc.current!));
  };

  const fitSyms = (all: boolean) => {
    const r = board.current?.symFit(all);
    if (!r) return toast('벽의 치수를 하나 적으면 거기에 맞출 수 있습니다');
    if (!r.n && (all || !r.rest)) return toast('이미 치수에 맞는 크기입니다');
    toast(r.n ? (r.n > 1 ? `기호 ${r.n}개를 치수에 맞췄습니다` : '치수에 맞는 크기로 바꿨습니다') : '고른 것은 이미 치수에 맞는 크기입니다', r.rest ? { label: `다른 기호 ${r.rest}개도 맞추기`, run: () => fitSyms(true) } : undefined);
  };
  const keepSym = async (name: string, wide: number | null) => {
    const { art, u } = making!;
    const n = name || `직접 그린 것 ${[...symbols.values()].filter((s) => s.k === 'own').length + 1}`;
    const item: SymItem = { id: `own:${uid()}`, n, k: 'own', ...art, ...(wide ? { mm: Math.max(1, Math.round((wide * SIZE) / art.w)) } : { u }), at: 0 };
    try {
      await saveSymbols([item]);
    } catch {
      return toast('기호를 담지 못했습니다. 기기의 저장 공간을 확인해 주세요');
    }
    board.current?.unpick();
    set({ tool: 'sym', sym: item.id });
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
    setRefit(false);
  };
  const setUnit = (u: Unit) => board.current?.setScale(unit!.mm[u], [0]);
  const unitNow = unit && gauge.scale !== null ? (Object.keys(unit.mm) as Unit[]).find((u) => Math.abs(unit.mm[u] / gauge.scale! - 1) < 1e-6) : undefined;

  const paper = kind === 'paper';
  const symNow = symbols.get(o.sym);
  const symPick = <button type="button" className="btn ghost sym-now" onClick={() => setDrawer(true)}>{symNow && <Thumb y={symNow} />}<span>{symNow ? '다른 기호' : '기호 고르기'}</span></button>;
  const penOptions = (
    <>
      {!mark && <PenTray o={o} set={set} tune={() => setTuning(true)} />}
      {(mark ? MARKS : INKS).map((c) => (
        <button type="button" key={c} className={`ink${(mark ? o.markInk : o.ink) === c ? ' on' : ''}`} style={{ background: c }} onClick={() => set(mark ? { markInk: c } : { ink: c })} aria-label={`색 ${c}`} />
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
          <button type="button" className="btn ghost" onClick={() => board.current?.pickWidth()}><Pencil size={17} /> 너비 적기</button>
        </>
      ) : picked.syms ? (
        <>
          <button type="button" className="btn ghost" onClick={() => board.current?.symTurn('turn')}><RotateCw size={18} /> 90° 돌리기</button>
          <button type="button" className="btn ghost" onClick={() => board.current?.symTurn('flip')}><FlipHorizontal2 size={18} /> 뒤집기</button>
          {picked.fit && <button type="button" className="btn ghost" onClick={() => fitSyms(false)}><Scaling size={17} /> 크기 맞추기</button>}
        </>
      ) : picked.dim ? <button type="button" className="btn ghost" onClick={() => board.current?.pickValue()}><Pencil size={17} /> 값 고치기</button>
        : INKS.map((c) => <button type="button" key={c} className="ink" style={{ background: c }} onClick={() => board.current?.pickColor(c)} aria-label={`고른 필기를 색 ${c}로`} />)}
      <span className="sep" />
      {!picked.dim && !picked.open && <button type="button" className="icon" onClick={() => board.current?.pickTwin()} aria-label="고른 필기 복사" title="복사"><Copy size={19} /></button>}
      <button type="button" className="icon" onClick={() => board.current?.pickDelete()} aria-label="고른 필기 지우기" title="지우기"><Trash2 size={19} /></button>
      {paper && picked.art && !picked.open && picked.syms !== 1 && <button type="button" className="btn ghost" onClick={() => { const m = board.current?.pickArt() ?? null; if (m) setMaking(m); else toast('기호로 담을 그림이 없습니다'); }}><PackagePlus size={18} /> 기호로 담기</button>}
      {paper && o.tool === 'sym' && symPick}
      {isNative && picked.words && <button type="button" className="icon" onClick={() => void readWords()} aria-label="글자로 바꾸기" title="글자로 바꾸기"><CaseSensitive size={22} /></button>}
    </>
  );
  const lassoOptions = (
    <>
      <span className="dim lasso-hint">필기를 둘러싸서 고르세요</span>
      {board.current?.canPaste && <button type="button" className="icon" onClick={() => board.current?.paste()} aria-label="필기 붙여넣기" title="붙여넣기"><ClipboardPaste size={19} /></button>}
    </>
  );
  /**
   * 종이에서 고른 도구로 무엇을 하면 되는지. 한 번 써 본 종이에서는 그림을 가리지 않게 숨긴다.
   * 손가락으로 벽을 누르면 치수를 적으므로 펜을 쓰라고 알린다.
   */
  const by = o.finger || !matchMedia('(pointer: coarse)').matches ? '' : '펜으로 ';
  const used = (f: (s: Stroke) => unknown) => Object.values(doc.current?.pages ?? {}).some((l) => l.some(f));
  const hint = o.tool === 'lasso' ? lassoOptions : o.tool === 'door' ? (
    <>
      <DoorKinds now={o.door} pick={(door) => set({ door })} />
      {!used((s) => s.o && s.o.k !== 'window') && <span className="dim lasso-hint">{by}벽을 누르세요</span>}
    </>
  ) : o.tool === 'window' ? !used((s) => s.o?.k === 'window') && `${by}벽을 누르거나, 벽을 따라 그으세요`
    : o.tool === 'room' ? !used((s) => s.r) && `${by}방 안을 누르세요`
      : o.tool === 'sym' ? (
        <>
          {[...new Set([o.sym, ...o.syms])].flatMap((id) => symbols.get(id) ?? []).slice(0, 6).map((s) => (
            <button type="button" key={s.id} className={`btn ghost sym-now${s.id === o.sym ? ' on' : ''}`} aria-label={s.n} title={s.n} aria-pressed={s.id === o.sym} onClick={() => set({ sym: s.id })}><Thumb y={s} /></button>
          ))}
          <button type="button" className="btn ghost" onClick={() => setDrawer(true)}>{symNow ? '서랍 열기' : '기호 고르기'}</button>
          {symNow && !used((s) => s.y) && <span className="dim lasso-hint">{by}종이를 누르세요</span>}
        </>
      )
      : o.tool === 'dim' && !used((s) => s.d) && '벽을 누르거나, 두 곳 사이를 그으세요';
  /** 도구의 설정이 펼쳐져 있는지 */
  const over = tray && ['pen', 'mark', 'erase', 'dim'].includes(o.tool);
  /** 스케치의 세로 도구줄에 놓는 도구. 켜져 있는 것을 한 번 더 누르면 설정이 펼쳐진다. */
  const R = (t: Tool, I: typeof Pen, label: string, tint?: string) => (
    <button type="button" className={o.tool === t ? 'on' : ''} aria-label={label} aria-pressed={o.tool === t} title={label} data-close={over && o.tool === t ? '' : undefined} onClick={() => {
      if (o.tool !== t) set({ tool: t });
      setTray(o.tool === t && !tray);
      setDrawer(t === 'sym' && !drawer && (o.tool === t || !symbols.has(o.sym)));
    }}><I size={23} /><span>{label}</span>{tint && <i style={{ background: tint }} />}</button>
  );
  return (
    <div className="sheet" role="dialog" aria-label={`${a.name} 보기`}>
      <div className="sheet-bar">
        <button type="button" className="icon" onClick={leave} aria-label="필기 닫기" title="닫기"><ArrowLeft size={20} /></button>
        <b className="sheet-name"><span>{paper ? (note?.title || '스케치') : a.name}</span></b>
        {ready && !paper && (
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
                  <PopButton label="도면 단위" className="btn ghost" t={`단위 ${unitNow ?? ''}`} icon={<span>단위 {unitNow ? UNIT_NAMES[unitNow] : ''}</span>}>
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
            {!readOnly && <button type="button" className="icon" disabled={!info.undo} onClick={() => board.current?.undo()} aria-label="필기 되돌리기" title="되돌리기"><Undo2 size={20} /></button>}
            {!readOnly && <button type="button" className="icon" disabled={!info.redo} onClick={() => board.current?.redo()} aria-label="필기 다시 실행" title="다시 실행"><Redo2 size={20} /></button>}
            <button type="button" className="icon" onClick={() => board.current?.fill()} aria-label="화면에 맞추기" title="화면에 맞추기"><Maximize size={18} /></button>
            <PopButton label="더 보기" icon={<MoreHorizontal size={20} />}>
              {(close) => (
                <div className="menu">
                  <button type="button" className="menu-item" disabled={!!exporting} onClick={() => { close(); void exportIt('pdf'); }}><FileDown size={17} /> {paper ? 'PDF로 저장' : '필기를 얹어 PDF로 저장'}</button>
                  {paper && inkCount(doc.current!) > 0 && <button type="button" className="menu-item" disabled={!!exporting} onClick={() => { close(); void exportIt('png'); }}><ImageDown size={17} /> 사진으로 {isNative ? '보내기' : '저장'}</button>}
                  {paper && inkCount(doc.current!) > 0 && <button type="button" className="menu-item" disabled={!!exporting} onClick={() => { close(); openCad(); }}><DraftingCompass size={17} /> AutoCAD(DXF)로 보내기</button>}
                  {!paper && <button type="button" className="menu-item" onClick={() => { close(); download(); }}><Download size={17} /> 원본 파일 저장</button>}
                  {!file && !note?.locked && !note?.trashed && inkCount(doc.current!) > 0 && <button type="button" className="menu-item" onClick={() => { close(); void showReads(); }}><SpellCheck size={17} /> 읽은 글 보기·고치기</button>}
                  {!readOnly && (
                    <>
                      <button type="button" className="menu-item" onClick={() => { close(); board.current?.clearPage(info.page); }}><Trash2 size={17} /> {paper ? '필기 모두 지우기' : '이 쪽의 필기 모두 지우기'}</button>
                      <hr />
                      <label className="menu-item"><input type="checkbox" checked={o.snap} onChange={(e) => set({ snap: e.target.checked })} /> 펜을 떼지 않고 기다리면 반듯하게</label>
                      {paper && o.snap && (
                        <div className="menu-item menu-pick">멈추는 시간 {HOLDS.map(([ms, name]) => <button type="button" key={ms} className={`btn ghost${o.hold === ms ? ' on' : ''}`} aria-pressed={o.hold === ms} onClick={() => set({ hold: ms })}>{name}</button>)}</div>
                      )}
                      <label className="menu-item"><input type="checkbox" checked={o.finger} onChange={(e) => set({ finger: e.target.checked })} /> 손가락으로도 쓰기</label>
                      {paper && (
                        <>
                          {board.current?.anySym && <button type="button" className="menu-item" onClick={() => { close(); fitSyms(true); }}><Scaling size={17} /> 기호 크기 모두 맞추기</button>}
                          <button type="button" className="menu-item" onClick={() => { close(); set({ right: !o.right }); }}>{o.right ? <PanelLeft size={17} /> : <PanelRight size={17} />} 도구줄을 {o.right ? '왼쪽' : '오른쪽'}으로</button>
                          <hr />
                          {PATTERNS.map(([id, label]) => (
                            <button type="button" key={id} className={`menu-item${doc.current?.bg === id ? ' on' : ''}`} onClick={() => { board.current?.setPattern(id); bump((n) => n + 1); }}>종이: {label}</button>
                          ))}
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </PopButton>
          </div>
        )}
      </div>
      <div className={`sheet-body${o.right ? ' right' : ''}`}>
        {paper && !readOnly && (
          <div className="kit" role="toolbar" aria-label="스케치 도구" aria-orientation="vertical">
            {ready && (
              <>
                {R('pen', Pen, '펜', o.ink)}
                {R('mark', Highlighter, '형광펜', o.markInk)}
                {R('erase', Eraser, '지우개')}
                {R('lasso', Lasso, '올가미')}
                {R('door', DoorOpen, '문')}
                {R('window', Grid2x2, '창')}
                {R('room', Tag, '방 이름')}
                {R('sym', Armchair, '기호')}
                {R('dim', RulerDimensionLine, '치수')}
                {R('hand', Hand, '이동')}
              </>
            )}
          </div>
        )}
        <div className="sheet-desk">
          <div className="board" ref={host} onPointerDown={() => { setTray(false); setDrawer(false); }}>
            {!ready && <p className="board-note">{state === 'loading' ? '여는 중…' : state}</p>}
            {!ready && state !== 'loading' && !paper && <button type="button" className="btn board-save" onClick={download}>원본 파일 저장</button>}
            {exporting && <p className="board-note busy">{exporting === 'png' ? '사진으로' : 'PDF로'} 만드는 중…</p>}
            {ready && info.pages > 1 && <span className="board-page">{info.page + 1} / {info.pages}</span>}
          </div>
          {ready && paper && !readOnly && (
            <>
              {over && (
                <div className={`tray${o.tool === 'dim' ? ' dims' : ''}`} role="group" aria-label="도구 설정">
                  {o.tool === 'dim' ? <DimTray now={board.current!.dimStyle} set={({ k, h }) => { set({ dim: k, dimSize: h }); board.current?.pad.restyle(k, h); bump((n) => n + 1); }} />
                    : o.tool === 'erase' ? eraseOptions : penOptions}
                </div>
              )}
              {!pad && !room && !making && !drawer && (picked.count > 0 || hint) && !over && (
                <div className="held" role="group" aria-label={picked.count ? '고른 것' : '도구 쓰는 법'}>{picked.count ? pickOptions : typeof hint === 'string' ? <span className="dim lasso-hint">{hint}</span> : hint}</div>
              )}
              {pad && <Keypad info={pad} board={board.current!} />}
              {!pad && room && <RoomCard info={room} board={board.current!} write={() => set({ tool: 'pen' })} />}
              {making && !pad && !room && <MakeCard {...making} board={board.current!} save={(name, wide) => void keepSym(name, wide)} close={() => setMaking(null)} />}
              {drawer && savedSyms && <SymDrawer saved={savedSyms} now={o.sym} recent={o.syms} noteId={noteId} close={() => setDrawer(false)} pick={(id) => { set({ sym: id }); board.current?.unpick(); setDrawer(false); }} />}
            </>
          )}
        </div>
      </div>
      {cad && <CadSend ink={cad} name={note?.title || '스케치'} locked={!!note?.locked} fix={readOnly ? undefined : fixDim} close={() => setCad(null)} />}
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
      {ready && measuring && (
        <Gauge key={fitting ? 'fit' : 'value'} kind={kind} pages={info.pages} info={gauge} area={o.area} fitting={fitting} fixed={readOnly}
          guess={unit && !unit.sure && !doc.current?.scale ? '도면의 단위가 분명하지 않아 mm로 보았습니다. 다르면 위에서 바꾸세요' : null}
          back={() => board.current?.gaugeBack()} clear={() => board.current?.gaugeClear()} keep={() => board.current?.gaugeKeep()}
          calibrate={(mm, all) => { if (board.current?.calibrate(mm, all)) setRefit(false); }}
          setRatio={scaled} cancelFit={() => { board.current?.gaugeClear(); setRefit(false); }} />
      )}
    </div>
  );
}
