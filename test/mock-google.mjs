// 시험용 가짜 구글: 로그인 창과 드라이브. 실제 구글에는 닿지 않는다.
import { createServer } from 'node:http';

export const FOLDER = 'application/vnd.google-apps.folder';
export const GDOC = 'application/vnd.google-apps.document';

export async function startGoogle(port) {
  const url = `http://localhost:${port}`;
  const files = new Map();
  const state = {
    who: 'someone@example.com', limit: 15e9, usage: 3e9,
    /** 허용 화면에서 누를 것: ok, deny, narrow(권한을 뺀 채로 허용) */
    answer: 'ok', logins: [], tokens: new Set(),
    /** 다음 요청들에 할 일. 요청마다 하나씩 꺼내 쓴다: (요청) => 상태 번호나 'drop'(받아 놓고 답하지 않기) 또는 undefined */
    next: [], rule: null, calls: 0, wait: 0, bad: []
  };
  let seq = 0;
  const token = () => { const t = `token-${++seq}`; state.tokens.add(t); return t; };
  const sessions = new Map();
  const reasons = { 401: 'authError', 403: 'userRateLimitExceeded', 429: 'rateLimitExceeded', 507: 'storageQuotaExceeded', 400: 'badRequest', 412: 'accessNotConfigured' };

  const make = (meta, body, type) => {
    const id = `f${++seq}`;
    const now = new Date().toISOString();
    // 구글 문서로 바꾸면 고친 때가 지금이 된다
    const f = { id, name: meta.name, mimeType: meta.mimeType ?? type, parents: meta.parents ?? ['root'], createdTime: meta.createdTime ?? now, modifiedTime: meta.mimeType === GDOC ? now : meta.modifiedTime ?? now, webViewLink: `https://drive.google.com/file/d/${id}/view`, appProperties: meta.appProperties, description: meta.description, starred: !!meta.starred, trashed: false, sent: type, data: body };
    files.set(id, f);
    return f;
  };
  const show = ({ data: _, sent: __, trashed: ___, ...f }) => f;
  const gone = (f) => f.trashed || (f.parents ?? []).some((p) => files.has(p) && gone(files.get(p)));

  const srv = createServer((q, r) => {
    const chunks = [];
    q.on('data', (c) => chunks.push(c));
    q.on('end', () => void answer(q, r, Buffer.concat(chunks)));
  });
  async function answer(q, r, body) {
    const u = new URL(q.url, url);
    if (u.pathname === '/auth') {
      const a = Object.fromEntries(u.searchParams);
      state.logins.push(a);
      const back = state.answer === 'deny' ? { error: 'access_denied', state: a.state } : { access_token: token(), token_type: 'Bearer', expires_in: '3599', scope: state.answer === 'narrow' ? '' : a.scope, state: a.state };
      return r.writeHead(302, { location: `${a.redirect_uri}#${new URLSearchParams(back)}` }).end();
    }
    const cors = { 'access-control-allow-origin': q.headers.origin ?? '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH', 'access-control-allow-headers': q.headers['access-control-request-headers'] ?? '', 'access-control-expose-headers': 'Location,Range,Retry-After', 'access-control-max-age': '600' };
    if (q.method === 'OPTIONS') return r.writeHead(200, cors).end();
    const json = (code, o, more = {}) => r.writeHead(code, { ...cors, 'content-type': 'application/json', ...more }).end(JSON.stringify(o));
    const no = (code) => json(code === 507 || code === 412 ? 403 : code, { error: { code, message: `fake ${code}`, errors: [{ reason: reasons[code] ?? 'backendError' }] } });
    state.calls++;
    if (state.wait) await new Promise((ok) => setTimeout(ok, state.wait));
    if (!state.tokens.has((q.headers.authorization ?? '').replace('Bearer ', ''))) return no(401);

    const upload = u.pathname === '/upload/drive/v3/files';
    let meta = null, data = null, type = '';
    const kind = u.searchParams.get('uploadType');
    if (upload && kind === 'multipart') {
      const edge = /boundary=(.+)$/.exec(q.headers['content-type'])[1];
      if (body.length > 5 * 1024 * 1024 + 20000) state.bad.push('한 번에 보내기에는 크다');
      const s = body.toString('latin1');
      const parts = s.split(`--${edge}`).slice(1, -1).map((p) => { const i = p.indexOf('\r\n\r\n'); return [p.slice(0, i), p.slice(i + 4, -2)]; });
      meta = JSON.parse(Buffer.from(parts[0][1], 'latin1').toString());
      data = Buffer.from(parts[1][1], 'latin1');
      type = /content-type: (.+)/i.exec(parts[1][0])[1].trim();
    } else if (u.pathname === '/drive/v3/files' && q.method === 'POST') meta = JSON.parse(body.toString());

    const plan = state.next.length ? state.next.shift() : state.rule;
    const what = typeof plan === 'function' ? plan({ q, u, meta }) : plan;
    if (what === 'cut') return q.socket.destroy();
    if (typeof what === 'number') return no(what);
    const done = (f) => (what === 'drop' ? q.socket.destroy() : json(200, show(f)));

    if (u.pathname === '/drive/v3/about') return json(200, { user: { emailAddress: state.who }, storageQuota: state.limit ? { limit: String(state.limit), usage: String(state.usage) } : {} });
    if (u.pathname === '/drive/v3/files' && q.method === 'GET') {
      const want = [...u.searchParams.get('q').matchAll(/appProperties has \{ key='([^']+)' and value='((?:\\.|[^'\\])*)' \}/g)].map((m) => [m[1], m[2].replace(/\\(.)/g, '$1')]);
      if (!want.length || !/trashed=false/.test(u.searchParams.get('q'))) return no(400);
      const all = [...files.values()].filter((f) => !gone(f) && want.every(([k, v]) => f.appProperties?.[k] === v));
      const [from, size] = [Number(u.searchParams.get('pageToken') ?? 0), Math.min(state.page ?? 1000, Number(u.searchParams.get('pageSize')))];
      return json(200, { files: all.slice(from, from + size).map(show), ...(from + size < all.length ? { nextPageToken: String(from + size) } : {}) });
    }
    if (u.pathname.startsWith('/drive/v3/files/') && q.method === 'PATCH') {
      const f = files.get(u.pathname.split('/').pop());
      Object.assign(f, JSON.parse(body.toString()));
      if (f.trashed) (state.binned ??= []).push(f);
      return json(200, show(f));
    }
    if (meta) {
      const long = Object.entries(meta.appProperties ?? {}).find(([k, v]) => Buffer.byteLength(k + v) > 124);
      if (long) state.bad.push(`appProperties가 너무 길다: ${long}`);
      return done(make(meta, data, type));
    }
    if (upload && kind === 'resumable' && q.method === 'POST') {
      const id = `s${++seq}`;
      sessions.set(id, { meta: JSON.parse(body.toString()), type: q.headers['x-upload-content-type'], size: Number(q.headers['x-upload-content-length']), got: Buffer.alloc(0) });
      return json(200, {}, { location: `${url}/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` });
    }
    if (upload && q.method === 'PUT') {
      const s = sessions.get(u.searchParams.get('upload_id'));
      const [, a, b, all] = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range']).map(Number);
      if (a !== s.got.length || b - a + 1 !== body.length || all !== s.size) { state.bad.push('조각이 이어지지 않는다'); return no(400); }
      s.got = Buffer.concat([s.got, body]);
      if (s.got.length < s.size) return r.writeHead(308, { ...cors, range: `bytes=0-${s.got.length - 1}` }).end();
      return done(make(s.meta, s.got, s.type));
    }
    return no(404);
  }
  await new Promise((ok) => srv.listen(port, ok));
  /** 폴더까지 적은 이름 */
  const path = (f) => { const up = files.get(f.parents[0]); return up ? `${path(up)}/${f.name}` : f.name; };
  const live = () => [...files.values()].filter((f) => !gone(f));
  return { url, files, state, token, path, live, find: (p) => live().filter((f) => path(f) === p), close: () => { srv.closeAllConnections(); srv.close(); } };
}
