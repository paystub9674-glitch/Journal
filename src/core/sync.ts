import { allFeeds, allRecs, clearWiki, dropFeed, dropFile, editFeed, editRecs, getFeed, getFile, getRec, kvGet, kvSet, kvUpdate, markFilesPending, pendingFileIds, putFile, updateRec, type Rec } from './db';
import { takeAlerts } from './alerts';
import { pushClaude, seeClaude, takeOrders, type OrderFile } from './claude';
import { AuthLostError, Dropbox, DbxError, pool, type Entry, type WriteMode } from './dropbox';
import { dropGraves, isDead, isNews, isOld, isRisen, keepLost, loadGone, loadGraves, mark, mergeGone, putGone, revive, sameGone, sweepLost, updateGone, wrote, type GoneMap, type GoneRec } from './gone';
import { adoptTune, anyHand, deviceId, loadHand, mergeHand, sameHand, updateHand, type Hand } from './hand';
import { dropHistory, forgetVersions, heldByVersions, HISTORY, pullVersions, pushVersions } from './history';
import { editIcs, type EventEdit } from './ics';
import { forgetLog, log, pushLog } from './log';
import type { Where } from './keys';
import { undelete } from './lost';
import { mergeMeta, mergeNote, sameMeta, sameNote } from './merge';
import { takeSealed } from './back';
import { takeLate } from './move';
import { emptyMeta, noteFiles, PAPER, uid, webFiles, type Meta, type Note } from './model';
import { keepPacks, mustRedo, noteChanged, seePacks, takePacks } from './pack';
import { settle } from './reminders';
import { isFence, SafeBox, SealError, unfence, WHERE } from './safe';
import { loadSymbols, mergeSymbols, sameSymbols, updateSymbols, type SymSave } from './symbols';
import { fill, isThin, isUnread } from './thin';
import { hash } from './records';
import { exportRecords, INBOX, syncWiki, WIKI } from './wiki';

/*
 * 드롭박스 폴더 구조
 *   /Journal/notes/{메모 id}.json   메모 하나에 파일 하나
 *   /Journal/meta.json             폴더, 태그, 잠금 정보
 *   /Journal/pack/…                새 기기가 먼저 받는 글 묶음. pack.ts에서 다룬다
 *   /Journal/hand.json             고쳐 준 필기에서 배운 것. hand.ts에서 다룬다
 *   /Journal/symbols.json          스케치의 블록 서랍. symbols.ts에서 다룬다
 *   /Journal/gone.json             완전히 지운 메모의 기록. gone.ts에서 다룬다
 *   /Journal/log/{기기}.json       언제 왜 바꾸거나 지웠는지. log.ts에서 다룬다
 *   /Journal/files/{첨부 id}       사진, 도면, 필기, 첨부 파일
 *   /Journal/calendar/{id}.ics   구독하는 달력에서 받은 일정과 휴대폰의 캘린더
 *   /Journal/calendar/edits/{id}.json   휴대폰의 캘린더에 옮길 고친 일정. 맡은 휴대폰이 지운다
 *   /Journal/history/…             이전 버전. history.ts에서 다룬다
 *   /Journal/alerts/…              내가 만든 프로그램이 보낸 알림. alerts.ts에서 다룬다
 *   /Journal/claude/…              Claude가 읽을 자료와 시킨 일. claude.ts에서 다룬다
 *   /Journal/heard/…               휴대폰이 받은 알림을 어느 기기가 맡았는지. 안드로이드의 Heard.java에서 다룬다
 *   /업무위키/…                    wiki.ts에서 다룬다
 *   /Journal/where.json            암호화했으면 어디에 있는지. keys.ts
 * 암호화한 뒤에는 alerts와 claude를 뺀 것이 모두 암호화한 폴더에 있다. 경로는 여기 적은 대로 쓰고 safe.ts가 바꾼다.
 */
const FOLDER = '/Journal';
/** 드롭박스는 대소문자를 가리지 않고, 목록에는 소문자 경로(path_lower)로 알려 준다 */
export const ROOT = FOLDER.toLowerCase();
/** 앱 이름이 리메모이던 3.0까지 쓰던 폴더 */
const OLD = '/리메모';
const NOTES = `${ROOT}/notes/`;
export const notePath = (id: string) => `${NOTES}${id}.json`;
const META = `${ROOT}/meta.json`;
const GONE = `${ROOT}/gone.json`;
const FILES = `${ROOT}/files/`;
export const filePath = (id: string) => FILES + id;
export const feedPath = (id: string) => `${ROOT}/calendar/${id}.ics`;
const EDITS = `${ROOT}/calendar/edits/`;
const feedIdOf = (path: string) => /\/calendar\/([^/]+)\.ics$/.exec(path)?.[1] ?? null;
export const noteIdOf = (path: string) => (path.startsWith(NOTES) && path.endsWith('.json') ? path.slice(NOTES.length, -5) : null);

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

