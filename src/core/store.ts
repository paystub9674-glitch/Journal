import type { JSONContent } from '@tiptap/core';
import { useSyncExternalStore } from 'react';
import { allRecs, allWiki, dropFile, getFile, kvGet, kvSet, markFilesPending, putFile, putRecs, updateRec, type Rec, type WikiFile } from './db';
import { AuthLostError, Dropbox, type Auth } from './dropbox';
import {
  docAttachmentIds, docText, emptyMeta, fileIdsOf, isBlank, newNote, PAPER, uid, type Attachment, type ColorId, type Derived, type Meta, type Note
} from './model';
import { isNative, Native, nativeAuth, nativeItems } from './native';
import { nextDue, settle } from './reminders';
import { editMeta, filePath, forgetRemote, loadMeta, notePath, queueDelete, syncOnce } from './sync';
import { changePassword, createVault, openVault, seal, sealBlob, unseal, unsealBlob } from './vault';
import { fetchWiki, INBOX, saveWiki, WIKI } from './wiki';

export type ViewMode = 'cards' | 'list' | 'split';
export type SortKey = 'edited' | 'created' | 'title';
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  view: ViewMode;
  sort: SortKey;
  theme: Theme;
  /** 드래그로 분류하는 방법 등 안내를 닫았는지 */
  hintSeen: boolean;
}
const DEFAULTS: Settings = { view: 'cards', sort: 'edited', theme: 'system', hintSeen: false };

export interface SyncState {
  status: 'off' | 'idle' | 'busy' | 'offline' | 'error' | 'lost';
  at: number | null;
  message: string;
}

export interface State {
  ready: boolean;
  notes: Note[];
  meta: Meta;
  settings: Settings;
  auth: Auth | null;
  sync: SyncState;
  unlocked: boolean;
  wiki: {
    /** null: 아직 확인하지 못함, false: 드롭박스에 업무위키 폴더가 없음 */
    found: boolean | null;
    files: WikiFile[];
  };
}

let state: State = {
  ready: false,
  notes: [],
  meta: emptyMeta(),
  settings: DEFAULTS,
  auth: null,
  sync: { status: 'off', at: null, message: '' },
  unlocked: false,
  wiki: { found: null, files: [] }
};
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
export const getState = () => state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => sel(state)
  );
}

/* ---------- 알림 메시지 ---------- */
export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
let toastFn: (t: Omit<Toast, 'id'>) => void = () => {};
export const onToast = (f: typeof toastFn) => (toastFn = f);
export const toast = (text: string, action?: Toast['action']) => toastFn({ text, action });

/* ---------- 탭 사이 공유 ---------- */
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('rememo');
channel?.addEventListener('message', (e) => void (e.data === 'wiki' ? loadWiki() : reload()));
const announce = () => channel?.postMessage(1);

async function loadWiki() {
  const [files, found] = await Promise.all([allWiki(), kvGet<boolean | null>('wikiFound')]);
  set({ wiki: { found: found ?? null, files } });
}

/** 진행 중인 쓰기의 수와, 쓰기가 시작되거나 끝날 때마다 올라가는 번호 */
let writes = 0;
let version = 0;
async function writing<T>(fn: () => Promise<T>): Promise<T> {
  writes++;
  version++;
  try {
    return await fn();
  } finally {
    writes--;
    version++;
  }
}

/**
 * 저장소에서 화면 상태를 다시 읽는다. 읽는 사이에 쓰기가 끼어들었으면 읽은 값이 이미 옛것이므로
 * 버리고 다시 읽는다. 그러지 않으면 방금 입력한 글이 화면에서 되돌아간다.
 */
