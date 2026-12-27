import { editVersions, kvGet, kvUpdate, markVersion, versionsOf, type Version, type VersionBody } from './db';
import { DbxError, pool, type Dropbox, type Entry } from './dropbox';
import { docAttachmentIds, fileIdsOf, type Note } from './model';
import { isOffline } from './net';
import { Broken, fixBody, readJson } from './shape';

/*
 * 메모의 이전 버전. 고치기 시작할 때마다 그 직전의 내용을 하나씩 남긴다.
 *   /Journal/history/{메모 id}/{남긴 때}-{고친 때}[f].json     f: 사진이나 파일이 딸려 있다
 * 한 번 쓴 파일은 고치지 않으므로 여러 기기가 함께 써도 부딪히지 않는다.
 */
const DAY = 86_400_000;
/** 이 기간에는 모두 남긴다 */
const ALL = 30 * DAY;
/** 그 뒤로는 하루에 하나씩, 이 기간까지 남긴다 */
const DAILY = 365 * DAY;

export const HISTORY = '/journal/history/';
const NAME = /^\/journal\/history\/([^/]+)\/(\d+)-(\d+)(f?)\.json$/;
export const versionPath = (v: Version) => `${HISTORY}${v.note}/${v.saved}-${v.edited}${v.files ? 'f' : ''}.json`;
const keyOf = (note: string, saved: number) => `${note}/${String(saved).padStart(15, '0')}`;

const filesOf = (b: VersionBody) => [...b.attachments.flatMap(fileIdsOf), ...(b.lockedFiles ?? [])];

export function snapshot(n: Note, saved: number): Version {
  // 넣는 중이거나 이미 뺀 첨부는 이 내용에 딸린 것이 아니다. 잠겨진 메모는 본문을 볼 수 없으니 모두 둔다.
  const used = docAttachmentIds(n.content);
  const body: VersionBody = {
    title: n.title,
    content: n.content,
    text: n.text,
    locked: n.locked,
    enc: n.enc,
    attachments: n.locked ? n.attachments : n.attachments.filter((a) => used.has(a.id)),
    ...(n.lockedFiles?.length ? { lockedFiles: n.lockedFiles } : {})
  };
  return { key: keyOf(n.id, saved), note: n.id, saved, edited: n.editedAt, files: filesOf(body).length > 0, uploaded: false, body };
}

const dayOf = (t: number) => new Date(t).toDateString();
/** 남겨 둘 버전. 오래된 것은 그날 마지막에 남긴 것 하나만 둔다. */
export function keepVersions<T extends { saved: number }>(list: T[], now: number): T[] {
  const lastOfDay = new Map<string, number>();
  for (const v of list) lastOfDay.set(dayOf(v.saved), Math.max(v.saved, lastOfDay.get(dayOf(v.saved)) ?? 0));
  return list.filter((v) => now - v.saved <= ALL || (now - v.saved <= DAILY && lastOfDay.get(dayOf(v.saved)) === v.saved));
}

/** 버전의 내용을 드롭박스에서 읽기만 한다 */
export async function bodyOf(v: Version, dbx: Dropbox): Promise<VersionBody> {
  const body = readJson(await (await dbx.download(versionPath(v))).blob.text(), fixBody);
  if (!body) throw new Broken('이 버전의 파일이 깨져 있어 읽을 수 없습니다');
  return body;
}

/** 다른 기기가 남긴 버전은 볼 때 받는다 */
export async function loadBody(v: Version, dbx: Dropbox | null): Promise<VersionBody> {
  if (v.body) return v.body;
  if (!dbx) throw new Error('이 버전은 아직 이 기기에 없습니다. 드롭박스에 연결되면 받아옵니다');
  const body = await bodyOf(v, dbx);
  await editVersions([{ ...v, body }]);
  return body;
}

/** 드롭박스 목록에서 버전 파일의 변경만 골라 반영한다 */
export async function pullVersions(entries: Iterable<Entry>, whole: boolean) {
  const [put, gone, seen] = [[] as Version[], new Set<string>(), new Set<string>()];
  const folders: string[] = [];
  for (const e of entries) {
    if (!e.path_lower.startsWith(HISTORY)) continue;
    const m = NAME.exec(e.path_lower);
    if (!m) {
      if (e['.tag'] === 'deleted') folders.push(`${e.path_lower.slice(HISTORY.length)}/`);
      continue;
    }
    const [, note, saved, edited, f] = m;
    const key = keyOf(note, Number(saved));
    if (e['.tag'] === 'deleted') gone.add(key);
    else {
      seen.add(key);
      put.push({ key, note, saved: Number(saved), edited: Number(edited), files: !!f, uploaded: true, body: null });
    }
  }
  if (!put.length && !gone.size && !folders.length && !whole) return;
  const have = new Map((await versionsOf()).map((v) => [v.key, v]));
  for (const v of have.values()) if (v.uploaded && (folders.some((d) => v.key.startsWith(d)) || (whole && !seen.has(v.key)))) gone.add(v.key);
  await editVersions(put.filter((v) => !have.has(v.key)), [...gone].filter((k) => !seen.has(k)));
}

