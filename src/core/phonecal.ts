import type { FeedEvent } from './ics';
import type { Feed, Meta, Preset } from './model';

const HOLIDAY = /#holiday@|%23holiday%40/i;
/** 캘린더에서 켜고 끄는 것 가운데 Journal의 것 */
export const BELLS = 'bells';
export const OWN = 'own';

/** 구글 캘린더의 비공개 주소에 적힌 캘린더의 이름표. 휴대폰이 알려 주는 것과 같다. */
export function googleId(url: string): string | null {
  const m = /^https:\/\/(?:[^/]+\.)?google\.com\/calendar\/ical\/([^/]+)\//i.exec(url);
  try {
    return m ? decodeURIComponent(m[1]).toLowerCase() : null;
  } catch {
    return null;
  }
}

/** 화면에 보일 캘린더. 휴대폰에서 읽는 캘린더를 비공개 주소로도 구독하고 있으면 고칠 수 있는 쪽만 남긴다. */
export function liveFeeds(feeds: Feed[]): Feed[] {
  const mine = new Set(feeds.filter((f) => !f.deleted && f.phone).map((f) => f.phone!.owner.toLowerCase()));
  return feeds.filter((f) => !f.deleted && (f.phone || !mine.has(googleId(f.url) ?? ' ')));
}
export const canEdit = (f: Feed) => !!f.phone?.edit;
/** 1차 로그인한 화면에 보낼 캘린더의 목록. 계정과 비공개 주소는 빼고, 이메일로 된 이름은 바꿔 적는다 */
export function plainFeeds(feeds: Feed[]): Feed[] {
  let n = 0;
  return liveFeeds(feeds).map(({ id, name, url, color, updatedAt, phone }) => ({
    id, name: /[^@\s]@[^@\s]/.test(name) ? `내 캘린더${++n > 1 ? ` ${n}` : ''}` : name, url: '', color, updatedAt,
    phone: { owner: HOLIDAY.test(phone?.owner ?? url) ? '#holiday@' : '', edit: !!phone?.edit }
  }));
}

/* ---------- 프리셋 ---------- */
type Off = { calOff: string[]; presetOff: string[] };
/** 아직 만든 것이 없을 때 쓰는 프리셋 */
export const FIRST = 'first';
/** 왼쪽 메뉴에서 켜고 끄는 프리셋. 만든 적이 없으면 지금 보이는 캘린더를 모두 담은 것 하나를 돌려준다. */
export function presetsOf(meta: Pick<Meta, 'feeds' | 'presets'>, calOff: string[]): Preset[] {
  const live = (meta.presets ?? []).filter((p) => !p.deleted).sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  if (live.length) return live;
  return [{ id: FIRST, name: '기본', has: [BELLS, OWN, ...liveFeeds(meta.feeds).map((f) => f.id)].filter((x) => !calOff.includes(x)), rank: 0, updatedAt: 0 }];
}
/** 켜 둔 프리셋에 든 캘린더인지. 어느 프리셋에도 없는 캘린더는 보이지 않는다. */
export function shownBy(meta: Pick<Meta, 'feeds' | 'presets'>, s: Off): (id: string) => boolean {
  const on = new Set(presetsOf(meta, s.calOff).filter((p) => !s.presetOff.includes(p.id)).flatMap((p) => p.has));
  return (id) => on.has(id);
}
/** 어느 프리셋에도 넣지 않은 캘린더 */
export function unplaced(meta: Pick<Meta, 'feeds' | 'presets'>, calOff: string[]): string[] {
  const all = new Set(presetsOf(meta, calOff).flatMap((p) => p.has));
  return [BELLS, OWN, ...liveFeeds(meta.feeds).map((f) => f.id)].filter((x) => !all.has(x));
}
/** 캘린더를 묶어 보여 줄 계정의 이름. 예전 판이 읽은 것에는 계정이 없어 주인의 이름으로 짐작한다. */
export function accountOf(f: Feed): string {
  if (!f.phone) return '비공개 주소로 보는 캘린더';
  const a = f.phone.account ?? (/^[^@\s]+@(?!group\.)[^@\s]+$/.test(f.phone.owner) ? f.phone.owner : null);
  return a === null ? '휴대폰의 다른 캘린더' : a || '휴대폰에만 있는 캘린더';
}

/* ---------- 일정의 알림 ---------- */
const two = (n: number) => String(n).padStart(2, '0');
/** 고를 수 있는 알림. 시작하기 몇 분 전인지로 적고, 하루 종일 일정은 그날 0시가 시작이다. */
export const ALARMS = { time: [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080], day: [420, 900, 2340, 9540] };
export function alarmText(min: number, allDay: boolean): string {
  if (allDay) {
    const days = Math.max(0, Math.ceil(min / 1440));
    const at = days * 1440 - min;
    return `${days === 0 ? '당일' : days === 1 ? '전날' : days % 7 === 0 ? `${days / 7}주 전` : `${days}일 전`} ${two(Math.floor(at / 60))}:${two(at % 60)}`;
  }
  if (min <= 0) return '시작할 때';
  return min % 10080 === 0 ? `${min / 10080}주 전` : min % 1440 === 0 ? `${min / 1440}일 전` : min % 60 === 0 ? `${min / 60}시간 전` : min > 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분 전` : `${min}분 전`;
}

/** 쉬는 날인지. 구글의 공휴일 캘린더에는 어버이날처럼 쉬지 않는 기념일도 있고, 메모에 어느 쪽인지 적혀 있다. */
export const isHoliday = (e: FeedEvent) => HOLIDAY.test(e.feed.phone?.owner ?? e.feed.url) && !/기념일|observance/i.test(e.note ?? '');
