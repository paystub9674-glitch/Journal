import { describe, expect, it } from 'vitest';
import { newNote } from '../src/core/model';
import { makeReminder, moveOnce, moveRest, nextAfter, nextDue, parseRepeat, repeatLabel, settle } from '../src/core/reminders';
import type { Reminder, Repeat, Rule } from '../src/core/model';
import { readWhen } from '../src/ui/AlarmMenu';
import table from './fixtures/repeats.json';

const t = (s: string) => new Date(s).getTime();
const note = (p: object) => newNote({ title: '메모', ...p });

describe('Archive 규칙', () => {
  it('보관한 메모는 알림 시각이 되면 Archive에서 나온다', () => {
    const n = note({ archived: true, archivedAt: t('2027-01-01T09:00'), reminder: { start: t('2027-01-02T10:00'), at: t('2027-01-02T10:00'), repeat: 'none' } });
    expect(settle(n, t('2027-01-02T09:59'))).toBeNull();
    const s = settle(n, t('2027-01-02T10:00'))!;
    expect(s.archived).toBe(false);
    expect(s.archivedAt).toBeNull();
    expect(s.firedAt).toBe(t('2027-01-02T10:00'));
    expect(s.reminder).toBeNull();
  });
  it('앱이 며칠 꺼져 있었어도 다음에 열 때 나온다', () => {
    const n = note({ archived: true, archivedAt: t('2027-01-01T09:00'), reminder: { start: t('2027-01-02T10:00'), at: t('2027-01-02T10:00'), repeat: 'none' } });
    expect(settle(n, t('2027-01-09T10:00'))!.archived).toBe(false);
  });
  it('울린 뒤에 다시 보관한 메모는 그대로 둔다', () => {
    const n = note({ archived: true, archivedAt: t('2027-01-02T10:05'), reminder: { start: t('2027-01-02T10:00'), at: t('2027-01-02T10:00'), repeat: 'none' } });
    expect(settle(n, t('2027-01-02T10:06'))!.archived).toBe(true);
  });
  it('반복 알림은 다시 보관해도 다음 차례에 또 나온다', () => {
    const start = t('2027-01-02T10:00');
    let n = settle(note({ archived: true, archivedAt: t('2027-01-01T00:00'), reminder: { start, at: start, repeat: 'daily' } }), start)!;
    expect(n.archived).toBe(false);
    expect(n.reminder!.at).toBe(t('2027-01-03T10:00'));
    n = { ...n, archived: true, archivedAt: t('2027-01-02T12:00'), firedAt: null };
    expect(settle(n, t('2027-01-03T09:00'))).toBeNull();
    expect(settle(n, t('2027-01-03T10:00'))!.archived).toBe(false);
  });
  it('다시 알림도 Archive에서 꺼낸다', () => {
    const n = note({ archived: true, archivedAt: t('2027-01-01T00:00'), snoozeAt: t('2027-01-01T01:00') });
    const s = settle(n, t('2027-01-01T01:00'))!;
    expect([s.archived, s.snoozeAt, s.firedAt]).toEqual([false, null, t('2027-01-01T01:00')]);
  });
  it('Deleted의 메모는 울리지 않는다', () => {
    const n = note({ trashed: true, reminder: { start: 1, at: 1, repeat: 'none' } });
    expect(nextDue(n)).toBeNull();
    expect(settle(n, 5)).toBeNull();
  });
});

/** 정답표의 시각을 숫자로 바꾼다 */
const at = (r: object): Rule => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'skip' || k === 'extra' ? (v as string[]).map(t) : v]));
const all = (r: Reminder, n: number) => {
  const out: string[] = [];
  for (let x: number | null = r.at; x !== null && out.length < n; x = nextAfter(r, x)) out.push(new Date(x).toLocaleString('sv').slice(5, 16));
  return out;
};

