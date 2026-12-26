import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpare } from '../src/core/keys';
import { newNote, type Note } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

/* 이미 쓰던 메모를 암호화한 폴더로 옮기는 일. 무작위로 겹치는 것은 many.test.ts에서 본다. */
const PASS = '고양이 세 마리';
const SAFE = '/앱/Journal Safe';
const auth = { appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' };
const app = { appKey: 'SAFE', refreshToken: 'refresh-app', account: 'dbid:test' };
let mock: Awaited<ReturnType<typeof startMock>>;
beforeAll(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const slow = crypto.subtle.deriveKey.bind(crypto.subtle);
  crypto.subtle.deriveKey = ((a: Pbkdf2Params, ...x: [CryptoKey, AesKeyGenParams, boolean, KeyUsage[]]) => slow({ ...a, iterations: 1 }, ...x)) as typeof crypto.subtle.deriveKey;
});
beforeEach(async () => {
  mock = await startMock();
  mock.state.box = SAFE;
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  return () => {
    vi.unstubAllGlobals();
    return mock.close();
  };
});
afterAll(() => vi.unstubAllEnvs());

async function device(name = '') {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const store = await import('../src/core/store');
  await db.db();
  if (name) await store.setDeviceName(name);
  await store.connect(auth);
  const s = store.getState;
  return { db, store, s, titles: () => s().notes.map((n) => n.title).sort(), find: (t: string) => s().notes.find((n) => n.title === t)! };
}
type Device = Awaited<ReturnType<typeof device>>;
const doc = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
const seal = async (d: Device) => { await d.store.prepareSafe(app, PASS, newSpare()); await d.store.startSafe(); };
const plain = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/') && !/^\/journal\/(claude|alerts)\//.test(k)).sort();
const FENCED = ['/journal/files', '/journal/history', '/journal/notes', '/journal/where.json'];
/** 메모 하나를 옛 버전이 올린 것처럼 둔다 */
const old = (n: Note) => mock.put(`/Journal/notes/${n.id}.json`, JSON.stringify(n));

