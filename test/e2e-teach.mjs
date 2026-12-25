// 6.2: 읽은 글을 고쳐 필기 인식을 가르치기, 필압과 손떨림 맞추기
import { fakeAndroid, newDrawing, start } from './e2e-lib.mjs';
import { writer } from './hangul.mjs';

/** hand: 글씨 가르치기, pen: 필압과 손떨림. 적지 않으면 모두 */
const only = process.argv[3];
const t = await start(`teach-${only ?? 'all'}`, only === 'pen' ? 8997 : 8995);
const { mock, ok, step } = t;
const me = writer(21);
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, init: fakeAndroid });
const T = tb.page;
await t.connect(T);
const cdp = await tb.ctx.newCDPSession(T);
const pen = (type, x, y, force) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force });
/** 손글씨 한 줄을 펜으로 쓴다 */
const write = async (text, x, y, seed, size = 64) => {
  for (const s of me(text, { seed, size, x, y })) {
    const n = s.p.length / 3;
    for (let i = 0; i < n; i += i + 3 < n || i === n - 1 ? 3 : n - 1 - i) await pen(i ? 'mouseMoved' : 'mousePressed', s.p[i * 3], s.p[i * 3 + 1], 0.5);
    await pen('mouseReleased', s.p.at(-3), s.p.at(-2), 0);
  }
};
const sheet = (P) => P.locator('.sheet');
const tool = (P, name) => sheet(P).getByRole('button', { name, exact: true });
const answers = (...l) => T.evaluate((l) => { window.phone.inks = l.map(([text, ...more]) => ({ text, more })); window.phone.ink = '남는 줄'; }, l);
const shut = async (P) => { await tool(P, '필기 닫기').click(); await P.waitForTimeout(500); await t.synced(P); };
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const derived = (title) => Object.values(notes().find((n) => n.title === title)?.derived ?? {})[0];
const hand = () => (mock.files.has('/journal/hand.json') ? mock.json('/journal/hand.json') : null);
const name = async (P, s) => { await P.getByLabel('제목', { exact: true }).fill(s); await P.waitForTimeout(400); };
const until = async (P, f) => { for (let i = 0; i < 30; i++) { if (f()) return true; await P.waitForTimeout(150); await t.synced(P); } return false; };

