/* 이전 버전과 메모 기록 */
import { editVersions, versionsOf, kvGet, dropFile, getFile, type Version, type VersionBody } from '../db';
import { pool } from '../dropbox';
import { allLost, dropLost, isDead, loadGone } from '../gone';
import { snapshot, versionPath, loadBody, sweep } from '../history';
import { findLost, findOne, undelete, type Found } from '../lost';
import { log, readLogs, setDeviceName as nameDevice } from '../log';
import { missingOf, type Missing } from '../missing';
import { isBlank, noteFiles, type Note } from '../model';
import { queueDelete, filePath } from '../sync';
import { unseal } from '../vault';
import { state } from './state';
import { findNote, mutate } from './disk';
import { addNote, releaseFiles } from './notes';
import { key, setLocked } from './vault';
import { dbx, syncSoon } from './session';

/* ---------- 이전 버전 ---------- */
/** 이만큼 쉬었다가 고치거나, 이만큼 이어서 고치면 버전을 새로 남긴다 */
const REST = 5 * 60_000;
const LONG = 15 * 60_000;
/** 이번에 고치기 시작하면서 마지막으로 버전을 남긴 때 */
const sessions = new Map<string, number>();
/** 메모를 새로 열었다. 다음에 고칠 때 그 직전의 내용을 남긴다. */
export const beginEditing = (id: string) => void sessions.delete(id);
export let keeping: Promise<unknown> = Promise.resolve();
const bulk = (n: Pick<Note, 'text' | 'enc'>) => n.enc?.ct.length ?? n.text.length;

/** 고치기 직전에 부른다. next는 고친 뒤의 분량으로, 글이 크게 줄 때는 쉬지 않았어도 남긴다. */
export function remember(id: string, next?: number) {
  const n = findNote(id);
  if (!n) return;
  const now = Date.now();
  const last = sessions.get(id);
  const shrunk = next !== undefined && bulk(n) - next > 200 && next < bulk(n) / 2;
  if (last !== undefined && now - n.editedAt < REST && now - last < LONG && !shrunk) return;
  sessions.set(id, now);
  void log('edit', [n]).catch(() => {});
  const v = snapshot(n, now);
  // 막 만든 메모에 첨부를 넣는 중이면 아직 남길 내용이 없다
  if (isBlank({ ...n, attachments: v.body!.attachments })) return;
  keeping = keeping.then(() => editVersions([v])).catch(() => {});
}

/** 고쳤다가 그대로 되돌려 놓았으면 같은 내용의 버전을 남기지 않는다 */
export async function dropSame(n: Note) {
  await keeping;
  const v = (await versionsOf(n.id)).at(-1);
  if (!v?.body || v.saved !== sessions.get(n.id) || n.locked) return;
  if (v.body.title !== n.title || JSON.stringify(v.body.content) !== JSON.stringify(n.content) || JSON.stringify(v.body.attachments) !== JSON.stringify(snapshot(n, 0).body!.attachments)) return;
  await editVersions([], [v.key]);
  if (v.uploaded) await queueDelete([versionPath(v)]);
}

/** 새것부터 */
export async function listVersions(id: string): Promise<Version[]> {
  await keeping;
  return (await versionsOf(id)).reverse();
}
/** 잠겨진 버전이면 잠금을 풀어 둔 동안에만 내용을 볼 수 있다 */
export async function readVersion(v: Version): Promise<VersionBody> {
  const b = await loadBody(v, dbx);
  if (!b.locked) return b;
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  const { content, text } = await unseal(key, b.enc!);
  return { ...b, content, text };
}

/** 이전 버전의 제목과 본문으로 되돌린다. 지금 내용도 버전으로 남으므로 다시 돌아올 수 있다. */
export async function restoreVersion(v: Version): Promise<void> {
  const b = await loadBody(v, dbx);
  const was = findNote(v.note);
  if (!was) throw new Error('메모를 찾지 못했습니다');
  if (was.locked !== b.locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  beginEditing(v.note);
  remember(v.note);
  await log('edit', [was], '이전 버전으로 되돌렸습니다');
  await mutate(v.note, (n) => ({
    ...n,
    title: b.title,
    content: b.content,
    text: b.text,
    locked: b.locked,
    enc: b.enc,
    attachments: b.attachments,
    lockedFiles: b.lockedFiles,
    ...(b.locked ? { web: undefined, derived: undefined } : {}),
    editedAt: Date.now()
  }));
  // 그 사이 메모를 잠갔거나 풀었으면 지금 상태에 맞춘다
  if (was.locked !== b.locked) await setLocked(v.note, was.locked);
  if (was.web && !was.locked) await mutate(v.note, (n) => ({ ...n, web: { ...n.web, ...was.web } }), false);
  await queueDelete(await releaseFiles(noteFiles(was), v.note));
}

let swept = 0;
/** 기간이 지난 버전과 아무 데서도 쓰지 않는 파일을 지운다 */
export async function sweepVersions() {
  if (Date.now() - swept < 6 * 3_600_000 && !(await kvGet<unknown[]>('loose'))?.length) return;
  await keeping;
  let some = false;
  await sweep(dbx, new Set(state.notes.flatMap(noteFiles)), async (files, versions) => {
    if (!files.length && !versions.length) return;
    some = true;
    await queueDelete([...files.map(filePath), ...versions]);
    for (const f of files) await dropFile(f);
  });
  swept = Date.now();
  if (some) syncSoon();
}

/* ---------- 메모 기록과 사라진 메모 ---------- */
export const allLogs = () => readLogs(dbx);
export async function setDeviceName(name: string) {
  await nameDevice(name);
  syncSoon();
}
/** 요즘 눈앞에서 없어진 메모를 까닭과 함께 모은다 */
export async function lookMissing(): Promise<Missing[]> {
  const [logs, { gone }, lost] = await Promise.all([allLogs(), loadGone(), allLost()]);
  const dead = Object.entries(gone).flatMap(([id, g]) => (isDead(g) ? [{ id, at: g.at, by: g.by }] : []));
  return missingOf({ notes: state.notes, logs, dead, lost, held: state.held?.ids ?? [] });
}
/** 없어진 메모의 글을 드롭박스에 남은 지난 판에서 읽는다 */
export const peekLost = (id: string): Promise<Note | null> => (dbx ? findOne(dbx, id) : Promise.resolve(null));
export const searchLost = (on: (f: Found | null, done: number, all: number) => void, signal: AbortSignal) => findLost(dbx, new Set(state.notes.map((n) => n.id)), on, signal);
/** 찾은 메모를 되살린다. 첨부도 드롭박스에 남아 있으면 함께 되살린다. @returns 되살리지 못한 첨부의 수 */
export async function bringBack(n: Note): Promise<number> {
  const now = Date.now();
  const back: Note = { ...n, trashed: false, trashedAt: null, firedAt: null, record: null, updatedAt: now };
  let missing = 0;
  await pool([...new Set(noteFiles(back))], 4, async (f) => {
    if (await getFile(f)) return;
    if (!dbx || !(await undelete(dbx, filePath(f)))) missing++;
  });
  await addNote(back);
  await dropLost(n.id);
  await log('back', [back], '사라진 메모 찾기에서 되살렸습니다');
  syncSoon();
  return missing;
}
