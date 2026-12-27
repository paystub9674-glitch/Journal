// Drive(드롭박스의 모든 파일) 시험: node test/e2e-drive.mjs [스크린샷 폴더]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { ASK, bigText, devices, fakeAndroid, FIND, seed, seekFast, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, expected, finish } = await start('drive', 8981);

const d = await PDFDocument.create();
const font = await d.embedFont(StandardFonts.Helvetica);
for (let i = 1; i < 3; i++) d.addPage([842, 595]).drawText(`Plan ${i}`, { x: 60, y: 520, size: 20, font });
const pdf = Buffer.from(await d.save());
/** '가나 다'와 줄 바꿈을 CP949로 적은 것 */
const cp949 = Buffer.from([0xb0, 0xa1, 0xb3, 0xaa, 0x20, 0xb4, 0xd9, 13, 10, 0x31, 13, 10]);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
seed(mock, [{ title: '메모 하나', body: '내용', at: '2026-10-01T09:00:00+09:00' }]);
mock.put('/업무/도면/평면도.pdf', pdf);
mock.put('/업무/도면/지하 1층 소방 배관 평면도 및 입상관 계통도 최종 수정본 (2026년 10월 기준).pdf', pdf);
mock.put('/업무/메모.txt', cp949);
mock.put('/업무/도면/옛글.txt', Buffer.from([0x8c, 0x63, 0xb9, 0xe6]));
mock.put('/업무/정리.md', '# 정리\n\n- 첫째\n- 둘째\n');
mock.put('/업무/한글문서.hwp', Buffer.alloc(3000, 7));
mock.put('/사진.png', png);
mock.put('/Journal/점검.json', '{}');
mock.put('/보고서.docx', Buffer.alloc(2_400_000, 1));
mock.put('/표.xlsx', Buffer.alloc(900, 1));
mock.state.previews = { '/보고서.docx': { type: 'application/pdf', data: pdf }, '/표.xlsx': { type: 'text/html; charset=utf-8', data: Buffer.from('<meta charset="utf-8"><table><tr><td>항목</td><td>12</td></tr></table><script>parent.hacked = 1</script>') } };
const downloads = () => mock.calls.filter((x) => x === '/2/files/download').length;

const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const rows = (p) => p.locator('.drive-row b').allInnerTexts();
const row = (p, name) => p.locator('.drive-row').filter({ has: p.locator('b', { hasText: name }) });
const openDrive = async (p) => { await p.locator('.side').getByRole('button', { name: 'Drive', exact: true }).click(); await p.locator('.drive-row').first().waitFor(); };
const menu = async (p, name, item) => { await p.getByRole('button', { name: `${name} 메뉴`, exact: true }).click(); await p.locator('.popover').getByRole('button', { name: item }).click(); };
const toast = (p, t) => p.locator('.toast', { hasText: t }).waitFor();
expected.push('Blocked script execution', 'ERR_INTERNET_DISCONNECTED');
await connect(P);

await synced(P);
await step('목록만 보인다', async () => {
  const before = downloads();
  const side = await P.locator('.side .side-link').allInnerTexts();
  ok('메뉴에서 Wiki와 Archive 사이에 있다', side.findIndex((x) => x.startsWith('Drive')) === side.findIndex((x) => x.startsWith('Archive')) - 1, JSON.stringify(side));
  await openDrive(P);
  ok('폴더가 먼저 오고 파일이 이름순으로 온다', JSON.stringify(await rows(P)) === JSON.stringify(['업무', 'Journal', '보고서.docx', '사진.png', '표.xlsx']), JSON.stringify(await rows(P)));
  await row(P, '업무').locator('.drive-open').click();
  await row(P, '메모.txt').waitFor();
  ok('파일을 받지 않는다', downloads() === before);
  ok('지금 폴더를 위쪽 줄에 적는다', (await P.locator('.topbar .crumbs').innerText()).replace(/\s+/g, ' ') === 'Drive 업무', await P.locator('.topbar .crumbs').innerText());
  await pc.shot('d1-drive');
});

