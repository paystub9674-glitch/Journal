process.env.TZ = 'Asia/Seoul';
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { passes, toggleFilter, type Filter } from '../src/core/filter';
import { feedEvents, feedUrl, slimIcs } from '../src/core/ics';
import { mergeMeta } from '../src/core/merge';
import { barePath, emptyMeta, folderPath, folderTree, newNote, NOTES, TODO, type Feed, type Folder, type Note } from '../src/core/model';
import { rankOf, ranksFor } from '../src/core/rank';
import { cycleText, lastRun, nextRun, type Cycle } from '../src/core/routine';
import * as store from '../src/core/store';
import { calendarDays } from '../src/ui/CalendarView';

const F = (id: string, parentId: string | null, p: Partial<Folder> = {}): Folder => ({ id, name: id, parentId, updatedAt: 1, ...p });
const shuffle = <T,>(l: T[]) => [...l].sort((a, b) => String(a).localeCompare(String(b)));

describe('To do와 Notes', () => {
  it('부모가 없던 옛 폴더는 Notes 아래에 둔다', () => {
    const t = folderTree([F('공사', null), F('2층', '공사'), F('장보기', TODO), F('지움', null, { deleted: true }), F('외톨이', '지움')]);
    const up = (id: string) => t.find((f) => f.id === id)?.parentId;
    expect([up('공사'), up('2층'), up('장보기'), up('외톨이'), up('지움')]).toEqual([NOTES, '공사', TODO, NOTES, undefined]);
    expect(folderPath(t, '2층')).toBe('Notes/공사/2층');
    expect(barePath('Notes/공사/2층')).toBe('공사/2층');
    expect(barePath('To do/장보기')).toBe('To do/장보기');
    expect(barePath('Notes')).toBe('');
  });
  it('두 기기에서 서로의 안으로 옮겨 물린 폴더도 사라지지 않고, 어느 기기나 똑같이 푼다', () => {
    const list = [F('가', '나'), F('나', '다'), F('다', '가'), F('라', '다')];
    const a = folderTree(list);
    const b = folderTree([...list].reverse());
    const flat = (t: Folder[]) => t.map((f) => `${f.id}<${f.parentId}`).sort();
    expect(flat(a)).toEqual(flat(b));
    for (const f of list) expect(folderPath(a, f.id).startsWith('Notes/')).toBe(true);
  });
  it('저장하면 뿌리 폴더에 넣은 메모와 폴더 경로가 이어진다', async () => {
    const id = await store.ensureFolder('To do/이번 주/월요일');
    expect(folderPath(store.getState().meta.folders, id)).toBe('To do/이번 주/월요일');
    expect(await store.ensureFolder('To do/이번 주/월요일')).toBe(id);
    const [a, b] = [await store.ensureFolder('공사/자료'), await store.ensureFolder('Notes/공사')];
    expect(folderPath(store.getState().meta.folders, a)).toBe('Notes/공사/자료');
    expect(folderPath(store.getState().meta.folders, b)).toBe('Notes/공사');
  });
});

