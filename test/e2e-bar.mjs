// 7.0의 위쪽 줄과 메뉴: 제목, 찾기 칸의 양보, 새 메모 단추, 메모의 폴더 이름과 아이콘, 큰 글자: node test/e2e-bar.mjs [스크린샷 폴더]
import { bigText, devices, fakeAndroid, seed, start } from './e2e-lib.mjs';

const t = await start('bar', 8971);
const { mock, ok, step } = t;
const F = (id, name, parentId) => ({ id, name, parentId, updatedAt: 1 });
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [F('f1', '모바일', 'todo'), F('f2', '별관 8층 회의실 가벽 공사', 'notes'), F('f3', '아주 깊은 곳의 도면 모음', 'f2')], tags: [], vault: null, answered: [], tidy: null, feeds: []
}));
seed(mock, [
  { id: 'a', title: '도면 수정본 보내기', body: '별관 3층', at: '2026-12-20T00:00:00Z' },
  { id: 'b', title: '자재 주문', body: '석고보드', at: '2026-12-21T00:00:00Z', folderId: 'f1' },
  { id: 'c', title: '깊은 곳의 메모', body: '글', at: '2026-12-22T00:00:00Z', folderId: 'f3' },
  { id: 'd', title: '고정한 메모', body: '글', at: '2026-12-22T00:00:00Z', pinned: true },
  { id: 'e', title: '회의록', body: '글', at: '2026-12-23T00:00:00Z', folderId: 'f2' },
  { id: 'g', title: '버린 메모', body: '글', at: '2026-12-23T00:00:00Z', trashed: true, trashedAt: Date.parse('2026-12-23T00:00:00Z') }
]);
const rects = (p) => p.locator('.topbar').evaluate((bar) => [...bar.children].filter((x) => x.offsetWidth).map((x) => { const r = x.getBoundingClientRect(); return { c: x.className || x.tagName, l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
/** 위쪽 줄의 것들이 한 줄에 놓이고 겹치지도 화면 밖으로 나가지도 않는지 */
const tidy = async (p) => {
  const l = await rects(p), w = p.viewportSize().width;
  const bad = l.filter((x, i) => x.r > w + 0.5 || x.l < -0.5 || (i && x.l < l[i - 1].r - 0.5));
  return { ok: !bad.length && Math.max(...l.map((x) => x.b)) - Math.min(...l.map((x) => x.t)) < 70, why: JSON.stringify(l.map((x) => [x.c, Math.round(x.l), Math.round(x.r)])) };
};
const cut = (l) => l.evaluate((e) => e.scrollWidth > e.clientWidth + 1);
const open = async (p, name) => { await p.locator('.pickable [aria-label]', { hasText: name }).first().click(); await p.locator('.editor').waitFor(); await p.waitForTimeout(250); };
const go = async (p, name) => {
  if (await p.locator('.side.drawer:not(.open), .no-side').count()) { await p.locator('.burger').click(); await p.waitForTimeout(350); }
  await p.locator('.side-link, .side-fold', { hasText: name }).first().click();
  await p.waitForTimeout(250);
};

await step('PC', async () => {
  const pc = await t.device({ viewport: { width: 1280, height: 800 } });
  const P = pc.page;
  await t.connect(P); await t.synced(P);
  ok('목록의 제목만 맨 위 줄에 있다', (await P.locator('.topbar .bar-title').innerText()).replace(/\s+/g, ' ') === 'Inbox' && await P.locator('.list-pane .head').count() === 0, await P.locator('.topbar .bar-title').innerText());
  ok('체크리스트, 사진, 물음표 단추가 없다', await P.getByRole('button', { name: /새 체크리스트|새 사진 메모|Claude에게 묻기/ }).count() === 0);
  for (const v of ['카드형', '목록형', '계층형']) {
    await P.getByRole('button', { name: v }).click();
    await P.waitForTimeout(150);
    const x = await tidy(P);
    ok(`${v}: 한 줄에 겹치지 않고 놓인다`, x.ok, x.why);
    await pc.shot(`700-pc-${v}`);
  }
  await P.getByRole('button', { name: '카드형' }).click();
  const seen = [];
  for (const w of [1280, 1000, 900, 820, 780]) {
    await P.setViewportSize({ width: w, height: 800 });
    await P.waitForTimeout(150);
    const x = await tidy(P);
    const box = await P.locator('.search-box').boundingBox();
    seen.push(Math.round(box.width));
    if (!x.ok || await cut(P.locator('.bar-title h1'))) ok(`폭 ${w}`, false, x.why);
  }
  ok('창을 줄이면 찾기 칸만 줄고 제목과 단추는 그대로다', seen.every((x, i) => !i || x <= seen[i - 1]) && seen.at(-1) < seen[0], seen.join());
  await P.setViewportSize({ width: 1280, height: 800 });
  await P.locator('.pickable [aria-label]', { hasText: '도면 수정본' }).first().click({ modifiers: ['Control'] });
  const s = await P.locator('.topbar').innerText();
  ok('메모를 고르면 맨 위 줄이 고른 메모에 할 일로 바뀐다', /1/.test(s) && await P.locator('.topbar .head.select').count() === 1 && await P.locator('.topbar .search-box').count() === 0, s);
  await pc.shot('701-pc-picked');
  await P.getByRole('button', { name: '선택 끝내기' }).click();
  ok('끝내면 돌아온다', await P.locator('.topbar .bar-title').count() === 1);
  await go(P, 'Deleted');
  ok('Deleted에서는 비우기가 같은 줄에 있다', await P.locator('.topbar').getByRole('button', { name: 'Deleted 비우기' }).count() === 1 && (await tidy(P)).ok);
  // 메뉴의 숫자는 그 폴더에 바로 든 메모만 센다
  const count = async (n) => { const c = P.locator('.side-item', { hasText: n }).first().locator('.count'); return await c.count() ? (await c.innerText()).trim() : ''; };
  ok('폴더의 숫자는 바로 든 메모만 센다', await count('별관 8층') === '1', `${await count('별관 8층')}`);
  await P.getByRole('button', { name: '별관 8층 회의실 가벽 공사 펼치기' }).click();
  ok('펼쳐도 하위 폴더의 메모를 더하지 않는다', await count('별관 8층') === '1' && await count('아주 깊은') === '1');
  await go(P, 'Inbox');
  await open(P, '고정한 메모');
  const ink = (l) => l.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e.querySelector('svg')).fill, 'rgb(74, 74, 74)']);
  const top = P.locator('.editor-top');
  const p1 = await ink(top.getByRole('button', { name: '상단 고정 해제' }));
  ok('고정한 메모의 핀이 진한 회색으로 찬다', p1[0] === p1[2] && p1[1] === p1[2], p1.join(' '));
  ok('닫기는 왼쪽 화살표다', await top.getByRole('button', { name: '닫기' }).locator('.lucide-arrow-left').count() === 1);
  await pc.shot('702-pc-note');
  await top.getByRole('button', { name: '닫기' }).click();
  const m = await P.locator('.pin-mark .lucide-pin').first().evaluate((e) => [getComputedStyle(e).fill, 'rgb(74, 74, 74)']);
  ok('목록의 핀도 같은 색이다', m[0] === m[1], m.join(' '));
  await P.getByRole('button', { name: '계층형' }).click();
  await go(P, '아주 깊은');
  await open(P, '깊은 곳의');
  ok('계층형에서도 닫기는 왼쪽 화살표다', await top.getByRole('button', { name: '닫기' }).locator('.lucide-arrow-left').count() === 1 && await top.locator('.lucide-x').count() === 0);
  const place = top.locator('.place');
  const apart = await P.evaluate(() => {
    const l = [...document.querySelectorAll('.bar-note button'), document.querySelector('.topbar > .view-switch button')].map((e) => e.getBoundingClientRect());
    return l.every((r, i) => !i || r.left >= l[i - 1].right - 0.5) && l.slice(0, -1).every((r) => r.width >= 30);
  });
  ok('메모의 단추가 서로도, 보기 방식과도 겹치지 않는다', apart);
  await P.setViewportSize({ width: 1840, height: 800 });
  await P.waitForTimeout(200);
  ok('자리가 있으면 폴더 이름을 끝까지 적는다', (await place.innerText()).replace(/\s+/g, ' ') === 'Notes / 별관 8층 회의실 가벽 공사 / 아주 깊은 곳의 도면 모음' && !(await cut(place.locator('span').last())), await place.innerText());
  await top.getByRole('button', { name: 'Archive에서 꺼내기' }).waitFor();
  const a = await ink(top.getByRole('button', { name: 'Archive에서 꺼내기' }));
  const lines = await top.getByRole('button', { name: 'Archive에서 꺼내기' }).locator('svg *').evaluateAll((l) => [...new Set(l.map((x) => getComputedStyle(x).stroke))]);
  ok('보관한 메모의 상자는 진한 회색으로 찬다', a[0] === a[2] && a[1] === a[2] && lines.join() === 'none', `${a} ${lines}`);
  await P.setViewportSize({ width: 1280, height: 800 });
  await P.waitForTimeout(200);
  await pc.shot('703-pc-deep');
  await pc.ctx.close();
});

await step('휴대폰', async () => {
  const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 } });
  const M = m.page;
  await t.connect(M); await t.synced(M);
  let x = await tidy(M);
  ok('휴대폰에서도 한 줄에 놓인다', x.ok && !(await cut(M.locator('.bar-title h1'))), x.why);
  const [b, next] = await rects(M);
  ok('메뉴 단추 옆에 빈자리가 있다', next.l - b.r >= 10, `${next.l - b.r}`);
  await m.shot('704-phone');
  const s = await M.locator('.search-box').boundingBox();
  ok('찾기 단추는 메뉴 단추에서 멀다', s.x - b.r > 60, `${s.x - b.r}`);
  await M.locator('.search').tap();
  await M.waitForTimeout(300);
  ok('누르면 화면 폭을 다 쓰는 찾기가 열린다', await M.locator('.search-box.full').count() === 1 && (await M.locator('.search-box').boundingBox()).width > 380);
  await m.shot('705-phone-find');
  await M.getByRole('button', { name: '찾기 닫기' }).first().tap();
  await open(M, '도면 수정본');
  const place = M.locator('.editor-top .place');
  ok('휴대폰의 메모에서도 Inbox가 다 보인다', (await place.innerText()).trim() === 'Inbox' && !(await cut(place.locator('span').last())));
  await m.shot('706-phone-note');
  await M.getByRole('button', { name: '닫기' }).first().tap();
  await M.waitForTimeout(300);
  await go(M, '별관 8층');
  x = await tidy(M);
  ok('제목이 길면 말줄임으로 줄고 단추는 그대로다', x.ok && await M.locator('.search-box.tight').count() === 1, x.why);
  await m.shot('707-phone-long');
  await m.ctx.close();
});

