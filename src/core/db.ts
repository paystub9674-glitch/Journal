import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { open, openAll, openBlob, shut, shutBlob, shutting, turn } from './atrest';
import { memoryBase } from './memdb';
import type { Attachment, Note, Sealed } from './model';

export interface Rec {
  id: string;
  note: Note;
  /** 마지막으로 드롭박스와 일치했던 상태. 병합의 기준점 */
  base: Note | null;
  rev: string | null;
  dirty: boolean;
  /** 연결을 끊기 전에 드롭박스와 같았던 내용. 다시 연결했을 때 무엇이 바뀌었는지 이것으로 가린다. */
  was?: Note | null;
  /** 올리기 시작했지만 잘 올라갔는지 답을 받지 못한 글을 줄인 값들(gone.ts의 mark) */
  sent?: string[];
  /** 1차 로그인에 쓰는 방(room/info.ts)에서 가져온 그대로라 이 기기에서 쓴 것이 아닌 글을 줄인 값과, 그 방 */
  lent?: { m: string; room: string };
  /** 드롭박스에서 파일이 기록 없이 없어졌던 메모. 다른 기기가 제 글로 다시 올렸으면 이 글 위에 이어 쓴 것이 아닐 수 있다 */
  torn?: true;
}

export interface FileRec {
  id: string;
  blob: Blob;
  uploaded: boolean;
  /** 브라우저 잠금으로 감싸 둔 파일의 원래 종류. 감싸지 않았으면 없다 */
  sealed?: string;
  /** 마지막으로 연 날. 7.0까지 저장한 파일에는 없다 */
  at?: number;
}

/** 드롭박스 업무위키 폴더에 있는 문서와 기록의 사본 */
export interface WikiFile {
  /** 업무위키 폴더 안의 경로를 소문자로 바꾼 것 */
  key: string;
  /** 업무위키 폴더 안의 경로 */
  path: string;
  rev: string;
  /** 이력 문서는 열어볼 때 받는다 */
  text: string | null;
}

/** 고치기 전의 제목과 본문. 잠겨진 메모는 암호화한 채로 둔다. */
export interface VersionBody {
  title: string;
  content: Note['content'];
  text: string;
  locked: boolean;
  enc: Sealed | null;
  attachments: Attachment[];
  lockedFiles?: string[];
}
export interface Version {
  /** 메모 id와 saved를 이은 것 */
  key: string;
  note: string;
  /** 이 내용이 새 내용으로 바뀐 때. 남겨 두는 기간을 여기서부터 센다. */
  saved: number;
  /** 이 내용을 마지막으로 고친 때 */
  edited: number;
  /** 사진이나 파일이 딸려 있는지 */
  files: boolean;
  uploaded: boolean;
  /** null: 다른 기기가 남긴 것이라 아직 받지 않았다 */
  body: VersionBody | null;
}

/** Drive에서 열어 보느라 이 기기에 받아 둔 파일 */
export interface DriveFile {
  /** 드롭박스 안의 경로를 소문자로 바꾼 것 */
  key: string;
  rev: string;
  size: number;
  /** 마지막으로 열어 본 때 */
  at: number;
  blob: Blob;
  /** 브라우저 잠금으로 감싸 둔 파일의 원래 종류 */
  sealed?: string;
}

interface Schema extends DBSchema {
  notes: { key: string; value: Rec };
  files: { key: string; value: FileRec };
  kv: { key: string; value: unknown };
  wiki: { key: string; value: WikiFile };
  versions: { key: string; value: Version };
  drive: { key: string; value: DriveFile };
  /** 메모 창고가 몇 번 바뀌었고 마지막 몇 번에 무엇이 바뀌었는지 */
  turns: { key: string; value: Turns };
}

type Base = IDBPDatabase<Schema>;
/** 이보다 오래 열리지 않으면 열 수 없는 것으로 본다 */
const OPEN = Number(import.meta.env?.VITE_DB_WAIT ?? 20_000);