describe('사용자 지정 순서', () => {
  const at = (id: string, createdAt: number, rank?: number) => newNote({ id, createdAt, ...(rank === undefined ? {} : { rank }) });
  const order = (l: Note[]) => [...l].sort((a, b) => rankOf(b) - rankOf(a) || b.createdAt - a.createdAt).map((n) => n.id).join('');
  const move = (l: Note[], ids: string, anchor: string, after: boolean) => {
    const seen = [...l].sort((a, b) => rankOf(b) - rankOf(a) || b.createdAt - a.createdAt);
    const next = ranksFor([...ids], anchor, after, seen, 10_000);
    return { size: next.size, list: l.map((n) => (next.has(n.id) ? { ...n, rank: next.get(n.id)! } : n)) };
  };
  const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => at(id, 5000 - i * 1000));
  it('맨 위, 가운데, 맨 아래로 옮긴다', () => {
    expect(order(five)).toBe('abcde');
    expect(order(move(five, 'd', 'a', false).list)).toBe('dabce');
    expect(order(move(five, 'a', 'c', true).list)).toBe('bcade');
    expect(order(move(five, 'b', 'e', true).list)).toBe('acdeb');
    expect(order(move(five, 'be', 'c', true).list)).toBe('acbed');
    expect(move(five, 'a', 'c', true).size).toBe(1);
  });
  it('옮긴 뒤에 만든 메모가 맨 위에 온다', () => {
    const l = move(five, 'd', 'a', false).list;
    expect(order([...l, at('n', 10_001)])).toBe('ndabce');
  });
  it('같은 자리에 끝없이 끼워 넣어도, 만든 때가 모두 같아도 순서가 지켜진다', () => {
    let l = ['a', 'b', 'c', 'd'].map((id) => at(id, 1000));
    const start = order(l);
    l = move(l, start[3], start[1], false).list;
    expect(order(l)).toBe(start[0] + start[3] + start[1] + start[2]);
    for (let i = 0; i < 80; i++) {
      const s = order(l);
      l = move(l, s[3], s[1], false).list;
      expect(order(l)).toBe(s[0] + s[3] + s[1] + s[2]);
    }
  });
});

describe('Search 조건', () => {
  const list = { type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', content: [{ type: 'paragraph' }] }] }] };
  const folders = folderTree([F('공사', null), F('2층', '공사')]);
  const notes = [
    newNote({ id: '목록', content: list, color: 'yellow', folderId: '2층' }),
    newNote({ id: '사진', attachments: [{ id: 'x.png', name: 'x', mime: 'image/png', size: 1 }], tags: ['t'], folderId: '공사' }),
    newNote({ id: '주소', text: 'https://example.com/a', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'https://example.com/a' }] }] } })
  ];
  const got = (...f: Filter[]) => notes.filter(passes(f, folders)).map((n) => n.id).join();
  it('고른 조건에 모두 맞는 노트만 남긴다', () => {
    expect([got({ k: 'list' }), got({ k: 'image' }), got({ k: 'url' }), got({ k: 'color', id: 'yellow' }), got({ k: 'tag', id: 't' })]).toEqual(['목록', '사진', '주소', '목록', '사진']);
    expect(got({ k: 'folder', id: '공사' })).toBe('목록,사진');
    expect(got({ k: 'folder', id: NOTES }, { k: 'image' })).toBe('사진');
    expect(got({ k: 'folder', id: TODO })).toBe('');
    expect(got()).toBe('목록,사진,주소');
  });
  it('색과 폴더는 하나만, 나머지는 여러 개를 고른다', () => {
    let f: Filter[] = [];
    for (const x of [{ k: 'color', id: 'red' }, { k: 'tag', id: 'a' }, { k: 'tag', id: 'b' }, { k: 'color', id: 'blue' }, { k: 'tag', id: 'a' }] as Filter[]) f = toggleFilter(f, x);
    expect(f).toEqual([{ k: 'tag', id: 'b' }, { k: 'color', id: 'blue' }]);
  });
});

