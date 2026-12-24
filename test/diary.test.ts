import { describe, expect, it } from 'vitest';
import { askText, askUrl, claudeFiles, parseOrders } from '../src/core/claude';
import { categories, diaryOf, guessCategory, ledgerCsv, ledgerTitle, monthLedger, MOVED, newDiary, totals } from '../src/core/diary';
import { extend, markdownDoc, rewrite } from '../src/core/fromMarkdown';
import { docMarkdown } from '../src/core/markdown';
import { docText, emptyMeta, newNote, placeOf, type Ledger, type Note } from '../src/core/model';

const at = new Date('2026-12-24T12:00:00+09:00').getTime();
const note = (p: Partial<Note>, body = '') => { const content = markdownDoc(body); return newNote({ content, text: docText(content), createdAt: at, editedAt: at, updatedAt: at, ...p }); };
let n = 0;
const paid = (l: Partial<Ledger>, p: Partial<Note> = {}) => note({ id: `pay${++n}`, archived: true, ledger: { date: '2026-12-24', kind: 'out', amount: 1000, shop: '가게', ...l }, ...p });

describe('일기', () => {
  it('하루에 하나이고, 지운 일기 자리에는 새로 쓴다', () => {
    const first = note(newDiary([], '2026-12-24'));
    expect(first).toMatchObject({ id: 'diary-2026-12-24', diary: '2026-12-24' });
    expect(diaryOf([first], '2026-12-24')).toBe(first);
    const gone = { ...first, trashed: true };
    expect(diaryOf([gone], '2026-12-24')).toBeUndefined();
    expect(newDiary([gone], '2026-12-24').id).toBe('diary-2026-12-24-2');
    expect(placeOf(first)).toBe('diary');
  });
});

describe('가계부', () => {
  it('달마다 모아 더하고, 취소는 빼고, 내 계좌끼리 옮긴 돈과 외화는 따로 둔다', () => {
    const all = [
      paid({ amount: 5000, shop: '스타벅스' }), paid({ amount: 12000, shop: '김밥천국', time: '12:10' }), paid({ amount: 2000, shop: '김밥천국', kind: 'cancel' }),
      paid({ amount: 300000, shop: '홍길동', category: MOVED }), paid({ amount: 12.99, cur: 'USD', shop: 'NETFLIX.COM' }), paid({ amount: 2_000_000, kind: 'in', shop: '급여' }),
      paid({ date: '2026-11-30' }), paid({}, { trashed: true })
    ];
    const list = monthLedger(all, '2026-12');
    expect(list).toHaveLength(6);
    expect(list[0].ledger.shop).toBe('김밥천국');
    expect(totals(list, categories(all))).toEqual({ out: 15000, in: 2_000_000, by: [['식비', 10000], ['카페·간식', 5000]], foreign: [['USD', 12.99]] });
  });
  it('고친 분류를 같은 가게의 다른 내역에도 쓴다', () => {
    const all = [paid({ shop: '(주)동네상회' }), paid({ shop: '동네상회', category: '장보기' })];
    expect(categories(all)(all[0].ledger!)).toBe('장보기');
    expect(guessCategory({ kind: 'out', shop: '모르는 곳' })).toBe('기타');
    expect(guessCategory({ kind: 'out', shop: '김철수', transfer: true })).toBe('이체');
  });
  it('엑셀이 수식으로 읽을 글은 글로 내보낸다', () => {
    const csv = ledgerCsv([paid({ shop: '=HYPERLINK("http://x")', kind: 'cancel' })], () => '기타');
    expect(csv.startsWith('\ufeff날짜,')).toBe(true);
    expect(csv).toContain(`-1000,KRW,"'=HYPERLINK(""http://x"")"`);
  });
  it('제목은 휴대폰이 만드는 것과 같다', () => {
    // HeardTest.java의 titleOf와 짝이다
    expect(ledgerTitle({ date: '', kind: 'cancel', amount: 5000, shop: '스타벅스' })).toBe('스타벅스 취소 5,000원');
    expect(ledgerTitle({ date: '', kind: 'out', amount: 7000, shop: '' })).toBe('지출 7,000원');
    expect(ledgerTitle({ date: '', kind: 'out', amount: 12.9, cur: 'USD', shop: 'NETFLIX.COM' })).toBe('NETFLIX.COM USD 12.90');
  });
});

