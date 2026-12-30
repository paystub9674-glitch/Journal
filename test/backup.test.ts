import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { strToU8, zipSync } from 'fflate';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startMock } from './mock-dropbox.mjs';

const PW = 'correct-horse-9';
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });

let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  mock.state.pageSize = 100;
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T09:00:00+09:00') });
  return () => mock.close();
});
afterEach(() => vi.useRealTimers());
afterAll(() => vi.unstubAllEnvs());
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  await db.db();
  const store = await import('../src/core/store');
  const backup = await import('../src/core/backup');
  const note = (id: string) => store.getState().notes.find((n) => n.id === id);
  const link = () => store.connect({ appKey: 'k', refreshToken: 'refresh-ok', account: 'a' });
  const save = async (o: { password?: string; history?: boolean; signal?: AbortSignal } = {}) => {
    const parts: Uint8Array[] = [];
    let ended = '';
    const sink = new WritableStream<Uint8Array>({ write: (u) => void parts.push(u.slice()), close: () => void (ended = 'close'), abort: () => void (ended = 'abort') });
    const made = await store.saveBackup({ password: PW, history: true, signal: new AbortController().signal, on: () => {}, ...o, sink }).catch((e: Error) => e);
    return { made, ended, file: new Blob(parts as Uint8Array<ArrayBuffer>[]) };
  };
  const load = async (file: Blob, password = PW) => {
    const b = await backup.openBackup(file, password);
    const r = await store.applyBackup(b, () => {});
    await b.close();
    return r;
  };
  return { db, store, backup, note, link, save, load, past: async (id: string) => (await store.listVersions(id)).map((v) => v.body?.text ?? null) };
}
type Device = Awaited<ReturnType<typeof device>>;

/** 폴더, 첨부, 이전 버전, 잠겨진 메모가 다 있는 기기 */
async function filled(d: Device) {
  const folder = await d.store.addFolder('현장', null);
  const { id } = await d.store.addNote({ folderId: folder });
  await d.store.setTitle(id, '회의: 3층/4층');
  await d.store.setContent(id, text('처음 쓴 글'));
  await d.store.attach(id, new Blob([new Uint8Array(5000).fill(7)], { type: 'application/pdf' }), '도면 1.pdf');
  wait(20 * 60_000);
  d.store.beginEditing(id);
  await d.store.setContent(id, text('고쳐 쓴 글'));
  await d.store.setupVault('vault-pass');
  const secret = await d.store.addNote({});
  await d.store.setTitle(secret.id, '통장');
  await d.store.setContent(secret.id, text('비밀번호는 바나나'));
  await d.store.setLocked(secret.id, true);
  return { folder, id, secret: secret.id };
}

