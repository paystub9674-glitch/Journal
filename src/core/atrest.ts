import { gcm } from '@noble/ciphers/aes.js';
import { fromB64, toB64 } from './vault';

/*
 * PC 웹의 브라우저 저장소에 적는 것을 AES-256-GCM으로 감싼다. 잠금을 켰을 때만 쓴다(lock.ts).
 * 저장소는 한 트랜잭션 안에서 읽고 고쳐 써야 하고 그 사이에 기다리면 트랜잭션이 끝나 버리므로, 쓸 때는 기다림이 없는 구현을 쓴다.
 * 한꺼번에 읽을 때는 훨씬 빠른 브라우저의 구현을 쓴다. 두 구현의 결과물은 같다.
 */
interface Shut {
  $x: Uint8Array<ArrayBuffer>;
}
let key: Uint8Array<ArrayBuffer> | null = null;
let fast: Promise<CryptoKey> | null = null;
let writing = false;

export function setKey(raw: Uint8Array<ArrayBuffer> | null) {
  key = raw;
  fast = raw && crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  writing = !!raw;
}
/** 잠금을 끄는 동안에는 읽을 수는 있되 새로 쓰는 것은 감싸지 않는다 */
export const stopShutting = () => (writing = false);
export const shutting = () => writing;

/** 감싼 것을 열쇠 없이 읽었다. 다른 탭에서 잠금을 켠 것이므로 화면을 새로 열어 암호를 묻는다. */
let onLocked = () => {};
export const whenLocked = (f: () => void) => (onLocked = f);
export class LockedError extends Error {}
function need(): Uint8Array<ArrayBuffer> {
  if (key) return key;
  onLocked();
  throw new LockedError('잠겨 있습니다');
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const isShut = (v: unknown): v is Shut => !!v && typeof v === 'object' && '$x' in v;
const parse = <T>(b: BufferSource) => JSON.parse(dec.decode(b)) as T;

function shutBytes(v: unknown): Uint8Array<ArrayBuffer> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = gcm(need(), iv).encrypt(enc.encode(JSON.stringify(v)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}
const openBytes = <T>(b: Uint8Array): T => parse<T>(gcm(need(), b.slice(0, 12)).decrypt(b.slice(12)) as Uint8Array<ArrayBuffer>);

/** @param keep 저장소가 찾을 때 쓰는 칸. 감싸지 않고 밖에 둔다. */
export function shut<T>(v: T, keep?: keyof T): T {
  if (!writing || v === undefined || v === null) return v;
  return { ...(keep && { [keep]: v[keep] }), $x: shutBytes(v) } as T;
}
export const open = <T>(v: T): T => (isShut(v) ? openBytes<T>(v.$x) : v);
/** 저장소에서 하나가 깨져 있었다. n은 그 수 */
let onTorn = (_e: unknown, _n: number) => {};
export const whenTorn = (f: (e: unknown, n: number) => void) => (onTorn = f);
/** 하나가 깨졌다고 나머지까지 못 보게 하지 않는다. 하나도 풀지 못하면 열쇠가 다른 것이므로 던진다. */
export async function openAll<T>(list: T[]): Promise<T[]> {
  if (!list.some(isShut)) return list;
  need();
  const k = await fast!;
  const torn: unknown[] = [];
  let good = 0;
  const out = await Promise.all(list.map(async (v): Promise<T[]> => {
    if (!isShut(v)) return [v];
    try {
      const x = parse<T>(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.$x.slice(0, 12) }, k, v.$x.slice(12)));
      good++;
      return [x];
    } catch (e) {
      torn.push(e);
      return [];
    }
  }));
  if (torn.length && !good) throw torn[0];
  if (torn.length) onTorn(torn[0], torn.length);
  return out.flat();
}
/** 잠금을 켜거나 끌 때 이미 적혀 있던 것을 바꾼다. 바꿀 것이 없으면 undefined */
export function turn<T>(v: T, keep?: keyof T): T | undefined {
  if (v === undefined || v === null || isShut(v) === writing) return undefined;
  return writing ? shut(v, keep) : open(v);
}

/** localStorage에 적는 글 */
const MARK = '$x:';
export const shutText = (s: string) => (writing ? MARK + toB64(shutBytes(s)) : s);
export const openText = (s: string) => (s.startsWith(MARK) ? openBytes<string>(fromB64(s.slice(MARK.length))) : s);
export const isShutText = (s: string) => s.startsWith(MARK);

export async function shutBlob(b: Blob): Promise<Blob> {
  need();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return new Blob([iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await fast!, await b.arrayBuffer())]);
}
export async function openBlob(b: Blob, type: string): Promise<Blob> {
  need();
  const buf = await b.arrayBuffer();
  return new Blob([await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(buf, 0, 12) }, await fast!, new Uint8Array(buf, 12))], { type });
}
