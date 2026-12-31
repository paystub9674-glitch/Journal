/*
 * 까닭 없이 없어진 메모. 완전히 지우면 지웠다는 기록(gone.json)이 남는다. 그런 기록 없이 메모 파일이
 * 하나라도 사라졌으면 드롭박스에서 잘못 지웠거나 다른 프로그램이 치운 것일 수 있으므로, 이 기기의 메모를 지우지 않고 묻는다.
 * 묻는 동안에는 그 메모만 그대로 두고 나머지는 계속 동기화한다.
 */
import { getRec, kvGet, kvUpdate, updateRec, type Rec } from '../db';
import type { Dropbox, Entry } from '../dropbox';
import { isDead, revive, wrote, type Gone, type GoneMap } from '../gone';
import { log } from '../log';
import { isBlank, noteFiles, type Note } from '../model';
import { onlyThis } from './bad';
import { needFiles, vanished } from './gone';
import { noteIdOf, notePath } from './paths';

export interface Held {
  ids: string[];
  at: number;
  /** 사용자의 답. 다음 동기화를 시작할 때 그대로 한다 */
  answer?: 'keep' | 'drop';
}
export const loadHeld = () => kvGet<Held | null>('held').then((h) => h ?? null);
export const answerHeld = (answer: 'keep' | 'drop') => kvUpdate<Held | null>('held', null, (h) => h && { ...h, answer });

/** 사람이 완전히 지웠거나 보관 기간이 지나 비운 것. 9.0까지의 기기가 지운 것은 지우기 전에 Deleted에 있었는지로 가린다 */
const meant = (g: Gone | undefined) => isDead(g) && !!(g.t || g.ok);

/**
 * 올리려다 드롭박스에 파일이 없는 것을 알았을 때 부른다. 고정이나 폴더처럼 글이 아닌 것만 바뀐 메모는 여기서 지워질 뻔했다.
 * @returns 묻기로 했으면 true
 */
export async function holdOne(id: string, g: Gone | undefined): Promise<boolean> {
  const r = await getRec(id);
  if (!r || (g && !isDead(g)) || meant(g) || isBlank(r.note) || wrote(r.note, r.base ?? r.was ?? r.note)) return false;
  await kvUpdate<Held | null>('held', null, (h) => ({ ids: [...new Set([...(h?.ids ?? []), id])], at: Date.now() }));
  return true;
}

/** 드롭박스의 파일과 이어지지 않는 글로 본다. 다른 기기가 다시 올린 글과 다르면 어느 쪽도 버리지 않는다(absorb) */
export const tear = (r: Rec): Rec => {
  const was = r.base ?? r.was;
  return { id: r.id, note: r.note, base: null, rev: null, dirty: true, torn: true, ...(was ? { was } : {}), ...(r.sent ? { sent: r.sent } : {}) };
};

/**
 * 없어진 메모 파일을 드롭박스가 남겨 둔 마지막 판으로 되살린다. 이 기기의 글이 그 판보다 옛것이어도 다른 기기가 쓴 글을 덮지 않는다.
 * @returns 되살린 파일의 판. 드롭박스에 남은 것이 없으면 null
 */
export async function rescue(dbx: Dropbox, id: string): Promise<string | null> {
  try {
    const { entries, gone } = await dbx.revisions(notePath(id), 1);
    if (!entries[0]?.rev) return null;
    return gone === null ? entries[0].rev : ((await dbx.restore(notePath(id), entries[0].rev)).rev ?? null);
  } catch (e) {
    if (!onlyThis(e)) throw e;
    return null;
  }
}
const fileAt = (id: string, rev: string) => ({ '.tag': 'file', path_lower: notePath(id), rev }) as Entry;