describe('백업 파일', () => {
  it('바깥에서는 메모 제목도 파일 이름도 보이지 않고, 7-Zip으로 암호를 넣으면 풀린다', async () => {
    const d = await device();
    await filled(d);
    const { made, ended, file } = await d.save();
    expect(made).toMatchObject({ notes: 2, files: 1, versions: 1, missing: [] });
    expect(ended).toBe('close');
    const raw = Buffer.from(await file.arrayBuffer());
    for (const s of ['회의', '도면', '통장', 'data/notes.json', '고쳐 쓴 글']) expect(raw.includes(Buffer.from(s))).toBe(false);
    // 압축 방식 99는 AES, 덧붙은 정보의 세기 3은 256비트
    expect(raw.readUInt16LE(8)).toBe(99);
    const extra = raw.indexOf(Buffer.from([0x01, 0x99, 7, 0]));
    expect(raw[extra + 8]).toBe(3);

    const seven = process.env.SEVENZIP;
    if (!seven) return;
    const dir = mkdtempSync(join(tmpdir(), 'journal-'));
    try {
      const run = (...a: string[]) => execFileSync(seven, a, { stdio: 'pipe', env: { LC_ALL: 'C.UTF-8' } }).toString();
      writeFileSync(join(dir, 'b.zip'), raw);
      expect(run('l', '-slt', `-p${PW}`, join(dir, 'b.zip'))).toContain('AES-256');
      expect(() => run('x', '-y', '-pwrong-password', `-o${dir}/no`, join(dir, 'b.zip'))).toThrow();
      run('x', '-y', `-p${PW}`, `-o${dir}`, join(dir, 'b.zip'));
      const inner = readdirSync(dir).find((f) => f.startsWith('Journal-data'))!;
      run('x', '-y', `-o${dir}/in`, join(dir, inner));
      const md = readFileSync(join(dir, 'in/메모/Notes/현장/회의_ 3층_4층.md'), 'utf8');
      expect(md).toContain('고쳐 쓴 글');
      expect(md).toContain('첨부/회의_ 3층_4층/도면 1.pdf');
      expect(readFileSync(join(dir, 'in/첨부/회의_ 3층_4층/도면 1.pdf')).length).toBe(5000);
      expect(readFileSync(join(dir, 'in/메모/Inbox/통장.md'), 'utf8')).toContain('잠겨진 메모입니다');
      for (const f of readdirSync(join(dir, 'in'), { recursive: true, withFileTypes: true }))
        if (f.isFile()) expect(readFileSync(join(f.parentPath, f.name), 'utf8')).not.toContain('바나나');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('9.2까지 상주 기기가 만든 것도 복구 열쇠로 연다', async () => {
    const d = await device();
    const file = new Blob([new Uint8Array(readFileSync(new URL('./fixtures/Journal-auto-9.2.zip', import.meta.url)))]);
    // 지어낸 메모와 열쇠다
    const spare = 'RDDB-W49C-ED87-64GT-JC9F-ADW0-ATZ5';
    const { newSpare } = await import('../src/core/keys');
    for (const wrong of [newSpare(), '']) await expect(d.backup.openBackup(file, wrong)).rejects.toThrow('복구 열쇠가 맞지 않습니다');
    expect(await d.load(file, spare.toLowerCase())).toMatchObject({ added: 1 });
    const n = d.store.getState().notes[0];
    expect(n).toMatchObject({ title: '회의: 3층/4층', text: '상주 기기가 담은 글' });
    expect((await d.store.readAttachment(n.attachments[0])).size).toBe(300);
    // 바깥에 다른 것이 섞였거나 열쇠 파일이 깨졌으면 백업이 아니라고 한다
    await expect(d.backup.openBackup(new Blob([zipSync({ 'key.json': strToU8('{}'), 'a.zip': strToU8('x') }) as Uint8Array<ArrayBuffer>]), spare)).rejects.toThrow('Journal 백업이 아니거나');
  });
  it('토큰은 넣지 않는다', async () => {
    const d = await device();
    await filled(d);
    await d.link();
    await d.store.setSettings({ backupAt: 5 });
    const { file } = await d.save();
    const b = await d.backup.openBackup(file, PW);
    for (const p of b.paths) expect(await (await b.read(p))!.text()).not.toMatch(/refresh-ok|sk-ant|trig_/);
  });

  it('비밀번호가 틀리면 그렇다고 알리고, 상한 파일과 다른 zip은 백업이 아니라고 한다', async () => {
    const d = await device();
    await filled(d);
    const { file } = await d.save();
    await expect(d.backup.openBackup(file, 'not-the-password')).rejects.toBeInstanceOf(d.backup.WrongPassword);
    await expect(d.backup.openBackup(file, '')).rejects.toBeInstanceOf(d.backup.WrongPassword);
    await expect(d.backup.openBackup(new Blob(['그냥 글']), PW)).rejects.toThrow('Journal 백업이 아니거나');
    const u = new Uint8Array(await file.arrayBuffer());
    u[Math.floor(u.length / 2)] ^= 1;
    await expect(d.backup.openBackup(new Blob([u]), PW)).rejects.toThrow('손상된');
  });

  it('그만두면 쓰던 파일을 버린다', async () => {
    const d = await device();
    await filled(d);
    const c = new AbortController();
    c.abort();
    const r = await d.save({ signal: c.signal });
    expect((r.made as Error).name).toBe('AbortError');
    expect(r.ended).toBe('abort');
  });

  it('만들어 주는 암호는 길고 압축 프로그램이 모두 읽는 글자로만 되어 있다', async () => {
    const { backup } = await device();
    const many = Array.from({ length: 50 }, backup.makePassword);
    expect(new Set(many).size).toBe(50);
    for (const p of many) expect(p).toMatch(/^([a-hj-km-np-z2-9]{5}-){4}[a-hj-km-np-z2-9]{5}$/);
    expect(backup.plainPassword('한글암호입니다열두자리')).toBe(false);
  });
});

describe('되살리기', () => {
  it('빈 기기에서 폴더, 첨부, 이전 버전, 잠겨진 메모까지 되살린다', async () => {
    const a = await device();
    const ids = await filled(a);
    await a.store.setSettings({ theme: 'dark' });
    const { file } = await a.save();
    const b = await device();
    expect(await b.load(file)).toMatchObject({ added: 2, same: 0, files: 1, versions: 1, skipped: 0 });
    const n = b.note(ids.id)!;
    expect(n.text).toBe('고쳐 쓴 글');
    expect(n.folderId).toBe(ids.folder);
    expect(b.store.getState().meta.folders.find((f) => f.id === ids.folder)!.name).toBe('현장');
    expect((await b.store.readAttachment(n.attachments[0])).size).toBe(5000);
    expect(await b.past(ids.id)).toEqual(['처음 쓴 글']);
    expect(b.store.getState().settings.theme).toBe('dark');
    expect(await b.store.unlockVault('vault-pass')).toBe(true);
    expect(JSON.stringify(await b.store.readSecret(b.note(ids.secret)!))).toContain('바나나');
    // 한 번 더 되살려도 늘어나지 않는다
    expect(await b.load(file)).toMatchObject({ added: 0, same: 2, files: 0, versions: 0 });
  });

  it('배운 글씨도 담고, 배운 것을 지운 뒤라도 되살린다', async () => {
    const d = await device();
    await filled(d);
    const hand = await import('../src/core/hand');
    await hand.editHand((h) => ({ ...h, samples: [{ id: '1', text: '회의실', read: '회의심', shape: [[0, 0, 9, 100]], at: 5 }] }));
    const { file } = await d.save();
    await hand.editHand(() => ({ samples: [], cleared: 100 }));
    await d.backup.restoreBackup(await d.backup.openBackup(file, PW), null, () => {});
    expect((await hand.loadHand()).hand).toMatchObject({ samples: [{ text: '회의실', at: 101 }], cleared: 100 });
  });
  it('블록 서랍도 담고, 그 뒤에 뺀 블록도 되살린다', async () => {
    const d = await device();
    await filled(d);
    const sym = await import('../src/core/symbols');
    const one = (id: string, n = id) => ({ id, n, k: 'desk' as const, w: 4000, h: 2000, l: [[0, 0, 4000, 2000]], mm: 1800, at: 0 });
    await sym.putSymbols([one('책상'), one('의자')], 10);
    const { file } = await d.save();
    await sym.dropSymbols(['책상'], 50);
    await sym.putSymbols([one('의자', '고친 의자')], 50);
    await d.backup.restoreBackup(await d.backup.openBackup(file, PW), null, () => {});
    expect((await sym.loadSymbols()).list.map((s) => ('gone' in s ? '-' : s.n))).toEqual(['고친 의자', '책상']);
  });
  it('뺀 기본 블록과 최근에 쓴 것도 새 기기에 되살리고, 지금 쓰는 블록은 빼지 않는다', async () => {
    const d = await device();
    await filled(d);
    let sym = await import('../src/core/symbols');
    const one = (id: string) => ({ id, n: id, k: 'desk' as const, w: 4000, h: 2000, l: [[0, 0, 4000, 2000]], mm: 1800, at: 0 });
    await sym.putSymbols([one('cad:f/d')], 10);
    await sym.dropSymbols(['std:bed10', 'std:tree'], 10);
    await sym.markUsed('cad:f/d', 20);
    const { file } = await d.save();
    const e = await device();
    sym = await import('../src/core/symbols');
    await sym.putSymbols([one('std:tree')], 5);
    await e.load(file);
    const { list } = await sym.loadSymbols();
    expect(list.filter((s) => 'gone' in s && !s.in).map((s) => s.id)).toEqual(['std:bed10']);
    expect(list.filter((s) => !('gone' in s)).map((s) => s.id)).toEqual(['cad:f/d', 'std:tree']);
    expect(sym.recentOf(list)).toEqual(['cad:f/d']);
  });
  it('되살린 메모와 첨부는 드롭박스에도 다시 올라간다', async () => {
    const a = await device();
    const ids = await filled(a);
    const { file } = await a.save();
    const b = await device();
    await b.link();
    await b.load(file);
    await b.store.syncNow();
    expect(mock.files.has(`/journal/notes/${ids.id}.json`)).toBe(true);
    expect([...mock.files.keys()].filter((k) => k.startsWith('/journal/files/'))).toHaveLength(1);
  });

  it('더 새로 쓴 쪽을 남기고 다른 쪽은 이전 버전에 둔다', async () => {
    const d = await device();
    const { id, secret } = await filled(d);
    const { file } = await d.save();
    wait(60 * 60_000);
    d.store.beginEditing(id);
    await d.store.setContent(id, text('백업한 뒤에 쓴 글'));
    // 백업에만 있던 내용이 이전 버전에 이미 있으면 또 남기지 않는다
    expect(await d.load(file)).toMatchObject({ added: 0, older: 1, same: 1 });
    expect(d.note(id)!.text).toBe('백업한 뒤에 쓴 글');
    expect((await d.past(id)).filter((t) => t === '고쳐 쓴 글')).toHaveLength(1);
    expect(d.note(secret)!.locked).toBe(true);

    const late = await d.save();
    const e = await device();
    await e.load(file);
    expect(await e.load(late.file)).toMatchObject({ newer: 1, same: 1 });
    expect(e.note(id)!.text).toBe('백업한 뒤에 쓴 글');
    expect(await e.past(id)).toContain('고쳐 쓴 글');
  });

  it('지운 메모와 그 폴더를 되살린다', async () => {
    const d = await device();
    await d.link();
    const { id, folder } = await filled(d);
    await d.store.syncNow();
    const { file } = await d.save();
    wait(60_000);
    await d.store.setTrashed([id], true);
    await d.store.deleteForever([id]);
    await d.store.removeFolders([folder], false);
    expect(d.note(id)).toBeUndefined();
    await d.load(file);
    await d.store.syncNow();
    expect(d.note(id)!.folderId).toBe(folder);
    expect(d.store.getState().meta.folders.find((f) => f.id === folder)!.deleted).toBeFalsy();
    expect((await d.store.readAttachment(d.note(id)!.attachments[0])).size).toBe(5000);
    expect(mock.files.has(`/journal/notes/${id}.json`)).toBe(true);
  });

  it('잠금 비밀번호를 새로 만든 기기에서는 열리지 않는 메모를 건너뛴다', async () => {
    const a = await device();
    await filled(a);
    const { file } = await a.save();
    const b = await device();
    await b.store.setupVault('other-pass');
    b.store.lockNow();
    await expect(b.load(file)).rejects.toThrow('먼저 잠금을 풀어');
    expect(b.store.getState().notes).toHaveLength(0);
    await b.store.unlockVault('other-pass');
    expect(await b.load(file)).toMatchObject({ added: 1, skipped: 1 });
    expect(await b.store.unlockVault('other-pass')).toBe(true);
  });

  it('이 기기에 없는 첨부와 이전 버전은 드롭박스에서 받아 담고, 기기에는 남기지 않는다', async () => {
    const a = await device();
    await a.link();
    const { id } = await filled(a);
    await a.store.syncNow();
    const att = a.note(id)!.attachments[0].id;
    const b = await device();
    await b.link();
    const before = await b.db.getFile(att);
    const { made, file } = await b.save();
    expect(made).toMatchObject({ files: 1, versions: 1, missing: [] });
    if (!before) expect(await b.db.getFile(att)).toBeUndefined();
    // 드롭박스에서도 사라진 파일은 빼고 만들되 이름을 알린다
    for (const k of [...mock.files.keys()]) if (k.startsWith('/journal/files/')) mock.files.delete(k);
    if (!before) expect((await b.save()).made).toMatchObject({ files: 0, missing: ['도면 1.pdf'] });

    const c = await device();
    await c.load(file);
    expect((await c.store.readAttachment(c.note(id)!.attachments[0])).size).toBe(5000);
  });
});

it('쓴 것을 견주는 값은 zip의 CRC-32와 같다', async () => {
  const { backup } = await device();
  const t = new backup.Tally();
  t.add(new TextEncoder().encode('1234'));
  t.add(new TextEncoder().encode('56789'));
  expect([t.size, t.crc]).toEqual([9, 0xcbf43926]);
  expect((await backup.tallyOf(new Blob(['123456789']))).crc).toBe(0xcbf43926);
});

describe('일부가 깨진 백업', () => {
  const INFO = 'data/backup.json';
  /** 바깥을 이미 풀어 둔 안쪽 zip. 글은 그대로, 나머지는 JSON으로 넣는다 */
  const zip = (o: Record<string, unknown>) =>
    new Blob([zipSync(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, strToU8(typeof v === 'string' ? v : JSON.stringify(v))]))) as Uint8Array<ArrayBuffer>]);
  const parts = async () => {
    const { newNote, emptyMeta } = await import('../src/core/model');
    return {
      [INFO]: { app: 'Journal', format: 1, at: Date.now(), notes: 1, versions: 0, files: {}, missing: [] },
      'data/notes.json': [newNote({ id: 'a', title: '가', text: '글' })],
      'data/meta.json': { ...emptyMeta(), folders: [{ id: 'f', name: '현장', parentId: null, updatedAt: 1 }] },
      'data/settings.json': {}
    };
  };

  it('메모 하나, 배운 글씨, 이전 버전 묶음이 깨져 있어도 나머지를 되살리고 몇 개인지 알린다', async () => {
    const d = await device();
    const p = await parts();
    const file = zip({
      ...p,
      'data/notes.json': [...p['data/notes.json'], null, { id: '../x' }, 3],
      'data/settings.json': '{',
      'data/hand.json': '[',
      'data/symbols.json': 'null',
      'data/versions/0.json': '깨짐',
      'data/versions/1.json': [{ note: 'a', saved: 5, edited: 5, body: { title: '예전', content: null, text: '예전 글', locked: false, enc: null, attachments: [] } }, 7]
    });
    const r = await d.load(file, '');
    expect(r).toMatchObject({ added: 1, broken: 6, versions: 1 });
    expect(d.note('a')).toMatchObject({ title: '가', text: '글' });
    expect(d.store.getState().meta.folders.some((f) => f.name === '현장')).toBe(true);
    expect(await d.past('a')).toContain('예전 글');
  });

  it('꼭 있어야 하는 것이 없거나 더 새 판이면 아무것도 바꾸지 않는다', async () => {
    const d = await device();
    const p = await parts();
    for (const [o, says] of [
      [{ ...p, [INFO]: undefined }, '백업이 아니거나'], [{ ...p, [INFO]: { app: '다른 앱', format: 1 } }, '백업이 아니거나'], [{ ...p, [INFO]: { app: 'Journal', format: '1' } }, '백업이 아니거나'],
      [{ ...p, [INFO]: { app: 'Journal', format: 999 } }, '더 새로운 Journal'], [{ ...p, 'data/notes.json': undefined }, '백업이 아니거나'], [{ ...p, 'data/notes.json': {} }, '백업이 아니거나'], [{ ...p, 'data/meta.json': '' }, '백업이 아니거나']
    ] as [Record<string, unknown>, string][]) await expect(d.load(zip(o), '')).rejects.toThrow(says);
    expect(d.store.getState().notes).toEqual([]);
  });

  it('메모가 하나도 없는 백업도 연다', async () => {
    const d = await device();
    const p = await parts();
    expect(await d.load(zip({ ...p, 'data/notes.json': [] }), '')).toMatchObject({ added: 0, broken: 0 });
  });
});

