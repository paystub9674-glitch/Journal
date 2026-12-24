import { describe, expect, it } from 'vitest';
import { newNote } from '../src/core/model';
import { nextAfter, nextDue, occurrence, settle } from '../src/core/reminders';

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

describe('반복 계산', () => {
  it('매월 31일은 짧은 달에 말일로 맞추고 원래 날짜로 돌아온다', () => {
    const s = t('2027-01-31T08:00');
    expect(occurrence(s, 'monthly', 1)).toBe(t('2027-02-28T08:00'));
    expect(occurrence(s, 'monthly', 2)).toBe(t('2027-03-31T08:00'));
    expect(nextAfter({ start: s, repeat: 'monthly' }, t('2027-02-28T08:00'))).toBe(t('2027-03-31T08:00'));
  });
  it('2월 29일 매년 알림', () => {
    const s = t('2028-02-29T08:00');
    expect(occurrence(s, 'yearly', 1)).toBe(t('2029-02-28T08:00'));
    expect(occurrence(s, 'yearly', 4)).toBe(t('2032-02-29T08:00'));
  });
  it('오래 밀린 반복도 마지막 차례와 다음 차례를 바르게 찾는다', () => {
    const start = t('2026-01-01T07:00');
    const s = settle(note({ reminder: { start, at: start, repeat: 'weekly' } }), t('2027-03-10T12:00'))!;
    expect(s.firedAt! <= t('2027-03-10T12:00')).toBe(true);
    expect(s.reminder!.at > t('2027-03-10T12:00')).toBe(true);
    expect(s.reminder!.at - s.firedAt!).toBe(7 * 86400_000);
  });
});
