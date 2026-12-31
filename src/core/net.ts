/*
 * 인터넷으로 묻고 답을 받는 일을 한곳에서 한다. 답이 없으면 그만두고, 답이 아닌 것(회사 네트워크의 차단 화면 등)은 알아본다.
 */

/** 시험에서 기다리는 시간을 줄인다 */
const PACE = Number(import.meta.env?.VITE_NET_PACE ?? 1);
/** 답이 오기 시작할 때까지 기다리는 시간 */
export const FIRST = 30_000 * PACE;
/** 받는 도중에 아무것도 오지 않을 때 기다리는 시간 */
export const IDLE = 60_000 * PACE;
/** 서버가 쉬라고 해도 그 자리에서 기다리는 것은 여기까지. 더 길면 그만두고 다음 동기화에 맡긴다. */
export const REST = 60_000 * PACE;
/** 이보다 오래 쉬라는 말은 믿지 않는다 */
const LONGEST = 60 * 60_000 * PACE;
/** 받아서 이만큼 모이면 덩어리로 묶어 메모리에서 내린다 */
const LUMP = 4 * 1024 * 1024;

/**
 * 인터넷이 끊겼거나 답이 없다. 다시 연결되면 풀리는 것이다.
 * 브라우저의 fetch가 끊겼을 때 내는 것이 TypeError라서, 그것을 살피던 곳이 모두 이것도 똑같이 다룬다.
 */
export class NetError extends TypeError {
  override name = 'NetError';
  constructor(readonly why: 'cut' | 'slow', cause?: unknown) {
    super(why === 'slow' ? '서버가 답하지 않습니다. 인터넷 연결을 확인해 주세요' : '인터넷 연결이 끊겼습니다', cause === undefined ? undefined : { cause });
  }
}
/** 인터넷이 없어 하지 못한 것인지. 화면에 필요한 조각을 받지 못한 것도 센다. 프로그램의 잘못으로 난 TypeError와 가린다. */
export const isOffline = (e: unknown): boolean =>
  e instanceof NetError || (e instanceof TypeError && /dynamically imported module|importing a module script|failed to fetch|networkerror|load failed/i.test(e.message));

/** 저절로 풀릴 수 있는 통신 문제의 까닭. away 이 기기가 인터넷에 이어져 있지 않다, cut 끊긴다, slow 답이 없다, blocked 다른 것이 막는다 */
export type Hitch = 'away' | 'cut' | 'slow' | 'blocked';
export const hitchOf = (e: unknown): Hitch | undefined =>
  e instanceof BlockedError ? 'blocked' : !isOffline(e) ? undefined : globalThis.navigator?.onLine === false ? 'away' : e instanceof NetError && e.why === 'slow' ? 'slow' : 'cut';

/** 서버가 아닌 것이 대신 답했다. 회사 네트워크의 차단 화면이나 로그인해야 쓸 수 있는 와이파이다. */
export class BlockedError extends Error {
  override name = 'BlockedError';
  constructor(host: string, readonly status = 0) {
    super(`${host}에 연결하지 못했습니다. 네트워크나 보안 프로그램이 막고 있거나, 로그인해야 쓸 수 있는 와이파이인 것 같습니다`);
  }
}

