// 스케치: 벽 붙이기, 손가락으로 치수 적기, 두 손가락 되돌리기, 길게 눌러 옮기기, 넓어지는 종이
import { devices, fakeAndroid, start } from './e2e-lib.mjs';

const t = await start('sketch', 9051);
const { mock, ok, step } = t;
// 갤럭시탭 S10 FE를 가로로 든 크기에 가깝다
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
/** 펜으로 긋는다. hold면 멈추었다 뗀다. */
const draw = async (corners, hold = true) => {
  await pen('mousePressed', ...corners[0]);
  for (let i = 1; i < corners.length; i++) {
    const [[ax, ay], [bx, by]] = [corners[i - 1], corners[i]];
    const n = Math.max(6, Math.round(Math.hypot(bx - ax, by - ay) / 14));
    for (let k = 1; k <= n; k++) await pen('mouseMoved', ax + ((bx - ax) * k) / n + Math.sin(k * 1.3) * 1.2, ay + ((by - ay) * k) / n + Math.cos(k * 1.7) * 1.2);
  }
  if (hold) await wait(520);
  await pen('mouseReleased', ...corners[corners.length - 1]);
  await wait(60);
};
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id, radiusX: 12, radiusY: 12 })) });
/** 손바닥으로 보지 않게 펜을 뗀 뒤 잠깐 기다렸다가 손가락으로 두드린다 */
const tap = async (...pts) => {
  await wait(560);
  await touch('touchStart', pts);
  await wait(50);
  await touch('touchEnd', []);
  await wait(240);
};
const slide = async (from, to, before = 0) => {
  await wait(560);
  await touch('touchStart', [from]);
  await wait(before);
  for (let k = 1; k <= 10; k++) {
    await touch('touchMove', [[from[0] + ((to[0] - from[0]) * k) / 10, from[1] + ((to[1] - from[1]) * k) / 10]]);
    await wait(16);
  }
  await wait(120);
  await touch('touchEnd', []);
  await wait(300);
};
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const keypad = P.locator('.keypad');
const type = async (n) => { for (const c of String(n)) await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap(); };
const shut = async () => {
  await tool('필기 닫기').tap();
  await wait(400);
  await t.synced(P);
};
const lastInk = () => JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1)));
const strokes = () => Object.values(lastInk().pages).flat();
const reopen = async () => { await P.locator('.sheet-open').tap(); await tool('펜').waitFor(); await wait(300); };

await P.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
await tool('펜').waitFor();
await wait(300);
const b = await P.locator('.board').boundingBox();
const X = (x) => b.x + x;
const Y = (y) => b.y + y;

const label = async () => (await keypad.locator('.keypad-value').innerText()).replace(/\s+/g, ' ').trim();
/** 그 자리의 색 */
const color = (x, y) => P.evaluate(([x, y]) => {
  const c = document.querySelector('.board-layer');
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  return [...c.getContext('2d').getImageData((x - r.x) * k, (y - r.y) * k, 1, 1).data].slice(0, 3).join();
}, [x, y]);
const WHITE = '255,255,255';
const dims = () => strokes().filter((s) => s.d);
const walls = () => strokes().filter((s) => s.g && !s.d);
// 화면에서 종이 폭 794가 판의 폭에 맞춰져 있다
const K = b.width / 794;

await step('방과 칸막이', async () => {
  await draw([[X(300), Y(180)], [X(860), Y(183)], [X(857), Y(560)], [X(303), Y(556)], [X(301), Y(186)]]);
  // 끝이 벽에 조금 못 미치거나 넘게 그어도 벽에 붙는다
  await draw([[X(600), Y(190)], [X(603), Y(566)]]);
  await tb.shot('01-room');
  await shut();
  const [room, part] = walls();
  const p = part.g.p;
  ok('방은 네모로, 칸막이는 벽에 붙는다', room.g.closed && room.g.p.length === 8 && Math.abs(p[1] - room.g.p[1]) < 0.01 && Math.abs(p[3] - room.g.p[5]) < 0.01 && Math.abs(p[0] - p[2]) < 0.01, JSON.stringify([room.g.p, p]));
  await reopen();
});

