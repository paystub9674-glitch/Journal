import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { Schema } from '@tiptap/pm/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* 글자마다 적는 초안. 줄마다 기억해 둔 글자로 이어 붙여도 통째로 바꾼 것과 같아야 하고, 쉬었다 적어도 잃는 글이 없어야 한다. */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'text*', group: 'block' },
    heading: { content: 'text*', group: 'block', attrs: { level: { default: 1 } } },
    taskList: { content: 'taskItem+', group: 'block' },
    taskItem: { content: 'paragraph+', attrs: { checked: { default: false } } },
    text: {}
  },
  marks: { bold: {}, link: { attrs: { href: {} } } }
});
const p = (s: string) => schema.node('paragraph', null, s ? [schema.text(s)] : []);
const doc = schema.node('doc', null, [
  schema.node('heading', { level: 2 }, [schema.text('제목 "따옴표"\\')]),
  p(''),
  schema.node('paragraph', null, [schema.text('굵게', [schema.mark('bold')]), schema.text(' 링크', [schema.mark('link', { href: 'https://example.com/?a=1&b=2' })])]),
  schema.node('taskList', null, [schema.node('taskItem', { checked: true }, [p('한 일')])]),
  p('줄\u2028바꿈')
]);

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal('localStorage', new Proxy({ getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_t, k) => (store.has(k as string) ? { enumerable: true, configurable: true, value: store.get(k as string) } : undefined)
  }));
  return () => vi.unstubAllGlobals();
});
const load = async () => { vi.resetModules(); const d = await import('../src/core/draft'); await (await import('../src/core/db')).db(); return d; };

describe('초안', () => {
  it('줄마다 바꾼 것을 이어 붙여도 본문을 통째로 바꾼 것과 같다', async () => {
    const { jsonOf } = await load();
    expect(jsonOf(doc)).toBe(JSON.stringify(doc.toJSON()));
    // 한 줄만 고치면 그 줄만 다시 바꾼다
    const spy = vi.spyOn(JSON, 'stringify');
    const next = doc.copy(doc.content.replaceChild(1, p('새로 친 줄')));
    const said = jsonOf(next);
    expect(spy.mock.calls.length).toBe(2);
    spy.mockRestore();
    expect(said).toBe(JSON.stringify(next.toJSON()));
  });
  it('적은 초안을 본문 모양 그대로 되읽는다. 예전 판이 적은 것도 읽는다', async () => {
    const d = await load();
    d.keepDraft('a', () => ({ id: 'a', at: 5, title: '제목', json: d.jsonOf(doc) }));
    const { kvSet, kvGet } = await import('../src/core/db');
    await kvSet('typing:old', { id: 'old', at: 1, content: doc.toJSON() });
    await vi.waitFor(async () => expect(await kvGet('typing:a')).toBeTruthy());
    const want = { id: 'a', at: 5, title: '제목', content: doc.toJSON() };
    expect(JSON.parse(store.get('typing:a')!)).toEqual(want);
    store.clear();
    expect((await d.allDrafts()).sort((x, y) => x.at - y.at)).toEqual([{ id: 'old', at: 1, content: doc.toJSON() }, want]);
    await d.dropDraft('a');
    expect((await d.allDrafts()).map((x) => x.id)).toEqual(['old']);
  });
  it('적는 데 오래 걸리면 쉬었다 적되, 마지막 글자까지 적는다', async () => {
    const d = await load();
    let slow = 30;
    let wrote = 0;
    const type = (n: number) => d.keepDraft('b', () => { wrote++; const to = performance.now() + slow; while (performance.now() < to); return { id: 'b', at: n, title: `글 ${n}` }; });
    for (let i = 1; i <= 10; i++) type(i);
    // 첫 글자는 바로, 나머지는 한 번에
    expect([wrote, JSON.parse(store.get('typing:b')!).title]).toEqual([1, '글 1']);
    slow = 0;
    d.settleDraft();
    expect([wrote, JSON.parse(store.get('typing:b')!).title]).toEqual([2, '글 10']);
  });
  it('쉬는 사이 다른 메모를 치면 앞의 것을 먼저 적고, 지운 초안은 다시 적지 않는다', async () => {
    const d = await load();
    const heavy = (id: string, n: number) => () => { const to = performance.now() + 20; while (performance.now() < to); return { id, at: n, title: `${id}${n}` }; };
    d.keepDraft('a', heavy('a', 1));
    d.keepDraft('a', heavy('a', 2));
    d.keepDraft('b', heavy('b', 1));
    expect(JSON.parse(store.get('typing:a')!).title).toBe('a2');
    d.keepDraft('b', heavy('b', 2));
    await d.dropDraft('b');
    await new Promise((r) => setTimeout(r, 450));
    expect(store.has('typing:b')).toBe(false);
  });
});
