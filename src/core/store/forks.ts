/* 겹친 글 견주고 고르기 */
import type { JSONContent } from '@tiptap/core';
import { putFile } from '../db';
import { assemble, plainTitle, type Chosen, type Fork, type Side } from '../forks';
import { mark } from '../gone';
import { log } from '../log';
import { docText, fileIdsOf, PAPER, uid, webFiles, type Attachment, type Derived, type Note } from '../model';
import { queueDelete } from '../sync';
import { seal, sealBlob, unseal, unsealBlob, type SecretBody } from '../vault';
import { complete, findNote, mutate } from './disk';
import { extOf, rawFile } from './files';
import { beginEditing, keeping, remember } from './history';
import { patchNotes, releaseFiles, setTrashed } from './notes';
import { toast } from './state';
import { syncSoon } from './session';
import { key } from './vault';

/** 글을 이루는 칸. 두 메모의 글을 맞바꾸거나 되돌릴 때 한꺼번에 옮긴다 */
const BODY = ['title', 'content', 'text', 'locked', 'enc', 'attachments', 'lockedFiles', 'derived', 'web', 'autoKeywords', 'editedAt'] as const;
const bodyIn = (n: Note) => Object.fromEntries(BODY.map((k) => [k, n[k]])) as Partial<Note>;
/** 견줄 글. 잠겨진 메모면 풀어 읽으므로 잠금이 풀려 있어야 한다 */
export async function sideOf(n: Note, copy: boolean): Promise<Side> {
  const content = n.locked ? (await secret(n)).content : n.content;
  return { title: copy ? plainTitle(n.title) : n.title, content, attachments: n.attachments };
}
const filesOf = (l: Attachment[]) => l.flatMap(fileIdsOf);
function secret(n: Note): Promise<SecretBody> {
  if (!key || !n.enc) throw new Error('잠금을 먼저 풀어 주세요');
  return unseal(key, n.enc);
}

