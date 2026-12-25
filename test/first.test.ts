import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf, noteAt } from '../src/core/address';
import type { Rec } from '../src/core/db';
import { newNote, type Attachment, type Derived, type Note } from '../src/core/model';
import { addWords, fill, isThin, isUnread, slim, wordsOf } from '../src/core/thin';
import { notesIn, urlsOf } from '../src/core/urls';
import { pickByClick } from '../src/ui/dnd';
import { startMock } from './mock-dropbox.mjs';

let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  mock.state.pageSize = 100;
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  return () => mock.close();
});
afterAll(() => vi.unstubAllEnvs());

const AUTH = { appKey: 'k', refreshToken: 'refresh-ok', account: '' };
async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const sync = await import('../src/core/sync');
  const pack = await import('../src/core/pack');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox(AUTH);
  const seen = { packed: [] as Rec[][], read: 0, some: [] as [number, number][], pulled: [] as number[] };
  const follow = { packed: (r: Rec[]) => void seen.packed.push(r), read: () => void seen.read++, some: (d: number, a: number) => void seen.some.push([d, a]), pulled: async (n: number) => void seen.pulled.push(n) };
  return {
    db, sync, pack, dbx, seen,
    run: () => sync.syncOnce(dbx, false, follow),
    add: (n: Note) => db.updateRec(n.id, () => ({ id: n.id, note: n, base: null, rev: null, dirty: true })),
    edit: (id: string, p: Partial<Note>) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: Date.now() }, dirty: true })
  };
}
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });
const many = (k: number) => Array.from({ length: k }, (_, i) => newNote({ title: `메모 ${i}`, content: text(`본문 ${i}`), text: `본문 ${i}` }));
const PACK = '/journal/pack/';
const packs = () => [...mock.files.keys()].filter((k) => k.startsWith(PACK)).sort();
const raw = async (b: Blob) => new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();
const inPack = async (path: string) => JSON.parse(await raw(new Blob([mock.files.get(path)!.data]))) as { notes?: { rev: string; note: Note }[]; words?: { id: string; rev: string; derived?: Record<string, Derived> }[] };
const packed = async () => (await Promise.all(packs().filter((k) => k.endsWith('-1.json.gz')).map(inPack))).flatMap((x) => x.notes!);
const stored = (id: string) => JSON.parse(mock.text(`/Journal/notes/${id}.json`)) as Note;
const onServer = () => [...mock.files].filter(([k]) => k.startsWith('/journal/notes/')).map(([, f]) => String(f.data));
const PIC = 'data:image/png;base64,AAAA';
/** 사진에서 읽은 글자와 미리보기, 필기의 줄까지 있는 메모 */
const rich = (i: number, p: Partial<Note> = {}) =>
  newNote({
    title: `사진 ${i}`, content: text(`본문 ${i}`), text: `본문 ${i}`, createdAt: 1_000_000 + i, updatedAt: 1_000_000 + i,
    attachments: [{ id: `a${i}`, name: `${i}.jpg`, mime: 'image/jpeg', size: 3 }],
    derived: { [`a${i}`]: { thumb: PIC + i, text: `간판 ${i}`, inkText: `필기 ${i}`, inkLines: [{ text: `필기 ${i}` }] as never, at: 5 } },
    web: { 'https://example.com/': { title: '예', desc: '', site: 'example.com', thumb: PIC, text: `기사 ${i}`, at: 6 } },
    ...p
  });
const downloads = () => mock.calls.filter((x) => x === '/2/files/download').length;

