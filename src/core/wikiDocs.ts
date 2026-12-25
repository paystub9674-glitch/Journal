import type { WikiFile } from './db';
import type { Note } from './model';
import { parseRecords, type RecordEntry } from './records';
import { DONE, HISTORY, INBOX, RULES } from './wiki';

export type WikiTab = 'records' | 'wiki' | 'manual' | 'check' | 'handover' | 'history';
export const TABS: { id: WikiTab; name: string; dir: string }[] = [
  { id: 'records', name: '모든 기록', dir: INBOX },
  { id: 'wiki', name: '위키', dir: '02_위키/' },
  { id: 'manual', name: '매뉴얼', dir: '03_매뉴얼/' },
  { id: 'check', name: '체크리스트', dir: '04_체크리스트/' },
  { id: 'handover', name: '인수인계', dir: '05_인수인계/' },
  { id: 'history', name: '정리 이력', dir: HISTORY }
];
/** 업무 밖의 기록(일기, 가계부, 개인 메모)으로 쓴 위키는 이 폴더에 따로 모은다 */
export const PERSONAL = '02_위키/개인/';
export const isPersonal = (path: string) => path.startsWith(PERSONAL);
export const tabOf = (path: string): WikiTab => TABS.find((t) => path.startsWith(t.dir))?.id ?? 'wiki';

export interface Doc {
  file: WikiFile;
  title: string;
  summary: string;
  updated: string;
  /** 제목과 요약 줄을 뺀 나머지 */
  body: string;
}

export function parseDoc(file: WikiFile, text = file.text ?? ''): Doc {
  const lines = text.replace(/\r/g, '').split('\n');
  let title = file.path.split('/').pop()!.replace(/\.md$/i, '');
  let summary = '';
  let updated = '';
  let i = 0;
  if (lines[0]?.startsWith('# ')) title = lines[i++].slice(2).trim();
  for (; i < lines.length && (!lines[i].trim() || lines[i].startsWith('>')); i++) {
    const m = /^>\s*(요약|최종 정리):\s*(.*)$/.exec(lines[i]);
    if (m?.[1] === '요약') summary = m[2];
    else if (m) updated = m[2];
    else if (lines[i].trim()) break;
  }
  return { file, title, summary, updated, body: lines.slice(i).join('\n').trim() };
}

export const docsOf = (files: WikiFile[], tab: WikiTab): Doc[] => {
  const dir = TABS.find((t) => t.id === tab)!.dir;
  const list = files.filter((f) => f.path.startsWith(dir)).map((f) => parseDoc(f));
  // 이력은 새것부터, 문서는 이름순
  return tab === 'history'
    ? list.sort((a, b) => stampOf(b.file.path).localeCompare(stampOf(a.file.path)) || a.file.path.localeCompare(b.file.path, 'ko'))
    : list.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
};
export const stampOf = (path: string) => /\d{4}-\d\d-\d\d_\d{4}/.exec(path)?.[0] ?? '';
export const isReport = (path: string) => path.startsWith(`${HISTORY}정리보고_`);

/** 문서 안의 링크를 업무위키 폴더 기준 파일로 바꾼다 */
export function resolveLink(files: WikiFile[], from: string, href: string): WikiFile | undefined {
  let h = href.split('#')[0];
  try {
    h = decodeURIComponent(h);
  } catch {
    /* 이미 풀린 주소 */
  }
  const parts = h.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const p of h.split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  const find = (p: string) => files.find((f) => f.key === p.toLowerCase());
  const name = `/${h.split('/').pop()!.toLowerCase()}`;
  return find(parts.join('/')) ?? find(h.replace(/^\.?\//, '')) ?? files.find((f) => !f.path.startsWith(HISTORY) && f.key.endsWith(name));
}

export interface Entry extends RecordEntry {
  pending: boolean;
  /** 이 기록이 나온 메모 */
  note?: Note;
}

/** 대기 중인 기록과 정리된 기록을 새것부터 */
export function entries(files: WikiFile[], notes: Note[]): Entry[] {
  const owner = new Map<string, Note>();
  for (const n of notes) for (const id of n.record?.ids ?? []) owner.set(id, n);
  const out = new Map<string, Entry>();
  for (const f of files) {
    if (!f.path.startsWith(INBOX) || f.text === null) continue;
    const pending = !f.path.startsWith(DONE);
    for (const r of parseRecords(f.path, f.text)) {
      // 같은 번호가 두 번 있으면 이미 정리된 쪽이 맞다
      if (out.has(r.id) && pending) continue;
      out.set(r.id, { ...r, pending, note: owner.get(r.id) });
    }
  }
  return [...out.values()].sort((a, b) => b.id.localeCompare(a.id));
}

/** 운영규칙에 적힌 매뉴얼 분류 */
export function categories(files: WikiFile[]): string[] {
  const text = files.find((f) => f.path === RULES)?.text ?? '';
  const part = /^#{2,4}\s*매뉴얼 분류\s*\n+([^\n]+)/m.exec(text)?.[1] ?? '';
  return part.replace(/\.\s*$/, '').split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
}

export interface Hit {
  doc: Doc;
  tab: WikiTab;
  snippet: string;
}
/** 문서에서 찾는다. 이력은 옛 내용이라 뺀다. */
export function searchDocs(files: WikiFile[], words: string[]): Hit[] {
  const hits: (Hit & { score: number })[] = [];
  for (const f of files) {
    if (f.path.startsWith(HISTORY) || f.path.startsWith(INBOX) || !f.path.includes('/') || !f.key.endsWith('.md') || !f.text) continue;
    const low = f.text.toLowerCase();
    if (!words.every((w) => low.includes(w) || f.key.includes(w))) continue;
    const doc = parseDoc(f);
    const i = Math.max(0, doc.body.toLowerCase().indexOf(words[0]));
    const from = Math.max(0, i - 40);
    hits.push({
      doc,
      tab: tabOf(f.path),
      snippet: (from ? '…' : '') + doc.body.slice(from, i + 120).replace(/[#>*|]|- \[[ x]\]/g, ' ').replace(/\s+/g, ' ').trim(),
      score: words.filter((w) => doc.title.toLowerCase().includes(w)).length
    });
  }
  return hits.sort((a, b) => b.score - a.score);
}
