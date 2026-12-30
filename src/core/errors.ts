import type { Alert } from './alerts';
import { inMemory, kvGet, kvSet, kvUpdate } from './db';
import { deviceId } from './hand';
import type { NativeFault } from './native';
import { isOffline } from './net';
import { trail } from './trail';

/*
 * 프로그램의 오류를 잡아 Inbox의 고정한 메모에 적는다. 그 메모를 Claude에게 전달하면 고칠 수 있을 만큼 자세히 적되,
 * 메모의 제목과 글, 파일 이름, 로그인 정보, 비공개 주소는 적지 않는다.
 *   report()      잡은 오류를 넘긴다. 어떤 일이 있어도 던지지 않는다.
 *   tell()        사용자에게 보일 말을 만든다. 예상한 오류면 그 말을, 아니면 기록하고 안내를 돌려준다.
 * 바로 이 기기의 저장소에 적어 두므로, 화면이 하얗게 되었거나 앱이 꺼져도 다음에 열 때 메모로 옮긴다.
 */
const APP = typeof __APP__ === 'undefined' ? '' : __APP__;
const KEY = 'faults';
/** 저장소가 죽었을 때 잠시 적어 두는 자리 */
const SPARE = 'journal-faults';
export const SOURCE = 'Journal 오류';
const MOST = 30;
const DAYS = 30;
const TIMES = 20;
/** 같은 오류가 되풀이되면 메모에 옮겨 적는 간격을 늘린다 */
const GAPS = [0, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
/** 서로 다른 오류가 쏟아져도 한 시간에 새 메모는 이만큼만 만든다 */
const HOURLY = 5;

export interface Fault {
  key: string;
  name: string;
  message: string;
  /** 무엇을 하다가 */
  where: string;
  stack: string;
  /** 화면의 어느 부분인지(React의 구성 요소) */
  parts: string;
  cause: string;
  steps: string[];
  /** 기기와 화면의 모습 */
  facts: string[];
  app: string;
  /** 난 때. 최근 것만 */
  times: number[];
  count: number;
  /** 아직 메모에 적지 않은 수 */
  fresh: number;
  /** 메모에 적은 횟수와 마지막으로 적은 때 */
  wrote: number;
  told: number;
}
export type Faults = Record<string, Fault>;

/* ---------- 가리기 ---------- */
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const fileOf = (path: string) => path.split('/').pop() || path;
/** 주소는 어느 곳인지만 남긴다. 앱의 파일이면 이름과 줄은 남긴다. */
const hideUrl = (raw: string): string => {
  const at = /(:\d+){1,2}$/.exec(raw)?.[0] ?? '';
  const url = at ? raw.slice(0, -at.length) : raw;
  try {
    const u = new URL(url);
    if (u.protocol === 'blob:' || u.protocol === 'data:') return `${u.protocol}…${at}`;
    if (u.protocol === 'file:') return `${fileOf(u.pathname)}${at}`;
    if (u.origin === globalThis.location?.origin) return `${u.pathname.replace(/^.*?(?=\/(?:assets|src|node_modules|test)\/)/, '')}${at}`;
    return `${u.protocol}//${u.host}/…`;
  } catch {
    return '(주소)';
  }
};
/** 메모의 글이나 비밀이 섞여 있을 수 있는 것을 가린다 */
export function mask(text: string): string {
  return text
    .replace(/\b(?:blob:)?(?:https?|file):\/\/[^\s)"'<>]+/gi, hideUrl)
    .replace(/\bdata:[\w/+.-]*[;,][^\s)"']*/gi, 'data:…')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '(이메일)')
    // JSON을 읽지 못한 오류에는 읽던 글이 따라온다
    .replace(/‘[^’]*’/g, '‘…’')
    .replace(/“[^”]*”/g, '“…”')
    .replace(/(?:\.\.\.)?".*"(?:\.\.\.)?(?= is not valid JSON)/gs, '"…"')
    .replace(/"(?!…")(?:[^"\\\n]|\\.)*"/g, '"…"')
    .replace(/'([^'\n]*)'/g, (all, x: string) => (/^[\w$.#[\]/@:-]{1,60}$/.test(x) ? all : "'…'"))
    .replace(/`([^`\n]*)`/g, (all, x: string) => (/^[\w$.#[\]/@:-]{1,60}$/.test(x) ? all : '`…`'))
    .replace(/[\w+=-]{32,}/g, '(긴 값)')
    // 드롭박스 안의 길에는 파일 이름이 들어 있다
    .replace(/(^|[\s(:])\/(?!assets\/|src\/|node_modules\/|test\/)[^\s)]*[^\x00-\x7f][^\s)]*/g, '$1/…');
}

/* ---------- 가려 받기 ---------- */
/** 프로그램의 잘못이 아니어서 적지 않는 것 */
export function isNoise(e: unknown): boolean {
  if (isOffline(e)) return true;
  const { name = '', message = '', stack = '' } = (e && typeof e === 'object' ? e : { message: String(e) }) as Partial<Error>;
  if (name === 'AbortError' || /ResizeObserver loop|^Script error\.?$|view ?transition|Transition was (?:skipped|aborted)/i.test(message)) return true;
  return /(?:chrome|moz|safari-web|safari)-extension:/.test(stack);
}
/** 저장 공간이 없다 */
export const isFull = (e: unknown): boolean => !!e && typeof e === 'object' && ((e as Error).name === 'QuotaExceededError' || (e as Error).name === 'NS_ERROR_DOM_QUOTA_REACHED');
const FULL = '이 기기의 저장 공간이 가득 차 적지 못했습니다. 브라우저나 휴대폰의 저장 공간을 비워 주세요';
/** 우리가 미리 생각해 두고 한국어로 안내하는 오류 */
const isKnown = (e: unknown): e is Error => e instanceof Error && /[가-힣]/.test(e.message);

/**
 * 오류를 사용자에게 보일 말로 바꾼다. 프로그램의 잘못이면 기록해 둔다.
 * @param where 무엇을 하다가 났는지. 프로그램에 적어 둔 말만 넘긴다.
 * @param off 인터넷이 없어서일 때 할 말
 */
export function tell(e: unknown, where: string, off = '인터넷 연결을 확인하고 다시 해 주세요'): string {
  if (isOffline(e)) return off;
  if (isFull(e)) return FULL;
  if ((e as Error | null)?.name === 'AbortError') return '그만두었습니다';
  if (isKnown(e)) {
    // 서버가 낸 낯선 오류. 사용자에게는 그대로 보이되 까닭을 찾을 수 있게 적어 둔다
    if (/오류 \d{3}/.test(e.message)) report(e, where);
    return e.message;
  }
  report(e, where);
  return '예상하지 못한 오류가 났습니다. 자세한 내용을 Inbox에 적어 두겠습니다';
}

/** 되지 않아도 앱을 쓰는 데 지장이 없는 일의 .catch에 넘긴다. 읽을 수 없는 파일처럼 있을 수 있는 실패는 콘솔에만 남기고, 프로그램의 잘못은 적는다. */
export const quietly = (where: string) => (e: unknown): void => {
  console.warn(where, e);
  if (isFull(e) || e instanceof ReferenceError || e instanceof RangeError || (e instanceof TypeError && !isOffline(e))) report(e, where);
};

/* ---------- 모으기 ---------- */
/** 화면이 알려 주는 지금의 모습. store와 App이 채운다. 메모의 제목이나 글을 넣지 않는다. */
export const about: { state: () => string[]; scene: () => string } = { state: () => [], scene: () => '' };

const frames = (stack: string) => stack.split('\n').map((l) => l.trim()).filter((l) => /^at |@/.test(l) || /:\d+:\d+\)?$/.test(l));
/** Error가 아닌 것이 던져졌을 때. 물건이면 무엇이 들었는지 이름만 적는다. 값에는 메모의 글이 있을 수 있다. */
const nameless = (e: unknown) => (typeof e === 'object' && e ? `Error가 아닌 것 {${Object.keys(e).slice(0, 12).join(', ')}}` : String(e as string));
const describe = (e: unknown, deep = 0): string => {
  if (!e || deep > 3) return '';
  const { name, message, stack, cause } = e as Error;
  const more = describe(cause, deep + 1);
  return `${e instanceof Error || name ? `${name}: ${mask(String(message))}` : mask(cut(nameless(e), 300))}${stack ? `\n${frames(mask(stack)).slice(0, 6).join('\n')}` : ''}${more && `\n원인: ${more}`}`;
};
const two = (n: number) => String(n).padStart(2, '0');
const stampOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};
const began = Date.now();
function factsNow(): string[] {
  const w = globalThis.window as Window | undefined;
  const mem = (globalThis.performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } } | undefined)?.memory;
  const mb = (n: number) => `${Math.round(n / 1048576)}MB`;
  const safe = <T>(f: () => T, or: T): T => { try { return f(); } catch { return or; } };
  return [
    `화면: ${safe(() => about.scene(), '') || '알 수 없음'}`,
    ...(w ? [`크기: ${w.innerWidth}×${w.innerHeight} (×${w.devicePixelRatio}), ${document.visibilityState === 'visible' ? '보이는 중' : '가려져 있음'}, ${document.documentElement.dataset.theme ?? ''}`] : []),
    `브라우저: ${globalThis.navigator?.userAgent ?? ''}`,
    `인터넷: ${globalThis.navigator?.onLine === false ? '끊김' : '연결됨'}, 켠 지 ${Math.round((Date.now() - began) / 1000)}초${mem ? `, 메모리 ${mb(mem.usedJSHeapSize)}/${mb(mem.jsHeapSizeLimit)}` : ''}`,
    ...safe(() => about.state(), [])
  ];
}

const seen = new WeakSet<object>();
const pile = new Map<string, Fault>();
export function make(e: unknown, where: string, parts = '', at = Date.now()): Fault {
  const err = (e && typeof e === 'object' ? e : { name: '던진 값', message: typeof e === 'string' ? e : `${typeof e} ${String(e)}` }) as Partial<Error>;
  const name = String(err.name || 'Error');
  const message = cut(mask(String(err.message ?? '')).replace(/\s+/g, ' ').trim(), 500);
  const stack = frames(mask(String(err.stack ?? ''))).slice(0, 25).join('\n');
  return {
    key: [name, message.replace(/\d+/g, '0'), where, stack.split('\n')[0]].join('\n'),
    name, message, where, stack, parts: cut(mask(parts).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 15).join('\n'), 2000), cause: cut(describe(err.cause), 2000),
    steps: trail(at), facts: factsNow(), app: APP, times: [at], count: 1, fresh: 1, wrote: 0, told: 0
  };
}
/** 뒤에 난 같은 오류를 더한다. 자세한 것은 새것을 쓴다. */
const add = (old: Fault | undefined, f: Fault): Fault =>
  old ? { ...f, times: [...old.times, ...f.times].slice(-TIMES), count: old.count + f.count, fresh: old.fresh + f.fresh, wrote: old.wrote, told: old.told } : f;

/** 오류를 넘긴다. 같은 오류를 여러 곳에서 넘겨도 한 번만 센다. */
export function report(e: unknown, where: string, parts = ''): void {
  try {
    if (isNoise(e)) return;
    if (e && typeof e === 'object') {
      if (seen.has(e)) return;
      seen.add(e);
    }
    if (isFull(e)) onFull(FULL);
    const f = make(e, where, parts);
    pile.set(f.key, add(pile.get(f.key), f));
    soon();
  } catch (x) {
    console.error('오류를 적지 못했습니다', x);
  }
}
/** 안드로이드 앱이 화면 뒤에서 적어 둔 것(Faults.java)을 받는다. 그때의 화면은 알 수 없으므로 앱이 적은 것만 쓴다. */
export function receive(list: NativeFault[]): void {
  for (const x of list) {
    try {
      const at = Number.isFinite(x.at) ? x.at : Date.now();
      const f = { ...make(x, `안드로이드 앱: ${x.where}`, '', at), steps: [], facts: Array.isArray(x.facts) ? x.facts.map(String) : [], app: String(x.app ?? '') };
      pile.set(f.key, add(pile.get(f.key), f));
      soon();
    } catch (e) {
      console.error('오류를 적지 못했습니다', e);
    }
  }
}
/** 지금 화면에서 바로 옮겨 갈 수 있는 글 */
export const copyOf = (e: unknown, where: string, parts = ''): string => textOf(make(e, where, parts));

/* ---------- 원본의 자리 ---------- */
/** 빌드할 때 만들어 둔 표(vite.config.ts). 줄여 놓은 파일의 자리로 원본의 파일과 줄을 찾는다. */
export interface Places { files: string[]; /** 줄마다 [칸, 파일, 원본 줄]을 이어 놓은 것 */ lines: number[][] }
const tables = new Map<string, Promise<Places | null>>();
const readTable = async (chunk: string): Promise<Places | null> => {
  try {
    const r = await fetch(new URL(`./places/${chunk}.json`, document.baseURI), { signal: AbortSignal.timeout(5000) });
    return r.ok ? ((await r.json()) as Places) : null;
  } catch {
    // 인터넷이 없거나 새 버전이 올라가 없어졌다. 줄여 놓은 자리만 적는다
    return null;
  }
};
const tableOf = (chunk: string) => {
  let t = tables.get(chunk);
  if (!t) tables.set(chunk, (t = readTable(chunk)));
  return t;
};
export function placeAt(t: Places, line: number, col: number): string {
  const l = t.lines[line - 1];
  if (!l?.length) return '';
  let lo = 0;
  let hi = l.length / 3 - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (l[mid * 3] <= col - 1) lo = mid;
    else hi = mid - 1;
  }
  if (l[lo * 3] > col - 1) return '';
  // 줄이 0이면 라이브러리다
  const line0 = l[lo * 3 + 2];
  return `${t.files[l[lo * 3 + 1]]}${line0 ? `:${line0}` : ''}`;
}
/** 줄마다 앞에 원본의 자리를 붙인다. 찾지 못하면 그대로 둔다. */
export async function locate(stack: string, table: (chunk: string) => Promise<Places | null> = tableOf): Promise<string> {
  return (await Promise.all(stack.split('\n').map(async (l) => {
    const m = /\/assets\/([\w.-]+\.js):(\d+):(\d+)/.exec(l);
    const t = m && (await table(m[1]));
    const at = t && placeAt(t, +m[2], +m[3]);
    return at ? `${at}  ← ${l.replace(/^at /, '')}` : l;
  }))).join('\n');
}

/* ---------- 적어 두기 ---------- */
let filer: ((a: Alert, first: boolean) => Promise<unknown>) | null = null;
let onFull: (text: string) => void = () => {};
let timer: ReturnType<typeof setTimeout> | undefined;
let due = Infinity;
let working: Promise<void> | null = null;
const soon = (ms = 800) => {
  const at = Date.now() + ms;
  if (at >= due) return;
  clearTimeout(timer);
  due = at;
  timer = setTimeout(() => { due = Infinity; void flush(); }, ms);
};
/** 저장소를 연 뒤에 메모로 적는 방법을 넘긴다. 그 전에 난 것과 지난번에 적지 못한 것도 이때 적는다. */
export function startFiling(o: { file: (a: Alert, first: boolean) => Promise<unknown>; full: (text: string) => void }): void {
  filer = o.file;
  onFull = o.full;
  soon(1500);
}

const spare = {
  read(): Faults { try { const v: unknown = JSON.parse(localStorage.getItem(SPARE) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? (v as Faults) : {}; } catch { return {}; } },
  write(l: Faults) { try { if (Object.keys(l).length && !inMemory()) localStorage.setItem(SPARE, JSON.stringify(l)); else localStorage.removeItem(SPARE); } catch { /* 이것도 못 쓰면 화면의 '오류 내용 복사'가 남는다 */ } }
};
/** 오래된 것과 넘치는 것을 버린다. 아직 메모에 적지 않은 것을 먼저 남긴다. */
export function sweep(all: Faults, at = Date.now()): Faults {
  const list = Object.values(all).filter((f) => f && typeof f.key === 'string' && Array.isArray(f.times) && at - Math.max(f.told, f.times.at(-1) ?? 0) < DAYS * 86_400_000);
  list.sort((a, b) => Number(b.fresh > 0) - Number(a.fresh > 0) || (b.times.at(-1) ?? 0) - (a.times.at(-1) ?? 0));
  return Object.fromEntries(list.slice(0, MOST).map((f) => [f.key, f]));
}
/** 이 오류를 다음에 메모로 옮길 때 */
export const dueAt = (f: Fault): number => {
  const quiet = (f.times.at(-1) ?? 0) - f.told > 86_400_000;
  return f.wrote && !quiet ? f.told + GAPS[Math.min(f.wrote, GAPS.length - 1)] : 0;
};

/** 모아 둔 것을 저장소에 적고, 때가 된 것은 메모로 옮긴다. 한 번에 하나씩만 한다. */
export const flush = (): Promise<void> => (working ??= work().catch((e) => console.error('오류를 적지 못했습니다', e)).finally(() => (working = null)));
async function work(): Promise<void> {
  const mine = [...pile.values()];
  pile.clear();
  // 원본의 자리를 찾기 전에 적는다. 찾는 사이에 꺼질 수 있다.
  const put = (l: Fault[]) => kvUpdate<Faults>(KEY, {}, (all) => sweep(l.reduce<Faults>((a, f) => ({ ...a, [f.key]: add(a[f.key], f) }), all)));
  const left = spare.read();
  try {
    if (mine.length || Object.keys(left).length) await put([...Object.values(left), ...mine]);
    spare.write({});
  } catch {
    spare.write(sweep(mine.reduce<Faults>((a, f) => ({ ...a, [f.key]: add(a[f.key], f) }), left)));
    return;
  }
  for (const f of mine) {
    const [stack, parts] = await Promise.all([locate(f.stack), locate(f.parts)]);
    if (stack !== f.stack || parts !== f.parts) await kvUpdate<Faults>(KEY, {}, (all) => (all[f.key] ? { ...all, [f.key]: { ...all[f.key], stack, parts } } : all));
  }
  if (!filer) return;
  const all = Object.values(sweep((await kvGet<Faults>(KEY)) ?? {}));
  const at = Date.now();
  let room = HOURLY - all.filter((f) => f.wrote === 1 && at - f.told < 3_600_000).length;
  let next = Infinity;
  for (const f of all) {
    if (!f.fresh) continue;
    const when = f.wrote || room-- > 0 ? dueAt(f) : at + 3_600_000;
    if (when > at) {
      next = Math.min(next, when);
      continue;
    }
    // 적는 도중에 또 난 것은 다음에 적는다
    await filer({ id: `${await deviceId()}.${f.times.at(-1)}.${f.count}`, source: SOURCE, title: titleOf(f), body: textOf(f), at: f.times.at(-1) ?? at, times: f.fresh, fold: true }, !f.wrote);
    await kvUpdate<Faults>(KEY, {}, (x) => (x[f.key] ? { ...x, [f.key]: { ...x[f.key], fresh: Math.max(x[f.key].fresh - f.fresh, 0), wrote: x[f.key].wrote + 1, told: Date.now() } } : x));
  }
  if (next < Infinity) soon(next - at + 1000);
  if (pile.size) soon();
}
/** 시험에서 쓴다 */
export const faults = async () => (await kvGet<Faults>(KEY)) ?? {};
export const setFaults = (f: Faults) => kvSet(KEY, f);

/* ---------- 메모의 글 ---------- */
/** 원본의 첫 자리. 줄 번호는 버전마다 달라지므로 파일 이름만 쓴다. */
const spotIn = (f: Fault) => {
  const own = /^(src\/[^\s:]+):\d+/m.exec(f.stack)?.[1] ?? /\/(src\/[^\s:?]+)/.exec(f.stack)?.[1];
  return own ? fileOf(own) : (/^at app\.journal\.personal\.[^(]*\((\w+\.java):\d+\)/m.exec(f.stack)?.[1] ?? '');
};
const saying = (f: Fault) => (f.message ? `${f.name}: ${f.message}` : f.name);
export const titleOf = (f: Fault): string => [cut(saying(f), 120), spotIn(f)].filter(Boolean).join(' — ');

/** Claude에게 그대로 넘기면 되는 글. 첫 줄은 나중에 접었을 때 남는 요약이다. */
export function textOf(f: Fault): string {
  const zone = -new Date().getTimezoneOffset() / 60;
  const part = (name: string, text: string | string[]) => (text.length ? [`[${name}]`, ...(Array.isArray(text) ? text : text.split('\n')).map((l) => `  ${l}`)] : []);
  return [
    `${f.count}번 · Journal ${f.app || '?'} · ${f.where} · ${f.facts[0] ?? ''}`,
    '',
    ...part('오류', saying(f)),
    ...part('하던 일', f.where),
    ...part(`난 때 (UTC${zone < 0 ? '' : '+'}${zone}, 모두 ${f.count}번)`, f.times.map(stampOf)),
    ...part('프로그램', `Journal ${f.app || '?'} (github.com/paystub9674-glitch/Journal)`),
    ...part('기기와 화면', f.facts),
    ...part('직전에 한 일', f.steps),
    ...part('오류가 난 자리', f.stack),
    ...part('화면의 부분', f.parts),
    ...part('더 깊은 원인', f.cause),
    '',
    '이 글을 그대로 복사해 Claude에게 전달하면 원인을 찾아 고칠 수 있습니다. 메모의 제목과 글, 파일 이름, 로그인 정보는 들어 있지 않습니다.'
  ].join('\n');
}

/**
 * 화면이 뒤에서 얼었다가 녹으면, 이미 다 읽은 트랜잭션을 브라우저가 되돌렸다는 소식이 뒤늦게 온다. 받을 곳이 없을 뿐 잃은 것은 없다.
 * 하던 일이 정말 되돌려졌으면 부른 쪽이 따로 알고 다시 한다(db.ts의 run).
 */
export const echo = (e: unknown): boolean => e instanceof DOMException && e.name === 'TimeoutError' && /transaction/i.test(e.message);

/** 놓친 오류를 모두 듣는다 */
export function followErrors(): void {
  window.addEventListener('error', (e) => {
    // 그림이나 파일을 받지 못한 것은 error가 없다
    if (e.error !== undefined && e.error !== null) report(e.error, '놓친 오류');
    else if (e.message) report(Object.assign(new Error(e.message), { stack: `at ${e.filename}:${e.lineno}:${e.colno}` }), '놓친 오류');
  });
  window.addEventListener('unhandledrejection', (e) => { if (!echo(e.reason)) report(e.reason, '놓친 오류(기다리던 일)'); });
}
