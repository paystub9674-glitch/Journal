import { generateJSON } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { unzip, type Unzipped } from 'fflate';
import { extensions } from '../editor/extensions';
import { allRecs, putFile } from './db';
import { docText, newNote, uid, type Attachment, type ColorId, type Note } from './model';
import { fixKeep, readJson } from './shape';
import { addNotes, addTag, labelFolder } from './store';

/** 구글 테이크아웃이 내보내는 킵 메모 한 개 */
export interface KeepNote {
  title?: string;
  textContent?: string;
  textContentHtml?: string;
  listContent?: { text?: string; isChecked?: boolean }[];
  color?: string;
  isPinned?: boolean;
  isArchived?: boolean;
  isTrashed?: boolean;
  createdTimestampUsec?: number;
  userEditedTimestampUsec?: number;
  labels?: { name: string }[];
  attachments?: { filePath: string; mimetype?: string }[];
  annotations?: { title?: string; url?: string; source?: string }[];
}

const COLOR: Record<string, ColorId> = {
  RED: 'red', ORANGE: 'orange', YELLOW: 'yellow', GREEN: 'green', TEAL: 'teal', BLUE: 'blue',
  CERULEAN: 'cerulean', PURPLE: 'purple', PINK: 'pink', BROWN: 'brown', GRAY: 'gray'
};

const para = (text: string): JSONContent => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' });
const squash = (s: string) => s.replace(/\s+/g, '');

/** 굵게 같은 서식은 살리되, 변환 과정에서 글자가 하나라도 빠지면 원문 그대로 옮긴다 */
export function keepBody(k: KeepNote): JSONContent[] {
  const out: JSONContent[] = [];
  const plain = k.textContent ?? '';
  let rich: JSONContent[] | null = null;
  if (k.textContentHtml && /<(b|strong|i|em|u|s|h[1-6]|ul|ol|a)\b|font-weight|font-style|text-decoration/i.test(k.textContentHtml)) {
    try {
      const doc = generateJSON(k.textContentHtml, extensions()) as JSONContent;
      if (squash(docText(doc)) === squash(plain)) rich = doc.content ?? null;
    } catch {
      rich = null;
    }
  }
  if (rich) out.push(...rich);
  else if (plain) out.push(...plain.replace(/\n+$/, '').split('\n').map(para));

  if (k.listContent?.length)
    out.push({
      type: 'taskList',
      content: k.listContent.map((i) => ({ type: 'taskItem', attrs: { checked: !!i.isChecked }, content: [para(i.text ?? '')] }))
    });

  for (const a of k.annotations ?? [])
    if (a.url && !plain.includes(a.url) && /^https?:/i.test(a.url))
      out.push({
        type: 'paragraph',
        content: [{ type: 'text', text: a.title || a.url, marks: [{ type: 'link', attrs: { href: a.url } }] }]
      });
  return out;
}

const looksKeep = (j: unknown): j is KeepNote =>
  !!j && typeof j === 'object' && ('userEditedTimestampUsec' in j || 'isTrashed' in j) && ('textContent' in j || 'listContent' in j || 'title' in j || 'attachments' in j);

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const stem = (p: string) => base(p).replace(/\.[^.]+$/, '');

