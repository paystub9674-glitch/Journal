import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpare } from '../src/core/keys';
import type { Note } from '../src/core/model';
import type { Bundle, Part } from '../src/core/pair';
import { startMock } from './mock-dropbox.mjs';

/* 1차 로그인. PC는 Inbox와 캘린더, 허가한 폴더만 볼 수 있고, 거기서 고친 글은 원래 메모에 합쳐진다 */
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
  vi.stubEnv('VITE_NET_PACE', '0.1');
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('location', { reload: vi.fn(), protocol: 'file:' });
  const shelf = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  vi.stubGlobal('localStorage', shelf());
  vi.stubGlobal('sessionStorage', shelf());
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    return mock.close();
  };
});
afterAll(() => vi.unstubAllEnvs());

async function device(full = true) {
  vi.resetModules();
  const idb = (globalThis.indexedDB = new IDBFactory());
  const db = await import('../src/core/db');
  const store = await import('../src/core/store');
  const make = await import('../src/core/room/make');
  const info = await import('../src/core/room/info');
  const pair = await import('../src/core/pair');
  await db.db();
  const s = store.getState;
  if (full) await store.connect(auth);
  return { idb, db, store, make, info, pair, s, titles: () => s().notes.map((n) => n.title).sort(), find: (t: string) => s().notes.find((n) => n.title === t)!, on: (id: string) => s().notes.find((n) => n.id === id) };
}
type Device = Awaited<ReturnType<typeof device>>;
const doc = (...t: string[]) => ({ type: 'doc', content: t.map((x) => ({ type: 'paragraph', content: [{ type: 'text', text: x }] })) });

/** 암호화한 드롭박스를 쓰는 휴대폰과, 폴더 둘 */
async function home() {
  const phone = await device();
  const { store } = phone;
  const work = await store.addFolder('공사', null);
  const inner = await store.addFolder('2층', work);
  const secret = await store.addFolder('비밀 폴더', null);
  const a = await store.addNote({ title: '회의', content: doc('안건 하나'), text: '안건 하나', folderId: work });
  await store.addNote({ title: '치수', content: doc('폭 1200'), text: '폭 1200', folderId: inner });
  await store.addNote({ title: '통장', content: doc('계좌 비밀'), text: '계좌 비밀', folderId: secret });
  await store.addNote({ title: '장보기', content: doc('두부'), text: '두부' });
  await store.prepareSafe(app, SPARE);
  await store.startSafe();
  return { phone, work, inner, secret, a: a.id };
}
/** 허가한 폴더를 이것으로 바꾼다 */
async function allow(d: Device, folders: string[]) {
  const was = (d.s().meta.allow ?? []).filter((a) => a.on && !folders.includes(a.id)).map((a) => a.id);
  if (was.length) await d.store.allowFolders(was, false);
  if (folders.length) await d.store.allowFolders(folders, true);
}
/** 폴더를 허가하고 QR로 로그인한 것과 같게 한다 */
async function open(phone: Device, folders: string[], pc?: Device) {
  await allow(phone, folders);
  const w = await (pc ?? phone).pair.wait('code', 'c'.repeat(43));
  const ask = (await phone.pair.readAsk(w.text))!;
  const b = (await phone.store.letIn(ask)) as Part;
  const sealed = [...mock.files.entries()].find(([k]) => k.endsWith(`/in/${ask.id}`))![1].data.toString();
  const got = await w.open(sealed);
  expect(got).toEqual(b);
  await phone.store.syncNow();
  const p = pc ?? (await device(false));
  await p.store.enter(got);
  expect(p.s().sync).toMatchObject({ status: 'idle', message: '' });
  return { pc: p, bundle: got as Part };
}
/** 시계를 앞당긴다 */
const later = (ms: number) => { const at = Date.now() + ms; if (vi.isFakeTimers()) vi.setSystemTime(at); else vi.useFakeTimers({ toFake: ['Date'], now: at }); };
const calm = async (...ds: Device[]) => { for (let i = 0; i < 3; i++) for (const d of ds) await d.store.syncNow(); };
const inRoom = () => [...mock.files.keys()].filter((k) => k.includes('/rooms/')).map((k) => k.replace(/^.*\/rooms\/[^/]+/, '')).sort();
const textOf = (n: Note | undefined) => n?.text;
const write = (d: Device, id: string, ...t: string[]) => d.store.setContent(id, doc(...t));

