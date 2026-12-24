import { Extension, type Editor } from '@tiptap/core';
import type { Node as Doc } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface FindState {
  q: string;
  /** 지금 가리키는 것 */
  at: number;
  hits: { from: number; to: number }[];
}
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
          if (!set && !(tr.docChanged && old.q)) return old;
          const q = set?.q ?? old.q;
          const hits = tr.docChanged || q !== old.q ? findIn(tr.doc, q) : old.hits;
          const at = set?.at ?? (q === old.q ? old.at : 0);
          return { q, hits, at: hits.length ? ((at % hits.length) + hits.length) % hits.length : 0 };
        }
      },
      props: {
        decorations(state) {
          const f = key.getState(state)!;
          if (!f.hits.length) return null;
          return DecorationSet.create(state.doc, f.hits.map((h, i) => Decoration.inline(h.from, h.to, { class: i === f.at ? 'find-hit now' : 'find-hit' })));
        }
      }
    })
  ]
});

export const findState = (e: Editor): FindState => key.getState(e.state) ?? EMPTY;

/** 찾는 말을 바꾸거나 다음 것으로 넘어간다. 본문을 고친 것이 아니므로 저장이나 실행 취소에 남기지 않는다. */
export function setFind(e: Editor, next: Partial<Pick<FindState, 'q' | 'at'>>) {
  e.view.dispatch(e.state.tr.setMeta(key, next).setMeta('addToHistory', false));
  const f = findState(e);
  if (f.hits[f.at]) requestAnimationFrame(() => e.view.dom.querySelector('.find-hit.now')?.scrollIntoView({ block: 'center' }));
}