/** 파일을 고른 채 찾거나 묻는다. 고른 파일에 할 일이 맨 위 줄을 쓰는 동안에는 찾기 칸이 숨어 있다. */
const seekPicked = async (p, name) => {
  const picked = () => p.locator('.drive-bar .head.select').innerText().catch(() => '');
  await row(p, name).locator('.drive-open').click({ modifiers: ['Control'] });
  await p.locator('.drive-bar .head.select').waitFor();
  ok('고르는 동안에는 찾기 칸이 숨어 있다', await p.locator('.search-box:visible').count() === 0);
  for (const [what, k] of [['찾기', FIND], ['묻기', ASK]]) {
    const bad = await seekFast(p, k, '');
    ok(`파일을 고른 채 ${what} 단축키를 눌러도 바로 칸이 나온다`, bad === '' && await p.locator('.search-box:visible').count() === 1, bad);
    const [box, { width }] = [await p.locator('.finder').boundingBox(), p.viewportSize()];
    ok(`${what} 창이 화면 밖으로 나가지 않는다`, box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
    await p.screenshot({ path: `${process.argv[2] ?? 'test-shots'}/d1-pick-${k === ASK ? 'ask' : 'find'}-${width}.png` });
    await p.keyboard.press('Escape');
    await p.locator('.drive-bar .head.select').waitFor();
    ok(`${what}를 그만두면 고른 파일이 그대로다`, (await picked()).includes('1개 선택') && await p.locator('.search-box:visible').count() === 0, await picked());
  }
  const bad = await seekFast(p, FIND);
  ok('바로 친 글자가 빠지지 않는다', bad === '', bad);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  await row(p, name).waitFor();
};
await step('파일을 고른 채 찾기', () => seekPicked(P, '메모.txt'));

await step('글 파일 고치기', async () => {
  const before = downloads();
  await row(P, '메모.txt').locator('.drive-open').click();
  const box = P.getByLabel('글 내용');
  await box.waitFor();
  ok('옛 한글 파일도 깨지지 않는다', await box.inputValue() === '가나 다\n1\n', JSON.stringify(await box.inputValue()));
  ok('누를 때 한 번 받는다', downloads() === before + 1);
  await box.fill('가나 라\n2\n');
  await pc.shot('d2-text');
  await P.keyboard.press('Control+s');
  await toast(P, '드롭박스에 저장했습니다');
  ok('원래 글자 방식과 줄 끝으로 저장한다', mock.files.get('/업무/메모.txt').data.equals(Buffer.from([0xb0, 0xa1, 0xb3, 0xaa, 0x20, 0xb6, 0xf3, 13, 10, 0x32, 13, 10])), mock.files.get('/업무/메모.txt').data.toString('hex'));
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await row(P, '메모.txt').locator('.dim', { hasText: '이 기기에 있음' }).waitFor();
  const at = downloads();
  await row(P, '메모.txt').locator('.drive-open').click();
  await box.waitFor();
  ok('받아 둔 파일은 다시 받지 않는다', downloads() === at && await box.inputValue() === '가나 라\n2\n');
  // 여는 사이 다른 기기가 고쳤다
  mock.put('/업무/메모.txt', 'other');
  await box.fill('내 것 ✓\n');
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await P.getByRole('dialog', { name: '저장할지 묻기' }).getByRole('button', { name: '이 파일에 저장' }).click();
  await toast(P, '따로 저장했습니다');
  ok('그 사이 바뀐 파일을 덮어쓰지 않는다', mock.text('/업무/메모.txt') === 'other' && mock.text('/업무/메모 (따로 저장한 것).txt') === '\ufeff내 것 ✓\r\n', JSON.stringify([mock.text('/업무/메모.txt'), mock.text('/업무/메모 (따로 저장한 것).txt')]));
});

await step('쓰다 만 글', async () => {
  await row(P, '정리.md').locator('.drive-open').click();
  await P.locator('.sheet .md h1', { hasText: '정리' }).waitFor();
  await P.getByRole('button', { name: '고치기' }).click();
  await P.getByLabel('글 내용').fill('# 정리\n\n쓰다 만 글');
  await P.waitForTimeout(200);
  await P.reload();
  await openDrive(P);
  await row(P, '업무').locator('.drive-open').click();
  await row(P, '정리.md').locator('.drive-open').click();
  await toast(P, '되살렸습니다');
  ok('저장하지 않고 닫혀도 남아 있다', await P.getByLabel('글 내용').inputValue() === '# 정리\n\n쓰다 만 글');
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await P.getByRole('button', { name: '저장하지 않기' }).click();
  await row(P, '정리.md').locator('.drive-open').click();
  await P.locator('.sheet .md li').first().waitFor();
  ok('저장하지 않기로 하면 버린다', await P.locator('.sheet .md li').count() === 2 && mock.text('/업무/정리.md').includes('둘째'));
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
});

await step('완성형에 없는 글자', async () => {
  await row(P, '도면').locator('.drive-open').click();
  await row(P, '옛글.txt').locator('.drive-open').click();
  const box = P.getByLabel('글 내용');
  await box.waitFor();
  ok('똠방을 읽는다', await box.inputValue() === '똠방', await box.inputValue());
  await box.fill('똠방a');
  await P.locator('.sheet').getByRole('button', { name: '저장', exact: true }).click();
  await toast(P, '드롭박스에 저장했습니다');
  ok('같은 글자 방식으로 되돌려 쓴다', mock.files.get('/업무/도면/옛글.txt').data.toString('hex') === '8c63b9e661', mock.files.get('/업무/도면/옛글.txt').data.toString('hex'));
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await P.locator('.drive-up').click();
});

const cdp = await pc.ctx.newCDPSession(P);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.6 });
const stroke = async (x0, y0, x1, y1) => {
  await pen('mousePressed', x0, y0);
  for (let i = 1; i <= 12; i++) await pen('mouseMoved', x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12 + Math.sin(i) * 4);
  await pen('mouseReleased', x1, y1);
};
/** 다른 프로그램(poppler)으로 그린 쪽에서 어두운 점의 수 */
const dark = (data) => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-pdf-'));
  writeFileSync(join(dir, 'a.pdf'), data);
  execFileSync('pdftoppm', ['-r', '50', '-gray', '-f', '1', '-l', '1', '-singlefile', join(dir, 'a.pdf'), join(dir, 'p')]);
  const b = readFileSync(join(dir, 'p.pgm'));
  return b.subarray(b.length - 585 * 413).reduce((n, v) => n + (v < 110 ? 1 : 0), 0);
};

