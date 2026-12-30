// 상주 기기: 켜기, 화면 없는 페이지가 하는 동기화와 백업, 되살리기, 이상 감시, 다른 기기에서 보기, 기기 바꾸기: node test/e2e-resident.mjs [스크린샷 폴더]
// 앱을 닫아도 떠 있는 서비스(ResidentService.java)는 흉내만 낸다. 폴더에 쓰는 일은 ResidentTest.java가 본다.
import { devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';

process.env.VITE_SAFE_KEY = 'safekey12345abc';
const { mock, ok, step, device, connect, synced, finish, expected } = await start('resident', 9441);
const BOX = '/앱/Journal Safe 7';
const TAB = '상주 기기';
mock.state.box = BOX;
seed(mock, [
  { title: '배수 펌프 점검', body: '두 대 모두 자동으로 돌려 본다', at: '2026-12-20T10:00:00+09:00' },
  {
    title: '방화문 기록', body: '층마다 사진으로 남긴다', at: '2026-12-21T10:00:00+09:00', attachments: [{ id: 'list-1.zip', name: '층별 목록.zip', mime: 'application/zip', size: 40_000 }],
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '층마다 사진으로 남긴다' }] }, { type: 'fileChip', attrs: { attId: 'list-1.zip', name: '층별 목록.zip' } }] }
  },
  ...Array.from({ length: 12 }, (_, i) => ({ title: `지울 메모 ${i}`, body: '한꺼번에 지운다', at: '2026-12-22T10:00:00+09:00' }))
]);

mock.put('/Journal/files/list-1.zip', Buffer.alloc(40_000, 5));

