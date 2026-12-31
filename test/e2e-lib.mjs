// 새 화면 시험들이 함께 쓰는 준비 과정
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { startMock } from './mock-dropbox.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
export { devices };

/** 시험할 곳. LIVE에 게시된 주소를 넣으면 따로 빌드하지 않고 그 주소를 연다. */
export const LIVE = process.env.LIVE ?? '';
/** 진짜 전달함으로 시험한다. 지나가는 것은 시험용 드롭박스의 가짜 연결을 감싼 글뿐이고, 꺼내면서 지운다 */
const REAL = !!process.env.REAL_RELAY;
const LANG = { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' };

/**
 * 앱을 띄울 브라우저와 주소를 마련한다.
 * 게시된 앱은 진짜 드롭박스 주소로 나가므로, 이 브라우저에서만 그 이름을 모의 드롭박스로 돌린다. 실제 드롭박스에는 닿지 않는다.
 */
export async function stage(mock, port, outDir) {
  if (!LIVE) {
    process.env.VITE_DBX_API = process.env.VITE_DBX_CONTENT = mock.url;
    // 전달함도 가짜를 쓴다. REAL_RELAY가 아니면 진짜 Firebase에는 닿지 않는다
    if (!REAL) { process.env.VITE_RELAY_API = mock.url; process.env.VITE_RELAY ??= ''; }
    // 처음 여는 기기에 QR이 먼저 나오는 것은 e2e-safe와 e2e-ship이 본다
    process.env.VITE_SAFE_KEY ??= '';
    // 구글 드라이브로 백업하는 것은 e2e-google만 가짜 구글로 본다
    process.env.VITE_GOOGLE_ID ??= '';
    // 모의 드롭박스에서는 앱 키를 직접 적는 화면으로 시험한다. 앱 키가 든 판은 e2e-login과 e2e-ship이 본다.
    process.env.VITE_DBX_KEY ??= '';
    await build({ logLevel: 'error', build: { outDir, ...(process.env.PLAIN ? { minify: false } : {}) } });
    const srv = await preview({ logLevel: 'error', build: { outDir }, preview: { port, strictPort: true } });
    return { url: `http://localhost:${port}/`, browser: await chromium.launch({ env: LANG, ...(REAL && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {}) }), ext: { args: ['--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1'] }, close: () => srv.close() };
  }
  const dir = mkdtempSync(join(tmpdir(), 'journal-live-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mock', '-addext', 'subjectAltName=DNS:api.dropboxapi.com,DNS:content.dropboxapi.com,DNS:firestore.googleapis.com', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
  const cert = readFileSync(`${dir}/cert.pem`);
  const to = new URL(mock.url);
  const srv = createServer({ key: readFileSync(`${dir}/key.pem`), cert }, (q, s) => {
    const up = request({ host: to.hostname, port: to.port, path: q.url, method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); });
    up.on('error', () => s.destroy());
    q.pipe(up);
  });
  await new Promise((r) => srv.listen(port, '127.0.0.1', r));
  // 방금 만든 이 인증서 하나만 믿게 한다. 다른 주소의 인증서는 그대로 확인한다.
  const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const hosts = ['api.dropboxapi.com', 'content.dropboxapi.com', ...(REAL ? [] : ['firestore.googleapis.com'])];
  const net = {
    ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: [...hosts, '*.test'].join(',') } } : {}),
    args: [`--host-resolver-rules=${hosts.map((h) => `MAP ${h}:443 127.0.0.1:${port}`).join(',')},MAP *.test 127.0.0.1`, `--ignore-certificate-errors-spki-list=${spki}`]
  };
  return { url: LIVE, browser: await chromium.launch({ env: LANG, ...net }), ext: net, close: () => srv.close() };
}

/** 드롭박스의 허용 화면. 바로 허용한 것으로 하고 돌려보낸다. */
export const allow = (mock, ctx) => ctx.route('https://www.dropbox.com/**', (r) => {
  const q = Object.fromEntries(new URL(r.request().url()).searchParams);
  mock.state.asked = q;
  return r.fulfill({ status: 302, headers: { location: `${q.redirect_uri}?${new URLSearchParams({ state: q.state, code: 'login-code' })}` } });
});

