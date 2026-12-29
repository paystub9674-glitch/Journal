import type { JSONContent } from '@tiptap/core';
import { docText, type Attachment, type Note } from './model';

/*
 * 겹친 글. 두 기기에서 같은 메모를 함께 고치면 나중 글이 메모에 남고, 밀려난 글은 '(겹친 수정본)'이라는 사본이 된다.
 * 여기서는 그 짝을 찾고, 두 글을 줄마다 견주고, 고른 줄로 새 글을 짓는다.
 */
const TAIL = /\s*\(겹친 수정본\)\s*$/;
export const copyTitle = (title: string) => `${title || '제목 없음'} (겹친 수정본)`;
/** 사본에 붙인 말을 뗀 제목 */
export const plainTitle = (title: string): string => {
  const t = title.replace(TAIL, '');
  return t === title ? title : t === '제목 없음' ? '' : plainTitle(t);
};

export interface Fork { note: Note; copy: Note }
const linesOf = (n: Note) => new Set(n.text.split('\n').map((l) => l.trim()).filter(Boolean));

/** 아직 견주지 않은 겹친 글. 원래 메모가 없어졌으면 견줄 것이 없으므로 여느 메모로 본다 */
export function forksOf(notes: readonly Note[]): Fork[] {
  // copyOf가 빈 글자면 둘 다 남기기로 한 것이고, 없으면 8.7까지 만든 사본이거나 여느 메모다
  const copies = notes.filter((n) => !n.trashed && (n.copyOf ?? TAIL.test(n.title)));
  if (!copies.length) return [];
  const live = new Map(notes.filter((n) => !n.trashed).map((n) => [n.id, n]));
  const out: Fork[] = [];
  for (const copy of copies) {
    const note = copy.copyOf ? live.get(copy.copyOf) : guess(copy, live);
    if (note && note.id !== copy.id) out.push({ note, copy });
  }
  return out.sort((a, b) => b.copy.createdAt - a.copy.createdAt || b.copy.updatedAt - a.copy.updatedAt);
}
/** 어느 메모의 사본인지 적어 두지 않은 것은 제목과 글로 찾는다 */
function guess(copy: Note, live: Map<string, Note>): Note | undefined {
  const title = plainTitle(copy.title);
  const same = [...live.values()].filter((n) => n.id !== copy.id && n.title.trim() === title.trim() && !TAIL.test(n.title));
  if (same.length < 2 && title) return same[0];
  const mine = linesOf(copy);
  const near = same.map((n) => ({ n, k: [...linesOf(n)].filter((l) => mine.has(l)).length })).sort((a, b) => b.k - a.k)[0];
  // 제목이 없는 메모끼리는 같은 줄이 하나라도 있어야 짝으로 본다
  return near && (near.k > 0 || title) ? near.n : undefined;
}

/* ---------- 줄로 나누기 ---------- */
/** 본문의 한 줄. 목록은 항목 하나가, 표와 사진은 통째로 한 줄이다 */
export interface Piece {
  /** 같은 줄인지 가리는 값 */
  key: string;
  text: string;
  node: JSONContent;
  /** 목록의 말머리 */
  mark?: string;
  /** 이 항목이 들어 있던 목록 */
  wrap?: Pick<JSONContent, 'type' | 'attrs'>;
  /** 목록의 첫 항목 */
  start?: boolean;
  /** 사진, 파일, 스케치면 그 첨부 */
  att?: Attachment;
}
export interface Side { title: string; content: JSONContent | null; attachments: Attachment[] }
const LISTS: Record<string, true> = { bulletList: true, orderedList: true, taskList: true };

/** 속성을 적은 차례나 비어 있는 속성이 달라도 같은 것으로 본다. 필기를 고친 첨부는 다른 것이다. */
function keyOf(n: JSONContent, files: Map<string, Attachment>): unknown {
  const attrs = Object.entries(n.attrs ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false).sort(([a], [b]) => (a < b ? -1 : 1));
  const a = files.get(n.attrs?.attId as string);
  return [
    n.type, n.text ?? 0, attrs, a ? [a.id, a.ink ?? 0] : 0,
    [...(n.marks ?? [])].map((m) => JSON.stringify([m.type, m.attrs ?? 0])).sort(),
    (n.content ?? []).map((c) => keyOf(c, files))
  ];
}
const blank = (n: JSONContent) => n.type === 'paragraph' && !n.content?.length;

