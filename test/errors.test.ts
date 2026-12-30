import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '../src/core/alerts';

type Errors = typeof import('../src/core/errors');
let E: Errors;
let store: Map<string, string>;
const load = async () => {
  vi.resetModules();
  E = await import('../src/core/errors');
};
beforeEach(async () => {
  vi.useRealTimers();
  globalThis.indexedDB = new IDBFactory();
  store = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('location', { origin: 'https://me.example' });
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (process.env.LOUD) console.log(...a); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await load();
});
const bug = (message = "Cannot read properties of null (reading 'x')") => {
  const e = new TypeError(message);
  e.stack = `TypeError: ${message}\n    at draw (https://me.example/Journal/assets/index-abc.js:1:200)\n    at run (https://me.example/Journal/assets/index-abc.js:1:900)`;
  return e;
};
const collect = () => {
  const got: { a: Alert; first: boolean }[] = [];
  E.startFiling({ file: async (a, first) => void got.push({ a, first }), full: () => {} });
  return got;
};

describe('얼었다가 녹은 화면', () => {
  it('이미 읽은 트랜잭션을 되돌렸다는 뒷소식만 거른다', () => {
    expect(E.echo(new DOMException('Transaction timed out due to inactivity.', 'TimeoutError'))).toBe(true);
    for (const e of [new DOMException('signal timed out', 'TimeoutError'), new DOMException('x', 'QuotaExceededError'), new Error('Transaction timed out due to inactivity.'), bug(), null, 'TimeoutError'])
      expect(E.echo(e)).toBe(false);
  });
});

describe('가리기', () => {
  it('메모의 글과 비밀이 될 수 있는 것을 남기지 않는다', () => {
    for (const [raw, gone] of [
      [`Unexpected token '메', ..."content":"메모의 비밀 글","ti"... is not valid JSON`, '비밀'],
      [`Unexpected token 'h', ..."title":hello secret"... is not valid JSON`, 'secret'],
      ['Invalid content for node doc: <paragraph("집 비밀번호 \\"1234\\" 끝")>', '1234'],
      ['‘우리집 계약서.pdf’은 150MB보다 커서 올릴 수 없습니다', '계약서'],
      ['보낸 사람 someone.name@mail.example.com 의 것', 'someone'],
      ['GET https://calendar.example.com/ical/abc%40x/private-0123456789abcdef/basic.ics?token=zz failed', 'private'],
      ['token sl.u.AFabcdefghijklmnopqrstuvwxyz0123456789ABCDEFG is bad', 'abcdefghijklmnop'],
      ['id 1f0c9a52-7b1e-4b0e-9d0c-3f3f3f3f3f3f', '1f0c9a52'],
      ["ENOENT: no such file '/업무위키/거래처 명단.md'", '거래처'],
      ['경로 /업무위키/거래처.md 를 찾지 못함', '거래처'],
      ['file:///C:/Users/hong/Desktop/Journal.html:3:44', 'hong']
    ]) expect(E.mask(raw), raw).not.toContain(gone);
  });
  it('원인을 찾는 데 필요한 것은 남긴다', () => {
    expect(E.mask("Cannot read properties of undefined (reading 'content')")).toBe("Cannot read properties of undefined (reading 'content')");
    expect(E.mask('at f (https://me.example/Journal/assets/index-abc.js:1:200)')).toBe('at f (/assets/index-abc.js:1:200)');
    expect(E.mask("Failed to execute 'put' on 'IDBObjectStore'")).toBe("Failed to execute 'put' on 'IDBObjectStore'");
    expect(E.mask('')).toBe('');
  });
});

describe('사용자에게 보일 말', () => {
  it('예상한 오류는 그 말을, 인터넷이 없으면 할 일을, 프로그램의 잘못이면 안내를 보이고 적는다', async () => {
    const { NetError } = await import('../src/core/net');
    expect(E.tell(new NetError('cut'), '저장', '연결되면 저장합니다')).toBe('연결되면 저장합니다');
    expect(E.tell(new TypeError('Failed to fetch'), '저장', '연결되면 저장합니다')).toBe('연결되면 저장합니다');
    expect(E.tell(new Error('암호가 다릅니다'), '저장')).toBe('암호가 다릅니다');
    expect(E.tell(new DOMException('x', 'QuotaExceededError'), '저장')).toMatch(/저장 공간이 가득/);
    expect(E.tell(new DOMException('x', 'AbortError'), '저장')).toBe('그만두었습니다');
    await E.flush();
    expect(Object.keys(await E.faults())).toEqual([]);
    expect(E.tell(bug(), '저장')).toMatch(/예상하지 못한 오류/);
    await E.flush();
    expect(Object.values(await E.faults()).map((f) => [f.where, f.count])).toEqual([['저장', 1]]);
  });
  it('던진 것이 오류가 아니어도 죽지 않는다', async () => {
    for (const x of [undefined, null, 0, '글', { a: 1 }, Object.create(null), Symbol('s')]) expect(typeof E.tell(x, '무엇')).toBe('string');
    await E.flush();
    expect(Object.keys(await E.faults()).length).toBeGreaterThan(0);
  });
});

