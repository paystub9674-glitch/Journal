import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNote, type Note } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  return () => mock.close();
});
beforeAll(() => vi.useRealTimers());
afterAll(() => vi.unstubAllEnvs());

/** 저장소가 따로 있는 기기 하나를 흉내 낸다 */
async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const sync = await import('../src/core/sync');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: '' });
  return {
    db,
    sync,
    run: () => sync.syncOnce(dbx),
    add: (n: Note) => db.updateRec(n.id, () => ({ id: n.id, note: n, base: null, rev: null, dirty: true })),
    edit: (id: string, p: Partial<Note>, at = Date.now()) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: at }, dirty: true }),
    note: async (id: string) => (await db.getRec(id))?.note,
    all: async () => (await db.allRecs()).map((r) => r.note)
  };
}
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });

describe('여러 기기 동기화', () => {
  it('한 기기에서 만든 메모가 다른 기기에 나타나고, 지우면 사라진다', async () => {
    const pc = await device();
    const phone = await device();
    const n = newNote({ title: '장보기', content: text('우유'), text: '우유' });
    await pc.add(n);
    await pc.run();
    await phone.run();
    expect(await phone.note(n.id)).toEqual(n);

    await phone.db.updateRec(n.id, () => null);
    await phone.sync.queueDelete([`/리메모/notes/${n.id}.json`]);
    await phone.run();
    await pc.run();
    expect(await pc.all()).toEqual([]);
  });

  it('서로 다른 항목을 동시에 바꾸면 둘 다 남는다', async () => {
    const pc = await device();
    const phone = await device();
    const n = newNote({ title: 'a', tags: ['t1'] });
    await pc.add(n);
    await pc.run();
    await phone.run();
    await pc.edit(n.id, { folderId: 'f1', tags: ['t1', 't2'] });
    await phone.edit(n.id, { color: 'red', tags: ['t3'] });
    await pc.run();
    await phone.run();
    await pc.run();
    for (const d of [pc, phone]) {
      const x = (await d.note(n.id))!;
      expect([x.folderId, x.color, [...x.tags].sort()]).toEqual(['f1', 'red', ['t2', 't3']]);
      expect(await d.all()).toHaveLength(1);
    }
  });

  it('같은 글을 동시에 고치면 밀려난 쪽을 사본으로 남긴다', async () => {
    const pc = await device();
    const phone = await device();
    const n = newNote({ title: '회의', content: text('원본'), text: '원본' });
    await pc.add(n);
    await pc.run();
    await phone.run();
    const now = Date.now();
    await pc.edit(n.id, { content: text('PC 수정'), text: 'PC 수정', editedAt: now + 1 }, now + 1);
    await phone.edit(n.id, { content: text('폰 수정'), text: '폰 수정', editedAt: now + 2 }, now + 2);
    await pc.run();
    await phone.run();
    await pc.run();
    for (const d of [pc, phone]) {
      const all = await d.all();
      expect(all.map((x) => x.text).sort()).toEqual(['PC 수정', '폰 수정']);
      expect((await d.note(n.id))!.text).toBe('폰 수정');
    }
  });

  it('PC가 알림을 늦게 처리해도, 울린 뒤 휴대폰에서 다시 보관한 것이 이긴다', async () => {
    const { settle } = await import('../src/core/reminders');
    const pc = await device();
    const phone = await device();
    const at = Date.now() - 60_000;
    const n = newNote({ title: '약', archived: true, archivedAt: at - 1000, reminder: { start: at, at, repeat: 'none' }, updatedAt: at - 1000 });
    await pc.add(n);
    await pc.run();
    await phone.run();
    await phone.db.updateRec(n.id, (r) => r && { ...r, note: settle(r.note, Date.now())!, dirty: true });
    await phone.edit(n.id, { archived: true, archivedAt: Date.now(), firedAt: null });
    await phone.run();
    await pc.db.updateRec(n.id, (r) => r && { ...r, note: settle(r.note, Date.now())!, dirty: true });
    expect((await pc.note(n.id))!.archived).toBe(false);
    await pc.run();
    await phone.run();
    for (const d of [pc, phone]) expect((await d.note(n.id))!).toMatchObject({ archived: true, firedAt: null, reminder: null });
  });

  it('두 기기가 같은 알림을 각자 처리해도 결과가 같고 사본이 생기지 않는다', async () => {
    const { settle } = await import('../src/core/reminders');
    const pc = await device();
    const phone = await device();
    const at = Date.now() - 1000;
    const n = newNote({ archived: true, archivedAt: at - 1, title: 'x', reminder: { start: at, at, repeat: 'daily' } });
    await pc.add(n);
    await pc.run();
    await phone.run();
    for (const d of [pc, phone]) await d.db.updateRec(n.id, (r) => r && { ...r, note: settle(r.note, Date.now())!, dirty: true });
    await pc.run();
    await phone.run();
    await pc.run();
    expect(await pc.all()).toEqual(await phone.all());
    expect((await pc.all())[0].archived).toBe(false);
    expect((await pc.db.allRecs())[0].dirty).toBe(false);
    expect((await phone.db.allRecs())[0].dirty).toBe(false);
  });

  it('메모 450개를 한꺼번에 올리고 다른 기기에서 모두 받는다', async () => {
    const pc = await device();
    const phone = await device();
    mock.state.pageSize = 100;
    const notes = Array.from({ length: 450 }, (_, i) => newNote({ title: `메모 ${i}` }));
    for (const n of notes) await pc.add(n);
    await pc.run();
    expect(mock.calls.filter((c) => c.endsWith('finish_batch_v2'))).toHaveLength(3);
    await phone.run();
    expect(await phone.all()).toHaveLength(450);
    expect((await pc.db.allRecs()).some((r) => r.dirty)).toBe(false);
  });

  it('요청 제한과 커서 초기화를 견딘다', async () => {
    const pc = await device();
    const phone = await device();
    const a = newNote({ title: 'a' });
    const b = newNote({ title: 'b' });
    await pc.add(a);
    await pc.add(b);
    mock.state.failNext = 2;
    await pc.run();
    await phone.run();
    await pc.db.updateRec(a.id, () => null);
    await pc.sync.queueDelete([`/리메모/notes/${a.id}.json`]);
    await pc.run();
    mock.state.resetCursor = true;
    await phone.run();
    expect((await phone.all()).map((n) => n.title)).toEqual(['b']);
  });

  it('다른 기기에서 지운 메모라도 이 기기에서 고친 내용이 있으면 살린다', async () => {
    const pc = await device();
    const phone = await device();
    const n = newNote({ title: 'a' });
    await pc.add(n);
    await pc.run();
    await phone.run();
    await pc.db.updateRec(n.id, () => null);
    await pc.sync.queueDelete([`/리메모/notes/${n.id}.json`]);
    await pc.run();
    await phone.edit(n.id, { title: '고침' });
    await phone.run();
    await pc.run();
    expect((await pc.all()).map((x) => x.title)).toEqual(['고침']);
  });

  it('연결을 끊었다가 비어 있는 다른 계정에 연결해도 메모가 지워지지 않는다', async () => {
    const pc = await device();
    const n = newNote({ title: '남아야 함' });
    await pc.add(n);
    await pc.run();
    await pc.sync.forgetRemote();
    mock.files.clear();
    await pc.run();
    expect(await pc.all()).toHaveLength(1);
    expect(mock.json(`/리메모/notes/${n.id}.json`).title).toBe('남아야 함');
  });

  it('같은 계정에 다시 연결해도 사본이 생기지 않는다', async () => {
    const pc = await device();
    await pc.add(newNote({ title: 'a', content: text('본문'), text: '본문' }));
    await pc.run();
    await pc.sync.forgetRemote();
    await pc.run();
    expect(await pc.all()).toHaveLength(1);
  });

  it('폴더와 태그를 각 기기에서 만들어도 합쳐진다', async () => {
    const pc = await device();
    const phone = await device();
    await pc.sync.editMeta((m) => ({ ...m, folders: [{ id: 'f1', name: '업무', parentId: null, updatedAt: 1 }] }));
    await phone.sync.editMeta((m) => ({ ...m, tags: [{ id: 't1', name: '급함', updatedAt: 1 }] }));
    await pc.run();
    await phone.run();
    await pc.run();
    for (const d of [pc, phone]) {
      const { meta } = await d.sync.loadMeta();
      expect([meta.folders.length, meta.tags.length]).toEqual([1, 1]);
    }
  });

  it('첨부 파일을 올린다', async () => {
    const pc = await device();
    await pc.db.putFile({ id: 'a.png', blob: new Blob(['그림']), uploaded: false });
    await pc.run();
    expect(mock.files.get('/리메모/files/a.png').data.toString()).toBe('그림');
    expect(await pc.db.pendingFileIds()).toEqual([]);
  });
});