describe('덜 받은 메모', () => {
  it('글과 서식만 남겼다가 두 번에 나누어 채우면 처음과 같다', () => {
    const n = rich(1);
    const s = slim(n);
    expect(JSON.stringify(s)).not.toMatch(/data:image|간판|기사|inkLines/);
    expect(s.content).toEqual(n.content);
    expect([isThin(s), isUnread(s), isThin(n)]).toEqual([true, true, false]);
    const w = addWords(s, wordsOf(n, 'r1')!);
    expect(w.derived!.a1).toMatchObject({ text: '간판 1', inkText: '필기 1', later: 'thumb' });
    expect([isThin(w), isUnread(w)]).toEqual([true, false]);
    expect(fill(w, n)).toEqual(n);
    expect(fill(s, n)).toEqual(n);
  });
  it('뺄 것이 없는 메모와 만들어 봤지만 없는 것은 그대로 둔다', () => {
    const plain = newNote({ title: '글만' });
    expect(slim(plain)).toEqual(plain);
    expect(wordsOf(plain, 'r')).toBeNull();
    const empty = newNote({ derived: { a: { thumb: '', text: '', at: 1 } } });
    expect(slim(empty)).toEqual(empty);
    expect(isThin(slim(empty))).toBe(false);
  });
  it('이 기기에서 그 사이 바꾼 것은 덮지 않고, 채울 데가 없으면 표시만 지운다', () => {
    const n = rich(1);
    const s = slim(n);
    const mine = { ...s, derived: { a1: { ...s.derived!.a1, thumb: 'data:new' } } };
    expect(fill(mine, n).derived!.a1).toEqual({ ...n.derived!.a1, thumb: 'data:new' });
    const alone = fill(s, null);
    expect(isThin(alone)).toBe(false);
    expect(alone.derived!.a1.thumb).toBeUndefined();
  });
  it('한 번 더 줄여도 읽은 글자가 없다고 잘못 적지 않는다', () => {
    const n = rich(1);
    expect(slim(slim(n))).toEqual(slim(n));
    const half = addWords(slim(n), wordsOf(n, 'r')!);
    expect(slim(half)).toEqual(slim(n));
    expect(wordsOf(half, 'r')).toEqual(wordsOf(n, 'r'));
  });
});

