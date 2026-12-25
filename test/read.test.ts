import { describe, expect, it } from 'vitest';
import { newNote, type Attachment } from '../src/core/model';
import type { Stroke } from '../src/sheet/ink';
import { lineInput, waiting } from '../src/sheet/read';

const st = (at: number, ms: number, p: number[]): Stroke => ({ id: String(at), t: 'pen', c: '#000', w: 2, p, at, ms });

describe('글자 인식에 넘길 것', () => {
  it('줄의 왼쪽 위를 0으로 옮기고 시각을 이어 붙인다', () => {
    const r = lineInput([st(5000, 100, [10, 20, 0.5, 30, 60, 0.5]), st(5300, 40, [50, 25, 0.5, 60, 25, 0.5, 70, 40, 0.5])]);
    expect([r.w, r.h]).toEqual([60, 40]);
    expect(r.strokes).toEqual([[0, 0, 0, 20, 40, 100], [40, 5, 300, 50, 5, 320, 60, 20, 340]]);
  });
  it('한참 뒤에 덧쓴 획과 점 하나짜리 획도 순서가 맞는다', () => {
    const r = lineInput([st(0, 100, [0, 0, 1, 5, 5, 1]), st(86_400_000, 0, [9, 9, 1])]);
    expect(r.strokes[1]).toEqual([9, 9, 1100]);
  });
  it('잠겨진 노트와 버린 메모는 세지 않고, 읽은 것은 뺀다', () => {
    const img: Attachment = { id: 'a.png', name: 'a.png', mime: 'image/png', size: 1 };
    const pdf: Attachment = { id: 'b.pdf', name: 'b.pdf', mime: 'application/pdf', size: 1, ink: 'b2.ink' };
    expect(waiting([newNote({ attachments: [img, pdf] })])).toEqual({ ink: 1, text: 1 });
    expect(waiting([newNote({ attachments: [img, pdf], locked: true }), newNote({ attachments: [img], trashed: true })])).toEqual({ ink: 0, text: 0 });
    const derived = { 'a.png': { text: '', at: 1 }, 'b.pdf': { scan: true, inkText: '글', inkLines: [{ k: '1', t: '글' }], inkOf: 'b2.ink', at: 1 } };
    expect(waiting([newNote({ attachments: [img, pdf], derived })])).toEqual({ ink: 0, text: 1 });
    expect(waiting([newNote({ attachments: [{ ...pdf, ink: 'b3.ink' }], derived })])).toEqual({ ink: 1, text: 1 });
    // 줄을 나누어 적지 않던 때에 읽은 것은 한 번 다시 읽는다
    expect(waiting([newNote({ attachments: [pdf], derived: { 'b.pdf': { ...derived['b.pdf'], inkLines: undefined } } })])).toEqual({ ink: 1, text: 1 });
  });
});
