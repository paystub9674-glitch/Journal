/** 필요한 기능만 담은 드롭박스 API 클라이언트. 토큰은 이 기기에만 저장된다. */

const API = import.meta.env?.VITE_DBX_API ?? 'https://api.dropboxapi.com';
const CONTENT = import.meta.env?.VITE_DBX_CONTENT ?? 'https://content.dropboxapi.com';

export interface Auth {
  appKey: string;
  refreshToken: string;
  account: string;
}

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

/** 설정하면서 흔히 하는 실수는 무엇을 고치면 되는지 알려준다 */
function explain(status: number, summary: string): string {
  if (summary.includes('invalid_client')) return '앱 키가 맞지 않습니다. 드롭박스 앱의 Settings 탭에서 App key를 다시 복사해 주세요.';
  if (summary.includes('invalid_grant') || summary.includes("code doesn't exist")) return '코드가 맞지 않거나 만료되었습니다. 코드를 다시 받아 주세요.';
  if (summary.includes('missing_scope'))
    return '드롭박스 앱의 권한이 빠져 있습니다. Permissions 탭에서 안내된 권한을 켜고 Submit을 누른 뒤, 연결을 끊고 다시 연결해 주세요.';
  if (summary.includes('insufficient_space')) return '드롭박스 저장 공간이 부족합니다.';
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
export async function beginAuth(appKey: string, back?: string, scope?: string): Promise<{ url: string; verifier: string; state: string }> {
  const { verifier, challenge } = await newProof();
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  return { url: allowUrl(appKey, challenge, { ...(scope && { scope }), ...(back && { redirect_uri: back, state }) }), verifier, state };
}

export async function finishAuth(appKey: string, verifier: string, code: string, back?: string): Promise<Auth & { scope: string }> {
  const r = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code.trim(),
      client_id: appKey,
      code_verifier: verifier,
      ...(back && { redirect_uri: back })
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.refresh_token) throw new DbxError(r.status, j.error_description ?? j.error ?? '연결하지 못했습니다');
  return { appKey, refreshToken: j.refresh_token, account: j.account_id ?? '', scope: j.scope ?? '' };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 헤더에는 ASCII만 쓸 수 있다 */
const headerJson = (v: unknown) =>
  JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export type WriteMode = 'add' | 'overwrite' | { '.tag': 'update'; update: string };

export class Dropbox {
  private token: string | null = null;
  private expires = 0;
  private refreshing: Promise<string> | null = null;

  constructor(readonly auth: Auth) {}

  private async access(): Promise<string> {
    if (this.token && Date.now() < this.expires) return this.token;
    return (this.refreshing ??= (async () => {
      try {
        const r = await fetch(`${API}/oauth2/token`, {
          method: 'POST',
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: this.auth.refreshToken,
            client_id: this.auth.appKey
          })
        });
        const j = await r.json().catch(() => ({}));
        if (r.status === 400 || r.status === 401) throw new AuthLostError(j.error_description ?? '연결이 해지되었습니다');
        if (!r.ok) throw new DbxError(r.status, 'token');
        this.expires = Date.now() + (j.expires_in - 300) * 1000;
        return (this.token = j.access_token as string);
      } finally {
        this.refreshing = null;
      }
    })());
  }

  private async send(url: string, init: { headers: Record<string, string>; body?: BodyInit; signal?: AbortSignal }): Promise<Response> {
    for (let i = 0; ; i++) {
      const token = await this.access();
      const r = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, ...init.headers },
        body: init.body,
        signal: init.signal
      });
      if (r.ok) return r;
      const text = await r.text();
      let summary = text;
      try {
        summary = JSON.parse(text).error_summary ?? text;
      } catch {
        /* 본문이 JSON이 아닌 오류도 있다 */
      }
      if (r.status === 401 && i < 2) {
        this.token = null;
        continue;
      }
      const busy = r.status === 429 || r.status >= 500 || summary.includes('too_many_write_operations');
      if (busy && i < 6) {
        await sleep(Math.max(Number(r.headers.get('Retry-After') ?? 0) * 1000, 500 * 2 ** i));
        continue;
      }
      throw new DbxError(r.status, summary);
    }
  }

  private async rpc<T>(path: string, arg: unknown): Promise<T> {
    const r = await this.send(`${API}/2/${path}`, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(arg)
    });
    return (await r.json()) as T;
  }

  /** 이 기기에 준 접근 권한을 드롭박스 쪽에서 없앤다. 다른 기기의 연결은 그대로다. */
  async revoke(): Promise<void> {
    await this.rpc('auth/token/revoke', null);
  }

  /** cursor가 없으면 폴더 안 전체 목록을 받는다 */
  async list(path: string, cursor: string | null): Promise<{ entries: Entry[]; cursor: string }> {
    type Page = { entries: Entry[]; cursor: string; has_more: boolean };
    let page = cursor
      ? await this.rpc<Page>('files/list_folder/continue', { cursor })
      : await this.rpc<Page>('files/list_folder', { path, recursive: true, include_deleted: false, limit: 2000 });
    const entries = [...page.entries];
    while (page.has_more) {
      page = await this.rpc<Page>('files/list_folder/continue', { cursor: page.cursor });
      entries.push(...page.entries);
    }
    return { entries, cursor: page.cursor };
  }

  /** 폴더 바로 안에 있는 것만. 맨 위 폴더는 빈 글이다. */
  async children(path: string): Promise<Entry[]> {
    type Page = { entries: Entry[]; cursor: string; has_more: boolean };
    let page = await this.rpc<Page>('files/list_folder', { path, recursive: false, include_deleted: false, limit: 2000 });
    const out = [...page.entries];
    while (page.has_more) {
      page = await this.rpc<Page>('files/list_folder/continue', { cursor: page.cursor });
      out.push(...page.entries);
    }
    return out;
  }

  async download(path: string, w: Watch = {}): Promise<{ blob: Blob; rev: string }> {
    const r = await this.send(`${CONTENT}/2/files/download`, { headers: { 'Dropbox-API-Arg': headerJson({ path }) }, signal: w.signal });
    const meta = JSON.parse(r.headers.get('dropbox-api-result') ?? '{}');
    return { blob: await drain(r, w, meta.size ?? 0), rev: meta.rev };
  }

  /** 그 자리에 있던 파일의 지난 판. 지운 것도 읽는다 */
  async past(_path: string, rev: string): Promise<Blob> {
    return (await this.download(`rev:${rev}`)).blob;
  }

  /** 드롭박스가 만들어 주는 미리보기. 문서는 PDF, 표는 HTML로 온다. */
  async preview(path: string, w: Watch = {}): Promise<Blob> {
    const r = await this.send(`${CONTENT}/2/files/get_preview`, { headers: { 'Dropbox-API-Arg': headerJson({ path }) }, signal: w.signal });
    const type = (r.headers.get('content-type') ?? '').split(';')[0];
    return new Blob([await drain(r, w, 0)], { type });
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
    return (await r.json()) as Entry;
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
      return { session_id: (await r.json()).session_id as string, offset: blob.size };
    });
    type Result = { '.tag': 'success'; rev: string } | { '.tag': 'failure'; failure: unknown };
    const res = await this.rpc<{ entries: Result[] }>('files/upload_session/finish_batch_v2', {
      entries: items.map((it, i) => ({
        cursor: cursors[i],
        commit: { path: it.path, mode: it.mode, autorename: false, mute: true, strict_conflict: !!it.strict }
      }))
    });
    return res.entries.map((e) => (e['.tag'] === 'success' ? e.rev : new DbxError(409, JSON.stringify(e.failure))));
  }

  /** 파일이나 폴더 하나의 정보. 경로 대신 고유 번호(id:…)로도 찾는다. */
  meta(path: string): Promise<Entry> {
    return this.rpc<Entry>('files/get_metadata', { path });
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
    type Page = { entries: Entry[]; cursor: string; has_more: boolean };
    let page = await this.rpc<Page>('files/list_folder', { path, recursive: false, include_deleted: true, limit: 2000 });
    const out = [...page.entries];
    while (page.has_more) {
      page = await this.rpc<Page>('files/list_folder/continue', { cursor: page.cursor });
      out.push(...page.entries);
    }
    return out.filter((e) => e['.tag'] === 'deleted');
  }
  /** 파일의 지난 판들. 새것부터. gone: 지운 때 */
  async revisions(path: string, limit = 10): Promise<{ entries: Entry[]; gone: number | null }> {
    const r = await this.rpc<{ is_deleted: boolean; server_deleted?: string; entries: Entry[] }>('files/list_revisions', { path, mode: 'path', limit });
    return { entries: r.entries, gone: r.is_deleted ? Date.parse(r.server_deleted ?? '') || 0 : null };
  }
  /** 지난 판을 이 자리에 되살린다 */
  async restore(path: string, rev: string): Promise<Entry> {
    return this.rpc<Entry>('files/restore', { path, rev });
  }
}

/** 받은 만큼 알리면서 끝까지 받는다 */
async function drain(r: Response, w: Watch, all: number): Promise<Blob> {
  if (!w.on || !r.body) return r.blob();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let n = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    w.on((n += value.length), all);
  }
  return new Blob(parts);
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
