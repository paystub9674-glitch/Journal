/* Claude가 시킨 일 */
import { file as fileAlert } from '../alerts';
import { markOrder, type Order, type OrderFile } from '../claude';
import { extend, rewrite, markdownDoc } from '../fromMarkdown';
import { log } from '../log';
import { uid, docText, inDiary, folderPath, type Note, type Asked } from '../model';
import { state, toast } from './state';
import { findNote, mutate, reload } from './disk';
import { beginEditing } from './history';
import { PLACE, addNote, filed, liveFolder, putLedger, setContent, setTitle, setTrashed } from './notes';
import { bellFor } from './bells';
import { addTag, ensureFolder } from './folders';
import { dbx } from './session';

/* ---------- Claude가 시킨 일 ---------- */
/** 메모 하나에 남겨 두는 일의 수 */
const ASKED_MAX = 20;
const addAsked = (n: Note, a: Omit<Asked, 'id' | 'at'>): Note => ({ ...n, asked: [...(n.asked ?? []), { id: uid(), at: Date.now(), ...a }].slice(-ASKED_MAX) });
const dropAsked = (n: Note, id: string): Note => ({ ...n, asked: n.asked?.filter((a) => a.id !== id) });
/** 확인했거나 하지 않기로 한 일을 목록에서 뺀다 */
export const clearAsked = (note: string, id: string) => mutate(note, (n) => dropAsked(n, id), false);

/** Claude가 바꾸려는 내용대로 메모를 바꾼다. 바꾸기 전의 글은 이전 버전으로 남는다. */
export async function acceptAsked(note: string, id: string): Promise<void> {
  const n = findNote(note);
  const w = n?.asked?.find((a) => a.id === id)?.want;
  if (!n || !w) return;
  if (n.locked) throw new Error('잠겨진 메모는 Claude가 바꿀 수 없습니다');
  if (n.unseen) throw new Error('Claude에게 보이지 않게 한 메모는 Claude가 바꿀 수 없습니다');
  await clearAsked(note, id);
  if (w.trash) return setTrashed([note], true, 'Claude의 제안을 받아들였습니다');
  beginEditing(note);
  if (w.title !== undefined) await setTitle(note, w.title);
  if (w.body !== undefined) await setContent(note, w.append ? extend(n.content, w.body) : rewrite(n.content, w.body));
  toast('메모를 바꿨습니다. 바꾸기 전의 글은 이전 버전에 있습니다', { label: '되돌리기', run: () => void mutate(note, (x) => ({ ...x, title: n.title, content: n.content, text: n.text, editedAt: Date.now() })) });
}
export async function undoAsked(note: string, id: string): Promise<void> {
  await mutate(note, (n) => {
    const a = n.asked?.find((x) => x.id === id);
    return a?.undo ? { ...dropAsked(n, id), ...a.undo } : n;
  });
}

