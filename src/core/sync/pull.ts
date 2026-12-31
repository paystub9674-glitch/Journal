/* 바뀐 것 받기 */
import { kvGet, allRecs, markFilesPending, kvUpdate, getFeed, editFeed, getRec, kvSet, updateRec, type Rec } from '../db';
import { takeAlerts } from '../alerts';
import { seeClaude, takeOrders, type OrderFile } from '../claude';
import { Dropbox, DbxError, pool, type Entry } from '../dropbox';
import { loadGone, loadGraves, isDead } from '../gone';
import { pullVersions, HISTORY } from '../history';
import { noteFiles, type Note } from '../model';
import { takePacks, seePacks, noteChanged } from '../pack';
import { PASS, isRoom, readPass, seeRooms } from '../room/info';
import { RoomLostError, WHERE, SafeBox, isFence, readWhere, unfence } from '../safe';
import { isUnread } from '../thin';
import { FILES, FOLDER, GONE, META, ROOT, feedIdOf, feedPath, filePath, noteIdOf, notePath } from './paths';
import { freshMeta, loadMeta } from './meta';
import { apart, type Bad } from './bad';
import { fetchNote } from './notes';
import { freshGone, needFiles, vanished } from './gone';
import { SHARED, takeShared } from './shared';
import { replay, seeEdits, takeEdits } from './events';
import { checkMoved } from './moved';
import { heldIds, holdBack, rescue, tear } from './held';
import { forgetRemote } from './round';

/** 받는 동안 화면에 바로 보여 줄 수 있게 알린다 */
export interface Follow {
  /** 새 기기가 글 묶음에서 꺼내 저장한 메모. 폴더 목록을 받은 뒤에 부른다. */
  packed: (recs: Rec[]) => void | Promise<void>;
  /** 첨부에서 읽은 글자를 넣었다 */
  read: () => void;
  /** 받을 메모 all개 가운데 done개를 받았다 */
  some: (done: number, all: number) => void;
  /** 다 받았다. n은 바뀐 메모의 수 */
  pulled: (n: number) => Promise<void>;
}
export const silent: Follow = { packed: () => {}, read: () => {}, some: () => {}, pulled: async () => {} };

/** 폴더와 글 묶음을 먼저 받는다. 받지 못해도 뒤에서 다시 받으므로 넘어간다. */
function ahead(dbx: Dropbox, on: Follow) {
  const folders = freshMeta(dbx).catch(() => {});
  return { folders, ...takePacks(dbx, { got: async (recs) => (await folders, on.packed(recs)), read: on.read }) };
}

