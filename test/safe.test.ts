import 'fake-indexeddb/auto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeVault, newSpare, openWith, parseVault, readSpare, respare } from '../src/core/keys';
import { isOurs, keysOf, kindOf, OVER, seal, SealError, sealNow, unseal, type Place } from '../src/core/safe';
import { fromB64 } from '../src/core/vault';
import { startMock } from './mock-dropbox.mjs';

const raw = Uint8Array.from({ length: 32 }, (_, i) => i);
const text = (b: Blob) => b.text();
const hex = async (b: Blob | Uint8Array) => Buffer.from(b instanceof Blob ? new Uint8Array(await b.arrayBuffer()) : b).toString('hex');

describe('감싸기', () => {
  const k = keysOf(raw);
  it('감싼 것을 풀면 원래 것이고, 크기가 정해진 만큼만 는다', async () => {
    for (const s of ['', '가', '메모 '.repeat(5000)]) {
      const b = await seal(k, 'notes', s);
      expect(b.size).toBe(new Blob([s]).size + OVER);
      expect(await text(await unseal(k, 'notes', b))).toBe(s);
    }
  });
  it('같은 내용은 늘 같은 파일이 되고, 창이 닫힐 때 감싼 것도 같다', async () => {
    const a = await hex(await seal(k, 'meta.json', '{"a":1}'));
    expect(await hex(await seal(k, 'meta.json', '{"a":1}'))).toBe(a);
    expect(await hex(sealNow(k, 'meta.json', '{"a":1}'))).toBe(a);
    // 안드로이드의 Safe.java도 같은 값을 낸다(SafeTest.java)
    expect(a).toMatchInlineSnapshot(`"4a4e533115cbdb2a1a8e5e948fafba7b4fba72bb2097a6c804cf1a019a96c2475d2e781304c64c"`);
  });
  it('다른 종류로 바꿔치기하거나, 고치거나, 다른 열쇠면 풀리지 않는다', async () => {
    const b = await seal(k, 'notes', '비밀');
    await expect(unseal(k, 'history', b, 'r1')).rejects.toBeInstanceOf(SealError);
    const bad = new Uint8Array(await b.arrayBuffer());
    for (const at of [0, 5, 18, bad.length - 1]) {
      const x = bad.slice();
      x[at] ^= 1;
      await expect(unseal(k, 'notes', new Blob([x]))).rejects.toBeInstanceOf(SealError);
    }
    await expect(unseal(keysOf(raw.map((x) => x ^ 1)), 'notes', b)).rejects.toBeInstanceOf(SealError);
    await expect(unseal(k, 'notes', new Blob(['{"id":"평문"}']))).rejects.toBeInstanceOf(SealError);
  });
  it('다른 프로그램과 나누는 자리와 다른 폴더는 감싸지 않는다', () => {
    for (const p of ['/journal/alerts/a.json', '/Journal/claude/x.md', '/journal/app/journal-8.1.0.apk', '/journal/where.json', '/업무위키/a.md', '/journal', '/journals/a']) expect(kindOf(p)).toBeNull();
    expect(kindOf('/Journal/notes/a.json')).toBe('notes');
    expect(kindOf('/journal/found/a.json')).toBe('notes');
    expect(kindOf('/journal/meta.json')).toBe('meta.json');
    // 사람이 둔 것은 감싸지 않는다
    for (const p of ['/Journal/인계/글.md', '/journal/견적서.pdf', '/journal/notes.txt', '/journal/meta.json.bak', '/journal/constructor']) { expect(kindOf(p), p).toBeNull(); expect(isOurs(p), p).toBe(false); }
    for (const p of ['/journal/calendar/휴가.pdf', '/journal/log/메모.txt', '/journal/pack/a.zip', '/journal/in/a.json', '/journal/rooms/a/notes/b.json', '/journal/claude/a.md', '/journal/where.json']) expect(isOurs(p), p).toBe(false);
    for (const p of ['/Journal/notes/a.json', '/journal/notes/글.txt', '/journal/files/a', '/journal/history/a/1-2f.json', '/journal/calendar/a.ics', '/journal/calendar/edits/a.json', '/journal/pack/1-2.json.gz', '/journal/index.json.gz', '/journal/heard/a.json', '/journal/log/a.json', '/journal/room.json', '/journal/tidy.json']) expect(isOurs(p), p).toBe(true);
  });
});

