import { describe, expect, it } from 'vitest';
import { BIG, choices, FIRST, INK, kindOf, oldest, piecesOf, sendable, wanted, type At, type Net, type Piece, type Place } from '../src/core/keep';
import { newNote, PAPER, type Attachment } from '../src/core/model';
import { fixSettings } from '../src/core/shape';

const att = (name: string, mime: string, x: Partial<Attachment> = {}): Attachment => ({ id: `${name}-id`, name, mime, size: 1000, ...x });
const piece = (kind: Piece['kind'], size: number | null = 1000, x: Partial<Piece> = {}): Piece => ({ id: 'x', kind, size, ...x });
const at = (place: Place, net: Net, x: Partial<At> = {}): At => ({ rules: FIRST[place], net, old: () => true, ...x });

describe('첨부의 종류', () => {
  it('사진, PDF, 스케치와 도면, 나머지를 가린다', () => {
    expect([
      kindOf(att('a.jpg', 'image/jpeg')), kindOf(att('b.pdf', 'application/pdf')), kindOf(att('c.dwg', 'application/octet-stream')),
      kindOf(att('d', PAPER)), kindOf(att('e.zip', 'application/zip')), kindOf(att('f.heic', 'image/heic')), kindOf(att('g.JPG', 'application/octet-stream'))
    ]).toEqual(['image', 'pdf', 'sketch', 'sketch', 'etc', 'image', 'image']);
  });
  it('메모에 딸린 파일을 필기와 저장한 웹페이지까지 모두 센다. 빈 종이는 파일이 없다', () => {
    const n = {
      ...newNote(), attachments: [att('b.pdf', 'application/pdf', { ink: 'pdf-ink' }), att('d', PAPER, { ink: 'paper-ink' })],
      web: { 'https://example.com': { file: { id: 'page.html', size: 5 } } }, lockedFiles: ['locked.bin']
    } as unknown as Parameters<typeof piecesOf>[0];
    expect(piecesOf(n).map((p) => [p.id, p.kind, p.size, !!p.ink])).toEqual([
      ['b.pdf-id', 'pdf', 1000, false], ['pdf-ink', 'pdf', null, true], ['paper-ink', 'sketch', null, true], ['page.html', 'page', 5, false], ['locked.bin', 'page', null, false]
    ]);
  });
});

describe('저절로 받을 것', () => {
  it('앱은 Wi-Fi에서 모두 받고, 셀룰러에서는 새 PDF만 받는다', () => {
    const kinds = ['image', 'pdf', 'sketch', 'page', 'etc'] as const;
    expect(kinds.map((k) => wanted(piece(k), at('wifi', 'wifi')))).toEqual([true, true, true, true, true]);
    expect(kinds.map((k) => wanted(piece(k), at('cell', 'cell', { old: () => false })))).toEqual([false, true, false, false, false]);
    expect(wanted(piece('pdf'), at('cell', 'cell'))).toBe(false);
  });
  it('셀룰러에서는 20MB가 넘으면 Wi-Fi를 기다린다', () => {
    expect(wanted(piece('pdf', BIG), at('cell', 'cell', { old: () => false }))).toBe(true);
    expect(wanted(piece('pdf', BIG + 1), at('cell', 'cell', { old: () => false }))).toBe(false);
    expect(wanted(piece('pdf', BIG + 1), at('wifi', 'wifi'))).toBe(true);
  });
  it('메모를 열면 셀룰러에서도 사진과 예전 PDF를 받는다', () => {
    expect(wanted(piece('image'), at('cell', 'cell', { opened: true }))).toBe(true);
    expect(wanted(piece('pdf'), at('cell', 'cell', { opened: true }))).toBe(true);
    expect(wanted(piece('sketch'), at('cell', 'cell', { opened: true }))).toBe(false);
  });
  it('컴퓨터의 브라우저는 사진만, 휴대폰의 브라우저는 아무것도 저절로 받지 않는다', () => {
    expect([wanted(piece('image'), at('pc', 'wifi')), wanted(piece('pdf'), at('pc', 'wifi')), wanted(piece('image'), at('touch', 'wifi', { opened: true }))]).toEqual([true, false, false]);
  });
  it('로밍이나 연결이 없을 때는 받지 않는다', () => {
    for (const net of ['roam', 'none'] as const) expect(wanted(piece('image'), at('wifi', net, { opened: true }))).toBe(false);
  });
});

describe('올릴 것', () => {
  it('셀룰러에서는 20MB까지의 사진과 PDF, 1MB까지의 필기만 바로 올린다', () => {
    const no = { ink: true as const };
    expect([
      sendable(piece('image'), BIG, 'cell'), sendable(piece('pdf'), BIG + 1, 'cell'), sendable(piece('sketch', null, no), INK, 'cell'), sendable(piece('pdf', null, no), INK + 1, 'cell'),
      sendable(piece('sketch'), 10, 'cell'), sendable(piece('etc'), 10, 'cell'), sendable(undefined, 10, 'cell'), sendable(piece('image'), 10, 'roam')
    ]).toEqual([true, false, true, false, false, false, false, false]);
  });
  it('Wi-Fi에서는 모두 올린다', () => {
    expect([sendable(undefined, BIG * 9, 'wifi'), sendable(piece('etc'), BIG * 9, 'wifi')]).toEqual([true, true]);
  });
});

describe('비울 것', () => {
  it('오래 열지 않은 것부터 모자란 만큼만 고른다', () => {
    const l = [{ id: 'c', at: 3, size: 10 }, { id: 'a', at: 1, size: 10 }, { id: 'b', at: 2, size: 10 }];
    expect(oldest(l, 15).map((x) => x.id)).toEqual(['a', 'b']);
    expect(oldest(l, 0)).toEqual([]);
    expect(oldest(l, 99)).toHaveLength(3);
  });
});

describe('기기마다 고친 기준', () => {
  const fix = (v: unknown) => fixSettings(v, {} as { keep?: unknown });
  it('고를 수 없는 값과 모르는 종류는 버리고 나머지는 지킨다', () => {
    const s = fix({ keep: { cell: { image: 'tap', pdf: 'new', sketch: 'new', odd: 'auto' }, wifi: { image: 'new', etc: 'tap' }, moon: { image: 'auto' }, pc: 3 } });
    expect(s.keep).toEqual({ cell: { image: 'tap', pdf: 'new' }, wifi: { etc: 'tap' } });
    expect(fix({ keep: 'x' }).keep).toBeUndefined();
    expect(fix({}).keep).toBeUndefined();
  });
  it('새것만은 셀룰러의 PDF에서만 고른다', () => {
    expect(choices('cell', 'pdf')).toEqual(['auto', 'new', 'open', 'tap']);
    expect([choices('cell', 'image').includes('new'), choices('wifi', 'pdf').includes('new')]).toEqual([false, false]);
  });
});
