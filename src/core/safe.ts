import { gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { AuthLostError, Dropbox, DbxError, type Auth, type Entry, type Watch, type WriteMode } from './dropbox';
import type { VaultFile, Where } from './keys';
import { Broken, fixVaultFile, fixWhere, isObj, readJson } from './shape';

/*
 * 종단간 암호화. 드롭박스에 올리기 전에 이 기기에서 AES-256-GCM으로 감싸고, 받은 다음 이 기기에서 푼다.
 * 나머지 코드는 전과 같이 /journal/notes/… 같은 경로를 쓴다. 여기서 암호화한 폴더(드롭박스가 앱마다 따로 주는 앱 폴더)의 경로로 바꾼다.
 *
 *   파일 하나 = 'JNS1' + iv 12바이트 + 암호문 + 확인값 16바이트
 *   함께 확인하는 값(AAD)은 그 파일의 종류(notes, files, meta.json …)다. 다른 종류의 파일로 바꿔치기하면 풀리지 않는다.
 *   iv는 열쇠와 내용으로 만든다. 같은 내용은 언제 올려도 같은 파일이 되어, 올리고 답을 받지 못해 다시 올려도 드롭박스가 같은 것으로 본다.
 *
 * 안드로이드의 Safe.java가 똑같이 한다. 한쪽을 고치면 다른 쪽도 고친다.
 */
const HOME = '/journal';
/**
 * 감싸서 두는 파일과 폴더의 이름. 예전 버전이 쓰던 것까지 모두 적는다(sync/paths.ts).
 * 여기 없는 이름은 감싸지도 옮기지도 지우지도 않는다. alerts, claude, app, where.json은 다른 프로그램이나 Claude도 읽고 쓰는 자리이고, 나머지는 사람이 둔 것이다.
 */
const SEALED = new Set([
  'notes', 'files', 'history', 'calendar', 'log', 'pack', 'heard', 'found', 'rooms', 'in',
  'meta.json', 'gone.json', 'hand.json', 'symbols.json', 'resident.json', 'moved.json', 'link.json', 'room.json', 'room2.json', 'pass.json', 'look.json', 'tidy.json', 'index.json.gz'
]);
/** 암호화하기 전의 자리에서 앱이 쓰던 파일. 앞의 셋은 자리를 막아야 하므로(FENCES) 안에 있는 것을 모두 옮긴다. rooms와 in은 암호화한 곳에만 있다. */
const OURS = /^\/journal\/(?:(?:notes|files|history)\/.+|calendar\/[^/]+\.ics|calendar\/edits\/[^/]+\.json|(?:log|heard|found)\/[^/]+\.json|pack\/[^/]+\.json\.gz|index\.json\.gz|(?:meta|gone|hand|symbols|resident|moved|link|room2?|pass|look|tidy)\.json)$/;
export const WHERE = `${HOME}/where.json`;
/** 옮길 때 드롭박스의 판 번호가 어떻게 바뀌었는지 */
export const MOVED = `${HOME}/moved.json`;
/** 암호화한 폴더만 보는 드롭박스 연결. 로그인하는 기기에 건네려고 암호화한 폴더 안에 감싸 둔다 */
export const LINK = `${HOME}/link.json`;
/** 암호화한 폴더 안에서 열쇠를 감싸 둔 파일. 이것만은 감싸지 않는다 */
export const VAULT = '/vault.json';
/** 로그인하는 기기에 건넬 것을 잠깐 두는 곳 */
export const HANDS = '/in';
const MAGIC = new TextEncoder().encode('JNS1');
export const OVER = 32;

const low = (p: string) => p.toLowerCase();
/** 감싸서 두는 파일의 종류. 감싸지 않는 자리면 null */
export function kindOf(path: string): string | null {
  const m = /^\/journal\/([^/]+)/.exec(low(path));
  if (!m || !SEALED.has(m[1])) return null;
  return m[1] === 'found' ? 'notes' : m[1];
}
/** 암호화하기 전의 자리에 있는 이 파일이 앱의 것인지. 아니면 사람이 둔 것이라 건드리지 않는다 */
export const isOurs = (path: string) => OURS.test(low(path));

/** 받았지만 이 열쇠로 풀리지 않는다. 드롭박스에서 깨졌거나 바꿔치기한 것이다 */
export class SealError extends Error {
  constructor(readonly rev: string | null) {
    super('암호화한 파일이 깨져 있어 풀 수 없습니다');
  }
}
/** 암호화한 폴더가 있던 자리에 없다. 메모가 지워진 것으로 보면 안 된다 */
export class SafeLostError extends Error {}
/** 1차 로그인에 쓰던 방을 닫았다 */
export class RoomLostError extends AuthLostError {
  constructor() {
    super('연결이 끝났습니다. QR을 다시 찍어 주세요');
  }
}
/** 다른 기기에서 암호화를 끄고 원래 자리로 돌려놓았다(back.ts). 이 기기도 원래 자리로 돌아간다 */
export class OffError extends Error {
  constructor(readonly where: Where) {
    super('다른 기기에서 암호화를 껐습니다');
  }
}

/* ---------- 감싸고 풀기 ---------- */
const enc = new TextEncoder();
const part = (raw: Uint8Array, name: string) => hmac(sha256, raw, enc.encode(name)) as Uint8Array<ArrayBuffer>;
export interface Keys {
  seal: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  fastSeal: Promise<CryptoKey>;
  fastIv: Promise<CryptoKey>;
}
export function keysOf(raw: Uint8Array): Keys {
  const [seal, iv] = [part(raw, 'journal seal 1'), part(raw, 'journal iv 1')];
  return {
    seal,
    iv,
    fastSeal: crypto.subtle.importKey('raw', seal, 'AES-GCM', false, ['encrypt', 'decrypt']),
    fastIv: crypto.subtle.importKey('raw', iv, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  };
}

const join = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};
const told = (kind: string, body: Uint8Array) => join(enc.encode(kind), new Uint8Array(1), body);
const bytes = async (b: Blob | string) => (typeof b === 'string' ? enc.encode(b) : new Uint8Array(await b.arrayBuffer()));

export async function seal(k: Keys, kind: string, body: Blob | string): Promise<Blob> {
  const b = await bytes(body);
  const iv = new Uint8Array(await crypto.subtle.sign('HMAC', await k.fastIv, told(kind, b))).slice(0, 12);
  return new Blob([MAGIC, iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(kind) }, await k.fastSeal, b)]);
}
/** 기다리지 않고 감싼다. 창이 닫히는 중에만 쓴다. */
export function sealNow(k: Keys, kind: string, body: string): Uint8Array<ArrayBuffer> {
  const b = enc.encode(body);
  const iv = hmac(sha256, k.iv, told(kind, b)).slice(0, 12);
  return join(MAGIC, iv, gcm(k.seal, iv, enc.encode(kind)).encrypt(b));
}
export async function unseal(k: Keys, kind: string, b: Blob, rev: string | null = null): Promise<Blob> {
  const buf = new Uint8Array(await b.arrayBuffer());
  if (buf.length < OVER || MAGIC.some((x, i) => buf[i] !== x)) throw new SealError(rev);
  try {
    return new Blob([await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(4, 16), additionalData: enc.encode(kind) }, await k.fastSeal, buf.subarray(16))]);
  } catch {
    throw new SealError(rev);
  }
}