describe('반복 계산', () => {
  /** dateutil로 따로 만든 정답표. 안드로이드의 Repeats도 같은 표로 검사한다. */
  it.each(table)('$name', ({ start, repeat, rule, after, next }) => {
    const r = { start: t(start), repeat: repeat as Repeat, rule: at(rule) };
    let x: number | null = t(after);
    for (const want of next) {
      x = nextAfter(r, x!);
      expect(x).toBe(want && t(want));
    }
  });
  it('오래 밀린 반복도 마지막 차례와 다음 차례를 바르게 찾는다', () => {
    const start = t('2026-01-01T07:00');
    const s = settle(note({ reminder: { start, at: start, repeat: 'weekly' } }), t('2027-03-10T12:00'))!;
    expect(s.firedAt! <= t('2027-03-10T12:00')).toBe(true);
    expect(s.reminder!.at > t('2027-03-10T12:00')).toBe(true);
    expect(s.reminder!.at - s.firedAt!).toBe(7 * 86400_000);
  });
});

describe('반복 알림 옮기기', () => {
  const now = t('2026-12-24T12:00');
  const weekly = makeReminder(t('2026-12-28T09:00'), 'weekly', undefined, now)!;
  it('이번만 옮기면 나머지는 그대로다', () => {
    const r = moveOnce(weekly, t('2027-01-04T09:00'), t('2027-01-06T09:00'), now);
    expect(all(r, 4)).toEqual(['12-28 09:00', '01-06 09:00', '01-11 09:00', '01-18 09:00']);
    // 옮긴 것을 다시 옮긴다
    const again = moveOnce(r, t('2027-01-06T09:00'), t('2027-01-07T09:00'), now);
    expect(all(again, 3)).toEqual(['12-28 09:00', '01-07 09:00', '01-11 09:00']);
    // 원래 자리로 되돌려도 한 번만 울린다
    expect(all(moveOnce(again, t('2027-01-07T09:00'), t('2027-01-04T09:00'), now), 3)).toEqual(['12-28 09:00', '01-04 09:00', '01-11 09:00']);
  });
  it('다음에 울릴 것을 옮기면 울릴 시각도 바뀌고, 지나간 기록은 치운다', () => {
    const r = moveOnce(weekly, t('2026-12-28T09:00'), t('2026-12-26T09:00'), now);
    expect(r.at).toBe(t('2026-12-26T09:00'));
    const s = settle(note({ reminder: r }), t('2027-01-04T10:00'))!;
    expect(s.firedAt).toBe(t('2027-01-04T09:00'));
    expect(s.reminder).toEqual({ start: weekly.start, repeat: 'weekly', at: t('2027-01-11T09:00') });
  });
  it('이후 모두 옮기면 그 앞의 것은 정한 날에 울린다', () => {
    expect(all(moveRest(weekly, t('2027-01-11T09:00'), t('2027-01-13T09:00'), now), 5)).toEqual(['12-28 09:00', '01-04 09:00', '01-13 09:00', '01-20 09:00', '01-27 09:00']);
    const days = makeReminder(t('2026-12-28T09:00'), 'weekly', { days: [1, 4] }, now)!;
    expect(all(moveRest(days, t('2026-12-31T09:00'), t('2027-01-01T09:00'), now), 4)).toEqual(['12-28 09:00', '01-01 09:00', '01-04 09:00', '01-08 09:00']);
  });
  it('매월 몇째 요일과 마지막 날도 옮긴 날에 맞춘다', () => {
    const third = makeReminder(t('2027-01-01T09:00'), 'monthly', { nth: { n: 3, day: 2 } }, now)!;
    expect(moveRest(third, t('2027-01-19T09:00'), t('2027-01-14T09:00'), now).rule).toEqual({ nth: { n: 2, day: 4 } });
    const last = makeReminder(t('2027-01-01T09:00'), 'monthly', { last: true }, now)!;
    expect(all(moveRest(last, t('2027-01-31T09:00'), t('2027-01-25T09:00'), now), 2)).toEqual(['01-25 09:00', '02-25 09:00']);
  });
  it('횟수를 정한 반복은 남은 횟수만큼만 울린다', () => {
    const r = makeReminder(t('2026-12-28T09:00'), 'weekly', { count: 4 }, now)!;
    expect(all(moveRest(r, t('2027-01-11T09:00'), t('2027-01-12T09:00'), now), 9)).toEqual(['12-28 09:00', '01-04 09:00', '01-12 09:00', '01-19 09:00']);
  });
  it('앞으로 울릴 때가 없으면 만들지 않는다', () => {
    expect(makeReminder(t('2026-12-01T09:00'), 'none', undefined, now)).toBeNull();
    expect(makeReminder(t('2026-12-01T09:00'), 'weekly', { count: 2 }, now)).toBeNull();
    expect(makeReminder(t('2026-12-01T09:00'), 'weekly', undefined, now)!.at).toBe(t('2026-12-29T09:00'));
  });
});

