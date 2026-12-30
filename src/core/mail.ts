import type { JSONContent } from '@tiptap/core';
import { deviceId } from './hand';
import { getFile, getRec, putFile, updateRec } from './db';
import { DbxError, type Auth, Dropbox, type Entry } from './dropbox';
import { isDead, loadGone } from './gone';
import { BIG } from './keep';
import { line } from './line';
import { log } from './log';
import { docText, newNote, type Attachment, type MailBox, type Note } from './model';
import { isObj, readJson } from './shape';
import { filePath } from './sync/paths';

/*
 * 메일의 PDF를 Inbox의 메모로 만든다.
 *   {앱 폴더}/{메일 id}/0.pdf, 1.pdf …, mail.json    구글 스크립트(tools/mail)가 놓는다. mail.json이 마지막이다
 *   {앱 폴더}/taken.{기기}.{때}.{메일 id}/…            어느 기기가 맡았는지 폴더의 이름으로 적는다
 *   {앱 폴더}/journal-mail.json                      이 폴더가 메일을 놓는 곳이라는 표지
 * 메모와 첨부의 id를 메일의 id로 정하므로, 두 기기가 함께 만들거나 도중에 끊겨 다시 만들어도 메모는 하나다.
 * 메모와 PDF가 드롭박스에 모두 올라간 것을 확인한 다음에 놓인 것을 지운다. 그 전에 이 기기가 꺼지면 다른 기기가 이어받는다.
 */
const SIGN = '/journal-mail.json';
const TAKEN = /^taken\.([0-9a-f]+)\.([0-9a-z]+)\.([0-9a-z]+)$/;
const ID = /^[0-9a-z]{6,40}$/;
/** 맡은 기기가 이만큼 지나도 끝내지 못했으면 다른 기기가 이어받는다 */
const STALE = 60 * 60_000;
/** 켜 둔 동안 이만큼마다 본다 */
const EVERY = 4 * 60_000;
const TEXT_MAX = 50_000;

export interface Mail {
  id: string;
  at: number;
  subject: string;
  from: string;
  text: string;
  html: string;
  pdfs: { name: string; size: number }[];
  /** 옮기지 못한 PDF의 이름 */
  lost: string[];
  others: { name: string; inline: boolean }[];
}
export interface Mailed { dir: string; id: string; /** 이번에 만들었다 */ fresh: boolean }

/* ---------- 글 ---------- */
/** 풀리지 않은 채 온 '=?EUC-KR?B?…?=' 꼴의 글 */
export const words = (s: string): string =>
  s.replace(/(=\?[^?\s]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (all, set: string, how: string, v: string) => {
    try {
      const raw = how.toLowerCase() === 'b' ? atob(v) : v.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      return new TextDecoder(/^ks_?c/i.test(set) ? 'euc-kr' : set).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
    } catch {
      return all;
    }
  });
const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·', bull: '•', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®' };
/** 글이 HTML로만 온 메일. 그림이나 주소를 불러오지 않도록 화면에 얹지 않고 글자만 추린다 */
export const plainOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, '\t')
    .replace(/<\/?(p|div|tr|table|li|ul|ol|h[1-6]|blockquote|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/\n +/g, '\n')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, k: string) => {
      const n = k[0] !== '#' ? NaN : /^#x/i.test(k) ? parseInt(k.slice(2), 16) : Number(k.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : (NAMED[k.toLowerCase()] ?? all);
    });
/** 줄 끝의 빈칸을 떼고 빈 줄을 하나로 줄인다 */
const tidy = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n').trim();