describe('글 묶음 만들기', () => {
  it('글과 서식, 읽은 글자를 나누어 담고 그림은 담지 않는다', async () => {
    const d = await device();
    for (let i = 0; i < 40; i++) await d.add(rich(i));
    await d.run();
    expect(packs()).toEqual([`${PACK}0-1.json.gz`, `${PACK}0-2.json.gz`]);
    const one = await inPack(`${PACK}0-1.json.gz`);
    const two = await inPack(`${PACK}0-2.json.gz`);
    expect(one.notes).toHaveLength(40);
    expect(one.notes![3]).toMatchObject({ rev: mock.files.get(`/journal/notes/${one.notes![3].note.id}.json`)!.rev, note: { title: '사진 3', content: text('본문 3') } });
    expect(JSON.stringify(one)).not.toMatch(/data:image|간판/);
    expect(two.words).toHaveLength(40);
    expect(JSON.stringify(two)).toContain('간판 7');
    expect(JSON.stringify(two)).not.toContain('data:image');
  });

  it('메모가 적으면 만들지 않고, 서른 개가 넘으면 만든다', async () => {
    const d = await device();
    await d.add(newNote({ title: '하나' }));
    await d.run();
    expect(packs()).toEqual([]);
    for (const n of many(40)) await d.add(n);
    await d.run();
    expect(await packed()).toHaveLength(41);
    // 읽은 글자가 없으면 둘째 파일은 만들지 않는다
    expect(packs()).toEqual([`${PACK}0-1.json.gz`]);
  });

  it('조금 고친 것으로는 다시 만들지 않지만, 잠그거나 완전히 지우면 바로 뺀다', async () => {
    const d = await device();
    const notes = Array.from({ length: 40 }, (_, i) => rich(i));
    for (const n of notes) await d.add(n);
    await d.run();
    const rev = mock.files.get(`${PACK}0-1.json.gz`)!.rev;
    await d.edit(notes[0].id, { title: '고침' });
    await d.run();
    expect(mock.files.get(`${PACK}0-1.json.gz`)!.rev).toBe(rev);
    await d.edit(notes[1].id, { locked: true, content: null, text: '', derived: undefined, web: undefined, enc: { iv: 'i', data: 'cipher' } as never });
    await d.run();
    const after = await packed();
    expect(after.find((x) => x.note.id === notes[1].id)!.note).toMatchObject({ locked: true, text: '', content: null, enc: { data: 'cipher' } });
    expect(after.find((x) => x.note.id === notes[0].id)!.note.title).toBe('고침');
    await d.db.updateRec(notes[2].id, () => null);
    await d.sync.queueDelete([`/journal/notes/${notes[2].id}.json`]);
    await d.run();
    for (const p of packs()) {
      const s = await raw(new Blob([mock.files.get(p)!.data]));
      expect(s).not.toMatch(/본문 1"|간판 1"|기사 1"|본문 2"|간판 2"|기사 2"/);
      expect(s).toMatch(/본문 3"|간판 3"/);
    }
  });

  it('많이 바뀌었거나 바뀐 채로 반나절이 지나면 다시 만든다', async () => {
    const d = await device();
    const notes = many(40);
    for (const n of notes) await d.add(n);
    await d.run();
    const rev = () => mock.files.get(`${PACK}0-1.json.gz`)!.rev;
    const first = rev();
    for (const n of notes.slice(0, 31)) await d.edit(n.id, { title: '여러 개' });
    await d.run();
    const second = rev();
    expect(second).not.toBe(first);
    // 아무것도 바뀌지 않으면 시간이 지나도 그대로다
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 13 * 3_600_000);
    await d.run();
    expect(rev()).toBe(second);
    await d.edit(notes[39].id, { title: '하나' });
    await d.run();
    expect(rev()).not.toBe(second);
    vi.restoreAllMocks();
  });

  it('메모가 많으면 나누고, 하나를 고치면 그 묶음만 다시 만든다', async () => {
    const d = await device();
    // 하나씩 올리면 오래 걸리므로 이미 올린 것으로 넣는다
    const recs = Array.from({ length: 2500 }, (_, i) => {
      const n = newNote({ title: `메모 ${i}`, createdAt: 1000 + i });
      return { id: n.id, note: n, base: n, rev: `r${i}`, dirty: false };
    });
    await d.pack.keepPacks(d.dbx, recs);
    expect(packs()).toEqual([`${PACK}0-1.json.gz`, `${PACK}2000-1.json.gz`]);
    expect((await inPack(`${PACK}0-1.json.gz`)).notes).toHaveLength(1000);
    expect(new Set((await packed()).map((x) => x.note.id)).size).toBe(2500);
    const rev = (from: number) => mock.files.get(`${PACK}${from}-1.json.gz`)!.rev;
    const was = [rev(0), rev(2000)];
    // 내용이 같으면 드롭박스가 판을 바꾸지 않는다
    recs.forEach((r, i) => { if (i < 35) r.base = r.note = { ...r.note, title: `고침 ${i}` }; });
    await d.pack.noteChanged(recs.slice(0, 35).map((r) => ({ note: r.note, at: null })));
    await d.pack.keepPacks(d.dbx, recs);
    expect(rev(0)).not.toBe(was[0]);
    expect(rev(2000)).toBe(was[1]);
    // 새 메모가 쌓이면 끝의 묶음을 다시 나눈다
    const more = Array.from({ length: 900 }, (_, i) => {
      const n = newNote({ title: `더 ${i}`, createdAt: 10_000 + i });
      return { id: n.id, note: n, base: n, rev: `m${i}`, dirty: false };
    });
    await d.pack.noteChanged(more.map((r) => ({ note: r.note, at: null })));
    await d.pack.keepPacks(d.dbx, [...recs, ...more]);
    expect(packs()).toHaveLength(3);
    const all = await packed();
    expect(all).toHaveLength(3400);
    expect(new Set(all.map((x) => x.note.id)).size).toBe(3400);
  });

  it('다른 기기가 만든 것을 옛 내용으로 덮지 않는다', async () => {
    const a = await device();
    const notes = many(40);
    for (const n of notes) await a.add(n);
    await a.run();
    const b = await device();
    await b.run();
    // b가 받은 뒤 a가 다시 만들었다
    for (const n of notes.slice(0, 35)) await a.edit(n.id, { title: 'A가 고침' });
    await a.run();
    const rev = mock.files.get(`${PACK}0-1.json.gz`)!.rev;
    await b.pack.mustRedo();
    await b.pack.keepPacks(b.dbx, await b.db.allRecs());
    expect(mock.files.get(`${PACK}0-1.json.gz`)!.rev).toBe(rev);
    // 다음 동기화에서 새것을 받아 다시 만든다
    await b.edit(notes[39].id, { title: 'B가 고침' });
    await b.run();
    expect(mock.files.get(`${PACK}0-1.json.gz`)!.rev).not.toBe(rev);
    const now = await packed();
    expect(now.find((x) => x.note.id === notes[39].id)!.note.title).toBe('B가 고침');
    expect(now).toHaveLength(40);
    expect(now.filter((x) => x.note.title === 'A가 고침')).toHaveLength(35);
  });

  it('묶음 폴더가 지워져도 다시 만든다', async () => {
    const d = await device();
    for (const n of many(40)) await d.add(n);
    await d.run();
    mock.removePath('/Journal/pack', true);
    await d.run();
    await d.pack.mustRedo();
    await d.run();
    await d.run();
    expect(await packed()).toHaveLength(40);
  });

  it('7.1이 만든 찾기용 글자는 비우고, 없으면 만들지 않는다', async () => {
    const OLD = '/journal/index.json.gz';
    const d = await device();
    for (const n of many(3)) await d.add(n);
    await d.run();
    expect(mock.files.has(OLD)).toBe(false);
    mock.put('/Journal/index.json.gz', Buffer.alloc(5000, 'x'));
    await d.run();
    const f = mock.files.get(OLD)!;
    expect(JSON.parse(await raw(new Blob([f.data])))).toEqual({ v: 2, notes: [] });
    await d.run();
    await d.run();
    expect(mock.files.get(OLD)!.rev).toBe(f.rev);
  });
});

