import { Capacitor, registerPlugin } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import { isNative } from '../core/native';

/*
 * 다른 사이트를 읽는 통로. 웹 화면은 브라우저 규칙 때문에 다른 사이트를 직접 읽지 못하므로
 * 휴대폰 앱에서는 앱이, PC에서는 확장 프로그램(extension/)이 대신 읽는다.
 */
export interface Got {
  status: number;
  /** 옮겨 간 뒤의 마지막 주소 */
  url: string;
  type: string;
  body: Blob;
}
interface Reply { status: number; url: string; type: string; data: string }

interface WebPagesPlugin {
  get(o: { url: string; max: number }): Promise<Reply>;
  /** 화면 뒤에서 페이지를 열어 MHTML 파일로 저장한다 */
  snap(o: { url: string }): Promise<{ path: string }>;
  drop(o: { path: string }): Promise<void>;
}
const WebPages = registerPlugin<WebPagesPlugin>('WebPages');

/** 확장 프로그램과 앱이 주고받는 말이 바뀌면 함께 올린다 (extension/manifest.json) */
export const EXTENSION = 2;

let via: 'app' | 'extension' | 'old' | null = isNative ? 'app' : null;
const subs = new Set<() => void>();
export const grabber = () => via;
export const useGrabber = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => via);
/** 상주 기기가 Wi-Fi에서 벗어났거나 앱 화면이 대신 하고 있을 때 쉰다 */
let held = false;
export const holdGrab = (on: boolean) => void (held = on);
export const canGrab = () => !held && (via === 'app' || via === 'extension');

const blobOf = (b64: string, type: string) => {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return new Blob([u], { type });
};

/* ---------- 확장 프로그램 ---------- */
let seq = 0;
const waits = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
function ask<T>(op: 'get' | 'snap' | 'fire', args: object, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const id = ++seq;
    waits.set(id, { ok: ok as (v: never) => void, no });
    setTimeout(() => waits.delete(id) && no(new Error('시간 안에 받지 못했습니다')), ms);
    window.postMessage({ journal: 'ask', id, op, ...args }, location.origin);
  });
}

/** @param ready 확장 프로그램이 있다는 것을 알았을 때 */
export function listenExtension(ready: () => void) {
  if (isNative || !location.protocol.startsWith('http')) return;
  window.addEventListener('message', (e) => {
    const m = e.data as { journal?: string; id?: number; version?: number; error?: string; value?: never } | null;
    if (e.source !== window || e.origin !== location.origin || !m) return;
    if (m.journal === 'here') {
      const now = (m.version ?? 0) >= EXTENSION ? 'extension' : 'old';
      if (via === now) return;
      via = now;
      subs.forEach((f) => f());
      if (canGrab()) ready();
    } else if (m.journal === 'reply') {
      const w = waits.get(m.id!);
      waits.delete(m.id!);
      if (m.error) w?.no(new Error(m.error));
      else w?.ok(m.value!);
    }
  });
  window.postMessage({ journal: 'hello' }, location.origin);
}

/* ---------- 읽기 ---------- */
export async function get(url: string, max: number): Promise<Got> {
  const r = via === 'app' ? await WebPages.get({ url, max }) : await ask<Reply>('get', { url, max }, 30_000);
  return { status: r.status, url: r.url, type: r.type, body: blobOf(r.data, r.type.split(';')[0]) };
}

/** PC 확장 프로그램으로 Claude 예약 작업을 부른다 */
export const fire = (routine: string, token: string, text: string) =>
  ask<{ status: number; data: { claude_code_session_url?: string } | null }>('fire', { routine, token, text }, 40_000);

/** 브라우저로 열었는데도 사이트가 페이지 대신 오류를 보냈다 */
export class Denied extends Error {
  constructor(readonly status: number) { super('사이트가 페이지를 보내지 않았습니다'); }
}
export async function snap(url: string): Promise<Blob> {
  if (via !== 'app') return blobOf((await ask<{ data: string }>('snap', { url }, 90_000)).data, 'multipart/related');
  const { path } = await WebPages.snap({ url }).catch((e: Error) => {
    const code = /^HTTP (\d{3})$/.exec(e.message)?.[1];
    throw code ? new Denied(Number(code)) : e;
  });
  try {
    return new Blob([await (await fetch(Capacitor.convertFileSrc(path))).arrayBuffer()], { type: 'multipart/related' });
  } finally {
    void WebPages.drop({ path });
  }
}
