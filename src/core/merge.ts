import { mergeTies } from './ties';
import { isBlank, lastBackup, lineText, type Derived, type InkLine, type Meta, type Note, type WebPage } from './model';

const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 함께 움직여야 하는 값끼리 묶는다. 한 묶음은 한쪽 것을 통째로 가져온다. */
const GROUPS: (keyof Note)[][] = [
  ['archived', 'archivedAt', 'surfaced', 'filedAt'],
  // 할 일 날짜는 7.2까지의 것이다. 리마인더로 바꾼 쪽이 이기도록 함께 견준다.
  ['reminder', 'snoozeAt', 'firedAt', 'todos'],
  ['trashed', 'trashedAt'],
  ['color'],
  ['pinned'],
  ['folderId'],
  ['rank'],
  ['readOnly'],
  ['fav'],
  ['unseen'],
  ['noWeb'],
  ['alert'],
  ['ledger'],
  ['asked'],
  ['copyOf']
];
/** 두 기기에서 더하고 뺀 것을 모두 살리는 묶음 */
const SETS = ['tags', 'keywords', 'autoKeywords', 'hiddenKeywords', 'related'] as const;
const CONTENT: (keyof Note)[] = ['title', 'content', 'text', 'locked', 'enc', 'attachments', 'lockedFiles', 'editedAt'];
/** 충돌 여부는 실제 글 내용으로만 판단한다 */
const CONTENT_CMP: (keyof Note)[] = ['title', 'content', 'locked', 'enc', 'attachments'];

const changed = (a: Note, b: Note | null, keys: (keyof Note)[]) => !b || keys.some((k) => !eq(a[k], b[k]));

function take(into: Note, from: Note, keys: (keyof Note)[]) {
  for (const k of keys) (into as unknown as Record<string, unknown>)[k] = from[k];
}

export interface MergeResult {
  note: Note;
  /** 두 기기에서 같은 메모의 글을 동시에 고친 경우, 밀려난 쪽 */
  loser: Note | null;
}

/** other에서 사용자가 고친 줄을 lines에 옮긴다 */
export function keepFixed(lines: readonly InkLine[], other: readonly InkLine[] | undefined): InkLine[] {
  const fixed = new Map(other?.filter((l) => l.fixed).map((l) => [l.k, l]));
  return lines.map((l) => (!l.fixed && fixed.has(l.k) ? { ...l, ...fixed.get(l.k)!, ...(l.r ? { r: l.r } : {}) } : l));
}

/** 항목마다 바뀐 쪽을 고르고, 둘 다 바뀌었으면 나중에 만든 것을 쓴다 */
function mergeDerived(base: Note | null, local: Note, remote: Note, keep: Set<string>): Note['derived'] {
  const out: Record<string, Derived> = {};
  for (const id of new Set([...Object.keys(local.derived ?? {}), ...Object.keys(remote.derived ?? {})])) {
    if (!keep.has(id)) continue;
    const [b, l, r] = [base?.derived?.[id], local.derived?.[id], remote.derived?.[id]];
    if (!l || !r) {
      out[id] = (l ?? r)!;
      continue;
    }
    const x = { ...r } as Record<string, unknown>;
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)]) as Set<keyof Derived>) {
      const lc = !eq(l[k], b?.[k]);
      const rc = !eq(r[k], b?.[k]);
      if (lc && (!rc || l.at > r.at)) x[k] = l[k];
    }
    // 읽은 글은 줄과 함께 움직이고, 어느 쪽에서든 고친 줄은 남긴다
    const inks = (d: Derived | undefined) => [d?.inkOf, d?.inkText, d?.inkLines];
    if (!eq(inks(l), inks(b)) && !eq(inks(r), inks(b)) && !eq(inks(l), inks(r))) {
      const [late, early] = l.at > r.at ? [l, r] : [r, l];
      Object.assign(x, { inkOf: late.inkOf, inkText: late.inkText, inkLines: late.inkLines });
      if (late.inkLines && early.inkLines?.some((q) => q.fixed)) {
        const lines = keepFixed(late.inkLines, early.inkLines);
        Object.assign(x, { inkLines: lines, inkText: lineText(lines) });
      }
    }
    x.at = Math.max(l.at, r.at);
    for (const k of Object.keys(x)) if (x[k] === undefined) delete x[k];
    out[id] = x as unknown as Derived;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 한쪽만 바꿨으면 바꾼 쪽을 쓴다. 둘 다 바꿨으면 통째로 저장한 페이지가 있는 쪽을, 둘 다 있거나 없으면 나중 것을 쓴다. */
