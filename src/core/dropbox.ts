/** 필요한 기능만 담은 드롭박스 API 클라이언트. 토큰은 이 기기에만 저장된다. */
import { again, backoff, BlockedError, looksHtml, NetError, request, REST, restOf, sleep, type Reply } from './net';

const API = import.meta.env?.VITE_DBX_API ?? 'https://api.dropboxapi.com';
const CONTENT = import.meta.env?.VITE_DBX_CONTENT ?? 'https://content.dropboxapi.com';

export interface Auth {
  appKey: string;
  /** 빈 글이면 pass로만 쓴다 */
  refreshToken: string;
  account: string;
  /** 1차 로그인한 화면(room/)에는 몇 시간 뒤에 끝나는 연결만 건넨다. 새것을 건네받아야 이어진다 */
  pass?: Pass;
}
/** 드롭박스가 내어 주는 짧은 연결 */
export interface Pass { token: string; until: number }

export interface Entry {
  '.tag': 'file' | 'folder' | 'deleted';
  path_lower: string;
  path_display?: string;
  rev?: string;
  /** 내용이 같은지 견주는 값 */
  content_hash?: string;
  id?: string;
  name?: string;
  size?: number;
  /** 드롭박스에 마지막으로 올라온 때 */
  server_modified?: string;
}
/** 받거나 올리는 동안 알릴 것 */
export interface Watch {
  signal?: AbortSignal;
  /** 지금까지 받은 양. all은 모르면 0 */
  on?: (done: number, all: number) => void;
}

/** 답은 왔지만 있어야 할 것이 없다 */
const ODD = 'odd_answer';
const odd = () => new DbxError(0, ODD);

/** 설정하면서 흔히 하는 실수는 무엇을 고치면 되는지 알려준다 */
function explain(status: number, summary: string): string {
  if (summary.includes('invalid_client')) return '앱 키가 맞지 않습니다. 드롭박스 앱의 Settings 탭에서 App key를 다시 복사해 주세요.';
  if (summary.includes('invalid_grant') || summary.includes("code doesn't exist")) return '코드가 맞지 않거나 만료되었습니다. 코드를 다시 받아 주세요.';
  if (summary.includes('missing_scope'))
    return '드롭박스 앱의 권한이 빠져 있습니다. Permissions 탭에서 안내된 권한을 켜고 Submit을 누른 뒤, 연결을 끊고 다시 연결해 주세요.';
  if (summary.includes('insufficient_space')) return '드롭박스 저장 공간이 부족합니다.';
  if (summary === ODD) return '드롭박스가 알 수 없는 답을 보냈습니다. 조금 뒤에 다시 합니다';
  if (status === 429) return '드롭박스가 잠시 쉬었다가 하라고 합니다. 조금 뒤에 이어서 합니다';
  if (status >= 500) return `드롭박스에 잠시 문제가 있습니다. 조금 뒤에 다시 합니다 (${status})`;
  return `드롭박스 오류 ${status}: ${summary}`;
}

export class DbxError extends Error {
  constructor(
    readonly status: number,
    readonly summary: string
  ) {
    super(explain(status, summary));
  }
  get conflict() {
    return this.status === 409 && this.summary.includes('conflict');
  }
  get notFound() {
    return this.status === 409 && this.summary.includes('not_found');
  }
  get reset() {
    return this.status === 409 && this.summary.startsWith('reset');
  }
}

/** 드롭박스 연결이 해지되어 다시 연결해야 하는 상태 */
export class AuthLostError extends Error {}

const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 코드를 청한 쪽만 그 코드를 쓸 수 있게 하는 한 쌍. challenge는 드롭박스에 알리고, verifier는 코드를 쓸 때 낸다. */
export async function newProof(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  return { verifier, challenge: b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))) };
}
/** 드롭박스의 허용 화면 */
export const allowUrl = (appKey: string, challenge: string, more: Record<string, string> = {}) =>
  `https://www.dropbox.com/oauth2/authorize?${new URLSearchParams({ client_id: appKey, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', ...more })}`;
/** @param back 로그인한 뒤 돌아올 주소. 없으면 드롭박스 화면에 코드가 나온다. */
/** @param scope 정하면 앱이 가진 권한 가운데 이것만 받는다 */
export async function beginAuth(appKey: string, back?: string, scope?: string, mark = ''): Promise<{ url: string; verifier: string; state: string }> {
  const { verifier, challenge } = await newProof();
  const state = mark + b64url(crypto.getRandomValues(new Uint8Array(24)));
  return { url: allowUrl(appKey, challenge, { ...(scope && { scope }), ...(back && { redirect_uri: back, state }) }), verifier, state };
}