describe('새 기기의 첫 동기화', () => {
  /** 메모 60개가 있는 드롭박스 */
  const filled = async () => {
    const pc = await device();
    const notes = Array.from({ length: 60 }, (_, i) => rich(i));
    for (const n of notes) await pc.add(n);
    await pc.run();
    return { pc, notes };
  };

  it('메모를 하나씩 받지 않고 묶음으로 받으며, 지워진 메모는 되살리지 않는다', async () => {
    const { pc, notes } = await filled();
    // 묶음에는 남아 있지만 메모 파일은 지워졌다
    await pc.dbx.remove(`/journal/notes/${notes[5].id}.json`);
    const phone = await device();
    const at = downloads();
    await phone.run();
    // 폴더 목록과 묶음 둘, 그 밖의 작은 파일 몇 개뿐이다
    expect(downloads() - at).toBeLessThan(8);
    expect(phone.seen.packed.flat()).toHaveLength(60);
    expect(phone.seen.read).toBe(1);
    expect(phone.seen.pulled).toEqual([1]);
    const recs = await phone.db.allRecs();
    expect(recs).toHaveLength(59);
    expect(recs.every((r) => !r.dirty && r.rev && isThin(r.note) && !isUnread(r.note))).toBe(true);
    expect(recs.find((r) => r.id === notes[7].id)!.note).toMatchObject({ content: text('본문 7'), derived: { a7: { text: '간판 7', inkText: '필기 7' } } });
  });

  it('덜 받은 메모를 고쳐 올려도 미리보기와 읽은 글자가 남는다', async () => {
    const { notes } = await filled();
    const phone = await device();
    await phone.run();
    await phone.edit(notes[7].id, { title: '휴대폰에서 고침' });
    await phone.run();
    const now = stored(notes[7].id);
    expect(now.title).toBe('휴대폰에서 고침');
    expect(now.derived).toEqual(notes[7].derived);
    expect(now.web).toEqual(notes[7].web);
    expect((await phone.db.getRec(notes[7].id))!.dirty).toBe(false);
    expect(onServer().some((s) => s.includes('"later"'))).toBe(false);
  });

  it('묶음이 옛것이면 새 메모를 다시 받고, 그 사이 고친 것은 합친다', async () => {
    const { pc, notes } = await filled();
    await pc.edit(notes[3].id, { title: 'PC에서 고친 제목' });
    await pc.run();
    expect((await packed()).find((x) => x.note.id === notes[3].id)!.note.title).toBe('사진 3');
    const phone = await device();
    // 받자마자, 목록이 오기 전에 고친다
    const got = phone.seen.packed.push.bind(phone.seen.packed);
    phone.seen.packed.push = (r) => {
      void phone.edit(notes[3].id, { tags: ['급함'] });
      return got(r);
    };
    await phone.run();
    await phone.run();
    const now = stored(notes[3].id);
    expect(now).toMatchObject({ title: 'PC에서 고친 제목', tags: ['급함'] });
    expect(now.derived).toEqual(notes[3].derived);
    expect(onServer().some((s) => s.includes('"later"'))).toBe(false);
  });

  it('이 기기에서 지우려던 메모를 묶음이 되살리지 않는다', async () => {
    const { notes } = await filled();
    const phone = await device();
    await phone.sync.queueDelete([`/journal/notes/${notes[9].id}.json`]);
    await phone.run();
    expect(await phone.db.getRec(notes[9].id)).toBeUndefined();
    expect(mock.files.has(`/journal/notes/${notes[9].id}.json`)).toBe(false);
  });

  it('묶음이 없거나 깨졌으면 하나씩 받는다', async () => {
    const { notes } = await filled();
    mock.put('/Journal/pack/0-1.json.gz', Buffer.from('broken'));
    const phone = await device();
    await phone.run();
    const recs = await phone.db.allRecs();
    expect(recs).toHaveLength(60);
    expect(recs.every((r) => !isThin(r.note))).toBe(true);
    expect(recs.find((r) => r.id === notes[1].id)!.note).toEqual(notes[1]);
  });

  it('읽은 글자 묶음만 받지 못하면 그 메모를 하나씩 받는다', async () => {
    await filled();
    mock.put('/Journal/pack/0-2.json.gz', Buffer.from('broken'));
    const phone = await device();
    await phone.run();
    expect((await phone.db.allRecs()).some((r) => isUnread(r.note))).toBe(false);
  });

  it('글만 받고 끊겼어도 다음에 이어 받는다', async () => {
    await filled();
    const phone = await device();
    let stop = true;
    const real = phone.dbx.download.bind(phone.dbx);
    phone.dbx.download = (p, w) => (stop && !/-1\.json\.gz|meta\.json/.test(p) ? Promise.reject(new TypeError('offline')) : real(p, w));
    await expect(phone.run()).rejects.toThrow('offline');
    expect((await phone.db.allRecs()).filter((r) => isUnread(r.note))).toHaveLength(60);
    expect(await phone.db.kvGet('cursor')).toBeFalsy();
    stop = false;
    await phone.run();
    const recs = await phone.db.allRecs();
    expect(recs).toHaveLength(60);
    expect(recs.some((r) => isUnread(r.note))).toBe(false);
  });

  it('누른 메모는 나머지를 바로 채운다', async () => {
    const { notes } = await filled();
    const phone = await device();
    await phone.run();
    await phone.sync.fetchNote(phone.dbx, notes[4].id);
    expect((await phone.db.getRec(notes[4].id))!).toMatchObject({ note: notes[4], base: notes[4], dirty: false });
    // 드롭박스에 없으면 표시만 지운다
    const gone = slim(rich(99));
    await phone.db.updateRec(gone.id, () => ({ id: gone.id, note: gone, base: gone, rev: 'x', dirty: false }));
    await phone.sync.fetchNote(phone.dbx, gone.id);
    expect(isThin((await phone.db.getRec(gone.id))!.note)).toBe(false);
  });

  it('덜 받은 기기가 묶음을 다시 만들어도 그림이 있다는 것을 잊지 않는다', async () => {
    const { pc } = await filled();
    const before = await packed();
    const phone = await device();
    await phone.run();
    await phone.pack.mustRedo();
    await phone.run();
    const by = (l: { note: Note }[]) => l.map((x) => x.note).sort((a, b) => a.createdAt - b.createdAt);
    expect(by(await packed())).toEqual(by(before));
    expect((await inPack(`${PACK}0-2.json.gz`)).words).toHaveLength(60);
    await pc.run();
  });

  it('두 번째부터는 묶음을 받지 않는다', async () => {
    await filled();
    const phone = await device();
    await phone.run();
    const at = downloads();
    await phone.run();
    expect(downloads()).toBe(at);
  });
});

