import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { newNote, type Note } from '../src/core/model';
import { findTwins, keepAll, loadOk, onlyHere, pickKeep, sameUrl } from '../src/core/twins';

const text = (s: string) => ({ type: 'doc', content: s.split('\n').map((t) => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })) });
let at = 1000;
const note = (title: string, s: string, p: Partial<Note> = {}) => newNote({ title, content: text(s), text: s, editedAt: --at, ...p });
const show = async (notes: Note[], ok = new Set<string>()) => (await findTwins(notes, ok)).map((g) => [g.same, g.notes.map((n) => n.title), g.why]);
const LONG = '준공 전 점검에서 확인할 것. 방화문 자동 폐쇄 장치와 유도등의 점등 상태를 층마다 확인하고 사진으로 남긴다. 기계실 배수 펌프는 두 대 모두 자동으로 돌려 본다.';

describe('중복 메모', () => {
  it('글과 첨부가 같으면 중복이다. 겹친 수정본과 복사본의 이름은 빼고 견준다', async () => {
    expect(await show([note('회의', '세 시에 모임'), note('회의 (겹친 수정본)', '세 시에  모임.'), note('회의의 복사본', '세 시에 모임'), note('다른 것', '네 시')])).toEqual([[true, ['회의', '회의 (겹친 수정본)', '회의의 복사본'], ['글과 첨부가 같습니다']]]);
  });
  it('본문만 같거나 첨부가 다르면 의심이다', async () => {
    const f = { id: 'a', name: '도면.pdf', mime: 'application/pdf', size: 10 };
    expect(await show([note('가', '같은 본문을 담은 메모'), note('나', '같은 본문을 담은 메모')])).toEqual([[false, ['가', '나'], ['본문이 같고 제목이 다릅니다']]]);
    expect(await show([note('가', '같은 본문을 담은 메모', { attachments: [f] }), note('가', '같은 본문을 담은 메모')])).toEqual([[false, ['가', '가'], ['글이 같고 첨부가 다릅니다']]]);
  });
  it('주소를 모아 둔 메모는 같은 주소면 의심하고, 긴 글 속의 주소는 견주지 않는다', async () => {
    expect(await show([note('기사', 'https://www.example.com/a/?utm_source=x'), note('', '읽을 것 https://example.com/a')])).toEqual([[false, ['기사', ''], ['같은 주소가 들어 있습니다']]]);
    expect(await show([note('가', `${LONG}${LONG} https://example.com/a`), note('나', 'https://example.com/a')])).toEqual([]);
    expect(sameUrl('https://m.example.com/b?id=3&fbclid=9#top')).toBe('example.com/b?id=3');
  });
  it('90% 넘게 비슷하거나 한쪽이 다른 쪽에 들어 있으면 의심이다', async () => {
    const [r] = await show([note('점검', LONG), note('점검', LONG.replace('두 대 모두', '모두'))]);
    expect([r[0], r[2]]).toEqual([false, [expect.stringMatching(/^글이 9\d% 비슷합니다$/)]]);
    expect(await show([note('', `앞에 다른 이야기를 길게 적었다. 협의한 날짜와 참석한 사람, 다음에 할 일을 여기에 모두 적는다.\n${LONG}\n뒤에도 다른 이야기를 적었다. 예산과 일정은 다음 주에 다시 이야기한다.`), note('', LONG)])).toEqual([[false, ['', ''], ['한쪽 글이 다른 쪽에 들어 있습니다']]]);
    // 틀만 같은 메모
    expect(await show([note('4월 회의', '날짜: 4월 2일\n참석: 가, 나\n내용: 배관 교체 일정을 정했다'), note('5월 회의', '날짜: 5월 9일\n참석: 다, 라\n내용: 외벽 균열을 조사하기로 했다')])).toEqual([]);
  });
  it('잠겨진 메모, Deleted에 있는 메모, 빈 메모는 보지 않는다', async () => {
    expect(await show([note('가', '같은 글', { locked: true }), note('가', '같은 글', { trashed: true }), note('가', '같은 글'), note('', ''), note('', '')])).toEqual([]);
  });
  it('모두 남기기로 한 짝은 다시 보여 주지 않고, 새로 생긴 짝은 보여 준다', async () => {
    const l = [note('가', '같은 글을 적었다'), note('가', '같은 글을 적었다')];
    await keepAll(l.map((n) => n.id));
    expect(await show(l, await loadOk())).toEqual([]);
    expect((await show([...l, note('가', '같은 글을 적었다')], await loadOk()))[0][1]).toHaveLength(3);
  });
  it('다른 메모에 없는 줄을 짚고, 남길 것은 정리해 둔 쪽을 고른다', () => {
    const [a, b] = [note('가', '하나\n둘'), note('가', '하나\n셋', { reminder: { start: 1, at: 1, repeat: 'none' } })];
    expect([...onlyHere(b, [a])]).toEqual(['셋']);
    expect([pickKeep([a, b]), pickKeep([note('가 (겹친 수정본)', '', { pinned: true }), a])]).toEqual([b.id, a.id]);
  });
  it('메모가 2,000개여도 몇 초 안에 찾는다', async () => {
    const words = '배관 점검 회의 예산 일정 도면 펌프 균열 외벽 방수 전기 소방 승인 검토 보고 협의 교체 철거 자재 납품'.split(' ');
    let s = 7;
    const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; };
    const w = () => words[next() % words.length] + (next() % 97);
    const l = Array.from({ length: 2000 }, (_, i) => note(`메모 ${i}`, Array.from({ length: 120 }, w).join(' ')));
    l.push(note('메모 7', l[7].text.replace(/ \S+$/, '')));
    const t = performance.now();
    const r = await findTwins(l, new Set());
    expect(r.map((g) => g.notes.map((n) => n.title))).toEqual([['메모 7', '메모 7']]);
    expect(performance.now() - t).toBeLessThan(10_000);
  }, 30_000);
});