describe('마지막으로 백업한 때', () => {
  const DAY = 86_400_000;
  it('어느 기기에서든 한 달이 넘으면 알린다', async () => {
    const { backupLate, lastBackup } = await import('../src/core/model');
    const now = Date.now();
    const old = [{ createdAt: now - 400 * DAY, trashed: true }, { createdAt: now - 45 * DAY, trashed: false }];
    expect(backupLate({ backup: now - 30 * DAY }, old, now)).toBeNull();
    expect(backupLate({ backup: now - 31 * DAY }, old, now)).toEqual({ days: 31, never: false });
    // 한 번도 하지 않았으면 가장 오래된 메모부터 센다. 지운 메모는 세지 않는다
    expect(backupLate({}, old, now)).toEqual({ days: 45, never: true });
    expect(backupLate({}, [{ createdAt: now - DAY, trashed: false }], now)).toBeNull();
    expect(backupLate({}, [], now)).toBeNull();
    // 시계가 앞서간 기기가 적은 때는 믿지 않는다
    expect(lastBackup({ backup: now + 90 * DAY }, now)).toBe(0);
  });
  it('한 기기에서 백업하면 다른 기기도 알고, 늦은 쪽이 새것을 되돌리지 않는다', async () => {
    const pc = await device();
    await pc.link();
    await pc.store.backedUp(Date.now() - 40 * DAY);
    await pc.store.syncNow();
    const phone = await device();
    await phone.link();
    expect(phone.store.getState().meta.backup).toBe(Date.now() - 40 * DAY);
    await phone.store.backedUp();
    await phone.store.syncNow();
    await pc.store.backedUp(Date.now() - 10 * DAY);
    await pc.store.syncNow();
    await phone.store.syncNow();
    for (const d of [pc, phone]) expect(d.store.getState().meta.backup).toBe(Date.now());
  });
  it('9.2까지 기기와 상주 기기에 따로 적어 둔 때를 모으고, 상주 기기의 흔적을 치운다', async () => {
    const d = await device();
    await d.store.setSettings({ backupAt: Date.now() - 50 * DAY });
    await d.db.kvSet('resident', { since: 1, days: 7, backup: { at: Date.now() - 3 * DAY, size: 9, card: true, missing: 0 } });
    const { gatherBackups } = await import('../src/core/store/backup');
    await gatherBackups();
    expect(d.store.getState().meta.backup).toBe(Date.now() - 3 * DAY);
    expect(await d.db.kvGet('resident')).toBeUndefined();
    mock.put('/Journal/resident.json', '{}');
    await d.link();
    await d.store.sweepResident();
    expect(mock.files.has('/journal/resident.json')).toBe(false);
    // 한 번만 한다
    mock.put('/Journal/resident.json', '{}');
    await d.store.sweepResident();
    expect(mock.files.has('/journal/resident.json')).toBe(true);
  });
});
