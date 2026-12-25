import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { docMarkdown } from '../src/core/markdown';
import { emptyMeta, newNote, type Note } from '../src/core/model';
import { bundleText, kst, parseRecords, recordText } from '../src/core/records';
import { startMock } from './mock-dropbox.mjs';

let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  mock.state.pageSize = 100;
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  mock.put('/업무위키/00_운영규칙.md', '# 업무위키 운영규칙\n');
  return () => mock.close();
});

async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const sync = await import('../src/core/sync');
  const wiki = await import('../src/core/wiki');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: '' });
  return {
    db, sync, wiki, dbx,
    run: (now = false) => sync.syncOnce(dbx, now),
    add: (n: Note) => db.updateRec(n.id, () => ({ id: n.id, note: n, base: null, rev: null, dirty: true })),
    edit: (id: string, p: Partial<Note>, at = Date.now()) =>
      db.updateRec(id, (r) => r && { ...r, note: { ...r.note, ...p, updatedAt: at }, dirty: true }),
    note: async (id: string) => (await db.getRec(id))!.note,
    docs: async () => (await db.allWiki()).map((f) => f.path).sort()
  };
}
const text = (s: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });
const OLD = Date.parse('2026-12-22T09:40:00Z');
const memo = (s: string, p: Partial<Note> = {}) => newNote({ content: text(s), text: s, createdAt: OLD, editedAt: OLD, updatedAt: OLD, ...p });
const inbox = () => [...mock.files.keys()].filter((k) => /^\/업무위키\/01_기록\/[^/]+$/.test(k));
const done = () => [...mock.files.keys()].filter((k) => k.startsWith('/업무위키/01_기록/정리완료/'));
const process = () => inbox().forEach((k) => mock.move(k, k.replace('01_기록/', '01_기록/정리완료/')));

