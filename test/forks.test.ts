import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { assemble, chosenOf, compare, copyTitle, firstTake, forksOf, marked, matchUp, piecesOf, plainTitle, type Row, type Take } from '../src/core/forks';
import { mergeNote } from '../src/core/merge';
import { docText, newNote, PAPER, type Attachment, type Note } from '../src/core/model';
import { fixNote } from '../src/core/shape';

const p = (t: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t, ...(marks ? { marks } : {}) }] } : {}) });
const li = (t: string): JSONContent => ({ type: 'listItem', content: [p(t)] });
const ul = (...t: string[]): JSONContent => ({ type: 'bulletList', content: t.map(li) });
const doc = (...c: JSONContent[]): JSONContent => ({ type: 'doc', content: c });
const side = (content: JSONContent, attachments: Attachment[] = []) => ({ content, attachments });
const rowsOf = (a: JSONContent, b: JSONContent) => compare(piecesOf(side(a)), piecesOf(side(b)));
const all = (rows: Row[], take: Take) => assemble(chosenOf(rows, rows.map(() => take)));
const sketch = (rows: Row[]) => rows.map((r) => (r.same ? `=${r.a!.text}` : `${r.a ? r.a.text : '·'}|${r.b ? r.b.text : '·'}`));
const note = (n: Partial<Note>) => { const x = newNote(n); return { ...x, text: x.text || docText(x.content) }; };

describe('겹친 글의 짝 찾기', () => {
  it('어느 메모의 사본인지 적힌 대로 찾는다. 제목을 바꾸어도 된다', () => {
    const a = note({ id: 'a', title: '새 제목' });
    const c = note({ id: 'c', title: copyTitle('옛 제목'), copyOf: 'a' });
    expect(forksOf([a, c]).map((f) => [f.note.id, f.copy.id])).toEqual([['a', 'c']]);
  });
  it('둘 다 남기기로 했거나, 한쪽이 Deleted에 있거나, 원래 메모가 없으면 찾지 않는다', () => {
    const a = note({ id: 'a', title: '회의' });
    const c = note({ id: 'c', title: copyTitle('회의'), copyOf: 'a' });
    expect(forksOf([a, { ...c, copyOf: '' }])).toEqual([]);
    expect(forksOf([a, { ...c, trashed: true }])).toEqual([]);
    expect(forksOf([{ ...a, trashed: true }, c])).toEqual([]);
    expect(forksOf([c])).toEqual([]);
  });
  it('예전 판이 남긴 사본은 제목으로 찾고, 제목이 같은 메모가 여럿이면 글이 더 닮은 쪽을 고른다', () => {
    const c = note({ id: 'c', title: copyTitle('회의'), content: doc(p('안건'), p('장소'), p('시간')) });
    const [x, y] = [note({ id: 'x', title: '회의', content: doc(p('다른 글')) }), note({ id: 'y', title: '회의', content: doc(p('안건'), p('장소')) })];
    expect(forksOf([x, y, c]).map((f) => f.note.id)).toEqual(['y']);
    expect(forksOf([x, c]).map((f) => f.note.id)).toEqual(['x']);
  });
  it('제목 없는 메모의 사본은 같은 줄이 있을 때만 짝을 짓는다', () => {
    const c = note({ id: 'c', title: copyTitle(''), content: doc(p('우유'), p('달걀')) });
    expect(forksOf([note({ id: 'x', content: doc(p('전혀 다른 글')) }), c])).toEqual([]);
    expect(forksOf([note({ id: 'x', content: doc(p('전혀 다른 글')) }), note({ id: 'y', content: doc(p('우유')) }), c]).map((f) => f.note.id)).toEqual(['y']);
  });
  it('사본에 붙인 말만 떼고 원래 제목은 그대로 둔다', () => {
    expect([plainTitle(copyTitle('회의 ')), plainTitle(copyTitle('')), plainTitle('회의 '), plainTitle(copyTitle(copyTitle('회의')))]).toEqual(['회의', '', '회의 ', '회의']);
  });
  it('짝을 적어 둔 것은 받은 메모를 살필 때와 합칠 때 잃지 않는다', () => {
    const c = note({ id: 'c', title: copyTitle('회의'), copyOf: 'a' });
    expect(fixNote(JSON.parse(JSON.stringify(c))).copyOf).toBe('a');
    const kept = { ...c, copyOf: '', updatedAt: c.updatedAt + 1 };
    // 한 기기에서 둘 다 남기기로 한 것이 다른 기기에서 고친 것과 함께 남는다
    expect(mergeNote(c, kept, { ...c, pinned: true, updatedAt: c.updatedAt + 2 }).note).toMatchObject({ copyOf: '', pinned: true });
    const old = { ...c, copyOf: undefined };
    expect(mergeNote(old, { ...old, copyOf: '', updatedAt: old.updatedAt + 1 }, { ...old, pinned: true, updatedAt: old.updatedAt + 2 }).note.copyOf).toBe('');
  });
});