let B;
if (only !== 'pen') {
await step('태블릿에서 두 줄을 쓰고 읽는다', async () => {
  await answers(['현장 회의심', '현장 회의실', '현잠 회의심'], ['가구 배지', '가구 배치']);
  await T.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
  await tool(T, '펜').waitFor();
  await T.waitForTimeout(300);
  B = await T.locator('.board').boundingBox();
  await write('현장 회의실', 160, B.y + 70, 1);
  await write('가구 배치', 160, B.y + 190, 1);
  await tb.shot('800-written');
  await shut(T);
  await name(T, '첫 필기');
  ok('줄마다 후보와 함께 적힌다', await until(T, () => derived('첫 필기')?.inkText === '현장 회의심\n가구 배지'), JSON.stringify(derived('첫 필기')?.inkLines ?? notes().map((n) => n.title)));
  const calls = await T.evaluate(() => window.calls.ink.length);
  ok('두 줄이라 두 번만 읽는다', calls === 2, String(calls));
});

const pc = await t.device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
await t.connect(P);
await t.synced(P);
const rows = (X) => X.locator('.reads li');
const box = (X, i) => rows(X).nth(i).getByRole('textbox');
const openReads = async (X) => { await tool(X, '더 보기').click(); await X.getByRole('button', { name: '읽은 글 보기·고치기' }).click(); await X.locator('.reads').waitFor(); };

await step('자료가 없거나 옛 파일이 없어진 때', async () => {
  // 손글씨 인식 자료를 받지 않은 기기
  const none = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, init: fakeAndroid });
  const N = none.page;
  await t.connect(N);
  await t.synced(N);
  await N.evaluate(() => { window.phone.ink = ''; window.stay = true; });
  // 이 기기에서 처음 보는 필기로 만든다
  await N.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
  await tool(N, '펜').waitFor();
  await N.waitForTimeout(300);
  const c = await none.ctx.newCDPSession(N);
  const p = (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
  await p('mousePressed', 300, 300);
  for (let i = 1; i <= 10; i++) await p('mouseMoved', 300 + i * 9, 300 + (i % 3) * 14);
  await p('mouseReleased', 390, 300);
  await tool(N, '더 보기').tap();
  await N.getByRole('button', { name: '읽은 글 보기·고치기' }).tap();
  await N.getByText('손글씨 인식 자료가 없습니다').waitFor();
  ok('인식 자료가 없으면 알리고 화면은 그대로다', await N.locator('.reads').count() === 1 && await N.evaluate(() => window.stay === true));
  await N.getByRole('button', { name: '읽은 글 닫기' }).tap();
  // 저장하지 않고 끝낸다. 뒤의 시험은 앞의 필기만 본다.
  await none.ctx.close();
  // 새 판이 올라가 옛 파일이 없어진 화면
  const old = await t.device({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const O = old.page;
  await t.connect(O);
  await t.synced(O);
  await O.evaluate(() => { window.stay = true; });
  // 처음 화면은 이미 받았으므로 그 뒤에 받는 파일만 없어진다
  await O.route('**/assets/*.js', (r) => r.fulfill({ status: 404, body: '' }));
  t.expected.push('Failed to load module script', 'dynamically imported module');
  await O.locator('article', { hasText: '첫 필기' }).first().click();
  await O.locator('.sheet-open').click();
  // PDF를 만드는 부분은 누를 때 받는다
  await tool(O, '더 보기').click();
  const again = O.waitForEvent('framenavigated', { timeout: 4000 }).then(() => true, () => false);
  await O.getByRole('button', { name: 'PDF로 저장' }).click();
  const gone = await again;
  ok('옛 파일이 없어졌으면 새 화면으로 바꾼다', gone);
  await old.ctx.close();
});

await step('PC에서 읽은 글을 고친다', async () => {
  await P.locator('article', { hasText: '첫 필기' }).first().click();
  await P.locator('.sheet-open').click();
  await tool(P, '더 보기').waitFor();
  await openReads(P);
  ok('쓴 줄마다 손글씨와 읽은 글이 나란히 보인다', await rows(P).count() === 2 && await P.locator('.read-ink').count() === 2 && await box(P, 0).inputValue() === '현장 회의심' && await box(P, 1).inputValue() === '가구 배지');
  ok('다른 후보를 단추로 보여 준다', (await rows(P).nth(0).locator('.read-more button').allInnerTexts()).join() === '현장 회의실,현잠 회의심');
  await P.waitForTimeout(200);
  await pc.shot('801-reads');
  await box(P, 0).fill('현장 회의실');
  await box(P, 0).press('Control+z');
  await box(P, 0).fill('현장 회의실');
  await box(P, 0).press('Enter');
  await P.waitForTimeout(300);
  await rows(P).nth(1).getByRole('button', { name: '가구 배치' }).click();
  await P.waitForTimeout(400);
  ok('고친 글로 바뀐다', await box(P, 0).inputValue() === '현장 회의실' && await box(P, 1).inputValue() === '가구 배치');
  await P.keyboard.press('Escape');
  await P.waitForTimeout(150);
  ok('Esc는 이 창만 닫는다', await P.locator('.reads').count() === 0 && await sheet(P).count() === 1);
  await shut(P);
  ok('고친 글이 다른 기기로 간다', await until(P, () => derived('첫 필기')?.inkText === '현장 회의실\n가구 배치') && derived('첫 필기').inkLines.every((l) => l.fixed && l.r.length > 1), JSON.stringify(derived('첫 필기')));
  const h = hand();
  ok('낱말마다 배운다', h.samples.map((s) => `${s.read}>${s.text}`).sort().join() === ['가구>가구', '배지>배치', '현장>현장', '회의심>회의실'].sort().join(), JSON.stringify(h?.samples.map((s) => [s.read, s.text])));
  ok('획의 모양만 남기고 메모를 가리키는 것은 남기지 않는다', h.samples.every((s) => Object.keys(s).sort().join() === 'at,id,read,shape,text'));
});

await step('배운 대로 읽는다', async () => {
  await t.synced(T);
  await answers(['회의심 예약'], ['도연 배지']);
  await T.getByRole('button', { name: '닫기', exact: true }).first().click();
  await T.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
  await tool(T, '펜').waitFor();
  await T.waitForTimeout(300);
  await write('회의실 예약', 300, B.y + 90, 7, 80);
  await write('도연 배지', 200, B.y + 230, 8, 80);
  await shut(T);
  await name(T, '둘째 필기');
  ok('똑같이 틀리게 읽어도 고쳐 적는다', await until(T, () => derived('둘째 필기')?.inkText?.startsWith('회의실 예약')), JSON.stringify(derived('둘째 필기')?.inkLines));
  await T.locator('.sheet-open').tap();
  await tool(T, '더 보기').waitFor();
  await openReads(T);
  await T.waitForTimeout(200);
  await tb.shot('802-learned');
  ok('원래 읽은 글로 되돌릴 수 있다', (await rows(T).nth(0).locator('.read-more button').allInnerTexts()).includes('회의심 예약'));
  await T.getByRole('button', { name: '읽은 글 닫기' }).tap();
  await shut(T);
});

await step('고치면 다른 필기에도 적용된다', async () => {
  await t.synced(P);
  await P.getByRole('button', { name: '닫기', exact: true }).first().click().catch(() => {});
  await P.locator('article', { hasText: '둘째 필기' }).first().click();
  await P.locator('.sheet-open').click();
  await tool(P, '더 보기').waitFor();
  await openReads(P);
  const v = await box(P, 1).inputValue();
  await box(P, 1).fill('도면 배치');
  // 창을 바로 닫아도 고친 것이 남는다
  await P.getByRole('button', { name: '읽은 글 닫기' }).click();
  await P.waitForTimeout(400);
  await shut(P);
  ok('바로 닫아도 고친 글이 남는다', derived('둘째 필기').inkText === '회의실 예약\n도면 배치', `${v} -> ${derived('둘째 필기').inkText}`);
  const claude = [...mock.files.keys()].filter((k) => k.startsWith('/journal/claude/')).map((k) => mock.text(k)).join('\n');
  ok('Claude가 읽는 사본에는 글씨의 모양이 없다', !claude.includes('"shape"') && ![...mock.files.keys()].some((k) => k.startsWith('/journal/claude/') && k.includes('hand')));
});

await step('올가미로 읽은 글을 고쳐도 배운다', async () => {
  const before = hand().samples.length;
  await T.locator('.sheet-open').tap();
  await tool(T, '올가미').waitFor();
  await answers(['회의심 예야', '회의실 예약'], ['도연 배지']);
  await tool(T, '올가미').tap();
  const loop = [[150, 60], [1000, 60], [1000, 380], [150, 380], [150, 60]];
  await pen('mousePressed', loop[0][0], B.y + loop[0][1], 0.5);
  for (let i = 1; i < loop.length; i++) for (let k = 1; k <= 8; k++) await pen('mouseMoved', loop[i - 1][0] + ((loop[i][0] - loop[i - 1][0]) * k) / 8, B.y + loop[i - 1][1] + ((loop[i][1] - loop[i - 1][1]) * k) / 8, 0.5);
  await pen('mouseReleased', loop[0][0], B.y + loop[0][1], 0);
  await tool(T, '글자로 바꾸기').tap();
  const area = T.getByLabel('읽은 글');
  await area.waitFor();
  const read = await area.inputValue();
  await area.fill('회의실 예약함\n도면 배치');
  await T.locator('.words').getByRole('button', { name: '글 복사' }).tap();
  await T.waitForTimeout(400);
  await T.keyboard.press('Escape');
  await shut(T);
  ok('배운 것이 늘어난다', await until(T, () => hand().samples.some((s) => s.text === '예약함')), `${read} ${before} -> ${hand().samples.map((s) => s.text)}`);
});

await step('배운 것 지우기', async () => {
  await t.synced(P);
  await P.keyboard.press('Escape');
  await P.getByRole('button', { name: 'Setting' }).click();
  const part = P.locator('.settings section', { hasText: '내 글씨 배우기' });
  await part.scrollIntoViewIfNeeded();
  const n = hand().samples.length;
  ok('설정에서 배운 글씨의 수를 본다', (await part.innerText()).includes(`글씨 ${n}개를 배웠습니다`), await part.innerText());
  await pc.shot('803-settings');
  await part.getByRole('button', { name: '배운 것 지우기' }).click();
  await P.waitForTimeout(300);
  ok('지우면 없어지고 고친 글은 남는다', (await part.innerText()).includes('아직 배운 글씨가 없습니다'));
  await P.keyboard.press('Escape');
  await t.synced(P);
  await t.synced(T);
  await t.synced(P);
  ok('다른 기기에서도 되살아나지 않는다', hand().samples.length === 0 && hand().cleared > 0 && derived('첫 필기').inkText === '현장 회의실\n가구 배치', JSON.stringify([hand().samples.length, derived('첫 필기').inkText]));
});

await step('잠겨진 메모의 글씨는 배우지 않는다', async () => {
  await P.locator('article', { hasText: '둘째 필기' }).first().click();
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '메모 잠금' }).click();
  await P.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await P.getByLabel('비밀번호 확인').fill('secret1');
  await P.getByRole('button', { name: '만들기' }).click();
  await P.locator('.editor .lock-note').waitFor({ timeout: 15000 });
  await P.waitForTimeout(500);
  await P.locator('.editor .sheet-box button').first().click();
  await tool(P, '더 보기').click();
  ok('잠겨진 메모에는 읽은 글 메뉴가 없다', await P.getByRole('button', { name: 'PDF로 저장' }).count() === 1 && await P.getByRole('button', { name: '읽은 글 보기·고치기' }).count() === 0);
  await P.keyboard.press('Escape');
  await shut(P);
  const raw = mock.text([...mock.files.keys()].find((k) => k.startsWith('/journal/notes/') && mock.json(k).locked));
  ok('읽은 글이 풀린 채로 남지 않는다', !raw.includes('inkLines') && !raw.includes('회의실'));
});

