/* 폴더와 태그, 정렬 */
import { NOTES, uid, barePath, folderPath, TODO, folderOrder, isRoot, placeOf, type Folder, type Meta, type Note, type SortKey } from '../model';
import { editMeta } from '../sync';
import { insideOf } from '../room/bridge';
import { NOT_IN_ROOM, notInRoom, set, shape, state, toast } from './state';
import { announce, mutate, writing } from './disk';
import { emptyOldTrash, patchNotes, setTrashed } from './notes';
import { syncSoon } from './session';

/* ---------- 폴더와 태그 ---------- */
/** 고른 폴더만 연 화면이면 메모를 둘 수 있는 폴더. 고른 것과 그 안의 것이다 */
export const openFolders = (): Set<string> | null => (state.safe.room ? insideOf(state.meta.folders, state.safe.room.folders) : null);
export async function changeMeta(fn: (m: Meta) => Meta) {
  await writing(async () => {
    const r = await editMeta(fn);
    set({ meta: shape(r.meta) });
  });
  announce();
  syncSoon();
}

/** 한 자리의 정렬을 바꾼다 */
export const setSort = (place: string, by: SortKey) =>
  changeMeta((m) => ({ ...m, sorts: [...(m.sorts ?? []).filter((x) => x.id !== place), { id: place, by, updatedAt: Date.now() }] }));

export async function addFolder(name: string, parentId: string | null): Promise<string> {
  if (state.safe.room) throw new Error(NOT_IN_ROOM);
  parentId ??= NOTES;
  const id = uid();
  await changeMeta((m) => ({ ...m, folders: [...m.folders, { id, name: name.trim(), parentId, updatedAt: Date.now() }] }));
  return id;
}
/** '공사/2층'이나 'To do/2층 공사' 꼴로 적은 폴더를 찾고, 없으면 만든다. 묶음을 적지 않았으면 Notes, To do 차례로 찾는다. */
export async function ensureFolder(path: string): Promise<string> {
  // 4.2까지는 'To Do'라고 적었으므로 대소문자를 가리지 않는다
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const names = barePath(path).split('/').filter(Boolean);
  const full = (root: string) => state.meta.folders.find((f) => same(folderPath(state.meta.folders, f.id), [root, ...names].join('/')))?.id;
  const todo = same(names[0] ?? '', 'To do');
  const have = todo ? undefined : (full('Notes') ?? full('To do'));
  if (have) return have;
  let parent = todo ? (names.shift(), TODO) : NOTES;
  for (const name of names) parent = state.meta.folders.find((f) => same(f.name, name) && f.parentId === parent)?.id ?? (await addFolder(name, parent));
  return parent;
}
/** 킵의 라벨과 이름이 같은 폴더. 라벨에 든 빗금은 폴더의 층으로 보지 않는다. */
export const labelFolder = (name: string): Promise<string> => ensureFolder(name.replaceAll('/', '·'));
const editFolder = (id: string, p: Partial<Meta['folders'][number]>) =>
  changeMeta((m) => ({ ...m, folders: m.folders.map((f) => (f.id === id ? { ...f, ...p, updatedAt: Date.now() } : f)) }));
export const renameFolder = async (id: string, name: string) => notInRoom() || editFolder(id, { name: name.trim() });

