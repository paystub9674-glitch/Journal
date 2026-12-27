import {
  ArrowLeft, ArrowUpDown, CheckCheck, ChevronRight, CornerLeftUp, Download, File as FileIcon, FileImage, FileSpreadsheet, FileText, Film, Folder, FolderInput, FolderPlus, HardDriveDownload, MoreVertical, Music, Pencil, Plus, Share2, Trash2, Upload, X
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { readText } from '../core/charset';
import { kvGet, kvSet } from '../core/db';
import {
  addDriveFolder, clearDrive, driveFiles, driveKey, dropKept, fetchDrive, isFixed, isOurs, isSealed, keptList, listDrive, mimeOf, moveDrive, nameOf, parentOf, previewDrive, removeDrive, renameDrive, saveBeside, saveDrive, sizeText,
  sortDrive, uploadDrive, wayOf, why, type DriveItem, type DriveSort
} from '../core/drive';
import { josa } from '../core/josa';
import { isNative } from '../core/native';
import { toast, useStore } from '../core/store';
import { sheetKind } from '../sheet/kind';
import { SheetView, type LooseFile } from '../sheet/SheetView';
import { hands } from './carry';
import { clickSuppressed, holdStart, marqueeStart, pickByClick, type Anchor } from './dnd';
import { DriveText } from './DriveText';
import { pickFiles, saveBlob } from './files';
import { typing } from './keys';
import { Backdrop } from './Modal';
import { PopButton } from './Popover';
import { saveAs } from './saveStream';
import { carryItems, driveItem } from './shelf';

const SORTS: Record<DriveSort, string> = { name: '이름순', new: '최근 수정순', big: '크기순' };
/** 이보다 긴 글은 화면에서 고치기에 너무 느리다 */
const TEXT_MAX = 3 * 1024 * 1024;

type View =
  | { k: 'sheet'; file: LooseFile }
  | { k: 'text'; item: DriveItem; blob: Blob; rev: string }
  | { k: 'page' | 'video' | 'audio'; item: DriveItem; url: string }
  | { k: 'other'; item: DriveItem; text: string };
interface Work { label: string; done: number; all: number; stop?: () => void }

/** 앱이 쓰는 폴더는 고르지 않는다. 그 안의 파일은 받을 수 있게 고른다. */
const canPick = (x: DriveItem) => !isFixed(x.path) || !x.folder;
const day = (t: number) => {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
function iconOf(x: DriveItem) {
  if (x.folder) return Folder;
  const m = mimeOf(x.name);
  const way = wayOf(x.name);
  return m.startsWith('image/') ? FileImage : m.startsWith('video/') ? Film : m.startsWith('audio/') ? Music : way === 'page' || /\.csv$/i.test(x.name) ? FileSpreadsheet : way === 'other' ? FileIcon : FileText;
}

/** 드롭박스의 폴더와 파일. 파일은 누를 때 이 기기로 받는다. */
export function DriveView({ path, go, bar, tools: toolBar, heading, openSettings }: {
  /** 맨 위 폴더는 빈 글 */
  path: string;
  go: (path: string) => void;
  /** 맨 위 줄에서 제목과 단추를 놓을 자리. 없으면 목록 위에 놓는다. */
  bar: HTMLElement | null;
  /** 휴대폰에서 단추만 따로 놓을 자리 */
  tools: HTMLElement | null;
  heading: ReactNode;
  openSettings: () => void;
}) {
  const auth = useStore((s) => s.auth);
  const synced = useStore((s) => s.sync.at);
  const [list, setList] = useState<{ path: string; items: DriveItem[]; old: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [sort, setSort] = useState<DriveSort>('name');
  /** 받아 둔 파일. 이름마다 판 */
  const [kept, setKept] = useState<Map<string, { rev: string; size: number }>>(new Map());
  const [work, setWork] = useState<Work | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [naming, setNaming] = useState<DriveItem | 'folder' | null>(null);
  const [moving, setMoving] = useState<DriveItem[] | null>(null);
  /** 골라 둔 파일과 폴더의 경로 */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<Anchor | null>(null);
  const [over, setOver] = useState(false);
  const now = useRef(path);
  now.current = path;

  const reload = useCallback(async () => {
    const at = now.current;
    try {
      const items = await listDrive(at);
      if (now.current === at) { setList({ path: at, items, old: false }); setErr(''); }
    } catch (e) {
      if (now.current === at) setErr(why(e));
    }
    setKept(new Map((await driveFiles()).map((f) => [f.key, f])));
  }, []);
  useEffect(() => void kvGet<DriveSort>('driveSort').then((x) => x && setSort(x)), []);
  useEffect(() => {
    if (!auth) return;
    setErr('');
    // 전에 본 목록을 먼저 보여 주고 새로 받아 바꾼다
    void keptList(path).then((items) => items && now.current === path && setList((l) => (l?.path === path ? l : { path, items, old: true })));
    void reload();
  }, [auth, path, synced, reload]);
  useEffect(() => () => { if (view && 'url' in view) URL.revokeObjectURL(view.url); }, [view]);

  const items = useMemo(() => (list?.path === path ? sortDrive(list.items, sort) : null), [list, path, sort]);
  const ours = isOurs(path);
  const order = useMemo(() => (items ?? []).filter((x) => canPick(x)).map((x) => x.path), [items]);
  /** 그 사이 없어진 것은 고른 것에서 뺀다 */
  const chosen = useMemo(() => (items ?? []).filter((x) => picked.has(x.path)), [items, picked]);
  const unpick = () => { anchor.current = null; setPicked(new Set()); };
  useEffect(unpick, [path]);
  useEffect(() => {
    const all = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyA' || typing() || !order.length || document.querySelector('.sheet, .modal, .settings')) return;
      e.preventDefault();
      setPicked(new Set(order));
    };
    window.addEventListener('keydown', all);
    return () => window.removeEventListener('keydown', all);
  }, [order]);

  // 클립보드에서 놓은 것이 다 올라가면 목록을 새로 받는다
  useEffect(() => {
    hands.drive = () => void reload();
    return () => { hands.drive = () => {}; };
  }, [reload]);

  /** 오래 걸리는 일. 하는 동안 무엇을 하는지 보이고 그만둘 수 있다. */
  const run = async (label: string, f: (signal: AbortSignal, on: (done: number, all: number) => void) => Promise<void>, stoppable = true) => {
    const c = new AbortController();
    setWork({ label, done: 0, all: 0, ...(stoppable && { stop: () => c.abort() }) });
    try {
      await f(c.signal, (done, all) => setWork((w) => w && { ...w, done, all }));
    } catch (e) {
      if (!c.signal.aborted) toast(why(e));
    } finally {
      setWork(null);
    }
  };
  /** 드롭박스에 있는 것을 바꾸고 목록을 새로 받는다 */
  const change = (label: string, f: () => Promise<string | void>) => run(label, async () => {
    const said = await f();
    if (said) toast(said);
  }, false).then(reload);

  const download = (x: DriveItem) => {
    // 저장할 자리는 단추를 누른 바로 그때 물어야 한다
    void run(`‘${x.name}’${josa(x.name, '을')} 받는 중`, async (signal, on) => {
      const where = await saveAs(x.name, mimeOf(x.name));
      if (!where) return;
      await where(async () => (await fetchDrive(x, { signal, on: (d, a) => on(d, a || x.size) })).blob);
      toast(`‘${x.name}’${josa(x.name, '을')} 저장했습니다`);
      await reload();
    });
  };
  /** 여러 파일을 하나씩 이어서 저장한다. 한 파일이 안 되어도 나머지는 받는다. */
  const downloadAll = (list: DriveItem[]) => {
    const files = list.filter((x) => !x.folder && !x.web);
    if (!files.length) return toast('폴더는 받을 수 없습니다. 파일을 골라 주세요');
    if (files.length === 1 && list.length === 1) return download(files[0]);
    void run('받는 중', async (signal, on) => {
      const bad: string[] = [];
      let done = 0;
      for (const [i, x] of files.entries()) {
        setWork((w) => w && { ...w, label: `받는 중 ${i + 1}/${files.length}: ${x.name}` });
        on(0, x.size);
        try {
          const where = await saveAs(x.name, mimeOf(x.name), true);
          if (!where) break;
          await where(async () => (await fetchDrive(x, { signal, on: (d, a) => on(d, a || x.size) })).blob);
          done++;
          // 한꺼번에 내려받게 하면 브라우저가 몇 개를 빠뜨린다
          if (!isNative) await new Promise((r) => setTimeout(r, 350));
        } catch (e) {
          if (signal.aborted) break;
          bad.push(`‘${x.name}’: ${why(e)}`);
        }
      }
      const left = list.length - files.length;
      toast([
        done && `${done}개를 ${isNative ? '다운로드 폴더에 ' : ''}저장했습니다`,
        bad.length > 0 && `${bad.length}개는 받지 못했습니다(${bad[0]})`,
        left > 0 && `폴더처럼 받을 수 없는 ${left}개는 뺐습니다`
      ].filter(Boolean).join('. ') || '받지 않았습니다');
      if (!bad.length && done === files.length) unpick();
      await reload();
    });
  };
  const share = (x: DriveItem) => void run(`‘${x.name}’${josa(x.name, '을')} 받는 중`, async (signal, on) => {
    const { blob } = await fetchDrive(x, { signal, on: (d, a) => on(d, a || x.size) });
    await saveBlob(new Blob([blob], { type: mimeOf(x.name) }), x.name);
  });

  const open = (x: DriveItem) => {
    if (x.folder) return go(x.path);
    if (x.web) return setView({ k: 'other', item: x, text: '드롭박스 홈페이지에서만 열 수 있는 문서입니다' });
    const way = wayOf(x.name);
    if (way === 'other') return setView({ k: 'other', item: x, text: '앱에서 볼 수 없는 종류의 파일입니다' });
    if (way === 'text' && x.size > TEXT_MAX) return setView({ k: 'other', item: x, text: '글이 너무 길어 앱에서 열 수 없습니다' });
    void run(`‘${x.name}’${josa(x.name, '을')} 여는 중`, async (signal, on) => {
      const watch = { signal, on: (d: number, a: number) => on(d, a || (way === 'pdf' || way === 'page' ? 0 : x.size)) };
      if (way === 'pdf' || way === 'page') {
        const blob = await previewDrive(x, watch);
        if (blob.type === 'text/html') return setView({ k: 'page', item: x, url: URL.createObjectURL(blob) });
        return setView({ k: 'sheet', file: await sheetOf({ ...x, name: x.name }, blob, x.rev, true) });
      }
      const { blob, rev } = await fetchDrive(x, watch);
      if (signal.aborted) return;
      if (way === 'sheet') setView({ k: 'sheet', file: await sheetOf(x, blob, rev, false) });
      else if (way === 'media') setView({ k: mimeOf(x.name).startsWith('video/') ? 'video' : 'audio', item: x, url: URL.createObjectURL(new Blob([blob], { type: mimeOf(x.name) })) });
      else if (!readText(new Uint8Array(await blob.arrayBuffer()))) setView({ k: 'other', item: x, text: '글 파일이 아닙니다' });
      else setView({ k: 'text', item: x, blob, rev });
      setKept(new Map((await driveFiles()).map((f) => [f.key, f])));
    });
  };

  /** 필기장에서 열 파일. PDF에는 필기를 넣어 저장할 수 있다. seen은 드롭박스가 만들어 준 미리보기 */
  const sheetOf = async (x: DriveItem, blob: Blob, rev: string, seen: boolean): Promise<LooseFile> => {
    const base = { key: `drive:ink:${driveKey(x.path)}`, name: x.name, mime: seen ? 'application/pdf' : mimeOf(x.name), rev, blob, ink: { v: 1 as const, pages: {} }, download: () => download(x) };
    if (seen) return { ...base, name: `${x.name}.pdf` };
    if (sheetKind({ name: x.name, mime: '' }) !== 'pdf') return base;
    const { layInk, peelInk } = await import('../sheet/inkpdf');
    const got = await peelInk(blob);
    if (got.shut && !isOurs(x.path)) toast('보호된 PDF라 필기를 저장할 수 없어 보기만 합니다');
    if (got.shut || isOurs(x.path)) return { ...base, blob: got.blob };
    return {
      ...base, blob: got.blob, ink: got.ink,
      ...(got.signed && { onlyBeside: '전자서명이 든 PDF입니다. 고쳐 저장하면 서명이 깨지므로 원본은 두고 따로 저장합니다.' }),
      save: async (ink, pages, beside) => {
        const out = await layInk(got.blob, ink, pages);
        // 원본을 덮기 전에, 만든 파일이 제대로 열리는지 본다
        const test = await (await import('../sheet/pdf')).openPdf(out);
        const same = test.pages.length === pages;
        test.close();
        if (!same) throw new Error('필기를 넣은 PDF가 제대로 만들어지지 않아 저장하지 않았습니다');
        const r = beside ? { item: await saveBeside(x.path, out, '_필기'), beside: false } : await saveDrive(x.path, out, rev);
        toast(beside ? `‘${r.item.name}’${josa(r.item.name, '로')} 따로 저장했습니다` : r.beside ? `그 사이 다른 곳에서 파일이 바뀌어 ‘${r.item.name}’${josa(r.item.name, '로')} 따로 저장했습니다` : '필기를 PDF에 저장했습니다');
        void reload();
        return r.item.rev;
      }
    };
  };

  const upload = (files: File[]) => {
    if (!files.length) return;
    void run('올리는 중', async (signal, on) => {
      const bad: string[] = [];
      const other: string[] = [];
      for (const [i, f] of files.entries()) {
        if (signal.aborted) break;
        setWork((w) => w && { ...w, label: files.length > 1 ? `올리는 중 ${i + 1}/${files.length}: ${f.name}` : `‘${f.name}’${josa(f.name, '을')} 올리는 중` });
        on(0, 0);
        await uploadDrive(path, f).then((x) => x.name !== f.name && other.push(x.name), (e) => bad.push(why(e)));
      }
      toast(bad.length ? bad[0] : other.length ? `같은 이름이 있어 ‘${other[0]}’${other.length > 1 ? ` 등 ${other.length}개로` : josa(other[0], '로')} 올렸습니다` : `${files.length}개를 올렸습니다`);
    }).then(reload);
  };
  const remove = (x: DriveItem) => {
    if (!window.confirm(`드롭박스에서 ‘${x.name}’${x.folder ? ' 폴더와 그 안의 모든 것을' : josa(x.name, '을')} 지울까요? 모든 기기에서 없어집니다. 실수로 지웠으면 드롭박스 홈페이지의 ‘삭제된 파일’에서 되살릴 수 있습니다.`)) return;
    void change('지우는 중', () => removeDrive(x));
  };

  /** 고른 것마다 차례로 한다. 하나가 안 되어도 나머지는 한다. */
  const each = (label: string, list: DriveItem[], said: string, f: (x: DriveItem) => Promise<void>) => change(label, async () => {
    const bad: string[] = [];
    for (const x of list) await f(x).catch((e) => bad.push(`‘${x.name}’: ${why(e)}`));
    unpick();
    return bad.length ? `${list.length - bad.length}개를 ${said}. ${bad.length}개는 하지 못했습니다(${bad[0]})` : `${list.length}개를 ${said}`;
  });
  const removeAll = (list: DriveItem[]) => {
    if (list.length === 1) return remove(list[0]);
    const dirs = list.filter((x) => x.folder).length;
    if (!window.confirm(`드롭박스에서 고른 ${list.length}개를 ${dirs ? `지울까요? 폴더 ${dirs}개는 그 안의 모든 것까지` : '지울까요?'} 모든 기기에서 없어집니다. 실수로 지웠으면 드롭박스 홈페이지의 ‘삭제된 파일’에서 되살릴 수 있습니다.`)) return;
    void each('지우는 중', list, '지웠습니다', removeDrive);
  };
  const move = (list: DriveItem[], dir: string) => {
    const to = `‘${nameOf(dir) || 'Drive'}’${josa(nameOf(dir) || 'Drive', '로')} 옮겼습니다`;
    if (list.length > 1) return void each('옮기는 중', list, to, (x) => moveDrive(x, dir));
    const [x] = list;
    void change('옮기는 중', async () => { await moveDrive(x, dir); unpick(); return `‘${x.name}’${josa(x.name, '을')} ${to}`; });
  };

  const parts = path.split('/').slice(1);
  const crumbs = (
    <nav className="crumbs" aria-label="지금 폴더">
      <h1>
        {['Drive', ...parts].map((name, i, all) => (
          <Fragment key={i}>
            {i > 0 && <ChevronRight size={15} />}
            {i < all.length - 1 ? <button type="button" onClick={() => go(parts.slice(0, i).map((p) => `/${p}`).join(''))}>{name}</button> : <span>{name}</span>}
          </Fragment>
        ))}
      </h1>
    </nav>
  );
  const keptSize = [...kept.values()].reduce((n, f) => n + f.size, 0);
  const tools = auth && (
    <>
      {!ours && (
        <PopButton label="Drive에 더하기" t="/더하기" icon={<Plus size={22} />}>
          {(close) => (
            <div className="menu">
              <button type="button" className="menu-item" onClick={() => { close(); void pickFiles('').then(upload); }}><Upload size={17} /> 파일 올리기</button>
              <button type="button" className="menu-item" onClick={() => { close(); setNaming('folder'); }}><FolderPlus size={17} /> 새 폴더</button>
            </div>
          )}
        </PopButton>
      )}
      <PopButton label="Drive 정렬" t="/정렬" icon={<ArrowUpDown size={19} />}>
        {(close) => (
          <div className="menu">
            {(Object.keys(SORTS) as DriveSort[]).map((k) => <button type="button" key={k} className={`menu-item${sort === k ? ' on' : ''}`} onClick={() => { close(); setSort(k); void kvSet('driveSort', k); }}>{SORTS[k]}</button>)}
            {kept.size > 0 && (
              <>
                <hr />
                <button type="button" className="menu-item" onClick={() => { close(); void clearDrive(false).then(reload).then(() => toast('이 기기에 받아 둔 파일을 비웠습니다. 드롭박스의 파일은 그대로입니다')); }}><HardDriveDownload size={17} /> 받아 둔 파일 비우기 ({kept.size}개, {sizeText(keptSize)})</button>
              </>
            )}
          </div>
        )}
      </PopButton>
    </>
  );
  const some = chosen.length > 0;
  const allIn = some && chosen.length === order.length;
  const head = some ? (
    <div className="head select">
      <button type="button" className="icon" onClick={unpick} data-unpick data-t="x" aria-label="선택 끝내기"><X size={20} /></button>
      <b>{chosen.length}개 선택</b>
      <span className="grow" />
      <button type="button" className="icon" onClick={() => downloadAll(chosen)} disabled={!chosen.some((x) => !x.folder && !x.web)} data-t="/다운로드" aria-label="고른 파일 다운로드" title="고른 파일 다운로드"><Download size={19} /></button>
      {!ours && <button type="button" className="icon" onClick={() => setMoving(chosen)} data-t="/옮기기" aria-label="다른 폴더로 옮기기" title="다른 폴더로 옮기기"><FolderInput size={19} /></button>}
      {!ours && <button type="button" className="icon danger" onClick={() => removeAll(chosen)} data-t="/삭제" aria-label="고른 것 삭제" title="고른 것 삭제"><Trash2 size={19} /></button>}
      <PopButton label="더보기" t=".." icon={<MoreVertical size={19} />}>
        {(close) => <div className="menu"><button type="button" className="menu-item" onClick={() => { close(); if (allIn) unpick(); else setPicked(new Set(order)); }}>{allIn ? <><X size={17} /> 전체 선택 해제</> : <><CheckCheck size={17} /> 전체 선택</>}</button></div>}
      </PopButton>
    </div>
  ) : <>{heading ?? crumbs}{toolBar ? createPortal(tools, toolBar) : <><span className="grow" />{tools}</>}</>;
  const marquee = (e: React.PointerEvent) => {
    const box = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.notes');
    if (!box?.contains(e.target as Node)) return;
    const base = e.ctrlKey || e.metaKey || e.shiftKey ? picked : new Set<string>();
    marqueeStart(e, box, {
      onHits: (ids) => {
        const next = new Set([...base, ...ids]);
        if (ids.length) anchor.current = { id: ids[ids.length - 1], base: next };
        setPicked(next);
      },
      onEmpty: unpick
    });
  };
  /**
   * 손가락으로 길게 누르면 고르고, 그대로 움직이면 끌어 다른 폴더나 클립보드에 놓는다.
   * 마우스로 줄 위를 끌면 영역 고르기이므로, 아이콘이나 이미 고른 줄을 잡았을 때만 끈다.
   */
  const isMouse = useRef(true);
  const press = (e: React.PointerEvent, x: DriveItem) => {
    isMouse.current = e.pointerType === 'mouse';
    if (!canPick(x) || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const on = picked.has(x.path);
    const pick = () => { anchor.current = { id: x.path, base: new Set([x.path]) }; setPicked(new Set([x.path])); };
    const grip = (e.target as Element).closest('svg');
    if (isMouse.current && !on && !grip) { if (!some) holdStart(e, pick); return; }
    e.stopPropagation();
    const list = (on ? chosen : [x]).map(driveItem);
    carryItems(e, 'drive', () => list, { onHold: on ? undefined : some ? () => setPicked(new Set([...picked, x.path])) : pick, onEnd: unpick });
  };
  const click = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, x: DriveItem) => {
    if (clickSuppressed()) return;
    const next = canPick(x) ? pickByClick(e, x.path, order, picked, anchor) : null;
    if (next) setPicked(next);
    // 고르는 중에 고를 수 없는 폴더를 눌러 다른 곳으로 가 버리지 않게 한다
    else if (!some) open(x);
  };

  return (
    <main className={`main drive${over ? ' over' : ''}`} data-dir={auth && !ours ? path : undefined}
      onDragOver={(e) => { if (auth && !ours && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); if (auth && !ours) upload([...e.dataTransfer.files]); }}>
      <div className="list-pane pickable" onPointerDown={marquee}>
        {bar ? createPortal(head, bar) : <div className="head">{head}</div>}
        {!auth ? (
          <div className="empty"><p>드롭박스에 연결하면 모든 폴더와 파일을 여기에서 볼 수 있습니다</p><button type="button" className="btn" onClick={openSettings}>드롭박스 연결</button></div>
        ) : (
          <div className={`notes list drive-list${some ? ' choosing' : ''}`}>
            {ours && <p className="dim pane-note">{isSealed(path) ? '암호화한 메모를 두는 폴더입니다. 여기 있는 파일은 Journal을 거쳐야만 읽을 수 있습니다' : 'Journal이 메모를 두는 폴더라 보기만 할 수 있습니다'}</p>}
            {err && <p className="dim pane-note" role="alert">{err}{items ? '. 전에 본 목록입니다' : ''}</p>}
            {path && <button type="button" className="drive-up" onClick={() => go(parentOf(path))} data-t="cd .."><CornerLeftUp size={19} /><span className="grow">위 폴더로</span><span className="dim">{nameOf(parentOf(path)) || 'Drive'}</span></button>}
            {!items ? !err && <p className="empty">목록을 받는 중…</p> : !items.length ? <p className="empty">비어 있는 폴더입니다</p> : (
              <div className="rows">
                {items.map((x) => {
                  const I = iconOf(x);
                  const have = !x.folder && kept.get(driveKey(x.path))?.rev === x.rev;
                  return (
                    <div className={`row drive-row${picked.has(x.path) ? ' picked' : ''}`} key={x.path} {...(canPick(x) && { 'data-id': x.path })} {...(x.folder && !isOurs(x.path) && { 'data-dir': x.path })}>
                      {canPick(x) ? (
                        <label className="drive-pick"><input type="checkbox" checked={picked.has(x.path)} aria-label={`${x.name} 고르기`}
                          onChange={() => {}} onClick={(e) => setPicked(pickByClick({ shiftKey: e.shiftKey, ctrlKey: true, metaKey: false }, x.path, order, picked, anchor)!)} /></label>
                      ) : <span className="drive-pick" />}
                      <button type="button" className="drive-open" data-drag-ok onClick={(e) => click(e, x)} onPointerDown={(e) => press(e, x)} onContextMenu={(e) => { if (canPick(x) && !isMouse.current) e.preventDefault(); }}>
                        <I size={21} />
                        <span className="row-main">
                          <b>{x.name}</b>
                          {!x.folder && <span className="dim">{[x.at ? day(x.at) : '', sizeText(x.size), have ? '이 기기에 있음' : ''].filter(Boolean).join(' · ')}</span>}
                        </span>
                      </button>
                      {(!x.folder || !isFixed(x.path)) && (
                        <PopButton label={`${x.name} 메뉴`} t=".." icon={<MoreVertical size={18} />}>
                          {(close) => {
                            const item = (I: typeof Folder, label: string, f: () => void, danger = false) => <button type="button" className={`menu-item${danger ? ' danger' : ''}`} onClick={() => { close(); f(); }}><I size={17} /> {label}</button>;
                            return (
                              <div className="menu">
                                {!x.folder && !x.web && item(Download, '다운로드', () => download(x))}
                                {!x.folder && !x.web && isNative && item(Share2, '다른 앱으로 보내기', () => share(x))}
                                {!isFixed(x.path) && item(Pencil, '이름 바꾸기', () => setNaming(x))}
                                {!isFixed(x.path) && item(FolderInput, '다른 폴더로 옮기기', () => setMoving([x]))}
                                {have && item(HardDriveDownload, '이 기기에서만 비우기', () => void dropKept(x.path).then(reload))}
                                {!isFixed(x.path) && item(Trash2, '삭제', () => remove(x), true)}
                              </div>
                            );
                          }}
                        </PopButton>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {work && (
        <div className="drive-work" role="status">
          <span className="grow">{work.label}{work.done > 0 && ` ${work.all ? `${Math.min(99, Math.floor((work.done / work.all) * 100))}%` : sizeText(work.done)}`}</span>
          {work.stop && <button type="button" className="icon small" data-t="x" onClick={work.stop} aria-label="그만두기" title="그만두기"><X size={17} /></button>}
        </div>
      )}
      {naming && (
        <NameBox title={naming === 'folder' ? '새 폴더' : '이름 바꾸기'} initial={naming === 'folder' ? '' : naming.name} close={() => setNaming(null)}
          done={(v) => { const x = naming; setNaming(null); void change(x === 'folder' ? '폴더를 만드는 중' : '이름을 바꾸는 중', () => (x === 'folder' ? addDriveFolder(path, v) : renameDrive(x, v))); }} />
      )}
      {moving && <MoveBox items={moving} close={() => setMoving(null)} done={(dir) => { const list = moving; setMoving(null); move(list, dir); }} />}
      {view?.k === 'sheet' && createPortal(<SheetView key={view.file.key} attId={view.file.key} file={view.file} onClose={() => setView(null)} />, document.body)}
      {view?.k === 'text' && createPortal(<DriveText item={view.item} blob={view.blob} rev={view.rev} fixed={isOurs(view.item.path)} close={() => { setView(null); void reload(); }} download={() => download(view.item)} />, document.body)}
      {view && 'url' in view && createPortal(
        <div className={`sheet ${view.k === 'page' ? 'pageview' : 'drive-play'}`} role="dialog" aria-label={`${view.item.name} 보기`}>
          <div className="sheet-bar">
            <button type="button" className="icon" onClick={() => setView(null)} aria-label="닫기" title="닫기"><ArrowLeft size={20} /></button>
            <b className="sheet-name"><span>{view.item.name}</span></b>
            <div className="sheet-side"><button type="button" className="icon" onClick={() => download(view.item)} aria-label="다운로드" title="다운로드"><Download size={19} /></button></div>
          </div>
          {view.k === 'page' ? <iframe src={view.url} sandbox="" referrerPolicy="no-referrer" title={view.item.name} /> : view.k === 'video' ? <video src={view.url} controls autoPlay playsInline /> : <audio src={view.url} controls autoPlay />}
        </div>, document.body)}
      {view?.k === 'other' && (
        <Backdrop close={() => setView(null)}>
          <div className="ask-save" role="dialog" aria-label={view.item.name}>
            <h2>{view.item.name}</h2>
            <p className="dim">{view.text}{!view.item.web && `. ${isNative ? '기기에 저장하거나 다른 앱으로 보내' : '다운로드해서'} 여세요`}</p>
            {!view.item.web && <button type="button" className="btn" onClick={() => { const x = view.item; setView(null); download(x); }}>다운로드 ({sizeText(view.item.size)})</button>}
            {!view.item.web && isNative && <button type="button" className="btn ghost" onClick={() => { const x = view.item; setView(null); share(x); }}>다른 앱으로 보내기</button>}
            <button type="button" className="btn ghost" data-close onClick={() => setView(null)}>닫기</button>
          </div>
        </Backdrop>
      )}
    </main>
  );
}

function NameBox({ title, initial, done, close }: { title: string; initial: string; done: (v: string) => void; close: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <Backdrop close={close}>
      <form className="ask-save" role="dialog" aria-label={title} onSubmit={(e) => { e.preventDefault(); if (v.trim() && v.trim() !== initial) done(v); else close(); }}>
        <h2>{title}</h2>
        {/* 이름을 바꿀 때는 확장자를 빼고 고른다 */}
        <input value={v} onChange={(e) => setV(e.target.value)} autoFocus aria-label="이름" placeholder="이름" maxLength={200} autoComplete="off" spellCheck={false}
          onFocus={(e) => { const i = initial.lastIndexOf('.'); e.target.setSelectionRange(0, i > 0 ? i : initial.length); }} />
        <button type="submit" className="btn" disabled={!v.trim()}>{initial ? '바꾸기' : '만들기'}</button>
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </form>
    </Backdrop>
  );
}

/** 옮길 폴더를 고른다. 폴더를 눌러 안으로 들어간다. */
const NONE: DriveItem[] = [];
export function MoveBox({ items = NONE, name, what, done, close }: { items?: DriveItem[]; /** 메모의 첨부를 올릴 때 그 이름 */ name?: string; /** 메모나 여러 가지를 넣을 때. ‘…’을 */ what?: string; done: (dir: string) => void; close: () => void }) {
  const from = items.length ? parentOf(items[0].path) : null;
  const [at, setAt] = useState(from ?? '');
  const [list, setList] = useState<DriveItem[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setList(null);
    setErr('');
    listDrive(at).then((l) => live && setList(sortDrive(l.filter((x) => x.folder && !isOurs(x.path) && !items.some((i) => driveKey(x.path) === driveKey(i.path))), 'name')), (e) => live && setErr(why(e)));
    return () => { live = false; };
  }, [at, items]);
  return (
    <Backdrop close={close}>
      <div className="ask-save drive-move" role="dialog" aria-label="옮길 폴더 고르기">
        <h2>{what ? `${what} 넣을 폴더` : items.length > 1 ? `${items.length}개를` : `‘${name ?? items[0].name}’${josa(name ?? items[0].name, '을')}`}{!what && ' 옮길 폴더'}</h2>
        <div className="drive-at">
          <button type="button" className="icon" disabled={!at} onClick={() => setAt(parentOf(at))} aria-label="위 폴더로" title="위 폴더로" data-t="cd .."><ArrowLeft size={19} /></button>
          <b>{at ? at.slice(1).replaceAll('/', ' / ') : 'Drive'}</b>
        </div>
        <div className="drive-dirs">
          {err ? <p className="dim">{err}</p> : !list ? <p className="dim">목록을 받는 중…</p> : !list.length ? <p className="dim">안에 다른 폴더가 없습니다</p> : list.map((x) => (
            <button type="button" className="menu-item" key={x.path} onClick={() => setAt(x.path)}><Folder size={18} /><span className="grow">{x.name}</span><ChevronRight size={16} /></button>
          ))}
        </div>
        <button type="button" className="btn" disabled={at === from || !!err} onClick={() => done(at)}>{at === from ? '지금 있는 폴더입니다' : `‘${nameOf(at) || 'Drive'}’${josa(nameOf(at) || 'Drive', '로')} ${what ? '정하기' : '옮기기'}`}</button>
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </div>
    </Backdrop>
  );
}
