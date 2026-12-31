import react from '@vitejs/plugin-react';
import { decode } from '@jridgewell/sourcemap-codec';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync, zipSync } from 'fflate';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { HOME, VERSION_FILE } from './src/core/home.ts';
import { PROJECT, relayUrl } from './src/core/relayApp.ts';
import { driveUrls, GOOGLE_ID } from './src/google/app.ts';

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

/** PC에서 웹페이지를 저장할 때 쓰는 확장 프로그램을 함께 내려받게 묶는다 */
const extension = (): Plugin => ({
  name: 'extension',
  apply: 'build',
  generateBundle() {
    const own = (p: string) => new Uint8Array(readFileSync(new URL(p, import.meta.url)));
    const files = Object.fromEntries(readdirSync(new URL('./extension', import.meta.url)).map((n) => [n, own(`./extension/${n}`)]));
    this.emitFile({ type: 'asset', fileName: 'journal-extension.zip', source: zipSync({ 'journal-extension': { ...files, 'icon.png': own('./public/icon-192.png') } }, { level: 9, mtime: '1980-01-02' }) });
  }
});

/** 내가 만든 프로그램이 알림을 보낼 때 쓰는 스크립트를 함께 내려받게 묶는다 */
const alerts = (): Plugin => ({
  name: 'alerts',
  apply: 'build',
  generateBundle() {
    const files = Object.fromEntries(readdirSync(new URL('./tools/alert', import.meta.url)).filter((n) => /\.(py|ps1|cmd|txt)$/.test(n)).map((n) => [n, new Uint8Array(readFileSync(new URL(`./tools/alert/${n}`, import.meta.url)))]));
    this.emitFile({ type: 'asset', fileName: 'journal-alert.zip', source: zipSync({ 'journal-alert': files }, { level: 9, mtime: '1980-01-02' }) });
  }
});

const APP = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

/** 휴대폰 앱이 자기 버전과 견줄 수 있게, 게시한 버전을 작은 파일로 둔다(core/update.ts) */
const version = (): Plugin => ({
  name: 'version',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: VERSION_FILE, source: JSON.stringify({ version: APP }) });
  }
});

/** wasm은 위에서 따로 넘겨주므로 라이브러리가 스스로 찾지 않게 한다 */
const noWasmUrl = (): Plugin => ({
  name: 'no-wasm-url',
  enforce: 'pre',
  transform(code, id) {
    if (id.includes('libredwg-web/wasm/libredwg-web.js')) return code.replace('new URL("libredwg-web.wasm",import.meta.url).href', '""');
  }
});

/**
 * 오류가 났을 때 줄여 놓은 코드의 자리로 원본의 파일과 줄을 찾는 표(core/errors.ts의 Places).
 * 소스맵에는 필요 없는 것이 많아, 줄이 바뀌는 자리만 추려 작은 파일로 만든다. 소스의 내용은 넣지 않는다.
 */
const places = (): Plugin => ({
  name: 'places',
  apply: 'build',
  // vite가 맨 앞에 한 줄을 더 넣은 다음의 표를 읽어야 줄이 맞는다
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      for (const [name, c] of Object.entries(bundle)) {
        if (name.endsWith('.map')) delete bundle[name];
        if (c.type !== 'chunk' || !c.map) continue;
        const files: string[] = [];
        const at = c.map.sources.map((s) => {
          const own = /(?:^|\/)(src\/.+)$/.exec(s ?? '')?.[1];
          const lib = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(s ?? '')?.[1];
          const file = own ?? lib ?? 'vite';
          const i = files.indexOf(file);
          return { i: i < 0 ? files.push(file) - 1 : i, own: !!own };
        });
        const lines = decode(c.map.mappings).map((l) => {
          const out: number[] = [];
          let was = '';
          for (const [col, src, line] of l) {
            if (src === undefined) continue;
            const { i, own } = at[src];
            // 라이브러리는 이름만 남긴다
            const n = own ? line! + 1 : 0;
            if (was === `${i}:${n}`) continue;
            was = `${i}:${n}`;
            out.push(col, i, n);
          }
          return out;
        });
        this.emitFile({ type: 'asset', fileName: `places/${name.replace(/^assets\//, '')}.json`, source: JSON.stringify({ files, lines }) });
      }
    }
  }
});

/** 오프라인 보관 목록을 채운 서비스 워커를 함께 내보낸다 */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    // 소스맵은 places가 표를 만든 다음 지우므로 여기서는 아직 남아 있다
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.map')).sort();
    const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 10);
    const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files.map((f) => `./${f}`)));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  }
});

/**
 * 화면이 드롭박스, QR 로그인의 전달함(relayApp.ts), 구글 드라이브(google/app.ts), 게시한 버전을 적은 파일 하나(home.ts) 말고 다른 곳으로는 데이터를 보내거나 코드를 받아 오지 못하게 막는다.
 * 메모나 가져온 파일에 나쁜 내용이 섞여 있어도 밖으로 새지 않게 하는 마지막 울타리다.
 */
const guard = (pages: string[]): Plugin => ({
  name: 'guard',
  apply: 'build',
  enforce: 'post',
  // PC판의 코드를 화면 안에 넣은 다음에 돌아야 한다
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const dropbox = [process.env.VITE_DBX_API ?? 'https://api.dropboxapi.com', process.env.VITE_DBX_CONTENT ?? 'https://content.dropboxapi.com'];
      const relay = relayUrl(process.env.VITE_RELAY ?? PROJECT, process.env.VITE_RELAY_API);
      const google = driveUrls(process.env.VITE_GOOGLE_ID ?? GOOGLE_ID, process.env.VITE_GOOGLE_API);
      const rules = (own: string[]) => [
        "default-src 'none'",
        // DWG를 읽는 라이브러리가 실행 중에 함수를 만들어 쓰므로 'unsafe-eval'이 필요하다
        ["script-src 'self' 'unsafe-eval'", ...own].join(' '),
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' blob: data:",
        "font-src 'self' blob: data:",
        "media-src 'self' blob: data:",
        // 저장한 웹페이지를 펼치는 자리. 그 안에도 이 규칙이 그대로 걸린다.
        'frame-src blob:',
        ["connect-src 'self' blob: data:", ...new Set(dropbox), ...(relay ? [relay] : []), ...google, HOME + VERSION_FILE].join(' '),
        "manifest-src 'self'",
        "base-uri 'none'",
        "form-action 'none'"
      ].join('; ');
      for (const name of pages) {
        const page = bundle[name];
        if (page?.type !== 'asset') return this.error(`${name}이 없습니다`);
        const html = String(page.source);
        // 파일 하나짜리 PC판은 코드가 화면 안에 들어 있어 그 내용만 허용한다
        const own = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1]).map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
        page.source = html.replace('<meta charset="utf-8" />', (m) => `${m}\n    <meta http-equiv="Content-Security-Policy" content="${rules(own)}" />\n    <meta name="referrer" content="no-referrer" />`);
        if (page.source === html) this.error('보안 규칙을 넣을 자리를 찾지 못했습니다');
      }
    }
  }
});

export default defineConfig(({ mode }) => ({
  base: './',
  define: { __APP__: JSON.stringify(APP) },
  plugins: [react(), heavy(mode === 'single'), ...(mode === 'single' ? [viteSingleFile()] : [places(), offline(), extension(), alerts(), version()]), guard(['index.html'])],
  worker: { plugins: () => [noWasmUrl()] },
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist', sourcemap: mode === 'single' ? false : 'hidden', chunkSizeWarningLimit: 4000 }
}));
