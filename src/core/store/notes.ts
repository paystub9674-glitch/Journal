/* 메모 만들기, 고치기, 옮기기, 버리기와 일기 */
import type { JSONContent } from '@tiptap/core';
import { getRec, updateRec, putRecs, versionsOf, dropFile, type Rec, type VersionBody } from '../db';
import { diaryOf, newDiary, ledgerTitle } from '../diary';
import { copyTitle } from '../forks';
import { unbury, bury } from '../gone';
import { loadBody, heldByVersions } from '../history';
import { log } from '../log';
import { josa } from '../josa';
import { newNote, isBlank, docText, uid, isRoot, inDiary, trashExpired, keepDays, keepText, noteFiles, docAttachmentIds, fileIdsOf, type Note, type ColorId, type Ledger } from '../model';
import { ranksFor } from '../rank';
import { nextDue } from '../reminders';
import { letGo, filePath, queueDelete } from '../sync';
import { seal, unseal } from '../vault';
import { urlsOf } from '../urls';
import { NOT_IN_ROOM, notInRoom, set, state, toast } from './state';
import { announce, findNote, mutate, parted, reload, unsent, writing } from './disk';
import { dropSame, keeping, remember } from './history';
import { belled } from './bells';
import { dropUnlinked, noteUrls } from './links';
import { pushNativeSoon } from './phone';
import { labelFolder, openFolders } from './folders';
import { key } from './vault';
import { dbx, syncSoon, unfinished } from './session';

/** 1차 로그인한 화면에서는 볼 수 없는 폴더에 만들지 않고 Inbox에 둔다 */
function housed(n: Note): Note {
  const all = openFolders();
  return !all || !n.folderId || all.has(n.folderId) ? n : { ...n, folderId: null, archived: false, archivedAt: null };
}
/** 폴더에 바로 만드는 메모도 보관한 것으로 둔다 */
const placed = (raw: Note, n = housed(raw)): Note => (liveFolder(n.folderId) && !n.pinned && !n.archived && !n.surfaced && !n.trashed ? { ...n, archived: true, archivedAt: Date.now() } : n);
export async function addNote(init: Partial<Note> = {}): Promise<Note> {
  const note = placed(newNote(init));
  await writing(async () => {
    unsent.add(note.id);
    set({ notes: [note, ...state.notes] });
    // 일기처럼 같은 id를 다시 쓰는 메모는 전에 지운 적이 있을 수 있다
    await unbury([note.id]);
    await updateRec(note.id, () => ({ id: note.id, note, base: null, rev: null, dirty: true }));
  });
  if (!isBlank(note)) await log('new', [note]);
  announce();
  return note;
}

export async function addNotes(notes: Note[]) {
  await unbury(notes.map((n) => n.id));
  await log('new', notes, notes.length > 1 ? `메모 ${notes.length}개를 함께 가져왔습니다` : undefined);
  await putRecs(notes.map((n) => placed(n)).map((note): Rec => ({ id: note.id, note, base: null, rev: null, dirty: true })));
  await reload();
  announce();
  syncSoon();
}

/** 5.3까지 킵에서 가져온 메모에는 라벨이 태그로 붙어 있다. 폴더에 넣지 않은 메모의 첫 태그를 폴더로 바꾼다. */
export const keepTagged = () => state.notes.filter((n) => n.id.startsWith('keep-') && !n.trashed && !liveFolder(n.folderId) && n.tags.some((t) => state.meta.tags.some((x) => x.id === t && !x.deleted)));
export async function keepTagsToFolders(): Promise<number> {
  const list = keepTagged();
  const before = new Map(list.map((n) => [n.id, { tags: n.tags, ...Object.fromEntries(PLACE.map((k) => [k, n[k] ?? null])) } as Partial<Note>]));
  for (const n of list) {
    const tag = state.meta.tags.find((t) => !t.deleted && n.tags.includes(t.id))!;
    const folderId = await labelFolder(tag.name);
    await mutate(n.id, (x) => ({ ...x, folderId, tags: x.tags.filter((t) => t !== tag.id), ...(x.pinned || x.surfaced ? {} : { archived: true, archivedAt: x.archivedAt ?? Date.now(), filedAt: Date.now() }) }));
  }
  toast(`메모 ${list.length}개를 라벨 이름의 폴더로 옮겼습니다`, { label: '되돌리기', run: () => before.forEach((p, id) => void patchNotes([id], p)) });
  return list.length;
}

