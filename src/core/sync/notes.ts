/* 메모와 첨부 받기, 합치기, 올리기 */
import { type Rec, updateRec, dropFile, kvGet, markFilesPending, kvSet, getRec, editRecs, allRecs, pendingFileIds, getFile, putFile, allFiles } from '../db';
import { Dropbox, DbxError, pool, type WriteMode } from '../dropbox';
import { copyTitle } from '../forks';
import { loadGone, mark, loadGraves, isDead, isRisen, wrote, revive, type GoneMap } from '../gone';
import { log } from '../log';
import { sameNote, mergeNote } from '../merge';
import { uid, webFiles, type Note } from '../model';
import { mustRedo, noteChanged } from '../pack';
import { isRoom, takeAgain } from '../room/info';
import { settle } from '../reminders';
import { SealError, SafeBox } from '../safe';
import { isThin, fill } from '../thin';
import { piecesOf, sendable } from '../keep';
import { line } from '../line';
import { forced, setHeld } from '../store/have';
import { FOLDER, OLD, ROOT, filePath, notePath } from './paths';
import { queueDelete } from './meta';
import { apart, markBad, onlyThis, parseNote } from './bad';
import { freshGone, pushGone, takeStray, vanished } from './gone';
import { heldIds, holdOne, rescue } from './held';
import { forgetRemote } from './round';

/** 풀리지 않는 파일은 글이 깨진 파일처럼 다룬다. 이 기기에 멀쩡한 것이 있으면 그것으로 고쳐 쓴다. */
export const take = (dbx: Dropbox, path: string): Promise<{ blob: Blob; rev: string }> =>
  dbx.download(path).catch((e) => {
    if (e instanceof SealError && e.rev) return { blob: new Blob([]), rev: e.rev };
    throw e;
  });

/**
 * 밀려난 글을 따로 남긴다
 * @param id 여러 기기가 같은 사본을 만들 수 있으면 언제나 같은 이름을 준다
 */