describe('연결 오류 안내', () => {
  it('흔한 실수는 고치는 방법을 알려준다', async () => {
    const { DbxError } = await import('../src/core/dropbox');
    expect(new DbxError(400, 'invalid_client: Invalid client_id').message).toContain('앱 키가 맞지 않습니다');
    expect(new DbxError(401, 'missing_scope/..').message).toContain('Permissions');
    vi.resetModules();
    const fresh = await import('../src/core/dropbox');
    await expect(fresh.finishAuth('k', 'v', 'bad')).rejects.toThrow('코드를 다시 받아');
  });
});

describe('메모 잠금', () => {
  it('맞는 비밀번호로만 풀리고, 비밀번호를 바꿔도 예전 메모를 연다', async () => {
    const v = await import('../src/core/vault');
    const { vault, key } = await v.createVault('비밀번호1');
    const s = await v.seal(key, { content: text('통장'), text: '통장' });
    expect(JSON.stringify(s)).not.toContain('통장');
    expect(await v.openVault(vault, '틀림')).toBeNull();
    const next = (await v.changePassword(vault, '비밀번호1', '새비밀번호'))!;
    expect(await v.openVault(next, '비밀번호1')).toBeNull();
    const k2 = (await v.openVault(next, '새비밀번호'))!;
    expect((await v.unseal(k2, s)).text).toBe('통장');
    const blob = await v.sealBlob(key, new Blob(['사진']));
    expect(await (await v.unsealBlob(k2, blob, 'text/plain')).text()).toBe('사진');
  }, 20_000);
});