export const patchNotes = (ids: string[], p: Partial<Note>) => Promise.all(ids.map((id) => mutate(id, (n) => ({ ...n, ...p }))));

export function setTitle(id: string, title: string) {
  remember(id);
  return mutate(id, (n) => ({ ...n, title, ...unbin(n), editedAt: Date.now() }));
}
/** 고치는 사이 다른 기기가 버린 메모면 되살린다 */
function unbin(n: Note): Partial<Note> {
  if (!n.trashed || binnedHere.has(n.id)) return {};
  void log('kept', [n], '다른 기기에서 버렸지만 이 기기에서 고치고 있어 되살렸습니다').catch(() => {});
  return { trashed: false, trashedAt: null };
}

export async function setContent(id: string, content: JSONContent) {
  const text = docText(content);
  const n = findNote(id);
  if (!n) return;
  const live = unbin(n);
  if (n.locked) {
    if (!key) return;
    // 함께 감춰 둔 웹페이지는 그대로 둔다
    const was = n.enc && (await unseal(key, n.enc));
    noteUrls(id, was?.content);
    const enc = await seal(key, { ...was, content, text });
    remember(id, enc.ct.length);
    return mutate(id, (x) => ({ ...x, ...live, enc, content: null, text: '', editedAt: Date.now() }));
  }
  noteUrls(id, n.content);
  remember(id, text.length);
  return mutate(id, (x) => ({ ...x, ...live, content, text, editedAt: Date.now() }));
}

/** 읽기 모드. 제목과 본문을 고칠 수 없게 한다. 분류나 알림은 바꿀 수 있다. */
export const setReadOnly = (id: string, readOnly: boolean) => mutate(id, (n) => ({ ...n, readOnly }));

/** 입력을 저장하기 직전에 다른 기기의 수정이 들어와 있으면, 덮어쓰기 전에 사본으로 남긴다 */
export const forkCopy = (n: Note) =>
  addNote({ ...n, id: uid(), copyOf: n.id, title: copyTitle(n.title), reminder: null, snoozeAt: null, firedAt: null, record: null, alert: undefined, ledger: undefined, asked: undefined, came: undefined });

/** 직접 정한 순서에서 anchor 메모의 바로 위나 아래로 옮긴다. order는 지금 보이는 차례 */
export const placeNotes = async (ids: string[], anchor: string, after: boolean, order: string[]) => {
  const next = ranksFor(ids, anchor, after, order.map(findNote).filter((n) => !!n), Date.now());
  await Promise.all([...next].map(([id, rank]) => mutate(id, (n) => ({ ...n, rank }))));
};

export const setColor = (ids: string[], color: ColorId) => patchNotes(ids, { color });

