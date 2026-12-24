import type { FeedEvent } from './ics';
import type { Feed } from './model';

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

const HOLIDAY = /#holiday@|%23holiday%40/i;
/** 쉬는 날인지. 구글의 공휴일 캘린더에는 어버이날처럼 쉬지 않는 기념일도 있고, 메모에 어느 쪽인지 적혀 있다. */
export const isHoliday = (e: FeedEvent) => HOLIDAY.test(e.feed.phone?.owner ?? e.feed.url) && !/기념일|observance/i.test(e.note ?? '');
