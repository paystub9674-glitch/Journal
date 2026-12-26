// 목록의 호버 단추, 겹친 테두리, 아이콘만 남는 메뉴 시험: node test/e2e-list.mjs [스크린샷 폴더]
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('list', 9061);
seed(mock, [
  { title: '하나', body: '첫째 메모의 글', at: '2026-12-20T10:00:00+09:00' },
  { title: '둘', body: '둘째 메모의 글. 조금 길게 적어 두 줄이 되도록 한다. 이만하면 줄이 넘어갈 것이다.', at: '2026-12-21T10:00:00+09:00' },
  { title: '셋', body: '셋째 메모의 글', at: '2026-12-22T10:00:00+09:00', color: 'yellow' },
  { title: '넷', body: '1월 5일 오후 3시에 현장 점검', at: '2026-12-23T10:00:00+09:00' },
  { title: '버린 것', body: '지운 메모', at: '2026-12-18T11:00:00+09:00', trashed: true, trashedAt: Date.now() }
]);
const { page: P } = await device({ viewport: { width: 1280, height: 820 } });
const { page: M } = await device({ ...devices['Pixel 7'] });
const shot = (p, n) => p.screenshot({ path: `${process.argv[2] ?? 'test-shots'}/${n}.png` });
const note = (t) => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k)).find((n) => n.title === t);
const at = (p, t) => p.locator('.notes article', { hasText: t }).first();
const names = (l) => l.locator('.hover-tools button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')));
const away = () => P.mouse.move(640, 815);
const until = async (f) => { for (let i = 0; i < 40; i++) { if (await f()) return true; await P.waitForTimeout(100); } return false; };
await step('준비', async () => { await connect(P); await synced(P); await connect(M); await synced(M); });

for (const v of ['카드형', '목록형'])
  await step(`${v}의 단추`, async () => {
    await P.getByRole('button', { name: v }).click();
    await away();
    ok(`${v}: 올리지 않으면 단추가 없다`, await P.locator('.hover-tools, .pick-badge').count() === 0);
    const card = at(P, '하나');
    const b = await card.boundingBox();
    await card.hover();
    await card.locator('.hover-tools').waitFor({ state: 'attached' });
    ok(`${v}: 핀과 색상, 리마인더, 보관, 메뉴가 차례로 나온다`, (await names(card)).join() === '상단 고정,색상,리마인더,보관,메모 메뉴', (await names(card)).join());
    const [pin, low, tick] = await Promise.all(['.hover-top', '.hover-bottom', '.pick-badge'].map((s) => card.locator(s).boundingBox()));
    ok(`${v}: 핀은 오른쪽 위에 있다`, b.x + b.width - pin.x - pin.width < 10 && pin.y - b.y < 10, JSON.stringify([b, pin]));
    ok(`${v}: 나머지는 아래 가운데에 있다`, Math.abs(low.x + low.width / 2 - b.x - b.width / 2) < 2 && b.y + b.height - low.y - low.height < 10, JSON.stringify([b, low]));
    ok(`${v}: 체크는 왼쪽 위 모서리에 걸친다`, tick.x < b.x && tick.y < b.y && tick.x + tick.width > b.x + 8, JSON.stringify([b, tick]));
    ok(`${v}: 카드의 크기는 그대로다`, JSON.stringify(await card.boundingBox()) === JSON.stringify(b));
    const text = await card.locator('.card-body').boundingBox();
    ok(`${v}: 단추가 글을 가리지 않는다`, text.y + text.height <= low.y + 1, JSON.stringify([text, low]));
    await shot(P, v === '카드형' ? 'list-1' : 'list-2');
    // 단추와 단추 사이의 틈
    const btn = await card.locator('.hover-bottom button').nth(0).boundingBox();
    await P.mouse.click(btn.x + btn.width + 2, btn.y + btn.height / 2);
    ok(`${v}: 단추 사이를 누르면 메모가 열린다`, await P.locator('.editor').waitFor({ timeout: 2000 }).then(() => true, () => false));
    await P.keyboard.press('Escape');
    await P.locator('.editor').waitFor({ state: 'detached' });
  });