describe('덜 받은 메모로 하는 일', () => {
  /** 메모 40개가 있는 드롭박스에 새로 연결한 앱 */
  const opened = async (change: (d: Awaited<ReturnType<typeof device>>, notes: Note[]) => Promise<unknown> = async () => {}, last: Partial<Note> = {}) => {
    const pc = await device();
    const notes = Array.from({ length: 40 }, (_, i) => rich(i, i === 39 ? last : {}));
    for (const n of notes) await pc.add(n);
    for (let i = 0; i < 40; i++) mock.put(`/Journal/files/a${i}`, `file${i}`);
    await pc.run();
    await change(pc, notes);
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    const store = await import('../src/core/store');
    const fired: Note[] = [];
    store.setFiredHandler((l) => void fired.push(...l));
    await store.connect(AUTH);
    const get = (id: string) => store.getState().notes.find((n) => n.id === id)!;
    return { store, notes, fired, get };
  };

  it('연 메모는 채우고, 복제와 병합은 채운 다음에 한다', async () => {
    const { store, notes, get } = await opened();
    expect(store.getState().notes).toHaveLength(40);
    expect(store.getState().first).toBeNull();
    expect(isThin(get(notes[1].id))).toBe(true);
    await store.bring(notes[1].id);
    expect(get(notes[1].id)).toEqual(notes[1]);
    const copy = get(await store.duplicate(notes[2].id));
    expect(Object.values(copy.derived!)[0]).toMatchObject({ thumb: PIC + 2, text: '간판 2', inkText: '필기 2' });
    const joined = get((await store.mergeNotes([notes[3].id, notes[4].id]))!);
    expect(joined.derived).toMatchObject({ a3: { thumb: PIC + 3 }, a4: { thumb: PIC + 4 } });
    expect(isThin(joined)).toBe(false);
  });

  it('인터넷이 끊겨 채우지 못하면 병합하지 않고 알린다', async () => {
    const { store, notes } = await opened();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    expect(await store.mergeNotes([notes[3].id, notes[4].id])).toBeNull();
    await expect(store.duplicate(notes[2].id)).rejects.toThrow('아직 다 받지 못한 메모입니다');
    expect(store.getState().notes).toHaveLength(40);
    vi.unstubAllGlobals();
  });

  it('연결을 끊으면 기다리는 표시가 남지 않는다', async () => {
    const { store } = await opened();
    await store.disconnect();
    expect(store.getState().notes).toHaveLength(40);
    expect(store.getState().notes.some(isThin)).toBe(false);
  });

  it('묶음에 남은 옛 알림을 다시 울리지 않는다', async () => {
    const at = Date.now() - 3_600_000;
    const bell = { start: at, at, repeat: 'none' } as Note['reminder'];
    // 묶음을 만든 뒤 PC에서 알림을 확인했다
    const { fired, get, notes } = await opened(async (pc, l) => {
      await pc.edit(l[39].id, { reminder: null, firedAt: null });
      await pc.run();
    }, { reminder: bell });
    expect((await packed()).find((x) => x.note.id === notes[39].id)!.note.reminder).toEqual(bell);
    expect(fired).toEqual([]);
    expect(get(notes[39].id).reminder).toBeNull();
    expect(stored(notes[39].id).firedAt).toBeNull();
  });
});

