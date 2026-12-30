// 첨부를 언제 받아 두고 언제 올리는지, 작은 미리보기, 저장 공간 비우기, 통신과 배터리: node test/e2e-fetch.mjs [스크린샷 폴더]
import { crc32, deflateSync } from 'node:zlib';
import { devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('fetch', 9471);

/** 크기가 정해진 얼룩무늬 PNG. 줄마다 달라 원본의 용량이 작은 그림보다 훨씬 크다 */
function png(w, h, seedOf) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [len, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  let r = seedOf;
  const px = Buffer.alloc((w * 3 + 1) * h);
  for (let i = 0; i < px.length; i++) if (i % (w * 3 + 1)) { r = (r * 1103515245 + 12345) & 0x7fffffff; px[i] = (Math.floor((i % (w * 3 + 1)) / 300) * 40 + (r >> 20)) & 255; }
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]);
}
const FILES = {
  'photo-1.png': ['현장 사진.png', 'image/png', png(900, 600, 7)], 'photo-2.png': ['다른 사진.png', 'image/png', png(600, 900, 11)],
  'zip-1.zip': ['자재 목록.zip', 'application/zip', Buffer.alloc(300_000, 7)]
};
const att = (id) => ({ id, name: FILES[id][0], mime: FILES[id][1], size: FILES[id][2].length });
const body = (type, id) => ({ type: 'doc', content: [{ type, attrs: { attId: id, ...(type === 'photo' ? {} : { name: FILES[id][0] }) } }, { type: 'paragraph' }] });
for (const [id, [, , data]] of Object.entries(FILES)) mock.put(`/Journal/files/${id}`, data);
seed(mock, [
  { title: '현장 사진 메모', at: '2026-12-20T10:00:00+09:00', content: body('photo', 'photo-1.png'), attachments: [att('photo-1.png')] },
  { title: '다른 사진 메모', at: '2026-12-21T10:00:00+09:00', content: body('photo', 'photo-2.png'), attachments: [att('photo-2.png')] },
  { title: '자재 메모', at: '2026-12-22T10:00:00+09:00', content: body('fileChip', 'zip-1.zip'), attachments: [att('zip-1.zip')] }
]);

/** 이 기기에 둔 파일의 이름 */
const kept = (p) => p.evaluate(() => new Promise((done, no) => {
  const q = indexedDB.open('journal');
  q.onerror = () => no(q.error);
  q.onsuccess = () => { const g = q.result.transaction('files').objectStore('files').getAllKeys(); g.onsuccess = () => { q.result.close(); done(g.result.sort()); }; };
}));
const until = async (p, f, ms = 15000) => {
  for (const from = Date.now(); ; await p.waitForTimeout(150)) {
    const v = await f();
    if (v || Date.now() - from > ms) return v;
  }
};
const has = (p, ...ids) => until(p, async () => { const l = await kept(p); return ids.every((x) => l.includes(x)); });
const note = (n) => mock.json(`/journal/notes/seed-${n}.json`);
const row = (p, t) => p.locator('article', { hasText: t });
const openNote = async (p, t) => { await row(p, t).first().click(); await p.locator('.ProseMirror').waitFor(); };
const closeNote = async (p) => { await p.locator('.editor-top').getByRole('button', { name: '닫기' }).click(); await p.locator('.ProseMirror').waitFor({ state: 'detached' }); };
const shut = async (p) => { const d = p.getByRole('dialog', { name: 'Setting' }); await d.getByLabel('닫기').first().click(); await d.waitFor({ state: 'detached' }); };

const pc = await device({ viewport: { width: 1280, height: 860 } });
const P = pc.page;
await connect(P);