await step('단추로 하는 일', async () => {
  await P.getByRole('button', { name: '카드형' }).click();
  await at(P, '하나').hover();
  await at(P, '하나').getByRole('button', { name: '상단 고정' }).click();
  ok('핀을 누르면 메모가 열리지 않고 고정된다', await until(() => note('하나').pinned) && await P.locator('.editor').count() === 0);
  await at(P, '하나').hover();
  await at(P, '하나').getByRole('button', { name: '상단 고정 해제' }).click();
  ok('다시 누르면 풀린다', await until(() => !note('하나').pinned));
  await at(P, '둘').hover();
  await at(P, '둘').getByRole('button', { name: '색상' }).click();
  await P.locator('.swatch').first().waitFor();
  await P.mouse.move(700, 700);
  await P.waitForTimeout(200);
  ok('창을 열어 두면 마우스가 벗어나도 단추가 남는다', await at(P, '둘').locator('.hover-tools').count() === 1);
  await P.locator('.swatch[data-color="green"]').click();
  ok('색을 고르면 바뀐다', await until(() => note('둘').color === 'green'));
  await at(P, '넷').hover();
  ok('본문에 날짜가 있으면 종이 채워진다', await at(P, '넷').locator('.icon.filled').count() === 1);
  await at(P, '넷').getByRole('button', { name: '리마인더' }).click();
  await P.getByText('1월 5일 오후 3시').first().waitFor();
  await shot(P, 'list-3');
  await P.keyboard.press('Escape');
  await at(P, '넷').hover();
  await at(P, '넷').getByRole('button', { name: '메모 메뉴' }).click();
  const items = await P.locator('.menu .menu-item').allInnerTexts();
  await shot(P, 'list-4');
  ok('메뉴에는 열지 않고 할 수 있는 일만 있다', ['Favourite', '읽기 모드', '사본 만들기'].every((x) => items.some((y) => y.includes(x))) && !items.some((x) => /PDF|찾기|이전 버전|색상/.test(x)), items.join());
  await P.locator('.menu .menu-item', { hasText: 'Favourite' }).click();
  ok('메뉴에서 고른 일이 된다', await until(() => note('넷').fav));
  await at(P, '넷').hover();
  await at(P, '넷').getByRole('button', { name: '보관' }).click();
  ok('보관을 누르면 목록에서 빠진다', await until(async () => note('넷').archived && await at(P, '넷').count() === 0));
});

await step('체크로 여럿 고르기', async () => {
  await at(P, '하나').hover();
  await at(P, '하나').getByRole('checkbox').click();
  await at(P, '둘').hover();
  ok('고르는 중에는 다른 단추를 숨기고 체크만 보인다', await at(P, '둘').locator('.hover-tools').count() === 0 && await at(P, '둘').getByRole('checkbox').count() === 1);
  await at(P, '둘').getByRole('checkbox').click();
  await away();
  ok('둘을 골랐고 고른 것에는 체크가 남는다', await P.locator('.card.picked').count() === 2 && await P.locator('.pick-badge.on').count() === 2);
  await shot(P, 'list-5');
  await at(P, '하나').getByRole('checkbox').click();
  ok('다시 누르면 빠진다', await P.locator('.card.picked').count() === 1);
  await away();
  await P.keyboard.press('Escape');
  ok('Esc로 모두 푼다', await P.locator('.card.picked, .pick-badge').count() === 0);
});

