/* 우클릭한 자리나 단축키를 누른 자리에 여는 작은 창. 단추가 없는 곳에서도 있던 메뉴를 그대로 쓴다. */
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clickSuppressed } from './dnd';
import { Popover } from './Popover';

/** 화면의 한 점이나, 그 옆에 열 것 */
export type At = { x: number; y: number } | Element;
interface Spot { id: number; at: At; label: string; keyboard: boolean; body: (close: () => void) => ReactNode }
let now: Spot | null = null;
let count = 0;
const subs = new Set<() => void>();
const put = (s: Spot | null) => { now = s; subs.forEach((f) => f()); };

/** @param keyboard 자판으로 열었으면 커서를 안으로 옮긴다 */
export const openSpot = (at: At, label: string, body: Spot['body'], keyboard = false) => put({ id: ++count, at, label, keyboard, body });
export const closeSpot = () => { if (now) put(null); };

/**
 * 우클릭이나 메뉴 글쇠를 받는다. 손가락이나 펜으로 길게 누른 것은 고르기에 쓰므로 브라우저의 메뉴만 막는다.
 * @returns 메뉴를 열 자리. 열지 않을 때는 null
 */
export function rightClick(e: React.MouseEvent): { at: At; keyboard: boolean } | null {
  e.preventDefault();
  if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse' || clickSuppressed()) return null;
  // 안쪽의 것이 메뉴를 열었으면 그것을 담은 것은 열지 않는다
  e.stopPropagation();
  const keyboard = e.button !== 2;
  return { at: keyboard ? (document.activeElement ?? e.currentTarget) : { x: e.clientX, y: e.clientY }, keyboard };
}

export function SpotHost() {
  const s = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => now);
  return s && <Placed key={s.id} s={s} />;
}

function Placed({ s }: { s: Spot }) {
  const dot = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<HTMLElement | null>(null);
  // 목록이 다시 그려지면 누른 줄이 사라질 수 있으므로 자리를 재어 두고 연다
  const [box] = useState(() => {
    if (!(s.at instanceof Element)) return { left: s.at.x, top: s.at.y - 6, width: 0, height: 0 };
    const r = s.at.getBoundingClientRect();
    // 줄이 넓거나 높으면 그 왼쪽 위에 연다
    return { left: r.left, top: r.top, width: 0, height: Math.min(r.height, 60) };
  });
  useLayoutEffect(() => setAt(dot.current), []);
  const close = useCallback(() => { if (now === s) put(null); }, [s]);
  return (
    <>
      <span ref={dot} className="spot" style={box} aria-hidden="true" />
      {at && <Popover anchor={at} label={s.label} keyboard={s.keyboard} onClose={close}>{s.body(close)}</Popover>}
    </>
  );
}