describe('열쇠', () => {
  it('복구 열쇠로만 열리고, 바꾸면 옛것으로는 열리지 않는다', async () => {
    const [spare, next] = [newSpare(), newSpare()];
    const { vault, raw } = await makeVault(spare);
    expect(await openWith(vault, spare.toLowerCase().replaceAll('-', ' '))).toBe(raw);
    expect(await openWith(vault, next)).toBeNull();
    expect(await openWith(vault, '우리집 고양이 셋')).toBeNull();
    const v2 = await respare(vault, raw, next);
    expect(v2.id).toBe(vault.id);
    expect(await openWith(v2, next)).toBe(raw);
    expect(await openWith(v2, spare)).toBeNull();
    expect(fromB64(raw)).toHaveLength(32);
    // 열쇠 파일에는 열쇠가 그대로 적혀 있지 않다
    expect(JSON.stringify(vault)).not.toContain(raw);
    expect(() => parseVault('{')).toThrow(/깨져/);
    // 암호로 열던 8.1의 열쇠 파일에도 복구 열쇠가 있다. 없으면 깨진 것이다
    expect(() => parseVault(JSON.stringify({ ...vault, spare: undefined }))).toThrow();
  }, 60_000);
  it('복구 열쇠를 한 글자라도 잘못 적거나 두 글자의 자리를 바꾸면 알아본다', () => {
    for (let i = 0; i < 40; i++) {
      const s = newSpare();
      expect(s).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);
      const t = readSpare(s)!;
      for (let j = 0; j < t.length; j++) {
        const other = t[j] === '7' ? '8' : '7';
        expect(readSpare(t.slice(0, j) + other + t.slice(j + 1))).toBeNull();
        if (j && j !== 26 && t[j] !== t[j - 1]) expect(readSpare(t.slice(0, j - 1) + t[j] + t[j - 1] + t.slice(j + 1))).toBeNull();
      }
    }
    expect(readSpare('')).toBeNull();
  });
});

