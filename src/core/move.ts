import { allFeeds, allRecs, editFeed, editRecs, editVersions, getRec, kvGet, kvSet, kvUpdate, markFilesPending, updateRec, versionsOf } from './db';
import { AuthLostError, Dropbox, DbxError, pool, type Auth, type Entry } from './dropbox';
import { isDead, isRisen, loadGone, revive, updateGone } from './gone';
import { anyHand, deviceId, updateHand } from './hand';
import { versionPath } from './history';
import { makeVault, parseVault, saveSafe, type Safe, type VaultFile, type Where } from './keys';
import { forgetLog } from './log';
import { mergeMeta, mergeNote, sameNote } from './merge';
import type { Note } from './model';
import { settle } from './reminders';
import { FENCES, HANDS, isFence, isOurs, kindOf, LINK, MOVED, OVER, readWhere, SafeBox, SealError, VAULT, WHERE } from './safe';
import { Broken, fixMeta, fixMoved, fixSymbols, readJson, withTexts } from './shape';
import { mergeSymbols, updateSymbols } from './symbols';
import { editMeta, feedPath, filePath, leaveCopy, notePath, parseNote, remapMeta, ROOT } from './sync';
import { fromB64 } from './vault';
import { isOffline } from './net';

/*
 * 암호화하기 전의 자리(/Journal)에서 암호화한 폴더로 옮긴다.
 *   1. 암호화한 폴더와 열쇠 파일을 만든다(prepare)
 *   2. 옮기는 중이라고 알려 다른 기기를 기다리게 하고, 모두 암호화해 올린 다음 다시 받아 풀어 원래 것과 견준다
 *   3. 그 사이 바뀐 것이 없는지 목록을 다시 받아 확인한 뒤에야 옮긴 곳을 적는다. 이때부터 모든 기기가 새 자리를 쓴다
 *   4. 원래 파일을 지운다. 견준 판과 다른 파일은 지우지 않고 새 자리의 메모와 합친다
 * 어디서 끊겨도 원래 파일이 남아 있거나(1~3) 견준 사본이 있다(4). 다시 부르면 남은 것만 한다.
 */
/** 옛 자리의 경로 → [옮길 때의 판, 새 자리의 판] */
export type Moved = Record<string, [string, string]>;
export interface Step { what: string; done: number; all: number }