await step('PDF에 펜으로 쓰기', async () => {
  await row(P, '도면').locator('.drive-open').click();
  await row(P, '평면도.pdf').first().waitFor();
  const it = P.locator('.drive-row').filter({ has: P.locator('b', { hasText: /^평면도\.pdf$/ }) });
  await it.locator('.drive-open').click();
  await P.locator('.board-page').waitFor({ timeout: 10000 });
  await P.waitForTimeout(700);
  const b = await P.locator('.board').boundingBox();
  await stroke(b.x + 300, b.y + 300, b.x + 700, b.y + 330);
  await stroke(b.x + 300, b.y + 400, b.x + 700, b.y + 430);
  await pc.shot('d3-pdf');
  await P.getByRole('button', { name: '필기 닫기' }).click();
  const ask = P.getByRole('dialog', { name: '저장할지 묻기' });
  await ask.waitFor();
  await pc.shot('d4-ask');
  await ask.getByRole('button', { name: '이 파일에 저장' }).click();
  await toast(P, '필기를 PDF에 저장했습니다');
  const out = mock.files.get('/업무/도면/평면도.pdf').data;
  ok('다른 프로그램에서도 필기가 보인다', dark(out) > dark(pdf) + 80, `${dark(pdf)} → ${dark(out)}`);
  await it.locator('.drive-open').click();
  await P.locator('.board-page').waitFor({ timeout: 10000 });
  await P.waitForTimeout(700);
  await P.locator('.sheet').getByRole('button', { name: '지우개' }).click();
  await P.locator('.sheet').getByRole('button', { name: /획 전체|닿은 만큼/ }).click();
  await stroke(b.x + 500, b.y + 260, b.x + 500, b.y + 360);
  await P.getByRole('button', { name: '필기 닫기' }).click();
  await ask.getByRole('button', { name: '따로 저장' }).click();
  await toast(P, '‘평면도_필기.pdf’로 따로 저장했습니다');
  const less = mock.files.get('/업무/도면/평면도_필기.pdf').data;
  ok('다시 열어 전에 쓴 획을 지울 수 있다', dark(less) < dark(out) - 30 && dark(less) > dark(pdf) + 30, `${dark(pdf)} ${dark(less)} ${dark(out)}`);
  ok('따로 저장하면 원본은 그대로다', mock.files.get('/업무/도면/평면도.pdf').data.equals(out));
  await it.locator('.drive-open').click();
  await P.locator('.board-page').waitFor({ timeout: 10000 });
  await P.waitForTimeout(300);
  await P.getByRole('button', { name: '필기 닫기' }).click();
  ok('쓴 것이 없으면 묻지 않는다', await ask.count() === 0 && await P.locator('.sheet').count() === 0);
});

