import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNote, type Note } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

/* 지웠다는 기록 없이 메모가 없어지면 하나라도 멈추고 묻는다 */
let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  return () => mock.close();
});
beforeAll(() => vi.useRealTimers());
afterAll(() => vi.unstubAllEnvs());

async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const sync = await import('../src/core/sync');
  const goneMod = await import('../src/core/gone');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: '' });
  return {
    db, sync, dbx,
    run: () => sync.syncOnce(dbx),
    add: (n: Note) => db.updateRec(n.id, () => ({ id: n.id, note: n, base: null, rev: null, dirty: true })),
    edit: (id: string, p: Partial<Note>) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: Date.now() }, dirty: true }),
    count: async () => (await db.allRecs()).length,
    held: async () => (await sync.loadHeld())?.ids.length ?? 0,
    lost: async () => (await goneMod.allLost()).length,
    /** 완전히 지우기 */
    bury: async (id: string) => { const n = (await db.getRec(id))!.note; await goneMod.bury(id, n); }
  };
}
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });
const make = (count: number, p: Partial<Note> = {}) => Array.from({ length: count }, (_, i) => newNote({ title: `메모 ${i}`, content: text(`글 ${i}`), text: `글 ${i}`, ...p }));
const path = (n: Note) => `/journal/notes/${n.id}.json`;
const onServer = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).length;
type Dev = Awaited<ReturnType<typeof device>>;
/** 두 기기에 같은 메모를 둔다 */
async function both(notes: Note[]): Promise<[Dev, Dev]> {
  const pc = await device();
  const phone = await device();
  for (const n of notes) await pc.add(n);
  await pc.run();
  await phone.run();
  await pc.run();
  return [pc, phone];
}
const wipe = async (d: Dev, l: Note[]) => { for (const n of l) await d.dbx.remove(path(n)); };