/** 이 기기의 저장소를 열지 못했다. slow: 답이 없다, newer: 다른 탭에 더 새로운 Journal이 열려 있다 */
export class StoreError extends Error {
  override name = 'StoreError';
  constructor(readonly why: 'open' | 'slow' | 'newer', cause?: unknown) {
    super(why === 'newer' ? '다른 탭에 더 새로운 Journal이 열려 있습니다. 이 화면을 새로 고쳐 주세요'
      : why === 'slow' ? '이 기기의 저장소가 답하지 않습니다. 다른 탭에 열린 Journal을 닫고 다시 열어 주세요'
      : '이 기기의 저장소를 열지 못했습니다. 저장 공간이 가득 찼거나, 브라우저가 저장을 막고 있을 수 있습니다', cause === undefined ? undefined : { cause });
  }
}

let dbp: Promise<Base> | null = null;
/** 지금 열려 있는 연결 */
let live: Base | null = null;
/** 이 창의 메모리에만 두고 있다 */
let ram = false;
export const inMemory = () => ram;
/** 연결이 끊기거나 열지 못했으면 다음에 부를 때 새로 연다 */
export function db(): Promise<Base> {
  if (dbp) return dbp;
  const mine: Promise<Base> = new Promise((ok, no) => {
    const drop = () => { if (dbp === mine) dbp = live = null; };
    const late = setTimeout(() => { drop(); no(new StoreError('slow')); }, OPEN);
    const fail = (e: unknown) => { clearTimeout(late); drop(); no(new StoreError((e as Error)?.name === 'VersionError' ? 'newer' : 'open', e)); };
    // 저장소를 아예 쓸 수 없는 브라우저에서는 부르자마자 오류가 난다
    void Promise.resolve().then(() => openDB<Schema>('journal', 4, {
      upgrade(d, old) {
        if (old < 1) {
          d.createObjectStore('notes', { keyPath: 'id' });
          d.createObjectStore('files', { keyPath: 'id' });
          d.createObjectStore('kv');
          d.createObjectStore('wiki', { keyPath: 'key' });
        }
        if (old < 2) d.createObjectStore('versions', { keyPath: 'key' });
        if (old < 3) d.createObjectStore('drive', { keyPath: 'key' });
        d.createObjectStore('turns');
      },
      // 다른 탭에 옛 화면이 열려 있어도 새 화면이 멈추지 않게 자리를 비켜 준다
      blocking(_cur, _next, e) {
        (e.target as IDBDatabase).close();
        globalThis.location?.reload();
      },
      // 브라우저가 저장소를 닫았다(메모리나 디스크 문제, 사이트 자료 비우기)
      terminated: drop
    })).then((d) => {
      clearTimeout(late);
      // 이미 포기하고 새로 연 뒤에 늦게 열렸다
      if (dbp !== mine) { d.close(); return no(new StoreError('slow')); }
      ok(live = d);
    }, fail);
  });
  dbp = mine;
  return mine;
}
/** 연결이 끊겨서 난 오류면 그 연결을 버린다. 다음에 부르면 새로 연다. @returns 끊긴 것이었는지 */
export function lose(d: Base, e: unknown): boolean {
  if (nameOf(e) !== 'InvalidStateError') return false;
  try { d.close(); } catch { /* 이미 닫혔다 */ }
  // 여럿이 한꺼번에 끊긴 것을 알아도 새로 연 연결은 건드리지 않는다
  if (live === d) dbp = live = null;
  return true;
}
const nameOf = (e: unknown) => (e as { name?: string } | null)?.name;

/**
 * 브라우저가 되돌린 트랜잭션인지. 화면이 뒤에서 얼어 있으면 끝맺지 못한 트랜잭션이 다른 화면을 막으므로 브라우저가 되돌리고,
 * 녹은 다음에 그 소식(TimeoutError, 딸린 일에는 AbortError)이 온다.
 */
