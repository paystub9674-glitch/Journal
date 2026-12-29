/* 폴더를 길게 눌러 고르고 끌어 옮기기. 왼쪽 메뉴와 목록 위의 하위 폴더가 함께 쓴다 */
import { isRoot } from '../core/model';
import { canNest, getState, nestFolder, nestFolders, orderFolder } from '../core/store';
import { pickByClick, pressStart, type Anchor } from './dnd';

export interface FolderPicks {
  /** 고른 폴더 */
  ids: ReadonlySet<string>;
  set: (ids: Set<string>) => void;
}
let anchor: Anchor | null = null;

/** 누른 폴더를 고르거나 뺀다. @returns 고르는 중이 아니어서 열어야 하면 false */
export function pickFolder(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, id: string, order: string[], p: FolderPicks): boolean {
  if (isRoot(id)) return p.ids.size > 0;
  const at = { current: anchor };
  const next = pickByClick(e, id, order.filter((x) => !isRoot(x)), new Set(p.ids), at);
  anchor = at.current;
  if (next) p.set(next);
  return !!next;
}

/** 오래 눌렀다 떼면 고르고, 누른 채 움직이면 옮긴다. 여러 개를 골라 두었으면 함께 옮긴다. */
export function pressFolder(e: React.PointerEvent, id: string, name: string, p: FolderPicks, onStart?: () => void) {
  if (e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
  const ids = () => (p.ids.has(id) ? [...p.ids] : [id]);
  pressStart(e, {
    kind: 'folder',
    ids,
    label: () => (ids().length > 1 ? `폴더 ${ids().length}개` : name),
    onHold: () => {
      const next = new Set(p.ids).add(id);
      anchor = { id, base: next };
      p.set(next);
    },
    onStart,
    accepts: (t) => {
      const all = getState().meta.folders;
      const [kind, to] = t.split(':');
      if (kind !== 'folder' && kind !== 'order') return false;
      if (kind === 'order' && ids().includes(to)) return false;
      const into = kind === 'folder' ? to : (all.find((x) => x.id === to)?.parentId ?? null);
      return ids().every((x) => canNest(all, x, into));
    },
    onDrop: (t, list) => {
      const [kind, to, half] = t.split(':');
      void (async () => {
        // 끌던 하나뿐이면 알림 없이 옮긴다
        if (kind === 'folder') return list.length > 1 ? nestFolders(list, to) : nestFolder(list[0], to);
        // 아래에 놓으면 뒤의 것부터 넣어야 고른 차례가 남는다
        for (const x of half === 'down' ? [...list].reverse() : list) await orderFolder(x, to, half === 'down');
      })();
      p.set(new Set());
    }
  });
}
