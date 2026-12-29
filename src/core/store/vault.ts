/* 메모 잠금 */
import type { JSONContent } from '@tiptap/core';
import { putFile, versionsOf, editVersions, type Version, type VersionBody } from '../db';
import { loadBody, versionPath } from '../history';
import { log } from '../log';
import { uid, PAPER, webFiles, noteFiles, fileIdsOf, type Note, type Attachment, type WebPage, type Derived } from '../model';
import { nameOf } from '../calendar';
import { Lock } from '../native';
import { queueDelete } from '../sync';
import { createVault, openVault, rawKey, keyFrom, unseal, changePassword, seal, sealBlob, type SecretBody } from '../vault';
import { NOT_IN_ROOM, set, state } from './state';
import { complete, findNote, mutate } from './disk';
import { keeping } from './history';
import { addNote, releaseFiles } from './notes';
import { changeMeta } from './folders';
import { extOf, rawFile, readAttachment, readInk } from './files';
import { readPage } from './links';
import { dbx, syncNow, syncSoon } from './session';
import { restoreDrafts } from './start';

/* ---------- 메모 잠금 ---------- */
export let key: CryptoKey | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
const IDLE_MS = 5 * 60_000;

function setKey(k: CryptoKey | null) {
  key = k;
  set({ unlocked: !!k });
  touchVault();
  // 잠겨 있어 옮겨 적지 못한 글이 있으면 마저 적는다
  if (k) void restoreDrafts().catch(() => {});
}
export const lockNow = () => setKey(null);
/** 5분 동안 아무 조작이 없으면 다시 잠근다 */
export function touchVault() {
  clearTimeout(idle);
  if (key) idle = setTimeout(lockNow, IDLE_MS);
}

export async function setupVault(password: string) {
  if (state.safe.room) throw new Error(NOT_IN_ROOM);
  // 다른 기기에서 이미 만든 비밀번호가 있으면 그것을 써야 하므로 먼저 확인한다
  if (state.auth) {
    await syncNow();
    if (state.sync.status !== 'idle') throw new Error('드롭박스와 동기화된 상태에서만 잠금 비밀번호를 만들 수 있습니다');
    if (state.meta.vault) throw new Error('다른 기기에서 만든 잠금 비밀번호가 있습니다. 그 비밀번호를 입력해 주세요');
  }
  const v = await createVault(password);
  await changeMeta((m) => ({ ...m, vault: v.vault }));
  setKey(v.key);
  await syncNow();
}
export async function unlockVault(password: string): Promise<boolean> {
  const k = state.meta.vault && (await openVault(state.meta.vault, password));
  if (k) setKey(k);
  return !!k;
}
/* 지문으로 잠겨진 메모 열기(휴대폰 앱) */
/** 비밀번호를 한 번 확인하고, 열쇠를 지문으로 잠가 이 휴대폰에 둔다. 비밀번호가 틀리면 false */
export async function keepFinger(password: string): Promise<boolean> {
  const raw = state.meta.vault && (await rawKey(state.meta.vault, password));
  if (raw) await Lock.keepVault({ key: raw });
  return !!raw;
}
/** 지문으로 잠금을 푼다. 지문을 새로 등록했거나 잠금을 다른 비밀번호로 새로 만들었으면 false이고, 비밀번호로 다시 켜야 한다. */
export async function openFinger(): Promise<boolean> {
  const { key: raw } = await Lock.openVault();
  if (!raw) return false;
  const k = await keyFrom(raw);
  const one = state.notes.find((n) => n.locked && n.enc);
  if (one && !(await unseal(k, one.enc!).then(() => true, () => false))) {
    await Lock.forgetVault();
    return false;
  }
  setKey(k);
  return true;
}
export async function changeVaultPassword(oldPw: string, newPw: string): Promise<boolean> {
  const v = state.meta.vault && (await changePassword(state.meta.vault, oldPw, newPw));
  if (v) await changeMeta((m) => ({ ...m, vault: v }));
  return !!v;
}
export async function readSecret(n: Note): Promise<{ content: JSONContent | null; web?: Note['web'] } | null> {
  if (!key || !n.enc) return null;
  return unseal(key, n.enc);
}

