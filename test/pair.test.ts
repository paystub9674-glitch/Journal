import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeVault, newSpare } from '../src/core/keys';
import { readAsk, sealFor, wait, type Bundle, type Part, type Way, type Whole } from '../src/core/pair';
import { startMock } from './mock-dropbox.mjs';

/* 휴대폰으로 QR을 찍어 1차 로그인하는 일과, QR 없이 로그인하는 일, 로그아웃 */
const SPARE = newSpare();
const SAFE = '/앱/Journal Safe';
const auth = { appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' };
const app = { appKey: 'SAFE', refreshToken: 'refresh-app', account: 'dbid:test' };
let mock: Awaited<ReturnType<typeof startMock>>;
beforeAll(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const slow = crypto.subtle.deriveKey.bind(crypto.subtle);
  crypto.subtle.deriveKey = ((a: Pbkdf2Params & HkdfParams, ...x: [CryptoKey, AesKeyGenParams, boolean, KeyUsage[]]) => slow(a.iterations ? { ...a, iterations: 1 } : a, ...x)) as typeof crypto.subtle.deriveKey;
});
beforeEach(async () => {
  mock = await startMock();
  mock.state.box = SAFE;
  for (const k of ['VITE_DBX_API', 'VITE_DBX_CONTENT', 'VITE_RELAY_API']) vi.stubEnv(k, mock.url);
  vi.stubEnv('VITE_RELAY', 'journal-test');
  // 시험의 기기들은 한 프로그램 안에 있어, 한 기기가 제 창들에 알리는 소식을 다른 기기가 받지 않게 한다
  vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} addEventListener() {} });
  vi.stubGlobal('location', { reload: vi.fn(), protocol: 'file:' });
  const quick = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('localStorage', { getItem: (k: string) => quick.get(k) ?? null, setItem: (k: string, v: string) => void quick.set(k, v), removeItem: (k: string) => void quick.delete(k) });
  return () => {
    vi.unstubAllGlobals();
    return mock.close();
  };
});
afterAll(() => vi.unstubAllEnvs());

const bundle = async (): Promise<Whole> => ({ v: 1, ...(await makeVault(SPARE)) });
const given = async (): Promise<Part> => ({ v: 2, raw: (await makeVault(SPARE)).raw, room: { id: 'a1', vault: 'v', until: Date.now() + 9e6 }, app: { appKey: 'SAFE', refreshToken: '', account: '', pass: { token: 'sl.x', until: Date.now() + 9e6 } } });

describe('한 번만 쓰는 열쇠', () => {
  it('QR을 띄운 기기만 풀 수 있고, 두 화면의 숫자가 같다', async () => {
    const proof = 'c'.repeat(43);
    for (const [way, more] of [['relay'], ['dropbox'], ['code', proof]] as [Way, string?][]) {
      const b = way === 'dropbox' ? await bundle() : await given();
      const [me, other] = [await wait(way, more), await wait(way, more)];
      const ask = (await readAsk(me.text))!;
      expect(ask).toMatchObject({ way, id: me.id, number: me.number });
      expect(ask.challenge).toBe(more);
      expect(me.number).toMatch(/^[1-9]\d$/);
      const sealed = await sealFor(ask, b);
      expect(sealed.length).toBeLessThan(4000);
      expect(sealed).not.toMatch(/sl\.x|wrapped/);
      expect(await me.open(sealed)).toEqual(b);
      await expect(other.open(sealed)).rejects.toThrow(/풀 수 없습니다/);
      await expect(me.open(`${sealed.slice(0, -4)}AAAA`)).rejects.toThrow(/풀 수 없습니다/);
      await expect(me.open('')).rejects.toThrow(/풀 수 없습니다/);
    }
  });
  it('Journal의 QR이 아니면 받지 않는다', async () => {
    const { text } = await wait('relay');
    for (const x of ['', 'https://example.com', text.slice(1), `${text}.x`, `${text}.${'c'.repeat(42)}`, 'A'.repeat(86)]) expect(await readAsk(x), x).toBeNull();
  });
});

