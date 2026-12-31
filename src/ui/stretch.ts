import { isNative } from '../core/native';

/** 고르던 끝이 이 안쪽까지 오면 화면을 넘긴다(px) */
const ZONE = 56;
/** 1초에 넘기는 줄 수. 끝에 막 닿았을 때와 맨 끝까지 끌었을 때. 휴대폰에서 읽으며 따라갈 수 있는 빠르기다 */
const LINES = [2.5, 10] as const;
/**
 * 손가락이 멈춘 뒤에도 이만큼은 같은 빠르기로 넘긴다(ms). 본문이 넘어가면 고른 끝도 함께 올라가 끝에서 멀어진 것처럼 보이므로,
 * 끝의 지금 자리만 보면 손가락이 가만히 있을 때마다 느려지다가 멈춘다. 떨림이 한 번만 와도 이어진다.
 */
const STILL = 450;
/**
 * 손가락이 멈춘 뒤에도 이만큼은 더 넘긴다(ms). 손을 떼는 것은 알 수 없다.
 * 넘기면 고른 끝도 안쪽 자리를 벗어나 저절로 멈추므로 넉넉히 둔다. 짧으면 줄 가운데에서 멈춰 손가락이 떨려도 이어지지 않는다.
 */
const HOLD = 1500;

/**
 * 손가락으로 고른 범위의 손잡이를 위아래 끝으로 끌면 본문을 넘겨, 긴 글도 이어서 고르게 한다.
 * 손잡이는 안드로이드가 그리므로 손가락의 자리는 알 수 없다. 범위의 두 끝 가운데 움직인 쪽을 손가락으로 본다.
 * 범위는 고치지 않는다. 본문만 넘기면 손가락 밑에 새로 온 글까지 안드로이드가 넓힌다.
 * 손가락이 본문 밖(도구 줄, 자판)까지 내려가면 웹 엔진도 손가락이 움직일 때마다 고른 끝이 보이게 세 줄씩 건너뛴다(1초에 100줄 안팎).
 * 끄는 동안 우리가 넘기지 않은 것은 그리기 전에 되돌려, 빠르기를 LINES 한곳에서만 정한다.
 */
