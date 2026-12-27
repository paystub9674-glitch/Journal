// 제도: 1/200 축척, 제도펜, 문 너비, 치수에 맞추기, 필기와 오가기, 도구줄 자리
import { fakeAndroid, greenBox, newSketch, planStrokes, planView, start, takePen } from './e2e-lib.mjs';

const t = await start('draft', 9075);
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
const strokes = () => planStrokes(lastInk());

await newSketch(P, '제도');
await tool('제도펜').waitFor();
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
const dims = () => strokes().filter((s) => s.d);
/** 화면에서 초록으로 보이는 것들. 필기에서 검은 펜으로 그은 선은 뺀다. */
const walls = () => strokes().filter((s) => s.g && !s.d && (s.o || s.c !== '#1d2321'));
const back = async (name = '제도펜') => { await P.locator('.sheet-open').tap(); await tool(name).waitFor(); await wait(300); };
const press = (name) => keypad.getByRole('button', { name }).tap();
const ends = (s) => s.g.p.map((n) => Math.round(n * 10));
const long = (s) => { const p = s.g.p; return Math.round(Math.hypot(p[2] - p[0], p[3] - p[1]) * 10); };

await step('제도로 시작', async () => {
  const kit = await P.locator('.kit').boundingBox();
  ok('가로에서는 도구가 모두 왼쪽에 있다', kit.x === 0 && kit.height === 800 && b.y === 0 && !(await P.locator('.sheet-bar').count()), JSON.stringify([kit, b]));
  ok('스케치라는 글자가 없다', !(await sheet.innerText()).includes('스케치'), await sheet.innerText());
  const lines = await P.locator('.kit-line').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.width, e.scrollHeight <= e.clientHeight]; }));
  ok('필기의 도구는 바깥 줄에, 제도의 도구는 안쪽 줄에 있다', lines.length === 2 && lines[0][0] === 0 && lines[1][0] === lines[0][1] && lines.every((l) => l[2]), JSON.stringify(lines));
  for (const x of ['이동', '창', '방 이름']) ok(`도구줄에 ${x} 단추가 없다`, !(await tool(x).count()));
  ok('도구줄도 어둡다', (await P.locator('.kit').evaluate((e) => getComputedStyle(e).backgroundColor)) === 'rgb(20, 25, 31)');
  ok('제도 스위치가 켜져 있다', (await tool('제도').getAttribute('aria-pressed')) === 'true');
  ok('바탕이 어둡다', (await color(X(200), Y(300))) === '33,40,48', await color(X(200), Y(300)));
  ok('제도펜부터 켜져 있다', (await tool('제도펜').getAttribute('aria-pressed')) === 'true');
});

await step('제도펜 되돌리기', async () => {
  await draw([[X(300), Y(200)], [X(500), Y(208)]], false);
  await type(3000);
  await press('다음 선');
  await draw([[X(500), Y(300)], [X(560), Y(362)]], false);
  ok('45도로도 그어진다', (await keypad.innerText()).includes('길이'), await keypad.innerText());
  await type(2000);
  await press('다음 선');
  await tool('필기 되돌리기').tap();
  await tool('필기 되돌리기').tap();
  await wait(100);
  ok('되돌리면 그은 차례대로 없어진다', await tool('필기 되돌리기').isDisabled());
  await tool('필기 다시 실행').tap();
  await tool('필기 다시 실행').tap();
  await shut();
  const [a, b] = walls().map(ends);
  ok('다시 실행하면 그대로 돌아온다', a && b && long(walls()[0]) === 3000 && Math.abs(long(walls()[1]) - 2000) <= 1 && Math.abs(Math.abs(b[2] - b[0]) - Math.abs(b[3] - b[1])) <= 1, JSON.stringify([a, b]));
  await back();
  await tool('더 보기').tap();
  await P.locator('.popover').getByRole('button', { name: '그린 것 모두 지우기' }).tap();
  await tool('화면에 맞추기').tap();
  await wait(300);
});

