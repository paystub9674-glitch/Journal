import { Check, FileInput, ListChecks, Pencil, Tags, Trash2, X } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadSymbols, onSymbols, type SymSave } from '../core/symbols';
import type { Attachment } from '../core/model';
import { isNative } from '../core/native';
import { getState, readAttachment, removeSymbols, saveSymbols, toast } from '../core/store';
import { pickFiles } from '../ui/files';
import { buzz } from '../ui/haptic';
import { PopButton } from '../ui/Popover';
import type { Found } from './cad/blocks';
import { sheetKind } from './kind';
import { lostBase, shelf } from './symbase';
import { KINDS, kindName, SIZE, type Art, type KindId, type SymItem } from './symbols';

/** 서랍에 든 것. 다른 기기에서 바뀌어도 따라 바뀐다. 읽기 전에는 null */
export function useSymbols(on: boolean): SymSave[] | null {
  const [list, setList] = useState<SymSave[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const read = () => void loadSymbols().then((r) => { if (live) setList(r.list); });
    read();
    const off = onSymbols(read);
    return () => { live = false; off(); };
  }, [on]);
  return list;
}

/** 기호의 작은 그림 */
export const Thumb = memo(function Thumb({ y }: { y: Art }) {
  const d = (list: number[][], close = '') => list.map((l) => { let s = ''; for (let i = 0; i < l.length; i += 2) s += `${i ? 'L' : 'M'}${l[i]} ${l[i + 1]}`; return s + close; }).join('');
  const m = SIZE * 0.05;
  return (
    <svg className="sym-art" viewBox={`${-m} ${-m} ${y.w + m * 2} ${y.h + m * 2}`} fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      <path d={d(y.l)} vectorEffect="non-scaling-stroke" />
      {y.f && <path d={d(y.f, 'Z')} fill="currentColor" stroke="none" />}
      {y.t?.map(([s, cx, cy, h, a], i) => <text key={i} x={cx} y={cy} textAnchor="middle" style={{ fontSize: h }} dominantBaseline="central" fill="currentColor" stroke="none" transform={a ? `rotate(${(a * 180) / Math.PI} ${cx} ${cy})` : undefined}>{s}</text>)}
    </svg>
  );
});

/** 폭과 깊이. 크기를 모르는 것은 빈 글 */
const sizeText = (s: SymItem) => (s.mm ? `${Math.round((s.w * s.mm) / SIZE).toLocaleString()} × ${Math.round((s.h * s.mm) / SIZE).toLocaleString()}` : '');
const byName = (a: SymItem, b: SymItem) => +!!b.at - +!!a.at || a.n.localeCompare(b.n, 'ko', { numeric: true });
const groups = <T,>(list: readonly T[], of: (t: T) => SymItem) =>
  KINDS.flatMap(([k, name]) => {
    // 이 버전이 모르는 종류는 그 밖에 보인다
    const l = list.filter((x) => (KINDS.some(([id]) => id === of(x).k) ? of(x).k : 'etc') === k);
    return l.length ? [{ k, name, l }] : [];
  });
const LONG = 480;

