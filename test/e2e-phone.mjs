// 휴대폰 앱에서만 되는 것 시험: node test/e2e-phone.mjs [스크린샷 폴더]
// 공유로 받기, 위젯, 지문, 파일 저장. 휴대폰이 하는 일은 가짜로 바꾸고, 주고받는 값과 그 뒤의 흐름을 본다. 휴대폰 쪽은 Robolectric 시험이 본다.
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('phone', 8874);

const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const [today, late, soon] = [day(0), day(-3), day(4)];
seed(mock, [
  { title: '현장 일지', body: `${today} 14:00 감리 회의\n[ ] ${late} 견적서 보내기\n[x] ${today} 끝낸 일\n${late} 지난 점검\n${soon} 콘크리트 타설`, at: '2026-12-01T09:00:00Z', folderId: null },
  { title: '비상 연락처', body: '비상 연락처\n소장 전화\n사무실 전화', at: '2026-12-02T09:00:00Z', pinned: true }
]);

function fakeAndroid() {
  window.wakes = [];
  window.calls = { widget: [], done: [], keyboard: 0, pin: [], forget: 0, saved: null };
  window.phone = { shared: [], next: { actions: [], openId: null, query: null, go: null }, finger: 'ok', app: false, key: sessionStorage.getItem('key'), answer: 'ok', pinnable: false, pick: true };
  const P = window.phone, C = window.calls;
  const touch = () => { if (P.answer !== 'ok') throw Object.assign(new Error('취소됨'), { code: P.answer }); };
  const lock = () => ({ finger: P.finger, screen: true, app: P.app, vault: !!P.key });
  const parts = [];
  const plugins = {
    Reader: { status: async () => ({ ink: false, metered: true }) },
    Reminders: {
      tidyState: async () => ({ done: 0, error: '' }), setTidy: async () => {}, clearTidy: async () => {},
      heardState: async () => ({ on: false, access: false, ask: true, last: 0, lastApp: '', apps: [] }), setLearned: async () => {},
      finderState: async () => ({ marks: {}, asked: 0 }), setFinder: async () => {},
      setAll: async () => {}, setAuth: async () => {}, clearAuth: async () => {}, askNotifications: async () => {}, askExactAlarm: async () => {}, askBattery: async () => {},
      takeActions: async () => { const n = P.next; P.next = { actions: [], openId: null, query: null, go: null }; return n; },
      status: async () => ({ notifications: true, exactAlarm: true, batteryFree: true }),
      takeShared: async () => ({ list: P.shared.splice(0) }),
      doneShared: async (o) => { C.done.push(o); },
      setWidget: async (o) => { C.widget.push(structuredClone(o)); },
      pinWidget: async (o) => { C.pin.push(o.kind); return { ok: P.pinnable }; },
      pinQuick: async () => { C.quick = (C.quick ?? 0) + 1; return { ok: false }; },
      showKeyboard: async () => { C.keyboard++; }
    },
    Lock: {
      state: async () => lock(),
      setApp: async (o) => { touch(); P.app = o.on; return lock(); },
      keepVault: async (o) => { touch(); P.key = o.key; sessionStorage.setItem('key', o.key); return lock(); },
      openVault: async () => { if (!P.key) return {}; C.opened = (C.opened ?? 0) + 1; touch(); return { key: P.key }; },
      forgetVault: async () => { C.forget++; P.key = null; sessionStorage.removeItem('key'); return lock(); }
    },
    Saver: {
      start: async (o) => { C.saveName = o.name; parts.length = 0; return { ok: P.pick }; },
      write: async (o) => { parts.push(o.data); },
      end: async (o) => {
        if (o.cancel) return { size: 0, crc: 0 };
        const all = await new Blob(await Promise.all(parts.map(async (d) => (await fetch(`data:application/octet-stream;base64,${d}`)).arrayBuffer()))).arrayBuffer();
        const u = new Uint8Array(all);
        let crc = -1;
        for (const b of u) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
        let s = '';
        for (let i = 0; i < u.length; i += 30000) s += String.fromCharCode(...u.subarray(i, i + 30000));
        C.saved = btoa(s);
        C.parts = parts.length;
        return { size: u.length, crc: P.spoil ? 1 : (crc ^ -1) >>> 0 };
      }
    },
    App: { exitApp: async () => {} }
  };
  window.CapacitorCustomPlatform = { name: 'android', plugins: {} };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, m]) => ({
      name,
      methods: [...Object.keys(m).map((n) => ({ name: n, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'callback' }]
    })),
    // 휴대폰은 기기의 파일을 이 주소로 내준다
    convertFileSrc: (p) => p,
    nativePromise: (p, m, o) => plugins[p][m](o ?? {}),
    nativeCallback: (p, m, o, cb) => { if (o?.eventName === 'wake') window.wakes.push(cb); return 'listener'; }
  };
}