await step('손가락으로 치수 적기', async () => {
  await tap([X(450), Y(180)]);
  ok('벽을 누르면 숫자판이 뜬다', await keypad.isVisible());
  await type(5600);
  ok('적는 동안 쉼표가 찍힌다', await label() === '5,600 mm', await label());
  await tb.shot('02-pad');
  await keypad.getByRole('button', { name: '다음 벽' }).tap();
  await wait(150);
  ok('다음 벽으로 넘어가면 빈칸이다', await label() === '길이 mm', await label());
  await type(3750);
  // 다른 벽을 바로 눌러도 적던 값이 남는다
  await tap([X(450), Y(180)]);
  ok('적어 둔 벽을 다시 누르면 그 값이 보인다', await label() === '5,600 mm', await label());
  await keypad.getByRole('button', { name: '이 칸만' }).tap();
  await type(3000);
  await keypad.getByRole('button', { name: '다음 벽' }).tap();
  await wait(100);
  await type(2600);
  await tb.shot('03-parts');
  await keypad.getByRole('button', { name: '확인' }).tap();
  ok('확인을 누르면 닫힌다', await keypad.count() === 0);
  await wait(200);
  await tb.shot('04-dims');
  await shut();
  const d = dims();
  const top = d.filter((s) => s.g.p[1] === s.g.p[3]);
  ok('치수 네 개가 남는다', d.map((s) => s.d.v).sort((a, b) => a - b).join() === '2600,3000,3750,5600', JSON.stringify(d.map((s) => s.d)));
  const y = (v) => top.find((s) => s.d.v === v).g.p[1];
  ok('나란한 치수는 한 줄, 전체 길이는 그 바깥 줄이다', y(3000) === y(2600) && y(5600) < y(3000) && y(3000) < walls()[0].g.p[1], JSON.stringify(top.map((s) => [s.d.v, s.g.p[1]])));
  ok('치수는 방의 바깥쪽에 놓인다', d.find((s) => s.d.v === 3750).g.p[0] > Math.max(...walls()[0].g.p.filter((_, i) => i % 2 === 0)));
  ok('옛 앱도 읽는 선과 숫자가 함께 적힌다', d.every((s) => s.g.k === 'poly' && !s.g.closed && s.n.length === 1) && d.some((s) => s.n[0].s === '5,600'));
  await reopen();
});

await step('고치고 되돌리기', async () => {
  // 전체 치수의 숫자를 누른다
  const all = dims().find((s) => s.d.v === 5600);
  await tap([X(all.n[0].x * K), Y(all.n[0].y * K)]);
  ok('숫자를 누르면 그 치수를 고친다', await label() === '5,600 mm', await label());
  await keypad.getByRole('button', { name: '한 자 지움' }).tap();
  ok('지움을 누르면 비운다', await label() === '길이 mm', await label());
  await type(5700);
  await tap([X(700), Y(660)]);
  ok('빈 곳을 누르면 남기고 닫는다', await keypad.count() === 0);
  await tap([X(400), Y(400)], [X(500), Y(420)]);
  await shut();
  ok('두 손가락으로 톡 두드리면 되돌린다', dims().some((s) => s.d.v === 5600) && !dims().some((s) => s.d.v === 5700), dims().map((s) => s.d.v).join());
  await reopen();
  await tap([X(all.n[0].x * K), Y(all.n[0].y * K)]);
  await keypad.getByRole('button', { name: '이 치수 지우기' }).tap();
  await wait(100);
  await tap([X(400), Y(400)], [X(500), Y(420)]);
  await tap([X(400), Y(400)], [X(500), Y(420)], [X(600), Y(400)]);
  await shut();
  ok('세 손가락으로 톡 두드리면 다시 실행한다', !dims().some((s) => s.d.v === 5600) && dims().length === 3, dims().map((s) => s.d.v).join());
  await reopen();
});

await step('손바닥은 무시한다', async () => {
  await draw([[X(200), Y(640)], [X(240), Y(650)], [X(280), Y(640)]], false);
  // 펜을 뗀 지 0.5초 안에 닿은 것
  await touch('touchStart', [[X(700), Y(180)]]);
  await wait(50);
  await touch('touchEnd', []);
  await wait(300);
  ok('펜을 뗀 직후에 닿은 것은 치수를 부르지 않는다', await keypad.count() === 0);
  await wait(600);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: X(700), y: Y(180), id: 0, radiusX: 45, radiusY: 40 }] });
  await wait(50);
  await touch('touchEnd', []);
  await wait(300);
  ok('넓게 닿은 것도 부르지 않는다', await keypad.count() === 0);
  await tool('필기 되돌리기').tap();
});

