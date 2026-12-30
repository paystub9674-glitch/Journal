// 밖에서 들어온 자료의 모양이 깨졌을 때
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyMeta, newNote, sortOf, type Meta, type Note, type Reminder } from '../src/core/model';
import { nextAfter } from '../src/core/reminders';
import { Broken, docOf, fixBody, fixBundle, fixDoc, fixEdit, fixGone, fixHand, fixInk, fixKeep, fixLog, fixMeta, fixMoved, fixNote, fixRooms, fixSecond, fixSettings, fixSymbols, fixVaultFile, fixWhere, parseInk, readJson, saveNote, withTexts } from '../src/core/shape';
import type { KeepNote } from '../src/core/keepImport';
import { startMock } from './mock-dropbox.mjs';

const doc = (...content: unknown[]) => ({ type: 'doc', content });
const p = (...content: unknown[]) => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const t = (text: unknown, marks?: unknown) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const VAULT = { salt: 's', iter: 1000, iv: 'i', wrapped: 'w', updatedAt: 5 };

/** 모든 칸이 채워진 멀쩡한 메모 */
const full = (): Note => ({
  ...newNote({ id: 'n-1', title: '제목' }), content: doc(p(t('글', [{ type: 'bold' }]), { type: 'hardBreak' }), { type: 'photo', attrs: { attId: 'a.png' } }) as never, text: '글', pinned: true, folderId: 'f', rank: -2.5, surfaced: 'archive', tags: ['t'], keywords: ['k'], autoKeywords: ['b'], hiddenKeywords: ['h'], related: ['n-2'],
  attachments: [{ id: 'a.png', name: '사진', mime: 'image/png', size: 3 }, { id: 'b.paper', name: '스케치', mime: 'application/x-paper', size: 0, enc: true, ink: 'c.ink' }], lockedFiles: ['a.png'],
  reminder: { at: 10, start: 5, repeat: 'monthly', rule: { every: 2, days: [1, 7], nth: { n: -1, day: 5 }, until: '2027-01-31', count: 3, skip: [6], extra: [7], early: true } }, snoozeAt: 9, firedAt: 8, archivedAt: 3,
  derived: { 'a.png': { thumb: 'data:image/webp;base64,AA', text: '간판', inkLines: [{ k: 'x', t: '글', r: ['긁'], fixed: true }], at: 4 } }, web: { 'https://example.com/': { title: '예', thumb: 'data:image/png;base64,AA', text: '글', file: { id: 'w.mhtml', size: 2, at: 1 }, at: 6 } },
  events: [{ feed: 'c', uid: 'u', begin: 1, date: '2026-12-25', title: '일정' }], record: { file: 'a.md', hash: 'x', at: 1, ids: ['e'] }, ledger: { date: '2026-12-25', time: '09:00', kind: 'out', amount: 1200, shop: '가게' }
} as unknown as Note);

