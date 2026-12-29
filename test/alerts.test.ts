import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeText, parseAlert, writeAlert, type Alert } from '../src/core/alerts';
import { docText, newNote, type Note } from '../src/core/model';
import { exportable } from '../src/core/records';
import { startMock } from './mock-dropbox.mjs';

const NOW = Date.UTC(2026, 11, 24, 3);
const make = (p: Partial<Alert> = {}): Alert => ({ id: '1', source: '백업', title: '실패', body: '디스크가 가득 참', at: NOW, ...p });

describe('알림 파일 읽기', () => {
  it('JSON이면 정해 둔 칸을, 그냥 글이면 첫 줄을 제목으로 읽는다', () => {
    const a = parseAlert('1', 'x.json', JSON.stringify({ source: '백업', title: ' 백업\n실패 ', body: '첫 줄\r\n둘째 줄', time: '2026-12-24T02:59:00Z' }), NOW);
    expect(a).toEqual({ id: '1', source: '백업', title: '백업 실패', body: '첫 줄\n둘째 줄', at: NOW - 60_000 });
    expect(parseAlert('2', '점검.txt', '\n서버 꺼짐\n세부 내용\n', NOW)).toMatchObject({ source: '', title: '서버 꺼짐', body: '세부 내용', at: NOW });
    expect(parseAlert('3', '점검.log', '  ', NOW)).toMatchObject({ title: '점검', body: '' });
    // 깨진 JSON도 버리지 않고 글로 읽는다
    expect(parseAlert('4', 'x.json', '{"title": 잘림', NOW).title).toBe('{"title": 잘림');
    expect(parseAlert('5', 'x.json', JSON.stringify({ title: 't', time: 'soon' }), NOW).at).toBe(NOW);
    expect(parseAlert('6', 'x.json', JSON.stringify({ title: 't', body: 'a'.repeat(50_000) }), NOW).body.length).toBeLessThan(20_100);
  });
  it('윈도우에서 흔한 글자 부호를 모두 읽는다', () => {
    expect(decodeText(new TextEncoder().encode('\ufeff오류'))).toBe('오류');
    expect(decodeText(new Uint8Array([0xbf, 0xc0, 0xb7, 0xf9]))).toBe('오류');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x24, 0xc6, 0x58, 0xb9]))).toBe('오류');
  });
});

describe('메모에 적기', () => {
  it('새 알림을 맨 위에 더하고, 오래된 알림만 지우고, 사용자가 적은 글은 남긴다', () => {
    let n: Note = newNote({ title: '[백업] 실패' });
    n = writeAlert(n, make({ id: 'first', body: '맨 처음' }), NOW);
    n = { ...n, content: { type: 'doc', content: [...n.content!.content!, { type: 'paragraph', content: [{ type: 'text', text: '원인은 정전' }] }] } };
    for (let i = 0; i < 60; i++) n = writeAlert(n, make({ id: `a${i}`, body: `내용 ${i}\n둘째 줄`, at: NOW + i * 1000 }), NOW + i);
    const text = docText(n.content);
    expect(text.split('\n')[1]).toBe('내용 59');
    expect(text).toContain('원인은 정전');
    expect(text).not.toContain('맨 처음');
    expect(text).not.toContain('내용 9\n');
    expect(n.content!.content!.filter((b) => b.type === 'heading')).toHaveLength(50);
    expect(n.alert).toMatchObject({ count: 61, brief: '내용 59\n둘째 줄' });
    expect(n.pinned).toBe(true);
    // 같은 알림을 두 번 적지 않는다
    expect(writeAlert(n, make({ id: 'a59' }), NOW)).toBe(n);
  });
  it('사용자에게 하는 말을 자세한 것 위에 적고, 접으면 그 말만 남긴다', () => {
    let n: Note = newNote({ title: '백업' });
    const put = (i: number, at = NOW + i * 1000) => { n = writeAlert(n, make({ id: `p${i}`, plain: `카드를 다시 끼우세요 ${i}\n둘째 줄`, body: `자세한 것 ${i}\n오류 코드`, fold: true, at }), at); };
    put(0);
    expect(n.content!.content!.map((b) => b.type)).toEqual(['heading', 'paragraph', 'codeBlock']);
    expect(n.alert!.brief).toBe('카드를 다시 끼우세요 0\n둘째 줄');
    n = { ...n, content: { type: 'doc', content: [...n.content!.content!, { type: 'codeBlock', content: [{ type: 'text', text: '내가 붙인 것' }] }] } };
    put(1);
    expect(n.content!.content!.map((b) => b.type)).toEqual(['heading', 'paragraph', 'codeBlock', 'heading', 'paragraph', 'codeBlock']);
    put(2);
    // 이미 접은 것 아래에 사용자가 붙인 것은 자세한 것으로 보지 않는다
    expect(docText(n.content)).toContain('내가 붙인 것');
    expect(docText(n.content)).not.toContain('자세한 것 0');
    expect(docText(n.content)).toContain('카드를 다시 끼우세요 0');
    for (let i = 3; i < 55; i++) put(i);
    // 오래되어 뺄 때 사용자가 붙인 것은 남긴다
    expect(docText(n.content)).not.toContain('끼우세요 0');
    expect(docText(n.content)).toContain('내가 붙인 것');
    expect(n.content!.content!.filter((b) => b.type === 'paragraph')).toHaveLength(50);
  });
  it('업무 기록으로 내보내지 않는다', () => {
    const n = writeAlert(newNote({ title: '실패' }), make({ body: '12월 30일 14:00 점검' }), NOW);
    expect(exportable(n)).toBe(false);
  });
});

