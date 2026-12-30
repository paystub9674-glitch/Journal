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
    dbx,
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
    await phone.sync.queueDelete([`/journal/notes/${n.id}.json`]);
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
    await pc.sync.queueDelete([`/journal/notes/${a.id}.json`]);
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
    await pc.sync.queueDelete([`/journal/notes/${n.id}.json`]);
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
    expect(mock.json(`/journal/notes/${n.id}.json`).title).toBe('남아야 함');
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

  it('각 기기에서 배운 글씨가 합쳐지고, 지우면 모든 기기에서 없어진다', async () => {
    const one = (id: string, at: number) => ({ id, at, text: id, read: '', shape: [[0, 0, 50, 100]] });
    const learn = async (id: string, at: number) => (await import('../src/core/hand')).editHand((h) => ({ ...h, samples: [one(id, at), ...h.samples] }));
    const a = await device();
    await a.add(newNote({ id: 'n' }));
    await learn('회의실', 10);
    await a.run();
    const hand = () => JSON.parse(mock.files.get('/journal/hand.json')!.data.toString());
    expect(hand().samples.map((s: { id: string }) => s.id)).toEqual(['회의실']);
    // 두 번째 기기는 받기 전에 따로 배웠다
    const b = await device();
    const h = await import('../src/core/hand');
    await learn('견적', 20);
    await b.run();
    expect(hand().samples.map((s: { id: string }) => s.id)).toEqual(['견적', '회의실']);
    expect((await h.loadHand()).dirty).toBe(false);
    const rev = mock.files.get('/journal/hand.json')!.rev;
    await b.run();
    expect(mock.files.get('/journal/hand.json')!.rev).toBe(rev);
    await h.editHand(() => ({ samples: [], cleared: 30 }));
    await b.run();
    const c = await device();
    const late = await import('../src/core/hand');
    await learn('예전 것', 25);
    await c.run();
    expect(hand()).toEqual({ samples: [], cleared: 30 });
    expect((await late.loadHand()).hand.samples).toEqual([]);
    // 드롭박스에서 파일만 지워져도 이 기기의 것을 다시 올린다
    await learn('새것', 40);
    await c.run();
    mock.files.delete('/journal/hand.json');
    await learn('더 새것', 50);
    await c.run();
    expect(hand().samples.map((s: { id: string }) => s.id)).toEqual(['더 새것', '새것']);
  });
  it('블록 서랍은 블록마다 나중에 고친 것으로 합쳐지고, 옛 앱의 파일은 건드리지 않는다', async () => {
    const one = (id: string, n = id) => ({ id, n, k: 'desk' as const, w: 4000, h: 2000, l: [[0, 0, 4000, 2000]], mm: 1800, at: 0 });
    const a = await device();
    const sa = await import('../src/core/symbols');
    await a.add(newNote({ id: 'n' }));
    await a.run();
    expect(mock.files.has('/journal/symbols.json')).toBe(false);
    await sa.putSymbols([one('책상'), one('의자')], 10);
    await a.run();
    const file = () => JSON.parse(mock.files.get('/journal/symbols.json')!.data.toString()) as { id: string; n?: string; gone?: true }[];
    expect(file().map((s) => s.id)).toEqual(['의자', '책상']);
    // 두 번째 기기는 받기 전에 따로 담았다
    const b = await device();
    const sb = await import('../src/core/symbols');
    let heard = 0;
    const off = sb.onSymbols(() => heard++);
    await sb.putSymbols([one('소파')], 20);
    await b.run();
    expect(heard).toBeGreaterThan(1);
    off();
    expect(file()).toHaveLength(3);
    const rev = mock.files.get('/journal/symbols.json')!.rev;
    await b.run();
    expect(mock.files.get('/journal/symbols.json')!.rev).toBe(rev);
    // 한쪽은 이름을 고치고 다른 쪽은 뺀다
    await sb.putSymbols([one('책상', '새 책상')], 30);
    await sb.dropSymbols(['의자'], 30);
    await b.run();
    await a.run();
    const mine = (await sa.loadSymbols()).list;
    expect(mine.map((s) => ('gone' in s ? `-${s.id}` : s.n))).toEqual(['소파', '-의자', '새 책상']);
    // 시계가 늦은 기기에서 고쳐도 고친 것이 남는다
    await sa.putSymbols([one('책상', '또 고침')], 5);
    await a.run();
    await b.run();
    expect((await sb.loadSymbols()).list.find((s) => s.id === '책상')).toMatchObject({ n: '또 고침' });
    // 드롭박스에서 지워지면 다시 올린다
    mock.files.delete('/journal/symbols.json');
    await sa.putSymbols([one('탁자')], 40);
    await a.run();
    expect(file()).toHaveLength(4);
    // 드롭박스의 파일이 깨졌으면 이 기기의 것으로 고쳐 쓰고, 다른 메모의 동기화도 멈추지 않는다
    mock.put('/journal/symbols.json', '{깨짐');
    await b.add(newNote({ id: 'after' }));
    await b.run();
    expect(file()).toHaveLength(3);
    expect(mock.files.has('/journal/notes/after.json')).toBe(true);
    // 고쳐 쓴 기기가 아직 받지 못했던 것도 다음 기기가 채운다
    await a.run();
    expect(file()).toHaveLength(4);
  });
  it('이름에 빗금이 든 블록과 최근에 쓴 것, 뺀 기본 블록이 다시 설치한 기기에도 그대로 온다', async () => {
    const one = (id: string) => ({ id, n: id, k: 'desk' as const, w: 4000, h: 2000, l: [[0, 0, 4000, 2000]], mm: 1800, at: 0 });
    const a = await device();
    const sa = await import('../src/core/symbols');
    await sa.putSymbols([one('cad:f/d'), one('cad:문')], 10);
    await sa.dropSymbols(['std:bed10'], 10);
    // 9.3까지 이 기기에만 있던 것. 옮긴 뒤에 쓴 것이 언제나 앞에 온다
    await sa.adoptUsed(['cad:문', 'std:sofa']);
    await sa.markUsed('cad:f/d', 100);
    await sa.markUsed('cad:f/d', 200);
    await sa.adoptUsed(['std:sofa', 'std:tree']);
    await a.run();
    expect(sa.recentOf((await sa.loadSymbols()).list)).toEqual(['cad:f/d', 'cad:문', 'std:sofa', 'std:tree']);
    const b = await device();
    const sb = await import('../src/core/symbols');
    const { shelf, lostBase } = await import('../src/sheet/symbase');
    await b.run();
    const got = async () => (await sb.loadSymbols()).list;
    expect(shelf(await got()).filter((s) => s.at).map((s) => s.id).sort()).toEqual(['cad:f/d', 'cad:문'].sort());
    expect(lostBase(await got()).map((s) => s.id)).toEqual(['std:bed10']);
    expect(sb.recentOf(await got())).toEqual(['cad:f/d', 'cad:문', 'std:sofa', 'std:tree']);
    // 한 기기에서 빼면 다른 기기의 목록에서도 빠지고, 다시 옮겨도 돌아오지 않는다
    await sb.unmarkUsed('cad:문', 300);
    await b.run();
    await a.run();
    await sa.adoptUsed(['cad:문']);
    expect(sa.recentOf((await sa.loadSymbols()).list)).toEqual(['cad:f/d', 'std:sofa', 'std:tree']);
    expect(shelf((await sa.loadSymbols()).list).some((s) => s.id === 'cad:문')).toBe(true);
  });
  it('필압을 맞추지 않은 기기는 다른 기기에서 맞춘 값을 쓴다', async () => {
    const tune = (at: number, soft = 0.1) => ({ soft, mid: 0.3, hard: 0.7, wobble: 0.5, at });
    const a = await device();
    const ha = await import('../src/core/hand');
    const da = await import('../src/core/db');
    // 6.2까지 이 기기에만 두던 값도 나눈다
    await da.kvSet('tune', tune(10));
    await a.add(newNote({ id: 'n' }));
    await a.run();
    expect(await ha.tuneHere()).toEqual({ tune: tune(10), own: true });
    expect(await da.kvGet('tune')).toBeUndefined();
    const b = await device();
    const hb = await import('../src/core/hand');
    expect(await hb.tuneHere()).toEqual({ tune: null, own: false });
    await b.run();
    expect(await hb.tuneHere()).toEqual({ tune: tune(10), own: false });
    // 여기서 맞추면 서로의 값을 바꾸지 않는다
    await hb.setTune(tune(20, 0.2), 20);
    await b.run();
    await a.run();
    expect([(await ha.tuneHere()).tune!.soft, (await hb.tuneHere()).tune!.soft]).toEqual([0.1, 0.2]);
    // 기본값으로 되돌린 기기는 다른 기기의 값을 가져오지 않고, 새 기기는 가장 나중 것을 쓴다
    await ha.setTune(null, 30);
    await a.run();
    expect(await ha.tuneHere()).toEqual({ tune: null, own: true });
    const c = await device();
    const hc = await import('../src/core/hand');
    await c.run();
    expect((await hc.tuneHere()).tune!.soft).toBe(0.2);
    // 글씨를 지워도 필압은 남는다
    await hc.editHand((h) => ({ ...h, samples: [], cleared: 40 }));
    await c.run();
    expect((await hc.tuneHere()).tune!.soft).toBe(0.2);
  });
  it('바뀐 것을 알아차리지 못했어도 일주일에 한 번은 배운 것을 직접 견준다', async () => {
    const one = (id: string, at: number) => ({ id, at, text: id, read: '', shape: [[0, 0, 50, 100]] });
    const a = await device();
    const h = await import('../src/core/hand');
    const db = await import('../src/core/db');
    await a.add(newNote({ id: 'n' }));
    await h.editHand((x) => ({ ...x, samples: [one('하나', 10)] }));
    await a.run();
    // 목록에는 나오지 않게 바뀌었다
    const f = mock.files.get('/journal/hand.json')!;
    f.data = Buffer.from(JSON.stringify({ samples: [one('둘', 20)], cleared: 0 }));
    const words = async () => (await h.loadHand()).hand.samples.map((s) => s.id);
    await a.run();
    expect(await words()).toEqual(['하나']);
    await db.kvUpdate<number>('handAt', 0, (t) => t - 7 * 86_400_000);
    await a.run();
    expect(await words()).toEqual(['둘', '하나']);
    expect(JSON.parse(mock.files.get('/journal/hand.json')!.data.toString()).samples).toHaveLength(2);
  });
  it('첨부 파일을 올린다', async () => {
    const pc = await device();
    await pc.db.putFile({ id: 'a.png', blob: new Blob(['그림']), uploaded: false });
    await pc.run();
    expect(mock.files.get('/journal/files/a.png')!.data.toString()).toBe('그림');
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
  it('로그인하려는 화면은 코드로 짧은 연결만 받는다', async () => {
    vi.resetModules();
    const { allowUrl, Dropbox, finishBrief } = await import('../src/core/dropbox');
    expect(new URL(allowUrl('k', 'c', { token_access_type: 'online' })).searchParams.getAll('token_access_type')).toEqual(['online']);
    // 예전 버전의 휴대폰이 허용하면 오래가는 연결도 함께 온다
    const auth = await finishBrief('k', 'v', 'app-code');
    expect(auth.refreshToken).toBe('');
    expect(auth.pass!.until - Date.now()).toBeGreaterThan(3_600_000);
    expect(JSON.stringify(auth)).not.toContain('refresh-app');
    expect(new Dropbox(auth).ends).toBe(auth.pass!.until);
    expect((await finishBrief('k', 'v', 'brief-code')).pass!.token).toBe('access-app');
    await expect(finishBrief('k', 'v', 'bad')).rejects.toThrow();
  });
});

