import type { JSONContent } from '@tiptap/core';
import type { Sample, Hand, Tuned } from './hand';
import type { VersionBody } from './db';
import type { EventEdit } from './ics';
import type { GoneMap } from './gone';
import { choices, FIRST, type Kind, type Place, type When } from './keep';
import type { VaultFile, Where } from './keys';
import type { Log } from './log';
import type { Bundle } from './pair';
import type { Rooms } from './room/info';
import type { Meta, Note, Vault } from './model';
import type { Beacon, Own } from './resident';
import type { SymSave } from './symbols';
import type { InkDoc } from '../sheet/ink';

/*
 * 밖에서 들어온 자료의 모양을 살핀다. 드롭박스의 파일, 백업, 브라우저에 적어 둔 값은 다른 버전의 앱이나 사람이 고쳤을 수 있고, 도중에 깨졌을 수도 있다.
 * 하나가 잘못되었다고 나머지까지 버리지 않는다.
 *   - 작은 값은 고친다. 숫자여야 할 칸에 글자가 있으면 처음 값으로, 목록에 빈 것이 끼어 있으면 그것만 뺀다.
 *   - 모르는 칸은 그대로 둔다. 더 새로운 앱이 적은 것이다.
 *   - 고칠 것이 없으면 받은 것을 그대로 돌려준다. 그래서 멀쩡한 자료는 한 글자도 바뀌지 않는다.
 *   - 글을 읽을 수 없을 만큼 깨졌으면 Broken을 던진다. 부르는 쪽이 이 기기의 멀쩡한 글로 고쳐 쓰거나 따로 알린다.
 */
/** 받았지만 내용을 읽을 수 없다 */
export class Broken extends Error {}

type Obj = Record<string, unknown>;
/** 쓸 수 있으면 값을, 고쳐서 쓸 수 있으면 고친 값을, 쓸 수 없으면 undefined를 돌려준다 */
type Fix = (v: unknown) => unknown;