await step('미리보기로 여는 파일', async () => {
  await P.locator('.crumbs').getByRole('button', { name: 'Drive' }).click();
  await row(P, '보고서.docx').locator('.drive-open').click();
  await P.locator('.board-page').waitFor({ timeout: 10000 });
  ok('문서는 PDF로 보고 펜은 없다', await P.locator('.sheet').getByRole('button', { name: '펜', exact: true }).count() === 0);
  await P.getByRole('button', { name: '필기 닫기' }).click();
  await row(P, '표.xlsx').locator('.drive-open').click();
  await P.frameLocator('.sheet iframe').getByText('항목').waitFor();
  ok('표의 스크립트는 실행하지 않는다', await P.evaluate(() => window.hacked) === undefined);
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await row(P, '사진.png').locator('.drive-open').click();
  await P.locator('.sheet .board').waitFor();
  await P.getByRole('button', { name: '필기 닫기' }).click();
  await row(P, '업무').locator('.drive-open').click();
  await row(P, '한글문서.hwp').locator('.drive-open').click();
  const [file] = await Promise.all([P.waitForEvent('download'), P.getByRole('dialog', { name: '한글문서.hwp' }).getByRole('button', { name: /다운로드/ }).click()]);
  ok('볼 수 없는 파일은 다운로드한다', file.suggestedFilename() === '한글문서.hwp' && readFileSync(await file.path()).length === 3000);
});