describe('메모', () => {
  it('멀쩡한 메모는 받은 것을 그대로 돌려준다', () => {
    const n = full();
    const before = JSON.stringify(n);
    expect(fixNote(n)).toBe(n);
    expect(saveNote(n)).toBe(n);
    expect(JSON.stringify(n)).toBe(before);
    const plain = newNote();
    expect(fixNote(plain)).toBe(plain);
  });
  it('모르는 칸은 그대로 둔다', () => {
    const n = { ...full(), later: { x: [1, null] }, text: 5 };
    expect(fixNote(n)).toEqual({ ...n, text: '' });
    expect(fixNote({ ...full(), reminder: { ...full().reminder!, sound: 'bell' }, text: null })).toMatchObject({ reminder: { sound: 'bell' } });
  });
  it('알림이 온 메모는 온 곳을 모르게 되어도 알림이 왔다는 것을 남긴다', () => {
    expect(fixNote({ ...full(), alert: { at: 9, count: 2 } }).alert).toEqual({ key: '', source: '', at: 9, brief: '', count: 2, seen: [] });
    expect(fixNote({ ...full(), alert: '깨짐' }).alert).toBeUndefined();
    expect(fixNote({ ...full(), came: { from: 'mail', by: 3 } }).came).toEqual({ from: 'mail', by: '' });
    expect(fixNote({ ...full(), came: '깨짐' }).came).toBeUndefined();
  });
  it('작은 값은 고치고 나머지는 남긴다', () => {
    const n = fixNote({
      ...full(), text: 5, pinned: 'yes', color: null, tags: [null, 't', 3], attachments: [null, {}, { id: '../meta.json', name: 'x' }, { id: 'ok.png' }], web: { a: null, b: 'x', 'https://b.kr/': { title: 3, thumb: 'https://tracker.kr/x.png', at: 'x' } }, events: 'x',
      derived: { x: null, y: { thumb: 'javascript:1', text: '글', at: 1 } }, folderId: 7, rank: 'x', snoozeAt: 1e300, ledger: { date: '어제' }
    });
    expect(n).toMatchObject({ title: '제목', text: '', pinned: false, color: 'default', tags: ['t'], folderId: null, snoozeAt: null });
    expect(n.attachments).toEqual([{ id: 'ok.png', name: '이름 없는 파일', mime: 'application/octet-stream', size: 0 }]);
    expect(n.web).toEqual({ 'https://b.kr/': { at: 0 } });
    expect(n.derived).toEqual({ y: { text: '글', at: 1 } });
    for (const k of ['events', 'rank', 'ledger'] as const) expect(n).not.toHaveProperty(k);
  });
  it('때가 없거나 이상하면 아는 것으로 채운다', () => {
    const { updatedAt: _u, editedAt: _e, createdAt: _c, ...rest } = full();
    expect(fixNote({ ...rest, editedAt: 7 })).toMatchObject({ createdAt: 0, editedAt: 7, updatedAt: 7 });
    expect(fixNote({ ...rest, updatedAt: 9, createdAt: null })).toMatchObject({ createdAt: 0, editedAt: 9, updatedAt: 9 });
    expect(fixNote({ ...rest, updatedAt: Infinity, editedAt: NaN })).toMatchObject({ editedAt: 0, updatedAt: 0 });
  });
  it.each([null, undefined, 5, 'x', [], {}, { id: 'a' }, { id: '', title: '' }, { id: '../x', title: '', content: null, tags: [], attachments: [] }, { id: 'a', title: 3, content: null, tags: [], attachments: [] }])('메모의 모양이 아니면 받지 않는다: %j', (v) => {
    expect(() => fixNote(v)).toThrow(Broken);
  });
  it.each(['x', 5, [], { type: 'paragraph' }, { type: 'doc', content: 'x' }])('본문의 뿌리가 깨졌으면 받지 않고, 다시 받을 데가 없으면 글자로 살린다: %j', (content) => {
    const n = { ...full(), content, text: '첫 줄\n둘째 줄' };
    expect(() => fixNote(n)).toThrow(Broken);
    expect(saveNote(n)!.content).toEqual(doc(p(t('첫 줄')), p(t('둘째 줄'))));
  });
  it('백업과 이 기기의 메모는 되도록 버리지 않는다', () => {
    expect(saveNote({ id: 'a' })).toMatchObject({ id: 'a', title: '', content: null, text: '', tags: [], attachments: [], updatedAt: 0 });
    expect(saveNote({ id: 'a', title: 5, tags: 'x', attachments: 'x', content: undefined, text: '글' })).toMatchObject({ title: '', tags: [], attachments: [] });
    for (const v of [null, 5, {}, { id: 5 }, { id: 'a/b' }]) expect(saveNote(v)).toBeNull();
    expect(fixBody({ title: 1, text: '글', content: 'x', attachments: [null] })).toMatchObject({ title: '', content: doc(p(t('글'))), attachments: [] });
    expect(() => fixBody('x')).toThrow(Broken);
  });
});

describe('본문', () => {
  it('멀쩡하면 그대로, 편집기가 열지 못할 조각만 뺀다', () => {
    const d = doc(p(t('글')), p());
    expect(fixDoc(d)).toBe(d);
    expect(fixDoc(null)).toBeNull();
    expect(fixDoc(doc(null, 5, { attrs: {} }, p(t(''), t(7), t(null), t('나')), { type: 'table', content: 'x' }))).toEqual(doc(p(t('7'), t('나')), { type: 'table', content: [t('x')] }));
    expect(fixDoc(doc(p(t('가', [null, { type: 'link', attrs: { href: 'x' } }, { type: '' }]), t('나', 'x'))))).toEqual(doc(p(t('가', [{ type: 'link', attrs: { href: 'x' } }]), { type: 'text', text: '나' })));
  });
  it('끝없이 겹친 본문은 받지 않는다', () => {
    let deep: unknown = p(t('속'));
    for (let i = 0; i < 100; i++) deep = { type: 'blockquote', content: [deep] };
    expect(fixDoc(doc(deep))).toBeTruthy();
    for (let i = 0; i < 50_000; i++) deep = { type: 'blockquote', content: [deep] };
    expect(() => fixDoc(doc(deep))).toThrow(Broken);
  });
  it('글자로 본문을 만든다', () => {
    expect(docOf(' \n ')).toBeNull();
    expect(docOf('가\n\n나')).toEqual(doc(p(t('가')), p(), p(t('나'))));
  });
});

