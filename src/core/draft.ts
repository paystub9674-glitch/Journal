import type { JSONContent } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { isShutText, open, openText, shut, shutText } from './atrest';
import { db, inMemory, kvAll, kvDrop, kvSet, lose, run } from './db';
import { fixDoc, isObj, readJson } from './shape';

/*
 * 글자를 칠 때마다 이 기기에 바로 적어 두는 초안.
 * 메모에 옮겨 적기(0.4초 뒤) 전에 앱이 꺼져도 다음에 켤 때 이것으로 되살린다.
 * 잠겨진 메모는 초안을 만들지 않는다. 암호화하지 않은 글이 기기에 남기 때문이다.
 */
export interface Draft {
  id: string;
  title?: string;
  content?: JSONContent;
  at: number;
}
/** 적을 때는 본문을 이미 글자로 바꾼 것(json)으로 받는다. 저장소에도 그대로 적어 다시 풀고 묶지 않는다. */
type Written = Omit<Draft, 'content'> & { json?: string };
const KEY = 'typing:';

/** 글자 하나를 치면 그 줄만 새것이고 나머지 줄은 전과 같은 것이다. 줄마다 바꾼 글자를 기억해 고친 줄만 다시 바꾼다. */
const lines = new WeakMap<Node, string>();
export const jsonOf = (doc: Node): string => {
  const out: string[] = [];
  doc.forEach((n) => {
    let s = lines.get(n);
    if (s === undefined) lines.set(n, (s = JSON.stringify(n.toJSON())));
    out.push(s);
  });
  return `{"type":${JSON.stringify(doc.type.name)},"content":[${out.join(',')}]}`;
};
/** 초안 하나가 깨져 있으면 그것만 버린다 */
const fixDraft = (v: unknown): Draft | null => {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.at !== 'number' || (v.title !== undefined && typeof v.title !== 'string')) return null;
  const content = v.content === undefined ? null : fixDoc(v.content);
  return { id: v.id, at: v.at, ...(v.title === undefined ? {} : { title: v.title }), ...(content ? { content } : {}) };
};
const readable = (v: unknown): Draft | null => {
  if (!isObj(v)) return null;
  const { json, ...d } = v;
  const content = typeof json === 'string' ? readJson(json, (x) => x) : d.content;
  try {
    return typeof json === 'string' && !content ? null : fixDraft({ ...d, ...(content ? { content } : {}) });
  } catch {
    return null;
  }
};

let base: Awaited<ReturnType<typeof db>> | null = null;
void Promise.resolve().then(db).then((d) => (base = d), () => {});

/**
 * 쓰기와 마치기를 한 번에 보낸다. 답을 기다리지 않으므로, 이 함수가 끝난 뒤에는 화면이 바로 꺼져도 적힌다.
 */
export async function putNow(key: string, value: unknown): Promise<void> {
  if (inMemory()) return kvSet(key, value);
  for (let i = 0; i < 2; i++) {
    const d = base ?? await db();
    base = d;
    try {
      const tx = d.transaction('kv', 'readwrite', { durability: 'relaxed' });
      tx.done.catch(() => {});
      void tx.store.put(shut(value), key).catch(() => {});
      tx.commit();
      return await tx.done;
    } catch (e) {
      // 연결이 끊겼으면 새로 열어 한 번 더 적는다. 다른 탭이 저장소를 새 판으로 바꾸는 중이면 곧 화면이 새로 열린다.
      if (!lose(d, e)) return;
      if (base === d) base = null;
    }
  }
}
/*
 * 마지막 글자를 치고 곧바로 탭을 닫으면 브라우저가 줄 서 있던 쓰기를 버리는 수가 있다. 줄을 서지 않는 localStorage에도 적어 둔다.
 * 다만 이쪽은 디스크에 늦게 적으므로 앱이나 컴퓨터가 꺼지는 일은 위의 저장소가 맡는다.
 */