/** 메모가 놓인 자리를 이루는 값. 옮기기를 되돌릴 때 한꺼번에 되돌린다. */
export const PLACE = ['folderId', 'archived', 'archivedAt', 'surfaced', 'filedAt', 'pinned', 'firedAt'] as const;
/** 알림의 앞에 붙일 말. 엉뚱한 메모를 옮겼으면 바로 알아차릴 수 있게 이름을 적는다 */
const whom = (list: Note[]) => {
  const [n] = list;
  if (list.length !== 1) return `메모 ${list.length}개를 `;
  const full = n.title.trim() || (n.locked ? '' : (n.text.trim().split('\n')[0] ?? '').trim());
  const name = [...full].length > 18 ? `${[...full].slice(0, 18).join('')}…` : full;
  return name ? `‘${name}’${josa(name, '을')} ` : '제목 없는 메모를 ';
};
async function relocate(ids: string[], to: (n: Note) => Partial<Note>, text: string | ((n: Note[]) => string)) {
  const before = ids.flatMap((id) => {
    const n = findNote(id);
    return n ? [[id, Object.fromEntries(PLACE.map((k) => [k, n[k] ?? null])) as Partial<Note>] as const] : [];
  });
  await Promise.all(before.map(([id]) => mutate(id, (n) => ({ ...n, ...to(n) }))));
  const now = ids.map(findNote).filter((n) => !!n);
  const what = typeof text === 'string' ? text : text(now);
  await log('move', now, what);
  toast(`${what.startsWith('고정을') ? '' : whom(now)}${what}`, {
    label: '되돌리기',
    run: () => before.forEach(([id, p]) => void patchNotes([id], p))
  });
}
export const liveFolder = (id: string | null) => state.meta.folders.find((f) => f.id === id && !f.deleted);
const inFolder = (id: string | null) => (isRoot(id) ? liveFolder(id)!.name : liveFolder(id) ? `‘${liveFolder(id)!.name}’ 폴더` : 'Inbox');

/** 고정한 메모는 폴더나 Archive에 있던 것도 Inbox 맨 위에 나온다. 고정을 풀거나 보관하면 있던 곳으로 돌아간다. */
export const setPinned = (ids: string[], pinned: boolean): Promise<unknown> => {
  const far = ids.some((id) => {
    const n = findNote(id);
    return !!n && (n.archived || (!n.surfaced && !!liveFolder(n.folderId)));
  });
  if (!far) return patchNotes(ids, { pinned });
  return relocate(
    ids,
    (n) =>
      liveFolder(n.folderId) && !n.surfaced ? { pinned, archived: !pinned, archivedAt: pinned ? null : Date.now() }
      : pinned && n.archived ? { pinned, archived: false, archivedAt: null, surfaced: 'archive' }
      : { pinned },
    (now) => (pinned ? 'Inbox 맨 위에 고정했습니다' : now.length === 1 ? `고정을 풀어 ${inFolder(now[0].folderId)}로 돌려놓았습니다` : '고정을 풀었습니다')
  );
};

/** 일기와 가계부는 폴더나 Archive로 옮기지 않는다. 뺀 나머지를 돌려준다. */
function notDiary(ids: string[]): string[] {
  const rest = ids.filter((id) => !inDiary(findNote(id)!));
  if (!rest.length && ids.length) toast('일기와 가계부는 언제나 Diary에 있습니다');
  return rest;
}

/** 폴더에 넣은 메모는 보관한 것이다 */
export const filed = (folderId: string | null): Partial<Note> => ({ folderId, archived: true, archivedAt: Date.now(), surfaced: null, pinned: false, filedAt: Date.now(), firedAt: null });
/** 새로 만드는 메모를 둘 자리. 폴더의 id, null은 Inbox, 'archive'는 Archive */
export const placeIn = (to: string | null): Partial<Note> =>
  to === 'archive' ? { folderId: null, archived: true, archivedAt: Date.now() } : liveFolder(to) ? filed(to) : { folderId: to, archived: false, archivedAt: null };
/** 폴더로 옮긴다. 폴더에 넣으면 보관한 것이 되고, null이면 폴더에서 빼서 Inbox에 둔다. */
export const moveToFolder = (list: string[], folderId: string | null): Promise<void> => {
  const all = openFolders();
  if (all && folderId && !all.has(folderId)) return Promise.resolve(void toast(NOT_IN_ROOM));
  const ids = notDiary(list);
  return ids.length ? relocate(
    ids,
    () => (liveFolder(folderId) ? filed(folderId) : { folderId, archived: false, archivedAt: null, surfaced: null, filedAt: Date.now(), firedAt: null }),
    (now) => `${inFolder(folderId)}로 옮겼습니다${liveFolder(folderId) && now.some((n) => nextDue(n) !== null) ? '. 알림이 울리면 Inbox에 다시 나타납니다' : ''}`
  ) : Promise.resolve();
};

