// 제도의 원과 필기장의 단축키: node test/e2e-circle.mjs [스크린샷 폴더]
import { readFileSync } from 'node:fs';
import { newDrawing, planStrokes, start } from './e2e-lib.mjs';
const t = await start('circle', 9227);
const { mock, ok, step } = t;
const pc = await t.device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
await t.connect(P);
const wait = (ms) => P.waitForTimeout(ms);
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const keypad = P.locator('.keypad');
const on = (name) => tool(name).getAttribute('aria-pressed').then((x) => x === 'true');
const cmd = async (s, end = 'Space') => { for (const c of s) await P.keyboard.press(`Key${c}`); await P.keyboard.press(end); await wait(120); };
const nums = async (s) => { for (const c of String(s)) await P.keyboard.press(c); await wait(60); };
const shown = async () => (await keypad.locator('.keypad-value').innerText()).replace(/\s+/g, ' ').trim();
const drag = async (a, b) => { await P.mouse.move(...a); await P.mouse.down(); await P.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); await P.mouse.move(...b, { steps: 6 }); await P.mouse.up(); await wait(120); };
const shut = async () => { await tool('필기 닫기').click(); await wait(300); await t.synced(P); };
const back = async (name) => { await P.locator('.sheet-open').click(); await tool(name).waitFor(); await wait(300); };
const strokes = () => planStrokes(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))));
const look = async () => { await shut(); const s = strokes(); await back('제도펜'); return s; };
const circles = (l) => l.filter((s) => s.g?.k === 'ellipse');
const mm = (s) => Math.round(s.g.p[2] * 10);
const said = (x) => P.locator('.toasts').getByText(x).first().waitFor({ timeout: 1500 }).then(() => true, () => false);

await newDrawing(P, '제도');
await tool('제도펜').waitFor();
await wait(300);
const b = await P.locator('.board').boundingBox();
const [X, Y] = [(x) => b.x + x, (y) => b.y + y];

await step('원 그리기', async () => {
  await P.keyboard.press('KeyC');
  ok('친 명령이 보인다', (await P.locator('.typed').innerText()).startsWith('C'));
  await P.keyboard.press('Space');
  ok('C를 치고 Space를 누르면 원 도구다', await on('원') && await P.locator('.typed').count() === 0);
  ok('쓰는 법을 알려 준다', (await P.locator('.held').innerText()).includes('가운데에서 바깥으로'));
  await P.mouse.click(X(400), Y(300));
  await wait(100);
  ok('끌지 않고 누르기만 하면 아무것도 생기지 않는다', await keypad.count() === 0);
  await drag([X(400), Y(300)], [X(520), Y(300)]);
  ok('끌고 나면 반지름을 적는 창이 뜬다', /^반지름 [\d,]+ mm$/.test(await shown()), await shown());
  await pc.shot('920-circle');
  await nums(1200);
  ok('적은 숫자가 보인다', await shown() === '반지름 1,200 mm', await shown());
  await P.keyboard.press('Enter');
  await wait(100);
  ok('Enter로 놓는다', await keypad.count() === 0);
  await drag([X(700), Y(300)], [X(760), Y(330)]);
  await keypad.getByRole('button', { name: '지름', exact: true }).click();
  await nums(1000);
  ok('지름으로 바꿔 적는다', await shown() === '지름 1,000 mm', await shown());
  await keypad.getByRole('button', { name: '확인' }).click();
  await drag([X(900), Y(300)], [X(950), Y(300)]);
  ok('마지막에 쓴 지름을 기억한다', (await shown()).startsWith('지름'));
  await P.keyboard.press('KeyD');
  ok('D로 반지름과 지름을 바꾼다', (await shown()).startsWith('반지름'), await shown());
  await P.keyboard.press('Escape');
  await wait(80);
  ok('Esc는 그리던 원만 버린다', await keypad.count() === 0 && await sheet.count() === 1);
  await drag([X(900), Y(300)], [X(950), Y(300)]);
  await drag([X(400), Y(560)], [X(460), Y(560)]);
  ok('이어서 그으면 앞의 원은 놓이고 새 원을 적는다', await keypad.count() === 1);
  await P.keyboard.press('Control+z');
  await wait(80);
  // 첫 원의 가운데에서 조금 벗어난 데서 시작한다
  await drag([X(403), Y(302)], [X(470), Y(420)]);
  await nums(300);
  await P.keyboard.press('Enter');
  const got = circles(await look());
  const l = got.slice(0, 3);
  const z = got.at(-1);
  ok('원의 가운데에 달라붙는다', got.length === 4 && l[0].g.p[0] === z.g.p[0] && l[0].g.p[1] === z.g.p[1] && mm(z) === 300, JSON.stringify(got.map((s) => s.g.p)));
  ok('원이 셋 저장된다', l.length === 3 && mm(l[0]) === 1200 && mm(l[1]) === 500 && mm(l[2]) % 10 === 0, l.map(mm).join());
  ok('반듯한 원이다', l.every((s) => Math.abs(s.p.reduce((m, y, i) => (i % 3 === 1 ? [Math.min(m[0], y), Math.max(m[1], y)] : m), [1e9, -1e9]).reduce((x, y) => y - x) - s.g.p[2] * 2) < 1 && s.t === 'pen'));
});

