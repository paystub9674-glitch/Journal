import { kvGet, kvUpdate } from './db';
import { DbxError, type Dropbox, type Entry } from './dropbox';
import type { Note } from './model';

/*
 * 찾기용 글자 모음(/Journal/index.json.gz).
 * 메모마다 제목과 본문의 글자, 분류만 추려 압축한 파일 하나다. 새 기기는 메모를 하나씩 받기 전에 이것부터 받아 목록을 보여 주고 찾는다.
 * 메모 파일에서 언제든 다시 만들 수 있으므로 조금 늦어도 된다. 다만 잠갔거나 완전히 지운 메모의 글은 바로 다음 동기화에서 뺀다.
 */
export const DIGEST = '/journal/index.json.gz';
/** 메모가 이보다 적으면 하나씩 받아도 빠르다 */
const FEW = 30;
/** 바뀐 메모가 이만큼 쌓이거나, 바뀐 채로 이만큼 지나면 다시 만든다 */
const MANY = 30;
const LONG = 12 * 3_600_000;

interface State {
  rev: string | null;
  /** 드롭박스에 올라온 때 */
  at: number;
  /** 그 뒤로 바뀐 메모의 수 */
  behind: number;
  /** 빼야 할 글이 들어 있다 */
  urgent: boolean;
}
const none: State = { rev: null, at: 0, behind: 0, urgent: false };
const load = async () => (await kvGet<State>('digest')) ?? none;
const edit = (p: (s: State) => Partial<State>) => kvUpdate<State>('digest', none, (s) => ({ ...s, ...p(s) }));

/** 본문의 서식, 그림, 암호문은 뺀다 */
const slim = (n: Note): Note => ({
  ...n,
  content: null,
  enc: null,
  record: undefined,
  asked: undefined,
  derived: n.derived && Object.fromEntries(Object.entries(n.derived).map(([id, { text, inkText, at }]) => [id, { text, inkText, at }])),
  web: n.web && Object.fromEntries(Object.entries(n.web).map(([url, { title, desc, site, text, at }]) => [url, { title, desc, site, text, at }]))
});
/** 카드에 보일 만큼만 글자를 문단으로 바꾼다 */
const plain = (text: string): Note['content'] =>
  ({ type: 'doc', content: text.split('\n').slice(0, 24).map((t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t.slice(0, 600) }] } : {}) })) });

const through = (b: Blob, t: CompressionStream | DecompressionStream) => new Response(b.stream().pipeThrough(t)).blob();
export const pack = (notes: Note[]) => through(new Blob([JSON.stringify({ v: 1, notes: notes.map(slim) })]), new CompressionStream('gzip'));
export async function unpack(b: Blob): Promise<Note[]> {
  const { v, notes } = JSON.parse(await (await through(b, new DecompressionStream('gzip'))).text()) as { v: number; notes: Note[] };
  return v === 1 ? notes.map((n) => ({ ...n, content: n.locked ? null : plain(n.text) })) : [];
}

/** 받은 목록에서 다른 기기가 새로 만든 것을 알아차린다. @returns 지금 있는 것이 올라온 때 */
export async function seeDigest(e: Entry | undefined, whole: boolean): Promise<number> {
  const was = await load();
  if (e?.['.tag'] === 'file') {
    if (e.rev !== was.rev) await edit(() => ({ rev: e.rev!, at: Date.parse(e.server_modified ?? '') || 0, behind: 0 }));
  } else if (e || whole) await edit(() => ({ rev: null, at: 0 }));
  return (await load()).at;
}
export const fallBehind = (n: number) => edit((s) => ({ behind: s.behind + n }));
/** 잠갔거나 완전히 지운 메모가 있다. 올리기 전에 적어 두어 도중에 꺼져도 잊지 않는다. */
export const mustRedo = () => edit(() => ({ urgent: true }));

/** 메모를 모두 받고 올린 뒤에 부른다 */
export async function keepDigest(dbx: Dropbox, notes: Note[]): Promise<void> {
  const s = await load();
  if (s.rev ? !s.urgent && s.behind < MANY && !(s.behind && Date.now() - s.at > LONG) : notes.length < FEW) return;
  try {
    const e = await dbx.put(DIGEST, await pack(notes), { mode: s.rev ? { '.tag': 'update', update: s.rev } : 'add' });
    await edit(() => ({ rev: e.rev!, at: Date.parse(e.server_modified ?? '') || Date.now(), behind: 0, urgent: false }));
  } catch (e) {
    if (!(e instanceof DbxError && e.conflict)) throw e;
    // 그 사이 다른 기기가 만들었다. 그 기기가 고친 메모까지 받은 다음 동기화에서 다시 한다.
    if (!s.rev) {
      const { rev } = await dbx.download(DIGEST);
      await edit(() => ({ rev }));
    }
  }
}
