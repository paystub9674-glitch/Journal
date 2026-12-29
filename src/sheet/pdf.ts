import { unzipSync } from 'fflate';
import pdfParts from 'heavy:pdf';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline';
import { loadBin } from './bin';
import { TEXT_LIMIT } from '../core/model';
import { plateOf, type Layers, type Ops } from './plate';
import { stopped, type PageSource } from './source';
import { cornerNear, type Plate } from './under';

let parts: Promise<Record<string, Uint8Array>> | null = null;
/** 한글 코드표, 기본 글꼴, 스캔 문서에 쓰는 압축 해제기 */
const partOf = async (name: string) => {
  parts ??= loadBin(pdfParts).then((b) => unzipSync(b));
  const all = await parts.catch((e) => {
    parts = null;
    throw e;
  });
  if (!all[name]) throw new Error(`${name} 없음`);
  return all[name].slice();
};
class Parts {
  fetch = ({ filename }: { filename: string }) => partOf(filename);
}

async function load(blob: Blob) {
  const worker = new pdfjs.PDFWorker({ port: new PdfWorker() as unknown as null });
  const task = pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    worker,
    BinaryDataFactory: Parts,
    useWorkerFetch: false,
    // 아래 주소는 쓰이지 않지만 비어 있으면 자료가 없는 것으로 여긴다
    cMapUrl: './', standardFontDataUrl: './', wasmUrl: './',
    cMapPacked: true,
    enableXfa: false
  });
  const close = () => {
    void task.destroy().finally(() => worker.destroy());
  };
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (e) {
    close();
    const name = (e as Error).name;
    throw new Error(name === 'PasswordException' ? '비밀번호가 걸린 PDF는 열 수 없습니다' : 'PDF를 읽지 못했습니다. 파일이 손상되었을 수 있습니다', { cause: e });
  }
  return { doc, close };
}

export async function openPdf(blob: Blob): Promise<PageSource> {
  const { doc, close } = await load(blob);
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
  const size = pages.map((p) => p.getViewport({ scale: 1 }));
  const plates = new Map<number, Promise<Plate & { cut: boolean }>>();
  /** 다 읽은 선들 */
  const read = new Map<number, Plate>();
  return {
    kind: 'pdf',
    pages: size.map((v) => ({ w: v.width, h: v.height })),
    async render(page, c, at, _dpr, signal) {
      if (signal.aborted) throw stopped();
      const viewport = pages[page].getViewport({ scale: at.k, offsetX: -at.x * at.k, offsetY: -at.y * at.k });
      const job = pages[page].render({ canvas: c, viewport });
      const stop = () => job.cancel();
      signal.addEventListener('abort', stop);
      try {
        await job.promise;
      } catch (e) {
        throw signal.aborted ? stopped() : e;
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
    plate(i) {
      let p = plates.get(i);
      if (!p) {
        p = doc.getOptionalContentConfig().then((c) => plateOf(pages[i], pdfjs.OPS as unknown as Ops, c as unknown as Layers));
        plates.set(i, p);
        p.then((l) => read.set(i, l), () => plates.delete(i));
      }
      return p;
    },
    snap(x, y, r, _from, i) {
      const p = read.get(i);
      return p ? cornerNear(p, x, y, r) : null;
    },
    async text() {
      const out: string[] = [];
      let n = 0;
      for (const p of pages) {
        const t = await p.getTextContent();
        const s = t.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('').trim();
        out.push(s);
        n += s.replace(/\s/g, '').length;
        if (n > TEXT_LIMIT) break;
      }
      return { text: out.join('\n').slice(0, TEXT_LIMIT), scan: n < pages.length * 4 };
    },
    close
  };
}

/** 밑에 깔 도면을 고르려고 연 PDF */
export interface PlanPdf {
  count: number;
  /** 쪽을 고를 때 볼 작은 그림 */
  thumb(page: number, wide: number): Promise<string>;
  plate(page: number): Promise<Plate & { cut: boolean }>;
  close(): void;
}
export async function openPlan(blob: Blob): Promise<PlanPdf> {
  const { doc, close } = await load(blob);
  const layers = (await doc.getOptionalContentConfig()) as unknown as Layers;
  return {
    count: doc.numPages,
    async thumb(i, wide) {
      const page = await doc.getPage(i + 1);
      const v = page.getViewport({ scale: 1 });
      const c = document.createElement('canvas');
      const viewport = page.getViewport({ scale: wide / v.width });
      c.width = Math.ceil(viewport.width);
      c.height = Math.ceil(viewport.height);
      await page.render({ canvas: c, viewport }).promise;
      const url = c.toDataURL('image/webp', 0.8);
      c.width = c.height = 0;
      return url;
    },
    plate: async (i) => plateOf(await doc.getPage(i + 1), pdfjs.OPS as unknown as Ops, layers),
    close
  };
}