/** 앱 화면에는 설정 화면이 부르는 것을, 화면 없는 페이지에는 ResidentPage.java가 해 주는 것을 만들어 둔다. 폴더는 두 화면이 함께 본다. */
function fakeResident() {
  const read = () => JSON.parse(localStorage.getItem('fake-resident') ?? '{"on":false,"live":false,"wifi":true,"plugged":true,"folder":{"path":"","card":false,"ok":false,"files":[]}}');
  const write = (p) => localStorage.setItem('fake-resident', JSON.stringify({ ...read(), ...p }));
  window.box = { read, write };
  const heads = (o) => Object.entries(o).map(([name, m]) => ({ name, methods: Object.keys(m).map((n) => ({ name: n, rtype: 'promise' })) }));
  if (!location.pathname.endsWith('/resident.html')) {
    const resident = {
      state: async () => read(),
      set: async (o) => write({ on: o.on, live: o.on }),
      now: async (o) => { localStorage.setItem('fake-ask', o.what); return { ok: read().live }; },
      pick: async () => { write({ folder: { path: 'Journal 백업', card: true, ok: true, files: [] } }); return { ok: true }; }
    };
    const old = window.Capacitor;
    window.Capacitor = { ...old, PluginHeaders: [...old.PluginHeaders, ...heads({ Resident: resident })], nativePromise: (p, m, o) => (p === 'Resident' ? resident[m](o ?? {}) : old.nativePromise(p, m, o)) };
    return;
  }
  window.JournalResident = {};
  window.did = { done: [], open: [], quit: 0, files: {} };
  let parts = null;
  const crc = (u) => { let c = -1; for (const b of u) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
  const all = () => { const u = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { u.set(p, at); at += p.length; } return u; };
  const plugins = {
    Resident: {
      ready: async () => { window.did.ready = true; }, alive: async () => {},
      done: async (o) => { window.did.done.push(o.said); }, quit: async () => { window.did.quit++; write({ on: false, live: false }); },
      folder: async () => read().folder,
      thaws: async () => read().thaws ?? { count: 0, last: 0 },
      open: async (o) => { if (window.did.fail) throw Object.assign(new Error('저장할 폴더에 파일을 만들지 못했습니다'), { code: 'IOException' }); window.did.open.push(o.name); parts = []; },
      write: async (o) => { parts.push(Uint8Array.from(atob(o.data), (c) => c.charCodeAt(0))); },
      check: async () => { const u = all(); return { size: u.length, crc: window.did.spoil ? 1 : crc(u) }; },
      keep: async (o) => { const u = all(); window.did.files[o.name] = u; const f = read().folder; write({ folder: { ...f, files: [{ name: o.name, size: u.length, at: Date.now() }, ...f.files].slice(0, o.keep) } }); parts = null; },
      cancel: async () => { parts = null; }
    },
    WebPages: { get: async () => { throw new Error('사이트에 연결하지 못했습니다'); }, snap: async () => { throw new Error('없음'); }, drop: async () => {} },
    Reminders: { takeFaults: async () => ({ list: [] }), doneFaults: async () => {} }
  };
  window.CapacitorCustomPlatform = { name: 'android', plugins: {} };
  window.Capacitor = { PluginHeaders: heads(plugins), convertFileSrc: (p) => p, nativePromise: (p, m, o) => plugins[p][m](o ?? {}), nativeCallback: () => Promise.reject(new Error('화면이 없습니다')) };
}
const init = `if (location.protocol.startsWith('http')) { (${fakeAndroid})();(${fakeResident})() }`;
const phone = () => device({ ...devices['Pixel 7'], init });
const ph = await phone();
const P = ph.page;
const HOME = new URL('.', P.url()).href;
const row = (p, t) => p.locator('article', { hasText: t });
const sealed = () => [...mock.files.keys()].filter((k) => k.startsWith(`${BOX.toLowerCase()}/notes/`)).length;
let spare = '';
const shut = async (p) => {
  const d = p.getByRole('dialog', { name: 'Setting' });
  await d.getByLabel('닫기').click();
  await d.waitFor({ state: 'detached' });
};

/** 화면 없는 페이지를 연다 */
async function quiet(ctx) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => ok('화면 없는 페이지의 오류', false, e.message));
  p.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && ok('화면 없는 페이지의 오류', false, m.text()));
  await p.goto(`${HOME}resident.html`);
  await p.waitForFunction(() => window.did.ready, null, { timeout: 15000 });
  return p;
}
/** 서비스가 일할 차례를 알려 준 것으로 하고 마칠 때까지 기다린다. @returns 알림에 보일 말 */
const tick = (p, t = {}) => p.evaluate(async (o) => {
  const n = window.did.done.length;
  window.residentTick({ wifi: true, plugged: true, shown: false, ask: '', ...o });
  for (let i = 0; window.did.done.length === n; i++) { if (i > 600) throw new Error('마치지 않음'); await new Promise((r) => setTimeout(r, 50)); }
  return window.did.done.at(-1);
}, t);
/** 이 기기에 둔 첨부의 이름. drop이 있으면 하나를 없앤다 */
const stored = (p, drop) => p.evaluate(async (id) => {
  const db = await new Promise((r) => { const q = indexedDB.open('journal'); q.onsuccess = () => r(q.result); });
  const t = db.transaction('files', 'readwrite').objectStore('files');
  if (id) await new Promise((r) => { const q = t.delete(id); q.onsuccess = r; });
  const l = await new Promise((r) => { const q = t.getAllKeys(); q.onsuccess = () => r(q.result); });
  db.close();
  return l;
}, drop);
/** 이 기기에 적어 둔 것을 고친다 */
const own = (p, set) => p.evaluate(async (s) => {
  const name = (await indexedDB.databases()).map((d) => d.name).find((n) => /journal|rememo/i.test(n));
  const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
  const t = db.transaction('kv', 'readwrite').objectStore('kv');
  const was = await new Promise((r) => { const q = t.get('resident'); q.onsuccess = () => r(q.result); });
  if (s) await new Promise((r) => { const q = t.put({ ...was, ...s }, 'resident'); q.onsuccess = r; });
  db.close();
  return was;
}, set);

await step('암호화', async () => {
  await connect(P);
  await synced(P);
  await P.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  let d = await setting(P, TAB);
  await d.getByLabel('이 기기를 상주 기기로').click();
  await d.getByText('일하고 있음').waitFor();
  ok('암호화하지 않았으면 백업 대신 할 일을 알려 준다', await d.getByText('드롭박스 암호화를 켜 주세요').isVisible() && await d.getByRole('button', { name: '폴더 고르기' }).count() === 0);
  await d.getByLabel('이 기기를 상주 기기로').click();
  await d.getByText('아직 정한 상주 기기가 없습니다').waitFor();
  await shut(P);
  d = await setting(P, '잠금과 암호화');
  await d.getByRole('button', { name: '암호화 준비하기' }).click();
  await d.getByRole('button', { name: '드롭박스에서 허용하기' }).click();
  await d.getByLabel('암호화 폴더 코드').fill('app-code');
  await d.getByRole('button', { name: '다음' }).click();
  await d.getByRole('list', { name: '복구 열쇠' }).waitFor();
  const parts = await d.locator('.spare b').allInnerTexts();
  spare = parts.join('-');
  await d.getByRole('button', { name: '적었습니다' }).click();
  for (const n of await d.locator('input[aria-label^="복구 열쇠"]').evaluateAll((l) => l.map((x) => Number(/(\d)번째/.exec(x.ariaLabel)[1])))) await d.getByLabel(`복구 열쇠 ${n}번째 묶음`).fill(parts[n - 1]);
  await d.getByRole('button', { name: '확인', exact: true }).click();
  await d.getByLabel('위 목록에 없는 기기에서는 Journal을 쓰지 않습니다').check({ timeout: 15000 });
  await d.getByRole('button', { name: '암호화 시작' }).click();
  await d.getByText('원래 파일은 남아 있지 않습니다').waitFor({ timeout: 30000 });
  await shut(P);
  ok('메모가 암호화 폴더로 옮겨졌다', sealed() === 14, sealed());
});

