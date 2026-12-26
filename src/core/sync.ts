import { allFeeds, allRecs, clearWiki, dropFeed, dropFile, editFeed, getFeed, getFile, getRec, kvGet, kvSet, kvUpdate, markFilesPending, pendingFileIds, putFile, updateRec, type Rec } from './db';
import { takeAlerts } from './alerts';
import { pushClaude, seeClaude, takeOrders, type OrderFile } from './claude';
import { Dropbox, DbxError, pool, type Entry, type WriteMode } from './dropbox';
import { adoptTune, anyHand, loadHand, mergeHand, sameHand, updateHand, type Hand } from './hand';
import { forgetVersions, HISTORY, pullVersions, pushVersions } from './history';
import { editIcs, type EventEdit } from './ics';
import { mergeMeta, mergeNote, sameMeta, sameNote } from './merge';
import { emptyMeta, noteFiles, PAPER, uid, webFiles, type Meta, type Note } from './model';
import { keepPacks, mustRedo, noteChanged, seePacks, takePacks } from './pack';
import { settle } from './reminders';
import { loadSymbols, mergeSymbols, sameSymbols, updateSymbols, type SymSave } from './symbols';
import { fill, isThin, isUnread } from './thin';
import { exportRecords, syncWiki } from './wiki';

/*
 * 드롭박스 폴더 구조
 *   /Journal/notes/{메모 id}.json   메모 하나에 파일 하나
 *   /Journal/meta.json             폴더, 태그, 잠금 정보
 *   /Journal/pack/…                새 기기가 먼저 받는 글 묶음. pack.ts에서 다룬다
 *   /Journal/hand.json             고쳐 준 필기에서 배운 것. hand.ts에서 다룬다
 *   /Journal/symbols.json          스케치의 기호 서랍. symbols.ts에서 다룬다
 *   /Journal/files/{첨부 id}       사진, 도면, 필기, 첨부 파일
 *   /Journal/calendar/{id}.ics   구독하는 달력에서 받은 일정과 휴대폰의 캘린더
 *   /Journal/calendar/edits/{id}.json   휴대폰의 캘린더에 옮길 고친 일정. 맡은 휴대폰이 지운다
 *   /Journal/history/…             이전 버전. history.ts에서 다룬다
 *   /Journal/alerts/…              내가 만든 프로그램이 보낸 알림. alerts.ts에서 다룬다
 *   /Journal/claude/…              Claude가 읽을 자료와 시킨 일. claude.ts에서 다룬다
 *   /Journal/heard/…               휴대폰이 받은 알림을 어느 기기가 맡았는지. 안드로이드의 Heard.java에서 다룬다
 *   /업무위키/…                    wiki.ts에서 다룬다
 */
const FOLDER = '/Journal';
/** 드롭박스는 대소문자를 가리지 않고, 목록에는 소문자 경로(path_lower)로 알려 준다 */
export const ROOT = FOLDER.toLowerCase();
/** 앱 이름이 리메모이던 3.0까지 쓰던 폴더 */
const OLD = '/리메모';
const NOTES = `${ROOT}/notes/`;
export const notePath = (id: string) => `${NOTES}${id}.json`;
const META = `${ROOT}/meta.json`;
export const filePath = (id: string) => `${ROOT}/files/${id}`;
export const feedPath = (id: string) => `${ROOT}/calendar/${id}.ics`;
const EDITS = `${ROOT}/calendar/edits/`;
const feedIdOf = (path: string) => /\/calendar\/([^/]+)\.ics$/.exec(path)?.[1] ?? null;
const noteIdOf = (path: string) => (path.startsWith(NOTES) && path.endsWith('.json') ? path.slice(NOTES.length, -5) : null);

interface MetaRec {
  meta: Meta;
  rev: string | null;
  dirty: boolean;
}
const noMeta = (): MetaRec => ({ meta: emptyMeta(), rev: null, dirty: false });
export const loadMeta = async () => (await kvGet<MetaRec>('meta')) ?? noMeta();
export const editMeta = (fn: (m: Meta) => Meta) =>
  kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ ...r, meta: fn(r.meta), dirty: true }));

export const queueDelete = (paths: string[]) => kvUpdate<string[]>('deletes', [], (d) => [...new Set([...d, ...paths])]);

/** 3.0까지는 필기만 한 종이를 다른 이름으로 적었다 */
const parse = async (b: Blob) => JSON.parse((await b.text()).replaceAll('application/x-rememo-paper', PAPER));