export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** 날짜로 바꿀 수 있는 때. 이보다 크면 날짜로 바꾸다 오류가 난다 */
const isTime = (v: unknown): v is number => isNum(v) && Math.abs(v) <= 8.64e15;
/** 파일 이름으로 쓴다. 빗금이 있으면 다른 폴더를 가리킬 수 있다 */
const isId = (v: unknown): v is string => isText(v) && v.length > 0 && v.length <= 300 && !/[/\\]|^\.+$/.test(v);
const isDay = (v: unknown): v is string => isText(v) && /^\d{4}-\d\d-\d\d$/.test(v);
const isClock = (v: unknown): v is string => isText(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** 맞지 않으면 뺀다 */
const opt = (ok: (v: unknown) => boolean): Fix => (v) => (ok(v) ? v : undefined);
/** 맞지 않으면 other로 */
const or = (ok: (v: unknown) => boolean, other: unknown): Fix => (v) => (ok(v) ? v : other);
/** 없거나 null이어도 된다 */
const maybe = (fix: Fix): Fix => (v) => (v === undefined || v === null ? v : (fix(v) ?? null));
/** 없거나 null이면 그대로 */
const some = (fix: Fix): Fix => (v) => (v === undefined || v === null ? v : fix(v));
const flag: Fix = (v) => (v === undefined ? v : v === true);
const one = (...all: unknown[]): Fix => opt((v) => all.includes(v));

const list = (fix: Fix): Fix => (v) => {
  if (!Array.isArray(v)) return undefined;
  let same = true;
  const out = v.flatMap((x) => {
    const y = fix(x);
    if (y !== x) same = false;
    return y === undefined ? [] : [y];
  });
  return same && out.length === v.length ? v : out;
};
/** 이름을 정해 두지 않은 칸들 */
const table = (fix: Fix): Fix => (v) => {
  if (!isObj(v)) return undefined;
  let same = true;
  const out = Object.entries(v).flatMap(([k, x]) => {
    const y = fix(x);
    if (y !== x || y === undefined) same = false;
    return y === undefined ? [] : [[k, y] as const];
  });
  return same ? v : Object.fromEntries(out);
};
/**
 * 적어 둔 칸만 살핀다
 * @param need 이 칸들이 없으면 통째로 쓸 수 없다
 */
const shape = (spec: Record<string, Fix>, need: string[] = []): Fix => (v) => {
  if (!isObj(v)) return undefined;
  let out: Obj | null = null;
  for (const k of Object.keys(spec)) {
    const x = spec[k](v[k]);
    if (x === undefined && need.includes(k)) return undefined;
    if (Object.is(x, v[k])) continue;
    out ??= { ...v };
    if (x === undefined) delete out[k];
    else out[k] = x;
  }
  return out ?? v;
};

const text = or(isText, '');
const time = or(isTime, 0);
const texts = list(opt(isText));
const optText = opt(isText);
const optNum = opt(isNum);
/** 밖의 주소를 넣으면 메모를 볼 때마다 그 서버가 알게 되므로 그림 자체만 받는다 */
const picture = opt((v) => v === '' || (isText(v) && /^data:image\//.test(v)));

/* ---------- 본문 ---------- */
/** 이보다 깊으면 화면에 그리다 멈춘다. 사람이 쓴 글은 스무 겹을 넘지 않는다. */
const DEEP = 120;
const mark = shape({ type: opt((v) => isText(v) && !!v), attrs: opt(isObj) }, ['type']);
const marks = list(mark);
const words = shape({ text: (t) => (isText(t) && t ? t : isNum(t) ? String(t) : undefined), marks: some(marks), attrs: opt(isObj) }, ['text']);
const block = shape({ marks: some(marks), attrs: opt(isObj) });
function branch(v: unknown, deep: number): unknown {
  if (deep > DEEP) throw new Broken('본문이 너무 깊게 겹쳐 있어 읽을 수 없습니다');
  if (!isObj(v) || !isText(v.type) || !v.type) return undefined;
  // 빈 글자가 끼어 있으면 편집기가 본문 전체를 열지 못한다
  if (v.type === 'text') return words(v);
  const n = v.marks === undefined && v.attrs === undefined ? v : (block(v) as Obj);
  const kids = n.content;
  if (kids === undefined) return n;
  if (!Array.isArray(kids)) {
    const { content: _, ...rest } = n;
    return isText(kids) && kids ? { ...rest, content: [{ type: 'text', text: kids }] } : rest;
  }
  // 긴 메모를 받을 때마다 지나가는 길이다. 고칠 것이 없으면 새로 만들지 않는다.
  let out: unknown[] | null = null;
  for (let i = 0; i < kids.length; i++) {
    const x = branch(kids[i], deep + 1);
    if (x !== kids[i]) out ??= kids.slice(0, i);
    if (out && x !== undefined) out.push(x);
  }
  return out ? { ...n, content: out } : n;
}
/** 본문의 뿌리가 깨져 있으면 Broken을 던진다 */
export function fixDoc(v: unknown): JSONContent | null {
  if (v === null || v === undefined) return null;
  if (!isObj(v) || v.type !== 'doc' || (v.content !== undefined && !Array.isArray(v.content))) throw new Broken('본문의 모양이 아닙니다');
  return branch(v, 0) as JSONContent;
}
/** 서식 없이 줄마다 문단 하나 */
export const docOf = (s: string): JSONContent | null => (s.trim() ? { type: 'doc', content: s.split('\n').map((t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })) } : null);
/** 본문이 깨졌으면 찾기에 쓰려고 따로 적어 둔 글로 다시 만든다 */
function rescue(content: unknown, plain: unknown): JSONContent | null {
  try {
    return fixDoc(content);
  } catch (e) {
    if (!(e instanceof Broken)) throw e;
    return docOf(isText(plain) ? plain : '');
  }
}

/* ---------- 메모 ---------- */
const attachment = shape({ id: opt(isId), name: or(isText, '이름 없는 파일'), mime: or(isText, 'application/octet-stream'), size: or(isNum, 0), enc: flag, ink: (v) => (v === undefined ? v : opt(isId)(v)) }, ['id']);
const files = list(attachment);
const count = opt((v) => Number.isInteger(v) && (v as number) >= 1);
const weekday = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 7;
/** 0번에 한 번처럼 끝나지 않는 규칙이 들어오면 다음 때를 찾다가 멈춘다 */
const rule = shape({
  every: count, days: (v) => (v === undefined ? v : list(opt(weekday))(v)), last: flag, early: flag, until: opt(isDay), count, skip: (v) => (v === undefined ? v : list(opt(isTime))(v)), extra: (v) => (v === undefined ? v : list(opt(isTime))(v)),
  nth: (v) => (isObj(v) && Number.isInteger(v.n) && v.n !== 0 && weekday(v.day) ? v : undefined)
});
const reminder: Fix = (v) => {
  if (!isObj(v) || !(isTime(v.at) || isTime(v.start))) return undefined;
  return shape({ at: or(isTime, v.start), start: or(isTime, v.at), repeat: or((x) => ['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(x as string), 'none'), rule: (r) => (r === undefined ? r : rule(r)) })(v);
};
const later = one('text', 'thumb');
const inkLine = shape({ k: opt(isText), t: text, r: (v) => (v === undefined ? v : texts(v)), fixed: one(true) }, ['k']);
const derived = shape({ thumb: picture, small: picture, px: opt((v) => Array.isArray(v) && v.length === 2 && v.every((x) => isNum(x) && x > 0)), thumbOf: optText, pages: optNum, text: optText, scan: flag, inkText: optText, inkOf: optText, inkLines: (v) => (v === undefined ? v : list(inkLine)(v)), later, at: time });
const page = shape({
  title: optText, desc: optText, site: optText, thumb: picture, text: optText, want: flag, error: optText, tries: optNum, refused: flag, hide: flag, later, at: time,
  file: (v) => (v === undefined ? v : shape({ id: opt(isId), size: or(isNum, 0), at: time, enc: flag }, ['id'])(v))
});
const sealed = shape({ iv: opt(isText), ct: opt(isText) }, ['iv', 'ct']);
const NOTE: Record<string, Fix> = {
  text, color: or(isText, 'default'),
  pinned: flag, archived: flag, trashed: flag, locked: flag, readOnly: flag, fav: flag, unseen: flag, noWeb: flag,
  archivedAt: maybe(opt(isTime)), trashedAt: maybe(opt(isTime)), snoozeAt: maybe(opt(isTime)), firedAt: maybe(opt(isTime)), filedAt: maybe(opt(isTime)),
  folderId: maybe(opt(isText)), rank: some(opt(isNum)), surfaced: maybe(one('folder', 'archive')),
  tags: texts, keywords: some(texts), autoKeywords: some(texts), hiddenKeywords: some(texts), related: some(texts), lockedFiles: some(list(opt(isId))),
  attachments: files, derived: some(table(derived)), web: some(table(page)),
  reminder: maybe(reminder), enc: maybe(sealed),
  todos: some(list(shape({ id: opt(isText), date: opt(isDay), time: some(opt(isClock)), text, done: flag }, ['id', 'date']))),
  events: some(list(shape({ feed: opt(isText), uid: opt(isText), begin: some(opt(isTime)), date: opt(isText), time: optText, title: optText }, ['feed', 'uid', 'date']))),
  record: maybe(shape({ file: opt(isText), hash: text, at: time, ids: (v) => texts(v) ?? [] }, ['file'])),
  // 어디서 온 것인지 모르게 되었어도 알림이 온 메모라는 것은 남긴다
  alert: some(shape({ key: text, source: text, at: time, brief: text, count: or(isNum, 1), seen: (v) => texts(v) ?? [] })),
  diary: some(opt(isDay)),
  ledger: some(shape({ date: opt(isDay), time: some(opt(isClock)), kind: one('out', 'in', 'cancel'), amount: (v) => (isNum(v) ? v : isText(v) && /^\d[\d,]*(\.\d+)?$/.test(v) ? Number(v.replaceAll(',', '')) : undefined), cur: optText, shop: text, read: optText, item: optText, category: optText, method: optText, transfer: flag }, ['date', 'kind', 'amount'])),
  asked: some(list(shape({ id: opt(isText), at: time, what: text, why: optText, undo: opt(isObj), want: (v) => (v === undefined ? v : shape({ title: optText, body: optText, append: flag, trash: flag })(v)) }, ['id']))),
  heard: some(shape({ app: opt(isText), at: time }, ['app'])),
  room: some(shape({ h: some(table(opt(isText))), rev: optText, s: optText, of: optText, past: some(texts) })), born: optText, copyOf: optText
};
const noteOf = shape(NOTE, ['tags', 'attachments']);
/** 때가 없던 옛 메모는 아는 것으로 채운다 */
function times(n: Obj): Obj {
  const u = isTime(n.updatedAt) ? n.updatedAt : isTime(n.editedAt) ? n.editedAt : 0;
  const [e, c] = [isTime(n.editedAt) ? n.editedAt : u, isTime(n.createdAt) ? n.createdAt : 0];
  return n.updatedAt === u && n.editedAt === e && n.createdAt === c ? n : { ...n, createdAt: c, editedAt: e, updatedAt: u };
}
/** 드롭박스에서 받은 메모. 메모의 모양이 아니거나 본문이 깨졌으면 Broken을 던진다 */
export function fixNote(v: unknown): Note {
  if (!isObj(v) || !isId(v.id) || !isText(v.title) || !('content' in v)) throw new Broken('메모의 모양이 아닙니다');
  const content = fixDoc(v.content);
  const n = noteOf(content === v.content ? v : { ...v, content });
  if (!n) throw new Broken('메모의 모양이 아닙니다');
  return times(n as Obj) as unknown as Note;
}
/** 백업이나 이 기기에 이미 있는 메모처럼 다시 받을 데가 없는 것. 되도록 버리지 않고, 본문이 깨졌으면 글자만이라도 살린다 */
export function saveNote(v: unknown): Note | null {
  if (!isObj(v) || !isId(v.id)) return null;
  const content = rescue(v.content, v.text);
  const n = shape({ title: text, attachments: (x) => x ?? [], tags: (x) => x ?? [] })(content === v.content ? v : { ...v, content }) as Obj;
  const [a, t] = [files(n.attachments) ?? [], texts(n.tags) ?? []];
  return times(noteOf(a === n.attachments && t === n.tags ? n : { ...n, attachments: a, tags: t }) as Obj) as unknown as Note;
}
/** 이전 버전 하나의 글 */
export function fixBody(v: unknown): VersionBody {
  if (!isObj(v)) throw new Broken('이전 버전의 모양이 아닙니다');
  const content = rescue(v.content, v.text);
  return shape({ title: text, text, locked: flag, enc: maybe(sealed), attachments: (a) => files(a) ?? [], lockedFiles: some(list(opt(isId))) })(content === v.content ? v : { ...v, content }) as VersionBody;
}

/* ---------- 폴더와 설정 ---------- */
const vault = shape({ salt: opt(isText), iter: count, iv: opt(isText), wrapped: opt(isText), updatedAt: time }, ['salt', 'iter', 'iv', 'wrapped']);
export const fixVault = (v: unknown) => (vault(v) ?? null) as Vault | null;
const META = shape({
  folders: list(shape({ id: opt(isText), name: or(isText, '이름 없는 폴더'), parentId: maybe(opt(isText)), rank: some(opt(isNum)), updatedAt: time, deleted: flag }, ['id'])),
  tags: list(shape({ id: opt(isText), name: or(isText, '이름 없는 태그'), updatedAt: time, deleted: flag }, ['id'])),
  vault: maybe(vault),
  answered: (v) => list(shape({ id: opt(isText), updatedAt: time }, ['id']))(v) ?? [],
  feeds: (v) => list(shape({
    id: opt(isId), name: or(isText, '이름 없는 캘린더'), url: text, color: or(isText, 'default'), updatedAt: time, deleted: flag,
    phone: (p) => (p === undefined ? p : shape({ owner: text, edit: flag, account: optText })(p))
  }, ['id']))(v) ?? [],
  presets: some(list(shape({ id: opt(isText), name: or(isText, '이름 없는 프리셋'), has: (v) => texts(v) ?? [], rank: or(isNum, 0), updatedAt: time, deleted: flag }, ['id']))),
  sorts: some(list(shape({ id: opt(isText), by: opt(isText), updatedAt: time }, ['id', 'by']))),
  keep: some(shape({ days: opt((d) => Number.isInteger(d) && (d as number) >= 0), updatedAt: time }, ['days'])),
  allow: some(list(shape({ id: opt(isText), on: flag, updatedAt: time }, ['id']))),
  tidy: maybe(shape({ mode: one('daily', 'weekly'), days: list(opt((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6)), time: opt(isClock), phone: flag, updatedAt: time }, ['mode', 'days', 'time']))
}, ['folders', 'tags']);
/** 폴더 목록의 모양이 아니면 null */
export const fixMeta = (v: unknown) => (META(v) ?? null) as Meta | null;

const gone = table(shape({ at: opt(isTime), back: some(opt(isTime)), h: (v) => texts(v) ?? [], o: some(texts), e: time, u: time, t: one(1), ok: one(1), by: text }, ['at']));
export const fixGone = (v: unknown) => ((isObj(v) && gone(v.gone)) || {}) as GoneMap;

/* ---------- 필기에서 배운 것과 블록 ---------- */
const points = opt((v) => Array.isArray(v) && v.every(isNum));
const sample = shape({ id: opt(isText), text: opt(isText), read: text, shape: list(points), at: opt(isTime) }, ['id', 'text', 'shape', 'at']);
const tune: Fix = (v) => (isObj(v) && ['soft', 'mid', 'hard', 'wobble', 'at'].every((k) => isNum(v[k])) ? v : undefined);
const HAND = shape({ samples: list(sample), cleared: time, tunes: some(table(shape({ at: opt(isTime), tune: maybe(tune) }, ['at']))) }, ['samples']);
export const fixHand = (v: unknown) => (HAND(v) ?? null) as (Hand & { samples: Sample[]; tunes?: Record<string, Tuned> }) | null;
/** 놓을 수 없는 블록은 뺀다 */
const symbol: Fix = (v) => (isObj(v) && isId(v.id) && isTime(v.at) && ('gone' in v || (Array.isArray(v.l) && isText(v.n) && isText(v.k))) ? v : undefined);
export const fixSymbols = (v: unknown) => (list(symbol)(v) ?? null) as SymSave[] | null;

/* ---------- 필기 ---------- */
const box = opt((v) => Array.isArray(v) && v.length === 4 && v.every(isNum));
/** 꼭 있어야 하는 좌표의 수. poly와 curve는 점이 몇 개든 된다 */
const NEED: Record<string, number> = { line: 4, arrow: 4, ellipse: 5, arc: 5 };
const geo = opt((v) => isObj(v) && Array.isArray(v.p) && v.p.every(isNum) && (v.k === 'poly' || v.k === 'curve' ? v.p.length >= 4 && v.p.length % 2 === 0 : v.p.length === NEED[v.k as string]));
const label = opt((v) => isObj(v) && isText(v.s) && [v.x, v.y, v.h, v.a].every(isNum));
const strokeOf = shape({
  t: or((v) => v === 'pen' || v === 'mark', 'pen'), c: or(isText, '#1d2321'), w: or((v) => isNum(v) && v > 0, 2), p: opt((v) => Array.isArray(v) && v.length >= 3 && v.length % 3 === 0 && v.every(isNum)),
  b: one('fountain', 'ball', 'pencil', 'brush'), v: one(2), g: geo, n: some(list(label)), at: time, ms: or(isNum, 0),
  d: opt((v) => isObj(v) && isNum(v.v) && isNum(v.o) && isText(v.k)), o: opt((v) => isObj(v) && isText(v.k) && (v.s === 1 || v.s === -1) && isNum(v.w)), r: opt((v) => isObj(v) && isText(v.n) && isNum(v.c)),
  y: opt((v) => isObj(v) && isNum(v.w) && isNum(v.h) && Array.isArray(v.l) && v.l.every((x) => Array.isArray(x) && x.every(isNum)))
}, ['p']);
/** 그릴 수 없는 획은 뺀다. 하나라도 남겨 두면 쪽 전체가 그려지지 않는다 */
const stroke: Fix = (v) => {
  if (!isObj(v) || !isText(v.id) || (v.x !== undefined && !(isObj(v.x) && isText(v.x.s) && isNum(v.x.h)))) return undefined;
  const s = strokeOf(v) as Obj | undefined;
  if (!s || s.g !== undefined || !['d', 'o', 'y'].some((k) => s[k] !== undefined)) return s;
  const { d: _d, o: _o, y: _y, ...plain } = s;
  return plain;
};
const page1 = or((v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5000, 1);
const inkKeys = {
  v: () => 1, pages: table(list(stroke)), frame: box, scale: some(table(opt((v) => isNum(v) && v > 0))), size: opt((v) => Array.isArray(v) && v.length === 2 && v.every((x) => isNum(x) && x > 0)),
  bg: one('blank', 'grid', 'lines'), n: some(page1), mode: one('note', 'plan'), per: opt((v) => isNum(v) && v > 0),
  under: opt((v) => isObj(v) && [v.w, v.h, v.k, v.page].every(isNum) && Array.isArray(v.at) && v.at.length === 2 && v.at.every(isNum) && isText(v.d) && isText(v.name))
} satisfies Record<string, Fix>;
const PLAN = shape(inkKeys, ['pages', 'size', 'per']);
const INK = shape({ ...inkKeys, plans: some(table(PLAN)) }, ['pages']);
/** 필기 하나. 쪽을 읽을 수 없으면 Broken을 던진다. 빈 필기로 열면 그 위에 저장해 원래 것을 덮기 때문이다 */
export function fixInk(v: unknown): InkDoc {
  const d = INK(v);
  // 그려 둔 판을 읽지 못하고도 열면, 저장할 때 그것이 없어진다
  const lost = d && isObj((v as Obj).plans) && Object.keys((v as Obj).plans as Obj).some((k) => !((d as Obj).plans as Obj)?.[k]);
  if (!d || lost) throw new Broken('필기 파일이 깨져 있어 열 수 없습니다');
  return d as InkDoc;
}
export function parseInk(raw: string): InkDoc {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    throw new Broken('필기 파일이 깨져 있어 열 수 없습니다', { cause: e });
  }
  return fixInk(v);
}

/* ---------- 구글 킵에서 내보낸 메모 ---------- */
const usec = opt((v) => isTime(v) || (isText(v) && /^\d{1,17}$/.test(v)));
const KEEP = shape({
  title: optText, textContent: optText, textContentHtml: optText, color: optText, isPinned: flag, isArchived: flag, isTrashed: flag, createdTimestampUsec: usec, userEditedTimestampUsec: usec,
  labels: some(list(shape({ name: opt(isText) }, ['name']))), listContent: some(list(shape({ text: optText, isChecked: flag }))),
  attachments: some(list(shape({ filePath: opt((v) => isText(v) && !!v), mimetype: optText }, ['filePath']))), annotations: some(list(shape({ url: optText, title: optText })))
});
export const fixKeep = <T>(v: unknown) => (isObj(v) ? KEEP(v) : null) as T | null;

/* ---------- 암호화한 곳을 적어 둔 파일 ---------- */
/** 여기에 적힌 것으로 메모를 어디에 올릴지 정하므로, 하나라도 이상하면 믿지 않는다 */
export function fixWhere(v: unknown): Where | null {
  const ok = isObj(v) && ['moving', 'done', 'off'].includes(v.state as string) && [v.root, v.file, v.id, v.by].every(isText) && isTime(v.at);
  return ok ? (v as unknown as Where) : null;
}
export function fixVaultFile(v: unknown): VaultFile | null {
  if (!isObj(v) || !isText(v.id) || !v.id || !vault(v.spare)) return null;
  return shape({ undo: (u) => (isObj(u) && isText(u.by) && isTime(u.at) ? u : undefined) })(v) as VaultFile;
}
/** QR로 건네받은 로그인 정보. 드롭박스에 이미 연결한 기기에는 열쇠(vault)를, 아니면 방(room)을 건넨다 */
export const fixBundle = (v: unknown): Bundle | null => {
  if (!isObj(v) || !isText(v.raw)) return null;
  const app = isObj(v.app) && isText(v.app.appKey) ? v.app : null;
  const ok = v.room === undefined ? v.v === 1 && fixVaultFile(v.vault) : v.v === 2 && app && fixPass(app.pass) && given(v.room);
  return ok ? (v as unknown as Bundle) : null;
};
const given = (v: unknown) => isObj(v) && isId(v.id) && isText(v.vault) && isTime(v.until);
/** 1차 로그인한 화면에서 드롭박스에 로그인했을 때 쓸, 방의 열쇠로 감싼 원래 열쇠(room/second.ts) */
export const fixSecond = (v: unknown) => (isObj(v) && v.v === 1 && isId(v.room) && isTime(v.until) && isText(v.key) ? { v: 1 as const, room: v.room, until: v.until, key: v.key } : null);
export const fixPass = (v: unknown) => (isObj(v) && isText(v.token) && !!v.token && isTime(v.until) ? { token: v.token, until: v.until, at: isTime(v.at) ? v.at : 0 } : null);
const allTexts = (v: unknown) => Array.isArray(v) && v.every(isText);
const room = (v: unknown) => (isObj(v) && isId(v.id) && isText(v.raw) && fixVaultFile(v.vault) && isTime(v.at) && isTime(v.until) && (v.was === undefined || allTexts(v.was)) && (v.folders === undefined || allTexts(v.folders)) ? v : undefined);
/** 1차 로그인에 쓰는 방의 목록 */
export const fixRooms = (v: unknown): Rooms | null => (isObj(v) ? ({ v: 2, now: room(v.now) ?? null, old: list(room)(v.old) ?? [], ...(isText(v.look) && { look: v.look }) } as Rooms) : null);

const kept = opt((v) => isObj(v) && isTime(v.at) && isNum(v.size) && typeof v.card === 'boolean' && isNum(v.missing));
/** 상주 기기가 적어 두는 것(resident.ts) */
export const fixOwn = (v: unknown): Own | null =>
  (isObj(v) ? shape({ since: time, days: or(isNum, 7), backup: kept, tried: opt(isTime), fails: opt(isNum), why: optText, synced: opt(isTime), watched: opt(isTime), looked: opt(isTime), lost: opt(allTexts), told: opt((x) => isObj(x) && Object.values(x).every(isTime)), sent: opt(isTime), mark: optText, other: optText })(v) as Own : null);
export const fixBeacon = (v: unknown): Beacon | null =>
  (isObj(v) && v.v === 1 && isText(v.device) && !!v.device && isTime(v.since) && isTime(v.at) ? shape({ name: (x) => (isText(x) && x ? x : '다른 기기'), app: (x) => (isText(x) ? x : ''), days: or(isNum, 7), backup: kept, synced: opt(isTime), fails: opt(isNum), told: opt(isTime) })(v) as unknown as Beacon : null);

/** 휴대폰의 캘린더를 고치라는 지시 */
export const fixEdit = (v: unknown) =>
  (isObj(v) && isId(v.id) && isText(v.feed) && isText(v.uid) && ['add', 'set', 'del'].includes(v.op as string) && ['one', 'rest', 'all'].includes(v.scope as string) && (v.begin === undefined || isTime(v.begin)) && (v.set === undefined ? v.op === 'del' : isObj(v.set)) ? v : null) as EventEdit | null;

const LOG = shape({
  name: (v) => (isText(v) && v ? v : '다른 기기'), app: optText, seen: opt(isTime), waits: some(texts),
  list: list(shape({ at: opt(isTime), id: opt(isText), what: opt(isText), title: text, why: optText }, ['at', 'id', 'what']))
}, ['list']);
/** 다른 기기가 메모에 한 일의 기록 */
export const fixLog = (v: unknown) => (LOG(v) ?? null) as Omit<Log, 'device'> | null;

/** 이름표마다 [암호화하기 전의 판, 암호화한 판]을 적은 표 */
export const fixMoved = (v: unknown) => (table(opt((x) => Array.isArray(x) && x.length === 2 && x.every(isText)))(v) ?? {}) as Record<string, [string, string]>;

/** 처음 값과 종류가 다른 설정은 버린다. 처음 값이 없는 설정은 그대로 둔다. */
export function fixSettings<T extends object>(v: unknown, first: T): T {
  if (!isObj(v)) return first;
  const kind = (x: unknown) => (Array.isArray(x) ? 'list' : typeof x);
  const out = { ...first, ...v } as Obj;
  for (const [k, x] of Object.entries(first)) if (kind(out[k]) !== kind(x)) out[k] = x;
  // 9.0에서 없앤 설정이다
  delete out.hide;
  const pair = out.pair as Obj | undefined;
  if (pair !== undefined && !(isObj(pair) && Array.isArray(pair.ids) && pair.ids.length === 2 && pair.ids.every((x) => x === null || isId(x)))) delete out.pair;
  const keep = out.keep;
  if (keep !== undefined) out.keep = isObj(keep) ? Object.fromEntries(Object.entries(keep).flatMap(([at, r]) => (at in FIRST && isObj(r) ? [[at, Object.fromEntries(Object.entries(r).filter(([k, w]) => k in FIRST.pc && choices(at as Place, k as Kind).includes(w as When)))]] : []))) : undefined;
  // 없앤 테마(터미널)를 쓰던 기기는 기기 설정을 따른다
  if ('theme' in out && !['system', 'light', 'dark'].includes(out.theme as string)) out.theme = 'system';
  return out as T;
}

/* ---------- 글자로 적어 둔 것 읽기 ---------- */
/** 깨져 있거나 모양이 다르면 null. 브라우저에 적어 둔 값과 작은 파일에 쓴다 */
export function readJson<T>(s: string | null | undefined, fix: (v: unknown) => T | null | undefined): T | null {
  if (!s) return null;
  try {
    return fix(JSON.parse(s)) ?? null;
  } catch {
    return null;
  }
}
/** 이 칸들이 모두 글자인 것 */
export const withTexts = <K extends string>(...keys: K[]) => (v: unknown) => (isObj(v) && keys.every((k) => isText(v[k])) ? (v as Record<K, string> & Obj) : null);
