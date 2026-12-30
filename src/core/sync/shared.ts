/* 배운 글씨, 모양 모음, 구독하는 달력처럼 모든 기기가 함께 쓰는 것 */
import { kvGet, kvSet, allFeeds, dropFeed, editFeed } from '../db';
import { Dropbox, DbxError } from '../dropbox';
import { loadHand, updateHand, mergeHand, sameHand, anyHand, type Hand } from '../hand';
import { fixHand, fixSymbols } from '../shape';
import { loadSymbols, updateSymbols, mergeSymbols, sameSymbols, type SymSave } from '../symbols';
import { ROOT, feedPath } from './paths';
import { loadMeta } from './meta';
import { parse } from './bad';
import { modeFor, take } from './notes';

/** 메모와 별도로, 파일 하나를 모든 기기가 함께 고치는 것 */
interface Shared<T = unknown> {
  path: string;
  /** 드롭박스의 것을 마지막으로 직접 견준 시각을 적어 두는 곳 */
  seen: string;
  load(): Promise<{ body: T; rev: string | null; dirty: boolean }>;
  /** 받은 것을 이 기기의 것과 합친다 */
  absorb(remote: T, rev: string): Promise<unknown>;
  /** 올렸다. 그사이에 또 고쳤으면 다시 올린다. */
  sent(body: T, rev: string): Promise<unknown>;
  /** 드롭박스에 없다 */
  lost(): Promise<unknown>;
  /** 받은 것을 살펴 쓸 수 있는 것만 남긴다. 이 파일의 모양이 아니면 null */
  fix(body: unknown): T | null;
  /** 드롭박스의 것이 깨져 있어 이 기기의 것으로 고쳐 쓴다 */
  mend(rev: string): Promise<unknown>;
}
const HAND: Shared<Hand> = {
  path: `${ROOT}/hand.json`,
  seen: 'handAt',
  load: async () => (({ hand, rev, dirty }) => ({ body: hand, rev, dirty }))(await loadHand()),
  absorb: (remote, rev) =>
    updateHand((r) => {
      const hand = mergeHand(r.hand, remote);
      return { hand, rev, dirty: !sameHand(hand, remote) };
    }),
  sent: (body, rev) => updateHand((c) => ({ ...c, rev, dirty: !sameHand(c.hand, body) })),
  lost: () => updateHand((r) => ({ ...r, rev: null, dirty: anyHand(r.hand) })),
  fix: fixHand,
  mend: (rev) => updateHand((r) => ({ ...r, rev, dirty: true }))
};
const SYMBOLS: Shared<SymSave[]> = {
  path: `${ROOT}/symbols.json`,
  // 9.4에서 이름을 바꿨다. 9.3까지 빗금이 든 블록을 빼고 받았으므로 한 번 다시 받는다
  seen: 'symbolsAt2',
  load: async () => (({ list, rev, dirty }) => ({ body: list, rev, dirty }))(await loadSymbols()),
  absorb: (remote, rev) =>
    updateSymbols((r) => {
      const list = mergeSymbols(r.list, remote);
      return { list, rev, dirty: !sameSymbols(list, remote) };
    }),
  sent: (body, rev) => updateSymbols((c) => ({ ...c, rev, dirty: !sameSymbols(c.list, body) })),
  lost: () => updateSymbols((r) => ({ ...r, rev: null, dirty: r.list.length > 0 })),
  fix: fixSymbols,
  mend: (rev) => updateSymbols((r) => ({ ...r, rev, dirty: true }))
};
export const SHARED = [HAND, SYMBOLS] as Shared[];
export async function takeShared(dbx: Dropbox, x: Shared) {
  const d = await take(dbx, x.path);
  const body = x.fix(await parse(d.blob).catch(() => null));
  await (body ? x.absorb(body, d.rev) : x.mend(d.rev));
}

const WEEK = 7 * 86_400_000;
/** 배운 것과 블록 서랍은 바뀔 때마다 나눈다. 혹시 놓친 것이 있어도 일주일에 한 번은 드롭박스의 것을 직접 받아 견준다. */
export async function checkShared(dbx: Dropbox, x: Shared) {
  const due = Date.now() - ((await kvGet<number>(x.seen)) ?? 0) >= WEEK;
  if (due)
    try {
      await takeShared(dbx, x);
    } catch (e) {
      if (!(e instanceof DbxError && e.notFound)) throw e;
      await x.lost();
    }
  await pushShared(dbx, x);
  if (due) await kvSet(x.seen, Date.now());
}

async function pushShared(dbx: Dropbox, x: Shared) {
  for (let i = 0; i < 4; i++) {
    const { body, rev, dirty } = await x.load();
    if (!dirty) return;
    try {
      await x.sent(body, await dbx.upload(x.path, JSON.stringify(body), modeFor(rev)));
      return;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      try {
        await takeShared(dbx, x);
      } catch (err) {
        if (!(err instanceof DbxError && err.notFound)) throw err;
        await x.lost();
      }
    }
  }
}

export async function pushFeeds(dbx: Dropbox) {
  const live = new Set((await loadMeta()).meta.feeds?.filter((f) => !f.deleted).map((f) => f.id));
  for (const f of await allFeeds()) {
    // 다른 기기에서 구독을 끊었다
    if (!live.has(f.id)) await dropFeed(f.id);
    else if (f.dirty) {
      const rev = await dbx.upload(feedPath(f.id), f.text, 'overwrite');
      await editFeed(f.id, (r) => ({ ...r, rev, dirty: r.text !== f.text }));
    }
  }
}
