import { clearDrive, dropDriveFile, driveFiles, getDriveFile, kvDrop, kvGet, kvSet, putDriveFile, touchDriveFile } from './db';
import { DbxError, type Entry, type Watch } from './dropbox';
import { josa } from './josa';
import { outside, safeRoot } from './store';
import { ROOT } from './sync';
import { WIKI } from './wiki';

/*
 * 드롭박스의 모든 폴더를 그대로 보여 주는 Drive.
 * 메모와 달리 동기화하지 않는다. 무엇이 있는지만 기억해 두고, 파일은 누를 때 받는다.
 */
export interface DriveItem {
  path: string;
  name: string;
  folder: boolean;
  size: number;
  at: number;
  rev: string;
  /** 드롭박스 홈페이지에서만 열리는 문서 */
  web?: boolean;
}

const LIST = 'drive:/';
/** 이 기기에 받아 두는 파일을 모두 합친 크기 */
const KEEP = 500 * 1024 * 1024;
/** 드롭박스가 한 번에 받아 주는 크기 */
export const UPLOAD_MAX = 150 * 1024 * 1024;

export const driveKey = (path: string) => path.normalize('NFC').toLowerCase();
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const inside = (path: string, dir: string) => driveKey(path) === driveKey(dir) || driveKey(path).startsWith(`${driveKey(dir)}/`);
/** 암호화한 메모를 두는 폴더. 앱을 거치지 않으면 읽을 수 없다. */
export const isSealed = (path: string) => !!safeRoot() && inside(path, safeRoot());
/** 이 앱이 메모를 두는 폴더. 손대면 메모가 망가지므로 보기만 한다. */
export const isOurs = (path: string) => inside(path, ROOT) || isSealed(path);
/** 이름을 바꾸거나 옮기거나 지우면 안 되는 것 */
export const isFixed = (path: string) => isOurs(path) || (!!safeRoot() && inside(safeRoot(), path)) || driveKey(path) === driveKey(WIKI);

const toItem = (e: Entry & { is_downloadable?: boolean }, dir: string): DriveItem => {
  const name = e.name ?? nameOf(e.path_display ?? e.path_lower);
  return { path: `${dir}/${name}`, name, folder: e['.tag'] === 'folder', size: e.size ?? 0, at: e.server_modified ? Date.parse(e.server_modified) : 0, rev: e.rev ?? '', ...(e.is_downloadable === false && { web: true }) };
};
/** 화면에 보일 까닭 */
export const why = (e: unknown) => (e instanceof TypeError ? '인터넷에 연결되어 있지 않습니다' : e instanceof DbxError && e.notFound ? '드롭박스에서 옮겨졌거나 지워졌습니다' : e instanceof Error ? e.message : '하지 못했습니다');

export const keptList = (path: string) => kvGet<DriveItem[]>(LIST + driveKey(path));
export async function listDrive(path: string): Promise<DriveItem[]> {
  try {
    const items = (await outside().children(path)).filter((e) => e['.tag'] !== 'deleted').map((e) => toItem(e, path));
    await kvSet(LIST + driveKey(path), items);
    return items;
  } catch (e) {
    if (e instanceof DbxError && e.notFound) await kvDrop(LIST + driveKey(path));
    throw e;
  }
}

/** 받아 둔 것이 드롭박스의 것과 같은 판이면 다시 받지 않는다 */
export async function fetchDrive(item: DriveItem, w: Watch = {}): Promise<{ blob: Blob; rev: string }> {
  const key = driveKey(item.path);
  const have = await getDriveFile(key);
  if (have && have.rev === item.rev) {
    void touchDriveFile(key);
    return { blob: have.blob, rev: have.rev };
  }
  const got = await outside().download(item.path, w);
  await keep(item.path, got.blob, got.rev);
  return got;
}
export const previewDrive = (item: DriveItem, w: Watch = {}) => outside().preview(item.path, w).catch((e) => {
  if (e instanceof DbxError && !e.notFound) throw new Error('드롭박스가 이 파일의 미리보기를 만들지 못했습니다. 다운로드해서 여세요');
  throw e;
});
/** 저장할 틈이 없어도 여는 데는 지장이 없다 */
const keep = (path: string, blob: Blob, rev: string) => putDriveFile({ key: driveKey(path), rev, size: blob.size, at: Date.now(), blob }, KEEP).catch((e) => console.warn(e));

