/* AI가 넣은 새 메모와, AI를 거쳐 시킨 일 */
import { file as fileAlert } from '../alerts';
import { markOrder, type Order, type OrderFile } from '../claude';
import { extend, rewrite, markdownDoc } from '../fromMarkdown';
import { log } from '../log';
import { uid, docText, inDiary, type Note, type Asked } from '../model';
import { longWhen } from '../bells';
import { LEDGER_KIND, ledgerTitle, money } from '../diary';
import { state, toast } from './state';
import { findNote, mutate, reload } from './disk';
import { beginEditing } from './history';
import { PLACE, addNote, filed, liveFolder, putLedger, setContent, setTitle, setTrashed } from './notes';
import { bellFor } from './bells';
import { addTag, ensureFolder } from './folders';
import { dbx } from './session';

/* ---------- 시킨 일 ---------- */
/** 메모 하나에 남겨 두는 일의 수 */
const ASKED_MAX = 20;
const addAsked = (n: Note, a: Omit<Asked, 'id' | 'at'>): Note => ({ ...n, asked: [...(n.asked ?? []), { id: uid(), at: Date.now(), ...a }].slice(-ASKED_MAX) });
const dropAsked = (n: Note, id: string): Note => ({ ...n, asked: n.asked?.filter((a) => a.id !== id) });
/** 확인했거나 하지 않기로 한 일을 목록에서 뺀다 */
export const clearAsked = (note: string, id: string) => mutate(note, (n) => dropAsked(n, id), false);

/** 태그, 폴더, 보관, 알림, 가계부. 글을 고치거나 지우지 않아 한꺼번에 받아들여도 된다 */
export const isLight = (a: Asked) => !!a.want && a.want.title === undefined && a.want.body === undefined && !a.want.trash;

/** AI가 바꾸려는 내용대로 메모를 바꾼다. 바꾸기 전의 글은 이전 버전으로 남는다. @param quiet 여러 개를 한꺼번에 하는 중이다 */
export async function acceptAsked(note: string, id: string, quiet = false): Promise<void> {
  const n = findNote(note);
  const a = n?.asked?.find((x) => x.id === id);
  const w = a?.want;
  if (!n || !w) return;
  if (n.locked) throw new Error('잠겨진 메모는 AI가 바꿀 수 없습니다');
  if (n.unseen) throw new Error('AI에게 보이지 않게 한 메모는 AI가 바꿀 수 없습니다');
  await clearAsked(note, id);
  if (w.trash) return setTrashed([note], true, 'AI의 제안을 받아들였습니다');
  if (w.ledger) {
    await putLedger(note, w.ledger.ledger, w.ledger.memo);
    // 확인받으려고 Inbox에 둔 메모가 그대로 가계부의 내역이 된다
    await mutate(note, (x) => ({ ...x, title: ledgerTitle(w.ledger!.ledger), archived: true, archivedAt: Date.now() }));
    if (!quiet) toast('가계부에 적었습니다');
    return;
  }
  const did = async (what: string, p: Partial<Note>, undo: Partial<Note>) => {
    await log('claude', [n], what);
    await mutate(note, (x) => ({ ...x, ...p }));
    if (!quiet) toast(what, { label: '되돌리기', run: () => void mutate(note, (x) => ({ ...x, ...undo })) });
  };
  if (w.tags) {
    const { add, drop } = w.tags;
    const off = new Set(drop.map((t) => t.toLowerCase()));
    const on = await Promise.all(add.map(addTag));
    return did('태그를 바꿨습니다', { tags: [...new Set([...n.tags.filter((t) => !off.has(tagName(t).toLowerCase())), ...on])] }, { tags: n.tags });
  }
  if (w.folder) return did('폴더로 옮겼습니다', filed(await ensureFolder(w.folder)), keep(n, ...PLACE));
  if (w.archive) return did('보관했습니다', filed(liveFolder(n.folderId) ? n.folderId : null), keep(n, ...PLACE));
  if (w.bell) return did(w.bell.at ? '알림을 맞췄습니다' : '알림을 껐습니다', { reminder: bellFor(w.bell), snoozeAt: null, firedAt: null }, keep(n, 'reminder', 'snoozeAt', 'firedAt'));
  beginEditing(note);
  if (w.title !== undefined) await setTitle(note, w.title);
  if (w.body !== undefined) await setContent(note, w.append ? extend(n.content, w.body) : rewrite(n.content, w.body));
  toast('메모를 바꿨습니다. 바꾸기 전의 글은 이전 버전에 있습니다', { label: '되돌리기', run: () => void mutate(note, (x) => ({ ...x, title: n.title, content: n.content, text: n.text, editedAt: Date.now() })) });
}
/** 하지 않기로 했다. 가계부에 적을 것을 확인받으려고 만든 메모는 함께 치운다 */
export async function denyAsked(note: string, id: string): Promise<void> {
  const ledger = findNote(note)?.asked?.find((a) => a.id === id)?.want?.ledger;
  await clearAsked(note, id);
  if (ledger) await setTrashed([note], true, '가계부에 적지 않았습니다');
}
export async function undoAsked(note: string, id: string): Promise<void> {
  await mutate(note, (n) => {
    const a = n.asked?.find((x) => x.id === id);
    return a?.undo ? { ...dropAsked(n, id), ...a.undo } : n;
  });
}