export function piecesOf({ content, attachments }: Pick<Side, 'content' | 'attachments'>): Piece[] {
  const files = new Map(attachments.map((a) => [a.id, a]));
  const nodes = [...(content?.content ?? [])];
  while (nodes.length && blank(nodes.at(-1)!)) nodes.pop();
  return nodes.flatMap((node): Piece[] => {
    if (!LISTS[node.type ?? '']) return [{ key: JSON.stringify(keyOf(node, files)), text: docText(node), node, att: files.get(node.attrs?.attId as string) }];
    const wrap = { type: node.type, ...(node.attrs ? { attrs: node.attrs } : {}) };
    const from = Number(node.attrs?.start ?? 1);
    return (node.content ?? []).map((item, i) => ({
      key: `${node.type}${JSON.stringify(keyOf(item, files))}`,
      text: docText(item),
      node: item,
      mark: node.type === 'bulletList' ? '•' : node.type === 'orderedList' ? `${from + i}.` : item.attrs?.checked ? '☑' : '☐',
      wrap,
      start: i === 0
    }));
  });
}

/* ---------- 견주기 ---------- */
const DP = 1_000_000;
/** 차례를 지키며 가장 많이 짝지은 자리. a와 b에서 같은 값이 놓인 번호의 짝이다 */
export function matchUp(a: readonly string[], b: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  const walk = (a0: number, a1: number, b0: number, b1: number) => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    const tail: [number, number][] = [];
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) tail.push([--a1, --b1]);
    const [n, m] = [a1 - a0, b1 - b0];
    if (n && m) {
      if (n * m <= DP) table(a0, a1, b0, b1);
      else {
        // 아주 길면 양쪽에 한 번씩만 나오는 줄을 기둥으로 세우고 그 사이만 견준다
        const posts = pillars(a0, a1, b0, b1);
        let [x, y] = [a0, b0];
        for (const [i, j] of posts) {
          walk(x, i, y, j);
          out.push([i, j]);
          [x, y] = [i + 1, j + 1];
        }
        if (posts.length) walk(x, a1, y, b1);
      }
    }
    out.push(...tail.reverse());
  };
  const table = (a0: number, a1: number, b0: number, b1: number) => {
    const [n, m] = [a1 - a0, b1 - b0];
    const best = new Uint32Array((n + 1) * (m + 1));
    const w = m + 1;
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) best[i * w + j] = a[a0 + i] === b[b0 + j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[a0 + i] === b[b0 + j]) out.push([a0 + i++, b0 + j++]);
      else if (best[(i + 1) * w + j] >= best[i * w + j + 1]) i++;
      else j++;
    }
  };
  const pillars = (a0: number, a1: number, b0: number, b1: number): [number, number][] => {
    const seen = new Map<string, { i: number; j: number; k: number; l: number }>();
    for (let i = a0; i < a1; i++) { const s = seen.get(a[i]); if (s) s.k++; else seen.set(a[i], { i, j: -1, k: 1, l: 0 }); }
    for (let j = b0; j < b1; j++) { const s = seen.get(b[j]); if (s) { s.l++; s.j = j; } }
    const once = [...seen.values()].filter((s) => s.k === 1 && s.l === 1);
    // b에서의 차례도 늘어나는 가장 긴 줄기를 고른다
    const tops: number[] = [];
    const back: number[] = [];
    once.forEach((s, at) => {
      let [lo, hi] = [0, tops.length];
      while (lo < hi) { const mid = (lo + hi) >> 1; if (once[tops[mid]].j < s.j) lo = mid + 1; else hi = mid; }
      back[at] = lo ? tops[lo - 1] : -1;
      tops[lo] = at;
    });
    const line: [number, number][] = [];
    for (let at = tops.at(-1) ?? -1; at >= 0; at = back[at]) line.push([once[at].i, once[at].j]);
    return line.reverse();
  };
  walk(0, a.length, 0, b.length);
  return out;
}

const wordsOf = (s: string) => s.match(/\s+|[^\s]+/gu) ?? [];
/** 두 줄이 같은 줄을 고친 것으로 보이는 정도(0~1) */
function likeness(a: Piece, b: Piece): number {
  if (a.att || b.att) return a.att && b.att && a.att.id === b.att.id ? 1 : 0;
  if (a.node.type !== b.node.type && !(a.text && a.text === b.text)) return 0;
  const [x, y] = [a.text.replace(/\s+/g, '').slice(0, 2000), b.text.replace(/\s+/g, '').slice(0, 2000)];
  if (x === y) return 1;
  if (!x || !y) return 0;
  const grams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < Math.max(1, s.length - 1); i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
  const [p, q] = [grams(x), grams(y)];
  let both = 0;
  for (const [g, k] of p) both += Math.min(k, q.get(g) ?? 0);
  return (2 * both) / (Math.max(1, x.length - 1) + Math.max(1, y.length - 1));
}
const NEAR = 0.35;