export async function leaveCopy(l: Note, web: Note['web'], id: string = uid(), why = '두 기기에서 같은 메모를 함께 고쳐 밀려난 글을 따로 남겼습니다'): Promise<void> {
  const copy: Note = {
    ...l,
    id,
    copyOf: l.id,
    title: copyTitle(l.title),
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
  let made = false;
  await updateRec(id, (r) => ((made = !r), r ?? { id, note: copy, base: null, rev: null, dirty: true }));
  if (made) await log('copy', [copy], why);
}

/**
 * 올렸다는 답을 받지 못한 글이 드롭박스에 닿았는지 지난 판에서 찾는다. 닿았으면 지금 있는 글은 그 위에 이어 쓴 것이라 겹친 글이 아니다.
 * @returns 닿은 글을 줄인 값. 닿지 않았거나 알 수 없으면 null
 */
async function landed(dbx: Dropbox, id: string, remote: Note, rev: string): Promise<string | null> {
  const r = await getRec(id);
  if (!r?.dirty || r.torn || r.rev === rev || (!r.rev && r.was)) return null;
  const mine = mark(r.note);
  if (!r.sent?.includes(mine) || mark(remote) === mine || (r.base && mark(r.base) === mine)) return null;
  try {
    const { entries } = await dbx.revisions(notePath(id), 100);
    const from = entries.findIndex((e) => e.rev === r.rev);
    // 이 기기가 고치기 시작한 판의 바로 다음부터 본다
    for (const e of (from < 0 ? entries : entries.slice(0, from)).filter((x) => x.rev !== rev).reverse().slice(0, 12)) {
      const n = await parseNote((await dbx.download(`rev:${e.rev}`)).blob);
      if (mark(n) === mine) return mine;
    }
  } catch (e) {
    if (!onlyThis(e)) throw e;
  }
  return null;
}

/** a에 b의 글과 첨부가 모두 들어 있는지. 잠겨진 메모는 알 수 없다 */
const covers = (a: Note, b: Note) =>
  !a.locked && !b.locked && (!b.title.trim() || a.title === b.title) &&
  b.text.split('\n').every((l) => !l.trim() || a.text.includes(l.trim())) && b.attachments.every((x) => a.attachments.some((y) => y.id === x.id));

/**
 * 원격에서 받은 메모를 이 기기의 상태와 합친다. 밀려난 글은 사본으로 남긴다.
 * @param sent 이미 드롭박스에 닿은 것을 확인한 글(landed)
 */
async function absorb(id: string, remote: Note, rev: string, sent: string | null): Promise<void> {
  let loser: Note | null = null;
  let spare: string[] = [];
  let web: Note['web'];
  const g = (await loadGone()).gone[id];
  /** 지운 기기가 보고 지운 글이고, 그 뒤로 고치지 않았다 */
  const erased = (n: Note) => !!g?.h.includes(mark(n)) && n.editedAt <= g.e;
  // 방에서 가져온 그대로인 글은 아직 방에 있다. 여기서 겨루지 않고, 받은 것 위에 방의 것을 다시 합친다. 도중에 꺼져도 잊지 않게 먼저 적는다
  const had = await getRec(id);
  const lent = had?.lent && had.rev !== rev && had.lent.m !== mark(remote) ? had.lent : null;
  if (lent) await takeAgain(lent.room, id);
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
    // 파일이 없어졌다가 다른 기기의 글로 돌아온 것이면 기준이 없다. 한쪽에 다른 쪽의 글이 다 들어 있을 때만 이어 쓴 것으로 본다.
    const base = r.torn ? null : (r.base ?? (r.was && remote.updatedAt >= r.was.updatedAt ? r.was : null));
    const inside = !!r.torn && covers(remote, r.note);
    const m = mergeNote(base && fill(base, remote), fill(r.note, remote), remote, !!r.sent?.includes(mark(remote)) || (!inside && !!r.torn && covers(r.note, remote)), inside || (erased(r.note) && !erased(remote)) || [sent, lent?.m].includes(mark(r.note)));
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

/** 옛 이름의 폴더를 새 이름으로 바꾸고, 이 기기의 동기화 기록도 새 폴더에 맞춘다. 연결할 때마다 한 번만 한다. */
export async function moveHome(dbx: Dropbox) {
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
    await absorb(id, n, d.rev, await landed(dbx, id, n, d.rev));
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

export const modeFor = (rev: string | null): WriteMode => (rev ? { '.tag': 'update', update: rev } : 'add');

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

export async function pushNotes(dbx: Dropbox) {
  /** 드롭박스가 받지 않은 메모. 다음 동기화에서 다시 해 본다 */
  const stuck = new Set<string>();
  /** 드롭박스에서 없어져 지울지 묻고 있는 메모. 프로그램이 바꾼 것만으로는 올리지 않는다 */
  const held = await heldIds();
  const waits = (r: Rec) => held.has(r.id) && !wrote(r.note, r.base ?? r.was ?? r.note);
  const refuse = async (id: string, e: unknown) => {
    if (!onlyThis(e)) throw e;
    stuck.add(id);
    await markBad(notePath(id), e);
  };
  for (let round = 0; round < 4; round++) {
    let dirty = (await allRecs()).filter((r) => r.dirty && !waits(r));
    // 덜 받은 메모를 그대로 올리면 빠진 것이 사라진다
    const thin = dirty.filter((r) => isThin(r.note));
    if (thin.length) {
      await pool(thin, 8, (r) => apart(notePath(r.id), () => fetchNote(dbx, r.id)));
      dirty = (await allRecs()).filter((r) => r.dirty && !waits(r) && !isThin(r.note));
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
        // 지웠다는 기록이 없으면 지우지 않고 묻는다
        const g = (await loadGone()).gone[id];
        if (!isRoom(dbx) && !isDead(g)) {
          if (await holdOne(id, g)) return void held.add(id);
          if (await rescue(dbx, id)) return fetchNote(dbx, id);
        }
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

/** 셀룰러에서는 사진과 PDF, 작은 필기만 올리고 나머지는 Wi-Fi를 기다린다. 사용자가 지금 올리라고 한 것은 바로 올린다 */
async function heldUp(): Promise<Set<string>> {
  const { net } = line();
  if (net === 'wifi' || net === 'none') return new Set();
  const wait = (await allFiles()).filter((f) => !f.uploaded && !forced.has(f.id));
  if (!wait.length) return new Set();
  const by = new Map((await allRecs()).flatMap((r) => piecesOf(r.note)).map((p) => [p.id, p]));
  return new Set(wait.filter((f) => !sendable(by.get(f.id), f.size, net)).map((f) => f.id));
}

export async function pushFiles(dbx: Dropbox) {
  const wait = await heldUp();
  setHeld(wait);
  for (const id of await pendingFileIds()) {
    if (wait.has(id)) continue;
    await apart(filePath(id), async () => {
      const f = await getFile(id);
      if (!f) return;
      await dbx.upload(filePath(id), f.blob, 'overwrite');
      const now = await getFile(id);
      if (now) await putFile({ ...now, uploaded: true });
      forced.delete(id);
    });
  }
}
