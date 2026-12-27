// 인터넷이 답하지 않거나, 엉뚱한 답을 하거나, 쉬라고 할 때. 진짜 서버를 띄워 본다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = (req: IncomingMessage, res: ServerResponse, n: number) => void;
let server: Server;
let base = '';
let answer: Answer;
let asked: { url: string; at: number }[] = [];
let net: typeof import('../src/core/net');
let dbx: typeof import('../src/core/dropbox');
const JSONS = { 'Content-Type': 'application/json' };
const TOKEN = JSON.stringify({ access_token: 'a', expires_in: 14400 });
const LOGIN = '<!DOCTYPE html><html><body>사내 보안 정책에 따라 차단되었습니다</body></html>';

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '';
    req.resume();
    req.on('end', () => {
      asked.push({ url, at: Date.now() });
      if (url === '/oauth2/token' && !token) return void res.writeHead(200, JSONS).end(TOKEN);
      if (url === '/oauth2/token') return token!(req, res, 0);
      answer(req, res, asked.filter((x) => x.url === url).length);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv('VITE_DBX_API', base);
  vi.stubEnv('VITE_DBX_CONTENT', base);
  // 30초를 0.3초로
  vi.stubEnv('VITE_NET_PACE', '0.01');
  vi.resetModules();
  net = await import('../src/core/net');
  dbx = await import('../src/core/dropbox');
});
let token: Answer | null = null;
beforeEach(() => { asked = []; token = null; answer = (_q, r) => void r.writeHead(200, JSONS).end('{}'); });
afterAll(() => { server.closeAllConnections(); server.close(); vi.unstubAllEnvs(); });

const box = () => new dbx.Dropbox({ appKey: 'k', refreshToken: 'r', account: '' });
const fail = (p: Promise<unknown>) => p.then(() => { throw new Error('되면 안 된다'); }, (e: Error) => e);
const file = (body: string | Buffer, meta: object = { rev: '1', size: Buffer.byteLength(body) }): Answer => (_q, r) => void r.writeHead(200, { 'dropbox-api-result': JSON.stringify(meta) }).end(body);
const count = (url: string) => asked.filter((x) => x.url.includes(url)).length;

describe('답이 없을 때', () => {
  it('끝없이 기다리지 않고 인터넷 문제로 알린다', async () => {
    answer = () => {};
    const e = await fail(net.request(`${base}/x`));
    expect(e).toBeInstanceOf(net.NetError);
    expect(e).toBeInstanceOf(TypeError);
    expect(net.isOffline(e)).toBe(true);
    expect((e as InstanceType<typeof net.NetError>).why).toBe('slow');
  });
  it('받다가 멈춰도 그만둔다', async () => {
    answer = (_q, r) => { r.writeHead(200); r.write('앞부분만'); };
    const r = await net.request(`${base}/x`, { idle: 80 });
    expect((await fail(r.text()) as InstanceType<typeof net.NetError>).why).toBe('slow');
  });
  it('느려도 조금씩 오고 있으면 끝까지 받는다', async () => {
    answer = (_q, r) => { r.writeHead(200); let i = 0; const t = setInterval(() => { r.write(String(i)); if (++i === 8) { clearInterval(t); r.end(); } }, 40); };
    expect(await (await net.request(`${base}/x`, { idle: 150 })).text()).toBe('01234567');
  });
  it('큰 것을 올릴 때는 그만큼 더 기다린다', async () => {
    answer = (_q, r) => void setTimeout(() => r.writeHead(200, JSONS).end('{}'), 500);
    expect((await net.request(`${base}/x`, { method: 'POST', body: new Blob([new Uint8Array(2_000_000)]) })).ok).toBe(true);
    expect(await fail(net.request(`${base}/x`, { method: 'POST', body: '작은 것' }))).toBeInstanceOf(net.NetError);
  });
  it('사용자가 그만두면 그 까닭을 그대로 돌려준다', async () => {
    answer = () => {};
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('그만', 'AbortError')), 30);
    expect((await fail(net.request(`${base}/x`, { signal: c.signal }))).name).toBe('AbortError');
    expect((await fail(net.request(`${base}/x`, { signal: c.signal }))).name).toBe('AbortError');
  });
  it('드롭박스가 답하지 않으면 한 번만 더 해 보고 멈춘다', async () => {
    answer = () => {};
    expect(await fail(box().children('/a'))).toBeInstanceOf(net.NetError);
    expect(count('list_folder')).toBe(2);
  });
  it('올리기는 다시 보내지 않는다. 되었는지 모르므로 다음 동기화가 견주어 본다', async () => {
    answer = (q) => void q.socket.destroy();
    expect(await fail(box().upload('/a', 'x', 'add'))).toBeInstanceOf(net.NetError);
    expect(count('upload')).toBe(1);
  });
});

