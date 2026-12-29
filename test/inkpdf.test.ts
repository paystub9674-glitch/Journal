import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { layInk, peelInk } from '../src/sheet/inkpdf';
import type { InkDoc, Stroke } from '../src/sheet/ink';
import { dimStroke } from '../src/sheet/dims';
import { newPlan } from '../src/sheet/over';

const pen = (id: string, x: number, y: number, more: Partial<Stroke> = {}): Stroke => ({ id, t: 'pen', c: '#1d2321', w: 2.5, p: [x, y, 0.5, x + 40, y + 12, 0.6, x + 90, y, 0.7], at: 1, ms: 2, ...more }) as Stroke;
const plain = async (o: { turn?: number } = {}) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < 2; i++) {
    const p = d.addPage([595, 842]);
    p.drawText(`Page ${i + 1}`, { x: 60, y: 760 });
    if (o.turn) p.setRotation(degrees(o.turn));
  }
  return new Blob([(await d.save()) as Uint8Array<ArrayBuffer>]);
};
const ink: InkDoc = { v: 1, pages: { 1: [pen('a', 100, 200), pen('b', 120, 300, { t: 'mark', c: '#ffd400', w: 16 })] }, scale: { 1: 35.28 } };
const annots = async (b: Blob, i: number) => {
  const d = await PDFDocument.load(await b.arrayBuffer());
  return { d, list: d.getPage(i).node.Annots()?.asArray().map((r) => d.context.lookup(r)) ?? [] };
};

describe('PDF 안의 필기', () => {
  it('원래 내용은 그대로 두고 주석으로 넣는다', async () => {
    const out = await layInk(await plain(), ink, 2);
    expect((await annots(out, 0)).list).toHaveLength(0);
    const { d, list } = await annots(out, 1);
    expect(list).toHaveLength(1);
    const a = list[0] as never as { lookup: (n: PDFName) => { toString(): string } & { asRectangle(): { x: number; y: number; width: number; height: number } } };
    expect(a.lookup(PDFName.of('Subtype')).toString()).toBe('/Ink');
    const r = a.lookup(PDFName.of('Rect')).asRectangle();
    // 위에서 200인 획은 아래에서 642다
    expect(r.y + r.height).toBeGreaterThan(842 - 200);
    expect(r.y).toBeLessThan(842 - 300);
    expect(r.x).toBeLessThan(100);
    expect(d.getPageCount()).toBe(2);
  });

  it('다시 열면 획과 축척을 되찾고, 뺀 파일에는 아무것도 남지 않는다', async () => {
    const src = await plain();
    const once = await layInk(src, ink, 2);
    const back = await peelInk(once);
    expect(back.ink).toEqual(ink);
    expect((await annots(back.blob, 1)).list).toHaveLength(0);
    expect(back.blob.size).toBeLessThan(src.size + 200);
    // 여러 번 고쳐 저장해도 파일이 불어나지 않는다
    let b = once;
    for (let i = 0; i < 4; i++) {
      const p = await peelInk(b);
      b = await layInk(p.blob, p.ink, 2);
    }
    expect(Math.abs(b.size - once.size)).toBeLessThan(200);
  });

  it('모두 지우면 필기가 없는 파일이 된다', async () => {
    const p = await peelInk(await layInk(await plain(), ink, 2));
    const out = await peelInk(await layInk(p.blob, { v: 1, pages: { 1: [] } }, 2));
    expect(out.ink.pages).toEqual({});
  });

  it('돌려 놓은 쪽에서도 같은 자리에 넣는다', async () => {
    const out = await layInk(await plain({ turn: 90 }), ink, 2);
    const { list } = await annots(out, 1);
    const r = (list[0] as never as { lookup: (n: PDFName) => { asRectangle(): { x: number; y: number } } }).lookup(PDFName.of('Rect')).asRectangle();
    expect(r.x).toBeGreaterThan(160);
    expect(r.x).toBeLessThan(200);
    expect(r.y).toBeGreaterThan(60);
    expect(r.y).toBeLessThan(100);
    expect((await peelInk(out)).ink).toEqual(ink);
  });

  it('제도한 것은 따로 넣고, 필기와 함께 되찾는다', async () => {
    const mm = 98.7 * (25.4 / 72);
    const wall: Stroke = { id: 'w', t: 'pen', c: '#1d2321', w: 2, p: [500, 500, 0.5, 1500, 500, 0.5], g: { k: 'poly', p: [500, 500, 1500, 500], closed: false }, at: 1, ms: 0 };
    const plan = { ...newPlan(595, 842, mm), pages: { 0: [wall, { ...dimStroke([500, 500], [1500, 500], { v: 10000, k: 'tick', o: 60 }, 16), id: 'd', at: 2 }] } };
    const both: InkDoc = { ...ink, scale: { 0: mm, 1: 35.28 }, plans: { 0: plan, 1: { ...newPlan(595, 842, 35.28), pages: { 0: [wall] } } } };
    const out = await layInk(await plain(), both, 2);
    const { list } = await annots(out, 0);
    const r = (list[0] as never as { lookup: (n: PDFName) => { asRectangle(): { x: number; y: number; width: number; height: number } } }).lookup(PDFName.of('Rect')).asRectangle();
    // 종이 500은 5 m이고 1/98.7이면 143.6pt다. 치수선은 그 위에 있다.
    expect(r.x).toBeGreaterThan(125);
    expect(r.x).toBeLessThan(144);
    expect(r.y).toBeGreaterThan(842 - 155);
    expect(r.y).toBeLessThan(842 - 143);
    expect((await annots(out, 1)).list).toHaveLength(2);
    const back = await peelInk(out);
    expect(back.ink).toEqual(both);
    expect((await annots(back.blob, 1)).list).toHaveLength(0);
  });

  it('필기가 없는 PDF는 손대지 않고, 쪽 수가 다르면 넣지 않는다', async () => {
    const src = await plain();
    const p = await peelInk(src);
    expect(p.blob).toBe(src);
    expect(p).toMatchObject({ shut: false, signed: false });
    await expect(layInk(src, ink, 3)).rejects.toThrow('넣을 수 없습니다');
    expect(await peelInk(new Blob(['%PDF trailer << /Encrypt 3 0 R >>']))).toMatchObject({ shut: true });
  });
});