describe('드롭박스에서 받기', () => {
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
    const { Dropbox } = await import('../src/core/dropbox');
    await db.db();
    const dbx = new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: '' });
    return {
      run: () => sync.syncOnce(dbx),
      edit: (id: string, p: Partial<Note>) => db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: Date.now() }, dirty: true }),
      notes: async () => (await db.allRecs()).map((r) => r.note).sort((a, b) => a.createdAt - b.createdAt)
    };
  }
  let k = 0;
  const post = (title: string, body = '', source = '백업') => mock.put(`/Journal/alerts/${++k}.json`, JSON.stringify({ source, title, body }));
  const left = () => [...mock.files.keys()].filter((p) => p.startsWith('/journal/alerts/'));

  it('같은 알림은 메모 하나에 모이고, 보관하면 다음 알림은 새 메모가 된다', async () => {
    const pc = await device();
    await pc.run();
    post('실패', '하나');
    expect((await pc.run()).alerted).toHaveLength(1);
    post('실패', '둘');
    post('느림', '셋');
    mock.put('/Journal/alerts/손으로 쓴 것.txt', '점검 필요\n지금');
    mock.put('/Journal/alerts/반만.json.tmp', '{');
    expect((await pc.run()).alerted).toHaveLength(3);
    let l = await pc.notes();
    expect(l.map((n) => [n.title, n.alert!.count, n.pinned, n.folderId]).sort()).toEqual([['[백업] 느림', 1, true, null], ['[백업] 실패', 2, true, null], ['점검 필요', 1, true, null]]);
    expect(l.find((n) => n.title === '[백업] 실패')!.text).toMatch(/둘[\s\S]*하나/);
    expect(left()).toEqual(['/journal/alerts/반만.json.tmp']);
    const old = l.find((n) => n.title === '[백업] 실패')!;
    await pc.edit(old.id, { pinned: false, archived: true });
    post('실패', '넷');
    await pc.run();
    l = await pc.notes();
    expect(l.filter((n) => n.title === '[백업] 실패')).toHaveLength(2);
    expect(l.find((n) => n.id === old.id)!.alert!.count).toBe(2);
  });

  it('여러 기기가 한꺼번에 봐도 메모는 하나만 생긴다', async () => {
    const [a, b, c] = [await device(), await device(), await device()];
    for (const d of [a, b, c]) await d.run();
    for (let i = 0; i < 4; i++) post('실패', `${i}`);
    await Promise.all([a.run(), b.run(), c.run()]);
    for (const d of [a, b, c, a, b, c]) await d.run();
    const all = await Promise.all([a, b, c].map((d) => d.notes()));
    // 같은 순간에 나눠 가졌으면 기기마다 하나씩 만들 수는 있지만, 알림 하나가 두 번 적히지는 않는다
    const seen = all[0].flatMap((n) => n.alert!.seen);
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
    expect(all[1].map((n) => n.id).sort()).toEqual(all[0].map((n) => n.id).sort());
    expect(left()).toEqual([]);
  });

  it('메모에 적은 뒤 파일을 지우지 못하고 꺼져도 두 번 적지 않는다', async () => {
    const pc = await device();
    await pc.run();
    post('실패', '하나');
    const { url } = mock;
    // 지우는 요청만 한 번 실패하게 한다
    const real = globalThis.fetch;
    let cut = true;
    globalThis.fetch = (u, o) => (cut && u === `${url}/2/files/delete_v2` ? ((cut = false), Promise.reject(new TypeError('끊김'))) : real(u, o));
    await expect(pc.run()).rejects.toThrow('끊겼습니다');
    globalThis.fetch = real;
    expect(left()).toHaveLength(1);
    await pc.run();
    const l = await pc.notes();
    expect(l).toHaveLength(1);
    expect(l[0].alert!.count).toBe(1);
    expect(left()).toEqual([]);
  });
});
