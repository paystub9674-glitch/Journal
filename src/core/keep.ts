/*
 * 첨부를 이 기기에 언제 받아 두고 언제 올릴지 셈한다. 화면과 저장소를 모르는 셈만 둔다.
 * 실제로 받고 비우는 일은 store/keep.ts, 지금의 통신은 line.ts가 맡는다.
 */
import { sheetKind } from '../sheet/kind';
import { PAPER, type Attachment, type Note } from './model';

export type Kind = 'image' | 'pdf' | 'sketch' | 'page' | 'etc';
/** auto: 저절로, new: 새로 붙은 것만 저절로, open: 메모를 열 때, tap: 눌러서 열 때 */
export type When = 'auto' | 'new' | 'open' | 'tap';
/** pc와 touch는 브라우저, cell과 wifi는 앱 */
export type Place = 'pc' | 'touch' | 'cell' | 'wifi';
export type Net = 'wifi' | 'cell' | 'roam' | 'none';
export type Rules = Record<Kind, When>;

export const KINDS: readonly [Kind, string][] = [['image', '이미지'], ['pdf', 'PDF'], ['sketch', '스케치와 도면'], ['page', '저장한 웹페이지'], ['etc', '그 밖의 첨부']];
export const FIRST: Record<Place, Rules> = {
  pc: { image: 'auto', pdf: 'tap', sketch: 'tap', page: 'tap', etc: 'tap' },
  touch: { image: 'tap', pdf: 'tap', sketch: 'tap', page: 'tap', etc: 'tap' },
  cell: { image: 'open', pdf: 'new', sketch: 'tap', page: 'tap', etc: 'tap' },
  wifi: { image: 'auto', pdf: 'auto', sketch: 'auto', page: 'auto', etc: 'auto' }
};
/** 고를 수 있는 것. '새것만'은 셀룰러의 PDF에만 뜻이 있다 */
export const choices = (place: Place, kind: Kind): When[] => ['auto', ...(place === 'cell' && kind === 'pdf' ? ['new' as const] : []), 'open', 'tap'];

const MB = 1024 * 1024;
/** 셀룰러에서 저절로 받거나 올리는 가장 큰 파일 */
export const BIG = 20 * MB;
/** 셀룰러에서 바로 올리는 가장 큰 필기 */
export const INK = MB;
/** 기기의 빈 공간이 이보다 적으면 저절로 받지 않는다 */
export const ROOM = 5 * 1024 * MB;

/** 종류를 적지 않은 채 들어온 사진도 이름으로 알아본다 */
const PICTURE = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|svg)$/i;
export function kindOf(a: Pick<Attachment, 'name' | 'mime'>): Kind {
  const k = sheetKind(a);
  if (k === 'pdf' || k === 'image') return k;
  if (k) return 'sketch';
  return a.mime.startsWith('image/') || PICTURE.test(a.name) ? 'image' : 'etc';
}

/** 메모에 딸린 파일 하나 */
export interface Piece {
  id: string;
  kind: Kind;
  /** 모르면 null. 필기와 잠겨진 메모의 페이지는 받기 전에는 크기를 알 수 없다 */
  size: number | null;
  ink?: true;
}
/** 필기는 그 밑의 것과 같은 종류로 본다 */
export const partsOf = (a: Attachment): Piece[] => {
  const kind = kindOf(a);
  return [...(a.mime === PAPER ? [] : [{ id: a.id, kind, size: a.size }]), ...(a.ink ? [{ id: a.ink, kind, size: null, ink: true as const }] : [])];
};
export const piecesOf = (n: Note): Piece[] => [
  ...n.attachments.flatMap(partsOf),
  ...Object.values(n.web ?? {}).flatMap((w) => (w.file ? [{ id: w.file.id, kind: 'page' as const, size: w.file.size }] : [])),
  ...(n.lockedFiles ?? []).map((id) => ({ id, kind: 'page' as const, size: null }))
];

export interface At {
  rules: Rules;
  net: Net;
  /** 9.2를 쓰기 전부터 있던 파일인지 */
  old: (id: string) => boolean;
  /** 메모를 연 참이다 */
  opened?: boolean;
}
/** 누르지 않아도 받을 것인지 */
export function wanted(p: Piece, { rules, net, old, opened }: At): boolean {
  if (net === 'none' || net === 'roam') return false;
  const rule = rules[p.kind];
  if (rule === 'tap') return false;
  if (rule === 'open') return !!opened;
  if (net === 'cell' && (p.size ?? 0) > BIG) return false;
  return rule === 'auto' || !!opened || !old(p.id);
}

/** 지금 올려도 되는지. p가 없으면 이전 버전에만 남은 파일이다 */
export function sendable(p: Piece | undefined, size: number, net: Net): boolean {
  if (net === 'wifi' || net === 'none') return true;
  if (net === 'roam' || !p) return false;
  if (p.ink) return size <= INK;
  return (p.kind === 'image' || p.kind === 'pdf') && size <= BIG;
}

/** 비울 것을 오래 열지 않은 것부터 고른다. @returns need만큼 비울 때까지의 것 */
export function oldest<T extends { at: number; size: number }>(list: readonly T[], need: number): T[] {
  const out: T[] = [];
  let left = need;
  for (const f of [...list].sort((a, b) => a.at - b.at)) {
    if (left <= 0) break;
    out.push(f);
    left -= f.size;
  }
  return out;
}
