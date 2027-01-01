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
  const jobs = new Map();
  const calls = [];
  let n = 0;
  /** 가짜 전달함(Firestore). README의 규칙대로 받는다 */
  const relay = new Map();
  /** 여러 쪽으로 나눠 주는 목록 */
  const lists = [];
  const state = { failNext: 0, pageSize: 7, token: 'refresh-ok', revoked: 0 };
  const rev = () => (++n).toString(16).padStart(9, '0');
  const entry = (f) => ({ '.tag': 'file', id: f.id, name: f.path.split('/').pop(), path_lower: f.path.toLowerCase(), path_display: f.path, rev: f.rev, size: f.data.length, server_modified: f.at, content_hash: contentHash(f.data) });
  /** 지운 파일과 고친 파일의 지난 판. 새것이 앞에 온다 */
  const past = new Map();
  const died = new Map();
  const bury = (k) => { past.set(k, [files.get(k), ...(past.get(k) ?? [])]); };
  let ids = 0;
  const put = (path, body, id) => {
    if (files.has(path.toLowerCase())) bury(path.toLowerCase());
    died.delete(path.toLowerCase());
    const f = { path, id: id ?? files.get(path.toLowerCase())?.id ?? `id:${(++ids).toString(36).padStart(6, '0')}`, rev: rev(), at: new Date().toISOString().replace(/\.\d+Z/, 'Z'), data: Buffer.isBuffer(body) ? body : Buffer.from(body) };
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
        bury(k);
        died.set(k, new Date().toISOString().replace(/\.\d+Z/, 'Z'));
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
    put(to, f.data, f.id);
  };
  const under = (dir) => (e) => !dir ? true : e.path_lower.startsWith(`${dir.toLowerCase()}/`);
  const exists = (dir) => folders.has(dir.toLowerCase()) || [...files.keys()].some((k) => k.startsWith(`${dir.toLowerCase()}/`));
  const err = (res, status, summary) => send(res, status, { error_summary: summary, error: {} });
  const send = (res, status, body, headers = {}) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(raw);
  };
  const folders = new Set();
  /** 만든 폴더의 이름은 적은 대로 보인다 */
  const names = new Map();
  /** 폴더 바로 안에 있는 폴더와 파일 */
  const children = (dir) => {
    const low = `${dir.toLowerCase()}/`;
    const dirs = new Map();
    const out = [];
    for (const f of files.values()) {
      if (!f.path.toLowerCase().startsWith(low)) continue;
      const rest = f.path.slice(low.length);
      // 드롭박스는 폴더를 처음 만들 때 적은 대문자와 소문자를 그대로 둔다
      if (rest.includes('/')) { const d = rest.split('/')[0]; if (!dirs.has(d.toLowerCase())) dirs.set(d.toLowerCase(), names.get(low + d.toLowerCase()) ?? d); }
      else out.push(entry(f));
    }
    for (const k of folders) if (k.startsWith(low) && k.length > low.length) { const d = k.slice(low.length).split('/')[0]; if (!dirs.has(d)) dirs.set(d, names.get(low + d) ?? d); }
    return [...[...dirs.values()].map((name) => ({ '.tag': 'folder', id: `id:${low}${name}`, name, path_lower: low + name.toLowerCase(), path_display: `${dir}/${name}` })), ...out];
  };
  const commit = (path, mode, data, strict) => {
    const cur = files.get(path.toLowerCase());
    const tag = typeof mode === 'string' ? mode : mode['.tag'];
    for (let p = path.toLowerCase(); (p = p.slice(0, p.lastIndexOf('/'))); ) if (files.has(p)) return null;
    if (exists(path)) return null;
    if (strict && tag === 'update' && cur?.rev !== mode.update) return null;
    if (cur && cur.data.equals(data)) return cur;
    if (tag === 'add' && cur) return null;
    if (tag === 'update' && cur && cur.rev !== mode.update) return null;
    return put(path, data);
  };

  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', '*');
    res.setHeader('Access-Control-Allow-Headers', '*, Authorization, Content-Type, Dropbox-API-Arg');
    res.setHeader('Access-Control-Expose-Headers', 'Dropbox-API-Result, Retry-After');
    if (req.method === 'OPTIONS') return res.writeHead(200).end();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = req.url;
    calls.push(url);

    const doc = /^\/v1\/projects\/([\w-]+)\/databases\/\(default\)\/documents\/box(?:\/(\w+)|\?documentId=(\w+))?$/.exec(url);
    if (doc || url.startsWith('/v1/projects/')) {
      const [, , id, made] = doc ?? [];
      const no = (code, status, message) => send(res, code, { error: { code, status, message } });
      if (state.relayDown === 'blocked') return req.socket.destroy();
      if (state.relayDown) return no(404, 'NOT_FOUND', 'The database (default) does not exist for project x');
      if (id && id.length === 32 && req.method === 'GET') return relay.has(id) ? send(res, 200, { name: url.slice(4), fields: { v: { stringValue: relay.get(id) } } }) : no(404, 'NOT_FOUND', `Document "${url.slice(4)}" not found.`);
      if (id && id.length === 32 && req.method === 'DELETE') return relay.delete(id), send(res, 200, {});
      const v = made && req.method === 'POST' ? JSON.parse(body).fields : null;
      if (v && /^[0-9a-f]{32}$/.test(made) && Object.keys(v).join() === 'v' && v.v.stringValue.length < 4000) {
        if (relay.has(made)) return no(409, 'ALREADY_EXISTS', 'Document already exists');
        relay.set(made, v.v.stringValue);
        return send(res, 200, { fields: v });
      }
      return no(403, 'PERMISSION_DENIED', 'Missing or insufficient permissions.');
    }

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
        if (q.get('code') === 'app-code' && q.get('code_verifier')) return send(res, 200, { access_token: 'access-app', refresh_token: 'refresh-app', expires_in: 14400, account_id: 'dbid:test', ...(state.scope !== undefined && { scope: state.scope }) });
        // 짧은 연결만 달라고 하면(token_access_type=online) 오래가는 연결은 주지 않는다
        if (q.get('code') === 'brief-code' && q.get('code_verifier')) return send(res, 200, { access_token: 'access-app', expires_in: 14400, account_id: 'dbid:test' });
        if (q.get('code') !== 'good-code' || !q.get('code_verifier') || q.has('redirect_uri')) return send(res, 400, { error: 'invalid_grant', error_description: "code doesn't exist or has expired" });
        return send(res, 200, { access_token: 'access-1', refresh_token: state.token, expires_in: 14400, account_id: 'dbid:test' });
      }
      if (q.get('refresh_token') === 'refresh-app' && state.appLost) return send(res, 400, { error: 'invalid_grant' });
      if (q.get('refresh_token') === 'refresh-app') return send(res, 200, { access_token: `access-app ${q.get('client_id')}`, expires_in: 14400 });
      if (q.get('refresh_token') !== state.token) return send(res, 400, { error: 'invalid_grant' });
      // 어느 기기의 요청인지 알아볼 수 있게 앱 키를 붙여 준다
      return send(res, 200, { access_token: state.trace ? `access-1 ${q.get('client_id')}` : 'access-1', expires_in: 14400 });
    }
    // 인터넷이 끊긴 것. before: 닿기 전에, after: 드롭박스는 처리했지만 답을 받지 못했다
    const cut = state.cut?.(url);
    if (cut === 'before') return req.socket.destroy();
    if (cut === 'after') {
      res.writeHead = () => res;
      res.end = () => req.socket.destroy();
    }
    const [, token, who] = (req.headers.authorization ?? '').split(' ');
    // 앱 폴더로 만든 앱의 열쇠면 그 폴더가 맨 위가 된다
    const box = token === 'access-app' ? state.box : '';
    if (box) {
      const end = res.end.bind(res);
      const low = box.toLowerCase();
      const cut = (v) => Array.isArray(v) ? v.map(cut) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (k === 'path_lower' || k === 'path_display') && typeof x === 'string' ? x.slice(low.length) : cut(x)])) : v;
      res.end = (raw) => end(raw && res.getHeader('content-type') === 'application/json' ? Buffer.from(JSON.stringify(cut(JSON.parse(raw)))) : raw);
    }
    if (token !== 'access-1' && !(token === 'access-app' && state.box && !(state.realRevoke && state.appLost))) return err(res, 401, 'expired_access_token/');
    // 느린 인터넷. 파일마다 따로 기다리므로 한꺼번에 여러 개를 청하면 함께 기다린다.
    if (state.delay) await new Promise((r) => setTimeout(r, typeof state.delay === 'function' ? state.delay(url, req.headers['dropbox-api-arg'] ?? '') : state.delay));
    if (state.failNext > 0) {
      state.failNext--;
      return send(res, 429, { error_summary: 'too_many_requests/' }, { 'Retry-After': '0' });
    }
    const note = (r) => state.trace?.(`${who} ${url.split('/').pop()} ${JSON.stringify(arg).slice(0, 300)} → ${r}${cut ? ` (${cut})` : ''}`);
    if (state.trace) {
      const end = res.writeHead.bind(res);
      res.writeHead = (s, h) => (note(s), end(s, h));
    }
    const arg = req.headers['dropbox-api-arg'] ? JSON.parse(req.headers['dropbox-api-arg']) : body.length && url.startsWith('/2/files/') && req.headers['content-type'] === 'application/json' ? JSON.parse(body) : {};
    if (box) {
      folders.add(box.toLowerCase());
      names.set(box.toLowerCase(), box.split('/').pop());
      const deep = (o) => { for (const [k, v] of Object.entries(o ?? {})) if (typeof v === 'object') deep(v); else if (['path', 'from_path', 'to_path'].includes(k) && !/^(id|rev):/.test(v)) o[k] = box + v; };
      deep(arg);
    }

    // 이 요청이 닿기 바로 전에 끼어드는 일
    await state.before?.(url, arg);
    if (url === '/2/auth/token/revoke') {
      state.revoked++;
      if (state.realRevoke && token === 'access-app') state.appLost = true;
      return send(res, 200, null);
    }
    if (url === '/2/files/list_folder' || url === '/2/files/list_folder/continue') {
      // 드롭박스는 쪽을 나눠 받는 사이에 다른 파일이 지워져도 남은 것을 건너뛰지 않는다. 처음의 목록을 두고 잘라 준다
      const turn = (all, kept, skip, end) => {
        const [id, list] = kept ? [Number(kept), lists[Number(kept) - 1]] : [0, all()];
        const next = Number(skip) + state.pageSize;
        const more = list.length > next;
        return send(res, 200, { entries: list.slice(Number(skip), next), cursor: end(more, next, more && !id ? lists.push(list) : id), has_more: more });
      };
      if (arg.recursive === false || arg.cursor?.startsWith('C|')) {
        const [, dir, skip, dead, kept] = arg.cursor ? arg.cursor.split('|') : ['C', arg.path, 0, arg.include_deleted ? 'D' : ''];
        const low = `${dir.toLowerCase()}/`;
        // 안의 파일을 모두 지워도 폴더는 남는다
        if (dir && !exists(dir) && ![...died.keys()].some((k) => k.startsWith(low))) return err(res, 409, 'path/not_found/..');
        const all = () => [...children(dir), ...(dead ? [...died.keys()].filter((k) => k.startsWith(low) && !k.slice(low.length).includes('/')).map((k) => ({ '.tag': 'deleted', name: k.slice(low.length), path_lower: k, path_display: k })) : [])];
        return turn(all, kept, skip, (_, next, id) => `C|${dir}|${next}|${dead}|${id || ''}`);
      }
      const [kind, dir, at, skip, kept] = arg.cursor ? arg.cursor.split('|') : ['P', arg.path, log.length, 0];
      if (!arg.cursor && dir && !exists(dir)) return err(res, 409, 'path/not_found/..');
      if (kind === 'P') {
        return turn(() => [...files.values()].map(entry).filter(under(dir)), kept, skip, (more, next, id) => (more ? `P|${dir}|${at}|${next}|${id}` : `L|${dir}|${at}`));
      }
      if (state.resetCursor) {
        state.resetCursor = false;
        return err(res, 409, 'reset/..');
      }
      return send(res, 200, { entries: log.slice(Number(at)).filter(under(dir)), cursor: `L|${dir}|${log.length}`, has_more: false });
    }
    if (url === '/2/files/get_metadata') {
      const f = arg.path.startsWith('id:') ? [...files.values()].find((x) => x.id === arg.path) : files.get(arg.path.toLowerCase());
      if (f) return send(res, 200, entry(f));
      return arg.path && exists(arg.path) ? send(res, 200, { '.tag': 'folder', id: `id:${arg.path}`, name: arg.path.split('/').pop(), path_lower: arg.path.toLowerCase(), path_display: arg.path }) : err(res, 409, 'path/not_found/..');
    }
    if (url === '/2/files/delete_batch') {
      const entries = arg.entries.map((e) => {
        const cur = files.get(e.path.toLowerCase());
        if (e.parent_rev && cur && cur.rev !== e.parent_rev) return { '.tag': 'failure', failure: { '.tag': 'path_write', path_write: { '.tag': 'conflict' } } };
        return removePath(e.path) ? { '.tag': 'success', metadata: {} } : { '.tag': 'failure', failure: { '.tag': 'path_lookup', path_lookup: { '.tag': 'not_found' } } };
      });
      if (arg.entries.length < 3) return send(res, 200, { '.tag': 'complete', entries });
      jobs.set(`j${jobs.size}`, entries);
      return send(res, 200, { '.tag': 'async_job_id', async_job_id: `j${jobs.size - 1}` });
    }
    if (url === '/2/files/delete_batch/check') return send(res, 200, { '.tag': 'complete', entries: jobs.get(arg.async_job_id) });
    if (url === '/2/files/create_folder_v2') {
      if (exists(arg.path)) return err(res, 409, 'path/conflict/folder/..');
      folders.add(arg.path.toLowerCase());
      names.set(arg.path.toLowerCase(), arg.path.split('/').pop());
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
      names.set(to.toLowerCase(), to.split('/').pop());
      for (const f of inside) put(to + f.path.slice(from.length), f.data, f.id);
      return send(res, 200, { metadata: {} });
    }
    if (url === '/2/files/copy_v2') {
      const f = files.get(arg.from_path.toLowerCase());
      if (!f) return err(res, 409, 'from_lookup/not_found/..');
      put(arg.to_path, f.data);
      return send(res, 200, { metadata: {} });
    }
    if (url === '/2/files/list_revisions') {
      const k = arg.path.toLowerCase();
      const list = [...(files.has(k) ? [files.get(k)] : []), ...(past.get(k) ?? [])];
      if (!list.length || state.expired?.has(k)) return err(res, 409, 'path/not_found/..');
      return send(res, 200, { is_deleted: died.has(k), ...(died.has(k) ? { server_deleted: died.get(k) } : {}), entries: list.slice(0, arg.limit).map(entry), has_more: list.length > arg.limit });
    }
    if (url === '/2/files/restore') {
      const f = [...past.values()].flat().find((x) => x.rev === arg.rev);
      if (!f) return err(res, 409, 'invalid_revision/..');
      return send(res, 200, entry(put(arg.path, f.data)));
    }
    if (url === '/2/files/download') {
      const f = arg.path.startsWith('id:') ? [...files.values()].find((x) => x.id === arg.path) : arg.path.startsWith('rev:') ? (state.noRev ? null : [...files.values(), ...[...past.values()].flat()].find((x) => x.rev === arg.path.slice(4))) : files.get(arg.path.toLowerCase());
      if (!f) return err(res, 409, 'path/not_found/..');
      return send(res, 200, f.data, { 'Dropbox-API-Result': JSON.stringify({ rev: f.rev, size: f.data.length }), 'Content-Type': 'application/octet-stream' });
    }
    if (url === '/2/files/get_preview') {
      const p = state.previews?.[arg.path];
      return p ? send(res, 200, p.data, { 'Content-Type': p.type }) : err(res, 409, 'unsupported_extension/..');
    }
    if (url === '/2/files/upload') {
      let path = arg.path;
      // 이름이 겹치면 드롭박스처럼 뒤에 (1)을 붙인다
      if (arg.autorename) for (let i = 1; files.has(path.toLowerCase()); i++) path = arg.path.replace(/(\.[^./]*)?$/, (x) => ` (${i})${x}`);
      const f = commit(path, arg.mode, body, arg.strict_conflict);
      return f ? send(res, 200, entry(f)) : err(res, 409, 'path/conflict/file/..');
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
          const f = commit(e.commit.path, e.commit.mode, data, e.commit.strict_conflict);
          return f ? { '.tag': 'success', rev: f.rev } : { '.tag': 'failure', failure: { '.tag': 'path', path: { '.tag': 'conflict', conflict: { '.tag': 'file' } } } };
        })
      });
    }
    if (url === '/2/files/delete_v2') {
      const cur = files.get(arg.path.toLowerCase());
      if (arg.parent_rev && cur && cur.rev !== arg.parent_rev) return err(res, 409, 'path_write/conflict/file/..');
      // 판을 적으면 폴더는 지우지 않는다
      if (arg.parent_rev && !cur && exists(arg.path)) return err(res, 409, 'path_write/conflict/folder/..');
      if (!removePath(arg.path)) return err(res, 409, 'path_lookup/not_found/..');
      return send(res, 200, { metadata: {} });
    }
    return err(res, 404, 'unknown');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, files, calls, state, relay, put, move, removePath, reset: () => { for (const m of [relay, files, folders, names, past, died, sessions, jobs]) m.clear(); log.length = calls.length = 0; }, text: (p) => files.get(p.toLowerCase())?.data.toString(), json: (p) => files.has(p) && JSON.parse(files.get(p).data), close: () => server.close() };
}