/* ---------- 문제 있는 파일 ---------- */
/** 받았지만 내용을 읽을 수 없다 */
class Broken extends Error {}
export interface Bad {
  /** 드롭박스 안의 경로나 하던 일의 이름 */
  path: string;
  at: number;
  why: string;
}
export const loadBad = async () => (await kvGet<Record<string, Bad>>('bad')) ?? {};
const markBad = async (path: string, e: unknown) => {
  const why = e instanceof Error ? e.message : String(e);
  console.warn(path, e);
  if ((await loadBad())[path]?.why === why) return;
  await kvUpdate<Record<string, Bad>>('bad', {}, (b) => ({ ...b, [path]: { path, at: Date.now(), why } }));
};
const clearBad = async (path: string) => {
  if ((await loadBad())[path]) await kvUpdate<Record<string, Bad>>('bad', {}, ({ [path]: _, ...rest }) => rest);
};
/** 그 파일만의 문제인지. 인터넷이 끊겼거나 저장 공간이 없는 것처럼 다른 파일도 마찬가지면 아니다. */
const onlyThis = (e: unknown) => e instanceof Broken || e instanceof SealError || (e instanceof DbxError && (e.status === 409 || e.status === 413) && !/insufficient_space|too_many/.test(e.summary));
/** 파일 하나나 일 하나가 잘못되어도 나머지는 계속한다. 다음에 잘 되면 표시를 지운다. */
async function apart(path: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
    await clearBad(path);
  } catch (e) {
    if (!onlyThis(e)) throw e;
    await markBad(path, e);
  }
}

/** 3.0까지는 필기만 한 종이를 다른 이름으로 적었다 */
const parse = async (b: Blob) => {
  const text = (await b.text()).replaceAll('application/x-rememo-paper', PAPER);
  try {
    return JSON.parse(text);
  } catch {
    throw new Broken('파일의 내용이 깨져 있어 읽을 수 없습니다');
  }
};
export const parseNote = async (b: Blob): Promise<Note> => {
  const n = await parse(b);
  if (!n || typeof n !== 'object' || typeof n.id !== 'string' || typeof n.title !== 'string' || !Array.isArray(n.attachments) || !Array.isArray(n.tags) || !('content' in n)) throw new Broken('메모의 모양이 아닙니다');
  return { ...n, text: n.text ?? '', editedAt: n.editedAt ?? n.updatedAt ?? 0, updatedAt: n.updatedAt ?? 0, createdAt: n.createdAt ?? 0 };
};

/** 풀리지 않는 파일은 글이 깨진 파일처럼 다룬다. 이 기기에 멀쩡한 것이 있으면 그것으로 고쳐 쓴다. */
const take = (dbx: Dropbox, path: string): Promise<{ blob: Blob; rev: string }> =>
  dbx.download(path).catch((e) => {
    if (e instanceof SealError && e.rev) return { blob: new Blob([]), rev: e.rev };
    throw e;
  });

/** 밀려난 글을 따로 남긴다 */
export async function leaveCopy(l: Note, web: Note['web']): Promise<void> {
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
  await log('copy', [copy], '두 기기에서 같은 메모를 함께 고쳐 밀려난 글을 따로 남겼습니다');
}

/** 원격에서 받은 메모를 이 기기의 상태와 합친다. 밀려난 글은 사본으로 남긴다. */
async function absorb(id: string, remote: Note, rev: string): Promise<void> {
  let loser: Note | null = null;
  let spare: string[] = [];
  let web: Note['web'];
  const g = (await loadGone()).gone[id];
  /** 지운 기기가 보고 지운 글이고, 그 뒤로 고치지 않았다 */
  const erased = (n: Note) => !!g?.h.includes(mark(n)) && n.editedAt <= g.e;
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
    if (!r.dirty) return { id, note: remote, base: remote, rev, dirty: false };
    // 연결을 끊었다가 다시 이은 기기는 끊기 전의 내용을 기준으로 삼는다. 그보다 옛것이 있는 다른 계정이면 기준이 될 수 없다.
    const base = r.base ?? (r.was && remote.updatedAt >= r.was.updatedAt ? r.was : null);
    const m = mergeNote(base && fill(base, remote), fill(r.note, remote), remote, !!r.sent?.includes(mark(remote)), erased(r.note) && !erased(remote));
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
  if (loser) await leaveCopy(loser, web);
}