describe('가려 받기', () => {
  it('프로그램의 잘못이 아닌 것은 적지 않는다', async () => {
    for (const e of [new Error('ResizeObserver loop completed with undelivered notifications.'), new Error('Script error.'), new DOMException('Transition was skipped', 'AbortError'), new TypeError('Failed to fetch dynamically imported module: x'), Object.assign(new Error('boom'), { stack: 'at x (chrome-extension://abc/content.js:1:1)' })]) E.report(e, '무엇');
    await E.flush();
    expect(await E.faults()).toEqual({});
  });
  it('같은 오류를 여러 곳에서 넘겨도 한 번만 센다', async () => {
    const e = bug();
    E.report(e, '화면 그리기');
    E.report(e, '놓친 오류');
    await E.flush();
    expect(Object.values(await E.faults()).map((f) => f.count)).toEqual([1]);
  });
});

describe('메모로 옮기기', () => {
  it('처음 난 것은 바로, 되풀이되면 모았다가 적는다', async () => {
    const got = collect();
    E.report(bug(), '메모 열기');
    await E.flush();
    expect(got.map((x) => [x.first, x.a.times, x.a.source, x.a.fold])).toEqual([[true, 1, E.SOURCE, true]]);
    for (let i = 0; i < 5; i++) E.report(bug(), '메모 열기');
    await E.flush();
    await E.flush();
    expect(got).toHaveLength(1);
    // 10분이 지났다
    const all = await E.faults();
    const f = Object.values(all)[0];
    expect([f.count, f.fresh, f.wrote]).toEqual([6, 5, 1]);
    await E.setFaults({ [f.key]: { ...f, told: f.told - 11 * 60_000 } });
    await E.flush();
    expect(got.map((x) => [x.first, x.a.times])).toEqual([[true, 1], [false, 5]]);
    expect(got[1].a.title).toBe(got[0].a.title);
    expect(got[1].a.body).toMatch(/^6번 · /);
  });
  it('메모를 열기 전에 난 것과 지난번에 적지 못한 것도 다음에 적는다', async () => {
    E.report(bug(), '메모 열기');
    await E.flush();
    await load();
    const got = collect();
    await E.flush();
    expect(got).toHaveLength(1);
    await E.flush();
    expect(got).toHaveLength(1);
  });
  it('저장소를 쓰지 못하면 다른 자리에 두었다가 옮긴다', async () => {
    const idb = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => { throw new DOMException('막힘', 'InvalidStateError'); } } as unknown as IDBFactory;
    E.report(bug(), '메모 열기');
    await E.flush();
    expect(store.get('journal-faults')).toContain('메모 열기');
    globalThis.indexedDB = idb;
    await load();
    const got = collect();
    await E.flush();
    expect(got).toHaveLength(1);
    expect(store.has('journal-faults')).toBe(false);
  });
  it('메모를 적다가 실패해도 잃지 않고, 끝없이 되풀이하지 않는다', async () => {
    const file = vi.fn(async () => { throw new Error('적지 못함'); });
    E.startFiling({ file, full: () => {} });
    E.report(bug(), '메모 열기');
    await E.flush();
    expect(file).toHaveBeenCalledTimes(1);
    expect(Object.values(await E.faults())[0].fresh).toBe(1);
  });
  it('서로 다른 오류가 쏟아져도 한 시간에 새 메모는 다섯 개까지만 만든다', async () => {
    const got = collect();
    for (let i = 0; i < 40; i++) E.report(bug(`다른 ${String.fromCharCode(97 + (i % 26))}${i > 25 ? 'x' : ''} fail`), '메모 열기');
    await E.flush();
    expect(got).toHaveLength(5);
    expect(Object.keys(await E.faults()).length).toBeLessThanOrEqual(30);
  });
  it('깨진 기록이 남아 있어도 넘어간다', () => {
    store.set('journal-faults', '{깨짐');
    expect(E.sweep({ a: null, b: { key: 'b' }, c: 5 } as never)).toEqual({});
  });
});