const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 }, init: fakeAndroid });
const M = m.page;
const calls = () => M.evaluate(() => window.calls);
/** 휴대폰이 화면을 깨운다 */
const wake = (next, shared = []) => M.evaluate(([n, s]) => {
  Object.assign(window.phone.next, n);
  window.phone.shared.push(...s);
  window.wakes.forEach((f) => f({}));
}, [next, shared]);
const noted = (id, over) => {
  const t = Date.now();
  return { id, title: '', content: { type: 'doc', content: [{ type: 'paragraph' }] }, text: '', color: 'default', pinned: false, archived: false, archivedAt: null, trashed: false, trashedAt: null, folderId: null, tags: [], reminder: null, snoozeAt: null, firedAt: null, locked: false, enc: null, attachments: [], createdAt: t, editedAt: t, updatedAt: t, ...over };
};
const settings = async (what) => {
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: 'Setting' }).click();
  await M.getByRole('heading', { name: what, exact: true }).scrollIntoViewIfNeeded();
};
const shut = () => M.getByRole('dialog', { name: 'Setting' }).getByRole('button', { name: '닫기' }).click();
const seen = (loc) => loc.waitFor().then(() => true, () => false);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await m.ctx.route('**/shared/n1/pic.png', (r) => r.fulfill({ contentType: 'image/png', body: png }));
await m.ctx.route('**/shared/bad/**', (r) => r.fulfill({ status: 404, body: '' }));

await step('위젯에 넘기는 것', async () => {
  await connect(M);
  await M.locator('article', { hasText: '현장 일지' }).waitFor();
  await M.waitForFunction(() => window.calls.widget.at(-1)?.items.length >= 3, null, { timeout: 8000 });
  const w = (await calls()).widget.at(-1);
  const line = (x) => `${x.kind} ${x.date} ${x.time ?? '-'} ${x.done ?? '-'}`;
  ok('지난 할 일, 오늘 것, 앞으로의 일정만 넘긴다', w.items.length === 3 && w.items.some((x) => x.date === late && x.done === false) && w.items.some((x) => x.date === today && x.time === '14:00' && !('done' in x)) && w.items.some((x) => x.date === soon), JSON.stringify(w.items.map(line)));
  ok('고정 노트는 제목을 되풀이하지 않는다', w.pins.length === 1 && w.pins[0].title === '비상 연락처' && w.pins[0].body === '소장 전화\n사무실 전화', JSON.stringify(w.pins));
  const n = (await calls()).widget.length;
  await M.waitForTimeout(3000);
  ok('바뀌지 않으면 다시 넘기지 않는다', (await calls()).widget.length === n);
});

