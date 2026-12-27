import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepVersions } from '../src/core/history';
import { startMock } from './mock-dropbox.mjs';

const MIN = 60_000;
const DAY = 86_400_000;
const text = (...s: string[]) => ({ type: 'doc', content: s.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const photo = (id: string) => ({ type: 'photo', attrs: { attId: id } });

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

it('4.0에서 쓰던 저장소를 그대로 이어 쓴다', async () => {
  const { openDB } = await import('idb');
  globalThis.indexedDB = new IDBFactory();
  const old = await openDB('journal', 1, {
    upgrade(d) {
      for (const s of ['notes', 'files']) d.createObjectStore(s, { keyPath: 'id' });
      d.createObjectStore('kv');
      d.createObjectStore('wiki', { keyPath: 'key' });
    }
  });
  await old.put('kv', 'C1', 'cursor');
  await old.put('files', { id: 'a.png', blob: new Blob(['1']), uploaded: true });
  old.close();
  vi.resetModules();
  const db = await import('../src/core/db');
  expect(await db.kvGet('cursor')).toBe('C1');
  expect((await db.getFile('a.png'))!.uploaded).toBe(true);
  expect(await db.versionsOf()).toEqual([]);
});

/** 화면 상태까지 통째로 갖춘 기기 */
async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  await db.db();
  const store = await import('../src/core/store');
  const note = (id: string) => store.getState().notes.find((n) => n.id === id)!;
  return {
    db, store, note,
    link: () => store.connect({ appKey: 'k', refreshToken: 'refresh-ok', account: 'a' }),
    past: async (id: string) => (await store.listVersions(id)).map((v) => v.body?.text ?? null),
    files: async () => (await (await db.db()).getAllKeys('files')).map(String)
  };
}
const inDropbox = (dir: string) => [...mock.files.keys()].filter((k) => k.startsWith(`/journal/${dir}/`));

describe('이전 버전 남기기', () => {
  it('고치기 시작할 때마다 그 직전의 내용을 하나 남긴다', async () => {
    const d = await device();
    const { id } = await d.store.addNote({});
    await d.store.setTitle(id, '회의');
    await d.store.setContent(id, text('가'));
    await d.store.setContent(id, text('가나'));
    expect(await d.past(id)).toEqual([]);
    // 이어서 쓰는 동안은 남기지 않고, 5분 넘게 쉬었다 고치면 남긴다
    wait(6 * MIN);
    await d.store.setContent(id, text('가나다'));
    await d.store.setTitle(id, '회의록');
    expect(await d.past(id)).toEqual(['가나']);
    // 다시 열어 고치면 곧바로 남긴다
    wait(1000);
    d.store.beginEditing(id);
    await d.store.setContent(id, text('라'));
    expect(await d.past(id)).toEqual(['가나다', '가나']);
    expect((await d.store.listVersions(id))[0].body!.title).toBe('회의록');
    // 쉬지 않고 써도 15분마다 남긴다
    for (let i = 0; i < 40; i++) {
      wait(MIN);
      await d.store.setContent(id, text(`라${'마'.repeat(i)}`));
    }
    expect((await d.past(id)).length).toBe(4);
  });

  it('쓰는 도중이라도 글이 크게 줄면 남긴다', async () => {
    const d = await device();
    const { id } = await d.store.addNote({});
    await d.store.setContent(id, text('가'.repeat(600)));
    wait(1000);
    await d.store.setContent(id, text('나'));
    expect(await d.past(id)).toEqual(['가'.repeat(600)]);
  });

  it('고쳤다가 그대로 되돌려 놓고 닫으면 남기지 않고, 색이나 폴더만 바꿔도 남기지 않는다', async () => {
    const d = await device();
    const { id } = await d.store.addNote({ title: 't', content: text('가'), text: '가' });
    d.store.beginEditing(id);
    await d.store.setContent(id, text('가나'));
    await d.store.setContent(id, text('가'));
    await d.store.finishEditing(id, false);
    await d.store.setColor([id], 'red');
    await d.store.setPinned([id], true);
    expect(await d.past(id)).toEqual([]);
  });

  it('30일까지는 모두, 1년까지는 하루에 하나씩 남긴다', () => {
    const now = new Date('2026-12-24T12:00:00').getTime();
    const at = (days: number, h: number) => ({ saved: new Date(2026, 11, 24 - days, h).getTime() });
    const list = [at(400, 9), at(364, 9), at(60, 9), at(60, 15), at(60, 21), at(31, 9), at(10, 9), at(10, 15), at(0, 9)];
    expect(keepVersions(list, now)).toEqual([at(364, 9), at(60, 21), at(31, 9), at(10, 9), at(10, 15), at(0, 9)]);
  });
});

describe('빈 메모', () => {
  const empty = { type: 'doc', content: [{ type: 'paragraph' }] };
  const trash = (d: Awaited<ReturnType<typeof device>>) => d.store.getState().notes.map((n) => [n.text, n.trashed]);
  it('처음부터 비어 있던 메모는 새것이든 전에 만든 것이든 닫으면 흔적 없이 지운다', async () => {
    const d = await device();
    const [a, b] = [await d.store.addNote({}), await d.store.addNote({})];
    await d.store.finishEditing(a.id, true);
    await d.store.finishEditing(b.id, false);
    expect(trash(d)).toEqual([]);
  });
  it('쓰던 글을 모두 지운 메모는 지우기 전의 글을 담아 Deleted에 두고, 되살릴 수 있다', async () => {
    const d = await device();
    const { id } = await d.store.addNote({ title: '장보기', content: text('우유'), text: '우유' });
    wait(DAY);
    d.store.beginEditing(id);
    await d.store.setTitle(id, '');
    await d.store.setContent(id, empty);
    await d.store.finishEditing(id, false);
    expect(d.note(id)).toMatchObject({ title: '장보기', text: '우유', trashed: true, trashedAt: Date.now() });
    await d.store.setTrashed([id], false);
    expect(d.note(id)).toMatchObject({ title: '장보기', text: '우유', trashed: false });
  });
  it('사진만 있던 메모에서 사진을 빼도 사진까지 되살린다', async () => {
    const d = await device();
    const { id } = await d.store.addNote({});
    const a = await d.store.attach(id, new Blob(['사진'], { type: 'image/png' }), 'a.png');
    await d.store.setContent(id, { type: 'doc', content: [photo(a.id)] });
    await d.store.finishEditing(id, true);
    wait(DAY);
    d.store.beginEditing(id);
    await d.store.setContent(id, empty);
    await d.store.finishEditing(id, false);
    expect([d.note(id).trashed, d.note(id).attachments.map((x) => x.id), await d.files()]).toEqual([true, [a.id], [a.id]]);
  });
  it('알림을 걸어 둔 메모는 비어 있어도 남긴다. 달력에서 만들며 저절로 걸린 알림은 보지 않는다', async () => {
    const d = await device();
    const bell = { start: Date.now() + DAY, at: Date.now() + DAY, repeat: 'none' as const };
    const [auto, mine, old] = [await d.store.addNote({ reminder: bell }), await d.store.addNote({}), await d.store.addNote({ reminder: bell })];
    await d.store.setReminder(mine.id, bell);
    await d.store.finishEditing(auto.id, true);
    await d.store.finishEditing(mine.id, true);
    await d.store.finishEditing(old.id, false);
    expect(d.store.getState().notes.map((n) => n.id).sort()).toEqual([mine.id, old.id].sort());
  });
  it('빈 메모를 지우면 Deleted를 거치지 않고, 함께 고른 글 있는 메모만 Deleted로 간다', async () => {
    const d = await device();
    const [a, b] = [await d.store.addNote({}), await d.store.addNote({ content: text('글'), text: '글' })];
    await d.store.setTrashed([a.id, b.id], true);
    expect(trash(d)).toEqual([['글', true]]);
  });
  it('남아 있던 빈 메모는 동기화한 뒤에 치운다. 열어 둔 것과 방금 만든 것은 두고, 다른 기기에서 이어 쓰면 살린다', async () => {
    const [pc, phone] = [await device(), await device()];
    await pc.link(); await phone.link();
    const [old, open] = [await pc.store.addNote({}), await pc.store.addNote({})];
    await pc.store.syncNow(); await phone.store.syncNow();
    wait(2 * 3_600_000);
    const late = await pc.store.addNote({});
    pc.store.openHere.set(open.id, 1);
    phone.store.openHere.set(old.id, 1); phone.store.openHere.set(open.id, 1);
    await phone.store.setContent(old.id, text('휴대폰에서 이제 씀'));
    await pc.store.syncNow();
    expect(pc.store.getState().notes.map((n) => n.id).sort()).toEqual([open.id, late.id].sort());
    await phone.store.syncNow(); await pc.store.syncNow();
    expect(pc.note(old.id)).toMatchObject({ text: '휴대폰에서 이제 씀', trashed: false });
  });
});

describe('복구', () => {
  it('제목과 본문을 되돌리고, 되돌리기 전 내용도 남긴다', async () => {
    const d = await device();
    const { id } = await d.store.addNote({ title: '옛 제목', content: text('옛글'), text: '옛글', tags: ['t'] });
    d.store.beginEditing(id);
    await d.store.setTitle(id, '새 제목');
    await d.store.setContent(id, text('새글'));
    await d.store.setColor([id], 'blue');
    wait(MIN);
    await d.store.restoreVersion((await d.store.listVersions(id))[0]);
    expect(d.note(id)).toMatchObject({ title: '옛 제목', text: '옛글', color: 'blue', tags: ['t'], editedAt: Date.now() });
    expect(await d.past(id)).toEqual(['새글', '옛글']);
    await d.store.restoreVersion((await d.store.listVersions(id))[0]);
    expect(d.note(id)).toMatchObject({ title: '새 제목', text: '새글' });
  });

  it('다른 기기에서도 보고 되돌린다. 버전에 딸린 사진도 돌아온다', async () => {
    const pc = await device();
    await pc.link();
    const { id } = await pc.store.addNote({});
    const a = await pc.store.attach(id, new Blob(['사진 내용'], { type: 'image/png' }), 'a.png');
    await pc.store.setContent(id, { type: 'doc', content: [photo(a.id)] });
    await pc.store.finishEditing(id, true);
    await pc.store.syncNow();
    wait(DAY);
    pc.store.beginEditing(id);
    await pc.store.setContent(id, text('사진 뺌'));
    await pc.store.finishEditing(id, false);
    await pc.store.syncNow();
    expect(pc.note(id).attachments).toEqual([]);
    expect(inDropbox('files')).toEqual([`/journal/files/${a.id}`]);
    expect(inDropbox('history')).toHaveLength(1);

    const phone = await device();
    await phone.link();
    const [v] = await phone.store.listVersions(id);
    expect(v.body).toBeNull();
    expect((await phone.store.readVersion(v)).attachments[0].name).toBe('a.png');
    await phone.store.restoreVersion(v);
    expect(phone.note(id).attachments.map((x) => x.id)).toEqual([a.id]);
    expect(await (await phone.store.readAttachment(phone.note(id).attachments[0])).text()).toBe('사진 내용');
    await phone.store.syncNow();
    expect(mock.json(`/journal/notes/${id}.json`).attachments).toHaveLength(1);
    expect(inDropbox('history')).toHaveLength(2);
  });
});

describe('지우기', () => {
  it('이어서 고친 필기는 지금 것과 이전 버전의 것만 남긴다', async () => {
    const d = await device();
    await d.link();
    const { id } = await d.store.addNote({});
    const a = await d.store.addPaper(id);
    await d.store.setContent(id, { type: 'doc', content: [{ type: 'sheet', attrs: { attId: a.id } }] });
    await d.store.saveInk(id, a.id, new Blob(['처음']));
    await d.store.syncNow();
    wait(DAY);
    for (const s of ['가', '나', '다']) {
      await d.store.saveInk(id, a.id, new Blob([s]));
      await d.store.syncNow();
      wait(MIN);
    }
    for (let i = 0; i < 2; i++) await d.store.syncNow();
    expect(inDropbox('files').map((k) => mock.text(k)).sort()).toEqual(['다', '처음']);
    const [v] = await d.store.listVersions(id);
    expect(await d.store.readInk((await d.store.readVersion(v)).attachments[0])).toBe('처음');
  });

  it('메모를 완전히 지우면 이전 버전과 거기 딸린 파일도 드롭박스에서 지운다', async () => {
    const d = await device();
    await d.link();
    const { id } = await d.store.addNote({});
    const [a, b] = [await d.store.attach(id, new Blob(['1']), 'a.png'), await d.store.attach(id, new Blob(['2']), 'b.png')];
    await d.store.setContent(id, { type: 'doc', content: [photo(a.id), photo(b.id)] });
    wait(DAY);
    d.store.beginEditing(id);
    await d.store.setContent(id, { type: 'doc', content: [photo(b.id)] });
    await d.store.finishEditing(id, false);
    await d.store.syncNow();
    expect(inDropbox('files')).toHaveLength(2);
    await d.store.setTrashed([id], true);
    await d.store.deleteForever([id]);
    for (let i = 0; i < 3; i++) await d.store.syncNow();
    expect([...mock.files.keys()].filter((k) => k.includes('/history/') || k.includes('/files/') || k.includes('/notes/'))).toEqual([]);
    expect(await d.files()).toEqual([]);
  });

  it('1년이 지난 버전과 그 버전만 쓰던 파일을 지운다', async () => {
    const d = await device();
    await d.link();
    const { id } = await d.store.addNote({});
    const a = await d.store.attach(id, new Blob(['1']), 'a.png');
    await d.store.setContent(id, { type: 'doc', content: [photo(a.id)] });
    wait(DAY);
    d.store.beginEditing(id);
    await d.store.setContent(id, text('글만'));
    await d.store.finishEditing(id, false);
    await d.store.syncNow();
    wait(364 * DAY);
    await d.store.syncNow();
    expect(inDropbox('history')).toHaveLength(1);
    wait(2 * DAY);
    for (let i = 0; i < 2; i++) await d.store.syncNow();
    expect(inDropbox('history')).toEqual([]);
    expect(inDropbox('files')).toEqual([]);
    expect(await d.past(id)).toEqual([]);
    expect(d.note(id).text).toBe('글만');
  });
});

describe('잠금', () => {
  it('잠그면 이전 버전도 함께 암호화하고, 풀어 둔 동안에는 보고 되돌린다', async () => {
    const d = await device();
    await d.link();
    const { id } = await d.store.addNote({});
    await d.store.setTitle(id, '비밀');
    const a = await d.store.attach(id, new Blob(['사진 비밀']), 'a.png');
    await d.store.setContent(id, { type: 'doc', content: [...text('첫 비밀').content, photo(a.id)] });
    wait(DAY);
    d.store.beginEditing(id);
    await d.store.setContent(id, text('둘째 비밀'));
    await d.store.finishEditing(id, false);
    await d.store.syncNow();
    await d.store.setupVault('password');
    await d.store.setLocked(id, true);
    for (let i = 0; i < 2; i++) await d.store.syncNow();
    const plain = [...mock.files.values()].map((f) => f.data.toString()).filter((s) => s.includes('비밀') && !s.includes('"title":"비밀"'));
    expect(plain).toEqual([]);
    expect([...mock.files.values()].map((f) => f.data.toString()).some((s) => s.includes('첫 비밀') || s.includes('둘째 비밀') || s.includes('사진 비밀'))).toBe(false);
    const list = await d.store.listVersions(id);
    expect(list).toHaveLength(1);
    const body = await d.store.readVersion(list[0]);
    expect(body.text).toContain('첫 비밀');
    expect(await (await d.store.readAttachment(body.attachments[0])).text()).toBe('사진 비밀');

    await d.store.restoreVersion(list[0]);
    expect(d.note(id).locked).toBe(true);
    expect((await d.store.readSecret(d.note(id)))!.content!.content).toHaveLength(2);
    // 잠금을 푼 뒤 잠겨진 버전으로 되돌려도 풀린 채로 있다
    await d.store.setLocked(id, false);
    expect(d.note(id).text).toContain('첫 비밀');
    const second = (await d.store.listVersions(id))[0];
    expect((await d.store.readVersion(second)).text).toContain('둘째 비밀');
    await d.store.restoreVersion(second);
    expect(d.note(id)).toMatchObject({ locked: false, text: '둘째 비밀' });
    d.store.lockNow();
    await expect(d.store.readVersion(second)).rejects.toThrow('잠금');
  });
});

describe('고정과 보관', () => {
  it('고정한 메모를 보관하면 원래 폴더로, Archive에서 고정한 메모는 Archive로 돌아간다', async () => {
    const d = await device();
    const f = await d.store.addFolder('공사', null);
    const live = new Set([f]);
    const { placeOf } = await import('../src/core/model');
    const { id } = await d.store.addNote({ title: 'a', folderId: f });
    const at = () => placeOf(d.note(id), live);
    expect(at()).toBe('folder');
    await d.store.setPinned([id], true);
    expect(at()).toBe('inbox');
    await d.store.putAway([id]);
    expect([at(), d.note(id).pinned, d.note(id).folderId]).toEqual(['folder', false, f]);
    // 폴더에 있는 것은 이미 보관한 것이라 다시 보관해도 그 폴더에 남는다
    await d.store.putAway([id]);
    expect([at(), d.store.isAway(d.note(id))]).toEqual(['folder', true]);
    // Archive로 직접 옮기면 폴더에서 빠진다
    await d.store.putAway([id], true);
    expect(at()).toBe('archive');
    await d.store.setPinned([id], true);
    expect(at()).toBe('inbox');
    await d.store.putAway([id]);
    expect([at(), d.note(id).pinned]).toEqual(['archive', false]);
    // Inbox의 메모를 폴더에 넣으면 그 자리에서 보관한 것이 된다
    await d.store.takeOut([id]);
    await d.store.setPinned([id], true);
    await d.store.moveToFolder([id], f);
    expect([at(), d.note(id).archived, d.note(id).pinned, d.note(id).archivedAt]).toEqual(['folder', true, false, Date.now()]);
    // 폴더에서 꺼내면 Inbox로 돌아오고, 다시 보관하면 그 폴더로 간다
    await d.store.takeOut([id]);
    expect(at()).toBe('inbox');
    await d.store.putAway([id]);
    expect(at()).toBe('folder');
    // 폴더가 없는 고정 메모는 Archive로 간다
    const b = await d.store.addNote({ title: 'b', pinned: true });
    await d.store.putAway([b.id]);
    expect(placeOf(d.note(b.id), live)).toBe('archive');
  });
});

describe('구글 킵의 라벨', () => {
  const keep = (title: string, labels: string[], more: object = {}) =>
    new File([JSON.stringify({ title, textContent: `${title} 내용`, labels: labels.map((name) => ({ name })), userEditedTimestampUsec: 1.6e15, createdTimestampUsec: 1.6e15, isTrashed: false, isPinned: false, isArchived: false, color: 'DEFAULT', ...more })], `${title}.json`);

  it('첫 라벨은 폴더가 되고 나머지는 태그로 남는다', async () => {
    const d = await device();
    const { importKeep } = await import('../src/core/keepImport');
    const { getState } = d.store;
    const res = await importKeep([keep('견적', ['공사', '급함']), keep('현장', ['공사']), keep('고정', ['공사'], { isPinned: true }), keep('메모', []), keep('옛것', [], { isArchived: true })], () => {});
    expect(res).toMatchObject({ added: 5, filed: 3, archived: 1 });
    const folders = getState().meta.folders.filter((f) => !f.deleted && f.name === '공사');
    expect(folders).toHaveLength(1);
    const by = (t: string) => getState().notes.find((n) => n.title === t)!;
    expect(by('견적')).toMatchObject({ folderId: folders[0].id, archived: true });
    expect(by('견적').tags.map((t) => getState().meta.tags.find((x) => x.id === t)!.name)).toEqual(['급함']);
    expect(by('고정')).toMatchObject({ folderId: folders[0].id, archived: false, pinned: true });
    expect(by('메모')).toMatchObject({ folderId: null, archived: false });
    expect(d.store.keepTagged().map((n) => n.title)).toEqual([]);
  });

  it('예전에 태그로 가져온 메모는 누를 때만 폴더로 옮기고 되돌릴 수 있다', async () => {
    const d = await device();
    const { importKeep } = await import('../src/core/keepImport');
    await importKeep([keep('견적', []), keep('다른 앱', [])], () => {});
    const tag = await d.store.addTag('공사');
    const [a, b] = ['견적', '다른 앱'].map((t) => d.store.getState().notes.find((n) => n.title === t)!.id);
    await d.store.patchNotes([a], { tags: [tag] });
    expect(d.store.keepTagged().map((n) => n.id)).toEqual([a]);
    let undo = () => {};
    d.store.onToast((t) => { if (t.action?.label === '되돌리기') undo = t.action.run; });
    expect(await d.store.keepTagsToFolders()).toBe(1);
    const folder = d.store.getState().meta.folders.find((f) => f.name === '공사')!;
    expect(d.note(a)).toMatchObject({ folderId: folder.id, archived: true, tags: [] });
    expect(d.note(b).folderId).toBeNull();
    undo();
    await vi.waitFor(() => expect(d.note(a)).toMatchObject({ folderId: null, archived: false, tags: [tag] }));
  });
});
