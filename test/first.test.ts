import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf, noteAt } from '../src/core/address';
import { newNote, type Attachment, type Note } from '../src/core/model';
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
  const digest = await import('../src/core/digest');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox(AUTH);
  const seen = { early: [] as Note[][], some: [] as [number, number][], pulled: [] as number[] };
  const follow = { early: (n: Note[]) => void seen.early.push(n), some: (d: number, a: number) => void seen.some.push([d, a]), pulled: async (n: number) => void seen.pulled.push(n) };
  return {
    db, sync, digest, dbx, seen,
    run: () => sync.syncOnce(dbx, false, follow),
    add: (n: Note) => db.updateRec(n.id, () => ({ id: n.id, note: n, base: null, rev: null, dirty: true })),
    edit: (id: string, p: Partial<Note>) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: Date.now() }, dirty: true })
  };
}
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });
const many = (k: number) => Array.from({ length: k }, (_, i) => newNote({ title: `메모 ${i}`, content: text(`본문 ${i}`), text: `본문 ${i}` }));
const FILE = '/journal/index.json.gz';
const inDigest = async (d: Awaited<ReturnType<typeof device>>) => d.digest.unpack((await d.dbx.download(FILE)).blob);
const downloads = () => mock.calls.filter((x) => x === '/2/files/download').length;

describe('찾기용 글자 모음', () => {
  it('글자와 분류만 담고, 잠겨진 메모의 글은 담지 않는다', async () => {
    const d = await device();
    const plain = newNote({ title: '제목', content: text('첫 줄'), text: '첫 줄\n둘째 줄', tags: ['t'] });
    const shut = newNote({ title: '통장', locked: true, enc: { iv: 'x', data: 'secret-cipher' } as never });
    const blob = await d.digest.pack([plain, shut]);
    const raw = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
    expect(raw).not.toContain('secret-cipher');
    expect(raw).not.toContain('"paragraph"');
    const [a, b] = await d.digest.unpack(blob);
    expect(a).toMatchObject({ id: plain.id, title: '제목', text: '첫 줄\n둘째 줄', tags: ['t'] });
    expect(a.content!.content).toHaveLength(2);
    expect(b).toMatchObject({ id: shut.id, locked: true, content: null });
  });

  it('메모가 적으면 만들지 않고, 서른 개가 넘으면 만든다', async () => {
    const d = await device();
    await d.add(newNote({ title: '하나' }));
    await d.run();
    expect(mock.files.has(FILE)).toBe(false);
    for (const n of many(40)) await d.add(n);
    await d.run();
    expect(await inDigest(d)).toHaveLength(41);
  });

  it('조금 고친 것으로는 다시 만들지 않지만, 잠그거나 완전히 지우면 바로 뺀다', async () => {
    const d = await device();
    const notes = many(40);
    for (const n of notes) await d.add(n);
    await d.run();
    const rev = mock.files.get(FILE)!.rev;
    await d.edit(notes[0].id, { title: '고침' });
    await d.run();
    expect(mock.files.get(FILE)!.rev).toBe(rev);
    await d.edit(notes[1].id, { locked: true, content: null, text: '', enc: { iv: 'i', data: 'd' } as never });
    await d.run();
    const after = await inDigest(d);
    expect(after.find((n) => n.id === notes[1].id)).toMatchObject({ locked: true, text: '' });
    expect(after.find((n) => n.id === notes[0].id)!.title).toBe('고침');
    await d.db.updateRec(notes[2].id, () => null);
    await d.sync.queueDelete([`/journal/notes/${notes[2].id}.json`]);
    await d.run();
    expect((await inDigest(d)).some((n) => n.id === notes[2].id)).toBe(false);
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
    const rev = mock.files.get(FILE)!.rev;
    await expect(b.digest.mustRedo().then(() => b.digest.keepDigest(b.dbx, []))).resolves.toBeUndefined();
    expect(mock.files.get(FILE)!.rev).toBe(rev);
    await b.run();
    expect(await inDigest(b)).toHaveLength(40);
    expect((await inDigest(b)).filter((n) => n.title === 'A가 고침')).toHaveLength(35);
  });
});

describe('새 기기의 첫 동기화', () => {
  it('메모를 하나씩 받기 전에 찾기용 글자를 알리고, 지워진 메모는 되살리지 않는다', async () => {
    const pc = await device();
    const notes = many(60);
    for (const n of notes) await pc.add(n);
    await pc.run();
    // 글자 모음에는 남아 있지만 메모 파일은 지워졌다
    mock.remove?.(`/Journal/notes/${notes[5].id}.json`);
    if (!mock.remove) await pc.dbx.remove(`/journal/notes/${notes[5].id}.json`);
    const phone = await device();
    await phone.run();
    expect(phone.seen.early.length).toBeGreaterThan(0);
    expect(phone.seen.early.at(-1)!.some((n) => n.id === notes[5].id)).toBe(false);
    expect(phone.seen.early.at(-1)!.some((n) => n.text === '본문 7')).toBe(true);
    expect(phone.seen.some.at(-1)).toEqual([59, 59]);
    expect(phone.seen.pulled).toEqual([59]);
    const recs = await phone.db.allRecs();
    expect(recs).toHaveLength(59);
    // 아직 받지 못한 메모의 글자를 저장하거나 올리지 않는다
    expect(recs.every((r) => !r.dirty && r.note.content?.content?.length === 1 && r.rev)).toBe(true);
  });

  it('찾기용 글자가 없거나 깨져도 그대로 받는다', async () => {
    const pc = await device();
    for (const n of many(35)) await pc.add(n);
    await pc.run();
    mock.put('/Journal/index.json.gz', Buffer.from('broken'));
    const phone = await device();
    await phone.run();
    expect(await phone.db.allRecs()).toHaveLength(35);
  });

  it('메모 하나만 먼저 받는다', async () => {
    const pc = await device();
    const [n] = many(1);
    await pc.add(n);
    await pc.run();
    const phone = await device();
    expect((await phone.sync.fetchNote(phone.dbx, n.id))!.note).toEqual(n);
    expect(await phone.sync.fetchNote(phone.dbx, 'none')).toBeNull();
  });

  it('두 번째부터는 찾기용 글자를 받지 않는다', async () => {
    const pc = await device();
    for (const n of many(40)) await pc.add(n);
    await pc.run();
    const phone = await device();
    await phone.run();
    const at = downloads();
    await phone.run();
    expect(downloads()).toBe(at);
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
