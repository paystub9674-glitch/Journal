import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileRec, Rec, Version } from '../src/core/db';
import { newNote } from '../src/core/model';

/* 고른 폴더만 연 화면이 쓰는 메모리 저장소. 브라우저의 저장소와 똑같이 움직여야 한다 */
type Db = typeof import('../src/core/db');
async function load(memory: boolean): Promise<Db & { idb: IDBFactory }> {
  vi.resetModules();
  const idb = (globalThis.indexedDB = new IDBFactory());
  const db = await import('../src/core/db');
  if (memory) await db.goMemory();
  await db.db();
  return { ...db, idb };
}
let [real, ram]: (Db & { idb: IDBFactory })[] = [];
beforeEach(async () => {
  real = await load(false);
  ram = await load(true);
});
const rec = (id: string, title: string, dirty = false): Rec => ({ id, note: newNote({ id, title, createdAt: 1, updatedAt: 1, editedAt: 1 }), base: null, rev: null, dirty });
/** 둘에 차례로 시키므로 적은 때는 조금 다를 수 있다 */
const everything = async (d: Db) => {
  const files = await Promise.all(['f0', 'f1', 'f2', 'f3'].map((x) => d.getFile(x)));
  return {
    notes: (await d.allRecs()).sort((a, b) => (a.id < b.id ? -1 : 1)), kv: await d.kvAll('k'), versions: await d.versionsOf(), wiki: await d.allWiki(),
    files: await Promise.all(files.map(async (f) => f && { ...f, blob: await f.blob.text(), at: 0, usedAt: 0 })), pending: (await d.pendingFileIds()).sort()
  };
};

describe('메모리 저장소', () => {
  it('같은 일을 시키면 브라우저의 저장소와 같은 것이 남는다', async () => {
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    type Job = (d: Db) => Promise<unknown>;
    const jobs: Job[] = [];
    for (let i = 0; i < 400; i++) {
      const [id, t, k] = [`n${rand(12)}`, `제목 ${i}`, rand(12)];
      const f: FileRec = { id: `f${rand(4)}`, blob: new Blob([t]), uploaded: rand(2) === 0 } as FileRec;
      const v: Version = { key: `${id}/${String(rand(5))}`, note: id, saved: i, at: i } as unknown as Version;
      const some: Job[] = [
        (d) => d.putRecs([rec(id, t, rand(2) === 0)]),
        (d) => d.updateRec(id, (r) => (r ? { ...r, note: { ...r.note, title: `${r.note.title}+` } } : undefined)),
        (d) => d.updateRec(id, () => null),
        (d) => d.addRecs([rec(id, t)]),
        (d) => d.editRecs([id, 'n1'], (r) => ({ ...r, dirty: !r.dirty })),
        (d) => d.kvSet(`k${id}`, { a: [t] }),
        (d) => d.kvDrop(`k${id}`),
        (d) => d.kvUpdate<number[]>('klist', [], (x) => [...x, i]),
        (d) => d.putFile(f),
        (d) => d.dropFile(f.id),
        (d) => d.markFilesPending((x) => x === f.id),
        (d) => d.editVersions([v], [`${id}/3`])
      ];
      jobs.push(some[k]);
    }
    // rand를 부르는 차례가 같도록 일은 미리 만들어 두고 둘에 똑같이 시킨다
    for (const [i, j] of jobs.entries()) {
      const s = seed;
      const a = await j(real);
      seed = s;
      const b = await j(ram);
      if (a !== undefined && !(a instanceof Blob)) expect(JSON.stringify(b), `${i}번째`).toBe(JSON.stringify(a));
    }
    const [a, b] = [await everything(real), await everything(ram)];
    expect(a.notes.length).toBeGreaterThan(3);
    expect(b).toEqual(a);
    expect(ram.inMemory()).toBe(true);
    expect((await ram.idb.databases()).length).toBe(0);
  });

  it('읽고 고쳐 쓰는 사이에 다른 일이 끼어들지 못한다', async () => {
    await ram.putRecs([rec('a', '')]);
    await Promise.all(Array.from({ length: 200 }, (_, i) => (i % 2
      ? ram.kvUpdate<number>('kn', 0, (x) => x + 1)
      : ram.updateRec('a', (r) => ({ ...r!, note: { ...r!.note, title: `${r!.note.title}x` } })))));
    expect(await ram.kvGet('kn')).toBe(100);
    expect((await ram.getRec('a'))!.note.title).toHaveLength(100);
  });

  it('꺼낸 것이나 넣은 것을 고쳐도 둔 것은 그대로다', async () => {
    const mine = { list: [1] };
    await ram.kvSet('kx', mine);
    mine.list.push(2);
    (await ram.kvGet<typeof mine>('kx'))!.list.push(3);
    expect(await ram.kvGet('kx')).toEqual({ list: [1] });
  });

  it('한 일이 잘못되어도 다음 일을 막지 않는다', async () => {
    await expect(ram.kvUpdate('ke', 0, () => { throw new Error('뜻밖'); })).rejects.toThrow('뜻밖');
    await ram.kvSet('ke', 5);
    expect(await ram.kvGet('ke')).toBe(5);
  });

  it('브라우저에 있던 것을 지우고 메모리로 옮겨 가며, 비우면 메모리도 빈다', async () => {
    const d = await load(false);
    await d.putRecs([rec('a', '남으면 안 되는 글')]);
    expect((await d.idb.databases()).length).toBe(1);
    await d.goMemory();
    expect((await d.idb.databases()).length).toBe(0);
    expect(await d.allRecs()).toEqual([]);
    await d.putRecs([rec('b', '메모리에만')]);
    await d.wipe();
    expect(await d.allRecs()).toEqual([]);
    expect(d.inMemory()).toBe(true);
  });
});