describe('메모가 기록 없이 없어졌을 때', () => {
  it('하나만 없어져도 지우지 않고 묻는다', async () => {
    const notes = make(25);
    const [pc] = await both(notes);
    await wipe(pc, notes.slice(0, 1));
    await pc.run();
    expect([await pc.count(), await pc.held(), await pc.lost()]).toEqual([25, 1, 0]);
    // 묻는 사이에 더 없어지면 함께 묻는다
    await wipe(pc, notes.slice(1, 12));
    await pc.run();
    expect([await pc.count(), await pc.held(), await pc.lost()]).toEqual([25, 12, 0]);
  });

  it('올리려다 파일이 없는 것을 알아도, 글을 고치지 않았으면 지우지 않고 묻는다', async () => {
    const notes = make(8);
    const [pc] = await both(notes);
    // 목록을 받은 뒤, 고정한 것을 올리기 전에 파일이 없어진다. 하나씩 올릴 때와 묶어서 올릴 때를 모두 본다
    for (const [from, to] of [[0, 1], [1, 7]]) {
      const part = notes.slice(from, to);
      for (const n of part) await pc.edit(n.id, { pinned: true });
      const real = globalThis.fetch;
      let done = false;
      globalThis.fetch = async (u, o) => {
        if (!done && /upload/.test(u as string)) { done = true; for (const n of part) mock.removePath(path(n)); }
        return real(u, o);
      };
      await pc.run();
      globalThis.fetch = real;
      expect([done, await pc.count(), await pc.lost(), await pc.held()]).toEqual([true, 8, 0, to]);
    }
    await pc.sync.answerHeld('keep');
    await pc.run();
    await pc.run();
    expect([await pc.held(), await pc.count(), onServer()]).toEqual([0, 8, 8]);
    expect((await pc.db.getRec(notes[0].id))?.note.pinned).toBe(true);
  });

  it('묻는 동안 다른 메모는 계속 동기화하고, 프로그램이 바꾼 것으로는 다시 올리지 않는다', async () => {
    const notes = make(15);
    const [pc, phone] = await both(notes);
    await wipe(pc, notes.slice(0, 12));
    await pc.run();
    await pc.edit(notes[0].id, { autoKeywords: ['가벽'] });
    const more = newNote({ title: '새 메모', content: text('새 글'), text: '새 글' });
    await pc.add(more);
    await phone.edit(notes[14].id, { content: text('휴대폰에서 고침'), text: '휴대폰에서 고침', editedAt: Date.now() });
    await phone.run();
    await pc.run();
    await pc.run();
    expect(onServer()).toBe(4);
    expect((await pc.db.getRec(notes[14].id))?.note.text).toBe('휴대폰에서 고침');
    expect([await pc.count(), await pc.held(), await phone.held()]).toEqual([16, 12, 12]);
    // 사람이 고친 글은 묻지 않고 살린다
    await pc.edit(notes[1].id, { content: text('살릴 글'), text: '살릴 글', editedAt: Date.now() });
    await pc.run();
    await pc.run();
    expect([onServer(), await pc.held()]).toEqual([5, 11]);
  });

  it('남기기로 하면 모두 다시 올리고, 다른 기기에서도 더 묻지 않는다', async () => {
    const notes = make(14);
    const [pc, phone] = await both(notes);
    await wipe(pc, notes);
    await phone.run();
    await pc.run();
    expect([await pc.held(), await phone.held(), onServer()]).toEqual([14, 14, 0]);
    await pc.sync.answerHeld('keep');
    await pc.run();
    expect([await pc.held(), await pc.count(), onServer()]).toEqual([0, 14, 14]);
    await phone.run();
    await pc.run();
    await phone.run();
    expect([await phone.held(), await phone.count(), await pc.count(), onServer()]).toEqual([0, 14, 14, 14]);
    expect((await pc.db.allRecs()).every((r) => !r.dirty && r.rev)).toBe(true);
  });

  it('지우기로 하면 되찾을 수 있게 남겨 두고 지우며, 다른 기기는 다시 묻지 않는다', async () => {
    const notes = make(14);
    const [pc, phone] = await both(notes);
    await wipe(pc, notes.slice(0, 12));
    await phone.run();
    await pc.run();
    await pc.sync.answerHeld('drop');
    await pc.run();
    expect([await pc.held(), await pc.count(), await pc.lost()]).toEqual([0, 2, 12]);
    await phone.run();
    expect([await phone.held(), await phone.count(), onServer()]).toEqual([0, 2, 2]);
  });

  it('완전히 지우기와 보관 기간이 지나 비운 것은 묻지 않는다', async () => {
    const notes = make(15, { trashed: true, trashedAt: Date.now() });
    const [pc, phone] = await both(notes);
    for (const n of notes) await phone.bury(n.id);
    await phone.run();
    await pc.run();
    expect([await pc.held(), await pc.count(), onServer()]).toEqual([0, 0, 0]);
    // Deleted로 옮기자마자, 그것을 동기화하기 전에 완전히 지운 것도 같다
    const more = make(13);
    for (const n of more) await phone.add(n);
    await phone.run();
    await pc.run();
    expect(await pc.count()).toBe(13);
    for (const n of more) await phone.bury(n.id);
    await phone.run();
    await pc.run();
    expect([await pc.held(), await pc.count(), onServer()]).toEqual([0, 0, 0]);
  });

  it('전체 목록을 다시 받을 때 없어진 것도 묻고, 답은 껐다 켜도 이어진다', async () => {
    const notes = make(14);
    const [pc] = await both(notes);
    await wipe(pc, notes.slice(0, 12));
    await pc.db.kvSet('cursor', null);
    await pc.run();
    expect([await pc.count(), await pc.held()]).toEqual([14, 12]);
    await pc.db.kvSet('cursor', null);
    await pc.run();
    expect([await pc.count(), await pc.held()]).toEqual([14, 12]);
    // 답한 뒤 끊겼다가 다시 이어도 그대로 한다
    await pc.sync.answerHeld('keep');
    const real = globalThis.fetch;
    let cut = 0;
    globalThis.fetch = (u, o) => (/restore/.test(u as string) && cut++ > 3 ? Promise.reject(new TypeError('끊김')) : real(u, o));
    await pc.run().catch(() => {});
    globalThis.fetch = real;
    expect([cut > 0, await pc.count(), onServer()]).toEqual([true, 14, 6]);
    await pc.run();
    expect([await pc.held(), await pc.count(), onServer()]).toEqual([0, 14, 14]);
  });

  it('남기기로 하면 함께 없어진 첨부도 되돌린다', async () => {
    const notes = make(12);
    const id = 'aaaaaaaa-0000-4000-8000-000000000001.png';
    notes[0].attachments = [{ id, name: '창.png', mime: 'image/png', size: 3 }];
    const pc = await device();
    await pc.db.putFile({ id, blob: new Blob(['abc']), uploaded: false });
    for (const n of notes) await pc.add(n);
    await pc.run();
    expect(mock.files.has(`/journal/files/${id}`)).toBe(true);
    await wipe(pc, notes);
    await pc.dbx.remove(`/journal/files/${id}`);
    await pc.run();
    expect(mock.files.has(`/journal/files/${id}`)).toBe(false);
    await pc.sync.answerHeld('keep');
    await pc.run();
    expect([mock.files.has(`/journal/files/${id}`), onServer()]).toEqual([true, 12]);
  });
});