await step('켜고 폴더 고르기', async () => {
  const d = await setting(P, TAB);
  await d.getByLabel('이 기기를 상주 기기로').click();
  await d.getByText('일하고 있음').waitFor();
  ok('백업 주기의 기본값은 일주일이다', await d.getByLabel('백업 주기').inputValue() === '7');
  ok('폴더를 고르기 전에는 백업하지 못한다', await d.getByRole('button', { name: '지금 백업' }).isDisabled());
  await ph.shot('resident-01-on');
  await d.getByRole('button', { name: '폴더 고르기' }).click();
  await d.getByText('SD카드 · Journal 백업').waitFor();
  ok('폴더를 고르면 바로 한 번 백업하게 한다', await P.evaluate(() => localStorage.getItem('fake-ask')) === 'backup' && await d.getByText('백업하고 있습니다').isVisible());
  await shut(P);
});

let R, file;
await step('앱을 닫아 둔 동안 동기화하고 백업한다', async () => {
  // 올리지 못한 메모를 남겨 두고 앱을 닫는다
  await P.route(`${mock.url}/**`, (r) => r.abort());
  expected.push('net::ERR_FAILED');
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.type('닫기 직전에 쓴 글');
  await P.keyboard.press('Escape');
  await P.locator('.editor').waitFor({ state: 'detached' });
  await P.waitForTimeout(500);
  const before = sealed();
  const had = (await stored(P)).includes('list-1.zip');
  await stored(P, 'list-1.zip');
  R = await quiet(ph.ctx);
  await P.goto('about:blank');
  await P.unrouteAll();
  const quietly = mock.calls.length;
  ok('Wi-Fi가 아니면 아무것도 하지 않는다', await tick(R, { wifi: false }) === '' && sealed() === before && mock.calls.length === quietly && await R.evaluate(() => window.did.open.length) === 0);
  const said = await tick(R);
  ok('앱을 닫아 둔 동안 첨부도 받아 둔다', had && (await stored(R)).includes('list-1.zip'), `${had} ${(await stored(R)).join()}`);
  ok('앱을 닫아 두어도 쓴 메모를 올린다', sealed() === before + 1, `${before} → ${sealed()}`);
  const { files, open } = await R.evaluate(() => ({ files: Object.fromEntries(Object.entries(window.did.files).map(([k, u]) => { let s = ''; for (let i = 0; i < u.length; i += 30000) s += String.fromCharCode(...u.subarray(i, i + 30000)); return [k, btoa(s)]; })), open: window.did.open }));
  ok('첫 백업을 바로 만든다', open.length === 1 && /^Journal-auto-\d{4}-\d\d-\d\d\.zip$/.test(open[0]) && !!files[open[0]], open.join());
  file = Buffer.from(files[open[0]], 'base64');
  ok('백업에 글이나 복구 열쇠가 그대로 보이지 않는다', file.length > 1000 && !['배수 펌프', '닫기 직전', spare, spare.replaceAll('-', '')].some((x) => file.includes(Buffer.from(x))));
  ok('알림에 마지막 백업을 적는다', /마지막 백업 \d+월 \d+일/.test(said), said);
  await tick(R);
  ok('때가 되지 않았으면 다시 만들지 않는다', await R.evaluate(() => window.did.open.length) === 1);
  await own(R, { backup: { at: Date.now() - 9 * 86_400_000, size: 1, card: true, missing: 0 } });
  // 앱 화면이 열려 있으면 동기화는 그쪽에 맡기고 백업만 한다
  await tick(R, { shown: true });
  ok('한 주가 지나면 다시 만든다', await R.evaluate(() => window.did.open.length) === 2);
});

