import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Note } from './model';

export interface Rec {
  id: string;
  note: Note;
  /** 마지막으로 드롭박스와 일치했던 상태. 병합의 기준점 */
  base: Note | null;
  rev: string | null;
  dirty: boolean;
}

export interface FileRec {
  id: string;
  blob: Blob;
  uploaded: boolean;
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

interface Schema extends DBSchema {
  notes: { key: string; value: Rec };
  files: { key: string; value: FileRec };
  kv: { key: string; value: unknown };
  wiki: { key: string; value: WikiFile };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

export function db() {
  return (dbp ??= openDB<Schema>('rememo', 2, {
    upgrade(d, from) {
      if (from < 1) {
        d.createObjectStore('notes', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'id' });
        d.createObjectStore('kv');
      }
      if (from < 2) d.createObjectStore('wiki', { keyPath: 'key' });
    },
    // 다른 탭에 옛 화면이 열려 있어도 새 화면이 멈추지 않게 자리를 비켜 준다
    blocking(_cur, _next, e) {
      (e.target as IDBDatabase).close();
      globalThis.location?.reload();
    }
  }));
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('kv', key)) as T | undefined;
}
export async function kvSet(key: string, value: unknown) {
  await (await db()).put('kv', value, key);
}
export async function kvUpdate<T>(key: string, fallback: T, fn: (v: T) => T): Promise<T> {
  const tx = (await db()).transaction('kv', 'readwrite');
  const next = fn(((await tx.store.get(key)) as T | undefined) ?? fallback);
  await tx.store.put(next, key);
  await tx.done;
  return next;
}

export const allRecs = async () => (await db()).getAll('notes');
export const getRec = async (id: string) => (await db()).get('notes', id);

/** 한 트랜잭션 안에서 읽고 고친다. 다른 탭이나 동기화 작업이 방금 쓴 값을 덮지 않기 위해서다. */
export async function updateRec(id: string, fn: (r: Rec | undefined) => Rec | null | undefined): Promise<Rec | null> {
  const tx = (await db()).transaction('notes', 'readwrite');
  const cur = await tx.store.get(id);
  const next = fn(cur);
  if (next === null) await tx.store.delete(id);
  else if (next !== undefined) await tx.store.put(next);
  await tx.done;
  return next === undefined ? (cur ?? null) : next;
}

export async function putRecs(recs: Rec[]) {
  const tx = (await db()).transaction('notes', 'readwrite');
  await Promise.all([...recs.map((r) => tx.store.put(r)), tx.done]);
}

export const getFile = async (id: string) => (await db()).get('files', id);
export const putFile = async (f: FileRec) => {
  await (await db()).put('files', f);
};
export const dropFile = async (id: string) => {
  await (await db()).delete('files', id);
};
export async function pendingFileIds(): Promise<string[]> {
  const out: string[] = [];
  let c = await (await db()).transaction('files').store.openCursor();
  while (c) {
    if (!c.value.uploaded) out.push(c.value.id);
    c = await c.continue();
  }
  return out;
}
export async function markFilesPending() {
  const tx = (await db()).transaction('files', 'readwrite');
  let c = await tx.store.openCursor();
  while (c) {
    await c.update({ ...c.value, uploaded: false });
    c = await c.continue();
  }
  await tx.done;
}

export const allWiki = async () => (await db()).getAll('wiki');
export const putWiki = async (f: WikiFile) => {
  await (await db()).put('wiki', f);
};
export const dropWiki = async (key: string) => {
  await (await db()).delete('wiki', key);
};
export const clearWiki = async () => {
  await (await db()).clear('wiki');
};