export const hex = async (b: Blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** 작은 파일 하나를 읽는다. 없거나 모양이 다르면 null. 받지 못한 것은 던진다. 없는 것으로 보면 부르는 쪽이 읽지 않은 파일을 치우게 된다. */
export async function readAt<T>(dbx: Dropbox, path: string, fix: (v: unknown) => T | null): Promise<T | null> {
  const d = await gone(dbx.download(path)).catch((e) => { if (e instanceof SealError) return null; throw e; });
  return d && readJson(await d.blob.text(), fix);
}
export const gone = <T>(p: Promise<T>) => p.catch((e) => { if (e instanceof DbxError && e.notFound) return null; throw e; });
/** 감싸서 두는 것 */
export const secret = (e: Entry) => e['.tag'] === 'file' && !!kindOf(e.path_lower) && !isFence(e.path_lower);
/** 원래 자리에 있는 것 가운데 앱의 것. 사람이 둔 파일은 옮기지도 지우지도 않는다 */
const mine = (e: Entry) => e['.tag'] === 'file' && isOurs(e.path_lower);
/** 글 묶음에는 옛 자리의 판 번호가 적혀 있어 옮기지 않고 새로 만든다. 1차 로그인에 쓰는 방은 암호화한 곳에만 있다 */
export const worth = (e: Entry) => secret(e) && !/^\/journal\/(pack\/|index\.json|rooms\/|room2?\.json)/.test(e.path_lower);

export const boxOf = (auth: Auth, s: Safe) =>
  new SafeBox(auth, fromB64(s.raw), { root: s.root, only: !!s.lite, id: s.vault.id, vault: JSON.stringify(s.vault), where: s.where });

/** 아직 옮기지 않은 준비된 열쇠 */
export const loadNext = async () => (await kvGet<Safe | null>('safeNext')) ?? null;

/* ---------- 암호화한 폴더만 보는 연결 ---------- */
/** 앱 폴더만 보는 연결인지, 거기에 암호화한 메모가 있는지 본다 */
export async function vaultIn(app: Auth): Promise<VaultFile> {
  const box = new Dropbox(app);
  if ((await box.children('')).some((e) => [ROOT, '/업무위키'].includes(e.path_lower))) throw notFolder();
  const d = await gone(box.download(VAULT));
  if (!d) throw new Error('이 드롭박스에는 아직 암호화한 메모가 없습니다. 쓰던 기기에서 먼저 메모를 암호화해 주세요');
  return parseVault(await d.blob.text());
}
const notFolder = () => new Error('App folder가 아니라 Full Dropbox로 만든 앱입니다. 드롭박스에서 App folder로 새 앱을 만들어 주세요');
/**
 * 로그인하는 기기에 건넬 연결. 로그인한 기기가 모두 함께 쓰므로, 한 기기가 로그아웃할 때는 끊지 않는다.
 * @returns 없거나 끊겼으면 null. 드롭박스에서 다시 허용해야 한다.
 */
export async function readLink(box: SafeBox, id: string): Promise<Auth | null> {
  const app = await readAt(box, LINK, readApp);
  if (!app) return null;
  try {
    if ((await vaultIn(app)).id !== id) return null;
  } catch (e) {
    if (e instanceof AuthLostError) return null;
    throw e;
  }
  return app;
}
const readApp = withTexts('appKey', 'refreshToken', 'account') as (v: unknown) => Auth | null;
export const writeLink = ({ appKey, refreshToken, account }: Auth, box: SafeBox) => box.put(LINK, JSON.stringify({ appKey, refreshToken, account }), { mode: 'overwrite' });
/** 그 연결을 쓰는 기기는 모두 더 받아 가거나 올리지 못한다 */
export async function cutLink(box: SafeBox): Promise<void> {
  if (!(await gone(box.meta(LINK)))) return;
  const app = await readAt(box, LINK, readApp);
  if (app) await new Dropbox(app).revoke().catch((e) => { if (!(e instanceof AuthLostError)) throw e; });
  await box.remove(LINK);
}

/** 다른 기기가 드롭박스로 건넨 것을 꺼내면서 지운다(pair.ts). @returns 아직 없으면 null */
export async function takeHand(dbx: Dropbox, root: string, id: string): Promise<string | null> {
  const path = `${root}${HANDS}/${id}`;
  const d = await gone(dbx.download(path));
  if (!d) return null;
  // 지우지 못해도 받은 기기의 열쇠는 곧 사라져 아무도 풀 수 없다
  await dbx.remove(path).catch(() => {});
  return d.blob.text();
}

/* ---------- 1. 준비 ---------- */
/**
 * @param full 드롭박스 전체를 보는 이 기기의 연결
 * @param app 앱 폴더만 보는 연결. 폴더를 만들고, 앞으로 로그인하는 기기에 건넨다
 */
export async function prepare(full: Dropbox, app: Auth, spare: string): Promise<Safe> {
  if (full.auth.account && app.account && full.auth.account !== app.account) throw new Error('지금 연결한 드롭박스와 다른 계정으로 허용했습니다. 같은 계정으로 다시 해 주세요');
  if ((await readWhere(full))?.state === 'done') throw new Error('이미 암호화했습니다. 이 화면을 닫고 동기화를 누른 다음 이 기기를 열어 주세요');
  const inside = new Dropbox(app);
  const there = await inside.children('');
  if (there.some((e) => [ROOT, '/업무위키'].includes(e.path_lower))) throw notFolder();
  const { vault, raw } = await makeVault(spare);
  // 전에 하다가 그만둔 사본이다. 원래 파일은 아직 제자리에 있다
  for (const e of there) if (e.path_lower === VAULT || kindOf(ROOT + e.path_lower)) await inside.remove(e.path_lower);
  const e = await inside.put(VAULT, JSON.stringify(vault), { mode: 'overwrite' });
  const at = await full.meta(e.id!);
  const path = at.path_display ?? '';
  if (!path.toLowerCase().endsWith(VAULT) || path.length === VAULT.length) {
    await inside.remove(VAULT);
    throw notFolder();
  }
  const root = path.slice(0, -VAULT.length);
  const safe: Safe = { raw, root, vault, where: { v: 1, state: 'moving', root, file: e.id!, id: vault.id, key: app.appKey, by: await deviceId(), at: Date.now() } };
  await writeLink(app, boxOf(full.auth, safe));
  await kvSet('safeNext', safe);
  await kvSet('safeDone', {});
  return safe;
}

/* ---------- 2~3. 옮기고 견주기 ---------- */
export const CHUNK = 100;
export const BYTES = 40 * 1024 * 1024;
export const BEAT = 5 * 60_000;

/** 이쪽 것을 저쪽에 올리고, 다시 받아 견준다. 암호화한 쪽은 올릴 때 감싸고 받을 때 푼다. @returns 견준 것만 */
export async function carry(from: Dropbox, to: Dropbox, list: Entry[]): Promise<Moved> {
  const got = (await pool(list, 8, async (e) => {
    const d = await gone(from.download(e.path_lower));
    return d && { path: e.path_lower, rev: d.rev, blob: d.blob, sum: await hex(d.blob) };
  })).filter((x) => !!x);
  const up = await to.uploadMany(got.map((x) => ({ path: x.path, body: x.blob, mode: 'overwrite' as const })));
  const out: Moved = {};
  await pool(got.map((x, i) => ({ ...x, now: up[i] })), 8, async (x) => {
    if (typeof x.now !== 'string') {
      if (x.now.summary.includes('too_many_write_operations')) return;
      throw x.now;
    }
    const back = await to.download(x.path);
    if (back.blob.size !== x.blob.size || (await hex(back.blob)) !== x.sum) throw new Error(`옮긴 파일이 원래 것과 다릅니다. 원래 파일은 그대로 있습니다 (${x.path})`);
    out[x.path] = [x.rev, back.rev];
  });
  return out;
}

/** 모두 옮기고 옮긴 곳을 적는다. 도중에 끊겼으면 이어서 한다. */
export async function moveAll(full: Dropbox, safe: Safe, on: (s: Step) => void): Promise<{ safe: Safe; map: Moved }> {
  const box = boxOf(full.auth, safe);
  let where: Where = { ...safe.where!, by: await deviceId() };
  let beat = 0;
  const say = async (state: Where['state']) => {
    where = { ...where, state, at: (beat = Date.now()) };
    await full.put(WHERE, JSON.stringify(where), { mode: 'overwrite' });
  };
  const w = await readWhere(full);
  if (w) {
    if (w.state === 'done') {
      if (w.id !== safe.vault.id) throw new Error('다른 기기에서 이미 암호화했습니다. 동기화를 누른 다음 이 기기를 열어 주세요');
      return { safe: { ...safe, where: w }, map: await readMoved(box) };
    }
    if (w.state === 'moving' && w.by !== where.by && Date.now() - w.at < 2 * BEAT) throw new Error('다른 기기에서 암호화하는 중입니다. 끝난 다음 이 기기를 열어 주세요');
  }
  await say('moving');
  let map = (await kvGet<Moved>('safeDone')) ?? {};
  for (let round = 0; ; round++) {
    const now = (await full.list(ROOT, null)).entries.filter((e) => mine(e) && worth(e));
    const left = now.filter((e) => map[e.path_lower]?.[0] !== e.rev);
    const extra = Object.keys(map).filter((p) => !now.some((e) => e.path_lower === p));
    // 그 사이 지워진 것은 새 자리에서도 지운다
    for (const p of extra) {
      // 9.0에서 옮기다 말았으면 사람이 둔 파일도 적혀 있다. 원래 자리의 것을 지우지 않게 기록에서만 뺀다
      if (kindOf(p)) await box.remove(p);
      delete map[p];
    }
    if (!left.length) {
      if (!extra.length) break;
      continue;
    }
    if (round > 20) throw new Error('다른 기기에서 계속 고치고 있어 마치지 못했습니다. 다른 기기의 Journal을 닫고 다시 해 주세요');
    // 최근 것부터. 큰 파일 여럿을 한꺼번에 들고 있지 않게 나눈다
    left.sort((a, b) => (b.server_modified ?? '').localeCompare(a.server_modified ?? ''));
    for (let i = 0; i < left.length; ) {
      let [n, size] = [0, 0];
      while (i + n < left.length && n < CHUNK && (!n || size + (left[i + n].size ?? 0) <= BYTES)) size += left[i + n++].size ?? 0;
      on({ what: '암호화해 옮기고 확인하는 중', done: now.length - left.length + i, all: now.length });
      const did = await carry(full, box, left.slice(i, i + n));
      map = await kvUpdate<Moved>('safeDone', {}, (m) => ({ ...m, ...did }));
      if (Date.now() - beat > BEAT) await say('moving');
      i += n;
    }
  }
  on({ what: '옮긴 것을 마지막으로 확인하는 중', done: 1, all: 1 });
  // 새 자리에 있는 것이 견준 것 그대로인지 목록으로 한 번 더 본다
  const there = new Map((await box.list(ROOT, null)).entries.map((e) => [e.path_lower, e.rev]));
  const missing = Object.entries(map).filter(([p, [, rev]]) => there.get(p) !== rev);
  if (missing.length) {
    await kvUpdate<Moved>('safeDone', {}, (m) => Object.fromEntries(Object.entries(m).filter(([p]) => !missing.some(([q]) => q === p))));
    throw new Error('옮긴 파일 가운데 드롭박스에 없는 것이 있습니다. 원래 파일은 그대로 있습니다. 다시 눌러 이어서 해 주세요');
  }
  await box.upload(MOVED, JSON.stringify(map), 'overwrite');
  await say('done');
  return { safe: { ...safe, where }, map };
}
export async function readMoved(box: SafeBox): Promise<Moved> {
  return (await readAt(box, MOVED, fixMoved)) ?? {};
}
/** 옮기다 그만둔다. 원래 파일은 그대로 두고, 기다리던 기기를 풀어 준다. */
export async function giveUp(full: Dropbox) {
  const next = await loadNext();
  // 옮기는 사이 깨졌으면 이 기기가 적던 것으로 고친다
  const w = await readWhere(full).catch((e) => { if (e instanceof Broken) return next?.where ?? null; throw e; });
  // 지우지 않고 적어 둔다. 전에 암호화했다가 끈 것을 아직 모르는 기기가 있을 수 있다
  if (w?.state === 'moving') await full.put(WHERE, JSON.stringify({ ...w, state: 'off', at: 0 } satisfies Where), { mode: 'overwrite' });
  if (next) await cutLink(boxOf(full.auth, next));
  await kvSet('safeNext', null);
  await kvSet('safeDone', null);
}

/* ---------- 이 기기를 새 자리에 맞추기 ---------- */
/**
 * 동기화 기록의 판 번호를 새 자리의 것으로 바꾼다. 메모는 그대로다. 암호화를 끄고 원래 자리로 돌아갈 때는 safe가 null이다.
 * 옮길 때의 판과 다른 것은 새 자리의 메모와 견주어 합친다. 도중에 꺼지면 옛 자리로 알고 있다가 처음부터 다시 한다.
 */
export async function adopt(safe: Safe | null, map: Moved): Promise<void> {
  const to = (path: string, rev: string | null) => (rev && map[path.toLowerCase()]?.[0] === rev ? map[path.toLowerCase()][1] : null);
  const same = (path: string, rev: string | null) => !!rev && Object.hasOwn(map, path.toLowerCase()) && map[path.toLowerCase()][1] === rev;
  await kvSet('cursor', null);
  await kvSet('home', true);
  await kvSet('bad', {});
  await kvSet('packs', null);
  await forgetLog();
  await remapMeta((path, rev) => (same(path, rev) ? rev : to(path, rev)));
  await updateGone((r) => {
    const rev = to(`${ROOT}/gone.json`, r.rev);
    return { ...r, rev, dirty: r.dirty || (!rev && Object.keys(r.gone).length > 0) };
  });
  await updateHand((r) => {
    const rev = to(`${ROOT}/hand.json`, r.rev);
    return { ...r, rev, dirty: r.dirty || (!rev && anyHand(r.hand)) };
  });
  await updateSymbols((r) => {
    const rev = to(`${ROOT}/symbols.json`, r.rev);
    return { ...r, rev, dirty: r.dirty || (!rev && r.list.length > 0) };
  });
  for (const f of await allFeeds()) await editFeed(f.id, (r) => ({ ...r, rev: to(feedPath(f.id), r.rev) }));
  await editVersions((await versionsOf()).filter((v) => v.uploaded && v.body && !map[versionPath(v).toLowerCase()]).map((v) => ({ ...v, uploaded: false })));
  await markFilesPending((id) => !map[filePath(id).toLowerCase()]);
  await editRecs((await allRecs()).map((r) => r.id), (r) => {
    if (!r.rev || same(notePath(r.id), r.rev)) return undefined;
    const rev = to(notePath(r.id), r.rev);
    return rev ? { ...r, rev } : { ...r, base: null, rev: null, dirty: true, ...(r.base ? { was: r.base } : {}) };
  });
  await saveSafe(safe);
  await kvSet('safeNext', null);
  await kvSet('safeDone', null);
  await kvSet('plainLeft', !!safe && !safe.lite);
}

/* ---------- 4. 원래 자리 치우기 ---------- */
/** 옮긴 뒤에 떠난 자리에 올라온 메모를 합친다. was는 옮길 때 그 메모가 암호화한 폴더에서 갖던 판이다 */
export async function absorbLate(box: SafeBox, late: Note, was: string | undefined): Promise<void> {
  const g = (await loadGone()).gone[late.id];
  if (isDead(g)) {
    if (!isRisen(late, g)) return;
    await revive([late.id]);
  }
  // 옮길 때의 글을 기준으로 삼는다. 드롭박스가 그 판을 더 가지고 있지 않으면 두 글을 모두 남긴다
  const base = was ? await box.download(`rev:${was}`).then((d) => parseNote(d.blob)).catch((e) => { if (isOffline(e)) throw e; return null; }) : null;
  let loser: Note | null = null;
  await updateRec(late.id, (r) => {
    loser = null;
    if (!r) return { id: late.id, note: late, base: null, rev: null, dirty: true };
    const m = mergeNote(base, r.note, late);
    if (sameNote(m.note, r.note)) return undefined;
    loser = m.loser;
    return { ...r, note: settle(m.note, Date.now()) ?? m.note, dirty: true };
  });
  if (loser) await leaveCopy(loser, late.web);
}

/**
 * 옛 자리에 남은 것을 살핀다. 옮긴 그대로인 것은 치우고, 달라진 것은 합친다.
 * @returns 합친 메모까지 올린 다음에 부를 것. 이때 옛 자리에서 지운다.
 */
/** 그 사이 어느 기기가 암호화를 끄기 시작했는지 */
const turning = async (box: SafeBox) => { const v = await gone(box.readVault()); return !v || !!parseVault(v.text).undo; };
export async function takeLate(box: SafeBox): Promise<(() => Promise<void>) | null> {
  // 암호화를 끄는 중이면 원래 자리에 있는 것은 풀어 놓은 사본이다
  if (box.place.only || box.undo) return null;
  if (box.left) await kvSet('plainLeft', true);
  if (!(await kvGet('plainLeft'))) return null;
  const { bare } = box;
  const list = ((await gone(bare.list(ROOT, null)))?.entries ?? []).filter(mine);
  // 목록을 받은 다음에 본다. 암호화를 끄는 기기는 끈다고 적은 뒤에 풀어 올리므로, 목록에 그것이 있으면 여기서 반드시 알게 된다
  if (await turning(box)) return null;
  const map = list.length ? await readMoved(box) : {};
  const did = (await kvGet<Record<string, string>>('late')) ?? {};
  const out: { path: string; rev: string; note?: string }[] = [];
  await pool(list, 6, async (e) => {
    const [path, rev] = [e.path_lower, e.rev!];
    if (map[path]?.[0] === rev) return void out.push({ path, rev });
    const kind = kindOf(path)!;
    if (kind === 'notes' && path.endsWith('.json')) {
      const d = await gone(bare.download(path));
      const n = d && (await parseNote(d.blob).catch(() => null));
      if (!d || d.rev !== rev) return;
      if (n && did[path] !== rev) {
        await absorbLate(box, n, path === notePath(n.id).toLowerCase() ? map[path]?.[1] : undefined);
        await kvUpdate<Record<string, string>>('late', {}, (l) => ({ ...l, [path]: rev }));
      }
      // 읽을 수 없는 것은 있는 그대로 옮겨 둔다
      if (!n && !(await gone(box.meta(path)))) await carry(bare, box, [e]);
      return void out.push({ path, rev, note: n?.id });
    }
    // notes에 있지만 메모가 아닌 것은 사람이 둔 것일 수 있어 사본을 남긴다
    if (kind === 'notes' || kind === 'files' || kind === 'history' || path.includes('/calendar/edits/')) {
      if (!(await gone(box.meta(path)))) {
        const did = await carry(bare, box, [e]);
        if (did[path]?.[0] !== rev) return;
      }
    } else if (kind === 'meta.json') {
      const m = await readAt(bare, path, fixMeta);
      if (m) await editMeta((x) => mergeMeta(x, m));
    } else if (kind === 'symbols.json') {
      // 옮기는 사이에 다른 기기에서 담은 블록
      const l = await readAt(bare, path, fixSymbols);
      if (l) await updateSymbols((r) => ({ ...r, list: mergeSymbols(r.list, l), dirty: true }));
    }
    out.push({ path, rev });
  });
  return async () => {
    const ready: typeof out = [];
    for (const x of out) if (!x.note || !(await getRec(x.note))?.dirty) ready.push(x);
    const ok = await bare.removeMany(ready);
    const clean = ok.every(Boolean) && ready.length === list.length && (await fence(box));
    if (!clean) return;
    box.left = false;
    await kvSet('plainLeft', false);
    await kvSet('late', null);
  };
}

const SIGN = '이 폴더에 있던 것은 암호화해서 옮겼습니다. Journal 8.3부터 읽을 수 있습니다.\n옛 버전의 Journal이 암호화하지 않은 메모를 다시 올리지 못하게 이 파일을 두었습니다. 지우지 마세요.\n';
/** 암호화하기 전의 자리에서 앱이 쓰던 폴더 */
const USED = /^\/journal\/(notes|files|history|calendar|log|pack|heard|found)(\/|$)/;
/** 비워진 폴더를 치우고 그 자리를 막는다. @returns 그 사이 새로 올라온 것이 있으면 false */
async function fence(box: SafeBox): Promise<boolean> {
  const { bare } = box;
  const all = ((await gone(bare.list(ROOT, null)))?.entries ?? []);
  if (all.some(mine) || (await turning(box))) return false;
  // 앱이 쓰던 폴더 가운데 비어 있는 것을 가장 바깥 것만 지운다. 사람이 둔 파일이 있는 폴더는 둔다
  const files = all.filter((e) => e['.tag'] === 'file');
  const empty = all.filter((e) => e['.tag'] === 'folder' && USED.test(e.path_lower) && !files.some((x) => x.path_lower.startsWith(`${e.path_lower}/`)));
  for (const e of empty) if (!empty.some((x) => x !== e && e.path_lower.startsWith(`${x.path_lower}/`))) await bare.remove(e.path_lower);
  for (const f of FENCES) if (!all.some((e) => e['.tag'] === 'file' && e.path_lower === f)) await gone(bare.put(`/Journal${f.slice(ROOT.length)}`, SIGN, { mode: 'add' })).catch((e) => { if (!(e instanceof DbxError && e.conflict)) throw e; });
  return true;
}
/** 옮기는 데 필요한 자리. 다 옮기고 지울 때까지는 두 벌이 있다 */
export const roomFor = (entries: Entry[]) => entries.filter((e) => mine(e) && worth(e)).reduce((n, e) => n + (e.size ?? 0) + OVER, 0);