await step('파일 정리', async () => {
  await P.getByRole('button', { name: 'Drive에 더하기' }).click();
  await P.locator('.popover').getByRole('button', { name: '새 폴더' }).click();
  await P.getByLabel('이름', { exact: true }).fill('새/폴더');
  await P.getByRole('button', { name: '만들기' }).click();
  await toast(P, '쓸 수 없습니다');
  await P.getByRole('button', { name: 'Drive에 더하기' }).click();
  await P.locator('.popover').getByRole('button', { name: '새 폴더' }).click();
  await P.getByLabel('이름', { exact: true }).fill('보관함');
  await P.keyboard.press('Enter');
  await row(P, '보관함').waitFor();
  await menu(P, '한글문서.hwp', '이름 바꾸기');
  await P.keyboard.type('바뀐 이름');
  await P.keyboard.press('Enter');
  await row(P, '바뀐 이름.hwp').waitFor();
  ok('확장자는 두고 이름만 바꾼다', mock.files.has('/업무/바뀐 이름.hwp') && !mock.files.has('/업무/한글문서.hwp'));
  await menu(P, '바뀐 이름.hwp', '다른 폴더로 옮기기');
  const box = P.getByRole('dialog', { name: '옮길 폴더 고르기' });
  ok('지금 있는 폴더로는 옮기지 않는다', await box.getByRole('button', { name: '지금 있는 폴더입니다' }).isDisabled());
  await box.getByRole('button', { name: '보관함' }).click();
  await pc.shot('d5-move');
  await box.getByRole('button', { name: '‘보관함’으로 옮기기' }).click();
  await toast(P, '옮겼습니다');
  // 알림이 먼저 뜨고 목록은 조금 뒤에 새로 그려진다
  await row(P, '바뀐 이름.hwp').waitFor({ state: 'detached' });
  ok('고른 폴더로 옮긴다', mock.files.has('/업무/보관함/바뀐 이름.hwp') && !(await rows(P)).includes('바뀐 이름.hwp'));
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), (async () => { await P.getByRole('button', { name: 'Drive에 더하기' }).click(); await P.locator('.popover').getByRole('button', { name: '파일 올리기' }).click(); })()]);
  await fc.setFiles([{ name: '메모.txt', mimeType: 'text/plain', buffer: Buffer.from('new') }, { name: '새것.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
  await row(P, '새것.txt').waitFor();
  ok('같은 이름이 있어도 덮어쓰지 않는다', mock.text('/업무/메모.txt') === 'other' && mock.text('/업무/메모 (1).txt') === 'new');
  await menu(P, '새것.txt', '삭제');
  await row(P, '새것.txt').waitFor({ state: 'detached' });
  ok('삭제한다', !mock.files.has('/업무/새것.txt'));
});

await step('앱이 쓰는 폴더', async () => {
  await P.locator('.crumbs').getByRole('button', { name: 'Drive' }).click();
  await row(P, 'Journal').waitFor();
  ok('Journal 폴더에는 메뉴가 없다', await P.getByRole('button', { name: 'Journal 메뉴' }).count() === 0);
  await row(P, 'Journal').locator('.drive-open').click();
  await P.getByText('보기만 할 수 있습니다').waitFor();
  await row(P, '점검.json').waitFor();
  await P.getByRole('button', { name: '점검.json 메뉴' }).click();
  ok('그 안의 파일은 받기만 한다', (await P.locator('.popover .menu-item').allInnerTexts()).every((x) => /다운로드|비우기/.test(x)));
  await P.keyboard.press('Escape');
  ok('올리거나 만들 수 없다', await P.getByRole('button', { name: 'Drive에 더하기' }).count() === 0);
  await row(P, '점검.json').locator('.drive-open').click();
  await P.getByLabel('글 내용').waitFor();
  ok('고칠 수 없다', await P.getByLabel('글 내용').evaluate((e) => e.readOnly) && await P.locator('.sheet').getByRole('button', { name: '저장', exact: true }).count() === 0);
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
});

await step('인터넷이 없을 때', async () => {
  await P.locator('.drive-up').click();
  await row(P, '업무').locator('.drive-open').click();
  await row(P, '메모 (따로').waitFor();
  await row(P, '메모 (따로').locator('.drive-open').click();
  await P.getByLabel('글 내용').waitFor();
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await P.locator('.sheet').waitFor({ state: 'detached' });
  await pc.ctx.setOffline(true);
  await P.locator('.crumbs').getByRole('button', { name: 'Drive' }).click();
  await row(P, '업무').locator('.drive-open').click();
  await P.getByText('전에 본 목록입니다').waitFor();
  await row(P, '메모 (따로').locator('.drive-open').click();
  ok('받아 둔 파일은 열린다', (await P.getByLabel('글 내용').inputValue()).includes('내 것'));
  await P.locator('.sheet').getByRole('button', { name: '닫기' }).click();
  await row(P, '메모 (1).txt').locator('.drive-open').click();
  await toast(P, '인터넷에 연결되어 있지 않습니다');
  await pc.ctx.setOffline(false);
});

for (const [name, z] of [['phone', 1], ['phone-big', 1.5]]) {
  const ph = await device({ ...devices['Galaxy S24'] ?? devices['Pixel 7'], init: fakeAndroid });
  if (z > 1) await bigText(ph.ctx, z);
  const M = ph.page;
  if (z > 1) await M.reload();
  await connect(M);
  await step(`휴대폰 ${z}배`, async () => {
    await M.getByRole('button', { name: '메뉴', exact: true }).click();
    await openDrive(M);
    await row(M, '업무').locator('.drive-open').click();
    await row(M, '도면').locator('.drive-open').click();
    await row(M, '지하 1층').waitFor();
    await M.waitForTimeout(300);
    await ph.shot(`d6-${name}`);
    const wide = await M.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    ok('옆으로 넘치지 않는다', wide[0] <= wide[1], JSON.stringify(wide));
    const t = await M.locator('.crumbs h1 > span').evaluate((e) => [e.scrollWidth, e.clientWidth, e.textContent]);
    ok('폴더 이름이 다 보인다', t[0] <= t[1] && t[2] === '도면', JSON.stringify(t));
    await seekPicked(M, '지하 1층');
    await row(M, '평면도_필기.pdf').locator('.drive-open').click();
    await M.locator('.board-page').waitFor({ timeout: 10000 });
    await M.evaluate(() => window.goBack());
    await M.locator('.sheet').waitFor({ state: 'detached' });
    await M.evaluate(() => window.goBack());
    await row(M, '메모.txt').waitFor();
    ok('뒤로 가면 보던 파일이 닫히고, 그다음 위 폴더로 간다', true);
    await menu(M, '메모.txt', '다운로드');
    await toast(M, '저장했습니다');
    ok('저장할 자리를 물어 내려받는다', await M.evaluate(() => atob(window.calls.saved)) === 'other' && await M.evaluate(() => window.calls.saveName) === '메모.txt');
  });
  await ph.ctx.close();
}

await step('다른 모양의 화면', async () => {
  const rail = await device({ ...devices['Galaxy S24 landscape'] ?? devices['Pixel 7 landscape'] });
  await connect(rail.page);
  await openDrive(rail.page);
  await row(rail.page, '업무').locator('.drive-open').click();
  await row(rail.page, '메모.txt').waitFor();
  await rail.shot('d7-rail');
  await P.evaluate(async () => { const r = indexedDB.open('journal'); await new Promise((f) => (r.onsuccess = f)); const x = r.result.transaction('kv', 'readwrite').objectStore('kv'); const g = x.get('settings'); await new Promise((f) => (g.onsuccess = f)); x.put({ ...(g.result ?? {}), theme: 'terminal' }, 'settings'); r.result.close(); });
  await P.reload();
  await openDrive(P);
  await row(P, '업무').locator('.drive-open').click();
  await row(P, '메모.txt').waitFor();
  await P.waitForTimeout(300);
  await pc.shot('d8-term');
  await row(P, '메모.txt').locator('.drive-open').click();
  await P.getByLabel('글 내용').waitFor();
  await pc.shot('d9-term-text');
});
await finish();
