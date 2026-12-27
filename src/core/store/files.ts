/* 첨부와 필기, 배운 글씨, 모양 모음 */
import { putFile, getFile, touchFile, kvGet, kvSet, idleFiles, dropFile } from '../db';
import { uid, PAPER, newNote, type Attachment, type Derived } from '../model';
import { isNative } from '../native';
import type { SymItem } from '../../sheet/symbols';
import type { Tune } from '../../sheet/tune';
import { editHand, setTune, type Sample } from '../hand';
import { putSymbols, dropSymbols } from '../symbols';
import { queueDelete, filePath, ROOT } from '../sync';
import { sealBlob, unsealBlob } from '../vault';
import { findNote, mutate } from './disk';
import { remember } from './history';
import { addNotes, releaseFiles, setContent } from './notes';
import { key, readSecret } from './vault';
import { dbx, syncSoon } from './session';

/* ---------- 첨부 ---------- */
export const extOf = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1].toLowerCase() ?? 'bin';

export async function attach(noteId: string, blob: Blob, name: string): Promise<Attachment> {
  const n = findNote(noteId);
  const locked = !!n?.locked;
  if (locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const a: Attachment = {
    id: `${uid()}.${extOf(name)}`,
    name,
    mime: blob.type || 'application/octet-stream',
    size: blob.size,
    ...(locked ? { enc: true } : {})
  };
  await putFile({ id: a.id, blob: locked ? await sealBlob(key!, blob) : blob, uploaded: false });
  await mutate(noteId, (x) => ({ ...x, attachments: [...x.attachments, a] }));
  return a;
}

/** 파일 없이 필기만 하는 종이를 붙인다 */
export async function addPaper(noteId: string): Promise<Attachment> {
  const a: Attachment = { id: `${uid()}.paper`, name: '스케치', mime: PAPER, size: 0, ...(findNote(noteId)?.locked ? { enc: true } : {}) };
  await mutate(noteId, (x) => ({ ...x, attachments: [...x.attachments, a] }));
  return a;
}

/** 첨부 하나를 다른 메모에도 붙인다. 원래 메모의 이전 버전이 쓰던 파일을 그대로 쓰도록 파일은 새로 만든다. 본문에는 부른 쪽이 넣는다. */
export async function giveAttachment(fromId: string, attId: string, toId: string): Promise<Attachment> {
  const [from, to] = [findNote(fromId), findNote(toId)];
  const a = from?.attachments.find((x) => x.id === attId);
  if (!from || !to || !a) throw new Error('옮길 파일이나 메모를 찾지 못했습니다');
  if ((a.enc || to.locked) && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const again = async (old: string, mime: string) => {
    const raw = await rawFile(old);
    const id = `${uid()}.${extOf(old)}`;
    await putFile({ id, blob: !!a.enc === !!to.locked ? raw : to.locked ? await sealBlob(key!, raw) : await unsealBlob(key!, raw, mime), uploaded: false });
    return id;
  };
  const { enc: _enc, ink, ...rest } = a;
  const b: Attachment = { ...rest, id: a.mime === PAPER ? `${uid()}.paper` : await again(a.id, a.mime), ...(ink ? { ink: await again(ink, 'application/json') } : {}), ...(to.locked ? { enc: true } : {}) };
  // 고쳐 준 필기 글자를 잃지 않게 읽어 둔 것도 함께 옮긴다. 잠겨진 메모에는 적어 두지 않는다.
  const d = from.locked || to.locked ? undefined : from.derived?.[attId];
  const read = d && { ...d, ...(ink && d.thumbOf === ink ? { thumbOf: b.ink } : {}), ...(ink && d.inkOf === ink ? { inkOf: b.ink } : {}) };
  await mutate(toId, (x) => ({ ...x, attachments: [...x.attachments, b], ...(read ? { derived: { ...x.derived, [b.id]: read } } : {}) }));
  return b;
}

/** 필기를 새 파일로 저장하고 첨부에 연결한다. ink가 null이면 필기를 뺀다. */
export async function saveInk(noteId: string, attId: string, ink: Blob | null): Promise<void> {
  const a = findNote(noteId)?.attachments.find((x) => x.id === attId);
  if (!a) throw new Error('메모에서 빠진 첨부라 필기를 저장하지 못했습니다');
  if (a.enc && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const id = ink ? `${uid()}.ink` : undefined;
  if (ink && id) await putFile({ id, blob: a.enc ? await sealBlob(key!, ink) : ink, uploaded: false });
  remember(noteId);
  await mutate(noteId, (n) => ({
    ...n,
    editedAt: Date.now(),
    attachments: n.attachments.map((x) => {
      if (x.id !== attId) return x;
      const { ink: _old, ...rest } = x;
      return id ? { ...rest, ink: id } : rest;
    })
  }));
  if (a.ink) await queueDelete(await releaseFiles([a.ink], noteId));
}
/**
 * 필기장을 연 사이 다른 기기가 지운 스케치나 파일에 쓰던 것을 새 스케치로 남긴다. 메모까지 지워졌으면 새 메모를 만든다.
 * @param secret 잠겨진 메모에 쓰던 것인지
 */
export async function rescueInk(noteId: string, ink: Blob, secret: boolean): Promise<void> {
  if (secret && !key) throw new Error('잠금을 먼저 풀어 주세요');
  let n = findNote(noteId);
  if (!n) await addNotes([(n = newNote({ title: '지운 메모에 쓰던 필기', locked: secret }))]);
  const { id } = n;
  const a = await addPaper(id);
  await saveInk(id, a.id, ink);
  n = findNote(id)!;
  const doc = n.locked ? (await readSecret(n))?.content : n.content;
  await setContent(id, { type: 'doc', content: [...(doc?.content ?? []), { type: 'sheet', attrs: { attId: a.id, name: '' } }, { type: 'paragraph' }] });
}
export async function readInk(a: Attachment): Promise<string | null> {
  if (!a.ink) return null;
  const raw = await rawFile(a.ink);
  if (!a.enc) return raw.text();
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return (await unsealBlob(key, raw, 'application/json')).text();
}

/** 첨부에서 읽어낸 것을 적는다. 사용자가 고친 것이 아니므로 고친 시각은 바꾸지 않는다. */
export async function setDerived(noteId: string, attId: string, more: Partial<Derived> | ((d: Derived | undefined) => Partial<Derived>)) {
  const n = findNote(noteId);
  if (!n || n.locked || !n.attachments.some((a) => a.id === attId)) return;
  await mutate(noteId, (x) => {
    if (x.locked) return x;
    const d = x.derived?.[attId];
    return { ...x, derived: { ...x.derived, [attId]: { ...d, ...(typeof more === 'function' ? more(d) : more), at: Date.now() } } };
  }, false);
}

/** 고쳐 준 필기에서 배운다 */
export async function learnHand(samples: Sample[]) {
  if (!samples.length) return;
  await editHand((h) => ({ ...h, samples: [...samples, ...h.samples] }));
  syncSoon();
}
export async function clearHand() {
  await editHand((h) => ({ ...h, samples: [], cleared: Date.now() }));
  syncSoon();
}

/** 스케치의 블록 서랍에 담거나 고친다 */
export async function saveSymbols(items: readonly SymItem[]) {
  if (!items.length) return;
  await putSymbols(items);
  syncSoon();
}
export async function removeSymbols(ids: readonly string[]) {
  await dropSymbols(ids);
  syncSoon();
}

/** 필압과 손떨림을 맞춘 값. 맞추지 않은 다른 기기도 가져다 쓴다. */
export async function saveTune(t: Tune | null) {
  await setTune(t);
  syncSoon();
}

const inflight = new Map<string, Promise<Blob>>();
export async function rawFile(id: string): Promise<Blob> {
  const f = await getFile(id);
  if (f) {
    if (Date.now() - (f.at ?? 0) > 86_400_000) void touchFile(id);
    return f.blob;
  }
  if (!dbx) throw new Error('이 첨부는 아직 이 기기에 없습니다. 드롭박스에 연결되면 받아옵니다');
  let p = inflight.get(id);
  if (!p) {
    p = dbx.download(filePath(id)).then(async ({ blob }) => {
      await putFile({ id, blob, uploaded: true });
      return blob;
    });
    inflight.set(id, p);
    void p.catch(() => {}).finally(() => inflight.delete(id));
  }
  return p;
}
const UNUSED = 30 * 86_400_000;
/**
 * 브라우저가 쓰는 저장 공간이 끝없이 늘지 않게, 오래 열지 않은 사진과 파일을 이 브라우저에서만 비운다. 글은 비우지 않는다.
 * 드롭박스에 그대로 있는지 하루에 한 번 확인하고, 있는 것만 비운다. 다시 열면 받아 온다.
 */
export async function dropUnused(now = Date.now()): Promise<number> {
  if (isNative || !dbx || now - ((await kvGet<number>('filesSwept')) ?? 0) < 86_400_000) return 0;
  const from = (await kvGet<number>('filesFrom')) ?? now;
  await kvSet('filesFrom', from);
  await kvSet('filesSwept', now);
  const old = await idleFiles(now - UNUSED, from);
  if (!old.length) return 0;
  const there = new Map((await dbx.children(`${ROOT}/files`)).filter((e) => e['.tag'] === 'file').map((e) => [e.name, e.size]));
  const safe = old.filter((f) => there.has(f.id) && (f.size === null || there.get(f.id) === f.size));
  for (const f of safe) await dropFile(f.id);
  return safe.length;
}
export async function readAttachment(a: Attachment): Promise<Blob> {
  const raw = await rawFile(a.id);
  if (!a.enc) return raw.type === a.mime ? raw : new Blob([raw], { type: a.mime });
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return unsealBlob(key, raw, a.mime);
}
