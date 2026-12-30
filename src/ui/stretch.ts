import { isNative } from '../core/native';

/** 고르던 끝이 이 안쪽까지 오면 화면을 넘긴다(px) */
const ZONE = 56;
/** 1초에 넘기는 줄 수. 끝에 막 닿았을 때와 맨 끝까지 끌었을 때. 휴대폰에서 읽으며 따라갈 수 있는 빠르기다 */
const LINES = [1.5, 6] as const;
/**
 * 손가락이 멈춘 뒤에도 이만큼은 더 넘긴다(ms). 손을 떼는 것은 알 수 없다.
 * 넘기면 고른 끝도 안쪽 자리를 벗어나 저절로 멈추므로 넉넉히 둔다. 짧으면 줄 가운데에서 멈춰 손가락이 떨려도 이어지지 않는다.
 */
const HOLD = 1500;

/**
 * 손가락으로 고른 범위의 손잡이를 위아래 끝으로 끌면 본문을 넘겨, 긴 글도 이어서 고르게 한다.
 * 손잡이는 안드로이드가 그리므로 손가락의 자리는 알 수 없다. 범위의 두 끝 가운데 움직인 쪽을 손가락으로 본다.
 * 범위는 고치지 않는다. 본문만 넘기면 손가락 밑에 새로 온 글까지 안드로이드가 넓힌다.
 */
export function stretchSelection() {
  // 손가락으로 쓰는데도 아니라고 하는 기기가 있어 앱에서는 묻지 않는다
  if (!isNative && !navigator.maxTouchPoints && !matchMedia('(any-pointer: coarse)').matches) return;
  let was: Range | null = null;
  /** 움직인 쪽이 앞인지 */
  let front = false;
  let last = 0;
  let typed = 0;
  let frame = 0;
  /** 앞서 그린 때. 화면을 초에 몇 번 그리든 같은 빠르기로 넘긴다. */
  let drawn = 0;
  /** 아직 넘기지 않은 1px보다 작은 몫 */
  let part = 0;
  let box: HTMLElement | null = null;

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
    const at = box?.isConnected ? edge() : null;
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
    const speed = performance.now() - last < HOLD ? pace() : 0;
    if (!speed) return void (drawn = part = 0);
    // 화면은 정수로만 넘어가는 기기가 있다. 느리게 넘길 때 남은 소수점을 버리면 아예 멈추므로 모아 둔다
    part += (speed * took) / 1000;
    const by = Math.trunc(part);
    part -= by;
    const from = box!.scrollTop;
    if (by) box!.scrollTop = from + by;
    // 맨 끝이면 더 넘어가지 않는다
    if (by && box!.scrollTop === from) return void (drawn = part = 0);
    frame = requestAnimationFrame(roll);
  };

  document.addEventListener('keydown', () => { typed = performance.now(); }, true);
  document.addEventListener('selectionchange', () => {
    const s = getSelection();
    const now = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0).cloneRange() : null;
    const old = was;
    was = now;
    if (!now || !old || performance.now() - typed < 400) return;
    const same = (start: boolean) => (start
      ? now.startContainer === old.startContainer && now.startOffset === old.startOffset
      : now.endContainer === old.endContainer && now.endOffset === old.endOffset);
    // 한쪽 끝만 움직였을 때가 손잡이를 끄는 때다
    if (same(true) === same(false)) return;
    front = same(false);
    const el = now.commonAncestorContainer instanceof Element ? now.commonAncestorContainer : now.commonAncestorContainer.parentElement;
    box = el?.closest<HTMLElement>('.editor-scroll') ?? null;
    if (!box) return;
    last = performance.now();
    frame ||= requestAnimationFrame(roll);
  });
}
