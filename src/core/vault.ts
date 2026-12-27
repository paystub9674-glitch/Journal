import type { JSONContent } from '@tiptap/core';
import type { Sealed, Vault, WebPage } from './model';
import { fixDoc } from './shape';

/**
 * 메모 잠금. 비밀번호로 만든 열쇠(KEK)로 무작위 데이터 열쇠를 감싸 둔다.
 * 비밀번호를 바꿔도 메모를 다시 암호화할 필요가 없고, 비밀번호 자체는 어디에도 저장하지 않는다.
 */

const ITER = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const toB64 = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function kek(password: string, salt: Uint8Array<ArrayBuffer>, iter: number) {
  const k = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt'
  ]);
}

export async function wrap(password: string, raw: Uint8Array<ArrayBuffer>): Promise<Vault> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await kek(password, salt, ITER), raw);
  return { salt: toB64(salt), iter: ITER, iv: toB64(iv), wrapped: toB64(wrapped), updatedAt: Date.now() };
}

/** 데이터 열쇠 그대로. 휴대폰이 지문으로 잠가 둘 때만 쓴다. */
export async function rawKey(v: Vault, password: string): Promise<string | null> {
  const raw = await unwrap(v, password);
  return raw && toB64(raw);
}
export const keyFrom = (raw: string) => importData(fromB64(raw));

const importData = (raw: BufferSource) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** 무작위 열쇠를 만들어 비밀번호로 감싼다 */
export async function makeKey(password: string): Promise<{ vault: Vault; raw: Uint8Array<ArrayBuffer> }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return { vault: await wrap(password, raw), raw };
}

export async function createVault(password: string): Promise<{ vault: Vault; key: CryptoKey }> {
  const { vault, raw } = await makeKey(password);
  return { vault, key: await importData(raw) };
}

export async function unwrap(v: Vault, password: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const k = await kek(password, fromB64(v.salt), v.iter);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(v.iv) }, k, fromB64(v.wrapped)));
  } catch {
    return null;
  }
}

/** 비밀번호가 틀리면 null */
export async function openVault(v: Vault, password: string): Promise<CryptoKey | null> {
  const raw = await unwrap(v, password);
  return raw && importData(raw);
}

export async function changePassword(v: Vault, oldPw: string, newPw: string): Promise<Vault | null> {
  const raw = await unwrap(v, oldPw);
  return raw && wrap(newPw, raw);
}

export interface SecretBody {
  content: JSONContent | null;
  text: string;
  /** 본문의 내용을 짐작하게 하는 것도 함께 감춘다 */
  web?: Record<string, WebPage>;
  autoKeywords?: string[];
}

export async function seal(key: CryptoKey, body: SecretBody): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(body)));
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function unseal(key: CryptoKey, s: Sealed): Promise<SecretBody> {
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv) }, key, fromB64(s.ct));
  const b = JSON.parse(dec.decode(raw)) as SecretBody;
  return { ...b, content: fixDoc(b.content), text: String(b.text ?? '') };
}

/** 첨부 파일: 앞 12바이트가 iv */
export async function sealBlob(key: CryptoKey, b: Blob): Promise<Blob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await b.arrayBuffer());
  return new Blob([iv, ct]);
}

export async function unsealBlob(key: CryptoKey, b: Blob, mime: string): Promise<Blob> {
  const buf = await b.arrayBuffer();
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(buf, 0, 12) }, key, new Uint8Array(buf, 12));
  return new Blob([raw], { type: mime });
}