/** 자기 자신이나 하위 폴더 안으로는 옮길 수 없다 */
export function canNest(folders: Meta['folders'], id: string, into: string | null): boolean {
  // 두 기기가 서로의 폴더 안으로 옮겼으면 폴더가 물려 있을 수 있다. 본 곳을 또 만나면 멈춘다.
  const seen = new Set<string>();
  for (let p = into; p && !seen.has(p); p = folders.find((f) => f.id === p)?.parentId ?? null) {
    if (p === id) return false;
    seen.add(p);
  }
  return true;
}
export async function nestFolder(id: string, parentId: string) {
  if (canNest(state.meta.folders, id, parentId) && !notInRoom()) await editFolder(id, { parentId });
}
/** 폴더를 anchor 폴더의 바로 위나 아래로 옮긴다. 다른 폴더 안에 있었으면 그 자리로 꺼내 온다. */
export async function orderFolder(id: string, anchor: string, after: boolean) {
  const all = state.meta.folders;
  const parentId = all.find((f) => f.id === anchor)?.parentId;
  if (id === anchor || !parentId || !canNest(all, id, parentId) || notInRoom()) return;
  const row = all.filter((f) => !f.deleted && f.parentId === parentId && f.id !== id).sort(folderOrder);
  const at = row.findIndex((f) => f.id === anchor) + (after ? 1 : 0);
  const [up, down] = [row[at - 1]?.rank, row[at]?.rank];
  const mid = row.some((f) => f.rank === undefined) ? undefined : up === undefined ? down! - 1 : down === undefined ? up + 1 : (up + down) / 2;
  if (mid !== undefined && mid !== up && mid !== down) return editFolder(id, { parentId, rank: mid });
  // 아직 순서를 정한 적이 없거나 사이가 다 찼으면 이 자리의 폴더에 모두 새로 매긴다
  const ids = row.map((f) => f.id);
  ids.splice(at, 0, id);
  await changeMeta((m) => ({ ...m, folders: m.folders.map((f) => (ids.includes(f.id) ? { ...f, rank: ids.indexOf(f.id) + 1, ...(f.id === id ? { parentId } : {}), updatedAt: Date.now() } : f)) }));
}
/** 폴더를 고치고 메모를 옮긴 다음, 한 번에 되돌릴 수 있게 알린다 */
async function reshape(what: string, folders: Map<string, Partial<Folder>>, notes: Map<string, Partial<Note>>, bin: string[] = [], why = '') {
  const fold = (to: Map<string, Partial<Folder>>) => changeMeta((m) => ({ ...m, folders: m.folders.map((f) => (to.has(f.id) ? { ...f, ...to.get(f.id), updatedAt: Date.now() } : f)) }));
  const back = new Map(state.meta.folders.filter((f) => folders.has(f.id)).map((f) => [f.id, { parentId: f.parentId, deleted: !!f.deleted }]));
  const was = state.notes.filter((n) => notes.has(n.id)).map((n) => [n.id, { folderId: n.folderId }] as const);
  await Promise.all([...notes].map(([id, p]) => patchNotes([id], p)));
  if (bin.length) await setTrashed(bin, true, why, true);
  await fold(folders);
  toast(what, {
    label: '되돌리기',
    run: () => void (async () => {
      await fold(back);
      await Promise.all(was.map(([id, p]) => patchNotes([id], p)));
      if (bin.length) await setTrashed(bin, false, '폴더 지우기를 되돌렸습니다', true);
    })()
  });
}
/** 없앨 폴더들의 위에서 처음 만나는, 남는 폴더 */
const above = (id: string, drop: ReadonlySet<string>): string => {
  const seen = new Set<string>();
  let p = state.meta.folders.find((f) => f.id === id)?.parentId ?? NOTES;
  while (drop.has(p) && !seen.has(p)) (seen.add(p), (p = state.meta.folders.find((f) => f.id === p)?.parentId ?? NOTES));
  return drop.has(p) ? NOTES : p;
};
const called = (ids: string[]) => (ids.length === 1 ? `‘${state.meta.folders.find((f) => f.id === ids[0])?.name ?? ''}’ 폴더를` : `폴더 ${ids.length}개를`);
/** 폴더와 그 안의 폴더에 보관한 메모. 고정했거나 알림이 울려 Inbox에 나와 있는 것은 세지 않는다 */
export const keptIn = (ids: string[]) => {
  const all = insideOf(state.meta.folders, ids);
  return state.notes.filter((n) => n.folderId && placeOf(n, all) === 'folder');
};
/**
 * 폴더를 지운다. 두 묶음(To do, Notes)은 지울 수 없다.
 * @param withNotes 안의 폴더까지 지우고 메모는 Deleted로 옮긴다. 아니면 메모와 안의 폴더를 한 단계 위로 올린다
 */