/** 기호를 고르고, 정리하고, 도면에서 가져오는 창 */
export function SymDrawer({ saved, now, recent, noteId, pick, close }: { saved: SymSave[]; now: string; recent: readonly string[]; noteId: string; pick: (id: string) => void; close: () => void }) {
  const [found, setFound] = useState<{ list: Found[]; name: string } | null>(null);
  const [busy, setBusy] = useState('');
  /** 정리하려고 고른 것들. 고르는 중이 아니면 null */
  const [marked, setMarked] = useState<ReadonlySet<string> | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const all = useMemo(() => shelf(saved), [saved]);
  const parts = useMemo(() => groups([...all].sort(byName), (s) => s), [all]);
  const near = recent.flatMap((id) => all.find((s) => s.id === id) ?? []).slice(0, 8);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.popover')) return;
      e.preventDefault();
      e.stopPropagation();
      if (marked) setMarked(null);
      else if (found) setFound(null);
      else close();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [marked, found, close]);

  const read = async (files: { name: string; blob: () => Promise<Blob> }[]) => {
    const cads = files.flatMap((f) => { const k = sheetKind({ name: f.name, mime: '' }); return k === 'dwg' || k === 'dxf' ? [{ ...f, k } as const] : []; });
    if (!cads.length) return files.length ? toast('DWG나 DXF 파일을 골라 주세요') : undefined;
    const out = new Map<string, Found>();
    try {
      const { findBlocks } = await import('./cad');
      for (const f of cads) {
        setBusy(cads.length > 1 ? `${f.name}에서 블록을 찾는 중…` : '블록을 찾는 중…');
        for (const x of await findBlocks(await f.blob(), f.k)) {
          const had = out.get(x.item.id);
          out.set(x.item.id, had ? { ...(x.use > had.use ? x : had), use: had.use + x.use, on: had.on || x.on } : x);
        }
      }
      if (!live.current) return;
      if (!out.size) toast('도면에 가져올 블록이 없습니다');
      else setFound({ list: [...out.values()], name: cads.length > 1 ? `도면 ${cads.length}개` : cads[0].name });
    } catch (e) {
      toast(e instanceof Error ? e.message : '도면을 읽지 못했습니다');
    } finally {
      if (live.current) setBusy('');
    }
  };
  const choose = async () => {
    // 안드로이드는 확장자로 거르면 DWG를 고를 수 없게 막기도 한다
    const list = await pickFiles(isNative || matchMedia('(pointer: coarse)').matches ? '' : '.dwg,.dxf');
    await read(list.map((f) => ({ name: f.name, blob: async () => f })));
  };
  /** 메모에 붙여 둔 도면. 이 메모의 것부터 최근에 고친 메모의 것까지 */
  const attached = () => {
    const notes = getState().notes.filter((n) => !n.trashed && !n.locked).sort((a, b) => +(b.id === noteId) - +(a.id === noteId) || b.updatedAt - a.updatedAt);
    return notes.flatMap((n) => n.attachments.filter((a) => !a.enc && /^d(wg|xf)$/.test(sheetKind(a) ?? '')).map((a) => ({ a, note: n.title }))).slice(0, 12);
  };
  const open = (a: Attachment) => void read([{ name: a.name, blob: () => readAttachment(a) }]);

  if (found) return <SymPick found={found} saved={saved} back={() => setFound(null)} done={() => { setFound(null); body.current?.scrollTo(0, 0); }} />;

  const items = marked ? all.filter((s) => marked.has(s.id)) : [];
  const mark = (id: string) => {
    const n = new Set(marked);
    if (!n.delete(id)) n.add(id);
    setMarked(n);
    setNaming(null);
  };
  const move = (k: KindId) => {
    void saveSymbols(items.map((s) => ({ ...s, k })));
    toast(`기호 ${items.length}개의 종류를 바꿨습니다: ${kindName(k)}`);
    setMarked(null);
  };
  const drop = () => {
    const was = items;
    void removeSymbols(was.map((s) => s.id));
    toast(`기호 ${was.length}개를 뺐습니다. 이미 그린 것은 그대로입니다`, { label: '되돌리기', run: () => void saveSymbols(was) });
    setMarked(null);
  };
  const rename = () => {
    const n = naming?.trim();
    if (n && items[0] && n !== items[0].n) void saveSymbols([{ ...items[0], n: n.slice(0, 60) }]);
    setNaming(null);
    setMarked(null);
  };
  const lost = lostBase(saved);
  const tile = (s: SymItem, key: string) => (
    <Tile key={key} s={s} on={marked ? marked.has(s.id) : now === s.id} check={!!marked} press={() => (marked ? mark(s.id) : pick(s.id))} long={() => { if (!marked) { buzz('lift'); setMarked(new Set([s.id])); } }} />
  );
  return (
    <Frame label="기호 서랍" title={marked ? `${marked.size}개 고름` : '기호'} close={marked ? () => { setMarked(null); setNaming(null); } : close} body={body}
      head={!marked && (
        <>
          <PopButton label="도면에서 가져오기" className="btn ghost" t="도면에서" icon={<><FileInput size={18} /> 도면에서</>} disabled={!!busy}>
            {(shut) => (
              <div className="menu">
                <button type="button" className="menu-item" onClick={() => { shut(); void choose(); }}><b>DWG나 DXF 파일 고르기</b></button>
                {attached().map(({ a, note }) => <button type="button" className="menu-item sym-from" key={a.id} onClick={() => { shut(); open(a); }}><span>{a.name}</span><small className="dim">{note || '제목 없는 메모'}</small></button>)}
              </div>
            )}
          </PopButton>
          <button type="button" className="btn ghost" onClick={() => setMarked(new Set())}><ListChecks size={18} /> 정리</button>
        </>
      )}
      jump={parts.length > 1 && (
        <nav className="sym-jump" aria-label="종류">
          {parts.map(({ k, name }) => <button type="button" className="btn ghost" key={k} onClick={() => body.current?.querySelector(`[data-kind="${k}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>{name}</button>)}
        </nav>
      )}
      foot={marked && (
        <div className="sym-foot">
          {naming !== null && items.length === 1 ? (
            <form onSubmit={(e) => { e.preventDefault(); rename(); }}>
              <input type="text" aria-label="기호 이름" value={naming} maxLength={60} autoFocus onChange={(e) => setNaming(e.target.value)} />
              <button type="submit" className="btn">확인</button>
            </form>
          ) : (
            <>
              {items.length < 2 && <button type="button" className="btn ghost" disabled={!items.length} onClick={() => setNaming(items[0].n)}><Pencil size={17} /> 이름</button>}
              <PopButton label="종류 옮기기" className="btn ghost" t="종류 옮기기" disabled={!items.length} icon={<><Tags size={18} /> 종류 옮기기</>}>
                {(shut) => <div className="menu">{KINDS.map(([k, name]) => <button type="button" key={k} className={`menu-item${items.every((s) => s.k === k) ? ' on' : ''}`} onClick={() => { shut(); move(k); }}>{name}</button>)}</div>}
              </PopButton>
              <button type="button" className="btn ghost danger" disabled={!items.length} onClick={drop}><Trash2 size={18} /> 빼기</button>
            </>
          )}
        </div>
      )}>
      {busy && <p className="sym-note" role="status">{busy}</p>}
      {!busy && !marked && !saved.some((s) => s.id.startsWith('cad:')) && (
        <p className="sym-note">AutoCAD 도면(DWG, DXF)에 있는 가구를 가져와 쓸 수 있습니다. 직접 그린 것은 올가미로 고른 다음 '기호로 담기'를 누르세요.</p>
      )}
      {!marked && near.length > 0 && <section><h2>최근에 쓴 것</h2><div className="sym-grid">{near.map((s) => tile(s, `near ${s.id}`))}</div></section>}
      {parts.map(({ k, name, l }) => <section key={k} data-kind={k}><h2>{name}</h2><div className="sym-grid">{l.map((s) => tile(s, s.id))}</div></section>)}
      {marked && lost.length > 0 && <p className="sym-note"><button type="button" className="btn ghost" onClick={() => void saveSymbols(lost)}>뺀 기본 기호 {lost.length}개 되살리기</button></p>}
    </Frame>
  );
}

function Frame({ label, title, head, jump, foot, close, body, children }: { label: string; title: string; head?: ReactNode; jump?: ReactNode; foot?: ReactNode; close: () => void; body?: React.RefObject<HTMLDivElement | null>; children: ReactNode }) {
  return (
    <div className="syms" role="dialog" aria-label={label}>
      <div className="syms-head"><b>{title}</b>{head}<button type="button" className="icon" onClick={close} aria-label="닫기" title="닫기"><X size={20} /></button></div>
      {jump}
      <div className="syms-body" ref={body}>{children}</div>
      {foot}
    </div>
  );
}

/** 서랍의 한 칸. 길게 누르면 정리를 시작한다. */
function Tile({ s, on, check, press, long, note }: { s: SymItem; on: boolean; check: boolean; press: () => void; long?: () => void; note?: string[] }) {
  const at = useRef<{ x: number; y: number; t: ReturnType<typeof setTimeout> } | null>(null);
  const held = useRef(false);
  const stop = () => { clearTimeout(at.current?.t); at.current = null; };
  useEffect(() => stop, []);
  return (
    <button type="button" className={`sym-tile${on ? ' on' : ''}`} aria-pressed={on} title={s.n}
      onPointerDown={(e) => { held.current = false; if (long && e.button === 0) at.current = { x: e.clientX, y: e.clientY, t: setTimeout(() => { held.current = true; long(); }, LONG) }; }}
      onPointerMove={(e) => { if (at.current && Math.hypot(e.clientX - at.current.x, e.clientY - at.current.y) > 9) stop(); }}
      onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop} onContextMenu={(e) => e.preventDefault()}
      onClick={() => { if (held.current) held.current = false; else press(); }}>
      {check && <span className="sym-check" aria-hidden>{on && <Check size={14} strokeWidth={3} />}</span>}
      <Thumb y={s} />
      <span className="sym-name">{s.n}</span>
      {note?.map((x) => <small key={x}>{x}</small>)}
    </button>
  );
}

const shape = (s: SymItem) => JSON.stringify([s.l, s.f, s.t]);
/** 도면에서 찾은 블록 가운데 서랍에 담을 것을 고른다 */
function SymPick({ found, saved, back, done }: { found: { list: Found[]; name: string }; saved: SymSave[]; back: () => void; done: () => void }) {
  const rows = useMemo(() => {
    const had = new Map(shelf(saved).map((s) => [s.id, s]));
    const seen = new Set<string>();
    return found.list.map((x) => {
      const old = had.get(x.item.id);
      const key = `${shape(x.item)} ${x.item.mm}`;
      const twin = seen.has(key);
      seen.add(key);
      const same = old && shape(old) === shape(x.item) && old.mm === x.item.mm;
      // 서랍에서 옮겨 둔 종류로 보인다
      const item = old ? { ...x.item, k: old.k, n: old.n, ...(old.back !== undefined && { back: old.back }) } : x.item;
      return { item, on: x.on && !old && !twin, same: !!same, note: same ? '이미 있음' : old ? '모양이 바뀜' : twin ? '같은 모양 있음' : x.use ? `${x.use.toLocaleString()}개 놓임` : '안 쓰임' };
    });
  }, [found, saved]);
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(rows.filter((r) => r.on).map((r) => r.item.id)));
  const parts = useMemo(() => groups(rows, (r) => r.item), [rows]);
  const flip = (ids: string[], to: boolean) => {
    const n = new Set(on);
    for (const id of ids) if (to) n.add(id); else n.delete(id);
    setOn(n);
  };
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const list = rows.filter((r) => on.has(r.item.id)).map((r) => r.item);
      await saveSymbols(list);
      toast(`기호 ${list.length}개를 담았습니다`);
      done();
    } catch {
      setBusy(false);
      toast('기호를 담지 못했습니다. 기기의 저장 공간을 확인해 주세요');
    }
  };
  return (
    <Frame label="가져올 기호 고르기" title={found.name} close={back} foot={
      <div className="sym-foot"><button type="button" className="btn ghost" onClick={back}>취소</button><button type="button" className="btn" disabled={!on.size || busy} onClick={() => void save()}>{on.size}개 담기</button></div>
    }>
      <p className="sym-note">블록 {rows.length}개를 찾았습니다. 도면에 놓인 가구만 골라 두었습니다.</p>
      {parts.map(({ k, name, l }) => {
        const ids = l.filter((r) => !r.same).map((r) => r.item.id);
        const full = ids.length > 0 && ids.every((id) => on.has(id));
        return (
          <section key={k} data-kind={k}>
            <h2>{name}{ids.length > 0 && <button type="button" className="btn ghost" onClick={() => flip(ids, !full)}>{full ? '모두 끄기' : '모두 고르기'}</button>}</h2>
            <div className="sym-grid">
              {l.map((r) => <Tile key={r.item.id} s={r.item} on={on.has(r.item.id)} check press={() => flip([r.item.id], !on.has(r.item.id))} note={[sizeText(r.item), r.note].filter(Boolean)} />)}
            </div>
          </section>
        );
      })}
    </Frame>
  );
}
