import { getSchema } from '@tiptap/core';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { StarterKit } from '@tiptap/starter-kit';
import { Node } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { hunks, patch } from '../src/editor/renew';

const schema = getSchema([StarterKit, TableKit, TaskList, TaskItem.configure({ nested: true })]);
const p = (t: string, bold = false) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t, ...(bold ? { marks: [{ type: 'bold' }] } : {}) }] } : {}) });
const doc = (...content: object[]) => Node.fromJSON(schema, { type: 'doc', content });
const lines = (...l: string[]) => doc(...l.map((t) => p(t)));
/** from부터 to까지의 글을 고른 채로 next를 받는다. @returns 받은 뒤에 고른 글 */
const pick = (d: Node, from: string, to: string, next: Node) => {
  const at = (t: string) => { let r = 0; d.descendants((n, q) => { if (n.isText && n.text!.includes(t)) r = q + n.text!.indexOf(t); }); return r; };
  const s = EditorState.create({ doc: d, selection: TextSelection.create(d, at(from), at(to) + to.length) });
  const tr = s.tr;
  expect(patch(tr, next)).toBe(true);
  const after = s.apply(tr);
  expect(after.doc.eq(next)).toBe(true);
  return after.doc.textBetween(after.selection.from, after.selection.to, '|');
};

describe('받은 글로 바꾸기', () => {
  it('앞과 뒤가 함께 달라져도 고른 글은 그대로다', () => {
    expect(pick(lines('가', '나', '다', '라', '마'), '나', '다', lines('새 줄', '가', '나', '다', '라', '고친 마'))).toBe('나|다');
    expect(pick(lines('가', '나', '다', '라', '마'), '다', '라', lines('다', '라'))).toBe('다|라');
  });
  it('고른 문단의 다른 곳이 달라지면 그 글자만 바뀐다', () => {
    expect(pick(lines('앞 고른 글 뒤'), '고른 글', '고른 글', lines('앞에 고른 글 뒤'))).toBe('고른 글');
    expect(pick(lines('가가가', '나'), '나', '나', lines('가가가가', '나'))).toBe('나');
  });
  it('같으면 아무것도 바꾸지 않는다', () => {
    const s = EditorState.create({ doc: lines('가', '나') });
    const tr = s.tr;
    expect([patch(tr, lines('가', '나')), tr.docChanged]).toEqual([true, false]);
  });
  it('묶음은 앞에서부터 차례로, 같은 것은 빼고', () => {
    expect(hunks([...'abcdef'], [...'axcdyzf'], (x, y) => x === y)).toEqual([[1, 2, 1, 2], [4, 5, 4, 6]]);
    expect(hunks([], [...'ab'], (x, y) => x === y)).toEqual([[0, 0, 0, 2]]);
  });
  it('무작위로 고친 글도 늘 똑같이 바뀐다', () => {
    let seed = 7;
    const r = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const word = () => ['가', '가가', '나', '가나', '', '다라'][r(6)];
    const block = (): object => {
      const k = r(9);
      if (k < 5) return p(word(), r(3) === 0);
      if (k === 5) return { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '제목' }] };
      if (k === 6) return { type: 'taskList', content: [1, 2].map(() => ({ type: 'taskItem', attrs: { checked: r(2) === 0 }, content: [p(word())] })) };
      if (k === 7) return { type: 'table', content: [1, 2].map(() => ({ type: 'tableRow', content: [1, 2].map(() => ({ type: 'tableCell', content: [p(word())] })) })) };
      return { type: 'horizontalRule' };
    };
    for (let i = 0; i < 1500; i++) {
      const a = Array.from({ length: 1 + r(8) }, block);
      const b = a.flatMap((x) => (r(4) ? [x] : r(2) ? [] : [block(), ...(r(2) ? [x] : [])]));
      const [from, to] = [doc(...a), doc(...(b.length ? b : [p('')]))];
      const s = EditorState.create({ doc: from });
      const tr = s.tr;
      expect(patch(tr, to), `${from} → ${to}`).toBe(true);
      s.apply(tr).doc.check();
    }
  });
});
