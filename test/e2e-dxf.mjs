// 스케치를 AutoCAD 파일로: 맞지 않는 치수 알리기, 고치러 가기, 공유와 드롭박스에 저장
import { readFileSync, writeFileSync } from 'node:fs';
import { devices, fakeAndroid, greenBox, newSketch, planZoom, start, takePen } from './e2e-lib.mjs';

const out = process.argv[2] ?? 'test-shots';
const t = await start('dxf', 9207, out);
const { mock, ok, step, expected } = t;
mock.put('/업무/현장/견적.txt', Buffer.from('1'));
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
await tb.ctx.addInitScript(() => {
  const files = {};
  const add = (name, plugin) => {
    window.Capacitor.PluginHeaders.push({ name, methods: Object.keys(plugin).map((n) => ({ name: n, rtype: 'promise' })) });
    const was = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise = (p, m, o) => (p === name ? plugin[m](o ?? {}) : was(p, m, o));
  };
  add('Filesystem', { writeFile: async (o) => { files[`file:///${o.path}`] = o.data; return { uri: `file:///${o.path}` }; } });
  add('Share', { share: async (o) => { window.calls.shared = { path: o.files[0], data: files[o.files[0]] }; return {}; } });
});
await P.reload();
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
const draw = async (c, hold = true) => {
  await pen('mousePressed', ...c[0]);
  for (let i = 1; i < c.length; i++) for (let k = 1; k <= 14; k++) await pen('mouseMoved', c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 14, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / 14);
  if (hold) await wait(520);
  await pen('mouseReleased', ...c[c.length - 1]);
  await wait(80);
};
const dab = async (x, y) => { await pen('mousePressed', x, y); await wait(40); await pen('mouseReleased', x, y); await wait(100); };
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id, radiusX: 12, radiusY: 12 })) });
const tap = async (x, y) => { await wait(560); await touch('touchStart', [[x, y]]); await wait(50); await touch('touchEnd', []); await wait(260); };
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const keypad = P.locator('.keypad');
const type = async (n) => { for (const c of String(n)) await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap(); };
const done = () => keypad.getByRole('button', { name: '확인' }).tap();
const box = P.locator('.cad-send');
const press = (name, at = box) => at.getByRole('button', { name, exact: true }).tap();
const open = async () => {
  await wait(300);
  await tool('더 보기').tap();
  await P.locator('.popover').getByRole('button', { name: 'AutoCAD(DXF)로 보내기' }).tap();
  await box.waitFor();
};
/** 레이어마다 무엇이 몇 개 들었는지 */
const read = (text) => {
  const l = text.split('\r\n');
  const from = l.indexOf('ENTITIES');
  const n = {};
  let kind = '';
  for (let i = from + 1; i < l.length - 1; i += 2) {
    const [c, v] = [+l[i], l[i + 1]];
    if (c === 0) kind = v;
    if (c === 8) n[`${v}/${kind}`] = (n[`${v}/${kind}`] ?? 0) + 1;
    if (v === 'OBJECTS') break;
  }
  return n;
};
const shared = async (name) => {
  const s = await P.evaluate(() => window.calls.shared);
  const text = Buffer.from(s.data, 'base64').toString('utf8');
  writeFileSync(`${out}/${name}.dxf`, text);
  return { file: s.path.split('/').at(-1), text, n: read(text) };
};

await newSketch(P, '제도');
await wait(300);
const b = await P.locator('.board').boundingBox();
// 1px이 10 mm쯤 되게 크게 본다
await planZoom(cdp, b, 5);
const X = (x) => b.x + x;
const Y = (y) => b.y + y;

await step('치수가 없는 스케치', async () => {
  await tool('더 보기').tap();
  ok('빈 종이에는 보내기가 없다', await P.locator('.popover').getByRole('button', { name: 'AutoCAD(DXF)로 보내기' }).count() === 0);
  await P.keyboard.press('Escape');
  await takePen(P);
  await draw([[X(300), Y(180)], [X(860), Y(183)], [X(857), Y(560)], [X(303), Y(556)], [X(301), Y(186)]]);
  await draw([[X(600), Y(190)], [X(603), Y(566)]]);
  await tool('문').tap();
  await dab(X(400), Y(557));
  await open();
  ok('그린 모양만 담는다고 알린다', (await box.innerText()).includes('벽에 적은 치수가 없어'), await box.innerText());
  await P.evaluate(() => window.goBack());
  await wait(200);
  ok('뒤로 가기는 창만 닫는다', await box.count() === 0 && await sheet.count() === 1);
});

