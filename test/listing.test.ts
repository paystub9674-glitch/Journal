import { describe, expect, it, vi } from 'vitest';
import type { Filter } from '../src/core/filter';
import { emptyMeta, newNote, NOTES, TODO, type Folder, type Meta, type Note } from '../src/core/model';
import { commandList } from '../src/ui/app/commands';
import { foldersIn, groupNotes, titleOf } from '../src/ui/app/groups';
import type { Section } from '../src/ui/Sidebar';

const NOW = Date.now();
const DAY = 86_400_000;
const folder = (id: string, parentId: string | null = null, o: Partial<Folder> = {}): Folder => ({ id, name: id, parentId, updatedAt: 1, ...o }) as Folder;
const meta: Meta = { ...emptyMeta(), folders: [folder(TODO), folder(NOTES), folder('현장', NOTES), folder('지하', '현장'), folder('없앤 폴더', NOTES, { deleted: true })], tags: [{ id: 't', name: '급함', updatedAt: 1 }] };
const note = (id: string, o: Partial<Note> = {}) => newNote({ id, title: id, createdAt: NOW - 1000, editedAt: NOW, ...o });
const see = (section: Section, notes: Note[], o: { needle?: string; filters?: Filter[]; within?: string[] | null } = {}) => {
  const { needle = '', filters = [], within = null } = o;
  return groupNotes({ notes, meta, section, needle, filters, within, searching: !!needle || !!filters.length || !!within, sorted: 'title' }).map((g) => [g.title, g.notes.map((n) => n.id)]);
};

describe('목록에 보일 메모', () => {
  const ring = { start: NOW + DAY, at: NOW + DAY, repeat: 'none' as const };
  const all = [
    note('가'), note('고정', { pinned: true }), note('울림', { firedAt: NOW }), note('보관', { archived: true, archivedAt: NOW }), note('현장 메모', { folderId: '현장', archived: true }), note('지하 메모', { folderId: '지하', archived: true }),
    note('지움', { trashed: true }), note('예정', { reminder: ring, fav: true }), note('태그', { tags: ['t'] }), note('옛 폴더', { folderId: '없앤 폴더' })
  ];
  it('자리마다 맞는 메모만 보이고, 지운 메모는 Deleted에만 있다', () => {
    expect(see({ k: 'inbox' }, all)).toEqual([['고정됨', ['고정']], ['알림이 온 메모', ['울림']], ['메모', ['가', '예정', '옛 폴더', '태그']]]);
    expect(see({ k: 'trash' }, all)).toEqual([['', ['지움']]]);
    expect(see({ k: 'favourite' }, all)).toEqual([['', ['예정']]]);
    expect(see({ k: 'reminders' }, all)).toEqual([['확인할 알림', ['울림']], ['예정', ['예정']]]);
    expect(see({ k: 'tag', id: 't' }, all)).toEqual([['', ['태그']]]);
    // 아래 폴더의 메모까지 보인다
    expect(see({ k: 'folder', id: '현장' }, all)).toEqual([['', ['지하 메모', '현장 메모']]]);
    expect(see({ k: 'archive' }, all).map(([t]) => t)).toEqual(['폴더에 없는 메모', '폴더에 있는 메모']);
  });
  it('메모가 없거나 없는 폴더, 없는 태그를 보아도 빈 목록이다', () => {
    for (const s of [{ k: 'inbox' }, { k: 'recent' }, { k: 'archive' }, { k: 'reminders' }, { k: 'favourite' }, { k: 'folder', id: '없음' }, { k: 'tag', id: '없음' }] as Section[]) expect(see(s, []), s.k).toEqual([]);
    expect(see({ k: 'folder', id: '없음' }, all)).toEqual([]);
    // Deleted는 비어 있어도 묶음 하나를 낸다
    expect(see({ k: 'trash' }, [])).toEqual([['', []]]);
  });
  it('찾을 때는 어디에 있던 메모든 찾고, 여러 낱말이면 모두 든 것만 찾는다', () => {
    expect(see({ k: 'inbox' }, all, { needle: '메모' }).flatMap(([, l]) => l)).toEqual(['지하 메모', '현장 메모']);
    expect(see({ k: 'inbox' }, all, { needle: '  현장   메모 ' }).flatMap(([, l]) => l)).toEqual(['현장 메모']);
    expect(see({ k: 'inbox' }, all, { needle: '#급함' }).flatMap(([, l]) => l)).toEqual(['태그']);
    expect(see({ k: 'inbox' }, all, { needle: '지움' })).toEqual([]);
    expect(see({ k: 'trash' }, all, { needle: '지움' })).toEqual([['', ['지움']]]);
    // 정규식에 쓰는 글자를 넣어도 글자 그대로 찾는다
    expect(see({ k: 'inbox' }, [note('a(b')], { needle: '(' }).flatMap(([, l]) => l)).toEqual(['a(b']);
  });
  it('조건과 고른 메모로 좁힌다', () => {
    expect(see({ k: 'inbox' }, all, { filters: [{ k: 'tag', id: 't' }] }).flatMap(([, l]) => l)).toEqual(['태그']);
    expect(see({ k: 'inbox' }, all, { within: ['가', '지움', '없는 메모'] }).flatMap(([, l]) => l)).toEqual(['가']);
    expect(see({ k: 'inbox' }, all, { within: [] })).toEqual([]);
  });
  it('Recent는 고친 날로 나누고 200개까지만 보인다', () => {
    const list = Array.from({ length: 205 }, (_, i) => note(`${i}`, { editedAt: NOW - i * 1000 * 60 }));
    expect(see({ k: 'recent' }, list).flatMap(([, l]) => l)).toHaveLength(200);
    // 시각이 0이거나 앞날이어도 어딘가에는 들어간다
    expect(see({ k: 'recent' }, [note('옛', { editedAt: 0 }), note('앞날', { editedAt: NOW + 9 * DAY })])).toEqual([['오늘', ['앞날']], ['그 이전', ['옛']]]);
  });
});

