/* 브라우저의 뒤로 가기(주소창 옆 단추, Alt+←, 마우스의 뒤로 단추)로 화면을 한 단계씩 되돌린다 */
import { useEffect, useRef } from 'react';
import { isNative } from '../../core/native';

/** 주소가 있는 화면. 뒤로 가기 글쇠(Alt+←)도 여기서 받는다 */
export const web = !isNative && typeof location !== 'undefined' && location.protocol.startsWith('http');
/** 방문 기록의 자리마다 적어 두는 차례. 처음 연 자리가 0이다 */
const at = () => (history.state as { step?: number } | null)?.step;
const label = (step: number) => ({ ...(history.state as object | null), step });

/**
 * 사람이 화면을 만지면 방문 기록에 같은 주소를 하나 더 쌓아 두고, 뒤로 가기로 그것이 빠지면 화면을 한 단계 되돌린다.
 * 더 되돌릴 것이 없으면 앞서 보던 사이트로 간다.
 * @param back 한 단계 되돌린다. 되돌릴 것이 없으면 false
 * @param need 지금 되돌릴 수 있는 단계의 수
 */
export function useSteps(back: { current: (esc: boolean) => boolean }, need: number) {
  const want = useRef(need);
  const top = useRef<() => void>(() => {});
  useEffect(() => { want.current = need; top.current(); }, [need]);
  useEffect(() => {
    if (!web) return;
    let was = at() ?? 0;
    let [touched, done] = [false, -1e9];
    history.replaceState(label(was), '');
    const leave = () => history.go(-(was + 1));
    const arm = () => { while (touched && was < want.current) history.pushState(label(++was), ''); };
    top.current = arm;
    const touch = () => { touched = true; arm(); };
    const pop = () => {
      const now = at();
      // 주소창에서 메모의 주소를 고쳐 적었다
      if (now === undefined) return void history.replaceState(label(++was), '');
      const went = was - now;
      was = now;
      if (went <= 0) return;
      // 마우스 단추나 글쇠로 이미 되돌렸다
      if (performance.now() - done < 100 || back.current(false)) return arm();
      leave();
    };
    const step = (e: Event) => {
      e.preventDefault();
      touched = true;
      done = performance.now();
      if (!back.current(false)) { done = -1e9; leave(); }
    };
    const mouse = (e: MouseEvent) => e.button === 3 && step(e);
    const key = (e: KeyboardEvent) => { if (e.altKey && e.key === 'ArrowLeft' && !e.ctrlKey && !e.shiftKey && !e.metaKey) step(e); };
    window.addEventListener('popstate', pop);
    window.addEventListener('pointerup', touch, true);
    window.addEventListener('keyup', touch, true);
    window.addEventListener('mouseup', mouse, true);
    window.addEventListener('keydown', key, true);
    return () => {
      top.current = () => {};
      window.removeEventListener('popstate', pop);
      window.removeEventListener('pointerup', touch, true);
      window.removeEventListener('keyup', touch, true);
      window.removeEventListener('mouseup', mouse, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [back]);
}
