import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const quick = new Map<string, string>();
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  quick.clear();
  // draft.ts는 Object.keys로 훑으므로 값이 그대로 드러나는 가짜를 쓴다
  const store = new Proxy({} as Record<string, unknown>, {
    get: (_, k) => ({ getItem: (x: string) => quick.get(x) ?? null, setItem: (x: string, v: string) => void quick.set(x, v), removeItem: (x: string) => void quick.delete(x) })[k as string],
    ownKeys: () => [...quick.keys()],
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true })
  });
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('location', { reload: vi.fn() });
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('document', { addEventListener: () => {} });
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.useFakeTimers({ toFake: ['setInterval'] });
});

/** 창을 새로 연 것처럼 모듈을 다시 읽는다. 저장소는 그대로다. */
async function tab() {
  vi.resetModules();
  const [db, lock, draft] = [await import('../src/core/db'), await import('../src/core/lock'), await import('../src/core/draft')];
  return { ...db, ...lock, ...draft };
}
const rec = (id: string, text: string) => ({ id, note: { id, title: '비밀 회의', text } as never, base: null, rev: null, dirty: true });
/** 저장소에 적힌 그대로 */
async function raw() {
  const { openDB } = await import('idb');
  const d = await openDB('journal');
  const out: string[] = [];
  for (const s of d.objectStoreNames) {
    for (const [i, v] of (await d.getAll(s)).entries()) {
      const key = (await d.getAllKeys(s))[i];
      if (key === 'lock') continue;
      const body = s === 'files' ? await (v.blob as Blob).text() : '';
      out.push(`${s}/${key as string} ${JSON.stringify(v)} ${body}`);
    }
  }
  d.close();
  return [...out, ...quick.values()].join('\n');
}
const PW = '긴 암호 12345';
async function fill(t: Awaited<ReturnType<typeof tab>>) {
  await t.putRecs([rec('a', '비밀 본문'), rec('b', '비밀 둘째')]);
  await t.kvSet('auth', { refresh: '비밀 토큰' });
  await t.kvSet('empty', null);
  await t.putWiki({ key: 'w', path: 'W', rev: '1', text: '비밀 위키' });
  await t.editVersions([{ key: 'a/1', note: 'a', saved: 1, edited: 1, files: false, uploaded: false, body: { title: '비밀 옛 제목' } as never }]);
  await t.putFile({ id: 'f.txt', blob: new Blob(['비밀 파일'], { type: 'text/plain' }), uploaded: false });
  await t.editFeed('c', (r) => ({ ...r, text: '비밀 일정' }));
  t.keepDraft('a', () => ({ id: 'a', title: '비밀 초안', at: 5 }));
  await vi.waitFor(async () => expect(await t.kvGet('typing:a')).toBeTruthy());
}
async function same(t: Awaited<ReturnType<typeof tab>>) {
  expect((await t.allRecs()).map((r) => r.note.text)).toEqual(['비밀 본문', '비밀 둘째']);
  expect((await t.getRec('b'))!.note.title).toBe('비밀 회의');
  expect(await t.kvGet('auth')).toEqual({ refresh: '비밀 토큰' });
  expect(await t.kvGet('empty')).toBeNull();
  expect((await t.allWiki())[0].text).toBe('비밀 위키');
  expect((await t.versionsOf('a'))[0].body!.title).toBe('비밀 옛 제목');
  const f = (await t.getFile('f.txt'))!;
  expect([await f.blob.text(), f.blob.type, f.uploaded]).toEqual(['비밀 파일', 'text/plain', false]);
  expect((await t.allFeeds())[0].text).toBe('비밀 일정');
  expect(await t.allDrafts()).toEqual([{ id: 'a', title: '비밀 초안', at: 5 }]);
}

