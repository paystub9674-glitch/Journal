import { TextSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { Copy, ChevronDown, ChevronUp, Scissors, TextSelect, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isNative } from '../../core/native';
import { toast } from '../../core/store';

/** 손가락으로 긴 글을 고르는 방법. from은 시작한 곳을 두고 끝날 곳을 기다리는 것이고, para는 문단씩 넓히는 것이다. */
export type Choosing = 'from' | 'para';

/** 고른 범위를 화면에도 보인다. 고칠 수 없는 메모에서는 편집기가 화면의 범위를 바꾸지 않는다. */
function choose(ed: Editor, from: number, to: number, look?: number) {
  const { view, state } = ed;
  view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))));
  view.focus();
  const { anchor, head } = view.state.selection;
  if (!view.editable) {
    const [a, h] = [view.domAtPos(anchor), view.domAtPos(head)];
    getSelection()?.setBaseAndExtent(a.node, a.offset, h.node, h.offset);
  }
  if (look === undefined) return;
  const at = view.domAtPos(look).node;
  (at instanceof Element ? at : at.parentElement)?.scrollIntoView({ block: 'nearest' });
}

/** 글이 든 문단들의 자리. 목록과 표의 칸 안에 든 것도 하나씩 센다. */
function blocks(ed: Editor) {
  const out: { from: number; to: number }[] = [];
  ed.state.doc.descendants((n, pos) => {
    if (!n.isTextblock) return true;
    out.push({ from: pos + 1, to: pos + 1 + n.content.size });
    return false;
  });
  return out;
}

/** 고른 글을 위나 아래로 한 문단 넓힌다. 문단의 일부만 골랐으면 그 문단부터 다 고른다. */
export function widen(ed: Editor, by: -1 | 0 | 1) {
  const all = blocks(ed);
  const { from, to } = ed.state.selection;
  let first = all.findIndex((b) => b.to >= from);
  let last = all.findLastIndex((b) => b.from <= to);
  if (first < 0 || last < 0) return;
  if (first > last) [first, last] = [last, first];
  const full = from <= all[first].from && to >= all[last].to;
  if (by < 0 && full) first = Math.max(0, first - 1);
  if (by > 0 && full) last = Math.min(all.length - 1, last + 1);
  choose(ed, all[first].from, all[last].to, by < 0 ? all[first].from : all[last].to);
}

/** 고른 글을 복사하거나 잘라낸다. @returns 했으면 true */
export function copyChosen(ed: Editor, cut: boolean): boolean {
  const { from, to } = ed.state.selection;
  choose(ed, from, to);
  const did = document.execCommand(cut ? 'cut' : 'copy');
  toast(cut ? (did ? '잘라냈습니다' : '잘라내지 못했습니다') : did ? '복사했습니다' : '복사하지 못했습니다');
  return did;
}

/** 손가락으로 글을 골라 둔 동안 참. 마우스와 글쇠로 고른 것은 세지 않는다. */
export function useFingers(editor: Editor | null): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!editor || (!isNative && !navigator.maxTouchPoints)) return;
    let mouse = false;
    const press = (e: PointerEvent) => { mouse = e.pointerType === 'mouse'; };
    const typed = () => { mouse = true; };
    const see = () => {
      const s = getSelection();
      setOn(!mouse && !!s?.rangeCount && !s.isCollapsed && !editor.isDestroyed && editor.view.dom.contains(s.getRangeAt(0).commonAncestorContainer));
    };
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('keydown', typed, true);
    document.addEventListener('selectionchange', see);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('keydown', typed, true);
      document.removeEventListener('selectionchange', see);
    };
  }, [editor]);
  return on;
}

/**
 * 손가락으로 고른 글에 하는 일. 안드로이드가 띄우는 메뉴는 글을 가리거나 나오지 않을 때가 있어, 늘 같은 자리에 하나 더 둔다.
 * 글이 움직이면 손잡이를 놓치므로 서식 도구가 있던 자리에 같은 높이로 넣는다.
 */
