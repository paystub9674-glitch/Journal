import { createModule, LibreDwg } from '@mlightcad/libredwg-web';
import { readBlocks } from './blocks';
import { readDrawing } from './flatten';
import { roughMeasure, type Measure } from './text';

/** 글꼴 폭을 잰다. 같은 글자를 여러 번 재지 않도록 기억해 둔다. */
function measurer(): Measure {
  const g = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  if (!g) return roughMeasure;
  const memo = new Map<string, number>();
  return (s, font) => {
    const k = `${font}|${s}`;
    let w = memo.get(k);
    if (w === undefined) {
      if (g.font !== font) g.font = font;
      memo.set(k, (w = g.measureText(s).width));
    }
    return w;
  };
}

self.onmessage = async (e: MessageEvent<{ bytes: ArrayBuffer; type: 'dwg' | 'dxf'; wasm: ArrayBuffer | null; /** 도면을 펼치지 않고 든 블록만 찾는다 */ blocks?: boolean }>) => {
  try {
    const { bytes, type, wasm, blocks } = e.data;
    let code = 0;
    if (type === 'dxf' && !/SECTION|AutoCAD Binary DXF/.test(new TextDecoder('latin1').decode(bytes.slice(0, 65536)))) throw new Error('not dxf');
    if (wasm) {
      const mod = await (createModule as (o: object) => Promise<Parameters<typeof LibreDwg.createByWasmInstance>[0]>)({ wasmBinary: wasm, print: () => {}, printErr: () => {} });
      const reader = mod as unknown as { dwg_read_file(name: string): { error: number } };
      const read = reader.dwg_read_file;
      reader.dwg_read_file = (name) => {
        const r = read(name);
        code = r.error;
        return r;
      };
      const one = LibreDwg.createByWasmInstance(mod);
      LibreDwg.create = async () => one;
    }
    if (blocks) {
      const found = await readBlocks(bytes, type, measurer());
      if (code >= 128 && !found.length) throw new Error(`code ${code}`);
      return self.postMessage({ found });
    }
    const d = await readDrawing(bytes, type, measurer());
    // 128 이상은 필요한 부분을 읽지 못했다는 뜻이다. 그래도 나온 것이 있으면 보여 주고 알린다.
    if (code >= 128) {
      if (!d.items.length) throw new Error(`code ${code}`);
      d.damaged = true;
    }
    self.postMessage({ d }, { transfer: [d.xy.buffer, d.ops.buffer, d.items.buffer] as Transferable[] });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