/** @returns alerted: 프로그램이 보낸 알림이 적힌 메모, orders: Claude가 시킨 일 가운데 이 기기가 맡은 것 */
export async function pull(dbx: Dropbox, on: Follow): Promise<{ alerted: string[]; orders: OrderFile[] }> {
  let cursor = (await kvGet<string>('cursor')) ?? null;
  // 새 기기면 목록을 기다리지 않고 글 묶음을 함께 받는다
  const fresh = !cursor && !(await allRecs()).length;
  let first = fresh ? ahead(dbx, on) : null;
  let page: { entries: Entry[]; cursor: string };
  try {
    page = await dbx.list(ROOT, cursor);
  } catch (e) {
    if (!(e instanceof DbxError && (e.reset || e.notFound))) throw e;
    if (e.notFound) {
      // 처음 연결했거나 폴더가 통째로 사라졌다. 이 기기의 메모를 '지워진 메모'로 보지 않고 다시 올린다.
      await dbx.createFolder(FOLDER);
      await forgetRemote();
      await markFilesPending();
    }
    cursor = null;
    page = await dbx.list(ROOT, null);
  }

  // 같은 경로가 여러 번 나오면 마지막 것이 현재 상태다
  const latest = new Map<string, Entry>();
  for (const e of page.entries) latest.set(e.path_lower, e);
  try {
    await checkMoved(dbx, latest.get(WHERE));
    // 암호화를 껐는데 막아 둔 파일이 남았거나 늦게 생겼으면 치운다. 그대로 두면 아무것도 올리지 못한다
    if (!(dbx instanceof SafeBox) && [...latest.values()].some((e) => e['.tag'] === 'file' && isFence(e.path_lower)) && (await readWhere(dbx))?.state === 'off') await unfence(dbx);
  } catch (e) {
    // 먼저 받기 시작한 것이 뒤늦게 저장되지 않게 기다린다
    await first?.notes;
    throw e;
  }
  if (isRoom(dbx)) {
    const e = latest.get(PASS);
    if (e ? e['.tag'] !== 'file' : !cursor) throw new RoomLostError();
    // 이어 쓸 연결이 새로 와 있으면 바꾼다
    const p = e && (await readPass(dbx));
    if (p) dbx.renew(p);
  } else if (dbx instanceof SafeBox && !dbx.place.only) await seeRooms(dbx, latest, !cursor);
  // 메모보다 삭제 기록을 먼저 본다
  const tomb = latest.get(GONE);
  if (tomb ? tomb.rev !== (await loadGone()).rev || tomb['.tag'] === 'deleted' : !cursor && !!(await loadGone()).rev) await freshGone(dbx);
  let { gone } = await loadGone();
  const queued = new Set([...((await kvGet<string[]>('deletes')) ?? []), ...Object.keys(await loadGraves()).map(notePath)]);

  /** 이 기기에 있는 메모의 판. 전체 목록을 받았을 때만 견준다 */
  const revs = new Map<string, string | null>();
  let home = false;
  if (!cursor) {
    if (!fresh) {
      // 같은 계정에 다시 연결했고 거기에 메모가 있으면, 끊어 둔 사이 없어진 메모는 다른 기기에서 지운 것이다
      home = !!(await kvGet('home')) && [...latest.keys()].some(noteIdOf);
      // 메모가 하나도 없으면 하나씩 지운 것이 아니라 폴더째 비워진 것이다. 이 기기의 메모를 다시 올린다.
      if (![...latest.keys()].some(noteIdOf) && (await allRecs()).some((r) => r.rev && !isDead(gone[r.id]))) {
        await forgetRemote();
        await markFilesPending();
        // 드롭박스가 남겨 둔 마지막 판을 먼저 되살린다. 이 기기의 글로 바로 올리면 다른 기기가 나중에 쓴 글을 덮는다
        await pool((await allRecs()).filter((r) => r.was && !isDead(gone[r.id])), 8, async (r) => {
          const rev = await rescue(dbx, r.id);
          if (rev) latest.set(notePath(r.id), { '.tag': 'file', path_lower: notePath(r.id), rev } as Entry);
          else await updateRec(r.id, (x) => x && tear(x));
        });
      }
      // 처음 받다가 끊겼던 기기
      const recs = await allRecs();
      const ids = new Set(recs.map((r) => r.id));
      const missing = [...latest.keys()].filter((p) => noteIdOf(p) && !ids.has(noteIdOf(p)!)).length;
      if (missing + recs.filter((r) => isUnread(r.note)).length > 50) first = ahead(dbx, on);
    }
    await first?.notes;
    // 전체 목록에 없는데 전에 올린 적이 있는 메모는 다른 기기에서 지운 것이다
    for (const r of await allRecs()) {
      revs.set(r.id, r.rev);
      if ((r.rev || (home && r.was)) && !latest.has(notePath(r.id))) latest.set(notePath(r.id), { '.tag': 'deleted', path_lower: notePath(r.id) });
    }
    await kvUpdate<Record<string, Bad>>('bad', {}, (b) => Object.fromEntries(Object.entries(b).filter(([p]) => !p.startsWith(`${ROOT}/`) || latest.has(p))));
  }
  // 지웠다는 기록 없이 없어진 메모는 하나라도 지우지 않고 묻는다. 1차 로그인한 화면에서는 볼 수 없는 자리로 옮긴 것일 뿐이다
  const agreed = fresh || isRoom(dbx) ? [] : await holdBack(dbx, latest, gone, home);
  gone = (await loadGone()).gone;
  await seePacks(latest.values(), !cursor);

  const live = [...latest.values()].filter((e) => !queued.has(e.path_lower));
  // 처음 받을 때는 최근에 고친 메모부터
  if (!cursor) live.sort((a, b) => (b.server_modified ?? '').localeCompare(a.server_modified ?? ''));
  await pullVersions(live, !cursor);
  await seeClaude(live, !cursor);
  await seeEdits(latest, !cursor);
  await first?.folders;
  const all = live.filter((e) => e['.tag'] === 'file' && noteIdOf(e.path_lower)).length;
  let done = 0;
  let changed = agreed.length;
  const news: { note: Note; at: number }[] = agreed.map((r) => ({ note: r.note, at: Date.now() }));
  await pool(live.filter((e) => !e.path_lower.startsWith(HISTORY)), cursor ? 8 : 16, (e) => apart(e.path_lower, async () => {
    if (e.path_lower === META && e['.tag'] === 'file') {
      if ((await loadMeta()).rev === e.rev) return;
      return freshMeta(dbx);
    }
    const shared = SHARED.find((x) => x.path === e.path_lower);
    if (shared) {
      if (e['.tag'] !== 'file') await shared.lost();
      else if ((await shared.load()).rev !== e.rev) await takeShared(dbx, shared);
      return;
    }
    const feed = feedIdOf(e.path_lower);
    if (feed && e['.tag'] === 'file') {
      const have = await getFeed(feed);
      // 이 기기가 달력에서 방금 받은 것이 더 새것이다
      if (have?.rev === e.rev || have?.dirty) return;
      const d = await dbx.download(feedPath(feed));
      const text = await replay(feed, await d.blob.text());
      await editFeed(feed, (r) => (r.dirty ? r : { ...r, text, rev: d.rev }));
      return;
    }
    const id = noteIdOf(e.path_lower);
    if (!id) return;
    if (e['.tag'] === 'file') {
      if ((cursor ? (await getRec(id))?.rev : revs.get(id)) === e.rev) return void done++;
      // 목록을 받은 뒤 지워졌다면 다음 변경분에서 처리된다
      await fetchNote(dbx, id, gone);
      changed++;
      const got = await getRec(id);
      if (got) news.push({ note: got.note, at: Date.parse(e.server_modified ?? '') || Date.now() });
      on.some(++done, all);
    } else if (e['.tag'] === 'deleted') {
      const had = await getRec(id);
      if (!had?.rev && !(home && had?.was)) return;
      const lost = await vanished(dbx, id, { quiet: fresh });
      if (!lost) return;
      changed++;
      news.push({ note: lost.note, at: Date.parse(e.server_modified ?? '') || Date.now() });
    }
  }));
  // 다시 연결한 기기에만 남아 있는 지운 메모
  for (const r of await allRecs()) if (!r.rev && isDead(gone[r.id]) && (await vanished(dbx, r.id))) changed++;
  // 완전히 지운 메모의 첨부를 치우는 사이 다른 기기가 그 메모를 되살렸으면, 첨부도 되돌린다
  const dead = [...latest.values()].flatMap((e) => (e['.tag'] === 'deleted' && e.path_lower.startsWith(FILES) && !e.path_lower.slice(FILES.length).includes('/') ? [e.path_lower.slice(FILES.length)] : []));
  // 1차 로그인한 화면에는 아직 오지 않은 첨부가 있을 수 있으므로, 없어졌다고 알려 온 것만 본다
  if (isRoom(dbx) ? cursor && dead.length : dead.length || (!cursor && !fresh)) {
    // 지울지 묻고 있는 메모의 첨부는 남기기로 한 때에 되돌린다
    const held = await heldIds();
    const used = new Set((await allRecs()).flatMap((r) => (held.has(r.id) ? [] : noteFiles(r.note))));
    await needFiles(dbx, cursor ? dead.filter((f) => used.has(f)) : [...used].filter((f) => !latest.has(filePath(f))));
  }
  if (news.length) await noteChanged(news);
  if (!cursor) {
    await first?.words;
    // 읽은 글자를 묶음에서 받지 못한 메모는 하나씩 받는다. 글자가 빠진 채로 업무 기록이나 Claude에게 넘어가지 않게 한다.
    const rest = (await allRecs()).filter((r) => isUnread(r.note));
    await pool(rest, 8, (r) => apart(notePath(r.id), () => fetchNote(dbx, r.id)));
    changed += rest.length;
  }
  await on.pulled(changed);
  if (!isRoom(dbx)) await apart('일정 옮기기', () => takeEdits(dbx, live));
  let alerted: string[] = [];
  let orders: OrderFile[] = [];
  // 암호화한 메모만 연결한 기기에서는 그 폴더 밖을 볼 수 없다. 여기부터는 목록에 없으므로 할 일도 없다.
  await apart('프로그램이 보낸 알림', async () => (alerted = await takeAlerts(dbx, live, new Set((await loadMeta()).meta.folders.filter((f) => !f.deleted).map((f) => f.id)))));
  await apart('AI가 넣은 메모와 시킨 일', async () => (orders = await takeOrders(dbx, live)));
  await kvSet('home', null);
  await kvSet('cursor', page.cursor);
  return { alerted, orders };
}
