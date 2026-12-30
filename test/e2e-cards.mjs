// 카드 크기, 빈 메모, 글자 수, 글꼴 시험: node test/e2e-cards.mjs [스크린샷 폴더]
import { crc32, deflateSync } from 'node:zlib';
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('cards', 9065);

/** 줄무늬가 든 w×h 그림 */
const png = (w, h, [r, g, b]) => {
  const chunk = (t, d) => { const x = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(8 + x.length); o.writeUInt32BE(d.length); x.copy(o, 4); o.writeUInt32BE(crc32(x), 4 + x.length); return o; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  const px = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set((y >> 4) % 2 ? [r, g, b] : [255 - (r >> 2), 255 - (g >> 2), 255 - (b >> 2)], y * (1 + w * 3) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]);
};
const p = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
const long = Array.from({ length: 30 }, (_, i) => `${i + 1}번째 줄. 현장에서 확인한 내용을 적는다.`);
const pic = (id, w, h, c) => { mock.put(`/Journal/files/${id}`, png(w, h, c)); return { id, name: id, type: 'image/png', size: 1 }; };
const withPics = (pics, lines) => ({ content: { type: 'doc', content: [...pics.map((a) => ({ type: 'photo', attrs: { attId: a.id, strokesId: null } })), ...lines.map(p)] }, text: lines.join('\n'), attachments: pics });
const thumb = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#fff"/><path d="M20 40h240M20 80h200M20 120h230M20 380h100" stroke="#333" stroke-width="6"/></svg>')}`;
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00+09:00`;
seed(mock, [
  { title: '짧은 글', body: '한 줄', at: day(20) },
  { title: '긴 글', body: long.join('\n'), at: day(19) },
  { title: '세로 사진과 긴 글', ...withPics([pic('a.png', 300, 500, [40, 90, 160])], long), at: day(18) },
  { title: '세로 사진과 짧은 글', ...withPics([pic('b.png', 300, 330, [160, 90, 40])], ['사진 설명 한 줄']), at: day(17) },
  { title: '가로 사진과 긴 글', ...withPics([pic('c.png', 400, 120, [60, 130, 60])], long), at: day(16) },
  { title: '', ...withPics([pic('d.png', 200, 600, [120, 60, 120])], []), at: day(15) },
  { title: '사진 세 장', ...withPics([1, 2, 3].map((i) => pic(`e${i}.png`, 200, 200, [i * 60, 80, 120])), ['글']), at: day(14) },
  { title: '필기와 긴 글', content: { type: 'doc', content: [{ type: 'sheet', attrs: { attId: 'ink1', name: '' } }, ...long.map(p)] }, text: long.join('\n'), attachments: [{ id: 'ink1', name: '필기', type: 'application/x-ink', size: 1 }], derived: { ink1: { v: 99, src: 'ink1', thumb, text: '' } }, at: day(13) },
  { title: '제목이 아주 길어서 여러 줄로 넘어가는 메모의 제목은 세 줄까지만 보이고 그 뒤는 잘려야 카드의 모양이 흐트러지지 않는다. 그래서 이렇게 길게 적어 본다', body: `https://example.com/page\n${long.slice(0, 9).join('\n')}`, web: { 'https://example.com/page': { at: 1, title: '현장 안내 페이지', site: 'example.com' } }, color: 'yellow', pinned: true, fav: true, reminder: { start: Date.parse('2027-01-05T09:00:00+09:00'), at: Date.parse('2027-01-05T09:00:00+09:00'), repeat: 'none' }, at: day(12) },
  { title: '지울 글', body: '곧 모두 지운다', at: day(11) }
]);
const { page: P } = await device({ viewport: { width: 1280, height: 900 } });
const { page: M } = await device({ ...devices['Pixel 7'] });
const shot = (q, n) => q.screenshot({ path: `${process.argv[2] ?? 'test-shots'}/${n}.png` });
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const until = async (f) => { for (let i = 0; i < 50; i++) { if (await f()) return true; await P.waitForTimeout(100); } return false; };
await step('준비', async () => {
  await connect(P);
  // 휴대폰의 브라우저는 사진을 저절로 받지 않으므로 PC가 만든 작은 그림을 보인다
  const small = () => notes().every((n) => n.attachments.every((a) => a.id === 'ink1' || n.derived?.[a.id]?.small));
  ok('사진마다 작은 그림이 있다', await until(async () => { await synced(P); return small(); }));
  await connect(M);
  await synced(M);
});

