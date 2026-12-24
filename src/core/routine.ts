import { CapacitorHttp } from '@capacitor/core';
import { kvGet, kvSet } from './db';
import { isNative } from './native';
import { kst } from './records';

/** Claude 예약 작업을 부르는 데 필요한 값. 이 기기에만 저장하고 동기화하지 않는다. */
export interface Routine {
  url: string;
  token: string;
}
export const loadRoutine = async () => (await kvGet<Routine>('routine')) ?? { url: '', token: '' };
export const storeRoutine = (r: Routine) => kvSet('routine', r);

const idOf = (url: string) => /trig_[A-Za-z0-9]+/.exec(url)?.[0] ?? null;
export const routinePage = (r: Routine) => `https://claude.ai/code/routines${idOf(r.url) ? `/${idOf(r.url)}` : ''}`;
/** 브라우저에서는 이 주소를 직접 부를 수 없어 휴대폰·태블릿 앱에서만 바로 실행한다 */
export const canFire = (r: Routine) => isNative && !!idOf(r.url) && !!r.token;

/** @returns 진행 상황을 볼 수 있는 주소 */
export async function fireRoutine(r: Routine, suggest = false): Promise<string | null> {
  const res = await CapacitorHttp.post({
    url: `https://api.anthropic.com/v1/claude_code/routines/${idOf(r.url)}/fire`,
    headers: {
      Authorization: `Bearer ${r.token}`,
      'anthropic-beta': 'experimental-cc-routine-2026-04-01',
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json'
    },
    data: {
      text: suggest
        ? 'Journal 앱에서 "지금 제안 찾기"를 눌렀다. 대기 중인 기록이 있으면 운영규칙대로 정리하고, 없어도 운영규칙의 "제안 남기기"에 따라 제안 파일을 새로 만든다.'
        : 'Journal 앱에서 "지금 정리"를 눌렀다. 운영규칙대로 대기 중인 기록을 정리한다.'
    }
  });
  if (res.status === 200) return res.data?.claude_code_session_url ?? null;
  if (res.status === 401 || res.status === 403) throw new Error('토큰이 맞지 않습니다. 설정에서 새 토큰을 넣어 주세요');
  if (res.status === 404) throw new Error('예약 작업을 찾지 못했습니다. 설정에서 주소를 확인해 주세요');
  if (res.status === 429) throw new Error('오늘 실행할 수 있는 횟수를 다 썼습니다. 예약된 시각에는 그대로 실행됩니다');
  throw new Error(`정리를 시작하지 못했습니다(오류 ${res.status})`);
}

/* 자동 정리 일정: 매월 1, 4, 7, …, 28일 저녁 7시 47분(한국 시간) */
const RUN_AT = (19 * 60 + 47) * 60_000 - 9 * 3600_000;
const DAY = 86_400_000;
const isRunDay = (ms: number) => {
  const d = Number(kst(ms).date.slice(8));
  return d <= 28 && d % 3 === 1;
};
const runTime = (ms: number) => Date.parse(`${kst(ms).date}T00:00:00Z`) + RUN_AT;

export function nextRun(now: number): number {
  for (let t = now; ; t += DAY) if (isRunDay(t) && runTime(t) > now) return runTime(t);
}
export function lastRun(now: number): number {
  for (let t = now; ; t -= DAY) if (isRunDay(t) && runTime(t) <= now) return runTime(t);
}
