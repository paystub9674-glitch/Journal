import { devices, fakeAndroid, seed, start } from './e2e-lib.mjs';
const t = await start('zz', 8751, process.argv[2]);
const { mock } = t;
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const ev = (uid, from, to, title, ...rest) => { const day = from.length === 8; const v = (x) => (day ? `;VALUE=DATE:${x}` : `;TZID=Asia/Seoul:${x}`); return ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART${v(from)}`, `DTEND${v(to)}`, `SUMMARY:${title}`, ...rest, 'END:VEVENT'].join('\r\n'); };
const cal = (...e) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...e, 'END:VCALENDAR'].join('\r\n');
const W = [];
for (let d = 1; d < 29; d++) for (let k = 0; k < (d % 5); k++) W.push(ev(`w${d}-${k}`, `202612${String(d).padStart(2, '0')}T${String(9 + k * 2).padStart(2, '0')}0000`, `202612${String(d).padStart(2, '0')}T${String(10 + k * 2).padStart(2, '0')}0000`, ['견적 | 별관 8층 가벽', '공사 | 본관 6층 회의실 4 천장 보수', '주간업무회의', '당직근무'][k % 4]));
W.push(ev('b1', '20261217', '20261219', '도면 검토 기간'), ev('b2', '20261219', '20261221', '공사없는날'), ev('b3', '20261228', '20261231', '공사 | 별관 6층 회의실4 → 임시 사무실'));
mock.put('/Journal/meta.json', JSON.stringify({ folders: [{ id: 'f1', name: '모바일', parentId: 'todo', updatedAt: 1 }, { id: 'f2', name: '테스트', parentId: 'notes', updatedAt: 1 }], tags: [], vault: null, answered: [], tidy: null,
  feeds: [{ id: 'pwork', name: "Contacts' important dates 아주 긴 이름", url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true } }] }));
mock.put('/Journal/calendar/pwork.ics', cal(...W));
seed(mock, [{ id: 'a', title: '도면 수정본 보내기', body: '별관 3층', at: '2026-12-20T00:00:00Z' }, { id: 'b', title: '자재 주문', body: '석고보드', at: '2026-12-21T00:00:00Z', folderId: 'f1' }]);
const Z = Number(process.argv[3] ?? 1.5);
const big = (css) => css.replace(/font-size:\s*([^;}!]+)/g, (m, v) => (/^\s*(inherit|[\d.]+(em|%))\s*$/.test(v) ? m : `font-size:calc(${Z} * (${v}))`)).replace(/font:\s*([\d.]+)px/g, (m, v) => `font:${v * Z}px`);
for (const [name, vp, term] of [['tab-port', { width: 823, height: 1271 }], ['tab-land', { width: 1316, height: 778 }]]) {
  const d = await t.device({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 1, init: fakeAndroid });
  await d.ctx.route('**/*.css', async (r) => { const x = await r.fetch(); await r.fulfill({ response: x, body: big(await x.text()) }); });
  const P = d.page;
  await P.reload();
  await P.clock.setFixedTime(NOW);
  await t.connect(P); await t.synced(P);
  await d.shot(`${name}-list`);
  const menu = async () => { const b = P.locator('.burger'); if (await P.locator('.side.drawer').count()) await b.click(); await P.waitForTimeout(300); };
  await menu();
  await P.locator('.side-item', { hasText: 'Calendar' }).first().locator('.side-link').click();
  await P.waitForTimeout(700);
  await d.shot(`${name}-month`);
  await P.locator('.cal-title-btn').click(); await P.waitForTimeout(200);
  await d.shot(`${name}-grid`);
  await P.keyboard.press('Escape');
  await menu();
  await P.locator('.cal-view', { hasText: '연간' }).click(); await P.waitForTimeout(500);
  await d.shot(`${name}-year`);
  await d.ctx.close();
}
await t.finish();
