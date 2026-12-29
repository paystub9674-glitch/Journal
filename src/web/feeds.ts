import { useEffect, useMemo, useState } from 'react';
import { feedEvents, ICS_MAX, slimIcs, type FeedEvent } from '../core/ics';
import { addDays } from '../core/dates';
import type { EventLink, Feed } from '../core/model';
import { isSame, isTied } from '../core/ties';
import { liveFeeds } from '../core/phonecal';
import { getState, putFeed, saveFeed, useStore } from '../core/store';
import { canGrab, get } from './grab';

/** 구글은 비공개 주소의 내용을 자주 바꾸지 않으므로 이보다 자주 물어보지 않는다 */
const EVERY = 30 * 60_000;
const FAIL: Record<number, string> = {
  401: '주소가 바뀌었거나 비공개 주소가 아닙니다',
  403: '주소가 바뀌었거나 비공개 주소가 아닙니다',
  404: '달력을 찾지 못했습니다. 비공개 주소를 새로 만들었다면 새 주소를 넣어 주세요'
};

let busy = false;
/** 구독하는 달력의 새 일정을 받는다. 브라우저만 쓰는 기기는 받지 못하고, 다른 기기가 드롭박스에 올린 것을 본다. */
export async function refreshFeeds(force = false): Promise<void> {
  if (busy || !canGrab() || !navigator.onLine) return;
  busy = true;
  try {
    for (const f of liveFeeds(getState().meta.feeds)) {
      // 1차 로그인한 화면에는 주소가 오지 않는다. 일정은 다른 기기가 읽어 보낸다
      if (f.phone || !f.url) continue;
      if (!force && Date.now() - (getState().feeds[f.id]?.at ?? 0) < EVERY) continue;
      await one(f);
    }
  } finally {
    busy = false;
  }
}
export { liveFeeds as live } from '../core/phonecal';

async function one(f: Feed) {
  try {
    const r = await get(f.url, ICS_MAX);
    if (r.status !== 200) return await saveFeed(f.id, { error: FAIL[r.status] ?? `달력을 받지 못했습니다(오류 ${r.status})` });
    if (r.body.size >= ICS_MAX) return await saveFeed(f.id, { error: '달력이 너무 커서 받지 못했습니다' });
    const got = slimIcs(await r.body.text());
    if (!got) return await saveFeed(f.id, { error: '달력 파일이 아닙니다. iCal 형식의 비공개 주소인지 확인해 주세요' });
    // 받는 사이에 구독을 끊었거나 주소를 바꿨다
    const now = getState().meta.feeds.find((x) => x.id === f.id);
    if (!now || now.deleted || now.url !== f.url) return;
    if (!now.name && got.name) await putFeed({ ...now, name: got.name });
    await saveFeed(f.id, { text: got.text });
  } catch (e) {
    await saveFeed(f.id, { error: (e as Error).message || '달력을 받지 못했습니다' });
  }
}

const eventsIn = async (from: string, to: string) => {
  const { meta, feeds } = getState();
  return (await Promise.all(liveFeeds(meta.feeds).map(async (f) => (feeds[f.id]?.text ? feedEvents(f, feeds[f.id].text!, from, to).catch(() => []) : [])))).flat();
};
/** 메모에 이어 둔 일정의 지금 모습. 다른 날로 옮겼을 수 있어 그날에 없으면 넓게 찾는다. */
export async function findEvent(l: EventLink): Promise<FeedEvent | null> {
  const near = await eventsIn(addDays(l.date, -1), addDays(l.date, 1));
  const own = (list: FeedEvent[]) => list.find((e) => isSame(e, l));
  // 이름과 때가 같은 다른 일정이 있을 수 있으므로, 번호로 먼저 넓게 찾고 없을 때만 이름으로 찾는다
  return own(near) ?? own(await eventsIn(addDays(l.date, -400), addDays(l.date, 800))) ?? near.find((e) => isTied(e, l)) ?? null;
}

/** 이 기간에 있는 구독 일정 */
export function useFeedEvents(from: string, to: string): FeedEvent[] {
  const feeds = useStore((s) => s.meta.feeds);
  const recs = useStore((s) => s.feeds);
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const list = useMemo(() => liveFeeds(feeds), [feeds]);
  useEffect(() => {
    let on = true;
    void Promise.all(list.map(async (f) => (recs[f.id]?.text ? feedEvents(f, recs[f.id].text, from, to).catch(() => []) : []))).then((all) => on && setEvents(all.flat()));
    return () => { on = false; };
  }, [list, recs, from, to]);
  return events;
}
