import type { JSONContent } from '@tiptap/core';

const inline = (n: JSONContent): string => {
  if (n.type === 'hardBreak') return '\n';
  if (n.type !== 'text') return (n.content ?? []).map(inline).join('');
  const t = n.text ?? '';
  const has = (m: string) => n.marks?.some((x) => x.type === m);
  const href = n.marks?.find((x) => x.type === 'link')?.attrs?.href as string | undefined;
  const s = has('bold') && t.trim() ? `**${t}**` : has('strike') && t.trim() ? `~~${t}~~` : t;
  return href && href !== t ? `${s} (${href})` : s;
};

/** 메모 본문을 업무 기록에 넣을 글로 바꾼다. 쓴 글자는 그대로 두고 목록, 체크, 표의 모양만 살린다. */
export function docMarkdown(doc: JSONContent | null): string {
  const block = (n: JSONContent, pad: string): string[] => {
    const kids = n.content ?? [];
    switch (n.type) {
      case 'paragraph':
        return inline(n).split('\n').map((l) => pad + l);
      case 'heading':
        // 기록 파일의 제목과 섞이지 않도록 단계를 낮춘다
        return [`${pad}### ${inline(n)}`];
      case 'codeBlock':
        return ['```', ...inline(n).split('\n'), '```'];
      case 'horizontalRule':
        return ['* * *'];
      case 'blockquote':
        return kids.flatMap((c) => block(c, '')).map((l) => `${pad}> ${l}`);
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return kids.flatMap((it, i) => {
          const mark =
            n.type === 'bulletList' ? '- '
            : n.type === 'orderedList' ? `${(n.attrs?.start ?? 1) + i}. `
            : `- [${it.attrs?.checked ? 'x' : ' '}] `;
          const [first = '', ...rest] = (it.content ?? []).flatMap((c) => block(c, ''));
          return [`${pad}${mark}${first}`, ...rest.map((l) => `${pad}  ${l}`)];
        });
      case 'table': {
        const rows = kids.map((r) => (r.content ?? []).map((c) => (c.content ?? []).flatMap((x) => block(x, '')).join(' ').replace(/\|/g, '/').trim()));
        const w = Math.max(0, ...rows.map((r) => r.length));
        const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ')} |`;
        return rows.length ? [line(rows[0]), `|${'---|'.repeat(w)}`, ...rows.slice(1).map(line)] : [];
      }
      case 'fileChip':
      case 'sheet':
        return [n.attrs?.name ? `[첨부: ${n.attrs.name}]` : '[필기]'];
      case 'photo':
        return ['[사진]'];
      default:
        return kids.flatMap((c) => block(c, pad));
    }
  };
  if (!doc) return '';
  const out: string[] = [];
  let prev = '';
  for (const n of doc.content ?? []) {
    // 표와 목록은 앞뒤에 빈 줄이 있어야 제 모양으로 보인다
    if (out.length && n.type !== prev && (n.type !== 'paragraph' || prev !== '')) out.push('');
    out.push(...block(n, ''));
    prev = n.type ?? '';
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
