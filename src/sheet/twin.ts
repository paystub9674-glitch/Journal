import type { InkDoc } from './ink';
import { snap } from './over';

/*
 * 같은 필기를 연 두 창(안드로이드의 창 둘, 브라우저의 탭 둘)을 맞춘다.
 * 획을 그을 때마다 이 기기 안에서만 넘기고, 저장하고 올리는 것은 각 창이 전처럼 한다.
 */
interface Word {
  key: string;
  from: string;
  /** hi는 방금 열었으니 지금의 모습을 달라는 말, bye는 닫는다는 말 */
  k: 'hi' | 'doc' | 'bye';
  doc?: InkDoc;
  /** 몇 번째로 보낸 모습인지 */
  n: number;
  /** 이 창이 창마다 몇 번째 모습까지 받았는지 */
  seen: Record<string, number>;
}
export interface Line { postMessage(w: unknown): void; onmessage: ((e: MessageEvent) => void) | null; close(): void }

/** 이어 긋는 획을 한 번에 모아 보내는 시간(ms) */
const WAIT = 60;
/** 엇갈렸을 때 견주려고 기억하는, 보낸 모습의 수 */
const KEEP = 12;

export interface Twin {
  /** 여기서 고쳤다 */
  tell: () => void;
  close: () => void;
}

/**
 * @param key 어느 필기인지
 * @param doc 지금의 모습
 * @param take 다른 창의 모습을 받았다. was는 둘이 갈라지기 전의 모습이다.
 */
export function linkTwin(key: string, doc: () => InkDoc | null, take: (theirs: InkDoc, was: InkDoc) => void, line: Line | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('journal-ink')): Twin {
  const born = doc();
  if (!line || !born) return { tell: () => {}, close: () => {} };
  const from = Math.random().toString(36).slice(2);
  const others = new Set<string>();
  const seen: Record<string, number> = {};
  /** 보낸 모습들과, 창마다 마지막으로 받은 모습. k는 그 창이 그때까지 받은 내 것의 번호다 */
  const sent = new Map<number, InkDoc>([[0, snap(born)]]);
  const heard = new Map<string, { k: number; doc: InkDoc }>();
  let n = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const say = (k: Word['k'], d?: InkDoc) => line.postMessage({ key, from, k, n, seen: { ...seen }, ...(d && { doc: d }) } satisfies Word);
  const send = () => {
    clearTimeout(timer);
    timer = undefined;
    const d = doc();
    if (!d) return;
    sent.set(++n, snap(d));
    if (sent.size > KEEP) sent.delete(sent.keys().next().value!);
    say('doc', d);
  };
  line.onmessage = (e: MessageEvent<Word>) => {
    const w = e.data;
    if (w.key !== key || w.from === from) return;
    if (w.k === 'bye') return void others.delete(w.from);
    const fresh = !others.has(w.from);
    others.add(w.from);
    if (w.k === 'hi') return send();
    seen[w.from] = w.n;
    const [k, last] = [w.seen[from] ?? 0, heard.get(w.from)];
    const was = last && last.k >= k ? last.doc : (sent.get(k) ?? sent.values().next().value!);
    heard.set(w.from, { k, doc: w.doc! });
    take(w.doc!, was);
    // 처음 만난 창에는 이쪽에만 있는 것도 알린다
    if (fresh && !k) send();
  };
  say('hi');
  return {
    tell: () => { if (others.size) timer ??= setTimeout(send, WAIT); },
    close: () => {
      if (timer !== undefined) send();
      say('bye');
      line.onmessage = null;
      line.close();
    }
  };
}
