/* 구독하는 달력과 휴대폰의 캘린더 */
import { dropFeed, editFeed, inMemory, kvGet, kvSet } from '../db';
import { uid, type Feed, type Preset, type Tidy } from '../model';
import { editIcs, type EventEdit, type EventFields } from '../ics';
import { presetsOf, canEdit } from '../phonecal';
import { isNative, isResident, Native } from '../native';
import { queueDelete, feedPath, onEdits, queueEdit } from '../sync';
import { setSettings, state, toast } from './state';
import { channel, loadFeeds } from './disk';
import { pushNativeSoon } from './phone';
import { changeMeta } from './folders';
import { syncSoon } from './session';

/* ---------- 구독하는 달력, 정리 주기 ---------- */
export const putFeed = (f: Omit<Feed, 'updatedAt'>) =>
  changeMeta((m) => ({ ...m, feeds: [...(m.feeds ?? []).filter((x) => x.id !== f.id), { ...f, updatedAt: Date.now() }] }));
/** 캘린더 프리셋을 고친다. 처음 고칠 때는 지금 보이는 캘린더를 담은 프리셋부터 만든다. */
export const editPresets = (fn: (list: Preset[]) => Preset[]) =>
  changeMeta((m) => {
    const was = presetsOf(m, state.settings.calOff);
    const next = fn(was);
    const at = Date.now();
    const out = new Map((m.presets ?? []).map((p) => [p.id, p]));
    next.forEach((p, i) => {
      const old = out.get(p.id);
      if (!old || old.deleted || old.name !== p.name || old.has !== p.has || old.rank !== i) out.set(p.id, { ...p, rank: i, updatedAt: at, deleted: undefined });
    });
    for (const p of was) if (!next.some((x) => x.id === p.id) && out.has(p.id)) out.set(p.id, { ...p, has: [], deleted: true, updatedAt: at });
    return { ...m, presets: [...out.values()] };
  });
/** 구독을 끊는다. 주소도 남기지 않는다. */
export async function removeFeed(f: Feed) {
  await putFeed({ id: f.id, name: '', url: '', color: f.color, deleted: true });
  await dropFeed(f.id);
  await queueDelete([feedPath(f.id)]);
  await loadFeeds();
  channel?.postMessage('feeds');
  syncSoon();
  pushNativeSoon();
}
/** 달력에서 새로 받은 일정이나 받지 못한 까닭을 적는다 */
export async function saveFeed(id: string, got: { text: string } | { error: string }) {
  await editFeed(id, (r) => ('error' in got ? { ...r, at: Date.now(), error: got.error } : { ...r, at: Date.now(), error: undefined, text: got.text, dirty: r.dirty || r.text !== got.text }));
  await loadFeeds();
  channel?.postMessage('feeds');
  if (state.feeds[id]?.dirty) syncSoon();
  pushNativeSoon();
}

/* ---------- 휴대폰의 캘린더 ---------- */
/** 이 기기에 있어 바로 고칠 수 있는 캘린더 */
let onPhone = new Set<string>();
let reading: Promise<void> | null = null;
/**
 * 휴대폰에 동기화된 캘린더를 읽어 다른 기기와 나눌 사본을 만든다. 바뀌지 않은 캘린더는 다시 받지 않는다.
 * @param all 전에 목록에서 뺀 캘린더도 다시 넣는다
 */
