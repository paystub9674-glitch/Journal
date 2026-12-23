// 시험용 모의 드롭박스. 공식 SDK 문서의 요청/응답 형식과 충돌 규칙을 따른다.
import { createServer } from 'node:http';

export async function startMock(port = 0) {
  const files = new Map(); // path -> {rev, data}
  const log = []; // 변경 기록. cursor는 이 배열의 위치다.
  const sessions = new Map();
  const calls = [];
  let n = 0;
  const state = { failNext: 0, pageSize: 7, token: 'refresh-ok' };
  const rev = () => (++n).toString(16).padStart(9, '0');
  const put = (path, data) => {
    const f = { rev: rev(), data };
    files.set(path, f);
    log.push({ '.tag': 'file', path_lower: path, rev: f.rev });
    return f;
  };
  const err = (res, status, summary) => send(res, status, { error_summary: summary, error: {} });
  const send = (res, status, body, headers = {}) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(raw);
  };
  const commit = (path, mode, data) => {
    const cur = files.get(path);
    if (cur && cur.data.equals(data)) return cur;
    const tag = typeof mode === 'string' ? mode : mode['.tag'];
    if (tag === 'add' && cur) return null;
    if (tag === 'update' && cur && cur.rev !== mode.update) return null;
    return put(path, data);
  };

  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*, Authorization, Content-Type, Dropbox-API-Arg');
    res.setHeader('Access-Control-Expose-Headers', 'Dropbox-API-Result, Retry-After');
    if (req.method === 'OPTIONS') return res.writeHead(200).end();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = req.url;
    calls.push(url);

    if (url === '/oauth2/token') {
      const q = new URLSearchParams(body.toString());
      if (q.get('grant_type') === 'authorization_code') {
        if (q.get('code') !== 'good-code' || !q.get('code_verifier')) return send(res, 400, { error: 'invalid_grant', error_description: "code doesn't exist or has expired" });
        return send(res, 200, { access_token: 'access-1', refresh_token: state.token, expires_in: 14400, account_id: 'dbid:test' });
      }
      if (q.get('refresh_token') !== state.token) return send(res, 400, { error: 'invalid_grant' });
      return send(res, 200, { access_token: 'access-1', expires_in: 14400 });
    }
    if (req.headers.authorization !== 'Bearer access-1') return err(res, 401, 'expired_access_token/');
    if (state.failNext > 0) {
      state.failNext--;
      return send(res, 429, { error_summary: 'too_many_requests/' }, { 'Retry-After': '0' });
    }
    const arg = req.headers['dropbox-api-arg'] ? JSON.parse(req.headers['dropbox-api-arg']) : body.length && url.startsWith('/2/files/') && req.headers['content-type'] === 'application/json' ? JSON.parse(body) : {};

    if (url === '/2/files/list_folder') {
      const all = [...files].map(([path, f]) => ({ '.tag': 'file', path_lower: path, rev: f.rev }));
      const at = log.length;
      const page = all.slice(0, state.pageSize);
      state.rest = all.slice(state.pageSize);
      return send(res, 200, { entries: page, cursor: state.rest.length ? `P:${at}:${state.pageSize}` : `L:${at}`, has_more: state.rest.length > 0 });
    }
    if (url === '/2/files/list_folder/continue') {
      if (arg.cursor.startsWith('P:')) {
        const [, at, skip] = arg.cursor.split(':').map(Number);
        const all = [...files].map(([path, f]) => ({ '.tag': 'file', path_lower: path, rev: f.rev }));
        const page = all.slice(skip, skip + state.pageSize);
        const more = all.length > skip + state.pageSize;
        return send(res, 200, { entries: page, cursor: more ? `P:${at}:${skip + state.pageSize}` : `L:${at}`, has_more: more });
      }
      const at = Number(arg.cursor.slice(2));
      if (state.resetCursor) {
        state.resetCursor = false;
        return err(res, 409, 'reset/..');
      }
      return send(res, 200, { entries: log.slice(at), cursor: `L:${log.length}`, has_more: false });
    }
    if (url === '/2/files/download') {
      const f = files.get(arg.path);
      if (!f) return err(res, 409, 'path/not_found/..');
      return send(res, 200, f.data, { 'Dropbox-API-Result': JSON.stringify({ rev: f.rev }), 'Content-Type': 'application/octet-stream' });
    }
    if (url === '/2/files/upload') {
      const f = commit(arg.path, arg.mode, body);
      return f ? send(res, 200, { rev: f.rev }) : err(res, 409, 'path/conflict/file/..');
    }
    if (url === '/2/files/upload_session/start') {
      const id = `s${sessions.size}`;
      sessions.set(id, body);
      return send(res, 200, { session_id: id });
    }
    if (url === '/2/files/upload_session/finish_batch_v2') {
      return send(res, 200, {
        entries: arg.entries.map((e) => {
          const data = sessions.get(e.cursor.session_id);
          if (!data || data.length !== e.cursor.offset) return { '.tag': 'failure', failure: { '.tag': 'lookup_failed' } };
          const f = commit(e.commit.path, e.commit.mode, data);
          return f ? { '.tag': 'success', rev: f.rev } : { '.tag': 'failure', failure: { '.tag': 'path', path: { '.tag': 'conflict', conflict: { '.tag': 'file' } } } };
        })
      });
    }
    if (url === '/2/files/delete_v2') {
      if (!files.delete(arg.path)) return err(res, 409, 'path_lookup/not_found/..');
      log.push({ '.tag': 'deleted', path_lower: arg.path });
      return send(res, 200, { metadata: {} });
    }
    return err(res, 404, 'unknown');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, files, calls, state, put, json: (p) => files.has(p) && JSON.parse(files.get(p).data), close: () => server.close() };
}