export const keep = <K extends keyof Note>(n: Note, ...ks: K[]): Partial<Note> => Object.fromEntries(ks.map((k) => [k, n[k] ?? null]));
const tagName = (t: string) => state.meta.tags.find((x) => x.id === t)?.name ?? '';
/** 새 메모만 바로 만들고, 나머지는 Proposal에서 확인받는다. @returns 하지 못한 까닭 */
async function follow(o: Order): Promise<string[]> {
  const why = o.why;
  if (o.do === 'new') {
    const content = o.body ? markdownDoc(o.body) : null;
    const tags = await Promise.all(o.tags.map(addTag));
    const n = await addNote({
      title: o.title, content, text: docText(content), tags, folderId: o.folder ? await ensureFolder(o.folder) : null,
      reminder: bellFor(o), came: { from: 'ai', by: o.by ?? '' }
    });
    await mutate(n.id, (x) => addAsked(x, { what: '새 메모를 만들었습니다', why, undo: { trashed: true, trashedAt: Date.now() } }), false);
    return [];
  }
  if (o.do === 'ledger') {
    const text = [ledgerTitle(o.ledger), `${o.ledger.date}${o.ledger.time ? ` ${o.ledger.time}` : ''}`, `${LEDGER_KIND[o.ledger.kind]} ${money(o.ledger.amount, o.ledger.cur)}`].join('\n');
    const n = await addNote({ title: `가계부에 적을 것: ${ledgerTitle(o.ledger)}`, content: markdownDoc(text), text, came: { from: 'ai', by: '' } });
    await mutate(n.id, (x) => addAsked(x, { what: `가계부에 ${LEDGER_KIND[o.ledger.kind]} ${money(o.ledger.amount, o.ledger.cur)}을 적으려고 합니다`, why, want: { ledger: { ledger: o.ledger, memo: o.memo } } }), false);
    return [];
  }
  const bad: string[] = [];
  for (const id of o.notes) {
    const n = findNote(id);
    if (!n || n.trashed || n.locked || n.unseen) {
      bad.push(!n ? `id가 ‘${id.slice(0, 40)}’인 메모를 찾지 못했습니다` : `‘${n.title || '제목 없음'}’ 메모는 ${n.locked ? '잠겨 있어' : n.unseen ? 'AI에게 보이지 않게 해 두어' : 'Deleted에 있어'} 바꾸지 않았습니다`);
      continue;
    }
    const ask = (what: string, want: Asked['want']) => mutate(id, (x) => addAsked(x, { what, why, want }));
    switch (o.do) {
      case 'tag': {
        const has = new Set(n.tags.map((t) => tagName(t).toLowerCase()));
        const [add, drop] = [o.add.filter((t) => !has.has(t.toLowerCase())), o.drop.filter((t) => has.has(t.toLowerCase()))];
        const text = [add.length && `${add.map((t) => `#${t}`).join(' ')} 태그를 붙이려고 합니다`, drop.length && `${drop.map((t) => `#${t}`).join(' ')} 태그를 떼려고 합니다`].filter(Boolean).join('. ');
        if (text) await ask(text, { tags: { add, drop } });
        break;
      }
      case 'move':
        if (inDiary(n)) bad.push('일기와 가계부는 폴더로 옮기지 않습니다');
        else await ask(`‘${o.folder.replaceAll('/', ' / ')}’ 폴더로 옮기려고 합니다`, { folder: o.folder });
        break;
      case 'archive':
        if (inDiary(n)) bad.push('일기와 가계부는 보관하지 않습니다');
        else await ask('보관하려고 합니다', { archive: true });
        break;
      case 'remind':
        await ask(o.at ? `${longWhen(o.at)}에 알림을 맞추려고 합니다` : '알림을 끄려고 합니다', { bell: { at: o.at, repeat: o.repeat, ...(o.rule && { rule: o.rule }) } });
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
    const [before, waited] = [askedList(state.notes).length, askedList(state.notes).filter((x) => x.a.want).length];
    if (f.orders.length || bad.length) await markOrder(f.id);
    for (const o of f.orders) bad.push(...(await follow(o).catch((e: Error) => [e.message])));
    const [did, wait] = [askedList(state.notes).length - before, askedList(state.notes).filter((x) => x.a.want).length];
    if (bad.length) {
      await fileAlert({ id: f.id, source: 'AI', title: '시킨 일 가운데 하지 못한 것이 있습니다', body: [...new Set(bad)].join('\n'), at: Date.now() }, new Set(state.meta.folders.map((x) => x.id)));
      await reload();
    }
    if (did) toast(wait > waited ? `AI에게 시킨 일을 받았습니다. Proposal에서 ${wait}건을 확인해 주세요` : 'AI가 새 메모를 Inbox에 넣었습니다');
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
