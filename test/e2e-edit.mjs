// 제도의 Trim, Extend, Fillet과 OSNAP, 객체 추적
import { fakeAndroid, newSketch, planRuler, planStrokes, start, takePen } from './e2e-lib.mjs';

const t = await start('edit', 9093);
const { mock, ok, step } = t;
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'hover' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
/** 펜을 대지 않고 띄운 채 지나간다 */
const hover = (x, y) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'pen' });
const draw = async (c, hold = true) => {
  await pen('mousePressed', ...c[0]);
  for (let i = 1; i < c.length; i++) for (let k = 1; k <= 14; k++) await pen('mouseMoved', c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 14, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / 14);
  if (hold) await wait(520);
  await pen('mouseReleased', ...c[c.length - 1]);
  await wait(80);
};
const dab = async (x, y) => { await pen('mousePressed', x, y); await wait(40); await pen('mouseReleased', x, y); await wait(120); };
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
/** 0.4초 넘게 누른다 */
const press = async (name) => { const q = await tool(name).boundingBox(); const at = [{ x: q.x + q.width / 2, y: q.y + q.height / 2 }]; await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at }); await wait(520); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(80); };
const tray = P.getByRole('group', { name: '도구 설정' });
const keypad = P.locator('.keypad');
const strokes = () => planStrokes(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))));
const dims = () => strokes().filter((s) => s.d);
/** 벽들의 양 끝 */
const walls = () => strokes().filter((s) => s.t === 'pen' && !s.n && !s.o && !s.y && (s.g?.k === 'line' || s.g?.k === 'poly')).flatMap((s) => { const p = s.g.p; const v = []; for (let i = 0; i < p.length; i += 2) v.push([p[i], p[i + 1]]); if (s.g.closed) v.push(v[0]); return v.slice(1).map((q, i) => [v[i], q]); });
const long = ([a, c]) => Math.hypot(a[0] - c[0], a[1] - c[1]);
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
const shows = (hex, layer = 0) => P.evaluate(([hex, layer]) => {
  const c = document.querySelectorAll('.board-layer')[layer];
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 12) n++;
  return n;
}, [hex, layer]);
const [RED, SKY] = ['#ff453a', '#4aa8ff'];
const toast = P.locator('.toast');

await newSketch(P, '제도');
await tool('제도펜').waitFor();
await wait(300);
const b = await P.locator('.board').boundingBox();
see = planRuler(P, b);
const [X, Y] = [(x) => see.X(x), (y) => see.Y(y)];
const near = (a, c, n = 3) => Math.abs(a - c) <= n;

await step('Trim은 짚은 토막을 다른 벽과 만나는 데까지 자르고, 치수를 노랗게 새로 적는다', async () => {
  await takePen(P);
  await draw([[X(300), Y(180)], [X(860), Y(182)], [X(858), Y(560)], [X(302), Y(558)], [X(300), Y(184)]]);
  await draw([[X(520), Y(181)], [X(520), Y(559)]]);
  await tool('치수').tap();
  await dab(X(400), Y(180));
  await keypad.locator('.keypad-width').click({ timeout: 300 }).catch(() => {});
  await keypad.getByRole('button', { name: /전체|벽 전체/ }).tap({ timeout: 300 }).catch(() => {});
  for (const c of '8000') await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap();
  await keypad.getByRole('button', { name: '확인' }).tap();
  await save();
  const had = walls().length;
  ok('방과 칸막이, 치수 하나를 놓는다', had === 5 && dims().length === 1, `${had}, ${dims().length}`);
  await tool('Trim').tap();
  await hover(X(400), Y(180) + 2);
  await wait(60);
  ok('없어질 토막이 빨갛게 미리 보인다', await shows(RED, 1) > 60);
  await tb.shot('trim-preview');
  await dab(X(400), Y(180) + 2);
  await tb.shot('trim');
  await save();
  ok('짚은 토막만 없어진다', walls().length === 5, walls().length);
  ok('바뀐 벽의 치수는 노란색이다', dims().every((s) => s.d.by === 'guess'), JSON.stringify(dims().map((s) => s.d)));
});

await step('여러 벽을 가로질러 그으면 한꺼번에 자르고, 한 번에 되돌린다', async () => {
  await tool('Trim').tap();
  const n = walls().length;
  await draw([[X(480), Y(370)], [X(900), Y(370)]], false);
  await save();
  ok('지나간 벽 둘이 없어진다', walls().length === n - 2, walls().length);
});

