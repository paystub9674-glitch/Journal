import { editRecs, getRec, kvGet, kvSet, kvUpdate } from './db';
import { DbxError, type Dropbox } from './dropbox';
import { deviceId } from './hand';
import { loadSafe, parseVault, type Safe, type VaultFile, type Where } from './keys';
import { mergeMeta } from './merge';
import { absorbLate, adopt, BEAT, boxOf, BYTES, carry, CHUNK, cutLink, gone, hex, readAt, secret, worth, type Moved, type Step } from './move';
import { isDead, type GoneMap } from './gone';
import { HANDS, kindOf, LINK, MOVED, readWhere, unfence, VAULT, WHERE, type SafeBox } from './safe';
import { fixGone, fixMeta, fixMoved, fixSymbols } from './shape';
import { mergeSymbols, updateSymbols } from './symbols';
import { editMeta, noteIdOf, notePath, parseNote, ROOT } from './sync';
import { quietly } from './errors';

/*
 * 암호화를 끄고 원래 자리(/Journal)로 되돌린다. move.ts와 반대로 간다.
 *   1. 열쇠 파일에 끄는 중이라고 적어 다른 기기를 기다리게 한다
 *   2. 모두 풀어 원래 자리에 올리고, 다시 받아 암호화한 것을 푼 것과 견준다
 *   3. 그 사이 바뀐 것이 없으면 where.json에 껐다고 적는다. 이때부터 모든 기기가 원래 자리를 쓴다
 *   4. 암호화한 폴더를 비운다. 견준 판과 다른 파일은 지우지 않고 원래 자리의 메모와 합친다
 * 어디서 끊겨도 암호화한 것이 그대로 있거나(1~3) 견준 사본이 있다(4). 다시 부르면 남은 것만 한다.
 */
/** 어디까지 했는지. 있으면 이 기기가 끄다가 만 것이다 */
const DONE = 'undoDone';
/** 껐지만 암호화한 폴더를 아직 다 비우지 못했다. 늦게 올라온 것을 풀 열쇠이기도 하다 */
const LEFT = 'sealedLeft';
const shown = (path: string) => `/Journal${path.slice(ROOT.length)}`;
const busy = () => new Error('다른 기기에서 암호화를 끄고 있습니다. 끝난 다음 다시 해 주세요');

/** 열쇠 파일에 적는다. 그 사이 다른 기기가 고쳤으면 하지 않는다 */
async function mark(box: SafeBox, undo: VaultFile['undo']) {
  const { text, rev } = await box.readVault();
  const { undo: _, ...v } = parseVault(text);
  await box.writeVault(JSON.stringify({ ...v, ...(undo && { undo }) }), rev).catch((e) => { throw e instanceof DbxError && e.conflict ? busy() : e; });
}
const mapOf = async (bare: Dropbox): Promise<Moved> => (await readAt(bare, MOVED, fixMoved)) ?? {};

/** 이 기기가 암호화를 끄다가 말았는지 */
export const undoing = async (s: Safe | null) => !!s?.vault.undo && s.vault.undo.by === (await deviceId());

