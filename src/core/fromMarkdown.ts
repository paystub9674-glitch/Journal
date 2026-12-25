import type { JSONContent } from '@tiptap/core';
import { marked, type Token, type Tokens } from 'marked';
import { docMarkdown } from './markdown';

/* Claude가 마크다운으로 적은 글을 메모 본문으로 바꾼다. 편집기가 아는 모양만 만든다. */

type Marks = NonNullable<JSONContent['marks']>;
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, k: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[k]!);
/** 메모에서 바로 열 수 있게 두어도 되는 주소 */
const LINK = /^(https?:|mailto:|tel:)/i;

function inline(tokens: Token[] | undefined, marks: Marks = []): JSONContent[] {
  const out: JSONContent[] = [];
  const text = (s: string) => {
    s.split('\n').forEach((line, i) => {
      if (i) out.push({ type: 'hardBreak' });
      if (line) out.push({ type: 'text', text: line, ...(marks.length ? { marks } : {}) });
    });
  };
  for (const t of tokens ?? []) {
    const more = (type: string, attrs?: Record<string, unknown>) => out.push(...inline((t as Tokens.Strong).tokens, [...marks, { type, ...(attrs ? { attrs } : {}) }]));
    switch (t.type) {
      case 'strong': more('bold'); break;
      case 'em': more('italic'); break;
      case 'del': more('strike'); break;
      case 'link': {
        const { href } = t as Tokens.Link;
        if (LINK.test(href)) more('link', { href });
        else out.push(...inline((t as Tokens.Link).tokens, marks));
        break;
      }
      case 'codespan': out.push({ type: 'text', text: unescape((t as Tokens.Codespan).text), marks: [{ type: 'code' }] }); break;
      case 'br': out.push({ type: 'hardBreak' }); break;
      case 'escape': text((t as Tokens.Escape).text); break;
      case 'image': text(`[그림: ${(t as Tokens.Image).text}]`); break;
      default:
        if ((t as Tokens.Text).tokens) out.push(...inline((t as Tokens.Text).tokens, marks));
        else text(unescape(t.raw));
    }
  }
  return out;
}

const para = (content: JSONContent[]): JSONContent => ({ type: 'paragraph', ...(content.length ? { content } : {}) });

function blocks(tokens: Token[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (const t of tokens) {
    switch (t.type) {
      case 'space': case 'def': case 'checkbox': break;
      case 'heading': out.push({ type: 'heading', attrs: { level: Math.min((t as Tokens.Heading).depth, 3) }, content: inline((t as Tokens.Heading).tokens) }); break;
      case 'paragraph': case 'text': out.push(para(inline((t as Tokens.Paragraph).tokens ?? [t]))); break;
      case 'code': {
        const { text } = t as Tokens.Code;
        out.push({ type: 'codeBlock', attrs: { language: null }, ...(text ? { content: [{ type: 'text', text }] } : {}) });
        break;
      }
      case 'hr': out.push({ type: 'horizontalRule' }); break;
      case 'blockquote': out.push({ type: 'blockquote', content: filled(blocks((t as Tokens.Blockquote).tokens)) }); break;
      case 'list': out.push(...list(t as Tokens.List)); break;
      case 'table': {
        const { header, rows } = t as Tokens.Table;
        const row = (cells: Tokens.TableCell[], type: string): JSONContent => ({ type: 'tableRow', content: cells.map((c) => ({ type, content: [para(inline(c.tokens))] })) });
        out.push({ type: 'table', content: [row(header, 'tableHeader'), ...rows.map((r) => row(r, 'tableCell'))] });
        break;
      }
      default: out.push(para([{ type: 'text', text: t.raw.trim() }].filter((x) => x.text)));
    }
  }
  return out;
}
const filled = (b: JSONContent[]) => (b.length ? b : [para([])]);

/** 체크가 있는 항목과 없는 항목이 섞여 있으면 나누어 담는다 */
function list(l: Tokens.List): JSONContent[] {
  const out: JSONContent[] = [];
  l.items.forEach((it, i) => {
    const type = it.task ? 'taskList' : l.ordered ? 'orderedList' : 'bulletList';
    let box = out.at(-1);
    if (box?.type !== type) out.push((box = { type, ...(type === 'orderedList' ? { attrs: { start: (Number(l.start) || 1) + i, type: null } } : {}), content: [] }));
    const body = filled(blocks(it.tokens));
    // 목록의 항목은 글로 시작해야 한다
    if (body[0].type !== 'paragraph') body.unshift(para([]));
    box.content!.push(it.task ? { type: 'taskItem', attrs: { checked: !!it.checked }, content: body } : { type: 'listItem', content: body });
  });
  return out;
}

export const markdownDoc = (text: string): JSONContent => ({ type: 'doc', content: filled(blocks(marked.lexer(text.replace(/\r\n?/g, '\n'), { breaks: true, gfm: true }))) });

const MEDIA = new Set(['photo', 'fileChip', 'sheet']);
const media = (n: JSONContent): JSONContent[] => (MEDIA.has(n.type!) ? [n] : (n.content ?? []).flatMap(media));

/**
 * 고친 글로 본문을 바꾼다. 그대로인 문단은 원래 것을 써서 서식을 지키고,
 * 사진과 필기, 첨부는 고친 글에 빠져 있어도 잃지 않게 맨 뒤에 붙인다.
 */
export function rewrite(old: JSONContent | null, text: string): JSONContent {
  const had = new Map<string, JSONContent[]>();
  const key = (b: JSONContent) => docMarkdown({ type: 'doc', content: [b] }).trim();
  for (const b of old?.content ?? []) had.set(key(b), [...(had.get(key(b)) ?? []), b]);
  const content = markdownDoc(text).content!.map((b) => {
    const k = key(b);
    return (k && had.get(k)?.shift()) || b;
  });
  const lost = [...had.values()].flat().flatMap(media);
  return { type: 'doc', content: [...content, ...lost] };
}

/** 지금 본문 뒤에 붙인다 */
export function extend(old: JSONContent | null, text: string): JSONContent {
  const was = [...(old?.content ?? [])];
  while (was.length && was.at(-1)!.type === 'paragraph' && !was.at(-1)!.content?.length) was.pop();
  return { type: 'doc', content: [...was, ...markdownDoc(text).content!] };
}
