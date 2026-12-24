import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync, zipSync } from 'fflate';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const dir = (p: string) => new URL(`./node_modules/${p}`, import.meta.url);
const file = (p: string) => new Uint8Array(readFileSync(dir(p)));

/** PDF를 읽을 때 필요한 글꼴 자료를 한 파일로 묶는다. 한글 코드표만 넣는다. */
function pdfParts() {
  const out: Record<string, Uint8Array> = {};
  const add = (sub: string, ok: (n: string) => boolean) => {
    for (const n of readdirSync(dir(`pdfjs-dist/${sub}`))) if (ok(n)) out[n] = file(`pdfjs-dist/${sub}/${n}`);
  };
  add('cmaps', (n) => /^(Adobe-Korea1|KSC|UniKS)/.test(n));
  add('standard_fonts', () => true);
  add('wasm', (n) => /^(jbig2|openjpeg|qcms)|LICENSE/.test(n) && !/fallback/.test(n));
  return zipSync(out, { level: 9, mtime: '1980-01-02' });
}

/**
 * 큰 자료 두 가지를 압축해 둔다. 시각을 고정해 내용이 같으면 파일 이름도 같게 한다.
 * 웹과 앱에서는 필요할 때 받는 별도 파일로, 파일 하나짜리 PC판에서는 글자로 바꿔 안에 넣는다.
 */
const heavy = (inline: boolean): Plugin => {
  const make: Record<string, () => Uint8Array> = {
    'heavy:dwg': () => gzipSync(file('@mlightcad/libredwg-web/wasm/libredwg-web.wasm'), { level: 9, mtime: 0 }),
    'heavy:pdf': pdfParts
  };
  return {
    name: 'heavy',
    enforce: 'pre',
    resolveId: (id) => (id in make ? `\0${id}` : undefined),
    load(id) {
      const m = make[id.slice(1)];
      if (id[0] !== '\0' || !m) return;
      const bytes = m();
      if (inline || this.environment.mode === 'dev') return `export default 'data:;base64,${Buffer.from(bytes).toString('base64')}'`;
      const ref = this.emitFile({ type: 'asset', name: `${id.slice(7)}.bin`, source: bytes });
      return `export default import.meta.ROLLUP_FILE_URL_${ref}`;
    }
  };
};

/** wasm은 위에서 따로 넘겨주므로 라이브러리가 스스로 찾지 않게 한다 */
const noWasmUrl = (): Plugin => ({
  name: 'no-wasm-url',
  enforce: 'pre',
  transform(code, id) {
    if (id.includes('libredwg-web/wasm/libredwg-web.js')) return code.replace('new URL("libredwg-web.wasm",import.meta.url).href', '""');
  }
});

/** 오프라인 보관 목록을 채운 서비스 워커를 함께 내보낸다 */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).sort();
    const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 10);
    const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files.map((f) => `./${f}`)));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  }
});

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), heavy(mode === 'single'), ...(mode === 'single' ? [viteSingleFile()] : [offline()])],
  worker: { plugins: () => [noWasmUrl()] },
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist', chunkSizeWarningLimit: 4000 }
}));