await step('Fillet은 두 벽을 모서리로 잇고, 길게 눌러 정한 반지름으로 둥글린다', async () => {
  // 위쪽 벽과 왼쪽 벽은 잘린 채로 떨어져 있다
  await tool('Fillet').tap();
  await P.getByText('이을 첫 벽을').waitFor();
  await dab(X(700), Y(180));
  await P.getByText('이을 다른 벽을').waitFor();
  await tb.shot('fillet-first');
  await dab(X(300), Y(400));
  await save();
  const top = walls().filter(([a, c]) => near(a[1], c[1])).sort((p, q) => p[0][1] - q[0][1])[0];
  const left = walls().find(([a, c]) => near(a[0], c[0]));
  ok('두 벽이 모서리에서 만난다', top && left && [top, left].every((w) => w.some((p) => near(p[0], Math.min(top[0][0], top[1][0])) && near(p[1], Math.min(left[0][1], left[1][1])))), JSON.stringify(walls()));
  await press('Fillet');
  await tray.getByRole('button', { name: '500', exact: true }).tap();
  await tb.shot('fillet-set');
  await dab(X(700), Y(180));
  await dab(X(300), Y(400));
  await tb.shot('fillet-round');
  await save();
  const arc = strokes().find((s) => s.g?.k === 'arc');
  ok('반지름 500 mm로 둥글어진다', arc && near(arc.g.p[2], 50, 0.01), arc?.g.p);
  await tool('Fillet').tap();
  await dab(X(700), Y(180));
  await dab(X(560), Y(180));
  await toast.filter({ hasText: '서로 다른 선 둘' }).waitFor();
});

await step('Extend는 가까운 끝을 다음 벽까지 늘인다', async () => {
  await tool('제도펜').tap();
  await draw([[X(420), Y(300)], [X(420), Y(460)]], false);
  for (const c of '1500') await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap();
  await keypad.getByRole('button', { name: '끝내기' }).tap();
  await save();
  const one = walls().find((w) => near(long(w), 150, 0.1));
  ok('1,500짜리 벽을 놓는다', !!one, JSON.stringify(walls()));
  await tool('Extend').tap();
  const low = one[0][1] > one[1][1] ? one[0] : one[1];
  const [x, y] = see.S([low[0], low[1] - 20]);
  await hover(x, y);
  await wait(60);
  ok('늘어날 데가 미리 보인다', await shows(SKY, 1) > 60);
  await dab(x, y);
  await tb.shot('extend');
  await save();
  const now = walls().find((w) => near(w[0][0], low[0], 0.1) && near(w[1][0], low[0], 0.1));
  const base = Math.max(...walls().filter(([a, c]) => near(a[1], c[1])).map((w) => w[0][1]));
  ok('아래 벽까지 늘어난다', near(Math.max(now[0][1], now[1][1]), base, 0.6), `${now} ${base}`);
  ok('늘어난 벽의 치수를 노랗게 새로 적는다', dims().some((s) => s.d.by === 'guess' && near(s.d.v, long(now) * 10, 10)), JSON.stringify(dims().map((s) => s.d)));
});

await step('OSNAP과 객체 추적은 처음부터 켜져 있고, 누르면 꺼진다', async () => {
  for (const n of ['OSNAP', '객체 추적']) ok(`${n}이 켜져 있다`, await tool(n).getAttribute('aria-pressed') === 'true');
  await tool('OSNAP').tap();
  ok('OSNAP을 끄면 추적도 꺼진다', await tool('OSNAP').getAttribute('aria-pressed') === 'false' && await tool('객체 추적').getAttribute('aria-pressed') === 'false');
  await tool('객체 추적').tap();
  ok('추적을 켜면 OSNAP도 켜진다', await tool('OSNAP').getAttribute('aria-pressed') === 'true');
  await press('OSNAP');
  await tray.getByText('연장선', { exact: true }).waitFor();
  ok('고를 점은 다섯이다', await tray.getByRole('checkbox').count() === 5);
  await tb.shot('osnap-set');
  await press('객체 추적');
  await tray.getByRole('button', { name: '45도까지' }).waitFor();
  await tb.shot('otrack-set');
});

await step('제도펜이 벽의 중간점에서 시작하고, 잡아 둔 끝점과 나란한 데서 멈춘다', async () => {
  await tool('제도펜').tap();
  const right = walls().filter(([a, c]) => near(a[1], c[1])).sort((p, q) => p[0][1] - q[0][1])[0];
  const mid = [(right[0][0] + right[1][0]) / 2, right[0][1]];
  const [mx, my] = see.S(mid);
  await hover(mx + 5, my + 4);
  await wait(60);
  await tb.shot('mid');
  await dab(mx + 5, my + 4);
  // 짧은 벽의 위쪽 끝에 머물러 잡아 둔다
  const short = walls().filter(([a, c]) => near(a[0], c[0], 0.1)).sort((p, q) => Math.max(q[0][1], q[1][1]) - Math.max(p[0][1], p[1][1])).find((w) => Math.min(w[0][1], w[1][1]) > mid[1] + 20);
  const top = short[0][1] < short[1][1] ? short[0] : short[1];
  const [tx, ty] = see.S(top);
  await hover(tx + 3, ty + 3);
  await wait(500);
  await hover(mx, ty - 40);
  await wait(30);
  await hover(mx + 4, ty + 6);
  await wait(60);
  await tb.shot('track');
  await dab(mx + 4, ty + 6);
  await keypad.getByRole('button', { name: '끝내기' }).tap();
  await save();
  const now = walls().find((w) => near(w[0][0], mid[0], 0.1) && near(w[1][0], mid[0], 0.1));
  ok('중간점에서 시작한다', !!now, `${JSON.stringify(walls())} ${mid}`);
  ok('잡아 둔 점과 나란한 데서 멈춘다', !!now && near(Math.max(now[0][1], now[1][1]), top[1], 0.2), `${now} ${top}`);
});

await t.finish();