describe('정리 주기', () => {
  const t = (s: string) => new Date(`${s}:00+09:00`).getTime();
  const fri: Cycle = { mode: 'weekly', days: [5], time: '19:47' };
  it('다음 차례와 지난 차례를 찾는다', () => {
    expect(nextRun(fri, t('2026-12-24T10:00'))).toBe(t('2026-12-25T19:47'));
    expect(nextRun(fri, t('2026-12-25T19:47'))).toBe(t('2027-01-01T19:47'));
    expect(lastRun(fri, t('2026-12-25T19:46'))).toBe(t('2026-12-18T19:47'));
    expect(lastRun(fri, t('2026-12-25T19:47'))).toBe(t('2026-12-25T19:47'));
    const daily: Cycle = { mode: 'daily', days: [], time: '07:00' };
    expect(nextRun(daily, t('2026-12-31T08:00'))).toBe(t('2027-01-01T07:00'));
    expect(nextRun({ mode: 'weekly', days: [], time: '07:00' }, t('2026-12-31T08:00'))).toBe(0);
  });
  it('요일은 월요일부터 적는다', () => {
    expect(cycleText({ mode: 'weekly', days: [0, 3, 1], time: '08:00' })).toBe('매주 월·수·일요일 08:00');
    expect(cycleText({ mode: 'daily', days: [], time: '08:00' })).toBe('매일 08:00');
  });
  it('나중에 정한 주기와 구독이 남는다', () => {
    const feed = (id: string, updatedAt: number, p: Partial<Feed> = {}): Feed => ({ id, name: id, url: `https://x.test/${id}`, color: 'blue', updatedAt, ...p });
    const a = { ...emptyMeta(), feeds: [feed('1', 5), feed('2', 1)], tidy: { ...fri, phone: false, updatedAt: 9 } };
    const b = { ...emptyMeta(), feeds: [feed('1', 2, { name: '옛' }), feed('2', 3, { deleted: true })], tidy: { ...fri, time: '08:00', phone: true, updatedAt: 3 } };
    for (const m of [mergeMeta(a, b), mergeMeta(b, a)]) {
      expect(m.tidy?.time).toBe('19:47');
      expect(m.feeds.find((f) => f.id === '1')?.name).toBe('1');
      expect(m.feeds.find((f) => f.id === '2')?.deleted).toBe(true);
    }
  });
});

describe('캘린더 기간', () => {
  it('언제나 월요일부터이고, 월 보기는 그달이 걸친 주만 보여 준다', () => {
    for (let m = 0; m < 36; m++) {
      const base = `${2026 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-15`;
      const d = calendarDays('month', base);
      expect(new Date(`${d[0]}T00:00`).getDay()).toBe(1);
      expect(d.length % 7).toBe(0);
      expect(d.slice(0, 7).some((x) => x.slice(0, 7) === base.slice(0, 7))).toBe(true);
      expect(d.slice(-7).some((x) => x.slice(0, 7) === base.slice(0, 7))).toBe(true);
      expect(new Set(d).size).toBe(d.length);
    }
    expect(calendarDays('month', '2027-02-10')).toHaveLength(28);
    expect(calendarDays(1, '2026-12-27')).toEqual(['21', '22', '23', '24', '25', '26', '27'].map((x) => `2026-12-${x}`));
    expect(calendarDays(3, '2026-12-28').at(-1)).toBe('2027-01-17');
  });
});

