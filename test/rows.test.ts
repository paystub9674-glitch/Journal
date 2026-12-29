import { getSchema } from '@tiptap/core';
import { TableKit } from '@tiptap/extension-table';
import { StarterKit } from '@tiptap/starter-kit';
import { Node } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import { describe, expect, it } from 'vitest';
import { addLines, copyRows, dropLines, gaps, moveRows, stepRows, tableHere } from '../src/editor/rows';

const schema = getSchema([StarterKit, TableKit]);
type Cell = string | [string, { rowspan?: number; colspan?: number }];
/** '!'로 시작하면 제목 셀 */
const make = (rows: Cell[][], after = true) => {
  const cell = (c: Cell) => {
    const [t, attrs] = typeof c === 'string' ? [c, {}] : c;
    return { type: t.startsWith('!') ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, ...attrs }, content: [{ type: 'paragraph', content: [{ type: 'text', text: t.replace('!', '') }] }] };
  };
  const doc = Node.fromJSON(schema, { type: 'doc', content: [{ type: 'table', content: rows.map((r) => ({ type: 'tableRow', content: r.map(cell) })) }, ...(after ? [{ type: 'paragraph' }] : [])] });
  return EditorState.create({ doc });
};
const text = (doc: Node) => { const out: string[] = []; doc.firstChild!.forEach((r) => { const l: string[] = []; r.forEach((c) => l.push(c.textContent + (c.attrs.rowspan > 1 ? `/${c.attrs.rowspan}` : ''))); out.push(l.join(',')); }); return out.join(' '); };
const sound = (doc: Node) => { doc.check(); return TableMap.get(doc.firstChild!).problems; };
/** 그 글자가 있는 칸에 커서를 둔다 */
const put = (s: EditorState, t: string) => { let at = 0; s.doc.descendants((n, p) => { if (n.isText && n.text === t) at = p; }); return s.apply(s.tr.setSelection(TextSelection.create(s.doc, at + 1))); };
const plain: Cell[][] = [['!품명', '!수량'], ['가', '1'], ['나', '2'], ['다', '3']];
const merged: Cell[][] = [['!층', '!실'], [['1층', { rowspan: 2 }], '거실'], ['방'], ['2층', '서재'], [['3층', { rowspan: 3 }], '창고'], ['욕실'], ['옥상']];

describe('행 옮기기', () => {
  it('위아래로 옮기고 커서가 칸을 따라간다', () => {
    const s = put(make(plain), '나');
    const up = s.apply(stepRows(s)(-1)!);
    expect(text(up.doc)).toBe('품명,수량 나,2 가,1 다,3');
    expect(up.selection.$from.parent.textContent).toBe('나');
    const down = up.apply(stepRows(up)(1)!);
    expect(down.doc.eq(s.doc)).toBe(true);
    expect(down.selection.eq(s.selection)).toBe(true);
  });
  it('제목 행은 움직이지 않고, 그 위로도 가지 않는다', () => {
    const s = put(make(plain), '가');
    expect(stepRows(s)(-1)).toBeNull();
    expect(stepRows(put(s, '품명'))(1)).toBeNull();
    expect(stepRows(put(s, '다'))(1)).toBeNull();
    expect(moveRows(s.tr, 0, 2, 3, 0)).toBe(false);
    expect(gaps(s.doc.firstChild!)).toEqual([1, 2, 3, 4]);
    // 제목 행이 없으면 맨 위까지 간다
    expect(gaps(make(plain.slice(1)).doc.firstChild!)).toEqual([0, 1, 2, 3]);
  });
  it('합친 셀이 걸친 행은 한 덩어리로 옮긴다', () => {
    const s = make(merged);
    expect(gaps(s.doc.firstChild!)).toEqual([1, 3, 4, 7]);
    const { tr } = s;
    expect(moveRows(tr, 0, 2, 3, 7)).toBe(true);
    expect(text(tr.doc)).toBe('층,실 2층,서재 3층/3,창고 욕실 옥상 1층/2,거실 방');
    expect(sound(tr.doc)).toBeNull();
    // 다른 덩어리의 가운데에는 놓지 않는다
    expect(moveRows(s.tr, 0, 3, 4, 2)).toBe(false);
    const two = put(s, '서재');
    const up = two.apply(stepRows(two)(-1)!);
    expect(text(up.doc)).toBe('층,실 2층,서재 1층/2,거실 방 3층/3,창고 욕실 옥상');
    expect(sound(up.doc)).toBeNull();
  });
  it('커서가 다른 행에 있어도 그 칸에 남는다', () => {
    for (const [cur, top, to] of [['가', 3, 1], ['다', 1, 4], ['품명', 1, 4]] as const) {
      const s = put(make(plain), cur);
      const { tr } = s;
      expect(moveRows(tr, 0, top, top + 1, to)).toBe(true);
      expect(tr.selection.$from.parent.textContent).toBe(cur);
    }
  });
});

describe('여러 개 더하고 지우기', () => {
  it('맨 끝과 가운데에 더한다', () => {
    const s = make(plain);
    const { tr } = s;
    addLines(tr, 0, 'row', 4, 3);
    addLines(tr, 0, 'col', 2, 2);
    expect(text(tr.doc)).toBe('품명,수량,, 가,1,, 나,2,, 다,3,, ,,, ,,, ,,,');
    expect(sound(tr.doc)).toBeNull();
    const types: string[] = [];
    tr.doc.firstChild!.forEach((r) => types.push(r.lastChild!.type.name));
    expect(types).toEqual(['tableHeader', ...Array(6).fill('tableCell')]);
  });
  it('합친 셀이 있는 표도 깨지지 않는다', () => {
    const { tr } = make(merged);
    addLines(tr, 0, 'row', 2, 2);
    expect(text(tr.doc)).toBe('층,실 1층/4,거실   방 2층,서재 3층/3,창고 욕실 옥상');
    dropLines(tr, 0, 'row', 1, 3);
    expect(text(tr.doc)).toBe('층,실 1층,방 2층,서재 3층/3,창고 욕실 옥상');
    expect(sound(tr.doc)).toBeNull();
  });
  it('모두 지우면 표를 없앤다', () => {
    for (const after of [true, false]) {
      const { tr } = make(plain, after);
      dropLines(tr, 0, 'row', 0, 4);
      tr.doc.check();
      expect(tr.doc.childCount).toBe(1);
      expect(tr.doc.firstChild!.type.name).toBe('paragraph');
    }
  });
  it('행을 복제한다. 제목 행은 보통 행이 된다', () => {
    const { tr } = make(merged);
    copyRows(tr, 0, 2, 3);
    copyRows(tr, 0, 0, 1);
    expect(text(tr.doc)).toBe('층,실 층,실 1층/2,거실 방 1층/2,거실 방 2층,서재 3층/3,창고 욕실 옥상');
    expect(tr.doc.firstChild!.child(1).firstChild!.type.name).toBe('tableCell');
    expect(sound(tr.doc)).toBeNull();
  });
  it('표 밖이면 할 일이 없다', () => {
    const s = make(plain);
    const out = s.apply(s.tr.setSelection(TextSelection.atEnd(s.doc)));
    expect(tableHere(out)).toBeNull();
    expect(stepRows(out)(1)).toBeNull();
  });
});
