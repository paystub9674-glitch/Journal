import { unzipSync } from 'fflate';
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { docx, type Pic } from '../src/google/docx';

const t = (text: string, ...marks: (string | [string, object])[]): JSONContent => ({ type: 'text', text, marks: marks.map((m) => (typeof m === 'string' ? { type: m } : { type: m[0], attrs: m[1] })) });
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
const cell = (text: string, attrs = {}, type = 'tableCell'): JSONContent => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: null, ...attrs }, content: [p(t(text))] });
const row = (...content: JSONContent[]): JSONContent => ({ type: 'tableRow', content });
/** 1×1 PNG */
const dot = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const pic: Pic = { data: dot, type: 'png', w: 1600, h: 800 };

const open = (o: Partial<Parameters<typeof docx>[0]> & { body: JSONContent | null }) => {
  const file = docx({ title: '제목', facts: [], shown: () => null, created: 0, edited: 0, ...o });
  if (process.env.DOCX_OUT) writeFileSync(`${process.env.DOCX_OUT}/${o.title ?? 'x'}.docx`, file);
  const z = unzipSync(file);
  const read = (n: string) => new TextDecoder().decode(z[n]);
  return { names: Object.keys(z), doc: read('word/document.xml'), rels: read('word/_rels/document.xml.rels'), num: read('word/numbering.xml'), core: read('docProps/core.xml') };
};
const plain = (x: string) => x.replace(/<\/w:p>|<w:p\/>/g, '\n').replace(/<[^>]+>/g, '');