/* ---------- 지운 메모 ---------- */
async function absorbGone(remote: GoneMap, rev: string) {
  await updateGone((r) => {
    const gone = mergeGone(r.gone, remote);
    return { gone, rev, dirty: !sameGone(gone, remote) };
  });
}
const readGone = async (b: Blob): Promise<GoneMap> => (await parse(b)).gone ?? {};
/** 삭제 기록을 드롭박스에서 새로 받는다. 읽을 수 없으면 이 기기의 것으로 고쳐 쓴다. */
async function freshGone(dbx: Dropbox): Promise<void> {
  try {
    const d = await take(dbx, GONE);
    if (d.rev === (await loadGone()).rev) return;
    await absorbGone(await readGone(d.blob).catch(() => ({})), d.rev);
  } catch (e) {
    if (!(e instanceof DbxError && e.notFound)) throw e;
    await updateGone((r): GoneRec => ({ ...r, rev: null, dirty: Object.keys(r.gone).length > 0 }));
  }
}
async function pushGone(dbx: Dropbox): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const r = await loadGone();
    if (!r.dirty) return;
    try {
      const rev = await dbx.upload(GONE, JSON.stringify({ v: 1, gone: r.gone }), modeFor(r.rev));
      await updateGone((c) => ({ ...c, rev, dirty: !sameGone(c.gone, r.gone) }));
      return;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      await freshGone(dbx);
    }
  }
}

/** 메모가 쓰는데 드롭박스에서 없어진 첨부를 되돌린다. 이 기기에 있으면 다시 올리고, 없으면 드롭박스가 남겨 둔 것을 되살린다. */
const needFiles = (dbx: Dropbox, ids: string[]) =>
  pool(ids, 4, (f) => apart(filePath(f), async () => {
    const have = await getFile(f);
    if (have) await putFile({ ...have, uploaded: false });
    else await undelete(dbx, filePath(f));
  }));

/**
 * 드롭박스에 없는 메모를 이 기기에서도 지울지, 이 기기의 글을 살려 다시 올릴지 정한다.
 * 사람이 고친 글이 없으면 지운다. 프로그램이 바꾼 것만으로는 살리지 않는다.
 * quiet: 처음 받는 중이라 묶음에 남아 있던 옛 메모를 치우는 것이다
 * @returns 지웠으면 지운 것
 */
async function vanished(dbx: Dropbox, id: string, quiet = false): Promise<Rec | null> {
  const g = (await loadGone()).gone[id];
  let gone: Rec | null = null;
  let kept: Note | null = null;
  await updateRec(id, (r) => {
    gone = kept = null;
    if (!r) return undefined;
    const from = r.base ?? r.was ?? null;
    const now = mark(r.note);
    const known = !!g?.h.includes(now) && isDead(g);
    // 올렸다는 답을 받지 못한 채 이어 쓴 글은 드롭박스에 간 적이 없다. 지운 기기가 비슷한 때에 고쳤어도 몰랐던 글이다.
    const unsaid = !!r.sent?.length && r.dirty && !r.sent.includes(now) && !known && !g?.o?.includes(now);
    const own = from ? r.dirty && !known && wrote(r.note, from) : !isDead(g) || unsaid || isRisen(r.note, g);
    if (own) {
      if (r.rev || isDead(g)) kept = r.note;
      return { id, note: r.note, base: null, rev: null, dirty: true, ...(from ? { was: from } : {}), ...(r.sent ? { sent: r.sent } : {}) };
    }
    gone = r;
    return null;
  });
  if (kept) {
    await revive([id]);
    await needFiles(dbx, noteFiles(kept));
    await log('kept', [kept], '다른 기기에서 지웠지만 이 기기에서 고친 글이 있어 남겼습니다');
  }
  const lost = gone as Rec | null;
  if (!lost) return null;
  if (!quiet) {
    // 7.3까지의 앱이나 드롭박스에서 직접 지운 것도 다시 나타나지 않게 적어 둔다
    if (!g) await putGone(id, [lost.note, ...(lost.base ? [lost.base] : [])], [], !!lost.base?.trashed);
    await keepLost(lost);
    await log('gone', [lost.note], g ? `by:${g.by}` : '드롭박스에서 파일이 없어졌습니다');
  }
  const used = new Set((await allRecs()).flatMap((r) => noteFiles(r.note)));
  for (const f of noteFiles(lost.note)) if (!used.has(f)) await dropFile(f);
  return lost;
}

