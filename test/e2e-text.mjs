// 9.0: 휴대폰에서 긴 글 고르기(끝으로 끌면 넘어가기, 여기부터, 문단씩)와 폴더 이름 칸
import { devices, seed, start } from './e2e-lib.mjs';

const t = await start('text', 9393);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const f = (id, name, parentId) => ({ id, name, parentId, updatedAt: 1 });
mock.put('/Journal/meta.json', JSON.stringify({ v: 1, tags: [], vault: null, answered: [], feeds: [], tidy: null, folders: [f('f1', '별관 공사', 'notes'), f('f2', '일이삼사오륙 칠팔구', 'f1')] }));
const LINES = Array.from({ length: 80 }, (_, i) => `${i + 1}번째 문단입니다`);
seed(mock, [
  { id: 'a', title: '긴 메모', body: LINES.join('\n'), at: new Date(NOW).toISOString() },
  { id: 'b', title: '읽기만 하는 메모', body: LINES.join('\n'), at: new Date(NOW - 1000).toISOString(), readOnly: true },
  { id: 'c', title: '폴더에 든 메모', body: '글', at: new Date(NOW - 2000).toISOString(), folderId: 'f2', archived: true, archivedAt: NOW, filedAt: NOW }
]);

const ph = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 } });
const M = ph.page;
await M.clock.setSystemTime(NOW);
await t.connect(M);
await t.synced(M);
const open = async (s) => { await M.locator('article', { hasText: s }).first().tap(); await M.locator('.editor .ProseMirror').waitFor(); await M.waitForTimeout(300); };
const shut = async () => { await M.locator('.editor').getByRole('button', { name: '닫기', exact: true }).tap(); await M.waitForTimeout(400); };
const menu = async (s) => { await M.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).tap(); await M.getByRole('button', { name: s, exact: true }).tap(); await M.waitForTimeout(150); };
const said = () => M.evaluate(() => getSelection().toString().split('\n').filter(Boolean));
const line = (n) => M.locator('.ProseMirror p').nth(n - 1);
const top = () => M.locator('.editor-scroll').evaluate((e) => e.scrollTop);
const bar = M.locator('.choose-bar');

await step('손잡이를 끝으로 끌기', async () => {
  await open('긴 메모');
  // 안드로이드의 손잡이처럼, 손가락이 있는 자리까지 범위를 넓히기를 되풀이한다
  // leap는 웹 엔진이 고른 끝을 보이려고 스스로 건너뛰는 몫(px). 손가락이 본문 밖에 있으면 움직일 때마다 세 줄씩 건너뛴다
  const drag = (y, ms, leap = 0) => M.evaluate(async ({ y, ms, leap }) => {
    const el = document.querySelector('.editor-scroll');
    const box = el.getBoundingClientRect();
    const at = y < 0 ? box.bottom + y : box.top + y;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      const c = document.caretRangeFromPoint(box.left + 120, at);
      if (c) getSelection().extend(c.startContainer, c.startOffset);
      if (leap) el.scrollTop += leap;
      await new Promise((r) => setTimeout(r, 40));
    }
  }, { y, ms, leap });
  await M.evaluate(() => { const p = document.querySelectorAll('.ProseMirror p')[1].firstChild; getSelection().setBaseAndExtent(p, 0, p, 3); });
  await M.waitForTimeout(100);
  await drag(-200, 400);
  ok('가운데에서는 넘어가지 않는다', await top() === 0, String(await top()));
  await drag(-20, 1800);
  const [y, words] = [await top(), await said()];
  ok('아래 끝으로 끌면 본문이 넘어가며 더 고른다', y > 80 && words.length > 15 && words[0] === '2번째 문단입니다', `${y} ${words.length}`);
  // 1초에 6줄(글줄 하나가 27px)보다 빨리 넘어가면 따라 읽을 수 없다. 처음 자리를 잡는 만큼은 봐준다
  ok('따라 읽을 수 있는 빠르기로 넘어간다', y <= 6 * 27.2 * 1.8 * 1.1, String(y));
  await M.waitForTimeout(800);
  const rest = await top();
  await M.waitForTimeout(400);
  ok('손을 떼면 곧 멈춘다', await top() === rest && rest - y < 700, `${y} ${rest}`);
  await drag(16, 2500);
  const high = await top();
  ok('위 끝으로 끌면 거꾸로 넘어간다', high < rest - 80, `${rest} ${high}`);
  await drag(-20, 1200, 82);
  ok('웹 엔진이 스스로 건너뛰어도 같은 빠르기로 넘어간다', await top() > high && await top() - high <= 6 * 27.2 * 1.2 * 1.2, `${high} ${await top()}`);
  await shut();
});

