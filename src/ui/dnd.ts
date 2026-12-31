import { useSyncExternalStore } from 'react';
import { buzz } from './haptic';
import { onLift } from './hold';

/**
 * 마우스와 손가락에서 똑같이 동작하는 끌어다 놓기.
 * 놓을 수 있는 곳은 data-drop="종류:id" 속성으로 표시한다. data-drag-scroll이 있는 목록은 끝으로 끌면 저절로 굴러간다.
 */
export interface Drag {
  /** bell은 달력의 알림과 일정, file은 메모의 첨부, drive는 Drive의 파일, shelf는 클립보드에 올려 둔 것, outside는 창 밖에서 끌어 온 파일 */
  kind: 'note' | 'folder' | 'bell' | 'file' | 'drive' | 'shelf' | 'outside';
  ids: string[];
  label: string;
  x: number;
  y: number;
  over: string | null;
  /** 브라우저의 끌어 놓기면 커서에 붙은 그림을 브라우저가 그린다 */
  native?: boolean;
  /** 받을 자리의 테두리 */
  box?: { left: number; top: number; width: number; height: number };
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

/** 브라우저의 끌어 놓기로 끄는 것도 같은 자리에 알린다(carry.ts) */
export const putDrag = emit;

const HOLD_MS = 380;
/** 끌다가 이만큼 멈추면 그 자리를 연다 */
const DWELL_MS = 600;
/** 가리킨 곳. 메모의 본문에서도 오른쪽 끝을 가리키면 그 칸에 나란히 여는 것으로 본다. */
function under(x: number, y: number) {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
  if (!el?.dataset.drop?.startsWith('body:')) return el;
  const b = el.getBoundingClientRect();
  const pane = el.parentElement?.closest<HTMLElement>('[data-drop]');
  return pane && x > b.right - Math.min(170, b.width * 0.25) ? pane : el;
}
/** 가리킨 날. 여러 날에 걸친 일정은 날짜 칸 위에 떠 있어 뒤까지 본다. */
export const dayAt = (x: number, y: number) => document.elementsFromPoint(x, y).find((e): e is HTMLElement => e instanceof HTMLElement && !!e.dataset.day) ?? null;
/** 화면에 보이는 만큼의 테두리 */
function frameOf(el: Element) {
  const b = el.getBoundingClientRect();
  const [left, top] = [Math.max(3, b.left), Math.max(3, b.top)];
  return { left, top, width: Math.min(innerWidth - 3, b.right) - left, height: Math.min(innerHeight - 3, b.bottom) - top };
}
let armed = false;
/** 메모를 길게 눌러 들었거나 끌고 있는지 */
export const holding = () => armed || !!drag;
let suppressUntil = 0;
/** 끌기나 길게 누르기 직후에 따라오는 클릭을 무시한다 */
export const clickSuppressed = () => performance.now() < suppressUntil;

// 길게 누른 뒤에는 화면이 스크롤되지 않고 끌기로 이어져야 한다
export function installTouchGuard(el: HTMLElement) {
  const f = (e: TouchEvent) => {
    if (armed && e.cancelable) e.preventDefault();
  };
  el.addEventListener('touchmove', f, { passive: false });
  return () => el.removeEventListener('touchmove', f);
}

/** Shift로 범위를 고를 때 시작하는 것과, 그때 이미 골라 둔 것 */
export interface Anchor { id: string; base: Set<string> }
/**
 * 눌러서 고르기. Ctrl은 하나씩 더하거나 빼고 Shift는 마지막으로 누른 것부터 이것까지 고른다. 하나라도 골라 두었으면 그냥 눌러도 더하거나 뺀다.
 * @param order 화면에 보이는 차례
 * @returns 이제 골라 둔 것. 고르는 중이 아니어서 열어야 하면 null
 */
export function pickByClick(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, id: string, order: string[], picked: Set<string>, anchor: { current: Anchor | null }): Set<string> | null {
  if (e.shiftKey) {
    // 다시 Shift를 누르고 고르면 범위를 고쳐 잡는다
    const from = order.indexOf(anchor.current?.id ?? id);
    const [a, b] = [from < 0 ? order.indexOf(id) : from, order.indexOf(id)];
    if (from < 0) anchor.current = null;
    anchor.current ??= { id, base: picked };
    return new Set([...(picked.size ? anchor.current.base : []), ...order.slice(Math.min(a, b), Math.max(a, b) + 1)]);
  }
  if (picked.size || e.ctrlKey || e.metaKey) {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    anchor.current = { id, base: next };
    return next;
  }
  anchor.current = { id, base: new Set() };
  return null;
}

/**
 * 비어 있는 곳에서 시작하거나 Ctrl, Shift를 누르고 끌면 네모 안의 메모를 한꺼번에 고른다. 손가락으로는 목록을 굴려야 하므로 마우스에서만 한다.
 * Drive의 줄은 끌어 옮기지 않으므로 줄 위에서 끌어도 고른다.
 */
export function marqueeStart(e: React.PointerEvent, box: HTMLElement, o: { onHits: (ids: string[]) => void; onEmpty: () => void }) {
  if (e.button !== 0 || e.pointerType !== 'mouse' || drag) return;
  const t = e.target as HTMLElement;
  const keys = e.ctrlKey || e.metaKey || e.shiftKey;
  const row = t.closest('[data-id]');
  const inDrive = !!row?.matches('.drive-row');
  if (t.closest('button:not(.drive-open), input, a, textarea, select, label') || (!keys && row && !inDrive)) return;
  const r0 = box.getBoundingClientRect();
  // 스크롤 막대를 잡은 것이다
  if (e.clientY >= r0.top && e.clientX >= r0.left + box.clientWidth) return;
  // 목록이 굴러가도 시작한 자리가 따라가게 목록 안의 좌표로 적는다
  const from = { x: e.clientX - r0.left, y: e.clientY - r0.top + box.scrollTop };
  let [x, y] = [e.clientX, e.clientY];
  let el: HTMLDivElement | null = null;
  let raf = 0;
  let last = '';
  const frame = () => {
    const r = box.getBoundingClientRect();
    if (y < r.top + 32) box.scrollTop -= 10;
    else if (y > r.bottom - 32) box.scrollTop += 10;
    const [ax, ay] = [from.x + r.left, from.y + r.top - box.scrollTop];
    const [l, t, right, b] = [Math.min(ax, x), Math.min(ay, y), Math.max(ax, x), Math.max(ay, y)];
    const [cl, ct] = [Math.max(l, r.left), Math.max(t, r.top)];
    Object.assign(el!.style, { left: `${cl}px`, top: `${ct}px`, width: `${Math.max(0, Math.min(right, r.right) - cl)}px`, height: `${Math.max(0, Math.min(b, r.bottom) - ct)}px` });
    const hits = [...box.querySelectorAll<HTMLElement>('article[data-id], .drive-row[data-id]')].filter((a) => {
      const c = a.getBoundingClientRect();
      return c.left < right && c.right > l && c.top < b && c.bottom > t;
    });
    const ids = hits.map((a) => a.dataset.id!);
    if (ids.join() !== last) {
      last = ids.join();
      o.onHits(ids);
    }
    raf = requestAnimationFrame(frame);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    [x, y] = [ev.clientX, ev.clientY];
    if (el || Math.hypot(x - e.clientX, y - e.clientY) < 6) return;
    el = document.createElement('div');
    el.className = 'marquee';
    document.body.append(el);
    document.body.classList.add('marking');
    getSelection()?.removeAllRanges();
    frame();
  };
  const end = (ev: Event) => {
    if (ev instanceof PointerEvent && ev.pointerId !== e.pointerId) return;
    if (ev instanceof KeyboardEvent && ev.key !== 'Escape') return;
    cancelAnimationFrame(raf);
    for (const k of ['pointerup', 'pointercancel', 'keydown']) window.removeEventListener(k, end);
    window.removeEventListener('pointermove', move);
    document.body.classList.remove('marking');
    if (el) {
      el.remove();
      suppressUntil = performance.now() + 80;
    } else if (!keys && !row && ev.type === 'pointerup') o.onEmpty();
  };
  window.addEventListener('pointermove', move);
  for (const k of ['pointerup', 'pointercancel', 'keydown']) window.addEventListener(k, end);
}

/** 움직이지 않고 길게 누르면 부른다. 손가락과 마우스 모두 된다. */
export function holdStart(e: React.PointerEvent, run: () => void) {
  if (e.button !== 0 || drag) return;
  const { clientX: x0, clientY: y0, pointerId } = e;
  const end = () => {
    clearTimeout(t);
    window.removeEventListener('pointermove', move);
    for (const k of ['pointerup', 'pointercancel']) window.removeEventListener(k, stop);
  };
  const move = (ev: PointerEvent) => { if (ev.pointerId === pointerId && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10) end(); };
  const stop = (ev: Event) => { if ((ev as PointerEvent).pointerId === pointerId) end(); };
  const t = setTimeout(() => {
    end();
    buzz('lift');
    // 손을 뗄 때 따라오는 클릭으로 뒤의 것이 눌리지 않게 한다
    suppressUntil = Infinity;
    onLift(() => { suppressUntil = performance.now() + 400; });
    run();
  }, 550);
  window.addEventListener('pointermove', move);
  for (const k of ['pointerup', 'pointercancel']) window.addEventListener(k, stop);
}

/**
 * 날짜 칸을 길게 누른 뒤 끌어 여러 날을 고른다. 마우스는 누르자마자 다른 날로 끌어도 된다.
 * see: 지금까지 고른 첫날과 끝날(그만두면 null), done: 손을 뗐을 때, still: 길게 누르기만 하고 끌지 않았을 때
 */
export function pullDays(e: React.PointerEvent, box: HTMLElement, o: { see: (d: [string, string] | null) => void; done: (from: string, to: string) => void; still: (day: string) => void }) {
  const from = dayAt(e.clientX, e.clientY)?.dataset.day;
  if (e.button !== 0 || drag || !from) return;
  const { clientX: x0, clientY: y0, pointerId } = e;
  const mouse = e.pointerType === 'mouse';
  let [x, y, at, on, moved, raf] = [x0, y0, from, false, false, 0];
  const span = (): [string, string] => (at < from ? [at, from] : [from, at]);
  const look = () => {
    const d = dayAt(x, y)?.dataset.day;
    if (!d || d === at) return;
    at = d;
    moved = true;
    o.see(span());
  };
  // 위아래 끝으로 끌면 달력이 넘어가며 이어서 고른다
  const frame = () => {
    const r = box.getBoundingClientRect();
    const by = moved ? (y < r.top + 36 ? -7 : y > r.bottom - 36 ? 7 : 0) : 0;
    if (by) { box.scrollTop += by; look(); }
    raf = requestAnimationFrame(frame);
  };
  const begin = () => {
    on = armed = true;
    clearTimeout(t);
    if (!mouse) buzz('lift');
    // 손을 뗄 때 따라오는 클릭으로 그날이 열리지 않게 한다
    suppressUntil = Infinity;
    o.see(span());
    raf = requestAnimationFrame(frame);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    [x, y] = [ev.clientX, ev.clientY];
    if (!on) {
      if (Math.hypot(x - x0, y - y0) <= 10) return;
      if (!mouse) return end();
      clearTimeout(t);
      const d = dayAt(x, y)?.dataset.day;
      if (!d || d === from) return;
      begin();
    }
    look();
  };
  const end = () => {
    clearTimeout(t);
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('keydown', stop, true);
    for (const k of ['pointerup', 'pointercancel']) window.removeEventListener(k, stop);
    if (!on) return;
    on = armed = false;
    suppressUntil = performance.now() + 400;
    o.see(null);
  };
  const stop = (ev: Event) => {
    if (ev instanceof PointerEvent && ev.pointerId !== pointerId) return;
    if (ev instanceof KeyboardEvent && (ev.key !== 'Escape' || !on)) return;
    if (ev instanceof KeyboardEvent) { ev.preventDefault(); ev.stopPropagation(); }
    const go = on && ev.type === 'pointerup';
    end();
    if (go) { if (moved) o.done(...span()); else o.still(from); }
  };
  const t = setTimeout(begin, 550);
  window.addEventListener('pointermove', move);
  window.addEventListener('keydown', stop, true);
  for (const k of ['pointerup', 'pointercancel']) window.addEventListener(k, stop);
}

/** 옆으로 밀어서 하는 일. 밀리면서 드러나는 자리에 그림과 이름을 보인다. icon은 그림을 이루는 선(24×24) */
export interface Slide { label: string; icon: string[]; run: () => void }
function drawing(paths: string[]) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

/** 손가락으로 메모를 옆으로 민다. 위아래로 움직이면 목록이 굴러가고, 길게 누르면 끌어 옮기기가 된다. */
export function slideStart(e: React.PointerEvent, el: HTMLElement, to: Slide) {
  if (e.pointerType !== 'touch' || !e.isPrimary || drag) return;
  if ((e.target as HTMLElement).closest('button, input, a')) return;
  const { clientX: x0, clientY: y0, pointerId } = e;
  const wide = el.offsetWidth;
  /** 이만큼 밀면 놓았을 때 옮긴다 */
  const enough = Math.min(110, wide * 0.32);
  let under: HTMLElement | null = null;
  let dx = 0;
  let last = { x: x0, t: e.timeStamp };
  let speed = 0;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    dx = ev.clientX - x0;
    const dy = Math.abs(ev.clientY - y0);
    if (!under) {
      if (armed || drag || (dy > 10 && dy > Math.abs(dx))) return end();
      if (Math.abs(dx) < 12 || Math.abs(dx) < dy * 1.5) return;
      under = document.createElement('div');
      under.className = 'slide-under';
      under.append(drawing(to.icon), to.label);
      Object.assign(under.style, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${wide}px`, height: `${el.offsetHeight}px` });
      el.before(under);
      el.classList.add('sliding');
      suppressUntil = Infinity;
    }
    const dt = ev.timeStamp - last.t;
    if (dt > 0) speed = speed * 0.4 + ((ev.clientX - last.x) / dt) * 0.6;
    last = { x: ev.clientX, t: ev.timeStamp };
    under.classList.toggle('left', dx < 0);
    under.classList.toggle('ready', Math.abs(dx) > enough);
    el.style.transform = `translateX(${dx}px)`;
  };
  const end = (go?: Slide) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    if (!under) return;
    suppressUntil = performance.now() + 80;
    const u = under;
    el.style.transition = 'transform 0.16s ease-out';
    el.style.transform = go ? `translateX(${Math.sign(dx) * wide}px)` : '';
    setTimeout(() => {
      go?.run();
      // 옮긴 메모가 목록에서 빠진 다음에 치운다
      setTimeout(() => {
        u.remove();
        el.classList.remove('sliding');
        el.style.transition = el.style.transform = '';
      }, go ? 60 : 0);
    }, 170);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const flick = Math.abs(speed) > 0.6 && Math.abs(dx) > 40 && Math.sign(speed) === Math.sign(dx) && ev.timeStamp - last.t < 60;
    end(under && (Math.abs(dx) > enough || flick) ? to : undefined);
  };
  const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) end(); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

export interface Source {
  kind: Drag['kind'];
  ids: () => string[];
  label: () => string;
  onHold?: () => void;
  onStart?: () => void;
  onMove?: (x: number) => void;
  onDrop: (target: string, ids: string[], at: { x: number; y: number }) => void;
  /** 놓을 수 있는 곳 위에서 잠시 멈추면 부른다 */
  onDwell?: (target: string) => void;
  /** 가리킨 곳을 스스로 정한다. 없으면 data-drop을 본다. 테두리를 그릴 것이 있으면 함께 준다 */
  where?: (x: number, y: number) => string | [string, Element | null] | null;
  accepts: (target: string) => boolean;
}

export function pressStart(e: React.PointerEvent, src: Source) {
  if (e.button !== 0 || drag) return;
  if ((e.target as HTMLElement).closest('button:not([data-drag-ok]), input, a')) return;
  const { clientX: x0, clientY: y0, pointerId } = e;
  const touch = e.pointerType === 'touch';
  let scroll = 0;
  let dwell: ReturnType<typeof setTimeout> | undefined;
  armed = false;
  // 끄는 동안 목록이 다시 그려져 누른 것이 사라져도 화면이 굴러가지 않게, 누른 것에 직접 건다
  const el0 = e.target as HTMLElement;
  const still = (ev: TouchEvent) => { if (armed && ev.cancelable) ev.preventDefault(); };
  if (touch) el0.addEventListener('touchmove', still, { passive: false });

  // 마우스와 펜은 누르자마자 끌 수 있으므로, 가만히 누르고 있을 때만 고르기가 된다
  const hold = touch || src.onHold
    ? setTimeout(() => {
        armed = true;
        if (e.pointerType !== 'mouse') buzz('lift');
        src.onHold?.();
      }, touch ? HOLD_MS : 550)
    : undefined;

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const far = Math.hypot(ev.clientX - x0, ev.clientY - y0) > (touch ? 10 : 6);
    if (!drag) {
      if (!far) return;
      if (touch && !armed) return end();
      clearTimeout(hold);
      emit({ kind: src.kind, ids: src.ids(), label: src.label(), x: ev.clientX, y: ev.clientY, over: null });
      document.body.classList.add('dragging');
      if (e.pointerType === 'pen') buzz('lift');
      src.onStart?.();
      scroll = requestAnimationFrame(autoScroll);
    }
    if (!drag) return;
    let el = src.where ? null : under(ev.clientX, ev.clientY);
    // 달력에서 일정 위에 놓을 수 없는 것은 그 일정이 있는 날에 놓는다
    if (el?.dataset.drop!.startsWith('event:') && !src.accepts(el.dataset.drop!)) el = el.parentElement!.closest<HTMLElement>('[data-drop]') ?? dayAt(ev.clientX, ev.clientY);
    const own = src.where?.(ev.clientX, ev.clientY);
    const [spot, aim] = Array.isArray(own) ? own : [own ?? null, null];
    let t = src.where ? spot : (el?.dataset.drop ?? null);
    // 순서를 바꿀 때는 가리킨 메모의 위쪽 절반인지 아래쪽 절반인지도 알려 준다
    if (el && t?.startsWith('place:')) {
      const b = el.getBoundingClientRect();
      t += ev.clientY < b.top + b.height / 2 ? ':up' : ':down';
    }
    // 폴더를 끌 때 다른 폴더의 위아래 끝을 가리키면 그 사이에, 가운데를 가리키면 그 안에 넣는다
    if (el && drag.kind === 'folder' && el.dataset.order) {
      const b = el.getBoundingClientRect();
      const y = (ev.clientY - b.top) / b.height;
      const half = y < 0.3 ? 'up' : y > 0.7 && el.dataset.order === 'both' ? 'down' : null;
      const side = half && `order:${el.dataset.drop!.slice(7)}:${half}`;
      if (side && src.accepts(side)) t = side;
    }
    const over = t && src.accepts(t) ? t : null;
    if (over !== drag.over) {
      clearTimeout(dwell);
      if (over && src.onDwell) dwell = setTimeout(() => src.onDwell!(over), DWELL_MS);
    }
    emit({ ...drag, x: ev.clientX, y: ev.clientY, over, box: over && (aim ?? (over.startsWith('event:') ? el : null)) ? frameOf((aim ?? el)!) : undefined });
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
    clearTimeout(dwell);
    el0.removeEventListener('touchmove', still);
    cancelAnimationFrame(scroll);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', esc);
    document.body.classList.remove('dragging');
    if (drag || armed) suppressUntil = performance.now() + 80;
    armed = false;
    emit(null);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const d = drag;
    end();
    if (d && e.pointerType !== 'mouse') buzz(d.over ? 'drop' : 'back');
    if (d?.over) src.onDrop(d.over, d.ids, { x: d.x, y: d.y });
  };
  const cancel = (ev: PointerEvent) => ev.pointerId === pointerId && end();
  const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && drag && end();

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', esc);
}