/** 완전히 지운 메모에 딸린 이전 버전과 첨부, 아직 정리되지 않은 업무 기록을 치운다 */
export async function letGo(notes: Note[]): Promise<void> {
  if (!notes.length) return;
  const rest = (await allRecs()).map((r) => r.note);
  const used = new Set(rest.flatMap(noteFiles));
  const paths: string[] = [];
  for (const n of notes) {
    const files = noteFiles(n);
    if (!(await dropHistory(n.id, files))) {
      const free = files.filter((f) => !used.has(f));
      if (!(await heldByVersions(n.id, free)))
        for (const f of free) {
          await dropFile(f);
          paths.push(filePath(f));
        }
    }
    // 여러 메모를 묶은 기록 파일이면 남긴다
    const file = n.record?.file;
    if (file && !rest.some((x) => x.record?.file === file)) paths.push(`${WIKI}/${INBOX}${file}.md`);
  }
  if (paths.length) await queueDelete(paths);
}

/** 이 기기에서 완전히 지운 메모를 드롭박스에서도 지운다. 그 사이 다른 기기가 고친 글이 있으면 지우지 않고 되살린다. */
async function pushGraves(dbx: Dropbox): Promise<void> {
  const graves = Object.values(await loadGraves());
  if (!graves.length) return;
  await mustRedo();
  const done: Note[] = [];
  await pool(graves, 4, (g) => apart(notePath(g.id), async () => {
    let rev = g.rev;
    for (let i = 0; i < 8; i++) {
      if (rev && (await dbx.removeAt(notePath(g.id), rev)) !== 'changed') return void done.push(g.note);
      let d: { blob: Blob; rev: string };
      try {
        d = await take(dbx, notePath(g.id));
      } catch (e) {
        if (!(e instanceof DbxError && e.notFound)) throw e;
        return void done.push(g.note);
      }
      const now = await parseNote(d.blob).catch(() => null);
      // 이전 버전에 있던 옛 글은, 다시 올라와 있어도 새 글이 아니다
      if (now && isNews(now, g) && !isOld(now, (await loadGone()).gone[g.id])) {
        await revive([g.id]);
        await updateRec(g.id, (r) => r ?? { id: g.id, note: now, base: now, rev: d.rev, dirty: false });
        await dropGraves([g.id]);
        await log('kept', [now], '이 기기에서 지웠지만 그 사이 다른 기기에서 고친 글이 있어 남겼습니다');
        return;
      }
      rev = d.rev;
    }
  }));
  await letGo(done);
  await dropGraves(done.map((n) => n.id));
}

/** 드롭박스 프로그램이 '충돌한 사본'처럼 다른 이름으로 바꿔 놓은 메모 파일. 글이 다르면 따로 남기고 그 파일은 치운다. */
async function takeStray(path: string, n: Note): Promise<void> {
  const twin = (await getRec(n.id))?.note;
  if (!twin || mark(twin) !== mark(n)) {
    const id = `copy-${hash(`${path}\n${mark(n)}`)}`;
    const copy: Note = { ...n, id, title: `${n.title || '제목 없음'} (겹친 수정본)`, reminder: null, snoozeAt: null, firedAt: null, record: null, alert: undefined, ledger: undefined, asked: undefined };
    if (!isDead((await loadGone()).gone[id])) {
      await updateRec(id, (r) => r ?? { id, note: copy, base: null, rev: null, dirty: true });
      await log('copy', [copy], '드롭박스에 이름이 다른 사본이 있어 따로 남겼습니다');
    }
  }
  await queueDelete([path]);
}

async function absorbMeta(remote: Meta, rev: string) {
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => {
    const meta = mergeMeta(r.meta, remote);
    return { meta, rev, dirty: !sameMeta(meta, remote) };
  });
}