/** ms가 지나면 부른다. 노트북을 덮어 두었거나 휴대폰이 앱을 재웠던 동안은 세지 않고, 깨어난 뒤에 답이 올 틈을 준다. */
function alarm(ms: number, ring: () => void) {
  let t: ReturnType<typeof setTimeout>;
  const set = (wait: number) => {
    const due = Date.now() + wait;
    t = setTimeout(() => (Date.now() - due > 5000 ? set(Math.min(5000, ms)) : ring()), wait);
  };
  set(ms);
  return { again: () => { clearTimeout(t); set(ms); }, off: () => clearTimeout(t) };
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((ok, no) => {
    const end = () => { clearTimeout(t); no(signal!.reason as Error); };
    if (signal?.aborted) return no(signal.reason as Error);
    const t = setTimeout(() => { signal?.removeEventListener('abort', end); ok(); }, ms);
    signal?.addEventListener('abort', end, { once: true });
  });

/** Retry-After에 적힌 기다릴 시간(ms). 초나 날짜로 온다. 없거나 알 수 없으면 0 */
export function restOf(value: string | null | undefined, now = Date.now()): number {
  if (!value?.trim()) return 0;
  const n = Number(value);
  const ms = Number.isFinite(n) ? n * 1000 : Date.parse(value) - now;
  return ms > 0 ? Math.min(ms * (Number.isFinite(n) ? PACE : 1), LONGEST) : 0;
}

/** 잇따라 되지 않을수록 오래 쉰다. 여러 기기가 한꺼번에 몰리지 않게 조금씩 어긋난다. */
export const backoff = (i: number) => 500 * PACE * 2 ** Math.min(Math.max(i, 0), 6) * (1 + Math.random() / 4);

export interface Reply {
  ok: boolean;
  status: number;
  headers: Headers;
  text(): Promise<string>;
  /** 200인데 JSON이 아니면 서버가 답한 것이 아니다(BlockedError) */
  json<T = unknown>(): Promise<T>;
  /** @param on 지금까지 받은 양을 알린다 */
  blob(on?: (done: number) => void): Promise<Blob>;
  /** 받지 않고 그만둔다 */
  drop(): void;
}
export interface Ask extends Omit<RequestInit, 'signal'> {
  signal?: AbortSignal;
  /** 답이 오기 시작할 때까지 기다리는 시간. 정하지 않으면 보내는 크기에 맞춘다. */
  first?: number;
  idle?: number;
}

const sizeOf = (b: BodyInit | null | undefined): number =>
  typeof b === 'string' ? b.length * 3 : b instanceof Blob ? b.size : b instanceof ArrayBuffer || ArrayBuffer.isView(b) ? b.byteLength : 0;
const hostOf = (url: string) => {
  try { return new URL(url, globalThis.location?.href).hostname; } catch { return ''; }
};
/** 사람이 아는 이름으로 */
const siteOf = (url: string) => {
  const h = hostOf(url);
  return /dropbox/.test(h) ? '드롭박스' : /google/.test(h) ? '구글' : h || '서버';
};
export const looksHtml = (s: string) => /^\s*<(?:!doctype|html|head|body|script|\?xml|!--)/i.test(s);

/**
 * 한 번 묻는다. 끊기거나 답이 없으면 NetError, 그만두라고 했으면 그 까닭을 그대로 던진다.
 * 답의 상태가 오류여도 던지지 않는다. 본문을 받는 동안에도 멈추면 그만둔다.
 */
export async function request(url: string, { signal, first, idle = IDLE, ...init }: Ask = {}): Promise<Reply> {
  signal?.throwIfAborted();
  const ctrl = new AbortController();
  const outer = () => ctrl.abort(signal!.reason);
  signal?.addEventListener('abort', outer, { once: true });
  const done = () => signal?.removeEventListener('abort', outer);
  const slow = () => ctrl.abort(new NetError('slow'));
  /** 보내는 동안에는 얼마나 갔는지 알 수 없다. 1초에 32KB는 간다고 보고 기다린다 */
  const wait = alarm(first ?? FIRST + (sizeOf(init.body) / 32) * PACE, slow);
  const why = (e: unknown) => (ctrl.signal.aborted ? (ctrl.signal.reason as Error) : e instanceof TypeError ? new NetError('cut', e) : e);
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    done();
    throw why(e);
  } finally {
    wait.off();
  }
  const take = async (type: string, on?: (n: number) => void): Promise<Blob> => {
    const parts: BlobPart[] = [];
    let lump: Uint8Array<ArrayBuffer>[] = [];
    let [n, held] = [0, 0];
    const still = alarm(idle, slow);
    try {
      if (!r.body) return new Blob([await r.arrayBuffer()], { type });
      for (const reader = r.body.getReader(); ;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        still.again();
        lump.push(value);
        n += value.length;
        if ((held += value.length) >= LUMP) { parts.push(new Blob(lump)); lump = []; held = 0; }
        on?.(n);
      }
      return new Blob([...parts, ...lump], { type });
    } catch (e) {
      throw why(e);
    } finally {
      still.off();
      done();
    }
  };
  const text = async () => (await take('')).text();
  return {
    ok: r.ok, status: r.status, headers: r.headers, text,
    json: async <T>() => {
      const s = await text();
      try {
        return JSON.parse(s) as T;
      } catch {
        throw new BlockedError(siteOf(url), r.status);
      }
    },
    blob: (on) => take((r.headers.get('content-type') ?? '').split(';')[0], on),
    drop: () => { done(); ctrl.abort(new DOMException('그만둠', 'AbortError')); }
  };
}

/**
 * 읽기만 하는 일을 끊겼을 때 몇 번 다시 한다. 인터넷이 아예 없으면 바로 그만둔다.
 * 답이 없어 그만둔 것은 이미 오래 기다렸으므로 한 번만 더 한다.
 */
export async function again<T>(run: () => Promise<T>, tries = 2, signal?: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (!(e instanceof NetError) || i >= (e.why === 'slow' ? Math.min(1, tries) : tries) || globalThis.navigator?.onLine === false) throw e;
      await sleep(backoff(i), signal);
    }
  }
}

/** 프로그램에 딸린 파일(글꼴, 도면을 읽는 도구)을 받는다 */
export async function asset(url: string, no: string): Promise<Uint8Array<ArrayBuffer>> {
  const r = await again(() => request(url));
  if (!r.ok) { r.drop(); throw new Error(no); }
  const b = new Uint8Array(await (await r.blob()).arrayBuffer());
  if (!b.length) throw new Error(no);
  return b;
}
