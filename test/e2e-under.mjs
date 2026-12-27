// PDF 도면을 실제 크기로 깔고 제도하기
import { writeFileSync } from 'node:fs';
import { fakeAndroid, planStrokes, start, takePen } from './e2e-lib.mjs';
import { planPdf } from './plan-pdf.ts';

const out = process.argv[2] ?? 'test-shots';
const t = await start('under', 9097, out);
const { mock, ok, step } = t;
const plan = Buffer.from(planPdf());
mock.put('/업무/현장/3층 평면도.pdf', Buffer.from(planPdf({ per: 200, end: 'arrow', paper: [1684, 1191] })));
mock.put('/업무/현장/견적.txt', Buffer.from('1'));
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
await tb.ctx.addInitScript(() => {
  const files = {};
  const add = (name, plugin) => {
    window.Capacitor.PluginHeaders.push({ name, methods: Object.keys(plugin).map((n) => ({ name: n, rtype: 'promise' })) });
    const was = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise = (p, m, o) => (p === name ? plugin[m](o ?? {}) : was(p, m, o));
  };
  add('Filesystem', { writeFile: async (o) => { files[`file:///${o.path}`] = o.data; return { uri: `file:///${o.path}` }; } });
  add('Share', { share: async (o) => { window.calls.shared = { path: o.files[0], data: files[o.files[0]] }; return {}; } });
});
await P.reload();
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
const draw = async (c, hold = true) => {
  await pen('mousePressed', ...c[0]);
  for (let i = 1; i < c.length; i++) for (let k = 1; k <= 14; k++) await pen('mouseMoved', c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 14, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / 14);
  if (hold) await wait(520);
  await pen('mouseReleased', ...c[c.length - 1]);
  await wait(80);
};
const dab = async (x, y) => { await pen('mousePressed', x, y); await wait(40); await pen('mouseReleased', x, y); await wait(120); };
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const menu = async (name) => { await tool('더 보기').tap(); await P.locator('.popover').getByText(name, { exact: true }).tap(); };
const box = P.locator('.under-pick');
const card = P.locator('.survey');
const ink = () => JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1)));
const close = async () => { await tool('필기 닫기').tap(); await wait(400); await t.synced(P); };
const save = async () => { await close(); await P.locator('.sheet-open').first().tap(); await tool('제도펜').waitFor(); await wait(500); };
const toast = (text) => P.locator('.toast').filter({ hasText: text }).waitFor();
/** 도면의 mm 자리(바깥 벽의 왼쪽 위가 0)를 화면의 자리로. 깐 도면 전체가 보일 때 쓴다. */
let S = null;
const look = async () => {
  const b = await P.locator('.board').boundingBox();
  const [w, h] = [2384 * 3.527778, 1684 * 3.527778];
  const pad = Math.min(64, b.width * 0.12);
  const k = Math.min((b.width - pad * 2) / w, (b.height - pad * 2) / h);
  const o = 150 * 3.527778;
  S = (x, y) => [b.x + b.width / 2 + (o + x / 10 - w / 2) * k, b.y + b.height / 2 + (o + y / 10 - h / 2) * k];
};
/** 저장된 획의 점들을 도면의 mm 자리로 */
const real = (s, p = s.g.p) => p.map((n) => Math.round((n - 150 * 3.527778) * 10));

await step('새 스케치에서 바로 PDF를 골라 깔면 적힌 치수로 축척을 알아낸다', async () => {
  await P.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
  await P.locator('.ask-sketch').getByRole('button', { name: 'PDF 도면을 깔고 제도' }).tap();
  await box.waitFor();
  await tb.shot('from');
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), box.getByRole('button', { name: '이 기기의 파일' }).tap()]);
  await fc.setFiles({ name: '1층 평면도.pdf', mimeType: 'application/pdf', buffer: plan });
  await box.getByRole('button', { name: '이 축척으로 깔기' }).waitFor();
  await tb.shot('scale');
  const text = await box.textContent();
  ok('치수 열 곳이 모두 1/100과 맞는다', text.includes('10곳 가운데 10곳') && await box.getByRole('button', { name: '1/100', exact: true }).getAttribute('aria-pressed') === 'true', text);
  await box.getByRole('button', { name: '이 축척으로 깔기' }).tap();
  await toast('깔았습니다');
  await wait(300);
  await look();
  await tb.shot('laid');
});

await step('그은 벽과 놓은 블록이 밑 도면의 선에 달라붙는다', async () => {
  await takePen(P);
  const [a, b, c, d] = [S(250, 260), S(5930, 250), S(5940, 8740), S(260, 8730)];
  await draw([a, b, c, d, a]);
  await tool('블록').tap();
  await P.locator('.syms').getByRole('button', { name: '싱크대', exact: true }).first().tap();
  await dab(...S(3000, 1000));
  await tb.shot('drawn');
  await save();
  const l = planStrokes(ink());
  const room = l.find((s) => s.g?.closed && !s.y);
  const p = real(room);
  const near = (v, w) => Math.abs(v - w) <= 2;
  ok('벽이 밑 도면의 안쪽 벽과 꼭 같다', p.length === 8 && [Math.min, Math.max].every((f, i) => near(f(...p.filter((_, j) => !(j % 2))), [200, 6000][i]) && near(f(...p.filter((_, j) => j % 2)), [200, 8800][i])), p.join());
  const desk = l.find((s) => s.y);
  ok('싱크대는 실제 크기로 벽에 붙는다', !!desk && near(Math.min(...real(desk).filter((_, i) => i % 2)), 200), desk && real(desk).join());
  ok('밑 도면이 스케치에 함께 저장된다', ink().under?.name === '1층 평면도.pdf' && ink().under.d.length < 8000, ink().under?.d.length);
});