await step('치수 도구', async () => {
  await tool('치수').tap();
  await tb.shot('05-dimtool');
  // 왼쪽 위 모서리에서 칸막이까지 펜으로 긋는다
  await draw([[X(296), Y(562)], [X(440), Y(570)], [X(606), Y(563)]], false);
  ok('두 곳을 그으면 숫자판이 뜬다', await keypad.isVisible());
  await type(3010);
  await keypad.getByRole('button', { name: '확인' }).tap();
  await tool('치수').tap();
  await wait(100);
  await tb.shot('06-tray');
  ok('켜져 있는 도구를 다시 누르면 설정이 펼쳐진다', await P.locator('.tray .dim-kinds button').count() === 6);
  await P.locator('.tray').getByRole('button', { name: '채운 화살표' }).tap();
  await P.locator('.tray').getByRole('button', { name: '크게' }).tap();
  await tool('펜').tap();
  await wait(150);
  await tb.shot('07-arrows');
  await shut();
  const d = dims();
  const low = d.find((s) => s.d.v === 3010);
  const room = walls()[0].g.p;
  ok('모서리와 칸막이에 붙어 아래쪽 바깥에 놓인다', Math.abs(low.g.p[0] - room[0]) < 0.01 && Math.abs(low.g.p[2] - walls()[1].g.p[0]) < 0.01 && low.g.p[1] > room[5], JSON.stringify([low.g.p, room]));
  ok('모양과 크기를 바꾸면 모두 바뀐다', d.every((s) => s.d.k === 'arrow' && s.n[0].h === 22), JSON.stringify(d.map((s) => [s.d.k, s.n[0].h])));
  await reopen();
});

await step('길게 눌러 옮기기', async () => {
  const before = walls().map((s) => s.g.p);
  // 칸막이를 길게 누르고 그대로 끈다
  await slide([X(601), Y(400)], [X(641), Y(430)], 560);
  ok('차림표가 뜬다', await tool('이어진 것까지').isVisible());
  await tb.shot('08-held');
  await shut();
  const after = walls().map((s) => s.g.p);
  const move = (i) => [after[i][0] - before[i][0], after[i][1] - before[i][1]].map((n) => Math.round(n * K));
  ok('이어진 벽과 치수가 함께 옮겨진다', move(0).join() === move(1).join() && move(0)[0] > 25 && dims().length === 4, JSON.stringify([move(0), move(1), dims().length]));
  await reopen();
  await tool('필기 되돌리기').isDisabled();
  await slide([X(601) + move(0)[0], Y(420)], [X(601) + move(0)[0], Y(420)], 560);
  await tool('이것만').tap();
  await tool('고른 필기 지우기').tap();
  await shut();
  ok('칸막이만 지우면 방에 적은 치수는 남는다', walls().length === 1 && dims().length === 4, JSON.stringify([walls().length, dims().map((s) => s.d.v)]));
  await reopen();
});

await step('치수선 옮기기', async () => {
  const d = dims().find((s) => s.d.v === 3750);
  const [x, y] = [X(((d.g.p[0] + d.g.p[2]) / 2) * K), Y(((d.g.p[1] * 3 + d.g.p[3]) / 4) * K)];
  await slide([x, y], [x + 60, y], 560);
  await tb.shot('09-moved');
  await shut();
  const e = dims().find((s) => s.d.v === 3750);
  ok('길게 눌러 끌면 더 바깥으로 간다', e.d.m === 1 && Math.abs(e.d.o) > Math.abs(d.d.o) + 20 && e.d.v === 3750, JSON.stringify([d.d, e.d]));
  await reopen();
});