const undone = (e: unknown) => nameOf(e) === 'TimeoutError' || nameOf(e) === 'AbortError';
/**
 * 저장소에 하는 일은 모두 여기를 거친다. 연결이 끊겨 있으면 새로 열어 한 번 더 하고, 브라우저가 되돌렸으면 한 번 더 하고,
 * 공간이 모자라면 언제든 다시 받을 수 있는 Drive 파일을 비우고 한 번 더 한다.
 * 도중에 실패한 트랜잭션은 통째로 없던 일이 되므로 다시 해도 두 번 적히지 않는다.
 */
export async function run<T>(fn: (d: Base) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    const d = await db();
    try {
      return await fn(d);
    } catch (e) {
      // 또 되돌렸으면 까닭을 알 수 있는 말로 바꾼다. 읽고 남은 뒷소식과 헷갈리지 않게 한다(errors.ts의 echo)
      if (i) throw undone(e) ? new StoreError('slow', e) : e;
      if (!undone(e) && !lose(d, e) && !(nameOf(e) === 'QuotaExceededError' && (await relieve(d)))) throw e;
    }
  }
}
const relieve = async (d: Base) => {
  try {
    if (!(await d.count('drive'))) return false;
    await d.clear('drive');
    return true;
  } catch {
    return false;
  }
};
/** 적다가 실패하면 부른 쪽의 기다림이 알린다. 같은 오류를 두 번 알리지 않는다. */
const quiet = <T extends { done: Promise<void> }>(tx: T): T => {
  tx.done.catch(() => {});
  return tx;
};

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return open((await run((d) => d.get('kv', key))) as T | undefined);
}
export async function kvSet(key: string, value: unknown) {
  await run((d) => d.put('kv', shut(value), key));
}
/** 함께 바뀌어야 하는 것을 한꺼번에 적는다. 도중에 꺼져도 하나만 바뀌지 않는다. */
export async function kvSetAll(all: Record<string, unknown>) {
  await run(async (d) => {
    const tx = quiet(d.transaction('kv', 'readwrite'));
    await Promise.all([...Object.entries(all).map(([k, v]) => tx.store.put(shut(v), k)), tx.done]);
  });
}
export async function kvDrop(key: string) {
  await run((d) => d.delete('kv', key));
}
export async function kvUpdate<T>(key: string, fallback: T, fn: (v: T) => T): Promise<T> {
  return run(async (d) => {
    const tx = quiet(d.transaction('kv', 'readwrite'));
    const next = fn(open((await tx.store.get(key)) as T | undefined) ?? fallback);
    await tx.store.put(shut(next), key);
    await tx.done;
    return next;
  });
}

/** 이름이 이렇게 시작하는 것 모두 */
export const kvAll = async <T>(start: string) => openAll((await run((d) => d.getAll('kv', IDBKeyRange.bound(start, `${start}\uffff`)))) as T[]);

/** 구독하는 달력에서 받아 둔 일정 */
export interface FeedRec {
  id: string;
  text: string;
  /** 이 기기가 달력에서 마지막으로 받은 시각. 드롭박스에서 받은 것이면 0 */
  at: number;
  error?: string;
  rev: string | null;
  dirty: boolean;
}
const FEED = 'feed:';
export const getFeed = (id: string) => kvGet<FeedRec>(FEED + id);
export const editFeed = (id: string, fn: (r: FeedRec) => FeedRec) => kvUpdate<FeedRec>(FEED + id, { id, text: '', at: 0, rev: null, dirty: false }, fn);
export const dropFeed = (id: string) => kvDrop(FEED + id);
export const allFeeds = () => kvAll<FeedRec>(FEED);

/* ---------- 메모 ---------- */
/*
 * 동기화 한 번에 모든 메모를 여러 번 훑는다. 그때마다 저장소에서 꺼내면 메모가 많을 때 글자가 늦게 찍히므로, 한 번 읽은 것은 들고 있는다.
 * 메모를 적을 때 같은 트랜잭션 안에서 차례 번호(turns)를 올린다. 들고 있는 것의 번호와 다르면 그 사이 바뀐 메모만 다시 읽으므로,
 * 다른 탭이 고쳤어도 옛것을 보지 않는다. 여기서 받은 것은 고치지 말고 새로 만들어 적는다.
 */