/* ---------- 드롭박스 ---------- */
export interface Place {
  /** 암호화한 폴더의 경로. 앱 폴더만 볼 수 있는 연결이면 빈 글이다 */
  root: string;
  /** 암호화한 폴더만 볼 수 있는 연결이다 */
  only: boolean;
  /** 그 폴더의 이름표. 열쇠 파일에 적혀 있다 */
  id: string;
  /** 열쇠 파일의 내용. 그 파일만 지워졌으면 다시 올린다 */
  vault: string;
  /** 다른 기기가 찾아올 수 있게 적어 둔 것. 없어지면 다시 적는다 */
  where?: Where;
  /** 1차 로그인에 쓰는 방(room/info.ts)이면 그 이름 */
  room?: string;
  /** 이미 지운 방이다. 늦게 올라온 것이 있으면 열쇠 파일 없이 폴더만 다시 생겨 있다 */
  loose?: boolean;
}
interface Cursors { s: string | null; p: string | null }

/** 감싸는 일과 경로를 바꾸는 일을 대신 하는 드롭박스 연결 */
export class SafeBox extends Dropbox {
  private readonly keys: Keys;
  private base: string;
  /** 암호화하기 전의 자리에 남아 있거나 옛 버전이 새로 올린 것을 보았다 */
  left = false;
  /** 열쇠 파일이 바뀌었다(다른 기기에서 복구 열쇠를 새로 만들었다) */
  onVault: (text: string) => void | Promise<void> = () => {};
  /** 사용자가 폴더의 이름을 바꾸거나 옮겼다 */
  onMoved: (root: string) => void | Promise<void> = () => {};

