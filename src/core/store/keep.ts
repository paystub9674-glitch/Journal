/* 첨부를 기준대로 이 기기에 받아 두고, 종류별로 세고 비운다. 기준은 core/keep.ts가 셈한다 */
import { allFiles, dropFile, inMemory, kvGet, kvSet, kvUpdate, type FileInfo } from '../db';
import { AuthLostError, DbxError, pool } from '../dropbox';
import { isFull, quietly } from '../errors';
import { BIG, FIRST, kindOf, KINDS, oldest, partsOf, piecesOf, ROOM, wanted, type Kind, type Piece, type Place, type Rules, type When } from '../keep';
import { line, onLine, placeOf, readLine } from '../line';
import { isOffline } from '../net';
import { isNative, isResident } from '../native';
import type { Attachment, Note } from '../model';
import { ROOT } from '../sync';
import { rawFile, stopAuto } from './files';
import { absent, forced, getting, have, loadHave, told } from './have';
import { dbx, syncNow, unfinished } from './session';
import { set, setSettings, state, type Settings } from './state';

/* ---------- 기준 ---------- */
export const rulesAt = (place: Place): Rules => ({ ...FIRST[place], ...(state.safe.room ? {} : state.settings.keep?.[place]) });
export const setRule = (place: Place, kind: Kind, when: When) =>
  setSettings({ keep: { ...state.settings.keep, [place]: { ...state.settings.keep?.[place], [kind]: when } } });
export const resetRules = () => setSettings({ keep: undefined });

/** 비워서, 직접 열 때까지 다시 받지 않는 파일 */
let dropped = new Set<string>();
/** 9.2를 쓰기 전부터 있던 PDF. 셀룰러에서 '새것만' 받을 때 가린다 */
let old: Set<string> | null = null;
/** 브라우저의 공간이 모자라 비운 때. 그 뒤로는 새 메모의 것만 저절로 받는다 */
let tight = 0;
const isOld = (id: string) => !old || old.has(id);

export async function loadKeep() {
  const [d, o, t] = await Promise.all([kvGet<string[]>('filesDropped'), kvGet<string[]>('filesOld'), kvGet<number>('filesTight')]);
  dropped = new Set(d);
  old = o ? new Set(o) : null;
  tight = t ?? 0;
  await loadHave();
}
/** 메모를 처음으로 다 받은 다음에, 그때 있던 PDF를 적어 둔다 */
async function markOld() {
  if (old || inMemory()) return;
  const ids = state.notes.flatMap(piecesOf).filter((p) => p.kind === 'pdf').map((p) => p.id);
  await kvSet('filesOld', ids);
  old = new Set(ids);
}
async function keepOut(ids: string[]) {
  for (const id of ids) dropped.add(id);
  const live = new Set(state.notes.flatMap(piecesOf).map((p) => p.id));
  await kvUpdate<string[]>('filesDropped', [], (l) => [...new Set([...l, ...ids])].filter((id) => live.has(id)));
}
/** 비웠던 파일을 다시 열었다. 다음부터는 여느 파일처럼 다룬다 */
export async function backIn(id: string) {
  if (!dropped.delete(id)) return;
  await kvUpdate<string[]>('filesDropped', [], (l) => l.filter((x) => x !== id));
}

/* ---------- 저절로 받기 ---------- */
const AGAIN = 60 * 60_000;
/** 지금 저절로 받지 않는 까닭 */
export type Rest = 'off' | 'net' | 'saver' | 'space' | 'full' | 'hidden' | null;
/** 앱에 허락된 공간이 가득 차 받지 못한 때. 받고 버리기를 되풀이하지 않게 한동안 쉰다 */
let full = 0;
export function resting(): Rest {
  const l = line();
  if (!dbx || inMemory() || state.first || unfinished) return 'off';
  if (l.net === 'none' || l.net === 'roam') return 'net';
  if (l.saver) return 'saver';
  if (l.free !== null && l.free < ROOM) return 'space';
  if (Date.now() - full < AGAIN) return 'full';
  return isNative && !isResident && document.visibilityState !== 'visible' ? 'hidden' : null;
}
const asked = (opened = false) => ({ rules: rulesAt(placeOf(line().net)), net: line().net, old: isOld, opened });
/** 읽지 못해 이번에는 더 해 보지 않는 파일 */
const skip = new Set<string>();