const swapIds = (doc: JSONContent | null, map: Map<string, string>): JSONContent | null =>
  doc && {
    ...doc,
    ...(doc.attrs
      ? { attrs: Object.fromEntries(Object.entries(doc.attrs).map(([k, v]) => [k, typeof v === 'string' ? (map.get(v) ?? v) : v])) }
      : {}),
    ...(doc.content ? { content: doc.content.map((c) => swapIds(c, map)!) } : {})
  };

/** 똑같은 메모를 하나 더 만든다. 알림은 원래 메모에만 둔다. 첨부는 따로 저장해 한쪽을 고쳐도 다른 쪽이 바뀌지 않는다. */
export async function duplicate(id: string, to?: Partial<Note>): Promise<string> {
  await complete([id]);
  const n = findNote(id);
  if (!n) throw new Error('메모를 찾지 못했습니다');
  if (n.locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const ids = new Map<string, string>();
  const again = async (old: string) => {
    const next = `${uid()}.${extOf(old)}`;
    await putFile({ id: next, blob: await rawFile(old), uploaded: false });
    return next;
  };
  const attachments: Attachment[] = [];
  for (const a of n.attachments) {
    const b: Attachment = { ...a, id: a.mime === PAPER ? `${uid()}.paper` : await again(a.id), ...(a.ink ? { ink: await again(a.ink) } : {}) };
    ids.set(a.id, b.id);
    attachments.push(b);
  }
  const pages = async (web: Note['web']) => {
    const out: Record<string, WebPage> = {};
    for (const [url, w] of Object.entries(web ?? {})) out[url] = w.file ? { ...w, file: { ...w.file, id: await again(w.file.id) } } : w;
    return web && out;
  };
  const body = n.locked ? await unseal(key!, n.enc!) : null;
  const web = await pages(body ? body.web : n.web);
  const copy = await addNote({
    title: `${nameOf(n)}의 복사본`,
    color: n.color,
    // 알림이 울려 나온 메모도 사본은 원래 폴더에 둔다
    folderId: n.folderId,
    ...to,
    tags: n.tags,
    keywords: n.keywords,
    ...(n.unseen ? { unseen: true } : {}),
    ...(n.noWeb ? { noWeb: true } : {}),
    attachments,
    locked: n.locked,
    ...(body
      ? { enc: await seal(key!, { ...body, content: swapIds(body.content, ids), web }), lockedFiles: webFiles(web) }
      : {
          content: swapIds(n.content, ids),
          text: n.text,
          web,
          autoKeywords: n.autoKeywords,
          derived: n.derived && Object.fromEntries(Object.entries(n.derived).flatMap(([k, d]) => (ids.has(k) ? [[ids.get(k)!, { ...d, ...inkOf(k) }]] : [])))
        })
  });
  syncSoon();
  return copy.id;

  /** 미리보기와 읽은 글자가 어느 필기에서 나왔는지도 새 파일로 바꿔 적는다 */
  function inkOf(old: string): Partial<Derived> {
    const [was, now] = [n!.attachments.find((a) => a.id === old)?.ink, attachments.find((a) => a.id === ids.get(old))?.ink];
    const d = n!.derived![old];
    return { ...(was && d.thumbOf === was ? { thumbOf: now } : {}), ...(was && d.inkOf === was ? { inkOf: now } : {}) };
  }
}

/** 본문과 첨부를 모두 다시 쓴다. 첨부는 새 이름으로 저장하고 원래 파일은 지운다. */
export async function setLocked(id: string, locked: boolean) {
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  await complete([id]);
  const n = findNote(id);
  if (!n || n.locked === locked) return;
  const k = key;
  const body: SecretBody = n.locked ? await unseal(k, n.enc!) : { content: n.content, text: n.text, web: n.web, autoKeywords: n.autoKeywords };
  // 잠그지 않은 내용이 이전 버전에 남지 않게 함께 잠근다. 받지 못한 버전이 있으면 시작하지 않는다.
  await keeping;
  const past = await Promise.all((locked ? await versionsOf(id) : []).map(async (v) => ({ ...v, body: await loadBody(v, dbx) }))).catch(() => {
    throw new Error('이전 버전까지 함께 잠그려면 드롭박스에 연결되어 있어야 합니다');
  });
  const ids = new Map<string, string>();
  const attachments: Attachment[] = [];
  const store = async (ext: string, plain: Blob) => {
    const id = `${uid()}.${ext}`;
    await putFile({ id, blob: locked ? await sealBlob(k, plain) : plain, uploaded: false });
    return id;
  };
  /** 같은 파일을 여러 버전이 함께 쓰므로 한 번만 다시 쓴다 */
  const again = async (a: Attachment): Promise<Attachment> => {
    const { enc: _drop, ink, ...rest } = a;
    if (!ids.has(a.id)) ids.set(a.id, a.mime === PAPER ? `${uid()}.paper` : await store(extOf(a.id), await readAttachment(a)));
    if (ink && !ids.has(ink)) ids.set(ink, await store('ink', new Blob([(await readInk(a))!])));
    return { ...rest, id: ids.get(a.id)!, ...(ink ? { ink: ids.get(ink) } : {}), ...(locked ? { enc: true } : {}) };
  };
  for (const a of n.attachments) attachments.push(await again(a));
  const web: Record<string, WebPage> = {};
  for (const [url, w] of Object.entries(body.web ?? {})) {
    if (!w.file) web[url] = w;
    else {
      const { enc: _drop, ...file } = w.file;
      web[url] = { ...w, file: { ...file, id: await store('mhtml', await readPage(w)), ...(locked ? { enc: true } : {}) } };
    }
  }
  const content = swapIds(body.content, ids);
  const enc = locked ? await seal(k, { ...body, content, web }) : null;
  const plain = past.filter((v) => !v.body.locked);
  const sealed: Version[] = [];
  for (const v of plain) {
    const files = [];
    for (const a of v.body.attachments) files.push(await again(a));
    const b: VersionBody = {
      ...v.body, locked: true, content: null, text: '', attachments: files, lockedFiles: webFiles(web),
      enc: await seal(k, { content: swapIds(v.body.content, ids), text: v.body.text, web })
    };
    sealed.push({ ...v, body: b, files: v.files || webFiles(web).length > 0, uploaded: false });
  }
  await mutate(id, (x) => ({
    ...x,
    locked,
    enc,
    content: locked ? null : content,
    text: locked ? '' : body.text,
    attachments,
    // 읽어낸 글자와 미리보기는 잠그면 버리고, 잠금을 풀면 다시 만든다
    derived: undefined,
    web: locked ? undefined : web,
    lockedFiles: locked ? webFiles(web) : undefined,
    autoKeywords: locked ? undefined : body.autoKeywords,
    // 이어 둔 일정의 이름도 남기지 않는다. 화면에는 캘린더에서 찾아 적는다.
    ...(locked && x.events ? { events: x.events.map(({ title: _, ...l }) => l) } : {}),
    editedAt: Date.now()
  }));
  await editVersions(sealed);
  await log('lock', [n], locked ? '잠갔습니다' : '잠금을 풀었습니다');
  await queueDelete([
    ...plain.filter((v, i) => v.uploaded && versionPath(v) !== versionPath(sealed[i])).map(versionPath),
    ...(await releaseFiles([...noteFiles(n), ...plain.flatMap((v) => v.body.attachments.flatMap(fileIdsOf))], id))
  ]);
}