/** 코드를 연결로 바꾼다 */
async function trade(appKey: string, verifier: string, code: string, back?: string): Promise<Token> {
  const r = await request(`${API}/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code.trim(),
      client_id: appKey,
      code_verifier: verifier,
      ...(back && { redirect_uri: back })
    })
  });
  const j = tokenOf(await r.json());
  if (!r.ok) throw new DbxError(r.status, j.error_description ?? j.error ?? '연결하지 못했습니다');
  return j;
}
export async function finishAuth(appKey: string, verifier: string, code: string, back?: string): Promise<Auth & { scope: string }> {
  const j = await trade(appKey, verifier, code, back);
  if (!j.refresh_token) throw new DbxError(200, '연결하지 못했습니다');
  return { appKey, refreshToken: j.refresh_token, account: j.account_id ?? '', scope: j.scope ?? '' };
}
/** 로그인하려는 화면이 휴대폰에 나온 코드로 잠깐 쓸 연결을 받는다. 오래가는 연결이 함께 와도 쓰지 않는다 */
export async function finishBrief(appKey: string, verifier: string, code: string): Promise<Auth> {
  const j = await trade(appKey, verifier, code);
  if (!j.access_token) throw new DbxError(200, '연결하지 못했습니다');
  return { appKey, refreshToken: '', account: '', pass: { token: j.access_token, until: Date.now() + (j.expires_in ?? 600) * 1000 } };
}
type Token = Partial<Record<'access_token' | 'refresh_token' | 'account_id' | 'scope' | 'error' | 'error_description', string>> & { expires_in?: number };
/** 받은 것에서 모양이 맞는 것만 남긴다 */
const tokenOf = (j: unknown): Token =>
  Object.fromEntries(Object.entries(j && typeof j === 'object' ? j : {}).filter(([k, v]) => typeof v === (k === 'expires_in' ? 'number' : 'string')));

/** 헤더에는 ASCII만 쓸 수 있다 */
const headerJson = (v: unknown) =>
  JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export type WriteMode = 'add' | 'overwrite' | { '.tag': 'update'; update: string };

type Page = { entries: Entry[]; cursor: string; has_more: boolean };
/** 목록 한 쪽의 모양을 살핀다. 경로가 없는 것은 다룰 수 없어 뺀다. */
function pageOf(p: Page | null): Page {
  if (!p || !Array.isArray(p.entries) || typeof p.cursor !== 'string') throw odd();
  return { ...p, entries: p.entries.filter((e) => typeof e?.path_lower === 'string') };
}
const entryOf = (e: Entry | null): Entry => {
  if (typeof e?.rev !== 'string') throw odd();
  return e;
};

export class Dropbox {
  /** 드롭박스가 이때까지 쉬라고 했다 */
  private until = 0;
  private token: string | null = null;
  private expires = 0;
  private refreshing: Promise<string> | null = null;

  constructor(readonly auth: Auth) {
    if (auth.pass) this.renew(auth.pass);
  }

  /** 건네받은 짧은 연결을 쓴다. 더 일찍 끝나는 것이면 지금 것을 계속 쓴다 */
  renew(p: Pass) {
    if (!this.token || p.until > this.expires) [this.token, this.expires] = [p.token, p.until];
  }
  /** 짧은 연결로만 쓰고 있으면 그것이 끝나는 때 */
  get ends(): number | null {
    return this.auth.refreshToken ? null : this.token ? this.expires : 0;
  }
  /** 다른 기기에 건넬 짧은 연결을 새로 받는다 */
  async lend(): Promise<Pass> {
    this.token = null;
    const token = await this.access();
    return { token, until: this.expires };
  }

  private async access(): Promise<string> {
    if (this.token && Date.now() < this.expires) return this.token;
    if (!this.auth.refreshToken) throw new AuthLostError('드롭박스 연결 시간이 끝났습니다');
    return (this.refreshing ??= (async () => {
      try {
        const { r, j } = await again(async () => {
          const r = await request(`${API}/oauth2/token`, {
            method: 'POST',
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              refresh_token: this.auth.refreshToken,
              client_id: this.auth.appKey
            })
          });
          // 막는 화면이 400으로 와도 로그인이 끝난 것으로 여기지 않는다. 드롭박스의 답이 아니면 여기서 BlockedError가 난다.
          return { r, j: r.status >= 500 ? {} : tokenOf(await r.json()) };
        });
        if ((r.status === 400 || r.status === 401) && j.error) throw new AuthLostError(j.error_description ?? '연결이 해지되었습니다');
        if (!r.ok) throw new DbxError(r.status, 'token');
        if (!j.access_token) throw odd();
        this.expires = Date.now() + ((j.expires_in ?? 3600) - 300) * 1000;
        return (this.token = j.access_token);
      } finally {
        this.refreshing = null;
      }
    })());
  }

  private async send(url: string, init: { headers: Record<string, string>; body?: BodyInit; signal?: AbortSignal }): Promise<Reply> {
    for (let i = 0; ; i++) {
      if (Date.now() < this.until) throw new DbxError(429, 'too_many_requests');
      const token = await this.access();
      const r = await request(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, ...init.headers },
        body: init.body,
        signal: init.signal
      });
      if (r.ok) return r;
      const text = await r.text();
      let summary = text.slice(0, 500);
      try {
        const s: unknown = (JSON.parse(text) as { error_summary?: unknown } | null)?.error_summary;
        if (typeof s === 'string') summary = s;
      } catch {
        /* 본문이 JSON이 아닌 오류도 있다 */
      }
      if (r.status === 401 && i < 2) {
        this.token = null;
        continue;
      }
      const busy = r.status === 429 || r.status >= 500 || summary.includes('too_many_write_operations');
      const rest = busy ? restOf(r.headers.get('Retry-After')) : 0;
      // 오래 쉬라고 하면 그때까지는 묻지도 않는다. 동기화는 몇십 초마다 다시 하므로 때가 되면 저절로 이어진다.
      if (rest > REST) this.until = Date.now() + rest;
      else if (busy && i < 6) {
        await sleep(Math.max(rest, backoff(i)), init.signal);
        continue;
      }
      if (r.status < 500 && looksHtml(text)) throw new BlockedError('드롭박스', r.status);
      throw new DbxError(r.status, summary);
    }
  }

  private async rpc<T>(path: string, arg: unknown): Promise<T> {
    const r = await this.send(`${API}/2/${path}`, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(arg)
    });
    return r.json<T>();
  }
  /** 읽기만 하는 요청. 끊기면 그 자리에서 몇 번 다시 한다. 고치는 요청은 되었는지 알 수 없어 다음 동기화가 견주어 보고 한다. */
  private look = <T>(path: string, arg: unknown) => again(() => this.rpc<T>(path, arg));
  /** 끝까지 넘겨 받은 목록 */
  private async pages(arg: Record<string, unknown> | string): Promise<{ entries: Entry[]; cursor: string }> {
    const next = async (cursor: string) => pageOf(await this.look<Page>('files/list_folder/continue', { cursor }));
    let page = typeof arg === 'string' ? await next(arg) : pageOf(await this.look<Page>('files/list_folder', { ...arg, limit: 2000 }));
    const entries = [...page.entries];
    while (page.has_more) {
      const more = await next(page.cursor);
      // 나아가지 않으면 끝나지 않는다
      if (more.has_more && more.cursor === page.cursor && !more.entries.length) throw odd();
      page = more;
      for (const e of page.entries) entries.push(e);
    }
    return { entries, cursor: page.cursor };
  }

  /** 이 기기에 준 접근 권한을 드롭박스 쪽에서 없앤다. 다른 기기의 연결은 그대로다. */
  async revoke(): Promise<void> {
    await this.rpc('auth/token/revoke', null);
  }

  /** cursor가 없으면 폴더 안 전체 목록을 받는다 */
  list(path: string, cursor: string | null): Promise<{ entries: Entry[]; cursor: string }> {
    return this.pages(cursor || { path, recursive: true, include_deleted: false });
  }

  /** 폴더 바로 안에 있는 것만. 맨 위 폴더는 빈 글이다. */
  async children(path: string): Promise<Entry[]> {
    return (await this.pages({ path, recursive: false, include_deleted: false })).entries;
  }

  async download(path: string, w: Watch = {}): Promise<{ blob: Blob; rev: string }> {
    return again(async () => {
      const r = await this.send(`${CONTENT}/2/files/download`, { headers: { 'Dropbox-API-Arg': headerJson({ path }) }, signal: w.signal });
      const meta = metaOf(r);
      // 드롭박스가 보냈다는 표시가 없으면 파일이 아니라 다른 곳이 대신 보낸 화면이다. 메모로 저장하면 안 된다.
      if (!meta) { r.drop(); throw new BlockedError('드롭박스', r.status); }
      const blob = await r.blob(w.on && ((n) => w.on!(n, meta.size ?? 0)));
      if (typeof meta.size === 'number' && meta.size !== blob.size) throw new NetError('cut');
      return { blob, rev: meta.rev! };
    }, 2, w.signal);
  }

  /** 그 자리에 있던 파일의 지난 판. 지운 것도 읽는다 */
  async past(_path: string, rev: string): Promise<Blob> {
    return (await this.download(`rev:${rev}`)).blob;
  }

  /** 드롭박스가 만들어 주는 미리보기. 문서는 PDF, 표는 HTML로 온다. */
  async preview(path: string, w: Watch = {}): Promise<Blob> {
    return again(async () => (await this.send(`${CONTENT}/2/files/get_preview`, { headers: { 'Dropbox-API-Arg': headerJson({ path }) }, signal: w.signal })).blob(w.on && ((n) => w.on!(n, 0))), 2, w.signal);
  }

  /** strict: 원본이 옮겨졌거나 지워졌으면 새로 만들지 않고 충돌로 알린다 */
  async upload(path: string, body: Blob | string, mode: WriteMode, strict = false): Promise<string> {
    return (await this.put(path, body, { mode, strict })).rev!;
  }

  /** @param o.rename 같은 이름이 있으면 덮어쓰지 않고 이름 뒤에 (1)을 붙인다 */
  async put(path: string, body: Blob | string, o: { mode: WriteMode; strict?: boolean; rename?: boolean }): Promise<Entry> {
    const r = await this.send(`${CONTENT}/2/files/upload`, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': headerJson({ path, mode: o.mode, autorename: !!o.rename, mute: true, strict_conflict: !!o.strict })
      },
      body: typeof body === 'string' ? new Blob([body]) : body
    });
    return entryOf(await r.json<Entry>());
  }

  /** 화면이 닫히는 중에 답을 기다리지 않고 작은 파일 하나를 올린다. 브라우저가 창을 닫은 뒤에도 마저 보낸다. */
  parting(path: string, body: string | Uint8Array<ArrayBuffer>, mode: WriteMode) {
    if (!this.token || Date.now() >= this.expires) return;
    void fetch(`${CONTENT}/2/files/upload`, {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson({ path, mode, autorename: false, mute: true }) },
      body
    }).catch(() => {});
  }

  /** 여러 파일을 한 번에 저장한다. 킵에서 옮겨온 메모 수백 개를 올릴 때 쓴다. */
  async uploadMany(items: { path: string; body: string | Blob; mode: WriteMode; strict?: boolean }[]): Promise<(string | DbxError)[]> {
    const cursors = await pool(items, 6, async (it) => {
      const blob = new Blob([it.body]);
      const r = await this.send(`${CONTENT}/2/files/upload_session/start`, {
        headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson({ close: true }) },
        body: blob
      });
      const { session_id } = await r.json<{ session_id?: string }>();
      if (typeof session_id !== 'string') throw odd();
      return { session_id, offset: blob.size };
    });
    type Result = { '.tag': 'success'; rev: string } | { '.tag': 'failure'; failure: unknown };
    const res = await this.rpc<{ entries: Result[] }>('files/upload_session/finish_batch_v2', {
      entries: items.map((it, i) => ({
        cursor: cursors[i],
        commit: { path: it.path, mode: it.mode, autorename: false, mute: true, strict_conflict: !!it.strict }
      }))
    });
    if (!Array.isArray(res?.entries) || res.entries.length !== items.length) throw odd();
    return res.entries.map((e) => (e['.tag'] === 'success' ? e.rev : new DbxError(409, JSON.stringify(e.failure))));
  }

  /** 파일이나 폴더 하나의 정보. 경로 대신 고유 번호(id:…)로도 찾는다. */
  meta(path: string): Promise<Entry> {
    return this.look<Entry>('files/get_metadata', { path });
  }

  /** @returns 이미 있었으면 false */
  async createFolder(path: string): Promise<boolean> {
    try {
      await this.rpc('files/create_folder_v2', { path, autorename: false });
      return true;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      return false;
    }
  }

  /** @returns none: 옮길 것이 없다, both: 옮길 자리에 이미 같은 이름이 있다 */
  async move(from: string, to: string): Promise<'moved' | 'none' | 'both'> {
    try {
      await this.rpc('files/move_v2', { from_path: from, to_path: to, autorename: false });
      return 'moved';
    } catch (e) {
      if (e instanceof DbxError && e.notFound) return 'none';
      if (e instanceof DbxError && e.conflict) return 'both';
      throw e;
    }
  }

  async copy(from: string, to: string): Promise<void> {
    await this.rpc('files/copy_v2', { from_path: from, to_path: to, autorename: true });
  }

  /** @returns 이미 없었으면 false */
  async remove(path: string): Promise<boolean> {
    try {
      await this.rpc('files/delete_v2', { path });
      return true;
    } catch (e) {
      if (!(e instanceof DbxError && e.notFound)) throw e;
      return false;
    }
  }
  /** 파일이 이 판일 때만 지운다. changed: 그 사이 다른 기기가 고쳤다 */
  async removeAt(path: string, rev: string): Promise<'done' | 'none' | 'changed'> {
    try {
      await this.rpc('files/delete_v2', { path, parent_rev: rev });
      return 'done';
    } catch (e) {
      if (e instanceof DbxError && e.notFound) return 'none';
      if (e instanceof DbxError && e.conflict) return 'changed';
      throw e;
    }
  }

  /** 여러 파일을 한꺼번에 지운다. 적은 판이 아닌 것은 지우지 않는다. @returns 이제 없는 것이면 true */
  async removeMany(items: { path: string; rev: string }[]): Promise<boolean[]> {
    const out: boolean[] = [];
    type One = { '.tag': 'success' | 'failure'; failure?: unknown };
    type Job = { '.tag': 'complete' | 'async_job_id' | 'in_progress' | 'failed' | 'other'; async_job_id?: string; entries?: One[] };
    for (let i = 0; i < items.length; i += 500) {
      const part = items.slice(i, i + 500);
      let j = await this.rpc<Job>('files/delete_batch', { entries: part.map((x) => ({ path: x.path, parent_rev: x.rev })) });
      const id = j.async_job_id;
      for (let k = 0; id && (j['.tag'] === 'async_job_id' || j['.tag'] === 'in_progress') && k < 300; k++) {
        await sleep(Math.min(2000, 300 + k * 100));
        j = await this.rpc<Job>('files/delete_batch/check', { async_job_id: id });
      }
      // 끝내지 못했으면 다음에 다시 본다
      out.push(...part.map((_, k) => j.entries?.[k]?.['.tag'] === 'success' || JSON.stringify(j.entries?.[k]?.failure ?? '').includes('not_found')));
    }
    return out;
  }

  /** 폴더 바로 안에서 지운 파일들. 드롭박스가 지운 파일을 남겨 두는 동안만 되살릴 수 있다. */
  async deleted(path: string): Promise<Entry[]> {
    return (await this.pages({ path, recursive: false, include_deleted: true })).entries.filter((e) => e['.tag'] === 'deleted');
  }
  /** 파일의 지난 판들. 새것부터. gone: 지운 때 */
  async revisions(path: string, limit = 10): Promise<{ entries: Entry[]; gone: number | null }> {
    const r = await this.look<{ is_deleted: boolean; server_deleted?: string; entries: Entry[] }>('files/list_revisions', { path, mode: 'path', limit });
    if (!Array.isArray(r?.entries)) throw odd();
    return { entries: r.entries, gone: r.is_deleted ? Date.parse(r.server_deleted ?? '') || 0 : null };
  }
  /** 지난 판을 이 자리에 되살린다 */
  async restore(path: string, rev: string): Promise<Entry> {
    return this.rpc<Entry>('files/restore', { path, rev });
  }
}

/** 받은 파일의 정보. 드롭박스가 보낸 것이 아니면 null */
function metaOf(r: Reply): { rev?: string; size?: number } | null {
  try {
    const m = JSON.parse(r.headers.get('dropbox-api-result') ?? 'null') as { rev?: string; size?: number } | null;
    return typeof m?.rev === 'string' ? m : null;
  } catch {
    return null;
  }
}

/** 드롭박스가 파일마다 알려 주는 content_hash와 같은 값. 4MB씩 끊어 구한 값을 이어 다시 구한다. */
export async function contentHash(b: Blob): Promise<string> {
  const SIZE = 4 * 1024 * 1024;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < b.size; i += SIZE) parts.push(new Uint8Array(await crypto.subtle.digest('SHA-256', await b.slice(i, i + SIZE).arrayBuffer())));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** 동시에 n개씩 처리하고 결과는 원래 순서로 돌려준다 */
export async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    })
  );
  return out;
}
