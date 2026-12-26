import { describe, expect, it } from 'vitest';
import { claudeFiles } from '../src/core/claude';
import type { EventFields, FeedEvent } from '../src/core/ics';
import { mergeNote } from '../src/core/merge';
import { emptyMeta, newNote, type EventLink } from '../src/core/model';
import { isTied, mergeTies, retie, tieOf } from '../src/core/ties';

const ms = (s: string) => new Date(s).getTime();
const ev = (x: Partial<FeedEvent> = {}): FeedEvent => ({ key: 'k', feed: { id: 'f', name: '업무' } as FeedEvent['feed'], uid: 'u', title: '회의', date: '2026-12-24', last: '2026-12-24', time: '14:00', start: ms('2026-12-24T14:00'), end: ms('2026-12-24T15:00'), ...x });
const set = (x: Partial<EventFields>): EventFields => ({ title: '회의', where: '', allDay: false, start: ms('2026-12-24T14:00'), end: ms('2026-12-24T15:00'), zone: 'Asia/Seoul', rrule: null, ...x });
const link = (uid: string, x: Partial<EventLink> = {}): EventLink => ({ feed: 'f', uid, date: '2026-12-24', title: uid, ...x });

describe('메모와 일정의 이음', () => {
  it('번호로 찾고, 번호가 바뀌었으면 이름과 때로 찾는다', () => {
    const l = tieOf(ev());
    expect(l).toEqual({ feed: 'f', uid: 'u', date: '2026-12-24', time: '14:00', title: '회의' });
    expect(isTied(ev({ title: '다른 이름', date: '2026-12-30' }), l)).toBe(true);
    expect(isTied(ev({ uid: 'other' }), l)).toBe(true);
    expect(isTied(ev({ uid: 'other', time: '15:00' }), l)).toBe(false);
    // 잠겨진 메모에는 이름을 남기지 않으므로 번호로만 찾는다
    expect(tieOf(ev(), true)).not.toHaveProperty('title');
    expect(isTied(ev({ uid: 'other', title: '' }), tieOf(ev({ title: '' }), true))).toBe(false);
  });
  it('되풀이되는 일정은 이은 날의 것에만 이어진다', () => {
    const l = tieOf(ev({ begin: 100 }));
    expect([isTied(ev({ begin: 100, date: '2026-12-25' }), l), isTied(ev({ begin: 200, date: '2026-12-31' }), l)]).toEqual([true, false]);
  });
  it('일정을 고치면 적어 둔 이름과 때가 따라간다', () => {
    const moved = retie([link('u', { time: '14:00', title: '회의' }), link('x')], ev(), set({ title: '새 회의', start: ms('2026-12-26T16:30') }), 'all');
    expect(moved[0]).toEqual({ feed: 'f', uid: 'u', date: '2026-12-26', time: '16:30', title: '새 회의' });
    expect(moved[1]).toEqual(link('x'));
    const day = retie([link('u', { time: '14:00', title: '회의' })], ev(), set({ allDay: true, start: Date.UTC(2026, 11, 25) }), 'all');
    expect(day[0]).toEqual({ feed: 'f', uid: 'u', date: '2026-12-25', title: '회의' });
    const same = [link('x')];
    expect(retie(same, ev(), set({}), 'all')).toBe(same);
    expect(retie([link('u')], ev(), set({ title: '비밀' }), 'all', true)[0]).not.toHaveProperty('title');
  });
  it('되풀이되는 일정을 모두 옮기면 다른 날에 이은 것도 옮기고, 이번만 옮기면 그것만 옮긴다', () => {
    const [a, b] = [ms('2026-12-24T14:00'), ms('2026-12-31T14:00')];
    const two = [link('u', { begin: a, time: '14:00', title: '회의' }), link('u', { begin: b, date: '2026-12-31', time: '14:00', title: '회의' })];
    const e = ev({ begin: a });
    const to = set({ start: ms('2026-12-25T15:00') });
    expect(retie(two, e, to, 'one').map((l) => [l.date, l.time, l.begin])).toEqual([['2026-12-25', '15:00', a], ['2026-12-31', '14:00', b]]);
    expect(retie(two, e, to, 'all').map((l) => [l.date, l.time, l.begin])).toEqual([['2026-12-25', '15:00', ms('2026-12-25T15:00')], ['2027-01-01', '15:00', ms('2027-01-01T15:00')]]);
    expect(retie(two, ev({ begin: b, date: '2026-12-31', start: b }), set({ start: b + 86_400_000 }), 'rest').map((l) => l.date)).toEqual(['2026-12-24', '2027-01-01']);
  });
  it('두 기기에서 더하고 끊은 것을 모두 살린다', () => {
    const base = [link('a'), link('b')];
    expect(mergeTies(base, [link('a'), link('b'), link('c')], [link('b'), link('d')]).map((l) => l.uid)).toEqual(['b', 'd', 'c']);
    // 한쪽에서만 옮긴 것은 옮긴 때를 쓴다
    expect(mergeTies(base, [link('a', { date: '2026-12-30' }), link('b')], base)[0].date).toBe('2026-12-30');
    expect(mergeTies(base, base, [link('a', { date: '2026-12-30' }), link('b')])[0].date).toBe('2026-12-30');
    const n = newNote({ title: '메모', events: base });
    const { note, loser } = mergeNote(n, { ...n, events: [link('a')] }, { ...n, title: '고친 메모', events: [...base, link('c')] });
    expect([note.title, note.events?.map((l) => l.uid).join(), loser]).toEqual(['고친 메모', 'a,c', null]);
  });
  it('Claude가 읽는 사본에는 넣지 않는다', () => {
    const n = newNote({ title: '메모', text: '본문', events: [link('u', { title: '남의 일정 이름' })] });
    const all = [...claudeFiles([n], emptyMeta())].join('\n');
    expect(all).toContain('본문');
    expect(all).not.toContain('남의 일정 이름');
  });
});