  constructor(auth: Auth, raw: Uint8Array, readonly place: Place) {
    super(auth);
    this.keys = keysOf(raw);
    this.base = place.root;
  }

  /** 감싸지 않고 있는 그대로 보는 연결. 옮길 때와 Drive에서 쓴다 */
  get bare(): Dropbox {
    return (this.outer ??= new Dropbox(this.auth));
  }
  private outer: Dropbox | null = null;
  /** 어느 기기가 암호화를 끄는 중이거나 껐다 */
  get undo() {
    return parseUndo(this.place.vault);
  }
  /** 암호화를 껐으면 OffError를 던진다 */
  async stillOn(): Promise<void> {
    if (this.place.only) return;
    // 깨져 있으면 껐다고 보지 않는다
    const w = await readWhere(this).catch((e) => { if (e instanceof Broken) return null; throw e; });
    // 다른 열쇠가 적혀 있으면 이 열쇠의 폴더는 그 전에 껐다
    if (w && (w.state === 'off' || w.id !== this.place.id)) throw new OffError(w);
  }
  readVault = async () => {
    const d = await super.download(this.base + VAULT);
    return { text: await d.blob.text(), rev: d.rev };
  };
  async writeVault(text: string, rev: string) {
    await super.put(this.base + VAULT, text, { mode: { '.tag': 'update', update: rev }, strict: true });
    this.place.vault = text;
    await this.onVault(text);
  }

  /** 로그인하는 기기에 드롭박스로 건넨다(pair.ts). 받을 기기의 열쇠로 이미 감싼 것이라 그대로 둔다. */
  async hand(id: string, text: string) {
    const dir = this.base + HANDS;
    // 받아 가지 않은 지난 것을 치운다
    const old = (await super.children(dir).catch((e) => { if (e instanceof DbxError && e.notFound) return []; throw e; })).filter((e) => Date.now() - Date.parse(e.server_modified ?? '') > 3_600_000);
    await Promise.all(old.map((e) => super.remove(e.path_lower)));
    await super.put(`${dir}/${id}`, text, { mode: 'add', strict: true });
  }
  /** 아직 받아 가지 않았는지 */
  handed = (id: string) => super.meta(`${this.base}${HANDS}/${id}`).then(() => true, (e) => { if (e instanceof DbxError && e.status === 409) return false; throw e; });
  unhand = (id: string) => super.remove(`${this.base}${HANDS}/${id}`);

