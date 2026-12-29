// 썸네일 추가하지 않기와 일괄 삭제, 본문의 첨부와 썸네일의 우클릭: node test/e2e-web2.mjs [스크린샷 폴더]
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('web2', 9247);

const S = 'http://site.test:9249';
const png = readFileSync('public/icon-512.png');
let hits = [];
const site = createServer((q, r) => {
  hits.push(q.url);
  const send = (type, body) => r.writeHead(200, { 'content-type': type }).end(body);
  if (/\.png/.test(q.url)) return send('image/png', png);
  send('text/html; charset=utf-8', `<title>글 ${q.url.slice(1)}</title><meta property="og:image" content="/pic.png"><p>본문</p>`);
}).listen(9249);

const pc = await device({ ext: true, viewport: { width: 1280, height: 860 } });
const P = pc.page;
await pc.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
await connect(P);
const card = (t) => P.locator('.web-card', { hasText: t });
const pop = P.locator('.popover');
const items = async () => (await pop.locator('.menu-item').allInnerTexts()).map((x) => x.trim()).join();
const wait = (ms = 300) => P.waitForTimeout(ms);
const noteOf = (title) => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => JSON.parse(mock.text(k))).find((n) => n.title === title);
const write = async (title, body) => {
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.locator('.ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill(title);
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(body);
  await wait(600);
};
const more = async (label) => {
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  if (label) await pop.locator('.menu-item', { hasText: label }).click();
  await wait();
};

await step('썸네일의 우클릭', async () => {
  await write('볼 것', `첫째 ${S}/a 둘째 ${S}/b 셋째 ${S}/c`);
  for (const x of ['글 a', '글 b', '글 c']) await card(x).waitFor({ timeout: 15000 });
  await card('글 a').click({ button: 'right' });
  await wait();
  ok('썸네일을 우클릭하면 그 주소에 하는 일이 모두 나온다', await items() === '인터넷에서 열기,주소 복사,페이지 전체 저장 (MHTML),페이지 이미지 일괄 저장,썸네일 지우기', await items());
  await pop.getByText('주소 복사').click();
  await wait();
  ok('주소를 복사한다', await P.evaluate(() => navigator.clipboard.readText()) === `${S}/a`);
});

await step('추가하지 않기', async () => {
  await more('URL 썸네일 추가하지 않기');
  hits = [];
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('Control+End');
  await P.keyboard.type(` 넷째 ${S}/d `);
  await wait(7000);
  ok('켜면 사이트에 접속하지 않고 새 썸네일도 자리도 생기지 않는다', !hits.length && await P.locator('.web-card').count() === 3, `${hits.join()} ${await P.locator('.web-card').count()}`);
  await P.keyboard.press('Escape');
  await synced(P);
  ok('드롭박스를 거쳐 다른 기기에도 전한다', noteOf('볼 것').noWeb === true);
  await write('주소뿐', `${S}/only`);
  await card('글 only').getByText('저장됨').waitFor({ timeout: 25000 }).catch(() => {});
  await P.locator('.web-inline, .web-cards').first().waitFor({ timeout: 15000 });
  ok('다른 메모는 그대로 저절로 저장한다', hits.includes('/only'), hits.join());
  await P.keyboard.press('Escape');
  await P.locator('article', { hasText: '볼 것' }).first().click();
  await P.locator('.web-card').first().waitFor();
  hits = [];
  await P.getByRole('button', { name: '웹페이지', exact: true }).click();
  await P.getByRole('group', { name: 'site.test' }).getByRole('button', { name: '페이지 전체 저장' }).click();
  await card('글 d').getByText('저장됨').waitFor({ timeout: 25000 });
  ok('직접 시킨 페이지 저장은 한다', hits.includes('/d') && await P.locator('.web-card').count() === 4, hits.join());
});

await step('모두 지우기', async () => {
  await more();
  ok('메뉴에 몇 개인지 나온다', (await pop.locator('.menu-item', { hasText: 'URL 썸네일 모두 지우기' }).innerText()).includes('4개'));
  await pc.shot('940-note-menu');
  await pop.locator('.menu-item', { hasText: 'URL 썸네일 모두 지우기' }).click();
  const box = P.getByRole('dialog', { name: '썸네일 지우기' });
  await box.waitFor();
  const said = (await box.innerText()).replace(/\s+/g, ' ');
  ok('몇 개인지, 저장한 페이지도 지워지는지, 본문의 주소도 지울지 한 번에 묻는다', said.includes('썸네일 4개를 모두') && said.includes('저장해 둔 페이지 1개도') && said.includes('본문의 주소도 지우기 (4곳)') && said.includes('외 1개'), said);
  await pc.shot('941-drop-all');
  await box.getByRole('button', { name: '썸네일만 지우기' }).click();
  await wait(800);
  ok('썸네일만 지우면 본문은 그대로다', await P.locator('.web-card').count() === 0 && (await P.locator('.ProseMirror').innerText()).split(S).length === 5);
  await more();
  ok('지운 뒤에는 모두 지우기가 없고 다시 추가하기가 있다', !(await items()).includes('모두 지우기') && (await items()).includes('URL 썸네일 다시 추가하기'), await items());
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
  await write('함께 지울 것', `가 ${S}/e 나 ${S}/f`);
  for (const x of ['글 e', '글 f']) await card(x).waitFor({ timeout: 15000 });
  await more('URL 썸네일 모두 지우기');
  await box.getByRole('button', { name: '본문의 주소도 지우기' }).click();
  await wait(600);
  ok('본문의 주소도 모두 지운다', /^가\s+나$/.test((await P.locator('.ProseMirror').innerText()).trim()) && await P.locator('.web-card').count() === 0, await P.locator('.ProseMirror').innerText());
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('Control+z');
  await wait();
  ok('본문은 Ctrl+Z 한 번에 모두 돌아온다', (await P.locator('.ProseMirror').innerText()).split(S).length === 3, await P.locator('.ProseMirror').innerText());
  await P.keyboard.press('Escape');
});

await step('첨부의 우클릭', async () => {
  await write('첨부', '사진과 파일');
  const put = async (files) => {
    const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: /파일 첨부/ }).click()]);
    await fc.setFiles(files);
  };
  await put([{ name: '창.png', mimeType: 'image/png', buffer: png }]);
  await P.locator('.photo img').waitFor();
  await put([{ name: '목록.txt', mimeType: 'text/plain', buffer: Buffer.from('글') }]);
  await P.locator('.file-chip').waitFor();
  await wait(500);
  await P.locator('.photo img').click({ button: 'right' });
  await wait();
  ok('사진을 우클릭하면 열기, 복사, 저장, 빼기가 나온다', await items() === '열기,사진 복사,파일로 저장,메모에서 빼기', await items());
  await pc.shot('942-photo-menu');
  await pop.getByText('사진 복사').click();
  await P.locator('.toasts').getByText('사진을 복사했습니다').waitFor({ timeout: 5000 });
  ok('사진을 PNG로 복사한다', (await P.evaluate(async () => (await navigator.clipboard.read())[0].types)).includes('image/png'));
  await P.locator('.file-chip').click({ button: 'right' });
  await wait();
  ok('파일을 우클릭하면 저장과 빼기가 나온다', await items() === '파일로 저장,메모에서 빼기' && await pop.getAttribute('aria-label') === '목록.txt', await items());
  const [down] = await Promise.all([P.waitForEvent('download'), pop.getByText('파일로 저장').click()]);
  ok('파일로 저장한다', down.suggestedFilename() === '목록.txt');
  await P.locator('.file-chip').click({ button: 'right' });
  await pop.getByText('메모에서 빼기').click();
  await wait();
  ok('메모에서 뺀다', await P.locator('.file-chip').count() === 0 && await P.locator('.photo').count() === 1);
  await P.locator('.ProseMirror > p').first().click({ button: 'right' });
  await wait();
  ok('본문의 글에서는 브라우저의 메뉴를 그대로 둔다', await pop.count() === 0);
  await P.keyboard.press('Escape');
});

site.close();
await finish();