/** 모두 풀어 원래 자리에 놓고 껐다고 적는다. 도중에 끊겼으면 이어서 한다. */
export async function undoAll(box: SafeBox, on: (s: Step) => void): Promise<void> {
  const { bare } = box;
  const by = await deviceId();
  const was = parseVault((await box.readVault()).text).undo;
  if (was && was.by !== by && Date.now() - was.at < 2 * BEAT) throw busy();
  let where = await readWhere(bare);
  if (where?.id !== box.place.id) throw new Error('암호화한 곳을 적어 둔 파일이 이 기기가 쓰는 것과 다릅니다. 동기화를 누른 다음 다시 해 주세요');
  if (where.state === 'off') return;
  let beat = 0;
  const say = async () => { beat = Date.now(); await mark(box, { by, at: beat }); };
  if (!was || was.by !== by) await kvSet(DONE, {});
  await say();
  let map = (await kvGet<Moved | null>(DONE)) ?? {};
  // 옛 버전이 쓰지 못하게 막아 둔 파일이 폴더 자리에 있다
  await unfence(bare);
  const there = async () => new Map((await bare.list(ROOT, null)).entries.map((e) => [e.path_lower, e.rev]));
  for (let round = 0; ; round++) {
    const now = (await box.list(ROOT, null)).entries.filter((e) => worth(e) && ![MOVED, LINK].includes(e.path_lower) && !e.path_lower.startsWith(`${ROOT}${HANDS}/`));
    const left = now.filter((e) => map[e.path_lower]?.[0] !== e.rev);
    const extra = Object.keys(map).filter((p) => !now.some((e) => e.path_lower === p));
    for (const p of extra) {
      if (kindOf(p)) await gone(bare.remove(p));
      delete map[p];
    }
    if (round > 20) throw new Error('다른 기기에서 계속 고치고 있어 마치지 못했습니다. 다른 기기의 Journal을 닫고 다시 해 주세요');
    if (!left.length) {
      if (extra.length) continue;
      on({ what: '되돌린 것을 마지막으로 확인하는 중', done: 1, all: 1 });
      const seen = await there();
      const missing = Object.entries(map).filter(([p, [, rev]]) => seen.get(p) !== rev);
      if (!missing.length) break;
      for (const [p] of missing) delete map[p];
      await kvSet(DONE, map);
      await unfence(bare);
      continue;
    }
    // 최근 것부터. 큰 파일 여럿을 한꺼번에 들고 있지 않게 나눈다
    left.sort((a, b) => (b.server_modified ?? '').localeCompare(a.server_modified ?? ''));
    for (let i = 0; i < left.length; ) {
      let [n, size] = [0, 0];
      while (i + n < left.length && n < CHUNK && (!n || size + (left[i + n].size ?? 0) <= BYTES)) size += left[i + n++].size ?? 0;
      on({ what: '암호를 풀어 되돌리고 확인하는 중', done: now.length - left.length + i, all: now.length });
      const part = left.slice(i, i + n);
      // 하던 동기화를 마치던 다른 기기가 그 자리를 다시 막았을 수 있다
      const did = await carry(box, bare, part).catch(async (e) => { if (!(e instanceof DbxError && e.conflict)) throw e; await unfence(bare); return carry(box, bare, part); });
      map = await kvUpdate<Moved>(DONE, {}, (m) => ({ ...m, ...did }));
      if (Date.now() - beat > BEAT) await say();
      i += n;
    }
  }
  await giveBack(box);
  // 다른 기기가 이어받지 않았는지 다시 보고 끝낸다
  await say();
  await bare.put(shown(MOVED), JSON.stringify(map), { mode: 'overwrite' });
  // 8.2는 때를 보고 기다리므로 적지 않는다
  where = { ...where, state: 'off', by, at: 0 };
  await bare.put(shown(WHERE), JSON.stringify(where), { mode: 'overwrite' });
  await mark(box, { by, at: Date.now(), done: true }).catch(quietly('암호화를 끈 뒤 정리'));
  // 하던 동기화를 마치던 기기가 폴더를 비우고 막았을 수 있다. 암호화한 것을 지우기 전에 한 번 더 본다. 그 사이 다른 기기에서 지운 메모는 되살리지 않는다
  await unfence(bare);
  const seen = await there();
  const lost = Object.keys(map).filter((p) => !seen.has(p));
  if (!lost.length) return;
  const dead: GoneMap = (await readAt(bare, `${ROOT}/gone.json`, fixGone)) ?? {};
  const back = (await box.list(ROOT, null)).entries.filter((e) => lost.includes(e.path_lower) && !isDead(dead[noteIdOf(e.path_lower) ?? '']));
  if (back.length) await bare.put(shown(MOVED), JSON.stringify({ ...map, ...(await carry(box, bare, back)) }), { mode: 'overwrite' });
}

/** 9.0까지는 사람이 /Journal에 둔 파일도 감싸 옮겼다. 풀어서 원래 자리에 놓고, 견준 다음에 감싼 것을 치운다. */
async function giveBack(box: SafeBox): Promise<void> {
  for (const path of await box.strays()) {
    const got = await box.stray(path);
    if (!got) continue;
    // 그 자리에 다른 파일이 있으면 드롭박스가 이름을 바꾸어 둘 다 남긴다
    const put = await box.bare.put(shown(path), got.blob, { mode: 'add', rename: true });
    const now = await box.bare.download(put.path_lower);
    if ((await hex(now.blob)) !== (await hex(got.blob))) throw new Error(`되돌린 파일이 원래 것과 다릅니다. 암호화한 것은 그대로 있습니다 (${path})`);
    await box.dropStray(path, got.rev);
  }
}

/** 끄다가 그만둔다. 풀어 놓은 사본을 지우고 전처럼 암호화한 채로 쓴다. 옛 자리는 다음 동기화가 다시 막는다(takeLate). */
export async function keepSealed(box: SafeBox): Promise<void> {
  await box.stillOn();
  const map = (await kvGet<Moved | null>(DONE)) ?? {};
  await box.bare.removeMany(Object.entries(map).map(([path, [, rev]]) => ({ path, rev })));
  await mark(box, undefined);
  await kvSet(DONE, null);
  await kvSet('plainLeft', true);
}

/** 이 기기를 원래 자리에 맞춘다. 암호화를 끈 기기와 그것을 나중에 안 기기가 모두 부른다 */
export async function comeBack(bare: Dropbox, where: Where | null = null): Promise<void> {
  const s = await loadSafe();
  if (!s) return;
  const w = where ?? (await readWhere(bare));
  await kvSet(LEFT, { ...s, root: s.root || w!.root, where: w ?? s.where, lite: undefined } satisfies Safe);
  await kvSet('safeWas', s);
  const map = await mapOf(bare);
  // 끈 뒤에 암호화한 폴더로 늦게 올라간 메모는 원래 자리에 없다. 다른 기기가 지운 것으로 보지 않는다
  const late = new Set(((await gone(bare.list(s.root || w!.root, null)))?.entries ?? []).flatMap((e) => {
    const path = ROOT + e.path_lower.slice((s.root || w!.root).length);
    return e['.tag'] === 'file' && !map[path] ? (noteIdOf(path) ?? []) : [];
  }));
  await adopt(null, map);
  await editRecs([...late], (r) => (r.was && !r.rev ? (({ was: _, ...x }) => x)(r) : undefined));
  await kvSet(DONE, null);
}

