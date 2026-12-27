/*
 * QR로 로그인할 때 쓰는 전달함. 휴대폰이 넣고, QR을 띄운 기기가 꺼내면서 지운다.
 * 구글 Firebase(Firestore)의 무료 요금제에 있고, 넣는 것은 그 기기만 풀 수 있게 감싼 글뿐이다(pair.ts). 메모는 지나가지 않는다.
 * 무작위 번호를 아는 사람만 넣고 꺼낼 수 있고, 목록은 볼 수 없으며, 이미 있는 것은 바꿀 수 없다(README의 규칙).
 * vite.config.ts도 이 파일을 읽으므로 화면에서만 되는 것은 쓰지 않는다.
 */
/** Firebase 프로젝트의 ID. 비밀값이 아니다. 비어 있으면 코드를 옮겨 적어 로그인한다. */
const BUILT = '';
export const PROJECT: string = import.meta.env?.VITE_RELAY ?? BUILT;
/** 이 프로그램이 전달함으로 연결할 수 있는 주소는 이것으로 시작하는 것뿐이다 */
export const relayUrl = (project = PROJECT, api: string = import.meta.env?.VITE_RELAY_API ?? 'https://firestore.googleapis.com') =>
  project && `${api}/v1/projects/${project}/databases/`;
/** 받는 규칙의 크기 제한과 같아야 한다 */
export const RELAY_MAX = 4000;

/** 전달함을 쓸 수 없다. 인터넷이 막혔거나, 무료 한도를 넘었거나, 규칙이 다르다. */
export class RelayError extends Error {
  constructor() {
    super('로그인 정보를 전하는 곳에 연결하지 못했습니다. 코드로 로그인해 주세요');
  }
}

const box = (id: string) => `${relayUrl()}(default)/documents/box/${id}`;
async function ask(url: string, method = 'GET', body?: unknown): Promise<Response> {
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), 10_000);
  try {
    return await fetch(url, { method, signal: stop.signal, cache: 'no-store', credentials: 'omit', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  } catch {
    throw new RelayError();
  } finally {
    clearTimeout(late);
  }
}

/** @returns 아직 없으면 null */
export async function look(id: string): Promise<string | null> {
  if (!PROJECT) throw new RelayError();
  const r = await ask(box(id));
  const j = (await r.json().catch(() => null)) as { fields?: { v?: { stringValue?: string } }; error?: { message?: string } } | null;
  // 데이터베이스를 아직 만들지 않았을 때도 404가 온다
  if (r.status === 404 && !/does not exist/i.test(j?.error?.message ?? '')) return null;
  const v = j?.fields?.v?.stringValue;
  if (!r.ok || typeof v !== 'string') throw new RelayError();
  return v;
}
export const drop = async (id: string) => void (await ask(box(id), 'DELETE'));
/** 꺼내면서 지운다 */
export async function take(id: string): Promise<string | null> {
  const v = await look(id);
  // 지우지 못해도 받은 기기의 열쇠는 곧 사라져 아무도 풀 수 없다
  if (v !== null) await drop(id).catch(() => {});
  return v;
}
/** @returns 다른 누가 먼저 넣었으면 false */
export async function leave(id: string, text: string): Promise<boolean> {
  if (!PROJECT || text.length > RELAY_MAX) throw new RelayError();
  const r = await ask(`${box('').slice(0, -1)}?documentId=${id}`, 'POST', { fields: { v: { stringValue: text } } });
  if (r.ok) return true;
  // 있는 것을 바꾸려는 것으로 보고 규칙이 막기도 한다
  if (r.status === 409 || (r.status === 403 && (await look(id)) !== null)) return false;
  throw new RelayError();
}