/** 폴더 목록이 깨져 있으면 이 기기의 것으로 고쳐 쓴다. 다른 기기들이 가진 것이 다시 합쳐지므로 잃지 않는다. */
async function freshMeta(dbx: Dropbox) {
  const d = await take(dbx, META);
  const m = await parse(d.blob).catch(() => null);
  if (m && Array.isArray(m.folders) && Array.isArray(m.tags)) return absorbMeta(m, d.rev);
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ ...r, rev: d.rev, dirty: true }));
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
  /** 받은 것이 이 파일의 모양인지 */
  fits(body: unknown): boolean;
  /** 드롭박스의 것이 깨져 있어 이 기기의 것으로 고쳐 쓴다 */
  mend(rev: string): Promise<unknown>;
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
  lost: () => updateHand((r) => ({ ...r, rev: null, dirty: anyHand(r.hand) })),
  fits: (body) => Array.isArray((body as Hand | null)?.samples),
  mend: (rev) => updateHand((r) => ({ ...r, rev, dirty: true }))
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
  lost: () => updateSymbols((r) => ({ ...r, rev: null, dirty: r.list.length > 0 })),
  fits: Array.isArray,
  mend: (rev) => updateSymbols((r) => ({ ...r, rev, dirty: true }))
};
const SHARED = [HAND, SYMBOLS] as Shared[];
async function takeShared(dbx: Dropbox, x: Shared) {
  const d = await take(dbx, x.path);
  const body = await parse(d.blob).catch(() => null);
  await (x.fits(body) ? x.absorb(body, d.rev) : x.mend(d.rev));
}