describe('줄마다 견주기', () => {
  it('같은 줄, 고친 줄, 한쪽에만 있는 줄을 가린다', () => {
    const rows = rowsOf(doc(p('오전 회의는 10시에 시작합니다'), p('장소: 3층'), p('끝')), doc(p('오전 회의는 11시에 시작합니다'), p('장소: 3층'), p('준비물: 노트북'), p('끝')));
    expect(sketch(rows)).toEqual(['오전 회의는 10시에 시작합니다|오전 회의는 11시에 시작합니다', '=장소: 3층', '·|준비물: 노트북', '=끝']);
    expect(rows.map(firstTake)).toEqual([{ a: true, b: false }, { a: true, b: false }, { a: false, b: true }, { a: true, b: false }]);
    expect(docText(assemble(chosenOf(rows, rows.map(firstTake))))).toBe('오전 회의는 10시에 시작합니다\n장소: 3층\n준비물: 노트북\n끝');
  });
  it('목록은 항목마다 견주고, 고른 항목을 한 목록으로 엮는다', () => {
    const [a, b] = [doc(p('살 것'), ul('우유', '달걀')), doc(p('살 것'), ul('우유', '두부', '달걀'), p('마트에서'))];
    const rows = rowsOf(a, b);
    expect(sketch(rows)).toEqual(['=살 것', '=우유', '·|두부', '=달걀', '·|마트에서']);
    expect(all(rows, { a: true, b: true })).toEqual(b);
    expect(all(rows, { a: true, b: false })).toEqual(a);
  });
  it('양쪽 목록의 첫 항목을 함께 남겨도 목록은 하나다', () => {
    const rows = rowsOf(doc(ul('가나다라', '끝')), doc(ul('마바사아', '끝')));
    expect(all(rows, { a: true, b: true })).toEqual(doc(ul('가나다라', '마바사아', '끝')));
  });
  it('이어진 두 목록을 하나로 합치지 않는다', () => {
    const a = doc(ul('가', '나'), ul('다'));
    expect(all(rowsOf(a, doc(ul('가', '나'), ul('다'), p('라'))), { a: true, b: false })).toEqual(a);
  });
  it('체크한 것, 굵게 한 것, 필기를 고친 것은 다른 줄이다', () => {
    const task = (checked: boolean): JSONContent => doc({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked }, content: [p('빨래')] }] });
    expect(rowsOf(task(false), task(true)).map((r) => [r.same, r.a?.mark, r.b?.mark])).toEqual([[false, '☐', '☑']]);
    expect(rowsOf(doc(p('글')), doc(p('글', [{ type: 'bold' }]))).map((r) => [r.same, !!r.a, !!r.b])).toEqual([[false, true, true]]);
    const s = doc({ type: 'sheet', attrs: { attId: 'x.paper', name: '' } });
    const at = (ink: string): Attachment[] => [{ id: 'x.paper', name: '스케치', mime: PAPER, size: 0, ink }];
    expect(compare(piecesOf(side(s, at('1.ink'))), piecesOf(side(s, at('2.ink')))).map((r) => [r.same, !!r.a, !!r.b])).toEqual([[false, true, true]]);
    expect(compare(piecesOf(side(s, at('1.ink'))), piecesOf(side(s, at('1.ink')))).map((r) => r.same)).toEqual([true]);
  });
  it('비어 있는 속성이나 끝의 빈 줄은 다른 것으로 보지 않는다', () => {
    expect(rowsOf(doc({ ...p('글'), attrs: { textAlign: null } }), doc(p('글'), p(''), p(''))).map((r) => r.same)).toEqual([true]);
  });
  it('바뀐 낱말에만 표시한다', () => {
    const { a, b } = marked('오전 회의는 10시에 시작', '오전 회의는 11시에 다시 시작');
    expect(a.filter((x) => x[1]).map((x) => x[0].trim())).toEqual(['10시에']);
    expect(b.filter((x) => x[1]).map((x) => x[0].trim())).toEqual(['11시에 다시']);
    expect([a, b].map((l) => l.map((x) => x[0]).join(''))).toEqual(['오전 회의는 10시에 시작', '오전 회의는 11시에 다시 시작']);
  });
  it('한쪽만 고르면 언제나 그쪽 글이 그대로 나온다(무작위 300번)', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const make = () => {
      const out: JSONContent[] = [];
      for (let i = rnd(9); i > 0; i--) out.push(rnd(3) ? p(`${'가나다라마'[rnd(5)]} 줄 ${rnd(4)}`) : ul(...Array.from({ length: 1 + rnd(4) }, () => `항목 ${rnd(5)}`)));
      return doc(...(out.length ? out : [p('하나')]));
    };
    for (let k = 0; k < 300; k++) {
      const [a, b] = [make(), make()];
      const rows = rowsOf(a, b);
      const flat = (d: JSONContent) => piecesOf(side(d)).map((x) => x.key);
      expect(flat(all(rows, { a: true, b: false }))).toEqual(flat(a));
      expect(flat(all(rows, { a: false, b: true }))).toEqual(flat(b));
      // 둘 다 고르면 어느 쪽 줄도 빠지지 않는다
      const both = flat(all(rows, { a: true, b: true }));
      for (const x of [...flat(a), ...flat(b)]) expect(both).toContain(x);
    }
  });
  it('아주 긴 글도 곧 견준다', () => {
    const lines = Array.from({ length: 6000 }, (_, i) => `줄 ${i} ${(i * 7919) % 1000}`);
    const other = lines.flatMap((l, i) => (i % 500 === 250 ? [] : i % 700 === 3 ? [`${l} 고침`, '새 줄'] : [l]));
    const t = performance.now();
    const pairs = matchUp([...lines, '처음과 끝이 다름 가'], ['맨 앞에 넣음', ...other]);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(pairs.length).toBe(lines.length - 12 - 9);
    expect(pairs.every(([, j], i) => i === 0 || j > pairs[i - 1][1])).toBe(true);
  });
});