describe('구글 캘린더 구독', () => {
  const feed: Feed = { id: 'f', name: '', url: '', color: 'blue', updatedAt: 0 };
  const cal = (...ev: string[]) => ['BEGIN:VCALENDAR', 'X-WR-CALNAME:현장\\, 본사', 'BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'END:STANDARD', 'END:VTIMEZONE', ...ev, 'END:VCALENDAR'].join('\r\n');
  const ev = (...l: string[]) => ['BEGIN:VEVENT', ...l, 'END:VEVENT'].join('\r\n');
  const now = new Date(2026, 11, 24).getTime();
  const show = async (text: string, from: string, to: string) => (await feedEvents({ ...feed, id: String(Math.random()) }, slimIcs(text, now)!.text, from, to)).map((e) => `${e.date}${e.last === e.date ? '' : `~${e.last}`} ${e.time ?? '종일'} ${e.title}`).sort();

  it('비공개 주소만 받는다', () => {
    const ok = 'https://calendar.google.com/calendar/ical/me%40example.com/private-1/basic.ics';
    expect(feedUrl(` ${ok} `)).toEqual({ url: ok });
    expect(feedUrl('webcal://example.com/a.ics')).toEqual({ url: 'https://example.com/a.ics' });
    for (const bad of ['', '구글', 'http://example.com/a.ics', 'https://calendar.google.com/calendar/u/0/r', 'https://calendar.google.com/calendar/ical/me%40example.com/public/basic.ics']) expect(feedUrl(bad)).toHaveProperty('error');
  });
  it('이메일과 알람, 오래된 일정은 저장하지 않는다', () => {
    const s = slimIcs(cal(
      ev('UID:1', 'DTSTART:20261224T010000Z', 'DTEND:20261224T020000Z', 'SUMMARY:긴 제목이', '  이어진다', 'ORGANIZER:mailto:boss@example.com', 'ATTENDEE;CN=홍:mailto:hong@example.com', 'BEGIN:VALARM', 'TRIGGER:-PT10M', 'DESCRIPTION:알람', 'END:VALARM', 'X-GOOGLE-CONFERENCE:https://meet.example.com/x'),
      ev('UID:2', 'DTSTART;VALUE=DATE:20200101', 'SUMMARY:옛일')
    ), now)!;
    expect(s.name).toBe('현장, 본사');
    expect(s.text).toContain('SUMMARY:긴 제목이 이어진다');
    for (const no of ['example.com', 'VALARM', '알람', '옛일']) expect(s.text).not.toContain(no);
    expect(slimIcs('<html>로그인</html>', now)).toBeNull();
  });
  it('시간대, 종일, 되풀이, 하루만 바꾸거나 지운 날을 맞게 보여 준다', async () => {
    const text = cal(
      ev('UID:utc', 'DTSTART:20261224T230000Z', 'DTEND:20261225T000000Z', 'SUMMARY:세계시'),
      ev('UID:ny', 'DTSTART;TZID=America/New_York:20261224T200000', 'DTEND;TZID=America/New_York:20261224T210000', 'SUMMARY:뉴욕'),
      ev('UID:all', 'DTSTART;VALUE=DATE:20261230', 'DTEND;VALUE=DATE:20270102', 'SUMMARY:휴가'),
      ev('UID:w', 'DTSTART:20261201T000000Z', 'DTEND:20261201T010000Z', 'RRULE:FREQ=WEEKLY', 'EXDATE:20261215T000000Z', 'SUMMARY:주간'),
      ev('UID:w', 'RECURRENCE-ID:20261222T000000Z', 'DTSTART:20261223T050000Z', 'DTEND:20261223T060000Z', 'SUMMARY:주간(옮김)'),
      ev('UID:x', 'DTSTART:20261226T000000Z', 'DTEND:20261226T010000Z', 'STATUS:CANCELLED', 'SUMMARY:취소'),
      ev('UID:bad', 'DTSTART:20261226T000000Z', 'RRULE:FREQ=NEVER', 'SUMMARY:규칙 오류')
    );
    expect((await show(text, '2026-12-07', '2027-01-03')).filter((x) => !x.includes('오류'))).toEqual(shuffle([
      '2026-12-08 09:00 주간', '2026-12-23 14:00 주간(옮김)', '2026-12-25 08:00 세계시', '2026-12-25 10:00 뉴욕', '2026-12-29 09:00 주간', '2026-12-30~2027-01-01 종일 휴가'
    ]));
    // 다른 달을 볼 때도 옮긴 날이 겹치거나 빠지지 않는다
    expect(await show(text, '2027-01-04', '2027-01-10')).toEqual(['2027-01-05 09:00 주간']);
  });
});

describe('노트 사본', () => {
  it('첨부 파일을 새로 만들어 원본을 지워도 사본에 남는다', async () => {
    const n = await store.addNote({ title: '원본', color: 'green' });
    const a = await store.attach(n.id, new Blob(['내용'], { type: 'text/plain' }), '견적.txt');
    await store.setContent(n.id, { type: 'doc', content: [{ type: 'file', attrs: { attId: a.id } }] });
    const id = await store.duplicate(n.id);
    const c = store.getState().notes.find((x) => x.id === id)!;
    expect([c.title, c.color, c.attachments.length]).toEqual(['원본 (사본)', 'green', 1]);
    expect(c.attachments[0].id).not.toBe(a.id);
    expect(JSON.stringify(c.content)).toContain(c.attachments[0].id);
    expect(JSON.stringify(c.content)).not.toContain(a.id);
    await store.deleteForever([n.id]);
    expect(await (await store.readAttachment(c.attachments[0])).text()).toBe('내용');
  });
});
