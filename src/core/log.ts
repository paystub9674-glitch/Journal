import { Capacitor } from '@capacitor/core';
import { kvGet, kvSet, kvUpdate } from './db';
import type { Dropbox } from './dropbox';
import { deviceId } from './hand';
import type { Note } from './model';
import { fixLog, readJson } from './shape';

/*
 * 메모 기록. 언제 어느 기기에서 왜 바꾸거나 지웠는지를 기기마다 파일 하나(/Journal/log/{기기}.json)에 90일 동안 적는다.
 * 글은 적지 않고 제목만 적는다. 다른 기기의 기록은 화면을 열 때 받는다.
 */
export type What = 'new' | 'edit' | 'trash' | 'back' | 'erase' | 'gone' | 'kept' | 'copy' | 'move' | 'lock' | 'claude' | 'bad';
export interface Line {
  at: number;
  id: string;
  what: What;
  title: string;
  /** 까닭이나 자세한 것 */
  why?: string;
}
export interface Log {
  device: string;
  name: string;
  list: Line[];
  /** 이 기기의 Journal 버전. 8.0까지는 적지 않았다 */
  app?: string;
  /** 마지막으로 적은 때 */
  seen?: number;
  /** Wi-Fi에 연결되면 올리려고 기다리는 첨부. 상주 기기가 없어진 파일로 보지 않게 한다 */
  waits?: string[];
}
interface LogRec {
  list: Line[];
  dirty: boolean;
  /** 마지막으로 올린 때 */
  sent: number;
  /** 바로 올릴 것이 있다 */
  now: boolean;
  /** 마지막으로 올릴 때의 버전 */
  app?: string;
  waits?: string[];
}
const APP = typeof __APP__ === 'undefined' ? '' : __APP__;
/** 바뀐 것이 없어도 이만큼 지나면 아직 쓰는 기기라고 알린다 */
const ALIVE = 7 * 86_400_000;
export const LOGS = '/journal/log';
const DAYS = 90;
const MOST = 3000;
/** 이 안에 이어서 고친 것은 한 번으로 적는다 */
const SESSION = 15 * 60_000;
const GAP = 10 * 60_000;
/** 메모가 없어지거나 갈라지는 일은 바로 올린다 */
const URGENT = new Set<What>(['trash', 'erase', 'gone', 'kept', 'copy', 'bad']);

const none = (): LogRec => ({ list: [], dirty: false, sent: 0, now: false });
const short = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);
const titleOf = (n: Pick<Note, 'title' | 'text' | 'locked'>) => short(n.title.trim() || (n.locked ? '' : (n.text.trim().split('\n')[0] ?? '')) || '제목 없음');

export async function log(what: What, notes: Pick<Note, 'id' | 'title' | 'text' | 'locked'>[], why?: string): Promise<void> {
  if (!notes.length) return;
  const at = Date.now();
  await kvUpdate<LogRec>('log', none(), (r) => {
    const recent = r.list.slice(-60);
    const add = notes
      .filter((n) => what !== 'edit' || !!why || !recent.some((l) => l.id === n.id && (l.what === 'edit' || l.what === 'new') && at - l.at < SESSION))
      .map((n): Line => ({ at, id: n.id, what, title: titleOf(n), ...(why ? { why } : {}) }));
    if (!add.length) return r;
    return { ...r, list: [...r.list, ...add].filter((l) => at - l.at < DAYS * 86_400_000).slice(-MOST), dirty: true, now: r.now || URGENT.has(what) };
  });
}

/* ---------- 기기 이름 ---------- */
const NAME = 'deviceName';
/** 정하지 않았으면 쓰는 이름 */
export function guessName(ua = globalThis.navigator?.userAgent ?? '', app = Capacitor.isNativePlatform()): string {
  const model = /Android [^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(ua)?.[1];
  if (/Android/.test(ua)) return `${/Mobile/.test(ua) ? '휴대폰' : '태블릿'}${model && model !== 'K' && model !== 'wv' ? ` ${model}` : ''}${app ? '' : ' 웹'}`;
  const os = /Windows/.test(ua) ? '윈도우 PC' : /Mac OS/.test(ua) ? '맥' : /Linux/.test(ua) ? '리눅스 PC' : '기기';
  const web = /Edg\//.test(ua) ? '엣지' : /Whale\//.test(ua) ? '웨일' : /Firefox\//.test(ua) ? '파이어폭스' : /Chrome\//.test(ua) ? '크롬' : /Safari\//.test(ua) ? '사파리' : '';
  return web ? `${os} (${web})` : os;
}
export const deviceName = async () => (await kvGet<string>(NAME)) || guessName();
export async function setDeviceName(name: string): Promise<void> {
  await kvSet(NAME, name.trim());
  await kvUpdate<LogRec>('log', none(), (r) => ({ ...r, dirty: true, now: true }));
}

/* ---------- 드롭박스 ---------- */
export async function pushLog(dbx: Dropbox): Promise<void> {
  const r = (await kvGet<LogRec>('log')) ?? none();
  // 암호화로 바꿀 때 모든 기기가 새 버전인지 확인할 수 있게, 버전이 바뀌면 바로 알린다
  const waits = (await kvGet<string[]>('filesHeld')) ?? [];
  const due = r.app !== APP || waits.join() !== (r.waits ?? []).join() || Date.now() - r.sent > ALIVE;
  if (!due && (!r.dirty || (!r.now && Date.now() - r.sent < GAP))) return;
  const device = await deviceId();
  await dbx.upload(`${LOGS}/${device}.json`, JSON.stringify({ v: 1, device, name: await deviceName(), app: APP, seen: Date.now(), list: r.list, ...(waits.length && { waits }) }), 'overwrite');
  await kvUpdate<LogRec>('log', none(), (x) => ({ ...x, sent: Date.now(), app: APP, waits, ...(x.list.length === r.list.length && x.list.at(-1)?.at === r.list.at(-1)?.at ? { dirty: false, now: false } : {}) }));
}
export const forgetLog = () => kvUpdate<LogRec>('log', none(), (r) => ({ ...r, dirty: r.list.length > 0, now: r.list.length > 0, app: undefined }));

const got = new Map<string, { rev: string; log: Log }>();
/** 이 기기의 기록과, 연결되어 있으면 다른 기기의 기록까지 */
export async function readLogs(dbx: Dropbox | null): Promise<Log[]> {
  const me = await deviceId();
  const mine: Log = { device: me, name: await deviceName(), list: (await kvGet<LogRec>('log'))?.list ?? [], app: APP, seen: Date.now() };
  if (!dbx) return [mine];
  const files = await dbx.children(LOGS).catch(() => []);
  const rest = await Promise.all(files.map(async (e): Promise<Log | null> => {
    const id = /\/([^/]+)\.json$/.exec(e.path_lower)?.[1];
    if (!id || id === me || e['.tag'] !== 'file') return null;
    const had = got.get(id);
    if (had?.rev === e.rev) return had!.log;
    try {
      const x = readJson(await (await dbx.download(e.path_lower)).blob.text(), fixLog);
      if (!x) return null;
      const log = { ...x, device: id, seen: x.seen ?? (Date.parse(e.server_modified ?? '') || 0) };
      got.set(id, { rev: e.rev!, log });
      return log;
    } catch {
      return null;
    }
  }));
  return [mine, ...rest.filter((x) => !!x)];
}