describe('브라우저 잠금', () => {
  it('켜면 이미 있던 것까지 모두 암호화하고, 암호로만 다시 연다', async () => {
    let t = await tab();
    await fill(t);
    expect(await raw()).toContain('비밀');
    await t.turnOn(PW, 15);
    await same(t);
    expect(await raw()).not.toContain('비밀');

    t = await tab();
    expect(await t.loadLock()).toMatchObject({ idle: 15, done: true });
    expect(await t.openLock('틀린 암호 12345')).toBe(false);
    await expect(t.allRecs()).rejects.toThrow('잠겨');
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());
    expect(await t.openLock(PW)).toBe(true);
    await same(t);
  });

  it('잠근 뒤에 쓰는 것도 암호화한다', async () => {
    const t = await tab();
    await t.turnOn(PW, 15);
    await fill(t);
    await same(t);
    await t.updateRec('a', (r) => ({ ...r!, note: { ...r!.note, text: '비밀 고침' } }));
    await t.kvUpdate<string[]>('list', [], (l) => [...l, '비밀 하나']);
    await t.kvUpdate<string[]>('list', [], (l) => [...l, '비밀 둘']);
    await t.markVersion('a/1');
    await t.markFilesPending();
    expect((await t.getRec('a'))!.note.text).toBe('비밀 고침');
    expect(await t.kvGet('list')).toEqual(['비밀 하나', '비밀 둘']);
    expect((await t.versionsOf())[0].uploaded).toBe(true);
    expect(await t.pendingFileIds()).toEqual(['f.txt']);
    expect([await t.hasFile('f.txt'), await t.hasFile('none')]).toEqual([true, false]);
    expect(await raw()).not.toContain('비밀');
  });

  it('도중에 꺼져도 읽을 수 있고, 다음에 열 때 나머지를 암호화한다', async () => {
    let t = await tab();
    await fill(t);
    await t.turnOn(PW, 15);
    // 반쯤 하다 꺼진 상태: 끝났다는 표시가 없고 감싸지 않은 것이 섞여 있다
    await t.writeLock({ ...(await t.readLock<object>()), done: false });
    const { openDB } = await import('idb');
    const d = await openDB('journal');
    await d.put('notes', rec('b', '비밀 둘째'));
    await d.put('files', { id: 'f.txt', blob: new Blob(['비밀 파일'], { type: 'text/plain' }), uploaded: false });
    d.close();
    t = await tab();
    await t.loadLock();
    await t.openLock(PW);
    await same(t);
    await vi.waitFor(async () => expect(await t.readLock()).toMatchObject({ done: true }), 5000);
    expect(await raw()).not.toContain('비밀');
    await same(t);
  });

  it('암호를 바꾸고, 끄면 원래대로 돌아온다', async () => {
    let t = await tab();
    await fill(t);
    await t.turnOn(PW, 15);
    expect(await t.changeLock('틀림', '새 암호 67890')).toBe(false);
    expect(await t.changeLock(PW, '새 암호 67890')).toBe(true);
    await t.setIdle(5);
    t = await tab();
    await t.loadLock();
    expect(await t.openLock(PW)).toBe(false);
    expect(await t.openLock('새 암호 67890')).toBe(true);
    expect(t.webLock()!.idle).toBe(5);
    expect(await t.turnOff(PW)).toBe(false);
    expect(await t.turnOff('새 암호 67890')).toBe(true);
    await same(t);
    t = await tab();
    expect(await t.loadLock()).toBeNull();
    await same(t);
    expect(await raw()).toContain('비밀 본문');
  });

  it('암호를 잊으면 모두 지우고 처음부터 쓴다', async () => {
    let t = await tab();
    await fill(t);
    await t.turnOn(PW, 15);
    await t.forget();
    t = await tab();
    expect(await t.loadLock()).toBeNull();
    expect(await t.allRecs()).toEqual([]);
    expect(await t.allDrafts()).toEqual([]);
  });

  it('QR로 로그인한 기기는 암호 없이 열리되, 글을 그대로 적지는 않는다', async () => {
    let t = await tab();
    await fill(t);
    await t.shelter();
    expect(await raw()).not.toMatch(/비밀/);
    await same(t);
    t = await tab();
    expect(await t.loadLock()).toBeNull();
    await same(t);
    await t.putRecs([rec('c', '비밀 셋째')]);
    expect(await raw()).not.toMatch(/비밀/);
  });

  it('그 기기에 브라우저 잠금을 켰다 꺼도 글이 그대로 적히지 않는다', async () => {
    let t = await tab();
    await fill(t);
    await t.shelter();
    await t.turnOn(PW, 15);
    t = await tab();
    expect(await t.loadLock()).toBeTruthy();
    expect(await t.openLock('틀린 암호 1234')).toBe(false);
    expect(await t.openLock(PW)).toBe(true);
    await same(t);
    expect(await t.turnOff(PW)).toBe(true);
    expect(await raw()).not.toMatch(/비밀/);
    t = await tab();
    expect(await t.loadLock()).toBeNull();
    await same(t);
  });

  it('로그인하면서 암호를 정하면 푸는 열쇠를 한 번도 그대로 적지 않는다', async () => {
    let t = await tab();
    const { IDBObjectStore } = globalThis as unknown as { IDBObjectStore: { prototype: { put: (...a: unknown[]) => unknown } } };
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    await t.shelter(PW);
    await fill(t);
    const wrote = put.mock.calls.map((c) => JSON.stringify(c)).join('\n');
    put.mockRestore();
    expect(wrote).toContain('wrapped');
    expect(wrote).not.toMatch(/"self"|비밀/);
    t = await tab();
    expect(await t.loadLock()).toMatchObject({ idle: 60, done: true, kept: true });
    expect(await t.openLock(PW)).toBe(true);
    await same(t);
    // 다시 로그인하며 다른 암호를 주어도 이미 있는 잠금을 바꾸지 않는다
    await t.shelter('다른 암호 1234');
    expect(await t.openLock(PW)).toBe(true);
  });

  it('잠금을 켜 둔 브라우저에서 로그인하면, 나중에 잠금을 꺼도 글이 그대로 적히지 않는다', async () => {
    let t = await tab();
    await fill(t);
    await t.turnOn(PW, 15);
    await t.shelter();
    expect(await t.turnOff(PW)).toBe(true);
    expect(await raw()).not.toMatch(/비밀/);
    t = await tab();
    expect(await t.loadLock()).toBeNull();
    await same(t);
  });
});
