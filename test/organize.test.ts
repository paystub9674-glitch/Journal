import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { fromTodos } from '../src/core/bells';
import { calendarItems } from '../src/core/calendar';
import { datesIn } from '../src/core/dates';
import { mergeMeta, mergeNote, sameMeta } from '../src/core/merge';
import { allowed, docText, emptyMeta, keepDays, newNote, placeOf, trashExpired, trashLeft, type Meta, type Note } from '../src/core/model';
import { settle } from '../src/core/reminders';
import { openSuggestions, readSuggestions } from '../src/core/suggest';
import { isUrlOnly, urlsOf } from '../src/core/urls';
import { isWall, pickJobs } from '../src/web/capture';
import { parseMhtml } from '../src/web/mhtml';

const doc = (...lines: string[]): JSONContent => ({ type: 'doc', content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const note = (p: Partial<Note>, ...lines: string[]) => {
  const content = doc(...lines);
  return newNote({ content, text: docText(content), createdAt: new Date(2026, 11, 24).getTime(), ...p });
};
const base = new Date(2026, 11, 24);
const day = (s: string) => datesIn(s, base).map((x) => (x.time ? `${x.date} ${x.time}` : x.date)).join();

describe('본문에서 날짜 찾기', () => {
  it.each([
    ['12월 30일까지 견적 제출', '2026-12-30'],
    ['2026-12-30 14:00 회의', '2026-12-30 14:00'],
    ['2027. 1. 5. 착공', '2027-01-05'],
    ['12/30까지 도면 보내기', '2026-12-30'],
    ['12/30(수) 오후 3시 실측', '2026-12-30 15:00'],
    ['1/5에 현장 방문', '2027-01-05'],
    ['12/28 업체 미팅', '2026-12-28'],
    ['1월 5일 3시 반 회의', '2027-01-05 15:30'],
    ['12.30(수) 납품', '2026-12-30'],
    ['11월 2일에 끝낸 일', '2026-11-02']
  ])('%s', (s, want) => expect(day(s)).toBe(want));
  it.each(['축척 1/30 도면', '도면 1/50, 1/100', '1/2 인치 배관', '3/4 크기', '버전 2.0.1', '전화 02-123-4567', '13월 40일', '비율 4/5에 맞춤', '1/3 정도 끝남', '두께 12.5(T)'])('날짜가 아니다: %s', (s) => expect(day(s)).toBe(''));
});

describe('Calendar', () => {
  it('리마인더를 건 메모만 보여 주고, 본문에 적힌 날짜는 올리지 않는다', () => {
    const at = new Date(2026, 11, 28, 9).getTime();
    const a = note({ title: '반복', reminder: { start: at, at, repeat: 'daily' } });
    const b = note({ title: '견적', todos: [{ id: 't', date: '2026-12-30', text: '제출', done: false }] }, '12월 30일까지 제출', '12월 31일까지 정산');
    const c = note({ title: '버림', trashed: true, reminder: { start: at, at, repeat: 'none' } });
    const list = calendarItems([a, b, c], '2026-12-27', '2026-12-31');
    expect(list.map((x) => `${x.date} ${x.kind} ${x.title}`)).toEqual(['28', '29', '30', '31'].map((d) => `2026-12-${d} reminder 반복`));
  });
});

describe('7.2까지의 할 일 날짜', () => {
  const now = new Date(2026, 11, 24, 10, 20).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const todo = (date: string, time?: string, done = false) => ({ id: date + time, date, time, text: '', done });
  it('앞으로 올 가장 이른 것을 리마인더로 바꾼다', () => {
    const n = fromTodos(note({ todos: [todo('2026-12-30'), todo('2026-12-26', '15:00'), todo('2026-12-25', undefined, true), todo('2026-12-20')] }), now)!;
    expect(n.reminder).toEqual({ start: at(26, 15), at: at(26, 15), repeat: 'none' });
    expect('todos' in n).toBe(false);
  });
  it('시각이 없으면 08시, 오늘 08시가 지났으면 다음 정각', () => {
    expect(fromTodos(note({ todos: [todo('2026-12-25')] }), now)!.reminder!.at).toBe(at(25, 8));
    expect(fromTodos(note({ todos: [todo('2026-12-24')] }), now)!.reminder!.at).toBe(at(24, 11));
  });
  it('이미 건 리마인더는 그대로 두고, 지난 것은 없앤다', () => {
    const r = { start: at(31, 9), at: at(31, 9), repeat: 'none' as const };
    expect(fromTodos(note({ reminder: r, todos: [todo('2026-12-25')] }), now)!.reminder).toEqual(r);
    expect(fromTodos(note({ todos: [todo('2026-12-23'), todo('2026-12-24', '09:00')] }), now)!.reminder).toBeNull();
  });
  it('바꿀 것이 없는 메모는 다시 쓰지 않는다', () => {
    expect(fromTodos(note({}), now)).toBeNull();
    expect(fromTodos(note({ todos: [] }), now)).toBeNull();
  });
  it('리마인더로 바꾼 메모와 다른 기기의 글 수정이 합쳐진다', () => {
    const b = note({ todos: [todo('2026-12-30')] }, '처음');
    const mine = fromTodos(b, now)!;
    const theirs = { ...b, content: doc('고침'), text: '고침', updatedAt: b.updatedAt + 5 };
    const m = mergeNote(b, mine, theirs).note;
    expect([m.text, m.reminder?.at, m.todos]).toEqual(['고침', at(30, 8), undefined]);
  });
});

describe('메모가 놓인 곳', () => {
  const at = new Date(2026, 11, 24, 9).getTime();
  it('폴더의 메모는 알림이 울리면 Inbox로 나오고 원래 폴더를 기억한다', () => {
    const n = note({ folderId: 'f', filedAt: at - 1000, reminder: { start: at, at, repeat: 'none' } });
    const live = new Set(['f']);
    expect(placeOf(n, live)).toBe('folder');
    const fired = settle(n, at + 1)!;
    expect([placeOf(fired, live), fired.surfaced, fired.folderId]).toEqual(['inbox', 'folder', 'f']);
  });
  it('지워진 폴더의 메모는 Inbox에서 보인다', () => expect(placeOf(note({ folderId: 'gone' }), new Set())).toBe('inbox'));
  it('Deleted는 정한 기간을 채워야 비운다', () => {
    const n = note({ trashed: true, trashedAt: at });
    expect(trashLeft(n, 30, at)).toBe(30);
    expect(trashExpired(n, 30, at + 29.9 * 86_400_000)).toBe(false);
    expect(trashExpired(n, 30, at + 30 * 86_400_000)).toBe(true);
    expect([keepDays(emptyMeta()), trashLeft(n, 0, at), trashExpired(n, 0, at + 9999 * 86_400_000)]).toEqual([365, null, false]);
  });
  it('기간과 허가한 폴더는 나중에 고친 것을 따른다', () => {
    const m = (days: number, t: number, on: boolean): Meta => ({ ...emptyMeta(), folders: [{ id: 'f', name: 'f', parentId: null, updatedAt: 1 }], keep: { days, updatedAt: t }, allow: [{ id: 'f', on, updatedAt: t }] });
    const [a, b] = [m(30, 1, true), m(0, 2, false)];
    expect([keepDays(mergeMeta(a, b)), keepDays(mergeMeta(b, a)), keepDays(mergeMeta(emptyMeta(), a))]).toEqual([0, 0, 30]);
    expect([allowed(a), allowed(mergeMeta(a, b)), sameMeta(a, mergeMeta(a, emptyMeta())), sameMeta(a, b)]).toEqual([['f'], [], true, false]);
  });
  it('두 기기에서 따로 붙인 키워드는 모두 남는다', () => {
    const b = note({ keywords: ['가', '나'] });
    const mine = { ...b, keywords: ['나', '다'], updatedAt: b.updatedAt + 1 };
    const theirs = { ...b, keywords: ['가', '나', '라'], updatedAt: b.updatedAt + 2 };
    const m = mergeNote(b, mine, theirs).note;
    expect([...m.keywords!].sort()).toEqual(['나', '다', '라']);
  });
});

describe('주소', () => {
  it('문장 속 주소를 부호 없이 읽는다', () => {
    expect(urlsOf(note({}, '참고(https://example.com/a_(b)), https://한글.com/길. http://localhost/x'))).toEqual(['https://example.com/a_(b)', 'https://xn--bj0bj06e.com/%EA%B8%B8']);
  });
  it('주소뿐인 메모를 가린다', () => {
    expect(isUrlOnly(note({ title: '제목' }, 'https://example.com/a'))).toBe(true);
    expect(isUrlOnly(note({}, 'https://example.com/a 참고'))).toBe(false);
  });
  it('주소뿐이면 통째로, 아니면 제목만 가져오고 쓰는 중에는 기다린다', () => {
    const now = Date.now();
    const only = note({ id: 'a', editedAt: now - 10_000 }, 'https://example.com/a');
    const mixed = note({ id: 'b', editedAt: now - 10_000 }, '볼 것 https://example.com/b');
    const old = note({ id: 'c', editedAt: now - 90_000_000 }, 'https://example.com/c');
    const typing = note({ id: 'd', editedAt: now }, 'https://example.com/d');
    const secret = note({ id: 'e', editedAt: now - 10_000, locked: true }, 'https://example.com/e');
    const r = pickJobs([only, mixed, old, typing, secret], now, now - 1_000_000, new Set());
    expect(r.jobs).toEqual([{ id: 'a', url: 'https://example.com/a', full: true }, { id: 'b', url: 'https://example.com/b', full: false }]);
    expect(r.wait).toBe(true);
    expect(pickJobs([old], now, now - 1_000_000, new Set(['c'])).jobs).toHaveLength(1);
    const done = { ...only, web: { 'https://example.com/a': { title: 'A', want: false, at: now } } };
    expect(pickJobs([done], now, 0, new Set()).jobs).toEqual([]);
    const failed = { ...only, web: { 'https://example.com/a': { error: '없음', tries: 3, at: 0 } } };
    expect(pickJobs([failed], now, 0, new Set()).jobs).toEqual([]);
  });
  it('막은 사이트는 세 시간 뒤와 다음 날에 다시 해 보고, 썸네일을 지운 주소는 하지 않는다', () => {
    const now = Date.now();
    const at = (web: object) => pickJobs([note({ id: 'a', editedAt: now - 10_000, web: { 'https://example.com/b': web } } as Partial<Note>, '볼 것 https://example.com/b')], now, 0, new Set()).jobs.length;
    const h = 3_600_000;
    expect([1, 4].map((x) => at({ error: 'x', refused: true, tries: 1, at: now - x * h }))).toEqual([0, 1]);
    expect([4, 25].map((x) => at({ error: 'x', refused: true, tries: 2, at: now - x * h }))).toEqual([0, 1]);
    expect(at({ error: 'x', refused: true, tries: 3, at: 0 })).toBe(0);
    expect(at({ error: '사이트가 거절했습니다(오류 430)', tries: 3, at: 0 })).toBe(1);
    expect(at({ hide: true, want: false, at: 0 })).toBe(0);
  });
  it('썸네일을 추가하지 않기로 한 메모는 직접 시킨 것만 한다', () => {
    const now = Date.now();
    const url = 'https://example.com/a';
    const jobs = (web?: object) => pickJobs([note({ id: 'a', editedAt: now - 10_000, noWeb: true, ...(web && { web: { [url]: web } }) } as Partial<Note>, url)], now, 0, new Set(['a']));
    expect(jobs()).toEqual({ jobs: [], wait: false });
    expect(jobs({ title: 'A', at: 0 }).jobs).toEqual([]);
    expect(jobs({ want: true, at: 0 }).jobs).toEqual([{ id: 'a', url, full: true }]);
  });
  it('사람인지 확인하는 화면을 페이지로 잘못 보지 않는다', () => {
    expect(isWall('Just a moment...')).toBe(true);
    expect(isWall('의자', 'Your connection needs to be verified before you can proceed')).toBe(true);
    expect(isWall('Access Denied: 어느 소설', '긴 글 '.repeat(800))).toBe(false);
    expect(isWall('의자')).toBe(false);
  });
});

describe('MHTML', () => {
  it('파일을 풀어 원래 내용으로 되돌린다', () => {
    const raw = [
      'From: <Saved by Blink>', 'Snapshot-Content-Location: https://example.com/', 'Subject: =?utf-8?Q?=EC=8B=9C=ED=97=98_=ED=8E=98?=', ' =?utf-8?Q?=EC=9D=B4=EC=A7=80?=',
      'MIME-Version: 1.0', 'Content-Type: multipart/related;', '\ttype="text/html";', '\tboundary="----X"', '', '',
      '------X', 'Content-Type: text/html', 'Content-Transfer-Encoding: quoted-printable', 'Content-Location: https://example.com/', '', '<p title=3D"a">=EA=B0=80=', '=EB=82=98</p>', '',
      '------X', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-Location: https://example.com/a.png', '', 'AAEC', '/w==', '',
      '------X--', ''
    ].join('\r\n');
    const a = parseMhtml(new TextEncoder().encode(raw));
    expect([a.title, a.url]).toEqual(['시험 페이지', 'https://example.com/']);
    expect(new TextDecoder().decode(a.root.bytes).trim()).toBe('<p title="a">가나</p>');
    expect([...a.parts[1].bytes]).toEqual([0, 1, 2, 255]);
  });
  it('다른 파일은 알려 준다', () => expect(() => parseMhtml(new TextEncoder().encode('<html>'))).toThrow('저장한 웹페이지 파일이 아닙니다'));
});

describe('Claude의 제안', () => {
  const rec = (id: string) => ({ file: 'x', hash: 'h', at: 0, ids: [id] });
  const a = note({ id: 'a', title: '가', record: rec('2026-12-24 aaaa') });
  const b = note({ id: 'b', title: '나', record: rec('2026-12-24 bbbb') });
  const c = note({ id: 'c', title: '다', locked: true, record: rec('2026-12-24 cccc') });
  const file = (j: unknown, stamp = '2026-12-25_1950') => ({ key: `06_제안/${stamp}.json`, path: `06_제안/${stamp}.json`, rev: '1', text: typeof j === 'string' ? j : JSON.stringify(j) });
  const all = {
    키워드: [{ 기록: '2026-12-24 aaaa', 키워드: ['#가벽', '스프링클러'] }, { 기록: '2026-12-24 cccc', 키워드: ['비밀'] }],
    '할 일': [{ 기록: '2026-12-24 aaaa', 날짜: '2026-12-30', 시각: '14:00', 내용: '견적 제출' }, { 기록: '2026-12-24 bbbb', 날짜: '내일', 내용: '틀린 날짜' }],
    연관: [{ 기록: ['2026-12-24 aaaa', '2026-12-24 bbbb'], 까닭: '같은 방' }, { 기록: ['2026-12-24 aaaa', '없는 번호'], 까닭: '하나뿐' }],
    패턴: [{ 제목: '월말마다 몰린다', 내용: '세 번', 기록: ['2026-12-24 bbbb'] }],
    분류: [{ 기록: ['2026-12-24 bbbb'], 폴더: ' 공사 / 2층 ', 까닭: '' }]
  };
  const now = new Date(2026, 11, 26).getTime();
  it('기록 번호로 메모를 찾고 틀린 것은 버린다', () => {
    const r = readSuggestions([file(all)], [a, b, c]);
    expect([...r.keywords]).toEqual([['a', ['가벽', '스프링클러']]]);
    expect(openSuggestions(r.items, [a, b, c], emptyMeta(), now).map((s) => [s.kind, s.notes.join(), s.folder ?? s.date ?? s.title])).toEqual([
      ['move', 'b', '공사/2층'], ['pattern', 'b', '월말마다 몰린다'], ['link', 'a,b', ''], ['bell', 'a', '2026-12-30']
    ]);
  });
  it('답했거나 이미 된 것, 오래된 것은 다시 묻지 않는다', () => {
    const { items } = readSuggestions([file(all), file(all, '2026-12-28_1950')], [a, b]);
    expect(items).toHaveLength(4);
    const linked = [{ ...a, related: ['b'] }, { ...b, related: ['a'] }];
    const meta = { ...emptyMeta(), answered: [{ id: items.find((s) => s.kind === 'pattern')!.id, updatedAt: 1 }] };
    expect(openSuggestions(items, linked, meta, now).map((s) => s.kind)).toEqual(['move', 'bell']);
    // 이미 리마인더가 있거나 지난 날이면 권하지 않는다
    const at = now + 1000;
    expect(openSuggestions(items, [{ ...linked[0], reminder: { start: at, at, repeat: 'none' } }, linked[1]], meta, now).map((s) => s.kind)).toEqual(['move']);
    expect(openSuggestions(items, linked, meta, new Date(2026, 11, 31).getTime()).map((s) => s.kind)).toEqual(['move']);
    expect(openSuggestions(items, [a, b], emptyMeta(), now + 60 * 86_400_000)).toEqual([]);
  });
  it('설명이 섞이거나 깨진 파일에도 멈추지 않는다', () => {
    const r = readSuggestions([file(`정리했습니다\n\`\`\`json\n${JSON.stringify(all)}\n\`\`\``), file('{깨짐', '2026-12-26_0000')], [a, b]);
    expect(r.items).toHaveLength(4);
    expect(r.broken).toEqual(['06_제안/2026-12-26_0000.json']);
  });
});