/** 드롭박스에 연결한다. 앱 키가 든 게시판에서는 로그인 단추를 누른다. */
/** @param wait 메모를 다 받을 때까지 기다린다 */
export async function link(mock, page, wait = true) {
  await page.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  const login = page.getByRole('button', { name: 'Dropbox로 로그인' }).first();
  if (LIVE && await login.count()) {
    await allow(mock, page.context());
    if (!await login.isVisible()) await page.getByText('다른 방법').click();
    await login.click();
    await page.waitForURL((u) => u.href.split('#')[0] === LIVE);
    // 메모가 수백 개면 처음 받는 데 몇 초 걸린다
    if (wait) await page.locator('button.sync.idle').waitFor({ state: 'attached', timeout: 20000 });
    return null;
  }
  await page.getByRole('button', { name: '드롭박스 연결' }).first().click();
  // 게시된 판에는 앱 키가 들어 있어 적는 칸이 없다
  if (!LIVE) await page.getByLabel('App key').fill('testkey');
  await page.getByRole('button', { name: '코드 받기' }).click();
  await page.getByLabel('드롭박스 코드').fill('good-code');
  await page.getByRole('button', { name: '연결', exact: true }).click();
  await page.getByText(/^\s*연결됨/).waitFor();
  const url = await page.evaluate(() => window.__auth);
  await page.getByRole('button', { name: '닫기' }).click();
  return new URL(url);
}

/** 폴더로 들어가 그 안에 새 폴더를 만들고 Inbox로 돌아온다. path의 첫째는 왼쪽 메뉴에 있는 폴더, 나머지는 그 안의 폴더 */
export async function addFolder(p, path, name) {
  await p.locator('.side-head.root', { hasText: path[0] }).locator('.side-fold').click();
  for (const x of path.slice(1)) await p.locator('.folder-row', { hasText: x }).first().click();
  await p.locator('.topbar').getByRole('button', { name: '새 폴더' }).click();
  await p.getByLabel('폴더 이름').fill(name);
  await p.keyboard.press('Enter');
  await p.locator('.folder-row', { hasText: name }).first().waitFor();
  await p.locator('.side .side-item[data-drop]', { hasText: 'Inbox' }).locator('.side-link').click();
}

/** 설정의 한 탭을 연다. 설정이 닫혀 있으면 먼저 연다. @returns 설정 창 */
export async function setting(p, tab) {
  const d = p.getByRole('dialog', { name: 'Setting' });
  if (!await d.count()) {
    const b = p.getByRole('button', { name: 'Setting' }).first();
    // 휴대폰에서는 화면 밖의 메뉴 안에 있다
    if (!await b.isVisible() || (await b.boundingBox()).x < 0) await p.getByRole('button', { name: '메뉴', exact: true }).first().click();
    await b.click();
  }
  await d.waitFor();
  const list = d.getByRole('button', { name: '설정 목록' });
  if (await list.count()) await list.click();
  await d.locator('.settings-tabs button', { hasText: tab }).first().click();
  return d;
}

/** 전체에서 찾기와 Claude에게 묻기의 단축키. seekFast에 넘긴다. */
export const FIND = { code: 'KeyF', key: 'F', ctrlKey: true, shiftKey: true };
export const ASK = { code: 'KeyC', key: 'c', altKey: true };
/**
 * 단축키를 누르고 바로 이어서 글자를 친다. 다른 곳에 있던 커서가 누른 그 자리나 화면을 그린 직후에 찾기 칸으로 와야 한다.
 * 기다리지 않고 보므로 setTimeout처럼 조금이라도 미루면 컴퓨터가 빠르든 느리든 늘 걸린다.
 * @param want 칸에 남아야 하는 글
 * @returns 잘못된 것. 없으면 빈 글
 */
export async function seekFast(p, key, text = '의자abc', want = text) {
  const on = await p.evaluate(async (k) => {
    document.activeElement?.blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { ...k, bubbles: true, cancelable: true }));
    // 누른 일로 화면을 그리는 것은 다음 할 일로 넘어가기 전에 끝난다
    for (let i = 0; i < 5; i++) await null;
    return !!document.activeElement?.matches('.search input');
  }, key);
  if (!on) return '커서가 바로 들어가지 않음';
  await p.keyboard.type(text);
  const got = await p.locator('.search input').inputValue();
  return got === want ? '' : `친 글자가 '${got}'만 남음`;
}

