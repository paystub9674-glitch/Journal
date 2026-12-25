import { unzipSync } from 'fflate';
import pdfParts from 'heavy:pdf';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline';
import { loadBin } from './bin';
import { TEXT_LIMIT } from '../core/model';
import { stopped, type PageSource } from './source';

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

export async function openPdf(blob: Blob): Promise<PageSource> {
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
    throw new Error(name === 'PasswordException' ? '비밀번호가 걸린 PDF는 열 수 없습니다' : 'PDF를 읽지 못했습니다. 파일이 손상되었을 수 있습니다');
  }
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
  const size = pages.map((p) => p.getViewport({ scale: 1 }));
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
