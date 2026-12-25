import { isNative, Native } from '../core/native';

/** lift: 들었다, drop: 알맞은 자리에 놓았다, back: 놓을 수 없는 곳이라 제자리로 돌아갔다 */
export type Touch = 'lift' | 'drop' | 'back';
/** 앱이 아니면 휴대폰 브라우저의 진동을 쓴다. 너무 짧으면 진동기가 돌기 전에 끝난다. */
const WEB: Record<Touch, number | number[]> = { lift: 28, drop: [16, 50, 22], back: 12 };

export function buzz(kind: Touch) {
  if (isNative) void Native.haptic({ kind }).catch(() => {});
  else navigator.vibrate?.(WEB[kind]);
}