describe('리마인더의 규칙', () => {
  const rem = (r: unknown) => fixNote({ ...full(), reminder: r }).reminder;
  it('때가 없으면 빼고, 규칙은 쓸 수 있는 것만 남긴다', () => {
    for (const r of ['x', {}, { at: 'x' }, { at: NaN }]) expect(rem(r)).toBeNull();
    expect(rem({ at: 5 })).toEqual({ at: 5, start: 5, repeat: 'none' });
    expect(rem({ at: 5, start: 3, repeat: 'hourly' })).toMatchObject({ repeat: 'none' });
    expect(rem({ at: 5, start: 3, repeat: 'weekly', rule: { every: 0, days: [0, 3, 8, 'x'], count: -1, until: '내일', nth: { n: 0, day: 1 }, skip: [1, null], extra: 'x' } })!.rule).toEqual({ days: [3], skip: [1] });
  });
  it('규칙이 깨져 있어도 다음 때를 찾다가 멈추지 않는다', () => {
    const at = new Date(2026, 0, 31, 9).getTime();
    const next = (r: Partial<Reminder>, after = at) => nextAfter({ start: at, repeat: 'daily', ...r } as Reminder, after);
    for (const every of [0, -3, NaN, null as never]) expect(next({ rule: { every } })).toBe(at + 86_400_000);
    expect(next({ start: NaN })).toBeNull();
    expect(next({ start: undefined as never })).toBeNull();
    expect(next({ repeat: 'hourly' as never })).toBeNull();
    expect(next({ rule: { every: 1e300 } })).toBeNull();
    expect(next({ repeat: 'monthly', rule: { every: 1e12 } })).toBeNull();
    expect(next({ repeat: 'monthly' })).toBe(new Date(2026, 1, 28, 9).getTime());
  });
});

describe('폴더와 설정', () => {
  it('멀쩡하면 그대로', () => {
    const m: Meta = { ...emptyMeta(), folders: [{ id: 'f', name: '폴더', parentId: null, rank: 1, updatedAt: 1 }], tags: [{ id: 't', name: '태그', updatedAt: 1 }], vault: VAULT as never, sorts: [{ id: '*', by: 'title', updatedAt: 1 }] };
    expect(fixMeta(m)).toBe(m);
  });
  it('하나가 깨져도 나머지는 쓴다', () => {
    const f = { id: 'f', name: '폴더', parentId: null, updatedAt: 1 };
    expect(fixMeta({ folders: [null, f, {}, { id: 'g' }], tags: [null], feeds: 'x', sorts: {}, vault: { salt: 1 }, more: 1 })).toEqual({ folders: [f, { id: 'g', name: '이름 없는 폴더', updatedAt: 0 }], tags: [], feeds: [], answered: [], vault: null, more: 1 });
    for (const v of [null, 'x', [], {}, { folders: [], tags: 'x' }]) expect(fixMeta(v)).toBeNull();
  });
  it('모르는 정렬이면 최근 작성순으로 본다', () => {
    const m = (by: string) => ({ ...emptyMeta(), sorts: [{ id: 'a', by, updatedAt: 1 }] }) as Meta;
    expect(sortOf(m('title'), 'a')).toBe('title');
    expect(sortOf(m('size'), 'a')).toBe('created');
    expect(sortOf(emptyMeta(), 'a')).toBe('created');
  });
  it('이 기기의 설정은 종류가 다르면 처음 값으로', () => {
    const first = { view: 'cards', list: [] as string[], on: true, n: 0 };
    expect(fixSettings(undefined, first)).toBe(first);
    expect(fixSettings({ view: 3, list: 'x', on: 'x', n: null, extra: 1 }, first)).toEqual({ ...first, extra: 1 });
    expect([fixSettings({ theme: 'terminal' }, { theme: 'system' }).theme, fixSettings({ theme: 'dark' }, { theme: 'system' }).theme]).toEqual(['system', 'dark']);
    // 8.7까지 쓰던 '숨길 것'은 버린다
    expect(fixSettings({ view: 'list', list: ['a'], on: false, n: 2, hide: { diary: true, folders: [] } }, first)).toEqual({ view: 'list', list: ['a'], on: false, n: 2 });
  });
});

