/*
 * 까닭 없이 한꺼번에 없어진 메모. 완전히 지우면 지웠다는 기록(gone.json)이 남는다. 그런 기록 없이 메모 파일이
 * 여러 개 사라졌으면 드롭박스에서 잘못 지웠거나 다른 프로그램이 치운 것일 수 있으므로, 이 기기의 메모를 지우지 않고 묻는다.
 * 묻는 동안에는 그 메모만 그대로 두고 나머지는 계속 동기화한다.
 */
import { getRec, kvGet, kvUpdate, updateRec, type Rec } from '../db';
import type { Dropbox, Entry } from '../dropbox';
import { isDead, revive, type Gone, type GoneMap } from '../gone';
import { log } from '../log';
import { isBlank, noteFiles, type Note } from '../model';
import { needFiles, vanished } from './gone';
import { noteIdOf, notePath } from './paths';

export interface Held {
  ids: string[];
  at: number;
  /** 사용자의 답. 다음 동기화를 시작할 때 그대로 한다 */
  answer?: 'keep' | 'drop';
}
/** 이보다 많이 없어지려 하면 묻는다 */
export const MANY = 10;
/** 드롭박스 프로그램은 여러 파일을 나누어 지우므로, 이 동안 없어진 것은 한꺼번에 없어진 것으로 본다 */
const SPAN = 10 * 60_000;

export const loadHeld = () => kvGet<Held | null>('held').then((h) => h ?? null);
export const answerHeld = (answer: 'keep' | 'drop') => kvUpdate<Held | null>('held', null, (h) => h && { ...h, answer });

/** 사람이 완전히 지웠거나 보관 기간이 지나 비운 것. 9.0까지의 기기가 지운 것은 지우기 전에 Deleted에 있었는지로 가린다 */
const meant = (g: Gone | undefined) => isDead(g) && !!(g.t || g.ok);

/** 지웠다는 기록 없이 없어진 메모를 지울 때마다 적어 둔다 */
export async function countLost(g: Gone | undefined, r: Rec): Promise<void> {
  if (meant(g) || isBlank(r.note)) return;
  const now = Date.now();
  await kvUpdate<number[]>('wiped', [], (l) => [...l.filter((t) => now - t < SPAN), now]);
}

/** 이 기기의 메모를 남기고 드롭박스에 다시 올린다 */
async function bringBack(dbx: Dropbox, id: string): Promise<void> {
  let kept: Note | null = null;
  await updateRec(id, (r) => {
    kept = r?.note ?? null;
    if (!r) return undefined;
    const was = r.base ?? r.was;
    return { id, note: r.note, base: null, rev: null, dirty: true, ...(was ? { was } : {}), ...(r.sent ? { sent: r.sent } : {}) };
  });
  if (!kept) return;
  await revive([id]);
  await needFiles(dbx, noteFiles(kept));
  await log('kept', [kept], '드롭박스에서 한꺼번에 없어졌지만 남기기로 해서 다시 올립니다');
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
  const back = (id: string) => latest.get(notePath(id))?.['.tag'] === 'file';
  let ids = new Set(had?.ids);
  const done: Rec[] = [];
  for (const id of ids) {
    // 다른 기기가 다시 올렸거나 이 기기에서 고쳐 이미 다시 올린 것
    const r = await getRec(id);
    if (!r || back(id)) ids.delete(id);
    else if (meant(gone[id])) {
      latest.set(notePath(id), { '.tag': 'deleted', path_lower: notePath(id) } as Entry);
      ids.delete(id);
    } else if (had!.answer) {
      latest.delete(notePath(id));
      if (had!.answer === 'keep') await bringBack(dbx, id);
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
    if (r && (r.rev || (home && r.was)) && !isBlank(r.note)) fresh.push(id);
  }
  const lately = ((await kvGet<number[]>('wiped')) ?? []).filter((t) => Date.now() - t < SPAN).length;
  if (fresh.length && (ids.size || fresh.length + lately > MANY)) for (const id of fresh) ids.add(id);
  for (const id of ids) latest.delete(notePath(id));
  // 그 사이 답을 눌렀으면 잊지 않는다. 다만 새로 물을 것이 늘었으면 다시 보여 주고 묻는다
  if (had || ids.size)
    await kvUpdate<Held | null>('held', null, (h) => (ids.size ? { ids: [...ids], at: had && !had.answer ? had.at : Date.now(), ...(!had?.answer && h?.answer && !fresh.length ? { answer: h.answer } : {}) } : null));
  return done;
}
/** 묻고 있는 메모의 id */
export const heldIds = async () => new Set((await loadHeld())?.ids);
