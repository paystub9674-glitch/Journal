import { docMarkdown } from './markdown';
import { ledgerLine } from './diary';
import { barePath, folderPath, folderTree, isBlank, type Meta, type Note } from './model';

/*
 * 업무 기록의 모양. 드롭박스 업무위키/00_운영규칙.md의 '기록 남기기'를 따른다.
 *   01_기록/YYYY-MM-DD_HHMM_xxxx.md
 */

const pad = (n: number) => String(n).padStart(2, '0');
/** 한국 시간. 기기의 시간대가 달라도 같은 이름이 나와야 한다. */
export function kst(ms: number) {
  const d = new Date(ms + 9 * 3600_000);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const [h, m] = [pad(d.getUTCHours()), pad(d.getUTCMinutes())];
  return { date, time: `${h}:${m}`, stamp: `${date}_${h}${m}` };
}

/** 짧고 고른 문자열 해시(cyrb53). 보안 용도가 아니다. */
export function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** 기록으로 내보낼 메모인지. 잠겨진 메모, Deleted, 프로그램이 보낸 알림, 가계부에 적을지 묻는 메모는 내보내지 않는다. */
export const exportable = (n: Note) => !n.locked && !n.unseen && !n.trashed && !n.alert && !n.asked?.some((a) => a.want?.ledger) && !isBlank(n);

/** 첨부 하나에서 기록에 옮길 글자 수. 도면집을 통째로 옮기지 않는다. */
const READ_MAX = 3000;

export function recordBody(n: Note): string {
  const parts = [n.ledger ? ledgerLine(n.ledger) : '', docMarkdown(n.content)];
  for (const a of n.attachments) {
    const d = n.derived?.[a.id];
    const read = [d?.text, d?.inkText && `(손으로 쓴 글) ${d.inkText}`].filter(Boolean).join('\n').trim();
    if (read) parts.push(`[${a.name}에서 읽은 글자. 틀릴 수 있음]\n${read.slice(0, READ_MAX)}${read.length > READ_MAX ? '\n(뒤는 줄임)' : ''}`);
  }
  return parts.filter(Boolean).join('\n\n');
}

/** 본문에 적힌 주소가 무엇인지 Claude가 알 수 있게 제목과 한 줄 설명을 붙인다. 페이지의 글은 넣지 않는다. */
const webLines = (n: Note): string =>
  Object.entries(n.web ?? {})
    .filter(([, w]) => w.title)
    .map(([url, w]) => `[링크 ${url} : ${[w.title, w.desc].filter(Boolean).join(' — ').replace(/\s+/g, ' ').slice(0, 300)}]`)
    .join('\n');

/** 링크 제목은 나중에 붙으므로 넣지 않는다. 넣으면 이미 정리한 메모를 다시 보내게 된다. */
export const recordHash = (n: Note) => hash(`${n.title}\n${recordBody(n)}`);

/** 분류에는 메모의 태그와 폴더 이름을 쓴다 */
export function categoryOf(n: Note, meta: Meta): string {
  const tags = n.tags.map((id) => meta.tags.find((t) => t.id === id && !t.deleted)?.name).filter(Boolean);
  return [...tags, n.diary ? 'Diary/일기' : n.ledger ? 'Diary/가계부' : '', barePath(folderPath(folderTree(meta.folders), n.folderId))].filter(Boolean).join(', ');
}

/** 기록 한 건. id는 '날짜 기록번호' */
export function recordText(n: Note, id: string, meta: Meta, inBundle = false): string {
  const [date, no] = id.split(' ');
  const at = kst(n.editedAt);
  const cat = categoryOf(n, meta);
  const before = n.record?.ids.filter((x) => x !== id)[0];
  return [
    inBundle ? `# ${date} 기록 (기록 번호 ${no})` : `# ${date} 기록`,
    `- 입력: ${at.date} ${at.time} · Journal`,
    ...(cat ? [`- 분류: ${cat}`] : []),
    ...(n.title.trim() ? [`- 제목: ${n.title.trim()}`] : []),
    ...(n.keywords?.length ? [`- 키워드: ${n.keywords.join(', ')}`] : []),
    ...(before ? [`- 앞 기록: ${before} (같은 메모를 고쳐 다시 보낸 것)`] : []),
    '',
    ...[recordBody(n), webLines(n)].filter(Boolean).flatMap((x, i) => (i ? ['', x] : [x]))
  ].join('\n').trimEnd() + '\n';
}

export const bundleText = (items: { note: Note; id: string }[], meta: Meta): string =>
  [`여러 메모를 한 파일에 묶었다. 아래 제목마다 기록 한 건이며, 근거에는 제목에 적힌 날짜와 기록 번호를 쓴다.\n`, ...items.map((x) => recordText(x.note, x.id, meta, true))].join('\n---\n\n');

export interface RecordEntry {
  /** '날짜 기록번호' */
  id: string;
  when: string;
  category: string;
  title: string;
  body: string;
  path: string;
}

/** 기록 파일을 읽는다. 한 건짜리와 묶음, 웹앱이나 대화창에서 남긴 기록을 모두 다룬다. */
export function parseRecords(path: string, text: string): RecordEntry[] {
  const name = path.split('/').pop()!.replace(/\.md$/i, '');
  const own = /^(\d{4}-\d\d-\d\d)(?:_\d{4})?_([a-z0-9]{4})$/i.exec(name);
  const chunks = text.replace(/\r/g, '').split(/^(?=# \d{4}-\d\d-\d\d 기록)/m).filter((c) => c.startsWith('# '));
  const out: RecordEntry[] = [];
  for (const c of chunks.length ? chunks : [text]) {
    const lines = c.split('\n');
    const h = /^# (\d{4}-\d\d-\d\d) 기록(?: \(기록 번호 ([a-z0-9]{4})\))?/.exec(lines[0] ?? '');
    if (h) lines.shift();
    const date = h?.[1] ?? own?.[1];
    const no = h?.[2] ?? own?.[2];
    if (!date || !no) continue;
    const head: Record<string, string> = {};
    for (let m; (m = /^- (입력|분류|제목|키워드|앞 기록): (.*)$/.exec(lines[0] ?? '')); lines.shift()) head[m[1]] = m[2];
    out.push({
      id: `${date} ${no}`,
      when: head['입력'] ?? '',
      category: head['분류'] ?? '',
      title: head['제목'] ?? '',
      body: lines.join('\n').replace(/\n---\s*$/, '').trim(),
      path
    });
  }
  return out;
}