await step('눕힌 휴대폰', async () => {
  const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 854, height: 384 } });
  const M = m.page;
  await t.connect(M); await t.synced(M);
  await M.waitForTimeout(200);
  const at = await M.locator('.fab').evaluate((e) => { const r = e.getBoundingClientRect(), s = e.querySelector('svg').getBoundingClientRect(); return [s.left + s.width / 2 - r.left - r.width / 2, s.top + s.height / 2 - r.top - r.height / 2, r.width]; });
  ok('새 메모의 +가 네모의 한가운데에 있다', Math.abs(at[0]) < 0.6 && Math.abs(at[1]) < 0.6, at.join());
  await m.shot('708-lying');
  await m.ctx.close();
});

for (const [name, vp] of [['세운 태블릿', { width: 823, height: 1271 }], ['눕힌 태블릿', { width: 1316, height: 778 }]]) {
  await step(`${name}, 글자 1.5배`, async () => {
    const d = await t.device({ viewport: vp, hasTouch: true, isMobile: true, init: fakeAndroid });
    await bigText(d.ctx, 1.5);
    const P = d.page;
    await P.reload();
    await t.connect(P); await t.synced(P);
    const n = name === '세운 태블릿' ? 'port' : 'land';
    ok(`${name}: 글자 배율을 안다`, Math.abs(await P.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--tz'))) - 1.5) < 0.06);
    for (const v of ['카드형', '목록형', '계층형']) {
      await P.getByRole('button', { name: v }).click();
      await P.waitForTimeout(200);
      const x = await tidy(P);
      ok(`${name} ${v}: 위쪽 줄이 겹치지 않는다`, x.ok && !(await cut(P.locator('.bar-title h1'))), x.why);
    }
    const side = P.locator('.side-scroll');
    ok(`${name}: 왼쪽 메뉴가 옆으로 밀리지 않는다`, await side.evaluate((e) => e.scrollWidth <= e.clientWidth));
    if (n === 'port') await P.locator('.burger').click();
    await P.waitForTimeout(300);
    await open(P, '도면 수정본');
    const place = P.locator('.editor-top .place');
    ok(`${name}: 메모의 폴더 이름이 다 보인다`, (await place.innerText()).trim() === 'Inbox' && !(await cut(place.locator('span').last())), await place.innerText());
    await d.shot(`709-tablet-${n}`);
    await d.ctx.close();
  });
}
await t.finish();
