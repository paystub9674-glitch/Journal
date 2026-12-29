import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { kvGet, kvSet } from './db';
import type { Vault } from './model';
import { fixVaultFile, readJson } from './shape';
import { fromB64, toB64, unwrap, wrap } from './vault';

/*
 * 암호화의 열쇠. 무작위로 만든 데이터 열쇠 하나로 모든 파일을 감싸고, 그 열쇠를 복구 열쇠로 감싸 암호화한 폴더의 vault.json에 둔다.
 * 데이터 열쇠는 로그인한 기기마다 하나씩 가지고 있고, 새 기기에는 QR로 건넨다(pair.ts). 외워야 하는 암호는 없다.
 * 복구 열쇠는 종이에만 적는다. 로그인한 기기를 모두 잃고 복구 열쇠도 잃으면 아무도 열 수 없다.
 */
export interface VaultFile {
  v: 1;
  id: string;
  /** 복구 열쇠로 감싼 데이터 열쇠 */
  spare: Vault;
  at: number;
  /** 어느 기기가 암호화를 끄는 중이다. 이 파일은 모든 기기가 보므로 여기에 적어 기다리게 한다. done이면 모두 풀어 원래 자리로 돌려놓았다 */
  undo?: { by: string; at: number; done?: true };
}
/** /Journal/where.json. 암호화해 둔 곳을 다른 기기에 알린다 */
export interface Where {
  v: 1;
  /** moving: 어느 기기가 옮기는 중이다. 다른 기기는 기다린다. off: 암호화를 끄고 원래 자리로 돌려놓았다 */
  state: 'moving' | 'done' | 'off';
  /** 드롭박스 안에서의 경로. 드롭박스의 언어에 따라 /Apps가 /앱이기도 하다 */
  root: string;
  /** vault.json의 고유 번호(id:…). 폴더를 옮겨도 바뀌지 않는다 */
  file: string;
  id: string;
  /** 앱 폴더만 보는 드롭박스 앱의 App key */
  key: string;
  by: string;
  at: number;
}
/** 이 기기가 가진 것 */
export interface Safe {
  /** 데이터 열쇠 */
  raw: string;
  root: string;
  vault: VaultFile;
  /** 2차 로그인한 기기만 */
  where?: Where;
  /** 드롭박스 전체를 보지 못하는 연결이다. 1차 로그인한 화면과, 8.7까지 QR로 모든 메모를 열어 둔 기기가 그렇다. */
  lite?: true;
}
export const loadSafe = async () => (await kvGet<Safe | null>('safe')) ?? null;
export const saveSafe = (s: Safe | null) => kvSet('safe', s);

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

/**
 * 상주 기기가 만드는 백업의 암호. 데이터 열쇠에서 만들므로 이 기기에 암호를 따로 적어 두지 않는다.
 * 백업에는 열쇠 파일(VaultFile)을 함께 넣어, 복구 열쇠만 있으면 드롭박스 없이도 열 수 있다.
 */
export const backupKey = (raw: string): string => toB64(hmac(sha256, fromB64(raw), new TextEncoder().encode('journal backup 1')));

/* ---------- 열쇠 파일 ---------- */
const newId = () => toB64(crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, 'x');
export async function makeVault(spare: string): Promise<{ vault: VaultFile; raw: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return { raw: toB64(raw), vault: { v: 1, id: newId(), spare: await wrap(readSpare(spare)!, raw), at: Date.now() } };
}
export function parseVault(text: string): VaultFile {
  const v = readJson(text, fixVaultFile);
  if (!v) throw new Error('암호화한 폴더의 열쇠 파일이 깨져 있습니다. 드롭박스 홈페이지에서 vault.json의 이전 버전을 되돌려 주세요');
  return v;
}
/** 복구 열쇠로 연다. 틀리면 null */
export async function openWith(v: VaultFile, typed: string): Promise<string | null> {
  const spare = readSpare(typed);
  const raw = spare && (await unwrap(v.spare, spare));
  return raw ? toB64(raw) : null;
}
export const respare = async (v: VaultFile, raw: string, spare: string): Promise<VaultFile> => ({ ...v, spare: await wrap(readSpare(spare)!, fromB64(raw)), at: Date.now() });