describe('작은 파일들', () => {
  it('지운 기록, 손글씨, 블록, 일정 지시, 기록', () => {
    expect(fixGone({ gone: { a: { at: 1, h: ['x'] }, b: null, c: { at: 'x' } } })).toEqual({ a: { at: 1, h: ['x'], e: 0, u: 0, by: '' } });
    for (const v of [null, 5, {}, { gone: [] }]) expect(fixGone(v)).toEqual({});
    const s = { id: 'a', text: '가', read: '나', shape: [[1, 2]], at: 1 };
    expect(fixHand({ samples: [s, { ...s, shape: 'x' }, { ...s, text: 5 }], cleared: 0 })!.samples).toEqual([s]);
    expect(fixHand([])).toBeNull();
    expect(fixSymbols([null, { id: 'a', at: 1, gone: true }, { id: 'b', at: 1 }])).toEqual([{ id: 'a', at: 1, gone: true }]);
    // 도면의 블록 이름에는 빗금이 들기도 한다
    const [slash, back] = ['cad:f/d', 'cad:a\\c'].map((id) => ({ id, n: id, k: 'own', w: 1, h: 1, l: [[0, 0, 1, 1]], at: 5 }));
    expect(fixSymbols([slash, back, { ...slash, id: '' }, { ...slash, id: 5 }])).toEqual([slash, back]);
    expect(fixEdit({ id: 'e', feed: 'f', uid: 'u', op: 'del', scope: 'one' })).toBeTruthy();
    for (const v of [null, {}, { id: '../e', feed: 'f', uid: 'u', op: 'del', scope: 'one' }, { id: 'e', feed: 'f', uid: 'u', op: 'set', scope: 'one' }, { id: 'e', feed: 'f', uid: 'u', op: 'rm', scope: 'one' }]) expect(fixEdit(v)).toBeNull();
    expect(fixLog({ seen: 1, list: [null, { at: 1, id: 'n', what: 'new', title: 'x' }] })).toEqual({ name: '다른 기기', seen: 1, list: [{ at: 1, id: 'n', what: 'new', title: 'x' }] });
    expect(fixLog({ list: 'x' })).toBeNull();
    expect(fixMoved({ a: ['1', '2'], b: ['1'], c: 5 })).toEqual({ a: ['1', '2'] });
  });
  it('암호화한 곳과 열쇠는 하나라도 이상하면 믿지 않는다', () => {
    const w = { state: 'done', root: '/a', file: 'k', id: 'v', by: 'me', at: 1 };
    expect(fixWhere(w)).toBe(w);
    for (const v of [null, 5, {}, { ...w, state: 'x' }, { ...w, root: 5 }, { ...w, at: 'x' }]) expect(fixWhere(v)).toBeNull();
    const f = { id: 'v', spare: VAULT };
    expect(fixVaultFile(f)).toBeTruthy();
    expect(fixVaultFile({ ...f, undo: 'x' })).toEqual(f);
    for (const v of [null, {}, { id: '', spare: VAULT }, { id: 'v', spare: { ...VAULT, iter: 0 } }]) expect(fixVaultFile(v)).toBeNull();
    const b = { v: 1, raw: 'AAAA', vault: f };
    expect(fixBundle(b)).toBe(b);
    for (const v of [null, { ...b, v: 2 }, { ...b, raw: 5 }, { ...b, vault: {} }]) expect(fixBundle(v)).toBeNull();
    const p = { v: 2, raw: 'AAAA', room: { id: 'a1', vault: 'v', until: 5 }, app: { appKey: 'k', refreshToken: '', account: '', pass: { token: 't', until: 5 } } };
    expect(fixBundle(p)).toBe(p);
    for (const v of [{ ...p, v: 1 }, { ...p, room: { ...p.room, id: '../x' } }, { ...p, room: { ...p.room, until: 'x' } }, { ...p, app: undefined }, { ...p, app: { ...p.app, pass: null } }, { ...p, app: { ...p.app, appKey: 5 } }]) expect(fixBundle(v)).toBeNull();
    const s = { v: 1, room: 'a1', until: 5, key: 'k' };
    expect(fixSecond(s)).toEqual(s);
    for (const v of [null, { ...s, v: 2 }, { ...s, room: '../x' }, { ...s, until: 'x' }, { ...s, key: 5 }]) expect(fixSecond(v)).toBeNull();
    const r = { id: 'a1', raw: 'AAAA', vault: f, at: 1, until: 5 };
    expect(fixRooms({ now: r, old: [r, { ...r, id: 5 }], look: 'x' })).toEqual({ v: 2, now: r, old: [r], look: 'x' });
    expect(fixRooms({ now: { ...r, was: 'x' }, old: 'x', look: 5 })).toEqual({ v: 2, now: null, old: [] });
    expect(fixRooms(5)).toBeNull();
  });
  it('구글 킵에서 내보낸 메모', () => {
    const k = fixKeep<KeepNote>({ title: 5, textContent: '글', isPinned: 'x', labels: [null, {}, { name: '라벨' }], attachments: [{}, { filePath: 'a.jpg', mimetype: 5 }], listContent: [null, { text: 5, isChecked: true }], annotations: 'x', createdTimestampUsec: 'x', userEditedTimestampUsec: 1700000000000000 });
    expect(k).toEqual({ textContent: '글', isPinned: false, labels: [{ name: '라벨' }], attachments: [{ filePath: 'a.jpg' }], listContent: [{ isChecked: true }], userEditedTimestampUsec: 1700000000000000 });
    expect(fixKeep(null)).toBeNull();
  });
  it('글자로 적어 둔 것이 깨졌으면 없는 것으로 본다', () => {
    const f = withTexts('a', 'b');
    expect(readJson('{"a":"1","b":"2","c":3}', f)).toEqual({ a: '1', b: '2', c: 3 });
    for (const s of [null, undefined, '', '{깨짐', 'null', '5', '[]', '{"a":"1"}', '{"a":"1","b":2}']) expect(readJson(s, f)).toBeNull();
  });
});

