import { contentHash, DbxError, type Entry, type Watch } from './dropbox';
import { HOME, VERSION_FILE } from './home';
import { online } from './store';
import { newer } from './version';

/** 이 앱의 버전 */
export const VERSION = __APP__;
/** 휴대폰에 설치할 새 버전을 넣어 두는 곳 */
const DIR = '/Journal/app';

export interface Update { version: string; path: string; size: number }

/** 폴더에 든 것 가운데 지금 것보다 새로운 가장 새 버전 */
export function newest(list: Entry[], now = VERSION): Update | null {
  let best: Update | null = null;
  for (const e of list) {
    const version = /^journal-(\d+\.\d+\.\d+)\.apk$/i.exec(e.name ?? '')?.[1];
    if (e['.tag'] === 'file' && version && newer(version, best?.version ?? now)) best = { version, path: `${DIR}/${e.name}`, size: e.size ?? 0 };
  }
  return best;
}

export async function findUpdate(): Promise<Update | null> {
  try {
    return newest(await online().children(DIR));
  } catch (e) {
    // 아직 한 번도 넣은 적이 없다
    if (e instanceof DbxError && e.notFound) return null;
    throw e;
  }
}

/** 웹에 게시한 최신 버전. 알 수 없으면 null. 보내는 것은 없고 버전 번호만 받는다. */
export async function published(): Promise<string | null> {
  try {
    const r = await fetch(HOME + VERSION_FILE, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(8000) });
    const v: unknown = r.ok ? ((await r.json()) as { version?: unknown } | null)?.version : null;
    return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** 드롭박스에 설치할 파일이 없을 때 할 말. 게시한 버전과 견주어, 파일이 없는 것을 최신인 줄 알지 않게 한다. */
export function noFile(web: string | null, now = VERSION): string {
  if (!web) return '드롭박스에 새 설치 파일이 없습니다. 게시된 최신 버전은 확인하지 못했습니다';
  return newer(web, now)
    ? `새 버전(${web})이 나왔지만 드롭박스의 Journal / app 폴더에 설치 파일이 아직 없습니다. journal-${web}.apk를 그 폴더에 넣고 다시 눌러 주세요`
    : '최신 버전을 쓰고 있습니다';
}

/** 설치 파일이 아니거나 Journal의 것이 아니다. message를 그대로 보여 준다. */
export class NotApk extends Error {}
/** 설치 파일 안에 든 웹판이 스스로 적어 둔 버전. 받으면서 이름이 바뀐 파일도 알아본다. */
export async function apkVersion(f: Blob): Promise<string> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const INSIDE = `assets/public/${VERSION_FILE}`;
  const names = new Set<string>();
  let made: Uint8Array | undefined;
  try {
    made = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (x) => { names.add(x.name); return x.name === INSIDE && x.originalSize < 1000; } })[INSIDE];
  } catch {
    throw new NotApk('설치 파일이 아니거나, 받다가 끊긴 파일입니다. 대화에서 다시 받아 넣어 주세요');
  }
  if (!names.has('AndroidManifest.xml') || !made) throw new NotApk('Journal의 설치 파일이 아닙니다');
  let v: unknown;
  try { v = (JSON.parse(strFromU8(made)) as { version?: unknown } | null)?.version; } catch { /* 아래에서 알린다 */ }
  if (typeof v !== 'string' || !/^\d+\.\d+\.\d+$/.test(v)) throw new NotApk('설치 파일의 버전을 읽지 못했습니다');
  return v;
}

/** 드롭박스에 든 설치 파일 가운데 가장 새것 */
export const placed = async () => {
  try {
    return newest(await online().children(DIR), '0.0.0');
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return null;
    throw e;
  }
};

/** 설치 파일을 앱이 찾는 이름으로 드롭박스에 넣고, 온전히 올라갔는지 견주어 본다. 다른 파일은 건드리지 않는다. */
export async function putApk(f: Blob, version: string): Promise<'put' | 'same'> {
  const d = online();
  const path = `${DIR}/journal-${version}.apk`;
  const mine = await contentHash(f);
  const there = await d.meta(path).catch((e: unknown) => { if (e instanceof DbxError && e.notFound) return null; throw e; });
  if (there?.content_hash === mine) return 'same';
  // 같은 버전을 다시 만든 것이면 바꾼다. 앞의 것은 드롭박스의 버전 기록에 남는다.
  const e = await d.put(path, f, { mode: 'overwrite' });
  if (e.size !== f.size || (e.content_hash && e.content_hash !== mine)) throw new NotApk('올린 파일이 원래 파일과 다릅니다. 다시 넣어 주세요');
  return 'put';
}

export const getUpdate = async (u: Update, w: Watch) => (await online().download(u.path, w)).blob;
