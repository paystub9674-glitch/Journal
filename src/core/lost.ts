import { kvGet } from './db';
import { DbxError, pool, type Dropbox } from './dropbox';
import { allLost, loadGone } from './gone';
import type { Safe } from './keys';
import { isBlank, type Note } from './model';
import { boxOf } from './move';
import { SafeBox } from './safe';
import { fixNote } from './shape';

/*
 * 사라진 메모 찾기. 드롭박스는 지운 파일을 30일(요금제에 따라 180일) 동안 남겨 둔다.
 * 거기서 메모 파일의 마지막 판을 읽어 보여 주고, 고른 것을 되살린다. 다른 기기 때문에 이 기기에서 없어진 메모는 이 기기에도 남아 있다.
 */
const NOTES = '/journal/notes';
export interface Found {
  id: string;
  note: Note;
  /** 지운 때. 모르면 0 */
  at: number;
  /** 지운 기기의 이름표 */
  by?: string;
}
const missing = (e: unknown) => e instanceof DbxError && e.status === 409;

/** 암호화하거나 끄기 전에 쓰던 자리. 그때 지운 것은 거기에 남아 있다 */
async function before(dbx: Dropbox): Promise<Dropbox | null> {
  if (dbx instanceof SafeBox) return dbx.place.only ? null : dbx.bare;
  const s = await kvGet<Safe | null>('safeWas');
  return s ? boxOf(dbx.auth, s) : null;
}

/** 지운 파일을 제자리에 되살린다. @returns 더 남아 있지 않으면 false */
export async function undelete(dbx: Dropbox, path: string): Promise<boolean> {
  try {
    const { entries, gone } = await dbx.revisions(path, 1);
    if (gone === null) return true;
    if (entries.length) {
      await dbx.restore(path, entries[0].rev!);
      return true;
    }
  } catch (e) {
    if (!missing(e)) throw e;
  }
  const old = await before(dbx);
  if (!old) return false;
  try {
    const { entries } = await old.revisions(path, 1);
    if (!entries.length) return false;
    await dbx.put(path, await old.past(path, entries[0].rev!), { mode: 'add' });
    return true;
  } catch (e) {
    if (!missing(e)) throw e;
    return false;
  }
}

/** 지난 판의 내용을 읽는다 */
async function readRev(dbx: Dropbox, id: string, rev: string): Promise<Note | null> {
  let text: string;
  try {
    text = await (await dbx.download(`rev:${rev}`)).blob.text();
  } catch (e) {
    if (!missing(e)) throw e;
    // 판 번호만으로 읽을 수 없으면 잠시 다른 자리에 되살려 읽는다
    const path = `/journal/found/${id}.json`;
    await dbx.restore(path, rev);
    text = await (await dbx.download(path)).blob.text();
    await dbx.remove(path);
  }
  try {
    return fixNote(JSON.parse(text));
  } catch {
    return null;
  }
}

/** 지운 메모 파일의 마지막 글. 남겨 두는 기간이 지났거나, 새 메모를 열었다가 그냥 닫은 빈 메모면 null */
async function lastOf(box: Dropbox, id: string): Promise<Found | null> {
  try {
    const r = await box.revisions(`${NOTES}/${id}.json`, 1);
    const note = r.gone !== null && r.entries[0]?.rev ? await readRev(box, id, r.entries[0].rev) : null;
    return note && !isBlank(note) ? { id, note, at: r.gone || 0 } : null;
  } catch (e) {
    if (!missing(e)) throw e;
    return null;
  }
}
/** 없어진 메모 하나의 글을 드롭박스에서 찾는다 */
export async function findOne(dbx: Dropbox, id: string): Promise<Note | null> {
  for (const box of [dbx, await before(dbx)]) {
    const f = box && (await lastOf(box, id));
    if (f) return f.note;
  }
  return null;
}

/**
 * @param have 지금 있는 메모
 * @param on 찾는 대로 부른다. done은 살펴본 수
 */
export async function findLost(dbx: Dropbox | null, have: Set<string>, on: (f: Found | null, done: number, all: number) => void, signal?: AbortSignal): Promise<void> {
  const { gone } = await loadGone();
  const here = (await allLost()).filter((l) => !have.has(l.id) && !isBlank(l.note));
  const seen = new Set(here.map((l) => l.id));
  const list: { id: string; box: Dropbox }[] = [];
  for (const box of [dbx, dbx && (await before(dbx))]) {
    if (!box) continue;
    for (const e of await box.deleted(NOTES).catch((x) => { if (missing(x)) return []; throw x; })) {
      const id = /\/([^/]+)\.json$/.exec(e.path_lower)?.[1];
      if (!id || have.has(id) || seen.has(id)) continue;
      seen.add(id);
      list.push({ id, box });
    }
  }
  list.sort((a, b) => (gone[b.id]?.at ?? 0) - (gone[a.id]?.at ?? 0));
  const all = here.length + list.length;
  let done = 0;
  for (const l of here) on({ id: l.id, note: l.note, at: gone[l.id]?.at ?? l.at, by: gone[l.id]?.by }, ++done, all);
  await pool(list, 6, async ({ id, box }) => {
    if (signal?.aborted) return;
    const f = await lastOf(box, id);
    if (!signal?.aborted) on(f && { ...f, at: f.at || gone[id]?.at || 0, by: gone[id]?.by }, ++done, all);
  });
}