/** 저절로 받을 것. 요즘 고친 메모부터 */
export function toFetch(at = asked()): Piece[] {
  const seen = new Set<string>();
  const now = Date.now();
  return [...state.notes].filter((n) => !n.trashed && n.editedAt >= tight).sort((a, b) => b.editedAt - a.editedAt).flatMap(piecesOf).filter((p) => {
    if (seen.has(p.id) || have.has(p.id) || dropped.has(p.id) || skip.has(p.id) || now - (absent.get(p.id) ?? 0) < AGAIN || !wanted(p, at)) return false;
    seen.add(p.id);
    return true;
  });
}

/** 받은 다음에 이어서 할 일(미리보기, 글자 읽기) */
let onFetched: () => void = () => {};
export const setFetchedHandler = (f: () => void) => void (onFetched = f);
let coming = false;
/** 목록이나 메모가 받았든 저절로 받았든 파일이 새로 왔다. 여럿이 이어서 오면 모아서 한 번 부른다 */
export function arrived() {
  if (coming) return;
  coming = true;
  setTimeout(() => { coming = false; onFetched(); }, 1500);
}

let run: Promise<void> | null = null;
let again = false;
/** 기준대로 받아 둔다. 이미 하고 있으면 끝난 다음에 한 번 더 본다 */
export function keepUp(): Promise<void> {
  if (run) { again = true; return run; }
  if (resting()) return Promise.resolve();
  const go = async () => {
    do {
      again = false;
      await round();
    } while (again && !resting());
  };
  // 탭을 여러 개 열었거나 상주 기기의 페이지가 하고 있으면 맡긴다
  const locks = globalThis.navigator?.locks;
  return (run = (locks ? locks.request('journal-keep', { ifAvailable: true }, (l) => (l ? go() : undefined)) : go()).catch(quietly('첨부 받아 두기')).finally(() => { run = null; }) as Promise<void>);
}
async function round() {
  await markOld();
  // 다른 탭이나 상주 기기의 페이지가 받거나 비운 것도 안다
  await loadHave();
  for (const id of (await kvGet<string[]>('filesDropped')) ?? []) dropped.add(id);
  // 하루 종일 열려 있는 상주 기기의 페이지는 앱에서 바꾼 기준을 다시 읽는다
  if (isResident) set({ settings: { ...state.settings, keep: (await kvGet<Settings>('settings'))?.keep } });
  await readLine();
  let [n, stop] = [0, false];
  await pool(toFetch(), 2, async (p) => {
    if (stop || have.has(p.id) || !wanted(p, asked())) return;
    if (resting() || (!isNative && n % 20 === 19 && (await makeRoom()))) { stop = true; return; }
    try {
      await rawFile(p.id, true);
      if (++n % 10 === 0) await readLine();
    } catch (e) {
      // 드롭박스에 아직 없는 것은 rawFile이 적어 두고, 한 시간 뒤에 다시 본다
      if (e instanceof DbxError && e.notFound) return;
      if (isOffline(e) || e instanceof AuthLostError || (e instanceof DbxError && (e.status === 429 || e.status >= 500)) || (e as Error).name === 'AbortError') { stop = true; return; }
      if (isFull(e)) { stop = true; full = (await makeRoom(true)) ? 0 : Date.now(); return; }
      skip.add(p.id);
      quietly('첨부 받아 두기')(e);
    }
  });
}
/** 메모를 열면 부른다. '메모를 열 때'인 것을 받는다 */
export function fetchOpened(n: Note) {
  const at = asked(true);
  for (const p of piecesOf(n)) if (!have.has(p.id) && !dropped.has(p.id) && wanted(p, at)) void rawFile(p.id).catch(() => {});
}
/** 메모를 열었을 때 누르지 않아도 보일 첨부인지 */
export const opens = (a: Attachment) => partsOf(a).filter((p) => !p.ink).every((p) => have.has(p.id) || (!dropped.has(p.id) && wanted(p, asked(true))));
/** 작은 미리보기가 없는 사진을 목록에서도 받아 보일지 */
export const lists = (a: Attachment) => partsOf(a).filter((p) => !p.ink).every((p) => have.has(p.id) || (!dropped.has(p.id) && !line().saver && wanted(p, asked())));
/**
 * 컴퓨터에서 커서만 올려도 끌 준비로 받아 둘지. 바탕 화면으로 끌 때는 기다릴 틈이 없다.
 * 비운 것과, 저절로 받지 않기로 한 사진은 직접 열거나 끌 때만 받는다
 */
