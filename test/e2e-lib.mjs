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
      // 휴대폰에서는 메뉴를 열지 않아도 눌리게 한다
      await page.locator('button.sync').dispatchEvent('click');
      await page.waitForTimeout(300);
      await page.locator('button.sync.idle').waitFor({ state: 'attached' });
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

/** 안드로이드 앱의 안쪽(android/app/src/main/java) 흉내. 앱보다 먼저 실행한다. */
export function fakeAndroid() {
  window.wakes = [];
  window.calls = { widget: [], done: [], keyboard: 0, pin: [], forget: 0, saved: null };
  window.phone = { shared: [], next: { actions: [], openId: null, query: null, go: null }, finger: 'ok', app: false, key: sessionStorage.getItem('key'), answer: 'ok', pinnable: false, pick: true, cal: { ok: false, answer: true, list: [], done: [], next: null, lost: false } };
  const P = window.phone, C = window.calls;
  const touch = () => { if (P.answer !== 'ok') throw Object.assign(new Error('취소됨'), { code: P.answer }); };
  const lock = () => ({ finger: P.finger, screen: true, app: P.app, vault: !!P.key });
  const parts = [];
  const plugins = {
    Reader: { status: async () => ({ ink: !!P.ink, metered: true }), ink: async (o) => { (C.ink ??= []).push(o); return { text: P.ink }; } },
    Reminders: {
      tidyState: async () => ({ done: 0, error: '' }), setTidy: async () => {}, clearTidy: async () => {},
      heardState: async () => ({ on: false, access: false, ask: true, last: 0, lastApp: '', apps: [] }), setLearned: async () => {},
      finderState: async () => ({ marks: {}, asked: 0 }), setFinder: async () => {},
      setAll: async () => {}, setAuth: async () => {}, clearAuth: async () => {}, askNotifications: async () => {}, askExactAlarm: async () => {}, askBattery: async () => {},
      takeActions: async () => { const n = P.next; P.next = { actions: [], openId: null, query: null, go: null }; return n; },
      status: async () => ({ notifications: true, exactAlarm: true, batteryFree: true }),
      takeShared: async () => ({ list: P.shared.splice(0) }),
      doneShared: async (o) => { C.done.push(o); },
      setWidget: async (o) => { C.widget.push(structuredClone(o)); },
      pinWidget: async (o) => { C.pin.push(o.kind); return { ok: P.pinnable }; },
      pinQuick: async () => { C.quick = (C.quick ?? 0) + 1; return { ok: false }; },
      showKeyboard: async () => { C.keyboard++; },
      calState: async () => ({ ok: P.cal.ok }),
      calAsk: async () => { P.cal.ok = P.cal.answer; return { ok: P.cal.ok, asked: true }; },
      calRead: async (o) => ({ list: P.cal.list.filter((x) => !o.drop.includes(x.id)).map(({ text, ...x }) => ({ ...x, mark: text, ...(o.have[x.id] === text ? {} : { text }) })) }),
      // 고친 뒤의 달력은 시험이 미리 정해 둔다
      calApply: async (o) => { P.cal.done.push(o.edit); const x = P.cal.list.find((y) => y.id === o.edit.feed); if (!x || P.cal.lost) return { ok: false }; if (P.cal.next) { x.text = P.cal.next; P.cal.next = null; } return { ok: true }; }
    },
    Lock: {
      state: async () => lock(),
      setApp: async (o) => { touch(); P.app = o.on; return lock(); },
      keepVault: async (o) => { touch(); P.key = o.key; sessionStorage.setItem('key', o.key); return lock(); },
      openVault: async () => { if (!P.key) return {}; C.opened = (C.opened ?? 0) + 1; touch(); return { key: P.key }; },
      forgetVault: async () => { C.forget++; P.key = null; sessionStorage.removeItem('key'); return lock(); }
    },
    Saver: {
      start: async (o) => { C.saveName = o.name; parts.length = 0; return { ok: P.pick }; },
      write: async (o) => { parts.push(o.data); },
      end: async (o) => {
        if (o.cancel) return { size: 0, crc: 0 };
        const all = await new Blob(await Promise.all(parts.map(async (d) => (await fetch(`data:application/octet-stream;base64,${d}`)).arrayBuffer()))).arrayBuffer();
        const u = new Uint8Array(all);
        let crc = -1;
        for (const b of u) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
        let s = '';
        for (let i = 0; i < u.length; i += 30000) s += String.fromCharCode(...u.subarray(i, i + 30000));
        C.saved = btoa(s);
        C.parts = parts.length;
        return { size: u.length, crc: P.spoil ? 1 : (crc ^ -1) >>> 0 };
      }
    },
    App: { exitApp: async () => {} }
  };
  window.CapacitorCustomPlatform = { name: 'android', plugins: {} };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, m]) => ({
      name,
      methods: [...Object.keys(m).map((n) => ({ name: n, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'callback' }]
    })),
    // 휴대폰은 기기의 파일을 이 주소로 내준다
    convertFileSrc: (p) => p,
    nativePromise: (p, m, o) => plugins[p][m](o ?? {}),
    nativeCallback: (p, m, o, cb) => { if (o?.eventName === 'wake') window.wakes.push(cb); if (o?.eventName === 'calendar') (window.calWakes ??= []).push(cb); return 'listener'; }
  };
}

/** 새 노트에 필기를 넣는다. 새 그림 단추는 태블릿 앱에만 있다. */
export async function newDrawing(page) {
  await page.getByRole('button', { name: '새 메모', exact: true }).click();
  await page.locator('.editor').getByRole('button', { name: '필기와 그림', exact: true }).click();
  await page.locator('.sheet').waitFor();
}
