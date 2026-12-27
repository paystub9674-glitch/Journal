import { useEffect, useRef } from 'react';
import { buzz } from './haptic';

/** 단추를 이만큼(ms) 누르고 있으면 길게 누른 것이다 */
export const HOLD_MS = 400;

/** 손을 떼거나 누르기가 취소되면 한 번 부른다. 하나가 오면 다른 하나를 기다리던 것도 거둔다. */
export function onLift(run: () => void) {
  const end = () => {
    for (const k of ['pointerup', 'pointercancel']) window.removeEventListener(k, end, true);
    run();
  };
  for (const k of ['pointerup', 'pointercancel']) window.addEventListener(k, end, true);
}

/** 길게 누른 손을 떼면서 오는 click을 한 번 막는다. 누르는 사이 단추가 없어지면 그 자리의 다른 것이 눌리기 때문이다. */
function swallow() {
  const eat = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  onLift(() => setTimeout(() => window.removeEventListener('click', eat, true), 350));
}

/** 짧게 누르면 press, 길게 누르면 long. 길게 누른 다음 떼는 것은 누른 것으로 치지 않는다. */
export function useHold(press: () => void, long?: () => void) {
  const at = useRef<{ x: number; y: number; t: ReturnType<typeof setTimeout> } | null>(null);
  const stop = () => { clearTimeout(at.current?.t); at.current = null; };
  useEffect(() => stop, []);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (long && e.button === 0) at.current = { x: e.clientX, y: e.clientY, t: setTimeout(() => { swallow(); buzz('lift'); long(); }, HOLD_MS) };
    },
    onPointerMove: (e: React.PointerEvent) => { if (at.current && Math.hypot(e.clientX - at.current.x, e.clientY - at.current.y) > 9) stop(); },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: press
  };
}
