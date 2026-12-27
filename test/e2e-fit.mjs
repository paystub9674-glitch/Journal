// 제도의 치수: 색 셋, 치수에 맞추기, 블록을 따라가는 치수, 블록의 크기 적기
import { fakeAndroid, newSketch, planRuler, planStrokes, start, takePen } from './e2e-lib.mjs';

const t = await start('fit', 9213);
const { mock, ok, step } = t;
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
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
const dab = async (x, y) => { await pen('mousePressed', x, y); await wait(40); await pen('mouseReleased', x, y); await wait(120); };
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const keypad = P.locator('.keypad');
const type = async (n) => { for (const c of String(n)) await keypad.getByRole('button', { name: `숫자 ${c}`, exact: true }).tap(); };
const done = () => keypad.getByRole('button', { name: '확인' }).tap();
const strokes = () => planStrokes(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))));
const dims = () => strokes().filter((s) => s.d);
/** 색마다의 값 */
const by = (k) => dims().filter((s) => s.d.by === k).map((s) => s.d.v).sort((a, c) => a - c).join();
let see;
/** 닫아서 저장하고 다시 연다. 다시 열면 배율이 달라지므로 자를 새로 맞춘다. */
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
/** 화면에 그 색이 있는지 */
const shows = (hex) => P.evaluate((hex) => {
  const c = document.querySelector('.board-layer');
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 12) n++;
  return n > 40;
}, hex);
const [RED, YELLOW, BLUE] = ['#ff5a52', '#ffd83d', '#4da6ff'];
const chip = P.locator('.align-now');
const toast = P.locator('.toast');