await step('컴퓨터의 브라우저', async () => {
  ok('사진은 메모를 열지 않아도 받아 둔다', await has(P, 'photo-1.png', 'photo-2.png'));
  ok('그 밖의 첨부는 받지 않는다', !(await kept(P)).includes('zip-1.zip'));
  const made = await until(P, async () => { await synced(P); return note(0).derived?.['photo-1.png']?.small && note(1).derived?.['photo-2.png']?.small; });
  ok('사진의 작은 미리보기가 메모에 담겨 올라간다', !!made && made.startsWith('data:image/webp') && made.length <= 20_000, String(made?.length));
  ok('원래 크기를 함께 적고, 고친 날짜는 그대로다', note(0).derived['photo-1.png'].px?.join() === '900,600' && note(0).editedAt === Date.parse('2026-12-20T10:00:00+09:00'), JSON.stringify(note(0).derived['photo-1.png'].px));
  await openNote(P, '자재 메모');
  const chip = P.locator('.file-chip', { hasText: '자재 목록.zip' });
  ok('받지 않은 첨부에는 구름과 크기가 보인다', await chip.getByLabel('이 기기에 없음').count() === 1 && (await chip.innerText()).includes('293KB'), await chip.innerText());
  await pc.shot('fetch-cloud');
  await closeNote(P);
  await openNote(P, '현장 사진 메모');
  await P.locator('.photo img[alt="현장 사진.png"]').waitFor();
  ok('받아 둔 사진에는 아무 표시도 없다', await P.locator('.photo-at').count() === 0);
  await closeNote(P);
});

await step('기준 바꾸기', async () => {
  const d = await setting(P, '받아 두기');
  ok('글은 고칠 수 없고 종류마다 고른다', await d.locator('.rules select').count() === 5, String(await d.locator('.rules select').count()));
  ok('다 받았다고 알린다', await d.getByText('기준대로 모두 받아 두었습니다').isVisible());
  await pc.shot('fetch-settings-pc');
  await d.getByLabel('그 밖의 첨부, 이 브라우저').selectOption('auto');
  ok('저절로로 바꾸면 바로 받는다', await has(P, 'zip-1.zip'));
  await d.getByRole('button', { name: '처음 값으로' }).click();
  ok('처음 값으로 돌린다', await d.getByLabel('그 밖의 첨부, 이 브라우저').inputValue() === 'tap' && await d.getByRole('button', { name: '처음 값으로' }).count() === 0);
});

await step('종류별로 비우기', async () => {
  const d = await setting(P, '받아 두기');
  // 드롭박스에서 하나가 사라졌다
  mock.removePath('/Journal/files/photo-2.png');
  await d.getByRole('button', { name: '이미지 비우기' }).click();
  await P.getByText('1개를 비웠습니다. 1개는 드롭박스에 있는지 확인하지 못해 남겼습니다').waitFor();
  const l = await kept(P);
  ok('드롭박스에 있는 것만 비우고, 없는 것은 남긴다', !l.includes('photo-1.png') && l.includes('photo-2.png'), l.join());
  await P.waitForTimeout(1200);
  await shut(P);
  await synced(P);
  await P.waitForTimeout(800);
  ok('비운 것은 저절로 다시 받지 않는다', !(await kept(P)).includes('photo-1.png'));
  mock.put('/Journal/files/photo-2.png', FILES['photo-2.png'][2]);
  // 이미 그려 둔 원본을 잊게 한다
  await P.reload();
  await row(P, '현장 사진 메모').locator('img[src^="data:image/webp"]').waitFor();
  ok('목록에는 작은 그림이 보인다', !(await kept(P)).includes('photo-1.png'));
  await openNote(P, '현장 사진 메모');
  const small = P.locator('.photo-small');
  await small.waitFor();
  const a = await small.locator('img').boundingBox();
  ok('메모에는 작은 그림이 원래 크기의 자리에 보이고 구름이 붙는다', await small.getByLabel('이 기기에 없음').count() === 1 && Math.abs(a.width / a.height - 1.5) < 0.03 && a.width > 500, JSON.stringify(a));
  await pc.shot('fetch-small');
  await small.hover();
  await P.waitForTimeout(700);
  ok('커서만 올려서는 받지 않는다', !(await kept(P)).includes('photo-1.png') && await small.count() === 1);
  await small.click();
  const real = P.locator('.photo img[alt="현장 사진.png"]');
  await real.waitFor();
  const b = await real.boundingBox();
  ok('누르면 그 자리에서 원본으로 바뀐다', Math.abs(a.width - b.width) < 3 && Math.abs(a.height - b.height) < 3 && await P.locator('.sheet').count() === 0, JSON.stringify([a, b]));
  ok('직접 연 것은 다시 기기에 남는다', (await kept(P)).includes('photo-1.png'));
  await closeNote(P);
});

