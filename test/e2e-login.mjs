// 웹에서 'Dropbox로 로그인'. 드롭박스의 로그인 화면은 흉내 낸 것을 쓴다.
import { seed, start } from './e2e-lib.mjs';

const { mock, ok, step, device, connect, finish } = await start(process.argv[3] === 'built' ? 'login2' : 'login', process.argv[3] === 'built' ? 8904 : 8901);
const built = process.argv[3] === 'built';
seed(mock, [{ title: '드롭박스에 있던 메모', at: '2026-12-01T09:00:00+09:00' }]);
const site = `http://localhost:${built ? 8905 : 8902}/`;

/** 드롭박스 화면. 허용을 누르면 code와 state를 붙여 돌려보낸다. */
const asks = [];
async function dropbox(ctx) {
  await ctx.route('https://www.dropbox.com/**', (r) => {
    const q = Object.fromEntries(new URL(r.request().url()).searchParams);
    asks.push({ ...q, referer: r.request().headers().referer });
    mock.state.asked = q;
    const back = (o) => `${q.redirect_uri}?${new URLSearchParams({ state: q.state, ...o }).toString()}`.replaceAll('&', '&amp;');
    return r.fulfill({ contentType: 'text/html', body: `<a href="${back({ code: 'login-code' })}">Allow</a> <a href="${back({ error: 'access_denied', error_description: 'The user chose not to give your app access' })}">Cancel</a>` });
  });
}
const pc = await device({ viewport: { width: 1200, height: 800 } });
const P = pc.page;
await dropbox(pc.ctx);
const linked = () => P.locator('article', { hasText: '드롭박스에 있던 메모' });
async function press() {
  if (built) {
    const b = P.getByRole('button', { name: 'Dropbox로 로그인' }).first();
    await b.waitFor({ state: 'attached' });
    if (!await b.isVisible()) await P.getByText('휴대폰이 없을 때').click();
    return b.click();
  }
  await P.getByRole('button', { name: '드롭박스 연결' }).first().click();
  await P.getByLabel('App key').fill('testkey');
  if (!asks.length) await pc.shot('340-login-settings');
  await P.getByRole('button', { name: 'Dropbox로 로그인' }).click();
}

await step('취소', async () => {
  await press();
  await P.getByText('Cancel').click();
  await P.getByText('로그인을 취소했습니다').waitFor();
  ok('취소하면 연결하지 않고 주소를 깨끗이 한다', P.url() === site && await linked().count() === 0, P.url());
});

await step('다른 데서 만든 주소', async () => {
  await P.goto(`${site}?code=login-code&state=made-up`);
  await P.getByText('로그인을 마치지 못했습니다').waitFor();
  ok('내가 누르지 않은 로그인은 받지 않는다', P.url() === site && await linked().count() === 0, P.url());
  await press();
  await P.getByText('Allow').waitFor();
  await P.goto(`${site}?code=login-code&state=made-up`);
  await P.getByText('로그인을 마치지 못했습니다').waitFor();
  ok('확인 글자가 다르면 받지 않는다', await linked().count() === 0);
});

await step('로그인', async () => {
  await press();
  await P.getByText('Allow').waitFor();
  const q = asks.at(-1);
  ok('필요한 것만 드롭박스에 넘긴다', q.client_id === 'testkey' && q.redirect_uri === site && q.code_challenge_method === 'S256' && q.token_access_type === 'offline' && q.state.length === 32 && !q.code_verifier && !q.referer, JSON.stringify(q));
  ok('누를 때마다 확인 글자가 다르다', new Set(asks.map((a) => a.state)).size === asks.length);
  await P.getByText('Allow').click();
  await linked().waitFor();
  await P.locator('button.sync.idle').waitFor({ state: 'attached' });
  ok('돌아오면 바로 연결되어 메모를 받아온다', await linked().count() === 1);
  ok('주소에 코드가 남지 않는다', P.url() === site, P.url());
  ok('쓴 것은 지운다', await P.evaluate(() => localStorage.getItem('journal-login')) === null);
  const kept = await P.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat());
  ok('코드가 붙은 주소를 보관하지 않는다', !kept.some((u) => u.includes('code=')), kept.filter((u) => u.includes('?')).join());
  await pc.shot('341-login-done');
  await P.reload();
  await linked().waitFor();
  // 메모가 보이는 순간부터 로그인 단추가 없어야 한다
  ok('다시 열어도 연결되어 있다', await P.locator('button.sync').count() === 1 && await P.locator('.link-sync').count() === 0);
});

await step('코드로 연결', async () => {
  const other = await device({ viewport: { width: 1200, height: 800 } });
  if (built) {
    const M = other.page;
    await M.evaluate(() => { window.open = () => null; });
    await M.getByRole('button', { name: 'Setting' }).click();
    await M.getByText('로그인이 되지 않을 때').click();
    ok('등록할 주소를 알려 준다', await M.locator('code', { hasText: site }).count() === 1);
    await other.shot('342-login-built');
    await M.getByRole('button', { name: '코드 받기' }).click();
    await M.getByLabel('드롭박스 코드').fill('good-code');
    await M.getByRole('button', { name: '연결', exact: true }).click();
    await M.getByText('연결됨').waitFor();
  } else await connect(other.page);
  ok('전처럼 코드를 옮겨 적어도 된다', true);
});

await finish();