/** 옛 이름의 폴더를 새 이름으로 바꾸고, 이 기기의 동기화 기록도 새 폴더에 맞춘다. 연결할 때마다 한 번만 한다. */
async function moveHome(dbx: Dropbox) {
  if (dbx instanceof SafeBox || (await kvGet<string>('root')) === ROOT) return;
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
/**
 * 메모 하나를 차례를 기다리지 않고 받는다. 덜 받은 메모면 빠진 것을 채운다.
 * @param gone 이미 읽어 둔 삭제 기록
 */
export async function fetchNote(dbx: Dropbox, id: string, gone?: GoneMap): Promise<void> {
  // 이 기기가 지우는 중이다. 되살릴 것인지는 지울 때 가린다.
  if ((await loadGraves())[id]) return;
  try {
    const d = await take(dbx, notePath(id));
    let n: Note;
    try {
      n = await parseNote(d.blob);
    } catch (e) {
      // 이 기기에 멀쩡한 글이 있으면 그것으로 고쳐 쓴다
      let mine: Note | null = null;
      await updateRec(id, (r) => ((mine = r?.note ?? null), r && { ...r, rev: d.rev, dirty: true }));
      if (!mine) throw e;
      return log('bad', [mine], '드롭박스의 파일이 깨져 있어 이 기기의 글로 다시 올립니다');
    }
    if (n.id.toLowerCase() !== id) return await takeStray(notePath(id), n);
    const g = (gone ?? (await loadGone()).gone)[id];
    const back = isDead(g) && (isRisen(n, g) || (await getRec(id).then((r) => !!r?.dirty && !!(r.base ?? r.was) && wrote(r.note, (r.base ?? r.was)!))));
    if (back) await revive([id]);
    await absorb(id, n, d.rev);
    // 지운 메모를 7.3까지의 앱이 다시 올렸다. 다른 목록에 끼어들지 않게 Deleted에 둔다.
    if (isDead(g) && !back) {
      const now = Date.now();
      await updateRec(id, (r) => (r && !r.note.trashed ? { ...r, note: { ...r.note, trashed: true, trashedAt: now, firedAt: null }, dirty: true } : undefined));
    }
  } catch (e) {
    if (!(e instanceof DbxError && e.notFound)) throw e;
    // 드롭박스에 없으면 채울 데가 없다. 미리보기는 이 기기에서 다시 만든다.
    await updateRec(id, (r) => (r && isThin(r.note) ? { ...r, note: fill(r.note, null) } : undefined));
  }
}

/** 다른 기기에서 암호화했다. 열쇠를 받기 전에는 받지도 올리지도 않는다 */
export class MovedError extends Error {
  constructor(readonly where: Where) {
    super('다른 기기에서 드롭박스의 메모를 암호화했습니다. 이 기기를 한 번 열어 주면 이어서 동기화합니다');
  }
}
/** 다른 기기가 암호화하는 중이다. 끝날 때까지 올리지 않고 기다린다 */
export class MovingError extends Error {}
/** 옮기다 꺼진 기기를 언제까지나 기다리지는 않는다 */
const PATIENCE = 30 * 60_000;
async function checkMoved(dbx: Dropbox, sign: Entry | undefined): Promise<void> {
  if (dbx instanceof SafeBox) return checkUndo(dbx);
  if (sign?.['.tag'] !== 'file') return;
  let w: Where;
  try {
    w = await parse((await dbx.download(WHERE)).blob);
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return;
    throw e;
  }
  if (w.state === 'done') throw new MovedError(w);
  if (w.state === 'off') return;
  if (w.by !== (await deviceId()) && Date.now() - w.at < PATIENCE) throw new MovingError('다른 기기에서 메모를 암호화하고 있습니다. 끝날 때까지 기다립니다');
}

const whereNow = (dbx: Dropbox): Promise<Where | null> => dbx.download(WHERE).then(async (d) => JSON.parse(await d.blob.text()), (e) => { if (e instanceof DbxError && e.notFound) return null; throw e; });
/** 다른 기기가 암호화를 끄는 중이거나 껐는지 본다. 그러면 암호화한 폴더에서 없어진 메모를 지운 것으로 보지 않는다 */
async function checkUndo(dbx: SafeBox): Promise<void> {
  const u = dbx.undo;
  if (!u) return;
  await dbx.stillOn();
  if (u.done) throw new AuthLostError('다른 기기에서 암호화를 껐습니다. 드롭박스로 다시 로그인해 주세요. 이 기기의 메모는 그대로 있습니다');
  if (u.by !== (await deviceId()) && Date.now() - u.at < PATIENCE) throw new MovingError('다른 기기에서 암호화를 끄고 있습니다. 끝날 때까지 기다립니다');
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

  // 같은 경로가 여러 번 나오면 마지막 것이 현재 상태다
  const latest = new Map<string, Entry>();
  for (const e of page.entries) latest.set(e.path_lower, e);
  try {
    await checkMoved(dbx, latest.get(WHERE));
    // 암호화를 껐는데 막아 둔 파일이 남았거나 늦게 생겼으면 치운다. 그대로 두면 아무것도 올리지 못한다
    if (!(dbx instanceof SafeBox) && [...latest.values()].some((e) => e['.tag'] === 'file' && isFence(e.path_lower)) && (await whereNow(dbx))?.state === 'off') await unfence(dbx);
  } catch (e) {
    // 먼저 받기 시작한 것이 뒤늦게 저장되지 않게 기다린다
    await first?.notes;
    throw e;
  }
  // 메모보다 삭제 기록을 먼저 본다
  const tomb = latest.get(GONE);
  if (tomb ? tomb.rev !== (await loadGone()).rev || tomb['.tag'] === 'deleted' : !cursor && !!(await loadGone()).rev) await freshGone(dbx);
  const { gone } = await loadGone();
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
      const lost = await vanished(dbx, id, fresh);
      if (!lost) return;
      changed++;
      news.push({ note: lost.note, at: Date.parse(e.server_modified ?? '') || Date.now() });
    }
  }));
  // 다시 연결한 기기에만 남아 있는 지운 메모
  for (const r of await allRecs()) if (!r.rev && isDead(gone[r.id]) && (await vanished(dbx, r.id))) changed++;
  // 완전히 지운 메모의 첨부를 치우는 사이 다른 기기가 그 메모를 되살렸으면, 첨부도 되돌린다
  const dead = [...latest.values()].flatMap((e) => (e['.tag'] === 'deleted' && e.path_lower.startsWith(FILES) && !e.path_lower.slice(FILES.length).includes('/') ? [e.path_lower.slice(FILES.length)] : []));
  if (dead.length || (!cursor && !fresh)) {
    const used = new Set((await allRecs()).flatMap((r) => noteFiles(r.note)));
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
  await apart('일정 옮기기', () => takeEdits(dbx, live));
  let alerted: string[] = [];
  let orders: OrderFile[] = [];
  // 암호화한 메모만 연결한 기기에서는 그 폴더 밖을 볼 수 없다. 여기부터는 목록에 없으므로 할 일도 없다.
  await apart('프로그램이 보낸 알림', async () => (alerted = await takeAlerts(dbx, live, new Set((await loadMeta()).meta.folders.filter((f) => !f.deleted).map((f) => f.id)))));
  await apart('Claude가 시킨 일', async () => (orders = await takeOrders(dbx, live)));
  await kvSet('home', null);
  await kvSet('cursor', page.cursor);
  return { alerted, orders };
}