/* ---------- 암호화한 폴더 비우기 ---------- */
/**
 * 암호화한 폴더에 남은 것을 살핀다. 되돌린 그대로인 것은 치우고, 그 뒤에 올라온 것은 풀어서 합친다.
 * @returns 합친 메모까지 올린 다음에 부를 것
 */
export async function takeSealed(bare: Dropbox): Promise<(() => Promise<void>) | null> {
  const s = await kvGet<Safe | null>(LEFT);
  if (!s) return null;
  const low = s.root.toLowerCase();
  // 사람이 그 폴더에 둔 파일은 건드리지 않는다
  const files = ((await gone(bare.list(s.root, null)))?.entries ?? []).filter((e) => e['.tag'] === 'file' && (e.path_lower === low + VAULT || !!kindOf(ROOT + e.path_lower.slice(low.length))));
  if (!files.length) return kvSet(LEFT, null).then(() => null);
  const key = files.find((e) => e.path_lower === low + VAULT);
  // 그 사이 새로 암호화했다. 거기 있는 것은 이제 새 열쇠의 것이다
  if (key && parseVault(await (await bare.download(key.path_lower)).blob.text()).id !== s.vault.id) return kvSet(LEFT, null).then(() => null);
  const box = boxOf(bare.auth, s);
  // 암호화한 폴더만 보던 기기는 여기서 로그아웃된다
  if (files.some((e) => e.path_lower === low + LINK.slice(ROOT.length))) await cutLink(box);
  const map = await mapOf(bare);
  const did = (await kvGet<Record<string, string> | null>('lateSealed')) ?? {};
  const out: { path: string; rev: string; note?: string }[] = [];
  for (const e of files) {
    if (e === key) continue;
    const [real, rev, path] = [e.path_lower, e.rev!, ROOT + e.path_lower.slice(low.length)];
    if (path === LINK) continue;
    const it = { ...e, path_lower: path };
    if (map[path]?.[0] === rev || !secret(it) || !worth(it)) { out.push({ path: real, rev }); continue; }
    if (kindOf(path) === 'notes' && path.endsWith('.json')) {
      const d = await gone(box.download(path));
      const n = d && (await parseNote(d.blob).catch(() => null));
      if (!d || d.rev !== rev) continue;
      if (n && did[path] !== rev) {
        await absorbLate(box, n, path === notePath(n.id).toLowerCase() ? map[path]?.[0] : undefined);
        await kvUpdate<Record<string, string>>('lateSealed', {}, (l) => ({ ...l, [path]: rev }));
      }
      if (!n && !(await gone(bare.meta(path)))) await carry(box, bare, [it]);
      out.push({ path: real, rev, note: n?.id });
      continue;
    }
    if (/^\/journal\/(files|history|calendar\/edits)\//.test(path)) {
      if (!(await gone(bare.meta(path))) && (await carry(box, bare, [it]))[path]?.[0] !== rev) continue;
    } else if (path === `${ROOT}/meta.json`) {
      const m = await readAt(box, path, fixMeta);
      if (m) await editMeta((x) => mergeMeta(x, m));
    } else if (path === `${ROOT}/symbols.json`) {
      // 끄는 사이에 다른 기기에서 서랍에 담은 블록
      const l = await readAt(box, path, fixSymbols);
      if (l) await updateSymbols((r) => ({ ...r, list: mergeSymbols(r.list, l), dirty: true }));
    }
    out.push({ path: real, rev });
  }
  return async () => {
    const ready: typeof out = [];
    for (const x of out) if (!x.note || !(await getRec(x.note))?.dirty) ready.push(x);
    const ok = await bare.removeMany(ready);
    if (!ok.every(Boolean) || ready.length !== files.filter((e) => e !== key && !e.path_lower.endsWith(LINK.slice(ROOT.length))).length) return;
    // 열쇠 파일은 맨 나중에 지운다. 그 사이 올라온 것이 있는지는 다음 동기화가 한 번 더 본다
    if (key) await bare.removeMany([{ path: key.path_lower, rev: key.rev! }]);
    const rest = ((await gone(bare.list(s.root, null)))?.entries ?? []).filter((e) => e.path_lower !== low);
    for (const e of rest)
      if (e['.tag'] === 'folder' && kindOf(ROOT + e.path_lower.slice(low.length)) && !e.path_lower.slice(low.length + 1).includes('/') && !rest.some((x) => x['.tag'] === 'file' && x.path_lower.startsWith(`${e.path_lower}/`))) await gone(bare.remove(e.path_lower));
    await kvSet('lateSealed', null);
  };
}
/** 암호화한 폴더에 아직 지울 것이 남았는지 */
export const sealedLeft = async () => !!(await kvGet<Safe | null>(LEFT));
