import { describe, expect, it } from 'vitest';
import { mergeHand, prune, sameHand, type Sample } from '../src/core/hand';
import { keepFixed, mergeNote } from '../src/core/merge';
import { lineText, newNote, type Attachment, type Derived, type InkLine } from '../src/core/model';
import { inkLines, type Stroke } from '../src/sheet/ink';
import { inkSheets, readRows, rowsOf } from '../src/sheet/learn';
import { lessons, shapeOf, split, teacher, unlike } from '../src/sheet/teach';
import { writer } from './hangul.mjs';

const w = writer(7);
/** 앞이 맞는 글, 뒤가 인식기가 잘못 읽은 글 */
const PAIRS = [['회의실', '회의심'], ['가구', '기구'], ['배치', '배지'], ['도면', '도연'], ['견적', '건적'], ['천장', '전장'], ['설비', '실비'], ['조명', '초명'], ['석고', '식고'], ['바닥', '비닥'], ['스프링클러', '스프링콜러'], ['영수증', '영수중'], ['추문', '주문'], ['청소', '정소']];
const teach = (write: typeof w, text: string, read: string, seed = 1) => lessons(write(text, { seed }), read, text, seed);

describe('글씨 모양', () => {
  it('같은 글씨는 크기와 자리가 달라도 닮았고, 다른 글씨는 닮지 않았다', () => {
    const a = shapeOf(w('회의실', { seed: 1 }));
    expect(unlike(a, shapeOf(w('회의실', { seed: 2, size: 140, x: 500, y: 900 })))).toBeLessThan(0.08);
    expect(unlike(a, shapeOf(w('회의실', { seed: 1 })))).toBeLessThan(1e-6);
    expect(unlike(a, shapeOf(w('영수증', { seed: 2 })))).toBeGreaterThan(0.15);
  });
  it('점 하나짜리와 납작한 획도 다룬다', () => {
    const dot = [{ p: [5, 5, 0.5] }];
    const dash = [{ p: [0, 5, 0.5, 90, 5, 0.5] }];
    expect(shapeOf(dot).flat().every(Number.isFinite)).toBe(true);
    expect(shapeOf(dash).flat().every(Number.isFinite)).toBe(true);
    expect(unlike(shapeOf(dash), shapeOf(dash))).toBe(0);
  });
});

describe('낱말로 나누기', () => {
  it('띄어 쓴 자리에서 나눈다', () => {
    const line = w('현장 가구 배치 확인', { seed: 3 });
    const n = ['현장', '가구', '배치', '확인'].map((t) => w(t, { seed: 3 }).length);
    expect(split(line, 4)!.map((x) => x.length)).toEqual(n);
    expect(split(line.slice(0, 1), 3)).toBeNull();
  });
  it('띄어쓰기를 잘못 읽은 줄에서도 짝을 맞춰 배운다', () => {
    const line = w('현장 회의실 확인', { seed: 4 });
    const pick = (l: Sample[]) => l.map((s) => [s.read, s.text]);
    expect(pick(lessons(line, '현장 회의 심 확인', '현장 회의실 확인'))).toEqual([['현장', '현장'], ['회의 심', '회의실'], ['확인', '확인']]);
    expect(pick(lessons(line, '현장회의심 확인', '현장 회의실 확인')).at(-1)).toEqual(['확인', '확인']);
    expect(pick(lessons(line, '', '현장 회의실 확인'))).toEqual([['', '현장'], ['', '회의실'], ['', '확인']]);
  });
});