const modeFor = (rev: string | null): WriteMode => (rev ? { '.tag': 'update', update: rev } : 'add');

/** 올리는 동안 사용자가 또 고쳤을 수 있으므로, 올린 내용과 지금 내용을 비교해 남은 변경을 판단한다 */
const uploaded = (id: string, sent: Note, rev: string) =>
  updateRec(id, (r) => r && { id, note: r.note, base: sent, rev, dirty: !sameNote(r.note, sent) });

/**
 * 답을 받지 못해도 나중에 드롭박스에서 이 글을 보면 이 기기가 올린 것임을 알 수 있게, 올리기 전에 적어 둔다.
 * @returns 아직 있는 메모의 id. 그 사이 완전히 지운 메모는 올리면 안 된다.
 */
export async function markSent(notes: Note[]): Promise<Set<string>> {
  const by = new Map(notes.map((n) => [n.id, mark(n)]));
  const here = new Set<string>();
  await editRecs([...by.keys()], (r) => {
    here.add(r.id);
    return r.sent?.includes(by.get(r.id)!) ? undefined : { ...r, sent: [...(r.sent ?? []), by.get(r.id)!].slice(-6) };
  });
  return here;
}

async function pushNotes(dbx: Dropbox) {
  /** 드롭박스가 받지 않은 메모. 다음 동기화에서 다시 해 본다 */
  const stuck = new Set<string>();
  const refuse = async (id: string, e: unknown) => {
    if (!onlyThis(e)) throw e;
    stuck.add(id);
    await markBad(notePath(id), e);
  };
  for (let round = 0; round < 4; round++) {
    let dirty = (await allRecs()).filter((r) => r.dirty);
    // 덜 받은 메모를 그대로 올리면 빠진 것이 사라진다
    const thin = dirty.filter((r) => isThin(r.note));
    if (thin.length) {
      await pool(thin, 8, (r) => apart(notePath(r.id), () => fetchNote(dbx, r.id)));
      dirty = (await allRecs()).filter((r) => r.dirty && !isThin(r.note));
    }
    dirty = dirty.filter((r) => !stuck.has(r.id));
    if (!dirty.length) return;
    if (dirty.some((r) => r.note.locked && r.base && !r.base.locked)) await mustRedo();
    await noteChanged(dirty.map((r) => ({ note: r.note, at: null })));
    let conflicts = 0;
    const resolve = async (id: string) => {
      conflicts++;
      try {
        await take(dbx, notePath(id));
      } catch (e) {
        if (!(e instanceof DbxError && e.notFound)) throw e;
        // 올리는 사이 다른 기기가 지웠다
        await freshGone(dbx);
        await vanished(dbx, id);
        await pushGone(dbx);
        return;
      }
      await fetchNote(dbx, id);
    };
    for (let i = 0; i < dirty.length; i += 200) {
      const part = dirty.slice(i, i + 200);
      const here = await markSent(part.map((r) => r.note));
      const chunk = part.filter((r) => here.has(r.id));
      // 드롭박스는 지워진 파일이면 예전 판을 대고 올려도 받아 준다. strict라야 다른 기기가 지운 메모를 되살리지 않는다.
      if (chunk.length > 4) {
        const res = await dbx.uploadMany(
          chunk.map((r) => ({ path: notePath(r.id), body: JSON.stringify(r.note), mode: modeFor(r.rev), strict: !!r.rev }))
        );
        for (let k = 0; k < chunk.length; k++) {
          const x = res[k];
          if (typeof x === 'string') await uploaded(chunk[k].id, chunk[k].note, x);
          else if (x.conflict) await resolve(chunk[k].id);
          else if (x.summary.includes('too_many_write_operations')) conflicts++;
          else await refuse(chunk[k].id, x);
        }
      } else {
        for (const r of chunk) {
          try {
            await uploaded(r.id, r.note, await dbx.upload(notePath(r.id), JSON.stringify(r.note), modeFor(r.rev), !!r.rev));
          } catch (e) {
            if (e instanceof DbxError && e.conflict) await resolve(r.id);
            else await refuse(r.id, e);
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
      await freshMeta(dbx);
    }
  }
}

const WEEK = 7 * 86_400_000;
/** 배운 것과 블록 서랍은 바뀔 때마다 나눈다. 혹시 놓친 것이 있어도 일주일에 한 번은 드롭박스의 것을 직접 받아 견준다. */
async function checkShared(dbx: Dropbox, x: Shared) {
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
    await apart(filePath(id), async () => {
      const f = await getFile(id);
      if (!f) return;
      await dbx.upload(filePath(id), f.blob, 'overwrite');
      const now = await getFile(id);
      if (now) await putFile({ ...now, uploaded: true });
    });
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
  // 지우기로 한 뒤에 되살아난 메모가 쓰는 첨부는 남긴다
  const used = list.length ? new Set((await allRecs()).flatMap((r) => noteFiles(r.note).map(filePath))) : null;
  for (const p of list) {
    if (!used!.has(p)) await apart(p, () => dbx.remove(p));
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
  const lite = dbx instanceof SafeBox && dbx.place.only;
  let tidyUp: (() => Promise<void>) | null = null;
  if (dbx instanceof SafeBox) await apart('암호화하기 전의 파일', async () => (tidyUp = await takeLate(dbx)));
  else await apart('암호화한 폴더에 남은 파일', async () => (tidyUp = await takeSealed(dbx)));
  await apart(META, () => pushMeta(dbx));
  await adoptTune();
  for (const x of SHARED) await apart(x.path, () => checkShared(dbx, x));
  await apart('캘린더', () => pushFeeds(dbx));
  await apart('일정 올리기', () => pushEdits(dbx));
  await pushFiles(dbx);
  // 다른 기기가 고친 메모를 받았을 때 고치기 전의 내용도 이미 있게 한다
  await apart('이전 버전', () => pushVersions(dbx));
  // 지웠다는 기록이 메모 파일보다 먼저 가야, 파일이 없어진 것을 본 기기가 까닭을 알 수 있다
  await pushGone(dbx);
  await pushNotes(dbx);
  await pushGone(dbx);
  await pushGraves(dbx);
  await pushGone(dbx);
  await pushDeletes(dbx);
  if (tidyUp) await apart('암호화하기 전의 파일', tidyUp);
  let changed = false;
  if (!lite) await apart('업무위키', async () => {
    changed = await syncWiki(dbx);
    if (await exportRecords(dbx, (await loadMeta()).meta, now)) {
      changed = true;
      await pushNotes(dbx);
    }
  });
  const recs = await allRecs();
  await apart('글 묶음', () => keepPacks(dbx, recs));
  if (!lite) await apart('Claude 사본', async () => pushClaude(dbx, recs.map((r) => r.note), (await loadMeta()).meta, now));
  await apart('메모 기록', () => pushLog(dbx));
  await sweepLost();
  return { wiki: changed, alerted, orders };
}

/** 연결할 때 부른다. 전에 쓰던 계정과 다르면 그 계정에서 하던 일은 잊고, 같으면 끊어 둔 사이 지워진 메모를 가려낼 수 있게 한다. */
export async function moveIn(account: string): Promise<void> {
  const was = await kvGet<string>('account');
  await kvSet('account', account);
  await kvSet('home', !!was && was === account);
  if (!was || was === account) return;
  await kvSet('deletes', []);
  await kvSet('graves', {});
  await kvSet('gone', null);
  for (const r of await allRecs()) if (r.was || r.sent) await updateRec(r.id, (x) => x && { id: x.id, note: x.note, base: x.base, rev: x.rev, dirty: x.dirty });
}

/** 암호화한 폴더로 옮긴 뒤 폴더 목록의 판 번호를 맞춘다 */
export const remapMeta = (to: (path: string, rev: string | null) => string | null) =>
  kvUpdate<MetaRec>('meta', noMeta(), (r) => {
    const rev = to(META, r.rev);
    return { ...r, rev, dirty: r.dirty || !rev };
  });

/** 다른 계정에 연결해도 이 기기의 메모가 '지워진 메모'로 취급되지 않도록 동기화 기록을 비운다. 지운 메모의 기록과 지울 차례는 남겨 다시 연결해도 되살아나지 않게 한다. */
export async function forgetRemote() {
  await kvSet('cursor', null);
  await kvSet('wikiCursor', null);
  await kvSet('wikiFound', null);
  await clearWiki();
  await updateGone((r) => ({ ...r, rev: null, dirty: Object.keys(r.gone).length > 0 }));
  await kvSet('bad', {});
  await forgetLog();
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
  for (const r of await allRecs()) await updateRec(r.id, (x) => x && { ...x, note: fill(x.note, null), base: null, rev: null, dirty: true, ...(x.base ? { was: x.base } : {}) });
}