await step('작은 화면과 터미널', async () => {
  const ph = await t.device({ viewport: { width: 384, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  const M = ph.page;
  await t.connect(M);
  await t.synced(M);
  await M.locator('article', { hasText: '첫 필기' }).first().tap();
  await M.locator('.sheet-open').tap();
  await tool(M, '더 보기').waitFor();
  await openReads(M);
  await M.waitForTimeout(250);
  await ph.shot('805-phone');
  const inside = () => M.locator('.reads').evaluate((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && e.scrollWidth <= e.clientWidth; });
  ok('휴대폰에서도 화면 안에 든다', await inside());
  await M.getByRole('button', { name: '읽은 글 닫기' }).tap();
});

}
if (only !== 'hand') {
/** 켜져 있는 펜을 한 번 더 눌러 설정을 펼친다 */
const kinds = async () => { while (!(await T.locator('.tray').count())) await tool(T, '펜').tap(); await tool(T, '펜 종류').tap(); };
await step('필압과 손떨림 맞추기', async () => {
  await T.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
  await tool(T, '펜').waitFor();
  await T.waitForTimeout(300);
  B = await T.locator('.board').boundingBox();
  await kinds();
  await T.getByRole('button', { name: '필압과 손떨림 맞추기' }).tap();
  const save = T.locator('.tune').getByRole('button', { name: '저장' });
  await save.waitFor();
  const pad = (n) => T.getByLabel(`${n} 쓰는 칸`).boundingBox();
  const draw = async (n, force, shake = 0, wait = 0) => {
    const b = await pad(n);
    const steps = shake ? 90 : 24;
    const at = (i) => [b.x + 20 + ((b.width - 40) * i) / steps, b.y + b.height / 2 + (shake ? (i % 4 < 2 ? shake : -shake) : Math.sin(i / 3) * 18)];
    await pen('mousePressed', ...at(0), force);
    for (let i = 1; i <= steps; i++) { await pen('mouseMoved', ...at(i), force); if (wait) await T.waitForTimeout(wait); }
    await pen('mouseReleased', ...at(steps), 0);
  };
  const b = await pad('살살');
  await T.touchscreen.tap(b.x + 40, b.y + 40);
  ok('손가락으로는 잴 수 없다고 알린다', await T.locator('.toast', { hasText: '펜으로 써야' }).count() === 1 && await save.isDisabled());
  await draw('살살', 0.3);
  await draw('보통', 0.32);
  await draw('세게', 0.33);
  await draw('천천히 곧게', 0.3, 1.5, 18);
  ok('힘이 다르지 않으면 다시 쓰라고 한다', await T.getByText('힘이 거의 같습니다').count() === 1 && await save.isDisabled());
  await T.locator('.tune').getByRole('button', { name: '다시 쓰기' }).tap();
  await draw('살살', 0.12);
  await draw('보통', 0.22);
  await draw('세게', 0.4);
  await draw('천천히 곧게', 0.22, 1.5, 18);
  await T.waitForTimeout(200);
  await tb.shot('804-tune');
  ok('네 칸을 쓰면 맞춘 모습을 보여 준다', await T.getByText('맞춘 값으로 다시 그렸습니다').count() === 1);
  await save.tap();
  await T.waitForTimeout(200);
  // 같은 힘으로 붓펜과 기본 펜을 써 본다
  const strokes = async () => { await shut(T); const l = Object.values(JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1))).pages).flat(); return l; };
  const line = async (y, force) => { await pen('mousePressed', 200, B.y + y, force); for (let i = 1; i <= 80; i++) { await pen('mouseMoved', 200 + i * 1.6, B.y + y + (i % 4 < 2 ? 1.5 : -1.5), force); await T.waitForTimeout(12); } await pen('mouseReleased', 328, B.y + y, 0); };
  const choose = async (n) => { await kinds(); await T.locator('.pen-menu').getByRole('button', { name: n }).tap(); await tool(T, '펜').tap(); };
  await choose('붓펜');
  await line(450, 0.4);
  await choose('기본 펜');
  await line(520, 0.4);
  const tuned = await strokes();
  await T.locator('.sheet-open').tap();
  await tool(T, '펜').waitFor();
  await kinds();
  await T.getByRole('button', { name: '필압과 손떨림 맞추기' }).tap();
  await T.locator('.tune').getByRole('button', { name: '기본값으로' }).tap();
  await choose('붓펜');
  await line(600, 0.4);
  const plain = await strokes();
  const peak = (s) => Math.max(...s.p.filter((_, i) => i % 3 === 2));
  const shake = (s) => { const y = s.p.filter((_, i) => i % 3 === 1).slice(6, -3); const m = y.reduce((a, b) => a + b, 0) / y.length; return Math.sqrt(y.reduce((a, b) => a + (b - m) ** 2, 0) / y.length); };
  const [brush, basic] = tuned.slice(-2);
  const old = plain.at(-1);
  ok('같은 힘으로도 붓펜이 더 굵어진다', brush.b === 'brush' && peak(brush) > peak(old) * 1.25, `${peak(brush)} ${peak(old)}`);
  ok('떨림이 줄어 획에 적힌다', shake(brush) < shake(old) * 0.7, `${shake(brush)} ${shake(old)}`);
  ok('기본 펜은 힘도 자리도 그대로다', !basic.b && Math.abs(peak(basic) - 0.4) < 0.02 && shake(basic) > shake(old) * 0.9, `${peak(basic)} ${shake(basic)}`);
  await t.synced(T);
  const pens = Object.values(JSON.parse(mock.text('/Journal/hand.json')).tunes ?? {});
  ok('맞춘 값을 다른 기기와 나눈다', pens.length === 1 && pens[0].tune === null, JSON.stringify(pens));
});

}
await t.finish();