export const hovers = (a: Attachment) => lists(a) || (!isNative && kindOf(a) !== 'image' && !partsOf(a).some((p) => dropped.has(p.id)));

/** Wi-Fi를 기다리지 않고 지금 올린다 */
export function sendNow(ids: string[]) {
  for (const id of ids) forced.add(id);
  told();
  void syncNow();
}

/** 통신이나 전원, 기준이 바뀌었다 */
onLine((was) => {
  const l = line();
  // 셀룰러로 바뀌었는데 큰 파일을 이어서 받지 않게 한다
  if (l.net !== was.net || l.saver) stopAuto((id) => !resting() && toFetchable(id));
  if (l.net === 'wifi' && was.net !== 'wifi') void syncNow();
  void keepUp();
});
const toFetchable = (id: string) => {
  const p = state.notes.flatMap(piecesOf).find((x) => x.id === id);
  return !!p && wanted(p, asked());
};

/* ---------- 저장 공간 ---------- */
/** past는 이전 버전에만 남은 파일 */
export type Slot = Kind | 'past';
export const SLOTS: readonly [Slot, string][] = [...KINDS, ['past', '이전 버전의 파일']];
const slots = () => new Map<string, Slot>(state.notes.flatMap(piecesOf).map((p) => [p.id, p.kind]));
export interface Use { n: number; bytes: number; /** 아직 드롭박스에 올리지 않아 비울 수 없는 것 */ waits: number }
export async function usage(): Promise<Record<Slot, Use>> {
  const by = slots();
  const out = Object.fromEntries(SLOTS.map(([k]) => [k, { n: 0, bytes: 0, waits: 0 }])) as Record<Slot, Use>;
  for (const f of await allFiles()) {
    const u = out[by.get(f.id) ?? 'past'];
    u.n++;
    u.bytes += f.size;
    if (!f.uploaded) u.waits++;
  }
  return out;
}

/** 드롭박스에 같은 파일이 있는 것만 이 기기에서 비운다. @returns 비운 수 */
async function empty(list: FileInfo[]): Promise<number> {
  if (!dbx || !list.length) return 0;
  const there = new Map((await dbx.children(`${ROOT}/files`)).filter((e) => e['.tag'] === 'file').map((e) => [e.name, e.size]));
  const safe = list.filter((f) => f.uploaded && !getting.has(f.id) && there.has(f.id) && (f.sealed || there.get(f.id) === f.size));
  await keepOut(safe.map((f) => f.id));
  for (const f of safe) await dropFile(f.id);
  return safe.length;
}
export async function clearSlot(slot: Slot): Promise<{ done: number; left: number }> {
  const by = slots();
  const list = (await allFiles()).filter((f) => (by.get(f.id) ?? 'past') === slot);
  const done = await empty(list);
  if (done) full = 0;
  return { done, left: list.length - done };
}

/** 브라우저가 허락한 공간을 이만큼 넘게 쓰면 오래 열지 않은 사진부터 비운다 */
const FULL = 0.8;
const ENOUGH = 0.7;
/** @returns 비웠으면 true. 새로 붙은 것만 받도록 하던 일을 그만두고 다시 센다 */
export async function makeRoom(now = false): Promise<boolean> {
  if (isNative || inMemory()) return false;
  const { usage: used = 0, quota = 0 } = (await navigator.storage?.estimate?.()) ?? {};
  if (!quota || (!now && used / quota < FULL)) return false;
  const by = slots();
  const photos = (await allFiles()).filter((f) => f.uploaded && by.get(f.id) === 'image').map((f) => ({ ...f, at: f.at ?? 0 }));
  await empty(oldest(photos, now ? Math.max(BIG, used - quota * ENOUGH) : used - quota * ENOUGH));
  await kvSet('filesTight', (tight = Date.now()));
  return true;
}
/** 이 브라우저가 저절로 받아 두는 것이라 오래 열지 않아도 비우지 않는다 */
export function stays(): (id: string) => boolean {
  const rules = rulesAt(placeOf(line().net));
  const ids = new Set(state.notes.filter((n) => !n.trashed).flatMap(piecesOf).filter((p) => rules[p.kind] === 'auto').map((p) => p.id));
  return (id) => ids.has(id);
}
