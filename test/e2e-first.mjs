// 새 기기의 첫 동기화, 메모 주소, 메모 위쪽 줄, 폴더 추가(7.1) 시험: node test/e2e-first.mjs [스크린샷 폴더]
import { bigText, devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('first', 9011);

const N = 600;
const day = (i) => new Date(Date.parse('2026-01-01T09:00:00+09:00') + i * 3_600_000).toISOString();
seed(mock, [
  ...Array.from({ length: N }, (_, i) => ({ title: `메모 ${i}`, body: `# 큰 제목 ${i}\n본문 ${i}${i === 407 ? ' 고래등집' : ''}\n[ ] 할 일`, at: day(i) })),
  { id: 'old-edit', title: '오래전에 만들고 방금 고친 메모', body: '글', at: day(-10), editedAt: Date.now(), updatedAt: Date.now() },
  { id: 'gone-1', title: '지운 메모', body: '버린 글', at: day(-5), trashed: true, trashedAt: Date.now() },
  { id: 'lock-1', title: '통장', body: '', at: day(-6), locked: true, content: null, enc: { iv: 'x', data: 'y' } }
]);
mock.state.pageSize = 2000;
const note = (id) => JSON.parse(mock.text(`/Journal/notes/${id}.json`));
const downloads = () => mock.calls.filter((x) => x === '/2/files/download').length;

const pc = await device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
await connect(P);
await synced(P);
const card = (p, t) => p.locator('article', { hasText: t });
const seek = async (p, t) => { await p.getByLabel('Search', { exact: true }).fill(t); await p.waitForTimeout(350); };

await step('새 기기의 첫 동기화', async () => {
  ok('찾기용 글자를 만들어 둔다', mock.files.has('/journal/index.json.gz'));
  mock.state.delay = 200;
  const q = await device({ viewport: { width: 1360, height: 860 } });
  const Q = q.page;
  const at = Date.now();
  const had = downloads();
  await connect(Q, false);
  await Q.locator('.pane-note[role=status]').waitFor();
  await card(Q, `메모 ${N - 1}`).first().waitFor();
  const seen = Date.now() - at;
  const early = downloads() - had;
  await seek(Q, '고래등집');
  ok('메모를 다 받기 전에 찾는다', await card(Q, '메모 407').count() === 1 && await Q.locator('.pane-note[role=status]').count() === 1);
  ok('받는 중이라고 알린다', /메모를 받는 중입니다 \(\d+ \/ [\d,]+\)\. 찾기와 읽기는 지금 됩니다/.test(await Q.locator('.pane-note[role=status]').innerText()), await Q.locator('.pane-note[role=status]').innerText());
  await q.shot('f1-first');
  // 맨 나중에 받을 오래된 메모를 연다
  mock.state.delay = (url, arg) => (arg.includes('seed-407.json') ? 700 : 200);
  await card(Q, '메모 407').click();
  await Q.locator('.early').waitFor({ timeout: 3000 });
  ok('서식을 받기 전에도 글을 읽는다', /본문 407 고래등집/.test(await Q.locator('.early').innerText()));
  await q.shot('f2-early');
  await Q.locator('.editor .ProseMirror h2').waitFor({ timeout: 5000 });
  ok('받으면 서식이 있는 편집기로 바뀐다', await Q.locator('.editor .ProseMirror h2').innerText() === '큰 제목 407' && await Q.locator('.editor li[data-checked]').count() === 1);
  await Q.locator('.editor .ProseMirror p').first().click();
  await Q.keyboard.press('End');
  await Q.keyboard.type(' 덧붙임');
  await Q.keyboard.press('Escape');
  // 아직 받지 않은 메모를 보관한다
  await seek(Q, '메모 433');
  const c = card(Q, '메모 433').filter({ hasText: '본문 433' }).first();
  await c.click({ modifiers: ['Control'] });
  await Q.getByRole('button', { name: '보관', exact: true }).click();
  mock.state.delay = 0;
  await Q.locator('.pane-note[role=status]').waitFor({ state: 'detached', timeout: 30000 });
  await seek(Q, '');
  await synced(Q);
  await synced(Q);
  const x = note('seed-407');
  ok('받는 중에 고친 것이 서식과 함께 남는다', x.content.content[0].type === 'heading' && x.content.content.some((b) => b.type === 'taskList') && JSON.stringify(x.content).includes('고래등집 덧붙임'), JSON.stringify(x.content).slice(0, 300));
  const y = note('seed-433');
  ok('받기 전에 보관한 메모도 내용을 잃지 않는다', y.archived === true && y.content?.content?.[0]?.type === 'heading', JSON.stringify([y.archived, y.content]).slice(0, 200));
  ok('메모가 겹치거나 빠지지 않는다', [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).length === N + 3);
  ok('건드리지 않은 메모는 다시 올리지 않는다', note('seed-100').content.content.length === 3 && note('seed-100').updatedAt === Date.parse(day(100)));
  console.log(`     처음 보일 때까지 ${seen}ms, 그때까지 받은 파일 ${early}개`);
  ok('메모를 하나씩 다 받기 전에 보인다', early < 100, String(early));
  await q.ctx.close();
});

await step('목록', async () => {
  await P.reload();
  await card(P, `메모 ${N - 1}`).first().waitFor();
  ok('맨 위에 가장 최근에 만든 메모가 온다', (await P.locator('article h3').first().innerText()) === `메모 ${N - 1}`, await P.locator('article h3').first().innerText());
  ok('제목 옆에 메모 수가 없다', (await P.locator('.topbar .bar-title').innerText()).trim() === 'Inbox', await P.locator('.topbar .bar-title').innerText());
  // 7.0까지 쓰던 기기는 '최근 수정순'이 저장되어 있다. 한 번만 바꾼다.
  const kv = (f) => P.evaluate(async (src) => {
    const r = indexedDB.open('journal');
    await new Promise((k) => (r.onsuccess = k));
    const st = r.result.transaction('kv', 'readwrite').objectStore('kv');
    const g = st.get('settings');
    await new Promise((k) => (g.onsuccess = k));
    await new Function('st', 's', src)(st, g.result ?? {});
    await new Promise((k) => (st.transaction.oncomplete = k));
    r.result.close();
  }, f);
  await kv("st.put({ ...s, sort: 'edited' }, 'settings'); st.delete('sort71');");
  await P.reload();
  await card(P, `메모 ${N - 1}`).first().waitFor();
  ok('쓰던 기기도 만든 순으로 바뀐다', (await P.locator('article h3').first().innerText()) === `메모 ${N - 1}`);
  await P.getByRole('button', { name: '정렬', exact: true }).click();
  await P.locator('.popover').getByRole('button', { name: '최근 수정순' }).click();
  await P.waitForTimeout(200);
  await P.reload();
  await card(P, '오래전에 만들고').first().waitFor();
  ok('직접 고른 수정순은 그대로 둔다', (await P.locator('article h3').first().innerText()) === '메모 407', await P.locator('article h3').first().innerText());
  await P.getByRole('button', { name: '정렬', exact: true }).click();
  await P.locator('.popover').getByRole('button', { name: '최근 작성순' }).click();
});

await step('폴더 추가', async () => {
  ok('왼쪽 메뉴에는 새 폴더 단추가 없다', await P.locator('.side').getByRole('button', { name: /새 폴더/ }).count() === 0);
  ok('Inbox에는 폴더 추가가 없다', await P.locator('.topbar').getByRole('button', { name: '새 폴더' }).count() === 0);
  await P.locator('.side-head.root', { hasText: 'Notes' }).locator('.side-fold').click();
  const add = P.locator('.topbar').getByRole('button', { name: '새 폴더' });
  const [a, b, c] = [await add.boundingBox(), await P.locator('.topbar').getByRole('button', { name: '새 메모' }).boundingBox(), await P.getByRole('button', { name: '정렬', exact: true }).boundingBox()];
  ok('새 메모 단추 옆에 있고 정렬 단추와 크기가 같다', a.x >= b.x + b.width - 1 && a.x - b.x - b.width < 12 && a.width === c.width && a.height === c.height, JSON.stringify([a, b, c]));
  await add.click();
  await P.keyboard.type('2층 공사');
  await pc.shot('f3-folder');
  await P.keyboard.press('Enter');
  await P.locator('.folder-row, .kid, .folders', { hasText: '2층 공사' }).first().waitFor();
  await P.getByText('2층 공사').first().click();
  await P.locator('.topbar').getByRole('button', { name: '새 폴더' }).click();
  await P.keyboard.type('타일');
  await P.keyboard.press('Enter');
  await P.getByText('타일').first().waitFor();
  await synced(P);
  const f = JSON.parse(mock.text('/Journal/meta.json')).folders;
  const up = f.find((x) => x.name === '2층 공사');
  ok('들어가 있는 폴더 안에 만든다', up?.parentId === 'notes' && f.find((x) => x.name === '타일')?.parentId === up.id, JSON.stringify(f));
  await P.locator('.side .side-link', { hasText: 'Inbox' }).click();
});

await step('메모 위쪽 줄', async () => {
  await P.evaluate(() => localStorage.clear());
  await card(P, '메모 599').first().click();
  await P.locator('.editor .ProseMirror').waitFor();
  const box = (l) => l.boundingBox();
  const [place, beside] = [await box(P.locator('.editor .place')), await box(P.getByRole('button', { name: '옆에 다른 메모 열기' }))];
  ok('폴더 이름과 나란히 보기 단추 사이에 빈틈이 없다', beside.x - (place.x + place.width) >= 0 && beside.x - (place.x + place.width) < 10, JSON.stringify([place, beside]));
  const flip = P.getByRole('button', { name: /^서식 도구 (접기|펼치기)$/ });
  if (await flip.getAttribute('aria-label') === '서식 도구 펼치기') await flip.click();
  await P.getByRole('button', { name: '서식 도구 접기' }).waitFor();
  const shut = await box(P.getByRole('button', { name: '서식 도구 접기' }));
  await pc.shot('f4-tools');
  await P.getByRole('button', { name: '서식 도구 접기' }).click();
  const open = await box(P.getByRole('button', { name: '서식 도구 펼치기' }));
  ok('접는 단추와 펼치는 단추가 같은 자리에 있다', Math.abs(open.x - shut.x) < 3 && Math.abs(open.y - shut.y) < 3, JSON.stringify([shut, open]));
  await pc.shot('f5-shut');
  const t = await box(P.locator('.editor .title-input'));
  ok('펼치는 단추가 제목을 가리지 않는다', t.x + t.width <= open.x + 1, JSON.stringify([t, open]));
  await P.mouse.click(open.x + 18, open.y + 18);
  ok('같은 곳을 눌러 다시 편다', await P.getByRole('button', { name: '서식 도구 접기' }).count() === 1);
  const color = (name) => P.locator('.editor').getByRole('button', { name, exact: true }).locator('svg').evaluate((e) => [getComputedStyle(e).fill, getComputedStyle(e).stroke]);
  await P.locator('.editor').getByRole('button', { name: '상단 고정', exact: true }).click();
  await P.waitForTimeout(200);
  ok('켜진 단추는 검정이 아니라 진한 회색으로 찬다', JSON.stringify(await color('상단 고정 해제')) === '["rgb(74, 74, 74)","rgb(74, 74, 74)"]', JSON.stringify(await color('상단 고정 해제')));
  await P.locator('.editor').getByRole('button', { name: '상단 고정 해제' }).click();
  await P.getByRole('button', { name: '옆에 다른 메모 열기' }).click();
  await P.locator('.main.dual').waitFor();
  const panes = P.locator('.edit-pane');
  ok('보던 메모가 오른쪽으로 가고 왼쪽에서 다른 메모를 고른다', await panes.nth(1).getByLabel('제목', { exact: true }).inputValue() === '메모 599' && await panes.nth(0).locator('.pick').count() === 1);
  await panes.nth(0).locator('article', { hasText: '메모 598' }).first().click();
  await panes.nth(0).getByLabel('제목', { exact: true }).waitFor();
  ok('고른 메모가 왼쪽에 열린다', await panes.nth(0).getByLabel('제목', { exact: true }).inputValue() === '메모 598' && await panes.nth(1).getByLabel('제목', { exact: true }).inputValue() === '메모 599');
  await pc.shot('f6-beside');
  await panes.nth(0).getByRole('button', { name: '닫기' }).click();
  await P.waitForTimeout(200);
  if (await P.locator('.edit-pane').count()) await P.locator('.edit-pane').last().getByRole('button', { name: '닫기' }).click();
});

await step('메모 주소', async () => {
  const home = new URL('./', P.url()).href;
  await P.goto(home);
  await card(P, '메모 599').first().click();
  await P.locator('.editor .ProseMirror').waitFor();
  ok('열어 둔 메모의 주소가 주소창에 보인다', P.url() === `${home}#m/seed-599`, P.url());
  await P.locator('.editor').getByRole('button', { name: '메뉴' }).click();
  await P.getByRole('button', { name: '메모 주소 복사' }).click();
  await P.locator('.toast', { hasText: '주소를 복사했습니다' }).waitFor();
  const url = await P.evaluate(() => navigator.clipboard.readText());
  ok('주소를 복사한다', url === `${home}#m/seed-599`, url);
  // 다른 메모에 붙여 넣으면 앱 안에서 연다
  await P.keyboard.press('Escape');
  await P.locator('.editor').waitFor({ state: 'detached' });
  ok('닫으면 주소가 돌아온다', P.url() === home, P.url());
  await card(P, '메모 598').first().click();
  await P.locator('.editor .ProseMirror p').first().click();
  await P.keyboard.press('End');
  await P.keyboard.type(` ${url} `);
  await P.locator('.related-row', { hasText: '메모 599' }).waitFor();
  ok('본문에 적은 메모는 웹페이지로 가져오지 않는다', await P.locator('.web-card').count() === 0);
  await P.locator('.related-row', { hasText: '메모 599' }).getByRole('button').first().click();
  await P.waitForFunction(() => document.querySelector('.title-input')?.value === '메모 599');
  await P.goto(`${home}#m/seed-598`);
  await P.waitForFunction(() => document.querySelector('.title-input')?.value === '메모 598');
  const tabs = pc.ctx.pages().length;
  await P.locator('.editor .ProseMirror a').first().click();
  await P.waitForFunction(() => document.querySelector('.title-input')?.value === '메모 599');
  ok('본문의 메모 주소를 누르면 앱 안에서 열린다', pc.ctx.pages().length === tabs);
  // 방문 기록 없는 새 탭에서 주소로 바로 연다
  const T = await pc.ctx.newPage();
  await T.goto(`${home}#m/old-edit`);
  await T.locator('.title-input').waitFor();
  ok('주소로 찾아간다', await T.locator('.title-input').inputValue() === '오래전에 만들고 방금 고친 메모');
  await T.goto(`${home}#m/gone-1`);
  await T.waitForFunction(() => document.querySelector('.title-input')?.value === '지운 메모');
  ok('Deleted에 있는 메모도 열린다', await T.getByText('Deleted에 있는 메모는 고칠 수 없습니다').isVisible());
  await T.goto(`${home}#m/never`);
  await T.locator('.toast', { hasText: '이 주소의 메모가 없습니다' }).waitFor({ timeout: 8000 });
  ok('없는 주소면 알려 준다', !T.url().includes('never'), T.url());
  await T.close();
});

await step('로그인하지 않은 브라우저에서 주소로 열기', async () => {
  const home = new URL('./', P.url()).href;
  const n = await device({ viewport: { width: 1200, height: 800 } });
  await n.page.goto(`${home}#m/seed-3`);
  await n.page.reload();
  await n.page.locator('.toast', { hasText: '로그인하면 이 주소의 메모를 엽니다' }).waitFor();
  mock.state.delay = 100;
  // 연결하면 찾기용 글자를 받자마자 열린다
  if (process.env.LIVE) await connect(n.page, false);
  else {
    await n.page.getByRole('button', { name: '드롭박스 연결' }).first().click();
    await n.page.evaluate(() => { window.open = () => null; });
    await n.page.getByLabel('App key').fill('testkey');
    await n.page.getByRole('button', { name: '코드 받기' }).click();
    await n.page.getByLabel('드롭박스 코드').fill('good-code');
    await n.page.getByRole('button', { name: '연결', exact: true }).click();
  }
  await n.page.locator('.title-input').waitFor({ timeout: 10000 });
  ok('로그인한 뒤 그 메모가 열린다', await n.page.locator('.title-input').inputValue() === '메모 3');
  mock.state.delay = 0;
  await n.ctx.close();
});

await step('Setting의 캘린더', async () => {
  await P.keyboard.press('Control+,');
  const s = P.getByRole('dialog', { name: 'Setting' });
  const part = s.locator('section', { has: P.getByRole('heading', { name: '캘린더 함께 보기' }) });
  await part.scrollIntoViewIfNeeded();
  const h = (await part.boundingBox()).height;
  ok('처음에는 접혀 있다', h < 90 && !(await s.getByLabel('iCal 형식의 비공개 주소').isVisible()), String(h));
  await pc.shot('f7-setting');
  await part.getByRole('heading').click();
  await s.getByLabel('iCal 형식의 비공개 주소').waitFor();
  await part.getByRole('heading').click();
  ok('다시 접는다', (await part.boundingBox()).height < 90);
  await P.keyboard.press('Escape');
});

for (const [name, z] of [['phone', 1], ['phone-big', 1.5]]) {
  await step(`휴대폰 ${z}배`, async () => {
    const ph = await device({ ...(devices['Galaxy S24'] ?? devices['Pixel 7']) });
    if (z > 1) { await bigText(ph.ctx, z); await ph.page.reload(); }
    const M = ph.page;
    await connect(M);
    await synced(M);
    await M.getByRole('button', { name: '메뉴', exact: true }).click();
    await M.locator('.side-head.root', { hasText: 'Notes' }).locator('.side-fold').click();
    await M.waitForTimeout(300);
    await ph.shot(`f8-${name}-folder`);
    const add = M.locator('.topbar').getByRole('button', { name: '새 폴더' });
    ok('휴대폰에도 폴더 추가가 보인다', await add.isVisible());
    ok('폴더 이름이 잘리지 않는다', await M.locator('.bar-title h1').evaluate((e) => e.scrollWidth <= e.clientWidth), await M.locator('.bar-title h1').evaluate((e) => `${e.scrollWidth} ${e.clientWidth}`));
    const w = await M.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    ok('옆으로 넘치지 않는다', w[0] <= w[1], JSON.stringify(w));
    const a = await add.boundingBox();
    ok('화면 안에 있다', a.x >= 0 && a.x + a.width <= w[1], JSON.stringify(a));
    await M.getByRole('button', { name: '메뉴', exact: true }).click();
    await M.locator('.side .side-link', { hasText: 'Inbox' }).click();
    await card(M, '메모 599').first().click();
    await M.locator('.editor .ProseMirror').waitFor();
    if (await M.getByRole('button', { name: '서식 도구 펼치기' }).count()) await M.getByRole('button', { name: '서식 도구 펼치기' }).click();
    const s = await M.getByRole('button', { name: '서식 도구 접기' }).boundingBox();
    await M.getByRole('button', { name: '서식 도구 접기' }).click();
    const o = await M.getByRole('button', { name: '서식 도구 펼치기' }).boundingBox();
    await ph.shot(`f9-${name}-shut`);
    ok('휴대폰에서도 접고 펴는 자리가 같다', Math.abs(o.x - s.x) < 3 && Math.abs(o.y - s.y) < 3, JSON.stringify([s, o]));
    await ph.ctx.close();
  });
}
await finish();
