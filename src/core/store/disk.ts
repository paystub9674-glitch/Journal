/* 이 기기의 저장소와 화면 상태를 맞춘다. 고친 것은 모두 mutate를 거쳐 저장소와 화면에 함께 적힌다 */
import { allWiki, kvGet, allFeeds, allRecs, getRec, inMemory, updateRec, type FeedRec, type Rec } from '../db';
import { pool } from '../dropbox';
import { unbury, dropLost, mark } from '../gone';
import { log } from '../log';
import { isBlank, type Meta, type Note } from '../model';
import { isNative } from '../native';
import { withPast } from '../room/stamp';
import { loadMeta, notePath, markSent, fetchNote } from '../sync';
import { isThin } from '../thin';
import { set, shape, state, type State } from './state';
import { forkCopy } from './notes';
import { armTimer } from './bells';
import { pushNativeSoon } from './phone';
import { dbx, online, syncSoon } from './session';
import { resafe } from './safe';

/* ---------- 탭 사이 공유 ---------- */
export const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('journal');
/** 암호를 묻는 화면에서는 아직 시작하지 않았다. 이때 다른 탭의 소식에 저장소를 읽으면 열쇠가 없어 화면이 새로 열리고, 치던 암호가 지워진다. */
let begun = false;
export const wake = () => (begun = true);
channel?.addEventListener('message', (e) => void (!begun || inMemory() ? 0 : e.data === 'safe' ? resafe() : e.data === 'wiki' ? loadWiki() : e.data === 'feeds' ? loadFeeds() : reload()));
export const announce = () => inMemory() || channel?.postMessage(1);

export async function loadWiki() {
  const [files, found] = await Promise.all([allWiki(), kvGet<boolean | null>('wikiFound')]);
  set({ wiki: { found: found ?? null, files } });
}

export async function loadFeeds() {
  const next = Object.fromEntries((await allFeeds()).map((f) => [f.id, f]));
  // 바뀐 것이 없으면 달력을 다시 계산하지 않게 그대로 둔다
  const [a, b] = [Object.values(next), Object.values(state.feeds)];
  if (a.length !== b.length || a.some((f, i) => !sameFeed(f, b[i]))) set({ feeds: next });
}
const sameFeed = (a: FeedRec, b: FeedRec) => a.id === b.id && a.at === b.at && a.rev === b.rev && a.error === b.error && a.text === b.text;