export const readPhone = (all = false): Promise<void> => (reading ??= readNow(all).finally(() => (reading = null)));
async function readNow(all: boolean) {
  // 1차 로그인한 화면은 건네받은 캘린더만 보인다
  if (!isNative || inMemory() || !(await Native.calState()).ok) return;
  const have = (await kvGet<Record<string, string>>('calMarks')) ?? {};
  const known = new Map(state.meta.feeds.map((f) => [f.id, f]));
  const { list } = await Native.calRead({ have: all ? {} : have, drop: all ? [] : state.meta.feeds.filter((f) => f.deleted).map((f) => f.id) });
  const marks = { ...have };
  for (const c of list) {
    const f = known.get(c.id);
    onPhone.add(c.id);
    // 휴대폰의 캘린더 앱에서 꺼 둔 것은 여기에서도 꺼 둔 채로 넣는다
    if ((!f || f.deleted) && !c.shown && !state.settings.calOff.includes(c.id)) await setSettings({ calOff: [...state.settings.calOff, c.id] });
    if (!f || f.deleted || f.name !== c.name || f.phone?.owner !== c.owner || f.phone.edit !== c.edit || f.phone.account !== c.account)
      await putFeed({ id: c.id, name: c.name, url: '', color: f && !f.deleted ? f.color : c.color, phone: { owner: c.owner, edit: c.edit, ...(c.account !== undefined ? { account: c.account } : {}) } });
    if (c.text !== undefined) await saveFeed(c.id, { text: c.text });
    marks[c.id] = c.mark;
  }
  await kvSet('calMarks', marks);
}
/** 캘린더 권한을 묻고 읽는다. */
export async function connectPhone(): Promise<boolean> {
  const { ok, asked } = await Native.calAsk();
  if (!ok) {
    toast(asked ? '캘린더 권한을 허용해야 휴대폰의 일정을 보여 줄 수 있습니다' : '권한에서 캘린더를 허용한 다음 Journal로 돌아와 다시 눌러 주세요');
    return false;
  }
  await readPhone(true);
  toast('휴대폰의 캘린더를 함께 보여 줍니다');
  return true;
}
if (isNative && !isResident) {
  onEdits({
    has: async (feed) => {
      if (!onPhone.size) await readPhone();
      return onPhone.has(feed);
    },
    apply: async (e) => {
      const { ok } = await Native.calApply({ edit: e });
      if (!ok) toast(`PC에서 고친 일정 ‘${e.set?.title ?? ''}’을 캘린더에서 찾지 못했습니다`);
      await readPhone();
    }
  });
}

/** 일정을 넣거나 고치거나 지운다. 휴대폰이면 캘린더에 바로 쓰고, PC면 휴대폰에 맡기고 이 화면에 먼저 보여 준다. */
export async function changeEvent(e: { feed: string; op: EventEdit['op']; scope?: EventEdit['scope']; uid?: string; begin?: number; set?: EventFields }): Promise<boolean> {
  const feed = state.meta.feeds.find((f) => f.id === e.feed && !f.deleted);
  if (!feed || !canEdit(feed)) return toast('이 캘린더는 고칠 수 없습니다'), false;
  const id = uid();
  const order: EventEdit = { id, at: Date.now(), feed: feed.id, op: e.op, scope: e.scope ?? 'all', uid: e.uid ?? id, begin: e.begin, set: e.set };
  try {
    const got = await editIcs(state.feeds[feed.id]?.text ?? '', order);
    if (!got) return toast('그 사이에 지워졌거나 바뀐 일정입니다'), false;
    if (isNative && onPhone.size === 0) await readPhone();
    if (onPhone.has(feed.id) && !inMemory()) {
      const { ok } = await Native.calApply({ edit: got.edit });
      if (!ok) return toast('휴대폰의 캘린더에서 이 일정을 찾지 못했습니다'), false;
      await readPhone();
      return true;
    }
    await queueEdit(got.edit);
    await editFeed(feed.id, (r) => ({ ...r, text: got.text }));
    await loadFeeds();
    channel?.postMessage('feeds');
    syncSoon();
    return true;
  } catch (err) {
    toast(`일정을 고치지 못했습니다: ${(err as Error).message}`);
    return false;
  }
}

export const setTidy = (t: Omit<Tidy, 'updatedAt'>) => changeMeta((m) => ({ ...m, tidy: { ...t, updatedAt: Date.now() } }));
