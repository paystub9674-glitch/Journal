// 펜을 떼면 새로 쓴 획만 덧그린다. 넓어진 종이와 문, 치수가 있는 종이에서도 다시 그린 것과 똑같이 보여야 한다.
import { fakeAndroid, newSketch, start } from './e2e-lib.mjs';

const t = await start('stamp', 9073);
const { ok, step } = t;
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
const draw = async (corners, hold = false) => {
  await pen('mousePressed', ...corners[0]);
  for (let i = 1; i < corners.length; i++) {
    const [[ax, ay], [bx, by]] = [corners[i - 1], corners[i]];
    const n = Math.max(6, Math.round(Math.hypot(bx - ax, by - ay) / 14));
    for (let k = 1; k <= n; k++) await pen('mouseMoved', ax + ((bx - ax) * k) / n + Math.sin(k * 1.3) * 1.2, ay + ((by - ay) * k) / n + Math.cos(k * 1.7) * 1.2);
  }
  if (hold) await wait(520);
  await pen('mouseReleased', ...corners[corners.length - 1]);
  await wait(120);
};
const slide = async (from, to) => {
  await wait(560);
  const at = (q) => cdp.send('Input.dispatchTouchEvent', { type: q ? 'touchMove' : 'touchEnd', touchPoints: q ? [{ x: q[0], y: q[1], id: 0, radiusX: 12, radiusY: 12 }] : [] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from[0], y: from[1], id: 0, radiusX: 12, radiusY: 12 }] });
  for (let k = 1; k <= 10; k++) {
    await at([from[0] + ((to[0] - from[0]) * k) / 10, from[1] + ((to[1] - from[1]) * k) / 10]);
    await wait(16);
  }
  await wait(120);
  await at(null);
  await wait(500);
};
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
/** 필기를 담은 캔버스 */
const image = () => P.evaluate(() => {
  const c = document.querySelector('.board-layer');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 1);
  // 흰 종이에서는 어두운 점, 어두운 바탕에서는 밝은 점
  return d.reduce((a, v, i) => { if (d[0] > 128 ? v < 200 : v > 128) a.push(i); return a; }, []);
});
/** 지금 보이는 어두운 점과, 전체를 다시 그렸을 때의 어두운 점이 얼마나 다른지 */
const differs = async () => {
  const a = new Set(await image());
  await P.evaluate(() => window.dispatchEvent(new Event('resize')));
  await P.setViewportSize({ width: 1281, height: 800 });
  await wait(250);
  await P.setViewportSize({ width: 1280, height: 800 });
  await wait(350);
  const b = new Set(await image());
  return [[...a].filter((x) => !b.has(x)).length + [...b].filter((x) => !a.has(x)).length, b.size];
};

await newSketch(P);
await tool('펜').waitFor();
await wait(300);
const b = await P.locator('.board').boundingBox();
const [X, Y] = [(x) => b.x + x, (y) => b.y + y];
const same = async (what) => {
  const [n, all] = await differs();
  ok(what, all > 500 && n < all * 0.01, `${n}/${all}`);
};

await step('되돌리기 단추', async () => {
  await draw([[X(300), Y(200)], [X(500), Y(260)]]);
  await draw([[X(300), Y(300)], [X(500), Y(360)]]);
  ok('쓰면 되돌릴 수 있다', await tool('필기 되돌리기').isEnabled());
  await tool('필기 되돌리기').tap();
  await wait(100);
  ok('되돌리면 다시 실행할 수 있다', await tool('필기 다시 실행').isEnabled());
  await draw([[X(300), Y(420)], [X(500), Y(450)]]);
  ok('새로 쓰면 다시 실행할 것이 없다', await tool('필기 다시 실행').isDisabled());
  await same('첫 폭 안에 쓴 것이 다시 그려도 같다');
});

await step('넓어진 종이', async () => {
  await slide([X(900), Y(690)], [X(420), Y(690)]);
  await draw([[X(1000), Y(200)], [X(1150), Y(500)]]);
  await draw([[X(1020), Y(400)], [X(1120), Y(300)]]);
  await tb.shot('1-wide');
  await same('첫 폭 밖에 쓴 것도 바로 보인다');
});

await step('문이 있는 벽', async () => {
  await tool('제도').tap();
  await tool('화면에 맞추기').tap();
  await wait(300);
  // 맞춘 그대로면 화면 크기가 바뀔 때 새로 맞추므로 조금 옮겨 둔다
  await slide([X(700), Y(690)], [X(660), Y(670)]);
  await tool('펜').tap();
  await draw([[X(200), Y(560)], [X(620), Y(562)]], true);
  await tool('문').tap();
  await pen('mousePressed', X(400), Y(561));
  await pen('mouseReleased', X(400), Y(561));
  await wait(150);
  await tool('펜').tap();
  await draw([[X(300), Y(561)], [X(500), Y(562)]]);
  await tb.shot('2-door');
  await same('문 위로 그은 선은 문에 가려진다');
});

await t.finish();
