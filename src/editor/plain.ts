import type { Fragment as Frag, Node, ResolvedPos } from '@tiptap/pm/model';
import { Fragment, Slice } from '@tiptap/pm/model';

const inline = (f: Frag | Node) => {
  let s = '';
  f.descendants((n) => {
    if (n.isText) s += n.text;
    else if (n.type.name === 'hardBreak') s += '\n';
  });
  return s;
};

function linesOf(f: Frag): string[] {
  if (f.firstChild?.isInline) return [inline(f)];
  const out: string[] = [];
  const cells: string[] = [];
  f.forEach((n) => {
    const kind = n.type.name;
    if (kind === 'tableCell' || kind === 'tableHeader') cells.push(linesOf(n.content).join(' '));
    else if (n.isTextblock) out.push(inline(n));
    else if (kind === 'horizontalRule') out.push('---');
    else if (n.isLeaf) { if (n.attrs.name) out.push(n.attrs.name as string); }
    else out.push(...linesOf(n.content));
  });
  return cells.length ? [cells.join('\t'), ...out] : out;
}

/** 복사할 때 함께 싣는 서식 없는 글. 화면의 한 줄이 한 줄이고, 비워 둔 한 줄은 빈 줄 하나다. 표는 칸을 탭으로 나눈다. */
export const toPlain = (slice: Slice): string => linesOf(slice.content).join('\n');

/** 서식 없는 글을 붙여넣을 때도 한 줄을 한 줄로 받아 빈 줄을 잃지 않는다 */
export function fromPlain(text: string, at: ResolvedPos): Slice {
  const { paragraph } = at.doc.type.schema.nodes;
  const marks = at.marks();
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  return Slice.maxOpen(Fragment.from(lines.map((l) => paragraph.create(null, l ? at.doc.type.schema.text(l, marks) : null))));
}
