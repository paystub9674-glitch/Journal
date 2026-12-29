import type { JSONContent } from '@tiptap/core';
import { allRecs, updateRec } from './db';
import type { Dropbox, Entry } from './dropbox';
import { deviceId } from './hand';
import { docText, newNote, placeOf, type Note } from './model';

/*
 * 내가 만든 프로그램이 보낸 알림을 Inbox의 고정한 메모로 만든다.
 *   /Journal/alerts/{아무 이름}.json      보내는 쪽(tools/alert)이 놓아두는 파일
 *   /Journal/alerts/taken.{기기}.{판}.{이름}  어느 기기가 맡았는지 적은 것
 * 여러 기기가 함께 보고 있어도 파일 이름을 먼저 바꾼 기기 하나만 메모를 만든다.
 */
export const ALERTS = '/journal/alerts/';
const TAKEN = /^taken\.([0-9a-f]+)\.([0-9a-z]+)\.(.+)$/;
const KIND = /\.(json|txt|log|md)$/;
const TITLE_MAX = 200;
const BODY_MAX = 20_000;
/** 메모 하나에 남기는 알림 수 */
const KEEP = 50;

export interface Alert {
  id: string;
  source: string;
  title: string;
  body: string;
  at: number;
  /** 한꺼번에 적는 횟수. 없으면 한 번 */
  times?: number;
  /** 사용자에게 하는 말. body보다 위에 적는다. body는 Claude에게 넘길 자세한 것이 된다. */
  plain?: string;
  /** 먼저 적은 것은 첫 줄만 남기고 접는다. 같은 오류의 긴 설명이 쌓이지 않게 한다. */
  fold?: boolean;
}

/** 윈도우 프로그램은 글을 UTF-8 말고 UTF-16이나 옛 한글 부호로 적기도 한다 */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('euc-kr').decode(b);
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').replace(/\r\n?/g, '\n').trim();
function timeOf(v: unknown, now: number): number {
  const t = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : typeof v === 'string' ? Date.parse(v) : NaN;
  return t > now - 366 * 86_400_000 && t < now + 86_400_000 ? t : now;
}

/** JSON이면 정해 둔 칸을 읽고, 그냥 글이면 첫 줄을 제목으로 삼는다 */
export function parseAlert(id: string, name: string, text: string, now = Date.now()): Alert {
  let j: Record<string, unknown> | null = null;
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v)) j = v as Record<string, unknown>;
  } catch {
    /* 그냥 글이다 */
  }
  const plain = name.replace(/\.[^.]+$/, '');
  let [title, body, source] = j ? [str(j.title), str(j.body ?? j.message), str(j.source)] : ['', str(text), ''];
  if (!title) {
    const [first, ...rest] = body.split('\n');
    title = first.trim() || plain;
    body = rest.join('\n').trim();
  }
  if (title.length > TITLE_MAX) {
    body = `${title}\n${body}`.trim();
    title = `${title.slice(0, TITLE_MAX)}…`;
  }
  if (body.length > BODY_MAX) body = `${body.slice(0, BODY_MAX)}\n(뒤는 줄임)`;
  return { id, source: source.slice(0, 80), title: title.replace(/\s+/g, ' '), body, at: timeOf(j?.time, now) };
}

