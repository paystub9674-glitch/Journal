import type { JSONContent } from '@tiptap/core';
import { Fragment, type Node } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';

/** 견줄 문단이 이보다 많으면 나누어 찾지 않는다(앞뒤의 같은 문단은 세지 않는다) */
const MOST = 600;

const kids = (n: Node): Node[] => Array.from({ length: n.childCount }, (_, i) => n.child(i));

/** 달라진 문단의 묶음 [옛 앞, 옛 뒤, 새 앞, 새 뒤]. 앞에서부터 차례로 준다. */
export function hunks<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): [number, number, number, number][] {
  let head = 0;
  while (head < a.length && head < b.length && same(a[head], b[head])) head++;
  let [ae, be] = [a.length, b.length];
  while (ae > head && be > head && same(a[ae - 1], b[be - 1])) { ae--; be--; }
  if (head === ae && head === be) return [];
  const [n, m] = [ae - head, be - head];
  if (n > MOST || m > MOST) return [[head, ae, head, be]];
  // 가장 길게 이어지는 같은 문단들
  const long = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) long[i][j] = same(a[head + i], b[head + j]) ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
  const out: [number, number, number, number][] = [];
  let [i, j, si, sj] = [0, 0, 0, 0];
  const cut = () => { if (i > si || j > sj) out.push([head + si, head + i, head + sj, head + j]); };
  while (i < n && j < m) {
    if (same(a[head + i], b[head + j])) { cut(); i++; j++; [si, sj] = [i, j]; }
    else if (long[i + 1][j] >= long[i][j + 1]) i++;
    else j++;
  }
  [i, j] = [n, m];
  cut();
  return out;
}

/** 묶음 하나에서 실제로 달라진 글자만 바꾼다. at과 to는 옛 글과 새 글에서 묶음이 시작하는 자리다. */
function swap(tr: Transaction, next: Node, at: number, to: number, was: Fragment, now: Fragment) {
  const start = was.findDiffStart(now);
  if (start === null) return;
  let { a, b } = was.findDiffEnd(now)!;
  // 같은 글자가 이어지면 앞에서 센 것과 뒤에서 센 것이 겹친다
  const over = start - Math.min(a, b);
  if (over > 0) { a += over; b += over; }
  const [f, t, nf, nt] = [tr.doc.resolve(at + start), tr.doc.resolve(at + a), next.resolve(to + start), next.resolve(to + b)];
  // 한 문단 안에서만 달라졌으면 그 글자만, 아니면 문단째로 바꾼다
  if (f.parent.inlineContent && f.sameParent(t) && nf.parent.inlineContent && nf.sameParent(nt)) tr.replace(f.pos, t.pos, next.slice(nf.pos, nt.pos));
  else tr.replaceWith(at, at + was.size, now);
}

/** 글을 next로 바꾼다. @returns 바꾼 결과가 next와 똑같으면 true */
export function patch(tr: Transaction, next: Node): boolean {
  const [a, b] = [kids(tr.doc), kids(next)];
  const sum = (l: Node[]) => l.reduce<number[]>((o, n) => { o.push(o.at(-1)! + n.nodeSize); return o; }, [0]);
  const [at, to] = [sum(a), sum(b)];
  // 뒤에서부터 바꾸면 앞의 자리가 그대로다
  for (const [i, ie, j, je] of hunks(a, b, (x, y) => x.eq(y)).reverse()) swap(tr, next, at[i], to[j], Fragment.from(a.slice(i, ie)), Fragment.from(b.slice(j, je)));
  return tr.doc.eq(next);
}

/**
 * 다른 기기에서 고친 글로 바꾼다. 통째로 갈아 끼우면 고르던 글과 커서, 안드로이드의 손잡이가 사라지므로 달라진 곳만 바꾼다.
 * 받은 글에 이 편집기가 모르는 것이 있거나 바꾼 결과가 받은 글과 다르면 예전처럼 통째로 바꾼다.
 */
export function renew(ed: Editor, json: JSONContent): void {
  try {
    const next = ed.schema.nodeFromJSON(json);
    next.check();
    const tr = ed.state.tr.setMeta('preventUpdate', true);
    if (patch(tr, next)) return tr.docChanged ? ed.view.dispatch(tr) : undefined;
  } catch { /* 아래에서 통째로 바꾼다 */ }
  ed.commands.setContent(json, { emitUpdate: false });
}