/** 진행 중인 쓰기의 수와, 쓰기가 시작되거나 끝날 때마다 올라가는 번호 */
let writes = 0;
export let version = 0;
/** 지금 읽고 있는 것은 옛것이니 다시 읽게 한다 */
export const outdate = () => void version++;
export async function writing<T>(fn: () => Promise<T>): Promise<T> {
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
let seenMeta: { text: string; meta: Meta | null } = { text: '', meta: null };
export async function reload() {
  for (;;) {
    const v = version;
    const [recs, meta] = await Promise.all([allRecs(), loadMeta()]);
    if (v === version && !writes) {
      for (const r of recs) { revs.set(r.id, r.rev); bases.set(r.id, r.base); }
      // 바뀐 것이 없으면 있던 것을 그대로 두어 화면을 다시 그리지 않게 한다
      const notes = recs.map((r) => r.note);
      const text = JSON.stringify(meta.meta);
      const p: Partial<State> = {};
      if (notes.length !== state.notes.length || notes.some((n, i) => n !== state.notes[i])) p.notes = notes;
      if (text !== seenMeta.text || state.meta !== seenMeta.meta) seenMeta = { text, meta: (p.meta = shape(meta.meta)) };
      if (p.notes || p.meta) set(p);
      return armTimer();
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

/* ---------- 창을 닫을 때 ---------- */
/** 드롭박스에 있는 메모의 판 */
export const revs = new Map<string, string | null>();
/** 거기 있는 글. 고른 폴더만 연 화면에서 창을 닫을 때 쓴다 */
const bases = new Map<string, Rec['base']>();
/** 아직 드롭박스에 올리지 못한 메모 */
export const unsent = new Set<string>();
/** 창을 닫으면서 보내, 올라갔는지 모르는 메모 */
export const parted = new Set<string>();
/** 창이 닫히면 하던 동기화가 끊긴다. 방금 고친 메모만이라도 기다리지 않고 보내 다른 기기에서 보이게 한다. */
export function rescue() {
  if (!dbx || isNative) return;
  let room = 60_000;
  for (const id of [...unsent].slice(0, 5)) {
    const n = findNote(id);
    const body = n && !isThin(n) && JSON.stringify(inMemory() ? withPast(n, bases.get(id) ?? null) : n);
    // 브라우저가 이렇게 보내 주는 양은 모두 합쳐 64KB까지다
    if (!body || (room -= new Blob([body]).size) < 0) continue;
    const rev = revs.get(id);
    dbx.parting(notePath(id), body, rev ? { '.tag': 'update', update: rev } : 'add');
    parted.add(id);
    // 화면이 바로 꺼지면 적히지 않을 수 있다. 그때는 다음에 켤 때 init이 적는다.
    void markSent([n]).catch(() => {});
    unsent.delete(id);
  }
}

/* ---------- 메모 고치기 ---------- */
export const findNote = (id: string) => state.notes.find((n) => n.id === id);

/** 저장소에서 메모 하나를 다시 읽는다. reload처럼 읽는 사이에 쓰기가 끼어들었으면 다시 읽는다. */
async function refresh(id: string) {
  for (;;) {
    const v = version;
    const rec = await getRec(id);
    if (v === version && !writes) {
      if (rec) { revs.set(id, rec.rev); bases.set(id, rec.base); }
      return set({ notes: state.notes.flatMap((n) => (n.id !== id ? [n] : rec ? [rec.note] : [])) });
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}
const bringing = new Map<string, Promise<void>>();
/** 덜 받은 메모의 미리보기 그림과 읽은 글자를 받아 채운다 */
export function bring(id: string): Promise<void> {
  const n = findNote(id);
  if (!n || !isThin(n)) return Promise.resolve();
  let p = bringing.get(id);
  if (!p) {
    p = (async () => {
      await fetchNote(online(), id);
      await refresh(id);
    })();
    bringing.set(id, p);
    void p.catch(() => {}).finally(() => bringing.delete(id));
  }
  return p;
}
/** 메모를 베끼거나 다시 쓰기 전에 부른다. 덜 받은 채로 베끼면 빠진 것을 채울 데가 없다. */
export const complete = (ids: string[]) =>
  pool(ids, 6, bring).catch(() => {
    throw new Error('아직 다 받지 못한 메모입니다. 인터넷에 연결되면 다시 해 주세요');
  });

/** 다른 기기가 지운 메모에 이어서 쓴 글을 살렸다 */
async function saved(n: Note) {
  await unbury([n.id]);
  await dropLost(n.id);
  await log('kept', [n], '다른 기기에서 지운 메모에 이어서 쓴 글이 있어 남겼습니다');
}

const WHOLE = ['title', 'content', 'enc'] as const;
/**
 * 동기화가 다른 기기의 글을 저장소에 넣은 뒤 화면을 새로 그리기 전에, 예전 글을 보며 고친 것이 들어왔는지 본다.
 * @param was 화면에 있던 메모, now 저장소에 있는 메모
 * @returns 덮어써서 없어질 글. 잠금이 바뀐 메모면 합칠 수 없으므로 방금 쓴 글이다.
 */
function slipped(was: Note, now: Note, apply: (n: Note) => Note): Note | null {
  if (mark(was) === mark(now)) return null;
  const mine = apply(was);
  if (was.locked !== now.locked) return mark(mine) !== mark(was) ? mine : null;
  const next = apply(now);
  const s = (n: Note, k: (typeof WHOLE)[number]) => JSON.stringify(n[k] ?? null);
  return WHOLE.some((k) => s(now, k) !== s(was, k) && s(mine, k) === s(next, k) && s(next, k) !== s(now, k)) ? now : null;
}

/** 화면에는 바로 반영하고, 저장은 데이터베이스의 최신 값 위에 덧씌운다 */
export async function mutate(id: string, fn: (n: Note) => Note, stamp = true): Promise<void> {
  const now = Date.now();
  const apply = (n: Note) => {
    const x = fn(n);
    return stamp ? { ...x, updatedAt: now } : x;
  };
  let [gone, lost] = [false, false];
  let over = null as Note | null;
  await writing(async () => {
    unsent.add(id);
    const was = findNote(id);
    set({ notes: state.notes.map((n) => (n.id === id ? apply(n) : n)) });
    // 화면에는 있는데 저장소에 없으면 방금 다른 기기가 지운 메모다. 글을 고친 것이면 그 글을 살린다.
    gone = false;
    const rec = await updateRec(id, (r) => {
      if (r) {
        over = (stamp && was && slipped(was, r.note, apply)) || null;
        return over && over !== r.note ? r : { ...r, note: apply(r.note), dirty: true };
      }
      const next = stamp && was && apply(was);
      gone = !!next && mark(next) !== mark(was);
      return next && gone ? { id, note: next, base: null, rev: null, dirty: true } : undefined;
    });
    if (gone && rec) await saved(rec.note);
    lost = !rec;
    // 뒤이어 시작된 쓰기가 있으면 화면은 이미 더 새로운 상태다. 마지막 쓰기가 최종 값을 반영한다.
    if (rec && writes === 1) set({ notes: state.notes.map((n) => (n.id === id ? rec.note : n)) });
  });
  if (lost) await reload();
  if (over && !isBlank(over)) {
    await forkCopy(over);
    await log('copy', [over], '다른 기기에서 고친 글이 막 들어온 메모를 함께 고쳐 밀려난 글을 따로 남겼습니다');
  }
  announce();
  armTimer();
  pushNativeSoon();
  syncSoon();
}
