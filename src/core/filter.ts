import type { JSONContent } from '@tiptap/core';
import type { ColorId, Folder, Note } from './model';
import { urlsOf } from './urls';

/** 찾기 창에서 고르는 조건. 고른 것에 모두 맞는 메모만 보여 준다. */
export type Filter = { k: 'list' } | { k: 'image' } | { k: 'url' } | { k: 'color'; id: ColorId } | { k: 'folder'; id: string } | { k: 'tag'; id: string };

export const sameFilter = (a: Filter, b: Filter) => a.k === b.k && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');

/** 메모의 색과 폴더는 하나뿐이므로 다른 것을 고르면 바꾸고, 나머지는 더한다. 고른 것을 다시 누르면 뺀다. */
export function toggleFilter(list: Filter[], f: Filter): Filter[] {
  if (list.some((x) => sameFilter(x, f))) return list.filter((x) => !sameFilter(x, f));
  return [...(f.k === 'color' || f.k === 'folder' ? list.filter((x) => x.k !== f.k) : list), f];
}

const memo = new WeakMap<JSONContent, boolean>();
/** 체크리스트가 있는 메모인지 */
function hasList(doc: JSONContent | null): boolean {
  if (!doc) return false;
  let v = memo.get(doc);
  if (v === undefined) memo.set(doc, (v = doc.type === 'taskList' || (doc.content ?? []).some(hasList)));
  return v;
}

/** 폴더와 그 아래 폴더의 id */
export function withChildren(folders: Folder[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of folders) if (!f.deleted && f.parentId && out.has(f.parentId) && !out.has(f.id)) grew = !!out.add(f.id);
  }
  return out;
}

export function passes(filters: Filter[], folders: Folder[]): (n: Note) => boolean {
  const tests = filters.map((f): ((n: Note) => boolean) => {
    switch (f.k) {
      case 'list': return (n) => hasList(n.content);
      case 'image': return (n) => n.attachments.some((a) => a.mime.startsWith('image/'));
      case 'url': return (n) => urlsOf(n).length > 0;
      case 'color': return (n) => n.color === f.id;
      case 'tag': return (n) => n.tags.includes(f.id);
      case 'folder': {
        const inside = withChildren(folders, f.id);
        return (n) => !!n.folderId && inside.has(n.folderId);
      }
    }
  });
  return (n) => tests.every((t) => t(n));
}