await step('제도펜의 방향', async () => {
  /** 펜을 누른 채 조금 미끄러졌다 뗀다 */
  const slip = async (from, to) => {
    await pen('mousePressed', ...from);
    for (let k = 1; k <= 4; k++) { await pen('mouseMoved', from[0] + ((to[0] - from[0]) * k) / 4, from[1] + ((to[1] - from[1]) * k) / 4); await wait(12); }
    await pen('mouseReleased', ...to);
    await wait(60);
  };
  await draw([[X(300), Y(200)], [X(500), Y(203)]], false);
  await type(2000);
  await press('다음 선');
  await wait(400);
  const [, y0] = await greenBox(P);
  // 오른쪽 먼 데를 콕 누르다 아래로 미끄러져도 오른쪽이다
  await slip([X(900), y0 + 4], [X(908), y0 + 17]);
  await type(2000);
  await press('다음 선');
  // 끝점과 상관없는 데서 길게 그으면 그은 쪽이다
  await draw([[X(300), Y(500)], [X(304), Y(640)]], false);
  await type(1000);
  await press('끝내기');
  await shut();
  const way = walls().map(ends).map((p) => [p[2] - p[0], p[3] - p[1]].join());
  ok('콕 누른 쪽으로, 길게 그은 쪽으로 그어진다', way.join(' ') === '2000,0 2000,0 0,1000', way.join(' '));
  await back();
  await tool('더 보기').tap();
  await P.locator('.popover').getByRole('button', { name: '그린 것 모두 지우기' }).tap();
  await tool('화면에 맞추기').tap();
  await wait(300);
});

