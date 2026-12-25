import { useSyncExternalStore } from 'react';
import { isNative } from '../core/native';

/*
 * 기기의 모양. 휴대폰과 태블릿을 눕히면 화면이 좁아도 폴더, 목록, 본문을 나란히 보여 준다.
 * 방향은 창의 가로세로 비율로 가리지 않는다. 세워 둔 채 자판이 올라오면 창이 납작해져 눕힌 것처럼 보이기 때문이다.
 */
const narrow = matchMedia('(max-width: 760px)');
/** 화면을 둘로 나눠 쓰는 중이면 눕혀도 세 칸을 놓을 자리가 없다 */
const tiny = matchMedia('(max-width: 579px)');
const touch = matchMedia('(pointer: coarse)');

const way = () => screen.orientation?.type ?? (screen.width > screen.height ? 'landscape' : 'portrait');
/** 짧은 변이 이보다 좁으면 휴대폰이다. 태블릿은 짧은 변이 600 남짓부터다. */
const SLIM = 540;
const read = () => {
  // 화면을 반으로 나눠 쓰는 창은 눕힌 화면이 아니다. 너비는 자판이 올라와도 바뀌지 않는다.
  const lying = (isNative || touch.matches) && way().startsWith('landscape') && innerWidth > screen.width * 0.6;
  const phone = narrow.matches && (tiny.matches || !lying);
  const slim = Math.min(screen.width, screen.height) < SLIM;
  return { lying, phone, rail: lying && !phone && slim, tablet: isNative && !slim };
};
let now = read();
const mark = () => {
  const root = document.documentElement;
  root.toggleAttribute('data-phone', now.phone);
  root.toggleAttribute('data-rail', now.rail);
  // 카메라 구멍이 왼쪽에 오게 눕혔으면 단추 줄을 화면 끝까지 붙인다. 반대로 눕히면 왼쪽에 시스템 단추가 있을 수 있다.
  root.toggleAttribute('data-hole-left', way() === 'landscape-primary');
};
mark();

const subs = new Set<() => void>();
const first = new Set<() => void>();
/** 기기를 돌려 화면을 다시 그리기 바로 전에 부른다 */
export const beforeTurn = (f: () => void) => void first.add(f);
const check = () => {
  const next = read();
  if (next.lying === now.lying && next.phone === now.phone && next.rail === now.rail && next.tablet === now.tablet) return mark();
  first.forEach((f) => f());
  now = next;
  mark();
  subs.forEach((f) => f());
};
for (const m of [narrow, tiny, touch]) m.addEventListener('change', check);
screen.orientation?.addEventListener('change', check);
addEventListener('resize', check);

export const isPhone = () => now.phone;
/** phone: 한 칸짜리 화면, lying: 손에 들고 쓰는 기기를 눕혔는지, rail: 눕힌 휴대폰이라 위쪽 단추를 왼쪽 끝에 세로로 놓는지, tablet: 태블릿에 설치한 앱인지 */
export const useDevice = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => now);