/** 원격에서 받은 메모를 이 기기의 상태와 합친다. 밀려난 글은 사본으로 남긴다. */
async function absorb(id: string, remote: Note, rev: string): Promise<void> {
  let loser: Note | null = null;
  let spare: string[] = [];
  let web: Note['web'];
  await updateRec(id, (r) => {
    loser = null;
    spare = [];
    if (!r) return { id, note: remote, base: remote, rev, dirty: false };
    if (r.rev === rev) {
      // 덜 받은 메모에서 빠진 것만 채운다
      if (!isThin(r.note) && !(r.base && isThin(r.base))) return undefined;
      const note = r.dirty ? fill(r.note, remote) : remote;
      return { ...r, note, base: remote, dirty: r.dirty && !sameNote(note, remote) };
    }
    if (!r.dirty) return { ...r, note: remote, base: remote, rev };
    const m = mergeNote(r.base && fill(r.base, remote), fill(r.note, remote), remote);
    loser = m.loser;
    web = m.note.web;
    // 두 기기가 같은 웹페이지를 저장했으면 하나만 남긴다
    const kept = new Set(webFiles(m.note.web));
    spare = [...webFiles(r.note.web), ...webFiles(remote.web)].filter((f) => !kept.has(f) && !m.note.locked);
    const note = settle(m.note, Date.now()) ?? m.note;
    return { id, note, base: remote, rev, dirty: !sameNote(note, remote) };
  });
  if (spare.length) {
    for (const f of spare) await dropFile(f);
    await queueDelete(spare.map(filePath));
  }
  if (loser) {
    const l: Note = loser;
    const copy: Note = {
      ...l,
      id: uid(),
      title: `${l.title || '제목 없음'} (겹친 수정본)`,
      reminder: null,
      snoozeAt: null,
      firedAt: null,
      record: null,
      alert: undefined,
      // 같은 결제가 합계에 두 번 들어가지 않게 한다
      ledger: undefined,
      asked: undefined,
      web,
      updatedAt: Date.now()
    };
    await updateRec(copy.id, () => ({ id: copy.id, note: copy, base: null, rev: null, dirty: true }));
  }
}

async function absorbMeta(remote: Meta, rev: string) {
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => {
    const meta = mergeMeta(r.meta, remote);
    return { meta, rev, dirty: !sameMeta(meta, remote) };
  });
}

/** 메모와 별도로, 파일 하나를 모든 기기가 함께 고치는 것 */
interface Shared<T = unknown> {
  path: string;
  /** 드롭박스의 것을 마지막으로 직접 견준 시각을 적어 두는 곳 */
  seen: string;
  load(): Promise<{ body: T; rev: string | null; dirty: boolean }>;
  /** 받은 것을 이 기기의 것과 합친다 */
  absorb(remote: T, rev: string): Promise<unknown>;
  /** 올렸다. 그사이에 또 고쳤으면 다시 올린다. */
  sent(body: T, rev: string): Promise<unknown>;
  /** 드롭박스에 없다 */
  lost(): Promise<unknown>;
}
const HAND: Shared<Hand> = {
  path: `${ROOT}/hand.json`,
  seen: 'handAt',
  load: async () => (({ hand, rev, dirty }) => ({ body: hand, rev, dirty }))(await loadHand()),
  absorb: (remote, rev) =>
    updateHand((r) => {
      const hand = mergeHand(r.hand, remote);
      return { hand, rev, dirty: !sameHand(hand, remote) };
    }),
  sent: (body, rev) => updateHand((c) => ({ ...c, rev, dirty: !sameHand(c.hand, body) })),
  lost: () => updateHand((r) => ({ ...r, rev: null, dirty: anyHand(r.hand) }))
};
const SYMBOLS: Shared<SymSave[]> = {
  path: `${ROOT}/symbols.json`,
  seen: 'symbolsAt',
  load: async () => (({ list, rev, dirty }) => ({ body: list, rev, dirty }))(await loadSymbols()),
  absorb: (remote, rev) =>
    updateSymbols((r) => {
      const list = mergeSymbols(r.list, remote);
      return { list, rev, dirty: !sameSymbols(list, remote) };
    }),
  sent: (body, rev) => updateSymbols((c) => ({ ...c, rev, dirty: !sameSymbols(c.list, body) })),
  lost: () => updateSymbols((r) => ({ ...r, rev: null, dirty: r.list.length > 0 }))
};
const SHARED = [HAND, SYMBOLS] as Shared[];
async function takeShared(dbx: Dropbox, x: Shared) {
  const d = await dbx.download(x.path);
  await x.absorb(await parse(d.blob), d.rev);
}