const QUICK_MAX = 300_000;
const quick = {
  put({ json, ...d }: Written) {
    if (inMemory()) return;
    try {
      const s = shutText(json === undefined ? JSON.stringify(d) : `${JSON.stringify(d).slice(0, -1)},"content":${json}}`);
      if (s.length < QUICK_MAX) localStorage.setItem(KEY + d.id, s);
      else localStorage.removeItem(KEY + d.id);
    } catch {
      // 자리가 없거나 막혀 있으면 위의 저장소만 쓴다
    }
  },
  all(): Draft[] {
    if (inMemory()) return [];
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(KEY)).flatMap((k) => quick.read(k) ?? []);
    } catch {
      return [];
    }
  },
  read(k: string): Draft | null {
    try {
      return readJson(openText(localStorage.getItem(k) ?? ''), fixDraft);
    } catch {
      return null;
    }
  },
  drop(id: string, at?: number) {
    try {
      if (at === undefined || quick.all().find((d) => d.id === id)?.at === at) localStorage.removeItem(KEY + id);
    } catch {
      // 위와 같다
    }
  }
};
/*
 * 적는 데 걸린 시간의 열 배는 쉬었다가 다시 적는다. 짧은 메모는 글자마다 바로 적히고, 아주 긴 메모도 화면이 멈칫하지 않는다.
 * 쉬는 동안 친 것은 쉬는 때가 끝나거나 화면이 가려질 때 적는다.
 */
const REST = 10;
let wait: { id: string; make: () => Written; timer: ReturnType<typeof setTimeout> } | null = null;
let free = 0;
function write(make: () => Written) {
  const from = performance.now();
  const d = make();
  quick.put(d);
  void putNow(KEY + d.id, d);
  const to = performance.now();
  free = to + (to - from > 2 ? Math.min((to - from) * REST, 400) : 0);
}
/** 아직 적지 않은 초안을 바로 적는다 */
export function settleDraft() {
  if (!wait) return;
  clearTimeout(wait.timer);
  const { make } = wait;
  wait = null;
  write(make);
}
globalThis.addEventListener?.('pagehide', settleDraft);
globalThis.document?.addEventListener('visibilitychange', settleDraft);
/** @param make 적을 때 부른다. 쉬는 동안에는 부르지 않는다 */
export function keepDraft(id: string, make: () => Written) {
  if (wait && wait.id !== id) settleDraft();
  if (wait) return void (wait.make = make);
  const left = free - performance.now();
  if (left <= 0) return write(make);
  wait = { id, make, timer: setTimeout(settleDraft, left) };
}
/** @param at 주면 그때 적은 초안일 때만 지운다. 되살리는 사이 새로 친 글의 초안을 지우지 않기 위해서다. */
export async function dropDraft(id: string, at?: number): Promise<void> {
  if (wait?.id === id && at === undefined) {
    clearTimeout(wait.timer);
    wait = null;
  }
  quick.drop(id, at);
  if (at === undefined) return kvDrop(KEY + id);
  await run(async (d) => {
    const tx = d.transaction('kv', 'readwrite');
    if ((open((await tx.store.get(KEY + id)) as Draft | undefined)?.at ?? Infinity) <= at) await tx.store.delete(KEY + id);
    await tx.done;
  });
}
/** 두 곳에 적힌 것 가운데 나중 것 */
export async function allDrafts(): Promise<Draft[]> {
  const all = new Map<string, Draft>();
  for (const d of [...(await kvAll<unknown>(KEY)).flatMap((x) => readable(x) ?? []), ...quick.all()])
    if (!all.has(d.id) || d.at > all.get(d.id)!.at) all.set(d.id, d);
  return [...all.values()];
}
/** 잠금을 켜거나 끈 뒤 localStorage에 남은 초안도 같은 모양으로 바꾼다 */
export function turnQuick() {
  for (const k of Object.keys(localStorage).filter((x) => x.startsWith(KEY))) {
    const s = localStorage.getItem(k)!;
    const next = shutText(openText(s));
    if (isShutText(next) !== isShutText(s)) localStorage.setItem(k, next);
  }
}
export const wipeQuick = () => Object.keys(localStorage).filter((x) => x.startsWith(KEY)).forEach((k) => localStorage.removeItem(k));