await newSketch(P, '제도');
await tool('제도펜').waitFor();
await wait(300);
const b = await P.locator('.board').boundingBox();
see = planRuler(P, b);
const [X, Y] = [(x) => see.X(x), (y) => see.Y(y)];
/** 종이의 한 점을 화면의 자리로 */
const S = (x, y) => see.S([x, y]);
const box = (s) => { const p = s.g.p; const x = p.filter((_, i) => !(i % 2)); const y = p.filter((_, i) => i % 2); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
const block = () => box(strokes().find((s) => s.y));
const room = () => box(strokes().find((s) => s.g?.closed && !s.y));

await step('기준이 없으면 맞추지 않는다', async () => {
  await takePen(P);
  await draw([[X(300), Y(180)], [X(860), Y(182)], [X(858), Y(560)], [X(302), Y(558)], [X(300), Y(184)]]);
  await draw([[X(520), Y(181)], [X(520), Y(559)]]);
  await tool('치수에 맞추기').tap();
  ok('무엇이 있어야 하는지 알린다', (await toast.innerText()).includes('치수를 적거나'), await toast.innerText());
});
await step('치수 하나로 나머지를 알아낸다', async () => {
  await tool('치수').tap();
  await dab(X(700), Y(560));
  await type(8000);
  await done();
  ok('아래 벽 하나만 다르다고 알린다', (await chip.innerText()).replace(/\s+/g, ' ').includes('치수에 맞추기 1'), await chip.innerText());
  await tb.shot('1-before');
  await tool('치수에 맞추기').tap();
  await wait(400);
  ok('몇 곳을 알아냈는지 알린다', /알아낸 치수 3곳은 노란색/.test(await toast.innerText()), await toast.innerText());
  await tb.shot('2-aligned');
  ok('적은 값은 빨강, 알아낸 값은 노랑으로 보인다', (await shows(RED)) && (await shows(YELLOW)) && !(await shows(BLUE)));
  await save();
  const [x0, , x1] = room();
  ok('방이 적은 길이가 된다', Math.abs(x1 - x0 - 800) < 0.01, `${x1 - x0}`);
  ok('적은 값은 하나다', by(undefined) === '8000', by(undefined));
  const l = by('guess').split(',').map(Number);
  ok('노란 값은 10 mm 단위이고, 나눈 두 칸을 더하면 적은 값이다', l.length === 3 && l.every((n) => n % 10 === 0) && l.some((n) => l.includes(8000 - n)), l.join());
  await tool('치수에 맞추기').tap();
  ok('다시 누르면 더할 것이 없다', (await toast.last().innerText()).includes('이미 치수에 맞습니다'), await toast.last().innerText());
});
await step('블록의 크기는 파랑', async () => {
  await tool('블록').tap();
  await P.locator('.syms .sym-tile', { hasText: '싱크대' }).last().tap();
  const [, y0, x1, y1] = room();
  await dab(...S(x1 - 260, (y0 + y1) / 2));
  await tool('치수').tap();
  await wait(100);
  if (await P.locator('.syms').count()) await P.locator('.syms').getByRole('button', { name: '닫기' }).tap();
  await dab(...S(x1 - 260, (y0 + y1) / 2));
  ok('블록을 누르면 숫자판 없이 크기가 적힌다', !(await keypad.count()) && (await shows(BLUE)));
  await tb.shot('3-size');
  await save();
  ok('정해진 크기 그대로다', by('exact') === '600,1200', by('exact'));
  const [bx0, by0, bx1, by1] = block();
  await tool('치수').tap();
  await dab(...S((bx0 + bx1) / 2, (by0 + by1) / 2));
  ok('다시 누르면 지워진다', !(await shows(BLUE)));
  await tool('필기 되돌리기').tap();
  await tool('치수에 맞추기').tap();
  await wait(400);
  await tb.shot('4-gaps');
  await save();
  const now = block();
  const r = room();
  const gap = Math.min(now[0] - r[0], r[2] - now[2]);
  ok('블록에서 벽까지의 거리도 노랗게 적힌다', by('guess').split(',').length === 5, by('guess'));
  ok('블록이 벽에서 10 mm 단위로 떨어져 있다', [now[1] - r[1], r[3] - now[3], gap].filter((n) => Math.abs(n - Math.round(n)) < 0.01).length >= 2, [now, r].join(' | '));
});
await step('노란 값을 고쳐 적으면 빨강이 되고 블록이 그만큼 떨어진다', async () => {
  const d = dims().find((s) => s.d.by === 'guess' && s.d.m);
  const l = d.n[0];
  await tool('치수').tap();
  await dab(...S(l.x, l.y));
  await type(500);
  await done();
  ok('맞추기를 권한다', (await chip.innerText()).replace(/\s+/g, ' ').includes('치수에 맞추기 1'));
  await chip.tap();
  await wait(400);
  await tb.shot('5-typed');
  ok('맞추면 단추가 없어진다', !(await chip.count()));
  await save();
  const now = dims().find((s) => s.id === d.id);
  ok('값이 빨강이 되고 그린 거리가 같다', !now.d.by && now.d.v === 500 && Math.abs(Math.hypot(now.g.p[2] - now.g.p[0], now.g.p[3] - now.g.p[1]) - 50) < 0.01, JSON.stringify([now.d, now.g.p]));
});
await step('블록을 옮기면 치수가 따라간다', async () => {
  const [x0, y0, x1, y1] = block();
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const was = [by('exact'), dims().length].join('/');
  await tool('블록').tap();
  await P.locator('.syms').getByRole('button', { name: '닫기' }).tap();
  await dab(...S(cx, cy));
  await draw([S(cx, cy), S(cx + 41, cy - 27)], false);
  await tb.shot('6-moved');
  await save();
  ok('크기와 거리를 잰 치수가 그대로 남는다', [by('exact'), dims().length].join('/') === was, `${was} → ${by('exact')}/${dims().length}`);
  const r = room();
  const b2 = block();
  const free = dims().filter((s) => s.d.m);
  ok('거리를 새로 재어 노랗게 적는다', free.length === 2 && free.every((s) => s.d.by === 'guess' && Math.abs(Math.hypot(s.g.p[2] - s.g.p[0], s.g.p[3] - s.g.p[1]) * 10 - s.d.v) <= 6), JSON.stringify(free.map((s) => [s.d, s.g.p])) + [r, b2].join('|'));
});
await step('노란 치수만 지우기', async () => {
  await tool('치수').tap();
  await tool('치수').tap();
  await P.getByRole('button', { name: '노란 치수 모두 지우기' }).waitFor();
  await tb.shot('7-tray');
  await P.getByRole('button', { name: '노란 치수 모두 지우기' }).tap();
  await wait(200);
  ok('노랑만 없어진다', !(await shows(YELLOW)) || (await P.locator('.dim-by').count()) > 0);
  await save();
  ok('빨강과 파랑은 남는다', by('guess') === '' && by(undefined) === '8000' && by('exact') === '600,1200', [by('guess'), by(undefined), by('exact')].join(' / '));
});
await t.finish();