describe('메모를 Word 문서로', () => {
  it('글자 모양, 제목, 링크를 옮긴다', () => {
    const d = open({
      title: '글자', facts: ['Notes / 회의 · 2026-01-02 작성'], created: Date.UTC(2026, 0, 2, 3), edited: Date.UTC(2026, 1, 3, 4),
      body: { type: 'doc', content: [
        { type: 'heading', attrs: { level: 2 }, content: [t('둘째 제목')] },
        p(t('굵게', 'bold'), t(' 기울임', 'italic'), t(' 밑줄', 'underline'), t(' 취소', 'strike'), t(' 형광', 'highlight'), t(' code', 'code')),
        p(t('둘 다', 'bold', 'highlight'), { type: 'hardBreak' }, t('다음 줄\t탭')),
        p(t('누르기', ['link', { href: 'https://example.com/?a=1&b="2"' }]), t('나쁜 주소', ['link', { href: 'javascript:alert(1)' }])),
        p(),
        { type: 'blockquote', content: [p(t('인용'))] },
        { type: 'codeBlock', content: [t('a <b>\n  & c')] },
        { type: 'horizontalRule' }
      ] }
    });
    expect(plain(d.doc)).toContain('글자\nNotes / 회의 · 2026-01-02 작성\n\n둘째 제목\n굵게 기울임 밑줄 취소 형광 code\n둘 다다음 줄탭\n누르기나쁜 주소\n\n인용\na &lt;b&gt;  &amp; c\n');
    expect(d.doc).toContain('<w:pStyle w:val="Heading2"/>');
    expect(d.doc).toMatch(/<w:b\/><\/w:rPr><w:t xml:space="preserve">굵게/);
    expect(d.doc).toMatch(/<w:strike\/><\/w:rPr><w:t xml:space="preserve"> 취소/);
    expect(d.rels).toContain('Target="https://example.com/?a=1&amp;b=%222%22" TargetMode="External"');
    expect(d.rels).not.toContain('javascript');
    expect(d.core).toContain('2026-01-02T03:00:00Z');
    expect(d.core).toContain('2026-02-03T04:00:00Z');
  });

  it('목록은 겹친 채로, 번호는 목록마다 처음부터 센다', () => {
    const d = open({
      title: '목록', body: { type: 'doc', content: [
        { type: 'bulletList', content: [li(p(t('하나')), { type: 'bulletList', content: [li(p(t('하나의 아래')))] }), li(p(t('둘')), p(t('둘의 둘째 문단')))] },
        { type: 'orderedList', attrs: { start: 1 }, content: [li(p(t('첫째'))), li(p(t('둘째')), { type: 'orderedList', attrs: { start: 1 }, content: [li(p(t('안쪽')))] })] },
        { type: 'orderedList', attrs: { start: 5 }, content: [li(p(t('다섯째')))] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('한 일')), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p(t('안쪽 할 일'))] }] }] }, { type: 'taskItem', attrs: { checked: false }, content: [p(t('할 일'))] }] }
      ] }
    });
    const num = (text: string) => new RegExp(`<w:ilvl w:val="(\\d)"/><w:numId w:val="(\\d+)"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${text}<`).exec(d.doc)?.slice(1).join();
    expect([num('하나'), num('하나의 아래'), num('둘')]).toEqual(['0,1', '1,1', '0,1']);
    expect([num('첫째'), num('둘째'), num('안쪽'), num('다섯째')]).toEqual(['0,2', '0,2', '1,3', '0,4']);
    expect(d.num).toMatch(/w:numId="4">.*?startOverride w:val="5"/);
    expect(plain(d.doc)).toContain('☑ 한 일\n☐ 안쪽 할 일\n☐ 할 일\n');
  });

  it('표의 합친 칸과 너비를 옮긴다', () => {
    const d = open({
      title: '표', body: { type: 'doc', content: [{ type: 'table', content: [
        row(cell('가', { rowspan: 2 }, 'tableHeader'), cell('나', { colspan: 2, colwidth: [200, 100] }, 'tableHeader')),
        row(cell('다'), cell('라')),
        row(cell('마'), cell('바', { rowspan: 2, colspan: 2 })),
        row(cell('사'))
      ] }] }
    });
    expect(d.doc.match(/<w:tr>.*?<\/w:tr>/g)!.map((r) => (r.match(/<w:tc>/g) ?? []).length)).toEqual([2, 3, 2, 2]);
    expect(d.doc.match(/<w:vMerge w:val="restart"\/>/g)).toHaveLength(2);
    expect(d.doc.match(/<w:vMerge\/>/g)).toHaveLength(2);
    expect(d.doc.match(/<w:gridCol w:w="(\d+)"/g)!.map((x) => Number(/\d+/.exec(x)![0]))).toEqual([5138, 3000, 1500]);
  });

  it('사진과 첨부의 자리, 원본의 주소를 남긴다', () => {
    const d = open({
      title: '그림', shown: (id) => (id === 'a' ? { pics: [pic] } : id === 'b' ? { name: '도면.pdf', href: 'https://drive.google.com/file/d/x/view', pics: [pic, { ...pic, w: 10, h: 10 }] } : null),
      body: { type: 'doc', content: [{ type: 'photo', attrs: { attId: 'a' } }, { type: 'sheet', attrs: { attId: 'b', name: '도면.pdf' } }, { type: 'fileChip', attrs: { attId: 'c', name: '없는 파일.zip' } }] }
    });
    expect(plain(d.doc)).toContain('첨부: 도면.pdf\n');
    expect(plain(d.doc)).toContain('첨부: 없는 파일.zip');
    // 같은 그림은 한 번만 넣고, 종이보다 큰 것은 너비에 맞춘다
    expect(d.names.filter((n) => n.startsWith('word/media/'))).toEqual(['word/media/p1.png']);
    expect(d.doc.match(/<wp:extent cx="(\d+)" cy="(\d+)"/g)).toEqual(['<wp:extent cx="6120130" cy="3060065"', '<wp:extent cx="6120130" cy="3060065"', '<wp:extent cx="95250" cy="95250"']);
  });

  it('XML에 넣을 수 없는 글자를 빼고 이모지는 남긴다', () => {
    const d = open({ title: 'a\u0001<b>\ud800', body: { type: 'doc', content: [p(t('가\u0000나\ud83d\ude00다\udc00'))] } });
    expect(plain(d.doc)).toContain('a&lt;b&gt;\n');
    expect(plain(d.doc)).toContain('가나😀다\n');
  });

  it('빈 메모도 문서가 된다', () => expect(plain(open({ title: '', body: null }).doc)).toBe('\n\n'));
});
