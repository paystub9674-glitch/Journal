/* 상주 기기의 이상 감시 */
import { kvGet, kvSet, pendingFileIds } from '../core/db';
import { DbxError } from '../core/dropbox';
import { mask } from '../core/errors';
import { readLogs } from '../core/log';
import { noteFiles } from '../core/model';
import { Resident } from '../core/native';
import { editOwn, oldOnes, readOwn, troubles, type Facts } from '../core/resident';
import { getState, online } from '../core/store';
import { raiseNew } from '../core/store/resident';
import { FILES } from '../core/sync/paths';

const DAY = 86_400_000;
const LIVE = 'residentLive';
interface Live { at: number; ids: string[] }

/** 드롭박스에 없는 첨부. 다른 기기가 올리는 중일 수 있어, 두 번 이어서 없을 때만 문제로 본다. @param held 다른 기기가 Wi-Fi를 기다린다고 적어 둔 것 */
async function lostFiles(was: string[], held: string[]): Promise<{ now: string[]; both: Facts['lost'] }> {
  const [there, waiting] = await Promise.all([
    // 첨부를 올린 적이 없으면 폴더도 없다. 폴더가 통째로 지워졌으면 모두 없는 것이다
    online().children(FILES.slice(0, -1)).catch((e) => { if (e instanceof DbxError && e.notFound) return []; throw e; }),
    pendingFileIds()
  ]);
  const have = new Set([...there.map((e) => e.path_lower.slice(FILES.length)), ...[...waiting, ...held].map((id) => id.toLowerCase())]);
  const uses = getState().notes.filter((n) => !n.trashed).map((n) => noteFiles(n).filter((id) => !have.has(id.toLowerCase())));
  const now = [...new Set(uses.flat())];
  const old = new Set(was);
  const both = new Set(now.filter((id) => old.has(id)));
  return { now, both: { files: both.size, notes: uses.filter((l) => l.some((id) => both.has(id))).length } };
}

/** 지난번에 있던 메모 가운데 지워진 것 */
async function goneNotes(now: number, by: () => Promise<Facts['gone']['by']>): Promise<Facts['gone']> {
  const ids = getState().notes.filter((n) => !n.trashed).map((n) => n.id);
  const was = await kvGet<Live>(LIVE);
  await kvSet(LIVE, { at: now, ids } satisfies Live);
  // 오래 꺼져 있었으면 그 사이에 하나씩 지운 것일 수 있다
  if (!was || now - was.at > DAY) return { count: 0, since: now, by: [] };
  const live = new Set(ids);
  const count = was.ids.filter((id) => !live.has(id)).length;
  return { count, since: was.at, by: count ? await by() : [] };
}

/**
 * 한 시간에 한 번 살피고, 문제가 있으면 Inbox에 적는다.
 * @param all 하루에 한 번 하는 것까지 모두 살핀다
 * @returns 새로 적은 문제의 수
 */
export async function watch(all = false): Promise<number> {
  const now = Date.now();
  const s = getState();
  const own = await readOwn();
  const linked = s.sync.status === 'idle';
  const logs = linked ? await readLogs(online()) : [];
  let lost: Facts['lost'] = { files: 0, notes: 0 };
  let looked: string[] | null = null;
  if (linked && (all || now - (own.looked ?? 0) > DAY || (own.looked ?? 0) > now)) {
    const r = await lostFiles(own.lost ?? [], logs.flatMap((l) => l.waits ?? []));
    [lost, looked] = [r.both, r.now];
  }
  const since = (await kvGet<Live>(LIVE))?.at ?? now;
  const gone = linked
    ? await goneNotes(now, () => Promise.resolve(logs.map((l) => ({ name: l.name, count: new Set(l.list.filter((x) => x.at >= since && (x.what === 'trash' || x.what === 'erase')).map((x) => x.id)).size })).filter((x) => x.count)))
    : { count: 0, since: now, by: [] };
  const facts: Facts = {
    now, app: __APP__, agent: navigator.userAgent, own, place: await Resident.folder(), thaws: await Resident.thaws(),
    sync: { status: s.sync.status, message: mask(s.sync.message), at: s.sync.at }, need: !!s.safe.need,
    bad: s.bad.map((b) => ({ path: mask(b.path), at: b.at, why: mask(b.why) })), lost, gone, held: s.held && !s.held.answer ? s.held.ids.length : 0, old: oldOnes(logs, __APP__, now)
  };
  const n = await raiseNew(troubles(facts), now);
  await editOwn((o) => ({ ...o, watched: now, ...(looked && { looked: now, lost: looked }) }));
  return n;
}