describe('1차 로그인', () => {
  it('Inbox와 허가한 폴더, 그 안의 폴더만 보이고, 나머지는 제목도 이름도 오지 않는다', async () => {
    const { phone, work, secret } = await home();
    const { store } = phone;
    await store.setupVault('0000비번');
    const hush = (t: string, o: Partial<Note> = {}) => store.addNote({ title: t, content: doc(`${t} 속`), text: `${t} 속`, ...o });
    await store.setLocked((await hush('잠겨질 글')).id, true);
    await hush('오늘 일기', { diary: '2026-12-25' });
    await store.putAway([(await hush('치운 글')).id], true);
    await store.setTrashed([(await hush('버린 글')).id], true);
    await store.setPinned([(await hush('고정한 비밀', { folderId: secret })).id], true);
    const { pc, bundle } = await open(phone, [work]);
    expect(pc.titles()).toEqual(['장보기', '치수', '회의']);
    expect(pc.s().meta.folders.map((f) => f.name).sort()).toEqual(['2층', 'Notes', 'To do', '공사']);
    expect(pc.s().safe).toMatchObject({ lite: true, room: { id: bundle.room.id } });
    // 건넨 것에는 원래 열쇠도, 오래가는 연결도 없다
    const safe = (await phone.db.kvGet<{ raw: string }>('safe'))!;
    expect(bundle.raw).not.toBe(safe.raw);
    expect(JSON.stringify(bundle)).not.toContain(safe.raw);
    expect(JSON.stringify(bundle)).not.toContain('refresh-');
    expect(bundle.app.refreshToken).toBe('');
    // PC가 가진 것 어디에도 다른 메모의 글이 없다
    const all = JSON.stringify([pc.s().notes, pc.s().meta, await (await pc.db.db()).getAll('kv')]);
    for (const w of ['비밀 폴더', '통장', '계좌', '잠겨질', '일기', '치운', '버린', '고정한', secret, safe.raw]) expect(all).not.toContain(w);
    // PC의 열쇠로는 원래 메모가 풀리지 않는다
    const { keysOf, unseal } = await import('../src/core/safe');
    const { fromB64 } = await import('../src/core/vault');
    for (const [k, f] of mock.files) {
      if (!k.startsWith(`${SAFE.toLowerCase()}/`) || k.endsWith('vault.json') || k.includes('/rooms/')) continue;
      const kind = k.slice(SAFE.length + 1).split('/')[0];
      await expect(unseal(keysOf(fromB64(bundle.raw)), kind, new Blob([f.data]))).rejects.toThrow();
    }
  });

  it('이 브라우저의 저장소에는 아무것도 남지 않는다', async () => {
    const { phone, work } = await home();
    const { pc } = await open(phone, [work]);
    expect(pc.db.inMemory()).toBe(true);
    await write(pc, pc.find('회의').id, '회사에서 고침');
    await pc.store.syncNow();
    expect((await pc.idb.databases()).map((d) => d.name)).toEqual([]);
  });

  it('PC에서 고친 글은 원래 메모에, 휴대폰에서 고친 글은 PC에 합쳐진다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    await write(pc, a, '안건 하나', '회사에서 더함');
    await pc.store.setColor([a], 'yellow' as never);
    await calm(pc, phone, pc);
    expect(textOf(phone.on(a))).toBe('안건 하나\n회사에서 더함');
    expect(phone.on(a)!.color).toBe('yellow');
    expect(phone.on(a)!.room).toBeUndefined();
    await write(phone, a, '휴대폰에서 다시 씀');
    await calm(phone, pc);
    expect(textOf(pc.on(a))).toBe('휴대폰에서 다시 씀');
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회의']);
    expect(pc.titles()).toEqual(['장보기', '치수', '회의']);
    // 더 할 일이 없으면 아무것도 올리지 않는다
    mock.calls.length = 0;
    await calm(phone, pc);
    expect(mock.calls.filter((c) => /upload|delete/.test(c))).toEqual([]);
  });

  it('양쪽에서 함께 고친 글은 밀려난 쪽도 남는다. 다른 칸을 고쳤으면 둘 다 살아난다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    await write(pc, a, '회사의 글');
    await pc.store.syncNow();
    mock.state.cut = undefined;
    await phone.store.setFav([a], true);
    await write(phone, a, '휴대폰의 글');
    await calm(phone, pc, phone);
    const all = phone.s().notes.filter((n) => n.title.startsWith('회의')).map((n) => n.text).sort();
    expect(all).toEqual(['회사의 글', '휴대폰의 글']);
    expect(phone.on(a)!.fav).toBe(true);
    // 밀려난 글은 같은 폴더에 남아 PC에서도 보인다
    expect(pc.titles()).toEqual(['장보기', '치수', '회의', '회의 (겹친 수정본)']);
    // 한쪽은 색만, 한쪽은 글만
    const b = pc.find('치수').id;
    await pc.store.setPinned([b], true);
    await pc.store.syncNow();
    await write(phone, b, '폭 1500');
    await calm(phone, pc, phone);
    expect(phone.on(b)).toMatchObject({ pinned: true, text: '폭 1500' });
    expect(pc.on(b)).toMatchObject({ pinned: true, text: '폭 1500' });
    expect(phone.titles().filter((t) => t.startsWith('치수'))).toEqual(['치수']);
    // 비운 칸도 전해진다
    await pc.store.setFav([a], false);
    await calm(pc, phone, pc);
    expect(!!phone.on(a)!.fav).toBe(false);
    expect(!!pc.on(a)!.fav).toBe(false);
    expect(phone.on(a)!.text).toBe('휴대폰의 글');
  });

  it('PC가 이어 쓰는 사이 다리가 가져가도 겹친 수정본이 생기지 않는다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    for (let i = 1; i < 12; i++) {
      await write(pc, a, `이어서 쓰는 글 ${i}`);
      await pc.store.syncNow();
      if (i % 2) await phone.store.syncNow();
      if (i % 3 === 0) await write(pc, a, `이어서 쓰는 글 ${i} 반`);
      if (i % 4 === 0) await phone.store.syncNow();
    }
    await calm(pc, phone, pc);
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회의']);
    expect(textOf(phone.on(a))).toBe('이어서 쓰는 글 11');
    expect(textOf(pc.on(a))).toBe('이어서 쓰는 글 11');
    // 이전 버전도 글자마다 쌓이지 않는다
    expect((await phone.db.versionsOf(a)).length).toBeLessThan(4);
    expect((await phone.db.versionsOf(a)).map((v) => v.body?.text)).toContain('안건 하나');
  });

  it('PC에서 새로 쓴 메모와 붙인 파일이 원래 쪽에 들어오고, 원래 파일은 PC에서 열린다', async () => {
    const { phone, work, a } = await home();
    await phone.store.attach(a, new Blob(['현장 사진']), 'a.txt');
    const { pc } = await open(phone, [work]);
    expect(await (await pc.store.readAttachment(pc.on(a)!.attachments[0])).text()).toBe('현장 사진');
    const n = await pc.store.addNote({ title: '회사에서 새로 씀', content: doc('내용'), text: '내용', folderId: work });
    await pc.store.attach(n.id, new Blob(['회사 파일']), 'b.txt');
    await calm(pc, phone, pc);
    const got = phone.find('회사에서 새로 씀');
    expect(got).toMatchObject({ id: n.id, folderId: work, archived: true });
    expect(await (await phone.store.readAttachment(got.attachments[0])).text()).toBe('회사 파일');
    // 이어서 고쳐도 하나로 있다
    await write(pc, n.id, '내용을 고침');
    await calm(pc, phone, pc);
    expect(phone.s().notes.filter((x) => x.title.startsWith('회사에서'))).toHaveLength(1);
    expect(textOf(phone.on(n.id))).toBe('내용을 고침');
  });

  it('버리기, 되살리기, 다른 폴더로 옮기기, 잠그기, 완전히 지우기', async () => {
    const { phone, work, secret, a } = await home();
    const { pc } = await open(phone, [work]);
    await pc.store.setTrashed([a], true);
    await calm(pc, phone, pc);
    expect(phone.on(a)!.trashed).toBe(true);
    // Deleted는 보이지 않으므로 화면에서도 방에서도 사라진다
    expect(pc.on(a)).toBeUndefined();
    expect(JSON.stringify(inRoom())).not.toContain(a);
    await phone.store.setTrashed([a], false);
    await calm(phone, pc);
    expect(pc.on(a)!.trashed).toBe(false);
    // 허가하지 않은 폴더로 옮기면 PC에서 사라지고, 원래 메모는 그대로다
    await phone.store.moveToFolder([a], secret);
    await calm(phone, pc);
    expect(pc.on(a)).toBeUndefined();
    expect(phone.on(a)).toMatchObject({ folderId: secret, trashed: false, text: '안건 하나' });
    expect(JSON.stringify(inRoom())).not.toContain(a);
    // 다시 옮겨 오면 다시 보인다
    await phone.store.moveToFolder([a], work);
    await calm(phone, pc);
    expect(pc.on(a)).toMatchObject({ trashed: false, text: '안건 하나' });
    expect(phone.on(a)!.trashed).toBe(false);
    // 잠그면 PC에서 사라진다
    await phone.store.setupVault('0000비번');
    await phone.store.setLocked(a, true);
    await calm(phone, pc);
    expect(pc.on(a)).toBeUndefined();
    expect(phone.on(a)!.locked).toBe(true);
    const b = pc.find('치수').id;
    await phone.store.deleteForever([b]);
    await calm(phone, pc);
    expect(pc.on(b)).toBeUndefined();
    expect(phone.on(b)).toBeUndefined();
  });

  it('휴대폰이 옮기거나 잠그거나 지우는 사이 PC에서 고친 글은 잃지 않는다', async () => {
    const { phone, work, secret, a } = await home();
    const { pc } = await open(phone, [work]);
    const b = pc.find('치수').id;
    await phone.store.setupVault('0000비번');
    const c = (await phone.store.addNote({ title: '셋째', content: doc('셋'), text: '셋', folderId: work })).id;
    await calm(phone, pc);
    await write(pc, a, '옮기는 사이 고침');
    await write(pc, b, '잠그는 사이 고침');
    await write(pc, c, '지우는 사이 고침');
    await pc.store.syncNow();
    mock.state.cut = () => 'before';
    await phone.store.moveToFolder([a], secret);
    await phone.store.setLocked(b, true);
    await phone.store.deleteForever([c]);
    mock.state.cut = undefined;
    await calm(phone, pc);
    expect(phone.on(a)).toMatchObject({ folderId: secret, text: '옮기는 사이 고침' });
    expect(phone.on(b)!.locked).toBe(true);
    expect(phone.s().notes.filter((n) => n.text === '잠그는 사이 고침')).toHaveLength(1);
    expect(phone.on(c)).toMatchObject({ text: '지우는 사이 고침', trashed: false });
    expect(pc.on(a)).toBeUndefined();
  });

  it('8시간이 지나면 더 건네지 않고, 다시 찍으면 이어진다. 연결은 그 시간까지만 이어 준다', async () => {
    const { phone, work, a } = await home();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const from = Date.now();
    const { pc, bundle } = await open(phone, [work]);
    expect(bundle.room.until - from).toBeGreaterThanOrEqual(8 * 3_600_000);
    const lent = () => mock.calls.filter((c) => c.includes('oauth2/token')).length;
    // 네 시간쯤 가는 연결을 휴대폰이 이어 준다
    for (let h = 1; h <= 7; h++) {
      vi.setSystemTime(from + h * 3_600_000 + 60_000);
      await calm(phone, pc);
      expect(pc.s().sync.status).toBe('idle');
    }
    await write(pc, a, '일곱 시간째');
    await calm(pc, phone);
    expect(textOf(phone.on(a))).toBe('일곱 시간째');
    // 끝난 뒤에 고친 것도, 이미 올라간 것이면 가져온다
    await write(pc, a, '끝나기 직전');
    await pc.store.syncNow();
    vi.setSystemTime(from + 9 * 3_600_000);
    await phone.store.syncNow();
    expect(textOf(phone.on(a))).toBe('끝나기 직전');
    const n = lent();
    await write(phone, a, '집에서 고침');
    await calm(phone);
    expect(lent()).toBe(n);
    // 다시 찍으면 쓰던 방을 이어 쓴다
    await write(pc, pc.find('치수').id, '연결이 끊긴 사이 씀');
    const again = await open(phone, [work], pc);
    expect(again.bundle.room.id).toBe(bundle.room.id);
    await calm(phone, pc, phone);
    expect(textOf(pc.on(a))).toBe('집에서 고침');
    expect(textOf(phone.find('치수'))).toBe('연결이 끊긴 사이 씀');
    // 한 주를 쓰지 않으면 치운다
    vi.setSystemTime(from + 20 * 86_400_000);
    await calm(phone);
    later(3 * 60_000);
    await calm(phone);
    expect(inRoom()).toEqual([]);
    expect(phone.s().notes).toHaveLength(4);
  });

  it('방을 닫으면 PC가 끊기고, 고친 것은 마저 가져온 다음 지운다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    await write(pc, a, '닫기 전에 씀');
    await pc.store.syncNow();
    await phone.store.shutRoom();
    expect(textOf(phone.on(a))).toBe('닫기 전에 씀');
    expect(phone.s().safe.lent).toBeNull();
    await pc.store.syncNow();
    expect(pc.s().sync).toMatchObject({ status: 'lost', shut: true });
    // PC의 글은 그대로 보인다
    expect(textOf(pc.on(a))).toBe('닫기 전에 씀');
    // 막 올리던 글이 있을 수 있어 조금 기다렸다가 지운다
    await phone.store.syncNow();
    expect(inRoom()).toContain('/vault.json');
    later(3 * 60_000);
    await phone.store.syncNow();
    expect(inRoom()).toEqual([]);
  });

  it('방을 지운 뒤에 늦게 올라온 글도 원래 메모에 들어온다', async () => {
    const { phone, work, a } = await home();
    const { pc, bundle } = await open(phone, [work]);
    await write(pc, a, '늦게 온 글');
    // 올리는 도중에 방이 닫히고 지워졌다
    const { seal, keysOf } = await import('../src/core/safe');
    const { fromB64 } = await import('../src/core/vault');
    const rec = (await pc.db.getRec(a))!;
    await phone.store.shutRoom();
    later(3 * 60_000);
    await phone.store.syncNow();
    expect(inRoom()).toEqual([]);
    const { withPast } = await import('../src/core/room/stamp');
    mock.put(`${SAFE}/rooms/${bundle.room.id}/notes/${a}.json`, Buffer.from(await (await seal(keysOf(fromB64(bundle.raw)), 'notes', JSON.stringify(withPast(rec.note, rec.base)))).arrayBuffer()));
    await phone.store.syncNow();
    expect(textOf(phone.on(a))).toBe('늦게 온 글');
    expect(phone.titles()).toHaveLength(4);
    expect(inRoom()).toEqual([]);
    // 하루가 지나면 열쇠도 버린다
    expect((await phone.info.loadRooms()).old).toHaveLength(1);
    later(33 * 3_600_000);
    await calm(phone);
    expect((await phone.info.loadRooms()).old).toEqual([]);
  });

  it('방이 새로 만들어지면 올리지 못한 글을 들고 간다', async () => {
    const { phone, work, secret, a } = await home();
    const { pc, bundle } = await open(phone, [work]);
    mock.state.cut = () => 'before';
    await write(pc, a, '올리지 못한 글');
    await pc.store.addNote({ title: '올리지 못한 새 글', content: doc('새'), text: '새', folderId: work });
    mock.state.cut = undefined;
    later(31 * 86_400_000);
    const next = await open(phone, [work, secret], pc);
    expect(next.bundle.room.id).not.toBe(bundle.room.id);
    expect(next.bundle.raw).not.toBe(bundle.raw);
    await calm(phone, pc, phone, pc);
    later(3 * 60_000);
    await calm(phone, pc);
    expect(pc.titles()).toEqual(['올리지 못한 새 글', '장보기', '치수', '통장', '회의']);
    expect(textOf(phone.on(a))).toBe('올리지 못한 글');
    expect(phone.titles()).toEqual(['올리지 못한 새 글', '장보기', '치수', '통장', '회의']);
    // 옛 방은 지웠다. 이어 쓴 글이라 겹친 수정본은 생기지 않는다
    expect(new Set([...mock.files.keys()].flatMap((k) => /\/rooms\/([^/]+)/.exec(k)?.[1] ?? []))).toEqual(new Set([next.bundle.room.id]));
  });

  it('허가한 폴더를 바꾸고 방이 새로 만들어진 뒤에 이어 쓴 글도 원래 메모에 합치고, 사본을 만들지 않는다', async () => {
    const { phone, work, secret, a } = await home();
    const { pc } = await open(phone, [work]);
    mock.state.cut = () => 'before';
    await write(pc, a, '들고 간 글');
    mock.state.cut = undefined;
    later(31 * 86_400_000);
    await open(phone, [secret], pc);
    // 원래 메모에는 들어갔지만 이 화면에서는 아직 없어지지 않았다
    await phone.store.syncNow();
    expect(textOf(phone.on(a))).toBe('들고 간 글');
    await write(pc, a, '들고 간 글에 이어 씀');
    await calm(pc, phone, pc, phone);
    expect(textOf(phone.on(a))).toBe('들고 간 글에 이어 씀');
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회의']);
    expect(pc.titles()).toEqual(['장보기', '통장']);
  });

  it('폴더를 바꾸고 방이 여러 번 새로 만들어져도, 처음 방에서 쓰던 글이 원래 메모로 돌아간다', async () => {
    const { phone, work, inner, secret, a } = await home();
    const { pc } = await open(phone, [work]);
    mock.state.cut = () => 'before';
    await write(pc, a, '첫 방에서 씀');
    for (const f of [inner, secret, inner]) {
      mock.state.cut = undefined;
      await phone.store.syncNow();
      later(31 * 86_400_000);
      await open(phone, [f], pc);
      mock.state.cut = () => 'before';
      if (pc.on(a)) await write(pc, a, '첫 방에서 씀', `그 뒤에 씀 ${f}`);
    }
    mock.state.cut = undefined;
    await calm(pc, phone, pc, phone);
    expect(textOf(phone.on(a))).toContain('첫 방에서 씀');
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회의']);
    expect(pc.titles()).toEqual(['장보기', '치수']);
  });

  it('가져온 글을 올리지 못한 사이 다른 기기가 먼저 가져가 이어져도, 사본이 생기거나 글이 빠지지 않는다', async () => {
    const { phone, work, a } = await home();
    const tab = await device();
    await tab.store.openSafe(SPARE);
    const { pc } = await open(phone, [work]);
    await calm(tab, phone, pc);
    const n = await pc.store.addNote({ title: '새 글', content: doc('하나'), text: '하나', folderId: work });
    await write(pc, a, '하나');
    await pc.store.syncNow();
    const stuck = async (d: Device) => {
      mock.state.cut = (url: string) => (/upload/.test(url) ? 'before' : null);
      await d.store.syncNow();
      mock.state.cut = undefined;
    };
    await stuck(phone);
    expect(textOf(phone.on(n.id))).toBe('하나');
    await write(pc, a, '하나', '둘');
    await write(pc, n.id, '하나', '둘');
    await pc.store.syncNow();
    await tab.store.syncNow();
    // 이번에는 휴대폰에 옛 글이 있고, 다음에는 태블릿에 옛 글이 있다
    await calm(phone, pc);
    await write(pc, a, '하나', '둘', '셋');
    await write(pc, n.id, '하나', '둘', '셋');
    await pc.store.syncNow();
    await stuck(tab);
    await write(phone, n.id, '하나', '둘', '휴대폰');
    await phone.store.syncNow();
    await calm(tab, phone, pc, tab, phone);
    for (const d of [phone, tab]) {
      expect(textOf(d.on(a))).toBe('하나\n둘\n셋');
      const all = d.s().notes.map((x) => x.text).join('\n');
      expect(all).toContain('셋');
      expect(all).toContain('휴대폰');
    }
    // 휴대폰과 PC가 정말로 함께 고친 글만 사본이 남는다
    expect(phone.titles()).toEqual(['새 글', '새 글 (겹친 수정본)', '장보기', '치수', '통장', '회의']);
  });

  it('방에서 없어진 파일을 메모가 쓰고 있으면 PC가 다시 올린다', async () => {
    const { phone, work, a } = await home();
    const { pc, bundle } = await open(phone, [work]);
    const f = await pc.store.attach(a, new Blob(['도면']), '도면.txt');
    await pc.store.syncNow();
    const at = `${SAFE}/rooms/${bundle.room.id}/files/${f.id}`.toLowerCase();
    expect(mock.files.has(at)).toBe(true);
    mock.removePath(at);
    await pc.store.syncNow();
    expect(mock.files.has(at)).toBe(true);
    await calm(phone, pc);
    expect(mock.files.has(`${SAFE}/files/${f.id}`.toLowerCase())).toBe(true);
  });

  it('다리를 놓는 기기가 둘이어도 같은 글이 두 번 생기지 않는다', async () => {
    const { phone, work, a } = await home();
    const tab = await device();
    await tab.store.openSafe(SPARE);
    const { pc } = await open(phone, [work]);
    await calm(tab);
    for (let i = 0; i < 6; i++) {
      await write(pc, a, `번갈아 ${i}`);
      const n = await pc.store.addNote({ title: `새 글 ${i}`, content: doc(`${i}`), text: `${i}`, folderId: work });
      await pc.store.syncNow();
      await Promise.all([phone.store.syncNow(), tab.store.syncNow()]);
      await write(pc, n.id, `${i} 고침`);
      await pc.store.syncNow();
      await (i % 2 ? tab : phone).store.syncNow();
    }
    await calm(phone, tab, pc);
    const want = ['장보기', '치수', '통장', '회의', ...[0, 1, 2, 3, 4, 5].map((i) => `새 글 ${i}`)].sort();
    expect(phone.titles()).toEqual(want);
    expect(tab.titles()).toEqual(want);
    expect(textOf(tab.on(a))).toBe('번갈아 5');
    expect(textOf(phone.find('새 글 3'))).toBe('3 고침');
  });

  it('이미 메모가 있는 브라우저에는 열지 않고, 원래 열쇠를 건네도 받지 않는다', async () => {
    const { phone, work } = await home();
    await allow(phone, [work]);
    const w = await phone.pair.wait('code', 'c'.repeat(43));
    const ask = (await phone.pair.readAsk(w.text))!;
    const part = (await phone.store.letIn(ask))!;
    const used = await device(false);
    await used.store.addNote({ title: '여기서만 쓰는 메모' });
    await expect(used.store.enter(part)).rejects.toThrow(/이미/);
    expect(used.titles()).toEqual(['여기서만 쓰는 메모']);
    const pc = await device(false);
    await phone.store.syncNow();
    await pc.store.enter(part);
    const whole: Bundle = { v: 1, raw: 'x', vault: {} as never };
    await expect(pc.store.enter(whole)).rejects.toThrow(/이미/);
    expect(pc.titles()).toEqual(['장보기', '치수', '회의']);
  });

  it('PC에서는 Inbox와 허가한 폴더 사이에서만 옮기고, 폴더·태그를 만들지 못한다', async () => {
    const { phone, work, inner, a, secret } = await home();
    const { pc } = await open(phone, [work]);
    const said: string[] = [];
    pc.store.onToast((t) => said.push(t.text));
    // 볼 수 없는 폴더에는 만들 수 없다
    const n = await pc.store.addNote({ title: 'Inbox에서 만듦', folderId: secret });
    expect(pc.on(n.id)).toMatchObject({ folderId: null, archived: false });
    for (const to of [secret, 'todo']) await pc.store.moveToFolder([a], to);
    expect(pc.on(a)!.folderId).toBe(work);
    expect(said).toHaveLength(2);
    await pc.store.moveToFolder([a], null);
    expect(pc.on(a)).toMatchObject({ folderId: null, archived: false });
    await calm(pc, phone, pc);
    expect(phone.on(a)).toMatchObject({ folderId: null, archived: false });
    expect(pc.on(a)!.folderId).toBeNull();
    await pc.store.moveToFolder([a], inner);
    expect(pc.on(a)!.folderId).toBe(inner);
    await expect(pc.store.addFolder('새 폴더', work)).rejects.toThrow(/2차 로그인/);
    await expect(pc.store.addTag('새 태그')).rejects.toThrow(/2차 로그인/);
    await expect(pc.store.setupVault('12345678')).rejects.toThrow(/2차 로그인/);
    await expect(pc.store.setLocked(a, true)).rejects.toThrow();
    const was = JSON.stringify(pc.s().meta.folders);
    await pc.store.renameFolder(work, '바꿈');
    await pc.store.nestFolder(inner, 'todo');
    await pc.store.orderFolder(inner, work, true);
    await pc.store.removeFolders([inner], false);
    expect(JSON.stringify(pc.s().meta.folders)).toBe(was);
    await pc.store.setUnseen([a], true);
    expect(pc.on(a)!.unseen).toBeFalsy();
    await calm(pc, phone);
    expect(phone.find('Inbox에서 만듦')).toMatchObject({ folderId: null, archived: false });
    expect(phone.on(a)).toMatchObject({ folderId: inner, locked: false, trashed: false });
  });

  it('PC에서 만든 메모는 올리기 전이면 완전히 지울 수 있고, 올린 것은 Deleted로 갈 뿐이다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    const n = await pc.store.addNote({ title: '곧 지움' });
    await pc.store.deleteForever([n.id, a]);
    expect(pc.on(n.id)).toBeUndefined();
    expect(pc.on(a)?.trashed ?? true).toBe(true);
    await calm(pc, phone, pc);
    expect(phone.on(a)!.trashed).toBe(true);
    expect(phone.on(n.id)).toBeUndefined();
    await phone.store.setTrashed([a], false);
    await calm(phone, pc);
    expect(pc.on(a)!.trashed).toBe(false);
  });

  it('로그아웃하면 올리지 못한 것이 있을 때 먼저 알리고, 메모리에 든 것도 지운다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    await write(pc, a, '올리지 못한 글');
    mock.state.cut = () => 'before';
    expect(await pc.store.unsentNow()).toBe(1);
    expect(await pc.store.logout()).toBe(1);
    expect(textOf(pc.on(a))).toBe('올리지 못한 글');
    mock.state.cut = undefined;
    expect(await pc.store.logout()).toBe(0);
    expect(await pc.db.allRecs()).toEqual([]);
    expect(await pc.db.kvGet('auth')).toBeUndefined();
    await calm(phone);
    expect(textOf(phone.on(a))).toBe('올리지 못한 글');
    // 연결을 끊어도 휴대폰의 연결은 그대로다
    expect(phone.s().sync.status).toBe('idle');
  });

  /** 방의 열쇠만 가진 쪽이 무엇이든 적어 넣는다 */
  const plant = async (b: Part, name: string, body: unknown, kind = 'notes') => {
    const { seal, keysOf } = await import('../src/core/safe');
    const { fromB64 } = await import('../src/core/vault');
    mock.put(`${SAFE}/rooms/${b.room.id}/${kind}/${name}`, Buffer.from(await (await seal(keysOf(fromB64(b.raw)), kind, body instanceof Blob ? body : typeof body === 'string' ? body : JSON.stringify(body))).arrayBuffer()));
  };
  const peekRoom = async (b: Part) => {
    const { unseal, keysOf } = await import('../src/core/safe');
    const { fromB64 } = await import('../src/core/vault');
    const out: string[] = [];
    for (const [k, f] of mock.files) {
      const kind = /\/rooms\/[^/]+\/(notes|files|meta\.json)/.exec(k)?.[1];
      if (kind) out.push(`${k} ${await (await unseal(keysOf(fromB64(b.raw)), kind, new Blob([f.data]))).text()}`);
    }
    return out.join('\n');
  };

  it('방의 열쇠를 가진 쪽이 무엇을 적어 넣어도 볼 수 없는 메모와 파일을 보거나 바꾸지 못한다', async () => {
    const { phone, work, inner, secret, a } = await home();
    const bank = phone.find('통장').id;
    const f = await phone.store.attach(bank, new Blob(['통장 사본 그림']), '사본.png');
    await phone.store.syncNow();
    const { bundle } = await open(phone, [work]);
    await calm(phone);
    const { newNote } = await import('../src/core/model');
    const file = { id: f.id, name: '사본.png', type: 'image/png', size: 8 };
    const stamped = JSON.parse(/notes\/[^ ]+ (.*회의.*)/.exec(await peekRoom(bundle))![1]) as Note;
    const bad = (o: object) => ({ ...newNote({ title: '심은 글', content: doc('심은 글'), text: '심은 글' }), folderId: work, ...o });
    // 볼 수 없는 메모의 이름을 대고 고치기, 다른 메모의 표를 붙이기, 만든 방의 이름을 대기
    await plant(bundle, `${bank}.json`, bad({ id: bank, born: bundle.room.id }));
    await phone.store.syncNow();
    await plant(bundle, `${bank}.json`, bad({ id: bank, room: stamped.room }));
    await phone.store.syncNow();
    await plant(bundle, `${bank}.json`, bad({ id: bank, room: { ...stamped.room, of: bundle.room.id } }));
    await phone.store.syncNow();
    // 남의 파일을 제 것인 양 붙이기
    const thief = crypto.randomUUID();
    await plant(bundle, `${thief}.json`, bad({ id: thief, title: '파일 훔치기', attachments: [file], web: { 'https://a.example/': { url: 'https://a.example/', at: 1, title: 't', file } } }));
    await plant(bundle, `${a}.json`, { ...stamped, attachments: [file], editedAt: Date.now() });
    // 같은 이름으로 다른 내용의 파일을 올려 원래 것을 바꾸기
    await plant(bundle, f.id, new Blob(['바꿔치기']), 'files');
    // 앱이 쓰지 않는 이름, 모양이 틀린 글, 허가하지 않은 폴더로 옮기기
    await plant(bundle, 'meta.json', bad({ id: 'meta' }));
    await plant(bundle, 'alert-1.json', bad({ id: 'alert-1', title: '알림인 척', alert: { from: 'x' }, record: { file: 'x', at: 1 } }));
    await plant(bundle, `${crypto.randomUUID()}.json`, '{깨진 글');
    const chi = phone.find('치수');
    const own = JSON.parse(new RegExp(`${chi.id}\\.json (.*)`).exec(await peekRoom(bundle))![1]) as Note;
    await plant(bundle, `${chi.id}.json`, { ...own, folderId: secret, locked: true, enc: 'x', born: 'x', events: [{ id: 'x' }], editedAt: Date.now() });
    await calm(phone);

    expect(phone.on(bank)).toMatchObject({ title: '통장', text: '계좌 비밀', folderId: secret });
    expect(await (await phone.store.readAttachment(phone.on(bank)!.attachments[0])).text()).toBe('통장 사본 그림');
    expect(phone.on(chi.id)).toMatchObject({ folderId: inner, locked: false, text: '폭 1200' });
    expect(phone.on(chi.id)!.events ?? []).toEqual([]);
    for (const n of phone.s().notes) if (n.id !== bank) expect(JSON.stringify([n.attachments, n.web ?? null])).not.toContain(f.id);
    // 심은 글은 허가한 폴더 안의 새 메모가 될 뿐이다
    const planted = phone.s().notes.filter((x) => /심은|훔치기|척/.test(x.title));
    expect(planted.length).toBeGreaterThan(3);
    for (const n of planted) expect([n.folderId, n.alert ?? null, n.record ?? null]).toEqual([work, null, null]);
    expect(phone.s().notes.find((n) => ['meta', 'alert-1'].includes(n.id))).toBeUndefined();
    const seen = await peekRoom(bundle);
    for (const w of ['통장 사본', '계좌', '통장', '비밀 폴더', secret]) expect(seen).not.toContain(w);
    expect(phone.s().sync.status).toBe('idle');
  });

  it('Inbox의 메모를 보관하거나 버리면 PC에서 사라지고, 허가한 폴더로 옮길 수 있다', async () => {
    const { phone, work } = await home();
    const { pc } = await open(phone, [work]);
    const list = await Promise.all(['가', '나', '다'].map((t) => pc.store.addNote({ title: t, content: doc(t), text: t })));
    await calm(pc, phone, pc);
    expect(pc.titles()).toEqual(['가', '나', '다', '장보기', '치수', '회의']);
    await pc.store.putAway([list[0].id], true);
    await pc.store.setTrashed([list[1].id], true);
    await pc.store.moveToFolder([list[2].id], work);
    // 드롭박스에 올리기 전에도 화면에서는 바로 사라진다
    expect(pc.s().shown.map((n) => n.title).sort()).toEqual(['다', '장보기', '치수', '회의']);
    await calm(pc, phone, pc);
    expect(phone.on(list[0].id)).toMatchObject({ archived: true, folderId: null, trashed: false });
    expect(phone.on(list[1].id)!.trashed).toBe(true);
    expect(phone.on(list[2].id)).toMatchObject({ folderId: work });
    expect(pc.titles()).toEqual(['다', '장보기', '치수', '회의']);
    for (const n of list.slice(0, 2)) expect(JSON.stringify(inRoom())).not.toContain(n.id);
  });

  it('설정에서 허가한 폴더를 바꾸면 QR을 다시 찍지 않아도 열려 있는 화면이 바뀐다', async () => {
    const { phone, work, inner, secret } = await home();
    const { pc, bundle } = await open(phone, []);
    expect(pc.titles()).toEqual(['장보기']);
    expect(pc.s().meta.folders.map((f) => f.name).sort()).toEqual(['Notes', 'To do']);
    await allow(phone, [secret, inner]);
    await calm(phone, pc);
    expect(pc.titles()).toEqual(['장보기', '치수', '통장']);
    // 허가하지 않은 위 폴더는 이름도 오지 않는다
    expect(pc.s().meta.folders.map((f) => f.name).sort()).toEqual(['2층', 'Notes', 'To do', '비밀 폴더']);
    const b = pc.find('치수').id;
    await write(pc, b, '막기 직전에 고침');
    await pc.store.syncNow();
    await allow(phone, [work]);
    await calm(phone, pc);
    expect(pc.titles()).toEqual(['장보기', '치수', '회의']);
    expect(textOf(phone.on(b))).toBe('막기 직전에 고침');
    await allow(phone, []);
    await calm(phone, pc);
    expect(pc.titles()).toEqual(['장보기']);
    expect((await phone.info.loadRooms()).now!.id).toBe(bundle.room.id);
    // 1차 로그인한 화면이 스스로 허가할 수는 없다
    await pc.store.allowFolders([secret], true);
    await calm(pc, phone, pc);
    expect(pc.titles()).toEqual(['장보기']);
  });

  it('고정한 다른 폴더의 메모는 Inbox에 떠 있어도 보이지 않고, 지워진 폴더에 있던 메모는 보인다', async () => {
    const { phone, secret } = await home();
    const bank = phone.find('통장').id;
    await phone.store.setPinned([bank], true);
    const { pc } = await open(phone, []);
    expect(pc.titles()).toEqual(['장보기']);
    await phone.store.setPinned([bank], false);
    await phone.store.removeFolders([secret], false);
    await calm(phone, pc);
    const n = phone.on(bank)!;
    expect(pc.titles()).toEqual(n.archived ? ['장보기'] : ['장보기', '통장']);
  });

  const ICS = (t: string) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:x', 'X-WR-CALNAME:me@example.com', 'BEGIN:VEVENT', 'UID:e1', 'ORGANIZER:mailto:me@example.com', 'DTSTART:20261225T010000Z', 'DTEND:20261225T020000Z', `SUMMARY:${t}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const PRIVATE = 'https://calendar.google.com/calendar/ical/other%40example.com/private-123/basic.ics';
  /** 휴대폰 캘린더 하나와 비공개 주소로 보는 캘린더 하나 */
  async function calendars({ store }: Device) {
    await store.putFeed({ id: 'p1', name: 'me@example.com', url: '', color: '#3366cc', phone: { owner: 'me@example.com', edit: true, account: 'me@example.com' } });
    await store.putFeed({ id: 'u1', name: '모임', url: PRIVATE, color: 'red' });
    await store.saveFeed('p1', { text: ICS('현장 회의') });
    await store.saveFeed('u1', { text: ICS('송년회') });
    await store.syncNow();
  }
  const event = (d: Device, id = 'p1') => /SUMMARY:(.*)/.exec(d.s().feeds[id]?.text ?? '')?.[1].trim();
  const START = Date.UTC(2026, 11, 25, 1);
  const move = (d: Device, title: string, uid = 'e1') => d.store.changeEvent({ feed: 'p1', op: 'set', scope: 'all', uid, begin: START, set: { title, where: '', allDay: false, start: START, end: START + 3_600_000, zone: 'Asia/Seoul', rrule: null } });

  it('캘린더의 일정이 보이고, 계정과 비공개 주소는 가지 않는다', async () => {
    const { phone, work } = await home();
    await calendars(phone);
    const { pc, bundle } = await open(phone, [work]);
    expect(pc.s().meta.feeds.map((f) => [f.id, f.name, f.url]).sort()).toEqual([['p1', '내 캘린더', ''], ['u1', '모임', '']]);
    expect([event(pc), event(pc, 'u1')]).toEqual(['현장 회의', '송년회']);
    const all = JSON.stringify([pc.s().meta, pc.s().feeds, await (await pc.db.db()).getAll('kv')]) + (await peekRoom(bundle));
    for (const w of ['example.com', 'private-123', PRIVATE, '통장']) expect(all).not.toContain(w);
    // 휴대폰에서 새로 읽은 일정이 온다
    await phone.store.saveFeed('p1', { text: ICS('현장 회의 연기') });
    await calm(phone, pc);
    expect(event(pc)).toBe('현장 회의 연기');
    await phone.store.removeFeed(phone.s().meta.feeds.find((f) => f.id === 'u1')!);
    await calm(phone, pc);
    expect(pc.s().meta.feeds.map((f) => f.id)).toEqual(['p1']);
    expect(inRoom().filter((k) => k.startsWith('/calendar/'))).toEqual(['/calendar/p1.ics']);
  });

  it('1차 로그인한 화면에서 고친 일정은 휴대폰이 캘린더에 옮기도록 원래 자리에 맡긴다', async () => {
    const { phone, work } = await home();
    await calendars(phone);
    const { pc } = await open(phone, [work]);
    expect(await move(pc, '회의를 고침')).toBe(true);
    expect(event(pc)).toBe('회의를 고침');
    await calm(pc);
    expect(inRoom().filter((k) => k.startsWith('/calendar/edits/'))).toHaveLength(1);
    await calm(phone, pc);
    // 다리가 가져가 원래 자리에 올렸고, 어느 화면에서도 고친 대로 보인다
    expect(inRoom().filter((k) => k.startsWith('/calendar/edits/'))).toEqual([]);
    expect([...mock.files.keys()].filter((k) => k.startsWith(`${SAFE.toLowerCase()}/calendar/edits/`))).toHaveLength(1);
    expect([event(phone), event(pc)]).toEqual(['회의를 고침', '회의를 고침']);
    // 휴대폰이 캘린더에 옮긴 다음 새로 읽었다
    for (const k of [...mock.files.keys()]) if (k.startsWith(`${SAFE.toLowerCase()}/calendar/edits/`)) mock.removePath(k);
    await phone.store.saveFeed('p1', { text: ICS('회의를 고침') });
    await calm(phone, pc, phone);
    expect([event(phone), event(pc)]).toEqual(['회의를 고침', '회의를 고침']);
    // 그 사이 지워진 일정을 고쳤으면 원래대로 돌아온다
    await move(pc, '사라진 일정을 고침');
    await phone.store.saveFeed('p1', { text: ICS('다른 일정').replace('UID:e1', 'UID:e2') });
    await calm(phone, pc, phone, pc);
    expect([event(phone), event(pc)]).toEqual(['다른 일정', '다른 일정']);
  });

  it('고칠 수 없는 캘린더의 일정을 적어 넣어도 받지 않는다', async () => {
    const { phone, work } = await home();
    await calendars(phone);
    const { bundle } = await open(phone, [work]);
    const bad = { id: 'x1', at: Date.now(), feed: 'u1', op: 'del', scope: 'all', uid: 'e1' };
    await plant(bundle, 'edits/x1.json', bad, 'calendar');
    await plant(bundle, 'edits/x2.json', { ...bad, id: 'x2', feed: '없는 것' }, 'calendar');
    await plant(bundle, 'edits/x3.json', '{깨진', 'calendar');
    await calm(phone);
    expect(event(phone, 'u1')).toBe('송년회');
    expect([...mock.files.keys()].filter((k) => k.includes('/calendar/edits/'))).toEqual([]);
    expect(phone.s().sync.status).toBe('idle');
  });

  it('캘린더의 프리셋과 보기를 기억해 다음에 로그인해도 그대로다', async () => {
    const { phone, work } = await home();
    await calendars(phone);
    await phone.store.editPresets((l) => [...l, { id: 'x', name: '모임만', has: ['u1'], rank: 1, updatedAt: 1 }]);
    const { pc } = await open(phone, [work]);
    expect(pc.s().meta.presets!.map((p) => p.name).sort()).toEqual(['기본', '모임만']);
    await pc.store.setSettings({ presetOff: ['x'], calView: 'year' });
    await calm(pc);
    expect(inRoom()).toContain('/look.json');
    const next = (await open(phone, [work])).pc;
    expect(next.s().settings).toMatchObject({ presetOff: ['x'], calView: 'year' });
    // 방이 새로 만들어져도 그대로다
    later(31 * 86_400_000);
    const third = (await open(phone, [work])).pc;
    expect(third.s().settings).toMatchObject({ presetOff: ['x'], calView: 'year' });
    // 다른 기기의 보기는 달라지지 않는다
    expect(phone.s().settings.presetOff).toEqual([]);
  });

  /** 창을 새로 연 것과 같다 */
  async function again(d: Device) {
    vi.resetModules();
    globalThis.indexedDB = d.idb;
    const store = await import('../src/core/store');
    const db = await import('../src/core/db');
    const { make, info, pair } = d;
    vi.stubGlobal('window', { addEventListener: () => {} });
    vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });
    await (await import('../src/core/lock')).loadLock();
    expect(await store.init()).toBe(true);
    const s = store.getState;
    const out: Device = { idb: d.idb, db, store, make, info, pair, s, titles: () => s().notes.map((n) => n.title).sort(), find: (t: string) => s().notes.find((n) => n.title === t)!, on: (id: string) => s().notes.find((n) => n.id === id) };
    return out;
  }
  const SECOND = '/journal/app/second.json';

  it('2차 로그인하면 복구 열쇠를 묻지 않고 이 기기에 저장하며, 모든 메모가 보인다', async () => {
    const { phone, work, a } = await home();
    const { pc, bundle } = await open(phone, [work]);
    expect(mock.files.has(SECOND)).toBe(true);
    // 1차 로그인에 건넨 연결로는 볼 수 없는 자리에 있고, 적힌 것만으로는 원래 열쇠를 얻을 수 없다
    const raw = (await phone.db.kvGet<{ raw: string }>('safe'))!.raw;
    expect(mock.files.get(SECOND)!.data.toString()).not.toContain(raw);
    const { openSecond } = await import('../src/core/room/second');
    const { Dropbox } = await import('../src/core/dropbox');
    const { fromB64 } = await import('../src/core/vault');
    expect(await openSecond(new Dropbox(auth), bundle.room.id, crypto.getRandomValues(new Uint8Array(32)))).toBeNull();
    expect(await openSecond(new Dropbox(auth), '다른 방', fromB64(bundle.raw))).toBeNull();
    await write(pc, a, '2차 로그인 직전에 씀');
    await pc.store.connect(auth);
    expect(location.reload).toHaveBeenCalled();
    expect(pc.db.inMemory()).toBe(false);
    const full = await again(pc);
    await full.store.syncNow();
    expect(full.s().safe).toMatchObject({ on: true, lite: false, need: null, room: null });
    expect(full.s().sync).toMatchObject({ status: 'idle' });
    expect(full.titles()).toEqual(['장보기', '치수', '통장', '회의']);
    await calm(phone, full);
    expect([textOf(phone.on(a)), textOf(full.on(a))]).toEqual(['2차 로그인 직전에 씀', '2차 로그인 직전에 씀']);
    expect(full.on(a)!.room).toBeUndefined();
  });

  it('올리지 못한 글이 있거나 다른 계정이면 1차 로그인한 화면을 그대로 둔다', async () => {
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    await write(pc, a, '아직 못 올린 글');
    mock.state.cut = (url: string) => (/upload/.test(url) ? 'before' : null);
    await expect(pc.store.connect(auth)).rejects.toThrow(/올리지 못한/);
    mock.state.cut = undefined;
    const where = mock.files.get('/journal/where.json')!.data;
    mock.removePath('/journal/where.json');
    await expect(pc.store.connect(auth)).rejects.toThrow(/같은 계정/);
    mock.put('/Journal/where.json', where);
    expect(location.reload).not.toHaveBeenCalled();
    expect(pc.db.inMemory()).toBe(true);
    expect(pc.titles()).toEqual(['장보기', '치수', '회의']);
    await calm(pc, phone);
    expect(textOf(phone.on(a))).toBe('아직 못 올린 글');
  });

  it('열쇠를 맡긴 파일이 없으면 2차 로그인한 화면이 복구 열쇠를 묻는다', async () => {
    const { phone, work } = await home();
    const { pc } = await open(phone, [work]);
    mock.removePath(SECOND);
    await pc.store.connect(auth);
    const full = await again(pc);
    await full.store.syncNow();
    expect(full.s().safe.need).toBeTruthy();
    expect(await full.store.openSafe(SPARE)).toBe(true);
    await full.store.syncNow();
    expect(full.s().safe).toMatchObject({ on: true, lite: false });
    expect(full.titles()).toEqual(['장보기', '치수', '통장', '회의']);
  });

  it('시간이 끝나거나 로그아웃시키면 맡긴 열쇠도 치운다', async () => {
    const { phone, work } = await home();
    await open(phone, [work]);
    await phone.store.shutRoom();
    await calm(phone);
    expect(mock.files.has(SECOND)).toBe(false);
    await open(phone, [work]);
    expect(mock.files.has(SECOND)).toBe(true);
    later(9 * 3_600_000);
    await calm(phone);
    expect(mock.files.has(SECOND)).toBe(false);
  });

  it('8.7에서 연 방은 닫고, 거기서 고친 글만 가져온다', async () => {
    const { phone, work, a } = await home();
    const { pc, bundle } = await open(phone, [work]);
    // 8.7이 적어 둔 것과 같게 옮겨 적는다
    const { seal, unseal, keysOf } = await import('../src/core/safe');
    const { fromB64 } = await import('../src/core/vault');
    const keys = keysOf(fromB64((await phone.db.kvGet<{ raw: string }>('safe'))!.raw));
    const at = `${SAFE.toLowerCase()}/room2.json`;
    const r = JSON.parse(await (await unseal(keys, 'room2.json', new Blob([mock.files.get(at)!.data]))).text());
    const old = { v: 1, now: { ...r.now, folders: [work], files: true }, old: [], last: { folders: [work], files: true } };
    mock.put(`${SAFE}/room.json`, Buffer.from(await (await seal(keys, 'room.json', JSON.stringify(old))).arrayBuffer()));
    mock.removePath(at);
    const seen = (await phone.db.kvGet(`room:${bundle.room.id}`)) as object;
    await phone.db.kvSet('rooms2', undefined);
    await phone.db.kvSet(`room:${bundle.room.id}`, seen);
    await write(pc, a, '옛 화면에서 고침');
    await pc.store.syncNow();
    await calm(phone);
    expect(textOf(phone.on(a))).toBe('옛 화면에서 고침');
    expect(mock.files.has(`${SAFE.toLowerCase()}/room.json`)).toBe(false);
    await pc.store.syncNow();
    expect(pc.s().sync.status).toBe('lost');
    later(3 * 60_000);
    await calm(phone);
    expect(inRoom()).toEqual([]);
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회의']);
  });

  it('방을 연 채 암호화를 꺼도 PC에서 쓴 글이 원래 자리로 가고, 남는 것이 없다', async () => {
    mock.state.realRevoke = false;
    const { phone, work, a } = await home();
    const { pc } = await open(phone, [work]);
    await write(pc, a, '끄기 직전에 씀');
    await pc.store.addNote({ title: '회사에서 쓴 새 글', content: doc('새'), text: '새', folderId: work });
    await pc.store.syncNow();
    await phone.store.startUndo();
    expect(phone.s().safe.on).toBe(false);
    await write(pc, a, '끈 뒤에 씀');
    await pc.store.syncNow();
    expect(pc.s().sync.status).toBe('lost');
    expect(textOf(pc.on(a))).toBe('끈 뒤에 씀');
    await calm(phone);
    expect(phone.s().sync).toMatchObject({ status: 'idle' });
    expect(phone.s().bad).toEqual([]);
    expect([...mock.files.keys()].filter((k) => k.startsWith(`${SAFE.toLowerCase()}/`) && !k.endsWith('/link.json'))).toEqual([]);
    expect(textOf(phone.on(a))).toBe('끄기 직전에 씀');
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회사에서 쓴 새 글', '회의']);
    // 다시 암호화해도 옛 방이 되살아나지 않는다
    const { newSpare: spare } = await import('../src/core/keys');
    await phone.store.prepareSafe(app, spare());
    await phone.store.startSafe();
    await calm(phone);
    expect(phone.s().safe.lent).toBeNull();
    expect(phone.s().sync.status).toBe('idle');
    expect(phone.titles()).toEqual(['장보기', '치수', '통장', '회사에서 쓴 새 글', '회의']);
  });

  it('건네는 꾸러미는 전달함에 들어갈 만큼 작다', async () => {
    const { phone, work } = await home();
    const { bundle } = await open(phone, [work]);
    const { RELAY_MAX } = await import('../src/core/relay') as unknown as { RELAY_MAX?: number };
    const w = await phone.pair.wait('relay');
    const ask = (await phone.pair.readAsk(w.text))!;
    const long = { ...bundle, app: { ...bundle.app, pass: { token: 'sl.'.padEnd(1300, 'x'), until: Date.now() } } };
    expect((await phone.pair.sealFor(ask, long)).length).toBeLessThan(RELAY_MAX ?? 4000);
  });
});
