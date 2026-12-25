import { describe, expect, it } from 'vitest';
import { cleanNote, editIcs, feedEvents, type EventEdit } from '../src/core/ics';
import { mergeMeta } from '../src/core/merge';
import { emptyMeta, type Feed, type Meta, type Preset } from '../src/core/model';
import { accountOf, alarmText, BELLS, FIRST, OWN, presetsOf, shownBy, unplaced } from '../src/core/phonecal';

process.env.TZ = 'Asia/Seoul';
const feed = (id: string, phone?: Feed['phone']): Feed => ({ id, name: id, url: phone ? '' : 'https://x.test/a.ics', color: 'blue', updatedAt: 1, ...(phone ? { phone } : {}) });
const work = feed('work', { owner: 'a@example.com', edit: true, account: 'a@example.com' });
const home = feed('home', { owner: 'b@example.com', edit: true });
const preset = (id: string, has: string[], updatedAt = 1, rank = 0): Preset => ({ id, name: id, has, rank, updatedAt });
const meta = (presets?: Preset[]): Meta => ({ ...emptyMeta(), feeds: [work, home], ...(presets ? { presets } : {}) });

describe('캘린더 프리셋', () => {
  it('만든 적이 없으면 지금 보이는 캘린더를 담은 것 하나가 있다', () => {
    expect(presetsOf(meta(), ['home']).map((p) => [p.id, p.has])).toEqual([[FIRST, [BELLS, OWN, 'work']]]);
    const on = shownBy(meta(), { calOff: ['home'], presetOff: [] });
    expect([on('work'), on('home'), on(BELLS)]).toEqual([true, false, true]);
    expect(shownBy(meta(), { calOff: [], presetOff: [FIRST] })('work')).toBe(false);
  });
  it('켠 프리셋 가운데 하나에라도 들었으면 보인다', () => {
    const m = meta([preset('p1', ['work', BELLS]), preset('p2', ['work', 'home'], 1, 1), { ...preset('p3', [OWN]), deleted: true }]);
    expect(presetsOf(m, ['work']).map((p) => p.id)).toEqual(['p1', 'p2']);
    const with2 = shownBy(m, { calOff: ['work'], presetOff: ['p1'] });
    expect([with2('work'), with2('home'), with2(BELLS), with2(OWN)]).toEqual([true, true, false, false]);
    expect(unplaced(m, [])).toEqual([OWN]);
  });
  it('두 기기에서 고친 프리셋을 합친다', () => {
    const a = meta([preset('p1', ['work'], 5), preset('p2', ['home'], 1)]);
    const b = meta([preset('p1', ['home'], 3), preset('p3', [OWN], 2)]);
    const got = mergeMeta(a, b);
    expect(got.presets!.map((p) => `${p.id}:${p.has}`).sort()).toEqual(['p1:work', 'p2:home', `p3:${OWN}`]);
  });
  it('계정마다 묶는다', () => {
    expect(accountOf(work)).toBe('a@example.com');
    expect(accountOf(home)).toBe('b@example.com');
    expect(accountOf(feed('h', { owner: 'ko.south_korea#holiday@group.v.calendar.google.com', edit: false }))).toBe('휴대폰의 다른 캘린더');
    expect(accountOf(feed('h', { owner: 'x', edit: true, account: '' }))).toBe('휴대폰에만 있는 캘린더');
    expect(accountOf(feed('u'))).toBe('비공개 주소로 보는 캘린더');
  });
});

describe('일정의 알림', () => {
  const cal = (...x: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:w', ...x, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const at = (s: string) => new Date(s).getTime();
  const TEXT = cal('DTSTART;TZID=Asia/Seoul:20261201T100000', 'DTEND;TZID=Asia/Seoul:20261201T110000', 'RRULE:FREQ=WEEKLY;BYDAY=TU', 'SUMMARY:주간 회의', 'X-JOURNAL-ALARM:10 1440');
  let n = 0;
  const read = (text: string) => feedEvents({ ...work, id: `a${n++}` }, text, '2026-12-01', '2026-12-31');
  const edit = (o: Partial<EventEdit>): EventEdit => ({ id: 'e1', at: 1, feed: 'work', op: 'set', scope: 'all', uid: 'w', ...o });
  const set = { title: '주간 회의', where: '', allDay: false, start: at('2026-12-08T10:00:00+09:00'), end: at('2026-12-08T11:00:00+09:00'), zone: 'Asia/Seoul', rrule: null };
  it('사본에 적힌 알림을 읽는다', async () => {
    expect((await read(TEXT)).map((e) => e.alarms)).toEqual(Array(5).fill([10, 1440]));
    expect((await read(cal('DTSTART;VALUE=DATE:20261201', 'SUMMARY:알림 없음')))[0].alarms).toBeUndefined();
  });
  it('이번만 바꿔도 나머지의 알림은 그대로다', async () => {
    const got = (await editIcs(TEXT, edit({ scope: 'one', begin: set.start, set: { ...set, alarms: [30] } })))!;
    const all = (await read(got.text)).sort((a, b) => a.start - b.start);
    expect(all.map((e) => e.alarms)).toEqual([[10, 1440], [30], [10, 1440], [10, 1440], [10, 1440]]);
    expect(got.edit.set!.alarms).toEqual([30]);
  });
  it('알림을 적지 않은 고치기는 걸려 있던 것을 지킨다', async () => {
    const got = (await editIcs(TEXT, edit({ scope: 'one', begin: set.start, set: { ...set, title: '옮긴 회의' } })))!;
    expect((await read(got.text)).find((e) => e.title === '옮긴 회의')!.alarms).toEqual([10, 1440]);
    const none = (await editIcs(TEXT, edit({ set: { ...set, rrule: 'FREQ=WEEKLY;BYDAY=TU', alarms: [] } })))!;
    expect((await read(none.text)).every((e) => !e.alarms?.length)).toBe(true);
  });
  it('하루 종일 일정의 알림은 며칠 전 몇 시인지로 적는다', () => {
    expect([420, 900, 2340, 9540, 0].map((x) => alarmText(x, true))).toEqual(['전날 17:00', '전날 09:00', '2일 전 09:00', '1주 전 09:00', '당일 00:00']);
    expect([0, 10, 60, 90, 1440, 10080].map((x) => alarmText(x, false))).toEqual(['시작할 때', '10분 전', '1시간 전', '1시간 30분 전', '1일 전', '1주 전']);
  });
});

describe('일정의 메모', () => {
  it('웹페이지 표기를 걷어 내되 꺾쇠로 묶은 주소는 남긴다', () => {
    expect(cleanNote('담당: 홍길동 <gildong@example.com><br>자료: <a href="https://example.com/x">도면</a>')).toBe('담당: 홍길동 <gildong@example.com>\n자료: 도면 https://example.com/x');
    expect(cleanNote('<p>첫 줄</p><p>둘째 줄</p><ul><li>하나</li><li>둘</li></ul>')).toBe('첫 줄\n둘째 줄\n- 하나\n- 둘');
    expect(cleanNote('a &lt; b &amp;&nbsp;c')).toBe('a < b & c');
    expect(cleanNote('<a href="https://example.com/">https://example.com/</a>')).toBe('https://example.com/');
    expect(cleanNote('')).toBeUndefined();
  });
});