const para = (t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) });
/** 드롭박스에 메모를 미리 넣어 둔다. body의 줄이 '[ ] '나 '[x] '로 시작하면 체크리스트, '# '이면 제목이 된다. */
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
  const { url, browser, ext: net, close } = await stage(mock, port + 1, `dist-e2e-${name}`);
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
        ok(what, false, e.message.split('\n').slice(0, process.env.LONG ? 30 : 4).join(' | '));
        // 떨어진 순간의 화면을 남긴다. 가끔만 떨어지는 까닭을 찾을 때 본다
        const pages = [browser, ...extra].flatMap((x) => (x.contexts ? x.contexts() : [x])).flatMap((c) => c.pages());
        for (const [i, p] of pages.entries()) await p.screenshot({ path: `${out}/fail-${name}-${failed}-${i}.png`, timeout: 3000 }).catch(() => {});
        // 고치면서 볼 때는 첫 실패에서 멈춘다
        if (process.env.STOP) process.exit(1);
      }
    },
    /**
     * @param ext PC 확장 프로그램을 설치한 브라우저를 따로 띄운다
     * @param fresh 처음 여는 기기다. 로그인 화면부터 나온다
     */
    async device({ init, ext, fresh, ...opts }) {
      // 움직임은 e2e-motion이 따로 본다. MOTION=1이면 모든 시험을 움직임을 켜고 돌린다.
      const base = { locale: 'ko-KR', reducedMotion: process.env.MOTION ? 'no-preference' : 'reduce', timezoneId: 'Asia/Seoul', permissions: ['clipboard-read', 'clipboard-write'], ...opts };
      let ctx;
      if (ext) {
        const dir = mkdtempSync(join(tmpdir(), 'journal-ext-'));
        cpSync('extension', join(dir, 'ext'), { recursive: true });
        cpSync('public/icon-192.png', join(dir, 'ext/icon.png'));
        const m = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
        if (!LIVE) m.content_scripts[0].matches = [`${url}*`];
        writeFileSync(join(dir, 'ext/manifest.json'), JSON.stringify(m));
        ctx = await chromium.launchPersistentContext(join(dir, 'profile'), {
          ...base, ...net, channel: 'chromium', headless: true, env: LANG,
          args: [`--disable-extensions-except=${dir}/ext`, `--load-extension=${dir}/ext`, ...net.args]
        });
        extra.push(ctx);
      } else ctx = await browser.newContext(base);
      ctx.setDefaultTimeout(4000);
      // 다른 시험은 로그인 화면을 거치지 않고 시작한다. 로그인 화면은 e2e-safe와 e2e-login이 본다
      if (!fresh) await ctx.addInitScript(() => { try { if (!sessionStorage.getItem('solo-set')) { sessionStorage.setItem('solo-set', '1'); localStorage.setItem('journal-solo', '1'); } } catch { /* 저장소가 없는 화면 */ } });
      // 앱보다 먼저 실행할 것(안드로이드 흉내 등)
      if (init) await ctx.addInitScript(init);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && errors.push(m.text()));
      // 도면을 읽는 일꾼 안에서 막힌 것은 경고에만 남는다
      page.on('console', (m) => m.type() === 'warning' && m.text().includes('Content Security Policy') && errors.push(m.text()));
      page.on('console', (m) => m.type() === 'warning' && process.env.WARN && console.log(`     ${m.text()}`));
      page.on('dialog', (d) => d.accept());
      await page.goto(url);
      return { ctx, page, shot: (n) => page.screenshot({ path: `${out}/${n}.png` }) };
    },
    connect: (page, wait) => link(mock, page, wait),
    async synced(page) {
      // 휴대폰에서는 메뉴를 열지 않아도 눌리게 한다
      await page.locator('button.sync').dispatchEvent('click');
      await page.waitForTimeout(300);
      await page.locator('button.sync.idle').waitFor({ state: 'attached', timeout: 15000 });
    },
    async finish() {
      const bad = errors.filter((e) => !expected.some((x) => e.includes(x)));
      ok('화면 오류 없음', bad.length === 0, [...new Set(bad)].slice(0, 5).join(' || '));
      for (const c of extra) await c.close();
      await browser.close();
      await close();
      mock.close();
      console.log(failed ? `\n실패 ${failed}건` : '\n모두 통과');
      process.exit(failed ? 1 : 0);
    }
  };
}

/** 안드로이드에서 시스템 글자를 z배로 키운 화면을 흉내 낸다. 글자만 커지고 칸의 px은 그대로다. */
export const bigText = (ctx, z) => ctx.route('**/*.css', async (r) => {
  const x = await r.fetch();
  const body = (await x.text())
    .replace(/font-size:\s*([^;}!]+)/g, (m, v) => (/^\s*(inherit|[\d.]+(em|%))\s*$/.test(v) ? m : `font-size:calc(${z} * (${v}))`))
    .replace(/font:\s*([\d.]+)px/g, (m, v) => `font:${v * z}px`);
  await r.fulfill({ response: x, body });
});

