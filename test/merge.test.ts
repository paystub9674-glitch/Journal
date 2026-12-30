// 두 기기의 메모를 합치는 규칙 가운데, 답을 받지 못했거나 지운 뒤에 다시 만난 경우
import { describe, expect, it } from 'vitest';
import { mergeMeta, mergeNote, sameMeta } from '../src/core/merge';
import { emptyMeta, newNote, type Meta, type Note } from '../src/core/model';

const doc = (t: string): Note['content'] => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
const note = (t: string, at: number, more: Partial<Note> = {}): Note => ({ ...newNote({ id: 'n', title: t, content: doc(t), text: t }), createdAt: 1, editedAt: at, updatedAt: at, ...more });

describe('올렸다는 답을 받지 못한 글', () => {
  const base = note('처음', 1);
  const mine = note('고친 글', 2);
  it('다른 기기가 그 글을 보고 버렸으면 되살리지 않는다', () => {
    const bin = { ...mine, trashed: true, trashedAt: 3, updatedAt: 3 };
    const { note: n, loser } = mergeNote(base, mine, bin, true);
    expect(n.trashed).toBe(true);
    expect(loser).toBeNull();
  });
  it('올린 뒤에 더 고친 글이 있으면 되살린다', () => {
    const bin = { ...mine, trashed: true, trashedAt: 3, updatedAt: 3 };
    const more = note('더 고친 글', 4);
    const { note: n } = mergeNote(base, more, bin, true);
    expect(n.trashed).toBe(false);
    expect(n.title).toBe('더 고친 글');
  });
  it('내가 올린 것이 아니면 전처럼 고친 글을 살린다', () => {
    const bin = { ...base, trashed: true, trashedAt: 3, updatedAt: 3 };
    expect(mergeNote(base, mine, bin).note).toMatchObject({ trashed: false, title: '고친 글' });
  });
});

describe('다른 기기가 보고 지운 글', () => {
  const base = note('처음', 1);
  const seen = note('지운 글', 2);
  const risen = note('되살린 글', 5);
  it('그 뒤에 살아난 글과 겨루지 않고, 사본도 남기지 않는다', () => {
    const { note: n, loser } = mergeNote(base, seen, risen, false, true);
    expect(n.title).toBe('되살린 글');
    expect(loser).toBeNull();
  });
  it('지운 기기가 보지 못한 글이면 사본으로 남긴다', () => {
    expect(mergeNote(base, seen, risen).loser?.title).toBe('지운 글');
  });
});

describe('폴더 목록', () => {
  const meta = (m: Partial<Meta> & Record<string, unknown>): Meta => ({ ...emptyMeta(), ...m });
  it('더 새로운 앱이 적은 모르는 칸을 잃지 않는다', () => {
    const m = mergeMeta(meta({}), meta({ future: { a: 1 } })) as Meta & { future?: unknown };
    expect(m.future).toEqual({ a: 1 });
    // 모르는 칸 때문에 끝없이 다시 올리지도 않는다
    expect(sameMeta(m, meta({}))).toBe(true);
  });
  it('마지막으로 백업한 때는 새것이 이기고, 앞서간 시계는 버린다', () => {
    const now = Date.now();
    for (const [a, b] of [[now - 5, now - 9], [now - 9, now - 5], [now - 5, undefined], [undefined, now - 5], [now + 9e9, now - 5]]) expect(mergeMeta(meta({ backup: a }), meta({ backup: b })).backup).toBe(now - 5);
    expect(sameMeta(meta({ backup: now }), meta({}))).toBe(false);
  });
  it('메일을 받는 폴더는 나중에 고친 쪽이 이긴다', () => {
    const box = (updatedAt: number, off?: boolean) => ({ root: '/앱/Journal Mail', file: 'id:1', updatedAt, ...(off && { off }) });
    expect(mergeMeta(meta({ mail: box(1) }), meta({ mail: box(2, true) })).mail).toEqual(box(2, true));
    expect(mergeMeta(meta({ mail: box(3) }), meta({ mail: box(2, true) })).mail).toEqual(box(3));
    expect(mergeMeta(meta({}), meta({ mail: box(1) })).mail).toEqual(box(1));
    expect(sameMeta(meta({ mail: box(1) }), meta({}))).toBe(false);
  });
  it('같은 폴더를 두 기기에서 고치면 나중 것이 이긴다', () => {
    const f = (name: string, updatedAt: number) => ({ id: 'f', name, parentId: null, updatedAt });
    expect(mergeMeta(meta({ folders: [f('가', 1)] }), meta({ folders: [f('나', 2)] })).folders).toEqual([f('나', 2)]);
    expect(mergeMeta(meta({ folders: [f('가', 3)] }), meta({ folders: [f('나', 2)] })).folders).toEqual([f('가', 3)]);
  });
});
