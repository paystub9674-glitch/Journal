import { getRec, kvAll, kvDrop, kvGet, kvSet, kvUpdate, updateRec, versionsOf, type Rec } from './db';
import { deviceId } from './hand';
import type { Note } from './model';
import { hash } from './records';

/*
 * 완전히 지운 메모의 기록(/Journal/gone.json). 모든 기기가 함께 쓴다.
 * 드롭박스에서 파일이 없어진 것만 보고는 '지운 메모'인지 '아직 올리지 않은 메모'인지 알 수 없다.
 * 그래서 지운 메모마다 지운 때와 그때의 글을 줄인 값을 1년 동안 적어 두고, 이렇게 가린다.
 *   - 기록에 있는 메모는 다시 올리지 않는다. 키워드, 미리보기, 알림 처리처럼 프로그램이 바꾼 것만으로는 되살아나지 않는다.
 *   - 지운 글과 다른 글을 사람이 써 두었으면 그 글을 살리고, 되살린 때를 적는다.
 */
export interface Gone {
  at: number;
  /** 되살린 때. at보다 크면 살아 있는 메모다 */
  back?: number;
  /** 지울 때 알고 있던 글을 줄인 값들 */
  h: string[];
  /** 그보다 먼저 있던 글(이전 버전)을 줄인 값들 */
  o?: string[];
  /** 그 글을 마지막으로 고친 때 */
  e: number;
  /** 마지막으로 손댄 때 */
  u: number;
  /** 지우기 전에 Deleted에 있었다 */
  t?: 1;
  /** 앱에서 완전히 지웠거나, 까닭 없이 없어진 것을 지워도 된다고 답했다. 다른 기기가 다시 묻지 않는다(sync/held.ts). 9.0까지는 적지 않았다 */
  ok?: 1;
  /** 지운 기기 */
  by: string;
}
export type GoneMap = Record<string, Gone>;
export interface GoneRec {
  gone: GoneMap;
  rev: string | null;
  dirty: boolean;
}

const YEAR = 365 * 86_400_000;
const none = (): GoneRec => ({ gone: {}, rev: null, dirty: false });

/** 글이 같은지 견주는 값. 색이나 폴더, 프로그램이 붙인 것은 넣지 않는다. */
const WRITTEN = ['title', 'content', 'locked', 'enc', 'attachments'] as const;
export const mark = (n: Pick<Note, (typeof WRITTEN)[number]>) => hash(JSON.stringify(WRITTEN.map((k) => n[k] ?? null)));
/** 사람이 글을 고쳤거나 Deleted에서 되살렸는지 */
export const wrote = (n: Note, base: Note) => mark(n) !== mark(base) || (base.trashed && !n.trashed);

export const isDead = (g: Gone | undefined): g is Gone => !!g && !(g.back && g.back > g.at);
/** 지운 뒤에 다시 나타난 메모에 지울 때는 없던 것이 있는지 */
export const isRisen = (n: Note, g: Gone) => (!g.h.includes(mark(n)) && n.editedAt > g.e) || (!!g.t && !n.trashed && n.updatedAt > g.u);

/** 지운 기기가 알고 있던 옛 글인지. 옛 글을 일부러 되돌려 놓은 것은 고친 때가 새로우므로 아니다. */
export const isOld = (n: Note, g: Gone | undefined) => !!g && !g.back && !!g.o?.includes(mark(n)) && n.editedAt <= g.e;

const OLD = 12;
const union = (...l: (string[] | undefined)[]) => [...new Set(l.flatMap((x) => x ?? []))];
const prune = (m: GoneMap, now: number): GoneMap => Object.fromEntries(Object.entries(m).filter(([, g]) => now - Math.max(g.at, g.back ?? 0) < YEAR));
export function mergeGone(a: GoneMap, b: GoneMap, now = Date.now()): GoneMap {
  const out: GoneMap = { ...a };
  for (const [id, y] of Object.entries(b)) {
    const x = out[id];
    if (!x) {
      out[id] = y;
      continue;
    }
    const last = y.at > x.at ? y : x;
    const back = Math.max(x.back ?? 0, y.back ?? 0);
    const o = union(last.o, x.o, y.o).slice(0, OLD);
    out[id] = { ...last, h: union(last.h, x.h, y.h).slice(0, 8), ...(o.length ? { o } : {}), e: Math.max(x.e, y.e), u: Math.max(x.u, y.u), ...(x.t || y.t ? { t: 1 } : {}), ...(x.ok || y.ok ? { ok: 1 } : {}), ...(back ? { back } : {}) };
  }
  return prune(out, now);
}
export const sameGone = (a: GoneMap, b: GoneMap) => {
  const ids = Object.keys(a);
  const all = (x: string[] = [], y: string[] = []) => x.length === y.length && x.every((h) => y.includes(h));
  return ids.length === Object.keys(b).length && ids.every((id) => b[id] && a[id].at === b[id].at && a[id].back === b[id].back && a[id].e === b[id].e && a[id].u === b[id].u && a[id].t === b[id].t && a[id].ok === b[id].ok && all(a[id].h, b[id].h) && all(a[id].o, b[id].o));
};

export const loadGone = async () => (await kvGet<GoneRec>('gone')) ?? none();
export const updateGone = (fn: (r: GoneRec) => GoneRec) => kvUpdate<GoneRec>('gone', none(), fn);

