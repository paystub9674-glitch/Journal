import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNote, type Note } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  return () => mock.close();
});
afterAll(() => vi.unstubAllEnvs());
async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const sync = await import('../src/core/sync');
  const store = await import('../src/core/store');
  const gone = await import('../src/core/gone');
  const lost = await import('../src/core/lost');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: '' });
  return {
    db, sync, dbx, store, gone, lost,
    run: () => sync.syncOnce(dbx),
    add: (n: Note) => db.updateRec(n.id, () => ({ id: n.id, note: n, base: null, rev: null, dirty: true })),
    edit: (id: string, p: Partial<Note>, at = Date.now()) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: at }, dirty: true }),
    auto: (id: string, p: Partial<Note>) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p }, dirty: true }),
    note: async (id: string) => (await db.getRec(id))?.note,
    all: async () => (await db.allRecs()).map((r) => r.note),
    kill: async (id: string) => { await gone.bury(id, null); }
  };
}
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });
const pair = async (init: Partial<Note> = {}) => {
  const [pc, phone] = [await device(), await device()];
  const n = newNote({ title: '회의', content: text('원본'), text: '원본', ...init });
  await pc.add(n); await pc.run(); await phone.run();
  return { pc, phone, n };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const titles = async (d: Awaited<ReturnType<typeof device>>) => (await d.all()).map((x) => x.title).sort();
const says = async (d: Awaited<ReturnType<typeof device>>) => (await d.store.allLogs()).flatMap((l) => l.list.map((x) => `${x.what} ${x.title}`));

describe('지운 메모가 되살아나지 않는다', () => {
  it.each([true, false])('목록을 여러 쪽으로 받는 사이에 다른 기기가 지워도 남은 메모를 모두 받는다 (폴더 전체 %s)', async (all) => {
    const d = await device();
    const names = ['a', 'b', 'c', 'd', 'e'].map((x) => `/journal/notes/${x}.json`);
    for (const x of names) mock.put(x, '{}');
    mock.state.pageSize = 2;
    // 둘째 쪽을 달라고 할 때 첫째 쪽에 있던 것을 지운다
    let once = false;
    mock.state.cut = (url: string) => { if (url.endsWith('/continue') && !once) { once = true; mock.removePath(names[0]); } return null; };
    const got = all ? (await d.dbx.list('/Journal/notes', null)).entries : await d.dbx.children('/Journal/notes');
    expect(once).toBe(true);
    expect(got.map((e) => e.path_lower)).toEqual(expect.arrayContaining(names.slice(1)));
  });
  it('다른 기기가 키워드처럼 저절로 바꾼 것은 완전히 지운 메모를 되살리지 못한다', async () => {
    const { pc, phone, n } = await pair();
    await phone.kill(n.id); await phone.run();
    await pc.auto(n.id, { autoKeywords: ['회의'] });
    await pc.run(); await phone.run();
    expect((await phone.all()).map((x) => x.title)).toEqual([]);
  });
  it('연결을 끊었다가 다시 이은 기기도 되살리지 못한다', async () => {
    const { pc, phone, n } = await pair();
    const m = newNote({ title: '남는 메모' }); await phone.add(m);
    await phone.kill(n.id); await phone.run();
    await pc.sync.forgetRemote();
    await pc.run(); await phone.run();
    expect((await phone.all()).map((x) => x.title)).toEqual(['남는 메모']);
  });
  it('지운 것을 올리기 전에 다시 연결해도 지운 채로 있다', async () => {
    const { pc, phone, n } = await pair();
    await pc.kill(n.id); await pc.sync.forgetRemote(); await pc.run(); await phone.run();
    expect((await pc.all()).map((x) => x.title)).toEqual([]);
  });
  it('Deleted로 옮긴 메모가 다시 연결한 기기 때문에 돌아오지 않는다', async () => {
    const { pc, phone, n } = await pair();
    await phone.edit(n.id, { trashed: true, trashedAt: Date.now() }, Date.now() + 10); await phone.run();
    await pc.edit(n.id, { color: 'red' }, Date.now() + 1000);
    await pc.sync.forgetRemote(); await pc.run(); await phone.run();
    expect((await phone.note(n.id))!.trashed).toBe(true);
  });
  it('7.3까지의 앱이 지운 메모를 다시 올리면 Deleted에 두고, 글을 더 썼으면 살린다', async () => {
    const { pc, phone, n } = await pair();
    const old = (await phone.note(n.id))!;
    await phone.kill(n.id); await phone.run(); await pc.run();
    await phone.dbx.upload(`/journal/notes/${n.id}.json`, JSON.stringify({ ...old, autoKeywords: ['회의'] }), 'add');
    await phone.run(); await pc.run();
    expect([(await pc.note(n.id))?.trashed, (await phone.note(n.id))?.trashed]).toEqual([true, true]);

    await phone.kill(n.id); await phone.run(); await pc.run();
    const at = Date.now() + 1000;
    await phone.dbx.upload(`/journal/notes/${n.id}.json`, JSON.stringify({ ...old, content: text('더 쓴 글'), text: '더 쓴 글', editedAt: at, updatedAt: at }), 'add');
    await phone.run(); await pc.run();
    expect([(await pc.note(n.id))?.trashed, (await phone.note(n.id))?.text]).toEqual([false, '더 쓴 글']);
  });
});

describe('두 기기가 차례로 완전히 지운다', () => {
  it('먼저 지운 기기가 알던 옛 글이 다시 올라와 있어도, 나중에 지운 기기가 남겨 두지 않는다', async () => {
    const { pc, phone, n } = await pair();
    const [old, tab] = [(await pc.note(n.id))!, await device()];
    const { title, content, text: t, locked, enc, attachments } = old;
    await pc.db.editVersions([{ key: `${n.id}/1`, note: n.id, saved: 1, edited: old.editedAt, files: false, uploaded: true, body: { title, content, text: t, locked, enc, attachments } }]);
    await pc.edit(n.id, { content: text('더 쓴 글'), text: '더 쓴 글', editedAt: Date.now() + 5, trashed: true, trashedAt: Date.now() }, Date.now() + 5);
    await pc.run(); await tab.run();
    await pc.kill(n.id); await pc.run();
    // 연결을 끊어 두었던 기기가 기록을 보기 바로 전에 옛 글을 올렸다
    await phone.dbx.upload(`/journal/notes/${n.id}.json`, JSON.stringify(old), 'add');
    await pc.run();
    await tab.kill(n.id); await tab.run(); await pc.run(); await phone.run();
    expect([...await tab.all(), ...await pc.all(), ...await phone.all()].map((x) => x.text)).toEqual([]);
  });
});

describe('쓴 글이 없어지지 않는다', () => {
  it('버리는 사이 다른 기기에서 고친 메모는 Deleted로 들어가지 않는다', async () => {
    const { pc, phone, n } = await pair();
    await pc.edit(n.id, { trashed: true, trashedAt: Date.now() });
    await phone.edit(n.id, { content: text('더 쓴 글'), text: '더 쓴 글', editedAt: Date.now() + 5 }, Date.now() + 5);
    await pc.run(); await phone.run(); await pc.run();
    expect((await phone.note(n.id))!.trashed).toBe(false);
  });
  it('완전히 지우는 사이 다른 기기에서 고친 글은 남는다', async () => {
    const { pc, phone, n } = await pair();
    await pc.kill(n.id);
    await phone.edit(n.id, { content: text('더 쓴 글'), text: '더 쓴 글', editedAt: Date.now() + 5 }, Date.now() + 5);
    await phone.run(); await pc.run(); await phone.run();
    expect((await phone.all()).map((x) => x.text)).toEqual(['더 쓴 글']);
  });
  it('빈 새 메모를 닫아도 그 사이 다른 기기가 쓴 글은 남는다', async () => {
    const [pc, phone] = [await device(), await device()];
    const n = await pc.store.addNote({});
    await pc.run(); await phone.run();
    await phone.edit(n.id, { content: text('휴대폰 글'), text: '휴대폰 글', editedAt: Date.now() + 5 }, Date.now() + 5);
    await phone.run();
    await pc.store.finishEditing(n.id, true);
    await pc.run(); await phone.run();
    expect((await phone.all()).map((x) => x.text)).toEqual(['휴대폰 글']);
  });
  it('읽지 못하는 파일이 있어도 나머지는 동기화한다', async () => {
    const { pc, phone } = await pair();
    await phone.dbx.upload('/journal/notes/broken.json', '{"id":"broken","tit', 'add');
    const m = newNote({ title: '새로 쓴 메모' }); await pc.add(m);
    const err = await pc.run().then(() => null, (e) => String(e));
    await phone.run().catch(() => {});
    expect([err, await titles(phone)]).toEqual([null, ['새로 쓴 메모', '회의']]);
    expect(Object.keys(await phone.sync.loadBad())).toEqual(['/journal/notes/broken.json']);
    // 고쳐지면 알림도 사라진다
    await phone.dbx.upload('/journal/notes/broken.json', JSON.stringify(newNote({ id: 'broken', title: '고친 것' })), 'overwrite');
    await pc.run();
    expect([await titles(pc), Object.keys(await pc.sync.loadBad())]).toEqual([['고친 것', '새로 쓴 메모', '회의'], []]);
  });
  it('다른 기기가 지운 메모에 이어서 쓴 글은 남는다', async () => {
    const [pc, phone] = [await device(), await device()];
    const n = await pc.store.addNote({ title: '회의', content: text('원본'), text: '원본' });
    await pc.run(); await phone.run();
    await phone.kill(n.id); await phone.run();
    await pc.run(); // 화면에는 아직 열려 있다
    await pc.store.setContent(n.id, text('이어서 쓴 긴 글'));
    await pc.run();
    expect((await pc.all()).map((x) => x.text)).toEqual(['이어서 쓴 긴 글']);
  });
  it('올렸다는 답을 받지 못한 뒤에 더 써도 사본이 생기지 않는다', async () => {
    const { pc, phone, n } = await pair();
    await pc.edit(n.id, { content: text('가'), text: '가', editedAt: Date.now() });
    const r = (await pc.db.getRec(n.id))!;
    await pc.sync.markSent([r.note]);
    await pc.dbx.upload(`/journal/notes/${n.id}.json`, JSON.stringify(r.note), { '.tag': 'update', update: r.rev! });
    await wait(5);
    await pc.edit(n.id, { content: text('가나'), text: '가나', editedAt: Date.now() });
    await pc.run(); await phone.run();
    expect((await phone.all()).map((x) => x.text)).toEqual(['가나']);
  });
  it('올렸다는 답을 받지 못한 글 위에 다른 기기가 이어 썼으면 사본이 생기지 않는다', async () => {
    const { pc, phone, n } = await pair();
    const m = newNote({ title: '새 메모', content: text('새'), text: '새' });
    await phone.add(m);
    await phone.edit(n.id, { content: text('휴대폰'), text: '휴대폰', editedAt: Date.now() });
    mock.state.cut = (url: string) => (url.includes('/upload') ? 'after' : null);
    for (let i = 0; i < 2; i++) await phone.run().catch(() => {});
    mock.state.cut = undefined;
    for (const add of [' PC', ' PC에서 한 번 더']) {
      await pc.run();
      for (const id of [m.id, n.id]) { const t = `${(await pc.note(id))!.text}${add}`; await pc.edit(id, { content: text(t), text: t, editedAt: Date.now() }); }
      await pc.run();
    }
    await phone.run(); await pc.run();
    for (const d of [phone, pc]) expect((await d.all()).map((x) => x.text).sort()).toEqual(['새 PC PC에서 한 번 더', '휴대폰 PC PC에서 한 번 더']);
  });
  it('드롭박스에 닿지 못한 글과 다른 기기의 글이 겹치면 둘 다 남긴다', async () => {
    const { pc, phone, n } = await pair();
    await phone.edit(n.id, { content: text('휴대폰'), text: '휴대폰', editedAt: Date.now() });
    mock.state.cut = (url: string) => (url.includes('/upload') ? 'before' : null);
    await phone.run().catch(() => {});
    mock.state.cut = undefined;
    await pc.edit(n.id, { content: text('PC'), text: 'PC', editedAt: Date.now() + 5 });
    await pc.run(); await phone.run(); await pc.run();
    for (const d of [phone, pc]) expect((await d.all()).map((x) => x.text).sort()).toEqual(['PC', '휴대폰']);
  });
  it('올렸다는 답을 받지 못한 채 이어 쓴 글은, 비슷한 때 다른 기기가 고치고 지웠어도 남는다', async () => {
    const [pc, phone] = [await device(), await device()];
    await pc.run(); await phone.run();
    const n = newNote({ title: '회의', content: text('원본'), text: '원본' });
    await pc.add(n);
    mock.state.cut = (url: string) => (url.includes('/upload') ? 'after' : null);
    await pc.run().catch(() => {});
    mock.state.cut = undefined;
    await phone.run();
    const at = Date.now();
    await pc.edit(n.id, { content: text('원본에 더 씀'), text: '원본에 더 씀', editedAt: at }, at);
    await phone.edit(n.id, { content: text('휴대폰이 고침'), text: '휴대폰이 고침', editedAt: at + 5 }, at + 5);
    await phone.kill(n.id); await phone.run();
    await pc.run(); await phone.run();
    expect([(await pc.all()).map((x) => x.text), (await phone.all()).map((x) => x.text)]).toEqual([['원본에 더 씀'], ['원본에 더 씀']]);
  });
  it('드롭박스에서 메모 파일이 한꺼번에 없어지면 기록에 남기고, 이 기기에서 되찾을 수 있다', async () => {
    const [pc, phone] = [await device(), await device()];
    for (let i = 0; i < 20; i++) await pc.add(newNote({ title: `메모 ${i}`, text: 'x', content: text('x') }));
    await pc.run(); await phone.run();
    for (const x of (await pc.all()).slice(0, 15)) await pc.dbx.remove(`/journal/notes/${x.id}.json`);
    await phone.run();
    // 9.1부터는 멈추고 묻는다(test/mass.test.ts). 지워도 된다고 답한 뒤를 본다
    expect(await phone.all()).toHaveLength(20);
    await phone.sync.answerHeld('drop');
    await phone.run();
    expect(await phone.all()).toHaveLength(5);
    expect((await says(phone)).filter((x) => x.startsWith('gone'))).toHaveLength(15);
    const found: string[] = [];
    await phone.lost.findLost(null, new Set((await phone.all()).map((x) => x.id)), (f) => f && found.push(f.note.title));
    expect(found).toHaveLength(15);
  });
  it('화면에 아직 나오지 않은 다른 기기의 글을 덮어쓰지 않는다', async () => {
    const d = await device();
    const n = await d.store.addNote({ title: '회의', content: text('원본'), text: '원본' });
    // 동기화가 저장소에 넣었지만 화면은 아직 예전 글이다
    await d.edit(n.id, { content: text('휴대폰 글'), text: '휴대폰 글' });
    await d.store.setContent(n.id, text('원본에 이어 쓴 글'));
    expect((await d.all()).map((x) => [x.title, x.text]).sort()).toEqual([['회의 (겹친 수정본)', '휴대폰 글'], ['회의', '원본에 이어 쓴 글']]);
    // 글이 아닌 것만 바꾸면 다른 기기의 글을 그대로 둔다
    await d.edit(n.id, { content: text('또 휴대폰 글'), text: '또 휴대폰 글' });
    await d.store.setReadOnly(n.id, true);
    expect([(await d.note(n.id))!.text, (await d.all()).length]).toEqual(['또 휴대폰 글', 2]);
  });
  it('화면에 아직 나오지 않은 다른 기기의 글은 완전히 지우지 않는다', async () => {
    const d = await device();
    const n = await d.store.addNote({ title: '회의', content: text('원본'), text: '원본' });
    await d.edit(n.id, { content: text('휴대폰 글'), text: '휴대폰 글' });
    await d.store.deleteForever([n.id]);
    expect(d.store.getState().notes.map((x) => x.text)).toEqual(['휴대폰 글']);
    await d.store.deleteForever([n.id]);
    expect(await d.all()).toEqual([]);
  });
  it('지웠던 메모를 되살리면 다른 기기에서도 되살아나고, 첨부도 돌아온다', async () => {
    const [pc, phone] = [await device(), await device()];
    const n = await pc.store.addNote({ title: '사진', content: text('글'), text: '글' });
    const a = await pc.store.attach(n.id, new Blob(['그림']), 'a.txt');
    await pc.run(); await phone.run();
    await phone.kill(n.id); await phone.run(); await phone.run();
    expect(mock.files.has(`/journal/files/${a!.id}`)).toBe(false);
    await pc.run();
    expect(await titles(pc)).toEqual([]);

    // 지운 기기는 이 메모를 받은 적이 있을 뿐이라 이 기기에는 남은 것이 없다. 드롭박스에서 찾는다.
    const found: import('../src/core/lost').Found[] = [];
    await phone.lost.findLost(phone.dbx, new Set(), (f) => f && found.push(f));
    expect(found.map((f) => [f.note.title, f.at > 0])).toEqual([['사진', true]]);
    expect(await phone.lost.undelete(phone.dbx, `/journal/files/${a!.id}`)).toBe(true);
    await phone.gone.unbury([n.id]);
    await phone.add({ ...found[0].note, updatedAt: Date.now() });
    await phone.run(); await pc.run(); await phone.run();
    expect([await titles(pc), await titles(phone), mock.files.has(`/journal/files/${a!.id}`)]).toEqual([['사진'], ['사진'], true]);
  });
  it('판 번호로 읽을 수 없어도 잠시 되살려 읽고 흔적을 남기지 않는다', async () => {
    const { pc, phone, n } = await pair();
    await phone.kill(n.id); await phone.run();
    mock.state.noRev = true;
    const found: string[] = [];
    await phone.lost.findLost(phone.dbx, new Set(), (f) => f && found.push(f.note.text));
    expect(found).toEqual(['원본']);
    expect([...mock.files.keys()].filter((k) => k.includes('/found/') || k.includes('/notes/'))).toEqual([]);
    await pc.run();
    expect(await titles(pc)).toEqual([]);
  });
});

describe('메모 기록', () => {
  it('어느 기기가 언제 왜 지웠는지 다른 기기에서도 볼 수 있다', async () => {
    const [pc, phone] = [await device(), await device()];
    await phone.store.setDeviceName('내 휴대폰');
    const n = await pc.store.addNote({ title: '회의', content: text('원본'), text: '원본' });
    await pc.run(); await phone.run();
    // 화면이 읽은 뒤에 지운다
    phone.store.getState().notes.push((await phone.note(n.id))!);
    await phone.store.deleteForever([n.id]);
    await phone.run(); await pc.run();
    const logs = await (await import('../src/core/log')).readLogs(pc.dbx);
    expect(logs.find((l) => l.name === '내 휴대폰')!.list.map((x) => `${x.what} ${x.title}`)).toEqual(['erase 회의']);
    const mine = (await pc.store.allLogs())[0].list;
    expect(mine.map((x) => x.what)).toEqual(['new', 'gone']);
    // 지운 기기를 가리킨다
    expect(mine[1].why).toBe(`by:${logs.find((l) => l.name === '내 휴대폰')!.device}`);
  });
  it('잠겨진 메모는 제목만, 글은 적지 않는다', async () => {
    const d = await device();
    const { log } = await import('../src/core/log');
    await log('new', [newNote({ title: '', text: '비밀', locked: true })]);
    expect((await d.store.allLogs())[0].list[0].title).toBe('제목 없음');
  });
});