describe('암호화한 폴더', () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let SafeBox: typeof import('../src/core/safe').SafeBox;
  let SafeLostError: typeof import('../src/core/safe').SafeLostError;
  const auth = { appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' };
  const place = (o: Partial<Place> = {}): Place => ({ root: '/앱/Journal Safe', only: false, id: 'v1', vault: '{"id":"v1"}', ...o });
  beforeEach(async () => {
    mock = await startMock();
    vi.stubEnv('VITE_NET_PACE', '0.1');
    vi.stubEnv('VITE_DBX_API', mock.url);
    vi.stubEnv('VITE_DBX_CONTENT', mock.url);
    // 드롭박스 주소는 불러올 때 정해진다
    vi.resetModules();
    ({ SafeBox, SafeLostError } = await import('../src/core/safe'));
    mock.put('/앱/Journal Safe/vault.json', '{"id":"v1"}');
    return () => mock.close();
  });
  afterAll(() => vi.unstubAllEnvs());

  it('논리 경로로 쓰고 읽지만 드롭박스에는 감싼 것이 암호화한 폴더에 들어간다', async () => {
    const box = new SafeBox(auth, raw, place());
    const e = await box.put('/Journal/notes/A.json', '{"title":"비밀"}', { mode: 'add' });
    expect([e.path_lower, e.size]).toEqual(['/journal/notes/a.json', 18]);
    await box.put('/Journal/alerts/a.json', '알림', { mode: 'add' });
    await box.uploadMany([{ path: '/journal/files/b.png', body: new Blob(['그림']), mode: 'overwrite' }, { path: '/업무위키/x.md', body: '위키', mode: 'overwrite' }]);
    expect([...mock.files.keys()].sort()).toEqual(['/journal/alerts/a.json', '/앱/journal safe/files/b.png', '/앱/journal safe/notes/a.json', '/앱/journal safe/vault.json', '/업무위키/x.md']);
    expect(mock.text('/앱/journal safe/notes/a.json')).toMatch(/^JNS1/);
    expect(mock.text('/앱/journal safe/notes/a.json')).not.toContain('비밀');
    expect(mock.text('/journal/alerts/a.json')).toBe('알림');
    expect(await text((await box.download('/journal/notes/a.json')).blob)).toBe('{"title":"비밀"}');
    const l = await box.list('/journal', null);
    expect(l.entries.filter((x) => x['.tag'] === 'file').map((x) => x.path_lower).sort()).toEqual(['/journal/alerts/a.json', '/journal/files/b.png', '/journal/notes/a.json']);
    // 다음부터는 바뀐 것만 받는다
    await box.put('/journal/notes/c.json', '{}', { mode: 'add' });
    await box.remove('/journal/files/b.png');
    const n = await box.list('/journal', l.cursor);
    expect(n.entries.map((x) => [x['.tag'], x.path_lower]).sort()).toEqual([['deleted', '/journal/files/b.png'], ['file', '/journal/notes/c.json']]);
  });

  it('QR로 로그인한 기기는 앱 폴더만 보고도 같은 메모를 읽고 쓴다', async () => {
    mock.state.box = '/앱/Journal Safe';
    const home = new SafeBox(auth, raw, place());
    await home.put('/journal/notes/a.json', '{"a":1}', { mode: 'add' });
    mock.put('/업무위키/x.md', '위키');
    mock.put('/Journal/claude/a.md', '평문');
    const work = new SafeBox({ ...auth, refreshToken: 'refresh-app' }, raw, place({ root: '', only: true }));
    const l = await work.list('/journal', null);
    expect(l.entries.filter((x) => x['.tag'] === 'file').map((x) => x.path_lower)).toEqual(['/journal/notes/a.json']);
    await work.put('/journal/notes/b.json', '{"b":1}', { mode: 'add' });
    expect(await text((await home.download('/journal/notes/b.json')).blob)).toBe('{"b":1}');
    await expect(work.bare.download('/업무위키/x.md')).rejects.toMatchObject({ notFound: true });
  });

  it('폴더를 옮기거나 이름을 바꿔도 찾아가고, 폴더째 지우면 메모가 지워진 것으로 보지 않는다', async () => {
    const file = [...mock.files.values()][0].id;
    const box = new SafeBox(auth, raw, place({ where: { v: 1, state: 'done', root: '/앱/Journal Safe', file, id: 'v1', key: 'k2', by: 'pc', at: 1 } }));
    const roots: string[] = [];
    box.onMoved = (r) => void roots.push(r);
    await box.put('/journal/notes/a.json', '{}', { mode: 'add' });
    let at = (await box.list('/journal', null)).cursor;
    expect(JSON.parse(mock.text('/journal/where.json')).root).toBe('/앱/Journal Safe');
    await box.bare.move('/앱/Journal Safe', '/앱/내 금고');
    const l = await box.list('/journal', at);
    expect(l.entries.filter((e) => e['.tag'] === 'file').map((e) => e.path_lower)).toContain('/journal/notes/a.json');
    expect(l.entries.some((e) => e['.tag'] === 'deleted')).toBe(false);
    expect(roots).toEqual(['/앱/내 금고']);
    expect(JSON.parse(mock.text('/journal/where.json')).root).toBe('/앱/내 금고');
    at = l.cursor;
    // 열쇠 파일만 지우면 다시 올린다
    await box.bare.remove('/앱/내 금고/vault.json');
    await box.list('/journal', at);
    expect(mock.text('/앱/내 금고/vault.json')).toBe('{"id":"v1"}');
    at = (await box.list('/journal', null)).cursor;
    await box.bare.remove('/앱/내 금고');
    await expect(box.list('/journal', at)).rejects.toBeInstanceOf(SafeLostError);
    await expect(box.list('/journal', null)).rejects.toBeInstanceOf(SafeLostError);
  });

  it('다른 열쇠의 폴더에는 섞어 올리지 않고, 암호를 바꾸면 알려 준다', async () => {
    const box = new SafeBox(auth, raw, place());
    const seen: string[] = [];
    box.onVault = (t) => void seen.push(t);
    const { rev } = await box.readVault();
    await box.writeVault('{"id":"v1","pass":2}', rev);
    expect(seen).toEqual(['{"id":"v1","pass":2}']);
    await expect(box.writeVault('{"id":"v1","pass":3}', rev)).rejects.toMatchObject({ conflict: true });
    const other = new SafeBox(auth, raw, place());
    other.onVault = (t) => void seen.push(t);
    await other.list('/journal', null);
    expect(seen).toHaveLength(2);
    mock.put('/앱/Journal Safe/vault.json', '{"id":"남의 것"}');
    await expect(box.list('/journal', null)).rejects.toBeInstanceOf(SafeLostError);
  });

  it('경로를 받는 드롭박스 호출을 하나도 빠뜨리지 않고 바꾼다', async () => {
    const { Dropbox } = await import('../src/core/dropbox');
    const own = Object.getOwnPropertyNames(SafeBox.prototype);
    // upload는 put을 부르고, revoke와 짧은 연결을 빌려주고 이어 받는 일(lend, renew, ends)은 경로가 없다. 나머지는 드롭박스에 바로 묻는 안쪽 함수다
    expect(Object.getOwnPropertyNames(Dropbox.prototype).filter((m) => !own.includes(m)).sort()).toEqual(['access', 'ends', 'lend', 'pages', 'renew', 'revoke', 'rpc', 'send', 'upload']);
    const box = new SafeBox(auth, raw, place());
    const e = await box.put('/journal/files/a.png', '그림', { mode: 'add' });
    expect(await box.meta('/journal/files/a.png')).toMatchObject({ path_lower: '/journal/files/a.png', size: 6 });
    await expect(box.meta('/journal/files/b.png')).rejects.toMatchObject({ notFound: true });
    await expect(box.move('/journal/files/a.png', '/밖/a.png')).rejects.toThrow(/암호화/);
    expect(await box.removeMany([{ path: '/journal/files/a.png', rev: e.rev! }])).toEqual([true]);
    expect(mock.files.size).toBe(1);
  });

  it('지난 판과 되돌리기도 감싼 채로 다룬다', async () => {
    const box = new SafeBox(auth, raw, place());
    const a = await box.put('/journal/notes/a.json', '{"n":1}', { mode: 'add' });
    const b = await box.put('/journal/notes/a.json', '{"n":2}', { mode: { '.tag': 'update', update: a.rev! } });
    expect(await text((await box.download(`rev:${a.rev}`)).blob)).toBe('{"n":1}');
    expect((await box.revisions('/journal/notes/a.json')).entries.map((x) => x.rev)).toEqual([b.rev, a.rev]);
    await box.removeAt('/journal/notes/a.json', b.rev!);
    await box.restore('/journal/notes/a.json', a.rev!);
    expect(await text((await box.download('/journal/notes/a.json')).blob)).toBe('{"n":1}');
  });

  it('암호화한 곳을 적은 파일이 없는 것, 깨진 것, 인터넷이 끊긴 것을 가려낸다', async () => {
    const { Dropbox } = await import('../src/core/dropbox');
    const { isOffline } = await import('../src/core/net');
    const { readWhere } = await import('../src/core/safe');
    const { readAt } = await import('../src/core/move');
    const { Broken, isObj } = await import('../src/core/shape');
    const bare = new Dropbox(auth);
    expect(await readWhere(bare)).toBeNull();
    // 깨진 것을 없는 것으로 보면 암호화하지 않은 글을 올리게 된다
    for (const bad of ['', '{', 'null', '[]', '{"root":3}', '{"root":"/앱/Journal Safe"}']) {
      mock.put('/Journal/where.json', bad);
      await expect(readWhere(bare), bad).rejects.toBeInstanceOf(Broken);
    }
    const obj = (v: unknown) => (isObj(v) ? v : null);
    mock.put('/Journal/hand.json', '깨짐');
    expect([await readAt(bare, '/Journal/hand.json', obj), await readAt(bare, '/Journal/없음.json', obj)]).toEqual([null, null]);
    mock.state.cut = () => 'before';
    const lost = await readWhere(bare).catch((e: unknown) => e);
    expect([lost instanceof Broken, isOffline(lost)]).toEqual([false, true]);
    await expect(readAt(bare, '/Journal/hand.json', obj)).rejects.toSatisfy(isOffline);
  }, 20_000);
});
