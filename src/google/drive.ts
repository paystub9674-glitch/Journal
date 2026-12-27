import { API } from './app';
import { backoff, BlockedError, NetError, request, REST, restOf, type Ask, type Reply } from '../core/net';
import { GoogleError } from './error';
import { bearer, renew } from './login';

/* 구글 드라이브에 폴더와 파일을 만든다. 있던 것을 고치거나 지우지 않는다. */
export interface GFile { id: string; name: string; mimeType: string; parents?: string[]; createdTime?: string; modifiedTime?: string; webViewLink?: string; appProperties?: Record<string, string> }
export type NewFile = Omit<GFile, 'id' | 'webViewLink'> & { description?: string; starred?: boolean; appProperties: Record<string, string> };

export const FOLDER = 'application/vnd.google-apps.folder';
export const GDOC = 'application/vnd.google-apps.document';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FIELDS = 'id,name,mimeType,parents,createdTime,modifiedTime,webViewLink,appProperties';
const FILES = `${API}/drive/v3/files`;
const UPLOAD = `${API}/upload/drive/v3/files`;
const TRIES = 6;
/** 이보다 크면 나눠 올린다. 구글이 정한 단위(256KB)의 배수 */
const PART = 8 * 1024 * 1024;
/** 정보와 함께 한 번에 보낼 수 있는 크기 */
const WHOLE = 5 * 1000 * 1000;

/** soft: 하던 요청만 마치고 멈춘다. hard: 하던 요청도 끊는다. */
export interface Stop { soft: AbortSignal; hard: AbortSignal }
const sleep = (ms: number, { soft }: Stop) =>
  new Promise<void>((ok, no) => {
    const end = () => { clearTimeout(t); no(soft.reason as Error); };
    const t = setTimeout(() => { soft.removeEventListener('abort', end); ok(); }, ms);
    soft.addEventListener('abort', end, { once: true });
  });
const pause = (i: number, stop: Stop, rest = 0) => sleep(Math.max(rest, backoff(i)), stop);

async function explain(r: Reply): Promise<GoogleError & { slow?: boolean }> {
  const j = (await r.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] } } | null;
  const why = j?.error?.errors?.[0]?.reason ?? j?.error?.details?.find((d) => d.reason)?.reason ?? '';
  const of = (kind: ConstructorParameters<typeof GoogleError>[0], m: string) => new GoogleError(kind, m, r.status);
  if (r.status === 429 || /^(user)?rateLimitExceeded$/i.test(why)) return Object.assign(of('limit', '구글이 잠시 쉬었다가 하라고 합니다. 조금 뒤에 이어서 해 주세요'), { slow: true });
  if (r.status === 401 || why === 'insufficientPermissions' || why === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') return of('login', '구글 로그인이 끝났습니다. 다시 로그인하면 이어서 합니다');
  if (why === 'storageQuotaExceeded') return of('full', '구글 드라이브의 저장 공간이 가득 찼습니다. 공간을 비우거나 늘린 다음 이어서 해 주세요');
  if (/accessNotConfigured|SERVICE_DISABLED/.test(why)) return of('setup', '구글 클라우드에서 Google Drive API가 켜져 있지 않습니다. 켠 다음 몇 분 뒤에 이어서 해 주세요');
  if (/dailyLimitExceeded/.test(why)) return of('limit', '구글이 정한 하루 한도를 넘었습니다. 내일 이어서 해 주세요');
  if (r.status >= 500) return of('net', '구글 드라이브가 답하지 않습니다. 조금 뒤에 이어서 해 주세요');
  return of('bad', `구글 드라이브가 받지 않았습니다 (${r.status}${why && ` ${why}`})${j?.error?.message ? `: ${j.error.message.slice(0, 160)}` : ''}`);
}

/** @param once 다시 보내면 두 번 만들어질 수 있는 요청. 구글이 받았는지 모르는 채로 끊기면 다시 보내지 않는다. */
async function ask(url: string, init: Omit<Ask, 'signal' | 'headers'> & { headers?: Record<string, string> }, stop: Stop, once = false): Promise<Reply> {
  let renewed = false;
  for (let i = 0; ; i++) {
    stop.soft.throwIfAborted();
    const token = await bearer();
    let r: Reply | null = null;
    try {
      r = await request(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, signal: stop.hard, cache: 'no-store', credentials: 'omit' });
    } catch (e) {
      if (stop.hard.aborted) throw e;
    }
    // 308: 나눠 올리는 파일의 다음 조각을 기다린다
    if (r && (r.ok || r.status === 308)) return r;
    const e = r ? await explain(r) : Object.assign(new GoogleError('net', '인터넷 연결이 끊겼습니다. 연결되면 이어서 합니다'), { slow: false });
    if (r?.status === 401 && !renewed) {
      renewed = true;
      await renew(token);
      continue;
    }
    const rest = restOf(r?.headers.get('Retry-After'));
    if (i >= TRIES || rest > REST || !(e.slow || (e.kind === 'net' && !once))) throw e;
    await pause(i, stop, rest);
  }
}