describe('암호화한 폴더로 옮기기', () => {
  it('모두 암호화해 옮기고 원래 파일을 지운다. 다른 기기는 암호를 넣으면 그대로 이어진다', async () => {
    const pc = await device('집 PC');
    const phone = await device('휴대폰');
    const a = await pc.store.addNote({ title: '회의', content: doc('비밀 이야기') });
    await pc.store.attach(a.id, new Blob(['그림 자료']), 'a.txt');
    await pc.store.addNote({ title: '장보기' });
    await pc.store.addFolder('비밀 폴더');
    await pc.store.syncNow();
    await phone.store.syncNow();
    expect(phone.titles()).toEqual(['장보기', '회의']);
    // 휴대폰은 올리지 못한 글을 가지고 있다
    mock.state.cut = () => 'before';
    await phone.store.setTitle(phone.find('장보기').id, '장보기 두부');
    mock.state.cut = undefined;

    await seal(pc);
    expect(pc.s().sync.status).toBe('idle');
    expect(pc.s().safe).toMatchObject({ on: true, work: false, need: null, next: false, step: null, key: 'SAFE', root: SAFE });
    expect(plain()).toEqual(FENCED);
    for (const [k, f] of mock.files) if (k.startsWith('/앱/')) expect(f.data.toString().includes('비밀') || k.includes('비밀'), k).toBe(false);

    await phone.store.syncNow();
    expect(phone.s().sync.status).toBe('locked');
    expect(phone.titles()).toEqual(['장보기 두부', '회의']);
    expect(await phone.store.openSafe('틀린 암호입니다')).toBe(false);
    expect(await phone.store.openSafe(PASS)).toBe(true);
    await pc.store.syncNow();
    for (const d of [pc, phone]) {
      expect(d.s().sync.status).toBe('idle');
      expect(d.titles()).toEqual(['장보기 두부', '회의']);
      expect(d.s().meta.folders.map((f) => f.name)).toContain('비밀 폴더');
    }
    expect(await (await phone.store.readAttachment(phone.find('회의').attachments[0])).text()).toBe('그림 자료');
    // 다시 받지 않는다: 기기마다 판 번호를 옮겨 적었다
    mock.calls.length = 0;
    await pc.store.syncNow();
    await phone.store.syncNow();
    expect(mock.calls.filter((c: string) => c.includes('upload')).length).toBe(0);
    expect(plain()).toEqual(FENCED);
  }, 60_000);

  it('도중에 끊겨도 원래 파일이 그대로이고, 다시 누르면 남은 것부터 이어서 한다', async () => {
    const pc = await device();
    for (let i = 0; i < 30; i++) await pc.store.addNote({ title: `메모 ${i}` });
    await pc.store.syncNow();
    const before = plain().filter((k) => k.includes('/notes/'));
    await pc.store.prepareSafe(app, PASS, newSpare());
    let n = 0;
    mock.state.cut = (url: string) => (url.includes('download') && ++n > 40 ? 'before' : null);
    await expect(pc.store.startSafe()).rejects.toThrow();
    mock.state.cut = undefined;
    expect(pc.s().safe).toMatchObject({ on: false, next: true, step: null });
    expect(plain().filter((k) => k.includes('/notes/'))).toEqual(before);
    // 옮기다 만 동안에도 이 기기는 원래 자리에서 계속 동기화한다
    await pc.store.setTitle(pc.find('메모 3').id, '도중에 고친 메모');
    await pc.store.syncNow();
    expect(pc.s().sync.status).toBe('idle');
    await pc.store.startSafe();
    expect(plain()).toEqual(FENCED);
    expect(pc.titles()).toContain('도중에 고친 메모');
    const phone = await device();
    expect(phone.s().sync.status).toBe('locked');
    expect(await phone.store.openSafe(PASS)).toBe(true);
    expect(phone.titles()).toEqual(pc.titles());
    expect(phone.titles()).toHaveLength(30);
  }, 60_000);

  it('그만두면 원래대로 돌아가고 다른 기기도 다시 동기화한다', async () => {
    const pc = await device();
    const phone = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await pc.store.prepareSafe(app, PASS, newSpare());
    mock.state.cut = (url: string) => (url.includes('finish_batch') ? 'before' : null);
    await expect(pc.store.startSafe()).rejects.toThrow();
    mock.state.cut = undefined;
    await phone.store.addNote({ title: '나' });
    await phone.store.syncNow();
    expect(phone.s().sync.status).toBe('wait');
    await pc.store.stopSafe();
    expect(pc.s().safe.next).toBe(false);
    await phone.store.syncNow();
    await pc.store.syncNow();
    for (const d of [pc, phone]) { expect(d.s().sync.status).toBe('idle'); expect(d.titles()).toEqual(['가', '나']); }
    // 다시 하면 처음부터 새로 만든다
    await seal(pc);
    expect(plain()).toEqual(FENCED);
  }, 60_000);

  it('옛 버전이 늦게 올린 글도 합치고, 암호화하지 않은 파일은 치운다', async () => {
    const pc = await device();
    const [a, b] = [await pc.store.addNote({ title: '함께', content: doc('처음') }), await pc.store.addNote({ title: '지울 것' })];
    await pc.store.syncNow();
    const was = pc.s().notes.find((n) => n.id === a.id)!;
    const gone = pc.s().notes.find((n) => n.id === b.id)!;
    await seal(pc);
    await pc.store.setColor([a.id], 'blue');
    await pc.store.setTrashed([b.id], true);
    await pc.store.deleteForever([b.id]);
    await pc.store.syncNow();
    // 울타리를 지우고 옛 버전이 올렸다
    for (const f of ['notes', 'files', 'history']) mock.removePath(`/Journal/${f}`);
    old({ ...was, content: doc('처음 그리고 회사에서'), text: '처음 그리고 회사에서', updatedAt: Date.now() });
    old(gone);
    old(newNote({ title: '옛 버전에서 새로 쓴 것' }));
    mock.put('/Journal/files/z.png', '그림');
    mock.put('/Journal/gone.json', JSON.stringify({ v: 1, gone: { [a.id]: { id: a.id, at: Date.now() + 1000 } } }));
    await pc.store.syncNow();
    await pc.store.syncNow();
    expect(pc.titles()).toEqual(['옛 버전에서 새로 쓴 것', '함께']);
    expect(pc.find('함께')).toMatchObject({ color: 'blue', text: '처음 그리고 회사에서' });
    expect(plain()).toEqual(FENCED);
    expect(mock.files.has('/앱/journal safe/files/z.png')).toBe(true);
  }, 60_000);

  it('스케치의 기호 서랍도 암호화해 옮기고, 옮기는 사이에 다른 기기에서 담은 것도 합친다', async () => {
    const FILE = '/journal/symbols.json';
    const item = (id: string, n: string, at: number) => ({ id, k: 'mine', n, w: 10, h: 10, l: [[0, 0, 10, 10]], at });
    const pc = await device();
    const pcSyms = await import('../src/core/symbols');
    await pcSyms.putSymbols([item('a', '비밀 책상', 1)] as never);
    await pc.store.syncNow();
    expect(mock.files.has(FILE)).toBe(true);
    await seal(pc);
    expect(pc.s().sync.status).toBe('idle');
    expect(plain()).toEqual(FENCED);
    const sealed = mock.files.get(`${SAFE}/symbols.json`.toLowerCase())!;
    expect(sealed.data.toString().includes('책상')).toBe(false);
    // 다시 올리지 않는다
    mock.calls.length = 0;
    await pc.store.syncNow();
    expect(mock.calls.filter((c: string) => c.includes('upload')).length).toBe(0);
    // 암호화를 모르는 동안 담은 것이 옛 자리에 올라왔다
    mock.put('/Journal/symbols.json', JSON.stringify([item('b', '늦은 의자', 2)]));
    await pc.store.syncNow();
    await pc.store.syncNow();
    expect(plain()).toEqual(FENCED);
    expect((await pcSyms.loadSymbols()).list.map((s) => s.id)).toEqual(['a', 'b']);

    const phone = await device();
    expect(await phone.store.openSafe(PASS)).toBe(true);
    await phone.store.syncNow();
    expect((await (await import('../src/core/symbols')).loadSymbols()).list.map((s) => s.id)).toEqual(['a', 'b']);
  }, 60_000);

  it('Full Dropbox로 만든 앱이나 다른 계정이면 시작하지 않는다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await expect(pc.store.prepareSafe({ ...app, account: 'dbid:other' }, PASS, newSpare())).rejects.toThrow(/다른 계정/);
    await expect(pc.store.prepareSafe({ ...auth, appKey: 'SAFE' }, PASS, newSpare())).rejects.toThrow(/App folder/);
    expect(pc.s().safe.next).toBe(false);
    expect([...mock.files.keys()].some((k) => k.endsWith('vault.json'))).toBe(false);
  }, 60_000);

  it('암호를 바꾸면 새 암호로만 열리고, 연결을 끊었다 이어도 암호를 다시 묻는다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await seal(pc);
    const spare = newSpare();
    await pc.store.renewSafe({ password: '새 암호 여덟자리' });
    await pc.store.renewSafe({ spare });
    await pc.store.disconnect();
    expect(pc.s().safe.on).toBe(false);
    await pc.store.connect(auth);
    expect(pc.s().sync.status).toBe('locked');
    expect(pc.titles()).toEqual(['가']);
    expect(await pc.store.openSafe(PASS)).toBe(false);
    expect(await pc.store.openSafe(spare.toLowerCase())).toBe(true);
    expect(pc.s().sync.status).toBe('idle');
    expect(pc.titles()).toEqual(['가']);
  }, 60_000);

  it('회사 PC는 암호화한 폴더만 보고, 일기와 가계부를 숨기고, 다른 폴더로는 다시 잇지 않는다', async () => {
    const pc = await device('집 PC');
    const n = await pc.store.addNote({ title: '회의', content: doc('비밀 이야기') });
    await pc.store.addNote({ title: '오늘', diary: '2026-12-25' });
    await seal(pc);
    const work = await (async () => {
      vi.resetModules();
      // 시험의 기기들은 한 프로그램 안에 있어, 회사 PC가 잠근 소식을 다른 기기가 자기 창의 소식으로 받지 않게 한다
      vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} addEventListener() {} });
      vi.stubGlobal('localStorage', {});
      globalThis.indexedDB = new IDBFactory();
      const [db, store] = [await import('../src/core/db'), await import('../src/core/store')];
      await db.db();
      return { db, store, s: store.getState };
    })();
    // 드롭박스 전체를 보는 연결은 받지 않는다
    await expect(work.store.connectWork(auth, PASS)).rejects.toThrow(/App folder/);
    expect(await work.store.connectWork(app, '틀린 암호입니다')).toBe(false);
    expect(work.s().auth).toBeNull();
    expect(await work.store.connectWork(app, PASS)).toBe(true);
    await work.store.syncNow();
    expect(work.s().safe).toMatchObject({ on: true, work: true });
    expect(work.s().notes.map((x) => x.title).sort()).toEqual(['오늘', '회의']);
    expect(work.s().shown.map((x) => x.title)).toEqual(['회의']);
    // 회사 PC에서 쓴 것도 암호화한 폴더에만 올라가고 집에서 보인다
    await work.store.setTitle(n.id, '회의록');
    await work.store.addNote({ title: '회사에서' });
    await work.store.syncNow();
    expect(plain()).toEqual(FENCED);
    await pc.store.syncNow();
    expect(pc.titles()).toEqual(['오늘', '회사에서', '회의록']);
    // 다른 계정의 폴더에 섞이지 않는다
    const vault = mock.files.get('/앱/journal safe/vault.json')!;
    mock.put(`${SAFE}/vault.json`, JSON.stringify({ ...JSON.parse(vault.data.toString()), id: 'other' }));
    await expect(work.store.relinkWork(app)).rejects.toThrow(/다른 폴더/);
    expect(work.s().notes).toHaveLength(3);
  }, 60_000);

  it('원래 파일을 지우지 못했으면 다 지웠다고 하지 않고, 다음 동기화에서 마저 지운다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await pc.store.prepareSafe(app, PASS, newSpare());
    mock.state.cut = (url: string) => (/delete/.test(url) ? 'before' : undefined);
    await pc.store.startSafe();
    expect(pc.s().safe).toMatchObject({ on: true, left: true });
    expect(plain().some((k) => k.startsWith('/journal/notes/'))).toBe(true);
    mock.state.cut = undefined;
    await pc.store.syncNow();
    expect(pc.s().safe.left).toBe(false);
    expect(plain()).toEqual(FENCED);
    expect(pc.titles()).toEqual(['가']);
  }, 60_000);

  it('Claude에게 보이지 않게 한 메모는 암호화하지 않는 사본에서 곧바로 빠진다', async () => {
    const pc = await device();
    const [a] = [await pc.store.addNote({ title: '감출 메모', content: doc('감출 내용') }), await pc.store.addNote({ title: '보일 메모', content: doc('보일 내용') })];
    await seal(pc);
    const copy = () => [...mock.files.entries()].filter(([k]) => k.startsWith('/journal/claude/')).map(([, f]) => f.data.toString()).join('\n');
    await pc.store.syncNow();
    expect(copy()).toContain('감출 내용');
    await pc.store.setUnseen([a.id], true);
    await pc.store.syncNow();
    expect(copy()).toContain('보일 내용');
    expect(copy()).not.toMatch(/감출/);
  }, 60_000);

  it('버전이 적히지 않은 옛 기기를 알아볼 수 있게 기기마다 버전을 남긴다', async () => {
    mock.put('/Journal/log/old.json', JSON.stringify({ v: 1, device: 'old', name: '옛 휴대폰', list: [] }));
    const pc = await device('집 PC');
    const l = await pc.store.safeDevices();
    expect(l.map((x) => [x.name, x.app]).sort()).toEqual([['옛 휴대폰', undefined], ['집 PC', __APP__]]);
    expect(l.every((x) => (x.seen ?? 0) > Date.now() - 60_000)).toBe(true);
  });
});