interface Turns {
  /** 이 번호를 처음 매긴 때 붙인 이름. 저장소를 비우고 다시 쓰면 달라진다 */
  of: string;
  n: number;
  /** 마지막 몇 번에 바뀐 메모. null: 너무 많아 적지 않았다 */
  last: (string[] | null)[];
}
const KEPT = 40;
let held: { of: string; n: number; by: Map<string, Rec>; list: Rec[] } | null = null;
/** 저장소와 같은 차례(id 순). 이미 있던 메모만 바뀌었으면 차례도 그대로다 */
const listOf = (by: Map<string, Rec>, was?: Map<string, Rec>) => {
  const list = [...by.values()];
  return was && list.every((r) => was.has(r.id)) ? list : list.sort((a, b) => (a.id < b.id ? -1 : 1));
};
/** 시험할 때만 얼려서, 받은 것을 그대로 고치는 곳이 있으면 바로 드러나게 한다 */
const firm = <T>(v: T): T => {
  if (import.meta.env.MODE !== 'test' || !v || typeof v !== 'object' || Object.isFrozen(v)) return v;
  Object.values(v).forEach(firm);
  return Object.freeze(v);
};

export const allRecs = (): Promise<Rec[]> => run(async (d) => {
  const tx = quiet(d.transaction(['notes', 'turns']));
  const store = tx.objectStore('notes');
  const t = await tx.objectStore('turns').get('notes');
  const [of, n] = [t?.of ?? '', t?.n ?? 0];
  const old = held?.of === of ? held : null;
  if (old?.n === n) return [...old.list];
  const late = old && n > old.n && n - old.n <= t!.last.length ? t!.last.slice(old.n - n) : [null];
  let by: Map<string, Rec>;
  if (late.includes(null)) by = new Map((await openAll(await store.getAll())).map((r) => [r.id, firm(r)]));
  else {
    const ids = [...new Set(late.flatMap((x) => x!))];
    const recs = await Promise.all(ids.map((id) => store.get(id)));
    by = new Map(old!.by);
    ids.forEach((id, i) => (recs[i] ? by.set(id, firm(open(recs[i]!))) : by.delete(id)));
  }
  const list = listOf(by, old?.by);
  // 읽는 사이 더 새것을 들었으면 그대로 둔다
  if (held?.of !== of || held.n < n) held = { of, n, by, list };
  return [...list];
});
export const getRec = async (id: string) => open(await run((d) => d.get('notes', id)));

/** 메모를 적는 일은 모두 여기를 거친다. fn은 적은 것을 돌려준다. null이면 지운 것이다. */
const writeRecs = (fn: (store: { get(id: string): Promise<Rec | undefined>; put(r: Rec): Promise<unknown>; delete(id: string): Promise<void>; keys(): Promise<string[]> }) => Promise<Map<string, Rec | null>>): Promise<void> => run(async (d) => {
  const tx = quiet(d.transaction(['notes', 'turns'], 'readwrite'));
  const store = tx.objectStore('notes');
  const turns = tx.objectStore('turns');
  const wrote = await fn({ get: async (id) => open(await store.get(id)), put: (r) => store.put(shut(r, 'id')), delete: (id) => store.delete(id), keys: () => store.getAllKeys() });
  let [of, n] = ['', 0];
  if (wrote.size) {
    const t = (await turns.get('notes')) ?? { of: crypto.randomUUID(), n: 0, last: [] };
    [of, n] = [t.of, t.n + 1];
    await turns.put({ of, n, last: [...t.last, wrote.size > 200 ? null : [...wrote.keys()]].slice(-KEPT) }, 'notes');
  }
  await tx.done;
  // 바로 앞까지 들고 있었으면 방금 적은 것을 보태 다시 읽지 않는다
  if (!n || held?.of !== of || held.n !== n - 1) return;
  const by = new Map(held.by);
  for (const [id, r] of wrote) if (r) by.set(id, firm(r)); else by.delete(id);
  held = { of, n, by, list: listOf(by, held.by) };
});

