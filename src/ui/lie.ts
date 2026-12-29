import { useEffect, useState } from 'react';
import { quietly } from '../core/errors';
import { isNative, Native } from '../core/native';

/*
 * 제도하는 동안 손에 드는 기기의 화면을 가로로 붙잡아 둔다. 풀어 두었는지는 기기마다 기억한다.
 * 브라우저는 설치한 앱으로 열었을 때만 붙잡게 해 준다. 거절하면 지금 방향 그대로 쓴다.
 */
const KEY = 'plan-free';
type Lockable = ScreenOrientation & { lock?: (to: 'landscape') => Promise<void> };
const way = (typeof screen === 'undefined' ? undefined : screen.orientation) as Lockable | undefined;
export const canLie = isNative || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && !!way?.lock);

const hold = (on: boolean) => {
  if (isNative) void Native.lie({ on }).catch(quietly('화면 방향 붙잡기'));
  // 붙잡지 못하는 브라우저가 많아 거절은 문제로 적지 않는다
  else if (on) way?.lock?.('landscape').catch(() => {});
  else try { way?.unlock(); } catch { /* 붙잡은 적이 없다 */ }
};

// 붙잡은 채 화면을 다시 불러왔으면 풀어 준다
if (isNative) hold(false);

/** @param on 가로로 두고 싶은 동안 */
export function useLying(on: boolean): [boolean, (to: boolean) => void] {
  const [held, setHeld] = useState(() => localStorage.getItem(KEY) !== '1');
  const go = canLie && on && held;
  useEffect(() => {
    if (!go) return;
    hold(true);
    return () => hold(false);
  }, [go]);
  return [held, (to) => { if (to) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '1'); setHeld(to); }];
}