describe('잠깐 끊겼을 때', () => {
  it('읽기는 그 자리에서 다시 한다', async () => {
    answer = (q, r, n) => (n < 3 ? void q.socket.destroy() : void r.writeHead(200, JSONS).end(JSON.stringify({ entries: [], cursor: 'c', has_more: false })));
    expect(await box().children('/a')).toEqual([]);
  });
  it('받은 크기가 다르면 다시 받고, 끝내 다르면 저장하지 않는다', async () => {
    answer = (q, r, n) => (n === 1 ? file('반만', { rev: '1', size: 999 })(q, r, n) : file('모두')(q, r, n));
    expect(await (await box().download('/a')).blob.text()).toBe('모두');
    answer = file('반만', { rev: '1', size: 999 });
    expect(await fail(box().download('/b'))).toBeInstanceOf(net.NetError);
  });
  it('인터넷이 아예 없으면 다시 해 보지 않는다', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    answer = (q) => void q.socket.destroy();
    await fail(box().children('/a'));
    vi.unstubAllGlobals();
    expect(count('list_folder')).toBe(1);
  });
  it('받은 양을 알리고 큰 파일도 그대로 받는다', async () => {
    const big = Buffer.alloc(9_000_001, 7);
    answer = file(big);
    const seen: number[] = [];
    const { blob } = await box().download('/a', { on: (n, all) => { seen.push(n); expect(all).toBe(big.length); } });
    expect(Buffer.from(await blob.arrayBuffer()).equals(big)).toBe(true);
    expect(seen.at(-1)).toBe(big.length);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });
});

describe('쉬라고 할 때', () => {
  it('Retry-After의 경계값', () => {
    const now = Date.parse('2026-12-27T00:00:00Z');
    for (const v of [null, undefined, '', ' ', '0', '-5', 'abc', 'NaN', 'Sat, 26 Dec 2026 00:00:00 GMT']) expect(net.restOf(v, now)).toBe(0);
    expect(net.restOf('100', now)).toBe(1000);
    expect(net.restOf('99999999', now)).toBe(36_000);
    expect(net.restOf('Sun, 27 Dec 2026 00:00:10 GMT', now)).toBe(10_000);
  });
  it('알 수 없는 값이 와도 쉬지 않고 몰아치지 않는다', async () => {
    answer = (_q, r, n) => (n < 3 ? void r.writeHead(429, { ...JSONS, 'Retry-After': 'soon' }).end('{"error_summary":"too_many_requests/"}') : void r.writeHead(200, JSONS).end('{"entries":[],"cursor":"c","has_more":false}'));
    await box().children('/a');
    const at = asked.filter((x) => x.url.includes('list_folder')).map((x) => x.at);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(4);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(8);
  });
  it('오래 쉬라고 하면 붙들고 있지 않고, 그때까지는 묻지도 않는다', async () => {
    answer = (_q, r) => void r.writeHead(429, { ...JSONS, 'Retry-After': '3600' }).end('{"error_summary":"too_many_requests/"}');
    const b = box();
    const t = Date.now();
    const e = await fail(b.children('/a'));
    expect(Date.now() - t).toBeLessThan(400);
    expect(e.message).toContain('잠시 쉬었다가');
    await fail(b.upload('/a', 'x', 'add'));
    expect(count('/2/')).toBe(1);
  });
  it('서버 오류는 몇 번 다시 하고, 끝내 안 되면 알아들을 말로 알린다', async () => {
    answer = (_q, r) => void r.writeHead(503).end('<html>Service Unavailable</html>');
    const e = await fail(box().upload('/a', 'x', 'add'));
    expect(count('upload')).toBe(7);
    expect(e.message).toContain('503');
    expect(e.message).not.toContain('<');
  });
});