/** 옛 이름의 폴더를 새 이름으로 바꾸고, 이 기기의 동기화 기록도 새 폴더에 맞춘다. 연결할 때마다 한 번만 한다. */
async function moveHome(dbx: Dropbox) {
  if ((await kvGet<string>('root')) === ROOT) return;
  const deletes = ((await kvGet<string[]>('deletes')) ?? []).map((p) => (p.startsWith(`${OLD}/`) ? ROOT + p.slice(OLD.length) : p));
  // 새 폴더가 생긴 뒤에 옛 버전 앱이 옛 폴더를 다시 만들었다. 이 기기의 메모가 '지워진 메모'가 되지 않게 새 폴더와 합친다.
  if ((await dbx.move(OLD, FOLDER)) === 'both') {
    await forgetRemote();
    await markFilesPending();
  }
  await kvSet('cursor', null);
  await kvSet('deletes', deletes);
  await kvSet('root', ROOT);
}

/* ---------- 휴대폰의 캘린더에 옮길 고친 일정 ---------- */
export interface Waiting {
  edit: EventEdit;
  /** 드롭박스에 올렸는지 */
  sent: boolean;
}
export const waitingEdits = async () => (await kvGet<Waiting[]>('calEdits')) ?? [];
const editWaiting = (fn: (l: Waiting[]) => Waiting[]) => kvUpdate<Waiting[]>('calEdits', [], fn);
export const queueEdit = (edit: EventEdit) => editWaiting((l) => [...l, { edit, sent: false }]);

/** 휴대폰이 가져간 것은 더 기다리지 않는다. 가져간 파일은 드롭박스에서 사라진다. */
async function seeEdits(latest: Map<string, Entry>, whole: boolean) {
  const at = (w: Waiting) => latest.get(`${EDITS}${w.edit.id.toLowerCase()}.json`);
  if ((await waitingEdits()).some((w) => w.sent && (at(w)?.['.tag'] === 'deleted' || (whole && !at(w)))))
    await editWaiting((l) => l.filter((w) => !w.sent || !(at(w)?.['.tag'] === 'deleted' || (whole && !at(w)))));
}
/** 휴대폰이 아직 옮기지 않은 것은 새로 받은 사본에도 고친 대로 보여 준다 */
async function replay(feed: string, text: string): Promise<string> {
  for (const w of await waitingEdits()) if (w.edit.feed === feed) text = (await editIcs(text, w.edit).catch(() => null))?.text ?? text;
  return text;
}
async function pushEdits(dbx: Dropbox) {
  for (const w of await waitingEdits()) {
    if (w.sent) continue;
    await dbx.upload(`${EDITS}${w.edit.id}.json`, JSON.stringify(w.edit), 'overwrite');
    await editWaiting((l) => l.map((x) => (x.edit.id === w.edit.id ? { ...x, sent: true } : x)));
  }
}
/** 휴대폰에서만 있다. has: 그 캘린더가 이 기기에 있는지, apply: 이 기기의 캘린더에 옮긴다 */
let phone: { has: (feed: string) => Promise<boolean>; apply: (e: EventEdit) => Promise<void> } | null = null;
export const onEdits = (p: typeof phone) => (phone = p);
/** 휴대폰이 여러 대여도 한 대만 옮긴다. 파일을 지운 기기가 맡은 것이다. 지우고 옮기기 전에 앱이 꺼질 수 있어 먼저 적어 둔다. */
async function takeEdits(dbx: Dropbox, entries: Entry[]) {
  if (!phone) return;
  const done = new Set<string>();
  for (const e of (await kvGet<EventEdit[]>('calMine')) ?? []) {
    await phone.apply(e);
    done.add(e.id);
    await dbx.remove(`${EDITS}${e.id}.json`);
    await kvUpdate<EventEdit[]>('calMine', [], (l) => l.filter((x) => x.id !== e.id));
  }
  for (const e of entries) {
    if (e['.tag'] !== 'file' || !e.path_lower.startsWith(EDITS)) continue;
    let edit: EventEdit;
    try {
      edit = JSON.parse(await (await dbx.download(e.path_lower)).blob.text());
    } catch (err) {
      if (err instanceof DbxError && !err.notFound) throw err;
      continue;
    }
    if (done.has(edit.id) || !(await phone.has(edit.feed))) continue;
    await kvUpdate<EventEdit[]>('calMine', [], (l) => [...l, edit]);
    if (await dbx.remove(e.path_lower)) await phone.apply(edit);
    await kvUpdate<EventEdit[]>('calMine', [], (l) => l.filter((x) => x.id !== edit.id));
  }
}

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
const silent: Follow = { packed: () => {}, read: () => {}, some: () => {}, pulled: async () => {} };