describe('앱 이름이 바뀌기 전의 드롭박스 폴더', () => {
  const keys = (dir: string) => [...mock.files.keys()].filter((k) => k.startsWith(dir)).sort();
  /** 3.0까지 쓰던 때로 되돌린다: 폴더는 /리메모이고 기기에는 그 폴더를 본 기록만 있다 */
  async function before(...all: Awaited<ReturnType<typeof device>>[]) {
    await all[0].dbx.move('/Journal', '/리메모');
    for (const d of all) {
      await d.db.kvSet('root', null);
      await d.db.kvSet('cursor', (await d.dbx.list('/리메모', null)).cursor);
      for (const r of await d.db.allRecs()) await d.db.updateRec(r.id, (x) => x && { ...x, rev: mock.files.get(`/리메모/notes/${r.id}.json`)?.rev ?? null });
    }
  }

  it('옛 버전에서 필기만 한 메모도 그대로 연다', async () => {
    const n = newNote({ title: '필기', attachments: [{ id: 'p.paper', name: '필기', mime: 'application/x-rememo-paper', size: 0 }] });
    mock.put(`/리메모/notes/${n.id}.json`, JSON.stringify(n));
    const pc = await device();
    await pc.run();
    expect((await pc.db.allRecs())[0].note.attachments[0].mime).toBe('application/x-journal-paper');
  });

  it('폴더 이름을 바꾸고 두 기기가 이어서 동기화한다', async () => {
    const pc = await device();
    const phone = await device();
    const [a, b, c] = ['가', '나', '다'].map((t) => newNote({ title: t }));
    for (const n of [a, b, c]) await pc.add(n);
    await pc.db.putFile({ id: 'a.png', blob: new Blob(['그림']), uploaded: false });
    await pc.run();
    await phone.run();
    await before(pc, phone);
    // 아직 올리지 못한 수정과 삭제도 이어진다
    await phone.edit(a.id, { title: '가-휴대폰' });
    await phone.db.updateRec(b.id, () => null);
    await phone.sync.queueDelete([`/리메모/notes/${b.id}.json`]);
    await pc.run();
    expect(keys('/리메모')).toEqual([]);
    expect(keys('/journal/').filter((k) => !/^\/journal\/(claude|log)\//.test(k))).toHaveLength(5);
    await phone.run();
    await pc.run();
    for (const d of [pc, phone]) expect((await d.all()).map((n) => n.title).sort()).toEqual(['가-휴대폰', '다']);
    expect(mock.text('/journal/files/a.png')).toBe('그림');
    // 다음부터는 옮기기를 다시 하지 않는다
    mock.calls.length = 0;
    await pc.run();
    expect(mock.calls).not.toContain('/2/files/move_v2');
  });

  it('옛 버전 앱이 옛 폴더를 다시 만들어도 양쪽 메모가 모두 남는다', async () => {
    const pc = await device();
    const phone = await device();
    const a = newNote({ title: '함께 쓰던 메모' });
    await pc.add(a);
    await pc.run();
    await phone.run();
    await before(pc, phone);
    await pc.run();
    const late = newNote({ title: '옛 앱에서 쓴 메모' });
    await phone.add(late);
    await phone.db.updateRec(late.id, (r) => r && { ...r, base: late, rev: mock.put(`/리메모/notes/${late.id}.json`, JSON.stringify(late)).rev, dirty: false });
    await phone.run();
    await pc.run();
    for (const d of [pc, phone]) expect((await d.all()).map((n) => n.title).sort()).toEqual(['옛 앱에서 쓴 메모', '함께 쓰던 메모']);
    expect(keys('/journal/notes/')).toHaveLength(2);
  });

  it('새로 연결한 기기도 옛 폴더의 메모를 받는다', async () => {
    const pc = await device();
    await pc.add(newNote({ title: '가' }));
    await pc.run();
    await before(pc);
    const tablet = await device();
    await tablet.run();
    expect((await tablet.all()).map((n) => n.title)).toEqual(['가']);
    expect(keys('/리메모')).toEqual([]);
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