/** 한 트랜잭션 안에서 읽고 고친다. 다른 탭이나 동기화 작업이 방금 쓴 값을 덮지 않기 위해서다. */
export async function updateRec(id: string, fn: (r: Rec | undefined) => Rec | null | undefined): Promise<Rec | null> {
  let out: Rec | null = null;
  await writeRecs(async (s) => {
    const cur = await s.get(id);
    const next = fn(cur);
    out = next === undefined ? (cur ?? null) : next;
    if (next === undefined) return new Map();
    await (next ? s.put(next) : s.delete(id));
    return new Map([[id, next]]);
  });
  return out;
}

/** 이 기기에 없는 메모만 더한다. @returns 더한 것 */
export async function addRecs(recs: Rec[]): Promise<Rec[]> {
  let fresh: Rec[] = [];
  await writeRecs(async (s) => {
    const have = new Set(await s.keys());
    fresh = recs.filter((r) => !have.has(r.id));
    await Promise.all(fresh.map(s.put));
    return new Map(fresh.map((r) => [r.id, r]));
  });
  return fresh;
}
/** 여러 메모를 한 트랜잭션에서 고친다. fn이 undefined를 돌려주면 그대로 둔다. */
export const editRecs = (ids: string[], fn: (r: Rec) => Rec | undefined) =>
  writeRecs(async (s) => {
    const wrote = new Map<string, Rec>();
    await Promise.all(ids.map(async (id) => {
      const cur = await s.get(id);
      const next = cur && fn(cur);
      if (!next) return;
      wrote.set(id, next);
      await s.put(next);
    }));
    return wrote;
  });

export const putRecs = (recs: Rec[]) =>
  writeRecs(async (s) => {
    await Promise.all(recs.map(s.put));
    return new Map(recs.map((r) => [r.id, r]));
  });

export async function getFile(id: string): Promise<FileRec | undefined> {
  const f = await run((d) => d.get('files', id));
  return f?.sealed === undefined ? f : { id, uploaded: f.uploaded, at: f.at, blob: await openBlob(f.blob, f.sealed) };
}
/** 오늘 열었다고 적는다 */
export const touchFile = (id: string) => run(async (d) => {
  const tx = quiet(d.transaction('files', 'readwrite'));
  const f = await tx.store.get(id);
  if (f) await tx.store.put({ ...f, at: Date.now() });
  await tx.done;
});
/** 드롭박스에 올렸고 before 뒤로 열지 않은 파일. 언제 열었는지 적혀 있지 않으면 from에 연 것으로 본다. 감싸 둔 파일은 원래 크기를 모른다. */
export const idleFiles = (before: number, from: number): Promise<{ id: string; size: number | null }[]> => run(async (d) => {
  const out: { id: string; size: number | null }[] = [];
  let c = await quiet(d.transaction('files')).store.openCursor();
  while (c) {
    const f = c.value;
    if (f.uploaded && (f.at ?? from) < before) out.push({ id: f.id, size: f.sealed === undefined ? f.blob.size : null });
    c = await c.continue();
  }
  return out;
});
/** 이 창에서 파일을 넣거나 뺀 것을 알린다 */
let told: (id: string, here: boolean) => void = () => {};
export const onFiles = (f: typeof told) => void (told = f);
export const fileKeys = (): Promise<string[]> => run((d) => d.getAllKeys('files'));
export interface FileInfo { id: string; size: number; uploaded: boolean; at?: number; /** 브라우저 잠금으로 감싸 두어 원래 크기와 조금 다르다 */ sealed: boolean }
/** 파일의 내용은 읽지 않고 크기와 날짜만 본다 */
export const allFiles = (): Promise<FileInfo[]> => run(async (d) => {
  const out: FileInfo[] = [];
  let c = await quiet(d.transaction('files')).store.openCursor();
  while (c) {
    const { id, blob, uploaded, at, sealed } = c.value;
    out.push({ id, size: blob.size, uploaded, at, sealed: sealed !== undefined });
    c = await c.continue();
  }
  return out;
});
export const hasFile = async (id: string) => (await run((d) => d.getKey('files', id))) !== undefined;
export const putFile = async (f: FileRec) => {
  const rec: FileRec = { at: Date.now(), ...f, ...(shutting() ? { blob: await shutBlob(f.blob), sealed: f.blob.type } : {}) };
  await run((d) => d.put('files', rec));
  told(f.id, true);
};
export const dropFile = async (id: string) => {
  await run((d) => d.delete('files', id));
  told(id, false);
};
export const pendingFileIds = (): Promise<string[]> => run(async (d) => {
  const out: string[] = [];
  let c = await quiet(d.transaction('files')).store.openCursor();
  while (c) {
    if (!c.value.uploaded) out.push(c.value.id);
    c = await c.continue();
  }
  return out;
});
/** 다시 올리게 한다 */
export const markFilesPending = (which: (id: string) => boolean = () => true): Promise<void> => run(async (d) => {
  const tx = quiet(d.transaction('files', 'readwrite'));
  let c = await tx.store.openCursor();
  while (c) {
    if (c.value.uploaded && which(c.value.id)) await c.update({ ...c.value, uploaded: false });
    c = await c.continue();
  }
  await tx.done;
});