describe('배운 대로 고치기', () => {
  it('한 번 고쳐 준 낱말은 다음에 똑같이 틀려도 바로 읽는다', () => {
    let [again, good] = [0, 0];
    for (const seed of [11, 12, 13]) {
      const me = writer(seed);
      const T = teacher(PAIRS.flatMap(([text, read]) => teach(me, text, read)));
      for (const [text, read] of PAIRS) {
        if (T.fix(me(text, { seed: 5 }), [read]) === text) again++;
        if (T.fix(me(text, { seed: 6 }), [text]) === text) good++;
      }
    }
    const all = PAIRS.length * 3;
    expect(again).toBeGreaterThanOrEqual(all * 0.95);
    expect(good).toBe(all);
  });
  it('배우지 않은 글씨는 건드리지 않는다', () => {
    const T = teacher(PAIRS.flatMap(([text, read]) => teach(w, text, read)));
    for (const t of ['콘센트', '벽지', '타일 줄눈', '목공', '현관문', '유리', '방화문', '김대리 통화']) expect(T.fix(w(t, { seed: 5 }), [t])).toBe(t);
  });
  it('자판으로 친 적이 있는 낱말로 읽혔으면 웬만해서는 바꾸지 않는다', () => {
    const T = teacher(teach(w, '가구', '기구'), (x) => x === '기구');
    expect(T.fix(w('기구', { seed: 5, wobble: 0.06 }), ['기구'])).toBe('기구');
  });
  it('다른 후보에 배운 낱말이 있으면 고른다', () => {
    const T = teacher(teach(w, '석고보드', '석고브드'));
    const other = writer(99);
    expect(T.fix(other('석고보드', { seed: 1 }), ['식고보드', '석고보드'])).toBe('석고보드');
    expect(T.fix(other('석고보드', { seed: 1 }), ['식고보드', '식고보트'])).toBe('식고보드');
  });
  it('글 속의 낱말만 바꾸고 띄어쓰기와 문장 부호는 둔다', () => {
    const T = teacher(teach(w, '회의실', '회의심'));
    expect(T.fix(w('현장 회의실 확인', { seed: 5 }), ['현장 (회의심), 확인'])).toBe('현장 (회의실), 확인');
    expect(T.fix(w('현장 회의실 확인', { seed: 5 }), ['현장 회의 심 확인'])).toBe('현장 회의 심 확인');
    const S = teacher(lessons(w('회의실', { seed: 1 }), '회의 심', '회의실'));
    expect(S.fix(w('현장 회의실 확인', { seed: 5 }), ['현장 회의 심 확인'])).toBe('현장 회의실 확인');
  });
  it('같은 것을 두 번 고쳤으면 조사가 붙어도 고친다', () => {
    const T = teacher([...teach(w, '견적을', '건적을', 1), ...teach(w, '견적이', '건적이', 2)]);
    expect(T.fix(writer(99)('견적은', { seed: 1 }), ['건적은'])).toBe('견적은');
    expect(teacher(teach(w, '견적을', '건적을')).fix(writer(99)('견적은', { seed: 1 }), ['건적은'])).toBe('건적은');
  });
  it('숫자는 전에 똑같이 틀린 것이 아니면 바꾸지 않는다', () => {
    const shape = (n: number): Stroke[] => [{ id: 'a', t: 'pen', c: '#000', w: 2, at: 0, ms: 9, p: Array.from({ length: 30 }, (_, i) => [i * 2, 40 + Math.sin(i / 4 + n * 0.01) * 30, 0.5]).flat() }];
    const T = teacher(lessons(shape(0), '3층', '4층'));
    expect(T.fix(shape(1), ['3층'])).toBe('4층');
    expect(T.fix(shape(1), ['8층'])).toBe('8층');
  });
  it('잘못 가르쳤으면 되돌려 고치는 것으로 바로잡는다', () => {
    const ink = w('기구', { seed: 1 });
    const wrong = lessons(ink, '기구', '가구', 1);
    expect(teacher(wrong).fix(ink, ['기구'])).toBe('가구');
    const { samples } = prune({ samples: [...wrong, ...lessons(ink, '기구', '기구', 2)], cleared: 0 });
    expect(samples.map((s) => s.text)).toEqual(['기구']);
    expect(teacher(samples).fix(w('기구', { seed: 2 }), ['기구'])).toBe('기구');
  });
  it('배운 것이 많아도 오래 걸리지 않는다', () => {
    const many = Array.from({ length: 28 }, (_, i) => PAIRS.flatMap(([text, read]) => teach(writer(200 + i), text, read))).flat();
    const T = teacher(many);
    const line = w('현장 가구 배치 확인', { seed: 5 });
    T.fix(line, ['현장 기구 배치 확인']);
    // 다른 일로 컴퓨터가 바쁠 때 재도 맞도록 가장 빠른 것을 본다
    const took = Array.from({ length: 5 }, () => { const t0 = performance.now(); T.fix(line, ['현장 기구 배치 확인']); return performance.now() - t0; });
    expect(Math.min(...took)).toBeLessThan(150);
  });
});