/** 나란히 놓을 한 줄. 둘 다 있고 same이 아니면 같은 줄을 서로 다르게 고친 것이다 */
export interface Row { a?: Piece; b?: Piece; same: boolean }
export function compare(a: Piece[], b: Piece[]): Row[] {
  const rows: Row[] = [];
  /** 다른 줄이 모인 곳에서 서로 닮은 줄끼리 짝짓는다 */
  const gap = (x: Piece[], y: Piece[]) => {
    const [n, m] = [x.length, y.length];
    if (!n || !m || n * m > 10_000) {
      for (const p of x) rows.push({ a: p, same: false });
      for (const p of y) rows.push({ b: p, same: false });
      return;
    }
    const like = x.map((p) => y.map((q) => likeness(p, q)));
    const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], like[i][j] >= NEAR ? best[i + 1][j + 1] + like[i][j] : 0);
    let [i, j] = [0, 0];
    while (i < n || j < m) {
      if (i < n && j < m && like[i][j] >= NEAR && best[i][j] === best[i + 1][j + 1] + like[i][j]) rows.push({ a: x[i++], b: y[j++], same: false });
      else if (i < n && (j >= m || best[i + 1][j] >= best[i][j + 1])) rows.push({ a: x[i++], same: false });
      else rows.push({ b: y[j++], same: false });
    }
  };
  let [i, j] = [0, 0];
  for (const [p, q] of matchUp(a.map((x) => x.key), b.map((x) => x.key))) {
    gap(a.slice(i, p), b.slice(j, q));
    // 한쪽에서만 목록의 첫 항목이면 앞의 항목에 이어지게 둔다
    rows.push({ a: a[p].start && !b[q].start ? { ...a[p], start: false } : a[p], b: b[q], same: true });
    [i, j] = [p + 1, q + 1];
  }
  gap(a.slice(i), b.slice(j));
  return rows;
}

/** 한 줄 안에서 다른 줄에 없는 낱말에 표시한 토막들 */
export function marked(a: string, b: string): { a: [string, boolean][]; b: [string, boolean][] } {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const pairs = matchUp(x, y);
  const cut = (l: string[], had: Set<number>) => {
    const out: [string, boolean][] = [];
    l.forEach((w, i) => {
      const on = !had.has(i);
      const last = out.at(-1);
      if (last && last[1] === on) last[0] += w;
      else out.push([w, on]);
    });
    return out;
  };
  return { a: cut(x, new Set(pairs.map((p) => p[0]))), b: cut(y, new Set(pairs.map((p) => p[1]))) };
}

/* ---------- 고른 줄로 짓기 ---------- */
export type Take = { a: boolean; b: boolean };
/** 처음에는 한쪽에만 있는 줄은 모두 남기고, 서로 다르게 고친 줄은 메모의 것을 남긴다 */
export const firstTake = (r: Row): Take => ({ a: !!r.a, b: !!r.b && !r.a });
export type Chosen = Piece & { side: 'a' | 'b' | 'same' };
export const chosenOf = (rows: Row[], takes: Take[]): Chosen[] =>
  rows.flatMap((r, i): Chosen[] => (r.same ? [{ ...r.a!, side: 'same' }] : [...(r.a && takes[i].a ? [{ ...r.a, side: 'a' as const }] : []), ...(r.b && takes[i].b ? [{ ...r.b, side: 'b' as const }] : [])]));

/** 고른 줄을 다시 본문으로 엮는다. 이어지는 항목은 한 목록에 담고, 양쪽 목록의 첫 항목이 잇따르면 하나로 잇는다 */
export function assemble(list: readonly Chosen[]): JSONContent {
  const out: JSONContent[] = [];
  let open: JSONContent | null = null;
  list.forEach(({ node, wrap, start, side }, i) => {
    const was = list[i - 1]?.side;
    if (!wrap) {
      open = null;
      out.push(node);
    } else if (open?.type === wrap.type && !(start && (side === 'same' || was === 'same' || was === side))) open!.content!.push(node);
    else out.push((open = { ...wrap, content: [node] }));
  });
  return { type: 'doc', content: out.length ? out : [{ type: 'paragraph' }] };
}
