import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpare } from '../src/core/keys';
import { newNote, type Note } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

/* 이미 쓰던 메모를 암호화한 폴더로 옮기는 일. 무작위로 겹치는 것은 many.test.ts에서 본다. */
const SPARE = newSpare();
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
const seal = async (d: Device) => { await d.store.prepareSafe(app, SPARE); await d.store.startSafe(); };
const plain = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/') && !/^\/journal\/(claude|alerts)\//.test(k)).sort();
const FENCED = ['/journal/files', '/journal/history', '/journal/notes', '/journal/where.json'];
/** 메모 하나를 옛 버전이 올린 것처럼 둔다 */
const old = (n: Note) => mock.put(`/Journal/notes/${n.id}.json`, JSON.stringify(n));

describe('암호화한 폴더로 옮기기', () => {
  it('모두 암호화해 옮기고 원래 파일을 지운다. 다른 기기는 복구 열쇠를 넣으면 그대로 이어진다', async () => {
    const pc = await device('집 PC');
    const phone = await device('휴대폰');
    const a = await pc.store.addNote({ title: '회의', content: doc('비밀 이야기') });
    await pc.store.attach(a.id, new Blob(['그림 자료']), 'a.txt');
    await pc.store.addNote({ title: '장보기' });
    await pc.store.addFolder('비밀 폴더', null);
    await pc.store.syncNow();
    await phone.store.syncNow();
    expect(phone.titles()).toEqual(['장보기', '회의']);
    // 휴대폰은 올리지 못한 글을 가지고 있다
    mock.state.cut = () => 'before';
    await phone.store.setTitle(phone.find('장보기').id, '장보기 두부');
    mock.state.cut = undefined;

    await seal(pc);
    expect(pc.s().sync.status).toBe('idle');
    expect(pc.s().safe).toMatchObject({ on: true, lite: false, need: null, next: false, step: null, root: SAFE });
    expect(plain()).toEqual(FENCED);
    for (const [k, f] of mock.files) if (k.startsWith('/앱/')) expect(f.data.toString().includes('비밀') || k.includes('비밀'), k).toBe(false);

    await phone.store.syncNow();
    expect(phone.s().sync.status).toBe('locked');
    expect(phone.titles()).toEqual(['장보기 두부', '회의']);
    expect(await phone.store.openSafe(newSpare())).toBe(false);
    expect(await phone.store.openSafe(SPARE)).toBe(true);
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
    await pc.store.prepareSafe(app, SPARE);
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
    expect(await phone.store.openSafe(SPARE)).toBe(true);
    expect(phone.titles()).toEqual(pc.titles());
    expect(phone.titles()).toHaveLength(30);
  }, 60_000);

  it('그만두면 원래대로 돌아가고 다른 기기도 다시 동기화한다', async () => {
    const pc = await device();
    const phone = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await pc.store.prepareSafe(app, SPARE);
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

  /** 사람이 /Journal에 둔 것 */
  const OWN: [string, string][] = [['/Journal/인계/글.md', '인계'], ['/Journal/견적서.pdf', '견적'], ['/Journal/calendar/휴가.pdf', '휴가'], ['/Journal/log/옛 기록.txt', '기록']];
  const own = () => OWN.filter(([p, t]) => mock.files.get(p.toLowerCase())?.data.toString() !== t).map(([p]) => p);
  const KEPT = [...FENCED, ...OWN.map(([p]) => p.toLowerCase())].sort();
  const sealedOf = (name: string) => mock.files.get(`${SAFE}/${name}`.toLowerCase());

  it('사람이 둔 파일은 암호화하기 전에 두었든 뒤에 두었든 옮기지도 지우지도 않는다', async () => {
    for (const before of [true, false]) {
      mock.reset();
      if (before) for (const [p, t] of OWN) mock.put(p, t);
      const pc = await device();
      const a = await pc.store.addNote({ title: '가', content: doc('처음') });
      await pc.store.syncNow();
      const was = pc.s().notes[0];
      await seal(pc);
      if (!before) for (const [p, t] of OWN) mock.put(p, t);
      for (let i = 0; i < 3; i++) await pc.store.syncNow();
      expect(own()).toEqual([]);
      expect(plain()).toEqual(KEPT);
      // 모르는 파일이 있어도 다 치운 것으로 보고, 동기화마다 다시 살피지 않는다
      expect(pc.s().safe.left).toBe(false);
      expect(await pc.db.kvGet('plainLeft')).toBe(false);
      expect([...mock.files.keys()].some((k) => k.startsWith(SAFE.toLowerCase()) && /글\.md|견적서|휴가|옛 기록/.test(k))).toBe(false);
      // 옛 버전이 늦게 올린 것은 전처럼 합친다. notes에 둔 다른 파일은 사본을 남기고 치운다
      for (const f of ['notes', 'files', 'history']) mock.removePath(`/Journal/${f}`);
      old({ ...was, content: doc('처음 그리고 회사에서'), text: '처음 그리고 회사에서', updatedAt: Date.now() });
      mock.put('/Journal/notes/할 일.txt', '우유');
      for (let i = 0; i < 2; i++) await pc.store.syncNow();
      expect(pc.s().notes.find((n) => n.id === a.id)!.text).toBe('처음 그리고 회사에서');
      expect(sealedOf('notes/할 일.txt')).toBeTruthy();
      expect(plain()).toEqual(KEPT);
      expect(own()).toEqual([]);
      // 암호화를 꺼도 그대로다
      await pc.store.startUndo();
      await pc.store.syncNow();
      expect(pc.s().safe.on).toBe(false);
      expect(own()).toEqual([]);
      expect(mock.files.get('/journal/notes/할 일.txt')!.data.toString()).toBe('우유');
      expect([...mock.files.keys()].filter((k) => k.startsWith(`${SAFE.toLowerCase()}/`))).toEqual([]);
    }
  }, 60_000);

  it('그만두거나 암호화한 폴더에 둔 파일도 그대로 있다', async () => {
    for (const [p, t] of OWN) mock.put(p, t);
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await pc.store.prepareSafe(app, SPARE);
    // 9.0에서 옮기다 말았으면 사람이 둔 파일도 옮긴 것으로 적혀 있다
    await pc.db.kvSet('safeDone', { '/journal/견적서.pdf': ['1', '2'] });
    mock.state.cut = (url: string) => (url.includes('finish_batch') ? 'before' : null);
    await expect(pc.store.startSafe()).rejects.toThrow();
    mock.state.cut = undefined;
    await pc.store.stopSafe();
    await pc.store.syncNow();
    expect(own()).toEqual([]);
    mock.put(`${SAFE}/내 사진.jpg`, '사진');
    await seal(pc);
    await pc.store.syncNow();
    await pc.store.startUndo();
    await pc.store.syncNow();
    expect(own()).toEqual([]);
    expect([...mock.files.keys()].filter((k) => k.startsWith(`${SAFE.toLowerCase()}/`))).toEqual([`${SAFE}/내 사진.jpg`.toLowerCase()]);
    expect(await pc.db.kvGet('sealedLeft')).toBeNull();
  }, 60_000);

  it('9.0이 감싸 옮긴 사람의 파일은 암호화를 끌 때 풀어서 돌려놓는다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await seal(pc);
    const { keysOf, seal: wrap } = await import('../src/core/safe');
    const { fromB64 } = await import('../src/core/vault');
    const k = keysOf(fromB64((await pc.db.kvGet<{ raw: string }>('safe'))!.raw));
    for (const [p, name, t] of [['인계/Read Me.md', '인계', '인계 글'], ['견적서.pdf', '견적서.pdf', '감싼 견적']]) mock.put(`${SAFE}/${p}`, Buffer.from(await (await wrap(k, name, t)).arrayBuffer()));
    // 그 자리에 다른 것을 새로 두었으면 둘 다 남긴다
    mock.put('/Journal/견적서.pdf', '새 견적');
    await pc.store.startUndo();
    await pc.store.syncNow();
    const mine = [...mock.files.entries()].filter(([p]) => /인계|견적서/.test(p)).map(([p, f]) => [p, f.data.toString()]);
    expect(mine.filter(([p]) => p.startsWith('/journal/')).map(([, t]) => t).sort()).toEqual(['감싼 견적', '새 견적', '인계 글']);
    expect(mine).toHaveLength(3);
    expect(mock.files.get('/journal/견적서.pdf')!.data.toString()).toBe('새 견적');
  }, 60_000);

  it('스케치의 블록 서랍도 암호화해 옮기고, 옮기는 사이에 다른 기기에서 담은 것도 합친다', async () => {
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
    expect(await phone.store.openSafe(SPARE)).toBe(true);
    await phone.store.syncNow();
    expect((await (await import('../src/core/symbols')).loadSymbols()).list.map((s) => s.id)).toEqual(['a', 'b']);
  }, 60_000);

  it('Full Dropbox로 만든 앱이나 다른 계정이면 시작하지 않는다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await expect(pc.store.prepareSafe({ ...app, account: 'dbid:other' }, SPARE)).rejects.toThrow(/다른 계정/);
    await expect(pc.store.prepareSafe({ ...auth, appKey: 'SAFE' }, SPARE)).rejects.toThrow(/App folder/);
    expect(pc.s().safe.next).toBe(false);
    expect([...mock.files.keys()].some((k) => k.endsWith('vault.json'))).toBe(false);
  }, 60_000);

  it('복구 열쇠를 새로 만들면 새것으로만 열리고, 연결을 끊었다 이어도 다시 묻는다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await seal(pc);
    const spare = newSpare();
    await pc.store.renewSafe(spare);
    await pc.store.disconnect();
    expect(pc.s().safe.on).toBe(false);
    await pc.store.connect(auth);
    expect(pc.s().sync.status).toBe('locked');
    expect(pc.titles()).toEqual(['가']);
    expect(await pc.store.openSafe(SPARE)).toBe(false);
    expect(await pc.store.openSafe(spare.toLowerCase())).toBe(true);
    expect(pc.s().sync.status).toBe('idle');
    expect(pc.titles()).toEqual(['가']);
  }, 60_000);

  it('원래 파일을 지우지 못했으면 다 지웠다고 하지 않고, 다음 동기화에서 마저 지운다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    await pc.store.prepareSafe(app, SPARE);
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