describe('메모를 업무 기록으로 내보내기', () => {
  it('운영규칙의 이름과 모양을 따르고, 두 번 돌려도 하나만 만든다', async () => {
    const pc = await device();
    await pc.sync.editMeta((m) => ({ ...m, tags: [{ id: 't', name: '칸막이 설치', updatedAt: 1 }] }));
    const n = memo('천장까지 막기 전에 헤드 위치 확인', { title: '3층 칸막이', tags: ['t'] });
    await pc.add(n);
    await pc.run();
    await pc.run();
    expect(inbox()).toHaveLength(1);
    expect(inbox()[0]).toMatch(/\/2026-12-22_1840_[a-z0-9]{4}\.md$/);
    expect(mock.text(inbox()[0])).toBe('# 2026-12-22 기록\n- 입력: 2026-12-22 18:40 · Journal\n- 분류: 칸막이 설치\n- 제목: 3층 칸막이\n\n천장까지 막기 전에 헤드 위치 확인\n');
    const got = await pc.note(n.id);
    expect(got.updatedAt).toBe(OLD);
    expect(got.record!.ids[0]).toBe(`2026-12-22 ${got.record!.file.slice(-4)}`);
    // 연결 정보가 드롭박스에도 저장되어 다른 기기가 다시 내보내지 않는다
    const phone = await device();
    await phone.run();
    expect(inbox()).toHaveLength(1);
  });

  it('잠겨진 메모, Deleted, 빈 메모, 방금 쓴 메모는 내보내지 않는다', async () => {
    const pc = await device();
    await pc.add(memo('', { locked: true, title: '비밀', enc: { iv: '', ct: '' } }));
    await pc.add(memo('버림', { trashed: true }));
    await pc.add(memo(''));
    await pc.add(memo('쓰는 중', { editedAt: Date.now() }));
    await pc.run();
    expect(inbox()).toEqual([]);
    await pc.run(true);
    expect(inbox()).toHaveLength(1);
  });

  it('정리 전에 고치면 같은 기록을 고쳐 쓰고, 정리된 뒤 고치면 새 기록을 만든다', async () => {
    const pc = await device();
    const n = memo('차단기 50A');
    await pc.add(n);
    await pc.run();
    const first = inbox()[0];
    const id = (await pc.note(n.id)).record!.ids[0];
    await pc.edit(n.id, { content: text('차단기 75A'), text: '차단기 75A', editedAt: OLD + 60_000 });
    await pc.run();
    expect(inbox()).toEqual([first]);
    expect(mock.text(first)).toContain('75A');

    process();
    await pc.run();
    expect(inbox()).toEqual([]);
    await pc.edit(n.id, { content: text('차단기 100A'), text: '차단기 100A', editedAt: OLD + 86_400_000 });
    await pc.run();
    expect(inbox()).toHaveLength(1);
    expect(mock.text(inbox()[0])).toContain(`- 앞 기록: ${id} `);
    expect(mock.text(done()[0])).toContain('75A');
    expect((await pc.note(n.id)).record!.ids).toHaveLength(2);
  });

  it('고쳐 쓰는 사이 정리 작업이 기록을 옮겨도 옮긴 기록을 되살리지 않는다', async () => {
    const pc = await device();
    const n = memo('처음');
    await pc.add(n);
    await pc.run();
    await pc.edit(n.id, { content: text('나중'), text: '나중', editedAt: OLD + 1 });
    // 목록을 받은 뒤, 덮어쓰기 직전에 옮겨진 상황
    process();
    const { meta } = await pc.sync.loadMeta();
    await pc.wiki.exportRecords(pc.dbx, meta);
    expect(inbox()).toEqual([]);
    await pc.run();
    expect(inbox()).toHaveLength(1);
    expect(done()).toHaveLength(1);
  });

  it('정리 전에 잠그거나 버리면 기록에서도 빠진다', async () => {
    const pc = await device();
    const n = memo('계좌 비밀번호');
    await pc.add(n);
    await pc.run();
    await pc.edit(n.id, { trashed: true });
    await pc.run();
    expect(inbox()).toEqual([]);
    await pc.edit(n.id, { trashed: false });
    await pc.run();
    expect(inbox()).toHaveLength(1);
  });

  it('한꺼번에 옮긴 메모는 묶고, 묶음 안의 메모를 고치면 묶음을 고쳐 쓴다', async () => {
    const pc = await device();
    const notes = Array.from({ length: 95 }, (_, i) => memo(`메모 ${i}`, { createdAt: OLD + i * 60_000 }));
    for (const n of notes) await pc.add(n);
    await pc.run();
    expect(inbox()).toHaveLength(3);
    const all = inbox().flatMap((k) => parseRecords(k, mock.text(k)!));
    expect(all).toHaveLength(95);
    const linked = await Promise.all(notes.map(async (n) => (await pc.note(n.id)).record!.ids[0]));
    expect(new Set(linked)).toEqual(new Set(all.map((r) => r.id)));
    await pc.edit(notes[0].id, { content: text('고침 0'), text: '고침 0', editedAt: OLD + 1 });
    await pc.edit(notes[1].id, { trashed: true });
    await pc.run();
    expect(inbox()).toHaveLength(3);
    const after = inbox().flatMap((k) => parseRecords(k, mock.text(k)!));
    expect(after).toHaveLength(94);
    expect(after.some((r) => r.body === '고침 0')).toBe(true);
  });

  it('두 기기가 같은 메모를 동시에 내보내도 기록은 하나다', async () => {
    const pc = await device();
    const phone = await device();
    const n = memo('같은 메모');
    const { meta } = await pc.sync.loadMeta();
    for (const d of [pc, phone]) {
      await d.add(n);
      await d.wiki.syncWiki(d.dbx);
    }
    await pc.wiki.exportRecords(pc.dbx, meta);
    await phone.wiki.exportRecords(phone.dbx, meta);
    expect(inbox()).toHaveLength(1);
  });

  it('업무위키 폴더가 없으면 메모만 동기화한다', async () => {
    mock.removePath('/업무위키');
    const pc = await device();
    await pc.add(memo('가'));
    await pc.run();
    expect(await pc.db.kvGet('wikiFound')).toBe(false);
    expect([...mock.files.keys()].every((k) => k.startsWith('/journal/'))).toBe(true);
  });
});

