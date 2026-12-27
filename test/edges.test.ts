import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { zlibSync } from 'fflate';
import { Schema } from '@tiptap/pm/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WikiFile } from '../src/core/db';
import { joinNotes, whyNotJoin } from '../src/core/join';
import { emptyMeta, newNote, type Note } from '../src/core/model';
import { indexItems, nativeAlerts, nativeItems, widgetData } from '../src/core/native';
import { categories, docsOf, entries, parseDoc, resolveLink, searchDocs, tabOf } from '../src/core/wikiDocs';
import { findIn } from '../src/editor/find';
import { inkBounds, type InkDoc } from '../src/sheet/ink';
import { toDxf } from '../src/sheet/todxf';
import { pack, segsIn, underWalls, unpack, type Under } from '../src/sheet/under';
import { addMonths, cellsOf, monthsOf } from '../src/ui/busyPng';
import { commandOf } from '../src/ui/keys';
import { fitting, kindOf, picName, type Pic } from '../src/web/images';

/*
 * 다른 시험이 바로 부르지 않는 함수들. 보통의 값, 끝에 있는 값(0, 빈 것, 하나뿐인 것), 있을 수 없는 값을 넣어 본다.
 */
const doc = (...texts: string[]) => ({ type: 'doc', content: texts.map((t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })) });
const note = (o: Partial<Note> = {}) => newNote({ id: 'n', ...o });

describe('메모 병합', () => {
  it('합칠 수 없는 까닭을 알린다', () => {
    expect(whyNotJoin([])).toContain('두 개 이상');
    expect(whyNotJoin([note()])).toContain('두 개 이상');
    expect(whyNotJoin([note(), note({ locked: true })])).toContain('잠겨진 메모');
    expect(whyNotJoin([note(), note({ diary: '2026-12-24' })])).toContain('일기');
    expect(whyNotJoin([note(), note({ alert: { key: 'k', count: 1, seen: 0 } as unknown as Note['alert'] })])).toContain('알림');
    expect(whyNotJoin([note(), note()])).toBeNull();
  });
  it('제목은 소제목이 되고, 앞뒤의 빈 줄은 뺀다', () => {
    const { note: n } = joinNotes([note({ id: 'a', title: '가', content: doc('', '첫째', '') }), note({ id: 'b', content: doc('둘째') })]);
    expect(n.content!.content!.map((x) => x.type)).toEqual(['heading', 'paragraph', 'paragraph', 'horizontalRule', 'paragraph', 'paragraph']);
    expect(n.text).toContain('첫째');
  });
  it('본문이 없거나 빈 메모뿐이어도 만들어진다', () => {
    const { note: n, left } = joinNotes([note({ id: 'a', content: null }), note({ id: 'b', content: null })]);
    expect(n.content!.type).toBe('doc');
    expect([left, n.reminder, n.firedAt, n.derived]).toEqual([0, null, null, {}]);
  });
  it('알림은 가장 이른 것을 남기고, 읽은 글자와 첨부는 모두 옮긴다', () => {
    const at = Date.now() + 3_600_000;
    const bell = (t: number) => ({ start: t, at: t, repeat: 'none' as const });
    const { note: n, left } = joinNotes([
      note({ id: 'a', reminder: bell(at + 5000), derived: { x: { at: 1, text: '엑스' } } as Note['derived'], attachments: [{ id: 'x', name: 'x', mime: '', size: 1 }] }),
      note({ id: 'b', reminder: bell(at), derived: { y: { at: 1, text: '와이' } } as Note['derived'], attachments: [{ id: 'x', name: 'x', mime: '', size: 1 }, { id: 'y', name: 'y', mime: '', size: 1 }] })
    ]);
    expect([n.reminder!.at, left]).toEqual([at, 1]);
    expect(Object.keys(n.derived!)).toEqual(['x', 'y']);
    expect(n.attachments!.map((a) => a.id)).toEqual(['x', 'y']);
  });
});