export async function removeFolders(ids: string[], withNotes: boolean) {
  ids = ids.filter((id) => !isRoot(id));
  if (!ids.length || notInRoom()) return;
  const all = state.meta.folders;
  const drop = withNotes ? new Set([...insideOf(all, ids)].filter((id) => !isRoot(id))) : new Set(ids);
  const bin = withNotes ? keptIn(ids).map((n) => n.id) : [];
  const notes = new Map(state.notes.filter((n) => n.folderId && drop.has(n.folderId) && !bin.includes(n.id)).map((n) => [n.id, { folderId: withNotes ? null : above(n.folderId!, drop) }]));
  const folders = new Map<string, Partial<Folder>>(all.filter((f) => !f.deleted && f.parentId && drop.has(f.parentId) && !drop.has(f.id)).map((f) => [f.id, { parentId: above(f.id, drop) }]));
  for (const id of drop) folders.set(id, { deleted: true });
  await reshape(`${called(ids)} 지웠습니다${bin.length ? `. 메모 ${bin.length}개는 Deleted에 있습니다` : ''}`, folders, notes, bin, '폴더와 함께 지웠습니다');
}
/** 고른 폴더의 메모와 하위 폴더를 into로 모으고 나머지 폴더를 없앤다 */
export async function mergeFolders(into: string, ids: string[]) {
  const drop = new Set(ids.filter((id) => id !== into && !isRoot(id)));
  if (!drop.size || notInRoom()) return;
  const all = state.meta.folders;
  const notes = new Map(state.notes.filter((n) => n.folderId && drop.has(n.folderId)).map((n) => [n.id, { folderId: into }]));
  const folders = new Map<string, Partial<Folder>>();
  // 모을 폴더와 그 위의 폴더를 제 안으로 넣으면 폴더가 물린다
  for (const f of all) if (!f.deleted && !drop.has(f.id) && f.parentId && drop.has(f.parentId)) folders.set(f.id, { parentId: canNest(all, f.id, into) ? into : above(f.id, drop) });
  for (const id of drop) folders.set(id, { deleted: true });
  await reshape(`폴더 ${drop.size + 1}개를 ‘${all.find((f) => f.id === into)?.name ?? ''}’ 하나로 합쳤습니다`, folders, notes);
}
/** 고른 폴더를 다른 폴더 안으로 옮긴다. 함께 고른 폴더 안에 든 것은 따라간다 */
export async function nestFolders(ids: string[], parentId: string) {
  if (notInRoom()) return;
  const all = state.meta.folders;
  const under = (id: string) => ids.some((x) => x !== id && !canNest(all, x, id));
  const go = ids.filter((id) => !isRoot(id) && !under(id) && canNest(all, id, parentId) && all.find((f) => f.id === id)?.parentId !== parentId);
  if (!go.length) return void toast('그 폴더로는 옮길 수 없습니다');
  await reshape(`${called(go)} ‘${all.find((f) => f.id === parentId)?.name ?? ''}’ 안으로 옮겼습니다`, new Map(go.map((id) => [id, { parentId }])), new Map());
}

/* ---------- 모든 기기가 나누는 설정 ---------- */
/** 1차 로그인한 화면에 보일 폴더로 정하거나 뺀다 */
export const allowFolders = async (ids: string[], on: boolean) => notInRoom() ||
  changeMeta((m) => ({ ...m, allow: [...(m.allow ?? []).filter((a) => !ids.includes(a.id)), ...ids.map((id) => ({ id, on, updatedAt: Date.now() }))] }));
/** Deleted에 두는 기간을 바꾼다. 0이면 지우지 않는다 */
export const setKeep = async (days: number) => {
  if (notInRoom()) return;
  await changeMeta((m) => ({ ...m, keep: { days, updatedAt: Date.now() } }));
  await emptyOldTrash();
};

export async function addTag(name: string): Promise<string> {
  const clean = name.trim().replace(/^#/, '');
  const have = state.meta.tags.find((t) => !t.deleted && t.name.toLowerCase() === clean.toLowerCase());
  if (have) return have.id;
  if (state.safe.room) throw new Error(NOT_IN_ROOM);
  const id = uid();
  await changeMeta((m) => ({ ...m, tags: [...m.tags, { id, name: clean, updatedAt: Date.now() }] }));
  return id;
}
export const renameTag = async (id: string, name: string) => notInRoom() ||
  changeMeta((m) => ({ ...m, tags: m.tags.map((t) => (t.id === id ? { ...t, name: name.trim(), updatedAt: Date.now() } : t)) }));
export async function removeTag(id: string) {
  if (notInRoom()) return;
  await Promise.all(
    state.notes.filter((n) => n.tags.includes(id)).map((n) => mutate(n.id, (x) => ({ ...x, tags: x.tags.filter((t) => t !== id) })))
  );
  await changeMeta((m) => ({ ...m, tags: m.tags.map((t) => (t.id === id ? { ...t, deleted: true, updatedAt: Date.now() } : t)) }));
}
export async function tagNotes(ids: string[], tag: string, on: boolean, quiet = false) {
  await Promise.all(
    ids.map((id) => mutate(id, (n) => ({ ...n, tags: on ? [...new Set([...n.tags, tag])] : n.tags.filter((t) => t !== tag) })))
  );
  const name = state.meta.tags.find((t) => t.id === tag)?.name;
  if (on && !quiet) toast(`#${name} 태그를 붙였습니다`, { label: '되돌리기', run: () => void tagNotes(ids, tag, false, true) });
}
