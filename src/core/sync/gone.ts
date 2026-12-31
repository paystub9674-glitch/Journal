/* 지운 메모. 지웠다는 기록으로 되살아나는 일과 잘못 지워지는 일을 막는다 */
import { getFile, putFile, updateRec, allRecs, dropFile, getRec, kvGet, kvUpdate, type Rec } from '../db';
import { Dropbox, DbxError, pool } from '../dropbox';
import { updateGone, mergeGone, sameGone, loadGone, mark, isDead, wrote, isRisen, revive, putGone, keepLost, loadGraves, isNews, isOld, dropGraves, type GoneMap, type GoneRec } from '../gone';
import { copyTitle } from '../forks';
import { dropHistory, heldByVersions } from '../history';
import { log } from '../log';
import { undelete } from '../lost';
import { noteFiles, type Note } from '../model';
import { mustRedo } from '../pack';
import { isRoom } from '../room/info';
import { fixGone } from '../shape';
import { hash } from '../records';
import { WIKI, INBOX } from '../wiki';
import { GONE, filePath, noteIdOf, notePath } from './paths';
import { queueDelete } from './meta';
import { apart, parse, parseNote } from './bad';
import { modeFor, take } from './notes';

/* ---------- 지운 메모 ---------- */
async function absorbGone(remote: GoneMap, rev: string) {
  await updateGone((r) => {
    const gone = mergeGone(r.gone, remote);
    return { gone, rev, dirty: !sameGone(gone, remote) };
  });
}
const readGone = async (b: Blob): Promise<GoneMap> => fixGone(await parse(b));
/** 삭제 기록을 드롭박스에서 새로 받는다. 읽을 수 없으면 이 기기의 것으로 고쳐 쓴다. */
export async function freshGone(dbx: Dropbox): Promise<void> {
  try {
    const d = await take(dbx, GONE);
    if (d.rev === (await loadGone()).rev) return;
    await absorbGone(await readGone(d.blob).catch(() => ({})), d.rev);
  } catch (e) {
    if (!(e instanceof DbxError && e.notFound)) throw e;
    await updateGone((r): GoneRec => ({ ...r, rev: null, dirty: Object.keys(r.gone).length > 0 }));
  }
}
export async function pushGone(dbx: Dropbox): Promise<void> {
  // 무엇을 지웠는지는 원래 열쇠가 있는 기기만 안다
  if (isRoom(dbx)) return;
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
export const needFiles = (dbx: Dropbox, ids: string[]) =>
  pool(ids, 4, (f) => apart(filePath(f), async () => {
    const have = await getFile(f);
    if (have) await putFile({ ...have, uploaded: false });
    else await undelete(dbx, filePath(f));
  }));

/**
 * 드롭박스에 없는 메모를 이 기기에서도 지울지, 이 기기의 글을 살려 다시 올릴지 정한다.
 * 사람이 고친 글이 없으면 지운다. 프로그램이 바꾼 것만으로는 살리지 않는다.
 * quiet: 처음 받는 중이라 묶음에 남아 있던 옛 메모를 치우는 것이다
 * agreed: 까닭 없이 없어진 것을 지워도 된다고 사용자가 답했다
 * @returns 지웠으면 지운 것
 */
export async function vanished(dbx: Dropbox, id: string, { quiet = false, agreed = false } = {}): Promise<Rec | null> {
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
      return { id, note: r.note, base: null, rev: null, dirty: true, ...(from ? { was: from } : {}), ...(r.sent ? { sent: r.sent } : {}), ...(isDead(g) || isRoom(dbx) ? {} : { torn: true as const }) };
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
  // 1차 로그인한 화면에서는 볼 수 없는 자리로 옮긴 것일 뿐이다. 지웠다고 적어 두면 되돌아왔을 때 버린 메모가 된다
  if (!quiet && !isRoom(dbx)) {
    // 7.3까지의 앱이나 드롭박스에서 직접 지운 것도 다시 나타나지 않게 적어 둔다
    if (!g || agreed) await putGone(id, [lost.note, ...(lost.base ? [lost.base] : [])], [], !!lost.base?.trashed, agreed);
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
export async function pushGraves(dbx: Dropbox): Promise<void> {
  const graves = Object.values(await loadGraves());
  if (!graves.length) return;
  await mustRedo();
  // 두 기기가 같은 메모를 완전히 지울 때, 덜 본 기기가 되살려 놓은 기록이 남아 있으면 지웠다고 다시 적는다. 그대로 지우면 다른 기기는 까닭을 모른다
  const { gone } = await loadGone();
  const risen = graves.filter((g) => !isDead(gone[g.id]));
  for (const g of risen) await putGone(g.id, [g.note, ...(g.base ? [g.base] : [])], g.mine, !!g.base?.trashed, true);
  if (risen.length) await pushGone(dbx);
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
export async function takeStray(path: string, n: Note): Promise<void> {
  const twin = (await getRec(n.id))?.note;
  if (!twin || mark(twin) !== mark(n)) {
    const id = `copy-${hash(`${path}\n${mark(n)}`)}`;
    const copy: Note = { ...n, id, copyOf: n.id, title: copyTitle(n.title), reminder: null, snoozeAt: null, firedAt: null, record: null, alert: undefined, ledger: undefined, asked: undefined };
    if (!isDead((await loadGone()).gone[id])) {
      await updateRec(id, (r) => r ?? { id, note: copy, base: null, rev: null, dirty: true });
      await log('copy', [copy], '드롭박스에 이름이 다른 사본이 있어 따로 남겼습니다');
    }
  }
  await queueDelete([path]);
}

export async function pushDeletes(dbx: Dropbox) {
  const list = (await kvGet<string[]>('deletes')) ?? [];
  if (list.some(noteIdOf)) await mustRedo();
  // 지우기로 한 뒤에 되살아난 메모가 쓰는 첨부는 남긴다
  const used = list.length ? new Set((await allRecs()).flatMap((r) => noteFiles(r.note).map(filePath))) : null;
  for (const p of list) {
    if (!used!.has(p)) await apart(p, () => dbx.remove(p));
    await kvUpdate<string[]>('deletes', [], (d) => d.filter((x) => x !== p));
  }
}
