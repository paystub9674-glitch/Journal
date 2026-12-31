import { DbxError, type Entry, type Watch } from './dropbox';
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

export const getUpdate = async (u: Update, w: Watch) => (await online().download(u.path, w)).blob;