/** 폴더나 Archive에 있어 Inbox에 보이지 않는 메모인지 */
export const isAway = (n: Note) => !inDiary(n) && (n.archived || (!!liveFolder(n.folderId) && !n.surfaced && !n.pinned));
/** 보관을 누르면 돌아갈 폴더. 없으면 Archive로 간다. */
export const awayFolder = (n: Note) => (!n.archived && (n.surfaced || n.pinned) ? liveFolder(n.folderId) : undefined);

/**
 * 보관. 고정했거나 알림이 울려 폴더에서 나온 메모는 그 폴더로 돌아가고, 그 밖의 메모는 Archive로 간다.
 * @param archive Archive에 직접 끌어다 놓았을 때. 폴더에서 빼서 보관한다.
 */
export const putAway = (list: string[], archive: boolean | void = false): Promise<void> => {
  // 고정했거나 알림이 울려 Inbox에 나온 일기는 Diary로 돌려놓는다
  const out = list.filter((id) => { const n = findNote(id); return n && inDiary(n) && (n.pinned || n.firedAt); });
  const ids = out.length ? list.filter((id) => out.includes(id) || !inDiary(findNote(id)!)) : notDiary(list);
  return ids.length ? relocate(
    ids,
    (n) =>
      inDiary(n) ? { pinned: false, firedAt: null } : filed(!archive && liveFolder(n.folderId) ? n.folderId : null),
    (now) => {
      if (now.every(inDiary)) return 'Diary로 돌려놓았습니다';
      const back = now.filter((n) => n.folderId);
      const where =
        back.length === now.length && new Set(back.map((n) => n.folderId)).size === 1 ? `${inFolder(back[0].folderId)}로 돌려놓았습니다`
        : back.length ? '원래 있던 곳으로 돌려놓았습니다'
        : '보관했습니다';
      return now.some((n) => nextDue(n) !== null) ? `${where}. 알림이 울리면 Inbox에 다시 나타납니다` : where;
    }
  ) : Promise.resolve();
};
/** Inbox로 꺼낸다. 폴더에 있던 메모는 그 폴더를 기억해 두어 다시 보관하면 돌아간다. */
export const takeOut = (ids: string[]) =>
  relocate(ids, (n) => ({ archived: false, archivedAt: null, surfaced: liveFolder(n.folderId) ? 'folder' : null, filedAt: Date.now() }), () => 'Inbox로 꺼냈습니다');
export const setFav = (ids: string[], fav: boolean) => patchNotes(ids, { fav });
/** AI에게 보이지 않게 하거나 다시 보이게 한다 */
export async function setUnseen(ids: string[], unseen: boolean) {
  if (notInRoom()) return;
  await patchNotes(ids, { unseen });
  toast(unseen ? 'AI에게 보이지 않게 했습니다. 드롭박스의 AI용 사본에서도 뺍니다' : '이제 AI가 읽을 수 있습니다');
}
/** 이 메모의 주소에서 썸네일을 만들지 않게 하거나 다시 만들게 한다 */
export async function setNoWeb(ids: string[], noWeb: boolean) {
  await patchNotes(ids, { noWeb });
  toast(noWeb ? '이 메모에는 썸네일을 추가하지 않고 페이지도 저절로 저장하지 않습니다. 있던 썸네일은 그대로 둡니다' : '이 메모의 주소에서 다시 썸네일을 만듭니다');
}

