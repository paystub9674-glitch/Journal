import type { Auth, Pass } from './dropbox';
import type { VaultFile } from './keys';
import type { Given } from './room/info';
import { fixBundle, isObj, readJson } from './shape';
import { fromB64, toB64 } from './vault';

/*
 * QR로 로그인하기. 새 기기가 한 번만 쓰는 열쇠 한 쌍을 만들어 공개해도 되는 쪽을 QR에 담는다.
 * 이미 쓰고 있는 휴대폰이 그것을 찍어 로그인에 필요한 것(꾸러미)을 그 열쇠로 감싸 건넨다. 푸는 열쇠는 QR을 띄운 화면의 메모리에만 있어,
 * 가는 길에서 누가 보거나 전달함에 남더라도 열 수 없다. 창을 닫거나 시간이 지나면 열쇠도 사라진다.
 *
 *   QR = https://…/Journal/#in=<공개 열쇠>            전달함(relay.ts)으로 받는다
 *                              <공개 열쇠>.d          이미 드롭박스에 연결했고 열쇠만 받으면 되는 기기. 드롭박스로 받는다
 *                              <공개 열쇠>.<challenge> 전달함을 쓸 수 없다. 드롭박스가 보여 주는 코드를 옮겨 적은 다음 드롭박스로 받는다
 */
export type Way = 'relay' | 'dropbox' | 'code';
/** 휴대폰이 건네는 것. 드롭박스에 이미 연결한 기기에는 메모를 푸는 열쇠를, 그렇지 않은 화면에는 1차 로그인에 쓰는 방(room/info.ts)을 건넨다 */
export type Bundle = Whole | Part;
export interface Whole {
  v: 1;
  /** 메모를 푸는 열쇠 */
  raw: string;
  vault: VaultFile;
  room?: undefined;
}
export interface Part {
  v: 2;
  /** 그 방만 여는 열쇠. 다른 메모는 이것으로 풀리지 않는다 */
  raw: string;
  room: Given;
  /** 몇 시간 뒤에 끝나는 드롭박스 연결 */
  app: Auth & { pass: Pass };
}
/** QR에 적힌 것 */
export interface Ask {
  text: string;
  way: Way;
  pub: Uint8Array<ArrayBuffer>;
  /** 건넬 자리의 이름 */
  id: string;
  /** 두 화면에 똑같이 나와야 하는 두 자리 숫자 */
  number: string;
  challenge?: string;
}
/** QR을 띄운 기기가 기다리는 동안 */
export interface Waiting extends Ask {
  open(sealed: string): Promise<Bundle>;
}

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const POINT = 65;
const enc = new TextEncoder();
const url64 = (b: Uint8Array) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = (s: string) => fromB64(s.replace(/-/g, '+').replace(/_/g, '/'));
const digest = async (name: string, pub: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...enc.encode(name), 0, ...pub])));

async function describe(pub: Uint8Array<ArrayBuffer>, tail: string): Promise<Ask> {
  const [id, n] = await Promise.all([digest('journal box 1', pub), digest('journal number 1', pub)]);
  return {
    // 모든 공개 열쇠는 0x04로 시작하므로 QR에는 넣지 않는다
    text: url64(pub.subarray(1)) + (tail && `.${tail}`),
    way: !tail ? 'relay' : tail === 'd' ? 'dropbox' : 'code',
    pub,
    id: [...id.subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join(''),
    number: String(10 + (new DataView(n.buffer).getUint32(0) % 90)),
    ...(tail.length > 1 && { challenge: tail })
  };
}

/** 양쪽이 같은 값을 얻는다. 어느 두 열쇠로 만들었는지까지 넣어 다른 QR에 다시 쓰지 못하게 한다. */
async function shared(own: CryptoKey, other: Uint8Array<ArrayBuffer>, asked: Uint8Array, answered: Uint8Array): Promise<CryptoKey> {
  const pub = await crypto.subtle.importKey('raw', other, CURVE, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, own, 256);
  const k = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array([...asked, ...answered]), info: enc.encode('journal in 1') }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const pubOf = async (k: CryptoKeyPair) => new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey));

/** QR을 띄울 준비를 한다. 코드로 받을 때는 드롭박스에 낼 challenge를 함께 적는다. */
export async function wait(way: Way, challenge = ''): Promise<Waiting> {
  const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  const pub = await pubOf(pair);
  const asked = await describe(pub, way === 'relay' ? '' : way === 'dropbox' ? 'd' : challenge);
  return {
    ...asked,
    async open(sealed) {
      let old = false;
      try {
        const [from, iv, ct] = sealed.split('.').map(un64);
        const key = await shared(pair.privateKey, from, pub, from);
        const b = readJson(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(asked.id) }, key, ct)), (v) => (isObj(v) ? v : null));
        const ok = fixBundle(b);
        if (ok && !ok.room === (way === 'dropbox') && fromB64(ok.raw).length === 32) return ok;
        old = !!b && way !== 'dropbox';
      } catch {
        /* 아래에서 알린다 */
      }
      // 8.7까지의 앱은 화면마다 폴더를 고르거나 모든 메모를 여는 열쇠를 건넸다
      throw new Error(old ? '휴대폰의 앱을 새 버전으로 바꾼 다음 다시 해 주세요' : '받은 로그인 정보를 풀 수 없습니다. 새 QR로 다시 해 주세요');
    }
  };
}

/** QR에서 읽은 글. Journal의 QR이 아니면 null */
export async function readAsk(text: string): Promise<Ask | null> {
  const m = /^([\w-]{86})(?:\.(d|[\w-]{43}))?$/.exec(text);
  if (!m) return null;
  const pub = new Uint8Array(POINT);
  pub[0] = 4;
  pub.set(un64(m[1]), 1);
  // 곡선 위에 없는 점이면 열쇠가 아니다
  if (!(await crypto.subtle.importKey('raw', pub, CURVE, false, []).catch(() => null))) return null;
  return describe(pub, m[2] ?? '');
}
/** QR을 띄운 기기만 풀 수 있게 감싼다 */
export async function sealFor(ask: Ask, b: Bundle): Promise<string> {
  const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  const pub = await pubOf(pair);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await shared(pair.privateKey, ask.pub, ask.pub, pub);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(ask.id) }, key, enc.encode(JSON.stringify(b)));
  return [pub, iv, new Uint8Array(ct)].map(url64).join('.');
}
