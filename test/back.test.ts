import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpare } from '../src/core/keys';
import { startMock } from './mock-dropbox.mjs';

/* 암호화를 끄고 원래 자리로 되돌리는 일. 무작위로 겹치는 것은 many.test.ts에서 본다. */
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
  mock.state.realRevoke = true;
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('location', { reload: vi.fn(), protocol: 'file:' });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const quick = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => quick.get(k) ?? null, setItem: (k: string, v: string) => void quick.set(k, v), removeItem: (k: string) => void quick.delete(k) });
  return () => {
    vi.unstubAllGlobals();
    return mock.close();
  };
});
afterAll(() => vi.unstubAllEnvs());

async function device(lite = false) {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const store = await import('../src/core/store');
  await db.db();
  const s = store.getState;
  if (!lite) await store.connect(auth);
  return { db, store, s, titles: () => s().notes.map((n) => n.title).sort(), find: (t: string) => s().notes.find((n) => n.title === t)! };
}
type Device = Awaited<ReturnType<typeof device>>;
const doc = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
const seal = async (d: Device) => { await d.store.prepareSafe(app, SPARE); await d.store.startSafe(); };
/** 암호화한 드롭박스를 쓰던 두 기기 */
async function pair() {
  const pc = await device();
  const a = await pc.store.addNote({ title: '회의', content: doc('비밀 이야기') });
  await pc.store.attach(a.id, new Blob(['그림 자료']), 'a.txt');
  await pc.store.addNote({ title: '장보기' });
  await pc.store.addFolder('비밀 폴더', null);
  await seal(pc);
  const phone = await device();
  expect(await phone.store.openSafe(SPARE)).toBe(true);
  return { pc, phone };
}
/** 8.7에서 QR로 모든 메모를 열어 둔 기기 */
const lite = async (from: Device) => {
  const d = await device(true);
  const safe = (await from.db.kvGet<{ raw: string; vault: never }>('safe'))!;
  await d.db.kvSetAll({ auth: app, account: app.account, root: null, safe: { raw: safe.raw, root: '', vault: safe.vault, lite: true } });
  // 새 판으로 바뀐 기기는 올릴 것이 없으면 바로 로그아웃한다. 여기에는 올리지 못한 글이 있다
  await d.store.addNote({ title: '두고 온 글' });
  mock.state.cut = (url: string) => (/upload/.test(url) ? 'before' : null);
  await (await import('../src/core/store/safe')).resafe();
  await d.store.syncNow();
  mock.state.cut = undefined;
  expect(d.s().safe.lite).toBe(true);
  return d;
};
const sealed = () => [...mock.files.keys()].filter((k) => k.startsWith(`${SAFE.toLowerCase()}/`)).sort();
const notes = () => [...mock.files.entries()].filter(([k]) => k.startsWith('/journal/notes/')).map(([, f]) => JSON.parse(f.data.toString()).title).sort();
const calm = async (...ds: Device[]) => { for (let i = 0; i < 2; i++) for (const d of ds) await d.store.syncNow(); };
/** 끄는 도중에 n번째 요청에서 끊는다 */
const cutAt = (n: number, what = '') => { let i = 0; mock.state.cut = (url: string) => (url.includes(what) && ++i >= n ? 'before' : null); };

it('암호화한 자리에서도 드롭박스에 있는 것을 확인하고 비운다', async () => {
  const { pc } = await pair();
  const [f] = pc.find('회의').attachments;
  expect(await pc.store.clearSlot('etc')).toEqual({ done: 1, left: 0 });
  expect(await pc.db.hasFile(f.id)).toBe(false);
  expect(await (await pc.store.readAttachment(f)).text()).toBe('그림 자료');
  // 드롭박스에서 사라진 것은 남긴다
  for (const k of sealed().filter((x) => x.includes('/files/'))) mock.removePath(k);
  expect(await pc.store.clearSlot('etc')).toEqual({ done: 0, left: 1 });
}, 60_000);