describe('메모에 적는 글', () => {
  it('고치는 데 필요한 것이 모두 들어 있다', async () => {
    const { step } = await import('../src/core/trail');
    step('누름 button.icon');
    E.about.scene = () => 'inbox, cards';
    E.about.state = () => ['메모: 3개'];
    const cause = new Error('속 원인');
    const f = E.make(Object.assign(bug(), { cause }), '메모 열기', '\n    at NoteCard (https://me.example/Journal/assets/index-abc.js:1:300)\n    at div');
    const text = E.textOf(f);
    for (const x of ['TypeError: Cannot read properties of null', '메모 열기', 'inbox, cards', '메모: 3개', '누름 button.icon', '/assets/index-abc.js:1:200', 'NoteCard', '속 원인', 'Claude에게 전달']) expect(text).toContain(x);
    expect(text.split('\n')[0]).toMatch(/^1번 · Journal .* · 메모 열기 · 화면: inbox, cards$/);
  });
  it('안드로이드 앱이 화면 뒤에서 적어 둔 것을 받는다', async () => {
    const got = collect();
    const one = { id: 'a', where: '화면 뒤의 동기화', at: Date.now() - 3_600_000, app: '8.5.9', facts: ['안드로이드: 14 (API 34), 가짜'], name: 'IllegalStateException', message: '', stack: 'at app.journal.personal.SyncWorker.pull(SyncWorker.java:100)\nat java.lang.Thread.run(Thread.java:1)', cause: { name: 'NullPointerException', message: '', stack: 'at app.journal.personal.Safe.open(Safe.java:7)' } };
    E.receive([one, { ...one, id: 'b', at: one.at + 5000 }, null as never, { id: 'c' } as never]);
    await E.flush();
    const { a } = got.find((x) => x.a.title.includes('IllegalStateException'))!;
    expect(a).toMatchObject({ at: one.at + 5000, times: 2 });
    expect(a.title).toBe('IllegalStateException — SyncWorker.java');
    for (const x of ['Journal 8.5.9', '안드로이드 앱: 화면 뒤의 동기화', 'SyncWorker.java:100', 'NullPointerException', 'Safe.java:7', '안드로이드: 14']) expect(a.body).toContain(x);
    expect(a.body).not.toContain('브라우저');
  });
  it('원본의 파일과 줄을 찾는다', async () => {
    const t = { files: ['src/ui/App.tsx', 'react-dom'], lines: [[0, 1, 0, 100, 0, 12, 250, 0, 13]] };
    expect(E.placeAt(t, 1, 201)).toBe('src/ui/App.tsx:12');
    expect(E.placeAt(t, 1, 251)).toBe('src/ui/App.tsx:13');
    expect(E.placeAt(t, 1, 5)).toBe('react-dom');
    expect(E.placeAt(t, 1, 0)).toBe('');
    expect(E.placeAt(t, 9, 5)).toBe('');
    const at = await E.locate('at draw (/assets/index-abc.js:1:201)\nat x (다른 곳)', async (c) => (c === 'index-abc.js' ? t : null));
    expect(at).toBe('src/ui/App.tsx:12  ← draw (/assets/index-abc.js:1:201)\nat x (다른 곳)');
    expect(E.titleOf({ ...E.make(bug(), '무엇'), stack: at })).toBe("TypeError: Cannot read properties of null (reading 'x') — App.tsx");
  });
});

describe('같은 오류를 한 메모에', () => {
  it('새것을 위에 자세히 두고 먼저 것은 한 줄로 접으며, 사용자가 적은 글은 두고 횟수를 더한다', async () => {
    const { writeAlert } = await import('../src/core/alerts');
    const { newNote } = await import('../src/core/model');
    const a = (id: string, at: number, times: number): Alert => ({ id, source: E.SOURCE, title: '오류', body: `${id} 요약\n자세한 것\n더`, at, times, fold: true });
    let n = writeAlert(newNote({ title: '오류' }), a('하나', 1_700_000_000_000, 1));
    n = { ...n, content: { type: 'doc', content: [...n.content!.content!, { type: 'codeBlock', content: [{ type: 'text', text: '내가 적은\n글' }] }] } };
    n = writeAlert(n, a('둘', 1_700_000_100_000, 4));
    expect(n.alert!.count).toBe(5);
    expect(n.content!.content!.map((b) => b.type)).toEqual(['heading', 'codeBlock', 'heading', 'paragraph', 'codeBlock']);
    expect(n.text).toContain('하나 요약');
    expect(n.text).toContain('내가 적은');
    expect(n.text.match(/자세한 것/g)).toHaveLength(1);
    expect(n.pinned).toBe(true);
  });
});

describe('직전에 한 일', () => {
  it('자리만 적고 메모의 제목은 적지 않는다', async () => {
    const { clearTrail, step, trail } = await import('../src/core/trail');
    clearTrail();
    for (let i = 0; i < 30; i++) step(`일 ${i}`, 1000 + i);
    expect(trail(2000)).toHaveLength(14);
    step('일 29', 1500);
    expect(trail(2000).at(-1)).toBe('0.5초 전 일 29 (2번)');
    clearTrail();
    expect(trail()).toEqual([]);
  });
});
