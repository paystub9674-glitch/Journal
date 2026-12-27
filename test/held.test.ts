import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newNote } from '../src/core/model';
import type { Rec } from '../src/core/db';

/* 한 번 읽은 메모를 들고 있어도, 다른 탭이 고친 것까지 언제나 저장소와 같은 것을 돌려주는지 본다 */
type Tab = typeof import('../src/core/db');
/** 같은 저장소를 쓰는 다른 탭 */
const tab = async (): Promise<Tab> => { vi.resetModules(); const d = await import('../src/core/db'); await d.db(); return d; };
const rec = (title: string): Rec => { const n = newNote({ title }); return { id: n.id, note: n, base: null, rev: null, dirty: true }; };
const names = async (t: Tab) => (await t.allRecs()).map((r) => r.note.title).sort();
const retitle = (t: Tab, r: Rec, title: string) => t.updateRec(r.id, (x) => x && { ...x, note: { ...x.note, title } });
/** 저장소에서 통째로 꺼낸 횟수 */
const reads = () => { const s = vi.spyOn(IDBObjectStore.prototype, 'getAll'); return () => s.mock.contexts.filter((c) => (c as IDBObjectStore).name === 'notes').length; };

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); vi.restoreAllMocks(); });

describe('들고 있는 메모', () => {
  it('바뀐 것이 없으면 다시 꺼내지 않고, 같은 것을 돌려준다', async () => {
    const t = await tab();
    await t.putRecs([rec('가'), rec('나')]);
    const n = reads();
    const [a, b] = [await t.allRecs(), await t.allRecs()];
    expect(n()).toBe(1);
    expect(a.every((x, i) => x === b[i])).toBe(true);
    // 받은 목록을 뒤섞거나 비워도 다음에 받는 것은 그대로다
    a.length = 0;
    expect(await t.allRecs()).toHaveLength(2);
  });
  it('내가 고치거나 더하거나 지운 것이 바로 보이고, 나머지는 그대로다', async () => {
    const t = await tab();
    const [a, b] = [rec('가'), rec('나')];
    await t.putRecs([a, b]);
    const was = await t.allRecs();
    const n = reads();
    await retitle(t, a, '가2');
    await t.addRecs([rec('다'), { ...b, note: { ...b.note, title: '덮으면 안 됨' } }]);
    expect(await names(t)).toEqual(['가2', '나', '다']);
    await t.updateRec(b.id, () => null);
    await t.editRecs([a.id], (r) => ({ ...r, dirty: false }));
    const now = await t.allRecs();
    expect(now.map((r) => [r.note.title, r.dirty]).sort()).toEqual([['가2', false], ['다', true]]);
    expect(n()).toBe(0);
    expect(was).toHaveLength(2);
  });
  it('다른 탭이 고친 것도 바로 보인다. 그 메모만 다시 읽는다', async () => {
    const t = await tab();
    const all = Array.from({ length: 30 }, (_, i) => rec(`메모 ${i}`));
    await t.putRecs(all);
    await t.allRecs();
    const other = await tab();
    await retitle(other, all[3], '다른 탭이 고침');
    await other.updateRec(all[4].id, () => null);
    const mine = rec('다른 탭이 더함');
    await other.putRecs([mine]);
    const n = reads();
    const got = await names(t);
    expect(got).toHaveLength(30);
    expect([got.includes('다른 탭이 고침'), got.includes('메모 4'), got.includes('다른 탭이 더함')]).toEqual([true, false, true]);
    // 두 탭이 번갈아 고쳐도 서로 놓치지 않는다
    for (let i = 0; i < 12; i++) await retitle(i % 2 ? t : other, all[5], `번갈아 ${i}`);
    expect([await names(t), await names(other)].map((l) => l.includes('번갈아 11'))).toEqual([true, true]);
    expect(await names(t)).toEqual(await names(other));
    expect(n()).toBeLessThanOrEqual(1);
  });
  it('놓친 것이 너무 많으면 처음부터 다시 읽는다', async () => {
    const t = await tab();
    const a = rec('가');
    await t.putRecs([a]);
    await t.allRecs();
    const other = await tab();
    for (let i = 0; i < 60; i++) await retitle(other, a, `가 ${i}`);
    await other.putRecs(Array.from({ length: 300 }, (_, i) => rec(`많이 ${i}`)));
    expect(await names(t)).toHaveLength(301);
    expect((await names(t)).includes('가 59')).toBe(true);
  });
  it('저장소를 비우고 다시 써도 옛것을 돌려주지 않는다', async () => {
    const t = await tab();
    await t.putRecs([rec('옛것')]);
    await t.allRecs();
    const d = await t.db();
    await d.clear('notes'); await d.clear('turns');
    await t.putRecs([rec('새것')]);
    expect(await names(t)).toEqual(['새것']);
  });
  it('적다가 실패하면 들고 있는 것도 바뀌지 않는다', async () => {
    const t = await tab();
    const a = rec('가');
    await t.putRecs([a]);
    await t.allRecs();
    await expect(t.updateRec(a.id, (r) => ({ ...r!, note: { ...r!.note, title: '못 적음', content: (() => {}) as never } }))).rejects.toThrow();
    expect(await names(t)).toEqual(['가']);
    await retitle(t, a, '다시 적음');
    expect(await names(t)).toEqual(['다시 적음']);
  });
});