/** 겹친 수정본의 첨부를 메모의 것으로 새로 저장한다. 두 메모의 잠금이 다르면 메모에 맞춘다 */
async function takeFile(a: Attachment, locked: boolean): Promise<Attachment> {
  if ((a.enc || locked) && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const again = async (old: string, mime: string) => {
    const raw = await rawFile(old);
    const id = `${uid()}.${extOf(old)}`;
    await putFile({ id, blob: !!a.enc === locked ? raw : locked ? await sealBlob(key!, raw) : await unsealBlob(key!, raw, mime), uploaded: false });
    return id;
  };
  const { enc: _enc, ink, ...rest } = a;
  return { ...rest, id: a.mime === PAPER ? `${uid()}.paper` : await again(a.id, a.mime), ...(ink ? { ink: await again(ink, 'application/json') } : {}), ...(locked ? { enc: true } : {}) };
}
const attIds = (n: JSONContent): string[] => [...[n.attrs?.attId, n.attrs?.strokesId].filter((x): x is string => typeof x === 'string'), ...(n.content ?? []).flatMap(attIds)];
const swap = (n: JSONContent, to: Map<string, string>): JSONContent => ({
  ...n,
  ...(n.attrs ? { attrs: Object.fromEntries(Object.entries(n.attrs).map(([k, v]) => [k, typeof v === 'string' ? (to.get(v) ?? v) : v])) } : {}),
  ...(n.content ? { content: n.content.map((c) => swap(c, to)) } : {})
});

export type Settle = 'note' | 'copy' | 'both' | { title: string; list: Chosen[] };
/**
 * 견주어 고른 대로 정리한다. 남기지 않은 글은 Deleted로 가고, 메모에 있던 글은 이전 버전에도 남는다.
 * @param seen 견줄 때 보던 두 메모. 그 사이 달라졌으면 아무것도 바꾸지 않는다
 */
export async function settleFork(seen: Fork, how: Settle): Promise<void> {
  const ids = [seen.note.id, seen.copy.id];
  await complete(ids);
  const [note, copy] = ids.map(findNote);
  if (!note || !copy || note.trashed || copy.trashed || mark(note) !== mark(seen.note) || mark(copy) !== mark(seen.copy)) throw new Error('그 사이 글이 바뀌었습니다. 다시 견주어 주세요');
  if (how === 'both') {
    await patchNotes([copy.id], { copyOf: '' });
    await log('kept', [copy], '겹친 글을 견주어 둘 다 남겼습니다');
    return toast('둘 다 남겼습니다', { label: '되돌리기', run: () => void patchNotes([copy.id], { copyOf: copy.copyOf }) });
  }
  const was = [bodyIn(note), { ...bodyIn(copy), trashed: false, trashedAt: null }];
  let done = { made: [] as string[], left: [] as string[] };
  if (how !== 'note') {
    const side = await sideOf(copy, true);
    done = how === 'copy' ? await write(note, copy, side.title, side.content ?? { type: 'doc', content: [{ type: 'paragraph' }] }, null) : await write(note, copy, how.title, assemble(how.list), how.list);
    // 메모에 있던 글을 겹친 수정본의 자리에 담아 Deleted로 보낸다
    if (how === 'copy') await mutate(copy.id, (n) => ({ ...n, ...was[0], title: copy.title }));
  }
  // 겹친 수정본이나 이전 버전이 쓰는 파일은 남는다
  if (done.left.length) await queueDelete(await releaseFiles(done.left, note.id));
  const text = { note: '메모의 글을 남겼습니다', copy: '겹친 수정본의 글을 남겼습니다' }[how as 'note' | 'copy'] ?? '고른 줄로 합쳤습니다';
  await setTrashed([copy.id], true, `겹친 글을 견주어 ${text}`, true);
  toast(`${text}. 남기지 않은 글은 Deleted에 있습니다`, {
    label: '되돌리기',
    run: () => void (async () => {
      if (how !== 'note') await patchNotes([note.id], was[0]);
      await patchNotes([copy.id], was[1]);
      await log('back', [copy], '겹친 글을 견준 것을 되돌렸습니다');
      if (done.made.length) await queueDelete(await releaseFiles(done.made, note.id));
    })()
  });
  syncSoon();
}

/**
 * 메모에 새 글을 적는다. 알림, 폴더, 이어 둔 메모 등은 메모의 것을 그대로 둔다.
 * @param list 고른 줄. null이면 겹친 수정본의 글을 통째로 옮긴다
 * @returns 새로 만든 파일과 메모에서 빠진 파일
 */
async function write(note: Note, copy: Note, title: string, content: JSONContent, list: Chosen[] | null): Promise<{ made: string[]; left: string[] }> {
  const locked = !!note.locked;
  const own = new Map(note.attachments.map((a) => [a.id, a]));
  const others = new Map(copy.attachments.map((a) => [a.id, a]));
  const same = (a: Attachment, b: Attachment | undefined) => !!b && a.ink === b.ink && !!a.enc === !!b.enc;
  // 겹친 수정본에서 온 줄의 첨부 가운데 메모의 것과 같지 않은 것만 새로 만든다
  const from = new Set((list ? list.filter((p) => p.side === 'b').flatMap((p) => attIds(p.node)) : attIds(content)).filter((id) => others.has(id) && !same(others.get(id)!, own.get(id))));
  const to = new Map<string, string>();
  const files = new Map<string, Attachment>();
  const read: Record<string, Derived> = {};
  for (const id of from) {
    const a = others.get(id)!;
    const b = await takeFile(a, locked);
    to.set(id, b.id);
    files.set(b.id, b);
    const d = locked || copy.locked ? undefined : copy.derived?.[id];
    if (d) read[b.id] = { ...d, ...(a.ink && d.thumbOf === a.ink ? { thumbOf: b.ink } : {}), ...(a.ink && d.inkOf === a.ink ? { inkOf: b.ink } : {}) };
  }
  const doc = list ? assemble(list.map((p) => (p.side === 'b' ? { ...p, node: swap(p.node, to) } : p))) : swap(content, to);
  const used = new Set(attIds(doc));
  const attachments = [...note.attachments.filter((a) => used.has(a.id)), ...files.values()];
  const body: SecretBody = locked ? await secret(note) : { content: null, text: '', web: note.web };
  const theirs = copy.locked ? (await secret(copy)).web : copy.web;
  const text = docText(doc);
  const web = { ...body.web };
  // 가져온 줄에 있는 주소의 썸네일과 저장한 페이지. 잠금이 다르면 저장한 페이지는 다시 받는다
  const said = JSON.stringify(doc);
  for (const [url, w] of Object.entries(theirs ?? {})) if (!web[url] && said.includes(url)) web[url] = w.file && locked !== !!copy.locked ? { ...w, file: undefined } : w;
  const enc = locked ? await seal(key!, { ...body, content: doc, text, web }) : null;
  beginEditing(note.id);
  remember(note.id);
  // 바꾸기 전의 글이 이전 버전으로 적힌 다음에 바꾼다
  await keeping;
  await log('edit', [note], '겹친 글을 견주어 고른 것을 적었습니다');
  await mutate(note.id, (n) => ({
    ...n,
    title,
    attachments,
    editedAt: Date.now(),
    ...(locked
      ? { enc, content: null, text: '', lockedFiles: webFiles(web) }
      : { content: doc, text, web: Object.keys(web).length ? web : undefined, derived: { ...Object.fromEntries(Object.entries(n.derived ?? {}).filter(([id]) => used.has(id))), ...read } })
  }));
  return { made: filesOf([...files.values()]), left: filesOf(note.attachments.filter((a) => !used.has(a.id))) };
}
