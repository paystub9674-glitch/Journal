import type { JSONContent } from '@tiptap/core';
import { isShutText, open, openText, shut, shutText } from './atrest';
import { db, kvAll, kvDrop } from './db';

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
const KEY = 'typing:';

let base: Awaited<ReturnType<typeof db>> | null = null;
void Promise.resolve().then(db).then((d) => (base = d), () => {});

/**
 * 쓰기와 마치기를 한 번에 보낸다. 답을 기다리지 않으므로, 이 함수가 끝난 뒤에는 화면이 바로 꺼져도 적힌다.
 */
export async function putNow(key: string, value: unknown): Promise<void> {
  base ??= await db();
  try {
    const tx = base.transaction('kv', 'readwrite', { durability: 'relaxed' });
    void tx.store.put(shut(value), key).catch(() => {});
    tx.commit();
    await tx.done;
  } catch {
    // 다른 탭이 저장소를 새 판으로 바꾸는 중이다. 곧 화면이 새로 열린다.
  }
}
/*
 * 마지막 글자를 치고 곧바로 탭을 닫으면 브라우저가 줄 서 있던 쓰기를 버리는 수가 있다. 줄을 서지 않는 localStorage에도 적어 둔다.
 * 다만 이쪽은 디스크에 늦게 적으므로 앱이나 컴퓨터가 꺼지는 일은 위의 저장소가 맡는다.
 */
const QUICK_MAX = 300_000;
const quick = {
  put(d: Draft) {
    try {
      const s = shutText(JSON.stringify(d));
      if (s.length < QUICK_MAX) localStorage.setItem(KEY + d.id, s);
      else localStorage.removeItem(KEY + d.id);
    } catch {
      // 자리가 없거나 막혀 있으면 위의 저장소만 쓴다
    }
  },
  all(): Draft[] {
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(KEY)).map((k) => JSON.parse(openText(localStorage.getItem(k)!)) as Draft);
    } catch {
      return [];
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
export function keepDraft(d: Draft) {
  quick.put(d);
  void putNow(KEY + d.id, d);
}
/** @param at 주면 그때 적은 초안일 때만 지운다. 되살리는 사이 새로 친 글의 초안을 지우지 않기 위해서다. */
export async function dropDraft(id: string, at?: number): Promise<void> {
  quick.drop(id, at);
  if (at === undefined) return kvDrop(KEY + id);
  const tx = (await db()).transaction('kv', 'readwrite');
  if ((open((await tx.store.get(KEY + id)) as Draft | undefined)?.at ?? Infinity) <= at) await tx.store.delete(KEY + id);
  await tx.done;
}
/** 두 곳에 적힌 것 가운데 나중 것 */
export async function allDrafts(): Promise<Draft[]> {
  const all = new Map<string, Draft>();
  for (const d of [...(await kvAll<Draft>(KEY)), ...quick.all()])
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
