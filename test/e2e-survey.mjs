// 제도에서 거리와 면적 재기
import { fakeAndroid, newSketch, planRuler, planStrokes, start, takePen } from './e2e-lib.mjs';

const t = await start('survey', 9095);
const { mock, ok, step } = t;
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
const draw = async (c, hold = true, mid = null) => {
  await pen('mousePressed', ...c[0]);
  for (let i = 1; i < c.length; i++) for (let k = 1; k <= 14; k++) await pen('mouseMoved', c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 14, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / 14);
  if (hold) await wait(520);
  if (mid) await mid();
  await pen('mouseReleased', ...c[c.length - 1]);
  await wait(80);
};
const dab = async (x, y) => { await pen('mousePressed', x, y); await wait(40); await pen('mouseReleased', x, y); await wait(120); };
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const menu = async (name) => { await tool('더 보기').tap(); await P.getByRole('button', { name, exact: true }).tap(); };
const keypad = P.locator('.keypad');
const card = P.locator('.survey');
const strokes = () => planStrokes(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))));
let see;
const save = async () => {
  await tool('필기 닫기').tap();
  await wait(400);
  await t.synced(P);
  see.first(strokes(), [300, 180, 860]);
  await P.locator('.sheet-open').tap();
  await tool('펜').waitFor();
  await wait(400);
  await see.look(strokes());
};
const number = (s) => +s.match(/[\d,.]+/)[0].replace(/,/g, '');

await newSketch(P, '제도');
await tool('제도펜').waitFor();
await wait(300);
see = planRuler(P, await P.locator('.board').boundingBox());
const [X, Y] = [(x) => see.X(x), (y) => see.Y(y)];
const ring = (x0, y0, x1, y1) => [[X(x0), Y(y0)], [X(x1), Y(y0 + 3)], [X(x1 - 2), Y(y1)], [X(x0 + 3), Y(y1 - 2)], [X(x0), Y(y0 + 4)]];

await step('거리를 재고 확인하면 노란 치수로 적는다', async () => {
  await takePen(P);
  await draw([[X(300), Y(180)], [X(860), Y(182)], [X(858), Y(560)], [X(302), Y(558)], [X(300), Y(184)]]);
  await tool('치수').tap();
  await dab(X(400), Y(180));
  for (const c of '6000') await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap();
  await keypad.getByRole('button', { name: '확인' }).tap();
  await tool('치수에 맞추기').tap();
  await P.locator('.toast').filter({ hasText: '맞췄습니다' }).waitFor();
  await save();
  await menu('거리 재기');
  await card.getByText('잴 곳을 펜으로').waitFor();
  const [x0, x1, y] = [X(302), X(858), Y(420)];
  let live = '';
  await draw([[x0, y], [(x0 + x1) / 2, y + 4]], false, async () => { live = await card.locator('b').textContent(); await tb.shot('dist-live'); });
  ok('긋는 동안 거리가 보인다', Math.abs(number(live) - 3000) < 60, live);
  await tool('필기 되돌리기').tap();
  await tool('필기 되돌리기').tap();
  await draw([[x0, y], [x1, y + 3]], false);
  ok('벽에서 벽까지 꼭 맞게 잰다', (await card.locator('b').textContent()) === '6,000 mm', await card.locator('b').textContent());
  await tb.shot('dist');
  await card.getByRole('button', { name: '확인' }).tap();
  await save();
  const d = strokes().filter((s) => s.d?.by === 'guess' && s.d.v === 6000);
  ok('노란 치수로 남는다', d.length >= 1, JSON.stringify(strokes().filter((s) => s.d).map((s) => s.d)));
});

let area = 0;
await step('전체를 두르고 뺄 곳을 두르면 면적이 바로 보이고, 확인하면 방 안에 적는다', async () => {
  await menu('면적 재기');
  let live = '';
  await draw(ring(312, 190, 848, 550), false, async () => { live = await card.locator('b').textContent(); await tb.shot('area-live'); });
  ok('두르는 동안 제곱미터와 평수가 보인다', /㎡ \([\d.]+평\)/.test(live), live);
  const all = await card.locator('b').textContent();
  const wide = strokes().find((s) => s.g?.closed && !s.y).g.p;
  const real = (Math.max(...wide.filter((_, i) => !(i % 2))) - Math.min(...wide.filter((_, i) => !(i % 2)))) * (Math.max(...wide.filter((_, i) => i % 2)) - Math.min(...wide.filter((_, i) => i % 2))) / 1e4;
  ok('방의 네 벽에 꼭 맞춰 셈한다', Math.abs(number(all) - real) < 0.011, `${all} ${real}`);
  await draw(ring(306, 186, 420, 280), false);
  await tb.shot('area-out');
  area = number(await card.locator('b').textContent());
  ok('뺄 곳을 두르면 줄어든다', area < real - 1 && (await card.textContent()).includes('제외 '), await card.textContent());
  await card.getByRole('button', { name: '확인' }).tap();
  await wait(150);
  await tb.shot('area-done');
  await save();
  const tag = strokes().find((s) => s.r?.m);
  ok('면적이 방 안에 글로 남는다', !!tag && tag.x.s.startsWith(area.toFixed(2)), tag?.x.s);
});

await step('방 이름을 적으면 면적과 한자리에 적힌다', async () => {
  await menu('방 이름 적기');
  const tag = strokes().find((s) => s.r?.m);
  await dab(...see.S([tag.p[0] + 20, tag.p[1] + 10]));
  await keypad.getByRole('button', { name: '회의실' }).tap();
  await tb.shot('room');
  await keypad.getByRole('button', { name: '확인' }).tap();
  await save();
  const now = strokes().filter((s) => s.r);
  ok('이름과 면적이 함께 있다', now.length === 1 && now[0].x.s.startsWith('회의실\n') && !!now[0].r.m, now.map((s) => s.x.s).join('|'));
});

await t.finish();
