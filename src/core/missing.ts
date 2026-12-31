import type { Log } from './log';
import { isBlank, type Note } from './model';

/*
 * 사라진 메모 한눈에 보기. 요즘 눈앞에서 없어진 메모를 까닭이 무엇이든 한 줄로 모은다.
 * 완전히 지운 것, 까닭 없이 없어진 것, Deleted에 있는 것, Archive나 폴더로 옮긴 것이 모두 '메모가 사라졌다'로 보이기 때문이다.
 */
export const MISSING_DAYS = 30;
/** gone 없어짐(글을 되살려야 한다), trash Deleted에 있음, away Archive나 폴더에 있음 */
export type Fate = 'gone' | 'trash' | 'away';
export interface Missing {
  id: string;
  title: string;
  fate: Fate;
  at: number;
  /** 한 기기의 이름. 모르면 빈 글 */
  by: string;
  why: string;
  /** 글. 없어진 메모는 이 기기에 사본이 있을 때만 있다 */
  note?: Note;
  /** 누군가 완전히 지웠다는 기록이 있다 */
  meant?: boolean;
  /** 없앨지 물어보고 답을 기다리는 메모 */
  asked?: boolean;
}
interface From {
  notes: readonly Note[];
  logs: readonly Log[];
  /** gone.json에서 아직 지워진 채인 것. 기록이 없는 것은 열었다가 그냥 닫은 빈 메모이므로 이것만으로는 보여 주지 않는다 */
  dead: readonly { id: string; at: number; by: string }[];
  /** 다른 기기 때문에 없어져 이 기기에 남겨 둔 사본 */
  lost: readonly { id: string; note: Note; at: number }[];
  /** 없앨지 물어보는 중인 메모 */
  held: readonly string[];
}
interface Told {
  at: number;
  by: string;
  why: string;
  title: string;
  what: string;
  meant: boolean;
}
const NONE = '제목 없음';
const first = (n: Pick<Note, 'title' | 'text' | 'locked'>) => n.title.trim() || (n.locked ? '' : (n.text.trim().split('\n')[0] ?? '')) || NONE;

export function missingOf({ notes, logs, dead, lost, held }: From, now = Date.now(), days = MISSING_DAYS): Missing[] {
  const since = now - days * 86_400_000;
  const names = new Map(logs.map((l) => [l.device, l.name]));
  /** 메모마다 그 일을 적은 마지막 줄 */
  const last = (id: string, what: readonly string[]) => {
    let hit: Told | null = null;
    for (const x of lines.get(id) ?? []) if (what.includes(x.what) && (!hit || x.at > hit.at)) hit = x;
    return hit;
  };
  const lines = new Map<string, Told[]>();
  for (const l of logs)
    for (const x of l.list) {
      const from = x.why?.startsWith('by:') ? (names.get(x.why.slice(3)) ?? '다른 기기') : null;
      const row = { at: x.at, by: from ?? l.name, why: from ? '' : (x.why ?? ''), title: x.title, what: x.what, meant: x.what === 'erase' || !!from };
      const had = lines.get(x.id);
      if (had) had.push(row);
      else lines.set(x.id, [row]);
    }
  const out: Missing[] = [];
  const here = new Set(notes.map((n) => n.id));
  for (const n of notes) {
    if (held.includes(n.id)) {
      out.push({ id: n.id, title: first(n), fate: 'gone', at: now, by: '', why: '드롭박스에서 까닭 없이 없어져 이 기기에 남겨 두었습니다', note: n, asked: true });
      continue;
    }
    if (n.trashed) {
      const l = last(n.id, ['trash']);
      const at = n.trashedAt ?? l?.at ?? n.updatedAt;
      if (at >= since) out.push({ id: n.id, title: first(n), fate: 'trash', at, by: l?.by ?? '', why: l?.why ?? '', note: n });
    } else if (n.archived && (n.archivedAt ?? 0) >= since) {
      const l = last(n.id, ['move']);
      out.push({ id: n.id, title: first(n), fate: 'away', at: n.archivedAt!, by: l?.by ?? '', why: '', note: n });
    }
  }
  const kept = new Map(lost.map((l) => [l.id, l]));
  const told = new Map(dead.map((d) => [d.id, d]));
  for (const id of new Set([...lines.keys(), ...kept.keys()])) {
    if (here.has(id)) continue;
    const l = last(id, ['erase', 'gone']);
    const g = told.get(id);
    const k = kept.get(id);
    // 기록에 쓴 일만 있고 없앤 일이 없으면, 없어진 것이 아니라 이 기기가 아직 받지 못한 메모일 수 있다
    if ((!l && !g && !k) || (k && isBlank(k.note))) continue;
    const at = g?.at || l?.at || k?.at || 0;
    if (at < since) continue;
    const title = k ? first(k.note) : (l?.title ?? lines.get(id)?.at(-1)?.title ?? NONE);
    out.push({ id, title, fate: 'gone', at, by: (g && names.get(g.by)) || l?.by || '', why: l?.why ?? '', note: k?.note, ...(l?.meant ? { meant: true } : {}) });
  }
  return out.sort((a, b) => Number(!!b.asked) - Number(!!a.asked) || b.at - a.at);
}