/** 안드로이드 앱의 안쪽(android/app/src/main/java) 흉내. 앱보다 먼저 실행한다. */
export function fakeAndroid() {
  window.wakes = [];
  window.calls = { widget: [], done: [], keyboard: 0, haptic: [], pin: [], forget: 0, saved: null };
  window.phone = { shared: [], next: { actions: [], openId: null, query: null, go: null }, finger: 'ok', app: false, key: sessionStorage.getItem('key'), answer: 'ok', pinnable: false, pick: true, cal: { ok: false, answer: true, list: [], done: [], next: null, lost: false } };
  const P = window.phone, C = window.calls;
  const touch = () => { if (P.answer !== 'ok') throw Object.assign(new Error('취소됨'), { code: P.answer }); };
  const lock = () => ({ finger: P.finger, screen: true, app: P.app, vault: !!P.key });
  const parts = [];
  const plugins = {
    Reader: { status: async () => ({ ink: !!P.ink, metered: true }), ink: async (o) => { (C.ink ??= []).push(o); return P.inks?.shift() ?? { text: P.ink }; } },
    Reminders: {
      tidyState: async () => ({ done: 0, error: '' }), setTidy: async () => {}, clearTidy: async () => {},
      heardState: async () => ({ on: false, access: false, ask: true, last: 0, lastApp: '', apps: [] }), setLearned: async () => {},
      finderState: async () => ({ marks: {}, asked: 0 }), setFinder: async () => {},
      setAll: async () => {}, setAuth: async () => {}, clearAuth: async () => {}, askNotifications: async () => {}, askExactAlarm: async () => {}, askBattery: async () => {},
      takeActions: async () => { const n = P.next; P.next = { actions: [], openId: null, query: null, go: null }; return n; },
      linkState: async () => ({ on: !!P.links, can: true }), openLinkSettings: async () => { C.links = (C.links ?? 0) + 1; },
      status: async () => ({ notifications: true, exactAlarm: true, batteryFree: true }),
      takeFaults: async () => ({ list: [...(P.faults ?? [])] }), doneFaults: async (o) => { P.faults = P.faults?.filter((x) => !o.ids.includes(x.id)); },
      takeShared: async () => ({ list: P.shared.splice(0) }),
      doneShared: async (o) => { C.done.push(o); },
      setWidget: async (o) => { C.widget.push(structuredClone(o)); },
      pinWidget: async (o) => { C.pin.push(o.kind); return { ok: P.pinnable }; },
      pinQuick: async () => { C.quick = (C.quick ?? 0) + 1; return { ok: false }; },
      showKeyboard: async () => { C.keyboard++; },
      haptic: async (o) => { C.haptic.push(o.kind); },
      lie: async (o) => { (C.lie ??= []).push(o.on); },
      calState: async () => ({ ok: P.cal.ok }),
      calAsk: async () => { P.cal.ok = P.cal.answer; return { ok: P.cal.ok, asked: true }; },
      calRead: async (o) => ({ list: P.cal.list.filter((x) => !o.drop.includes(x.id) && !o.off.includes(x.account ?? '-')).map(({ text, ...x }) => ({ ...x, mark: text, ...(o.have[x.id] === text ? {} : { text }) })) }),
      // 고친 뒤의 달력은 시험이 미리 정해 둔다
      calApply: async (o) => { P.cal.done.push(o.edit); const x = P.cal.list.find((y) => y.id === o.edit.feed); if (!x || P.cal.lost) return { ok: false }; if (P.cal.next) { x.text = P.cal.next; P.cal.next = null; } return { ok: true }; }
    },
    Lock: {
      state: async () => ({ ...lock(), screen: P.screen !== false }),
      confirm: async (o) => { (C.confirm ??= []).push(o); touch(); },
      setApp: async (o) => { touch(); P.app = o.on; return lock(); },
      keepVault: async (o) => { touch(); P.key = o.key; sessionStorage.setItem('key', o.key); return lock(); },
      openVault: async () => { if (!P.key) return {}; C.opened = (C.opened ?? 0) + 1; touch(); return { key: P.key }; },
      forgetVault: async () => { C.forget++; P.key = null; sessionStorage.removeItem('key'); return lock(); }
    },
    Saver: {
      install: async () => { C.install = (C.install ?? 0) + 1; return { ok: C.install > 1 }; },
      start: async (o) => { C.saveName = o.name; (C.saves ??= []).push({ name: o.name, down: !!o.down }); parts.length = 0; return { ok: P.pick }; },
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
        C.saves.at(-1).data = C.saved;
        C.parts = parts.length;
        return { size: u.length, crc: P.spoil ? 1 : (crc ^ -1) >>> 0 };
      }
    },
    // 휴대폰에 등록된 구글 계정에서 받는 열쇠. 시험이 미리 넣어 둔다
    Google: { token: async (o) => { (C.google ??= []).push(o); if (P.google) throw Object.assign(new Error('안 됨'), { code: P.google }); return { token: P.tokens.shift() }; } },
    // 셀룰러와 절전 모드는 turnLine으로 바꾼다
    Line: {
      state: async () => ({ ...P.line }),
      usage: async (o) => { C.spans = o.spans; return { list: [{ cell: 1_500_000, wifi: 30_000_000 }, { cell: 52_428_800, wifi: 900_000_000 }, { cell: 0, wifi: 2_000_000_000 }] }; },
      worked: async () => ({ since: Date.now() - 3_600_000, count: 4, ms: 130_000, mah: P.mah ?? 0 }),
      openBattery: async () => { C.battery = (C.battery ?? 0) + 1; }
    },
    App: { exitApp: async () => {} }
  };
  P.line = { net: 'wifi', saver: false, plugged: true, free: 100e9, ...JSON.parse(sessionStorage.getItem('line') ?? '{}') };
  const lines = [];
  window.turnLine = (x) => { Object.assign(P.line, x); sessionStorage.setItem('line', JSON.stringify(P.line)); for (const cb of lines) cb({ ...P.line }); };
  window.CapacitorCustomPlatform = { name: 'android', plugins: {} };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, m]) => ({
      name,
      methods: [...Object.keys(m).map((n) => ({ name: n, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'callback' }]
    })),
    // 휴대폰은 기기의 파일을 이 주소로 내준다
    convertFileSrc: (p) => p,
    nativePromise: (p, m, o) => plugins[p][m](o ?? {}),
    nativeCallback: (p, m, o, cb) => { if (o?.eventName === 'wake') window.wakes.push(cb); if (o?.eventName === 'line') lines.push(cb); if (o?.eventName === 'calendar') (window.calWakes ??= []).push(cb); if (o?.eventName === 'backButton') window.goBack = () => cb({ canGoBack: false }); return 'listener'; }
  };
}

