// 목록 화면: 찾는 동안의 제목과 칸, 제목 없는 줄, 굴림 막대 시험: node test/e2e-scroll.mjs [스크린샷 폴더]
import { devices, start } from './e2e-lib.mjs';

const { mock, ok, step, device, connect, synced, finish } = await start('scroll', 9521);
const N = 400;
const DAY = 86_400_000;
const NOW = Date.now();
const doc = (l) => ({ type: 'doc', content: l.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const put = (id, title, lines, days) => mock.put(`/Journal/notes/${id}.json`, JSON.stringify({
  id, title, content: doc(lines), text: lines.join('\n'), folderId: null, tags: [], color: 'default', attachments: [], pinned: false, archived: false, archivedAt: null, trashed: false, trashedAt: null,
  reminder: null, firedAt: null, locked: false, enc: null, createdAt: NOW - days * DAY, updatedAt: NOW - days * DAY, editedAt: NOW - days * DAY
}));
for (let i = 0; i < N; i++) put(`n${i}`, `메모 ${i}`, [`본문 ${i}번째 글`], i + 1);
put('bare', '', ['제목을 쓰지 않은 메모의 첫 줄', '이어지는 둘째 줄'], 0.1);
put('long', '긴 메모', Array.from({ length: 160 }, (_, i) => `${i + 1}번째 줄`), 0.2);

const pc = await device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
const bar = (p, where = '.list-pane') => p.locator(`${where} > .thumb-bar`);
const on = (l) => l.evaluate((e) => !e.hidden && e.classList.contains('on'));

await step('준비', async () => {
  await connect(P);
  await synced(P);
  await P.locator('article', { hasText: '제목을 쓰지 않은' }).waitFor();
});

await step('찾는 동안의 제목', async () => {
  const [box, h1] = [P.locator('.topbar .search'), P.locator('.topbar h1')];
  const wide = async () => Math.round((await box.boundingBox()).width);
  await P.getByLabel('Search').click();
  const w = [await wide()];
  for (const c of '메모 39') { await P.keyboard.type(c); await P.waitForTimeout(60); w.push(await wide()); }
  ok('글자를 쳐도 찾기 칸의 너비와 제목이 그대로다', new Set(w).size === 1 && await h1.innerText() === 'Inbox', `${w} ${await h1.innerText()}`);
  await P.locator('.found-n').waitFor();
  ok('찾은 개수를 알려 준다', /찾은 메모 \d+개/.test(await P.locator('.found-n').innerText()));
  await pc.shot('950-seek');
  await P.keyboard.press('Escape');
  await P.getByRole('button', { name: '찾기 지우기' }).click({ timeout: 800 }).catch(() => {});
  await P.locator('.found-n').waitFor({ state: 'detached' });
});

await step('제목 없는 줄', async () => {
  await P.getByRole('button', { name: '계층형' }).click();
  const row = P.locator('article.row', { hasText: '제목을 쓰지 않은' });
  await row.waitFor();
  const look = await row.evaluate((e) => ({ weight: getComputedStyle(e.querySelector('h3')).fontWeight, snippets: e.querySelectorAll('.snippet').length, text: e.querySelector('h3').innerText }));
  ok('제목이 없으면 글만 보통 굵기로 보인다', look.weight === '400' && look.snippets === 0 && look.text === '제목을 쓰지 않은 메모의 첫 줄 이어지는 둘째 줄', JSON.stringify(look));
  const titled = P.locator('article.row', { hasText: '메모 0' }).first();
  ok('제목이 있으면 그대로 굵다', await titled.locator('h3').evaluate((e) => getComputedStyle(e).fontWeight) === '600' && await titled.locator('.snippet').count() === 1);
  await pc.shot('951-rows');
});

/** 막대를 잡아 위아래로 끈다 */
const drag = async (p, b, to, mid) => {
  const r = await b.boundingBox();
  const [x, y] = [r.x + r.width - 5, r.y + r.height / 2];
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x, y + 6);
  for (let i = 1; i <= 8; i++) { await p.mouse.move(x, y + ((to - y) * i) / 8); await p.waitForTimeout(40); }
  await p.waitForTimeout(250);
  const got = await mid?.();
  await p.mouse.up();
  return got;
};

for (const [name, view] of [['계층형', '.row'], ['카드형', '.card']]) {
  await step(`${name}의 굴림 막대`, async () => {
    await P.getByRole('button', { name, exact: true }).click();
    await P.locator(`article${view}`).first().waitFor();
    await P.mouse.move(700, 30);
    await P.waitForTimeout(1900);
    const b = bar(P);
    ok('가만히 두면 보이지 않는다', !(await on(b)));
    const list = P.locator('.notes');
    const r = await list.boundingBox();
    await P.mouse.move(r.x + 100, r.y + 200);
    await P.mouse.wheel(0, 300);
    await P.waitForTimeout(150);
    ok('넘기면 나타난다', await on(b));
    const cols = await P.locator('article').count();
    const say = await drag(P, b, r.y + r.height + 40, async () => ({ tip: await b.locator('span').innerText(), last: await P.locator('article', { hasText: `메모 ${N - 1}` }).count(), wide: await b.evaluate((e) => getComputedStyle(e, '::before').width), edge: await b.evaluate((e) => Math.round(e.parentElement.getBoundingClientRect().right - e.getBoundingClientRect().right)) }));
    await P.waitForTimeout(300);
    const end = await list.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop);
    ok('끝까지 끌면 아직 그리지 않은 마지막 메모까지 간다', say.last === 1 && end < 3 && await P.locator('article').count() >= Math.max(cols, N), JSON.stringify({ say, end }));
    ok('잡으면 오른쪽 끝에 붙은 채 굵어지고 옆에 날짜가 나온다', say.edge >= 0 && say.edge < 3 && say.wide === '9px' && /^\d{4}년 \d+월 \d+일$/.test(say.tip), JSON.stringify(say));
    await drag(P, b, r.y + r.height / 2, () => pc.shot(`952-thumb${view}`));
    const mid = await P.evaluate(() => { const l = document.querySelector('.notes'), t = l.getBoundingClientRect(); return [...l.querySelectorAll('article')].find((a) => a.getBoundingClientRect().bottom > t.top + 100).innerText; });
    const at = Number(/메모 (\d+)/.exec(mid)?.[1]);
    ok('가운데로 끌면 가운데쯤의 메모가 보인다', at > N * 0.3 && at < N * 0.7, mid);
    ok('끌어도 메모가 열리거나 골라지지 않는다', await P.locator('article.picked').count() === 0 && await P.locator('.modal .editor').count() === 0);
    await P.mouse.move(r.x + 100, r.y + 100);
    await P.waitForTimeout(1900);
    ok('멈추면 사라진다', !(await on(b)));
    await list.evaluate((e) => e.scrollTo(0, 0));
  });
}