function mergeWeb(base: Note | null, local: Note, remote: Note): Note['web'] {
  const out: Record<string, WebPage> = {};
  for (const url of new Set([...Object.keys(local.web ?? {}), ...Object.keys(remote.web ?? {})])) {
    const [b, l, r] = [base?.web?.[url], local.web?.[url], remote.web?.[url]];
    if (l && r && b && eq(l, b) !== eq(r, b)) out[url] = eq(l, b) ? r : l;
    else if (l && r) out[url] = !l.file === !r.file ? (l.at > r.at ? l : r) : l.file ? l : r;
    // 한쪽에만 있으면 새로 생긴 것이거나 다른 쪽에서 지운 것이다
    else if (!b || !eq(l ?? r, b)) out[url] = (l ?? r)!;
  }
  return Object.keys(out).length ? out : undefined;
}

function mergeSet(base: string[] = [], local: string[] = [], remote: string[] = []): string[] {
  const out = new Set(remote);
  for (const x of local) if (!base.includes(x)) out.add(x);
  for (const x of base) if (!local.includes(x)) out.delete(x);
  return [...out];
}

/**
 * base(마지막으로 동기화된 상태)를 기준으로 양쪽의 변경을 합친다
 * @param own remote의 글은 이 기기가 전에 올린 것이다. 올렸다는 답을 받지 못했을 뿐이므로 다른 기기가 고친 글로 보지 않는다.
 * @param erased local의 글은 다른 기기가 이미 보고 지웠거나 그 위에 이어 쓴 글이다. 그 뒤에 생긴 remote의 글과 겨루지 않는다.
 */
export function mergeNote(base: Note | null, local: Note, remote: Note, own = false, erased = false): MergeResult {
  const localNewer = local.updatedAt > remote.updatedAt;
  const winner = localNewer ? local : remote;
  const out: Note = { ...remote };
  for (const g of GROUPS) {
    const l = changed(local, base, g);
    const r = changed(remote, base, g);
    if (l && r) take(out, winner, g);
    else if (l) take(out, local, g);
  }

  for (const k of SETS) if (local[k] || remote[k]) out[k] = mergeSet(base?.[k], local[k], remote[k]);

  if (local.events || remote.events) out.events = mergeTies(base?.events, local.events, remote.events);

  let loser: Note | null = null;
  const lc = !erased && changed(local, base, CONTENT_CMP);
  const rc = !own && changed(remote, base, CONTENT_CMP);
  // 버리는 사이 다른 기기가 고친 글이 있으면 그쪽을 살린다
  // 버린 기기가 이미 본 글(이 기기가 올린 것)이면 새로 고친 글이 아니다. 답을 받지 못해 이 기기만 모르고 있었다.
  const live = unTrashed(base, local, remote, own ? changed(local, remote, CONTENT_CMP) : lc, rc);
  if (live) take(out, live, ['trashed', 'trashedAt']);
  if (lc && rc && !CONTENT_CMP.every((k) => eq(local[k], remote[k]))) {
    // 같은 날 일기를 두 기기에서 열기만 해도 겹치므로, 아무것도 쓰지 않은 쪽은 남기지 않는다
    const win = isBlank(remote) ? local : isBlank(local) ? remote : live && !live.trashed ? live : local.editedAt > remote.editedAt ? local : remote;
    const lost = win === local ? remote : local;
    take(out, win, CONTENT);
    loser = isBlank(lost) ? null : lost;
  } else if (lc && !rc) take(out, local, CONTENT);

  const derived = mergeDerived(base, local, remote, new Set(out.attachments.map((a) => a.id)));
  if (derived) out.derived = derived;
  else delete out.derived;
  const web = mergeWeb(base, local, remote);
  // 잠겨진 메모의 웹페이지는 암호화된 본문과 함께 움직인다
  if (web && !out.locked) out.web = web;
  else delete out.web;
  const [lr, rr] = [local.record, remote.record];
  if (lr && rr) {
    const [a, b] = lr.at > rr.at ? [lr, rr] : [rr, lr];
    out.record = { ...a, ids: [...new Set([...a.ids, ...b.ids])] };
  } else if (lr) out.record = lr;

  out.createdAt = Math.min(local.createdAt, remote.createdAt);
  out.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  return { note: out, loser };
}