const readZip = (f: File) =>
  f.arrayBuffer().then(
    (b) =>
      new Promise<Unzipped>((ok, no) =>
        unzip(new Uint8Array(b), { filter: (e) => /(^|\/)Keep\//i.test(e.name) || !e.name.includes('/') }, (err, d) => (err ? no(err) : ok(d)))
      )
  );

/** 같은 메모는 늘 같은 id가 되도록 해서, 두 번 가져와도 겹치지 않게 한다 */
async function stableId(k: KeepNote, name: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${k.createdTimestampUsec ?? ''}|${name}`));
  return `keep-${[...new Uint8Array(h).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export interface ImportResult {
  added: number;
  skipped: number;
  trashed: number;
  archived: number;
  /** 라벨을 따라 폴더에 넣은 메모 */
  filed: number;
  files: number;
  missing: string[];
}

export async function importKeep(files: File[], onStep: (s: string) => void): Promise<ImportResult> {
  const res: ImportResult = { added: 0, skipped: 0, trashed: 0, archived: 0, filed: 0, files: 0, missing: [] };
  const entries = new Map<string, Uint8Array>();
  for (const f of files) {
    onStep(`${f.name} 압축을 푸는 중…`);
    if (/\.json$/i.test(f.name)) entries.set(f.name, new Uint8Array(await f.arrayBuffer()));
    else for (const [p, d] of Object.entries(await readZip(f))) entries.set(base(p), d);
  }
  const byStem = new Map<string, string>();
  for (const n of entries.keys()) if (!/\.(json|html)$/i.test(n)) byStem.set(stem(n), n);

  const have = new Set((await allRecs()).map((r) => r.id));
  const notes: Note[] = [];
  const jsons = [...entries].filter(([n]) => /\.json$/i.test(n));
  let i = 0;
  for (const [name, data] of jsons) {
    if (i++ % 25 === 0) onStep(`메모 옮기는 중… ${i} / ${jsons.length}`);
    const k = readJson(new TextDecoder().decode(data), (v) => (looksKeep(v) ? fixKeep<KeepNote>(v) : null));
    if (!k) continue;
    if (k.isTrashed) {
      res.trashed++;
      continue;
    }
    const id = await stableId(k, name);
    if (have.has(id)) {
      res.skipped++;
      continue;
    }

    const attachments: Attachment[] = [];
    const media: JSONContent[] = [];
    for (const a of k.attachments ?? []) {
      // 내보낸 파일의 확장자가 기록과 다른 경우가 있어(.jpeg와 .jpg) 이름만으로도 찾는다
      const key = entries.has(base(a.filePath)) ? base(a.filePath) : byStem.get(stem(a.filePath));
      const bytes = key && entries.get(key);
      if (!key || !bytes) {
        res.missing.push(`${k.title || name}: ${a.filePath}`);
        continue;
      }
      const mime = a.mimetype ?? 'application/octet-stream';
      const att: Attachment = { id: `${uid()}.${/\.(\w+)$/.exec(key)?.[1].toLowerCase() ?? 'bin'}`, name: key, mime, size: bytes.length };
      await putFile({ id: att.id, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), uploaded: false });
      attachments.push(att);
      media.push(
        mime.startsWith('image/')
          ? { type: 'photo', attrs: { attId: att.id, strokesId: null } }
          : { type: 'fileChip', attrs: { attId: att.id, name: att.name } }
      );
      res.files++;
    }

    // 킵에는 폴더가 없어 라벨을 폴더처럼 쓴다. 첫 라벨은 폴더로, 나머지는 태그로 옮긴다.
    const [first, ...more] = (k.labels ?? []).map((l) => l.name.trim()).filter(Boolean);
    const folderId = first ? await labelFolder(first) : null;
    const tags: string[] = [];
    for (const l of more) tags.push(await addTag(l));
    const pinned = !!k.isPinned && !k.isArchived;
    const archived = !pinned && (!!k.isArchived || !!folderId);

    const body = [...media, ...keepBody(k)];
    const content: JSONContent = { type: 'doc', content: body.length ? body : [{ type: 'paragraph' }] };
    const edited = Math.round((k.userEditedTimestampUsec ?? 0) / 1000) || Date.now();
    notes.push(
      newNote({
        id,
        title: k.title ?? '',
        content,
        text: docText(content),
        color: COLOR[k.color ?? ''] ?? 'default',
        pinned,
        archived,
        archivedAt: archived ? edited : null,
        folderId,
        tags: [...new Set(tags)],
        attachments,
        createdAt: Math.round((k.createdTimestampUsec ?? 0) / 1000) || edited,
        editedAt: edited
      })
    );
    if (folderId) res.filed++;
    else if (archived) res.archived++;
  }
  res.added = notes.length;
  onStep('저장하는 중…');
  await addNotes(notes);
  return res;
}
