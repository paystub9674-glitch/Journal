import { describe, expect, it } from 'vitest';
import { newNote } from '../src/core/model';
import { whensIn, whensOf } from '../src/core/when';

// 2026-12-24는 목요일
const NOW = new Date('2026-12-24T09:40:00').getTime();
const fmt = (t: number) => { const d = new Date(t); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear() === 2026 ? '' : `${d.getFullYear()}-`}${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const first = (...lines: string[]) => { const w = whensIn(lines, NOW, NOW)[0]; return w ? fmt(w.at) : null; };

describe('본문에서 알림 시각 찾기', () => {
  it.each([
    ['내일 3시 본당 회의', '12-25 15:00'],
    ['내일 오전 10시 반 치과', '12-25 10:30'],
    ['내일 회의', '12-25 08:00'],
    ['모레까지 견적 제출', '12-26 08:00'],
    ['내일모레 저녁 7시 연습', '12-26 19:00'],
    ['글피 14:20 기차', '12-27 14:20'],
    ['오늘 오후 5시 20분 통화', '12-24 17:20'],
    ['오늘 전화하기', '12-24 18:00'],
    ['12/30까지 도면 검토', '12-30 08:00'],
    ['12월 30일(수) 오후 2시 현장', '12-30 14:00'],
    ['2027년 1월 5일 19:30 총회', '2027-01-05 19:30'],
    ['1/7(목) 10:00~11:30 점검', '2027-01-07 10:00'],
    ['화요일 오후 2시', '12-29 14:00'],
    ['목요일 오후 2시', '12-24 14:00'],
    ['다음 주 화요일 10시', '12-29 10:00'],
    ['다다음 주 월요일', '2027-01-04 08:00'],
    ['이번 주 토요일 저녁 6시', '12-26 18:00'],
    ['담주 금요일 회식', '2027-01-01 08:00'],
    ['이번 주말 등산', '12-26 08:00'],
    ['다음 달 5일 납부', '2027-01-05 08:00'],
    ['28일까지 입금', '12-28 08:00'],
    ['3일(일) 미사', '2027-01-03 08:00'],
    ['30분 뒤 약 먹기', '12-24 10:10'],
    ['두 시간 후 전화', '12-24 11:40'],
    ['3일 뒤 확인', '12-27 08:00'],
    ['일주일 뒤 재방문', '12-31 08:00'],
    ['오후 3시 회의', '12-24 15:00'],
    ['8시 기상', '12-25 08:00'],
    ['밤 12시 마감', '12-25 00:00'],
    ['자정까지 업로드', '12-25 00:00'],
    ['정오에 점심', '12-24 12:00'],
    ['저녁 7시 반 청년회', '12-24 19:30'],
    ['14:30 미팅', '12-24 14:30'],
    ['새벽 5시 출발', '12-25 05:00']
  ])('%s', (text, want) => expect(first(text)).toBe(want));

  it.each([
    '요한 3:16 묵상', '루카 12:30까지 읽기', '축척 1:50 도면', '사진 비율 16:09', '3시간 걸림', '3일 동안 여행', '서울시 중구', '시속 80', '견적 1,200,000원', '회의록 정리', '지난주 화요일 회의', '2026-12-01 회의', '전화 010-1234-5678', '2/3 정도 완료', '3시리즈 자동차', '내일도서관'
  ])('때를 나타내지 않는 말: %s', (text) => expect(first(text)).toBe(null));

  it('여러 때가 있으면 앞으로 올 가장 가까운 것', () => {
    expect(first('12/30 견적', '내일 4시 통화', '다음 주 월요일')).toBe('12-25 16:00');
    expect(whensIn(['12/30 견적', '내일 4시 통화'], NOW, NOW).map((w) => w.text)).toEqual(['내일 4시', '12/30']);
  });
  it('제목에 날짜, 본문에 시각을 나눠 적으면 이어 읽는다', () => {
    expect(first('내일 회의', '3시 본당 회의실')).toBe('12-25 15:00');
    expect(whensIn(['내일 회의', '3시 본당 회의실'], NOW, NOW)).toHaveLength(1);
  });
  it('쓴 날을 기준으로 세고 지난 것은 뺀다', () => {
    const wrote = new Date('2026-12-20T10:00:00').getTime();
    expect(whensIn(['내일 3시'], wrote, NOW)).toEqual([]);
    expect(fmt(whensIn(['다음 주 금요일'], wrote, NOW)[0].at)).toBe('12-25 08:00');
  });
  it('체크한 항목, 가계부, 지운 메모는 보지 않는다', () => {
    const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
    const note = (x: object) => newNote({ editedAt: NOW, ...x });
    const task = (checked: boolean) => ({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked }, content: [p('내일 3시 통화')] }] }] });
    expect(whensOf(note({ content: task(false) }), NOW)).toHaveLength(1);
    expect(whensOf(note({ content: task(true) }), NOW)).toHaveLength(0);
    expect(whensOf(note({ title: '내일 3시', trashed: true }), NOW)).toHaveLength(0);
  });
});
