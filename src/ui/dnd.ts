import { useSyncExternalStore } from 'react';

/**
 * 마우스와 손가락에서 똑같이 동작하는 끌어다 놓기.
 * 놓을 수 있는 곳은 data-drop="종류:id" 속성으로 표시한다. data-drag-scroll이 있는 목록은 끝으로 끌면 저절로 굴러간다.
 */
export interface Drag {
  kind: 'note' | 'folder';
  ids: string[];
  label: string;
  x: number;
  y: number;
  over: string | null;
}

let drag: Drag | null = null;
const subs = new Set<() => void>();
const emit = (d: Drag | null) => {
  drag = d;
  subs.forEach((f) => f());
};
export const useDrag = <T>(sel: (d: Drag | null) => T): T =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => sel(drag)
  );

const HOLD_MS = 380;
let armed = false;
let suppressUntil = 0;
/** 끌기나 길게 누르기 직후에 따라오는 클릭을 무시한다 */
export const clickSuppressed = () => Date.now() < suppressUntil;

// 길게 누른 뒤에는 화면이 스크롤되지 않고 끌기로 이어져야 한다
export function installTouchGuard(el: HTMLElement) {
  const f = (e: TouchEvent) => {
    if (armed && e.cancelable) e.preventDefault();
  };
  el.addEventListener('touchmove', f, { passive: false });
  return () => el.removeEventListener('touchmove', f);
}

export interface Source {
  kind: Drag['kind'];
  ids: () => string[];
  label: () => string;
  onHold?: () => void;
  onStart?: () => void;
  onMove?: (x: number) => void;
  onDrop: (target: string, ids: string[]) => void;
  accepts: (target: string) => boolean;
}

export function pressStart(e: React.PointerEvent, src: Source) {
  if (e.button !== 0 || drag) return;
  if ((e.target as HTMLElement).closest('button:not([data-drag-ok]), input, a')) return;
  const { clientX: x0, clientY: y0, pointerId } = e;
  const touch = e.pointerType === 'touch';
  let scroll = 0;
  armed = false;

  const hold = touch
    ? setTimeout(() => {
        armed = true;
        navigator.vibrate?.(12);
        src.onHold?.();
      }, HOLD_MS)
    : undefined;

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const far = Math.hypot(ev.clientX - x0, ev.clientY - y0) > (touch ? 10 : 6);
    if (!drag) {
      if (!far) return;
      if (touch && !armed) return end();
      emit({ kind: src.kind, ids: src.ids(), label: src.label(), x: ev.clientX, y: ev.clientY, over: null });
      document.body.classList.add('dragging');
      src.onStart?.();
      scroll = requestAnimationFrame(autoScroll);
    }
    if (!drag) return;
    const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-drop]');
    let t = el?.dataset.drop ?? null;
    // 순서를 바꿀 때는 가리킨 메모의 위쪽 절반인지 아래쪽 절반인지도 알려 준다
    if (el && t?.startsWith('place:')) {
      const b = el.getBoundingClientRect();
      t += ev.clientY < b.top + b.height / 2 ? ':up' : ':down';
    }
    emit({ ...drag, x: ev.clientX, y: ev.clientY, over: t && src.accepts(t) ? t : null });
    src.onMove?.(ev.clientX);
  };

  const autoScroll = () => {
    if (!drag) return;
    const box = document.elementsFromPoint(drag.x, drag.y).find((e) => e.hasAttribute('data-drag-scroll'));
    const b = box?.getBoundingClientRect();
    if (box && b) {
      if (drag.y < b.top + 48) box.scrollTop -= 8;
      else if (drag.y > b.bottom - 48) box.scrollTop += 8;
    }
    scroll = requestAnimationFrame(autoScroll);
  };

  const end = () => {
    clearTimeout(hold);
    cancelAnimationFrame(scroll);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', esc);
    document.body.classList.remove('dragging');
    if (drag || armed) suppressUntil = Date.now() + 80;
    armed = false;
    emit(null);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const d = drag;
    end();
    if (d?.over) src.onDrop(d.over, d.ids);
  };
  const cancel = (ev: PointerEvent) => ev.pointerId === pointerId && end();
  const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && drag && end();

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', esc);
}