describe('회사 네트워크가 막을 때', () => {
  const html: Answer = (_q, r) => void r.writeHead(200, { 'Content-Type': 'text/html' }).end(LOGIN);
  it('200으로 온 차단 화면을 알아보고 영어 오류를 내지 않는다', async () => {
    answer = html;
    for (const run of [() => box().children('/a'), () => box().meta('/a'), () => box().upload('/a', 'x', 'add'), () => box().uploadMany([{ path: '/a', body: 'x', mode: 'add' }])]) {
      const e = await fail(run());
      expect(e).toBeInstanceOf(net.BlockedError);
      expect(e.message).toContain('회사 네트워크');
      expect(net.isOffline(e)).toBe(false);
    }
  });
  it('차단 화면을 파일로 저장하지 않는다', async () => {
    answer = html;
    expect(await fail(box().download('/journal/notes/a.json'))).toBeInstanceOf(net.BlockedError);
    answer = (_q, r) => void r.writeHead(200, { 'dropbox-api-result': '{broken' }).end('x');
    expect(await fail(box().download('/a'))).toBeInstanceOf(net.BlockedError);
  });
  it('403으로 막아도 알아본다', async () => {
    answer = (_q, r) => void r.writeHead(403).end(LOGIN);
    expect(await fail(box().children('/a'))).toBeInstanceOf(net.BlockedError);
  });
  it('로그인 자리에서 막는 화면이 와도 로그아웃하지 않는다', async () => {
    for (const status of [200, 400, 401, 403]) {
      token = (_q, r) => void r.writeHead(status, { 'Content-Type': 'text/html' }).end(LOGIN);
      expect(await fail(box().children('/a'))).toBeInstanceOf(net.BlockedError);
    }
    token = (_q, r) => void r.writeHead(400, JSONS).end('{"error":"invalid_grant"}');
    expect(await fail(box().children('/a'))).toBeInstanceOf(dbx.AuthLostError);
  });
});

describe('답의 모양이 다를 때', () => {
  it('목록에 있어야 할 것이 없으면 알리고, 경로가 없는 것은 뺀다', async () => {
    for (const bad of ['null', '[]', '{}', '{"entries":5,"cursor":"c"}', '{"entries":[]}', '"글"', '7']) {
      answer = (_q, r) => void r.writeHead(200, JSONS).end(bad);
      expect((await fail(box().children('/a'))).message, bad).toContain('알 수 없는 답');
      expect((await fail(box().list('/a', 'c'))).message, bad).toContain('알 수 없는 답');
    }
    answer = (_q, r) => void r.writeHead(200, JSONS).end('{"entries":[null,5,{},{".tag":"file","path_lower":"/a/b"}],"cursor":"c","has_more":false}');
    expect((await box().children('/a')).map((e) => e.path_lower)).toEqual(['/a/b']);
  });
  it('나아가지 않는 목록에 갇히지 않는다', async () => {
    answer = (_q, r) => void r.writeHead(200, JSONS).end('{"entries":[],"cursor":"same","has_more":true}');
    expect((await fail(box().children('/a'))).message).toContain('알 수 없는 답');
  });
  it('올린 뒤 판 번호가 없으면 올린 것으로 치지 않는다', async () => {
    for (const bad of ['null', '{}', '{"rev":5}']) {
      answer = (_q, r) => void r.writeHead(200, JSONS).end(bad);
      expect((await fail(box().upload('/a', 'x', 'add'))).message).toContain('알 수 없는 답');
    }
    answer = (q, r) => void r.writeHead(200, JSONS).end(q.url!.includes('start') ? '{"session_id":"s"}' : '{"entries":[]}');
    expect((await fail(box().uploadMany([{ path: '/a', body: 'x', mode: 'add' }]))).message).toContain('알 수 없는 답');
  });
  it('열쇠가 없거나 숫자가 아니어도 멈추지 않는다', async () => {
    token = (_q, r) => void r.writeHead(200, JSONS).end('{"access_token":5}');
    expect((await fail(box().children('/a'))).message).toContain('알 수 없는 답');
    token = (_q, r) => void r.writeHead(200, JSONS).end('{"access_token":"a","expires_in":"곧"}');
    answer = (_q, r) => void r.writeHead(200, JSONS).end('{"entries":[],"cursor":"c"}');
    const b = box();
    await b.children('/a');
    await b.children('/a');
    expect(count('oauth2')).toBe(2);
  });
  it('딸린 파일이 비었거나 없으면 까닭을 알린다', async () => {
    answer = (_q, r) => void r.writeHead(200).end();
    expect((await fail(net.asset(`${base}/f.bin`, '글꼴을 받지 못했습니다'))).message).toBe('글꼴을 받지 못했습니다');
    answer = (_q, r) => void r.writeHead(404).end('없음');
    expect((await fail(net.asset(`${base}/f.bin`, '글꼴을 받지 못했습니다'))).message).toBe('글꼴을 받지 못했습니다');
  });
});

it('인터넷 문제와 프로그램의 잘못을 가린다', () => {
  expect(net.isOffline(new TypeError("Cannot read properties of null (reading 'x')"))).toBe(false);
  expect(net.isOffline(new TypeError('Failed to fetch dynamically imported module: https://a/b.js'))).toBe(true);
  for (const x of [null, undefined, '끊김', 5, new Error('Failed to fetch')]) expect(net.isOffline(x)).toBe(false);
});
