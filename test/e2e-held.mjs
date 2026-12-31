// 메모가 기록 없이 없어졌을 때 멈추고 묻기: node test/e2e-held.mjs [스크린샷 폴더]
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('held', 9251);
seed(mock, Array.from({ length: 30 }, (_, i) => ({ id: `h${i}`, title: `현장 ${i}`, body: `내용 ${i}`, at: `2026-12-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00Z` })));
const path = (i) => `/journal/notes/h${i}.json`;
const wipe = (a, b) => { for (let i = a; i < b; i++) mock.removePath(path(i)); };
const left = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).length;
const pc = await device({ viewport: { width: 1280, height: 860 } });
const P = pc.page;
await connect(P);
await synced(P);
const box = P.getByRole('dialog', { name: '없어진 메모', exact: true });
const line = P.locator('.pane-note', { hasText: '없어져 지우지 않고' });
const notes = () => P.locator('article').count();

await step('멈추고 묻기', async () => {
  await P.locator('article').first().waitFor();
  wipe(0, 12);
  await synced(P);
  await box.waitFor({ timeout: 8000 });
  const said = await box.innerText();
  ok('몇 개인지, 어떤 메모인지 보여 준다', said.includes('메모 12개가') && await box.locator('li').count() === 12 && said.includes('현장 11'), said);
  await pc.shot('950-held');
  ok('지우지 않고 그대로 둔다', left() === 18 && await notes() === 30, `${left()} ${await notes()}`);
  await P.keyboard.press('Escape');
  ok('나중에 정하면 목록 위에 남는다', await box.count() === 0 && await line.count() === 1);
  await synced(P);
  ok('다시 동기화해도 나중에 정하기로 한 것은 또 묻지 않는다', await box.count() === 0 && await line.count() === 1);
  await P.reload();
  await box.waitFor({ timeout: 15000 });
  ok('다시 열면 묻는다', true);
});

await step('남기기', async () => {
  await box.getByRole('button', { name: '모두 남기고 다시 올리기' }).click();
  await P.locator('.toasts').getByText('메모 12개를 남겼습니다').waitFor({ timeout: 15000 });
  ok('드롭박스에 다시 올리고 물음을 거둔다', left() === 30 && await box.count() === 0 && await line.count() === 0, String(left()));
});

await step('지우기', async () => {
  wipe(10, 25);
  await synced(P);
  await box.waitFor({ timeout: 8000 });
  await box.getByRole('button', { name: '이 기기에서도 지우기' }).click();
  await P.locator('.toasts').getByText('메모 15개를 지웠습니다').waitFor({ timeout: 15000 });
  ok('답한 대로 지운다', left() === 15 && await notes() === 15, `${left()} ${await notes()}`);
  wipe(0, 1);
  await synced(P);
  await box.waitFor({ timeout: 8000 });
  ok('하나만 없어져도 묻는다', (await box.innerText()).includes('메모 1개가') && await notes() === 15, String(await notes()));
  await box.getByRole('button', { name: '남기고 다시 올리기' }).click();
  await P.locator('.toasts').getByText('메모 1개를 남겼습니다').waitFor({ timeout: 15000 });
  ok('남기면 드롭박스에 다시 올린다', left() === 15 && await notes() === 15, `${left()} ${await notes()}`);
});

await step('휴대폰', async () => {
  const ph = await device({ ...devices['Galaxy S24'] });
  await connect(ph.page);
  await synced(ph.page);
  for (const k of [...mock.files.keys()].filter((x) => x.startsWith('/journal/notes/'))) mock.removePath(k);
  await synced(ph.page);
  const b = ph.page.getByRole('dialog', { name: '없어진 메모', exact: true });
  await b.waitFor({ timeout: 8000 });
  const r = await b.boundingBox();
  const w = ph.page.viewportSize();
  ok('좁은 화면에도 다 들어간다', r.x >= 0 && r.y >= 0 && r.x + r.width <= w.width && r.y + r.height <= w.height, JSON.stringify([r, w]));
  await ph.shot('951-held-phone');
});
await finish();