describe('마크다운을 본문으로', () => {
  it('목록, 할 일, 표를 만들고 이상한 주소는 글로만 둔다', () => {
    const d = markdownDoc('# 제목\n\n- [x] 끝냄\n- [ ] 아직\n- 보통\n\n1. 하나\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n\n[누름](javascript:alert(1)) [집](https://a.com)');
    expect(d.content!.map((b) => b.type)).toEqual(['heading', 'taskList', 'bulletList', 'orderedList', 'table', 'paragraph']);
    expect(d.content![1].content!.map((i) => i.attrs!.checked)).toEqual([true, false]);
    expect(JSON.stringify(d)).not.toContain('javascript');
    expect(JSON.stringify(d)).toContain('https://a.com');
    expect(docText(d)).toContain('누름');
  });
  it('고쳐도 그대로인 문단의 서식과 사진을 잃지 않는다', () => {
    const color = { type: 'paragraph', content: [{ type: 'text', text: '빨간 글', marks: [{ type: 'textStyle', attrs: { color: 'red' } }] }] };
    const photo = { type: 'photo', attrs: { attId: 'p1' } };
    const old = { type: 'doc', content: [color, photo, { type: 'paragraph', content: [{ type: 'text', text: '옛 글' }] }] };
    const now = rewrite(old, '빨간 글\n\n새 글');
    expect(now.content![0]).toBe(color);
    expect(now.content!.at(-1)).toBe(photo);
    expect(docText(now)).toContain('새 글');
    expect(docText(now)).not.toContain('옛 글');
    // 사진 자리를 그대로 두면 제자리에 남는다
    expect(rewrite(old, docMarkdown(old).replace('옛 글', '고친 글')).content!.map((b) => b.type)).toEqual(['paragraph', 'photo', 'paragraph']);
    expect(docText(extend(old, '- 덧붙임'))).toMatch(/옛 글[\s\S]*덧붙임/);
  });
});

describe('Claude가 읽을 자료', () => {
  const all = [note({ id: 'a', title: '견적 | 회의' }, '도면 3장'), note({ id: 'b', title: '비밀', locked: true, text: '금고 번호', content: null }), note({ id: 'c', title: '버린 것', trashed: true }, '버린 글'), paid({ shop: '김밥천국', amount: 12000 }, { id: 'pay' })];
  const files = claudeFiles(all, emptyMeta());
  const text = [...files.values()].join('\n');
  it('잠근 노트와 지운 노트는 넣지 않는다', () => {
    expect(text).toContain('도면 3장');
    for (const s of ['비밀', '금고 번호', '버린']) expect(text).not.toContain(s);
    expect(files.get('목록.md')).toContain('견적 / 회의 | a | 노트/2026-12.md | Inbox');
  });
  it('가계부는 달별로 합계와 함께 넣는다', () => {
    expect(files.get('가계부/2026-12.md')).toMatch(/지출 12,000원[\s\S]*김밥천국/);
    expect(files.get('노트/2026-12.md')).not.toContain('김밥천국');
  });
  it('같은 노트에서는 차례가 달라도 같은 글이 나온다', () => {
    expect([...claudeFiles([...all].reverse(), emptyMeta())].sort()).toEqual([...files].sort());
  });
  it('잠근 노트는 질문에도 적지 않는다', () => {
    const q = askText('이번 주에 할 일은?', all);
    expect(q).toContain('[a]');
    expect(q).not.toContain('비밀');
    expect(decodeURIComponent(askUrl(q, false).split('q=')[1])).toBe(q);
  });
});

describe('Claude가 시킨 일', () => {
  it('설명이나 코드 칸에 싸여 있어도 읽는다', () => {
    for (const t of ['{"지시":[{"일":"보관","노트":"a"}]}', '했습니다.\n```json\n{"지시":[{"일":"보관","노트":["a"]}]}\n```\n끝', '{"일":"보관","노트":"a"}'])
      expect(parseOrders(t)).toEqual({ orders: [{ do: 'archive', notes: ['a'], why: undefined }], bad: [] });
  });
  it('알아듣지 못한 것은 버리지 않고 알린다', () => {
    const { orders, bad } = parseOrders(JSON.stringify({ 지시: [{ 일: '송금', 노트: 'a' }, { 일: '알림', 노트: 'a', 시각: '언젠가' }, { 일: '지우기' }, { 일: '가계부', 날짜: '2026-12-24', 금액: '12,000원', 내용: '점심' }] }));
    expect(bad).toHaveLength(3);
    expect(orders).toMatchObject([{ do: 'ledger', ledger: { amount: 12000, kind: 'out', shop: '점심' } }]);
    expect(parseOrders('아무 글').bad).toHaveLength(1);
  });
});
