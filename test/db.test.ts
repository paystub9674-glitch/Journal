// 이 기기의 저장소가 끊기거나, 열리지 않거나, 가득 찼을 때
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNote } from '../src/core/model';

const load = async () => { vi.resetModules(); return import('../src/core/db'); };
type Db = Awaited<ReturnType<typeof load>>;
const real = () => new IDBFactory();
const fail = (p: Promise<unknown>) => p.then(() => { throw new Error('되면 안 된다'); }, (e: Error) => e);
const note = (id: string, title = id) => ({ id, note: { ...newNote(), id, title }, base: null, rev: null, dirty: true });
const blob = (s: string) => new Blob([s]);

beforeEach(() => { globalThis.indexedDB = real(); vi.stubEnv('VITE_DB_WAIT', '80'); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('연결이 끊겼을 때', () => {
  let db: Db;
  const cut = async () => (await db.db()).close();
  beforeEach(async () => {
    db = await load();
    await db.kvSet('a', 1);
    await db.putRecs([note('n1')]);
    await db.putFile({ id: 'f1', blob: blob('파일'), uploaded: true });
  });
  it('읽기와 쓰기를 하나씩 모두 이어서 한다', async () => {
    const jobs: Record<string, () => Promise<unknown>> = {
      kvGet: () => db.kvGet('a'), kvSet: () => db.kvSet('b', 2), kvSetAll: () => db.kvSetAll({ c: 3, d: 4 }), kvUpdate: () => db.kvUpdate('n', 0, (v) => v + 1),
      kvAll: () => db.kvAll('a'), kvDrop: () => db.kvDrop('d'), allRecs: () => db.allRecs(), getRec: () => db.getRec('n1'), updateRec: () => db.updateRec('n1', (r) => ({ ...r!, dirty: false })),
      addRecs: () => db.addRecs([note('n2')]), editRecs: () => db.editRecs(['n2'], (r) => ({ ...r, rev: 'x' })), putRecs: () => db.putRecs([note('n3')]),
      getFile: () => db.getFile('f1'), touchFile: () => db.touchFile('f1'), idleFiles: () => db.idleFiles(Infinity, 0), hasFile: () => db.hasFile('f1'), putFile: () => db.putFile({ id: 'f2', blob: blob('둘'), uploaded: false }),
      pendingFileIds: () => db.pendingFileIds(), markFilesPending: () => db.markFilesPending(), dropFile: () => db.dropFile('f2'),
      versionsOf: () => db.versionsOf(), markVersion: () => db.markVersion('없음'), allWiki: () => db.allWiki(), putWiki: () => db.putWiki({ key: 'w', path: 'w', rev: '1', text: '글' }), dropWiki: () => db.dropWiki('w'), clearWiki: () => db.clearWiki(),
      putDriveFile: () => db.putDriveFile({ key: 'g', rev: '1', size: 1, at: 1, blob: blob('x') }, 100), getDriveFile: () => db.getDriveFile('g'), touchDriveFile: () => db.touchDriveFile('g'), driveFiles: () => db.driveFiles(), dropDriveFile: () => db.dropDriveFile('g'), clearDrive: () => db.clearDrive(true),
      readLock: () => db.readLock(), writeLock: () => db.writeLock({ x: 1 }), dropLock: () => db.dropLock()
    };
    for (const [name, run] of Object.entries(jobs)) {
      await cut();
      await expect(run().then(() => name), name).resolves.toBe(name);
    }
    expect(await db.kvGet('n')).toBe(1);
    expect((await db.allRecs()).map((r) => [r.id, r.rev, r.dirty])).toEqual([['n1', null, false], ['n2', 'x', true], ['n3', null, true]]);
    expect(await db.pendingFileIds()).toEqual(['f1']);
  });
  it('한꺼번에 여러 일을 하다 끊겨도 모두 적히고, 한 번씩만 적힌다', async () => {
    await cut();
    await Promise.all(Array.from({ length: 30 }, () => db.kvUpdate('sum', 0, (v) => v + 1)));
    expect(await db.kvGet('sum')).toBe(30);
  });
  it('다시 열어도 안 되면 까닭을 알린다', async () => {
    await cut();
    globalThis.indexedDB = { open: () => { throw new DOMException('막힘', 'SecurityError'); } } as unknown as IDBFactory;
    const e = await fail(db.kvGet('a'));
    expect(e.name).toBe('StoreError');
    expect(e.message).toContain('열지 못했습니다');
  });
  it('쓰던 글의 초안도 이어서 적는다', async () => {
    const d = await import('../src/core/draft');
    await d.putNow('x', '하나');
    await cut();
    await d.putNow('x', '둘');
    expect(await db.kvGet('x')).toBe('둘');
  });
});

describe('열지 못했을 때', () => {
  it('한 번 못 열었어도 다음에 부르면 다시 열어 본다', async () => {
    const good = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => { throw new DOMException('Internal error', 'UnknownError'); } } as unknown as IDBFactory;
    const db = await load();
    const e = await fail(db.kvGet('a')) as Error & { why: string };
    expect([e.name, e.why, (e.cause as Error).name]).toEqual(['StoreError', 'open', 'UnknownError']);
    globalThis.indexedDB = good;
    await db.kvSet('a', 1);
    expect(await db.kvGet('a')).toBe(1);
  });
  it('답이 없으면 끝없이 기다리지 않는다', async () => {
    const good = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => Object.create(IDBRequest.prototype, { addEventListener: { value: () => {} } }) } as unknown as IDBFactory;
    const db = await load();
    expect((await fail(db.kvGet('a')) as Error & { why: string }).why).toBe('slow');
    globalThis.indexedDB = good;
    expect(await db.kvGet('a')).toBeUndefined();
  });
  it('저장소가 아예 없는 브라우저에서도 알아들을 말로 알린다', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const db = await load();
    expect((await fail(db.allRecs())).name).toBe('StoreError');
  });
  it('다른 탭에 더 새로운 판이 열려 있으면 새로 고치라고 한다', async () => {
    const { openDB } = await import('idb');
    (await openDB('journal', 99)).close();
    const db = await load();
    const e = await fail(db.kvGet('a')) as Error & { why: string };
    expect(e.why).toBe('newer');
    expect(e.message).toContain('새로 고쳐');
  });
  it('열리지 않는 저장소도 지울 수 있다', async () => {
    const db = await load();
    await db.kvSet('a', 1);
    (await db.db()).close();
    await db.wipe();
    expect(await db.kvGet('a')).toBeUndefined();
  });
});