describe('오래 열지 않은 파일 비우기', () => {
  const DAY = 86_400_000;
  const att = (id: string): Attachment => ({ id, name: `${id}.txt`, mime: 'text/plain', size: 3 }) as Attachment;
  it('드롭박스에 있는 것만 비우고, 다시 열면 받아 온다', async () => {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    const store = await import('../src/core/store');
    const db = await import('../src/core/db');
    await store.connect(AUTH);
    const old = Date.now() - 31 * DAY;
    for (const id of ['a', 'lost', 'cut', 'new', 'wait']) await db.putFile({ id, blob: new Blob(['abc']), uploaded: id !== 'wait', at: id === 'new' ? Date.now() - DAY : old });
    mock.put('/Journal/files/a', 'abc');
    // 드롭박스의 것과 크기가 다르면 비우지 않는다
    mock.put('/Journal/files/cut', 'ab');
    mock.put('/Journal/files/new', 'abc');
    await db.kvSet('filesSwept', 0);
    expect(await store.dropUnused()).toBe(1);
    const have = async (id: string) => db.hasFile(id);
    expect([await have('a'), await have('lost'), await have('cut'), await have('new'), await have('wait')]).toEqual([false, true, true, true, true]);
    expect(await (await store.readAttachment(att('a'))).text()).toBe('abc');
    expect(await have('a')).toBe(true);
    // 하루에 한 번만 본다
    await db.putFile({ id: 'a', blob: new Blob(['abc']), uploaded: true, at: old });
    expect(await store.dropUnused()).toBe(0);
  });

  it('언제 열었는지 모르는 파일은 이 판을 처음 쓴 날부터 센다', async () => {
    const { db } = await device();
    const d = await db.db();
    await d.put('files', { id: 'x', blob: new Blob(['abc']), uploaded: true });
    const now = Date.now();
    expect(await db.idleFiles(now - 30 * DAY, now)).toEqual([]);
    expect((await db.idleFiles(now + DAY, now)).map((f) => f.id)).toEqual(['x']);
    await db.touchFile('x');
    expect((await d.get('files', 'x'))!.at).toBeGreaterThanOrEqual(now);
  });
});