await step('Enter로 실행하기', async () => {
  await cmd('L', 'Enter');
  ok('L과 Enter로 제도펜을 고른다', await on('제도펜'));
});

await step('명령', async () => {
  const got = [];
  for (const [k, name] of [['DLI', '치수'], ['TR', 'Trim'], ['EX', 'Extend'], ['F', 'Fillet'], ['I', '블록'], ['L', '제도펜']]) { await cmd(k); got.push(await on(name)); await P.keyboard.press('Escape').catch(() => {}); if (!await sheet.count()) await back('제도펜'); }
  ok('DLI, TR, EX, F, I, L로 도구를 고른다', got.every(Boolean), got.join());
  await cmd('DI');
  ok('DI로 거리를 잰다', await P.getByRole('group', { name: /거리/ }).count() + await P.locator('.sheet-desk').getByText(/거리|길이/).count() > 0, await P.locator('.sheet-desk').innerHTML().then((x) => x.slice(-900)));
  await cmd('AA');
  ok('AA로 면적을 잰다', /면적/.test(await P.locator('.sheet-desk').innerText()));
  await cmd('P');
  ok('P로 화면을 옮긴다', (await P.locator('.held').innerText()).includes('화면을 옮기세요'));
  await cmd('XY');
  ok('없는 명령은 알려 준다', await said('XY는 없는 명령입니다'));
  await P.keyboard.press('KeyT');
  await P.keyboard.press('Backspace');
  ok('Backspace로 한 자씩 지운다', await P.locator('.typed').count() === 0);
  await cmd('L');
  const snap = async () => (await tool('OSNAP').getAttribute('class')).includes('lit');
  const was = await snap();
  await P.keyboard.press('F3');
  await wait(100);
  ok('F3으로 OSNAP을 켜고 끈다', await snap() !== was);
  await P.keyboard.press('F3');
});

await step('고른 것에 하기', async () => {
  // 원의 가장자리를 누를 자리: 둘째 원(지름 1,000)의 오른쪽
  const n = circles(await look()).length;
  await cmd('ZE');
  await wait(200);
  await cmd('E');
  ok('고른 것이 없으면 먼저 고르게 한다', await on('올가미') && (await P.locator('.held').innerText()).includes('지울 것을'), await P.locator('.held').innerText());
  await pc.shot('921-verb');
  // 화면을 맞추었으니 원의 자리를 다시 셈한다
  const l = circles(await look());
  const box = l.reduce((m, s) => [Math.min(m[0], s.g.p[0] - s.g.p[2]), Math.min(m[1], s.g.p[1] - s.g.p[2]), Math.max(m[2], s.g.p[0] + s.g.p[2]), Math.max(m[3], s.g.p[1] + s.g.p[2])], [1e9, 1e9, -1e9, -1e9]);
  const w = await P.locator('.board').boundingBox();
  const pad = Math.min(64, w.width * 0.12);
  const k = Math.min((w.width - pad) / (box[2] - box[0]), (w.height - pad) / (box[3] - box[1]));
  const at = (x, y) => [w.x + w.width / 2 + (x - (box[0] + box[2]) / 2) * k, w.y + w.height / 2 + (y - (box[1] + box[3]) / 2) * k];
  const edge = (s) => at(s.g.p[0] + s.g.p[2], s.g.p[1]);
  await cmd('E');
  await P.mouse.click(...edge(l[1]));
  await wait(200);
  let now = circles(await look());
  ok('하나를 누르면 그것만 지운다', now.length === n - 1 && !now.some((s) => s.id === l[1].id), `${now.length} ${n}`);
  // 맞춘 화면이 바뀌므로 둘째 원이 없어진 뒤로는 가장 큰 원만 쓴다
  await cmd('ZE');
  await wait(150);
});

