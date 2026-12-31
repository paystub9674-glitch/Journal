import { describe, expect, it } from 'vitest';
import type { Line, Log } from '../src/core/log';
import { missingOf } from '../src/core/missing';
import { newNote, type Note } from '../src/core/model';

const NOW = Date.UTC(2026, 11, 31);
const DAY = 86_400_000;
const note = (id: string, p: Partial<Note> = {}): Note => ({ ...newNote(), id, title: id, text: '글', createdAt: NOW - 90 * DAY, editedAt: NOW - 90 * DAY, updatedAt: NOW - 90 * DAY, ...p });
const line = (id: string, what: Line['what'], days: number, why?: string): Line => ({ at: NOW - days * DAY, id, what, title: id, ...(why ? { why } : {}) });
const log = (device: string, name: string, list: Line[]): Log => ({ device, name, list });
const look = (p: Partial<Parameters<typeof missingOf>[0]>) => missingOf({ notes: [], logs: [], dead: [], lost: [], held: [], ...p }, NOW);

describe('사라진 메모 한눈에 보기', () => {
  it('눈앞에서 없어진 까닭을 가리지 않고 새것부터 모은다', () => {
    const got = look({
      notes: [note('있는 것'), note('버린 것', { trashed: true, trashedAt: NOW - 2 * DAY }), note('보관한 것', { archived: true, archivedAt: NOW - DAY })],
      logs: [log('a', '휴대폰', [line('버린 것', 'trash', 2, '메뉴에서'), line('보관한 것', 'move', 1), line('지운 것', 'erase', 3)])],
      dead: [{ id: '지운 것', at: NOW - 3 * DAY, by: 'a' }]
    });
    expect(got.map((m) => [m.id, m.fate, m.by])).toEqual([['보관한 것', 'away', '휴대폰'], ['버린 것', 'trash', '휴대폰'], ['지운 것', 'gone', '휴대폰']]);
    expect(got[1].why).toBe('메뉴에서');
  });
  it('다른 기기 때문에 없어졌으면 그 기기의 이름을 적는다', () => {
    const got = look({ logs: [log('a', '휴대폰', [line('x', 'gone', 1, 'by:b')]), log('b', '회사 PC', [line('x', 'erase', 1.1)])], lost: [{ id: 'x', note: note('x', { text: '남은 글' }), at: NOW - DAY }] });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ by: '회사 PC', why: '', fate: 'gone' });
    expect(got[0].note?.text).toBe('남은 글');
  });
  it('까닭 없이 없어져 묻고 있는 메모가 맨 위에 온다', () => {
    const got = look({ notes: [note('a', { trashed: true, trashedAt: NOW }), note('b')], held: ['b'] });
    expect(got.map((m) => [m.id, !!m.asked])).toEqual([['b', true], ['a', false]]);
  });
  it('30일이 지난 것, 되살린 것, 쓴 기록만 있는 것은 빼놓는다', () => {
    const got = look({
      notes: [note('되살린 것'), note('옛것', { archived: true, archivedAt: NOW - 40 * DAY })],
      logs: [log('a', '휴대폰', [line('되살린 것', 'erase', 2), line('되살린 것', 'back', 1), line('아직 못 받은 것', 'new', 1), line('오래전 것', 'erase', 31)])]
    });
    expect(got).toEqual([]);
  });
  it('열었다가 그냥 닫은 빈 메모는 보여 주지 않는다', () => {
    expect(look({ dead: [{ id: '빈 메모', at: NOW - DAY, by: 'a' }], lost: [{ id: '빈 사본', note: note('빈 사본', { title: '', text: '' }), at: NOW - DAY }] })).toEqual([]);
  });
});