await step('복구 열쇠로 되살리기', async () => {
  const w = await device({ viewport: { width: 1280, height: 860 } });
  const W = w.page;
  await setting(W, '백업과 가져오기');
  await W.getByRole('button', { name: '백업에서 되살리기' }).click();
  const [fc] = await Promise.all([W.waitForEvent('filechooser'), W.getByRole('button', { name: '백업 파일 고르기' }).click()]);
  await fc.setFiles({ name: 'Journal-auto-2026-12-28.zip', mimeType: 'application/zip', buffer: file });
  await W.getByLabel('백업 암호 또는 복구 열쇠', { exact: true }).fill('0000-0000-0000-0000-0000-0000-0000');
  await W.getByRole('button', { name: '열기', exact: true }).click();
  await W.getByText('복구 열쇠가 맞지 않습니다').waitFor();
  await W.getByLabel('백업 암호 또는 복구 열쇠', { exact: true }).fill(spare.toLowerCase());
  await W.getByRole('button', { name: '열기', exact: true }).click();
  await W.getByText('에 만든 백업입니다').waitFor();
  await W.getByRole('button', { name: '되살리기', exact: true }).click();
  await W.getByText('없던 메모를 되살렸습니다').waitFor();
  await shut(W);
  ok('드롭박스에 연결하지 않은 PC에서도 되살린다', await row(W, '닫기 직전에 쓴 글').count() === 1 && await row(W, '배수 펌프 점검').count() === 1);
  await w.ctx.close();
});

await step('암호화한 자리에서 비우기', async () => {
  await P.goto(HOME);
  const d = await setting(P, '받아 두기와 배터리');
  await d.getByRole('button', { name: '그 밖의 첨부 비우기' }).click();
  await P.getByText('1개를 비웠습니다').waitFor();
  ok('암호화한 폴더에 있는 것을 확인하고 비운다', !(await stored(P)).includes('list-1.zip'));
  await shut(P);
  await P.goto('about:blank');
  await tick(R);
  ok('비운 것은 상주 기기도 다시 받지 않는다', !(await stored(R)).includes('list-1.zip'));
});

await step('이상 감시', async () => {
  const again = async () => { await P.goto(HOME); await row(P, '배수 펌프 점검').waitFor({ timeout: 15000 }); await synced(P); };
  await own(R, { told: {} });
  await tick(R, { ask: 'watch' });
  await again();
  ok('문제가 없으면 메모를 남기지 않는다', await row(P, '[Journal 상주 기기]').count() === 0);
  // SD카드를 뺐다
  await R.evaluate(() => { const f = window.box.read().folder; window.box.write({ folder: { ...f, ok: false } }); });
  await tick(R, { ask: 'watch', shown: true });
  await again();
  const n = row(P, '백업을 둘 폴더를 열 수 없습니다');
  await n.waitFor();
  ok('Inbox 맨 위에 적는다', (await P.locator('article').first().innerText()).includes('백업을 둘 폴더'));
  await ph.shot('resident-02-inbox');
  await n.click();
  const text = await P.locator('.ProseMirror').innerText();
  ok('위에는 사용자에게 할 말, 아래에는 Claude에게 넘길 것을 적는다', text.indexOf('SD카드를 다시 끼우거나') > 0 && text.indexOf('SD카드를 다시 끼우거나') < text.indexOf('아래는 Claude에게') && text.includes('BackupFolder.java'), text);
  ok('메모의 제목이나 글은 적지 않는다', !/배수 펌프|방화문|지울 메모/.test(text));
  await ph.shot('resident-03-note');
  await P.keyboard.press('Escape');
  const d = await setting(P, TAB);
  await d.getByText('폴더를 열 수 없습니다').waitFor();
  await ph.shot('resident-04-folder');
  await shut(P);
  await R.evaluate(() => { const f = window.box.read().folder; window.box.write({ folder: { ...f, ok: true } }); });

  // 다른 기기에서 메모를 한꺼번에 지웠다
  await tick(R, { ask: 'watch' });
  await P.locator('.board, main').first().waitFor();
  for (const k of [...mock.files.keys()].filter((x) => x.startsWith(`${BOX.toLowerCase()}/notes/`)).slice(0, 12)) mock.removePath(k);
  await tick(R, { ask: 'watch' });
  const held = () => R.evaluate(() => new Promise((yes) => { const q = indexedDB.open('journal'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('held'); g.onsuccess = () => { q.result.close(); yes(g.result?.ids?.length ?? 0); }; }; }));
  ok('한꺼번에 없어지면 지우지 않고 멈춘다', await held() === 12, String(await held()));
  await again();
  await row(P, '메모가 한꺼번에 없어지려 해서 멈췄습니다').waitFor();
  ok('한꺼번에 없어지면 알린다', await row(P, '메모가 한꺼번에 없어지려 해서 멈췄습니다').count() === 1);
  // 휴대폰에서 지워도 된다고 답하면 상주 기기도 따른다
  await P.getByRole('button', { name: '이 기기에서도 지우기' }).click();
  await P.getByRole('button', { name: '이 기기에서도 지우기' }).waitFor({ state: 'detached' });
  await synced(P);
  await tick(R, { ask: 'watch' });
  ok('한 기기에서 답하면 상주 기기도 따른다', await held() === 0, String(await held()));
});

