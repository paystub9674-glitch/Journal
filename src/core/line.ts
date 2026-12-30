/* 지금의 통신과 전원. 앱은 Line.java가 알려 주고, 브라우저는 언제나 Wi-Fi에 있는 것으로 본다 */
import { useSyncExternalStore } from 'react';
import type { Net, Place } from './keep';
import { isNative, isResident, Power } from './native';

export interface Line {
  net: Net;
  /** 절전 모드 */
  saver: boolean;
  /** 충전기가 꽂혀 있다 */
  plugged: boolean;
  /** 기기의 빈 공간(바이트). 브라우저에서는 모른다 */
  free: number | null;
}
let now: Line = { net: 'wifi', saver: false, plugged: false, free: null };
const subs = new Set<(was: Line) => void>();
export const line = () => now;
/** 통신이나 전원이 바뀌면 부른다 */
export const onLine = (f: (was: Line) => void) => (subs.add(f), () => void subs.delete(f));
export const useLine = () => useSyncExternalStore(onLine, line);
export function setLine(p: Partial<Line>) {
  const was = now;
  const next = { ...was, ...p };
  if ((Object.keys(next) as (keyof Line)[]).every((k) => next[k] === was[k])) return;
  now = next;
  subs.forEach((f) => f(was));
}

const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export const placeOf = (net: Net): Place => (isNative || isResident ? (net === 'wifi' ? 'wifi' : 'cell') : touch ? 'touch' : 'pc');
/** 셀룰러이거나 절전 모드라 뜸하게 일할 때 */
export const calm = () => now.net !== 'wifi' || now.saver;

export async function readLine(): Promise<void> {
  if (!isNative || isResident) return;
  // 상태를 읽지 못하는 기기라면 9.1까지처럼 Wi-Fi로 본다
  await Power.state().then(setLine, () => {});
}
/** 앱을 열 때 한 번 부른다. 처음 값을 안 다음에 돌아온다 */
export async function watchLine(): Promise<void> {
  if (!isNative || isResident) return;
  void Power.addListener('line', setLine).catch(() => {});
  // 답이 늦더라도 메모를 여는 일이 막히지 않게 한다
  await Promise.race([readLine(), new Promise((r) => setTimeout(r, 1500))]);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void readLine(); });
}
