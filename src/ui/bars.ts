import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { isNative } from '../core/native';

/*
 * 시계와 전지 표시가 있는 줄의 색. 화면 모양을 따르되, 제도처럼 스스로 어두운 화면이 떠 있는 동안에는 어둡게 한다.
 */
const BARS: Record<string, string> = { light: '#f4f4f4', dark: '#181818' };
const DUSK = '#14191f';
let look = 'light';
let dusk = 0;

const paint = () => {
  const dark = dusk > 0;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? DUSK : BARS[look]);
  if (isNative) void SystemBars.setStyle({ style: look === 'light' && !dark ? SystemBarsStyle.Light : SystemBarsStyle.Dark });
};
export const setBars = (to: string) => { look = to; paint(); };
/** 어두운 화면이 떠 있는 동안 */
export function useDusk(on: boolean) {
  useEffect(() => {
    if (!on) return;
    dusk++;
    paint();
    return () => { dusk--; paint(); };
  }, [on]);
}

let hidden = false;
/** 시계와 전지 표시, 아래쪽 이동 막대를 감추거나 다시 보인다. 앱에서만 쓴다. 브라우저는 F11을 스스로 맡는다. */
export function fullScreen() {
  hidden = !hidden;
  void (hidden ? SystemBars.hide() : SystemBars.show());
}

/** 화면의 크기나 방향이 그 조건에 맞는지 */
export const useMedia = (q: string) => {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const l = matchMedia(q);
    const f = () => setM(l.matches);
    f();
    l.addEventListener('change', f);
    return () => l.removeEventListener('change', f);
  }, [q]);
  return m;
};