describe('메모에서 찾기', () => {
  const s = new Schema({ nodes: { doc: { content: 'block+' }, p: { group: 'block', content: 'inline*' }, br: { group: 'inline', inline: true }, text: { group: 'inline' } }, marks: { b: {} } });
  const d = s.node('doc', null, [s.node('p', null, [s.text('가나'), s.text('다가나', [s.mark('b')])]), s.node('p'), s.node('p', null, [s.text('ABC'), s.node('br'), s.text('abc')])]);
  it('서식이 갈라져 있어도 이어서 보고, 대소문자를 가리지 않는다', () => {
    expect(findIn(d, '나다')).toEqual([{ from: 2, to: 4 }]);
    expect(findIn(d, 'Abc')).toHaveLength(2);
    for (const h of findIn(d, 'abc')) expect(d.textBetween(h.from, h.to).toLowerCase()).toBe('abc');
  });
  it('빈 말, 빈칸만 있는 말, 없는 말은 하나도 없다', () => {
    expect([findIn(d, ''), findIn(d, '   '), findIn(d, '라'), findIn(s.node('doc', null, [s.node('p')]), '가')]).toEqual([[], [], [], []]);
  });
  it('겹치는 말은 겹치지 않게 센다', () => {
    expect(findIn(s.node('doc', null, [s.node('p', null, [s.text('aaaa')])]), 'aa')).toHaveLength(2);
  });
});

describe('업무위키 문서', () => {
  const file = (path: string, text: string | null = ''): WikiFile => ({ key: path.toLowerCase(), path, rev: '1', text } as WikiFile);
  it('제목과 요약을 읽고, 없으면 파일 이름을 쓴다', () => {
    expect(parseDoc(file('02_위키/펌프.md', '# 펌프실\n\n> 요약: 지하 2층\n> 최종 정리: 2026-12-01\n\n본문'))).toMatchObject({ title: '펌프실', summary: '지하 2층', updated: '2026-12-01', body: '본문' });
    expect(parseDoc(file('02_위키/펌프.md', ''))).toMatchObject({ title: '펌프', summary: '', updated: '', body: '' });
    expect(parseDoc(file('02_위키/펌프.md', null))).toMatchObject({ title: '펌프', body: '' });
    expect(parseDoc(file('a.md', '> 그냥 인용\n끝')).body).toBe('> 그냥 인용\n끝');
  });
  it('링크를 따라가고, 폴더 밖이나 없는 곳이면 없다고 한다', () => {
    const l = [file('02_위키/펌프.md'), file('03_매뉴얼/펌프 교체.md')];
    expect(resolveLink(l, '02_위키/펌프.md', '../03_매뉴얼/%ED%8E%8C%ED%94%84%20%EA%B5%90%EC%B2%B4.md#순서')?.path).toBe('03_매뉴얼/펌프 교체.md');
    expect(resolveLink(l, '02_위키/펌프.md', '/02_위키/펌프.md')?.path).toBe('02_위키/펌프.md');
    expect(resolveLink(l, '02_위키/펌프.md', '../../../../%E0%A4%A')).toBeUndefined();
    expect(resolveLink([], 'a.md', 'b.md')).toBeUndefined();
  });
  it('글이 없는 파일이 섞여 있어도 목록과 찾기가 된다', () => {
    const l = [file('02_위키/나.md', '# 나\n배관 점검'), file('02_위키/가.md', null), file('RULES.md', '배관')];
    expect(docsOf(l, 'wiki').map((x) => x.title)).toEqual(['가', '나']);
    expect(searchDocs(l, ['배관']).map((h) => h.doc.title)).toEqual(['나']);
    expect(searchDocs(l, ['없는 말'])).toEqual([]);
    expect(entries(l, [])).toEqual([]);
    expect([categories(l), categories([]), tabOf('')]).toEqual([[], [], 'wiki']);
  });
});

describe('단축키', () => {
  const press = (code: string, o: Partial<KeyboardEvent> = {}) => commandOf({ code, key: '', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...o } as KeyboardEvent);
  it('한글 자판이든 자리를 알려 주지 않는 자판이든 알아본다', () => {
    expect(press('KeyN', { ctrlKey: true, key: 'ㅜ' })).toBe('new');
    expect(press('', { ctrlKey: true, key: 'f' })).toBe('find');
    expect(press('', { ctrlKey: true, shiftKey: true, key: 'F' })).toBe('findAll');
    expect(press('', { altKey: true, key: '4' })).toBe('calendar');
    expect(press('', { ctrlKey: true, key: ',' })).toBe('settings');
  });
  it('누르지 않은 것과 다른 조합은 받지 않는다', () => {
    expect([press('KeyN'), press('KeyN', { ctrlKey: true, altKey: true }), press('KeyN', { ctrlKey: true, metaKey: true }), press('KeyN', { altKey: true, shiftKey: true }), press('', { ctrlKey: true, key: 'ㅜ' }), press('KeyQ', { ctrlKey: true })]).toEqual(Array(6).fill(null));
    // 물건에 처음부터 있는 이름으로 찾아도 엉뚱한 것이 나오지 않는다
    expect(press('constructor', { ctrlKey: true })).toBeNull();
    expect(press('', { ctrlKey: true, key: 'toString' })).toBeNull();
  });
});