/** 폴더와 글 묶음을 먼저 받는다. 받지 못해도 뒤에서 다시 받으므로 넘어간다. */
function ahead(dbx: Dropbox, on: Follow) {
  const folders = dbx.download(META).then(async (d) => absorbMeta(await parse(d.blob), d.rev)).catch(() => {});
  return { folders, ...takePacks(dbx, { got: async (recs) => (await folders, on.packed(recs)), read: on.read }) };
}
/** 메모 하나를 차례를 기다리지 않고 받는다. 덜 받은 메모면 빠진 것을 채운다. */
export async function fetchNote(dbx: Dropbox, id: string): Promise<void> {
  try {
    const d = await dbx.download(notePath(id));
    await absorb(id, await parse(d.blob), d.rev);
  } catch (e) {
    if (!(e instanceof DbxError && e.notFound)) throw e;
    // 드롭박스에 없으면 채울 데가 없다. 미리보기는 이 기기에서 다시 만든다.
    await updateRec(id, (r) => (r && isThin(r.note) ? { ...r, note: fill(r.note, null) } : undefined));
  }
}

/** @returns alerted: 프로그램이 보낸 알림이 적힌 메모, orders: Claude가 시킨 일 가운데 이 기기가 맡은 것 */
async function pull(dbx: Dropbox, on: Follow): Promise<{ alerted: string[]; orders: OrderFile[] }> {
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

  const queued = new Set((await kvGet<string[]>('deletes')) ?? []);
  // 같은 경로가 여러 번 나오면 마지막 것이 현재 상태다
  const latest = new Map<string, Entry>();
  for (const e of page.entries) latest.set(e.path_lower, e);

  /** 이 기기에 있는 메모의 판. 전체 목록을 받았을 때만 견준다 */
  const revs = new Map<string, string | null>();
  if (!cursor) {
    if (!fresh) {
      // 메모가 하나도 없으면 하나씩 지운 것이 아니라 폴더째 비워진 것이다. 이 기기의 메모를 다시 올린다.
      if (![...latest.keys()].some(noteIdOf) && (await allRecs()).some((r) => r.rev)) {
        await forgetRemote();
        await markFilesPending();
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
      if (r.rev && !latest.has(notePath(r.id))) latest.set(notePath(r.id), { '.tag': 'deleted', path_lower: notePath(r.id) });
    }
  }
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
  let changed = 0;
  const news: { note: Note; at: number }[] = [];
  await pool(live.filter((e) => !e.path_lower.startsWith(HISTORY)), cursor ? 8 : 16, async (e) => {
    if (e.path_lower === META && e['.tag'] === 'file') {
      if ((await loadMeta()).rev === e.rev) return;
      const d = await dbx.download(META);
      return absorbMeta(await parse(d.blob), d.rev);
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
      await fetchNote(dbx, id);
      changed++;
      const got = await getRec(id);
      if (got) news.push({ note: got.note, at: Date.parse(e.server_modified ?? '') || Date.now() });
      on.some(++done, all);
    } else if (e['.tag'] === 'deleted') {
      let gone: Rec | null = null;
      await updateRec(id, (r) => {
        gone = null;
        if (!r || !r.rev) return undefined;
        // 지워진 뒤 이 기기에서 고친 내용이 있으면 살린다
        if (r.dirty) return { ...r, base: null, rev: null };
        gone = r;
        return null;
      });
      if (!gone) return;
      changed++;
      news.push({ note: (gone as Rec).note, at: Date.parse(e.server_modified ?? '') || Date.now() });
      for (const f of noteFiles((gone as Rec).note)) await dropFile(f);
    }
  });
  if (news.length) await noteChanged(news);
  if (!cursor) {
    await first?.words;
    // 읽은 글자를 묶음에서 받지 못한 메모는 하나씩 받는다. 글자가 빠진 채로 업무 기록이나 Claude에게 넘어가지 않게 한다.
    const rest = (await allRecs()).filter((r) => isUnread(r.note));
    await pool(rest, 8, (r) => fetchNote(dbx, r.id));
    changed += rest.length;
  }
  await on.pulled(changed);
  await takeEdits(dbx, live);
  const alerted = await takeAlerts(dbx, live, new Set((await loadMeta()).meta.folders.filter((f) => !f.deleted).map((f) => f.id)));
  const orders = await takeOrders(dbx, live);
  await kvSet('cursor', page.cursor);
  return { alerted, orders };
}

const modeFor = (rev: string | null): WriteMode => (rev ? { '.tag': 'update', update: rev } : 'add');

/** 올리는 동안 사용자가 또 고쳤을 수 있으므로, 올린 내용과 지금 내용을 비교해 남은 변경을 판단한다 */
const uploaded = (id: string, sent: Note, rev: string) =>
  updateRec(id, (r) => r && { ...r, base: sent, rev, dirty: !sameNote(r.note, sent) });

async function pushNotes(dbx: Dropbox) {
  for (let round = 0; round < 4; round++) {
    let dirty = (await allRecs()).filter((r) => r.dirty);
    // 덜 받은 메모를 그대로 올리면 빠진 것이 사라진다
    const thin = dirty.filter((r) => isThin(r.note));
    if (thin.length) {
      await pool(thin, 8, (r) => fetchNote(dbx, r.id));
      dirty = (await allRecs()).filter((r) => r.dirty && !isThin(r.note));
    }
    if (!dirty.length) return;
    if (dirty.some((r) => r.note.locked && r.base && !r.base.locked)) await mustRedo();
    await noteChanged(dirty.map((r) => ({ note: r.note, at: null })));
    let conflicts = 0;
    const resolve = async (id: string) => {
      conflicts++;
      try {
        const d = await dbx.download(notePath(id));
        await absorb(id, await parse(d.blob), d.rev);
      } catch (e) {
        if (!(e instanceof DbxError && e.notFound)) throw e;
        await updateRec(id, (r) => r && { ...r, base: null, rev: null });
      }
    };
    for (let i = 0; i < dirty.length; i += 200) {
      const chunk = dirty.slice(i, i + 200);
      if (chunk.length > 4) {
        const res = await dbx.uploadMany(
          chunk.map((r) => ({ path: notePath(r.id), body: JSON.stringify(r.note), mode: modeFor(r.rev) }))
        );
        for (let k = 0; k < chunk.length; k++) {
          const x = res[k];
          if (typeof x === 'string') await uploaded(chunk[k].id, chunk[k].note, x);
          else if (x.conflict) await resolve(chunk[k].id);
          else if (!x.summary.includes('too_many_write_operations')) throw x;
          else conflicts++;
        }
      } else {
        for (const r of chunk) {
          try {
            await uploaded(r.id, r.note, await dbx.upload(notePath(r.id), JSON.stringify(r.note), modeFor(r.rev)));
          } catch (e) {
            if (!(e instanceof DbxError && e.conflict)) throw e;
            await resolve(r.id);
          }
        }
      }
    }
    if (!conflicts) return;
  }
}

async function pushMeta(dbx: Dropbox) {
  for (let i = 0; i < 4; i++) {
    const r = await loadMeta();
    if (!r.dirty) return;
    try {
      const rev = await dbx.upload(META, JSON.stringify(r.meta), modeFor(r.rev));
      await kvUpdate<MetaRec>('meta', noMeta(), (c) => ({ ...c, rev, dirty: !sameMeta(c.meta, r.meta) }));
      return;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      const d = await dbx.download(META);
      await absorbMeta(await parse(d.blob), d.rev);
    }
  }
}

const WEEK = 7 * 86_400_000;
/** 배운 것과 기호 서랍은 바뀔 때마다 나눈다. 혹시 놓친 것이 있어도 일주일에 한 번은 드롭박스의 것을 직접 받아 견준다. */
async function checkShared(dbx: Dropbox) {
  await adoptTune();
  for (const x of SHARED) {
    const due = Date.now() - ((await kvGet<number>(x.seen)) ?? 0) >= WEEK;
    if (due)
      try {
        await takeShared(dbx, x);
      } catch (e) {
        if (!(e instanceof DbxError && e.notFound)) throw e;
        await x.lost();
      }
    await pushShared(dbx, x);
    if (due) await kvSet(x.seen, Date.now());
  }
}

async function pushShared(dbx: Dropbox, x: Shared) {
  for (let i = 0; i < 4; i++) {
    const { body, rev, dirty } = await x.load();
    if (!dirty) return;
    try {
      await x.sent(body, await dbx.upload(x.path, JSON.stringify(body), modeFor(rev)));
      return;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      try {
        await takeShared(dbx, x);
      } catch (err) {
        if (!(err instanceof DbxError && err.notFound)) throw err;
        await x.lost();
      }
    }
  }
}

async function pushFiles(dbx: Dropbox) {
  for (const id of await pendingFileIds()) {
    const f = await getFile(id);
    if (!f) continue;
    await dbx.upload(filePath(id), f.blob, 'overwrite');
    const now = await getFile(id);
    if (now) await putFile({ ...now, uploaded: true });
  }
}

async function pushFeeds(dbx: Dropbox) {
  const live = new Set((await loadMeta()).meta.feeds?.filter((f) => !f.deleted).map((f) => f.id));
  for (const f of await allFeeds()) {
    // 다른 기기에서 구독을 끊었다
    if (!live.has(f.id)) await dropFeed(f.id);
    else if (f.dirty) {
      const rev = await dbx.upload(feedPath(f.id), f.text, 'overwrite');
      await editFeed(f.id, (r) => ({ ...r, rev, dirty: r.text !== f.text }));
    }
  }
}

async function pushDeletes(dbx: Dropbox) {
  const list = (await kvGet<string[]>('deletes')) ?? [];
  if (list.some(noteIdOf)) await mustRedo();
  for (const p of list) {
    await dbx.remove(p);
    await kvUpdate<string[]>('deletes', [], (d) => d.filter((x) => x !== p));
  }
}

/**
 * 받기 → 올리기. 첨부를 메모보다 먼저 올려 다른 기기에서 빈 사진이 보이지 않게 한다.
 * now: 방금 고친 메모도 기다리지 않고 업무 기록으로 내보낸다.
 * @returns wiki: 업무위키 문서가 바뀌었는지, alerted: 프로그램이 보낸 알림이 적힌 메모, orders: Claude가 시킨 일
 */
export async function syncOnce(dbx: Dropbox, now = false, on = silent): Promise<{ wiki: boolean; alerted: string[]; orders: OrderFile[] }> {
  await moveHome(dbx);
  const { alerted, orders } = await pull(dbx, on);
  await pushMeta(dbx);
  await checkShared(dbx);
  await pushFeeds(dbx);
  await pushEdits(dbx);
  await pushFiles(dbx);
  // 다른 기기가 고친 메모를 받았을 때 고치기 전의 내용도 이미 있게 한다
  await pushVersions(dbx);
  await pushNotes(dbx);
  await pushDeletes(dbx);
  let changed = await syncWiki(dbx);
  if (await exportRecords(dbx, (await loadMeta()).meta, now)) {
    changed = true;
    await pushNotes(dbx);
  }
  const recs = await allRecs();
  await keepPacks(dbx, recs);
  await pushClaude(dbx, recs.map((r) => r.note), (await loadMeta()).meta, now);
  return { wiki: changed, alerted, orders };
}

/** 다른 계정에 연결해도 이 기기의 메모가 '지워진 메모'로 취급되지 않도록 동기화 기록을 비운다 */
export async function forgetRemote() {
  await kvSet('cursor', null);
  await kvSet('wikiCursor', null);
  await kvSet('wikiFound', null);
  await clearWiki();
  await kvSet('deletes', []);
  await kvSet('claudeSeen', {});
  await kvSet('packs', null);
  await kvSet('claudeAt', null);
  await forgetVersions();
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ ...r, rev: null, dirty: true }));
  for (const x of SHARED) {
    await x.lost();
    await kvSet(x.seen, null);
  }
  for (const f of await allFeeds()) await editFeed(f.id, (r) => ({ ...r, rev: null, dirty: !!r.text }));
  for (const r of await allRecs()) await updateRec(r.id, (x) => x && { ...x, note: fill(x.note, null), base: null, rev: null, dirty: true });
}
