// 시험용 모의 드롭박스. 공식 SDK 문서의 요청/응답 형식과 충돌 규칙을 따른다.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const sha = (b) => createHash('sha256').update(b).digest();
/** 드롭박스 문서의 content_hash: 4MB씩 끊어 구한 값을 이어 다시 구한다 */
export const contentHash = (b) => sha(Buffer.concat(Array.from({ length: Math.ceil(b.length / 4194304) }, (_, i) => sha(b.subarray(i * 4194304, (i + 1) * 4194304))))).toString('hex');

export async function startMock(port = 0) {
  const files = new Map(); // path -> {rev, data}
  const log = []; // 변경 기록. cursor는 이 배열의 위치다.
  const sessions = new Map();
  const calls = [];
  let n = 0;
  const state = { failNext: 0, pageSize: 7, token: 'refresh-ok', revoked: 0 };
  const rev = () => (++n).toString(16).padStart(9, '0');
  const entry = (f) => ({ '.tag': 'file', path_lower: f.path.toLowerCase(), path_display: f.path, rev: f.rev, content_hash: contentHash(f.data) });
  const put = (path, body) => {
    const f = { path, rev: rev(), data: Buffer.isBuffer(body) ? body : Buffer.from(body) };
    files.set(path.toLowerCase(), f);
    log.push(entry(f));
    return f;
  };
  /** 폴더 하나를 지웠다고만 알리는 경우까지 흉내 낸다 */
  const removePath = (path, onlyTop = false) => {
    const low = path.toLowerCase();
    let hit = folders.delete(low);
    for (const k of [...files.keys()])
      if (k === low || k.startsWith(`${low}/`)) {
        files.delete(k);
        hit = true;
        if (!onlyTop) log.push({ '.tag': 'deleted', path_lower: k, path_display: k });
      }
    if (onlyTop) log.push({ '.tag': 'deleted', path_lower: low, path_display: path });
    return hit;
  };
  const move = (from, to) => {
    const f = files.get(from.toLowerCase());
    removePath(from);
    put(to, f.data);
  };
  const under = (dir) => (e) => e.path_lower.startsWith(`${dir.toLowerCase()}/`);
  const exists = (dir) => folders.has(dir.toLowerCase()) || [...files.keys()].some((k) => k.startsWith(`${dir.toLowerCase()}/`));
  const err = (res, status, summary) => send(res, status, { error_summary: summary, error: {} });
  const send = (res, status, body, headers = {}) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(raw);
  };
  const folders = new Set();
  const commit = (path, mode, data, strict) => {
    const cur = files.get(path.toLowerCase());
    const tag = typeof mode === 'string' ? mode : mode['.tag'];
    if (strict && tag === 'update' && cur?.rev !== mode.update) return null;
    if (cur && cur.data.equals(data)) return cur;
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
        // 돌아올 주소를 쓴 로그인은 처음에 보낸 것과 주소와 확인 글자가 모두 맞아야 한다
        const asked = state.asked;
        if (q.get('code') === 'login-code' && asked) {
          state.asked = null;
          const same = createHash('sha256').update(q.get('code_verifier') ?? '').digest('base64url') === asked.code_challenge && q.get('redirect_uri') === asked.redirect_uri && q.get('client_id') === asked.client_id;
          return same ? send(res, 200, { access_token: 'access-1', refresh_token: state.token, expires_in: 14400, account_id: 'dbid:test' }) : send(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
        }
        if (q.get('code') !== 'good-code' || !q.get('code_verifier') || q.has('redirect_uri')) return send(res, 400, { error: 'invalid_grant', error_description: "code doesn't exist or has expired" });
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

    if (url === '/2/auth/token/revoke') {
      state.revoked++;
      return send(res, 200, null);
    }
    if (url === '/2/files/list_folder' || url === '/2/files/list_folder/continue') {
      const [kind, dir, at, skip] = arg.cursor ? arg.cursor.split('|') : ['P', arg.path, log.length, 0];
      if (!arg.cursor && !exists(dir)) return err(res, 409, 'path/not_found/..');
      if (kind === 'P') {
        const all = [...files.values()].map(entry).filter(under(dir));
        const next = Number(skip) + state.pageSize;
        const more = all.length > next;
        return send(res, 200, { entries: all.slice(Number(skip), next), cursor: more ? `P|${dir}|${at}|${next}` : `L|${dir}|${at}`, has_more: more });
      }
      if (state.resetCursor) {
        state.resetCursor = false;
        return err(res, 409, 'reset/..');
      }
      return send(res, 200, { entries: log.slice(Number(at)).filter(under(dir)), cursor: `L|${dir}|${log.length}`, has_more: false });
    }
    if (url === '/2/files/create_folder_v2') {
      if (exists(arg.path)) return err(res, 409, 'path/conflict/folder/..');
      folders.add(arg.path.toLowerCase());
      return send(res, 200, { metadata: {} });
    }
    if (url === '/2/files/move_v2') {
      const [from, to] = [arg.from_path, arg.to_path];
      if (files.has(from.toLowerCase())) {
        if (files.has(to.toLowerCase())) return err(res, 409, 'to/conflict/file/..');
        move(from, to);
        return send(res, 200, { metadata: {} });
      }
      if (!exists(from)) return err(res, 409, 'from_lookup/not_found/..');
      if (exists(to)) return err(res, 409, 'to/conflict/folder/..');
      const inside = [...files].filter(([k]) => k.startsWith(`${from.toLowerCase()}/`)).map(([, f]) => f);
      removePath(from);
      folders.add(to.toLowerCase());
      for (const f of inside) put(to + f.path.slice(from.length), f.data);
      return send(res, 200, { metadata: {} });
    }
    if (url === '/2/files/copy_v2') {
      const f = files.get(arg.from_path.toLowerCase());
      if (!f) return err(res, 409, 'from_lookup/not_found/..');
      put(arg.to_path, f.data);
      return send(res, 200, { metadata: {} });
    }
    if (url === '/2/files/download') {
      const f = files.get(arg.path.toLowerCase());
      if (!f) return err(res, 409, 'path/not_found/..');
      return send(res, 200, f.data, { 'Dropbox-API-Result': JSON.stringify({ rev: f.rev }), 'Content-Type': 'application/octet-stream' });
    }
    if (url === '/2/files/upload') {
      const f = commit(arg.path, arg.mode, body, arg.strict_conflict);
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
      if (!removePath(arg.path)) return err(res, 409, 'path_lookup/not_found/..');
      return send(res, 200, { metadata: {} });
    }
    return err(res, 404, 'unknown');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, files, calls, state, put, move, removePath, text: (p) => files.get(p.toLowerCase())?.data.toString(), json: (p) => files.has(p) && JSON.parse(files.get(p).data), close: () => server.close() };
}

