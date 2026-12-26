import { addDays, dayKey, daysBetween } from './dates';
import type { EventEdit, EventFields, FeedEvent } from './ics';
import type { EventLink, Note } from './model';

/*
 * 메모와 캘린더 일정의 이음. 메모 쪽에만 적으므로 구글·삼성 캘린더의 원본은 바뀌지 않는다.
 * 되풀이되는 일정은 이은 날의 것 하나에만 이어진다.
 */
export const tieKey = (l: Pick<EventLink, 'feed' | 'uid' | 'begin'>) => `${l.feed}|${l.uid}|${l.begin ?? ''}`;

/** @param locked 잠겨진 메모에는 일정의 이름을 남기지 않는다 */
export const tieOf = (e: FeedEvent, locked = false): EventLink => ({
  feed: e.feed.id, uid: e.uid, ...(e.begin === undefined ? {} : { begin: e.begin }), date: e.date, ...(e.time ? { time: e.time } : {}), ...(locked ? {} : { title: e.title })
});

/** 번호가 같은지 */
export const isSame = (e: FeedEvent, l: EventLink) => e.feed.id === l.feed && e.uid === l.uid && (l.begin === undefined || e.begin === undefined || e.begin === l.begin);
/**
 * 이 일정을 가리키는 이음인지.
 * PC에서 쓴 일정은 휴대폰이 캘린더에 옮기면서 번호가 바뀌고, 같은 캘린더를 주소로 구독하면 번호가 다르다. 그때는 이름과 때로 알아본다.
 */
export const isTied = (e: FeedEvent, l: EventLink) =>
  isSame(e, l) || (!!l.title && e.title === l.title && e.date === l.date && (e.time ?? '') === (l.time ?? ''));

export const tiedNotes = (notes: Note[], e: FeedEvent) => notes.filter((n) => !n.trashed && n.events?.some((l) => isTied(e, l)));

/**
 * Journal에서 일정을 고치거나 옮기면 이어 둔 메모에 적은 이름과 때도 맞춘다. 되풀이되는 일정을 통째로 옮기면 다른 날에 이은 것도 함께 옮긴다.
 * @returns 바뀐 것이 없으면 받은 그대로
 */
export function retie(links: EventLink[], e: FeedEvent, set: EventFields, scope: EventEdit['scope'], locked = false): EventLink[] {
  const start = new Date(set.start);
  const date = set.allDay ? start.toISOString().slice(0, 10) : dayKey(start);
  const time = set.allDay ? undefined : `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
  const [days, by] = [daysBetween(e.date, date), set.start - e.start];
  let some = false;
  const next = links.map((l) => {
    const same = isTied(e, l);
    const kin = e.begin !== undefined && scope !== 'one' && l.feed === e.feed.id && l.uid === e.uid && l.begin !== undefined && (scope === 'all' || l.begin >= e.begin);
    if (!same && !kin) return l;
    some = true;
    const { time: _t, title: _n, begin, ...rest } = l;
    return { ...rest, ...(begin === undefined ? {} : { begin: scope === 'one' ? begin : begin + by }), date: addDays(l.date, days), ...(time ? { time } : {}), ...(locked ? {} : { title: set.title }) };
  });
  return some ? next : links;
}

/** 두 기기에서 더하고 뺀 것을 모두 살린다. 같은 것을 가리키면 고친 쪽의 이름과 때를 쓴다. */
export function mergeTies(base: EventLink[] = [], local: EventLink[] = [], remote: EventLink[] = []): EventLink[] {
  const map = (l: EventLink[]) => new Map(l.map((x) => [tieKey(x), x]));
  const [b, l, r] = [map(base), map(local), map(remote)];
  const text = (x?: EventLink) => JSON.stringify([x?.date, x?.time, x?.title]);
  const out = [...r].flatMap(([k, x]) => {
    const mine = l.get(k);
    if (!mine) return b.has(k) ? [] : [x];
    return [text(mine) !== text(b.get(k)) && text(x) === text(b.get(k)) ? mine : x];
  });
  return [...out, ...[...l].filter(([k]) => !b.has(k) && !r.has(k)).map(([, x]) => x)];
}
