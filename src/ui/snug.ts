import { useLayoutEffect, type RefObject } from 'react';

/** 글자가 칸에 다 들어가는지. 화면 배율에 따라 소수점이 생기므로 반 픽셀은 봐준다. */
function whole(el: HTMLElement) {
  if (!el.offsetParent) return true;
  const r = document.createRange();
  r.selectNodeContents(el);
  return r.getBoundingClientRect().width <= el.getBoundingClientRect().width + 0.5;
}

/**
 * 이름을 '…'로 줄이는 대신 덜 중요한 것부터 뺀다. data-snug에 뺀 단계를 적고, 무엇을 뺄지는 스타일이 정한다.
 * 칸 안의 span 가운데 보이는 것이 모두 잘리지 않는 첫 단계에서 멈춘다.
 */
export function useSnug(ref: RefObject<HTMLElement | null>, steps: number, what: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      for (let i = 0; i <= steps; i++) {
        el.dataset.snug = String(i);
        if ([...el.querySelectorAll('span')].every(whole)) return;
      }
    };
    fit();
    // 칸의 너비는 글에 따라 달라지기도 하므로 칸이 아니라 줄의 너비를 지켜본다
    const row = el.parentElement!;
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    if (row.parentElement) ro.observe(row.parentElement);
    let on = true;
    void document.fonts?.ready.then(() => { if (on) fit(); });
    return () => { on = false; ro.disconnect(); };
  }, [ref, steps, what]);
}