  private real(path: string): string {
    return kindOf(path) ? this.base + path.slice(HOME.length) : path;
  }
  private back(e: Entry): Entry {
    const p = HOME + e.path_lower.slice(this.base.length);
    return { ...e, path_lower: p, path_display: p, ...(e.size === undefined ? {} : { size: Math.max(0, e.size - OVER) }) };
  }
  private async pull(cursor: string | null): Promise<{ entries: Entry[]; cursor: string }> {
    for (let again = false; ; again = true)
      try {
        const r = await super.list(this.base, cursor);
        // 드롭박스에서 폴더째 지우면 빈 목록이 아니라 폴더가 지워졌다고만 알려 준다
        if (this.base && r.entries.some((e) => e['.tag'] === 'deleted' && low(this.base).startsWith(e.path_lower))) throw new DbxError(409, 'path/not_found/');
        const mine = r.entries.filter((e) => e.path_lower.startsWith(`${low(this.base)}/`));
        const v = mine.findLast((e) => e.path_lower === low(this.base) + VAULT);
        if (v?.['.tag'] === 'file') await this.check(v.path_lower);
        else if (!this.place.loose && (v || !cursor)) throw new DbxError(409, 'path/not_found/');
        return { entries: mine.filter((e) => e !== v && e.path_lower !== low(this.base) + VAULT).map((e) => this.back(e)), cursor: r.cursor };
      } catch (e) {
        if (!(e instanceof DbxError && e.notFound)) throw e;
        if (this.place.room) throw new RoomLostError();
        await this.stillOn();
        // 암호화한 폴더만 보는 기기는 끈 것인지 지운 것인지 알 수 없다. 열쇠 파일을 다시 올리면 끈 폴더가 되살아나므로 로그인부터 다시 하게 한다
        if (this.place.only) throw new AuthLostError('암호화한 폴더가 비어 있습니다. 다른 기기에서 암호화를 껐으면 드롭박스로 다시 로그인해 주세요. 이 기기의 메모는 그대로 있습니다');
        if (again || !((await this.follow()) || (await this.mend()))) throw new SafeLostError('드롭박스에서 암호화한 폴더를 찾지 못했습니다. 드롭박스 홈페이지에서 그 폴더를 지웠거나 옮겼다면 되돌려 주세요. 이 기기의 메모는 그대로 있습니다');
        cursor = null;
      }
  }
  /** 같은 열쇠의 폴더인지 확인한다. 다른 폴더에 섞어 올리면 서로 풀지 못한다. */
  private async check(path: string) {
    const text = await (await super.download(path)).blob.text();
    const id = readJson(text, (v) => (isObj(v) ? v.id : null));
    if (id !== this.place.id) await this.stillOn();
    if (id !== this.place.id) throw new SafeLostError('드롭박스의 암호화한 폴더가 이 기기가 쓰던 것과 다릅니다. 이 기기의 메모는 그대로 있습니다');
    if (text === this.place.vault) return;
    this.place.vault = text;
    await this.onVault(text);
  }
  /** 이름을 바꾸거나 옮긴 폴더를 열쇠 파일의 고유 번호로 찾는다 */
  private async follow(): Promise<boolean> {
    if (this.place.only || !this.place.where) return false;
    const e = await this.meta(this.place.where.file).catch((x) => { if (x instanceof DbxError && x.status === 409) return null; throw x; });
    if (!e?.path_display?.toLowerCase().endsWith(VAULT)) return false;
    const root = e.path_display.slice(0, -VAULT.length);
    if (low(root) === low(this.base)) return false;
    this.base = root;
    this.place.where = { ...this.place.where, root };
    await this.point();
    await this.onMoved(root);
    return true;
  }
  /** 열쇠 파일만 지워졌으면 다시 올린다. 내용은 복구 열쇠로 감싼 것이라 누가 보아도 된다. */
  private async mend(): Promise<boolean> {
    const l = await super.children(this.base).catch((x) => { if (x instanceof DbxError && x.notFound) return []; throw x; });
    if (!l.some((e) => e.path_lower === `${low(this.base)}/notes`) || l.some((e) => e.path_lower === low(this.base) + VAULT)) return false;
    const e = await super.put(this.base + VAULT, this.place.vault, { mode: 'add' });
    if (this.place.where) {
      this.place.where = { ...this.place.where, file: e.id! };
      await this.point();
      await this.onMoved(this.base);
    }
    return true;
  }
  /** 어디에 암호화해 두었는지 다른 기기에 알리는 파일을 적는다 */
  private point = () => super.put(WHERE, JSON.stringify(this.place.where), { mode: 'overwrite' });

