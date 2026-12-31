/* 목록과 메모의 오른쪽에 뜨는 굴림 막대. 넘기는 동안 나타났다가 멈추면 사라지고, 잡아 끌면 그 자리로 간다 */
import { useEffect, useRef, type RefObject } from 'react';

/** 넘기기를 멈추고 이만큼 지나면 사라진다 */
const LINGER = 1500;
/** 막대를 손가락으로 잡을 수 있는 가장 짧은 길이 */
const SHORTEST = 48;
/** 마우스가 오른쪽 끝에서 이만큼 안에 오면 넘기지 않아도 나타난다 */
const NEAR = 22;

/** 막대의 길이와 자리. @param all 아직 그리지 않은 것까지 셈한 전체 높이 */
export function thumbAt(top: number, view: number, all: number): { size: number; at: number } | null {
  if (view <= 0 || all <= view + 4) return null;
  const size = Math.min(view - 8, Math.max(SHORTEST, (view * view) / all));
  return { size, at: Math.min(1, Math.max(0, top / (all - view))) * (view - size) };
}
/** 막대를 끌어 놓은 자리가 전체의 어디쯤인지(0~1) */
export const partAt = (at: number, size: number, view: number) => (view <= size ? 0 : Math.min(1, Math.max(0, at / (view - size))));

/**
 * @param of 굴러가는 칸. 막대는 그 칸을 담은(position이 있는) 곳에 놓인다
 * @param part 지금까지 그린 몫(0~1). 목록은 넘기는 만큼만 그리므로 막대는 전체를 기준으로 셈한다
 * @param need 이 몫까지 그려야 한다고 알린다
 * @param say 잡고 있는 동안 옆에 보여 줄 말
 */
export function ScrollThumb({ of, part, need, say }: { of: RefObject<HTMLElement | null>; part?: () => number; need?: (f: number) => void; say?: () => string }) {
  const bar = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const now = useRef({ part, need, say });
  now.current = { part, need, say };
  useEffect(() => {
    const el = of.current;
    const b = bar.current!;
    if (!el) return;
    let timer = 0;
    let grab: { id: number; dy: number } | null = null;
    let frame = 0;
    /** 끄는 동안 바라는 자리(0~1) */
    let want = -1;
    const all = () => el.scrollHeight / Math.min(1, Math.max(0.001, now.current.part?.() ?? 1));
    const put = () => {
      const t = thumbAt(el.scrollTop, el.clientHeight, all());
      b.hidden = !t;
      if (!t) return;
      b.style.height = `${t.size}px`;
      b.style.top = `${el.offsetTop + t.at}px`;
      const text = grab ? (now.current.say?.() ?? '') : '';
      if (tip.current!.textContent !== text) tip.current!.textContent = text;
    };
    const show = () => {
      put();
      b.classList.add('on');
      clearTimeout(timer);
      if (!grab) timer = window.setTimeout(() => b.classList.remove('on'), LINGER);
    };
    /** 메모가 늘어 그려지는 데 한 박자 걸리므로, 바라는 자리에 닿을 때까지 이어서 맞춘다 */
    const chase = () => {
      frame = 0;
      if (want < 0) return;
      const have = now.current.part?.() ?? 1;
      const goal = want * (all() - el.clientHeight);
      const lack = have < 1 && goal + el.clientHeight > el.scrollHeight - 200;
      if (lack) now.current.need?.(Math.min(1, (goal + el.clientHeight * 2) / all()));
      el.scrollTop = goal;
      show();
      if (lack) frame = requestAnimationFrame(chase);
    };
    const down = (e: PointerEvent) => {
      if (e.button) return;
      e.preventDefault();
      e.stopPropagation();
      grab = { id: e.pointerId, dy: e.clientY - b.getBoundingClientRect().top };
      b.setPointerCapture(e.pointerId);
      b.classList.add('grabbed');
      show();
    };
    const move = (e: PointerEvent) => {
      if (!grab || e.pointerId !== grab.id) return;
      want = partAt(e.clientY - grab.dy - el.getBoundingClientRect().top, b.offsetHeight, el.clientHeight);
      if (!frame) frame = requestAnimationFrame(chase);
    };
    const up = (e: PointerEvent) => {
      if (!grab || e.pointerId !== grab.id) return;
      grab = null;
      want = -1;
      b.classList.remove('grabbed');
      show();
    };
    const near = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons && el.getBoundingClientRect().right - e.clientX < NEAR) show(); };
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener('scroll', show, { passive: true });
    el.addEventListener('pointermove', near, { passive: true });
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointermove', move);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerenter', show);
    // 당겨서 동기화하기나 여러 개 고르기로 넘어가지 않게 한다
    b.addEventListener('touchstart', stop, { passive: true });
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', show);
      el.removeEventListener('pointermove', near);
    };
  }, [of]);
  return <div className="thumb-bar" ref={bar} hidden aria-hidden onClick={(e) => e.stopPropagation()}><span ref={tip} /></div>;
}