/** 답의 본문을 읽는다. 받다가 끊기거나 엉뚱한 것이 오면 끊긴 것으로 다룬다. */
const read = <T>(r: Reply): Promise<T> =>
  r.json<T>().catch((e) => { throw e instanceof NetError || e instanceof BlockedError ? new GoogleError('net', e instanceof BlockedError ? e.message : '인터넷 연결이 끊겼습니다. 연결되면 이어서 합니다') : e; });
const made = async (r: Reply): Promise<GFile> => {
  const f = await read<GFile | null>(r);
  if (typeof f?.id !== 'string') throw new GoogleError('net', '구글 드라이브가 알 수 없는 답을 보냈습니다. 조금 뒤에 이어서 해 주세요');
  return f;
};

const quote = (s: string) => `'${s.replace(/[\\']/g, '\\$&')}'`;
const has = (key: string, value: string) => `appProperties has { key=${quote(key)} and value=${quote(value)} }`;

/** Journal이 만들어 둔 것들. 휴지통에 있는 것은 뺀다. */
export async function mine(props: Record<string, string>, stop: Stop): Promise<GFile[]> {
  const out: GFile[] = [];
  let page = '';
  do {
    const q = new URLSearchParams({ q: [...Object.entries(props).map(([k, v]) => has(k, v)), 'trashed=false'].join(' and '), pageSize: '1000', fields: `nextPageToken,files(${FIELDS})`, spaces: 'drive', ...(page ? { pageToken: page } : {}) });
    const j = await read<{ files?: GFile[]; nextPageToken?: string }>(await ask(`${FILES}?${q}`, {}, stop));
    out.push(...(j.files ?? []));
    page = j.nextPageToken ?? '';
  } while (page);
  return out;
}

export async function about(stop: Stop): Promise<{ who: string; /** 남은 공간(바이트). 끝이 없으면 null */ free: number | null }> {
  const j = await read<{ user?: { emailAddress?: string }; storageQuota?: { limit?: string; usage?: string } }>(await ask(`${API}/drive/v3/about?fields=user(emailAddress),storageQuota(limit,usage)`, {}, stop));
  const { limit, usage } = j.storageQuota ?? {};
  return { who: j.user?.emailAddress ?? '', free: limit ? Math.max(0, Number(limit) - Number(usage ?? 0)) : null };
}

async function send(meta: NewFile, body: Blob | null, stop: Stop): Promise<GFile> {
  const json = { 'Content-Type': 'application/json; charset=UTF-8' };
  if (!body) return made(await ask(`${FILES}?fields=${FIELDS}`, { method: 'POST', headers: json, body: JSON.stringify(meta) }, stop, true));
  const type = body.type || 'application/octet-stream';
  if (body.size <= WHOLE) {
    const edge = `journal${crypto.randomUUID()}`;
    const whole = new Blob([`--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${edge}\r\nContent-Type: ${type}\r\n\r\n`, body, `\r\n--${edge}--`]);
    return made(await ask(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${edge}` }, body: whole }, stop, true));
  }
  const start = await ask(`${UPLOAD}?uploadType=resumable&fields=${FIELDS}`, { method: 'POST', headers: { ...json, 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(body.size) }, body: JSON.stringify(meta) }, stop);
  const to = start.headers.get('Location');
  if (!to?.startsWith(`${UPLOAD}?`)) throw new GoogleError('net', '구글 드라이브가 큰 파일을 받을 자리를 주지 않았습니다');
  for (let at = 0; ; ) {
    const end = Math.min(body.size, at + PART);
    const r = await ask(to, { method: 'PUT', headers: { 'Content-Range': `bytes ${at}-${end - 1}/${body.size}` }, body: body.slice(at, end) }, stop);
    if (r.status !== 308) return made(r);
    const got = /-(\d+)$/.exec(r.headers.get('Range') ?? '');
    at = got ? Number(got[1]) + 1 : end;
    if (at >= body.size) throw new GoogleError('net', '구글 드라이브가 파일을 다 받지 못했습니다');
  }
}

/** 새로 만든다. 답을 받지 못하고 끊겼으면 만들어졌는지 찾아보고, 없을 때만 다시 보낸다. */
export async function create(meta: NewFile, body: Blob | null, stop: Stop): Promise<GFile> {
  for (let i = 0; ; i++) {
    try {
      return await send(meta, body, stop);
    } catch (e) {
      if (!(e instanceof GoogleError) || e.kind !== 'net' || i >= TRIES) throw e;
      await pause(i, stop);
      const had = (await mine(meta.appProperties, stop))[0];
      if (had) return had;
    }
  }
}

/** 구글 문서로 바꾸는 동안 고친 때가 오늘로 바뀌었으면 되돌린다 */
export async function setTime(f: GFile, modified: string, stop: Stop) {
  if (Math.abs(Date.parse(f.modifiedTime ?? '') - Date.parse(modified)) < 1000) return;
  (await ask(`${FILES}/${f.id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modifiedTime: modified }) }, stop)).drop();
}
/** 두 번 만들어진 것을 드라이브의 휴지통으로 보낸다 */
export const discard = async (f: GFile, stop: Stop) => (await ask(`${FILES}/${f.id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }, stop)).drop();
export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
export const fileUrl = (f: GFile) => f.webViewLink ?? `https://drive.google.com/file/d/${encodeURIComponent(f.id)}/view`;