/** 이 기기에서 버린 메모. 버린 뒤에 남은 글자를 마저 적어도 되살리지 않는다. */
const binnedHere = new Set<string>();
const binned = (ids: string[], trashed: boolean, why?: string) => (ids.forEach((id) => (trashed ? binnedHere.add(id) : binnedHere.delete(id))), log(trashed ? 'trash' : 'back', ids.map(findNote).filter((n) => !!n), why));
/** @param why 직접 누른 것이 아니면 그 까닭 */
export async function setTrashed(ids: string[], trashed: boolean, why?: string, quiet = false) {
  if (trashed) {
    const blank = ids.filter((id) => { const n = findNote(id); return !!n && isBlank(n); });
    const kept = blank.length ? await clearBlanks(blank, why) : 0;
    ids = ids.filter((id) => !blank.includes(id));
    if (!ids.length) return void (blank.length && !quiet && toast(kept ? 'Deleted로 옮겼습니다' : '빈 메모를 지웠습니다'));
  }
  const said = whom(ids.map(findNote).filter((n) => !!n));
  await binned(ids, trashed, why);
  await patchNotes(ids, { trashed, trashedAt: trashed ? Date.now() : null, ...(trashed ? { firedAt: null } : {}) });
  if (!quiet) toast(`${said}${trashed ? 'Deleted로 옮겼습니다' : '되살렸습니다'}`, {
    label: '되돌리기',
    run: () => { void binned(ids, !trashed); void patchNotes(ids, { trashed: !trashed, trashedAt: trashed ? null : Date.now() }); }
  });
}

/**
 * 완전히 지운다. 드롭박스에서도 지웠는지 확인한 뒤에 첨부와 이전 버전을 치운다.
 * @param why 직접 누른 것이 아니면 그 까닭. 빈 메모를 치우는 것은 기록하지 않는다.
 */
export const deleteForever = async (ids: string[], why?: string) => {
  if (state.safe.room) ids = await keepShared(ids);
  const gone = state.notes.filter((n) => ids.includes(n.id));
  await log('erase', gone.filter((n) => !isBlank(n)), why);
  let kept = false;
  await writing(async () => {
    set({ notes: state.notes.filter((n) => !ids.includes(n.id)) });
    await keeping;
    const free: Note[] = [];
    for (const n of gone) {
      const r = await bury(n.id, n, parted.has(n.id));
      kept ||= !r;
      // 드롭박스에 올린 적이 없는 메모는 바로 치운다
      if (r && !r.sent) free.push(r.gone);
    }
    // 아직 받지 못한 메모가 같은 첨부를 쓰고 있을 수 있다. 남은 파일은 나중에 sweepVersions가 치운다.
    if (!unfinished) await letGo(free);
  });
  // 지우려는 순간 다른 기기의 글이 들어온 메모는 지우지 않았다
  if (kept) await reload();
  announce();
  pushNativeSoon();
  syncSoon();
};

/** 1차 로그인한 화면에서는, 이미 올린 메모를 완전히 지우지 않고 Deleted에 둔다. @returns 여기서만 있던 메모 */
async function keepShared(ids: string[]): Promise<string[]> {
  const recs = await Promise.all(ids.map(getRec));
  const up = recs.flatMap((r) => (r && (r.rev || r.sent?.length) ? [r.note] : []));
  const live = up.filter((n) => !n.trashed).map((n) => n.id);
  await binned(live, true);
  await patchNotes(live, { trashed: true, trashedAt: Date.now(), firedAt: null });
  if (up.some((n) => n.trashed && !isBlank(n))) toast('완전히 지우지는 않았습니다. 메모는 Deleted에 그대로 있습니다');
  return ids.filter((id) => !up.some((n) => n.id === id));
}

/** Deleted에 두기로 한 기간이 지난 메모를 완전히 지운다 */
export async function emptyOldTrash() {
  const days = keepDays(state.meta);
  const old = state.notes.filter((n) => trashExpired(n, days)).map((n) => n.id);
  if (old.length) await deleteForever(old, `Deleted에 넣은 지 ${keepText(days)}${josa(keepText(days), '이')} 지났습니다`);
  await sweepBlanks();
}