export const mailTitle = (names: string[]): string => (names.length > 1 ? `${names[0]} 외 ${names.length - 1}개` : (names[0] ?? 'PDF'));

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number) => {
  const d = new Date(t);
  const h = d.getHours();
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(d.getMinutes())}`;
};
const para = (lines: string[]): JSONContent => {
  const content = lines.flatMap((l, i): JSONContent[] => [...(i ? [{ type: 'hardBreak' }] : []), ...(l ? [{ type: 'text', text: l }] : [])]);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
};

/** 메일 하나로 메모 하나를 만든다. 이어 읽는 순서는 메일이 무엇인지, PDF, 메일의 글이다 */
export function mailNote(m: Mail, now = Date.now()): Note {
  const id = `mail-${m.id}`;
  const attachments: Attachment[] = m.pdfs.map((p, i) => ({ id: `${id}-${i}.pdf`, name: p.name, mime: 'application/pdf', size: p.size }));
  const body = tidy(m.text) || tidy(plainOf(m.html));
  const cut = body.length > TEXT_MAX ? `${body.slice(0, TEXT_MAX)}\n(뒤는 줄임)` : body;
  // 본문에 끼워 넣은 로고 따위는 첨부로 치지 않는다
  const others = m.others.filter((o) => o.name && !o.inline).map((o) => o.name);
  const content: JSONContent = {
    type: 'doc',
    content: [
      para([`메일 제목: ${m.subject || '(없음)'}`, `보낸 사람: ${m.from || '(알 수 없음)'}`, `받은 시각: ${stamp(m.at)}`]),
      ...(m.lost.length ? [para([`PDF를 가져오지 못했습니다. Gmail에서 열어 주세요: ${m.lost.join(', ')}`])] : []),
      ...attachments.map((a) => ({ type: 'sheet', attrs: { attId: a.id, name: a.name } })),
      ...(others.length ? [para([`그 밖의 첨부: ${others.join(', ')}`])] : []),
      ...cut.split(/\n\n/).filter((p) => p.trim()).map((p) => para(p.replace(/^\n+/, '').split('\n')))
    ]
  };
  return newNote({ id, title: mailTitle([...m.pdfs.map((p) => p.name), ...m.lost]), content, text: docText(content), attachments, came: { from: 'mail', by: '' }, createdAt: m.at, editedAt: now, updatedAt: now });
}

const line1 = (v: unknown, max: number) => (typeof v === 'string' ? words(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
export const readMail = (text: string, id: string): Mail | null =>
  readJson(text, (v) => {
    if (!isObj(v)) return null;
    const list = (x: unknown) => (Array.isArray(x) ? x : []);
    const name = (x: unknown) => line1(x, 200).replace(/[/\\]/g, '_') || '이름 없음.pdf';
    const at = typeof v.at === 'number' && v.at > 0 && v.at < 8e15 ? v.at : Date.now();
    return {
      id, at, subject: line1(v.subject, 500), from: line1(v.from, 300),
      text: typeof v.text === 'string' ? v.text : '', html: typeof v.html === 'string' ? v.html : '',
      pdfs: list(v.pdfs).filter(isObj).map((p) => ({ name: name(p.name), size: typeof p.size === 'number' ? p.size : 0 })),
      lost: list(v.lost).map(name),
      others: list(v.others).filter(isObj).map((o) => ({ name: line1(o.name, 200), inline: o.inline === true }))
    };
  });

/* ---------- 가져오기 ---------- */
/** 드롭박스에 있는 것을 폴더마다 모은다. 폴더를 옮기거나 이름을 바꿨으면 표지로 다시 찾는다 */
async function look(dbx: Dropbox, box: MailBox): Promise<{ root: string; dirs: Map<string, Entry[]> }> {
  let root = box.root.toLowerCase();
  const list = () => dbx.list(root, null).then((r) => r.entries);
  const none = (e: unknown) => { if (e instanceof DbxError && e.status === 409) return null; throw e; };
  let all = await list().catch(none);
  if (!all?.some((e) => e.path_lower === root + SIGN)) {
    const at = (await dbx.meta(box.file).catch(none))?.path_lower;
    if (at?.endsWith(SIGN) && at.length > SIGN.length) {
      root = at.slice(0, -SIGN.length);
      all = await list().catch(none);
    }
  }
  const dirs = new Map<string, Entry[]>();
  for (const e of all ?? []) {
    const [dir, file, more] = e.path_lower.slice(root.length + 1).split('/');
    if (e['.tag'] === 'file' && file && !more) dirs.set(dir, [...(dirs.get(dir) ?? []), e]);
  }
  return { root, dirs };
}

/** 셀룰러에서는 첨부를 받는 기준처럼 20MB까지만 가져오고, 로밍에서는 기다린다 */
const fits = (size: number) => { const l = line(); return l.net === 'wifi' && !l.saver ? true : l.net !== 'roam' && l.net !== 'none' && size <= BIG; };

let looked = 0;
/** 다음 동기화 때 기다리지 않고 본다 */
export const lookNow = () => void (looked = 0);

/** @returns 이 기기가 맡은 것. 메모가 올라간 다음 clearMail로 치운다 */
export async function takeMail(dbx: Dropbox, box: MailBox | undefined, now = false): Promise<Mailed[]> {
  if (!box || box.off || (!now && Date.now() - looked < EVERY)) return [];
  const { root, dirs } = await look(dbx, box);
  looked = Date.now();
  const me = await deviceId();
  const { gone } = await loadGone();
  const out: Mailed[] = [];
  let failed: Error | undefined;
  for (const [dir, files] of dirs) {
    if (!files.some((f) => f.path_lower.endsWith('/mail.json'))) continue;
    const m = TAKEN.exec(dir);
    const id = m ? m[3] : dir;
    if (!ID.test(id)) continue;
    if (m && m[1] !== me && Date.now() - parseInt(m[2], 36) < STALE) continue;
    const note = `mail-${id}`;
    const rec = await getRec(note);
    // 사용자가 이미 지운 메모를 되살리지 않는다
    const dead = !rec && isDead(gone[note]);
    if (!rec && !dead && !fits(files.reduce((a, f) => a + (f.size ?? 0), 0))) continue;
    try {
      let at = `${root}/${dir}`;
      if (!m || m[1] !== me) {
        const to = `${root}/taken.${me}.${Date.now().toString(36)}.${id}`;
        if ((await dbx.move(at, to)) !== 'moved') continue;
        at = to;
      }
      if (!dead) await keep(dbx, at, id, !!rec);
      out.push({ dir: at, id, fresh: !rec && !dead });
    } catch (e) {
      // 하나가 잘못되어도 나머지는 가져온다. 맡은 것은 다음에 이어서 한다
      failed ??= e instanceof Error ? e : new Error(String(e));
    }
  }
  if (failed && !out.length) throw failed;
  return out;
}

/** PDF를 먼저 이 기기에 넣고 메모를 적는다. 메모가 이미 있으면 빠진 PDF만 채운다 */
async function keep(dbx: Dropbox, dir: string, id: string, had: boolean): Promise<void> {
  const j = readMail(await (await dbx.download(`${dir}/mail.json`)).blob.text(), id);
  if (!j) throw new Error('메일의 내용을 읽지 못했습니다');
  const note = mailNote(j);
  const live = had ? new Set((await getRec(note.id))?.note.attachments.map((a) => a.id)) : null;
  for (const [i, a] of note.attachments.entries()) {
    if (live && (!live.has(a.id) || (await getFile(a.id)) || (await there(dbx, a.id)))) continue;
    const { blob } = await dbx.download(`${dir}/${i}.pdf`);
    if (blob.size !== a.size) throw new Error('메일의 PDF를 끝까지 받지 못했습니다');
    await putFile({ id: a.id, blob: new Blob([blob], { type: a.mime }), uploaded: false });
  }
  if (had) return;
  let made = false;
  await updateRec(note.id, (r) => {
    made = !r;
    return r ? undefined : { id: note.id, note, base: null, rev: null, dirty: true };
  });
  if (made) await log('new', [note], '메일에서 왔습니다');
}
const there = (dbx: Dropbox, file: string) => dbx.meta(filePath(file)).then(() => true, (e) => { if (e instanceof DbxError && e.status === 409) return false; throw e; });

/** 메모와 PDF가 모두 올라간 것만 치운다 */
export async function clearMail(dbx: Dropbox, list: Mailed[]): Promise<void> {
  for (const m of list) {
    const rec = await getRec(`mail-${m.id}`);
    if (rec) {
      if (rec.dirty || !rec.rev) continue;
      const files = rec.note.attachments.filter((a) => a.id.startsWith(`mail-${m.id}-`));
      const up = await Promise.all(files.map((a) => there(dbx, a.id)));
      if (up.includes(false)) continue;
    } else if (!isDead((await loadGone()).gone[`mail-${m.id}`])) continue;
    await dbx.remove(m.dir);
  }
}

/* ---------- 연결 ---------- */
/**
 * @param full 드롭박스 전체를 보는 이 기기의 연결
 * @param app 구글 스크립트에 넣을, 앱 폴더 하나만 보는 연결
 */
export async function findBox(full: Dropbox, app: Auth): Promise<MailBox> {
  if (full.auth.account && app.account && full.auth.account !== app.account) throw new Error('지금 연결한 드롭박스와 다른 계정으로 허용했습니다. 같은 계정으로 다시 해 주세요');
  const inside = new Dropbox(app);
  const e = await inside.put(SIGN, JSON.stringify({ v: 1, what: 'Journal이 메일의 PDF를 가져가는 폴더입니다. 지우지 마세요' }), { mode: 'overwrite' });
  const path = (await full.meta(e.id!)).path_display ?? '';
  if (!path.toLowerCase().endsWith(SIGN) || path.length === SIGN.length) {
    await inside.remove(SIGN);
    throw new Error('드롭박스 전체를 보는 앱입니다. 앱을 만들 때 App folder를 골라 다시 만들어 주세요');
  }
  return { root: path.slice(0, -SIGN.length), file: e.id!, updatedAt: Date.now() };
}

/** 구글에 붙여 넣을 스크립트. 회사 메일 주소와 연결은 복사하는 글에만 들어가고 Journal에는 남지 않는다 */
export const fillScript = (code: string, company: string, app: Pick<Auth, 'appKey' | 'refreshToken'>): string =>
  code
    .replace("const COMPANY = '';", () => `const COMPANY = ${JSON.stringify(company.trim())};`)
    .replace("const DROPBOX = '';", () => `const DROPBOX = ${JSON.stringify(`${app.appKey}:${app.refreshToken}`)};`);