export function PickedTools({ editor, more }: { editor: Editor; more: () => void }) {
  const B = (label: string, icon: React.ReactNode, on: () => void) => (
    <button type="button" className="icon" onMouseDown={(e) => e.preventDefault()} onClick={on} aria-label={label} title={label}>{icon}</button>
  );
  return (
    <>
      {B('복사', <Copy size={18} />, () => void copyChosen(editor, false))}
      {editor.isEditable && B('잘라내기', <Scissors size={18} />, () => void copyChosen(editor, true))}
      {B('위 문단까지', <ChevronUp size={20} />, () => widen(editor, -1))}
      {B('아래 문단까지', <ChevronDown size={20} />, () => widen(editor, 1))}
      {B('끝을 눌러 고르기', <TextSelect size={18} />, more)}
    </>
  );
}

/** 길게 눌러 고른 것이 아니면 안드로이드가 복사 단추를 띄우지 않으므로 여기에 둔다 */
export function ChooseBar({ editor, how, close }: { editor: Editor; how: Choosing; close: () => void }) {
  /** 고르기 시작한 자리. 끝날 곳은 끝내기를 누를 때까지 몇 번이든 다시 누를 수 있다. */
  const from = useRef({ from: editor.state.selection.from, to: editor.state.selection.to });
  /** 우리가 마지막으로 고른 범위. 그 뒤에 손잡이로 고쳐 잡았으면 고친 것에서 이어 간다. */
  const mine = useRef<{ from: number; to: number } | null>(null);
  const mark = (again = false) => {
    const { from: a, to: b } = editor.state.selection;
    mine.current = { from: a, to: b };
    if (again) from.current = { from: a, to: b };
  };
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ n: e.state.selection.empty ? 0 : [...e.state.doc.textBetween(e.state.selection.from, e.state.selection.to, '\n')].length, edit: e.isEditable }) });

  useEffect(() => {
    const dom = editor.view.dom;
    // 고르는 동안에는 화면 자판이 올라와 글을 가리지 않게 한다
    dom.setAttribute('inputmode', 'none');
    const box = dom.closest<HTMLElement>('.editor-scroll');
    const pick = (e: MouseEvent) => {
      const sel = editor.state.selection;
      if (mine.current && !sel.empty && (sel.from !== mine.current.from || sel.to !== mine.current.to)) mark(true);
      const start = from.current;
      const pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
      if (pos === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      if (pos < start.from) choose(editor, start.to, pos);
      else choose(editor, start.from, pos);
      mark();
    };
    // 누르는 순간 커서가 옮겨 가면 시작한 곳이 풀려 보인다
    const hold = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
    box?.addEventListener('click', pick, true);
    box?.addEventListener('mousedown', hold, true);
    if (how === 'para') widen(editor, 0);
    if (how === 'para' || !editor.state.selection.empty) mark(true);
    return () => {
      if (!editor.isDestroyed) dom.removeAttribute('inputmode');
      box?.removeEventListener('click', pick, true);
      box?.removeEventListener('mousedown', hold, true);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, how]);

  const wide = (by: -1 | 1) => { widen(editor, by); mark(true); };
  const take = (cut: boolean) => copyChosen(editor, cut) && close();
  const keep = (e: React.SyntheticEvent) => e.preventDefault();
  return (
    <div className="choose-bar" role="toolbar" aria-label="글 고르기" onMouseDown={keep}>
      <span className="grow" role="status">{s.n ? `${s.n.toLocaleString()}자` : '끝날 곳을 누르세요'}{s.n > 0 && <small>누르는 곳까지 고릅니다</small>}</span>
      <button type="button" className="icon" onClick={() => wide(-1)} aria-label="위 문단까지" title="위 문단까지"><ChevronUp size={20} /></button>
      <button type="button" className="icon" onClick={() => wide(1)} aria-label="아래 문단까지" title="아래 문단까지"><ChevronDown size={20} /></button>
      <button type="button" className="icon" disabled={!s.n} onClick={() => take(false)} aria-label="복사" title="복사"><Copy size={19} /></button>
      {s.edit && <button type="button" className="icon" disabled={!s.n} onClick={() => take(true)} aria-label="잘라내기" title="잘라내기"><Scissors size={19} /></button>}
      <button type="button" className="icon" onClick={close} aria-label="고르기 끝내기" title="고르기 끝내기"><X size={20} /></button>
    </div>
  );
}
