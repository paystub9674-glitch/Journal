// 새 화면 시험들이 함께 쓰는 준비 과정
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { startMock } from './mock-dropbox.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
export { devices };

const para = (t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) });
/** 드롭박스에 노트를 미리 넣어 둔다. body의 줄이 '[ ] '나 '[x] '로 시작하면 체크리스트, '# '이면 제목이 된다. */
export function seed(mock, notes) {
  notes.forEach(({ body = '', at, ...n }, i) => {
    const content = [];
    for (const l of body.split('\n')) {
      const m = /^\[( |x)\] (.*)$/.exec(l);
      if (l.startsWith('# ')) content.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: l.slice(2) }] });
      else if (!m) content.push(para(l));
      else {
        if (content.at(-1)?.type !== 'taskList') content.push({ type: 'taskList', content: [] });
        content.at(-1).content.push({ type: 'taskItem', attrs: { checked: m[1] === 'x' }, content: [para(m[2])] });
      }
    }
    const t = Date.parse(at);
    const note = {
      id: `seed-${i}`, title: '', content: { type: 'doc', content }, text: body.replace(/^(# |\[.\] )/gm, ''), color: 'default', pinned: false, archived: false, archivedAt: null, trashed: false, trashedAt: null,
      folderId: null, tags: [], reminder: null, snoozeAt: null, firedAt: null, locked: false, enc: null, attachments: [], createdAt: t, editedAt: t, updatedAt: t, ...n
    };
    mock.put(`/Journal/notes/${note.id}.json`, JSON.stringify(note));
  });
}

export async function start(name, port, out = process.argv[2] ?? 'test-shots') {
  mkdirSync(out, { recursive: true });
  const mock = await startMock(port);
  mock.state.pageSize = 100;
  process.env.VITE_DBX_API = process.env.VITE_DBX_CONTENT = mock.url;
  // 모의 드롭박스에서는 앱 키를 직접 적는 화면으로 시험한다. 앱 키가 든 판은 e2e-login과 e2e-ship이 본다.
  process.env.VITE_DBX_KEY ??= '';
  const outDir = `dist-e2e-${name}`;
  await build({ logLevel: 'error', build: { outDir } });
  const srv = await preview({ logLevel: 'error', build: { outDir }, preview: { port: port + 1, strictPort: true } });
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
  const errors = [];
  const extra = [];
  /** 일부러 일으켜서 화면에 남는 오류 */
  const expected = [];
  let failed = 0;
  const ok = (what, cond, extra = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${cond ? '' : ` ${extra}`}`);
  };
  return {
    mock, ok, expected,
    step: async (what, f) => {
      try {
        await f();
      } catch (e) {
        ok(what, false, e.message.split('\n').slice(0, 4).join(' | '));
      }
    },
    /** @param ext PC 확장 프로그램을 설치한 브라우저를 따로 띄운다 */
    async device({ init, ext, ...opts }) {
      const base = { locale: 'ko-KR', timezoneId: 'Asia/Seoul', permissions: ['clipboard-read', 'clipboard-write'], ...opts };
      let ctx;
      if (ext) {
        const dir = mkdtempSync(join(tmpdir(), 'journal-ext-'));
        cpSync('extension', join(dir, 'ext'), { recursive: true });
        cpSync('public/icon-192.png', join(dir, 'ext/icon.png'));
        const m = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
        m.content_scripts[0].matches = [`http://localhost:${port + 1}/*`];
        writeFileSync(join(dir, 'ext/manifest.json'), JSON.stringify(m));
        ctx = await chromium.launchPersistentContext(join(dir, 'profile'), {
          ...base, channel: 'chromium', headless: true, env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
          args: [`--disable-extensions-except=${dir}/ext`, `--load-extension=${dir}/ext`, '--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1']
        });
        extra.push(ctx);
      } else ctx = await browser.newContext(base);
      ctx.setDefaultTimeout(4000);
      // 앱보다 먼저 실행할 것(안드로이드 흉내 등)
      if (init) await ctx.addInitScript(init);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && errors.push(m.text()));
      // 도면을 읽는 일꾼 안에서 막힌 것은 경고에만 남는다
      page.on('console', (m) => m.type() === 'warning' && m.text().includes('Content Security Policy') && errors.push(m.text()));
      page.on('console', (m) => m.type() === 'warning' && process.env.WARN && console.log(`     ${m.text()}`));
      page.on('dialog', (d) => d.accept());
      await page.goto(`http://localhost:${port + 1}/`);
      return { ctx, page, shot: (n) => page.screenshot({ path: `${out}/${n}.png` }) };
    },
    async connect(page) {
      await page.evaluate(() => { window.open = () => null; });
      await page.getByRole('button', { name: '드롭박스 연결' }).first().click();
      await page.getByLabel('App key').fill('testkey');
      await page.getByRole('button', { name: '코드 받기' }).click();
      await page.getByLabel('드롭박스 코드').fill('good-code');
      await page.getByRole('button', { name: '연결', exact: true }).click();
      await page.getByText('연결됨').waitFor();
      await page.getByRole('button', { name: '닫기' }).click();
    },
    async synced(page) {
      await page.locator('button.sync').click();
      await page.waitForTimeout(300);
      await page.locator('button.sync.idle').waitFor();
    },
    async finish() {
      const bad = errors.filter((e) => !expected.some((x) => e.includes(x)));
      ok('화면 오류 없음', bad.length === 0, [...new Set(bad)].slice(0, 5).join(' || '));
      for (const c of extra) await c.close();
      await browser.close();
      await srv.close();
      mock.close();
      console.log(failed ? `\n실패 ${failed}건` : '\n모두 통과');
      process.exit(failed ? 1 : 0);
    }
  };
}
