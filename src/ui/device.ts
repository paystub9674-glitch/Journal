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

/*
 * 시스템 설정의 글자 크기. 안드로이드의 웹 화면은 글자만 키우고 칸은 그대로 두므로, 글자를 담는 칸을 셈하는 곳에서 zoom을 곱한다.
 * 스타일에서는 var(--tz)로 쓴다. 배율을 알려 주는 것이 없어 100px 글자의 실제 높이와 너비를 잰다.
 */
let zoom = 1;
/** 캔버스로 잰 글자의 너비에 곱하면 화면에 그려지는 너비가 된다 */
let wide = 1;
const gauge = () => {
  const el = document.createElement('span');
  el.className = 'zoom-probe';
  el.textContent = '0123456789';
  document.documentElement.append(el);
  const [h, w] = [el.offsetHeight / 100, el.getBoundingClientRect().width];
  el.remove();
  const g = document.createElement('canvas').getContext('2d');
  if (g) g.font = '100px sans-serif';
  const c = g?.measureText('0123456789').width ?? 0;
  // 스타일을 아직 받지 못했으면 재지 못한 것으로 본다
  if (h < 0.7 || h > 4) return false;
  const next = Math.abs(h - 1) < 0.02 ? 1 : h;
  const over = !c ? next : Math.abs(w / c - 1) < 0.02 ? 1 : w / c;
  const same = next === zoom && over === wide;
  [zoom, wide] = [next, over];
  document.documentElement.style.setProperty('--tz', String(next));
  return !same;
};
gauge();
export const canvasScale = () => wide;

const read = () => {
  // 화면을 반으로 나눠 쓰는 창은 눕힌 화면이 아니다. 너비는 자판이 올라와도 바뀌지 않는다.
  const lying = (isNative || touch.matches) && way().startsWith('landscape') && innerWidth > screen.width * 0.6;
  const phone = narrow.matches && (tiny.matches || !lying);
  const slim = Math.min(screen.width, screen.height) < SLIM;
  return { lying, phone, rail: lying && !phone && slim, tablet: isNative && !slim, zoom };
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
  gauge();
  const next = read();
  const turned = next.lying !== now.lying || next.phone !== now.phone || next.rail !== now.rail || next.tablet !== now.tablet;
  if (!turned && next.zoom === now.zoom) return mark();
  if (turned) first.forEach((f) => f());
  now = next;
  mark();
  subs.forEach((f) => f());
};
for (const m of [narrow, tiny, touch]) m.addEventListener('change', check);
screen.orientation?.addEventListener('change', check);
addEventListener('resize', check);
addEventListener('load', check);
// 설정에서 글자 크기를 바꾸고 돌아왔을 수 있다
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());

export const isPhone = () => now.phone;
/** phone: 한 칸짜리 화면, lying: 손에 들고 쓰는 기기를 눕혔는지, rail: 눕힌 휴대폰이라 위쪽 단추를 왼쪽 끝에 세로로 놓는지, tablet: 태블릿에 설치한 앱인지, zoom: 시스템 글자 크기의 배율 */
export const useDevice = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => now);