await step('공유로 받기', async () => {
  const photo = { type: 'photo', attrs: { id: 'pic.png', name: '사진.png' } };
  await wake({}, [
    { dir: '/shared/n1', note: noted('n1', { title: '공유한 사진', content: { type: 'doc', content: [photo, { type: 'paragraph', content: [{ type: 'text', text: '현장 사진' }] }] }, text: '현장 사진', attachments: [{ id: 'pic.png', name: '사진.png', mime: 'image/png', size: png.length }] }) },
    { dir: '/shared/bad', note: noted('bad', { title: '읽지 못한 것', attachments: [{ id: 'x.pdf', name: 'x.pdf', mime: 'application/pdf', size: 1 }] }) }
  ]);
  await M.locator('article', { hasText: '공유한 사진' }).waitFor();
  await M.waitForFunction(() => window.calls.done.length === 2);
  ok('넣은 것은 끝났다고, 읽지 못한 것은 다시 달라고 한다', JSON.stringify((await calls()).done) === '[{"id":"n1","ok":true},{"id":"bad","ok":false}]', JSON.stringify((await calls()).done));
  ok('읽지 못한 것은 빈 노트로 남기지 않는다', await M.locator('article', { hasText: '읽지 못한 것' }).count() === 0);
  ok('쓰던 화면을 바꾸지 않는다', await M.locator('.editor').count() === 0);
  await synced(M);
  await M.waitForTimeout(500);
  ok('드롭박스에 노트와 파일이 올라간다', mock.files.has('/journal/notes/n1.json') && mock.files.has('/journal/files/pic.png'));
  // 넣고 나서 끊겨 같은 것을 또 받는다
  await wake({}, [{ dir: '/shared/n1', note: noted('n1', { title: '덮어쓴 제목', attachments: [{ id: 'pic.png', name: '사진.png', mime: 'image/png', size: png.length }] }) }]);
  await M.waitForFunction(() => window.calls.done.length === 3);
  ok('같은 것을 또 받아도 하나다', await M.locator('article', { hasText: '공유한 사진' }).count() === 1 && await M.locator('article', { hasText: '덮어쓴' }).count() === 0);
  await wake({ openId: 'n2' }, [{ dir: '/shared/n2', note: noted('n2', { title: '찍은 사진' }) }]);
  ok('위젯에서 찍은 것은 그 노트를 연다', await seen(M.locator('.editor')) && await M.getByLabel('제목', { exact: true }).inputValue() === '찍은 사진');
  await M.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
});

await step('위젯에서 누른 것', async () => {
  await wake({ go: 'calendar' });
  ok('일정을 누르면 달력을 연다', await seen(M.locator('.cal-grid')));
  await wake({ go: 'text' });
  await M.locator('.editor').waitFor();
  await M.waitForFunction(() => window.calls.keyboard === 1);
  ok('새 노트를 열고 글자판을 부른다', true);
  await M.locator('.ProseMirror').click();
  await M.keyboard.type('위젯에서 적음');
  await M.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
  ok('Inbox에 있다', await seen(M.locator('article', { hasText: '위젯에서 적음' })));
  await wake({ go: 'draw' });
  ok('필기를 누르면 그림판을 연다', await seen(M.locator('.sheet .board')));
  await M.getByRole('button', { name: '필기 닫기' }).click();
  await M.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
  await settings('홈 화면 위젯');
  await m.shot('p1-widget');
  await M.getByRole('button', { name: '일정 위젯 놓기' }).click();
  ok('놓을 수 없는 홈 화면이면 방법을 알려 준다', await seen(M.getByText('빈 곳을 길게 누르고')) && (await calls()).pin.join() === 'plan');
  await shut();
});