await step('맞지 않는 치수', async () => {
  await tap(X(450), Y(181));
  if (await keypad.getByRole('button', { name: '벽 전체' }).count()) await press('벽 전체', keypad);
  await type(5600);
  await done();
  await tap(X(560), Y(557));
  await press('이 칸만', keypad);
  await type(3000);
  await done();
  await tap(X(720), Y(557));
  await type(2500);
  await done();
  // 숫자판에 가린 벽을 보이느라 옮겨졌을 수 있으므로 벽을 화면에서 찾는다
  const [left, top, , low] = await greenBox(P);
  await tap(left, (top + low) / 2);
  await type(4200);
  await done();
  await open();
  await tb.shot('01-clash');
  const text = await box.innerText();
  ok('어느 치수끼리 얼마나 어긋나는지 보인다', /5,600/.test(text) && /3,000/.test(text) && /2,500/.test(text) && text.includes('5,500') && text.includes('100 mm 어긋납니다'), text);
  ok('보내는 단추는 원본만 있다', await box.getByRole('button', { name: '공유' }).count() === 0);
  await press('그린 모양(원본)만 보내기');
  await press('공유');
  await box.waitFor({ state: 'detached' });
  const s = await shared('raw');
  ok('원본만 들어 있다', s.file.endsWith('_원본.dxf') && Object.keys(s.n).every((k) => k.startsWith('원본/')), JSON.stringify([s.file, s.n]));
});

await step('숫자를 눌러 고친다', async () => {
  await open();
  await press('2,500');
  await keypad.waitFor();
  ok('그 치수의 숫자판이 열린다', (await keypad.locator('.keypad-value').innerText()).includes('2,500'), await keypad.innerText());
  await tb.shot('02-fix');
  // 고치지 않고 닫으면 다시 묻지 않는다
  await done();
  await wait(300);
  ok('고치지 않고 닫으면 창이 다시 뜨지 않는다', await box.count() === 0);
  await open();
  await press('2,500');
  await type(2600);
  await done();
  await box.waitFor();
  ok('고치고 닫으면 다시 살펴 보인다', (await box.innerText()).includes('5,600 × 4,200'), await box.innerText());
  await tb.shot('03-ready');
  await press('공유');
  await box.waitFor({ state: 'detached' });
  const s = await shared('fit');
  ok('벽은 낱개 선이고 문 자리만 끊긴다', s.n['벽/LINE'] === 6 && s.n['문창/INSERT'] === 1, JSON.stringify(s.n));
  ok('치수 네 개가 치수 객체로 들어간다', s.n['치수/DIMENSION'] === 4, JSON.stringify(s.n));
  ok('원본도 함께 들어 있다', s.n['원본/LINE'] > 6 && s.n['원본/MTEXT'] >= 5, JSON.stringify(s.n));
});

await step('드롭박스에 저장', async () => {
  await open();
  await press('드롭박스에 저장');
  const move = P.locator('.drive-move');
  await move.getByRole('button', { name: '업무' }).tap();
  await move.getByRole('button', { name: '현장' }).tap();
  await tb.shot('04-folder');
  await press('‘현장’에 저장', move);
  await P.locator('.toast', { hasText: '드롭박스 ‘현장’에' }).waitFor();
  const files = () => [...mock.files.keys()].filter((k) => k.endsWith('.dxf'));
  ok('고른 폴더에 도면이 있다', files().length === 1 && files()[0].startsWith('/업무/현장/'), files().join());
  const first = mock.text(files()[0]);
  ok('올린 파일이 온전하다', first.endsWith('EOF\r\n') && read(first)['치수/DIMENSION'] === 4);
  await open();
  await press('드롭박스 ‘현장’에 저장');
  await box.waitFor({ state: 'detached' });
  await wait(300);
  ok('다음부터는 바로 저장하고, 앞의 것을 덮지 않는다', files().length === 2 && mock.text(files()[0]) === first, files().join());
  await tb.ctx.setOffline(true);
  expected.push('ERR_INTERNET_DISCONNECTED');
  await open();
  await press('드롭박스 ‘현장’에 저장');
  await P.locator('.toast', { hasText: '인터넷에 연결되어 있어야' }).waitFor();
  ok('연결이 없으면 창이 남아 공유로 보낼 수 있다', await box.getByRole('button', { name: '공유' }).isEnabled());
  await press('취소');
  await tb.ctx.setOffline(false);
});

await step('휴대폰과 컴퓨터', async () => {
  await tool('필기 닫기').tap();
  await wait(500);
  await t.synced(P);
  const ph = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 } });
  const M = ph.page;
  await t.connect(M);
  await M.locator('.note-open, .row, .card').first().tap();
  await M.locator('.sheet-open').tap();
  await M.locator('.kit').waitFor();
  await M.getByRole('button', { name: '더 보기', exact: true }).last().tap();
  await M.locator('.popover').getByRole('button', { name: 'AutoCAD(DXF)로 보내기' }).tap();
  const d = M.locator('.cad-send');
  await d.waitFor();
  await ph.shot('05-phone');
  const r = await d.boundingBox();
  ok('휴대폰에서 창이 넘치지 않는다', r.x >= 0 && r.x + r.width <= 360 && r.y >= 0 && r.y + r.height <= 740, JSON.stringify(r));
  const [file] = await Promise.all([M.waitForEvent('download'), d.getByRole('button', { name: '이 기기에 저장' }).tap()]);
  ok('브라우저에서는 내려받는다', file.suggestedFilename().endsWith('.dxf') && readFileSync(await file.path(), 'utf8').endsWith('EOF\r\n'), file.suggestedFilename());
});

await t.finish();
