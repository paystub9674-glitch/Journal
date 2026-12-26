// 스케치: 문과 창 놓기, 옮기기, 뒤집기, 너비 적기, 방 이름과 천장 높이, PDF와 사진으로 내보내기
import { writeFileSync } from 'node:fs';
import { devices, fakeAndroid, newSketch, planRuler, planStrokes, planView, planZoom, start, takePen } from './e2e-lib.mjs';

const out = process.argv[2] ?? 'test-shots';
const t = await start('rooms', 9063, out);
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
/** 더 보기 안에 있는 도구 */
const aside = async (name) => { await tool('더 보기').tap(); await P.locator('.popover').getByRole('button', { name }).tap(); };
const keypad = P.locator('.keypad');
const held = P.locator('.held');
const type = async (n) => { for (const c of String(n)) await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap(); };
const done = () => keypad.getByRole('button', { name: '확인' }).tap();
const shut = async () => {
  await tool('필기 닫기').tap();
  await wait(400);
  await t.synced(P);
  see.first(strokes(), [300, 180, 860, 560]);
};
const reopen = async () => { await P.locator('.sheet-open').tap(); await tool('펜').waitFor(); await wait(300); await see.look(strokes()); };
const strokes = () => planStrokes(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))));
const opens = (k) => strokes().filter((s) => s.o && (!k || s.o.k === k));
const dims = () => strokes().filter((s) => s.d);
const tags = () => strokes().filter((s) => s.r);
const ends = (s) => [s.g.p.slice(0, 2), s.g.p.slice(-2)];
const wide = (s) => Math.hypot(ends(s)[0][0] - ends(s)[1][0], ends(s)[0][1] - ends(s)[1][1]);

await newSketch(P, '제도');
await wait(300);
const b = await P.locator('.board').boundingBox();
// 1px이 10 mm쯤 되게 크게 본다
await planZoom(cdp, b, 5);
const see = planRuler(P, b);
const { X, Y, S, far } = see;
const color = (x, y) => P.evaluate(([x, y]) => {
  const c = document.querySelector('.board-layer');
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  return [...c.getContext('2d').getImageData((x - r.x) * k, (y - r.y) * k, 1, 1).data].slice(0, 3).join();
}, [x, y]);
const DARK = '33,40,48';

await step('문과 창 놓기', async () => {
  await takePen(P);
  await draw([[X(300), Y(180)], [X(860), Y(183)], [X(857), Y(560)], [X(303), Y(556)], [X(301), Y(186)]]);
  await draw([[X(600), Y(190)], [X(603), Y(566)]]);
  await tool('문').tap();
  ok('종류 세 가지가 보인다', (await held.locator('button.door-kind').allInnerTexts()).map((s) => s.trim()).join() === '여닫이,양개,미닫이', (await held.getByRole('button').allInnerTexts()).join());
  await pen('mouseMoved', X(400), Y(545), false);
  await wait(120);
  await tb.shot('01-hover');
  await dab(X(400), Y(545));
  ok('누르기 전에 없던 벽이 그 자리에서 끊긴다', await color(X(400), Y(558)) === DARK, await color(X(400), Y(558)));
  await dab(X(612), Y(470));
  await held.getByRole('button', { name: '양개' }).tap();
  await dab(X(740), Y(572));
  await held.getByRole('button', { name: '미닫이' }).tap();
  await dab(X(590), Y(270));
  await aside('창 놓기');
  await draw([[X(340), Y(182)], [X(520), Y(188)]], false);
  await dab(X(740), Y(180));
  // 벽에서 먼 데를 누르면 놓지 않고 알린다
  await dab(X(450), Y(370));
  ok('벽이 없는 데를 누르면 알려 준다', await P.getByText('반듯한 벽 위를 눌러 주세요').isVisible());
  ok('창을 놓는 동안에는 너비 단추와 끝내기가 보인다', await held.getByRole('group', { name: '창 너비' }).isVisible() && await held.getByRole('button', { name: '끝내기' }).isVisible());
  await tb.shot('02-placed');
  await shut();
  ok('문 네 개와 창 두 개가 남는다', opens().map((s) => s.o.k).join() === 'swing,swing,double,slide,window,window', opens().map((s) => s.o.k).join());
  const [w] = opens('window');
  ok('벽을 따라 그은 창은 그은 만큼이다', Math.abs(wide(w) * see.k0 - 180) < 3, wide(w) * see.k0);
  const [room] = strokes();
  ok('벽은 자르지 않고 그대로 둔다', room.g.closed && room.g.p.length === 8);
  await reopen();
});

