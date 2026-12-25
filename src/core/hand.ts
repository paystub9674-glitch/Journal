import type { Tune } from '../sheet/tune';
import { kvDrop, kvGet, kvUpdate } from './db';

/*
 * 필기에서 배운 것. 인식이 틀린 것을 사용자가 고쳐 준 기록은 다음부터 비슷한 글씨를 읽을 때 쓰고(sheet/teach.ts),
 * 기기마다 맞춘 필압과 손떨림은 아직 맞추지 않은 기기가 가져다 쓴다(sheet/tune.ts).
 * 드롭박스에는 /Journal/hand.json 하나로 둔다. 메모처럼 이 기기와 사용자의 드롭박스에만 있고, Claude가 읽는 사본에는 넣지 않는다.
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
/** 기기 하나에서 맞춘 필압과 손떨림. 기본값으로 되돌렸으면 null */
export interface Tuned {
  at: number;
  tune: Tune | null;
}
export interface Hand {
  samples: Sample[];
  /** 이때까지 배운 것은 모두 지웠다 */
  cleared: number;
  /** 기기마다 맞춘 필압과 손떨림 */
  tunes?: Record<string, Tuned>;
}
export interface HandRec {
  hand: Hand;
  rev: string | null;
  dirty: boolean;
}

/** 배워 둘 글씨의 수와, 같은 글마다 둘 모양의 수 */
const MOST = 400;
const EACH = 5;
/** 필압을 기억해 둘 기기의 수 */
const PENS = 12;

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
  const pens = Object.entries(h.tunes ?? {}).sort((a, b) => b[1].at - a[1].at || (a[0] < b[0] ? -1 : 1)).slice(0, PENS);
  return { samples, cleared: h.cleared, ...(pens.length && { tunes: Object.fromEntries(pens) }) };
}
function mergeTunes(a: Hand['tunes'] = {}, b: Hand['tunes'] = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || v.at > out[k].at) out[k] = v;
  return out;
}
const pensOf = (h: Hand) => Object.entries(h.tunes ?? {}).map(([k, v]) => `${k}:${v.at}`).sort().join();
export const mergeHand = (a: Hand, b: Hand): Hand => prune({ samples: [...a.samples, ...b.samples], cleared: Math.max(a.cleared, b.cleared), tunes: mergeTunes(a.tunes, b.tunes) });
export const sameHand = (a: Hand, b: Hand) => a.cleared === b.cleared && a.samples.length === b.samples.length && a.samples.every((s, i) => s.id === b.samples[i].id && s.at === b.samples[i].at) && pensOf(a) === pensOf(b);
/** 나눌 것이 있는지 */
export const anyHand = (h: Hand) => h.samples.length > 0 || h.cleared > 0 || !!h.tunes;

const none = (): HandRec => ({ hand: { samples: [], cleared: 0 }, rev: null, dirty: false });
export const loadHand = async (): Promise<HandRec> => (await kvGet<HandRec>('hand')) ?? none();
export const updateHand = (fn: (r: HandRec) => HandRec) => kvUpdate<HandRec>('hand', none(), fn);
export const editHand = (fn: (h: Hand) => Hand) => updateHand((r) => ({ ...r, hand: prune(fn(r.hand)), dirty: true }));

/** 이 기기의 이름표. 드롭박스에서 어느 기기의 것인지 가릴 때 쓴다. */
export const deviceId = () => kvUpdate<string>('device', '', (v) => v || crypto.randomUUID().slice(0, 8));
export async function setTune(tune: Tune | null, at = Date.now()) {
  const me = await deviceId();
  await editHand((h) => ({ ...h, tunes: { ...h.tunes, [me]: { at, tune } } }));
}
/** 6.2까지는 맞춘 값을 이 기기에만 따로 두었다 */
export async function adoptTune() {
  const old = await kvGet<Tune | null>('tune');
  if (old === undefined) return;
  if (old) await setTune(old, old.at);
  await kvDrop('tune');
}
/** 이 기기에서 쓸 값. 맞춘 적이 없으면 다른 기기에서 가장 나중에 맞춘 것을 쓴다. */
export async function tuneHere(): Promise<{ tune: Tune | null; own: boolean }> {
  await adoptTune();
  const [me, { hand }] = await Promise.all([deviceId(), loadHand()]);
  const mine = hand.tunes?.[me];
  if (mine) return { tune: mine.tune, own: true };
  const rest = Object.values(hand.tunes ?? {}).filter((x) => x.tune).sort((a, b) => b.at - a.at);
  return { tune: rest[0]?.tune ?? null, own: false };
}