describe('필기', () => {
  const s = { id: 'a', t: 'pen', c: '#111', w: 2, p: [1, 2, 0.5, 3, 4, 0.5], at: 1, ms: 2 };
  const ink = (...list: unknown[]) => ({ v: 1, pages: { 0: list } });
  it('멀쩡하면 그대로', () => {
    const d = { ...ink(s, { ...s, id: 'b', b: 'pencil', v: 2, g: { k: 'line', p: [0, 0, 1, 1] }, n: [{ s: '1', x: 0, y: 0, h: 1, a: 0 }], d: { v: 900, k: 'tick', o: 3 } }), size: [794, 1123], bg: 'grid', n: 2, frame: [0, 0, 1, 1], scale: { 0: 2 }, mode: 'plan', per: 50 };
    expect(fixInk(d)).toBe(d);
    expect(parseInk(JSON.stringify(d))).toEqual(d);
  });
  it('그릴 수 없는 획만 뺀다', () => {
    const d = fixInk(ink(null, { ...s, p: 'x' }, { ...s, p: [1, null, 0] }, { ...s, p: [1, 2] }, { ...s, id: 5 }, { ...s, x: { s: 5 } }, s));
    expect(d.pages[0]).toEqual([s]);
    expect(fixInk(ink({ ...s, t: 'x', w: -1, c: 5, g: { k: 'line', p: [1] }, d: { v: 1, k: 'tick', o: 1 }, y: 5 })).pages[0]).toEqual([{ ...s, t: 'pen', w: 2, c: '#1d2321' }]);
    expect(fixInk({ ...ink(s), size: [0, 5], bg: 'x', n: 1e9, scale: { 0: 'x' }, under: 'x', per: 0 })).toEqual({ ...ink(s), n: 1, scale: {} });
  });
  it('쪽을 읽을 수 없으면 빈 필기로 열지 않는다', () => {
    for (const v of [null, 5, [], {}, { v: 1, pages: 'x' }]) expect(() => fixInk(v)).toThrow('필기 파일이 깨져 있어 열 수 없습니다');
    expect(() => parseInk('{"v":1,"pages":{"0":[')).toThrow(Broken);
  });
});

