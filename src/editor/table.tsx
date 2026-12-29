/* 표를 고치는 도구: 가장자리의 + 줄, 행의 손잡이, 몇 개를 더하거나 지울지 묻는 창, 칸을 우클릭했을 때의 메뉴 */
import type { Editor } from '@tiptap/react';
import { closeHistory } from '@tiptap/pm/history';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import {
  ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, CopyPlus, GripVertical, Heading, ListPlus, Minus, Plus, TableCellsMerge, TableColumnsSplit, TableRowsSplit, Trash2, type LucideIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from '../core/store';
import { plusMinus } from '../ui/keys';
import { openSpot, type At } from '../ui/spot';
import { addLines, copyRows, dropLines, fixedRows, gaps, moveRows, stepRows, tableHere, type Axis } from './rows';

const NAMES: Record<Axis, string> = { row: '행', col: '열' };
/** 한 번에 더할 수 있는 수 */
const MOST = 50;
const LONG_MS = 450;
const comma = (n: number) => n.toLocaleString('ko-KR');

/** 표를 고친다. Ctrl+Z 한 번에 이것만 되돌아가게 앞뒤와 나누어 적는다 */
function change(editor: Editor, f: (tr: Transaction) => unknown) {
  const tr = closeHistory(editor.state.tr);
  if (f(tr) === false || !tr.docChanged) return;
  editor.view.dispatch(tr);
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.view.focus();
}
/** 지우고, 바로 되돌릴 수 있게 알린다 */
function drop(editor: Editor, pos: number, axis: Axis, from: number, n: number) {
  change(editor, (tr) => dropLines(tr, pos, axis, from, n));
  const { doc } = editor.state;
  toast(`${NAMES[axis]} ${comma(n)}개를 지웠습니다`, { label: '되돌리기', run: () => {
    if (editor.isDestroyed) return;
    if (editor.state.doc.eq(doc)) { editor.commands.undo(); editor.view.focus(); } else toast('그 뒤에 고친 것이 있습니다. 글에서 Ctrl+Z로 차례로 되돌려 주세요');
  } });
}
const add = (editor: Editor, pos: number, axis: Axis, at: number, n: number) => change(editor, (tr) => addLines(tr, pos, axis, at, n));

/** 어디에 더하고 어디부터 지울지. 가장자리에서 열었으면 맨 끝이고, 아니면 커서가 있는 데다. */
interface Asked { editor: Editor; pos: number; axis: Axis; op: 'add' | 'del' | null; end: boolean; close: () => void }
/** 몇 개를 더하거나 지울지 묻는다 */
function CountAsk({ editor, pos, axis: first, op, end, close }: Asked) {
  const [axis, setAxis] = useState(first);
  const [at] = useState(() => tableHere(editor.state));
  const table = editor.state.doc.nodeAt(pos);
  const picked = at && !end ? (axis === 'row' ? at.bottom - at.top : at.right - at.left) : 1;
  const [text, setText] = useState(String(picked));
  const box = useRef<HTMLInputElement>(null);
  if (!table || (!end && !at)) return null;
  const size = axis === 'row' ? table.childCount : TableMap.get(table).width;
  const from = end || !at ? 0 : axis === 'row' ? at.top : at.left;
  const n = Math.max(0, Math.floor(+text) || 0);
  const canAdd = n > 0 && n <= MOST;
  const canDrop = n > 0 && n <= size - from;
  const name = NAMES[axis];
  const doAdd = () => { close(); add(editor, pos, axis, end ? size : axis === 'row' ? at!.bottom : at!.right, n); };
  const doDrop = () => { close(); drop(editor, pos, axis, end ? size - n : from, n); };
  const step = (by: number) => setText(String(Math.min(MOST, Math.max(1, n + by))));
  return (
    <form className="menu count-ask" onSubmit={(e) => { e.preventDefault(); if (op === 'del') { if (canDrop) doDrop(); } else if (canAdd) doAdd(); }}>
      {!end && (
        <div className="field-row">
          {(['row', 'col'] as const).map((k) => <button type="button" key={k} className={`btn ghost${axis === k ? ' on' : ''}`} aria-pressed={axis === k} onClick={() => { setAxis(k); if (at) setText(String(k === 'row' ? at.bottom - at.top : at.right - at.left)); box.current?.focus(); }}>{NAMES[k]}</button>)}
        </div>
      )}
      <div className="field-row">
        <button type="button" className="icon" aria-label="하나 적게" onClick={() => step(-1)}><Minus size={18} /></button>
        <input ref={box} data-focus onFocus={(e) => e.target.select()} type="number" inputMode="numeric" min={1} max={MOST} value={text} onChange={(e) => setText(e.target.value)} aria-label={`${name}의 수`} />
        <button type="button" className="icon" aria-label="하나 많게" onClick={() => step(1)}><Plus size={18} /></button>
      </div>
      <p className="dim">{end ? `맨 ${axis === 'row' ? '아래' : '오른쪽'}에 추가하거나, 맨 ${axis === 'row' ? '아래' : '오른쪽'}부터 지웁니다`
        : [op !== 'del' && `커서의 ${axis === 'row' ? '아래' : '오른쪽'}에 추가`, op !== 'add' && `커서가 있는 ${name}부터 삭제`].filter(Boolean).join(' · ')}</p>
      <div className="field-row end">
        {op !== 'add' && <button type={op === 'del' ? 'submit' : 'button'} className={`btn${op === 'del' ? '' : ' ghost'}`} disabled={!canDrop} onClick={op === 'del' ? undefined : doDrop}>삭제</button>}
        {op !== 'del' && <button type="submit" className="btn" disabled={!canAdd}>추가</button>}
      </div>
    </form>
  );
}
const askCount = (at: At, a: Omit<Asked, 'close'>) => openSpot(at, a.op === 'add' ? '행·열 추가' : a.op === 'del' ? '행·열 삭제' : '행·열 추가와 삭제', (close) => <CountAsk {...a} close={close} />, true);
/** 커서가 있는 칸 */
const cellHere = (editor: Editor): At => {
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  return (node instanceof Element ? node : node.parentElement)?.closest('td, th') ?? editor.view.dom;
};

/** 표를 넣거나, 표 안이면 그 표에 할 일 */
export function TableMenu({ editor, close }: { editor: Editor; close: () => void }) {
  const run = () => editor.chain().focus();
  const item = (I: LucideIcon | null, label: string, f: () => unknown, danger = false) => (
    <button type="button" key={label} className={`menu-item${danger ? ' danger' : ''}`} onClick={() => { close(); f(); }}>{I && <I size={17} />}{label}</button>
  );
  const at = tableHere(editor.state);
  if (!at) return <div className="menu">{[[2, 2], [3, 3], [5, 3], [5, 5]].map(([rows, cols]) => item(null, `${rows}행 ${cols}열 표 넣기`, () => run().insertTable({ rows, cols, withHeaderRow: true }).run()))}</div>;
  const pos = at.tableStart - 1;
  return (
    <div className="menu">
      {item(ArrowUpToLine, '위에 행 추가', () => run().addRowBefore().run())}
      {item(ArrowDownToLine, '아래에 행 추가', () => run().addRowAfter().run())}
      {item(ArrowLeftToLine, '왼쪽에 열 추가', () => run().addColumnBefore().run())}
      {item(ArrowRightToLine, '오른쪽에 열 추가', () => run().addColumnAfter().run())}
      {item(ListPlus, '여러 개 추가·삭제', () => askCount(cellHere(editor), { editor, pos, axis: 'row', op: null, end: false }))}
      <hr />
      {item(CopyPlus, '행 복제', () => change(editor, (tr) => copyRows(tr, pos, at.top, at.bottom)))}
      {item(TableCellsMerge, '셀 합치기 / 나누기', () => run().mergeOrSplit().run())}
      {item(Heading, '제목 행 켜기 / 끄기', () => run().toggleHeaderRow().run())}
      <hr />
      {item(TableRowsSplit, '행 지우기', () => run().deleteRow().run())}
      {item(TableColumnsSplit, '열 지우기', () => run().deleteColumn().run())}
      {item(Trash2, '표 지우기', () => run().deleteTable().run(), true)}
    </div>
  );
}

/** 행의 손잡이를 눌렀을 때 */
function RowMenu({ editor, pos, row, close }: { editor: Editor; pos: number; row: number; close: () => void }) {
  const table = editor.state.doc.nodeAt(pos);
  if (table?.type.name !== 'table' || row >= table.childCount) return null;
  const head = row < fixedRows(table);
  const item = (I: LucideIcon, label: string, f: () => void, danger = false) => <button type="button" className={`menu-item${danger ? ' danger' : ''}`} onClick={() => { close(); f(); }}><I size={17} /> {label}</button>;
  return (
    <div className="menu">
      {!head && item(ArrowUpToLine, '위에 추가', () => add(editor, pos, 'row', row, 1))}
      {item(ArrowDownToLine, '아래에 추가', () => add(editor, pos, 'row', row + 1, 1))}
      {item(CopyPlus, '복제', () => change(editor, (tr) => copyRows(tr, pos, row, row + 1)))}
      {item(Trash2, '삭제', () => drop(editor, pos, 'row', row, 1), true)}
    </div>
  );
}

/** 도구를 놓을 자리. 좌표는 .table-tools에서 잰 것이다. */
interface Place {
  /** 표의 자리 */
  pos: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 표의 오른쪽 끝이 보이는지. 옆으로 긴 표는 밀어야 보인다. */
  end: boolean;
  /** 커서가 이 표 안에 있는지 */
  on: boolean;
  /** 손잡이를 보일 행 */
  row: { i: number; y: number; h: number; head: boolean } | null;
}
const scrollerOf = (el: Element | null): Element | null => {
  for (let e = el; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  return null;
};

export function TableTools({ editor }: { editor: Editor }) {
  const host = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [drag, setDrag] = useState<{ y: number; to: number | null } | null>(null);
  /** 마우스를 올린 행 */
  const over = useRef<HTMLTableRowElement | null>(null);
  const held = useRef<{ y: number; at: number; row: number; pos: number; moved: boolean; frame: number } | null>(null);
  /** 끌거나 길게 누른 뒤에 따라오는 click은 누른 것이 아니다 */
  const skip = useRef(false);
  const long = useRef(0);

  useEffect(() => {
    const dom = editor.view.dom;
    let frame = 0;
    let seen: Element | null = null;
    const ro = new ResizeObserver(() => later());
    const measure = () => {
      frame = 0;
      if (editor.isDestroyed || !host.current || held.current?.moved) return;
      const here = editor.view.hasFocus() ? tableHere(editor.state) : null;
      const mine = here && (editor.view.nodeDOM(here.tableStart - 1) as Element | null)?.querySelector('table');
      const hover = over.current?.isConnected ? over.current : null;
      const table = hover?.closest('table') ?? mine;
      if (table !== seen) { if (seen) ro.unobserve(seen); if (table) ro.observe(table); seen = table ?? null; }
      if (!table) return setPlace(null);
      const o = host.current.getBoundingClientRect();
      const t = table.getBoundingClientRect();
      const wrap = table.parentElement!.getBoundingClientRect();
      const tr = hover ?? table.rows[here!.top];
      const pos = mine === table ? here!.tableStart - 1 : editor.state.doc.resolve(editor.view.posAtDOM(table, 0)).before();
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name !== 'table' || !tr) return setPlace(null);
      const r = tr.getBoundingClientRect();
      const i = tr.rowIndex;
      const [left, right] = [Math.max(t.left, wrap.left), Math.min(t.right, wrap.right)];
      setPlace({ pos, x: left - o.left, y: t.top - o.top, w: right - left, h: t.height, end: t.right <= wrap.right + 1, on: mine === table, row: { i, y: r.top - o.top, h: r.height, head: i < fixedRows(node) } });
    };
    const later = () => { frame ||= requestAnimationFrame(measure); };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || held.current || host.current?.contains(e.target as Element)) return;
      const tr = (e.target as Element).closest?.<HTMLTableRowElement>('tr') ?? null;
      const now = tr && dom.contains(tr) ? tr : null;
      if (now !== over.current) { over.current = now; later(); }
    };
    const leave = () => { if (over.current && !held.current) { over.current = null; later(); } };
    const key = (e: KeyboardEvent) => {
      const at = tableHere(editor.state);
      if (!at || e.isComposing) return;
      const way = plusMinus(e);
      const row = e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey ? { ArrowUp: -1, ArrowDown: 1 }[e.key] as 1 | -1 | undefined : undefined;
      if (!way && !row) return;
      e.preventDefault();
      e.stopPropagation();
      if (row) { const tr = stepRows(editor.state)(row); if (tr) { editor.view.dispatch(closeHistory(tr.scrollIntoView())); editor.view.dispatch(closeHistory(editor.state.tr)); } }
      else if (!e.repeat) askCount(cellHere(editor), { editor, pos: at.tableStart - 1, axis: 'row', op: way > 0 ? 'add' : 'del', end: false });
    };
    // 칸의 우클릭. 글자를 골라 두었으면 복사와 붙여넣기가 있는 브라우저의 메뉴를 그대로 둔다
    const menu = (e: MouseEvent) => {
      const el = e.target as Element;
      const cell = el.closest?.('td, th');
      if ((e as PointerEvent).pointerType !== 'mouse' || !cell || el.closest('a, [data-photo], [data-file], .photo, .file-chip')) return;
      const { selection } = editor.state;
      const cells = selection instanceof CellSelection;
      if (!cells && !selection.empty) return;
      e.preventDefault();
      e.stopPropagation();
      const keyboard = e.button !== 2;
      if (!keyboard && !(cells && cell.classList.contains('selectedCell'))) {
        const at = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
        const inside = at && cell.contains(editor.view.domAtPos(at.pos).node) ? at.pos : editor.view.posAtDOM(cell, 0);
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(inside))));
        editor.view.focus();
      }
      openSpot(keyboard ? cell : { x: e.clientX, y: e.clientY }, '표', (close) => <TableMenu editor={editor} close={close} />, keyboard);
    };
    const root = host.current!.parentElement!;
    editor.on('transaction', later);
    editor.on('focus', later);
    editor.on('blur', later);
    ro.observe(dom);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerleave', leave);
    dom.addEventListener('scroll', later, true);
    dom.addEventListener('keydown', key, true);
    dom.addEventListener('contextmenu', menu);
    later();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      editor.off('transaction', later);
      editor.off('focus', later);
      editor.off('blur', later);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerleave', leave);
      dom.removeEventListener('scroll', later, true);
      dom.removeEventListener('keydown', key, true);
      dom.removeEventListener('contextmenu', menu);
    };
  }, [editor]);
  useEffect(() => () => { clearTimeout(long.current); cancelAnimationFrame(held.current?.frame ?? 0); }, []);

  /** 놓을 자리 가운데 펜에서 가장 가까운 것 */
  const aim = () => {
    const h = held.current!;
    const table = editor.state.doc.nodeAt(h.pos);
    const dom = (editor.view.nodeDOM(h.pos) as Element | null)?.querySelector('table');
    if (table?.type.name !== 'table' || !dom || !host.current) return;
    const o = host.current.getBoundingClientRect().top;
    const edge = (r: number) => (r < dom.rows.length ? dom.rows[r].getBoundingClientRect().top : dom.getBoundingClientRect().bottom);
    const to = gaps(table).map((r) => ({ r, y: edge(r) })).sort((a, b) => Math.abs(a.y - h.at) - Math.abs(b.y - h.at))[0];
    if (to) setDrag({ y: to.y - o, to: to.r });
  };
  /** 화면의 위아래 끝에 대고 있으면 천천히 민다 */
  const roll = () => {
    const h = held.current;
    if (!h) return;
    const s = scrollerOf(host.current);
    const b = s?.getBoundingClientRect();
    const by = b ? (h.at < b.top + 48 ? -7 : h.at > b.bottom - 48 ? 7 : 0) : 0;
    if (by) { s!.scrollTop += by; aim(); }
    h.frame = requestAnimationFrame(roll);
  };
  const stop = (put: boolean) => {
    const h = held.current;
    held.current = null;
    if (!h) return;
    cancelAnimationFrame(h.frame);
    if (!h.moved) return;
    setDrag(null);
    if (put && drag?.to != null) change(editor, (tr) => moveRows(tr, h.pos, h.row, h.row + 1, drag.to!));
    over.current = null;
    // 놓은 자리에 맞춰 손잡이를 다시 놓는다
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  };
  useEffect(() => {
    if (!drag) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(false); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  });

  /** 가장자리의 + 줄. 누르면 하나를 더하고, 길게 누르거나 우클릭하면 몇 개인지 묻는다 */
  const edge = (axis: Axis, style: React.CSSProperties) => {
    const p = place!;
    const ask = (el: Element) => { skip.current = true; askCount(el, { editor, pos: p.pos, axis, op: null, end: true }); };
    return (
      <button
        type="button" className={`table-add ${axis}`} style={style} tabIndex={-1} data-hold
        aria-label={`맨 ${axis === 'row' ? '아래에 행' : '오른쪽에 열'} 추가`} title={`${NAMES[axis]} 추가 (길게 누르면 여러 개)`}
        onPointerDown={(e) => { e.preventDefault(); skip.current = false; const el = e.currentTarget; clearTimeout(long.current); if (e.button === 0) long.current = window.setTimeout(() => ask(el), LONG_MS); }}
        onMouseDown={(e) => e.preventDefault()} onPointerUp={() => clearTimeout(long.current)} onPointerLeave={() => clearTimeout(long.current)} onPointerCancel={() => clearTimeout(long.current)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); clearTimeout(long.current); if (!skip.current) ask(e.currentTarget); }}
        onClick={() => {
          if (skip.current) return void (skip.current = false);
          const table = editor.state.doc.nodeAt(p.pos);
          if (table?.type.name === 'table') add(editor, p.pos, axis, axis === 'row' ? table.childCount : TableMap.get(table).width, 1);
        }}
      ><Plus size={12} strokeWidth={2.5} /></button>
    );
  };
  const p = place;
  const row = p?.row;
  return (
    <div className={`table-tools${drag ? ' dragging' : ''}`} ref={host}>
      {p?.on && !drag && edge('row', { left: p.x, top: p.y + p.h + 3, width: p.w })}
      {p?.on && !drag && p.end && edge('col', { left: p.x + p.w + 3, top: p.y, height: p.h })}
      {p && row && (
        <button
          type="button" className={`row-grip${row.head ? ' head' : ''}`} style={{ left: p.x + p.w - 13, top: row.y + row.h / 2 }} tabIndex={-1} data-hold
          aria-label={`${row.i + 1}행 메뉴`} title={row.head ? '누르면 메뉴가 열립니다' : '끌면 순서를 바꾸고, 누르면 메뉴가 열립니다'}
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            e.preventDefault();
            skip.current = false;
            if (e.button !== 0 || row.head) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            held.current = { y: e.clientY, at: e.clientY, row: row.i, pos: p.pos, moved: false, frame: 0 };
          }}
          onPointerMove={(e) => {
            const h = held.current;
            if (!h) return;
            h.at = e.clientY;
            if (!h.moved && Math.abs(e.clientY - h.y) < 5) return;
            if (!h.moved) { h.moved = skip.current = true; h.frame = requestAnimationFrame(roll); }
            aim();
          }}
          onPointerUp={() => stop(true)} onPointerCancel={() => stop(false)}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onClick={(e) => { if (skip.current) return void (skip.current = false); openSpot(e.currentTarget, '행 메뉴', (close) => <RowMenu editor={editor} pos={p.pos} row={row.i} close={close} />, !e.detail); }}
        ><GripVertical size={14} /></button>
      )}
      {drag && p && <i className="row-line" style={{ left: p.x, top: drag.y - 1.5, width: p.w }} />}
    </div>
  );
}
