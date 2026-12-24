import type { Ledger, Note } from './model';

/*
 * 전에 적은 가계부에서 배운다. 알림에 적힌 거래처 이름을 고쳐 적은 이름으로 바꾸고, 산 물품을 채우거나 후보로 내놓는다.
 * 휴대폰의 Learn.java와 같은 규칙이고, 둘 다 test/fixtures/learn.json으로 시험한다.
 */

/** 배움의 근거가 되는 내역 한 줄 */
export interface Known extends Pick<Ledger, 'kind' | 'amount' | 'cur' | 'shop' | 'read' | 'item'> {
  id: string;
  /** 'YYYY-MM-DD HH:MM' */
  at: string;
  edited: number;
}
export interface Learned {
  shop: string;
  /** 확실할 때만. 아니면 빈 글 */
  item: string;
  /** 고를 만한 물품. 그럴듯한 것부터 */
  picks: string[];
}

const PICKS = 6;
export const shopKey = (s: string) => s.toLowerCase().replace(/\(주\)|주식회사|[^0-9a-z가-힣]/g, '');
const same = (a: string, b: string) => a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();
/** '이마트'를 배웠다고 '이마트24'까지 같은 곳으로 보지 않는다 */
const branchOf = (key: string, name: string) => key.startsWith(name) && !/^\d/.test(key.slice(name.length));

export const knownOf = (n: Note & { ledger: Ledger }): Known => {
  const { kind, amount, cur, shop, read, item } = n.ledger;
  return { id: n.id, at: whenOf(n.ledger), edited: n.editedAt, kind, amount, cur, shop, read, item };
};
const whenOf = (l: Ledger) => `${l.date} ${l.time ?? ''}`.trim();

export function learner(known: Known[]): (l: Ledger) => Learned {
  // 알림에 적힌 이름 → 고쳐 적은 이름. 나중에 고친 것을 따른다.
  const names = new Map<string, string>();
  for (const k of [...known].sort((a, b) => a.edited - b.edited)) if (k.read && k.shop) names.set(shopKey(k.read), k.shop);
  // 지점 이름을 두 곳 넘게 같은 이름으로 고쳤으면, 처음 보는 지점도 그 이름으로 부른다
  const count = new Map<string, { name: string; n: number }>();
  for (const [read, name] of names) {
    const key = shopKey(name);
    if (key.length > 1 && key !== read && branchOf(read, key)) count.set(key, { name, n: (count.get(key)?.n ?? 0) + 1 });
  }
  const chains = [...count].filter(([, c]) => c.n > 1).sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1));
  const nameOf = (l: Pick<Ledger, 'shop' | 'read'>) => {
    if (l.read) return l.shop;
    const key = shopKey(l.shop);
    return names.get(key) ?? chains.find(([k]) => branchOf(key, k))?.[1].name ?? l.shop;
  };

  const byShop = new Map<string, Known[]>();
  for (const k of known.filter((x) => x.item && x.kind !== 'in').sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.edited - b.edited))) {
    const key = shopKey(nameOf(k));
    if (key) byShop.set(key, [...(byShop.get(key) ?? []), k]);
  }

  return (l) => {
    const shop = nameOf(l);
    const key = shopKey(shop);
    if (l.kind === 'in' || !key) return { shop, item: '', picks: [] };
    const all = byShop.get(key) ?? [];
    const paid = (k: Known) => k.amount === l.amount && (k.cur ?? '') === (l.cur ?? '');
    // 그때까지 적은 것으로 짐작한다. 나중에 다른 것을 사도 지난 내역이 바뀌지 않는다. 앞선 것이 없으면 뒤의 것에서 가장 가까운 것을 본다.
    const before = all.filter((k) => k.at <= whenOf(l));
    const pool = before.length ? before : [...all].reverse();
    const equal = pool.filter(paid);
    const last = equal.length ? equal.slice(-2) : pool.length > 1 ? pool.slice(-3) : [];
    const item = last.length && last.every((k) => same(k.item!, last[0].item!)) ? last.at(-1)!.item! : '';

    // 처음 보는 거래처면 이름 앞부분이 같은 곳에서 산 것을 후보로 내놓는다
    const near = all.length ? all : [...byShop].filter(([k]) => key.length > 2 && k.slice(0, 3) === key.slice(0, 3)).flatMap(([, v]) => v).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.edited - b.edited));
    const found: { item: string; n: number; paid: boolean; i: number }[] = [];
    near.forEach((k, i) => {
      const had = found.find((f) => same(f.item, k.item!));
      if (had) Object.assign(had, { item: k.item, n: had.n + 1, paid: had.paid || paid(k), i });
      else found.push({ item: k.item!, n: 1, paid: paid(k), i });
    });
    found.sort((a, b) => Number(b.paid) - Number(a.paid) || b.n - a.n || b.i - a.i);
    return { shop, item, picks: found.slice(0, PICKS).map((f) => f.item) };
  };
}