export const keep = <K extends keyof Note>(n: Note, ...ks: K[]): Partial<Note> => Object.fromEntries(ks.map((k) => [k, n[k] ?? null]));
/** @returns 하지 못한 까닭 */
async function follow(o: Order): Promise<string[]> {
  const why = o.why;
  if (o.do === 'new') {
    const content = o.body ? markdownDoc(o.body) : null;
    const tags = await Promise.all(o.tags.map(addTag));
    const n = await addNote({
      title: o.title, content, text: docText(content), tags, folderId: o.folder ? await ensureFolder(o.folder) : null,
      reminder: bellFor(o)
    });
    await mutate(n.id, (x) => addAsked(x, { what: '새 메모를 만들었습니다', why, undo: { trashed: true, trashedAt: Date.now() } }), false);
    return [];
  }
  if (o.do === 'ledger') {
    const id = await putLedger(null, o.ledger, o.memo);
    await mutate(id, (x) => addAsked(x, { what: '가계부에 적었습니다', why, undo: { trashed: true, trashedAt: Date.now() } }), false);
    return [];
  }
  const bad: string[] = [];
  const add = o.do === 'tag' ? await Promise.all(o.add.map(addTag)) : [];
  const folder = o.do === 'move' ? await ensureFolder(o.folder) : null;
  for (const id of o.notes) {
    const n = findNote(id);
    if (!n || n.trashed || n.locked || n.unseen) {
      bad.push(!n ? `id가 ‘${id.slice(0, 40)}’인 메모를 찾지 못했습니다` : `‘${n.title || '제목 없음'}’ 메모는 ${n.locked ? '잠겨 있어' : n.unseen ? 'Claude에게 보이지 않게 해 두어' : 'Deleted에 있어'} 바꾸지 않았습니다`);
      continue;
    }
    const did = async (what: string, p: Partial<Note>, undo: Partial<Note>) => {
      await log('claude', [n], what);
      await mutate(id, (x) => addAsked({ ...x, ...p }, { what, why, undo }));
    };
    const ask = (what: string, want: Asked['want']) => mutate(id, (x) => addAsked(x, { what, why, want }));
    const name = (t: string) => state.meta.tags.find((x) => x.id === t)?.name ?? '';
    switch (o.do) {
      case 'tag': {
        const drop = n.tags.filter((t) => o.drop.some((w) => w.toLowerCase() === name(t).toLowerCase()));
        const tags = [...new Set([...n.tags.filter((t) => !drop.includes(t)), ...add])];
        const text = [add.length && `${add.map((t) => `#${name(t)}`).join(' ')} 태그를 붙였습니다`, drop.length && `${drop.map((t) => `#${name(t)}`).join(' ')} 태그를 뗐습니다`].filter(Boolean).join('. ');
        if (text) await did(text, { tags }, { tags: n.tags });
        break;
      }
      case 'move':
        if (inDiary(n)) bad.push('일기와 가계부는 폴더로 옮기지 않습니다');
        else await did(`‘${folderPath(state.meta.folders, folder).replaceAll('/', ' / ')}’ 폴더로 옮겼습니다`, filed(folder), keep(n, ...PLACE));
        break;
      case 'archive':
        if (inDiary(n)) bad.push('일기와 가계부는 보관하지 않습니다');
        else await did('보관했습니다', filed(liveFolder(n.folderId) ? n.folderId : null), keep(n, ...PLACE));
        break;
      case 'remind':
        await did(o.at ? '알림을 맞췄습니다' : '알림을 껐습니다', { reminder: bellFor(o), snoozeAt: null, firedAt: null }, keep(n, 'reminder', 'snoozeAt', 'firedAt'));
        break;
      case 'append': await ask('본문 뒤에 글을 붙이려고 합니다', { body: o.body, append: true }); break;
      case 'rewrite': await ask(o.body === undefined ? '제목을 바꾸려고 합니다' : '본문을 고치려고 합니다', { title: o.title, body: o.body }); break;
      case 'trash': await ask('이 메모를 Deleted로 옮기려고 합니다', { trash: true }); break;
    }
  }
  return bad;
}

export async function followAll(files: OrderFile[]) {
  for (const f of files) {
    const bad = [...f.bad];
    const before = askedList(state.notes).length;
    if (f.orders.length || bad.length) await markOrder(f.id);
    for (const o of f.orders) bad.push(...(await follow(o).catch((e: Error) => [e.message])));
    const [did, wait] = [askedList(state.notes).length - before, askedList(state.notes).filter((x) => x.a.want).length];
    if (bad.length) {
      await fileAlert({ id: f.id, source: 'Claude', title: '시킨 일 가운데 하지 못한 것이 있습니다', body: [...new Set(bad)].join('\n'), at: Date.now() }, new Set(state.meta.folders.map((x) => x.id)));
      await reload();
    }
    if (did) toast(wait ? `Claude에게 시킨 일을 받았습니다. Proposal에서 ${wait}건을 확인해 주세요` : 'Claude에게 시킨 일을 했습니다. Proposal에서 보거나 되돌릴 수 있습니다');
    await dbx?.remove(f.path);
  }
}

const ASKED_DAYS = 7;
/** 확인할 것을 먼저, 이미 한 일은 며칠 동안만 보여 준다 */
export const askedList = (notes: Note[]): { note: Note; a: Asked }[] =>
  notes
    .filter((n) => n.asked?.length && !n.trashed)
    .flatMap((note) => note.asked!.map((a) => ({ note, a })))
    .filter((x) => x.a.want || Date.now() - x.a.at < ASKED_DAYS * 86_400_000)
    .sort((x, y) => Number(!!y.a.want) - Number(!!x.a.want) || y.a.at - x.a.at);