describe('반복을 글로 적기', () => {
  const s = t('2026-12-24T09:00');
  const cases: [Repeat, Rule | undefined, string][] = [
    ['daily', undefined, '매일'],
    ['daily', { every: 3 }, '3일마다'],
    ['weekly', { days: [1, 3, 5] }, '매주 월·수·금'],
    ['weekly', { every: 2, days: [1] }, '2주마다 월요일'],
    ['weekly', { days: [1, 2, 3, 4, 5], count: 5 }, '매주 평일 · 5번'],
    ['monthly', { nth: { n: 3, day: 2 } }, '매월 셋째 화요일'],
    ['monthly', { nth: { n: -1, day: 5 } }, '매월 마지막 금요일'],
    ['monthly', { last: true, early: true }, '매월 마지막 날 · 주말이면 금요일'],
    ['monthly', { every: 6, last: true, until: '2027-12-31' }, '6개월마다 마지막 날 · 2027-12-31까지']
  ];
  it.each(cases)('%s %j', (repeat, rule, text) => {
    expect(repeatLabel({ start: s, repeat, rule }, true)).toBe(text);
    const back = parseRepeat(text)!;
    expect(back.repeat).toBe(repeat);
    expect(back.rule ?? {}).toEqual(rule ?? {});
  });
  it('느슨하게 적은 것도 읽고, 모르는 말은 모른다고 한다', () => {
    expect(parseRepeat('')).toEqual({ repeat: 'none' });
    expect(parseRepeat('매주 월요일, 수요일')).toEqual({ repeat: 'weekly', rule: { days: [1, 3] } });
    expect(parseRepeat('매달 마지막 주 금요일')).toEqual({ repeat: 'monthly', rule: { nth: { n: -1, day: 5 } } });
    expect(parseRepeat('매월 말일')).toEqual({ repeat: 'monthly', rule: { last: true } });
    expect(parseRepeat('보름달이 뜰 때')).toBeUndefined();
  });
});

describe('숫자로 알림 때 적기', () => {
  const now = new Date(2026, 11, 24, 10).getTime();
  const read = (s: string) => { const w = readWhen(s, '2026-12-30', '09:00', now); return w && `${w.date} ${w.time}${w.whole ? '!' : ''}`; };
  it('열 자리면 연도부터 분까지 다 적은 것이다', () => {
    expect(read('2612251300')).toBe('2026-12-25 13:00!');
    expect(read('202612251300')).toBe('2026-12-25 13:00!');
    expect(read('2026-12-25 13:00')).toBe('2026-12-25 13:00!');
    expect(read('26.12.25 13:00')).toBe('2026-12-25 13:00!');
  });
  it('덜 적으면 나머지는 고른 날과 시각을 쓴다', () => {
    expect([read('1745'), read('930'), read('9'), read('14')]).toEqual(['2026-12-30 17:45', '2026-12-30 09:30', '2026-12-30 09:00', '2026-12-30 14:00']);
    expect([read('261225'), read('20261225')]).toEqual(['2026-12-25 09:00', '2026-12-25 09:00']);
    expect([read('12251300'), read('01051300')]).toEqual(['2026-12-25 13:00', '2027-01-05 13:00']);
  });
  it('있을 수 없는 날이나 시각, 적는 중인 네 자리 연도는 받지 않는다', () => {
    expect([read('2602301300'), read('2612252400'), read('2612251360'), read('2613011300'), read('2026122513'), read('26122'), read('')]).toEqual([null, null, null, null, null, null, null]);
  });
});
