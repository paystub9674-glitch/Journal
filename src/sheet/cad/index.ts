import dwgWasm from 'heavy:dwg';
import { gunzipSync } from 'fflate';
import { loadBin } from '../bin';
import type { Box } from '../ink';
import { TEXT_LIMIT } from '../../core/model';
import { stopped, type PageSource } from '../source';
import type { Found } from './blocks';
import { paintDrawing, type Drawing } from './drawing';
import { snapTo, unitOf, UNITS, type Unit } from './snap';
import CadWorker from './worker?worker&inline';

/** 쪽의 긴 변 길이 */
const LONG = 1600;

interface Answer { d?: Drawing; found?: Found[]; error?: string }
/** 이보다 오래 걸리면 끝나지 않는 것으로 본다 */
const LIMIT = 5 * 60_000;
async function ask(blob: Blob, type: 'dwg' | 'dxf', blocks = false, signal?: AbortSignal): Promise<Answer> {
  const [bytes, wasm] = await Promise.all([blob.arrayBuffer(), type === 'dwg' ? loadBin(dwgWasm).then((b) => gunzipSync(b)) : null]);
  if (signal?.aborted) throw stopped();
  const w = new CadWorker();
  let [late, quit] = [undefined as ReturnType<typeof setTimeout> | undefined, () => {}];
  try {
    return await new Promise<Answer>((ok, no) => {
      late = setTimeout(() => no(new Error('도면을 읽는 데 너무 오래 걸려 멈췄습니다. 파일이 너무 크거나 깨졌을 수 있습니다')), LIMIT);
      quit = () => no(stopped());
      signal?.addEventListener('abort', quit);
      w.onmessage = (e: MessageEvent<Answer>) =>
        e.data.error === undefined ? ok(e.data) : no(new Error('도면을 읽지 못했습니다. 파일이 손상되었거나 지원하지 않는 형식일 수 있습니다', { cause: e.data.error }));
      w.onerror = (e) => no(new Error('도면을 읽다가 멈췄습니다. 파일이 너무 클 수 있습니다', { cause: e.message }));
      w.postMessage({ bytes, type, wasm: wasm?.buffer ?? null, blocks }, [bytes, ...(wasm ? [wasm.buffer as ArrayBuffer] : [])]);
    });
  } finally {
    clearTimeout(late);
    signal?.removeEventListener('abort', quit);
    w.terminate();
  }
}

/** 도면 파일에 든 블록을 서랍에 담을 모습으로 바꿔 돌려준다 */
export const findBlocks = async (blob: Blob, type: 'dwg' | 'dxf'): Promise<Found[]> => (await ask(blob, type, true)).found ?? [];

export async function openCad(blob: Blob, type: 'dwg' | 'dxf', frame?: Drawing['box'], signal?: AbortSignal): Promise<PageSource> {
  const d = (await ask(blob, type, false, signal)).d!;
  const f = frame ?? d.box;
  const s = LONG / Math.max(f[2] - f[0], f[3] - f[1]);
  const px = (q: Drawing['box']): Box => [(q[0] - f[0]) * s, (f[3] - q[3]) * s, (q[2] - f[0]) * s, (f[3] - q[1]) * s];
  const size = Math.max(d.home[2] - d.home[0], d.home[3] - d.home[1]);
  return {
    kind: type,
    pages: [{ w: (f[2] - f[0]) * s, h: (f[3] - f[1]) * s }],
    home: px(d.home),
    frame: f,
    notice: !d.items.length ? '모형 공간에 그려진 것이 없는 도면입니다'
      : d.damaged ? '파일 일부를 읽지 못해 빠진 것이 있을 수 있습니다'
      : d.skipped ? `객체 ${d.skipped.toLocaleString('ko-KR')}개는 그리지 못했습니다` : undefined,
    async render(_p, c, at, dpr, signal) {
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      const done = await paintDrawing(g, d, { k: at.k * s, x: f[0] + at.x / s, y: f[3] - at.y / s, w: c.width, h: c.height, hair: Math.max(1, dpr * 0.8) }, () => signal.aborted);
      if (!done) throw stopped();
    },
    unit: { ...unitOf(d.unit, size), mm: Object.fromEntries(Object.entries(UNITS).map(([u, mm]) => [u, mm / s])) as Record<Unit, number> },
    snap(x, y, r, from) {
      const q = snapTo(d, f[0] + x / s, f[3] - y / s, r / s, from && [f[0] + from[0] / s, f[3] - from[1] / s]);
      return q && { k: q.k, x: (q.x - f[0]) * s, y: (f[3] - q.y) * s };
    },
    text: async () => ({ text: d.text.slice(0, TEXT_LIMIT), scan: false }),
    close() {}
  };
}