await step('메모의 굴림 막대', async () => {
  await P.locator('article', { hasText: '긴 메모' }).first().click();
  const body = P.locator('.editor-scroll');
  await body.waitFor();
  await P.locator('.ProseMirror').getByText('160번째 줄').waitFor({ state: 'attached' });
  await body.hover();
  await P.mouse.wheel(0, 200);
  await P.waitForTimeout(150);
  const b = bar(P, '.editor');
  ok('본문에도 나타난다', await on(b));
  const r = await body.boundingBox();
  await drag(P, b, r.y + r.height + 30);
  ok('끝까지 끌면 마지막 줄이 보인다', await body.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop) < 3);
  await pc.shot('953-body');
  await P.keyboard.press('Escape');
});

const ph = await device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 } });
const M = ph.page;
await step('휴대폰에서 손가락으로', async () => {
  await connect(M);
  await synced(M);
  await M.locator('article').first().waitFor();
  const cdp = await ph.ctx.newCDPSession(M);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', 150, 600);
  for (let y = 600; y > 300; y -= 30) { await touch('touchMove', 150, y); await M.waitForTimeout(16); }
  await touch('touchEnd');
  const b = bar(M);
  await M.waitForTimeout(200);
  ok('넘기면 나타난다', await on(b));
  const r = await b.boundingBox();
  const [x, y] = [r.x + r.width - 8, r.y + r.height / 2];
  await touch('touchStart', x, y);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', x, y + ((760 - y) * i) / 10); await M.waitForTimeout(40); }
  await M.waitForTimeout(300);
  const tip = await b.locator('span').innerText();
  await ph.shot('954-phone');
  ok('끄는 동안 새 메모 단추가 날짜를 가리지 않는다', !(await M.locator('.fab').isVisible()));
  const edge = await b.evaluate((e) => innerWidth - e.getBoundingClientRect().right);
  await touch('touchEnd');
  ok('잡은 막대가 화면의 오른쪽 끝에 붙어 있다', Math.abs(edge) < 2, String(edge));
  ok('손가락으로 끌어도 끝까지 가고 날짜가 나온다', await M.locator('article', { hasText: `메모 ${N - 1}` }).count() === 1 && /년 \d+월/.test(tip), tip);
  ok('끌어도 메모가 열리거나 골라지지 않는다', await M.locator('.editor').count() === 0 && await M.locator('.picked').count() === 0);
});
await finish();
