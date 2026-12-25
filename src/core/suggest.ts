import { morningOf } from './bells';
import type { WikiFile } from './db';
import { barePath, folderPath, type Meta, type Note } from './model';
import { hash } from './records';
import { SUGGEST } from './wiki';

/*
 * 정리할 때 Claude가 남긴 제안. 드롭박스 업무위키/06_제안/YYYY-MM-DD_HHMM.json
 * Claude는 메모 파일을 직접 고치지 않는다. 앱이 이 파일을 읽어 키워드를 붙이고, 나머지는 사용자에게 물어본다.
 */
/** bell은 날짜가 적힌 메모에 리마인더를 걸자는 것이다. 제안 파일에는 '할 일'로 적혀 있다. */
export type SuggestKind = 'bell' | 'link' | 'pattern' | 'move';
export interface Suggestion {
  id: string;
  kind: SuggestKind;
  /** 정리한 때 */
  stamp: string;
  notes: string[];
  title: string;
  text: string;
  date?: string;
  time?: string;
  /** '공사/2층'처럼 적은 폴더 */
  folder?: string;
}

/** 이보다 오래된 제안은 보여 주지 않는다 */
const DAYS = 45;
const KEYWORDS_MAX = 12;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []);
const rows = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

function read(f: WikiFile): Record<string, unknown> | null {
  // 앞뒤에 설명이 붙어 있어도 읽는다
  const body = /\{[\s\S]*\}/.exec(f.text ?? '')?.[0];
  try {
    return body ? (JSON.parse(body) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 제안 파일은 기록 번호로 메모를 가리킨다 */
export function readSuggestions(files: WikiFile[], notes: Note[]): { items: Suggestion[]; keywords: Map<string, string[]>; broken: string[] } {
  const owner = new Map<string, string>();
  for (const n of notes) if (!n.trashed && !n.locked) for (const id of n.record?.ids ?? []) owner.set(id, n.id);
  const items = new Map<string, Suggestion>();
  const keywords = new Map<string, string[]>();
  const broken: string[] = [];
  const mine = files.filter((f) => f.path.startsWith(SUGGEST)).sort((a, b) => a.path.localeCompare(b.path));
  for (const f of mine) {
    const j = read(f);
    if (!j) {
      if (f.text?.trim()) broken.push(f.path);
      continue;
    }
    const stamp = /\d{4}-\d\d-\d\d_\d{4}/.exec(f.path)?.[0] ?? '';
    const noteIds = (v: unknown) => [...new Set(list(v).map((x) => owner.get(str(x, 20))).filter((x) => !!x))] as string[];
    for (const r of rows(j['키워드']))
      for (const id of noteIds(r['기록'])) {
        const words = list(r['키워드']).map((w) => str(w, 30).replace(/^#/, '')).filter(Boolean);
        keywords.set(id, [...new Set([...words, ...(keywords.get(id) ?? [])])].slice(0, KEYWORDS_MAX));
      }
    const add = (kind: SuggestKind, r: Record<string, unknown>, extra: Partial<Suggestion> = {}) => {
      const ids = noteIds(r['기록']);
      if (!ids.length || (kind === 'link' && ids.length < 2)) return;
      const s: Suggestion = { id: '', kind, stamp, notes: ids, title: str(r['제목'], 120), text: str(r['내용'] ?? r['까닭'], 1200), ...extra };
      // 7.2까지 답한 것을 다시 묻지 않도록 이름표는 예전 이름으로 만든다
      s.id = hash([kind === 'bell' ? 'todo' : kind, [...ids].sort(), s.date ?? '', s.folder ?? '', kind === 'pattern' ? s.title : kind === 'bell' ? s.text : ''].join('|'));
      items.set(s.id, s);
    };
    for (const r of rows(j['할 일'])) {
      const date = str(r['날짜'], 10);
      if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) continue;
      const time = str(r['시각'], 5);
      add('bell', r, { date, ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? { time } : {}) });
    }
    for (const r of rows(j['연관'])) add('link', r);
    for (const r of rows(j['패턴'])) add('pattern', r);
    for (const r of rows(j['분류'])) {
      const folder = str(r['폴더'], 120).split('/').map((x) => x.trim()).filter(Boolean).slice(0, 8).join('/');
      if (barePath(folder)) add('move', r, { folder });
    }
  }
  return { items: [...items.values()].reverse(), keywords, broken };
}

/** 아직 답하지 않았고, 이미 그렇게 되어 있지도 않은 제안 */
export function openSuggestions(items: Suggestion[], notes: Note[], meta: Meta, now = Date.now()): Suggestion[] {
  const answered = new Set((meta.answered ?? []).map((x) => x.id));
  const byId = new Map(notes.map((n) => [n.id, n]));
  return items.filter((s) => {
    if (answered.has(s.id)) return false;
    if (s.stamp && now - Date.parse(`${s.stamp.slice(0, 10)}T00:00:00+09:00`) > DAYS * 86_400_000) return false;
    const list = s.notes.map((id) => byId.get(id)!);
    // 메모에는 리마인더를 하나만 걸 수 있으므로, 이미 걸어 둔 메모에는 권하지 않는다
    if (s.kind === 'bell') return !list[0].reminder && !list[0].snoozeAt && !list[0].firedAt && morningOf(s.date!, s.time, now) !== null;
    if (s.kind === 'link') return !list.every((n) => list.every((m) => m === n || n.related?.includes(m.id)));
    if (s.kind === 'move') return list.some((n) => barePath(folderPath(meta.folders, n.folderId)) !== barePath(s.folder!));
    return true;
  });
}