describe('전달함', () => {
  const relay = async () => { vi.resetModules(); return import('../src/core/relay'); };
  const id = 'a'.repeat(32);
  it('한 번 넣은 것은 바꿀 수 없고, 꺼내면 사라진다', async () => {
    const r = await relay();
    expect(await r.look(id)).toBeNull();
    expect(await r.leave(id, '하나')).toBe(true);
    expect(await r.leave(id, '둘')).toBe(false);
    expect(await r.take(id)).toBe('하나');
    expect(mock.relay.size).toBe(0);
    expect(await r.take(id)).toBeNull();
  });
  it('막혔거나 아직 만들지 않았으면 없는 것과 구별해 알린다', async () => {
    const r = await relay();
    for (const how of ['blocked', 'none']) {
      mock.state.relayDown = how;
      await expect(r.look(id)).rejects.toBeInstanceOf(r.RelayError);
      await expect(r.leave(id, '하나')).rejects.toBeInstanceOf(r.RelayError);
    }
    mock.state.relayDown = undefined;
    await expect(r.leave(id, 'x'.repeat(4001))).rejects.toBeInstanceOf(r.RelayError);
    vi.stubEnv('VITE_RELAY', '');
    await expect((await relay()).look(id)).rejects.toThrow(/코드로 로그인/);
  });
});

async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const [db, store] = [await import('../src/core/db'), await import('../src/core/store')];
  await db.db();
  const s = store.getState;
  return { db, store, s, all: () => s().notes.map((n) => n.title).sort(), shown: () => s().shown.map((n) => n.title).sort() };
}
type Device = Awaited<ReturnType<typeof device>>;
const doc = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
/** 메모를 암호화하고 2차 로그인해 둔 휴대폰 */
async function phone() {
  const d = await device();
  await d.store.connect(auth);
  await d.store.addNote({ title: '회의', content: doc('비밀 이야기') });
  await d.store.addNote({ title: '오늘', diary: '2026-12-25' });
  await d.store.prepareSafe(app, SPARE);
  await d.store.startSafe();
  expect(d.s().safe).toMatchObject({ on: true, lite: false });
  return d;
}
/** 새 기기의 QR을 휴대폰으로 찍어 허용한다 */
async function scan(ph: Device, d: Device) {
  const { take } = await import('../src/core/relay');
  const w = await wait('relay');
  const ask = (await readAsk(w.text))!;
  if (!(await ph.store.letIn(ask))) return false;
  expect(await ph.store.taken(ask)).toBe(false);
  await d.store.enter(await w.open((await take(w.id))!));
  expect(await ph.store.taken(ask)).toBe(true);
  return true;
}
const plain = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/') && !/^\/journal\/(claude|alerts)\//.test(k)).sort();
const FENCED = ['/journal/files', '/journal/history', '/journal/notes', '/journal/where.json'];
const link = `${SAFE.toLowerCase()}/link.json`;

/** 폴더 하나와 그 안의 메모를 1차 로그인에 허가해 둔다 */
async function office(ph: Device) {
  const work = await ph.store.addFolder('공사', null);
  await ph.store.addNote({ title: '공정표', folderId: work });
  await ph.store.allowFolders([work], true);
  await ph.store.syncNow();
  return work;
}

