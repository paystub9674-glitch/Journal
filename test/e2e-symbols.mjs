// 스케치의 기호: 서랍에서 골라 놓기, 벽에 붙이기, 줄지어 놓기, 옮기고 돌리고 늘리기, 직접 그린 것 담기, 도면의 블록 가져오기, 기기 사이에 나누기
import { writeFileSync } from 'node:fs';
import { devices, fakeAndroid, start } from './e2e-lib.mjs';

const out = process.argv[2] ?? 'test-shots';
const t = await start('symbols', 9069, out);
const { mock, ok, step } = t;
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
// 앱에서는 파일을 적어 두고 공유 창을 띄운다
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
const pen = (type, x, y, down = true) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: down ? 'left' : 'none', buttons: type === 'mouseReleased' || !down ? 0 : 1, clickCount: down ? 1 : 0, pointerType: 'pen', force: down ? 0.5 : 0 });
const draw = async (c, hold = true) => {
  await pen('mousePressed', ...c[0]);
  for (let i = 1; i < c.length; i++) for (let k = 1; k <= 14; k++) await pen('mouseMoved', c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 14, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / 14);
  if (hold) await wait(520);
  await pen('mouseReleased', ...c[c.length - 1]);
  await wait(80);
};
/** 펜으로 콕 찍는다. ms만큼 누르고 있는다. */
const dab = async (x, y, ms = 40) => { await pen('mousePressed', x, y); await wait(ms); await pen('mouseReleased', x, y); await wait(100); };
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id, radiusX: 12, radiusY: 12 })) });
/** 손바닥으로 보지 않게 펜을 뗀 뒤 잠깐 기다렸다가 손가락으로 누른다 */
const tap = async (x, y, ms = 50) => {
  await wait(560);
  await touch('touchStart', [[x, y]]);
  await wait(ms);
  await touch('touchEnd', []);
  await wait(260);
};
const slide = async (from, to, before = 0) => {
  await wait(560);
  await touch('touchStart', [from]);
  await wait(before);
  for (let k = 1; k <= 10; k++) {
    await touch('touchMove', [[from[0] + ((to[0] - from[0]) * k) / 10, from[1] + ((to[1] - from[1]) * k) / 10]]);
    await wait(16);
  }
  await touch('touchEnd', []);
  await wait(300);
};
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const keypad = P.locator('.keypad');
const held = P.locator('.held');
const type = async (n) => { for (const c of String(n)) await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap(); };
const done = () => keypad.getByRole('button', { name: '확인' }).tap();
const shut = async () => {
  await tool('필기 닫기').tap();
  await wait(400);
  await t.synced(P);
};
const reopen = async () => { await P.locator('.sheet-open').tap(); await tool('펜').waitFor(); await wait(300); };
const strokes = () => Object.values(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))).pages).flat();
const syms = () => strokes().filter((s) => s.y);
const drawer = P.locator('.syms');
const tile = (name) => drawer.locator('.sym-tile', { hasText: name });
/** 놓인 기호의 네 모서리를 감싼 네모(종이 좌표) */
const box = (s) => { const p = s.g.p; const x = p.filter((_, i) => !(i % 2)); const y = p.filter((_, i) => i % 2); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
const drag = async (from, to, hold = 0) => {
  await pen('mousePressed', ...from);
  await wait(hold);
  for (let k = 1; k <= 12; k++) await pen('mouseMoved', from[0] + ((to[0] - from[0]) * k) / 12, from[1] + ((to[1] - from[1]) * k) / 12);
  await pen('mouseReleased', ...to);
  await wait(120);
};

await P.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
await tool('펜').waitFor();
await wait(300);
const b = await P.locator('.board').boundingBox();
const K = b.width / 794;
const X = (x) => b.x + x;
const Y = (y) => b.y + y;
/** 종이의 좌표를 화면의 자리로 */
const S = ([x, y]) => [X(x * K), Y(y * K)];
const color = (x, y) => P.evaluate(([x, y]) => {
  const c = document.querySelector('.board-layer');
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  return [...c.getContext('2d').getImageData((x - r.x) * k, (y - r.y) * k, 1, 1).data].slice(0, 3).join();
}, [x, y]);
const WHITE = '255,255,255';

/** 고른 기호의 손잡이가 있는 화면의 자리. side는 화면에서 본 방향이다. */
const grip = (s, side) => {
  const [x0, y0, x1, y1] = box(s);
  const [a, b] = [S([x0, y0]), S([x1, y1])];
  const [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [w, h] = [Math.max(56, b[0] - a[0] + 14) / 2, Math.max(56, b[1] - a[1] + 14) / 2];
  return { left: [cx - w - 30, cy], right: [cx + w + 30, cy], up: [cx, cy - h - 30], down: [cx, cy + h + 30], nw: [cx - w, cy - h], ne: [cx + w, cy - h], se: [cx + w, cy + h], sw: [cx - w, cy + h], mid: [cx, cy] }[side];
};
/** 저장된 것을 읽으려고 닫았다가 다시 연다 */
const peek = async () => { await shut(); const l = syms(); await reopen(); return l; };
const size = (s) => { const [a, b, c, d] = box(s); return [c - a, d - b]; };
const bar = (name) => held.getByRole('button', { name });
/** 벽의 안쪽 자리. 벽은 굵기의 절반만큼 안으로 들어와 있다. */
const [L, T, R, B] = [300 / K, 180 / K, 860 / K, 560 / K];
const near = (a, b, d = 4) => Math.abs(a - b) < d;

await step('기호 놓기', async () => {
  await draw([[X(300), Y(180)], [X(860), Y(183)], [X(857), Y(560)], [X(303), Y(556)], [X(301), Y(186)]]);
  await tool('기호').tap();
  await drawer.waitFor();
  await wait(200);
  ok('처음에는 서랍이 열리고 기본 기호가 있다', await drawer.locator('.sym-tile').count() === 18, String(await drawer.locator('.sym-tile').count()));
  await tb.shot('01-drawer');
  await tile('싱크대').tap();
  await wait(150);
  ok('고르면 서랍이 닫힌다', !(await drawer.isVisible()));
  await pen('mouseMoved', X(420), Y(215), false);
  await wait(120);
  await tb.shot('02-hover');
  await dab(X(420), Y(215));
  await wait(150);
  await tb.shot('03-placed');
  await dab(X(600), Y(400));
  await dab(X(840), Y(330));
  const l = await peek();
  ok('세 개가 놓였다', l.length === 3, String(l.length));
  const [a, b, c] = l.map(box);
  ok('벽 가까이에 놓으면 등이 벽에 붙는다', near(a[1], T) && near(size(l[0])[0], 58.7, 1), `${a.map(Math.round)}`);
  ok('벽에서 먼 데는 누른 자리에 놓인다', near((b[0] + b[2]) / 2, 600 / K, 1) && near((b[1] + b[3]) / 2, 400 / K, 1), `${b.map(Math.round)}`);
  ok('옆 벽에서는 벽과 나란히 돌아간다', near(c[2], R) && size(l[2])[1] > size(l[2])[0], `${c.map(Math.round)}`);
});

await step('줄지어 놓기와 되돌리기', async () => {
  await tool('기호').tap();
  await wait(100);
  ok('골라 둔 것이 있으면 서랍을 열지 않는다', !(await drawer.isVisible()));
  await dab(...grip(syms()[0], 'mid'));
  await wait(100);
  const from = grip(syms()[0], 'right');
  const w = size(syms()[0])[0] * K;
  await pen('mousePressed', ...from);
  for (let k = 1; k <= 12; k++) await pen('mouseMoved', from[0] + (w * 3 * k) / 12, from[1] + k / 4);
  await wait(120);
  await tb.shot('04-row');
  await pen('mouseReleased', from[0] + w * 3, from[1] + 3);
  await wait(150);
  await tb.shot('05-row-done');
  let l = await peek();
  const top = l.map(box).filter((q) => near(q[1], T)).sort((a, b) => a[0] - b[0]);
  ok('끈 만큼 세 개가 더 맞붙는다', top.length === 4 && top.every((q, i) => !i || near(q[0], top[i - 1][2], 0.1)), JSON.stringify(top.map((q) => q.map(Math.round))));
  await tool('필기 되돌리기').isDisabled().then((x) => ok('다시 열면 되돌릴 것이 없다', x));
  // 다시 한 줄을 놓고 한 번에 되돌린다
  await tool('기호').tap();
  await dab(...grip(syms()[1], 'mid'));
  const at = grip(syms()[1], 'left');
  await drag(at, [at[0] - w * 2, at[1] + size(syms()[1])[1] * K]);
  await tool('필기 되돌리기').tap();
  await wait(100);
  l = await peek();
  ok('되돌리기 한 번에 줄 전체가 없어진다', l.length === 6, String(l.length));
});

await step('옮기고, 돌리고, 늘리고, 뒤집기', async () => {
  await tool('기호').tap();
  const it = () => syms().find((s) => s.id === id);
  const { id } = syms()[1];
  await drag(grip(it(), 'mid'), [X(330), Y(400)]);
  await tb.shot('06-moved');
  await peek();
  ok('끌어서 벽으로 옮기면 거기에 붙는다', near(box(it())[0], L), `${box(it()).map(Math.round)}`);
  await tool('기호').tap();
  await dab(...grip(it(), 'mid'));
  await bar('90° 돌리기').tap();
  await wait(150);
  await peek();
  ok('90도 돌리면 돌린 쪽이 벽에 붙는다', near(box(it())[0], L) && size(it())[0] > size(it())[1], `${box(it()).map(Math.round)}`);
  const kept = JSON.parse(mock.text('/journal/symbols.json')).find((s) => s.id === 'std:sink');
  ok('그 방향을 서랍에 적어 둔다', kept?.back !== undefined && kept.back !== 0, JSON.stringify(kept?.back));
  await tool('기호').tap();
  await dab(X(700), Y(540));
  let l = await peek();
  const fresh = l[l.length - 1];
  ok('다음에 벽에 놓을 때도 그 방향이다', near(box(fresh)[3], B) && size(fresh)[1] > size(fresh)[0], `${box(fresh).map(Math.round)}`);
  // 모서리로 늘리기
  await tool('기호').tap();
  await dab(...grip(fresh, 'mid'));
  const was = size(fresh);
  const from = grip(fresh, 'ne');
  await drag(from, [from[0] + 20, from[1] - 60]);
  await tb.shot('07-sized');
  l = await peek();
  const big = l.find((s) => s.id === fresh.id);
  ok('모서리를 끌면 비율대로 커지고 벽에 붙어 있다', size(big)[1] > was[1] * 1.3 && near(size(big)[0] / size(big)[1], was[0] / was[1], 0.01) && near(box(big)[3], box(fresh)[3], 0.2), `${was.map(Math.round)} ${size(big).map(Math.round)}`);
  await tool('기호').tap();
  // 벽에서 떨어진 데로 옮겨 손잡이로 돌린다
  await drag(grip(big, 'mid'), [X(560), Y(400)]);
  l = await peek();
  const free = l.find((s) => s.id === fresh.id);
  await tool('기호').tap();
  await dab(...grip(free, 'mid'));
  await wait(100);
  await tb.shot('08-free');
  await bar('뒤집기').tap();
  await wait(100);
  const flip = (s) => { const p = s.g.p; return (p[2] - p[0]) * (p[7] - p[1]) - (p[3] - p[1]) * (p[6] - p[0]) < 0; };
  l = await peek();
  ok('뒤집으면 좌우가 바뀐다', flip(l.find((s) => s.id === fresh.id)) !== flip(free));
  await tool('기호').tap();
  await dab(...grip(free, 'mid'));
  await bar('복사').tap();
  await wait(100);
  await bar('지우기').tap();
  await wait(100);
  ok('복사한 것을 지우면 원래대로다', (await peek()).length === l.length);
});

await step('치수에 맞추기와 손가락', async () => {
  await tap(X(580), Y(181));
  ok('손가락으로 벽을 누르면 숫자판이 열린다', await keypad.isVisible());
  await type(8000);
  await done();
  await wait(200);
  let l = syms();
  const small = l.find((s) => near(box(s)[1], T) && box(s)[0] < 440 / K);
  await tap(...grip(small, 'mid'));
  await wait(150);
  ok('손가락으로 기호를 누르면 벽이 아니라 기호를 고른다', await bar('크기 맞추기').isVisible() && !(await keypad.isVisible()));
  await tb.shot('09-finger-pick');
  await bar('크기 맞추기').tap();
  await wait(150);
  await tb.shot('10-fit');
  l = await peek();
  const scale = 8000 / (557 / K);
  const row = l.filter((s) => near(box(s)[1], T));
  const fitted = l.find((s) => s.id === small.id);
  ok('적은 치수에 맞는 크기가 된다', near(size(fitted)[0], 1200 / scale, 1.5) && near(box(fitted)[1], box(small)[1], 0.2), `${size(fitted).map(Math.round)} ${Math.round(1200 / scale)}`);
  await sheet.getByRole('button', { name: '더 보기' }).tap();
  await P.getByRole('button', { name: '기호 크기 모두 맞추기' }).tap();
  await wait(150);
  l = await peek();
  ok('모두 맞추면 다른 기호도 같은 크기가 된다', l.every((s) => near(Math.max(...size(s)), 1200 / scale, 1.5)), l.map((s) => Math.round(Math.max(...size(s)))).join());
  await tb.shot('11-fit-all');
  // 손가락으로 길게 눌러 끈다
  const one = l.find((s) => near(box(s)[2], R));
  const at = grip(one, 'mid');
  await slide(at, [at[0] - 150, at[1] + 20], 560);
  l = await peek();
  const moved = l.find((s) => s.id === one.id);
  ok('손가락으로 길게 눌러 끌면 옮겨진다', near(box(moved)[0], box(one)[0] - 150 / K, 6), `${box(one).map(Math.round)} ${box(moved).map(Math.round)}`);
  ok('벽은 그대로다', strokes().filter((s) => s.g && !s.y && !s.d).length === 1 && row.length === 4);
});

await step('직접 그린 것을 기호로 담기', async () => {
  await tool('펜').tap();
  await draw([[X(980), Y(200)], [X(1100), Y(200)], [X(1100), Y(260)], [X(980), Y(260)], [X(981), Y(203)]]);
  await draw([[X(1000), Y(215)], [X(1080), Y(216)]]);
  await tool('올가미').tap();
  await draw([[X(960), Y(180)], [X(1130), Y(180)], [X(1130), Y(290)], [X(960), Y(290)], [X(960), Y(185)]], false);
  await bar('기호로 담기').tap();
  await keypad.waitFor();
  await type(2400);
  await tb.shot('12-make');
  ok('담는 창이 넘치지 않는다', await keypad.evaluate((e) => e.scrollWidth <= e.clientWidth));
  await keypad.getByRole('button', { name: '담기' }).tap();
  await wait(300);
  await dab(X(520), Y(480));
  await wait(150);
  await tb.shot('13-made');
  const l = await peek();
  const mine = JSON.parse(mock.text('/journal/symbols.json')).find((s) => s.id.startsWith('own:'));
  ok('서랍에 실제 길이와 함께 담긴다', mine?.k === 'own' && near(mine.mm, 2400, 2), JSON.stringify([mine?.n, mine?.mm]));
  const last = l[l.length - 1];
  ok('담은 것을 바로 놓을 수 있다', last.y.id === mine.id && near(Math.max(...size(last)), 2400 / (8000 / (557 / K)), 2), String(Math.max(...size(last))));
});

await step('도면의 블록 가져오기', async () => {
  await tool('기호').tap();
  await tool('기호').tap();
  await drawer.waitFor();
  ok('최근에 쓴 것이 맨 앞에 있다', (await drawer.locator('section').first().innerText()).startsWith('최근에 쓴 것'));
  const chooser = P.waitForEvent('filechooser');
  await drawer.getByRole('button', { name: '도면에서 가져오기' }).tap();
  await P.getByRole('button', { name: 'DWG나 DXF 파일 고르기' }).tap();
  await (await chooser).setFiles(new URL('./fixtures/blocks.dxf', import.meta.url).pathname);
  await drawer.getByText('블록 8개를 찾았습니다').waitFor({ timeout: 30000 });
  await wait(300);
  await tb.shot('14-import');
  const on = await drawer.locator('.sym-tile[aria-pressed=true] .sym-name').allInnerTexts();
  ok('도면에 놓인 가구만 골라져 있다', on.sort().join() === ['TEST_CABINET', '시험 의자', '시험 책상', '시험 회의 테이블', '인치 소파'].sort().join(), on.join());
  await tile('뜻없는이름').tap();
  await tile('인치 소파').tap();
  await drawer.getByRole('button', { name: '5개 담기' }).tap();
  await wait(300);
  await tb.shot('15-imported');
  await drawer.locator('.sym-grid').nth(1).locator('.sym-tile').first().waitFor();
  await tile('시험 책상').first().tap();
  await dab(X(430), Y(530));
  await wait(150);
  await tb.shot('16-desk');
  const l = await peek();
  const desk = l[l.length - 1];
  ok('블록 이름과 실제 크기를 기억한다', desk.y.b === '시험 책상' && desk.y.mm === 1800 && Array.isArray(desk.y.o), JSON.stringify([desk.y.b, desk.y.mm, desk.y.o]));
  ok('책상의 등이 벽에 붙는다', near(box(desk)[3], B), `${box(desk).map(Math.round)}`);
  // 같은 도면을 다시 고르면 이미 있는 것은 꺼 둔다
  await tool('기호').tap();
  await tool('기호').tap();
  const again = P.waitForEvent('filechooser');
  await drawer.getByRole('button', { name: '도면에서 가져오기' }).tap();
  await P.getByRole('button', { name: 'DWG나 DXF 파일 고르기' }).tap();
  await (await again).setFiles(new URL('./fixtures/blocks.dxf', import.meta.url).pathname);
  await drawer.getByText('블록 8개를 찾았습니다').waitFor({ timeout: 30000 });
  ok('이미 담은 것은 표시하고 꺼 둔다', (await drawer.locator('.sym-tile', { hasText: '이미 있음' }).count()) === 5 && (await drawer.locator('.sym-tile[aria-pressed=true]').count()) === 1);
  await drawer.getByRole('button', { name: '취소' }).tap();
});

await step('서랍 정리', async () => {
  const names = () => drawer.locator('section[data-kind] .sym-name').allInnerTexts();
  const c = await drawer.locator('section[data-kind=etc] .sym-tile').first();
  await c.scrollIntoViewIfNeeded();
  await wait(200);
  const r = await c.boundingBox();
  await touch('touchStart', [[r.x + r.width / 2, r.y + r.height / 2]]);
  await wait(620);
  await touch('touchEnd', []);
  await wait(150);
  await tb.shot('17-tidy');
  ok('길게 누르면 그것을 고른 채로 정리를 시작한다', await drawer.getByText('1개 고름').isVisible());
  await drawer.getByRole('button', { name: '이름', exact: true }).tap();
  await drawer.getByRole('textbox').fill('복합기 받침');
  await drawer.getByRole('button', { name: '확인' }).tap();
  await wait(200);
  ok('이름을 고친다', (await names()).includes('복합기 받침'));
  await drawer.getByRole('button', { name: '정리' }).tap();
  await tile('복합기 받침').tap();
  await drawer.getByRole('button', { name: '종류 옮기기' }).tap();
  await P.locator('.popover').getByRole('button', { name: '가전과 집기' }).tap();
  await wait(200);
  ok('다른 종류로 옮긴다', (await drawer.locator('section[data-kind=gear]').innerText()).includes('복합기 받침'));
  const n = (await names()).length;
  await drawer.getByRole('button', { name: '정리' }).tap();
  await tile('소변기').tap();
  await tile('시험 의자').tap();
  await drawer.getByRole('button', { name: '빼기' }).tap();
  await wait(200);
  ok('여럿을 한 번에 뺀다', (await names()).length === n - 2);
  await P.locator('.toasts').getByRole('button', { name: '되돌리기' }).last().tap();
  await wait(200);
  ok('되돌릴 수 있다', (await names()).length === n, String((await names()).length));
  await drawer.getByRole('button', { name: '정리' }).tap();
  await tile('소변기').tap();
  await drawer.getByRole('button', { name: '빼기' }).tap();
  await wait(200);
  await drawer.getByRole('button', { name: '정리' }).tap();
  await drawer.getByRole('button', { name: '뺀 기본 기호 1개 되살리기' }).tap();
  await wait(200);
  ok('뺀 기본 기호를 되살린다', (await names()).includes('소변기'));
  await drawer.getByRole('button', { name: '닫기' }).tap();
  await drawer.getByRole('button', { name: '닫기' }).tap();
});

await step('지우개와 내보내기', async () => {
  const n = syms().length;
  const one = syms()[syms().length - 1];
  await tool('지우개').tap();
  await dab(...S([box(one)[0], (box(one)[1] + box(one)[3]) / 2]));
  ok('지우개로 선을 건드리면 통째로 지워진다', (await peek()).length === n - 1, String(syms().length));
  const send = async (name) => {
    await P.evaluate(() => { window.calls.shared = null; });
    await sheet.getByRole('button', { name: '더 보기' }).tap();
    await P.getByRole('button', { name }).tap();
    await P.waitForFunction(() => window.calls.shared, null, { timeout: 30000 });
    const f = await P.evaluate(() => window.calls.shared);
    const b = Buffer.from(f.data, 'base64');
    writeFileSync(`${out}/symbols.${name.startsWith('PDF') ? 'pdf' : 'png'}`, b);
    return b;
  };
  const pdf = await send('PDF로 저장');
  ok('PDF로 저장된다', pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length < 400_000, String(pdf.length));
  ok('사진으로도 나간다', (await send('사진으로 보내기')).length > 5000);
});

await step('다른 기기', async () => {
  const ph = await t.device({ ...devices['Galaxy S24'] ?? devices['Pixel 7'], init: fakeAndroid });
  const M = ph.page;
  await t.connect(M);
  await M.waitForTimeout(600);
  await M.locator('.card').first().tap();
  await M.locator('.sheet-open').tap();
  await M.locator('.kit').waitFor();
  await M.waitForTimeout(300);
  await ph.shot('20-phone');
  ok('휴대폰에서도 도구 열 개가 한 줄에 다 보인다', await M.locator('.kit').evaluate((e) => e.children.length === 10 && e.scrollWidth <= e.clientWidth + 1));
  await M.locator('.kit').getByRole('button', { name: '기호', exact: true }).tap();
  await M.locator('.syms').waitFor();
  await M.waitForTimeout(200);
  await ph.shot('21-phone-drawer');
  ok('가져온 기호가 다른 기기에도 있다', await M.locator('.sym-tile', { hasText: '시험 책상' }).count() > 0);
});

await t.finish();