/** 새 스케치에서 필기와 제도 가운데 고른다 */
export async function pickMode(page, mode = '필기') {
  await page.getByRole('dialog', { name: '새 스케치 고르기' }).getByRole('button', { name: new RegExp(`^${mode}`) }).click();
  await page.locator('.kit').waitFor();
  // '여는 중…'일 때 그은 획은 종이에 닿지 않는다
  await page.locator('.sheet canvas').first().waitFor({ state: 'attached', timeout: 10000 });
}
/** 태블릿 앱의 새 스케치 단추로 시작한다 */
export async function newSketch(page, mode) {
  await page.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
  await pickMode(page, mode);
}
/** 새 메모에 스케치를 넣는다. 새 스케치 단추는 태블릿 앱에만 있다. */
export async function newDrawing(page, mode) {
  await page.getByRole('button', { name: '새 메모', exact: true }).click();
  await page.locator('.editor').getByRole('button', { name: '스케치', exact: true }).click();
  await pickMode(page, mode);
}

/** 저장된 스케치의 획을 한 종이의 좌표로 모은다. 파일에는 1,123마다 쪽을 나누어 적혀 있다. */
export function planStrokes(ink) {
  const list = Object.entries(ink.pages).flatMap(([i, l]) => l.map((s) => [i * 1123, s]));
  for (const [y, s] of list) {
    s.p = s.p.map((n, i) => (i % 3 === 1 ? n + y : n));
    if (s.g) s.g.p = s.g.p.map((n, i) => (i % 2 ? n + y : n));
    for (const n of s.n ?? []) n.y += y;
  }
  // 쪽마다 나뉘어 있던 것을 그린 차례로 돌려놓는다
  return list.map(([, s]) => s).sort((a, b) => a.at - b.at);
}
/** 스케치의 펜을 고르고, 펼쳐진 설정이 그릴 자리를 가리지 않게 접는다 */
export const takePen = async (page) => {
  const pen = page.locator('.kit').getByRole('button', { name: '펜', exact: true });
  await pen.tap();
  await page.waitForTimeout(80);
  if (await page.locator('.tray').count()) await pen.tap();
};
/** 화면에서 초록 선이 차지하는 자리 */
export const greenBox = (page) => page.evaluate(() => {
  const c = document.querySelector('.board-layer');
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  const { data, width, height } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (data[i] < 30 && data[i + 1] > 200 && data[i + 2] < 140) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  return [(x0 + 0.5) / k + r.x, (y0 + 0.5) / k + r.y, (x1 + 0.5) / k + r.x, (y1 + 0.5) / k + r.y];
});
/**
 * 제도는 열 때마다 그린 것에 맞추어 보인다. 화면에 보이는 초록 선의 자리와 저장된 좌표를 견주어 [배율, 왼쪽, 위]를 구한다.
 * 화면의 자리 = 종이의 좌표 × 배율 + 왼쪽(위)
 */