for (const [q, who] of [[P, 'PC'], [M, '휴대폰']])
  await step(`${who}: 카드 크기`, async () => {
    await q.getByRole('button', { name: '카드형' }).click().catch(() => {});
    await until(() => q.evaluate(() => { const i = [...document.querySelectorAll('.masonry .thumbs img')]; return i.length > 6 && i.every((x) => x.naturalWidth); }));
    await q.waitForTimeout(200);
    const all = await q.locator('.masonry .card').evaluateAll((l) => l.map((c) => {
      const b = c.getBoundingClientRect(), t = c.querySelector('.thumbs')?.getBoundingClientRect(), x = c.querySelector('.card-body');
      const last = c.querySelector('.card-in').lastElementChild.getBoundingClientRect();
      return { name: (c.querySelector('h3')?.textContent ?? '').slice(0, 12), w: b.width, h: b.height, pic: t ? (t.bottom - b.top) / b.height : 0, cut: x.scrollHeight > x.clientHeight + 1, seen: x.clientHeight, over: last.bottom - b.bottom, r: t ? t.height / t.width : 0 };
    }));
    const of = (n) => all.find((c) => c.name.startsWith(n));
    ok(`${who}: 카드가 모두 너비의 130%다`, all.length === 10 && all.every((c) => Math.abs(c.h / c.w - 1.3) < 0.01), JSON.stringify(all));
    ok(`${who}: 글이 넘치면 그림은 위에서 40%를 넘지 않는다`, ['세로 사진과 긴 글', '필기와 긴 글'].every((n) => of(n.slice(0, 12)).cut && of(n.slice(0, 12)).pic <= 0.401 && of(n.slice(0, 12)).pic > 0.39), JSON.stringify(all));
    ok(`${who}: 글이 다 보이면 그림이 40%보다 커도 그대로 둔다`, of('세로 사진과 짧').pic > 0.45 && !of('세로 사진과 짧').cut && all.find((c) => !c.name).pic > 0.8, JSON.stringify(all));
    ok(`${who}: 작은 그림은 늘리지 않는다`, Math.abs(of('가로 사진과 긴').r - 0.3) < 0.02 && of('가로 사진과 긴').cut, JSON.stringify(of('가로 사진과 긴')));
    ok(`${who}: 넘치는 글에도 읽을 자리가 남는다`, all.filter((c) => c.cut).every((c) => c.seen > 40), JSON.stringify(all));
    ok(`${who}: 카드 밖으로 나가는 것이 없다`, all.every((c) => c.over <= 0), JSON.stringify(all));
    await shot(q, q === P ? 'cards-pc' : 'cards-phone');
  });

await step('글자 수', async () => {
  await P.locator('.card', { hasText: '짧은 글' }).first().hover();
  await P.locator('.card', { hasText: '짧은 글' }).first().getByRole('button', { name: '메모 메뉴' }).click();
  const count = P.locator('.menu-item', { hasText: '글자 수' });
  ok('목록의 더보기에 띄어쓰기를 넣은 글자 수가 나온다', (await count.innerText()).replace(/\s+/g, ' ').trim() === '글자 수 3자', await count.innerText());
  await P.keyboard.press('Escape');
  await P.locator('.card', { hasText: '짧은 글' }).first().click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 더 적음');
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  ok('열어 둔 메모는 지금 적은 글까지 센다', (await count.innerText()).includes('8자'), await count.innerText());
  await count.click();
  const list = (await P.locator('.letter-list dl div').evaluateAll((l) => l.map((d) => [...d.children].map((x) => x.textContent).join(' ')))).join();
  ok('누르면 자세히 보인다', list === '띄어쓰기 포함 8자,띄어쓰기 제외 5자,단어 4개,줄 1줄,문단 1개,바이트 (한글 2, EUC-KR) 13B,바이트 (한글 3, UTF-8) 18B,200자 원고지 0.1매', list);
  await shot(P, 'cards-count');
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
  await P.locator('.editor').waitFor({ state: 'detached' });
});

await step('빈 메모', async () => {
  await P.locator('.card', { hasText: '지울 글' }).first().click();
  await P.getByLabel('제목', { exact: true }).fill('');
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('Control+A');
  await P.keyboard.press('Backspace');
  await P.keyboard.press('Escape');
  await P.locator('.editor').waitFor({ state: 'detached' });
  ok('글을 모두 지우고 닫으면 목록에서 사라진다', await until(async () => await P.locator('.masonry .card').count() === 9));
  ok('드롭박스에서도 Deleted에 있고 지우기 전의 글이 들어 있다', await until(() => notes().some((n) => n.title === '지울 글' && n.trashed && n.text === '곧 모두 지운다')), JSON.stringify(notes().find((n) => n.id === 'seed-9')));
  await P.getByRole('button', { name: '되돌리기' }).click();
  ok('되돌리면 돌아온다', await until(async () => await P.locator('.card', { hasText: '지울 글' }).count() === 1));
});

await step('글꼴', async () => {
  const used = await P.evaluate(async () => {
    await document.fonts.ready;
    const probe = document.createElement('div');
    probe.innerHTML = '<code>a</code><pre>b</pre><kbd>c</kbd><textarea></textarea><button>d</button><input><div class="drive-text"><textarea></textarea></div><div class="doc-edit"><textarea></textarea></div><b class="pair-number">1</b><div class="settings"><pre>e</pre></div>';
    document.body.append(probe);
    const out = [...document.querySelectorAll('body *')].filter((e) => !/NanumSquareRound/.test(getComputedStyle(e).fontFamily.split(',')[0])).map((e) => `${e.tagName}.${e.className}: ${getComputedStyle(e).fontFamily}`);
    probe.remove();
    return [...new Set(out)];
  });
  ok('화면의 모든 글씨가 나눔스퀘어라운드다', used.filter((x) => !x.includes('zoom-probe')).length === 0, used.join(' | '));
});
await finish();
