// 실제 브라우저에서 앱을 조작하는 시험: node test/e2e.mjs [스크린샷 폴더]
import { createRequire } from 'node:module';
import { build, preview } from 'vite';
import { newDrawing } from './e2e-lib.mjs';
import { startMock } from './mock-dropbox.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'test-shots';
const mock = await startMock(8791);
mock.state.pageSize = 100;
process.env.VITE_DBX_API = process.env.VITE_DBX_CONTENT = mock.url;
// 모의 드롭박스에서는 앱 키를 직접 적는 화면으로 시험한다. 앱 키가 든 판은 e2e-login과 e2e-ship이 본다.
process.env.VITE_DBX_KEY ??= '';
await build({ logLevel: 'error', build: { outDir: 'dist-e2e' } });
const srv = await preview({ logLevel: 'error', build: { outDir: 'dist-e2e' }, preview: { port: 8792, strictPort: true } });
const URL_ = 'http://localhost:8792/';

let failed = 0;
const ok = (name, cond, extra = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` ${extra}`}`);
};
// 한글 파일 이름을 그대로 받으려면 UTF-8 로캘이 필요하다
const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
const errors = [];
async function newDevice(opts) {
  const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...opts });
  ctx.setDefaultTimeout(3500);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/status of 4|INTERNET_DISCONNECTED/.test(m.text()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL_);
  return { ctx, page, shot: (n) => page.screenshot({ path: `${out}/${n}.png` }) };
}
const connect = async (page) => {
  await page.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  await page.getByRole('button', { name: '드롭박스 연결' }).click();
  await page.getByLabel('App key').fill('testkey');
  await page.getByRole('button', { name: '코드 받기' }).click();
  await page.getByLabel('드롭박스 코드').fill('good-code');
  await page.getByRole('button', { name: '연결', exact: true }).click();
  await page.getByText('연결됨').waitFor();
  const url = new URL(await page.evaluate(() => window.__auth));
  await page.getByRole('button', { name: '닫기' }).click();
  return url;
};
const synced = async (page) => {
  await page.locator('button.sync').dispatchEvent('click');
  await page.waitForTimeout(300);
  await page.locator('button.sync.idle').waitFor({ state: 'attached' });
};
const card = (page, t) => page.locator('article', { hasText: t }).first();
const step = async (name, f) => {
  try {
    await f();
  } catch (e) {
    ok(name, false, e.message.split('\n').slice(0, 4).join(' | '));
  }
};

const pc = await newDevice({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const phone = await newDevice({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
const M = phone.page;

await step('연결', async () => {
  const u = await connect(P);
  ok('인증 주소가 PKCE와 offline을 쓴다', u.searchParams.get('code_challenge_method') === 'S256' && u.searchParams.get('token_access_type') === 'offline' && !u.searchParams.has('redirect_uri'));
});

await step('메모 작성', async () => {
  await P.getByRole('button', { name: '새 메모' }).click();
  await P.getByLabel('제목', { exact: true }).fill('주간 회의');
  await P.locator('.ProseMirror').click();
  await P.keyboard.type('도면 검토 일정 잡기');
  await P.keyboard.press('Enter');
  await P.getByRole('button', { name: '표', exact: true }).click();
  await P.getByRole('button', { name: '2행 2열 표 넣기' }).click();
  await P.locator('.ProseMirror-focused').waitFor();
  await P.keyboard.type('구역');
  await P.keyboard.press('Tab');
  await P.keyboard.type('담당');
  await P.waitForTimeout(600);
  await pc.shot('01-pc-editor');
  await P.keyboard.press('Escape');
  const th = await card(P, '주간 회의').locator('th').allInnerTexts();
  ok('표 안에 글이 들어간다', th.join() === '구역,담당', JSON.stringify(th));
});

await step('체크리스트', async () => {
  await P.getByRole('button', { name: '새 체크리스트' }).click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.type('우유');
  await P.keyboard.press('Enter');
  await P.keyboard.type('달걀');
  await P.getByLabel('제목', { exact: true }).fill('장보기');
  await P.waitForTimeout(600);
  await P.keyboard.press('Escape');
  await card(P, '장보기').getByRole('checkbox').first().click();
  await P.waitForTimeout(300);
  ok('체크리스트에 두 항목이 들어간다', await card(P, '장보기').locator('.task').count() === 2);
  ok('카드에서 바로 체크된다', await card(P, '장보기').locator('.task.done').count() === 1);
  ok('체크만 하고 편집 창은 열리지 않는다', await P.locator('.editor').count() === 0);
});

await step('저장 중에 계속 입력', async () => {
  await P.getByRole('button', { name: '새 메모' }).click();
  await P.waitForTimeout(150);
  // 동기화가 쉬지 않고 일어나는 상황을 만든다
  await P.evaluate(() => { window.__t = setInterval(() => window.dispatchEvent(new Event('online')), 40); });
  const typed = Array.from({ length: 24 }, (_, i) => `${i}번째`).join(' ');
  // 400ms마다 저장되므로, 그 간격에 걸치도록 쉬었다가 이어서 친다
  for (const w of typed.match(/.{1,6}/gs)) {
    await P.keyboard.type(w);
    await P.waitForTimeout(395);
  }
  await P.waitForTimeout(500);
  await P.evaluate(() => clearInterval(window.__t));
  const got = await P.locator('.ProseMirror').innerText();
  ok('글자가 빠지거나 되돌아가지 않는다', got.trim() === typed, got);
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '노트 삭제' }).click();
  await P.waitForTimeout(200);
});

await step('빈 메모', async () => {
  const n = await P.locator('article').count();
  await P.getByRole('button', { name: '새 메모' }).click();
  await P.waitForTimeout(200);
  await P.keyboard.press('Escape');
  await P.waitForTimeout(300);
  ok('빈 메모는 남지 않는다', await P.locator('article').count() === n);
});

await step('폴더와 태그', async () => {
  for (const [btn, label, name] of [['Notes에 새 폴더', '폴더 이름', '업무'], ['Notes에 새 폴더', '폴더 이름', '집안일'], ['새 태그', '태그 이름', '급함']]) {
    await P.getByRole('button', { name: btn }).click();
    await P.getByLabel(label).fill(name);
    await P.keyboard.press('Enter');
  }
  const drag = async (from, to, shot) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await P.mouse.move(a.x + 40, a.y + 18);
    await P.mouse.down();
    await P.mouse.move(a.x + 80, a.y + 40, { steps: 4 });
    const c = (await to.boundingBox()) ?? b;
    await P.mouse.move(c.x + 60, c.y + c.height / 2, { steps: 6 });
    if (shot) await pc.shot(shot);
    await P.mouse.up();
    await P.waitForTimeout(250);
  };
  const side = (t) => P.locator('.side-item[data-drop]', { hasText: t }).first();
  await drag(card(P, '주간 회의'), side('급함'));
  ok('끌어다 놓으면 태그가 붙는다', await card(P, '주간 회의').locator('.chip', { hasText: '#급함' }).count() === 1);
  await drag(card(P, '주간 회의'), side('업무'), '02-pc-drag');
  ok('폴더에 넣으면 Inbox에서 빠진다', await card(P, '주간 회의').count() === 0 && await side('업무').locator('.count').innerText() === '1');
  await drag(side('집안일'), side('업무'));
  ok('폴더 안으로 들어간 폴더는 접혀 보이지 않는다', await P.locator('.side-item', { hasText: '집안일' }).count() === 0);
  await side('업무').locator('.side-link').click();
  await P.getByRole('button', { name: '업무 펼치기' }).click();
  ok('폴더를 폴더 안으로 끌어 넣는다', await P.locator('.side-item', { hasText: '집안일' }).evaluate((e) => parseInt(e.style.paddingLeft)) === 14);
  ok('폴더를 누르면 그 메모만 보인다', await P.locator('article').count() === 1);
  await drag(card(P, '주간 회의'), side('집안일'));
  ok('폴더 안의 메모를 끌어 하위 폴더로 옮긴다', await side('집안일').locator('.count').innerText() === '1' && await side('업무').locator('.count').innerText() === '1');
  await drag(card(P, '주간 회의'), side('Inbox'));
  await P.getByRole('button', { name: /^Inbox/ }).click();
  ok('Inbox로 끌면 폴더에서 빠진다', await card(P, '주간 회의').count() === 1 && await side('업무').locator('.count').count() === 0);
});

await step('그리기', async () => {
  await newDrawing(P);
  await P.locator('.sheet').getByRole('button', { name: '펜', exact: true }).waitFor();
  const c = await P.locator('.board').boundingBox();
  await P.mouse.move(c.x + 500, c.y + 200);
  await P.mouse.down();
  for (let i = 0; i < 40; i++) await P.mouse.move(c.x + 500 + i * 6, c.y + 250 + Math.sin(i / 4) * 80);
  await P.mouse.up();
  await pc.shot('03-pc-draw');
  await P.getByRole('button', { name: '필기 닫기' }).click();
  await P.locator('.sheet-open img').waitFor();
  await P.getByLabel('제목', { exact: true }).fill('배치 스케치');
  await P.waitForTimeout(600);
  await P.keyboard.press('Escape');
  ok('그린 것이 카드에 보인다', await card(P, '배치 스케치').locator('.sheet-thumb').count() === 1);
});

await step('파일 첨부', async () => {
  await card(P, '주간 회의').click();
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: '파일 첨부' }).click()]);
  await fc.setFiles({ name: '견적 1층.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('test') });
  await P.locator('.file-chip').waitFor();
  const [dl] = await Promise.all([P.waitForEvent('download'), P.getByRole('button', { name: '파일 열기' }).click()]);
  ok('첨부 파일을 원래 이름으로 내려받는다', dl.suggestedFilename() === '견적 1층.xlsx');
  await P.waitForTimeout(500);
  await P.keyboard.press('Escape');
});

await step('핵심: 보관 후 알림', async () => {
  await card(P, '장보기').click();
  await P.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).click();
  await pc.shot('04-pc-reminder');
  await P.getByRole('button', { name: /내일 아침/ }).click();
  await P.waitForTimeout(200);
  await P.locator('.editor').getByRole('button', { name: '보관' }).click();
  await P.waitForTimeout(400);
  ok('보관하면 목록에서 사라진다', await card(P, '장보기').count() === 0);
  await synced(P);
});

await step('휴대폰 동기화', async () => {
  await connect(M);
  await M.locator('article').first().waitFor();
  await M.waitForTimeout(500);
  ok('휴대폰에 메모가 나타난다', await card(M, '주간 회의').count() === 1);
  ok('휴대폰에서도 보관 상태가 유지된다', await card(M, '장보기').count() === 0);
  ok('휴대폰 화면이 옆으로 넘치지 않는다', await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.shot('05-phone-cards');
});

await step('핵심: 시간이 되면 Archive에서 나온다', async () => {
  // 두 기기의 시계를 내일 오전 9시 직후로 옮긴다
  const t = new Date();
  t.setDate(t.getDate() + 1);
  const at = new Date(`${new Date(t.getTime() + 9 * 3600e3).toISOString().slice(0, 10)}T09:00:20+09:00`);
  for (const d of [M, P]) {
    await d.clock.install({ time: at });
    await d.reload();
    await d.locator('article').first().waitFor();
  }
  await M.waitForTimeout(500);
  ok('휴대폰: 보관했던 메모가 맨 위에 나타난다', (await M.locator('article').first().innerText()).includes('장보기'));
  await phone.shot('06-phone-fired');
  await synced(P);
  ok('PC: 보관했던 메모가 맨 위에 나타난다', (await P.locator('article').first().innerText()).includes('장보기'));
  await pc.shot('07-pc-fired');
  const remote = [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k)).find((n) => n.title === '장보기');
  ok('드롭박스에도 보관 해제로 저장된다', remote.archived === false && remote.firedAt > 0);
  ok('메모가 겹쳐 생기지 않는다', await P.locator('article', { hasText: '장보기' }).count() === 1);
  await card(P, '장보기').getByRole('button', { name: '알림 처리' }).click();
  await P.getByRole('button', { name: '확인했음' }).click();
  await P.waitForTimeout(150);
  ok('알림 메뉴를 눌러도 메모가 열리지 않는다', await P.locator('.editor').count() === 0);
  await synced(P);
  await synced(M);
  await M.waitForTimeout(300);
  ok('PC에서 확인하면 휴대폰에서도 확인된다', await M.locator('.chip.fired').count() === 0);
});

await step('휴대폰 끌기', async () => {
  const cdp = await phone.ctx.newCDPSession(M);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const a = await card(M, '배치 스케치').boundingBox();
  await touch('touchStart', a.x + 60, a.y + 40);
  await M.clock.runFor(450);
  await M.waitForTimeout(100);
  for (let i = 1; i <= 6; i++) await touch('touchMove', a.x + 60 + i * 4, a.y + 40 + i * 6);
  await M.waitForTimeout(400);
  ok('길게 눌러 끌면 폴더 목록이 열린다', await M.locator('.side.open').count() === 1);
  const f = await M.locator('.side-item[data-drop]', { hasText: '업무' }).first().boundingBox();
  for (let i = 1; i <= 5; i++) await touch('touchMove', f.x + 70, f.y + f.height / 2 + (5 - i) * 4);
  await M.waitForTimeout(150);
  await phone.shot('08-phone-drag');
  await touch('touchEnd');
  await M.waitForTimeout(400);
  ok('놓으면 폴더로 들어간다', await card(M, '배치 스케치').count() === 0 && await M.locator('.side-item[data-drop]', { hasText: '업무' }).first().locator('.count').innerText() === '1');
});

await step('잠금', async () => {
  await card(P, '주간 회의').click();
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '노트 잠금' }).click();
  await P.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await P.getByLabel('비밀번호 확인').fill('secret1');
  await P.getByRole('button', { name: '만들기' }).click();
  await P.locator('.editor .lock-note').waitFor({ timeout: 15000 });
  await P.waitForTimeout(500);
  ok('잠근 뒤에도 편집 창에 내용이 보인다', (await P.locator('.ProseMirror').innerText()).includes('도면 검토'));
  await P.locator('.ProseMirror p').first().click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 추가함');
  await P.clock.runFor(600);
  await P.waitForTimeout(300);
  await P.keyboard.press('Escape');
  await P.waitForTimeout(300);
  ok('카드에는 내용이 보이지 않는다', !(await card(P, '주간 회의').innerText()).includes('도면'));
  await synced(P);
  const raw = [...mock.files].filter(([k]) => k.startsWith('/journal/notes/') || k.startsWith('/journal/files/')).map(([, f]) => f.data.toString()).join();
  ok('드롭박스에 본문과 첨부가 평문으로 남지 않는다', !raw.includes('도면 검토') && !raw.includes('AC1032'));
  await synced(M);
  await card(M, '주간 회의').click();
  await M.getByLabel('비밀번호', { exact: true }).fill('wrong');
  await M.getByRole('button', { name: '열기' }).click();
  await M.getByText('비밀번호가 맞지 않습니다').waitFor();
  await M.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await M.getByRole('button', { name: '열기' }).click();
  await M.locator('.ProseMirror').waitFor();
  ok('휴대폰에서 같은 비밀번호로 열린다', (await M.locator('.ProseMirror').innerText()).includes('추가함'));
  await M.waitForTimeout(300);
  await phone.shot('09-phone-editor');
  await M.getByRole('button', { name: '닫기' }).click();
});

await step('보기 방식', async () => {
  await P.getByRole('button', { name: '목록형' }).click();
  await P.waitForTimeout(150);
  await pc.shot('10-pc-list');
  await P.getByRole('button', { name: '계층형' }).click();
  await P.locator('article', { hasText: '장보기' }).click();
  await P.locator('.editor.inline').waitFor();
  await P.waitForTimeout(200);
  await pc.shot('11-pc-split');
  await synced(P);
  await P.locator('.side-item[data-drop]', { hasText: '업무' }).first().locator('.side-link').click();
  await P.locator('article', { hasText: '배치 스케치' }).click();
  await P.waitForTimeout(300);
  ok('나란히 보기에서 다른 메모로 바뀐다', await P.getByLabel('제목', { exact: true }).inputValue() === '배치 스케치');
});

await step('찾기와 Deleted', async () => {
  await P.getByLabel('Search', { exact: true }).fill('달걀');
  await P.waitForTimeout(150);
  ok('본문으로 찾는다', await P.locator('article').count() === 1);
  await P.getByLabel('찾기 지우기').click();
  const n = [...mock.files.keys()].length;
  await P.locator('.side-item[data-drop]', { hasText: '업무' }).first().locator('.side-link').click();
  await P.locator('article', { hasText: '배치 스케치' }).click();
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '노트 삭제' }).click();
  await P.locator('.side-item', { hasText: 'Deleted' }).locator('.side-link').click();
  await P.getByRole('button', { name: 'Deleted 비우기' }).click();
  await P.waitForTimeout(200);
  await synced(P);
  // 먼저 버린 메모까지 메모 2개와 필기 파일 1개
  ok('완전히 지우면 드롭박스의 메모와 그림 파일도 지워진다', [...mock.files.keys()].length === n - 3, `${n} -> ${[...mock.files.keys()].length}`);
});

await step('어두운 화면', async () => {
  await P.getByRole('button', { name: /^Inbox/ }).click();
  await P.getByRole('button', { name: '카드형' }).click();
  await P.getByRole('button', { name: 'Setting' }).click();
  await P.getByRole('button', { name: '어둡게' }).click();
  await pc.shot('12-pc-settings-dark');
});

await step('연결 끊기', async () => {
  await P.getByRole('button', { name: '닫기' }).last().click();
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: 'Setting' }).click();
  await M.getByRole('button', { name: '연결 끊기' }).click();
  await M.getByText('드롭박스 연결을 끊었습니다').waitFor();
  const left = await M.evaluate(() => new Promise((ok) => {
    const q = indexedDB.open('journal');
    q.onsuccess = () => {
      const g = q.result.transaction('kv').objectStore('kv').get('auth');
      g.onsuccess = () => ok(g.result ?? null);
    };
  }));
  ok('연결을 끊으면 이 기기와 드롭박스 양쪽에서 접근 권한이 사라진다', mock.state.revoked === 1 && left === null, JSON.stringify([mock.state.revoked, left]));
  await pc.ctx.setOffline(true);
  await P.getByRole('button', { name: 'Setting' }).click();
  await P.getByRole('button', { name: '연결 끊기' }).click();
  await P.getByText('연결된 앱에서 Journal용으로 만든 앱을 해제').waitFor({ timeout: 12000 });
  ok('인터넷이 없으면 남은 할 일을 알린다', mock.state.revoked === 1);
});

ok('화면 오류 없음', errors.length === 0, [...new Set(errors)].slice(0, 5).join(' || '));
await browser.close();
await srv.close();
mock.close();
console.log(failed ? `\n실패 ${failed}건` : '\n모두 통과');
process.exit(failed ? 1 : 0);