export async function planView(page, strokes) {
  const pts = strokes.filter((s) => s.g && !s.d && !s.y && !s.r).map((s) => (s.g.k === 'arc' ? s.p.filter((_, i) => i % 3 < 2) : s.g.p));
  const [xs, ys] = [0, 1].map((k) => pts.flatMap((p) => p.filter((_, i) => i % 2 === k)));
  const seen = await greenBox(page);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // 선의 굵기만큼 양쪽이 같이 넓게 보이므로 가운데끼리 맞춘다
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  const [W, H] = [seen[2] - seen[0], seen[3] - seen[1]];
  const k = (W - H) / (w - h) > 0 && Math.abs(w - h) > w / 8 ? (W - H) / (w - h) : W / w;
  return [k, (seen[0] + seen[2]) / 2 - ((box[0] + box[2]) / 2) * k, (seen[1] + seen[3]) / 2 - ((box[1] + box[3]) / 2) * k];
}
/**
 * 제도 화면의 자. 처음 그은 방의 네 모서리(화면의 자리)를 알려 주면, 닫았다 열어 배율이 바뀐 뒤에도
 * X와 Y가 처음 화면에서의 자리를 지금 화면의 자리로 바꾸어 준다.
 */
export function planRuler(page, b) {
  let [now, was] = [null, null];
  const to = (n, i) => (now ? ((n + (i ? b.y : b.x) - was[i + 1]) / was[0]) * now[0] + now[i + 1] : n + (i ? b.y : b.x));
  const r = {
    X: (x) => to(x, 0),
    Y: (y) => to(y, 1),
    /** 종이의 좌표를 화면의 자리로 */
    S: ([x, y]) => [x * now[0] + now[1], y * now[0] + now[2]],
    /** 처음 화면에서의 길이를 지금 화면의 길이로 */
    far: (n) => (now ? (n / was[0]) * now[0] : n),
    get k() { return now[0]; },
    /** 처음 화면에서의 배율 */
    get k0() { return was[0]; },
    /** 처음 그은 방의 왼쪽 위와 오른쪽 아래가 처음 화면의 어디였는지. 맨 처음 닫았을 때 부른다. */
    first(strokes, [x0, y0, x1]) {
      if (was) return;
      const g = strokes.find((s) => s.g?.closed && !s.y).g.p;
      const [l, t, r] = [Math.min(...g.filter((_, i) => !(i % 2))), Math.min(...g.filter((_, i) => i % 2)), Math.max(...g.filter((_, i) => !(i % 2)))];
      const k = (x1 - x0) / (r - l);
      was = [k, x0 + b.x - l * k, y0 + b.y - t * k];
    },
    /** 다시 연 화면에 자를 맞춘다 */
    async look(strokes) { now = await planView(page, strokes); }
  };
  return r;
}
/** 두 손가락을 벌려 화면 가운데를 크게 본다. n은 배율이다. */
export async function planZoom(cdp, b, n) {
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  const far = Math.min(b.width * 0.47, b.height * 2);
  const at = (d) => [{ x: x - d, y, id: 0, radiusX: 12, radiusY: 12 }, { x: x + d, y, id: 1, radiusX: 12, radiusY: 12 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(far / n) });
  for (let i = 1; i <= 16; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(far / n + ((far - far / n) * i) / 16) }); await new Promise((r) => setTimeout(r, 16)); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await new Promise((r) => setTimeout(r, 700));
}

/** 드롭박스가 그 주소에서 내어 줄 코드. 짧은 연결만 달라고 했는지에 따라 다르다 */
export const codeFor = (url) => (new URL(url).searchParams.get('token_access_type') === 'online' ? 'brief-code' : 'app-code');
