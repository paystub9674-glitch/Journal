/* 폴더와 설정(meta.json) */
import { kvGet, kvUpdate } from '../db';
import { Dropbox, DbxError } from '../dropbox';
import { mergeMeta, sameMeta } from '../merge';
import { emptyMeta, type Meta } from '../model';
import { isRoom } from '../room/info';
import { fixMeta } from '../shape';
import { META } from './paths';
import { parse } from './bad';
import { modeFor, take } from './notes';

export interface MetaRec {
  meta: Meta;
  rev: string | null;
  dirty: boolean;
}
export const noMeta = (): MetaRec => ({ meta: emptyMeta(), rev: null, dirty: false });
export const loadMeta = async () => (await kvGet<MetaRec>('meta')) ?? noMeta();
export const editMeta = (fn: (m: Meta) => Meta) =>
  kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ ...r, meta: fn(r.meta), dirty: true }));

export const queueDelete = (paths: string[]) => kvUpdate<string[]>('deletes', [], (d) => [...new Set([...d, ...paths])]);

async function absorbMeta(remote: Meta, rev: string) {
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => {
    const meta = mergeMeta(r.meta, remote);
    return { meta, rev, dirty: !sameMeta(meta, remote) };
  });
}

/** 폴더 목록이 깨져 있으면 이 기기의 것으로 고쳐 쓴다. 다른 기기들이 가진 것이 다시 합쳐지므로 잃지 않는다. */
export async function freshMeta(dbx: Dropbox) {
  const d = await take(dbx, META);
  const m = fixMeta(await parse(d.blob).catch(() => null));
  // 고른 폴더만 연 화면은 받은 목록만 보인다. 합치면 고른 폴더에서 빠진 폴더의 이름이 남는다
  if (isRoom(dbx)) return void (m && (await kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ meta: { ...m, sorts: mergeMeta(r.meta, m).sorts }, rev: d.rev, dirty: false }))));
  if (m) return absorbMeta(m, d.rev);
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ ...r, rev: d.rev, dirty: true }));
}

export async function pushMeta(dbx: Dropbox) {
  for (let i = 0; i < 4; i++) {
    const r = await loadMeta();
    if (!r.dirty) return;
    try {
      const rev = await dbx.upload(META, JSON.stringify(r.meta), modeFor(r.rev));
      await kvUpdate<MetaRec>('meta', noMeta(), (c) => ({ ...c, rev, dirty: !sameMeta(c.meta, r.meta) }));
      return;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      await freshMeta(dbx);
    }
  }
}

/** 암호화한 폴더로 옮긴 뒤 폴더 목록의 판 번호를 맞춘다 */
export const remapMeta = (to: (path: string, rev: string | null) => string | null) =>
  kvUpdate<MetaRec>('meta', noMeta(), (r) => {
    const rev = to(META, r.rev);
    return { ...r, rev, dirty: r.dirty || !rev };
  });