await step('여기부터 선택', async () => {
  await open('긴 메모');
  await line(3).tap();
  await menu('여기부터 선택');
  ok('끝날 곳을 누르라고 알린다', (await bar.innerText()).includes('끝날 곳을 누르세요'));
  await line(60).scrollIntoViewIfNeeded();
  await line(60).tap();
  await M.waitForTimeout(200);
  const words = await said();
  ok('누른 곳까지 모두 고른다', words.length >= 57 && words.length <= 58 && words.at(-1).startsWith('60'.slice(0, 1)), `${words.length} ${words[0]} ${words.at(-1)}`);
  ok('고른 글자 수를 보여 준다', /^\d+자$/.test((await bar.locator('[role="status"]').innerText()).trim()));
  await ph.shot('910-choose');
  await M.evaluate(() => { window.copied = ''; document.addEventListener('copy', (e) => { window.copied = e.clipboardData.getData('text/plain'); }); });
  await bar.getByRole('button', { name: '복사' }).tap();
  await M.waitForTimeout(200);
  ok('복사하면 고른 글이 모두 담긴다', (await M.evaluate(() => window.copied)).split('\n').filter(Boolean).length === words.length && await bar.count() === 0, `${words.length} ${JSON.stringify(await M.evaluate(() => window.copied.split('\n').slice(-3)))} ${await bar.count()}`);
  await shut();
});

await step('문단 선택', async () => {
  await open('긴 메모');
  await line(5).tap();
  await menu('문단 선택');
  ok('커서가 있는 문단을 고른다', (await said()).join() === '5번째 문단입니다', (await said()).join());
  await bar.getByRole('button', { name: '아래 문단까지' }).tap();
  await bar.getByRole('button', { name: '아래 문단까지' }).tap();
  ok('누를 때마다 아래로 한 문단씩 넓힌다', (await said()).length === 3 && (await said()).at(-1) === '7번째 문단입니다', (await said()).join());
  await bar.getByRole('button', { name: '위 문단까지' }).tap();
  ok('위로도 넓힌다', (await said())[0] === '4번째 문단입니다' && (await said()).length === 4, (await said()).join());
  await bar.getByRole('button', { name: '잘라내기' }).tap();
  await M.waitForTimeout(700);
  const text = await M.locator('.ProseMirror').innerText();
  ok('잘라내면 그 문단들이 사라진다', !/(^|\n)[4567]번째/.test(text) && text.includes('8번째') && text.includes('3번째'));
  await shut();
});

await step('읽기 모드의 메모', async () => {
  await open('읽기만 하는 메모');
  await line(2).tap();
  await menu('문단 선택');
  const first = await said();
  await bar.getByRole('button', { name: '아래 문단까지' }).tap();
  ok('고칠 수 없는 메모에서도 고른다', first.length === 1 && (await said()).length === 2 && await bar.getByRole('button', { name: '잘라내기' }).count() === 0, `${first} / ${await said()}`);
  await bar.getByRole('button', { name: '고르기 끝내기' }).tap();
  await shut();
});

await step('폴더 이름 칸', async () => {
  const pc = await t.device({ viewport: { width: 1500, height: 860 } });
  const P = pc.page;
  await P.clock.setSystemTime(NOW);
  await t.connect(P);
  await t.synced(P);
  await P.goto(`${P.url().split('#')[0]}#m/c`);
  const place = P.locator('.editor .place');
  await place.waitFor();
  const look = () => place.evaluate((e) => ({
    up: !!e.querySelector('.up')?.offsetParent, icon: !!e.querySelector(':scope > svg')?.getBoundingClientRect().width, name: !!e.querySelector('span:not(.up)').offsetParent,
    whole: [...e.querySelectorAll('span')].filter((x) => x.offsetParent).every((x) => x.scrollWidth <= x.clientWidth + 1), step: e.parentElement.dataset.snug
  }));
  const seen = [];
  for (const w of [1500, 900, 760, 700, 660, 620, 600, 580, 560, 540, 520, 500, 480, 460, 440, 420, 400, 380, 340, 300]) {
    await P.setViewportSize({ width: w, height: 860 });
    await P.waitForTimeout(120);
    const l = await look();
    if (!l.whole) ok(`폭 ${w}에서 이름이 잘리지 않는다`, false, JSON.stringify(l));
    if (seen.at(-1)?.step !== l.step) seen.push(l);
  }
  const steps = seen.map((l) => `${l.step}:${+l.up}${+l.icon}${+l.name}`).join(' ');
  ok('좁아질수록 위 폴더 이름, 그림 순서로 빠지다가 그림 하나만 남고, 잘린 이름은 없다', steps === '0:111 1:011 2:001 3:010', steps);
  await P.setViewportSize({ width: 1500, height: 860 });
  await P.waitForTimeout(200);
  ok('넓히면 모두 돌아온다', (await look()).step === '0');
  await pc.ctx.close();
});

await t.finish();
