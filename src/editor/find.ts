import { Extension, type Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as Doc } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface FindState {
  q: string;
  /** 지금 가리키는 것 */
  at: number;
  hits: { from: number; to: number }[];
  /** 찾기 창을 닫은 뒤 F3으로 찾은 것. 글이나 커서를 건드리면 표시를 지운다 */
  brief?: boolean;
}
/** 마지막에 찾은 말 */
let last = '';
const EMPTY: FindState = { q: '', at: 0, hits: [] };
const key = new PluginKey<FindState>('find');

/** 글자 단위로 찾는다. 굵은 글씨처럼 서식이 갈라져 있어도 한 문단 안이면 이어서 본다. */
export function findIn(doc: Doc, q: string): FindState['hits'] {
  const hits: FindState['hits'] = [];
  const needle = q.toLowerCase();
  if (!needle.trim()) return hits;
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    // 글자가 아닌 것(줄바꿈 등)도 한 칸을 차지하므로 자리를 맞춰 채운다
    const text = block.textBetween(0, block.content.size, undefined, '\n').toLowerCase();
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) hits.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length });
    return false;
  });
  return hits;
}

export const Find = Extension.create({
  name: 'find',
  addProseMirrorPlugins: () => [
    new Plugin<FindState>({
      key,
      state: {
        init: () => EMPTY,
        apply(tr, old) {
          const set = tr.getMeta(key) as Partial<FindState> | undefined;
          if (!set && old.brief && (tr.docChanged || tr.selectionSet)) return EMPTY;
          if (!set && !(tr.docChanged && old.q)) return old;
          const q = set?.q ?? old.q;
          const hits = tr.docChanged || q !== old.q ? findIn(tr.doc, q) : old.hits;
          const at = set?.at ?? (q === old.q ? old.at : 0);
          return { q, hits, at: hits.length ? ((at % hits.length) + hits.length) % hits.length : 0, ...(set?.brief ? { brief: true } : {}) };
        }
      },
      props: {
        decorations(state) {
          const f = key.getState(state)!;
          if (!f.hits.length) return null;
          if (f.brief) return DecorationSet.create(state.doc, [Decoration.inline(f.hits[f.at].from, f.hits[f.at].to, { class: 'find-hit now' })]);
          return DecorationSet.create(state.doc, f.hits.map((h, i) => Decoration.inline(h.from, h.to, { class: i === f.at ? 'find-hit now' : 'find-hit' })));
        }
      }
    })
  ]
});

export const findState = (e: Editor): FindState => key.getState(e.state) ?? EMPTY;
const reveal = (e: Editor) => requestAnimationFrame(() => { if (!e.isDestroyed) e.view.dom.querySelector('.find-hit.now')?.scrollIntoView({ block: 'center' }); });

/** 찾는 말을 바꾸거나 다음 것으로 넘어간다. 본문을 고친 것이 아니므로 저장이나 실행 취소에 남기지 않는다. */
export function setFind(e: Editor, next: Partial<Pick<FindState, 'q' | 'at'>>) {
  if (next.q?.trim()) last = next.q;
  e.view.dispatch(e.state.tr.setMeta(key, next).setMeta('addToHistory', false));
  const f = findState(e);
  if (f.hits[f.at]) reveal(e);
}

/**
 * 찾기 창 없이 마지막에 찾은 말의 다음이나 이전 것으로 간다. 커서는 그 뒤에 두고, 글자를 골라 두지는 않는다.
 * @returns 찾은 말이 없으면 null, 이 메모에 없는 말이면 그 말
 */
export function stepFind(e: Editor, d: 1 | -1): string | true | null {
  if (!last) return null;
  const was = findState(e);
  const hits = findIn(e.state.doc, last);
  if (!hits.length) return last;
  const { from } = e.state.selection;
  const ahead = hits.findIndex((h) => h.from >= from);
  const at = was.brief && was.q === last ? was.at + d : d > 0 ? (ahead < 0 ? 0 : ahead) : (ahead < 0 ? hits.length : ahead) - 1;
  const h = hits[((at % hits.length) + hits.length) % hits.length];
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, h.to)).setMeta(key, { q: last, at, brief: true }).setMeta('addToHistory', false));
  reveal(e);
  return true;
}

/** 찾기 창을 닫는다. 이어서 F3을 누르면 보던 것의 다음으로 가도록 커서를 그 뒤에 둔다. */
export function endFind(e: Editor) {
  const f = findState(e);
  const h = f.brief ? undefined : f.hits[f.at];
  const { tr } = e.state;
  if (h) tr.setSelection(TextSelection.create(tr.doc, h.to));
  e.view.dispatch(tr.setMeta(key, { q: '' }).setMeta('addToHistory', false));
}

/** 지금 가리키는 것을 바꾸고 다음 것을 가리킨다. 한 번의 실행 취소로 돌아온다. */
export function replaceOne(e: Editor, text: string): boolean {
  const f = findState(e);
  const h = f.hits[f.at];
  if (!h) return false;
  const tr = closeHistory(e.state.tr);
  if (text) tr.insertText(text, h.from, h.to);
  else tr.delete(h.from, h.to);
  // 바꾼 말 안에 찾는 말이 또 있으면 그것은 건너뛴다
  const inside = text.toLowerCase().split(f.q.toLowerCase()).length - 1;
  e.view.dispatch(tr.setMeta(key, { at: f.at + inside }));
  reveal(e);
  return true;
}
/** 메모에 있는 것을 모두 바꾼다. @returns 바꾼 수 */
export function replaceAll(e: Editor, text: string): number {
  const { hits } = findState(e);
  if (!hits.length) return 0;
  const tr = closeHistory(e.state.tr);
  // 뒤에서부터 바꾸면 앞의 자리가 밀리지 않는다
  for (const h of [...hits].reverse()) if (text) tr.insertText(text, h.from, h.to); else tr.delete(h.from, h.to);
  e.view.dispatch(tr);
  return hits.length;
}