await step('너비 적기', async () => {
  await tap(...S([(ends(opens()[0])[0][0] + ends(opens()[0])[1][0]) / 2, ends(opens()[0])[0][1]]));
  ok('손가락으로 문을 누르면 너비를 묻는다', (await keypad.locator('.keypad-value').innerText()).includes('너비'));
  await type(900);
  await tb.shot('03-width');
  for (const n of [900, 1800, 1500, 1800, 1200]) {
    await keypad.getByRole('button', { name: '다음 문·창' }).tap();
    await wait(80);
    await type(n);
  }
  ok('모두 적으면 다음이 없다', await keypad.getByRole('button', { name: '다음 문·창' }).isDisabled());
  await done();
  await tb.shot('04-widths');
  await shut();
  ok('너비 여섯 개가 남는다', dims().length === 6, dims().map((s) => s.d.v).join());
  await reopen();
});

await step('옮기고 뒤집기', async () => {
  const [door] = opens();
  const mid = (s) => { const [p, q] = ends(s); return S([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); };
  const [x, y] = mid(door);
  await slide([x, y], [x + far(70), y + 12], 560);
  ok('옮긴 뒤에는 차림표가 뜬다', await held.getByRole('button', { name: '안팎 바꾸기' }).isVisible());
  await tb.shot('05-moved');
  await shut();
  const now = opens().find((s) => s.id === door.id);
  ok('벽을 따라 옮겨진다', Math.abs((ends(now)[0][0] - ends(door)[0][0]) * see.k0 - 70) < 3 && ends(now)[0][1] === ends(door)[0][1], JSON.stringify([ends(door), ends(now)]));
  ok('너비를 적은 치수가 따라온다', dims().length === 6 && dims().some((s) => s.d.v === 900 && Math.abs(Math.min(s.g.p[0], s.g.p[2]) - Math.min(ends(now)[0][0], ends(now)[1][0])) < 0.1), JSON.stringify(dims().map((s) => s.g.p)));
  await reopen();
  await tap(...mid(now), 600);
  await shut();
  const flip = opens().find((s) => s.id === door.id);
  ok('길게 누르면 여는 방향이 바뀐다', JSON.stringify(flip.g.p) !== JSON.stringify(now.g.p) && wide(flip) === wide(now), JSON.stringify([now.o, flip.o]));
  await reopen();
  await tap(...mid(now), 600);
  await held.getByRole('button', { name: '미닫이' }).tap();
  await wait(100);
  await tb.shot('06-kind');
  await tool('필기 되돌리기').tap();
  await tool('필기 되돌리기').tap();
  await shut();
  ok('종류를 바꾸고 되돌릴 수 있다', JSON.stringify(opens().find((s) => s.id === door.id).g.p) === JSON.stringify(flip.g.p));
  await reopen();
  // 고른 창의 끝을 끌면 너비가 바뀐다
  const win = opens('window')[1];
  await aside('창 놓기');
  await dab(...mid(win), 560);
  const right = ends(win).sort((p, q) => q[0] - p[0])[0];
  await draw([S(right), S([right[0] - 20, right[1]])], false);
  await shut();
  const less = opens('window')[1];
  ok('끝을 끌면 그만큼 좁아진다', Math.abs(wide(win) - wide(less) - 20) < 2, `${wide(win)} ${wide(less)}`);
  ok('치수도 새 끝에 맞는다', dims().length === 6 && dims().some((s) => Math.abs(Math.hypot(s.g.p[0] - s.g.p[2], s.g.p[1] - s.g.p[3]) - wide(less)) < 0.1));
  await reopen();
});

await step('방 이름과 천장 높이', async () => {
  await aside('방 이름 적기');
  await dab(X(450), Y(370));
  ok('이름 여덟 개와 쓰기가 보인다', await keypad.locator('.room-names button').count() === 9);
  await keypad.getByRole('button', { name: '회의실' }).tap();
  await type(2700);
  await tb.shot('07-room');
  await done();
  await dab(X(740), Y(300));
  await keypad.getByRole('button', { name: '사무실' }).tap();
  // 확인을 누르지 않고 다른 것을 해도 남는다
  await tap(X(450), Y(370));
  ok('적은 이름을 누르면 고치는 창이 뜬다', await keypad.getByRole('button', { name: '회의실' }).getAttribute('aria-pressed') === 'true');
  await type(2400);
  await done();
  await dab(X(740), Y(450));
  await keypad.getByRole('button', { name: '쓰기' }).tap();
  ok('쓰기를 누르면 펜으로 바뀐다', await tool('펜').getAttribute('aria-pressed') === 'true' && await keypad.count() === 0);
  await tb.shot('08-names');
  await shut();
  ok('이름 두 개가 남는다', tags().map((s) => s.x.s).join('|') === '회의실\nCH 2,400|사무실', tags().map((s) => s.x.s).join('|'));
  await reopen();
});

await step('벽을 옮기거나 지우면 함께', async () => {
  const before = opens();
  await slide([X(302), Y(400)], [X(342), Y(430)], 560);
  await shut();
  const move = opens().map((s, i) => [s.g.p[0] - before[i].g.p[0], s.g.p[1] - before[i].g.p[1]].map((n) => Math.round(n * see.k0)).join());
  ok('문과 창이 벽을 따라간다', new Set(move).size === 1 && !move[0].startsWith('0'), move.join(' '));
  await tb.shot('09-moved-all');
  await reopen();
  await tool('필기 되돌리기').isDisabled();
  await tool('지우개').tap();
  const [door] = opens();
  const [p, q] = ends(door);
  const n = strokes().length;
  await dab(...S([(p[0] + q[0]) / 2, p[1]]));
  await shut();
  ok('지우개로 문을 지우면 너비도 없어지고 벽은 남는다', strokes().length === n - 2 && strokes()[0].g.closed, `${n} ${strokes().length}`);
  await reopen();
});

/** 공유 창으로 넘어간 파일 */
const shared = async (name) => {
  await tool('더 보기').tap();
  await P.getByRole('button', { name }).tap();
  for (let i = 0; i < 60 && !(await P.evaluate(() => window.calls.shared)); i++) await wait(100);
  const r = await P.evaluate(() => { const s = window.calls.shared; window.calls.shared = null; return s; });
  return r;
};
await step('PDF와 사진', async () => {
  const pdf = await shared('PDF로 저장');
  const raw = Buffer.from(pdf.data, 'base64');
  writeFileSync(`${out}/plan.pdf`, raw);
  ok('PDF가 만들어진다', raw.subarray(0, 5).toString() === '%PDF-' && pdf.path.endsWith('.pdf'), pdf.path);
  const png = await shared('사진으로 보내기');
  const pic = Buffer.from(png.data, 'base64');
  writeFileSync(`${out}/plan.png`, pic);
  const [w, h] = [pic.readUInt32BE(16), pic.readUInt32BE(20)];
  ok('그린 부분만 잘라 사진으로 만든다', png.path.endsWith('.png') && w > 1000 && w < 4096 && h < w * 1.1, `${png.path} ${w}x${h}`);
});

await step('휴대폰', async () => {
  await shut();
  const ph = await t.device({ ...devices['Galaxy S24'], init: fakeAndroid });
  const M = ph.page;
  await t.connect(M);
  await M.locator('article').first().tap();
  await M.locator('.sheet-open').tap();
  await M.locator('.kit').getByRole('button', { name: '펜', exact: true }).waitFor();
  await M.waitForTimeout(300);
  const kit = await M.locator('.kit').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  ok('도구줄이 화면의 너비를 넘지 않는다', kit[0] <= kit[1], kit.join());
  const box = await M.locator('.board').boundingBox();
  const tag = tags()[1];
  const [k, x, y] = await planView(M, strokes());
  await M.touchscreen.tap((tag.p[0] + 20) * k + x, (tag.p[1] + 10) * k + y);
  await M.waitForTimeout(500);
  await ph.shot('10-phone');
  const note = await M.locator('.toast').boundingBox();
  const pad = await M.locator('.keypad').boundingBox();
  ok('알림이 숫자판을 가리지 않는다', !!note && note.y + note.height <= pad.y, JSON.stringify([note, pad]));
  ok('방 이름 창이 화면을 넘치지 않는다', pad.x === 0 && pad.y > box.y && pad.y + pad.height <= box.y + box.height + 1, JSON.stringify([pad, box]));
  // 알림이 떠 있어도 확인을 가리지 않는다
  await M.locator('.keypad').getByRole('button', { name: '확인' }).tap();
  await M.locator('.kit').getByRole('button', { name: '문', exact: true }).tap();
  await M.waitForTimeout(150);
  await ph.shot('11-phone-door');
  // 눕히면 도구줄이 화면보다 길다. 맨 위의 펜과 맨 아래의 이동까지 밀어서 닿아야 한다.
  await M.setViewportSize({ width: 780, height: 360 });
  await M.waitForTimeout(300);
  const reach = await M.locator('.kit').evaluate((e) => {
    e.scrollTop = 0;
    const top = e.firstElementChild.getBoundingClientRect().top >= e.getBoundingClientRect().top;
    e.scrollTop = e.scrollHeight;
    return [top, e.lastElementChild.getBoundingClientRect().bottom <= e.getBoundingClientRect().bottom + 1];
  });
  ok('눕혀도 모든 도구에 닿는다', reach.every(Boolean), reach.join());
});

await t.finish();