describe('업무위키 문서', () => {
  it('문서를 받고, 폴더가 통째로 지워지거나 옮겨진 것도 따라간다', async () => {
    const pc = await device();
    mock.put('/업무위키/02_위키/CCTV.md', '# CCTV\n> 요약: 가\n');
    mock.put('/업무위키/02_위키/A동.md', '# A동\n');
    mock.put('/업무위키/99_이력/정리보고_2026-12-22_1950.md', '# 보고\n');
    await pc.run();
    expect(await pc.docs()).toEqual(['00_운영규칙.md', '02_위키/A동.md', '02_위키/CCTV.md', '99_이력/정리보고_2026-12-22_1950.md']);
    mock.move('/업무위키/02_위키/CCTV.md', '/업무위키/99_이력/2026-12-25_1950/02_위키/CCTV.md');
    mock.put('/업무위키/02_위키/CCTV.md', '# CCTV\n> 요약: 나\n');
    await pc.run();
    expect((await pc.db.allWiki()).find((f) => f.path === '02_위키/CCTV.md')!.text).toContain('나');
    mock.removePath('/업무위키/02_위키', true);
    await pc.run();
    expect((await pc.docs()).some((p) => p.startsWith('02_'))).toBe(false);
  });

  it('고치면 이전 판을 이력에 남기고, 그 사이 바뀐 문서는 덮지 않는다', async () => {
    const pc = await device();
    mock.put('/업무위키/03_매뉴얼/비용정산.md', '옛글');
    await pc.run();
    const f = (await pc.db.allWiki()).find((x) => x.path.startsWith('03_'))!;
    await pc.wiki.saveWiki(pc.dbx, f, '새글');
    expect(mock.text('/업무위키/03_매뉴얼/비용정산.md')).toBe('새글');
    const old = [...mock.files.keys()].find((k) => /99_이력\/\d{4}-\d\d-\d\d_\d{4}\/03_매뉴얼\/비용정산\.md$/.test(k))!;
    expect(mock.text(old)).toBe('옛글');
    await expect(pc.wiki.saveWiki(pc.dbx, f, '늦은 글')).rejects.toThrow('그 사이 문서가 바뀌었습니다');
    expect(mock.text('/업무위키/03_매뉴얼/비용정산.md')).toBe('새글');
  });

  it('드롭박스 폴더가 통째로 지워져도 이 기기의 메모는 남는다', async () => {
    const pc = await device();
    await pc.add(memo('남아야 함'));
    await pc.run();
    mock.removePath('/journal', true);
    await pc.run();
    await pc.db.kvSet('cursor', null);
    await pc.run();
    expect((await pc.db.allRecs()).map((r) => r.note.text)).toEqual(['남아야 함']);
    // 폴더는 있는데 안이 비어 있는 경우
    [...mock.files.keys()].filter((k) => k.startsWith('/journal/')).forEach((k) => mock.files.delete(k));
    await pc.db.kvSet('cursor', null);
    await pc.run();
    expect((await pc.db.allRecs()).map((r) => r.note.text)).toEqual(['남아야 함']);
    expect([...mock.files.keys()].some((k) => k.startsWith('/journal/notes/'))).toBe(true);
  });
});

describe('기록 모양', () => {
  it('목록, 체크, 표, 링크를 글로 옮긴다', () => {
    const p = (s: string) => ({ type: 'paragraph', content: [{ type: 'text', text: s }] });
    const doc = {
      type: 'doc',
      content: [
        p('머리말'),
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p('실측')] }, { type: 'taskItem', attrs: { checked: false }, content: [p('견적')] }] },
        { type: 'table', content: [['구역', '담당'], ['A', '나']].map((r) => ({ type: 'tableRow', content: r.map((c) => ({ type: 'tableCell', content: [p(c)] })) })) },
        { type: 'sheet', attrs: { attId: 'x', name: '평면도.dwg' } }
      ]
    };
    expect(docMarkdown(doc)).toBe('머리말\n\n- [x] 실측\n- [ ] 견적\n\n| 구역 | 담당 |\n|---|---|\n| A | 나 |\n\n[첨부: 평면도.dwg]');
  });

  it('한 건짜리, 묶음, 웹앱이 남긴 기록을 모두 읽는다', () => {
    const a = memo('첫 줄\n둘째 줄');
    const b = memo('---\n구분선 글');
    const meta = emptyMeta();
    expect(parseRecords('01_기록/2026-12-22_1840_ab12.md', recordText(a, '2026-12-22 ab12', meta))).toMatchObject([{ id: '2026-12-22 ab12', body: '첫 줄\n둘째 줄', when: '2026-12-22 18:40 · Journal' }]);
    const two = parseRecords('01_기록/2026-12-23_0900_zz99.md', bundleText([{ note: a, id: '2026-12-22 ab12' }, { note: b, id: '2026-12-22 cd34' }], meta));
    expect(two.map((r) => [r.id, r.body])).toEqual([['2026-12-22 ab12', '첫 줄\n둘째 줄'], ['2026-12-22 cd34', '---\n구분선 글']]);
    expect(parseRecords('01_기록/정리완료/2026-12-01_0800_k3x9.md', '# 2026-12-01 기록\n- 입력: 2026-12-01 08:00 · 웹앱\n\n본문')[0]).toMatchObject({ id: '2026-12-01 k3x9', category: '', body: '본문' });
    expect(kst(Date.parse('2026-12-31T15:05:00Z'))).toEqual({ date: '2027-01-01', time: '00:05', stamp: '2027-01-01_0005' });
  });
});
