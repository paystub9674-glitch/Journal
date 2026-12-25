import { kvGet, kvUpdate } from './db';

/*
 * 필기 인식이 틀린 것을 사용자가 고쳐 준 기록. 다음부터 비슷한 글씨를 읽을 때 쓴다(sheet/teach.ts).
 * 드롭박스에는 /Journal/hand.json 하나로 둔다. 노트처럼 이 기기와 사용자의 드롭박스에만 있고, Claude가 읽는 사본에는 넣지 않는다.
 */

/** 배운 글씨 하나. 대개 낱말이고, 낱말로 나눌 수 없었으면 한 줄이다. */
export interface Sample {
  /** 모양의 해시. 같은 글씨를 다시 고치면 나중 것만 남는다. */
  id: string;
  /** 맞는 글 */
  text: string;
  /** 인식기가 읽었던 글. 모르면 빈 글 */
  read: string;
  /** 획마다 [x, y, x, y, …]. 왼쪽 위가 0이고 글씨 높이가 100이다. */
  shape: number[][];
  at: number;
}
export interface Hand {
  samples: Sample[];
  /** 이때까지 배운 것은 모두 지웠다 */
  cleared: number;
}
export interface HandRec {
  hand: Hand;
  rev: string | null;
  dirty: boolean;
}

/** 배워 둘 글씨의 수와, 같은 글마다 둘 모양의 수 */
const MOST = 400;
const EACH = 5;

const newest = (a: Sample, b: Sample) => b.at - a.at || (a.id < b.id ? -1 : 1);
/** 어느 기기에서 해도 같은 것이 남는다 */
export function prune(h: Hand): Hand {
  const n = new Map<string, number>();
  const seen = new Set<string>();
  const samples = h.samples
    .filter((s) => s.at > h.cleared)
    .sort(newest)
    .filter((s) => !seen.has(s.id) && seen.add(s.id))
    .filter((s) => {
      const k = n.get(s.text) ?? 0;
      n.set(s.text, k + 1);
      return k < EACH;
    })
    .slice(0, MOST);
  return { samples, cleared: h.cleared };
}
export const mergeHand = (a: Hand, b: Hand): Hand => prune({ samples: [...a.samples, ...b.samples], cleared: Math.max(a.cleared, b.cleared) });
export const sameHand = (a: Hand, b: Hand) => a.cleared === b.cleared && a.samples.length === b.samples.length && a.samples.every((s, i) => s.id === b.samples[i].id && s.at === b.samples[i].at);

const none = (): HandRec => ({ hand: { samples: [], cleared: 0 }, rev: null, dirty: false });
export const loadHand = async (): Promise<HandRec> => (await kvGet<HandRec>('hand')) ?? none();
export const updateHand = (fn: (r: HandRec) => HandRec) => kvUpdate<HandRec>('hand', none(), fn);
export const editHand = (fn: (h: Hand) => Hand) => updateHand((r) => ({ ...r, hand: prune(fn(r.hand)), dirty: true }));