describe('1차 로그인', () => {
  it('찍어서 허용하면 드롭박스에 로그인하지 않고 Inbox와 허가한 폴더만 보인다', async () => {
    const ph = await phone();
    await office(ph);
    const pc = await device();
    expect(await scan(ph, pc)).toBe(true);
    await ph.store.syncNow();
    await pc.store.syncNow();
    expect(pc.s().safe).toMatchObject({ on: true, lite: true, guest: false, need: null, room: { until: expect.any(Number) } });
    expect(pc.s().sync.status).toBe('idle');
    // 받은 연결은 몇 시간이면 끝나고 다시 이을 수 없다
    expect(pc.s().auth).toMatchObject({ appKey: 'SAFE', refreshToken: '', account: '' });
    expect(pc.all()).toEqual(['공정표', '회의']);
    await pc.store.addNote({ title: '여기에서 씀' });
    await pc.store.syncNow();
    await ph.store.syncNow();
    expect(ph.all()).toEqual(['공정표', '여기에서 씀', '오늘', '회의']);
    // 암호화하지 않은 자리에는 원래 열쇠를 감싼 파일 하나만 늘었다
    expect(plain()).toEqual(['/journal/app/second.json', ...FENCED].sort());
    expect(mock.files.get(link)!.data.toString('latin1')).not.toContain('refresh-app');
    // 이 화면에서는 다른 기기를 로그인시키거나 복구 열쇠를 바꿀 수 없다
    const ask = (await readAsk((await wait('relay')).text))!;
    await expect(pc.store.letIn(ask)).rejects.toThrow(/드롭박스에 로그인/);
    await expect(pc.store.renewSafe(newSpare())).rejects.toThrow(/드롭박스에 로그인/);
  }, 60_000);

  it('한 QR에는 한 번만 답하고, 받아 가지 않으면 치운다', async () => {
    const ph = await phone();
    const ask = (await readAsk((await wait('relay')).text))!;
    expect(await ph.store.letIn(ask)).toBeTruthy();
    await expect(ph.store.letIn(ask)).rejects.toThrow(/이미 한 번 답한/);
    await ph.store.takeBack(ask);
    expect(mock.relay.size).toBe(0);
  }, 60_000);

  it('전달함이 막힌 곳에서는 드롭박스가 준 코드로 받는다', async () => {
    const ph = await phone();
    const pc = await device();
    mock.state.relayDown = 'blocked';
    const w = await wait('code', 'c'.repeat(43));
    const ask = (await readAsk(w.text))!;
    expect(await ph.store.letIn(ask)).toMatchObject({ app: { appKey: 'SAFE' } });
    const [{ Dropbox }, { takeHand }] = [await import('../src/core/dropbox'), await import('../src/core/move')];
    const text = (await takeHand(new Dropbox(app), '', w.id))!;
    expect(await ph.store.taken(ask)).toBe(true);
    await pc.store.enter(await w.open(text));
    await ph.store.syncNow();
    await pc.store.syncNow();
    expect(pc.all()).toEqual(['회의']);
  }, 60_000);

  it('이미 쓰고 있는 기기나 다른 드롭박스의 열쇠와는 섞지 않는다', async () => {
    const other = await bundle();
    const ph = await phone();
    const pc = await device();
    await expect(pc.store.enter(other)).rejects.toThrow(/이미 로그인/);
    expect(pc.s().auth).toBeNull();
    await expect(ph.store.enter(other)).rejects.toThrow(/이미 로그인/);
    const locked = await device();
    await locked.store.connect(auth, true);
    await expect(locked.store.enter(other)).rejects.toThrow(/다른 드롭박스/);
    expect(locked.s().safe.need).toBeTruthy();
    expect(ph.all()).toEqual(['오늘', '회의']);
  }, 60_000);

  it('8.7까지의 앱이 건넨 것이면 앱을 새 판으로 바꾸라고 알린다', async () => {
    const whole = { ...(await bundle()), app };
    const part = { v: 1, raw: whole.raw, app, room: { id: 'r', vault: 'v', until: Date.now() + 9e6, folders: ['f'], files: true } };
    for (const b of [whole, part]) {
      const w = await wait('relay');
      await expect(w.open(await sealFor((await readAsk(w.text))!, b as unknown as Bundle))).rejects.toThrow(/새 버전/);
    }
  });
});