/* ---------- 빈 메모 ---------- */
/** 지금 열려 있는 편집기의 수. 화면을 나누거나 돌리면 같은 메모의 편집기가 새로 만들어진다. */
const openHere = new Map<string, number>();
const holding = (id: string) => `journal-note:${id}`;
/** 창마다, 메모를 열어 둔 동안 쥐고 있는 자물쇠. 창이 꺼지면 저절로 풀린다 */
const holds = new Map<string, () => Promise<unknown>>();
/** 메모의 편집기를 열었다. @returns 닫을 때 부른다 */
export function holdNote(id: string): () => void {
  openHere.set(id, (openHere.get(id) ?? 0) + 1);
  if (!holds.has(id) && globalThis.navigator?.locks) {
    let free = () => {};
    const till = new Promise<void>((r) => { free = r; });
    const over = navigator.locks.request(holding(id), { mode: 'shared' }, () => till).catch(() => {});
    holds.set(id, () => (free(), over));
  }
  return () => {
    const left = openHere.get(id)! - 1;
    if (left) openHere.set(id, left); else openHere.delete(id);
  };
}
/** 다른 창이 열어 둔 메모. 거기서 막 붙인 첨부나 아직 비어 있는 새 메모를 이 창이 보고 치우면 안 된다 */
async function elsewhere(): Promise<(id: string) => boolean> {
  const { held = [] } = (await globalThis.navigator?.locks?.query()) ?? {};
  const names = new Set(held.map((l) => l.name));
  return (id) => names.has(holding(id));
}
/** 비어 있어도 알림을 걸어 둔 메모는 남긴다 */
const rings = (n: Note) => !!n.reminder || !!n.snoozeAt || !!n.firedAt;
/**
 * 빈 메모를 치운다. 처음부터 비어 있던 것은 흔적 없이 지우고, 쓰던 글을 모두 지운 것은 지우기 전의 글을 되돌려 담아 Deleted에 둔다.
 * @returns 글을 되돌려 Deleted에 둔 메모의 수
 */
async function clearBlanks(ids: string[], why?: string): Promise<number> {
  await keeping;
  const [never, once] = [[] as string[], [] as [string, VersionBody | null][]];
  for (const id of ids) {
    const n = findNote(id);
    if (!n) continue;
    const old = (await versionsOf(id)).reverse();
    if (!old.length) never.push(id);
    else if (!n.trashed) {
      let was: VersionBody | null = null;
      for (const v of old) {
        const b = await loadBody(v, dbx).catch(() => null);
        if (b && !b.locked && !isBlank({ ...n, ...b })) { was = b; break; }
      }
      once.push([id, was]);
    }
  }
  if (never.length) await deleteForever(never);
  for (const [id, was] of once)
    await mutate(id, (n) => ({ ...n, ...(was && isBlank({ ...n, attachments: [] }) ? { title: was.title, content: was.content, text: was.text, attachments: was.attachments } : {}), trashed: true, trashedAt: Date.now(), firedAt: null }));
  if (once.length) await binned(once.map(([id]) => id), true, why);
  return once.length;
}
/** 열어 두지 않은 빈 메모가 남아 있으면 치운다. 다른 기기에서 막 만들어 쓰려는 것일 수 있으므로 한 시간은 둔다. */
async function sweepBlanks() {
  const old = Date.now() - 3_600_000;
  const blank = state.notes.filter((n) => isBlank(n) && !n.pinned && !rings(n) && n.updatedAt < old && !openHere.has(n.id)).map((n) => n.id);
  if (!blank.length) return;
  const far = await elsewhere();
  const list = blank.filter((id) => !far(id));
  if (list.length) await clearBlanks(list, '글이 없는 메모입니다');
}

/** 다른 메모(겹친 수정본 등)나 이전 버전이 아직 쓰는 첨부는 남긴다. note는 첨부가 있던 메모 */
export async function releaseFiles(ids: string[], note?: string): Promise<string[]> {
  // 아직 받지 못한 메모가 쓰고 있을 수 있다. 남은 파일은 나중에 sweepVersions가 치운다.
  if (unfinished) return [];
  const used = new Set(state.notes.flatMap(noteFiles));
  const free = ids.filter((id) => !used.has(id));
  await keeping;
  if (note && (await heldByVersions(note, free))) return [];
  for (const id of free) await dropFile(id);
  return free.map(filePath);
}

