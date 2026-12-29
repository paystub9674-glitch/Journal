/*
 * 그림 단추를 길게 누르면 이름을 보여 준다. 마우스는 올려놓기만 해도 이름이 나오므로 손가락과 펜에서만 한다.
 * 단추마다 따로 달지 않고 창 전체에서 듣는다.
 */
import { safeArea } from './Popover';

const HOLD_MS = 450;
/** 손을 뗀 뒤에도 읽을 수 있게 남겨 두는 시간 */
const STAY_MS = 1100;

/** 글자가 이미 보이는 단추는 이름을 따로 알리지 않는다 */
export function nameOfButton(b: HTMLElement): string {
  const name = (b.getAttribute('aria-label') ?? b.title ?? '').trim();
  const seen = (b.innerText ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
  return name && !(seen && (seen.includes(name) || name.includes(seen) && seen.length > 1)) ? name : '';
}

let tip: HTMLElement | null = null;
let gone: ReturnType<typeof setTimeout> | undefined;
const hide = () => {
  clearTimeout(gone);
  tip?.remove();
  tip = null;
};

function show(b: HTMLElement, name: string) {
  hide();
  tip = document.createElement('div');
  tip.className = 'name-tip';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = name;
  document.body.append(tip);
  const r = b.getBoundingClientRect();
  const { width: w, height: h } = tip.getBoundingClientRect();
  // 손가락에 가리지 않게 위에 띄우고, 위가 좁으면 아래에 띄운다
  const top = r.top - h - 12;
  tip.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  tip.style.top = `${top > safeArea().top + 4 ? top : r.bottom + 12}px`;
}

export function installNames() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let from: { x: number; y: number; id: number } | null = null;
  /** 이름을 보여 준 누르기. 손을 뗄 때 단추가 눌리지 않게 한다. */
  let told = false;
  const stop = () => {
    clearTimeout(timer);
    from = null;
  };
  addEventListener('pointerdown', (e) => {
    stop();
    hide();
    told = false;
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    // 길게 눌러 끌어 옮기거나 다른 일을 하는 것은 그 일을 그대로 한다
    const b = (e.target as Element).closest?.<HTMLElement>('button:not([data-drag-ok], [data-hold])');
    const name = b && nameOfButton(b);
    if (!b || !name) return;
    from = { x: e.clientX, y: e.clientY, id: e.pointerId };
    timer = setTimeout(() => {
      if (!b.isConnected) return;
      told = true;
      navigator.vibrate?.(12);
      show(b, name);
    }, HOLD_MS);
  }, true);
  addEventListener('pointermove', (e) => {
    if (from && e.pointerId === from.id && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 10) stop();
  }, true);
  for (const k of ['pointerup', 'pointercancel'] as const)
    addEventListener(k, () => {
      stop();
      if (!told) return;
      clearTimeout(gone);
      gone = setTimeout(hide, STAY_MS);
      setTimeout(() => (told = false), 350);
    }, true);
  addEventListener('click', (e) => {
    if (!told || !e.isTrusted) return;
    told = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  addEventListener('contextmenu', (e) => { if (told || from) e.preventDefault(); }, true);
}