await step('제도펜으로 방 그리기', async () => {
  await draw([[X(300), Y(200)], [X(500), Y(208)]], false);
  ok('방향을 그으면 길이를 묻는다', /길이 [\d,]+ mm/.test(await label()), await label());
  await type(6000);
  await press('다음 선');
  await draw([[X(700), Y(300)], [X(705), Y(420)]], false);
  await type(4000);
  await press('다음 선');
  await draw([[X(700), Y(300)], [X(600), Y(300)]], false);
  await press(/시작점과 나란히/);
  await press('다음 선');
  await draw([[X(700), Y(400)], [X(690), Y(300)]], false);
  await press(/시작점까지/);
  await press('다음 선');
  await wait(200);
  ok('시작점에 닿으면 끝난다', !(await keypad.count()) && !(await tool('끝내기').count()));
  await tb.shot('01-room');
  await shut();
  ok('적은 길이 그대로다', walls().map(long).join() === '6000,4000,6000,4000', walls().map(long).join());
  ok('치수도 함께 들어간다', dims().map((s) => s.d.v).join() === '6000,4000,6000,4000', JSON.stringify(dims().map((s) => s.d)));
  const whole = walls().map(ends);
  ok('네 벽이 꼭 맞게 닫힌다', whole.every((p) => whole.filter((q) => q !== p && [0, 2].some((i) => [0, 2].some((j) => p[i] === q[j] && p[i + 1] === q[j + 1]))).length === 2), JSON.stringify(whole));
  ok('벽은 초록이다', walls().every((s) => s.c === '#00e070'));
  ok('제도와 축척을 기억한다', lastInk().mode === 'plan' && lastInk().per === 200, JSON.stringify([lastInk().mode, lastInk().per]));
  await back();
  await tb.shot('02-again');
});
await step('문 너비', async () => {
  const [x0, y0, x1, y1] = await greenBox(P);
  await tool('문').tap();
  await tb.shot('03-door-kinds');
  const wides = P.getByRole('group', { name: '문 너비' });
  ok('처음 너비는 900이다', (await wides.getByRole('button', { name: '900', exact: true }).getAttribute('aria-pressed')) === 'true');
  await draw([[(x0 + x1) / 2, y1 + 6], [(x0 + x1) / 2 + 1, y1 + 6]], false);
  await wides.getByRole('button', { name: '1,000', exact: true }).tap();
  await draw([[x0 + (x1 - x0) * 0.2, y0 + 5], [x0 + (x1 - x0) * 0.2 + 1, y0 + 5]], false);
  await wides.getByRole('button', { name: '직접 적기' }).tap();
  await type(750);
  await press('확인');
  await draw([[x0 + 4, (y0 + y1) / 2], [x0 + 4, (y0 + y1) / 2 + 1]], false);
  await tb.shot('04-doors');
  // 놓은 문을 손가락으로 눌러 너비를 적으면 그대로 바뀐다
  await tap([(x0 + x1) / 2, y1]);
  await type(1060);
  await tb.shot('05-door-type');
  await press('확인');
  await shut();
  const doors = strokes().filter((s) => s.o);
  // 문의 선은 경첩에서 시작해 맞은편 끝에서 한 번 끝난다. 세 문이 저마다 고른 너비다.
  const wide = doors.map((s) => { const [x, y] = s.g.p; return Math.round(Math.max(...s.g.p.flatMap((n, i) => (i % 2 ? [] : [Math.hypot(n - x, s.g.p[i + 1] - y)]))) * 10); });
  ok('고르거나 적은 너비가 문의 실제 너비가 된다', doors.length === 3 && [1060, 1000, 750].every((n, i) => Math.abs(wide[i] - n) < 60), wide.join());
  const typed = dims().filter((s) => s.d.v === 1060)[0];
  ok('적은 너비는 치수로도 보이고, 문의 폭과 꼭 맞는다', typed && Math.abs(Math.abs(typed.g.p[2] - typed.g.p[0]) * 10 - 1060) < 1, JSON.stringify(typed?.g.p));
  await back();
});
await step('블록', async () => {
  await tool('블록').tap();
  const drawer = P.locator('.syms');
  await drawer.waitFor();
  await drawer.locator('.sym-tile', { hasText: '싱크대' }).first().tap();
  await wait(200);
  const [x0, y0, x1, y1] = await greenBox(P);
  await draw([[x0 + (x1 - x0) * 0.55, y0 + (y1 - y0) * 0.45], [x0 + (x1 - x0) * 0.55, y0 + (y1 - y0) * 0.45]], false);
  await wait(200);
  await tb.shot('07-sink');
  await shut();
  const p = ends(strokes().find((s) => s.y));
  ok('블록은 실제 크기로 놓인다', Math.max(...p.filter((_, i) => !(i % 2))) - Math.min(...p.filter((_, i) => !(i % 2))) === 1200, JSON.stringify(p));
  await back();
});
await step('대강 그은 방을 치수에 맞추기', async () => {
  // 두 손가락을 오므려 멀리 본다
  await wait(560);
  const c = [X(700), Y(400)];
  await touch('touchStart', [[c[0] - 300, c[1]], [c[0] + 300, c[1]]]);
  for (let k = 1; k <= 12; k++) { await touch('touchMove', [[c[0] - 300 + k * 18, c[1]], [c[0] + 300 - k * 18, c[1]]]); await wait(16); }
  await touch('touchEnd', []);
  await wait(300);
  await tb.shot('08-far');
  await takePen(P);
  await wait(600);
  await draw([[X(760), Y(150)], [X(960), Y(153)], [X(958), Y(300)], [X(762), Y(297)], [X(761), Y(155)]]);
  await tap([X(860), Y(151)]);
  await type(12000);
  await press('확인');
  await tap([X(959), Y(220)]);
  await type(5000);
  await press('확인');
  await tb.shot('09-rough');
  const chip = P.locator('.align-now');
  ok('맞추지 않은 치수의 수를 알린다', (await chip.innerText()).replace(/\s+/g, ' ').includes('치수에 맞추기 2'), await chip.innerText());
  await chip.tap();
  await wait(400);
  await tb.shot('10-aligned');
  ok('맞추면 단추가 없어진다', !(await chip.count()));
  await shut();
  const size = () => { const p = ends(walls().find((s) => s.g.closed && !s.y)); const [x, y] = [0, 1].map((k) => p.filter((_, i) => i % 2 === k)); return [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)]; };
  ok('방이 적은 치수가 된다', size().join() === '12000,5000', size().join());
  ok('제도펜으로 그린 방은 그대로다', walls().filter((s) => !s.g.closed && !s.o && !s.y).slice(0, 4).map(long).join() === '6000,4000,6000,4000');
  await back();
  // 마주 보는 벽에 다른 값을 적으면 맞출 수 없다
  const p = walls().find((s) => s.g.closed && !s.y).g.p;
  const [k, x0, y0] = await planView(P, strokes());
  await tap([((p[0] + p[4]) / 2) * k + x0, Math.max(p[1], p[5]) * k + y0]);
  await type(11000);
  await press('확인');
  await tb.shot('10-clash-before');
  await chip.tap();
  const note = P.getByRole('dialog', { name: /치수/ });
  await note.waitFor();
  await tb.shot('10-clash');
  const text = await note.innerText();
  ok('어긋난 치수를 알려 준다', text.includes('12,000') && text.includes('11,000') && text.includes('1,000 mm'), text);
  await note.getByRole('button', { name: '닫기' }).tap();
  await tool('필기 되돌리기').tap();
});
await step('필기와 오가기', async () => {
  await tool('지우개').tap();
  await tool('필기').tap();
  // 치수에 맞췄다는 알림이 그릴 자리를 덮고 있다
  await P.locator('.toast').first().waitFor({ state: 'hidden', timeout: 12000 });
  for (const x of ['제도펜', '문', '블록', '치수']) ok(`필기에는 ${x} 단추가 없다`, !(await tool(x).count()));
  ok('필기에서는 도구가 한 줄이다', await P.locator('.kit-line').count() === 1);
  await tool('펜').tap();
  ok('펜을 누르면 다섯 가지가 바로 보인다', await P.getByRole('group', { name: '펜 종류' }).getByRole('button').count() === 5);
  await tool('펜').tap();
  ok('필기는 흰 종이다', (await color(X(400), Y(100))) === '255,255,255', await color(X(400), Y(100)));
  ok('필기는 필기에서 쓰던 도구로 시작한다', (await tool('펜').getAttribute('aria-pressed')) === 'true');
  await draw([[X(300), Y(765)], [X(420), Y(765)]]);
  await tb.shot('11-note');
  ok('필기의 펜은 검정이다', (await color(X(360), Y(765))).split(',').every((n) => +n < 60), await color(X(360), Y(765)));
  await tool('형광펜').tap();
  await tool('제도').tap();
  await wait(300);
  await tb.shot('12-plan');
  ok('제도는 제도에서 쓰던 도구로 돌아온다', (await tool('지우개').getAttribute('aria-pressed')) === 'true');
  ok('필기로 쓴 검은 글씨가 어두운 바탕에서 밝게 보인다', (await color(X(360), Y(765))).split(',').every((n) => +n > 180), await color(X(360), Y(765)));
  await tool('필기').tap();
  ok('필기의 도구도 그대로 남아 있다', (await tool('형광펜').getAttribute('aria-pressed')) === 'true');
  await tool('제도').tap();
  await tool('제도펜').tap();
});
await step('축척 바꾸기', async () => {
  await tool('더 보기').tap();
  await tb.shot('12-menu');
  await P.getByRole('group', { name: '출력 축척' }).getByRole('button', { name: '1/100', exact: true }).tap();
  await P.keyboard.press('Escape');
  await tool('화면에 맞추기').tap();
  await wait(100);
  await tool('화면에 맞추기').tap();
  await wait(300);
  await tb.shot('12-half');
  const before = walls().map(ends);
  await shut();
  ok('축척을 바꾸어도 그린 것의 실제 치수는 그대로다', lastInk().per === 100 && JSON.stringify(walls().map(ends).slice(0, 4)) === JSON.stringify(before.slice(0, 4)));
  await back();
});
await step('가구가 많은 도면', async () => {
  // 같은 블록이 열둘이 넘으면 한 번만 그려 두고 찍는다. 찍은 것도 제자리에 같은 모양으로 보여야 한다.
  await tool('블록').tap();
  await P.locator('.syms .sym-tile', { hasText: '싱크대' }).first().tap();
  const from = await greenBox(P);
  const at = [Math.max(200, from[0]), Math.min(from[3] + 90, 700)];
  await draw([at, at], false);
  await wait(200);
  await shut();
  await back();
  const box = (s, [k, x, y]) => { const q = s.g.p; const [u, v] = [q.filter((_, i) => !(i % 2)), q.filter((_, i) => i % 2)]; return [Math.min(...u) * k + x, Math.min(...v) * k + y, Math.max(...u) * k + x, Math.max(...v) * k + y]; };
  let [x0, y0, x1, y1] = box(strokes().filter((s) => s.y).at(-1), await planView(P, walls()));
  const [w, cy] = [x1 - x0, (y0 + y1) / 2];
  // 저절로 열린 서랍은 닫고, 놓아 둔 것을 고른다
  await tool('블록').tap();
  await P.locator('.syms').waitFor();
  await tool('블록').tap();
  await draw([[(x0 + x1) / 2, cy], [(x0 + x1) / 2, cy]], false);
  await wait(150);
  const grip = (x0 + x1) / 2 + Math.max(56, w + 14) / 2 + 30;
  await pen('mousePressed', grip, cy);
  for (let i = 1; i <= 30; i++) await pen('mouseMoved', grip + (w * 14 * i) / 30, cy);
  await wait(100);
  await pen('mouseReleased', grip + w * 14, cy);
  await wait(200);
  await shut();
  await back();
  const all = strokes().filter((s) => s.y).slice(-15);
  // 앞의 것들은 벽과 치수에 겹쳐 있다
  const row = all.slice(-8);
  /** 놓인 자리마다 회색 점이 몇 개인지 */
  const count = async () => {
    const view = await planView(P, walls());
    return P.evaluate((list) => {
      const c = document.querySelector('.board-layer');
      const r = c.getBoundingClientRect();
      const k = c.width / r.width;
      return list.map(([a, b, d, e]) => {
        const { data } = c.getContext('2d').getImageData((a - r.x) * k - 1, (b - r.y) * k - 1, (d - a) * k + 2, (e - b) * k + 2);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] > 120 && Math.abs(data[i] - data[i + 1]) < 12 && Math.abs(data[i] - data[i + 2]) < 24) n++;
        return n;
      });
    }, row.map((s) => box(s, view)));
  };
  const even = (l) => l.length === 8 && Math.min(...l) > 60 && Math.max(...l) - Math.min(...l) <= Math.max(...l) * 0.15;
  const rest = await count();
  await tb.shot('17-many');
  ok('줄지어 놓은 가구가 모두 같은 모양으로 보인다', all.length === 15 && all.every((s) => s.y.id === all[0].y.id) && even(rest), rest.join());
  await wait(560);
  await touch('touchStart', [[900, 200]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[900 - i * 3, 200 + i * 2]]); await wait(16); }
  await wait(60);
  const moving = await count();
  await touch('touchEnd', []);
  await wait(500);
  ok('손가락으로 미는 동안에도 제자리에 그대로 보인다', even(moving), moving.join());
});
await step('뒤로 가기', async () => {
  await draw([[X(300), Y(620)], [X(420), Y(620)]], false);
  await P.evaluate(() => window.goBack());
  await wait(150);
  ok('제도펜의 선을 긋던 중이면 그것부터 닫는다', !(await keypad.count()) && await sheet.count() === 1);
  await P.evaluate(() => window.goBack());
  await wait(300);
  ok('다음 뒤로 가기는 스케치를 닫는다', !(await sheet.count()));
  await t.synced(P);
  await back();
});
await step('세로와 휴대폰', async () => {
  const rows = async () => (await P.locator('.kit-line').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, e.scrollWidth <= e.clientWidth + 1].map((n) => (typeof n === 'number' ? Math.round(n) : n)); })));
  await P.setViewportSize({ width: 800, height: 1280 });
  await wait(500);
  let r = await rows();
  ok('세우면 도구가 위의 두 줄로 간다', r.length === 2 && r[0][1] < r[1][1] && r[1][1] + r[1][3] < 140 && r.every((n) => n[2] === 800 && n[4]), JSON.stringify(r));
  await tb.shot('13-tall');
  await tool('필기').tap();
  await wait(300);
  await tb.shot('14-tall-note');
  await tool('제도').tap();
  await P.setViewportSize({ width: 360, height: 780 });
  await wait(500);
  r = await rows();
  ok('휴대폰에서도 위의 두 줄이고, 아래 줄은 옆으로 밀어 본다', r.length === 2 && r[0][1] < r[1][1] && r[1][1] + r[1][3] < 140 && r[0][4], JSON.stringify(r));
  await tb.shot('15-phone');
  await tool('문').tap();
  await wait(200);
  const h = await P.locator('.held').boundingBox();
  ok('문 고르는 칸이 화면을 넘지 않는다', h.x >= 0 && h.x + h.width <= 360, JSON.stringify(h));
  await tb.shot('16-phone-door');
});
await t.finish();