describe('QR 없이 로그인', () => {
  it('드롭박스에 로그인하고 복구 열쇠를 넣으면 모두 쓸 수 있다', async () => {
    const ph = await phone();
    const pc = await device();
    await pc.store.connect(auth, true);
    expect(pc.s().sync.status).toBe('locked');
    expect(pc.s().safe).toMatchObject({ on: false, guest: true });
    expect(pc.s().safe.need).toBeTruthy();
    expect(pc.all()).toEqual([]);
    expect(await pc.store.openSafe(newSpare())).toBe(false);
    const was = mock.state.revoked;
    expect(await pc.store.openSafe(SPARE)).toBe(true);
    expect(mock.state.revoked).toBe(was);
    expect(pc.s().auth).toEqual(auth);
    expect(pc.s().safe).toMatchObject({ on: true, lite: false, guest: false });
    expect(pc.shown()).toEqual(['오늘', '회의']);
    // 이제 이 기기에서도 다른 기기를 로그인시킬 수 있다
    const third = await device();
    expect(await scan(pc, third)).toBe(true);
    await ph.store.syncNow();
    await third.store.syncNow();
    expect(third.all()).toEqual(['회의']);
  }, 60_000);

  it('드롭박스에는 이미 로그인한 기기는 QR을 찍어도 복구 열쇠를 넣어도 모두 쓸 수 있다', async () => {
    const [a, b] = [await device(), await device()];
    for (const d of [a, b]) await d.store.connect(auth);
    const ph = await phone();
    for (const d of [a, b]) { await d.store.syncNow(); expect(d.s().sync.status).toBe('locked'); }
    expect(await a.store.openSafe(SPARE)).toBe(true);
    const w = await wait('dropbox');
    expect(await b.store.handedToMe(w.id)).toBeNull();
    await ph.store.letIn((await readAsk(w.text))!);
    await b.store.enter(await w.open((await b.store.handedToMe(w.id))!));
    for (const d of [a, b]) {
      expect(d.s().safe).toMatchObject({ on: true, lite: false, need: null });
      expect(d.s().auth).toEqual(auth);
      expect(d.shown()).toEqual(['오늘', '회의']);
    }
  }, 60_000);

  it('아직 암호화하지 않은 드롭박스면 복구 열쇠를 묻지 않는다', async () => {
    mock.put('/Journal/meta.json', JSON.stringify({ folders: [], tags: [], updatedAt: 1 }));
    const pc = await device();
    await pc.store.connect(auth, true);
    expect(pc.s().sync.status).toBe('idle');
    expect(pc.s().safe).toMatchObject({ on: false, need: null, guest: false });
  }, 60_000);
});

/** 8.7에서 QR을 찍어 모든 메모를 열어 둔 기기. @param cut 새 판으로 처음 열었을 때 올리지 못하게 한다 */
async function old87(ph: Device, title: string) {
  const d = await device();
  const own = globalThis.indexedDB;
  const { raw, vault } = (await ph.db.kvGet<Whole>('safe'))!;
  await d.db.kvSetAll({ auth: app, account: app.account, root: null, safe: { raw, root: '', vault, lite: true } });
  await d.store.addNote({ title });
  mock.state.cut = (url: string) => (/upload/.test(url) ? 'before' : null);
  await (await import('../src/core/store/safe')).resafe();
  await d.store.syncNow();
  mock.state.cut = undefined;
  expect(d.s().safe).toMatchObject({ on: true, lite: true });
  return { ...d, own };
}