const pad = (n: number) => String(n).padStart(2, '0');
const STAMP = /^\d{4}년 \d+월 \d+일 (오전|오후) \d+:\d\d:\d\d$/;
const stamp = (t: number) => {
  const d = new Date(t);
  const h = d.getHours();
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const isStamp = (n: JSONContent) => n.type === 'heading' && STAMP.test(docText(n));

const textNode = (text: string): JSONContent[] => [{ type: 'text', text }];
const entry = (a: Alert): JSONContent[] => [
  { type: 'heading', attrs: { level: 3 }, content: textNode(stamp(a.at)) },
  ...(a.plain ? [{ type: 'paragraph', content: a.plain.split('\n').flatMap((l, i): JSONContent[] => [...(i ? [{ type: 'hardBreak' }] : []), ...(l ? textNode(l) : [])]) }] : []),
  ...(a.body ? [a.body.includes('\n') ? { type: 'codeBlock', attrs: { language: null }, content: textNode(a.body) } : { type: 'paragraph', content: textNode(a.body) }] : [])
];

/** 오래된 알림부터 뺀다. 사용자가 적어 둔 글은 건드리지 않는다. */
function trim(blocks: JSONContent[]): JSONContent[] {
  let n = 0;
  let cut = false;
  return blocks.filter((b) => {
    if (isStamp(b)) {
      cut = ++n > KEEP;
      return !cut;
    }
    // 시각 바로 아래의 내용 하나까지가 알림이다. 사용자에게 하는 말이 있던 것은 이미 접혀 하나만 남았다
    const drop = cut && (b.type === 'codeBlock' || b.type === 'paragraph');
    cut = false;
    return !drop;
  });
}

/** 먼저 적은 알림은 시각과 첫 줄만 남긴다. 사용자에게 하는 말(told)이 있으면 그 말이 남으므로 자세한 것은 뺀다. */
function folded(blocks: JSONContent[], told: boolean): JSONContent[] {
  // 그 앞의 것은 이미 접혀 있다. 또 보면 그 아래에 사용자가 붙인 것까지 자세한 것으로 안다
  const at = blocks.findIndex(isStamp);
  return blocks.flatMap((b, i) => {
    if (b.type !== 'codeBlock' || at < 0) return [b];
    if (i === at + 1) return [{ type: 'paragraph', content: textNode(docText(b).split('\n')[0] || '…') }];
    return told && i === at + 2 && blocks[at + 1].type === 'paragraph' ? [] : [b];
  });
}

export const alertKey = (a: Pick<Alert, 'source' | 'title'>) => `${a.source}\n${a.title}`;

/** 알림을 메모에 적는다. 맨 위에 더하고 다시 고정한다. */
export function writeAlert(n: Note, a: Alert, now = Date.now()): Note {
  if (n.alert?.seen.includes(a.id)) return n;
  const had = n.content?.content ?? [];
  const content: JSONContent = { type: 'doc', content: trim([...entry(a), ...(a.fold ? folded(had, !!a.plain) : had)]) };
  return {
    ...n,
    content,
    text: docText(content),
    pinned: true,
    rank: now,
    alert: { key: alertKey(a), source: a.source, at: a.at, brief: (a.plain ?? a.body).slice(0, 300), count: (n.alert?.count ?? 0) + (a.times ?? 1), seen: [...(n.alert?.seen ?? []), a.id].slice(-100) },
    editedAt: now,
    updatedAt: now
  };
}

/** 아직 Inbox에 있는 같은 알림의 메모에 모은다. 보관하거나 지웠으면 새 메모를 만든다. */
export async function file(a: Alert, folders: Set<string>): Promise<string> {
  const now = Date.now();
  const same = (await allRecs())
    .map((r) => r.note)
    .filter((n) => n.alert?.key === alertKey(a) && !n.locked)
    .sort((x, y) => y.updatedAt - x.updatedAt);
  const had = same.find((n) => n.alert!.seen.includes(a.id)) ?? same.find((n) => placeOf(n, folders) === 'inbox');
  if (had) {
    await updateRec(had.id, (r) => {
      const note = r && writeAlert(r.note, a, now);
      return note && note !== r.note ? { ...r, note, dirty: true } : undefined;
    });
    return had.id;
  }
  const note = writeAlert(newNote({ title: a.source ? `[${a.source}] ${a.title}` : a.title }), a, now);
  await updateRec(note.id, () => ({ id: note.id, note, base: null, rev: null, dirty: true }));
  return note.id;
}

export interface Claimed { id: string; name: string; path: string; text: string }
/** 폴더에 놓인 파일의 이름을 바꿔 이 기기가 맡고 내용을 읽는다. 다른 기기가 먼저 맡은 것은 건너뛴다. */
export async function claim(dbx: Dropbox, entries: Iterable<Entry>, dir: string): Promise<Claimed[]> {
  const found = [...entries].filter((e) => e['.tag'] === 'file' && e.path_lower.startsWith(dir) && KIND.test(e.path_lower) && !e.path_lower.slice(dir.length).includes('/'));
  if (!found.length) return [];
  const me = await deviceId();
  const got: Claimed[] = [];
  for (const e of found) {
    let path = e.path_lower;
    let m = TAKEN.exec(path.slice(dir.length));
    if (m && m[1] !== me) continue;
    if (!m) {
      const name = `taken.${me}.${e.rev}.${path.slice(dir.length)}`;
      if ((await dbx.move(path, dir + name)) !== 'moved') continue;
      path = dir + name;
      m = TAKEN.exec(name)!;
    }
    const { blob } = await dbx.download(path);
    got.push({
      id: `${m[2]}.${m[3]}`, path, name: (e.path_display ?? path).split('/').pop()!.replace(/^taken\.[^.]+\.[^.]+\./, ''),
      text: decodeText(new Uint8Array(await blob.arrayBuffer()))
    });
  }
  return got;
}

/** @returns 알림이 적힌 메모 */
export async function takeAlerts(dbx: Dropbox, entries: Iterable<Entry>, folders: Set<string>): Promise<string[]> {
  const files = await claim(dbx, entries, ALERTS);
  const paths = files.map((f) => f.path);
  const ids = new Set<string>();
  for (const a of files.map((f) => parseAlert(f.id, f.name, f.text)).sort((x, y) => x.at - y.at)) ids.add(await file(a, folders));
  // 메모에 적은 다음에 지운다. 지우지 못하고 꺼져도 seen으로 두 번 적지 않는다.
  for (const p of paths) await dbx.remove(p);
  return [...ids];
}

/** 보내는 쪽과 같은 모양의 파일을 놓는다. 설정의 시험 버튼에서 쓴다. */
export const sendAlert = (dbx: Dropbox, a: Pick<Alert, 'source' | 'title' | 'body'>) =>
  dbx.upload(`${ALERTS}${Date.now()}-${crypto.randomUUID().slice(0, 8)}.json`, JSON.stringify({ ...a, time: new Date().toISOString() }), 'add');
