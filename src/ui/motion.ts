import { flushSync } from 'react-dom';

/*
 * 화면이 바뀔 때의 움직임. 브라우저가 바뀌기 앞뒤의 모습을 찍어 이어 주므로(View Transitions), 내용은 바로 바뀌고 보이는 것만 부드럽게 따라간다.
 * 움직이는 동안 누르면 움직임을 끊고 누른 것을 바로 듣는다. 이 기능이 없는 브라우저, 움직임을 줄인 기기, 터미널 화면에서는 바로 바뀐다. 모양은 styles.css에 있다.
 */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => calm.matches || document.hidden || document.documentElement.dataset.theme === 'terminal';
/** 빠르게 출발해 천천히 멈춘다 */
export const EASE = 'cubic-bezier(0.2, 0, 0, 1)';

type Box = HTMLElement | null | undefined;
/** 앞뒤를 잇는 이름을 붙여 둔 것 */
const named = new Set<HTMLElement>();
const call = (el: Box, name: string) => {
  if (!el) return;
  el.style.viewTransitionName = name;
  if (name) named.add(el);
  else named.delete(el);
};
let live: ViewTransition | null = null;

/*
 * 움직이는 동안 브라우저는 누른 것을 모두 맨 바깥(html)에 준다. 닫자마자 목록을 넘기거나 다음 노트를 누른 것이 사라지지 않게,
 * 움직임을 끝내고 손끝에 있는 것에 다시 전한다.
 */
let lost: Element | null = null;
window.addEventListener('pointerdown', (e) => {
  if (!e.isTrusted) return;
  lost = null;
  if (!live || e.target !== document.documentElement) return;
  live.skipTransition();
  lost = document.elementFromPoint(e.clientX, e.clientY);
  if (lost === document.documentElement) lost = null;
  lost?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, button: e.button, buttons: e.buttons, pressure: e.pressure }));
}, true);
window.addEventListener('click', (e) => {
  const el = lost;
  lost = null;
  if (el?.isConnected && e.isTrusted && e.target === document.documentElement && el === document.elementFromPoint(e.clientX, e.clientY))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY, detail: 1, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }));
}, true);

/**
 * update로 화면을 바꾼다. from과 to가 있으면 from이 있던 자리에서 to의 자리로 커지거나 줄어든다.
 * @param kind open: 노트가 펼쳐진다, close: 접힌다, fade: 창이 스르르 사라진다
 */
export function smooth(kind: 'open' | 'close' | 'fade', update: () => void, from?: Box, to?: () => Box) {
  if (!document.startViewTransition || still()) return update();
  const root = document.documentElement;
  for (const el of [...named]) call(el, '');
  root.dataset.move = kind;
  call(from, 'note');
  const t = document.startViewTransition(() => {
    flushSync(update);
    call(from, '');
    call(to?.(), 'note');
  });
  live = t;
  // 이어서 다른 화면으로 넘어가면 앞의 움직임은 그만둔다. 잘못된 것이 아니다.
  t.ready.catch(() => {});
  void t.finished.catch(() => {}).then(() => {
    if (live !== t) return;
    live = null;
    delete root.dataset.move;
    for (const el of [...named]) call(el, '');
  });
}

/** 보고 있는 목록에 이 노트가 있으면 그 자리 */
export function rowOf(id: string): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(`.notes article[data-id="${CSS.escape(id)}"]`);
  const box = el?.closest('.notes')?.getBoundingClientRect();
  const r = el?.getBoundingClientRect();
  return r && box && r.bottom > box.top + 8 && r.top < box.bottom - 8 ? el! : null;
}

/** 목록이 통째로 바뀌면 살짝 올라오며 나타난다 */
export function rise(el: HTMLElement) {
  if (!still()) el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: EASE });
}

export type Spots = Map<string, { x: number; y: number }>;
/** 화면에 보이는 노트의 자리 */
export function spots(box: HTMLElement): Spots {
  const b = box.getBoundingClientRect();
  const out: Spots = new Map();
  for (const el of box.querySelectorAll<HTMLElement>('article[data-id]')) {
    const r = el.getBoundingClientRect();
    // 아래에서 올라올 것까지 넉넉히 본다
    if (r.bottom > b.top - b.height / 2 && r.top < b.bottom + b.height / 2) out.set(el.dataset.id!, { x: r.x, y: r.y });
  }
  return out;
}
/** 노트가 빠지거나 차례가 바뀌면 남은 노트가 새 자리로 미끄러져 간다 */
export function glide(box: HTMLElement, before: Spots) {
  const now = spots(box);
  for (const [id, r] of now) {
    const was = before.get(id);
    const el = box.querySelector<HTMLElement>(`article[data-id="${CSS.escape(id)}"]`)!;
    if (!was) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    else if (Math.abs(was.x - r.x) + Math.abs(was.y - r.y) > 1) el.animate([{ transform: `translate(${was.x - r.x}px, ${was.y - r.y}px)` }, { transform: 'none' }], { duration: 220, easing: EASE });
  }
}