await step('돌리기와 뒤집기, 옮기기', async () => {
  // 새 종이에 벽 하나와 치수, 원 하나
  await shut();
  await P.keyboard.press('Escape');
  await wait(200);
  await newDrawing(P, '제도');
  await tool('제도펜').waitFor();
  await wait(300);
  await cmd('L');
  await drag([X(300), Y(300)], [X(600), Y(302)]);
  await nums(4000);
  await P.keyboard.press('Enter');
  await wait(80);
  await P.keyboard.press('Escape');
  const all = async () => { const s = await look(); return { wall: s.find((x) => x.g?.k === 'line' && !x.d), dim: s.find((x) => x.d), n: s.length }; };
  const a = await all();
  ok('벽과 치수가 있다', !!a.wall && a.dim?.d.v === 4000, JSON.stringify(a.n));
  const lasso = async () => { await tool('올가미').click(); const w = await P.locator('.board').boundingBox(); const q = [[60, 70], [w.width - 60, 70], [w.width - 60, w.height - 30], [60, w.height - 30], [60, 70]].map(([x, y]) => [w.x + x, w.y + y]); await P.mouse.move(...q[0]); await P.mouse.down(); for (const p of q.slice(1)) await P.mouse.move(...p, { steps: 8 }); await P.mouse.up(); await wait(120); };
  await lasso();
  await cmd('RO');
  const r = await all();
  const p = r.wall.g.p;
  ok('RO로 90도 돌린다', Math.abs(p[0] - p[2]) < 0.01 && Math.abs(Math.abs(p[1] - p[3]) - 400) < 0.01, p.join());
  ok('치수도 함께 돌고 값은 그대로다', r.dim.d.v === 4000 && r.n === a.n && Math.abs(r.dim.g.p[0] - r.dim.g.p[2]) < 0.01, JSON.stringify(r.dim.g));
  await lasso();
  await cmd('RO');
  await cmd('RO');
  await cmd('RO');
  const back4 = await all();
  ok('네 번 돌리면 제자리다', back4.wall.g.p.every((x) => a.wall.g.p.some((y) => Math.abs(x - y) < 0.05)), JSON.stringify([a.wall.g.p, back4.wall.g.p]));
  await lasso();
  await cmd('MI');
  const m = await all();
  ok('MI로 뒤집는다', Math.abs(Math.abs(m.wall.g.p[0] - m.wall.g.p[2]) - 400) < 0.05 && m.dim.d.v === 4000);
  await lasso();
  await cmd('M');
  ok('M은 어디를 잡고 끌어도 되게 한다', (await P.locator('.held').innerText()).includes('옮길 만큼'), await P.locator('.held').innerText());
  await drag([X(200), Y(700)], [X(300), Y(700)]);
  const v = await all();
  ok('끈 만큼 옮겨진다', v.wall.g.p[0] - m.wall.g.p[0] > 20 && Math.abs(v.wall.g.p[1] - m.wall.g.p[1]) < 0.01, JSON.stringify([m.wall.g.p, v.wall.g.p]));
  await lasso();
  await cmd('CO');
  ok('CO는 복사할 거리를 묻는다', await keypad.getAttribute('aria-label') === '복사할 거리 적기');
  await P.keyboard.press('Escape');
});

await step('DXF', async () => {
  if (!await sheet.count()) await back('제도펜');
  await cmd('C');
  await drag([X(500), Y(620)], [X(540), Y(620)]);
  await nums(450);
  await P.keyboard.press('Enter');
  await tool('더 보기').click();
  await P.locator('.popover').getByRole('button', { name: 'AutoCAD(DXF)로 보내기' }).click();
  const got = P.waitForEvent('download');
  await P.getByRole('dialog', { name: /AutoCAD/ }).getByRole('button', { name: '이 기기에 저장' }).click();
  const text = readFileSync(await (await got).path(), 'latin1').replace(/\r/g, '');
  const c = text.split('\nCIRCLE\n')[1];
  ok('DXF에는 원(CIRCLE)으로 들어간다', !!c && /\n\s*40\n450(\.0+)?\n/.test(c), c?.slice(0, 200));
  await P.keyboard.press('Escape');
});

await step('필기의 글쇠와 확대', async () => {
  if (!await sheet.count()) await back('제도펜');
  if (await P.locator('.sheet .modal, .cad-send').count()) await P.keyboard.press('Escape');
  await tool('필기').click();
  const got = [];
  for (const [k, name] of [['h', '형광펜'], ['e', '지우개'], ['s', '올가미'], ['p', '펜']]) { await P.keyboard.press(k); await wait(80); got.push(await on(name)); }
  ok('H, E, S, P로 도구를 고른다', got.every(Boolean), got.join());
  await P.keyboard.press('KeyP');
  const shot = () => P.locator('.board').screenshot().then((x) => x.toString('base64'));
  await P.mouse.move(X(20), Y(20));
  await P.keyboard.press('Control+Digit0');
  await wait(400);
  const one = await shot();
  await P.keyboard.press('Control+Equal');
  await wait(400);
  const two = await shot();
  ok('Ctrl + +로 확대한다', one !== two && await P.evaluate(() => devicePixelRatio) === 1);
  await P.keyboard.press('Control+Digit0');
  await wait(500);
  ok('Ctrl+0으로 맞춘다', await shot() === one);
  await P.keyboard.press('Control+Minus');
  await wait(400);
  ok('Ctrl + −로 줄인다', await shot() !== one);
});
await t.finish();