const split = (name: string): [string, string] => {
  const i = name.lastIndexOf('.');
  return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ''];
};
/**
 * 고친 것을 제자리에 저장한다. 연 다음 다른 곳에서 바뀌었으면 덮어쓰지 않고 옆에 따로 저장한다.
 * @returns beside: 따로 저장했는지
 */
export async function saveDrive(path: string, body: Blob, rev: string): Promise<{ item: DriveItem; beside: boolean }> {
  if (isOurs(path)) throw new Error('Journal이 쓰는 폴더의 파일은 고칠 수 없습니다');
  try {
    const item = toItem(await outside().put(path, body, { mode: { '.tag': 'update', update: rev }, strict: true }), parentOf(path));
    await keep(path, body, item.rev);
    return { item, beside: false };
  } catch (e) {
    if (!(e instanceof DbxError && e.conflict)) throw e;
    return { item: await saveBeside(path, body, ' (따로 저장한 것)'), beside: true };
  }
}
export async function saveBeside(path: string, body: Blob, mark: string): Promise<DriveItem> {
  if (isOurs(path)) throw new Error('Journal이 쓰는 폴더에는 저장할 수 없습니다');
  const [name, ext] = split(nameOf(path));
  const item = toItem(await outside().put(`${parentOf(path)}/${name}${mark}${ext}`, body, { mode: 'add', rename: true }), parentOf(path));
  await keep(item.path, body, item.rev);
  return item;
}

/** 쓸 수 없는 이름이면 까닭을 던진다. 윈도우에 동기화되지 않는 이름도 막는다. */
export function cleanName(raw: string): string {
  const name = raw.normalize('NFC').trim().replace(/[. ]+$/, '');
  if (!name) throw new Error('이름을 적어 주세요');
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) throw new Error('이름에 \\ / : * ? " < > | 는 쓸 수 없습니다');
  return name;
}
const moveTo = async (item: DriveItem, to: string) => {
  if (isFixed(item.path)) throw new Error('앱이 쓰는 폴더라 옮기거나 이름을 바꿀 수 없습니다');
  if (isOurs(to)) throw new Error('Journal이 쓰는 폴더에는 넣을 수 없습니다');
  const r = await outside().move(item.path, to);
  if (r === 'both') throw new Error('같은 이름이 이미 있습니다');
  if (r === 'none') throw new Error('드롭박스에서 옮겨졌거나 지워졌습니다');
  await forget(item.path);
};
export async function renameDrive(item: DriveItem, raw: string) {
  const name = cleanName(raw);
  if (name === item.name) return;
  if (driveKey(name) === driveKey(item.name)) throw new Error('드롭박스에서는 대소문자만 바꿀 수 없습니다');
  await moveTo(item, `${parentOf(item.path)}/${name}`);
}
export async function moveDrive(item: DriveItem, dir: string) {
  if (item.folder && inside(dir, item.path)) throw new Error('폴더를 자기 안으로 옮길 수 없습니다');
  await moveTo(item, `${dir}/${item.name}`);
}
/** 같은 이름이 있으면 드롭박스가 번호를 붙인다 */
export async function copyDrive(item: DriveItem, dir: string) {
  if (item.folder && inside(dir, item.path)) throw new Error('폴더를 자기 안에 복사할 수 없습니다');
  if (isOurs(dir)) throw new Error('Journal이 쓰는 폴더에는 넣을 수 없습니다');
  await outside().copy(item.path, `${dir}/${item.name}`);
}
export async function removeDrive(item: DriveItem) {
  if (isFixed(item.path)) throw new Error('앱이 쓰는 폴더라 지울 수 없습니다');
  await outside().remove(item.path);
  await forget(item.path);
}
export async function addDriveFolder(dir: string, raw: string) {
  if (isOurs(dir)) throw new Error('Journal이 쓰는 폴더에는 만들 수 없습니다');
  if (!(await outside().createFolder(`${dir}/${cleanName(raw)}`))) throw new Error('같은 이름이 이미 있습니다');
}
export async function uploadDrive(dir: string, file: File): Promise<DriveItem> {
  if (isOurs(dir)) throw new Error('Journal이 쓰는 폴더에는 올릴 수 없습니다');
  if (file.size > UPLOAD_MAX) throw new Error(`‘${file.name}’${josa(file.name, '은')} 150MB보다 커서 올릴 수 없습니다. 드롭박스 앱에서 올려 주세요`);
  return toItem(await outside().put(`${dir}/${cleanName(file.name)}`, file, { mode: 'add', rename: true }), dir);
}

