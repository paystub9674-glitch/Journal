import { describe, expect, it } from 'vitest';
import { readText, writeText } from '../src/core/charset';
import { cleanName, isFixed, isMarkdown, isOurs, sortDrive, wayOf, type DriveItem } from '../src/core/drive';
import { josa } from '../src/core/josa';

const bytes = (...x: number[]) => Uint8Array.from(x);
describe('글 파일의 글자 방식', () => {
  // 완성형 2350자 밖의 글자(똠)는 브라우저만 제대로 읽으므로 e2e-drive에서 본다
  it('읽은 방식 그대로 되돌려 쓴다', () => {
    const files = [
      new TextEncoder().encode('가나\n다'),
      new TextEncoder().encode('\ufeff항목,값\r\n가,1\r\n'),
      bytes(0xb0, 0xa1, 0xb3, 0xaa, 13, 10, 0xb4, 0xd9),
      bytes(0xff, 0xfe, 0x00, 0xac, 13, 0, 10, 0),
      bytes(0xfe, 0xff, 0xac, 0x00),
      bytes()
    ];
    for (const f of files) {
      const t = readText(f)!;
      expect([...writeText(t).bytes]).toEqual([...f]);
    }
    expect(files.map((f) => readText(f)!.charset)).toEqual(['utf-8', 'utf-8-bom', 'cp949', 'utf-16le', 'utf-16be', 'utf-8']);
  });
  it('CP949에 없는 글자를 넣으면 잃지 않게 UTF-8로 쓴다', () => {
    const r = writeText({ text: '가 😀', charset: 'cp949', crlf: false });
    expect(r.charset).toBe('utf-8-bom');
    expect(new TextDecoder().decode(r.bytes)).toBe('가 😀');
  });
  it('글이 아닌 파일은 열지 않는다', () => {
    expect(readText(bytes(0x50, 0x4b, 3, 4, 0, 0))).toBeNull();
    expect(readText(bytes(0x81, 0x20, 0xff))).toBeNull();
  });
});

describe('Drive', () => {
  it('파일마다 여는 방법을 고른다', () => {
    expect(['a.PDF', 'b.dwg', 'c.jpg', 'd.lsp', 'e.csv', 'f.docx', 'g.xlsx', 'h.mp4', 'i.hwp', 'README', '.gitignore'].map(wayOf)).toEqual(['sheet', 'sheet', 'sheet', 'text', 'text', 'pdf', 'page', 'media', 'other', 'other', 'text']);
    expect(isMarkdown('a.MD') && !isMarkdown('md')).toBe(true);
  });
  it('앱이 쓰는 폴더를 지킨다', () => {
    expect(['/Journal', '/journal/notes/a.json', '/업무위키'].every(isFixed)).toBe(true);
    expect(['/Journal 사본', '/업무위키/02_위키/a.md', '/업무'].some(isFixed)).toBe(false);
    expect(isOurs('/업무위키')).toBe(false);
  });
  it('이름을 다듬고 쓸 수 없는 이름은 막는다', () => {
    expect(cleanName('  보고서. ')).toBe('보고서');
    expect(cleanName('가')).toBe('가');
    for (const x of ['', ' . ', 'a/b', 'a:b', 'a\tb']) expect(() => cleanName(x)).toThrow();
  });
  it('폴더를 먼저 놓는다', () => {
    const f = (name: string, folder: boolean, at = 0, size = 0): DriveItem => ({ path: `/${name}`, name, folder, at, size, rev: '' });
    const l = [f('나 10', false, 3, 1), f('나 2', false, 1, 9), f('하', true), f('가', true)];
    expect(sortDrive(l, 'name').map((x) => x.name)).toEqual(['가', '하', '나 2', '나 10']);
    expect(sortDrive(l, 'new').map((x) => x.name)).toEqual(['가', '하', '나 10', '나 2']);
    expect(sortDrive(l, 'big').map((x) => x.name)).toEqual(['가', '하', '나 2', '나 10']);
  });
  it('조사를 맞춘다', () => {
    expect(['보관함', 'Drive', '서울', '평면도.pdf', '도면 (3)', '자료'].map((x) => josa(x, '로'))).toEqual(['으로', '로', '로', '로', '으로', '로']);
    expect(['도면', '자료', 'a.html'].map((x) => josa(x, '을'))).toEqual(['을', '를', '을']);
  });
});