it('메모 5천 개를 살피는 데 1초를 넘지 않는다', () => {
  const big = { ...full(), content: doc(...Array.from({ length: 60 }, (_, i) => p(t(`줄 ${i}`), t('굵게', [{ type: 'bold' }])))) };
  const list = Array.from({ length: 5000 }, (_, i) => ({ ...big, id: `n${i}` }));
  fixNote(big);
  const best = Math.min(...[1, 2, 3].map(() => { const from = performance.now(); for (const n of list) fixNote(n); return performance.now() - from; }));
  expect(best).toBeLessThan(1000);
});

/* ---------- 실제로 받아 보기 ---------- */
describe('드롭박스에서', () => {
  const mocks: { close(): void }[] = [];
  afterEach(() => { mocks.splice(0).forEach((m) => m.close()); vi.unstubAllEnvs(); });
  async function device() {
    const mock = await startMock();
    mocks.push(mock);
    vi.stubEnv('VITE_DBX_API', mock.url);
    vi.stubEnv('VITE_DBX_CONTENT', mock.url);
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    const [db, sync, { Dropbox }] = [await import('../src/core/db'), await import('../src/core/sync'), await import('../src/core/dropbox')];
    return { mock, db, sync, dbx: new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: '' }) };
  }
  const bad: Record<string, object> = {
    '첨부에 빈 것': { attachments: [null] }, '태그에 빈 것': { tags: [null] }, '본문이 글자': { content: 'x' }, '본문 속이 글자': { content: { type: 'doc', content: 'x' } }, '글이 숫자': { text: 5 }, '리마인더가 글자': { reminder: 'x' }, '리마인더가 빔': { reminder: {} },
    '웹페이지가 글자': { web: 'x' }, '웹페이지가 빔': { web: { a: null } }, '일정이 글자': { events: 'x' }, '첨부 이름이 없음': { attachments: [{}] }, '만든 때가 없음': { createdAt: null }, '제목이 숫자': { title: 5 }
  };
  it.each(Object.entries(bad))('메모 하나가 깨져도 나머지는 오가고, 깨진 파일을 덮지 않는다: %s', async (_, wrong) => {
    const { mock, db, sync, dbx } = await device();
    const [a, b] = [newNote({ title: 'a', text: 'a' }), newNote({ title: '멀쩡한 메모' })];
    const raw = JSON.stringify({ ...a, ...wrong });
    mock.put(`/Journal/notes/${a.id}.json`, raw);
    mock.put(`/Journal/notes/${b.id}.json`, JSON.stringify(b));
    await sync.syncOnce(dbx);
    await db.updateRec(b.id, (r) => r && { ...r, note: { ...r.note, title: 'b', updatedAt: Date.now() }, dirty: true });
    await sync.syncOnce(dbx);
    expect(JSON.parse(mock.text(`/Journal/notes/${b.id}.json`)).title).toBe('b');
    expect(mock.text(`/Journal/notes/${a.id}.json`)).toBe(raw);
    expect((await db.getRec(b.id))?.dirty).toBe(false);
    const got = await db.getRec(a.id);
    if (got) expect(fixNote(got.note)).toBe(got.note);
    else expect(Object.values(await sync.loadBad())).toHaveLength(1);
  });
  it.each([{ folders: [null], tags: [] }, { folders: [{}], tags: [] }, { folders: [], tags: [null] }, { folders: [], tags: [], feeds: 'x' }, { folders: [], tags: [], sorts: {} }, 'x', { folders: 'x' }])('폴더 목록이 깨져도 이 기기의 폴더를 올리고 메모를 받는다: %j', async (meta) => {
    const { mock, db, sync, dbx } = await device();
    mock.put('/Journal/meta.json', JSON.stringify(meta));
    const n = newNote({ title: '멀쩡한 메모' });
    mock.put(`/Journal/notes/${n.id}.json`, JSON.stringify(n));
    await sync.editMeta((m) => ({ ...m, folders: [{ id: 'f', name: '새 폴더', parentId: null, updatedAt: 1 }] }));
    await sync.syncOnce(dbx);
    expect((await db.allRecs()).map((r) => r.id)).toEqual([n.id]);
    expect(JSON.parse(mock.text('/Journal/meta.json')).folders).toEqual([{ id: 'f', name: '새 폴더', parentId: null, updatedAt: 1 }]);
  });
});