await step('계층형', async () => {
  await P.getByRole('button', { name: '계층형' }).click();
  const row = at(P, '둘');
  await away();
  const b = await row.boundingBox();
  await row.hover();
  await row.locator('.hover-tools').waitFor({ state: 'attached' });
  const [pin, low] = await Promise.all(['.hover-top', '.hover-bottom'].map((s) => row.locator(s).boundingBox()));
  ok('핀은 오른쪽 위, 나머지는 오른쪽 아래에 모인다', b.x + b.width - pin.x - pin.width < 12 && pin.y - b.y < 10 && b.x + b.width - low.x - low.width < 12 && b.y + b.height - low.y - low.height < 8 && low.y >= pin.y + pin.height - 2, JSON.stringify([b, pin, low]));
  ok('색상, 리마인더, 보관, 메뉴의 차례다', (await names(row)).join() === '상단 고정,색상,리마인더,보관,메모 메뉴');
  ok('줄의 크기는 그대로다', JSON.stringify(await row.boundingBox()) === JSON.stringify(b));
  await shot(P, 'list-6');
  await away();
  ok('벗어나면 사라진다', await until(async () => await P.locator('.hover-tools').count() === 0));
  await P.keyboard.down('Control');
  for (const t of ['하나', '둘', '셋']) await at(P, t).click();
  await P.keyboard.up('Control');
  await away();
  const lines = await P.locator('.row.picked').evaluateAll((rows) => rows.map((r) => { const s = getComputedStyle(r, '::after'); return [r.getBoundingClientRect().top + parseFloat(s.top), r.getBoundingClientRect().bottom - parseFloat(s.bottom), parseFloat(s.borderTopWidth), parseFloat(s.borderBottomWidth)]; }));
  ok('붙은 줄 사이에는 선이 하나뿐이다', lines.length === 3 && lines[0][2] >= 2 && !lines[1][2] && !lines[2][2] && lines.every((l) => l[3] >= 2), JSON.stringify(lines));
  await shot(P, 'list-7');
  await P.keyboard.press('Escape');
});

await step('버린 메모', async () => {
  await P.locator('.side .side-link', { hasText: 'Deleted' }).click();
  await at(P, '버린 것').hover();
  ok('되살리기와 완전히 지우기만 있다', (await names(at(P, '버린 것'))).join() === '되살리기,완전히 지우기');
  await at(P, '버린 것').getByRole('button', { name: '되살리기' }).click();
  ok('되살린다', await until(() => !note('버린 것').trashed));
  await P.locator('.side .side-link', { hasText: 'Inbox' }).click();
});

await step('아이콘만 남는 메뉴', async () => {
  const grip = P.getByRole('separator', { name: '왼쪽 메뉴 너비' });
  const width = () => P.locator('.side').evaluate((e) => Math.round(e.getBoundingClientRect().width));
  const drag = async (to) => { const g = await grip.boundingBox(); await P.mouse.move(g.x + g.width / 2, 400); await P.mouse.down(); await P.mouse.move(to, 400, { steps: 8 }); await P.mouse.up(); };
  await drag(140);
  ok('아직은 이름이 보인다', await width() >= 132 && await P.locator('[data-icons]').count() === 0, `${await width()}`);
  await drag(30);
  ok('가장 좁히면 아이콘만 남는다', await width() === 60 && await P.locator('[data-icons]').count() === 1, `${await width()}`);
  const bad = await P.locator('.side :is(.side-link, .side-fold)').evaluateAll((l) => l.filter((x) => { const s = x.querySelector('svg')?.getBoundingClientRect(); return !s || Math.abs(s.left + s.width / 2 - 30) > 4 || x.querySelector('.grow').getBoundingClientRect().width > 2; }).map((x) => x.textContent));
  ok('모든 줄에 아이콘만 가운데에 보인다', !bad.length, bad.join());
  await away();
  await shot(P, 'list-8');
  ok('커서를 올리면 이름을 알려 준다', await P.locator('.side .side-link[title="Archive"]').count() === 1);
  await P.locator('.side .side-link[title="Archive"]').click();
  ok('아이콘을 눌러 옮겨 간다', await P.getByRole('heading', { name: 'Archive' }).count() === 1);
  await P.reload();
  await P.locator('.side-link').first().waitFor();
  ok('다시 열어도 그대로다', await width() === 60 && await P.locator('[data-icons]').count() === 1);
  await grip.focus();
  await P.keyboard.press('ArrowRight');
  ok('화살표로 넓히면 이름이 돌아온다', await width() === 132 && await P.locator('[data-icons]').count() === 0, `${await width()}`);
  await P.keyboard.press('ArrowLeft');
  ok('화살표로 좁히면 다시 아이콘만 남는다', await width() === 60);
  await grip.dblclick();
  ok('두 번 누르면 처음 너비로 돌아온다', await width() > 180 && await P.locator('[data-icons]').count() === 0, `${await width()}`);
});

await step('휴대폰', async () => {
  await M.locator('.notes article').first().tap();
  await M.locator('.editor').waitFor();
  ok('손가락으로 누르면 단추 없이 바로 열린다', await M.locator('.hover-tools, .pick-badge').count() === 0);
});
await finish();