describe('브라우저가 트랜잭션을 되돌렸을 때', () => {
  /** 화면이 뒤에서 얼어 있던 사이 되돌려진 것처럼, 적던 트랜잭션을 없던 일로 하고 그 오류를 준다 */
  const undo = async (db: Db, times: number, name = 'TimeoutError') => {
    await db.db();
    const raw = (globalThis as unknown as { IDBObjectStore: { prototype: { put: (...a: unknown[]) => unknown } } }).IDBObjectStore.prototype;
    const put = raw.put;
    let left = times;
    vi.spyOn(raw, 'put').mockImplementation(function (this: { transaction: IDBTransaction }, ...a: unknown[]) {
      if (left-- <= 0) return put.apply(this, a);
      this.transaction.abort();
      throw new DOMException('Transaction timed out due to inactivity.', name);
    });
  };
  it('한 번 더 해서 잃지 않고, 두 번 적히지도 않는다', async () => {
    for (const name of ['TimeoutError', 'AbortError']) {
      const db = await load();
      await db.kvSet('n', 1);
      await undo(db, 1, name);
      expect(await db.kvUpdate<number>('n', 0, (n) => n + 1)).toBe(2);
      vi.restoreAllMocks();
      expect(await db.kvGet('n')).toBe(2);
    }
  });
  it('또 되돌리면 알 수 있는 말로 알리고, 있던 것은 그대로다', async () => {
    const db = await load();
    await db.putRecs([note('n1', '처음')]);
    await undo(db, 9);
    const e = (await fail(db.updateRec('n1', (r) => ({ ...r!, note: { ...r!.note, title: '고침' } })))) as Error & { why?: string };
    expect([e.name, e.why]).toEqual(['StoreError', 'slow']);
    vi.restoreAllMocks();
    expect((await db.getRec('n1'))!.note.title).toBe('처음');
  });
});

describe('공간이 모자랄 때', () => {
  const full = (db: Db, times: number) => {
    let left = times;
    return db.db().then(() => {
      const raw = (globalThis as unknown as { IDBObjectStore: { prototype: { put: (...a: unknown[]) => unknown; name: string } } }).IDBObjectStore.prototype;
      const put = raw.put;
      return vi.spyOn(raw, 'put').mockImplementation(function (this: { name: string }, ...a: unknown[]) {
        if (left-- > 0) throw new DOMException('가득 참', 'QuotaExceededError');
        return put.apply(this, a);
      });
    });
  };
  it('언제든 다시 받을 수 있는 Drive 파일을 비우고 한 번 더 적는다', async () => {
    const db = await load();
    await db.putDriveFile({ key: 'g', rev: '1', size: 1, at: 1, blob: blob('x') }, 100);
    await full(db, 1);
    await db.putRecs([note('n1')]);
    expect(await db.getRec('n1')).toBeTruthy();
    expect(await db.driveFiles()).toEqual([]);
  });
  it('비울 것이 없으면 못 적었다고 알리고, 있던 것은 그대로다', async () => {
    const db = await load();
    await db.putRecs([note('n1', '처음')]);
    await full(db, 5);
    expect((await fail(db.updateRec('n1', (r) => ({ ...r!, note: { ...r!.note, title: '고침' } })))).name).toBe('QuotaExceededError');
    vi.restoreAllMocks();
    expect((await db.getRec('n1'))!.note.title).toBe('처음');
    expect((await db.allRecs()).map((r) => r.note.title)).toEqual(['처음']);
  });
});