/** note를 주면 그 메모의 것만, 오래된 것부터 */
export const versionsOf = async (note?: string) => openAll(await run((d) => d.getAll('versions', note === undefined ? undefined : IDBKeyRange.bound(`${note}/`, `${note}/\uffff`))));
export async function editVersions(put: Version[], drop: string[] = []) {
  if (!put.length && !drop.length) return;
  await run(async (d) => {
    const tx = quiet(d.transaction('versions', 'readwrite'));
    await Promise.all([...put.map((v) => tx.store.put(shut(v, 'key'))), ...drop.map((k) => tx.store.delete(k)), tx.done]);
  });
}

/** 올렸다고 적는다. @returns 올리는 사이 지워졌으면 false */
export const markVersion = (key: string): Promise<boolean> => run(async (d) => {
  const tx = quiet(d.transaction('versions', 'readwrite'));
  const v = open(await tx.store.get(key));
  if (v) await tx.store.put(shut({ ...v, uploaded: true }, 'key'));
  await tx.done;
  return !!v;
});

export const allWiki = async () => openAll(await run((d) => d.getAll('wiki')));
export const putWiki = async (f: WikiFile) => {
  await run((d) => d.put('wiki', shut(f, 'key')));
};
export const dropWiki = async (key: string) => {
  await run((d) => d.delete('wiki', key));
};
export const clearWiki = async () => {
  await run((d) => d.clear('wiki'));
};

/* ---------- Drive ---------- */
export async function getDriveFile(key: string): Promise<DriveFile | undefined> {
  const f = await run((d) => d.get('drive', key));
  return f?.sealed === undefined ? f : { ...f, blob: await openBlob(f.blob, f.sealed) };
}
/** 받아 둔 파일을 더한다. 모두 합쳐 max를 넘으면 오래 열지 않은 것부터 지운다. */
export async function putDriveFile(f: DriveFile, max: number) {
  if (f.size > max / 2) return;
  const rec = shutting() ? { ...f, blob: await shutBlob(f.blob), sealed: f.blob.type } : f;
  await run((d) => d.put('drive', rec));
  const all = (await driveFiles()).sort((a, b) => b.at - a.at);
  let sum = 0;
  for (const x of all) if ((sum += x.size) > max) await dropDriveFile(x.key);
}
export const touchDriveFile = (key: string) => run(async (d) => {
  const tx = quiet(d.transaction('drive', 'readwrite'));
  const f = await tx.store.get(key);
  if (f) await tx.store.put({ ...f, at: Date.now() });
  await tx.done;
});
export const dropDriveFile = async (key: string) => {
  await run((d) => d.delete('drive', key));
};
/** 내용은 빼고 무엇이 있는지만 */
export const driveFiles = (): Promise<{ key: string; rev: string; size: number; at: number }[]> => run(async (d) => {
  const out: { key: string; rev: string; size: number; at: number }[] = [];
  let c = await quiet(d.transaction('drive')).store.openCursor();
  while (c) {
    const { key, rev, size, at } = c.value;
    out.push({ key, rev, size, at });
    c = await c.continue();
  }
  return out;
});
/** 받아 둔 파일과, lists면 기억해 둔 목록과 쓰다 만 것까지 지운다 */
export async function clearDrive(lists: boolean) {
  await run((d) => d.clear('drive'));
  if (lists) await run((d) => d.delete('kv', IDBKeyRange.bound('drive:', 'drive:\uffff')));
}

