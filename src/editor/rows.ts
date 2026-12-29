import type { Node } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';
import { addColumn, addRow, CellSelection, isInTable, removeColumn, removeRow, selectedRect, TableMap, type TableRect } from '@tiptap/pm/tables';

/*
 * 표의 행과 열을 여러 개씩 더하고 지우고, 행의 순서를 바꾼다.
 * 합친 셀이 걸친 행은 한 덩어리로 옮긴다. 떼어 놓으면 표가 깨진다. 제목 행은 움직이지 않는다.
 */
export type Axis = 'row' | 'col';

/** 커서가 있는 표와 그 안의 자리 */
export const tableHere = (s: EditorState): TableRect | null => (isInTable(s) ? selectedRect(s) : null);
/** 그 자리(pos)에서 시작하는 표 전체 */
const whole = (doc: Node, pos: number): TableRect => {
  const table = doc.nodeAt(pos)!;
  const map = TableMap.get(table);
  return { table, map, tableStart: pos + 1, left: 0, top: 0, right: map.width, bottom: map.height };
};
/** 첫 행이 제목 행인지 */
const headed = (table: Node) => { let all = true; table.firstChild!.forEach((c) => { if (c.type.name !== 'tableHeader') all = false; }); return all; };
/** r행의 바로 위에서 나눌 수 있는지. 합친 셀이 걸쳐 있으면 나눌 수 없다. */
const cut = (map: TableMap, r: number) => {
  if (r > 0 && r < map.height) for (let c = 0; c < map.width; c++) if (map.map[r * map.width + c] === map.map[(r - 1) * map.width + c]) return false;
  return true;
};
/** top부터 bottom 앞까지의 행과, 합친 셀로 이어진 행 */
export function blockOf(map: TableMap, top: number, bottom: number): [number, number] {
  while (!cut(map, top)) top--;
  while (!cut(map, bottom)) bottom++;
  return [top, bottom];
}
/** 움직이지 않는 제목 행의 수 */
export const fixedRows = (table: Node) => (headed(table) ? blockOf(TableMap.get(table), 0, 1)[1] : 0);
/** 끌어다 놓을 수 있는 자리. 그 번호의 행 앞에 놓는다. */
export function gaps(table: Node): number[] {
  const map = TableMap.get(table);
  const first = fixedRows(table);
  return Array.from({ length: map.height + 1 - first }, (_, i) => i + first).filter((r) => cut(map, r));
}
const rowsOf = (table: Node) => Array.from({ length: table.childCount }, (_, i) => table.child(i));
const sum = (l: readonly Node[]) => l.reduce((n, x) => n + x.nodeSize, 0);

/** 행을 to번째 행의 앞으로 옮긴다. 커서는 있던 칸을 따라간다. @returns 옮겼는지 */
export function moveRows(tr: Transaction, pos: number, top: number, bottom: number, to: number): boolean {
  const { table, map } = whole(tr.doc, pos);
  const [a, b] = blockOf(map, top, bottom);
  if (a < fixedRows(table) || (to >= a && to <= b) || !gaps(table).includes(to)) return false;
  const rows = rowsOf(table);
  const moved = rows.slice(a, b);
  const rest = to < a ? rows.slice(to, a) : rows.slice(b, to);
  const start = pos + 1 + sum(rows.slice(0, Math.min(a, to)));
  const [m, r] = [sum(moved), sum(rest)];
  const from = to < a ? start + r : start;
  const { selection: sel } = tr;
  const inside = (x: number, l: number) => sel.from >= x && sel.to <= x + l;
  const by = inside(from, m) ? (to < a ? -r : r) : inside(to < a ? start : start + m, r) ? (to < a ? m : -m) : null;
  tr.replaceWith(start, start + m + r, to < a ? [...moved, ...rest] : [...rest, ...moved]);
  if (by !== null) tr.setSelection(sel instanceof CellSelection ? CellSelection.create(tr.doc, sel.$anchorCell.pos + by, sel.$headCell.pos + by) : TextSelection.create(tr.doc, sel.anchor + by, sel.head + by));
  else if (sel.from < start + m + r && sel.to > start) tr.setSelection(TextSelection.near(tr.doc.resolve(to < a ? start : start + r)));
  return true;
}
/** 커서가 있거나 고른 행을 한 칸 위(-1)나 아래(1)로 */
export function stepRows(s: EditorState): (way: 1 | -1) => Transaction | null {
  return (way) => {
    const at = tableHere(s);
    if (!at) return null;
    const [a, b] = blockOf(at.map, at.top, at.bottom);
    if (way < 0 ? !a : b >= at.map.height) return null;
    const { tr } = s;
    return moveRows(tr, at.tableStart - 1, a, b, way < 0 ? blockOf(at.map, a - 1, a)[0] : blockOf(at.map, b, b + 1)[1]) ? tr : null;
  };
}
/** 행을 그 아래에 하나 더 만든다. 제목 행은 보통 행으로 만든다. */
export function copyRows(tr: Transaction, pos: number, top: number, bottom: number) {
  const { table, map } = whole(tr.doc, pos);
  const [a, b] = blockOf(map, top, bottom);
  const rows = rowsOf(table);
  const plain = (row: Node) => {
    const cells: Node[] = [];
    row.forEach((c) => cells.push(row.type.schema.nodes.tableCell.create(c.attrs, c.content)));
    return row.type.create(row.attrs, cells);
  };
  tr.insert(pos + 1 + sum(rows.slice(0, b)), rows.slice(a, b).map((x) => (a < fixedRows(table) ? plain(x) : x)));
}
/** 표를 한 번 고친다. 앞서 고친 것이 있는 tr에 바로 하면 자리를 두 번 옮겨 셈하므로 따로 하고 옮겨 담는다. */
function once(tr: Transaction, pos: number, f: typeof addRow, at: number) {
  const t = new Transform(tr.doc);
  f(t as Transaction, whole(tr.doc, pos), at);
  t.steps.forEach((s) => tr.step(s));
}
/** at번째 행이나 열의 앞에 n개를 더한다 */
export function addLines(tr: Transaction, pos: number, axis: Axis, at: number, n: number) {
  for (let i = 0; i < n; i++) once(tr, pos, axis === 'row' ? addRow : addColumn, at);
}
/** from번째부터 n개의 행이나 열을 지운다. 모두 지우면 표도 없앤다. */
export function dropLines(tr: Transaction, pos: number, axis: Axis, from: number, n: number) {
  const { table, map } = whole(tr.doc, pos);
  if (n >= (axis === 'row' ? map.height : map.width)) {
    const alone = tr.doc.resolve(pos).parent.childCount === 1;
    if (alone) tr.replaceWith(pos, pos + table.nodeSize, tr.doc.type.schema.nodes.paragraph.create());
    else tr.delete(pos, pos + table.nodeSize);
    return;
  }
  for (let i = from + n - 1; i >= from; i--) once(tr, pos, (axis === 'row' ? removeRow : removeColumn) as typeof addRow, i);
}