describe('8.7에서 QR로 모든 메모를 열어 둔 기기', () => {
  it('모두 올린 다음 로그아웃해 다시 로그인하게 한다. 올리지 못한 글이 있으면 기다린다', async () => {
    const ph = await phone();
    const d = await old87(ph, '올리지 못한 글');
    expect(d.all()).toEqual(['오늘', '올리지 못한 글', '회의']);
    expect(await d.db.kvGet('auth')).toEqual(app);
    const [was, seen] = [mock.state.revoked, vi.mocked(location.reload).mock.calls.length];
    await d.store.syncNow();
    await vi.waitFor(() => expect(vi.mocked(location.reload).mock.calls.length).toBeGreaterThan(seen));
    // 다른 기기도 함께 쓰는 연결이라 드롭박스에서 끊지는 않는다
    expect(mock.state.revoked).toBe(was);
    await ph.store.syncNow();
    expect(ph.all()).toEqual(['오늘', '올리지 못한 글', '회의']);
    vi.resetModules();
    globalThis.indexedDB = d.own;
    const db = await import('../src/core/db');
    expect(await db.allRecs()).toEqual([]);
    expect(await db.kvGet('auth')).toBeFalsy();
    expect(await db.kvGet('safe')).toBeFalsy();
  }, 60_000);

  it('드롭박스에 로그인하면 받아 둔 메모를 그대로 두고 모두 쓸 수 있다', async () => {
    const ph = await phone();
    const d = await old87(ph, '올리기 전에 쓴 글');
    // 메모가 없는 드롭박스로는 연결하지 않고 그 연결을 바로 끊는다
    const where = mock.files.get('/journal/where.json')!.data.toString();
    mock.put('/Journal/where.json', JSON.stringify({ ...JSON.parse(where), id: 'other' }));
    const was = mock.state.revoked;
    await expect(d.store.connect(auth)).rejects.toThrow(/암호화해 둔 드롭박스 계정/);
    await vi.waitFor(() => expect(mock.state.revoked).toBe(was + 1));
    expect(d.s().auth).toEqual(app);
    mock.put('/Journal/where.json', where);
    await d.store.connect(auth);
    expect(d.s().safe).toMatchObject({ on: true, lite: false, root: SAFE });
    expect(d.s().auth).toEqual(auth);
    expect(d.shown()).toEqual(['오늘', '올리기 전에 쓴 글', '회의']);
    expect(plain()).toEqual(FENCED);
    await ph.store.syncNow();
    expect(ph.all()).toEqual(['오늘', '올리기 전에 쓴 글', '회의']);
  }, 60_000);
});

describe('로그아웃', () => {
  it('모두 로그아웃시키면 건넬 연결이 없어지고, 드롭박스에서 다시 허용하면 QR로 이어서 쓴다', async () => {
    const ph = await phone();
    const pc = await device();
    await scan(ph, pc);
    await ph.store.logoutAll();
    mock.state.appLost = true;
    expect(mock.files.has(link)).toBe(false);
    await pc.store.addNote({ title: '끊긴 뒤에 쓴 글' });
    const w = await wait('relay');
    const ask = (await readAsk(w.text))!;
    expect(await ph.store.letIn(ask)).toBeNull();
    mock.state.appLost = false;
    await expect(ph.store.relink({ ...auth, appKey: 'SAFE' })).rejects.toThrow();
    await ph.store.relink(app);
    expect(await scan(ph, pc)).toBe(true);
    await pc.store.syncNow();
    await ph.store.syncNow();
    expect(ph.all()).toEqual(['끊긴 뒤에 쓴 글', '오늘', '회의']);
  }, 60_000);

  it('올리지 못한 메모가 있으면 지우지 않고 알리며, 그래도 하겠다고 하면 이 기기의 것만 모두 지운다', async () => {
    const ph = await phone();
    const pc = await device();
    const own = globalThis.indexedDB;
    await pc.store.connect(auth, true);
    await pc.store.openSafe(SPARE);
    mock.state.cut = () => 'before';
    await pc.store.addNote({ title: '아직 못 올린 글' });
    expect(await pc.store.logout()).toBe(1);
    expect(pc.all()).toContain('아직 못 올린 글');
    expect(location.reload).not.toHaveBeenCalled();
    expect(await pc.store.logout(true)).toBe(0);
    mock.state.cut = undefined;
    expect(location.reload).toHaveBeenCalled();
    vi.resetModules();
    globalThis.indexedDB = own;
    const db = await import('../src/core/db');
    expect(await db.allRecs()).toEqual([]);
    expect(await db.kvGet('auth')).toBeFalsy();
    expect(await db.kvGet('safe')).toBeFalsy();
    await ph.store.syncNow();
    expect(ph.all()).toEqual(['오늘', '회의']);
  }, 60_000);
});
