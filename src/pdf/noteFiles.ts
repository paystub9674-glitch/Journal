import { generateHTML, type JSONContent } from '@tiptap/core';
import { nameOf } from '../core/calendar';
import { dayKey } from '../core/dates';
import { filler, LEDGER_KIND, money } from '../core/diary';
import { folderPath, type Note } from '../core/model';
import { complete, getState, readPage, readSecret } from '../core/store';
import { extensions } from '../editor/extensions';
import { editors } from '../editor/current';
import { filesFor, safeName } from '../ui/carry';

/** 메모를 파일로 바꿀 때의 모양 */
export type Form = 'pdf' | 'text';
export interface Made { /** 폴더나 파일의 이름이 될 제목 */ name: string; files: File[] }

const cell = (type: string, t: string): JSONContent => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [{ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) }] });
/** 가계부는 본문에 없는 값을 표로 적는다 */
function withLedger(n: Note): Note {
  if (!n.ledger) return n;
  const [l, f] = [n.ledger, filler(getState().notes)(n.ledger)];
  const rows = [['날짜', `${l.date} ${l.time ?? ''}`.trim()], ['종류', LEDGER_KIND[l.kind]], ['금액', money(l.amount, l.cur)], ['거래처', f.shop], ['물품', f.item ?? ''], ['분류', f.category], ['수단', l.method ?? '']].filter(([, v]) => v);
  const table: JSONContent = { type: 'table', content: rows.map(([k, v]) => ({ type: 'tableRow', content: [cell('tableHeader', k), cell('tableCell', v)] })) };
  return { ...n, content: { type: 'doc', content: [table, ...(n.content?.content ?? [])] } };
}

/** 본문과 저장한 웹페이지까지 다 갖춘 메모. 잠겨진 메모는 잠금을 푼 글을 준다. */
export async function fullNote(id: string): Promise<Note> {
  await editors.get(id)?.flush();
  await complete([id]);
  const n = getState().notes.find((x) => x.id === id);
  if (!n) throw new Error('메모를 찾지 못했습니다');
  if (!n.locked) return withLedger(n);
  const open = await readSecret(n);
  if (!open) throw new Error('잠겨진 메모입니다. 먼저 잠금을 풀어 주세요');
  return { ...n, content: open.content, web: open.web };
}

/** 쓴 곳과 때. 문서의 제목 아래에 적는다. */
export const whereWhen = (n: Note) =>
  [folderPath(getState().meta.folders, n.folderId).replaceAll('/', ' / '), `${dayKey(new Date(n.createdAt))} 작성`].filter(Boolean).join(' · ');

/** 메모에 딸린 파일의 원본. 필기는 PDF로 바꾸고, 저장해 둔 웹페이지도 넣는다. */
export async function extrasOf(n: Note): Promise<File[]> {
  const out: File[] = [];
  for (const a of n.attachments) out.push(...(await filesFor({ noteId: n.id, a })).files);
  for (const [url, w] of Object.entries(n.web ?? {})) if (w.file) out.push(new File([await readPage(w)], safeName(`${(w.title || new URL(url).hostname).slice(0, 80)}.mhtml`), { type: 'multipart/related' }));
  return out;
}

/** 서식 없는 글. 목록과 체크는 글자로 적고 표는 칸을 탭으로 나눈다. */
export function plainOf(doc: JSONContent | null): string {
  const inline = (n: JSONContent): string => (n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(inline).join(''));
  const lines = (n: JSONContent): string[] => {
    const kids = n.content ?? [];
    if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') return inline(n).split('\n');
    if (n.type === 'horizontalRule') return ['---'];
    if (n.type === 'photo') return ['[사진]'];
    if (n.type === 'fileChip' || n.type === 'sheet') return [`[${n.attrs?.name || '스케치'}]`];
    if (n.type === 'tableRow') return [kids.map((c) => lines(c).join(' ')).join('\t')];
    if (n.type === 'bulletList' || n.type === 'orderedList' || n.type === 'taskList')
      return kids.flatMap((li, i) => {
        const mark = n.type === 'bulletList' ? '• ' : n.type === 'orderedList' ? `${(Number(n.attrs?.start) || 1) + i}. ` : li.attrs?.checked ? '☑ ' : '☐ ';
        return lines(li).map((l, k) => (k ? '  ' : mark) + l);
      });
    return kids.flatMap(lines);
  };
  return doc ? lines(doc).join('\n').trimEnd() : '';
}

export async function noteToFiles(id: string, form: Form, extras: boolean): Promise<Made> {
  const n = await fullNote(id);
  const name = safeName(nameOf(n).slice(0, 80));
  let main: File;
  if (form === 'pdf') {
    const { notePdf } = await import('./notePdf');
    main = new File([await notePdf({ title: n.title.trim(), sub: whereWhen(n), html: n.content ? generateHTML(n.content, extensions()) : '', attachments: n.attachments })], `${name}.pdf`, { type: 'application/pdf' });
  } else {
    const text = [n.title.trim(), whereWhen(n), '', plainOf(n.content)].filter((x, i) => i > 1 || x).join('\n');
    // 메모장에서 줄이 붙어 보이거나 한글이 깨지지 않게 한다
    main = new File([`\ufeff${text.replace(/\r?\n/g, '\r\n')}\r\n`], `${name}.txt`, { type: 'text/plain' });
  }
  return { name, files: [main, ...(extras ? await extrasOf(n) : [])] };
}