/** 지웠다고 적는다 */
export async function putGone(id: string, notes: Note[], hashes: string[], trashed: boolean, ok = false): Promise<void> {
  const by = await deviceId();
  const old = (await versionsOf(id)).sort((a, b) => b.saved - a.saved).flatMap((v) => (v.body ? [mark(v.body)] : []));
  await updateGone((r) => {
    const had = r.gone[id];
    const h = union(notes.map(mark), hashes, had?.h).slice(0, 8);
    const o = union(old, had?.o).filter((x) => !h.includes(x)).slice(0, OLD);
    const g: Gone = {
      at: Math.max(Date.now(), (had?.back ?? 0) + 1, had?.at ?? 0),
      ...(had?.back ? { back: had.back } : {}),
      h,
      ...(o.length ? { o } : {}),
      e: Math.max(...notes.map((n) => n.editedAt), 0),
      u: Math.max(...notes.map((n) => n.updatedAt), 0),
      ...(trashed ? { t: 1 as const } : {}),
      ...(ok || had?.ok ? { ok: 1 as const } : {}),
      by
    };
    return { ...r, gone: { ...r.gone, [id]: g }, dirty: true };
  });
}
/** 지웠던 메모를 다시 살렸다고 적는다 */
export async function revive(ids: string[]): Promise<void> {
  const { gone } = await loadGone();
  if (!ids.some((id) => isDead(gone[id]))) return;
  await updateGone((r) => {
    const next = { ...r.gone };
    for (const id of ids) if (isDead(next[id])) next[id] = { ...next[id], back: Math.max(Date.now(), next[id].at + 1) };
    return { ...r, gone: next, dirty: true };
  });
}

/* ---------- 이 기기가 지우는 중인 메모 ---------- */
/** 드롭박스에서 지웠다고 확인할 때까지 가지고 있는다. 그 사이 다른 기기가 고친 글이 있으면 지우지 않는다. */
export interface Grave {
  id: string;
  note: Note;
  /** 마지막으로 드롭박스와 같았던 내용 */
  base: Note | null;
  rev: string | null;
  /** 이 기기가 알고 있던 글을 줄인 값들 */
  mine: string[];
}
export const loadGraves = async () => (await kvGet<Record<string, Grave>>('graves')) ?? {};
const editGraves = (fn: (g: Record<string, Grave>) => Record<string, Grave>) => kvUpdate<Record<string, Grave>>('graves', {}, fn);
export const dropGraves = (ids: string[]) => editGraves((g) => Object.fromEntries(Object.entries(g).filter(([id]) => !ids.includes(id))));
/** 드롭박스에 있는 메모에, 지운 기기가 모르던 것이 있는지 */
export const isNews = (remote: Note, g: Grave) => !g.mine.includes(mark(remote)) || (!!g.base?.trashed && !remote.trashed && remote.updatedAt > g.note.updatedAt);

/**
 * 메모를 이 기기에서 지우고, 드롭박스에 올린 적이 있으면 드롭박스에서도 지울 차례를 세운다.
 * 순서를 지켜 적으므로 도중에 꺼져도 지운 기록 없이 메모만 없어지지 않는다.
 * @param seen 사용자가 보고 지운 내용. 저장된 것이 이와 다르면 방금 다른 기기의 글이 들어온 것이므로 지우지 않는다.
 * @returns gone: 지운 메모, sent: 드롭박스에도 있을 수 있어 확인한 뒤에 첨부를 치워야 한다
 */
export async function bury(id: string, seen: Note | null, parted = false): Promise<{ gone: Note; sent: boolean } | null> {
  const r = await getRec(id);
  if (!r || (seen && mark(r.note) !== mark(seen))) return null;
  const from = r.base ?? r.was ?? null;
  const sent = !!(r.rev || r.was || r.sent?.length || parted);
  if (sent) {
    const mine = [...new Set([mark(r.note), ...(from ? [mark(from)] : []), ...(r.sent ?? [])])];
    await putGone(id, [r.note, ...(from ? [from] : [])], mine, !!from?.trashed, true);
    await editGraves((g) => ({ ...g, [id]: { id, note: r.note, base: from, rev: r.rev, mine } }));
  }
  let late = false;
  await updateRec(id, (x) => {
    // 읽고 지우는 사이에 다른 기기의 글이 들어왔다
    late = !!x && x.rev !== r.rev && mark(x.note) !== mark(r.note);
    return late ? undefined : null;
  });
  if (late) {
    await unbury([id]);
    return null;
  }
  return { gone: r.note, sent };
}
/** 지운 메모를 같은 id로 다시 만들 때 부른다 */
export async function unbury(ids: string[]): Promise<void> {
  const graves = await loadGraves();
  if (ids.some((id) => graves[id])) await dropGraves(ids);
  await revive(ids);
}

/* ---------- 다른 기기 때문에 이 기기에서 없어진 메모 ---------- */
/** 30일 동안 이 기기에만 남겨 두어 '사라진 메모 찾기'에서 되살릴 수 있게 한다 */
export interface Lost {
  id: string;
  note: Note;
  at: number;
}
const LOST = 'lost:';
export const LOST_DAYS = 30;
export const keepLost = (r: Rec) => kvSet(LOST + r.id, { id: r.id, note: r.note, at: Date.now() } satisfies Lost);
export const dropLost = (id: string) => kvDrop(LOST + id);
export const allLost = () => kvAll<Lost>(LOST);
export async function sweepLost(now = Date.now()): Promise<void> {
  for (const l of await allLost()) if (now - l.at > LOST_DAYS * 86_400_000) await dropLost(l.id);
}
