import { describe, expect, it } from 'vitest';
import type { CalItem } from '../src/core/calendar';
import { addDays } from '../src/core/dates';
import type { FeedEvent } from '../src/core/ics';
import { daysOfWeek, planWeek, stack, Track, weekNumber, weekOf, WEEKS } from '../src/core/weeks';

const days = daysOfWeek(weekOf('2026-12-24'));
const one = (key: string, date: string, title = key): CalItem => ({ key, kind: 'reminder', date, title });
const long = (key: string, date: string, last: string, time?: string): CalItem[] => {
  const event = { key, date, last, time, title: key, start: 0, end: time ? 3600_000 : 1 } as FeedEvent;
  const out: CalItem[] = [];
  for (let d = date; d <= last; d = addDays(d, 1)) out.push({ key: `${key}:${d}`, kind: 'event', date: d, title: key, event });
  return out;
};
const plan = (...items: CalItem[]) => planWeek(days, (d) => items.filter((x) => x.date === d));

describe('달력의 주', () => {
  it('날짜와 주 번호를 오간다', () => {
    expect(days).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
    expect(daysOfWeek(weekOf('1900-01-01'))[0]).toBe('1900-01-01');
    // 언제나 월요일부터이고, 앞 주의 다음 날로 이어진다
    for (let w = weekOf('2026-01-01'); w < weekOf('2029-01-01'); w++) {
      const d = daysOfWeek(w);
      expect(d).toHaveLength(7);
      expect(d.every((x) => weekOf(x) === w)).toBe(true);
      expect(new Date(`${d[0]}T00:00`).getDay()).toBe(1);
      if (w > weekOf('2026-01-01')) expect((Date.parse(d[0]) - Date.parse(daysOfWeek(w - 1)[6])) / 86_400_000).toBe(1);
    }
    expect(daysOfWeek(WEEKS - 1)[0].slice(0, 4)).toBe('2199');
    expect(['2026-08-31', '2026-12-28', '2027-01-04', '2025-12-29'].map(weekNumber)).toEqual([36, 53, 1, 1]);
  });
  it('여러 날 일정은 이어진 막대 하나가 되고 겹치면 아래 줄로 간다', () => {
    const p = plan(...long('출장', '2026-12-19', '2026-12-22'), ...long('휴가', '2026-12-22', '2026-12-24'), ...long('연휴', '2026-12-24', '2026-12-30'), one('a', '2026-12-22'));
    expect(p.bars.map((b) => [b.x.title, b.col, b.span, b.line, !!b.before, !!b.after])).toEqual([['출장', 0, 2, 0, true, false], ['휴가', 1, 3, 1, false, false], ['연휴', 3, 4, 0, false, true]]);
    expect(p.days[1].map((s) => s.line)).toEqual([2]);
  });
  it('막대가 비운 줄에 하루짜리를 채운다', () => {
    const p = plan(...long('가', '2026-12-21', '2026-12-22'), ...long('나', '2026-12-22', '2026-12-23'), one('a', '2026-12-23'), one('b', '2026-12-23'));
    expect(p.days[2].map((s) => s.line)).toEqual([0, 2]);
  });
  it('종일 일정을 위에, 시각이 있는 일정을 그 아래에 놓는다', () => {
    const at = (key: string, date: string, time: string): CalItem => ({ ...one(key, date), time });
    // 시각이 있는 여러 날 일정이 먼저 시작해도 종일 일정보다 아래로 간다
    const trip = long('출장', '2026-12-21', '2026-12-23', '09:00');
    for (const x of trip) x.event!.end = 3 * 86_400_000;
    const p = plan(...trip, ...long('전시', '2026-12-22', '2026-12-24'), one('종일', '2026-12-22'), at('회의', '2026-12-22', '08:00'), at('점심', '2026-12-24', '12:00'));
    expect(p.bars.map((b) => [b.x.title, b.line])).toEqual([['전시', 0], ['출장', 2]]);
    expect(p.days[1].map((s) => [s.x.title, s.line])).toEqual([['종일', 1], ['회의', 3]]);
    expect(p.days[3].map((s) => [s.x.title, s.line])).toEqual([['점심', 1]]);
  });
  it('자정을 넘겨 새벽에 끝나는 일정은 시작한 날에만 적는다', () => {
    const p = plan(...long('야간', '2026-12-23', '2026-12-24', '22:00'));
    expect([p.bars.length, p.days[2].length, p.days[3].length]).toEqual([0, 1, 0]);
  });
  it('긴 글은 자르지 않고 줄을 늘리며 아래 것을 민다', () => {
    const fits = (x: CalItem, span: number) => Math.ceil(x.title.length / (3 * span));
    const p = planWeek(days, (d) => [one('a', days[0], '12'), one('b', days[0], '1234567890'), one('c', days[0], '123456'), one('d', days[1], '1')].filter((x) => x.date === d), fits);
    const got = stack(p, { line: 10, gap: 2, bar: 3 });
    expect(got.days[0].map((s) => [s.top, s.tall])).toEqual([[0, 10], [12, 40], [54, 20]]);
    expect(got.days[1].map((s) => [s.top, s.tall])).toEqual([[0, 10]]);
    expect(got.need).toBe(76);
    expect(stack(planWeek(days, () => []), { line: 10, gap: 2, bar: 3 }).need).toBe(0);
  });
  it('막대는 걸친 날 가운데 가장 낮은 곳에 놓이고, 긴 글은 막대 사이에 끼우지 않는다', () => {
    const items = [...long('가', '2026-12-21', '2026-12-22'), ...long('나', '2026-12-22', '2026-12-23'), one('짧', '2026-12-23'), one('긴글이라두줄', '2026-12-23')];
    const p = planWeek(days, (d) => items.filter((x) => x.date === d), (x) => (x.title.length > 3 ? 2 : 1));
    const got = stack(p, { line: 10, gap: 2, bar: 3 });
    expect(got.bars.map((b) => [b.x.title, b.top, b.tall])).toEqual([['가', 0, 13], ['나', 15, 13]]);
    // 한 줄짜리는 막대가 비운 자리에, 두 줄짜리는 막대 아래에
    expect(got.days[2].map((s) => [s.x.title, s.top, s.tall])).toEqual([['짧', 0, 10], ['긴글이라두줄', 30, 20]]);
    expect(got.need).toBe(52);
  });
  it('줄이 많은 주가 있어도 자리를 맞게 찾는다', () => {
    const t = new Track(100, new Map([[10, 50], [12, 30], [11, 0]]));
    expect([t.top(10), t.top(11), t.top(13), t.height(10), t.height(12), t.height(20)]).toEqual([1000, 1150, 1380, 150, 130, 100]);
    expect([t.weekAt(1149), t.weekAt(1150), t.weekAt(1379), t.weekAt(1380), t.weekAt(0)]).toEqual([10, 11, 12, 13, 0]);
  });
});