await step('얼었다가 되살아난 일', async () => {
  const thaw = (count) => P.evaluate((n) => window.box.write({ thaws: { count: n, last: Date.now() - 60000 } }), count);
  const told = async () => { await tick(R, { ask: 'watch' }); await P.goto(HOME); await P.locator('article').first().waitFor({ timeout: 15000 }); await synced(P); return row(P, '상주 기기가 자주 멈춥니다').count(); };
  await own(R, { told: {} });
  let d = await setting(P, TAB);
  ok('멈춘 적이 없으면 그 줄이 없다', await d.getByText('스스로 다시 시작함').count() === 0);
  await thaw(2);
  await d.getByText('스스로 다시 시작함: 지난 하루 2번').waitFor();
  ok('몇 번이면 설정에만 보이고 할 일을 시키지 않는다', await d.getByText('절전 예외 앱').count() === 0);
  ok('몇 번으로는 Inbox에 적지 않는다', await told() === 0);
  await thaw(6);
  d = await setting(P, TAB);
  await d.getByText('스스로 다시 시작함: 지난 하루 6번').waitFor();
  ok('잦으면 할 일을 알려 준다', await d.getByText('절전 예외 앱').isVisible());
  await ph.shot('resident-07-thaws');
  ok('잦으면 Inbox에 적는다', await told() === 1);
  await thaw(0);
});

await step('백업 실패', async () => {
  await own(R, { backup: undefined });
  const had = await R.evaluate(() => window.box.read().folder.files.length);
  await R.evaluate(() => { window.did.spoil = true; });
  const said = await tick(R, { ask: 'backup' });
  ok('저장된 것이 쓴 것과 다르면 백업으로 치지 않는다', /다시 해 보고/.test(said) && await R.evaluate(() => window.box.read().folder.files.length) === had && (await own(R)).fails === 1, said);
  await R.evaluate(() => { window.did.spoil = false; window.did.fail = true; });
  await tick(R, { ask: 'backup' });
  await P.goto(HOME);
  const d = await setting(P, TAB);
  await d.getByText('마지막 백업에 실패했습니다. 저장할 폴더에 파일을 만들지 못했습니다(IOException)').waitFor();
  await R.evaluate(() => { window.did.fail = false; });
  await tick(R, { ask: 'backup' });
  await d.getByText('마지막 백업에 실패했습니다').waitFor({ state: 'detached' });
  await ph.shot('resident-05-ok');
  await shut(P);
});

await step('다른 기기에서 보고 바꾸기', async () => {
  const q = await phone();
  const Q = q.page;
  await connect(Q, false);
  await Q.getByLabel('복구 열쇠').fill(spare);
  await Q.keyboard.press('Enter');
  await synced(Q);
  const d = await setting(Q, TAB);
  await d.getByText('마지막 소식').waitFor();
  ok('다른 기기의 상주 기기와 마지막 백업을 보여 준다', await d.getByText(/백업 일주일마다 · 마지막 백업 .*SD카드/).isVisible(), await d.innerText());
  await q.shot('resident-06-other');
  await d.getByLabel('이 기기를 상주 기기로').click();
  await d.getByText('일하고 있음').waitFor();
  const S = await quiet(q.ctx);
  await tick(S);
  await own(R, { sent: Date.now() - 2 * 3_600_000 });
  await tick(R);
  ok('나중에 정한 기기가 맡고 먼저 것은 스스로 그만둔다', await R.evaluate(() => window.did.quit) === 1 && await S.evaluate(() => window.did.quit) === 0);
  await P.goto(HOME);
  const e = await setting(P, TAB);
  await e.getByText('이 기기는 그만두었습니다').waitFor();
  ok('그만둔 기기의 스위치가 꺼져 있다', !await e.getByLabel('이 기기를 상주 기기로').isChecked());
  await d.getByLabel('이 기기를 상주 기기로').click();
  await d.getByText('아직 정한 상주 기기가 없습니다').waitFor();
  await q.ctx.close();
});

await step('브라우저에서 열면 Journal로 보낸다', async () => {
  const w = await device({});
  await w.page.goto(`${HOME}resident.html`);
  await w.page.waitForURL(HOME);
  ok('Journal로 간다', true);
});

await finish();