/** 한 기기가 버리는 사이 다른 기기가 글을 고쳤으면 고친 쪽을 살린다. @returns 살릴 쪽 */
function unTrashed(base: Note | null, local: Note, remote: Note, lc: boolean, rc: boolean): Note | null {
  if (local.trashed === remote.trashed || base?.trashed) return null;
  const [bin, live, wrote] = local.trashed ? [local, remote, rc] : [remote, local, lc];
  if (base) return wrote ? live : null;
  // 기준이 없으면 버린 뒤에 고쳤는지 때를 보고 가린다
  return CONTENT_CMP.some((k) => !eq(bin[k], live[k])) && live.editedAt > (bin.trashedAt ?? bin.updatedAt) ? live : bin;
}

export const sameNote = (a: Note, b: Note) =>
  (Object.keys(a) as (keyof Note)[]).every((k) => eq(a[k], b[k])) &&
  (Object.keys(b) as (keyof Note)[]).every((k) => eq(a[k], b[k]));

function mergeList<T extends { id: string; updatedAt: number }>(a: T[], b: T[]): T[] {
  const m = new Map<string, T>();
  for (const x of b) m.set(x.id, x);
  for (const x of a) {
    const y = m.get(x.id);
    if (!y || x.updatedAt > y.updatedAt) m.set(x.id, x);
  }
  return [...m.values()];
}

export function mergeMeta(local: Meta, remote: Meta): Meta {
  const vault =
    !local.vault ? remote.vault
    : !remote.vault ? local.vault
    : local.vault.updatedAt > remote.vault.updatedAt ? local.vault
    : remote.vault;
  return {
    // 더 새로운 앱이 적은 모르는 칸도 남긴다
    ...local,
    ...remote,
    folders: mergeList(local.folders, remote.folders),
    tags: mergeList(local.tags, remote.tags),
    vault,
    answered: mergeList(local.answered ?? [], remote.answered ?? []),
    feeds: mergeList(local.feeds ?? [], remote.feeds ?? []),
    ...(local.presets || remote.presets ? { presets: mergeList(local.presets ?? [], remote.presets ?? []) } : {}),
    ...(local.accounts || remote.accounts ? { accounts: mergeList(local.accounts ?? [], remote.accounts ?? []) } : {}),
    ...(local.sorts || remote.sorts ? { sorts: mergeList(local.sorts ?? [], remote.sorts ?? []) } : {}),
    ...(local.allow || remote.allow ? { allow: mergeList(local.allow ?? [], remote.allow ?? []) } : {}),
    ...(local.keep || remote.keep ? { keep: (local.keep?.updatedAt ?? 0) > (remote.keep?.updatedAt ?? 0) ? local.keep : (remote.keep ?? local.keep) } : {}),
    ...(local.mail || remote.mail ? { mail: (local.mail?.updatedAt ?? 0) > (remote.mail?.updatedAt ?? 0) ? local.mail : (remote.mail ?? local.mail) } : {}),
    ...(local.backup || remote.backup ? { backup: Math.max(lastBackup(local), lastBackup(remote)) || undefined } : {}),
    tidy: (local.tidy?.updatedAt ?? 0) > (remote.tidy?.updatedAt ?? 0) ? local.tidy : (remote.tidy ?? null)
  };
}

export const sameMeta = (a: Meta, b: Meta) => {
  const norm = (m: Meta) => ({
    f: [...m.folders].sort((x, y) => x.id.localeCompare(y.id)),
    t: [...m.tags].sort((x, y) => x.id.localeCompare(y.id)),
    v: m.vault,
    a: (m.answered ?? []).map((x) => x.id).sort(),
    c: [...(m.feeds ?? [])].sort((x, y) => x.id.localeCompare(y.id)),
    p: [...(m.presets ?? [])].sort((x, y) => x.id.localeCompare(y.id)),
    u: [...(m.accounts ?? [])].sort((x, y) => x.id.localeCompare(y.id)),
    o: [...(m.sorts ?? [])].sort((x, y) => x.id.localeCompare(y.id)),
    r: m.tidy ?? null,
    k: m.keep ?? null,
    m: m.mail ?? null,
    b: m.backup ?? 0,
    l: [...(m.allow ?? [])].sort((x, y) => x.id.localeCompare(y.id))
  });
  return eq(norm(a), norm(b));
};