describe('미팅 불가 달력', () => {
  it('달을 넘기고 해를 넘긴다', () => {
    expect([addMonths('2026-12', 1), addMonths('2026-01', -1), addMonths('2026-05', 0), addMonths('2026-01', -13)]).toEqual(['2027-01', '2025-12', '2026-05', '2024-12']);
    expect(monthsOf('2026-11', '2027-01')).toEqual(['2026-11', '2026-12', '2027-01']);
    // 거꾸로 골랐거나 너무 길어도 멈춘다
    expect(monthsOf('2026-11', '2026-01')).toEqual(['2026-11']);
    expect(monthsOf('2026-01', '2099-01')).toHaveLength(12);
  });
  it('윤달과 월요일에 시작하는 달의 칸을 센다', () => {
    expect(cellsOf('2028-02', { days: [], weekend: false }, '')).toHaveLength(29);
    expect(cellsOf('2027-02', { days: [], weekend: false }, '')[0]).toMatchObject({ row: 0, col: 0 });
    const l = cellsOf('2026-12', { days: ['2026-12-24', '없는 날', '2026-12-99'], weekend: true }, '2026-12-10');
    expect(l[8].state).toBe('past');
    expect(l[23].state).toBe('off');
    expect(l.filter((c) => c.state === 'off').map((c) => c.day)).toEqual(['2026-12-12', '2026-12-13', '2026-12-19', '2026-12-20', '2026-12-24', '2026-12-26', '2026-12-27']);
  });
});

