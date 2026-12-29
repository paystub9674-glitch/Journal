import { DbxError, type Entry, type Watch } from './dropbox';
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

export const getUpdate = async (u: Update, w: Watch) => (await online().download(u.path, w)).blob;