describe('배운 것 합치기', () => {
  const s = (id: string, at: number, text = id): Sample => ({ id, at, text, read: '', shape: [[0, 0]] });
  it('두 기기에서 배운 것을 모두 남기고, 지운 것은 되살아나지 않는다', () => {
    const a = { samples: [s('가', 10), s('나', 20)], cleared: 0 };
    const b = { samples: [s('다', 15), s('나', 20)], cleared: 12 };
    expect(mergeHand(a, b)).toEqual({ samples: [s('나', 20), s('다', 15)], cleared: 12 });
    expect(sameHand(mergeHand(a, b), mergeHand(b, a))).toBe(true);
  });
  it('같은 글은 새것 다섯 개만, 모두 합쳐 400개까지만 둔다', () => {
    const { samples } = prune({ samples: Array.from({ length: 900 }, (_, i) => s(`${i}`, i + 1, `글${i % 150}`)), cleared: 0 });
    expect(samples.length).toBe(400);
    expect(Math.min(...samples.map((x) => x.at))).toBeGreaterThan(450);
    expect(prune({ samples: Array.from({ length: 9 }, (_, i) => s(`${i}`, i + 1, '같은 글')), cleared: 0 }).samples.map((x) => x.at)).toEqual([9, 8, 7, 6, 5]);
  });
});

describe('줄마다 읽기', () => {
  const two = [...w('현장 확인', { seed: 1, id: 'a' }), ...w('회의실 예약', { seed: 2, y: 140, at: 60_000, id: 'b' })] as Stroke[];
  const att: Attachment = { id: 'p', name: '필기', mime: 'application/x-journal-paper', size: 0, ink: 'x.ink' };
  it('쪽 순서대로 줄을 나누고 글자로 바꾼 것은 맨 뒤에 둔다', () => {
    const typed: Stroke = { id: 't', t: 'pen', c: '#000', w: 1, p: [0, 0, 1], at: 1, ms: 0, x: { s: '바꾼 글', h: 20 } };
    const rows = rowsOf(inkSheets({ v: 1, size: [794, 1123], pages: { 0: [typed, ...two] } }));
    expect(rows.length).toBe(3);
    expect(rows.map((r) => r.typed)).toEqual([undefined, undefined, '바꾼 글']);
    expect(inkLines(two).length).toBe(2);
  });
  it('전에 읽은 줄은 인식기에 다시 묻지 않고, 고친 줄은 그대로 둔다', async () => {
    const rows = rowsOf([two]);
    const asked: string[] = [];
    const ask = async (_: Stroke[], before: string) => { asked.push(before); return ['회의심 예약', '회의실 예약']; };
    const was = new Map<string, InkLine>([[rows[0].k, { k: rows[0].k, t: '현장 확인함', r: ['현장 확인'], fixed: true }]]);
    const T = teacher(lessons(w('회의실', { seed: 9 }), '회의심', '회의실'));
    const lines = await readRows(rows, was, T, ask);
    expect(asked).toEqual(['현장 확인함']);
    expect(lines.map((l) => l.t)).toEqual(['현장 확인함', '회의실 예약']);
    expect((await readRows(rows, new Map(lines.map((l) => [l.k, l])), teacher([]), ask)).map((l) => l.t)).toEqual(['현장 확인함', '회의심 예약']);
    expect(asked.length).toBe(1);
    expect((await readRows(rows, was, T)).length).toBe(1);
  });
  it('한 기기가 다시 읽는 사이 다른 기기에서 고친 줄은 남는다', () => {
    const d = (at: number, inkOf: string, lines: InkLine[]): Derived => ({ at, inkOf, inkLines: lines, inkText: lineText(lines) });
    const base = newNote({ id: 'n', attachments: [att], derived: { p: d(1, 'x.ink', [{ k: '1', t: '회의심', r: ['회의심'] }]) } });
    const pc = { ...base, derived: { p: d(5, 'x.ink', [{ k: '1', t: '회의실', r: ['회의심'], fixed: true as const }]) } };
    const tablet = { ...base, derived: { p: d(9, 'y.ink', [{ k: '1', t: '회의심', r: ['회의심'] }, { k: '2', t: '예약', r: ['예약'] }]) } };
    for (const [a, b] of [[pc, tablet], [tablet, pc]]) {
      const got = mergeNote(base, a, b).note.derived!.p;
      expect([got.inkText, got.inkOf]).toEqual(['회의실\n예약', 'y.ink']);
    }
    expect(keepFixed([{ k: '1', t: 'ㄱ' }], undefined)).toEqual([{ k: '1', t: 'ㄱ' }]);
  });
});