/* ---------- 브라우저 잠금 ---------- */
/** 잠금 정보는 암호를 묻기 전에 읽어야 하므로 이것만 감싸지 않는다 */
const LOCK = 'lock';
export const readLock = async <T>() => (await run((d) => d.get('kv', LOCK))) as T | undefined;
export const writeLock = async (v: unknown) => {
  await run((d) => d.put('kv', v, LOCK));
};
export const dropLock = () => kvDrop(LOCK);

/** 이미 적혀 있던 것을 모두 감싸거나 푼다. 도중에 꺼져도 다시 부르면 남은 것만 한다. */
export async function turnAll() {
  const d = await db();
  for (const name of ['notes', 'kv', 'wiki', 'versions'] as const) {
    const keep = name === 'notes' ? 'id' : name === 'kv' ? undefined : 'key';
    let c = await d.transaction(name, 'readwrite').store.openCursor();
    while (c) {
      const next = c.key === LOCK ? undefined : turn(c.value, keep as never);
      if (next !== undefined) await c.update(next as never);
      c = await c.continue();
    }
  }
  for (const name of ['files', 'drive'] as const)
    for (const id of await d.getAllKeys(name)) {
      const f = await d.get(name, id);
      if (!f || (f.sealed !== undefined) === shutting()) continue;
      const blob = shutting() ? await shutBlob(f.blob) : await openBlob(f.blob, f.sealed!);
      const tx = d.transaction(name, 'readwrite');
      const now = await tx.store.get(id);
      // 그 사이 새로 적힌 것은 이미 바뀐 모양이다
      if (now && now.sealed === f.sealed) {
        const { sealed: _, ...rest } = now;
        await tx.store.put((shutting() ? { ...rest, blob, sealed: f.blob.type } : { ...rest, blob }) as never);
      }
      await tx.done;
    }
}

/** 이 브라우저에 둔 것을 모두 지운다 */
export async function wipe() {
  // 열리지 않는 저장소도 지울 수 있어야 한다
  await dbp?.then((d) => d.close(), () => {});
  dbp = live = null;
  held = null;
  if (ram) return newMemory();
  await deleteDB('journal');
}
function newMemory() {
  live = memoryBase() as unknown as Base;
  dbp = Promise.resolve(live);
}
/** 이 브라우저에 있던 것을 지우고, 이제부터 이 창의 메모리에만 둔다. 창을 닫거나 새로 고칠 때까지 되돌릴 수 없다. */
export async function goMemory() {
  await wipe();
  if (ram) return;
  ram = true;
  // 지우는 사이 다른 일이 저장소를 새로 열었을 수 있다
  await dbp?.then((d) => d.close(), () => {});
  held = null;
  newMemory();
}
/** 메모리에 두던 것을 버리고 다시 이 브라우저에 저장한다. 1차 로그인한 화면이 2차 로그인할 때 쓴다 */
export async function goDisk() {
  await wipe();
  ram = false;
  dbp = live = null;
  held = null;
}