export function stretchSelection() {
  // 손가락으로 쓰는데도 아니라고 하는 기기가 있어 앱에서는 묻지 않는다
  if (!isNative && !navigator.maxTouchPoints && !matchMedia('(any-pointer: coarse)').matches) return;
  let was: Range | null = null;
  /** 움직인 쪽이 앞인지 */
  let front = false;
  let last = -HOLD;
  /** 끝이 마지막으로 움직인 때의 자리. 손가락이 거기에 있다고 본다. */
  let spot: DOMRect | null = null;
  let typed = 0;
  let frame = 0;
  /** 앞서 그린 때. 화면을 초에 몇 번 그리든 같은 빠르기로 넘긴다. */
  let drawn = 0;
  /** 아직 넘기지 않은 1px보다 작은 몫 */
  let part = 0;
  let box: HTMLElement | null = null;
  /** 본문이 있어야 할 자리(scrollTop). 끄는 동안에는 우리만 바꾼다. */
  let seat = 0;
  let mouse = false;

  const dragging = () => performance.now() - last < HOLD;
  /** 웹 엔진이 건너뛴 것을 되돌린다 */
  const settle = () => { if (box && Math.abs(box.scrollTop - seat) >= 1) box.scrollTop = seat; };
  /** 굴러가는 것. 낮은 화면에서는 메모가 통째로 굴러간다(styles.css). */
  const scroller = (n: Node) => {
    const el = (n instanceof Element ? n : n.parentElement)?.closest<HTMLElement>('.editor-scroll') ?? null;
    return el && getComputedStyle(el).overflowY === 'visible' ? el.closest<HTMLElement>('.editor') : el;
  };

  const edge = () => {
    const s = getSelection();
    if (!s?.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    const at = document.createRange();
    at.setStart(front ? r.startContainer : r.endContainer, front ? r.startOffset : r.endOffset);
    at.collapse(true);
    const rect = at.getClientRects()[0];
    if (rect) return rect;
    // 빈 줄에서는 글자의 자리를 주지 않는다
    const all = r.getClientRects();
    return all[front ? 0 : all.length - 1] ?? null;
  };
  /** 끝에 다가간 만큼 빨리 넘긴다(1초에 넘길 px). 위로 넘길 때는 음수다. */
  const pace = () => {
    const at = !box?.isConnected ? null : spot && performance.now() - last < STILL ? spot : edge();
    if (!at || !box) return 0;
    const b = box.getBoundingClientRect();
    const foot = Math.min(b.bottom, window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : b.bottom);
    const [up, down] = [b.top + ZONE - at.top, at.bottom - (foot - ZONE)];
    const k = Math.min(1, Math.max(up, down) / ZONE);
    const line = parseFloat(getComputedStyle(box.querySelector('.ProseMirror') ?? box).lineHeight) || 27;
    return k <= 0 ? 0 : (up > down ? -1 : 1) * line * (LINES[0] + (LINES[1] - LINES[0]) * k * k);
  };
  const roll = (now: number) => {
    frame = 0;
    const took = drawn ? Math.min(100, Math.max(4, now - drawn)) : 16;
    drawn = now;
    if (dragging()) settle();
    const speed = dragging() ? pace() : 0;
    if (!speed) return void (drawn = part = 0);
    // 화면은 정수로만 넘어가는 기기가 있다. 느리게 넘길 때 남은 소수점을 버리면 아예 멈추므로 모아 둔다
    part += (speed * took) / 1000;
    const by = Math.trunc(part);
    part -= by;
    const from = box!.scrollTop;
    if (by) seat = (box!.scrollTop = from + by, box!.scrollTop);
    // 맨 끝이면 더 넘어가지 않는다
    if (by && box!.scrollTop === from) return void (drawn = part = 0);
    frame = requestAnimationFrame(roll);
  };

  // 손잡이를 끄는 동안에는 화면에 손가락이 닿았다고 알려 오지 않는다. 닿았다면 손을 떼고 직접 넘기려는 것이다
  const free = () => { last = -HOLD; };
  document.addEventListener('keydown', () => { typed = performance.now(); free(); }, true);
  document.addEventListener('touchstart', free, { capture: true, passive: true });
  document.addEventListener('wheel', free, { capture: true, passive: true });
  // 마우스로 끌어 고를 때는 브라우저가 넘기는 대로 둔다
  document.addEventListener('pointerdown', (e) => { mouse = e.pointerType === 'mouse'; free(); }, true);
  for (const k of ['pointerup', 'pointercancel']) document.addEventListener(k, () => { mouse = false; }, true);
  document.addEventListener('scroll', (e) => {
    if (e.target !== box || !box) return;
    if (dragging()) settle();
    else seat = box.scrollTop;
  }, true);
  document.addEventListener('selectionchange', () => {
    const s = getSelection();
    const now = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0).cloneRange() : null;
    const old = was;
    was = now;
    const on = now && scroller(now.commonAncestorContainer);
    // 새로 고르기 시작할 때마다 지금 자리에서 다시 센다
    if (on && (on !== box || !old)) {
      box = on;
      seat = on.scrollTop;
    }
    if (!now || !old || mouse || performance.now() - typed < 400) return;
    const same = (start: boolean) => (start
      ? now.startContainer === old.startContainer && now.startOffset === old.startOffset
      : now.endContainer === old.endContainer && now.endOffset === old.endOffset);
    // 끌다가 처음 고른 자리를 지나치면 앞뒤가 뒤집힌다
    const past = dragging() && (now.startContainer === old.endContainer && now.startOffset === old.endOffset ? 'end'
      : now.endContainer === old.startContainer && now.endOffset === old.startOffset ? 'start' : '');
    // 한쪽 끝만 움직였을 때가 손잡이를 끄는 때다
    if (!past && same(true) === same(false)) return;
    front = past ? past === 'start' : same(false);
    if (!on) return;
    // 웹 엔진이 건너뛴 채로 재면 끝이 엉뚱한 곳에 있는 것으로 보인다
    if (dragging()) settle();
    last = performance.now();
    spot = edge();
    frame ||= requestAnimationFrame(roll);
  });
}