export async function pushVersions(dbx: Dropbox) {
  await pool((await versionsOf()).filter((v) => !v.uploaded && v.body), 4, async (v) => {
    await dbx.upload(versionPath(v), JSON.stringify(v.body), 'overwrite');
    if (!(await markVersion(v.key))) await dbx.remove(versionPath(v));
  });
}

/** 다른 계정에 연결할 때: 이 기기에 내용이 있는 것만 다시 올린다 */
export async function forgetVersions() {
  const all = await versionsOf();
  await editVersions(all.filter((v) => v.body).map((v) => ({ ...v, uploaded: false })), all.filter((v) => !v.body).map((v) => v.key));
}

/* ---------- 지우기 ---------- */
/** 메모에서 빠졌지만 이전 버전이 아직 쓸 수도 있는 파일. gone: 메모를 완전히 지웠다 */
interface Loose { note: string; files: string[]; gone?: boolean }
const loosen = (x: Loose) => kvUpdate<Loose[]>('loose', [], (l) => [...l, x]);

/** 이전 버전이 쓸 수도 있는 파일이면 나중에 살펴보도록 맡아 둔다 */
export async function heldByVersions(note: string, files: string[]): Promise<boolean> {
  if (!files.length || !(await versionsOf(note)).some((v) => v.files)) return false;
  await loosen({ note, files });
  return true;
}
/** 메모를 완전히 지울 때. 이전 버전도 함께 지우게 한다. */
export async function dropHistory(note: string, files: string[]): Promise<boolean> {
  if (!(await versionsOf(note)).length) return false;
  await loosen({ note, files, gone: true });
  return true;
}

/**
 * 기간이 지난 버전과, 어느 버전도 쓰지 않게 된 파일을 가려낸다.
 * 받지 못한 버전이 있는 메모는 다음에 다시 본다.
 * @param live 지금 메모들이 쓰는 파일
 * @param drop 드롭박스와 이 기기에서 지울 파일의 id와 버전의 경로를 받는다
 */
export async function sweep(dbx: Dropbox | null, live: Set<string>, drop: (files: string[], versions: string[]) => Promise<void>, now = Date.now()): Promise<void> {
  const jobs = (await kvGet<Loose[]>('loose')) ?? [];
  const byNote = new Map<string, Version[]>();
  for (const v of await versionsOf()) byNote.set(v.note, [...(byNote.get(v.note) ?? []), v]);
  const done = new Set<string>();
  for (const note of new Set([...byNote.keys(), ...jobs.map((j) => j.note)])) {
    const list = byNote.get(note) ?? [];
    const mine = jobs.filter((j) => j.note === note);
    const keep = new Set(mine.some((j) => j.gone) ? [] : keepVersions(list, now));
    const old = list.filter((v) => !keep.has(v));
    if (!mine.length && !old.length) continue;
    try {
      const refs = async (l: Version[]) => (await pool(l.filter((v) => v.files), 4, (v) => loadBody(v, dbx))).flatMap(filesOf);
      const loose = new Set([...mine.flatMap((j) => j.files), ...(await refs(old))]);
      if (loose.size) for (const f of await refs([...keep])) loose.delete(f);
      // 겹친 수정본은 첨부를 원래 메모와 함께 쓴다
      const others = [...byNote.values()].flat().filter((v) => v.note !== note && v.body).flatMap((v) => filesOf(v.body!));
      for (const f of [...live, ...others]) loose.delete(f);
      await drop([...loose], old.filter((v) => v.uploaded).map(versionPath));
      await editVersions([], old.map((v) => v.key));
      done.add(note);
    } catch (e) {
      // 다른 기기가 방금 지운 버전이면 다음 동기화에서 목록이 맞춰진다
      if (!dbx || isOffline(e) || (e instanceof DbxError && e.notFound)) continue;
      throw e;
    }
  }
  // 살펴보는 사이 새로 맡은 것은 남긴다
  if (done.size) await kvUpdate<Loose[]>('loose', [], (l) => l.filter((j, i) => i >= jobs.length || !done.has(j.note)));
}
