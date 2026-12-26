import { kvGet, kvSet } from './db';
import type { Vault } from './model';
import { fromB64, toB64, unwrap, wrap } from './vault';

/*
 * 암호화의 열쇠. 무작위로 만든 데이터 열쇠 하나로 모든 파일을 감싸고, 그 열쇠를 암호와 복구 열쇠로 따로따로 감싸 암호화한 폴더의 vault.json에 둔다.
 * 암호를 바꾸면 vault.json만 다시 쓴다. 암호와 복구 열쇠는 어디에도 저장하지 않는다. 둘 다 잃으면 아무도 열 수 없다.
 * 암호를 넣은 집의 기기는 데이터 열쇠를 이 기기에 두고, 회사 PC는 열 때마다 암호로 푼다.
 */
export interface VaultFile {
  v: 1;
  id: string;
  /** 암호로 감싼 것 */
  pass: Vault;
  /** 복구 열쇠로 감싼 것 */
  spare: Vault;
  at: number;
}
/** /Journal/where.json. 암호화해 둔 곳을 다른 기기에 알린다 */
export interface Where {
  v: 1;
  /** moving: 어느 기기가 옮기는 중이다. 다른 기기는 기다린다 */
  state: 'moving' | 'done';
  /** 드롭박스 안에서의 경로. 드롭박스의 언어에 따라 /Apps가 /앱이기도 하다 */
  root: string;
  /** vault.json의 고유 번호(id:…). 폴더를 옮겨도 바뀌지 않는다 */
  file: string;
  id: string;
  /** 앱 폴더만 보는 드롭박스 앱의 App key. 회사 PC를 연결할 때 쓴다 */
  key: string;
  by: string;
  at: number;
}
/** 이 기기가 가진 것 */
export interface Safe {
  /** 데이터 열쇠. 회사 PC에는 브라우저 잠금으로 감싸진 채로만 있다 */
  raw: string;
  root: string;
  vault: VaultFile;
  /** 집의 기기만 */
  where?: Where;
  /** 회사 PC처럼 암호화한 폴더만 볼 수 있다 */
  work?: true;
}
export const loadSafe = async () => (await kvGet<Safe | null>('safe')) ?? null;
export const saveSafe = (s: Safe | null) => kvSet('safe', s);

export const PASS_MIN = 8;
/** 고칠 것이 있으면 까닭 */
export function weak(password: string): string | null {
  const p = password.normalize('NFC');
  if ([...p].length < PASS_MIN) return `${PASS_MIN}자리 이상으로 정해 주세요`;
  if (/^\d+$/.test(p)) return '숫자로만 된 암호는 금방 풀립니다. 글자를 섞어 주세요';
  if (new Set(p).size < 5) return '같은 글자가 너무 많습니다';
  if (/^(password|qwerty|asdf|abcd|1234)/i.test(p) && [...p].length < 12) return '너무 흔한 암호입니다';
  return null;
}

/* ---------- 복구 열쇠 ---------- */
/** 헷갈리는 I, L, O, U를 뺀 서른두 글자 */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DATA = 26;
/** 잘못 옮겨 적은 것을 알아보는 두 글자. 한 글자를 틀리거나 이웃한 두 글자의 자리가 바뀌면 언제나 달라진다. */
function tail(s: string): string {
  let n = 7;
  for (const c of s) n = (n * 3 + LETTERS.indexOf(c) + 1) % 1021;
  return LETTERS[n >> 5] + LETTERS[n & 31];
}
export function newSpare(): string {
  const s = [...crypto.getRandomValues(new Uint8Array(DATA))].map((x) => LETTERS[x & 31]).join('');
  return showSpare(s + tail(s));
}
export const showSpare = (s: string) => s.match(/.{1,4}/g)!.join('-');
/** 적은 것을 다듬는다. 잘못 적었으면 null */
export function readSpare(s: string): string | null {
  const t = s.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '');
  return t.length === DATA + 2 && [...t].every((c) => LETTERS.includes(c)) && tail(t.slice(0, DATA)) === t.slice(DATA) ? t : null;
}

/* ---------- 열쇠 파일 ---------- */
const newId = () => toB64(crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, 'x');
export async function makeVault(password: string, spare: string): Promise<{ vault: VaultFile; raw: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const [pass, back] = await Promise.all([wrap(password, raw), wrap(readSpare(spare)!, raw)]);
  return { raw: toB64(raw), vault: { v: 1, id: newId(), pass, spare: back, at: Date.now() } };
}
export function parseVault(text: string): VaultFile {
  let v: VaultFile | null = null;
  try {
    v = JSON.parse(text);
  } catch {
    /* 아래에서 알린다 */
  }
  if (!v?.id || !v.pass?.wrapped || !v.spare?.wrapped) throw new Error('암호화한 폴더의 열쇠 파일이 깨져 있습니다. 드롭박스 홈페이지에서 vault.json의 이전 버전을 되돌려 주세요');
  return v;
}
/** 암호나 복구 열쇠로 연다. 틀리면 null */
export async function openWith(v: VaultFile, typed: string): Promise<string | null> {
  const spare = readSpare(typed);
  const raw = (await unwrap(v.pass, typed)) ?? (spare && (await unwrap(v.spare, spare)));
  return raw ? toB64(raw) : null;
}
export const rewrap = async (v: VaultFile, raw: string, password: string): Promise<VaultFile> => ({ ...v, pass: await wrap(password, fromB64(raw)), at: Date.now() });
export const respare = async (v: VaultFile, raw: string, spare: string): Promise<VaultFile> => ({ ...v, spare: await wrap(readSpare(spare)!, fromB64(raw)), at: Date.now() });