await step('휴대폰의 브라우저', async () => {
  const w = await device({ ...devices['Galaxy S9+'] });
  await connect(w.page);
  await w.page.waitForTimeout(1500);
  ok('아무것도 저절로 받지 않는다', (await kept(w.page)).length === 0, (await kept(w.page)).join());
  ok('그래도 목록에 작은 그림이 보인다', await w.page.locator('article img[src^="data:image/webp"]').count() === 2);
  await w.ctx.close();
});

const ph = await device({ ...devices['Galaxy S24'] ?? devices['Pixel 7'], init: `(${fakeAndroid})();window.phone.line = { ...window.phone.line, net: 'cell', ...JSON.parse(sessionStorage.getItem('line') ?? '{}') }` });
const M = ph.page;

await step('앱의 셀룰러', async () => {
  await connect(M);
  await M.waitForTimeout(1500);
  ok('사진과 그 밖의 첨부를 받지 않는다', (await kept(M)).length === 0, (await kept(M)).join());
  await openNote(M, '현장 사진 메모');
  ok('사진은 메모를 열면 받는다', await has(M, 'photo-1.png') && !(await kept(M)).includes('photo-2.png'));
  await closeNote(M);
  // 사진은 바로 올리고, 나머지는 Wi-Fi를 기다린다
  await M.getByRole('button', { name: '새 메모' }).first().click();
  await M.locator('.ProseMirror-focused').waitFor();
  // 새 메모는 자판을 띄우려고 본문에 한 번 더 커서를 둔다
  await M.waitForTimeout(400);
  await M.getByLabel('제목', { exact: true }).fill('셀룰러에서 붙인 것');
  await M.getByRole('button', { name: '서식 도구 펼치기' }).tap();
  const [fc] = await Promise.all([M.waitForEvent('filechooser'), M.getByRole('button', { name: /파일 첨부/ }).click()]);
  await fc.setFiles([{ name: '급한 사진.png', mimeType: 'image/png', buffer: png(300, 200, 3) }, { name: '동영상.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(50_000, 9) }]);
  const chip = M.locator('.file-chip', { hasText: '동영상.mp4' });
  await chip.waitFor();
  const up = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/files/'));
  ok('사진은 바로 올라간다', await until(M, () => up().length === 4), up().join());
  await chip.getByText('Wi-Fi에서 올림').waitFor();
  ok('동영상은 기다린다고 보인다', !up().some((k) => k.endsWith('.mp4')), up().join());
  const seen = await chip.locator('.file-name').evaluate((x) => [x.clientWidth, x.scrollWidth]);
  ok('기다리는 첨부도 이름이 잘리지 않는다', seen[0] >= seen[1], seen.join());
  await ph.shot('fetch-held');
  await closeNote(M);
  await synced(M);
  // 다른 기기에는 메모가 먼저 온다
  await synced(P);
  await openNote(P, '셀룰러에서 붙인 것');
  await P.locator('.file-chip', { hasText: '동영상.mp4' }).getByRole('button', { name: '파일 열기' }).click();
  await P.locator('.file-chip', { hasText: '아직 올라오지 않음' }).waitFor();
  ok('다른 기기에서 누르면 아직 올라오지 않았다고 알린다', true);
  await pc.shot('fetch-absent');
  await closeNote(P);
  await openNote(M, '셀룰러에서 붙인 것');
  await chip.getByRole('button', { name: '지금 올리기' }).tap();
  ok('지금 올리기를 누르면 셀룰러에서도 올라간다', await until(M, () => up().some((k) => k.endsWith('.mp4'))), up().join());
  await until(M, async () => await chip.getByText('Wi-Fi에서 올림').count() === 0);
  ok('다 올리면 표시가 사라진다', await chip.getByText('Wi-Fi에서 올림').count() === 0);
  await closeNote(M);
});

await step('절전 모드와 Wi-Fi', async () => {
  await M.evaluate(() => window.turnLine({ net: 'wifi', saver: true }));
  await M.waitForTimeout(800);
  ok('절전 모드에서는 Wi-Fi여도 저절로 받지 않는다', !(await kept(M)).includes('photo-2.png'));
  const d = await setting(M, '받아 두기와 배터리');
  ok('쉬는 까닭을 알린다', await d.getByText('절전 모드라 쉬고 있습니다').first().isVisible());
  await M.evaluate(() => window.turnLine({ saver: false, free: 3 * 1024 ** 3 }));
  await d.getByText('빈 공간이 5GB보다 적어 멈췄습니다').waitFor();
  ok('빈 공간이 5GB보다 적으면 받지 않고 그렇게 알린다', !(await kept(M)).includes('photo-2.png'));
  await M.evaluate(() => window.turnLine({ free: 90e9 }));
  ok('빈 공간이 있는 Wi-Fi에서는 모두 받는다', await has(M, 'photo-1.png', 'photo-2.png', 'zip-1.zip'));
  await d.getByText('기준대로 모두 받아 두었습니다').waitFor();
});

await step('앱의 설정', async () => {
  const d = await setting(M, '받아 두기와 배터리');
  ok('셀룰러와 Wi-Fi를 따로 고른다', await d.locator('.rules').first().locator('select').count() === 10);
  ok('새것만은 셀룰러의 PDF에만 있다', (await d.getByLabel('PDF, 셀룰러').locator('option').allInnerTexts()).includes('새것만') && !(await d.getByLabel('PDF, Wi-Fi').locator('option').allInnerTexts()).includes('새것만'));
  ok('통신량을 오늘, 이번 달, 지난달로 나누어 보인다', /이번 달\s*52 MB/.test(await d.locator('.rules').last().innerText()), await d.locator('.rules').last().innerText());
  ok('화면 뒤에서 한 일을 보인다', await d.getByText('화면 뒤에서 4번 동기화했고, 모두 2분 걸렸습니다').isVisible());
  ok('배터리를 알려 주지 않는 기기에서는 숫자를 지어내지 않는다', await d.getByText('mAh').count() === 0);
  await d.getByRole('button', { name: '배터리 화면 열기' }).tap();
  ok('휴대폰의 배터리 화면을 연다', await M.evaluate(() => window.calls.battery) === 1);
  const spans = await M.evaluate(() => window.calls.spans);
  ok('세 기간이 이어진다', spans.length === 3 && spans[2][1] === spans[1][0] && spans[0][0] >= spans[1][0], JSON.stringify(spans));
  const cut = await d.getByLabel('이미지, 셀룰러').evaluate((x) => { const g = document.createElement('canvas').getContext('2d'); const c = getComputedStyle(x); g.font = c.font; return x.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 18 - g.measureText(x.selectedOptions[0].text).width; });
  ok('고른 말이 칸에서 잘리지 않는다', cut >= 0, String(cut));
  const wide = await d.evaluate((x) => x.scrollWidth - x.clientWidth);
  ok('좁은 화면에서도 옆으로 넘치지 않는다', wide <= 1, String(wide));
  await ph.shot('fetch-settings-phone');
  ok('저장 공간을 종류별로 보인다', await d.getByRole('button', { name: '이미지 비우기' }).isVisible() && await d.getByText('기기의 빈 공간은 90.0 GB입니다').isVisible());
  await d.locator('.rules').first().scrollIntoViewIfNeeded();
  await ph.shot('fetch-settings-phone2');
});

await finish();
