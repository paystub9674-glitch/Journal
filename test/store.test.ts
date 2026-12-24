import 'fake-indexeddb/auto';
import { afterAll, describe, expect, it } from 'vitest';
import * as store from '../src/core/store';

const doc = (i: number) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: String(i) }] }] });
const other = new BroadcastChannel('journal');
afterAll(() => other.close());

describe('화면 상태', () => {
  it('다시 읽기가 끼어들어도 방금 쓴 글이 옛 내용으로 돌아가지 않는다', async () => {
    const n = await store.addNote({ title: '시험' });
    const back: string[] = [];
    let high = 0;
    let stop = false;
    // 화면이 볼 수 있는 모든 순간을 살핀다
    const watch = (async () => {
      while (!stop) {
        const x = store.getState().notes.find((y) => y.id === n.id);
        const v = x ? Number(x.text || 0) : -1;
        if (v < high) back.push(`${high} -> ${v}`);
        high = Math.max(high, v);
        await new Promise((r) => setImmediate(r));
      }
    })();
    for (let i = 1; i <= 250; i++) {
      other.postMessage(1); // 다른 탭의 변경 알림은 다시 읽기를 일으킨다
      const w = store.setContent(n.id, doc(i));
      if (i % 3) await w;
      if (i % 7 === 0) await new Promise((r) => setTimeout(r, 2));
    }
    await new Promise((r) => setTimeout(r, 100));
    stop = true;
    await watch;
    expect(back).toEqual([]);
    expect(store.getState().notes.find((x) => x.id === n.id)!.text).toBe('250');
  }, 20_000);
});