  /** 암호화하지 않은 자리에서는 정해 둔 것만 본다 */
  private async open(cursor: string | null): Promise<{ entries: Entry[]; cursor: string | null }> {
    let r: { entries: Entry[]; cursor: string };
    try {
      r = await super.list(HOME, cursor);
    } catch (e) {
      if (!(e instanceof DbxError && e.notFound)) throw e;
      await super.createFolder('/Journal');
      await this.point();
      return { entries: [], cursor: null };
    }
    const sign = r.entries.findLast((e) => e.path_lower === WHERE);
    // 깨져 있으면 다른 기기가 어디에 올릴지 알 수 없어 멈추므로 다시 적는다
    const lost = async () => (sign?.['.tag'] === 'file' ? readWhere(this).then(() => false, (e) => { if (e instanceof Broken) return true; throw e; }) : !!sign || !cursor);
    if (this.place.where && (await lost())) await this.point();
    const mine: Entry[] = [];
    for (const e of r.entries) {
      if (!kindOf(e.path_lower)) mine.push(e);
      // 막아 둔 파일은 폴더 이름 자리에 있다
      else if (e['.tag'] === 'file' && isOurs(e.path_lower)) this.left = true;
    }
    return { entries: mine, cursor: r.cursor };
  }

  /** 암호화한 폴더에 있지만 앱의 것이 아닌 파일. 9.0까지는 사람이 /Journal에 둔 파일도 감싸 옮겼다 */
  async strays(): Promise<string[]> {
    const l = (await super.list(this.base, null)).entries.filter((e) => e['.tag'] === 'file' && e.path_lower !== low(this.base) + VAULT);
    return l.map((e) => HOME + (e.path_display ?? e.path_lower).slice(this.base.length)).filter((p) => !kindOf(p));
  }
  /** 그런 파일을 푼다. @returns 이 앱이 감싼 것이 아니면 null */
  async stray(path: string): Promise<{ blob: Blob; rev: string } | null> {
    const d = await super.download(this.base + path.slice(HOME.length));
    const name = low(path).split('/')[2];
    const blob = await unseal(this.keys, name, d.blob, d.rev).catch((e) => { if (e instanceof SealError) return null; throw e; });
    return blob && { blob, rev: d.rev };
  }
  dropStray = (path: string, rev: string) => super.removeAt(this.base + path.slice(HOME.length), rev);

