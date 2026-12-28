import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { mark } from '../gone';
import type { Note } from '../model';
import { hash } from '../records';
import { toB64 } from '../vault';

/*
 * 방에 건넨 메모에는 표를 붙인다. 표에는 건넬 때의 값을 칸마다 줄여 적고, 원래 열쇠로 확인할 수 있는 서명을 단다.
 *   - 칸마다 어느 쪽이 고쳤는지 이것으로 가린다. 다리를 놓는 기기가 여럿이어도 따로 기억할 것이 없다.
 *   - 방의 열쇠만 가진 쪽은 서명을 만들 수 없다. 방에 건넨 적 없는 메모의 이름을 대고 고치려 해도 통하지 않는다.
 */
export interface Stamp {
  h?: Record<string, string>;
  /** 건넬 때 원래 메모의 판 */
  rev?: string;
  s?: string;
  /** 앞서 쓰던 방에서 받은 표다. 올리지 못한 글을 새 방으로 들고 왔다 */
  of?: string;
  /** 그 뒤로 방에서 지나온 글을 줄인 값. 다리가 가져간 글이 이 가운데 하나면 그 위에 이어 쓴 것이다 */
  past?: string[];
}

/** 방과 나누는 칸. 여기 없는 것(업무 기록, 이은 일정, 어디서 온 알림인지 등)은 건네지 않고, 방에서 적어 보내도 받지 않는다 */
const SHARED = [
  'title', 'content', 'text', 'attachments', 'color', 'pinned', 'archived', 'archivedAt', 'surfaced', 'filedAt', 'trashed', 'trashedAt', 'folderId', 'rank', 'tags',
  'reminder', 'snoozeAt', 'firedAt', 'derived', 'keywords', 'autoKeywords', 'hiddenKeywords', 'web', 'readOnly', 'fav'
] as const satisfies (keyof Note)[];
/** 비면 아예 없어지는 칸 */
const LOOSE = ['surfaced', 'filedAt', 'rank', 'derived', 'keywords', 'autoKeywords', 'hiddenKeywords', 'web', 'readOnly', 'fav'] as const satisfies (typeof SHARED)[number][];
const TIMES = ['createdAt', 'editedAt', 'updatedAt'] as const;
/** 다른 칸에서 저절로 나오는 것은 견주지 않는다 */
const SEEN = SHARED.filter((k) => k !== 'text');
export const TEXT = ['title', 'content', 'attachments'] as const;
const LISTS: ReadonlySet<string> = new Set(['tags', 'keywords', 'autoKeywords', 'hiddenKeywords']);
const TABLES: ReadonlySet<string> = new Set(['derived', 'web']);

export function pick(n: Note): Partial<Note> {
  const out: Record<string, unknown> = {};
  for (const k of [...SHARED, ...TIMES]) if (n[k] !== undefined) out[k] = n[k];
  return out as Partial<Note>;
}
/** 없을 수 있는 칸을 뺀 것. 여기에 방에서 온 것을 얹어야 거기서 비운 칸이 원래 값으로 되돌아가지 않는다 */
export function bare(n: Note): Note {
  const out = { ...n };
  for (const k of LOOSE) delete out[k];
  return out;
}
export const hashes = (n: Note): Record<string, string> => Object.fromEntries(SEEN.map((k) => [k, hash(JSON.stringify(n[k] ?? null))]));
export const alike = (a: Record<string, string>, b: Record<string, string>, keys: readonly string[] = SEEN) => keys.every((k) => a[k] === b[k]);

const enc = new TextEncoder();
export type Signer = (id: string, h: Record<string, string>) => string;
export function signer(root: Uint8Array, room: string): Signer {
  const k = hmac(sha256, root, enc.encode('journal room 1'));
  return (id, h) => toB64(hmac(sha256, k, enc.encode(JSON.stringify([room, id, SEEN.map((x) => h[x] ?? '')]))).slice(0, 18));
}

/**
 * 두 쪽이 갈라지기 전의 모습을 되짚는다. 값은 몰라도 어느 쪽이 그대로인지는 표로 안다.
 * @param h 확인한 표. 없으면 어느 쪽이 고쳤는지 모른다
 */
export function baseOf(mine: Note, theirs: Note, h: Record<string, string> | null, past: string[]): Note {
  const [a, b] = [hashes(mine), hashes(theirs)];
  const known = past.includes(mark(mine));
  const out = { ...mine } as unknown as Record<string, unknown>;
  for (const k of SEEN) {
    // 원래 메모가 그대로거나 두 쪽이 같다
    if (a[k] === b[k] || (h && a[k] === h[k])) continue;
    if (known && (TEXT as readonly string[]).includes(k)) continue;
    // 둘 다 고쳤으면 어느 쪽과도 같지 않은 것을 둔다
    out[k] = h && b[k] === h[k] ? theirs[k] : LISTS.has(k) ? [] : TABLES.has(k) ? undefined : '둘 다 고침';
  }
  return out as unknown as Note;
}
/** 올릴 때마다 지나온 글을 적는다. 방을 연 PC가 한다 */
export const withPast = (n: Note, was: Note | null): Note => {
  const m = was && mark(was);
  const past = n.room?.past ?? [];
  return !m || past.includes(m) ? n : { ...n, room: { ...n.room, past: [...past, m].slice(-40) } };
};