async function reload() {
  for (;;) {
    const v = version;
    const [recs, meta] = await Promise.all([allRecs(), loadMeta()]);
    if (v === version && !writes) {
      set({ notes: recs.map((r) => r.note), meta: meta.meta });
      return armTimer();
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

/* ---------- 메모 고치기 ---------- */
const findNote = (id: string) => state.notes.find((n) => n.id === id);

/** 화면에는 바로 반영하고, 저장은 데이터베이스의 최신 값 위에 덧씌운다 */
async function mutate(id: string, fn: (n: Note) => Note, stamp = true): Promise<void> {
  const now = Date.now();
  const apply = (n: Note) => {
    const x = fn(n);
    return stamp ? { ...x, updatedAt: now } : x;
  };
  await writing(async () => {
    set({ notes: state.notes.map((n) => (n.id === id ? apply(n) : n)) });
    const rec = await updateRec(id, (r) => r && { ...r, note: apply(r.note), dirty: true });
    // 뒤이어 시작된 쓰기가 있으면 화면은 이미 더 새로운 상태다. 마지막 쓰기가 최종 값을 반영한다.
    if (rec && writes === 1) set({ notes: state.notes.map((n) => (n.id === id ? rec.note : n)) });
  });
  announce();
  armTimer();
  pushNativeSoon();
  syncSoon();
}

export async function addNote(init: Partial<Note> = {}): Promise<Note> {
  const note = newNote(init);
  await writing(async () => {
    set({ notes: [note, ...state.notes] });
    await updateRec(note.id, () => ({ id: note.id, note, base: null, rev: null, dirty: true }));
  });
  announce();
  return note;
}

export async function addNotes(notes: Note[]) {
  await putRecs(notes.map((note): Rec => ({ id: note.id, note, base: null, rev: null, dirty: true })));
  await reload();
  announce();
  syncSoon();
}

export const patchNotes = (ids: string[], p: Partial<Note>) => Promise.all(ids.map((id) => mutate(id, (n) => ({ ...n, ...p }))));

export const setTitle = (id: string, title: string) => mutate(id, (n) => ({ ...n, title, editedAt: Date.now() }));

export async function setContent(id: string, content: JSONContent) {
  const text = docText(content);
  const n = findNote(id);
  if (!n) return;
  if (n.locked) {
    if (!key) return;
    const enc = await seal(key, { content, text });
    return mutate(id, (x) => ({ ...x, enc, content: null, text: '', editedAt: Date.now() }));
  }
  return mutate(id, (x) => ({ ...x, content, text, editedAt: Date.now() }));
}

/** 입력을 저장하기 직전에 다른 기기의 수정이 들어와 있으면, 덮어쓰기 전에 사본으로 남긴다 */
export const forkCopy = (n: Note) =>
  addNote({ ...n, id: uid(), title: `${n.title || '제목 없음'} (겹친 수정본)`, reminder: null, snoozeAt: null, firedAt: null, record: null });

export const setColor = (ids: string[], color: ColorId) => patchNotes(ids, { color });
export const setPinned = (ids: string[], pinned: boolean) =>
  patchNotes(ids, pinned ? { pinned, archived: false, archivedAt: null } : { pinned });

export async function moveToFolder(ids: string[], folderId: string | null) {
  const before = ids.map((id) => [id, findNote(id)?.folderId ?? null] as const);
  await patchNotes(ids, { folderId });
  const name = state.meta.folders.find((f) => f.id === folderId)?.name;
  toast(name ? `'${name}' 폴더로 옮겼습니다` : '폴더에서 뺐습니다', {
    label: '되돌리기',
    run: () => before.forEach(([id, f]) => void patchNotes([id], { folderId: f }))
  });
}

export async function setArchived(ids: string[], archived: boolean) {
  await patchNotes(
    ids,
    archived ? { archived, archivedAt: Date.now(), pinned: false, firedAt: null } : { archived, archivedAt: null }
  );
  const withReminder = archived && ids.some((id) => findNote(id) && nextDue(findNote(id)!) !== null);
  toast(archived ? (withReminder ? '보관했습니다. 알림이 울리면 다시 나타납니다' : '보관했습니다') : '보관함에서 꺼냈습니다', {
    label: '되돌리기',
    run: () => void patchNotes(ids, archived ? { archived: false, archivedAt: null } : { archived: true, archivedAt: Date.now() })
  });
}

export async function setTrashed(ids: string[], trashed: boolean) {
  await patchNotes(ids, { trashed, trashedAt: trashed ? Date.now() : null, ...(trashed ? { firedAt: null } : {}) });
  toast(trashed ? '휴지통으로 옮겼습니다' : '메모를 되살렸습니다', {
    label: '되돌리기',
    run: () => void patchNotes(ids, { trashed: !trashed, trashedAt: trashed ? null : Date.now() })
  });
}

export async function deleteForever(ids: string[]) {
  const gone = state.notes.filter((n) => ids.includes(n.id));
  await writing(async () => {
    set({ notes: state.notes.filter((n) => !ids.includes(n.id)) });
    const paths: string[] = [];
    for (const n of gone) {
      await updateRec(n.id, () => null);
      paths.push(notePath(n.id));
      paths.push(...(await releaseFiles(n.attachments.flatMap(fileIdsOf))));
      // 아직 정리되지 않은 업무 기록도 함께 거둔다. 여러 메모를 묶은 파일이면 남긴다.
      const file = n.record?.file;
      if (file && !state.notes.some((x) => x.record?.file === file)) paths.push(`${WIKI}/${INBOX}${file}.md`);
    }
    await queueDelete(paths);
  });
  announce();
  pushNativeSoon();
  syncSoon();
}

/** 다른 메모(겹친 수정본 등)가 아직 쓰는 첨부는 남긴다 */
async function releaseFiles(ids: string[]): Promise<string[]> {
  const used = new Set(state.notes.flatMap((n) => n.attachments.flatMap(fileIdsOf)));
  const free = ids.filter((id) => !used.has(id));
  for (const id of free) await dropFile(id);
  return free.map(filePath);
}

/** 편집을 마칠 때: 빈 메모는 지우고, 본문에서 빠진 첨부를 정리한다 */
export async function finishEditing(id: string, isNew: boolean) {
  const n = findNote(id);
  if (!n) return;
  const doc = n.locked ? (key && n.enc ? (await unseal(key, n.enc)).content : undefined) : n.content;
  if (doc === undefined) return;
  const used = docAttachmentIds(doc);
  // 넣었다가 뺀 첨부만 남은 새 메모도 빈 메모다
  if (isNew && isBlank({ ...n, attachments: n.attachments.filter((a) => used.has(a.id)) })) return deleteForever([id]);
  const extra = n.attachments.filter((a) => !used.has(a.id));
  if (!extra.length) return;
  await mutate(id, (x) => ({ ...x, attachments: x.attachments.filter((a) => used.has(a.id)) }));
  await queueDelete(await releaseFiles(extra.flatMap(fileIdsOf)));
}

/* ---------- 알림 ---------- */
export const setReminder = (id: string, at: number, repeat: NonNullable<Note['reminder']>['repeat']) =>
  mutate(id, (n) => ({ ...n, reminder: { start: at, at, repeat }, snoozeAt: null, firedAt: null }));
export const clearReminder = (id: string) => mutate(id, (n) => ({ ...n, reminder: null, snoozeAt: null, firedAt: null }));
export const acknowledge = (id: string) => mutate(id, (n) => ({ ...n, firedAt: null }));
export const snooze = (id: string, at: number) => mutate(id, (n) => ({ ...n, firedAt: null, snoozeAt: at }));

let timer: ReturnType<typeof setTimeout> | undefined;
function armTimer() {
  clearTimeout(timer);
  const due = Math.min(...state.notes.map((n) => nextDue(n) ?? Infinity));
  if (due === Infinity) return;
  // 절전에서 깨어났을 때 늦지 않도록 최대 30초마다 다시 확인한다
  timer = setTimeout(() => void settleAll(), Math.min(Math.max(due - Date.now(), 0), 30_000));
}

let onFired: (notes: Note[]) => void = () => {};
export const setFiredHandler = (f: typeof onFired) => (onFired = f);

async function settleAll() {
  const now = Date.now();
  const due = state.notes.filter((n) => settle(n, now));
  for (const n of due) await mutate(n.id, (x) => settle(x, now) ?? x, false);
  armTimer();
  if (due.length) onFired(due.map((n) => findNote(n.id)!).filter(Boolean));
}

let nativeTimer: ReturnType<typeof setTimeout> | undefined;
function pushNativeSoon() {
  if (!isNative) return;
  clearTimeout(nativeTimer);
  nativeTimer = setTimeout(async () => {
    const [recs, cursor] = await Promise.all([allRecs(), kvGet<string | null>('cursor')]);
    await Native.setAll({
      items: nativeItems(recs.map((r) => r.note)),
      dirty: recs.filter((r) => r.dirty).map((r) => r.id),
      cursor: cursor ?? null
    });
  }, 200);
}

let openHandler: (id: string) => void = () => {};
export const setOpenHandler = (f: typeof openHandler) => (openHandler = f);

/** 알림창에서 누른 '확인', '1시간 뒤'와 알림을 눌러 연 메모를 가져온다 */
async function takeNativeActions() {
  if (!isNative) return;
  const { actions, openId } = await Native.takeActions();
  await settleAll();
  for (const a of actions) {
    if (!findNote(a.id)) continue;
    if (a.type === 'done') await mutate(a.id, (n) => ((n.firedAt ?? 0) <= a.at ? { ...n, firedAt: null } : n));
    else await snooze(a.id, a.at);
  }
  if (actions.length) await settleAll();
  if (openId) openHandler(openId);
}

/* ---------- 폴더와 태그 ---------- */
async function changeMeta(fn: (m: Meta) => Meta) {
  await writing(async () => {
    const r = await editMeta(fn);
    set({ meta: r.meta });
  });
  announce();
  syncSoon();
}

export async function addFolder(name: string, parentId: string | null): Promise<string> {
  const id = uid();
  await changeMeta((m) => ({ ...m, folders: [...m.folders, { id, name: name.trim(), parentId, updatedAt: Date.now() }] }));
  return id;
}
const editFolder = (id: string, p: Partial<Meta['folders'][number]>) =>
  changeMeta((m) => ({ ...m, folders: m.folders.map((f) => (f.id === id ? { ...f, ...p, updatedAt: Date.now() } : f)) }));
export const renameFolder = (id: string, name: string) => editFolder(id, { name: name.trim() });

/** 자기 자신이나 하위 폴더 안으로는 옮길 수 없다 */
export function canNest(folders: Meta['folders'], id: string, into: string | null): boolean {
  for (let p = into; p; p = folders.find((f) => f.id === p)?.parentId ?? null) if (p === id) return false;
  return true;
}
export async function nestFolder(id: string, parentId: string | null) {
  if (canNest(state.meta.folders, id, parentId)) await editFolder(id, { parentId });
}
/** 폴더를 지워도 메모는 지우지 않는다. 안의 메모와 하위 폴더는 한 단계 위로 올라간다. */
export async function removeFolder(id: string) {
  const parent = state.meta.folders.find((f) => f.id === id)?.parentId ?? null;
  await patchNotes(state.notes.filter((n) => n.folderId === id).map((n) => n.id), { folderId: parent });
  await changeMeta((m) => ({
    ...m,
    folders: m.folders.map((f) =>
      f.id === id ? { ...f, deleted: true, updatedAt: Date.now() }
      : f.parentId === id ? { ...f, parentId: parent, updatedAt: Date.now() }
      : f
    )
  }));
}

export async function addTag(name: string): Promise<string> {
  const clean = name.trim().replace(/^#/, '');
  const have = state.meta.tags.find((t) => !t.deleted && t.name.toLowerCase() === clean.toLowerCase());
  if (have) return have.id;
  const id = uid();
  await changeMeta((m) => ({ ...m, tags: [...m.tags, { id, name: clean, updatedAt: Date.now() }] }));
  return id;
}
export const renameTag = (id: string, name: string) =>
  changeMeta((m) => ({ ...m, tags: m.tags.map((t) => (t.id === id ? { ...t, name: name.trim(), updatedAt: Date.now() } : t)) }));
export async function removeTag(id: string) {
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

/* ---------- 첨부 ---------- */
const extOf = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1].toLowerCase() ?? 'bin';

export async function attach(noteId: string, blob: Blob, name: string): Promise<Attachment> {
  const n = findNote(noteId);
  const locked = !!n?.locked;
  if (locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const a: Attachment = {
    id: `${uid()}.${extOf(name)}`,
    name,
    mime: blob.type || 'application/octet-stream',
    size: blob.size,
    ...(locked ? { enc: true } : {})
  };
  await putFile({ id: a.id, blob: locked ? await sealBlob(key!, blob) : blob, uploaded: false });
  await mutate(noteId, (x) => ({ ...x, attachments: [...x.attachments, a] }));
  return a;
}

/** 파일 없이 필기만 하는 종이를 붙인다 */
export async function addPaper(noteId: string): Promise<Attachment> {
  const a: Attachment = { id: `${uid()}.paper`, name: '필기', mime: PAPER, size: 0, ...(findNote(noteId)?.locked ? { enc: true } : {}) };
  await mutate(noteId, (x) => ({ ...x, attachments: [...x.attachments, a] }));
  return a;
}

/** 필기를 새 파일로 저장하고 첨부에 연결한다. ink가 null이면 필기를 뺀다. */
export async function saveInk(noteId: string, attId: string, ink: Blob | null): Promise<void> {
  const a = findNote(noteId)?.attachments.find((x) => x.id === attId);
  if (!a) throw new Error('메모에서 빠진 첨부라 필기를 저장하지 못했습니다');
  if (a.enc && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const id = ink ? `${uid()}.ink` : undefined;
  if (ink && id) await putFile({ id, blob: a.enc ? await sealBlob(key!, ink) : ink, uploaded: false });
  await mutate(noteId, (n) => ({
    ...n,
    editedAt: Date.now(),
    attachments: n.attachments.map((x) => {
      if (x.id !== attId) return x;
      const { ink: _old, ...rest } = x;
      return id ? { ...rest, ink: id } : rest;
    })
  }));
  if (a.ink) await queueDelete(await releaseFiles([a.ink]));
}
export async function readInk(a: Attachment): Promise<string | null> {
  if (!a.ink) return null;
  const raw = await rawFile(a.ink);
  if (!a.enc) return raw.text();
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return (await unsealBlob(key, raw, 'application/json')).text();
}

/** 첨부에서 읽어낸 것을 적는다. 사용자가 고친 것이 아니므로 고친 시각은 바꾸지 않는다. */
export async function setDerived(noteId: string, attId: string, p: Partial<Derived>) {
  const n = findNote(noteId);
  if (!n || n.locked || !n.attachments.some((a) => a.id === attId)) return;
  await mutate(noteId, (x) => (x.locked ? x : { ...x, derived: { ...x.derived, [attId]: { ...x.derived?.[attId], ...p, at: Date.now() } } }), false);
}

/** 이 첨부를 인터넷 없이 바로 읽을 수 있는지 */
export const hasFile = async (id: string) => !!(await getFile(id));

const inflight = new Map<string, Promise<Blob>>();
async function rawFile(id: string): Promise<Blob> {
  const f = await getFile(id);
  if (f) return f.blob;
  if (!dbx) throw new Error('이 첨부는 아직 이 기기에 없습니다. 드롭박스에 연결되면 받아옵니다');
  let p = inflight.get(id);
  if (!p) {
    p = dbx.download(filePath(id)).then(async ({ blob }) => {
      await putFile({ id, blob, uploaded: true });
      return blob;
    });
    inflight.set(id, p);
    void p.catch(() => {}).finally(() => inflight.delete(id));
  }
  return p;
}
export async function readAttachment(a: Attachment): Promise<Blob> {
  const raw = await rawFile(a.id);
  if (!a.enc) return raw.type === a.mime ? raw : new Blob([raw], { type: a.mime });
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return unsealBlob(key, raw, a.mime);
}

/* ---------- 메모 잠금 ---------- */
let key: CryptoKey | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
const IDLE_MS = 5 * 60_000;

function setKey(k: CryptoKey | null) {
  key = k;
  set({ unlocked: !!k });
  touchVault();
}
export const lockNow = () => setKey(null);
/** 5분 동안 아무 조작이 없으면 다시 잠근다 */
export function touchVault() {
  clearTimeout(idle);
  if (key) idle = setTimeout(lockNow, IDLE_MS);
}

export async function setupVault(password: string) {
  // 다른 기기에서 이미 만든 비밀번호가 있으면 그것을 써야 하므로 먼저 확인한다
  if (state.auth) {
    await syncNow();
    if (state.sync.status !== 'idle') throw new Error('드롭박스와 동기화된 상태에서만 잠금 비밀번호를 만들 수 있습니다');
    if (state.meta.vault) throw new Error('다른 기기에서 만든 잠금 비밀번호가 있습니다. 그 비밀번호를 입력해 주세요');
  }
  const v = await createVault(password);
  await changeMeta((m) => ({ ...m, vault: v.vault }));
  setKey(v.key);
  await syncNow();
}
export async function unlockVault(password: string): Promise<boolean> {
  const k = state.meta.vault && (await openVault(state.meta.vault, password));
  if (k) setKey(k);
  return !!k;
}
export async function changeVaultPassword(oldPw: string, newPw: string): Promise<boolean> {
  const v = state.meta.vault && (await changePassword(state.meta.vault, oldPw, newPw));
  if (v) await changeMeta((m) => ({ ...m, vault: v }));
  return !!v;
}
export async function readSecret(n: Note): Promise<JSONContent | null> {
  if (!key || !n.enc) return null;
  return (await unseal(key, n.enc)).content;
}

const swapIds = (doc: JSONContent | null, map: Map<string, string>): JSONContent | null =>
  doc && {
    ...doc,
    ...(doc.attrs
      ? { attrs: Object.fromEntries(Object.entries(doc.attrs).map(([k, v]) => [k, typeof v === 'string' ? (map.get(v) ?? v) : v])) }
      : {}),
    ...(doc.content ? { content: doc.content.map((c) => swapIds(c, map)!) } : {})
  };

/** 본문과 첨부를 모두 다시 쓴다. 첨부는 새 이름으로 저장하고 원래 파일은 지운다. */
export async function setLocked(id: string, locked: boolean) {
  const n = findNote(id);
  if (!n || n.locked === locked) return;
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  const k = key;
  const body = n.locked ? await unseal(k, n.enc!) : { content: n.content, text: n.text };
  const ids = new Map<string, string>();
  const attachments: Attachment[] = [];
  const store = async (ext: string, plain: Blob) => {
    const id = `${uid()}.${ext}`;
    await putFile({ id, blob: locked ? await sealBlob(k, plain) : plain, uploaded: false });
    return id;
  };
  for (const a of n.attachments) {
    const { enc: _drop, ink: _ink, ...rest } = a;
    const strokes = await readInk(a);
    const b: Attachment = {
      ...rest,
      id: a.mime === PAPER ? `${uid()}.paper` : await store(extOf(a.name), await readAttachment(a)),
      ...(strokes !== null ? { ink: await store('ink', new Blob([strokes])) } : {}),
      ...(locked ? { enc: true } : {})
    };
    ids.set(a.id, b.id);
    attachments.push(b);
  }
  const content = swapIds(body.content, ids);
  const enc = locked ? await seal(k, { content, text: body.text }) : null;
  await mutate(id, (x) => ({
    ...x,
    locked,
    enc,
    content: locked ? null : content,
    text: locked ? '' : body.text,
    attachments,
    // 읽어낸 글자와 미리보기는 잠그면 버리고, 잠금을 풀면 다시 만든다
    derived: undefined,
    editedAt: Date.now()
  }));
  await queueDelete(await releaseFiles(n.attachments.flatMap(fileIdsOf)));
}

/* ---------- 설정 ---------- */
export async function setSettings(p: Partial<Settings>) {
  set({ settings: { ...state.settings, ...p } });
  await kvSet('settings', state.settings);
}

/* ---------- 동기화 ---------- */
let dbx: Dropbox | null = null;
let running: Promise<void> | null = null;
let again = false;
let soon: ReturnType<typeof setTimeout> | undefined;

export async function connect(auth: Auth) {
  await kvSet('auth', auth);
  dbx = new Dropbox(auth);
  set({ auth, sync: { status: 'busy', at: null, message: '' } });
  if (isNative) await nativeAuth(auth);
  await syncNow();
}

export async function disconnect() {
  clearTimeout(soon);
  await running;
  const old = dbx;
  dbx = null;
  await kvSet('auth', null);
  // 인터넷이 없어도 이 기기에서는 바로 끊는다
  const revoked = await Promise.race([
    old?.revoke().then(() => true, (e) => e instanceof AuthLostError) ?? true,
    new Promise<boolean>((r) => setTimeout(r, 8000, false))
  ]);
  await forgetRemote();
  await markFilesPending();
  if (isNative) await nativeAuth(null);
  await loadWiki();
  set({ auth: null, sync: { status: 'off', at: null, message: '' } });
  toast(revoked ? '드롭박스 연결을 끊었습니다' : '이 기기에서 연결을 끊었습니다. 접근 권한까지 없애려면 드롭박스 홈페이지의 설정 > 연결된 앱에서 리메모를 해제해 주세요');
}

function syncSoon() {
  if (!dbx) return;
  clearTimeout(soon);
  soon = setTimeout(() => void syncNow(), 2000);
}

let flushRecords = false;
/** all: 방금 쓴 메모까지 기다리지 않고 업무 기록으로 내보낸다 */
export function syncNow(all = false): Promise<void> {
  if (!dbx) return Promise.resolve();
  flushRecords ||= all;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runSync();
      } while (again && state.sync.status === 'idle');
    } finally {
      running = null;
    }
  })();
  return running;
}

/** 새로 받은 첨부에서 글자를 읽는 일 등, 동기화가 끝난 뒤 이어서 할 일 */
let onSynced: () => void = () => {};
export const setSyncedHandler = (f: () => void) => (onSynced = f);

async function runSync() {
  const client = dbx;
  if (!client) return;
  clearTimeout(soon);
  set({ sync: { ...state.sync, status: 'busy', message: '' } });
  try {
    // 탭을 여러 개 열어도 동기화는 한 번에 하나만 한다
    const locks = globalThis.navigator?.locks;
    const all = flushRecords;
    flushRecords = false;
    const wiki = locks ? await locks.request('rememo-sync', () => syncOnce(client, all)) : await syncOnce(client, all);
    await reload();
    announce();
    if (wiki) {
      await loadWiki();
      channel?.postMessage('wiki');
    }
    await settleAll();
    pushNativeSoon();
    set({ sync: { status: 'idle', at: Date.now(), message: '' } });
    onSynced();
  } catch (e) {
    await Promise.all([reload(), loadWiki()]);
    const message = e instanceof Error ? e.message : String(e);
    const status = e instanceof AuthLostError ? 'lost' : e instanceof TypeError ? 'offline' : 'error';
    set({ sync: { ...state.sync, status, message } });
  }
}

/* ---------- 업무위키 ---------- */
const online = () => {
  if (!dbx) throw new Error('드롭박스에 연결되어 있어야 합니다');
  return dbx;
};
export async function openWiki(f: WikiFile): Promise<string> {
  const text = await (f.text !== null ? f.text : fetchWiki(online(), f));
  if (f.text === null) await loadWiki();
  return text;
}
export async function editWiki(f: WikiFile, text: string) {
  await saveWiki(online(), f, text);
  await loadWiki();
  channel?.postMessage('wiki');
  syncSoon();
}

/* ---------- 시작 ---------- */
export async function init() {
  const [settings, auth] = await Promise.all([kvGet<Settings>('settings'), kvGet<Auth>('auth')]);
  set({ settings: { ...DEFAULTS, ...settings }, auth: auth ?? null });
  await Promise.all([reload(), loadWiki()]);
  await settleAll();
  await takeNativeActions();
  set({ ready: true });
  void navigator.storage?.persist?.();
  if (auth) {
    dbx = new Dropbox(auth);
    if (isNative) await nativeAuth(auth);
    void syncNow();
  }
  pushNativeSoon();

  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => {
    if (visible()) {
      void settleAll();
      void takeNativeActions();
    }
    // 화면을 떠날 때도 남은 변경을 바로 올린다
    void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
  setInterval(() => visible() && void syncNow(), 25_000);
  if (isNative) await Native.addListener('wake', () => void takeNativeActions());
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, touchVault, { passive: true });
}

