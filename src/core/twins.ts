import { kvGet, kvUpdate } from './db';
import { isBlank, type Note } from './model';
import { urlsOf } from './urls';

/*
 * 중복 메모 찾기. 글과 첨부가 모두 같으면 '중복', 본문만 같거나 주소가 같거나 글이 90% 넘게 비슷하면 '의심'이다.
 * 찾기만 하고 지우지 않는다. 무엇을 남길지는 사람이 고른다.
 */
export interface Twins {
  /** 최근에 고친 것부터 */
  notes: Note[];
  /** 모두 똑같다 */
  same: boolean;
  why: string[];
}
const COPY = /\s*(\(겹친 수정본\)|의 복사본( ?\(?\d+\)?)?)\s*$/;
const bare = (title: string): string => (COPY.test(title) ? bare(title.replace(COPY, '')) : title);
const plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
const filesOf = (n: Note) => n.attachments.map((a) => `${a.name}|${a.size}`).sort().join('\n');

/** 같은 곳을 가리키는 주소를 하나로 본다 */
export function sameUrl(url: string): string {
  const u = new URL(url);
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|igshid$|si$|ref$|spm$)/i.test(k)) u.searchParams.delete(k);
  return `${u.host.replace(/^(www|m)\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}
/** 주소를 모아 두려고 쓴 메모인지. 글 속에 주소가 하나 섞인 메모끼리는 견주지 않는다. */
const isLink = (n: Note) => n.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, '').length <= 80;

const MOST = 30_000;
const N = 3;
/** 글을 세 글자씩 자른 토막의 번호 */
function grams(s: string, ids: Map<string, number>): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i + N <= s.length && i < MOST; i++) {
    const g = s.slice(i, i + N);
    let id = ids.get(g);
    if (id === undefined) ids.set(g, (id = ids.size));
    out.add(id);
  }
  return out;
}
/** 이보다 짧은 글은 우연히 비슷할 수 있다 */
const SHORT = 20;
const ALIKE = 0.9;
const INSIDE = 0.95;

const OK = 'twinsOk';
const pairOf = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const pairs = (ids: string[]) => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => pairOf(a, b)));
export const loadOk = async () => new Set((await kvGet<string[]>(OK)) ?? []);
/** 모두 남기기로 했다. 다음부터 함께 보여 주지 않는다. */
export const keepAll = (ids: string[]) => kvUpdate<string[]>(OK, [], (l) => [...new Set([...l, ...pairs(ids)])].slice(-5000));

const rest = () => new Promise((r) => setTimeout(r, 0));

/** @param ok 이미 살펴보고 모두 남기기로 한 짝 */
export async function findTwins(all: Note[], ok: Set<string>, on: (done: number, all: number) => void = () => {}, signal?: AbortSignal): Promise<Twins[]> {
  const notes = all.filter((n) => !n.trashed && !n.locked && !isBlank(n)).sort((a, b) => b.editedAt - a.editedAt);
  const head = notes.map((_, i) => i);
  const root = (i: number): number => (head[i] === i ? i : (head[i] = root(head[i])));
  const said = new Map<number, Set<string>>();
  const link = (a: number, b: number, why: string) => {
    if (ok.has(pairOf(notes[a].id, notes[b].id))) return;
    const [x, y] = [root(a), root(b)].sort((p, q) => p - q);
    head[y] = x;
    said.set(x, new Set([...(said.get(x) ?? []), ...(said.get(y) ?? []), why]));
  };
  /** 열쇠가 같은 것끼리 잇는다 */
  const byKey = (keys: (n: Note, i: number) => string[], why: (a: Note, b: Note) => string) => {
    const had = new Map<string, number[]>();
    notes.forEach((n, i) => {
      for (const k of new Set(keys(n, i))) {
        const l = had.get(k) ?? [];
        for (const j of l) if (root(i) !== root(j)) link(j, i, why(notes[j], n));
        had.set(k, [...l, i]);
      }
    });
  };
  const titles = notes.map((n) => plain(bare(n.title)));
  const bodies = notes.map((n) => plain(n.text));
  const whole = notes.map((n, i) => `${titles[i]}\n${bodies[i]}\n${filesOf(n)}`);
  byKey((_, i) => [whole[i]], () => '글과 첨부가 같습니다');
  byKey((_, i) => (bodies[i].length >= 8 ? [bodies[i]] : []), (a, b) => (plain(bare(a.title)) !== plain(bare(b.title)) ? '본문이 같고 제목이 다릅니다' : '글이 같고 첨부가 다릅니다'));
  byKey((n) => (isLink(n) ? urlsOf(n).map(sameUrl) : []), () => '같은 주소가 들어 있습니다');

  // 드문 토막부터 견준다. 90%가 같으려면 드문 쪽 10% 안에 겹치는 것이 반드시 하나는 있다.
  const ids = new Map<string, number>();
  const sets = notes.map((_, i) => grams(titles[i] + bodies[i], ids));
  const where: number[][] = Array.from({ length: ids.size }, () => []);
  sets.forEach((s, i) => { if (s.size >= SHORT) for (const g of s) where[g].push(i); });
  for (let i = 0; i < notes.length; i++) {
    if (i % 40 === 0) {
      on(i, notes.length);
      await rest();
      if (signal?.aborted) return [];
    }
    const a = sets[i];
    if (a.size < SHORT) continue;
    const list = [...a].sort((x, y) => where[x].length - where[y].length);
    /** 없어도 되는 토막의 수. 이보다 많이 빠지면 더 세지 않는다. */
    const spare = a.size - Math.ceil(ALIKE * a.size);
    const near = new Set<number>();
    for (const g of list.slice(0, spare + 1)) for (const j of where[g]) if (j !== i && (sets[j].size > a.size || (sets[j].size === a.size && j > i))) near.add(j);
    for (const j of near) {
      if (root(i) === root(j)) continue;
      const b = sets[j];
      let lack = 0;
      for (const g of list) if (!b.has(g) && ++lack > spare) break;
      if (lack > spare) continue;
      const both = a.size - lack;
      const alike = both / (a.size + b.size - both);
      if (alike >= ALIKE) link(j, i, `글이 ${Math.min(99, Math.floor(alike * 100))}% 비슷합니다`);
      else if (a.size >= SHORT * 2 && both / a.size >= INSIDE) link(j, i, '한쪽 글이 다른 쪽에 들어 있습니다');
    }
  }
  on(notes.length, notes.length);

  const groups = new Map<number, number[]>();
  notes.forEach((_, i) => { const r = root(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
  return [...groups.entries()]
    .filter(([, l]) => l.length > 1)
    .map(([r, l]): Twins => {
      const same = l.every((i) => whole[i] === whole[l[0]]);
      return { notes: l.map((i) => notes[i]), same, why: same ? ['글과 첨부가 같습니다'] : [...said.get(r)!].filter((w) => w !== '글과 첨부가 같습니다' || said.get(r)!.size === 1) };
    })
    .sort((a, b) => Number(b.same) - Number(a.same));
}

/** 다른 메모에는 없는 줄 */
export function onlyHere(n: Note, others: Note[]): Set<string> {
  const had = new Set(others.flatMap((o) => o.text.split('\n').map(plain)));
  return new Set(n.text.split('\n').filter((l) => plain(l) && !had.has(plain(l))));
}
/** 똑같은 메모 가운데 남길 것. 고정, 리마인더, 즐겨찾기, 폴더가 있는 쪽을 남기고, 같으면 최근에 고친 것. */
export function pickKeep(notes: Note[]): string {
  const worth = (n: Note) => (n.pinned ? 8 : 0) + (n.reminder ? 4 : 0) + (n.fav ? 2 : 0) + (n.folderId ? 1 : 0) + (COPY.test(n.title) ? -16 : 0);
  return notes.reduce((a, b) => (worth(b) > worth(a) ? b : a)).id;
}