describe('폴더와 제목', () => {
  it('바로 아래 폴더만, 바로 든 메모만 센다', () => {
    const l = [note('a', { folderId: '지하', archived: true }), note('b', { folderId: '현장', archived: true })];
    expect(foldersIn(meta.folders, l, { k: 'folder', id: '현장' }).map((x) => [x.f.id, x.n])).toEqual([['지하', 1]]);
    expect(foldersIn(meta.folders, l, { k: 'folder', id: NOTES }).map((x) => [x.f.id, x.n])).toEqual([['현장', 1]]);
    expect([foldersIn(meta.folders, l, { k: 'inbox' }), foldersIn([], [], { k: 'folder', id: '없음' })]).toEqual([[], []]);
  });
  it('지운 폴더나 태그를 보고 있어도 제목이 나온다', () => {
    const t = (section: Section, o = {}, page = false) => titleOf({ meta, section, needle: '', filters: [], within: null, ...o }, page);
    expect([t({ k: 'folder', id: '현장' }), t({ k: 'folder', id: '없음' }), t({ k: 'tag', id: '없음' }), t({ k: 'trash' })]).toEqual(['현장', '폴더', '#', 'Deleted']);
    expect([t({ k: 'inbox' }, { needle: '펌프' }), t({ k: 'inbox' }, { within: ['a'], needle: '펌프' }), t({ k: 'inbox' }, { filters: [{ k: 'list' }] })]).toEqual(['‘펌프’ 찾기', '고른 메모 1개에서 ‘펌프’ 찾기', '찾은 메모']);
    expect([t({ k: 'wiki', id: 'manual' }), t({ k: 'wiki', id: 'manual' }, {}, true)]).toEqual(['Wiki', '매뉴얼']);
  });
});

describe('터미널 화면의 명령', () => {
  const calls = { run: vi.fn(), create: vi.fn(), merge: vi.fn(), startAsk: vi.fn(), writeDiary: vi.fn(), findBy: vi.fn(), goHome: vi.fn(), menu: vi.fn(), settings: vi.fn() };
  const names = (o = {}) => commandList({ here: false, pair: false, many: false, lite: false, diary: true, dark: new Set(), meta, section: { k: 'inbox' }, ...calls, ...o }).map((c) => c.name);
  it('연 메모가 있을 때, 여럿 골랐을 때만 그 명령이 나온다', () => {
    expect(names()).not.toContain('삭제');
    expect(names()).not.toContain('병합');
    expect(names({ here: true, many: true })).toEqual(expect.arrayContaining(['삭제', '병합', 'Notes/현장'].map((x) => x.replace('Notes', NOTES))));
  });
  it('암호화한 메모만 연결한 기기에서는 보이지 않아야 할 자리로 가는 명령이 없다', () => {
    const l = names({ lite: true, diary: false, dark: new Set(['현장']) }).join('\n');
    for (const x of ['Drive', 'Wiki/', 'Claude', '일기', '가계부', 'Proposal', '현장\n']) expect(`${l}\n`).not.toContain(x);
  });
  it('고르면 그 일을 한다', () => {
    const l = commandList({ here: true, pair: false, many: false, lite: false, diary: true, dark: new Set(), meta, section: { k: 'inbox' }, ...calls });
    l.find((c) => c.name === '삭제')!.run();
    l.find((c) => c.name === '#급함')!.run();
    expect(calls.run).toHaveBeenCalledWith('trash');
    expect(calls.goHome).toHaveBeenCalledWith({ k: 'tag', id: 't' });
  });
});