/** 편집을 마칠 때: 빈 메모는 지우고, 본문에서 빠진 첨부를 정리한다. 다른 창에서도 열어 두었으면 마지막에 닫는 창이 한다 */
export async function finishEditing(id: string, isNew: boolean) {
  // 자리만 옮긴 것이면 아직 빈 메모라도 지우지 않는다
  if (openHere.has(id)) return;
  const free = holds.get(id);
  if (free) {
    holds.delete(id);
    await free();
    if ((await elsewhere())(id) || openHere.has(id)) return;
  }
  const n = findNote(id);
  if (!n) return;
  const doc = n.locked ? (key && n.enc ? (await unseal(key, n.enc)).content : undefined) : n.content;
  if (doc === undefined) return;
  const used = docAttachmentIds(doc);
  // 넣었다가 뺀 첨부만 남은 메모도 빈 메모다. 새로 만들면서 저절로 걸린 알림은 보지 않는다.
  if (!n.trashed && !n.readOnly && isBlank({ ...n, attachments: n.attachments.filter((a) => used.has(a.id)) }) && !(isNew ? belled.has(id) : rings(n))) {
    if (await clearBlanks([id], '글을 모두 지웠습니다')) toast('글을 모두 지운 메모를 Deleted로 옮겼습니다', { label: '되돌리기', run: () => void setTrashed([id], false) });
    return;
  }
  // 본문에서 빠진 주소는 썸네일도 저장한 페이지도 함께 지운다. 9.0 전에 빼고 남겨 둔 페이지는 직접 지울 때까지 둔다.
  await dropUnlinked(id);
  if (!n.locked && n.web) {
    const urls = new Set(urlsOf(n));
    const left = (web: Note['web']) => Object.entries(web ?? {}).filter(([u, w]) => urls.has(u) || w.file);
    if (left(findNote(id)?.web).length < Object.keys(findNote(id)?.web ?? {}).length) await mutate(id, (x) => ({ ...x, web: Object.fromEntries(left(x.web)) }), false);
  }
  await dropSame(n);
  const extra = n.attachments.filter((a) => !used.has(a.id));
  if (!extra.length) return;
  await mutate(id, (x) => ({ ...x, attachments: x.attachments.filter((a) => used.has(a.id)) }));
  await queueDelete(await releaseFiles(extra.flatMap(fileIdsOf), id));
}

/* ---------- Diary ---------- */
/** 그날의 일기를 찾고, 없으면 만든다. isNew면 아무것도 쓰지 않고 닫을 때 지운다. */
export async function openDiary(date: string): Promise<{ id: string; isNew: boolean }> {
  const had = diaryOf(state.notes, date);
  return had ? { id: had.id, isNew: false } : { id: (await addNote(newDiary(state.notes, date))).id, isNew: true };
}

/** 가계부 한 줄을 더하거나 고친다. 적은 말은 메모의 본문이 된다. */
export async function putLedger(id: string | null, ledger: Ledger, memo?: string): Promise<string> {
  const content: JSONContent | undefined = memo === undefined ? undefined : { type: 'doc', content: memo.split('\n').map((t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })) };
  const body = content && { content, text: docText(content) };
  if (!id) {
    // 보관해 두어 Inbox에 나타나지 않게 한다
    const n = await addNote({ title: ledgerTitle(ledger), ledger, archived: true, archivedAt: Date.now(), ...body });
    syncSoon();
    return n.id;
  }
  remember(id);
  await mutate(id, (n) => ({ ...n, ledger, ...(!n.ledger || n.title === ledgerTitle(n.ledger) ? { title: ledgerTitle(ledger) } : {}), ...body, editedAt: Date.now() }));
  return id;
}