/** 이 기기의 메모를 남기고 드롭박스에도 되살린다. 되살린 파일은 latest에 넣어 이어서 받게 한다 */
async function bringBack(dbx: Dropbox, id: string, latest: Map<string, Entry>): Promise<void> {
  let kept: Note | null = null;
  const rev = await rescue(dbx, id);
  await updateRec(id, (r) => {
    kept = r?.note ?? null;
    return r && !rev ? tear(r) : undefined;
  });
  if (rev) latest.set(notePath(id), fileAt(id, rev));
  if (!kept) return;
  await revive([id]);
  await needFiles(dbx, noteFiles(kept));
  await log('kept', [kept], '드롭박스에서 없어졌지만 남기기로 해서 다시 올립니다');
}

/**
 * 없어진 메모를 지우기 전에 부른다. 묻고 있거나 새로 물어야 하는 메모는 latest에서 빼서 이번에 지우지 않게 하고,
 * 다른 기기에서 지우기로 한 것은 넣어서 지우게 한다.
 * @returns 지워도 된다고 답해 지금 지운 것
 */
export async function holdBack(dbx: Dropbox, latest: Map<string, Entry>, gone: GoneMap, home: boolean): Promise<Rec[]> {
  const had = await loadHeld();
  const dropped = [...latest.values()].filter((e) => e['.tag'] === 'deleted' && noteIdOf(e.path_lower)).map((e) => noteIdOf(e.path_lower)!);
  if (!had && !dropped.length) return [];
  const back = (id: string) => {
    const e = latest.get(notePath(id));
    return e?.['.tag'] === 'file' ? e.rev : null;
  };
  let ids = new Set(had?.ids);
  const done: Rec[] = [];
  for (const id of ids) {
    // 다른 기기가 다시 올렸거나 이 기기에서 고쳐 이미 다시 올린 것
    const r = await getRec(id);
    if (!r || back(id)) {
      if (r && r.rev !== back(id)) await updateRec(id, (x) => x && tear(x));
      ids.delete(id);
    }
    else if (meant(gone[id])) {
      latest.set(notePath(id), { '.tag': 'deleted', path_lower: notePath(id) } as Entry);
      ids.delete(id);
    } else if (had!.answer) {
      latest.delete(notePath(id));
      if (had!.answer === 'keep') await bringBack(dbx, id, latest);
      else {
        const lost = await vanished(dbx, id, { agreed: true });
        if (lost) done.push(lost);
      }
      // 하나씩 적어 두어, 도중에 꺼져도 남은 것을 이어서 한다
      await kvUpdate<Held | null>('held', null, (h) => h && { ...h, ids: h.ids.filter((x) => x !== id) });
    }
  }
  if (had?.answer) ids = new Set();
  const fresh: string[] = [];
  for (const id of dropped) {
    if (ids.has(id) || meant(gone[id])) continue;
    const r = await getRec(id);
    if (!r || (!r.rev && !(home && r.was)) || isBlank(r.note)) continue;
    // 다른 기기가 되살리기로 했거나 이 기기에서 고친 글이 있으면 묻지 않고 살린다
    const alive = (!!gone[id] && !isDead(gone[id])) || wrote(r.note, r.base ?? r.was ?? r.note);
    const rev = alive ? await rescue(dbx, id) : null;
    if (rev) latest.set(notePath(id), fileAt(id, rev));
    else if (!alive) fresh.push(id);
  }
  for (const id of fresh) ids.add(id);
  for (const id of ids) latest.delete(notePath(id));
  // 그 사이 답을 눌렀으면 잊지 않는다. 다만 새로 물을 것이 늘었으면 다시 보여 주고 묻는다
  if (had || ids.size)
    await kvUpdate<Held | null>('held', null, (h) => (ids.size ? { ids: [...ids], at: had && !had.answer ? had.at : Date.now(), ...(!had?.answer && h?.answer && !fresh.length ? { answer: h.answer } : {}) } : null));
  return done;
}
/** 묻고 있는 메모의 id */
export const heldIds = async () => new Set((await loadHeld())?.ids);