describe('메모 주소', () => {
  it('주소에서 메모를 찾고, 다른 주소는 메모로 보지 않는다', () => {
    const n = newNote({ title: '비밀 제목' });
    expect(noteAt(addressOf(n.id))).toBe(n.id);
    expect(addressOf(n.id)).not.toContain('비밀');
    expect(noteAt(addressOf('diary-2026-12-25'))).toBe('diary-2026-12-25');
    for (const x of ['https://example.com/#m/abc', 'https://paystub9674-glitch.github.io/Journal/', 'https://paystub9674-glitch.github.io/Journal/#x', 'https://paystub9674-glitch.github.io/Other/#m/abc']) expect(noteAt(x)).toBeNull();
  });
  it('본문에 적은 메모 주소는 웹페이지가 아니라 이어진 메모로 본다', () => {
    const n = newNote({ content: text(`${addressOf('other-1')} 그리고 https://example.com/a`) });
    expect(notesIn(n)).toEqual(['other-1']);
    expect(urlsOf(n)).toEqual(['https://example.com/a']);
  });
});

describe('눌러서 고르기', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  const key = (o = {}) => ({ shiftKey: false, ctrlKey: false, metaKey: false, ...o });
  it('Ctrl은 하나씩, Shift는 마지막으로 누른 것부터 고른다', () => {
    const anchor = { current: null };
    expect(pickByClick(key(), 'b', order, new Set(), anchor)).toBeNull();
    let p = pickByClick(key({ shiftKey: true }), 'd', order, new Set(), anchor)!;
    expect([...p]).toEqual(['b', 'c', 'd']);
    p = pickByClick(key({ shiftKey: true }), 'a', order, p, anchor)!;
    expect([...p].sort()).toEqual(['a', 'b']);
    p = pickByClick(key({ ctrlKey: true }), 'e', order, p, anchor)!;
    p = pickByClick(key(), 'a', order, p, anchor)!;
    expect([...p].sort()).toEqual(['b', 'e']);
  });
});
