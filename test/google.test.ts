import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Folder, Note } from '../src/core/model';
import type { GFile } from '../src/google/drive';

let B: typeof import('../src/google/backup');
beforeAll(async () => {
  vi.stubGlobal('location', { protocol: 'file:', href: 'file:///x', search: '', hash: '', pathname: '/x' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} addEventListener() {} });
  // 화면이 있어야 하는 것은 e2e-google에서 본다
  vi.doMock('../src/ui/carry', () => ({ filesFor: async () => new Map(), safeName: (s: string) => s }));
  vi.doMock('../src/pdf/noteFiles', () => ({ fullNote: async (n: Note) => n }));
  vi.doMock('../src/sheet/derive', () => ({ bigPages: async () => [] }));
  vi.stubGlobal('window', { addEventListener: () => {} });
  B = await import('../src/google/backup');
});
const note = (o: Partial<Note>): Note => ({ id: 'n', title: '제목', content: null, text: '글', color: 'default', pinned: false, archived: false, archivedAt: null, trashed: false, trashedAt: null, folderId: null, tags: [], reminder: null, snoozeAt: null, firedAt: null, locked: false, enc: null, attachments: [], createdAt: 1, editedAt: 2, updatedAt: 2, ...o });
const tree: Folder[] = [{ id: 'notes', name: 'Notes', parentId: null, updatedAt: 0 }, { id: 'a', name: '현장', parentId: 'notes', updatedAt: 1 }, { id: 'b', name: '3층/평면', parentId: 'a', updatedAt: 1 }];
const file = (id: string, appProperties: Record<string, string>, o: Partial<GFile> = {}): GFile => ({ id, name: id, mimeType: 'x', appProperties: { journal: '1', ...appProperties }, ...o });

describe('구글 드라이브로 옮길 때', () => {
  it('Journal의 자리를 그대로 폴더로 만든다', () => {
    expect(B.pathOf(note({ folderId: 'b', archived: true }), tree)).toEqual(['Notes', '현장', '3층/평면']);
    expect(B.pathOf(note({}), tree)).toEqual(['Inbox']);
    expect(B.pathOf(note({ archived: true, folderId: '없는 폴더' }), tree)).toEqual(['Archive']);
    expect(B.pathOf(note({ folderId: 'b', trashed: true }), tree)).toEqual(['Deleted']);
    expect(B.pathOf(note({ diary: '2026-01-01' }), tree)).toEqual(['Diary', '일기']);
  });

  it('잠겨진 메모부터, 그다음은 쓴 차례대로 고른다. 빈 메모는 빼고 지운 메모는 고를 때만 넣는다', () => {
    const list = [note({ id: '새것', createdAt: 9 }), note({ id: '헌것', createdAt: 1 }), note({ id: '잠김', createdAt: 5, locked: true, enc: { iv: '', ct: '' } }), note({ id: '지움', trashed: true }), note({ id: '빈것', title: '', text: '' })];
    const ids = (o: { trash: boolean; locked: boolean }) => B.chosen(list, o).map((n) => n.id);
    expect(ids({ trash: false, locked: true })).toEqual(['잠김', '헌것', '새것']);
    expect(ids({ trash: true, locked: false })).toEqual(['헌것', '지움', '새것']);
  });

  it('본문에 없는 첨부와 저장한 웹페이지를 끝에 적는다', () => {
    const att = (id: string) => ({ id, name: id, mime: 'image/png', size: 1 });
    const n = note({ content: { type: 'doc', content: [{ type: 'photo', attrs: { attId: 'x' } }] }, attachments: [att('x'), att('y')], web: { 'https://a.test/': { at: 1, file: { id: 'w', size: 1, at: 1 } }, 'https://b.test/': { at: 1 } } });
    expect(B.withRest(n).content!.map((c) => c.attrs!.attId)).toEqual(['x', 'y', 'web:https://a.test/']);
  });

  it('지난 백업마다 옮겨 둔 메모를 안다. 가장 최근 것이 앞에 온다', () => {
    const all = [file('r1', { kind: 'run', run: 'A' }, { createdTime: '2026-01-01T00:00:00Z' }), file('r2', { kind: 'run', run: 'B' }, { createdTime: '2026-02-01T00:00:00Z' }), file('d', { kind: 'note', run: 'A', of: 'n1' }), file('e', { kind: 'file', run: 'A', of: 'n2' })];
    expect(B.runsOf(all).map((r) => [r.key, [...r.have]])).toEqual([['B', []], ['A', ['n1']]]);
  });

  it('겹친 것은 이번에 만든 것 가운데 이름까지 같은 것만 고른다', () => {
    const doc = (id: string, o: Partial<GFile> = {}, run = 'A') => file(id, { kind: 'note', run, of: 'n1' }, { name: '메모', parents: ['dir'], ...o });
    const dir = (id: string) => file(id, { kind: 'dir', run: 'A', dir: 'k' }, { name: '현장', parents: ['r'] });
    const all = [doc('kept'), doc('twin'), doc('old'), doc('mine', { name: '내가 만든 사본' }), doc('other', {}, 'B'), dir('dir'), dir('empty')];
    const ids = (p: Record<string, string>) => (p.kind === 'dir' ? 'dir' : 'kept');
    expect(B.twice(all, { old: new Set(['old']), run: 'A' }, ids).map((f) => f.id)).toEqual(['twin', 'empty']);
    // 남기기로 한 것이 드라이브에 없으면 아무것도 고르지 않는다
    expect(B.twice(all, { old: new Set(), run: 'A' }, () => '없는 것')).toEqual([]);
  });
});