await step('밑 도면의 선으로 거리와 면적을 잰다', async () => {
  await menu('거리 재기');
  await draw([S(6120, 6500), S(14180, 6520)], false);
  ok('반대쪽 벽까지 8,100', (await card.locator('b').textContent()) === '8,100 mm', await card.locator('b').textContent());
  await card.getByRole('button', { name: '재기 끝내기' }).tap();
  await menu('면적 재기');
  await draw([S(6250, 4750), S(14050, 4760), S(14040, 8650), S(6260, 8640), S(6250, 4770)], false);
  // 8.1 × 4.2 m
  ok('아무것도 그리지 않은 방도 밑 도면으로 잰다', (await card.locator('b').textContent()).startsWith('34.02㎡'), await card.locator('b').textContent());
  await tb.shot('area');
  await card.getByRole('button', { name: '재기 끝내기' }).tap();
});

await step('DXF에서 밑 도면은 따로 나눈 레이어에 들어간다', async () => {
  await menu('AutoCAD(DXF)로 보내기');
  await tb.shot('send');
  await P.locator('.cad-send').getByRole('button', { name: '공유', exact: true }).tap();
  await P.waitForFunction(() => window.calls.shared);
  await P.locator('.cad-send').waitFor({ state: 'detached' });
  const { data } = await P.evaluate(() => window.calls.shared);
  const text = Buffer.from(data, 'base64').toString('utf8');
  writeFileSync(`${out}/under.dxf`, text);
  const n = (layer, kind) => text.split('\r\n').filter((v, i, l) => v === layer && +l[i - 1] === 8 && l.slice(Math.max(0, i - 12), i).includes(kind)).length;
  ok('선과 글자가 저마다의 레이어에 있다', n('밑도면', 'LINE') > 40 && n('밑도면_글자', 'MTEXT') >= 14, `${n('밑도면', 'LINE')} ${n('밑도면_글자', 'MTEXT')}`);
  ok('그린 벽과 싱크대도 있다', n('벽', 'LINE') === 4 && n('가구', 'INSERT') === 1, `${n('벽', 'LINE')} ${n('가구', 'INSERT')}`);
});

await step('숨기고, 잰 길이에 맞추고, 되돌리고, 뺀다', async () => {
  await menu('밑 도면 보이기');
  await wait(200);
  await tb.shot('hidden');
  ok('숨길 수 있다', !(await P.locator('.popover').getByRole('checkbox', { name: '밑 도면 보이기' }).isChecked()));
  await P.locator('.popover').getByText('밑 도면 보이기', { exact: true }).tap();
  await P.keyboard.press('Escape');
  await wait(300);
  await menu('거리 재기');
  await draw([S(6120, 6500), S(14180, 6520)], false);
  await card.getByRole('button', { name: '밑 도면을 이 길이에 맞추기' }).tap();
  await card.getByRole('textbox', { name: '실제 길이' }).fill('8000');
  await card.getByRole('button', { name: '맞추기', exact: true }).tap();
  await toast('잰 길이에 맞췄습니다');
  await P.locator('.toast').getByRole('button', { name: '되돌리기' }).last().tap();
  await wait(200);
  await card.getByRole('button', { name: '재기 끝내기' }).tap();
  await save();
  ok('되돌리면 처음 축척이다', Math.abs(ink().under.k - 3.527778) < 1e-4, ink().under.k);
  await menu('밑 도면 빼기');
  await save();
  ok('빼도 그린 것은 남는다', !ink().under && planStrokes(ink()).length === 2, JSON.stringify(Object.keys(ink())));
});

await step('드롭박스의 PDF도 깔 수 있고, 있던 그림과 겹치지 않는다', async () => {
  await menu('PDF 도면 깔기');
  await box.getByRole('button', { name: '드롭박스' }).tap();
  await box.getByRole('button', { name: '업무' }).tap();
  await box.getByRole('button', { name: '현장' }).tap();
  await tb.shot('drive');
  ok('PDF만 보인다', !(await box.textContent()).includes('견적'));
  await box.getByRole('button', { name: '3층 평면도.pdf' }).tap();
  await box.getByRole('button', { name: '이 축척으로 깔기' }).waitFor();
  ok('1/200을 알아낸다', await box.getByRole('button', { name: '1/200', exact: true }).getAttribute('aria-pressed') === 'true');
  await box.getByRole('button', { name: '이 축척으로 깔기' }).tap();
  await toast('깔았습니다');
  await wait(300);
  await tb.shot('beside');
  await save();
  const l = planStrokes(ink()).find((s) => s.g?.closed && !s.y);
  ok('그린 것의 오른쪽에 놓인다', ink().under.at[0] > Math.max(...l.g.p.filter((_, i) => !(i % 2))), ink().under.at.join());
});

await t.finish();
