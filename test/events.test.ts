import { describe, expect, it } from 'vitest';
import { cutRule, editIcs, feedEvents, shiftRule, zoneIcs, type EventEdit, type EventFields, type FeedEvent } from '../src/core/ics';
import type { Feed } from '../src/core/model';

process.env.TZ = 'Asia/Seoul';
const feed: Feed = { id: 'p1', name: '업무', url: '', color: '#3366cc', updatedAt: 1, phone: { owner: 'x', edit: true } };
const cal = (...events: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const at = (s: string) => new Date(s).getTime();
let n = 0;
const read = (text: string, from = '2026-12-01', to = '2027-01-31') => feedEvents({ ...feed, id: `f${n++}` }, text, from, to);
const line = (e: FeedEvent) => `${e.date}${e.last !== e.date ? `~${e.last}` : ''} ${e.time ?? '종일'} ${e.title}`;
const lines = async (text: string, from?: string, to?: string) => (await read(text, from, to)).map(line).sort();

const WEEKLY = ['UID:w', 'DTSTART;TZID=Asia/Seoul:20261201T100000', 'DTEND;TZID=Asia/Seoul:20261201T113000', 'RRULE:FREQ=WEEKLY;BYDAY=TU', 'SUMMARY:주간 회의', 'LOCATION:3층', 'DESCRIPTION:안건'];
const fields = (o: Partial<EventFields>): EventFields => ({ title: '주간 회의', where: '3층', allDay: false, start: 0, end: 0, zone: 'Asia/Seoul', rrule: null, ...o });
const edit = (o: Partial<EventEdit>): EventEdit => ({ id: 'e1', at: 1, feed: 'p1', op: 'set', scope: 'all', uid: 'w', ...o });
const go = async (text: string, e: EventEdit) => (await editIcs(text, e))!;

describe('시간대', () => {
  it('이름만 적힌 시간대도 바른 때로 읽는다', async () => {
    const [e] = await read(cal(['UID:a', 'DTSTART;TZID=America/New_York:20261224T200000', 'DTEND;TZID=America/New_York:20261224T210000', 'SUMMARY:통화']));
    expect(new Date(e.start).toISOString()).toBe('2026-12-25T01:00:00.000Z');
  });
  it('여름 시각으로 바뀌는 때를 찾는다', () => {
    const z = zoneIcs('America/New_York');
    expect(z).toContain('DTSTART:20260308T020000');
    expect(z).toContain('DTSTART:20261101T020000');
    expect(zoneIcs('Asia/Seoul').match(/BEGIN:STANDARD/g)!.length).toBeLessThan(8);
  });
});

describe('휴대폰 캘린더의 일정 고치기', () => {
  it('되풀이 일정에서 고른 것의 원래 때를 알려 준다', async () => {
    const [a, b] = await read(cal(WEEKLY));
    expect([a.begin, b.begin]).toEqual([at('2026-12-01T10:00:00+09:00'), at('2026-12-08T10:00:00+09:00')]);
    expect(a.rrule).toBe('FREQ=WEEKLY;BYDAY=TU');
  });
  it('새 일정을 넣는다', async () => {
    const r = await go('', edit({ op: 'add', uid: 'n1', set: fields({ title: '치과', start: at('2026-12-24T15:00:00+09:00'), end: at('2026-12-24T16:00:00+09:00') }) }));
    const [e] = await read(r.text);
    expect([line(e), e.where, e.wait, e.uid]).toEqual(['2026-12-24 15:00 치과', '3층', true, 'n1']);
  });
  it('하루 종일 일정을 여러 날로 늘린다', async () => {
    const t = cal(['UID:w', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261225', 'SUMMARY:휴가']);
    const [was] = await read(t);
    expect([was.start, was.end]).toEqual([Date.UTC(2026, 11, 24), Date.UTC(2026, 11, 25)]);
    const r = await go(t, edit({ set: fields({ title: '휴가', allDay: true, start: Date.UTC(2026, 11, 24), end: Date.UTC(2026, 11, 27) }) }));
    expect(await lines(r.text)).toEqual(['2026-12-24~2026-12-26 종일 휴가']);
  });
  it('이번만 옮긴다', async () => {
    const r = await go(cal(WEEKLY), edit({ scope: 'one', begin: at('2026-12-08T10:00:00+09:00'), set: fields({ start: at('2026-12-09T14:00:00+09:00'), end: at('2026-12-09T15:00:00+09:00') }) }));
    expect(await lines(r.text, '2026-12-01', '2026-12-20')).toEqual(['2026-12-01 10:00 주간 회의', '2026-12-09 14:00 주간 회의', '2026-12-15 10:00 주간 회의']);
    // 옮긴 것을 한 번 더 옮긴다
    const again = await go(r.text, edit({ scope: 'one', begin: at('2026-12-08T10:00:00+09:00'), set: fields({ start: at('2026-12-10T09:00:00+09:00'), end: at('2026-12-10T10:00:00+09:00') }) }));
    expect(await lines(again.text, '2026-12-07', '2026-12-13')).toEqual(['2026-12-10 09:00 주간 회의']);
    expect((await read(again.text, '2026-12-07', '2026-12-13'))[0]).toMatchObject({ begin: at('2026-12-08T10:00:00+09:00'), note: '안건' });
  });
  it('이번만 지운다', async () => {
    const r = await go(cal(WEEKLY), edit({ op: 'del', scope: 'one', begin: at('2026-12-08T10:00:00+09:00') }));
    expect(await lines(r.text, '2026-12-01', '2026-12-20')).toEqual(['2026-12-01 10:00 주간 회의', '2026-12-15 10:00 주간 회의']);
  });
  it('이후 모두 옮기면 앞의 것은 그대로다', async () => {
    const rule = 'FREQ=WEEKLY;BYDAY=TU';
    const r = await go(cal(WEEKLY), edit({ scope: 'rest', begin: at('2026-12-15T10:00:00+09:00'), set: fields({ title: '새 회의', start: at('2026-12-16T11:00:00+09:00'), end: at('2026-12-16T12:00:00+09:00'), rrule: rule }) }));
    expect(await lines(r.text, '2026-12-01', '2026-12-27')).toEqual(['2026-12-01 10:00 주간 회의', '2026-12-08 10:00 주간 회의', '2026-12-16 11:00 새 회의', '2026-12-23 11:00 새 회의']);
    expect(r.edit.set!.rrule).toBe('FREQ=WEEKLY;BYDAY=WE');
  });
  it('이후 모두 지운다', async () => {
    const r = await go(cal(WEEKLY), edit({ op: 'del', scope: 'rest', begin: at('2026-12-15T10:00:00+09:00') }));
    expect(await lines(r.text)).toEqual(['2026-12-01 10:00 주간 회의', '2026-12-08 10:00 주간 회의']);
    const first = await go(cal(WEEKLY), edit({ op: 'del', scope: 'rest', begin: at('2026-12-01T10:00:00+09:00') }));
    expect(await lines(first.text)).toEqual([]);
  });
  it('전체를 고치면 첫 일정의 때로 바꿔 적어 보낸다', async () => {
    const r = await go(cal(WEEKLY), edit({ begin: at('2026-12-15T10:00:00+09:00'), set: fields({ start: at('2026-12-17T13:00:00+09:00'), end: at('2026-12-17T14:00:00+09:00'), rrule: 'FREQ=WEEKLY;BYDAY=TU' }) }));
    expect(await lines(r.text, '2026-12-01', '2026-12-13')).toEqual(['2026-12-03 13:00 주간 회의', '2026-12-10 13:00 주간 회의']);
    expect(r.edit.set).toMatchObject({ start: at('2026-12-03T13:00:00+09:00'), end: at('2026-12-03T14:00:00+09:00'), rrule: 'FREQ=WEEKLY;BYDAY=TH' });
  });
  it('횟수를 정한 것을 나누면 끝나는 날이 그대로다', async () => {
    const t = cal(WEEKLY.map((l) => l.replace('BYDAY=TU', 'BYDAY=TU;COUNT=4')));
    const rule = (await read(t))[0].rrule!;
    const r = await go(t, edit({ scope: 'rest', begin: at('2026-12-15T10:00:00+09:00'), set: fields({ title: '뒤', start: at('2026-12-15T10:00:00+09:00'), end: at('2026-12-15T11:00:00+09:00'), rrule: rule }) }));
    expect(await lines(r.text)).toEqual(['2026-12-01 10:00 주간 회의', '2026-12-08 10:00 주간 회의', '2026-12-15 10:00 뒤', '2026-12-22 10:00 뒤']);
  });
  it('규칙', () => {
    expect(cutRule('FREQ=DAILY;COUNT=9', at('2026-12-15T10:00:00+09:00'), false)).toBe('FREQ=DAILY;UNTIL=20261215T005959Z');
    expect(cutRule('FREQ=DAILY;UNTIL=20280101', Date.UTC(2026, 11, 15), true)).toBe('FREQ=DAILY;UNTIL=20261214');
    expect(shiftRule('FREQ=WEEKLY;BYDAY=SU,MO', 2, new Date(2026, 11, 22))).toBe('FREQ=WEEKLY;BYDAY=TU,WE');
    expect(shiftRule('FREQ=MONTHLY;BYDAY=2TU', 1, new Date(2026, 11, 16))).toBe('FREQ=MONTHLY;BYDAY=3WE');
    expect(shiftRule('FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31', 1, new Date(2027, 0, 1))).toBe('FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1');
  });
});
