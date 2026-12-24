import type { Note } from './model';

/** 직접 정한 순서의 값. 클수록 위에 온다. */
export const rankOf = (n: Note) => n.rank ?? n.createdAt;

/**
 * ids를 anchor의 바로 위나 아래에 놓을 때 새로 적을 값. 보통은 옮긴 메모만 고친다.
 * list는 지금 보이는 차례이고 ids가 섞여 있어도 된다.
 */
export function ranksFor(ids: string[], anchor: string, after: boolean, list: Note[], now: number): Map<string, number> {
  const rest = list.filter((n) => !ids.includes(n.id));
  const at = rest.findIndex((n) => n.id === anchor) + (after ? 1 : 0);
  if (!rest.some((n) => n.id === anchor)) return new Map();
  const [up, down] = [rest[at - 1], rest[at]];
  const n = ids.length;
  if (!up) {
    // 나중에 만드는 메모(만든 시각을 값으로 쓴다)가 이보다 위에 오도록 지금 시각을 넘기지 않는 것이 좋다
    const base = Math.max(rankOf(down) + n, now - 1);
    return new Map(ids.map((id, i) => [id, base - i * Math.min(1, (base - rankOf(down)) / (n + 1))]));
  }
  if (!down) return new Map(ids.map((id, i) => [id, rankOf(up) - (i + 1) * 60_000]));
  const step = (rankOf(up) - rankOf(down)) / (n + 1);
  if (step > 0.01) return new Map(ids.map((id, i) => [id, rankOf(up) - (i + 1) * step]));
  // 사이가 다 찼다(한꺼번에 가져온 메모는 만든 시각이 같다). 아래쪽 메모를 모두 한 칸씩 띄워 다시 매긴다.
  const top = rankOf(up);
  return new Map([...ids, ...rest.slice(at).map((x) => x.id)].map((id, i) => [id, top - (i + 1) * 1000]));
}