  override async list(path: string, cursor: string | null) {
    if (low(path) !== HOME) return super.list(path, cursor);
    const at: Cursors = readJson(cursor, (v) => (isObj(v) && [v.s, v.p].every((x) => x === null || typeof x === 'string') ? (v as unknown as Cursors) : null)) ?? { s: null, p: null };
    const s = await this.pull(at.s);
    const p = this.place.only ? { entries: [], cursor: null } : await this.open(at.p);
    return { entries: [...p.entries, ...s.entries], cursor: JSON.stringify({ s: s.cursor, p: p.cursor } satisfies Cursors) };
  }
  override async meta(path: string) {
    const e = await super.meta(this.real(path));
    return kindOf(path) ? this.back(e) : e;
  }
  override async children(path: string) {
    const l = await super.children(this.real(path));
    return kindOf(path) ? l.map((e) => this.back(e)) : l;
  }
  override async download(path: string, w: Watch = {}) {
    // 지난 판은 사라진 메모를 찾을 때만 읽는다
    const kind = path.startsWith('rev:') ? 'notes' : kindOf(path);
    const d = await super.download(this.real(path), w);
    return kind ? { blob: await unseal(this.keys, kind, d.blob, d.rev), rev: d.rev } : d;
  }
  override async past(path: string, rev: string) {
    return unseal(this.keys, kindOf(path)!, (await super.download(`rev:${rev}`)).blob, rev);
  }
  override async put(path: string, body: Blob | string, o: { mode: WriteMode; strict?: boolean; rename?: boolean }) {
    const kind = kindOf(path);
    if (!kind) return super.put(path, body, o);
    return this.back(await super.put(this.real(path), await seal(this.keys, kind, body), o));
  }
  override parting(path: string, body: string | Uint8Array<ArrayBuffer>, mode: WriteMode) {
    const kind = kindOf(path);
    super.parting(this.real(path), kind ? sealNow(this.keys, kind, body as string) : body, mode);
  }
  override async uploadMany(items: { path: string; body: string | Blob; mode: WriteMode; strict?: boolean }[]) {
    return super.uploadMany(await Promise.all(items.map(async (it) => ({ ...it, path: this.real(it.path), body: kindOf(it.path) ? await seal(this.keys, kindOf(it.path)!, it.body) : it.body }))));
  }
  override remove(path: string) {
    return super.remove(this.real(path));
  }
  override removeAt(path: string, rev: string) {
    return super.removeAt(this.real(path), rev);
  }
  override removeMany(items: { path: string; rev: string }[]) {
    return super.removeMany(items.map((x) => ({ ...x, path: this.real(x.path) })));
  }
  // 옮기기, 복사, 미리보기는 Drive에서만 쓰고 Drive는 bare로 한다. 감싼 것을 밖으로 옮기면 종류가 달라져 풀리지 않는다.
  override async move(from: string, to: string): ReturnType<Dropbox['move']> {
    return super.move(this.outside(from), this.outside(to));
  }
  override async copy(from: string, to: string) {
    return super.copy(this.outside(from), this.outside(to));
  }
  override async preview(path: string, w: Watch = {}) {
    return super.preview(this.outside(path), w);
  }
  private outside(path: string) {
    if (kindOf(path)) throw new Error('암호화한 파일에는 할 수 없습니다');
    return path;
  }
  override createFolder(path: string) {
    return super.createFolder(this.real(path));
  }
  override async deleted(path: string) {
    const l = await super.deleted(this.real(path));
    return kindOf(path) ? l.map((e) => this.back(e)) : l;
  }
  override async revisions(path: string, limit = 10) {
    return super.revisions(this.real(path), limit);
  }
  override async restore(path: string, rev: string) {
    return this.back(await super.restore(this.real(path), rev));
  }
}

const parseUndo = (vault: string): VaultFile['undo'] => readJson(vault, fixVaultFile)?.undo;

/** 암호화한 곳을 적어 둔 파일을 읽는다. 없으면 null, 읽을 수 없으면 Broken을 던진다. 읽을 수 없는데 없다고 보면 암호화하지 않은 글을 올리게 된다. */
export async function readWhere(bare: Dropbox): Promise<Where | null> {
  let text: string;
  try {
    text = await (await bare.download(WHERE)).blob.text();
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return null;
    throw e;
  }
  const w = readJson(text, fixWhere);
  if (!w) throw new Broken('메모를 암호화한 곳을 적어 둔 파일(드롭박스의 /Journal/where.json)이 깨져 있습니다. 암호화를 시작한 기기에서 Journal을 한 번 열면 고쳐집니다. 암호화한 적이 없으면 드롭박스에서 그 파일을 지워 주세요');
  return w;
}

/* ---------- 옛 자리 막기 ---------- */
/** 암호화하기 전의 폴더 자리에 같은 이름의 파일을 둔다. 옛 버전이 그 아래에 암호화하지 않은 글을 올리지 못하고, 올리지 못한 글은 그 기기에 남는다. */
export const FENCES = ['notes', 'files', 'history'].map((x) => `${HOME}/${x}`);
export const isFence = (path: string) => FENCES.includes(low(path));
/** 막아 둔 것을 치운다. 판을 적어 지우므로 그 사이 폴더로 바뀌었으면 건드리지 않는다 */
export async function unfence(bare: Dropbox): Promise<void> {
  for (const f of FENCES) {
    const e = await bare.meta(f).catch((x) => { if (x instanceof DbxError && x.notFound) return null; throw x; });
    if (e?.['.tag'] === 'file') await bare.removeAt(f, e.rev!);
  }
}
