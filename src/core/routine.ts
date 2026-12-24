import { CapacitorHttp } from '@capacitor/core';
import { kvGet, kvSet } from './db';
import { fire, grabber } from '../web/grab';
import type { Tidy } from './model';
import { isNative, Native } from './native';
import { getState, setTidy } from './store';

/** Claude 예약 작업을 부르는 데 필요한 값. 이 기기에만 저장하고 동기화하지 않는다. */
export interface Routine {
  url: string;
  token: string;
}
export const loadRoutine = async () => (await kvGet<Routine>('routine')) ?? { url: '', token: '' };
export const storeRoutine = (r: Routine) => kvSet('routine', r);

const idOf = (url: string) => /trig_[A-Za-z0-9]+/.exec(url)?.[0] ?? null;
export const routinePage = (r: Routine) => `https://claude.ai/code/routines${idOf(r.url) ? `/${idOf(r.url)}` : ''}`;
/** 브라우저 화면은 이 주소를 직접 부를 수 없어 휴대폰·태블릿 앱이나 PC 확장 프로그램이 대신 부른다 */
export const canFire = (r: Routine) => (isNative || grabber() === 'extension') && !!idOf(r.url) && !!r.token;

const TEXT = {
  tidy: 'Journal 앱에서 "지금 정리"를 눌렀다. 운영규칙대로 대기 중인 기록을 정리한다.',
  suggest: 'Journal 앱에서 "지금 제안 찾기"를 눌렀다. 대기 중인 기록이 있으면 운영규칙대로 정리하고, 없어도 운영규칙의 "제안 남기기"에 따라 제안 파일을 새로 만든다.'
};

/** @returns 진행 상황을 볼 수 있는 주소 */
export async function fireRoutine(r: Routine, suggest = false): Promise<string | null> {
  const id = idOf(r.url)!;
  const text = suggest ? TEXT.suggest : TEXT.tidy;
  const res = isNative
    ? await CapacitorHttp.post({
        url: `https://api.anthropic.com/v1/claude_code/routines/${id}/fire`,
        headers: { Authorization: `Bearer ${r.token}`, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
        data: { text }
      })
    : await fire(id, r.token, text);
  if (res.status === 200) return res.data?.claude_code_session_url ?? null;
  if (res.status === 400) throw new Error('예약 작업이 꺼져 있습니다. 예약 작업 화면에서 다시 켜 주세요');
  if (res.status === 401 || res.status === 403) throw new Error('토큰이 맞지 않습니다. Setting에서 새 토큰을 넣어 주세요');
  if (res.status === 404) throw new Error('예약 작업을 찾지 못했습니다. Setting에서 주소를 확인해 주세요');
  if (res.status === 429) throw new Error('실행할 수 있는 횟수를 다 썼습니다. 한 시간쯤 뒤에 다시 눌러 주세요');
  throw new Error(`정리를 시작하지 못했습니다(오류 ${res.status})`);
}

/* ---------- 정리 주기 ---------- */
export type Cycle = Pick<Tidy, 'mode' | 'days' | 'time'>;
/** 정한 것이 없거나 휴대폰이 맡지 않을 때 Claude 예약 작업이 스스로 실행되는 때: 매주 금요일 저녁 */
export const CLOUD: Cycle = { mode: 'weekly', days: [5], time: '19:47' };
/** 지금 실제로 실행되는 주기 */
export const cycleOf = (t: Tidy | null): Cycle => (t?.phone ? t : CLOUD);

const runsOn = (c: Cycle, d: Date) => c.mode === 'daily' || c.days.includes(d.getDay());
function runAt(c: Cycle, now: number, days: number): Date {
  const d = new Date(now);
  const [h, m] = c.time.split(':').map(Number);
  d.setDate(d.getDate() + days);
  d.setHours(h, m, 0, 0);
  return d;
}
export function nextRun(c: Cycle, now: number): number {
  for (let k = 0; k <= 7; k++) {
    const d = runAt(c, now, k);
    if (runsOn(c, d) && d.getTime() > now) return d.getTime();
  }
  return 0;
}
export function lastRun(c: Cycle, now: number): number {
  for (let k = 0; k >= -7; k--) {
    const d = runAt(c, now, k);
    if (runsOn(c, d) && d.getTime() <= now) return d.getTime();
  }
  return 0;
}
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
export const cycleText = (c: Cycle) => (c.mode === 'daily' ? `매일 ${c.time}` : `매주 ${[...c.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAYS[d]).join('·')}요일 ${c.time}`);

/** 이 기기에 토큰이 있으면 정한 시각에 스스로 정리를 시작하도록 휴대폰에 맡긴다 */
let told = '';
export async function followTidy() {
  if (!isNative) return;
  const r = await loadRoutine();
  const t = getState().meta.tidy;
  const now = JSON.stringify([r, t]);
  if (told === now) return;
  told = now;
  if (!canFire(r)) {
    await Native.clearTidy();
    return;
  }
  const c = t ?? CLOUD;
  await Native.setTidy({ routine: idOf(r.url)!, token: r.token, mode: c.mode, days: c.days, time: c.time });
  // 다른 기기에서도 누가 정리를 시작하는지 알 수 있게 적어 둔다
  if (!t?.phone) await setTidy({ mode: c.mode, days: c.days, time: c.time, phone: true });
}
