import type { Derived, Meta, Note } from './model';

const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 함께 움직여야 하는 값끼리 묶는다. 한 묶음은 한쪽 것을 통째로 가져온다. */
const GROUPS: (keyof Note)[][] = [
  ['archived', 'archivedAt'],
  ['reminder', 'snoozeAt', 'firedAt'],
  ['trashed', 'trashedAt'],
  ['color'],
  ['pinned'],
  ['folderId']
];
const CONTENT: (keyof Note)[] = ['title', 'content', 'text', 'locked', 'enc', 'attachments', 'editedAt'];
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
    x.at = Math.max(l.at, r.at);
    for (const k of Object.keys(x)) if (x[k] === undefined) delete x[k];
    out[id] = x as unknown as Derived;
  }
  return Object.keys(out).length ? out : undefined;
}

/** base(마지막으로 동기화된 상태)를 기준으로 양쪽의 변경을 합친다 */
export function mergeNote(base: Note | null, local: Note, remote: Note): MergeResult {
  const localNewer = local.updatedAt > remote.updatedAt;
  const winner = localNewer ? local : remote;
  const out: Note = { ...remote };
  for (const g of GROUPS) {
    const l = changed(local, base, g);
    const r = changed(remote, base, g);
    if (l && r) take(out, winner, g);
    else if (l) take(out, local, g);
  }

  const baseTags = new Set(base?.tags ?? []);
  const tags = new Set(remote.tags);
  for (const t of local.tags) if (!baseTags.has(t)) tags.add(t);
  for (const t of baseTags) if (!local.tags.includes(t)) tags.delete(t);
  out.tags = [...tags];

  let loser: Note | null = null;
  const lc = changed(local, base, CONTENT_CMP);
  const rc = changed(remote, base, CONTENT_CMP);
  if (lc && rc && !CONTENT_CMP.every((k) => eq(local[k], remote[k]))) {
    const win = local.editedAt > remote.editedAt ? local : remote;
    take(out, win, CONTENT);
    loser = win === local ? remote : local;
  } else if (lc && !rc) take(out, local, CONTENT);

  const derived = mergeDerived(base, local, remote, new Set(out.attachments.map((a) => a.id)));
  if (derived) out.derived = derived;
  else delete out.derived;
  const [lr, rr] = [local.record, remote.record];
  if (lr && rr) {
    const [a, b] = lr.at > rr.at ? [lr, rr] : [rr, lr];
    out.record = { ...a, ids: [...new Set([...a.ids, ...b.ids])] };
  } else if (lr) out.record = lr;

  out.createdAt = Math.min(local.createdAt, remote.createdAt);
  out.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  return { note: out, loser };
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
    folders: mergeList(local.folders, remote.folders),
    tags: mergeList(local.tags, remote.tags),
    vault
  };
}

export const sameMeta = (a: Meta, b: Meta) => {
  const norm = (m: Meta) => ({
    f: [...m.folders].sort((x, y) => x.id.localeCompare(y.id)),
    t: [...m.tags].sort((x, y) => x.id.localeCompare(y.id)),
    v: m.vault
  });
  return eq(norm(a), norm(b));
};