describe('페이지의 그림', () => {
  const b = (...n: (number | string)[]) => Uint8Array.from(n.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
  it('이름이 아니라 내용으로 종류를 안다', () => {
    expect([b(0xff, 0xd8, 0xff, 0xe0), b(0x89, 'PNG'), b('GIF89a'), b('RIFF', 0, 0, 0, 0, 'WEBP'), b(0, 0, 0, 0, 'ftypavif'), b('BM')].map((x) => kindOf(x)?.ext)).toEqual(['jpg', 'png', 'gif', 'webp', 'avif', 'bmp']);
    expect([b(), b(0), b('RIFF', 0, 0, 0, 0, 'WAVE'), b('<svg'), b('<html>')].map(kindOf)).toEqual([null, null, null, null, null]);
  });
  it('크기로 거르고 차례대로 이름을 붙인다', () => {
    const pic = (w: number, h: number, name = '', type = 'image/png'): Pic => ({ w, h, name, blob: new Blob([], { type }) });
    expect(fitting([pic(400, 400), pic(399, 4000), pic(0, 0)], 400)).toHaveLength(1);
    expect(fitting([pic(0, 0)], 0)).toHaveLength(1);
    expect(picName(pic(1, 1, '도면', 'image/jpeg'), 0, 9)).toBe('01_도면.jpg');
    expect(picName(pic(1, 1), 99, 100)).toBe('100.png');
  });
});

describe('휴대폰에 넘기는 것', () => {
  const at = Date.now() + 3_600_000;
  const reminder = { start: at, at, repeat: 'none' as const };
  it('잠겨진 메모의 글은 넘기지 않고, 지운 메모는 뺀다', () => {
    const l = [note({ id: 'a', title: '', text: '비밀', locked: true, reminder, pinned: true }), note({ id: 'b', trashed: true, reminder, pinned: true }), note({ id: 'c', text: '가'.repeat(5000), title: '긴 글', reminder, pinned: true })];
    const items = nativeItems(l);
    expect(items.map((x) => [x.id, x.title, x.body.length])).toEqual([['a', '잠겨진 메모', 0], ['c', '긴 글', 300]]);
    expect(JSON.stringify([items, widgetData(l, []), indexItems(l)])).not.toContain('비밀');
    expect(indexItems(l).map((x) => x.id)).toEqual(['c']);
    expect(nativeAlerts(l)).toEqual([]);
  });
  it('아무것도 없으면 빈 목록이다', () => {
    expect([nativeItems([]), widgetData([], []), indexItems([note()])]).toEqual([[], { items: [], pins: [] }, []]);
  });
});

describe('깨진 밑그림', () => {
  const plate = { w: 100, h: 50, xy: Float32Array.of(0, 0, 10, 0, 10, 10), from: Uint32Array.of(0, 3), fill: new Uint8Array(1), words: [] };
  const good = pack(plate);
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  const header = (h: unknown, rest = 0) => {
    const t = new TextEncoder().encode(typeof h === 'string' ? h : JSON.stringify(h));
    const u = new Uint8Array(4 + t.length + rest).fill(255);
    new DataView(u.buffer).setUint32(0, t.length);
    u.set(t, 4);
    return b64(zlibSync(u));
  };
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  it('멀쩡하면 그대로 읽는다', () => {
    expect([...unpack(good).xy]).toEqual([0, 0, 10, 0, 10, 10]);
    expect(segsIn(unpack(good), [-1, -1, 20, 20])).toHaveLength(2);
  });
  it('잘렸거나 다른 것이면 아무것도 깔지 않은 것으로 보고, 스케치는 열린다', () => {
    const t = performance.now();
    const bad = ['', '%%%', 'AAAA', good.slice(0, good.length >> 1), header(''), header('null'), header([]), header({ w: 1, h: 1, n: 1, p: 1 }), header({ w: 'a', h: 1, n: 0, p: 0, t: [] }),
      header({ w: 1, h: 1, n: 1e9, p: 1e9, t: [] }), header({ w: 1, h: 1, n: -1, p: 2, t: [] }), header({ w: 1, h: 1, n: 1.5, p: 2, t: [] }), header({ w: 1, h: 1, n: 3, p: 4, t: [] }, 60)];
    for (const d of bad) {
      const u: Under = { name: 'a.pdf', page: 0, w: 100, h: 50, k: 1, at: [0, 0], d };
      const ink = { v: 1, pages: { 0: [] }, mode: 'plan', per: 100, under: u } as InkDoc;
      expect(() => [unpack(d), underWalls(u, [0, 0, 100, 100]), inkBounds(ink), toDxf(ink, '방')], d.slice(0, 20)).not.toThrow();
    }
    expect(performance.now() - t).toBeLessThan(5000);
  });
});

describe('브라우저에 감싸 둔 것', () => {
  const raw = (n: number) => new Uint8Array(32).fill(n);
  it('하나가 깨져도 나머지는 풀고, 몇 개가 깨졌는지 알린다', async () => {
    vi.resetModules();
    const { openAll, setKey, shut, whenTorn } = await import('../src/core/atrest');
    const torn = vi.fn();
    whenTorn(torn);
    setKey(raw(1));
    const l = [shut({ a: 1 }), shut({ a: 2 }), { a: 3 }] as { a?: number; $x?: Uint8Array }[];
    expect(await openAll(l)).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    l[0].$x![20] ^= 1;
    expect(await openAll(l)).toEqual([{ a: 2 }, { a: 3 }]);
    expect(torn).toHaveBeenCalledWith(expect.anything(), 1);
    // 다른 열쇠면 모두 풀리지 않는다. 메모가 없는 것으로 보면 안 되므로 던진다
    setKey(raw(2));
    await expect(openAll(l)).rejects.toBeTruthy();
    expect(await openAll([])).toEqual([]);
    expect(await openAll([{ a: 1 }])).toEqual([{ a: 1 }]);
  });
  it('열쇠 없이 읽으면 잠겼다고 알리고, 글과 파일은 감쌌다 풀면 그대로다', async () => {
    vi.resetModules();
    const m = await import('../src/core/atrest');
    const locked = vi.fn();
    m.whenLocked(locked);
    m.setKey(raw(1));
    const [text, blob, one] = [m.shutText('비밀'), await m.shutBlob(new Blob(['그림'])), m.shut({ id: 'a', v: '비밀' }, 'id')];
    expect([m.isShutText(text), text.includes('비밀'), one.id, JSON.stringify(one).includes('비밀')]).toEqual([true, false, 'a', false]);
    expect([m.openText(text), await (await m.openBlob(blob, 'image/png')).text(), m.open(one)]).toEqual(['비밀', '그림', { id: 'a', v: '비밀' }]);
    expect([m.openText('그냥'), m.shut(null), m.shut(undefined)]).toEqual(['그냥', null, undefined]);
    await expect(m.openBlob(new Blob(['짧음']), '')).rejects.toBeTruthy();
    m.setKey(null);
    expect(() => m.open(one)).toThrow(m.LockedError);
    expect(locked).toHaveBeenCalledOnce();
  });
});

describe('드롭박스 로그인에서 돌아오기', () => {
  const going = { appKey: 'k', verifier: 'v', state: 's', back: 'https://example.com/', at: Date.now() };
  const back = async (saved: unknown, q: string) => {
    vi.resetModules();
    const kept = new Map([['journal-login', typeof saved === 'string' ? saved : JSON.stringify(saved)]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, removeItem: (k: string) => kept.delete(k) });
    const fetch = vi.fn(async () => Response.json({ refresh_token: 'r', account_id: 'a', scope: 'files.metadata.read' }));
    vi.stubGlobal('fetch', fetch);
    const m = await import('../src/core/login');
    const got = await m.finishLogin(new URLSearchParams(q)).catch((e: Error) => e.message);
    vi.unstubAllGlobals();
    expect(kept.size).toBe(0);
    return { got, asked: fetch.mock.calls.length };
  };
  it('내가 누른 로그인의 답만 받는다', async () => {
    expect(await back(going, 'state=s&code=c')).toMatchObject({ got: { auth: { appKey: 'k', refreshToken: 'r' }, guest: false }, asked: 1 });
    for (const [saved, q] of [[going, 'state=x&code=c'], [going, 'code=c'], [{ ...going, at: Date.now() - 3_600_001 }, 'state=s&code=c'], [{ ...going, at: '어제' }, 'state=s&code=c'], ['{', 'state=s&code=c'], ['null', 'state=s&code=c'], [{ at: Date.now() }, 'code=c']] as const)
      expect(await back(saved, q)).toEqual({ got: expect.stringContaining('마치지 못했습니다'), asked: 0 });
  });
  it('취소했으면 없던 일로 하고, 다른 오류면 알린다', async () => {
    expect(await back(going, 'state=s&error=access_denied')).toEqual({ got: null, asked: 0 });
    expect(await back(going, 'state=s&error=server_error')).toMatchObject({ got: expect.any(String), asked: 0 });
  });
  it('빠진 권한을 안다', async () => {
    const { lacks } = await import('../src/core/login');
    expect([lacks(''), lacks('files.metadata.read files.content.read files.content.write account_info.read'), lacks('files.metadata.read')]).toEqual([[], [], ['files.content.read', 'files.content.write']]);
  });
});

describe('PDF 여러 개 가져오기', () => {
  it('읽을 수 없거나 PDF가 아닌 것만 빼고, 같은 파일은 한 번만 넣는다', async () => {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    const db = await import('../src/core/db');
    await db.db();
    const store = await import('../src/core/store');
    const { importPdfs, SAMSUNG } = await import('../src/core/pdfImport');
    const pdf = (name: string, text = name) => new File([`%PDF-1.7 ${text}`], name, { lastModified: 1 });
    const lost = pdf('사라짐.pdf');
    lost.arrayBuffer = () => Promise.reject(new DOMException('읽지 못함', 'NotReadableError'));
    expect(await importPdfs([], () => {})).toEqual({ added: 0, skipped: 0, bad: [] });
    const said = vi.fn();
    expect(await importPdfs([pdf('가.PDF'), lost, new File(['글'], '글.pdf'), new File([], '빈.pdf'), pdf('가 사본.pdf', '가.PDF'), pdf('나.pdf')], said)).toEqual({ added: 2, skipped: 1, bad: ['사라짐.pdf', '글.pdf', '빈.pdf'] });
    const { notes, meta } = store.getState();
    expect(notes.map((n) => n.title).sort()).toEqual(['가', '나']);
    expect(meta.folders.filter((f) => f.name === SAMSUNG)).toHaveLength(1);
    expect(emptyMeta().folders.some((f) => f.name === SAMSUNG)).toBe(false);
    expect(said).toHaveBeenCalledWith('저장하는 중…');
  });
});