/** 없어진 것의 받아 둔 파일과 목록을 지운다 */
async function forget(path: string) {
  const key = driveKey(path);
  for (const f of await driveFiles()) if (f.key === key || f.key.startsWith(`${key}/`)) await dropDriveFile(f.key);
  await kvDrop(LIST + key);
}
export { clearDrive, driveFiles };
export const dropKept = (path: string) => dropDriveFile(driveKey(path));

/* ---------- 쓰다 만 것 ---------- */
export interface DriveDraft { of: string; text: string }
export const draftOf = (path: string) => `drive:draft:${driveKey(path)}`;

/* ---------- 여는 방법 ---------- */
/** pdf와 page는 드롭박스가 만들어 주는 미리보기로 연다 */
export type Way = 'sheet' | 'text' | 'media' | 'pdf' | 'page' | 'other';
const MIME: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint', hwp: 'application/x-hwp', hwpx: 'application/hwp+zip', dwg: 'image/vnd.dwg', dxf: 'image/vnd.dxf'
};
const TEXT = new Set('txt md markdown csv tsv log json jsonl xml svg ini cfg conf env yaml yml toml html htm css js mjs ts tsx jsx py java c h cpp cs go rs rb php sh bat cmd ps1 psm1 vbs sql lsp dcl scr mnu pgp lin pat ics srt vtt rtx tex url reg gitignore'.split(' '));
const WORDS = new Set('doc docm docx odt rtf ppt pptm pptx pps ppsm ppsx odp ai eps'.split(' '));
const SHEETS = new Set('xls xlsm xlsx ods'.split(' '));
const extOf = (name: string) => split(name)[1].slice(1).toLowerCase() || (name.startsWith('.') ? name.slice(1).toLowerCase() : '');
export const mimeOf = (name: string) => MIME[extOf(name)] ?? 'application/octet-stream';
export function wayOf(name: string): Way {
  const ext = extOf(name);
  if (['pdf', 'dwg', 'dxf'].includes(ext) || mimeOf(name).startsWith('image/')) return 'sheet';
  if (TEXT.has(ext)) return 'text';
  if (/^(video|audio)\//.test(mimeOf(name))) return 'media';
  return WORDS.has(ext) ? 'pdf' : SHEETS.has(ext) ? 'page' : 'other';
}
export const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);

export type DriveSort = 'name' | 'new' | 'big';
/** 폴더를 언제나 먼저 놓는다 */
export const sortDrive = (list: DriveItem[], by: DriveSort) =>
  [...list].sort((a, b) => Number(b.folder) - Number(a.folder) || (a.folder || by === 'name' ? 0 : by === 'new' ? b.at - a.at : b.size - a.size) || a.name.localeCompare(b.name, 'ko', { numeric: true }));
export const sizeText = (n: number) => (n < 1024 ? `${n}B` : n < 1048576 ? `${Math.round(n / 1024)}KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)}MB` : `${(n / 1073741824).toFixed(1)}GB`);
