/* 휴대폰의 캘린더에 옮길 고친 일정 */
import { editFeed, getFeed, kvGet, kvUpdate } from '../db';
import { Dropbox, DbxError, type Entry } from '../dropbox';
import { editIcs, type EventEdit } from '../ics';
import { readJson, fixEdit } from '../shape';
import { EDITS } from './paths';

/* ---------- 휴대폰의 캘린더에 옮길 고친 일정 ---------- */
export interface Waiting {
  edit: EventEdit;
  /** 드롭박스에 올렸는지 */
  sent: boolean;
}
export const waitingEdits = async () => (await kvGet<Waiting[]>('calEdits')) ?? [];
const editWaiting = (fn: (l: Waiting[]) => Waiting[]) => kvUpdate<Waiting[]>('calEdits', [], fn);
export const queueEdit = (edit: EventEdit) => editWaiting((l) => [...l, { edit, sent: false }]);

/** 휴대폰이 가져간 것은 더 기다리지 않는다. 가져간 파일은 드롭박스에서 사라진다. */
export async function seeEdits(latest: Map<string, Entry>, whole: boolean) {
  const at = (w: Waiting) => latest.get(`${EDITS}${w.edit.id.toLowerCase()}.json`);
  if ((await waitingEdits()).some((w) => w.sent && (at(w)?.['.tag'] === 'deleted' || (whole && !at(w)))))
    await editWaiting((l) => l.filter((w) => !w.sent || !(at(w)?.['.tag'] === 'deleted' || (whole && !at(w)))));
}
/** 휴대폰이 아직 옮기지 않은 것은 새로 받은 사본에도 고친 대로 보여 준다 */
export async function replay(feed: string, text: string): Promise<string> {
  for (const w of await waitingEdits()) if (w.edit.feed === feed) text = (await editIcs(text, w.edit).catch(() => null))?.text ?? text;
  return text;
}
export async function pushEdits(dbx: Dropbox) {
  for (const w of await waitingEdits()) {
    if (w.sent) continue;
    await dbx.upload(`${EDITS}${w.edit.id}.json`, JSON.stringify(w.edit), 'overwrite');
    await editWaiting((l) => l.map((x) => (x.edit.id === w.edit.id ? { ...x, sent: true } : x)));
  }
}
/** 1차 로그인한 화면에서 고친 일정을 이 기기가 맡는다. 휴대폰이면 캘린더에 바로 쓰고, 아니면 이 기기에서 고친 것처럼 휴대폰에 맡긴다 */
export async function landEdit(e: EventEdit): Promise<void> {
  if (phone && (await phone.has(e.feed))) return phone.apply(e);
  const got = await editIcs((await getFeed(e.feed))?.text ?? '', e).catch(() => null);
  // 그 사이에 지워졌거나 바뀐 일정이다
  if (!got) return;
  await editWaiting((l) => (l.some((w) => w.edit.id === e.id) ? l : [...l, { edit: got.edit, sent: false }]));
  await editFeed(e.feed, (r) => ({ ...r, text: got.text }));
}
/** 휴대폰에서만 있다. has: 그 캘린더가 이 기기에 있는지, apply: 이 기기의 캘린더에 옮긴다 */
let phone: { has: (feed: string) => Promise<boolean>; apply: (e: EventEdit) => Promise<void> } | null = null;
export const onEdits = (p: typeof phone) => (phone = p);
/** 휴대폰이 여러 대여도 한 대만 옮긴다. 파일을 지운 기기가 맡은 것이다. 지우고 옮기기 전에 앱이 꺼질 수 있어 먼저 적어 둔다. */
export async function takeEdits(dbx: Dropbox, entries: Entry[]) {
  if (!phone) return;
  const done = new Set<string>();
  for (const e of (await kvGet<EventEdit[]>('calMine')) ?? []) {
    await phone.apply(e);
    done.add(e.id);
    await dbx.remove(`${EDITS}${e.id}.json`);
    await kvUpdate<EventEdit[]>('calMine', [], (l) => l.filter((x) => x.id !== e.id));
  }
  for (const e of entries) {
    if (e['.tag'] !== 'file' || !e.path_lower.startsWith(EDITS)) continue;
    let edit: EventEdit | null;
    try {
      edit = readJson(await (await dbx.download(e.path_lower)).blob.text(), fixEdit);
    } catch (err) {
      if (err instanceof DbxError && err.notFound) continue;
      throw err;
    }
    if (!edit || done.has(edit.id) || !(await phone.has(edit.feed))) continue;
    await kvUpdate<EventEdit[]>('calMine', [], (l) => [...l, edit]);
    if (await dbx.remove(e.path_lower)) await phone.apply(edit);
    await kvUpdate<EventEdit[]>('calMine', [], (l) => l.filter((x) => x.id !== edit.id));
  }
}