describe('암호화 끄기', () => {
  it('모두 풀어 원래 자리에 놓고 암호화한 폴더를 비운다. 다른 기기는 묻지 않고 그대로 이어진다', async () => {
    const { pc, phone } = await pair();
    // 휴대폰은 올리지 못한 글을 가지고 있다
    mock.state.cut = () => 'before';
    await phone.store.setTitle(phone.find('장보기').id, '장보기 두부');
    mock.state.cut = undefined;
    await pc.store.startUndo();
    expect(pc.s().sync.status).toBe('idle');
    expect(pc.s().safe).toMatchObject({ on: false, need: null, next: false, step: null, undo: null, rest: false });
    expect(sealed()).toEqual([]);
    expect(notes()).toEqual(['장보기', '회의']);
    await calm(phone, pc);
    for (const d of [pc, phone]) {
      expect(d.s().sync.status).toBe('idle');
      expect(d.s().safe.on).toBe(false);
      expect(d.titles()).toEqual(['장보기 두부', '회의']);
      expect(d.s().meta.folders.map((f) => f.name)).toContain('비밀 폴더');
    }
    expect(await (await phone.store.readAttachment(phone.find('회의').attachments[0])).text()).toBe('그림 자료');
    mock.calls.length = 0;
    await calm(pc, phone);
    expect(mock.calls.filter((c: string) => c.includes('upload'))).toEqual([]);
    expect(sealed()).toEqual([]);
    // 새 기기는 드롭박스에 로그인하기만 하면 된다
    const fresh = await device();
    expect(fresh.s().sync.status).toBe('idle');
    expect(fresh.titles()).toEqual(['장보기 두부', '회의']);
  }, 60_000);

  it('8.7에서 QR로 열어 둔 기기는 끊기지만, 드롭박스로 로그인하면 올리지 못한 글까지 이어진다', async () => {
    const { pc } = await pair();
    const work = await lite(pc);
    mock.state.cut = () => 'before';
    await work.store.addNote({ title: '회사에서 쓴 글' });
    await work.store.syncNow();
    mock.state.cut = undefined;
    await pc.store.startUndo();
    await work.store.syncNow();
    expect(work.s().sync.status).toBe('lost');
    expect(work.titles()).toEqual(['두고 온 글', '장보기', '회사에서 쓴 글', '회의']);
    await work.store.connect(auth);
    expect(work.s().safe).toMatchObject({ on: false, lite: false });
    expect(work.s().sync.status).toBe('idle');
    await calm(pc);
    expect(pc.titles()).toEqual(['두고 온 글', '장보기', '회사에서 쓴 글', '회의']);
    expect(sealed()).toEqual([]);
  }, 60_000);

  it('끄는 사이 다른 기기가 올리던 새 글이 비운 폴더에 늦게 떨어져도 잃지 않는다', async () => {
    for (const small of [true, false]) {
      const { pc, phone } = await pair();
      const d = small ? await lite(pc) : phone;
      let done = false;
      mock.state.before = async (url: string, arg: { path?: string }) => {
        if (done || !url.endsWith('/upload') || !arg?.path?.toLowerCase().startsWith(`${SAFE.toLowerCase()}/notes/`)) return;
        done = true;
        await pc.store.startUndo();
      };
      await d.store.addNote({ title: '늦게 떨어진 글', content: doc('본문') });
      await d.store.syncNow();
      mock.state.before = undefined;
      expect(done).toBe(true);
      expect(pc.s().safe.on).toBe(false);
      await d.store.syncNow();
      if (small) {
        expect(d.s().sync.status).toBe('lost');
        await d.store.connect(auth);
      }
      await calm(d, pc);
      for (const x of [d, pc]) { expect(x.s().sync.status).toBe('idle'); expect(x.titles()).toEqual(['늦게 떨어진 글', ...(small ? ['두고 온 글'] : []), '장보기', '회의']); }
      expect(sealed()).toEqual([]);
      mock.reset();
      Object.assign(mock.state, { appLost: false });
    }
  }, 60_000);

  it('스케치의 블록 서랍도 풀어서 되돌리고, 끄는 사이에 다른 기기에서 담은 것도 합친다', async () => {
    const item = (id: string, n: string, at: number) => ({ id, k: 'mine', n, w: 10, h: 10, l: [[0, 0, 10, 10]], at });
    const pc = await device();
    const pcSyms = await import('../src/core/symbols');
    await pcSyms.putSymbols([item('a', '비밀 책상', 1)] as never);
    await pc.store.addNote({ title: '회의' });
    await seal(pc);
    const phone = await device();
    const phoneSyms = await import('../src/core/symbols');
    expect(await phone.store.openSafe(SPARE)).toBe(true);
    await calm(phone);
    const ids = async (x: typeof pcSyms) => (await x.loadSymbols()).list.map((s) => s.id);
    expect(await ids(phoneSyms)).toEqual(['a']);
    // 휴대폰이 올리던 것이, PC가 마지막으로 확인한 다음 폴더를 비우기 전에 떨어진다
    let [begun, drop] = [() => {}, () => {}];
    const [asked, dropped] = [new Promise<void>((ok) => (begun = ok)), new Promise<void>((ok) => (drop = ok))];
    let late: Promise<void> | null = null;
    mock.state.before = async (url: string, arg: { path?: string }) => {
      const path = url.endsWith('/upload') ? arg?.path?.toLowerCase() : null;
      if (path === `${SAFE}/symbols.json`.toLowerCase()) { begun(); await dropped; }
      if (path === '/journal/moved.json') { drop(); await late; }
    };
    await phoneSyms.putSymbols([item('b', '늦은 의자', 2)] as never);
    late = phone.store.syncNow();
    await asked;
    await pc.store.startUndo();
    mock.state.before = undefined;
    expect(pc.s().safe.on).toBe(false);
    // 담은 기기가 다시 켜지지 않아도 남는다
    expect(await ids(pcSyms)).toEqual(['a', 'b']);
    await calm(phone, pc);
    for (const x of [pcSyms, phoneSyms]) expect(await ids(x)).toEqual(['a', 'b']);
    expect(JSON.parse(mock.files.get('/journal/symbols.json')!.data.toString()).map((x: { id: string }) => x.id)).toEqual(['a', 'b']);
    expect(sealed()).toEqual([]);
  }, 60_000);

  it('어디서 끊겨도 아무것도 잃지 않고, 다시 누르면 이어서 끝낸다', async () => {
    const { pc, phone } = await pair();
    for (let i = 0; i < 12; i++) await pc.store.addNote({ title: `메모 ${String(i).padStart(2, '0')}` });
    await calm(pc, phone);
    const all = pc.titles();
    let stops = 0;
    for (let n = 3; ; n += 4) {
      cutAt(n);
      const err = await pc.store.startUndo().then(() => null, (e: Error) => e);
      mock.state.cut = undefined;
      if (!pc.s().safe.on) break;
      expect(err).toBeTruthy();
      stops++;
      expect(sealed().filter((k) => k.includes('/notes/'))).toHaveLength(all.length);
      // 멈춘 동안에도 이 기기는 암호화한 채로 동기화한다
      await pc.store.syncNow();
      expect(pc.s().sync.status).toBe('idle');
      expect(pc.titles()).toEqual(all);
      expect(n).toBeLessThan(400);
    }
    expect(stops).toBeGreaterThan(5);
    await calm(pc, phone);
    for (const d of [pc, phone]) { expect(d.s().sync.status).toBe('idle'); expect(d.titles()).toEqual(all); expect(d.s().safe).toMatchObject({ on: false, rest: false }); }
    expect(sealed()).toEqual([]);
    expect(notes()).toEqual(all);
  }, 120_000);

  it('끄는 동안 다른 기기는 기다리고, 그만두면 전처럼 암호화한 채로 쓴다', async () => {
    const { pc, phone } = await pair();
    const work = await lite(pc);
    cutAt(1, 'upload_session/finish_batch');
    await expect(pc.store.startUndo()).rejects.toThrow();
    mock.state.cut = undefined;
    expect(pc.s().safe).toMatchObject({ on: true, undo: 'mine', step: null });
    for (const d of [phone, work]) {
      await d.store.addNote({ title: d === phone ? '휴대폰 글' : '회사 글' });
      await d.store.syncNow();
      expect(d.s().sync.status).toBe('wait');
    }
    expect(phone.s().safe.undo).toBe('other');
    await expect(phone.store.startUndo()).rejects.toThrow();
    // 멈춘 동안 고친 메모가 겹친 수정본을 만들지 않는다
    await pc.store.setTitle(pc.find('장보기').id, '장보기 고침');
    await pc.store.syncNow();
    await pc.store.stopUndo();
    expect(pc.s().safe).toMatchObject({ on: true, undo: null, left: false });
    await calm(phone, work, pc);
    await calm(phone, work, pc);
    const all = ['두고 온 글', '장보기 고침', '회사 글', '회의', '휴대폰 글'];
    for (const d of [pc, phone]) { expect(d.s().sync.status).toBe('idle'); expect(d.titles()).toEqual(all); }
    // 8.7에서 QR로 열어 둔 기기는 모두 올린 다음 로그아웃했다
    await vi.waitFor(async () => expect(await work.db.allRecs()).toEqual([]));
    expect(await work.db.kvGet('auth')).toBeUndefined();
    expect([...mock.files.keys()].filter((k) => k.startsWith('/journal/') && !/^\/journal\/(claude|alerts)\//.test(k)).sort()).toEqual(['/journal/files', '/journal/history', '/journal/notes', '/journal/where.json']);
    // 다시 끌 수 있다
    await pc.store.startUndo();
    await calm(phone, pc);
    expect(phone.titles()).toEqual(all);
    expect(sealed()).toEqual([]);
  }, 120_000);

  it('끈 뒤에 암호화한 폴더로 늦게 올라온 글과 파일도 합친다', async () => {
    const { pc, phone } = await pair();
    const raw = await phone.db.kvGet<never>('safe');
    const { boxOf } = await import('../src/core/move');
    // 껐다고 적은 직후, 비우기 전에 휴대폰의 뒤쪽 동기화가 올린 것
    const box = boxOf(auth, raw as never);
    let done = false;
    const late = { ...phone.find('장보기'), title: '늦게 고친 장보기', updatedAt: Date.now() + 5000, editedAt: Date.now() + 5000 };
    mock.state.before = async (url: string, arg: { path?: string }) => {
      if (done || !url.includes('upload') || arg?.path?.toLowerCase() !== '/journal/where.json') return;
      done = true;
      await box.put(`/journal/notes/${late.id.toLowerCase()}.json`, JSON.stringify(late), { mode: 'overwrite' });
      await box.put('/journal/files/latefile', new Blob(['늦은 파일']), { mode: 'overwrite' });
    };
    await pc.store.startUndo();
    mock.state.before = undefined;
    expect(done).toBe(true);
    await calm(pc, phone);
    expect(pc.titles()).toEqual(['늦게 고친 장보기', '회의']);
    expect(mock.files.get('/journal/files/latefile')?.data.toString()).toBe('늦은 파일');
    expect(sealed()).toEqual([]);
  }, 60_000);

  it('암호화하기 전이나 암호화한 동안 지운 메모와 첨부도 끈 뒤에 되찾는다', async () => {
    const pc = await device();
    const find = async () => {
      const l: { title: string; note: import('../src/core/model').Note }[] = [];
      await pc.store.searchLost((f) => f && l.push({ title: f.note.title, note: f.note }), new AbortController().signal);
      return l.sort((a, b) => a.title.localeCompare(b.title));
    };
    const make = async (title: string) => {
      const n = await pc.store.addNote({ title });
      await pc.store.attach(n.id, new Blob([`${title} 그림`]), 'a.txt');
      await pc.store.syncNow();
      await pc.store.deleteForever([n.id]);
      await pc.store.syncNow();
    };

    await make('평문 때 지움');
    await seal(pc);

    expect((await find()).map((x) => x.title)).toEqual(['평문 때 지움']);
    await make('암호화 때 지움');
    await pc.store.startUndo();
    expect(sealed()).toEqual([]);
    const l = await find();
    expect(l.map((x) => x.title)).toEqual(['암호화 때 지움', '평문 때 지움']);
    for (const x of l) expect(await pc.store.bringBack(x.note)).toBe(0);
    await pc.store.syncNow();
    expect(pc.titles()).toEqual(['암호화 때 지움', '평문 때 지움']);
    for (const t of pc.titles()) expect(mock.files.get(`/journal/files/${pc.find(t).attachments[0].id}`)?.data.toString()).toBe(`${t} 그림`);
  }, 60_000);

  it('열쇠를 기다리던 기기와 오래 꺼 두었던 기기도 이어지고, 다시 암호화할 수 있다', async () => {
    const pc = await device();
    await pc.store.addNote({ title: '가' });
    await pc.store.syncNow();
    const waits = await device();
    await seal(pc);
    const sleeps = await device();
    expect(await sleeps.store.openSafe(SPARE)).toBe(true);
    await waits.store.syncNow();
    expect(waits.s().sync.status).toBe('locked');
    await pc.store.startUndo();
    await waits.store.syncNow();
    expect(waits.s()).toMatchObject({ sync: { status: 'idle' }, safe: { need: null, on: false } });
    expect(waits.titles()).toEqual(['가']);
    await pc.store.addNote({ title: '나' });
    // 같은 앱 폴더를 새 열쇠로 다시 쓴다. 그 사이 한 번도 열지 않은 기기는 옛 열쇠를 가지고 있다
    const again = newSpare();
    mock.state.appLost = false;
    await pc.store.prepareSafe(app, again);
    await pc.store.startSafe();
    expect(pc.s().safe.on).toBe(true);
    await sleeps.store.syncNow();
    expect(sleeps.s().sync.status).toBe('locked');
    expect(await sleeps.store.openSafe(again)).toBe(true);
    await calm(pc, sleeps);
    for (const d of [pc, sleeps]) { expect(d.s().sync.status).toBe('idle'); expect(d.titles()).toEqual(['가', '나']); }
  }, 60_000);
});
