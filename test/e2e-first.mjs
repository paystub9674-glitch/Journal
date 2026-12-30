// 새 기기의 첫 동기화(7.2), 메모 주소, 메모 위쪽 줄, 폴더 추가(7.1) 시험: node test/e2e-first.mjs [스크린샷 폴더]
import { bigText, devices, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('first', 9011);

const N = 600;
const day = (i) => new Date(Date.parse('2026-01-01T09:00:00+09:00') + i * 3_600_000).toISOString();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
const THUMB = `data:image/png;base64,${PNG.toString('base64')}`;
/** 사진이 든 메모. 메모 560~598의 사이사이에 만들었다. */
const PHOTOS = 39;
const pic = (id) => ({ type: 'doc', content: [{ type: 'photo', attrs: { attId: id } }, { type: 'paragraph' }] });
const sheet = (id) => ({ type: 'doc', content: [{ type: 'sheet', attrs: { attId: id, name: '도면.pdf' } }, { type: 'paragraph' }] });
seed(mock, [
  ...Array.from({ length: N }, (_, i) => ({ title: `메모 ${i}`, body: `# 큰 제목 ${i}\n본문 ${i}${i === 407 ? ' 고래등집' : ''}\n[ ] 할 일`, at: day(i) })),
  { id: 'old-edit', title: '오래전에 만들고 방금 고친 메모', body: '글', at: day(-10), editedAt: Date.now(), updatedAt: Date.now() },
  { id: 'gone-1', title: '지운 메모', body: '버린 글', at: day(-5), trashed: true, trashedAt: Date.now() },
  { id: 'lock-1', title: '통장', body: '', at: day(-6), locked: true, content: null, enc: { iv: 'x', data: 'y' } },
  ...Array.from({ length: PHOTOS }, (_, i) => ({
    id: `photo-${i}`, title: `사진 ${i}`, content: pic(`p${i}.png`), text: '', at: new Date(Date.parse(day(560 + i)) + 1_800_000).toISOString(),
    attachments: [{ id: `p${i}.png`, name: `p${i}.png`, mime: 'image/png', size: PNG.length }], derived: { [`p${i}.png`]: { text: i === 7 ? '비상구 안내판' : '', small: THUMB, px: [10, 10], at: 1 } }
  })),
  ...[1, 2].map((k) => ({
    id: `sheet-${k}`, title: `도면 ${k}`, content: sheet(`s${k}.pdf`), text: '', at: day(-20 + k), attachments: [{ id: `s${k}.pdf`, name: '도면.pdf', mime: 'application/pdf', size: 9 }],
    derived: { [`s${k}.pdf`]: { thumb: THUMB, thumbOf: '', text: `지하주차장 ${k}층`, pages: 3, at: 1 } }
  }))
]);
const TOTAL = N + 3 + PHOTOS + 2;
for (let i = 0; i < PHOTOS; i++) mock.put(`/Journal/files/p${i}.png`, PNG);
for (const k of [1, 2]) mock.put(`/Journal/files/s${k}.pdf`, 'not a pdf');
mock.state.pageSize = 2000;
const note = (id) => JSON.parse(mock.text(`/Journal/notes/${id}.json`));
const downloads = () => mock.calls.filter((x) => x === '/2/files/download').length;

const pc = await device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
// 이 기기도 사진을 뒤에서 받아 둔다. 다 받기 전에 새 기기를 열면 두 기기가 받은 것이 섞여 세어진다
const had = new Set();
mock.state.delay = (url, arg) => { const p = url.endsWith('/download') ? JSON.parse(arg).path : ''; if (p.includes('/files/p')) had.add(p); return 0; };
await connect(P);
await synced(P);
const early = had.size;
for (let i = 0; i < 300 && had.size < PHOTOS; i++) await P.waitForTimeout(100);
await P.waitForTimeout(300);
if (process.env.SHOW) console.log(`     먼저 쓰던 기기가 받은 사진: 동기화 직후 ${early}, 기다린 뒤 ${had.size}`);
const card = (p, t) => p.locator('article', { hasText: t });
const seek = async (p, t) => { await p.getByLabel('Search', { exact: true }).fill(t); await p.waitForTimeout(350); };

await step('새 기기의 첫 동기화', async () => {
  ok('글 묶음을 만들어 둔다', mock.files.has('/journal/pack/0-1.json.gz') && mock.files.has('/journal/pack/0-2.json.gz'));
  /** 받은 차례 */
  const log = [];
  let now = 0;
  let most = 0;
  // 읽은 글자가 든 둘째 묶음을 늦춰, 글만 받은 동안을 살핀다
  const slow = (more = {}) => (url, arg) => {
    const path = url.endsWith('/download') ? JSON.parse(arg).path : '';
    if (path) log.push(path);
    const wait = path.includes('-2.json.gz') ? 9000 : 200;
    if (path.includes('/files/')) {
      most = Math.max(most, ++now);
      setTimeout(() => now--, wait);
    }
    return more[path] ?? wait;
  };
  mock.state.delay = slow();
  const q = await device({ viewport: { width: 1360, height: 860 } });
  const Q = q.page;
  const status = Q.locator('.pane-note[role=status]');
  const files = () => log.filter((p) => p.includes('/files/'));
  const single = () => log.filter((p) => p.includes('/notes/'));
  const at = Date.now();
  await connect(Q, false);
  await card(Q, `메모 ${N - 1}`).first().waitFor();
  const seen = Date.now() - at;
  ok('글을 받았고 이어서 받는다고 알린다', /글을 받았습니다 \([\d,]+개\)\. 찾기와 고치기는 지금 됩니다/.test(await status.innerText()), await status.innerText());
  await seek(Q, '고래등집');
  ok('나머지를 받기 전에 찾는다', await card(Q, '메모 407').count() === 1 && await status.count() === 1);
  await q.shot('f1-first');
  await card(Q, '메모 407').click();
  await Q.locator('.editor .ProseMirror h2').waitFor({ timeout: 3000 });
  ok('서식이 있는 채로 바로 열린다', await Q.locator('.editor .ProseMirror h2').innerText() === '큰 제목 407' && await Q.locator('.editor li[data-checked]').count() === 1 && single().length === 0, single().join());
  await Q.locator('.editor .ProseMirror p').first().click();
  await Q.keyboard.press('End');
  await Q.keyboard.type(' 덧붙임');
  await q.shot('f2-edit');
  await Q.keyboard.press('Escape');
  await seek(Q, '메모 433');
  await card(Q, '메모 433').filter({ hasText: '본문 433' }).first().click({ modifiers: ['Control'] });
  await Q.getByRole('button', { name: '보관', exact: true }).click();
  await seek(Q, '비상구');
  ok('사진에서 읽은 글자는 아직 나오지 않는다', await Q.locator('article').count() === 0 && await status.count() === 1);
  // 그림을 아직 받지 않은 메모의 글을 고친다
  await seek(Q, '도면 1');
  await card(Q, '도면 1').first().click();
  await Q.locator('.editor .title-input').fill('도면 1 고침');
  await Q.keyboard.press('Escape');
  await seek(Q, '');
  await card(Q, '사진 38').first().waitFor();
  ok('글을 다 받기 전에는 사진을 받지 않는다', files().length === 0 && await status.count() === 1, files().join());
  await status.waitFor({ state: 'detached', timeout: 30000 });
  await card(Q, '사진 38').first().locator('img').waitFor({ timeout: 10000 });
  await Q.waitForTimeout(2500);
  const first = files().length;
  // PC는 사진을 모두 받아 두므로, 보이는 것이 먼저인지 본다. 요즘 메모가 위에 있다
  ok('이어서 화면에 보이는 사진부터 받는다', first > 3 && files().slice(0, 4).every((p) => Number(/p(\d+)\.png/.exec(p)?.[1]) > 25) && !files().some((p) => p.includes('.pdf')), files().slice(0, 6).join());
  ok('한 번에 여섯까지만 받는다(보이는 것 넷, 뒤에서 둘)', most <= 6, String(most));
  await q.shot('f1b-photos');
  await Q.locator('.notes').evaluate((e) => e.scrollTo(0, 2400));
  await Q.waitForTimeout(3000);
  ok('같은 사진을 두 번 받지 않고, 나머지도 받아 둔다', files().length === PHOTOS && new Set(files()).size === PHOTOS, `${first} → ${files().length}`);
  await seek(Q, '비상구');
  ok('사진에서 읽은 글자로도 찾는다', await card(Q, '사진 7').count() === 1);
  // 보기 전에는 미리보기 그림을 받지 않고, 보이면 그 메모만 받는다
  const before = single().filter((p) => p.includes('sheet-2')).length;
  await seek(Q, '지하주차장 2층');
  await card(Q, '도면 2').locator('img.sheet-thumb').waitFor({ timeout: 5000 });
  ok('도면의 미리보기는 화면에 보일 때 받는다', before === 0 && single().filter((p) => p.includes('sheet-2')).length === 1, single().join());
  ok('미리보기를 보려고 원본을 받지는 않는다', !files().some((p) => p.includes('.pdf')), files().join());
  mock.state.delay = 0;
  await seek(Q, '');
  await synced(Q);
  await synced(Q);
  const x = note('seed-407');
  ok('받는 중에 고친 것이 서식과 함께 남는다', x.content.content[0].type === 'heading' && x.content.content.some((b) => b.type === 'taskList') && JSON.stringify(x.content).includes('고래등집 덧붙임'), JSON.stringify(x.content).slice(0, 300));
  const y = note('seed-433');
  ok('받는 중에 보관한 메모도 내용을 잃지 않는다', y.archived === true && y.content?.content?.[0]?.type === 'heading', JSON.stringify([y.archived, y.content]).slice(0, 200));
  const z = note('sheet-1');
  ok('그림을 받기 전에 고친 메모도 그림과 읽은 글자를 잃지 않는다', z.title === '도면 1 고침' && z.derived['s1.pdf'].thumb === THUMB && z.derived['s1.pdf'].text === '지하주차장 1층' && !z.derived['s1.pdf'].later, JSON.stringify([z.title, z.derived]).slice(0, 300));
  ok('덜 받은 표시를 드롭박스에 올리지 않는다', ![...mock.files].some(([k, f]) => k.startsWith('/journal/notes/') && String(f.data).includes('"later"')));
  ok('메모가 겹치거나 빠지지 않는다', [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).length === TOTAL);
  ok('건드리지 않은 메모는 다시 올리지 않는다', note('seed-100').content.content.length === 3 && note('seed-100').updatedAt === Date.parse(day(100)));
  console.log(`     처음 보일 때까지 ${seen}ms, 하나씩 받은 메모 ${single().length}개`);
  ok('메모를 하나씩 받지 않는다', single().length < 10, single().join());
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
  ok('직접 고른 수정순은 그대로 둔다', (await P.locator('article h3').first().innerText()) === '도면 1 고침', await P.locator('article h3').first().innerText());
  await P.getByRole('button', { name: '정렬', exact: true }).click();
  await P.locator('.popover').getByRole('button', { name: '최근 작성순' }).click();
});

await step('폴더 추가', async () => {
  ok('왼쪽 메뉴에는 새 폴더 단추가 없다', await P.locator('.side').getByRole('button', { name: /새 폴더/ }).count() === 0);
  ok('Inbox에는 폴더 추가가 없다', await P.locator('.topbar').getByRole('button', { name: '새 폴더' }).count() === 0);
  await P.locator('.side-head.root', { hasText: 'Notes' }).locator('.side-fold').click();
  const add = P.locator('.topbar').getByRole('button', { name: '새 폴더' });
  const [a, b, c] = [await add.boundingBox(), await P.locator('.topbar').getByRole('button', { name: '새 메모' }).boundingBox(), await P.getByRole('button', { name: '정렬', exact: true }).boundingBox()];
  ok('정렬 단추와 크기가 같고, 새 메모는 맨 오른쪽에 있다', a.x < c.x && b.x >= c.x + c.width - 1 && 1280 - b.x - b.width < 16 && a.width === c.width && a.height === c.height, JSON.stringify([a, b, c]));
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
  const s = await setting(P, '캘린더');
  const part = s.locator('section', { has: P.getByRole('heading', { name: '캘린더 함께 보기' }) });
  await part.scrollIntoViewIfNeeded();
  ok('캘린더 탭에서는 펼쳐져 있다', await s.getByLabel('iCal 형식의 비공개 주소').isVisible());
  await pc.shot('f7-setting');
  await part.getByRole('heading').click();
  ok('접는다', (await part.boundingBox()).height < 90);
  await part.getByRole('heading').click();
  await s.getByLabel('iCal 형식의 비공개 주소').waitFor();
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
    await M.getByRole('button', { name: '보기와 정렬' }).click();
    const add = M.locator('.popover').getByRole('button', { name: '새 폴더' });
    ok('휴대폰에서는 보기와 정렬 안에 폴더 추가가 있다', await add.isVisible());
    ok('폴더 이름이 잘리지 않는다', await M.locator('.bar-title h1').evaluate((e) => e.scrollWidth <= e.clientWidth), await M.locator('.bar-title h1').evaluate((e) => `${e.scrollWidth} ${e.clientWidth}`));
    const w = await M.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    ok('옆으로 넘치지 않는다', w[0] <= w[1], JSON.stringify(w));
    const a = await add.boundingBox();
    ok('화면 안에 있다', a.x >= 0 && a.x + a.width <= w[1], JSON.stringify(a));
    await M.keyboard.press('Escape');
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