await step('지문', async () => {
  await settings('지문으로 열기');
  ok('잠겨진 노트를 만들기 전에는 앱 잠금만 보인다', await M.getByText('잠겨진 노트를 지문으로 열기').count() === 0);
  await M.getByText('Journal을 열 때 지문 확인').click();
  ok('앱 잠금을 켜면 보이는 것을 알려 준다', await seen(M.getByText('제목이 그대로 보입니다')) && await M.evaluate(() => window.phone.app));
  await M.evaluate(() => (window.phone.answer = 'cancel'));
  await M.getByText('Journal을 열 때 지문 확인').click();
  await M.waitForTimeout(300);
  ok('지문을 대지 않으면 꺼지지 않는다', await M.evaluate(() => window.phone.app) && await M.getByLabel('Journal을 열 때 지문 확인').isChecked());
  await M.evaluate(() => (window.phone.answer = 'ok'));
  await shut();

  // 노트 하나를 잠근다
  await M.locator('article', { hasText: '비상 연락처' }).click();
  await M.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: '노트 잠금' }).click();
  await M.getByLabel('비밀번호', { exact: true }).fill('secret-pw');
  await M.getByLabel('비밀번호 확인').fill('secret-pw');
  await M.getByRole('button', { name: '만들기' }).click();
  await M.waitForTimeout(600);
  await M.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
  await M.waitForFunction(() => window.calls.widget.at(-1).pins.some((p) => p.title === '비상 연락처' && p.body === ''), null, { timeout: 8000 });
  ok('잠겨진 노트는 위젯에 제목만 넘긴다', true);

  await settings('지문으로 열기');
  await M.getByText('잠겨진 노트를 지문으로 열기').click();
  await M.getByLabel('잠금 비밀번호', { exact: true }).fill('wrong');
  await M.getByRole('button', { name: '켜기', exact: true }).click();
  ok('비밀번호가 틀리면 켜지 않는다', await seen(M.getByText('비밀번호가 맞지 않습니다')) && !await M.evaluate(() => window.phone.key));
  await m.shot('p2-finger');
  await M.getByLabel('잠금 비밀번호', { exact: true }).fill('secret-pw');
  await M.getByRole('button', { name: '켜기', exact: true }).click();
  await M.waitForFunction(() => window.phone.key);
  ok('비밀번호를 확인하고 열쇠를 맡긴다', await seen(M.getByText('이제 잠겨진 노트를 지문으로 엽니다')) && await M.getByLabel('잠겨진 노트를 지문으로 열기').isChecked());
  await shut();

  // 앱을 껐다 켜면 잠금이 닫혀 있다
  await M.reload();
  await M.locator('article', { hasText: '비상 연락처' }).click();
  ok('잠겨진 노트를 열면 바로 지문을 물어 연다', await seen(M.locator('.ProseMirror', { hasText: '소장 전화' })) && (await calls()).opened === 1);

  await M.reload();
  await M.evaluate(() => (window.phone.answer = 'cancel'));
  await M.locator('article', { hasText: '비상 연락처' }).click();
  await M.getByRole('button', { name: '지문으로 열기' }).waitFor();
  await m.shot('p3-unlock');
  ok('그만두면 오류 없이 비밀번호를 받는다', await M.locator('.unlock-box .error').count() === 0 && await M.getByLabel('비밀번호', { exact: true }).isVisible());
  await M.evaluate(() => (window.phone.answer = 'ok'));
  await M.getByRole('button', { name: '지문으로 열기' }).click();
  ok('다시 눌러 지문으로 연다', await seen(M.locator('.ProseMirror', { hasText: '소장 전화' })));

  // 다른 기기에서 잠금을 새로 만들어 맡긴 열쇠가 맞지 않는다
  await M.evaluate(() => sessionStorage.setItem('key', btoa(String.fromCharCode(...new Uint8Array(32)))));
  await M.reload();
  await M.locator('article', { hasText: '비상 연락처' }).click();
  ok('맞지 않는 열쇠는 지우고 비밀번호를 받는다', await seen(M.getByText('비밀번호로 열어야 합니다')) && (await calls()).forget === 1 && await M.getByRole('button', { name: '지문으로 열기' }).count() === 0);
  await M.getByLabel('비밀번호', { exact: true }).fill('secret-pw');
  await M.getByRole('button', { name: '열기', exact: true }).click();
  ok('비밀번호로는 열린다', await seen(M.locator('.ProseMirror', { hasText: '소장 전화' })));
  await M.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
});

await step('휴대폰에 백업 저장', async () => {
  await settings('백업');
  await M.getByRole('button', { name: '백업 만들기' }).click();
  await M.getByLabel('백업 암호', { exact: true }).fill('long-enough-1');
  await M.getByLabel('백업 암호 한 번 더', { exact: true }).fill('long-enough-1');
  await M.getByText('암호를 따로 적어 두었습니다').click();
  await M.evaluate(() => (window.phone.spoil = true));
  await M.getByRole('button', { name: '저장할 곳 고르기' }).click();
  ok('저장된 것이 다르면 알린다', await seen(M.getByText('저장된 파일이 쓴 것과 다릅니다')));
  await M.evaluate(() => (window.phone.spoil = false));
  await M.getByRole('button', { name: '저장할 곳 고르기' }).click();
  await M.getByText('저장된 파일을 다시 읽어').waitFor({ timeout: 20000 });
  await m.shot('p4-backup');
  const c = await calls();
  ok('휴대폰이 받은 파일이 zip이다', c.saved.startsWith('UEsDB') && /^Journal-.*\.zip$/.test(c.saveName), c.saveName);
});

await finish();
