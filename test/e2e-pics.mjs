// 웹페이지의 이미지를 골라 한꺼번에 저장하기: node test/e2e-pics.mjs [스크린샷 폴더]
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';
import { start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('pics', 9089);

/** 크기와 색이 정해진 PNG */
function png(w, h, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [len, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const S = 'http://photo.test:9094';
const PICS = {
  '/a.png': png(800, 600, [200, 60, 60]), '/b.png': png(500, 900, [60, 140, 80]), '/copy.png': png(800, 600, [200, 60, 60]), '/icon.png': png(48, 48, [0, 0, 0]),
  '/banner.png': png(970, 250, [250, 200, 0]), '/thumb.png': png(200, 150, [60, 80, 200]), '/large.png': png(1600, 1200, [60, 80, 200]), '/lazy.png': png(640, 640, [120, 60, 160]), '/s.png': png(420, 300, [90, 90, 90]), '/s2x.png': png(840, 600, [90, 90, 90])
};
const html = `<!doctype html><html><head><meta charset="utf-8"><title>사진 모음</title></head><body><h1>사진 모음</h1>
<img src="/icon.png"><img src="/banner.png"><img src="/a.png" width="300"><p>글</p><img src="/b.png" width="200"><img src="/copy.png" width="100">
<a href="/large.png"><img src="/thumb.png"></a><img src="/s.png" srcset="/s.png 1x, /s2x.png 2x">
<div style="height:3000px"></div><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/lazy.png" width="200"></body></html>`;
const site = createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (PICS[u]) return r.writeHead(200, { 'content-type': u === '/b.png' ? 'application/octet-stream' : 'image/png' }).end(PICS[u]);
  if (u === '/none') return r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<title>글만</title><p>글</p>');
  return r.writeHead(u === '/' ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(html);
}).listen(9094);

const pc = await device({ ext: true, viewport: { width: 1280, height: 820 } });
const P = pc.page;
const box = P.getByRole('dialog', { name: '페이지 이미지' });
const sizes = () => box.locator('.pic small').allInnerTexts().then((l) => l.map((x) => x.split(' · ')[0]));

await step('이미지 모으기', async () => {
  await connect(P);
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.locator('.ProseMirror-focused').waitFor();
  await P.keyboard.type(`사진 볼 것 ${S}/ `);
  const card = P.locator('.web-card', { hasText: '사진 모음' });
  await card.waitFor({ timeout: 15000 });
  const [a, b] = [await card.getByRole('button', { name: '페이지 저장' }).boundingBox(), await card.getByRole('button', { name: '페이지 이미지 일괄 저장' }).boundingBox()];
  ok('페이지 저장 아이콘 바로 밑에 있다', Math.abs(a.x - b.x) < 2 && b.y >= a.y + a.height - 1, JSON.stringify([a, b]));
  await pc.shot('pics-card');
  await card.getByRole('button', { name: '페이지 이미지 일괄 저장' }).click();
  await box.locator('.pic').first().waitFor({ timeout: 30000 });
  const got = await sizes();
  ok('페이지에 나온 차례대로 400픽셀이 되는 것만 보이고, 같은 그림은 하나만 둔다', got.join() === '800×600,500×900,1600×1200,840×600,640×640', got.join());
  ok('작은 그림을 누르면 나오는 원래 그림을 찾는다', got.includes('1600×1200') && !got.includes('200×150'));
  ok('탭이 남지 않는다', pc.ctx.pages().length <= 2);
  await pc.shot('pics-list');
});

await step('고르기와 저장', async () => {
  const save = box.locator('.pics-bar .btn');
  ok('고르지 않으면 저장할 수 없다', await save.isDisabled());
  await box.getByLabel('전체 선택').check();
  ok('전체 선택', await box.locator('.pic.on').count() === 5 && (await save.innerText()) === '5개 저장');
  await box.locator('.pic').nth(1).click();
  await box.locator('.pic').nth(2).click();
  ok('하나씩 뺀다', (await save.innerText()) === '3개 저장' && !(await box.getByLabel('전체 선택').isChecked()));
  const names = [];
  P.on('download', (x) => names.push(x.suggestedFilename()));
  await save.click();
  await P.getByText('이미지 3개를 저장했습니다').waitFor({ timeout: 8000 });
  ok('고른 것만 차례대로 번호를 붙여 받는다', names.length === 3 && names.every((n) => /^0[1-5]_[a-z0-9]+\.png$/.test(n)) && names[0].startsWith('01_'), names.join());
  await box.getByLabel('보일 이미지의 가장 작은 크기').selectOption('0');
  ok('크기를 낮추면 작은 것도 보인다', (await sizes()).includes('48×48') && (await sizes()).includes('970×250'), (await sizes()).join());
  await pc.shot('pics-all');
  await box.getByLabel('보일 이미지의 가장 작은 크기').selectOption('400');
  await P.keyboard.press('Escape');
  ok('Esc로 닫힌다', await box.count() === 0 && await P.locator('.ProseMirror').count() === 1);
});

await step('저장해 둔 페이지에서', async () => {
  const card = P.locator('.web-card').first();
  await card.getByRole('button', { name: '페이지 저장' }).click();
  await card.getByText('저장됨').waitFor({ timeout: 25000 });
  await synced(P);
  site.closeAllConnections();
  await new Promise((r) => site.close(r));
  await card.getByRole('button', { name: '페이지 이미지 일괄 저장' }).click();
  await box.locator('.pic').first().waitFor({ timeout: 15000 });
  const got = await sizes();
  ok('사이트가 없어져도 저장한 페이지에서 꺼낸다', got.includes('800×600') && got.includes('500×900') && got.includes('640×640'), got.join());
  await P.keyboard.press('Escape');
});

await step('확장 프로그램이 없는 브라우저', async () => {
  const d = await device({ viewport: { width: 390, height: 800 } });
  await connect(d.page);
  mock.put('/Journal/x', 'x');
  await d.page.locator('article', { hasText: '사진 볼 것' }).first().click();
  await d.page.getByRole('button', { name: '페이지 이미지 일괄 저장' }).first().click();
  const b = d.page.getByRole('dialog', { name: '페이지 이미지' });
  await b.locator('.pic').first().waitFor({ timeout: 9000 });
  ok('저장한 페이지가 있으면 어디서나 된다', await b.locator('.pic').count() >= 3);
  await b.locator('.pic img').last().evaluate((i) => i.decode());
  await d.shot('pics-phone');
});

await finish();
site.close();
