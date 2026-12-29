import type { Box, InkDoc } from './ink';
import { paintPattern, roomOf } from './ink';
import type { SheetKind } from './kind';
import type { Unit } from './cad/snap';
import type { On } from './over';
import type { Plate } from './under';

/** 그릴 자리. 쪽 좌표 1이 k px이고, 쪽의 (x, y)가 캔버스 왼쪽 위에 온다. */
export interface Spot { k: number; x: number; y: number }

/** 재는 점이 달라붙은 자리 */
export interface Catch { k: 'end' | 'mid' | 'center' | 'cross' | 'perp' | 'near' | 'track'; x: number; y: number }

/** 필기의 바탕이 되는 것(PDF, 도면, 사진, 종이) */
export interface PageSource {
  kind: SheetKind;
  pages: { w: number; h: number }[];
  /** 처음 볼 자리(쪽 좌표) */
  home?: Box;
  /** 도면 좌표에서 쪽이 차지하는 자리 */
  frame?: [number, number, number, number];
  /** 캔버스 크기만큼 그린다. signal이 꺼지면 멈추고 던진다. dpr은 선 굵기를 정하는 데 쓴다. */
  render(page: number, c: HTMLCanvasElement, at: Spot, dpr: number, signal: AbortSignal): Promise<void>;
  /** 들어 있는 글자. scan이면 글자 정보 없이 그림만 있는 문서다. */
  text(): Promise<{ text: string; scan: boolean }>;
  /** 도면에 적힌 단위. sure가 아니면 짐작한 것이다. mm는 쪽 좌표 1의 실제 길이다. */
  unit?: { unit: Unit; sure: boolean; mm: Record<Unit, number> };
  /** 쪽 좌표 (x, y)에서 r 안에 있는, 잴 만한 자리 */
  snap?(x: number, y: number, r: number, from: [number, number] | undefined, page: number): Catch | null;
  /** 쪽에 그려진 선과 글자. 스캔한 문서면 비어 있다. */
  plate?(page: number): Promise<Plate & { cut: boolean }>;
  /** 이 종이가 놓인 PDF의 쪽 */
  on?: On;
  /** 일부를 그리지 못했을 때 알릴 말 */
  notice?: string;
  close(): void;
}

/** PDF의 한 쪽을 바탕으로 삼은 종이 */
export const planSource = (on: On, plan: InkDoc): PageSource => ({
  kind: 'paper', on, get pages() { return [{ w: plan.size![0], h: plan.size![1] }]; },
  render: async () => {}, text: async () => ({ text: '', scan: false }), close() {}
});

export const stopped = () => new DOMException('stopped', 'AbortError');

/** @param signal 도면은 읽는 데 오래 걸린다. 그 사이 필기장을 닫으면 멈춘다. */
export async function openSource(kind: SheetKind, blob: Blob | null, ink: InkDoc, signal?: AbortSignal): Promise<PageSource> {
  if (kind === 'paper') return paper(ink);
  if (!blob) throw new Error('파일이 없습니다');
  if (kind === 'pdf') return (await import('./pdf')).openPdf(blob);
  if (kind === 'image') return image(blob);
  return (await import('./cad')).openCad(blob, kind, ink.frame, signal);
}

/** 쪽 수와 무늬는 필기 문서에 들어 있어 쓰는 동안 바뀔 수 있다 */
function paper(ink: InkDoc): PageSource {
  const [w, h] = ink.size!;
  return {
    kind: 'paper',
    get pages() {
      return Array.from({ length: ink.n ?? 1 }, () => ({ w, h }));
    },
    async render(p, c, at) {
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.setTransform(at.k, 0, 0, at.k, -at.x * at.k, -at.y * at.k);
      const [x0, y0, x1] = roomOf(ink);
      paintPattern(g, ink.bg ?? 'blank', w, h, p === 0 && !y0, x0, x1);
      // 첫 쪽 위로 넓힌 데
      if (!p) for (let y = -h; y > y0 - h; y -= h) {
        g.setTransform(at.k, 0, 0, at.k, -at.x * at.k, (y - at.y) * at.k);
        paintPattern(g, ink.bg ?? 'blank', w, h, false, x0, x1);
      }
    },
    text: async () => ({ text: '', scan: false }),
    close() {}
  };
}

async function image(blob: Blob): Promise<PageSource> {
  const bmp = await createImageBitmap(blob).catch(() => { throw new Error('사진을 열지 못했습니다'); });
  const [w, h] = [bmp.width, bmp.height];
  return {
    kind: 'image',
    pages: [{ w, h }],
    async render(_p, c, at) {
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high';
      g.setTransform(at.k, 0, 0, at.k, -at.x * at.k, -at.y * at.k);
      g.drawImage(bmp, 0, 0);
    },
    text: async () => ({ text: '', scan: true }),
    close: () => bmp.close()
  };
}
