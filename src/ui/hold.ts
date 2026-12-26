import { useEffect, useRef } from 'react';
import { buzz } from './haptic';

/** 단추를 이만큼(ms) 누르고 있으면 길게 누른 것이다 */
export const HOLD_MS = 400;

/** 짧게 누르면 press, 길게 누르면 long. 길게 누른 다음 떼는 것은 누른 것으로 치지 않는다. */
export function useHold(press: () => void, long?: () => void) {
  const at = useRef<{ x: number; y: number; t: ReturnType<typeof setTimeout> } | null>(null);
  const held = useRef(false);
  const stop = () => { clearTimeout(at.current?.t); at.current = null; };
  useEffect(() => stop, []);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      held.current = false;
      if (long && e.button === 0) at.current = { x: e.clientX, y: e.clientY, t: setTimeout(() => { held.current = true; buzz('lift'); long(); }, HOLD_MS) };
    },
    onPointerMove: (e: React.PointerEvent) => { if (at.current && Math.hypot(e.clientX - at.current.x, e.clientY - at.current.y) > 9) stop(); },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => { if (held.current) held.current = false; else press(); }
  };
}
