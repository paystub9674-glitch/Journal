import { PAPER } from '../core/model';

export type SheetKind = 'pdf' | 'dwg' | 'dxf' | 'image' | 'paper';

/** 화면에 펼쳐 볼 수 있는 첨부인지. 도면은 mime이 image/vnd.dwg처럼 제각각이라 확장자를 먼저 본다. */
export function sheetKind(a: { name: string; mime: string }): SheetKind | null {
  if (a.mime === PAPER) return 'paper';
  const ext = /\.([a-z0-9]+)$/i.exec(a.name)?.[1].toLowerCase();
  if (ext === 'pdf' || ext === 'dwg' || ext === 'dxf') return ext;
  if (/dwg/i.test(a.mime)) return 'dwg';
  if (/dxf/i.test(a.mime)) return 'dxf';
  if (a.mime === 'application/pdf') return 'pdf';
  if (/^image\/(png|jpe?g|webp|gif|bmp|avif)$/i.test(a.mime)) return 'image';
  return null;
}
/** 본문에 사진이 아닌 '도면·문서' 상자로 넣을 첨부 */
export const isSheet = (a: { name: string; mime: string }) => !['image', null].includes(sheetKind(a));