await step('넓어지는 종이', async () => {
  const mid = Y(700);
  await slide([X(500), Y(650)], [X(560), Y(400)]);
  ok('비스듬히 밀어도 좌우로는 움직이지 않는다', await color(X(2), mid) === WHITE && await color(X(b.width - 3), mid) === WHITE, `${await color(X(2), mid)} ${await color(X(b.width - 3), mid)}`);
  await slide([X(500), Y(300)], [X(560), Y(560)]);
  await slide([X(500), Y(640)], [X(560), Y(642)]);
  await wait(250);
  ok('옆으로 조금 민 것은 제자리로 돌아온다', await color(X(2), mid) === WHITE, await color(X(2), mid));
  await slide([X(900), Y(690)], [X(420), Y(690)]);
  await wait(250);
  const grey = await color(X(b.width - 40), Y(300));
  ok('많이 밀면 종이 밖이 회색으로 보인다', grey !== WHITE, grey);
  await tb.shot('10-beyond');
  await draw([[X(1000), Y(200)], [X(1180), Y(203)], [X(1177), Y(420)], [X(1003), Y(418)], [X(1001), Y(206)]]);
  await wait(150);
  ok('거기에 그리면 종이가 넓어진다', await color(X(1190), Y(300)) === WHITE, await color(X(1190), Y(300)));
  await tb.shot('11-wider');
  await tool('화면에 맞추기').tap();
  await wait(200);
  await tb.shot('12-fit');
  await tool('화면에 맞추기').tap();
  await wait(200);
  await tb.shot('13-whole');
  await shut();
  ok('넓힌 데에 그린 것도 첫 쪽에 적힌다', Math.max(...walls().flatMap((s) => s.g.p.filter((_, i) => i % 2 === 0))) > 794);
  await wait(900);
  await tb.shot('14-thumb');
});

await step('PC에서 마우스와 자판으로', async () => {
  const pc = await t.device({ viewport: { width: 1280, height: 820 } });
  const W = pc.page;
  await t.connect(W);
  await W.locator('article').first().click();
  await W.locator('.sheet-open').click();
  await W.getByRole('button', { name: '이동', exact: true }).click();
  await wait(300);
  const box = await W.locator('.board').boundingBox();
  const k = box.width / 794;
  const p = walls()[0].g.p;
  const at = [box.x + ((p[4] + p[6]) / 2 + 60) * k, box.y + p[5] * k];
  await W.mouse.click(...at);
  ok('이동 도구로 벽을 누르면 숫자판이 뜬다', await W.locator('.keypad').isVisible());
  await W.keyboard.type('5610');
  await pc.shot('15-pc');
  await W.keyboard.press('Enter');
  await wait(100);
  await W.mouse.click(...at, { button: 'right' });
  ok('오른쪽 단추로 누르면 고른다', await W.getByRole('button', { name: '고른 필기 지우기' }).isVisible());
  await pc.shot('16-pc-held');
  await W.keyboard.press('Escape');
  ok('Esc로 놓는다', await W.getByRole('button', { name: '고른 필기 지우기' }).count() === 0);
  await W.getByRole('button', { name: '필기 닫기' }).click();
  await wait(300);
  await t.synced(W);
  ok('자판으로 적은 값이 남는다', dims().some((s) => s.d.v === 5610), dims().map((s) => s.d.v).join());
});

await step('휴대폰', async () => {
  const ph = await t.device({ ...devices['Galaxy S24'], init: fakeAndroid });
  const M = ph.page;
  await t.connect(M);
  await M.locator('article').first().tap();
  await M.locator('.sheet-open').tap();
  await M.locator('.kit').getByRole('button', { name: '펜', exact: true }).waitFor();
  await wait(300);
  const box = await M.locator('.board').boundingBox();
  const k = box.width / 794;
  const p = walls()[0].g.p;
  await M.touchscreen.tap(box.x + p[2] * k, box.y + ((p[3] + p[5]) / 2 + 20) * k);
  await wait(500);
  const pad = await M.locator('.keypad').boundingBox();
  await ph.shot('17-phone');
  ok('숫자판이 화면 아래를 채우고 넘치지 않는다', pad.x === 0 && Math.abs(pad.width - box.width) < 1 && pad.y > box.y + 60 && pad.y + pad.height <= box.y + box.height + 1, JSON.stringify([pad, box]));
  await M.locator('.keypad').getByRole('button', { name: '확인' }).tap();
  await M.locator('.kit').getByRole('button', { name: '펜', exact: true }).tap();
  await wait(150);
  await ph.shot('18-phone-tray');
  ok('설정이 도구줄 위에 펼쳐진다', await M.locator('.tray').isVisible());
});

await t.finish();
