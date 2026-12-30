import type { JSONContent } from '@tiptap/core';
import { nameOf } from '../core/calendar';
import { cleanName, uploadDrive } from '../core/drive';
import { josa } from '../core/josa';
import { PAPER, type Attachment, type Note } from '../core/model';
import { getState, giveAttachment, hasFile, hovers, readAttachment, readSecret, setContent, toast } from '../core/store';
import { editors } from '../editor/current';
import { deriveAll, loadInk } from '../sheet/derive';
import { isSheet, sheetKind } from '../sheet/kind';
import { openSource } from '../sheet/source';
import { holding, pressStart, putDrag } from './dnd';
import { attItem, shelve } from './shelf';
import { quietly, tell } from '../core/errors';

/*
 * 메모에 붙인 사진과 파일을 끌어 다른 메모나 Drive로 옮기고 바탕 화면에 저장하는 것, 바깥에서 끌어 온 파일을 받는 것.
 * 마우스로 끄는 것은 브라우저의 끌어 놓기(HTML5)라야 창 밖과 주고받을 수 있다. 손가락과 펜으로는 dnd.ts의 것을 쓴다.
 */
export interface Carry { noteId: string; a: Attachment }

/** 첨부를 본문에 놓을 때의 모양 */
export const nodeFor = (a: Attachment): JSONContent =>
  isSheet(a) ? { type: 'sheet', attrs: { attId: a.id, name: a.mime === PAPER ? '' : a.name } }
  : a.mime.startsWith('image/') ? { type: 'photo', attrs: { attId: a.id } }
  : { type: 'fileChip', attrs: { attId: a.id, name: a.name } };

const findNote = (id: string) => getState().notes.find((n) => n.id === id);
const short = (s: string) => (s.length > 24 ? `${s.slice(0, 23)}…` : s);
const labelOf = (c: Carry) => (c.a.mime === PAPER ? '스케치' : c.a.name);

/* ---------- 옮기기 ---------- */
export async function bodyOf(n: Note): Promise<JSONContent[]> {
  const doc = n.locked ? (await readSecret(n))?.content : n.content;
  const list = [...(doc?.content ?? [])];
  while (list.length && list.at(-1)!.type === 'paragraph' && !list.at(-1)!.content?.length) list.pop();
  return list;
}

export function whyNot(to: Note | undefined): string {
  return !to ? '메모를 찾지 못했습니다'
    : to.trashed ? 'Deleted에 있는 메모에는 넣을 수 없습니다'
    : to.readOnly ? '읽기 모드인 메모에는 넣을 수 없습니다'
    : to.ledger ? '가계부에는 넣을 수 없습니다'
    : to.locked && !getState().unlocked ? '잠겨진 메모입니다. 먼저 잠금을 풀어 주세요'
    : '';
}

/** 메모에서 첨부를 뺀다. 그 메모의 이전 버전에는 남는다. */
async function takeOff({ noteId, a }: Carry) {
  if (await editors.get(noteId)?.drop(a.id)) return;
  const n = findNote(noteId);
  if (!n) return;
  const without = (x: JSONContent): JSONContent => (x.content ? { ...x, content: x.content.filter((y) => y.attrs?.attId !== a.id).map(without) } : x);
  await setContent(noteId, without({ type: 'doc', content: await bodyOf(n) }));
}

/** 메모에 덩어리 하나를 넣는다. 열려 있는 메모면 놓은 자리에, 아니면 맨 아래에 넣는다. */
export async function putNode(toId: string, node: JSONContent, at?: { x: number; y: number }) {
  if (!(await editors.get(toId)?.place(node, at))) await setContent(toId, { type: 'doc', content: [...(await bodyOf(findNote(toId)!)), node, { type: 'paragraph' }] });
}

/** 다른 메모로 옮긴다. copy면 원래 메모에도 그대로 둔다. */
export async function toNote(c: Carry, toId: string, at?: { x: number; y: number }, copy = false) {
  const no = whyNot(findNote(toId));
  if (no) throw new Error(no);
  await editors.get(c.noteId)?.flush();
  const b = await giveAttachment(c.noteId, c.a.id, toId);
  await putNode(toId, nodeFor(b), at);
  // 새 자리에 다 넣은 다음에 뺀다. 도중에 끊겨도 잃지 않는다.
  if (!copy) await takeOff(c);
  void deriveAll();
}

/** 드롭박스에 올릴 파일. 필기한 PDF는 다시 고칠 수 있게 필기를 PDF 안에 넣고, 그럴 수 없는 필기는 PDF를 따로 만든다. */
export const safeName = (s: string) => { try { return cleanName(s); } catch { return cleanName(s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[\s.]+$/, '') || '파일'); } };
export async function filesFor({ noteId, a }: Carry): Promise<{ files: File[]; whole: boolean }> {
  const name = safeName;
  const kind = sheetKind(a);
  const raw = a.mime === PAPER ? null : await readAttachment(a);
  const same = raw && new File([raw], name(a.name), { type: a.mime });
  if (!kind || (same && !a.ink)) return { files: [same!], whole: true };
  const ink = await loadInk(a);
  const src = await openSource(kind, raw, ink);
  try {
    if (kind === 'pdf') {
      const { layInk } = await import('../sheet/inkpdf');
      const laid = await layInk(raw!, ink, src.pages.length).catch(() => null);
      if (laid) return { files: [new File([laid], name(a.name), { type: 'application/pdf' })], whole: true };
    }
    const { exportPdf } = await import('../sheet/export');
    const title = same ? `${a.name.replace(/\.[^.]+$/, '')}_필기` : `${nameOf(findNote(noteId)!).slice(0, 60)} ${kind === 'paper' ? '스케치' : '필기'}`;
    return { files: [...(same ? [same] : []), new File([await exportPdf(src, raw, ink, nameOf(findNote(noteId)!))], name(`${title}.pdf`), { type: 'application/pdf' })], whole: false };
  } finally {
    src.close();
  }
}

/** copy면 메모에도 그대로 둔다. @returns 올렸는지 */
export async function toDrive(c: Carry, dir: string, copy = false): Promise<boolean> {
  const what = `‘${short(labelOf(c))}’`;
  const where = `Drive의 ‘${dir ? dir.slice(dir.lastIndexOf('/') + 1) : 'Drive'}’`;
  try {
    toast(`${what}${josa(labelOf(c), '을')} 올리는 중입니다`);
    await editors.get(c.noteId)?.flush();
    // 끄는 사이에 필기를 더했을 수 있다
    const a = findNote(c.noteId)?.attachments.find((x) => x.id === c.a.id) ?? c.a;
    const { files, whole } = await filesFor({ ...c, a });
    for (const f of files) await uploadDrive(dir, f);
    if (whole && !copy) await takeOff(c);
    toast(copy ? `${what}${josa(labelOf(c), '을')} ${where} 폴더에 복사했습니다` : whole ? `${what}${josa(labelOf(c), '을')} ${where} 폴더로 옮겼습니다` : `${what}${josa(labelOf(c), '을')} ${where} 폴더에 올렸습니다. 필기는 다시 고칠 수 있게 메모에도 그대로 두었습니다`);
    return true;
  } catch (e) {
    toast(tell(e, '첨부를 Drive에 올리기', '인터넷에 연결되어 있지 않아 올리지 못했습니다'));
    return false;
  }
}

/** 화면에서 할 일. App이 정한다. */
export const hands = {
  open: (_id: string) => {},
  /** 드롭박스의 폴더를 고르게 한다. name이 있으면 그것을 옮긴다고, 없으면 what을 넣는다고 적는다 */
  pickDir: (_o: { name?: string; what?: string }, _done: (dir: string) => void) => {},
  /** 보고 있는 목록에 놓으면 들어갈 자리: folder:id, inbox, archive. 놓을 수 없는 목록이면 null */
  here: (): string | null => null,
  /** 끌던 채로 캘린더나 Drive를 연다 */
  visit: (_to: 'calendar' | 'drive') => {},
  /** 리마인더를 걸 때 알림을 허용했는지 본다 */
  bells: () => {},
  /** Drive의 목록을 새로 받는다 */
  drive: () => {},
  /** 바깥에서 온 파일을 새 메모로 받는다. folder가 undefined면 보고 있는 폴더 */
  files: (_files: File[], _folder?: string) => {},
  /** 새 메모로 받을 자리의 이름 */
  place: () => 'Inbox'
};

async function land(c: Carry, t: string, x: number, y: number) {
  if (t === 'shelf') return shelve([attItem(c)]);
  if (t === 'drive') return hands.pickDir({ name: labelOf(c) }, (dir) => void toDrive(c, dir).then(() => hands.drive()));
  const to = t.slice(5);
  try {
    await toNote(c, to, t.startsWith('body:') ? { x, y } : undefined);
    toast(`‘${short(labelOf(c))}’${josa(labelOf(c), '을')} ‘${short(nameOf(findNote(to)!))}’ 메모로 옮겼습니다`, { label: '열기', run: () => hands.open(to) });
  } catch (e) {
    toast(e instanceof Error ? e.message : '옮기지 못했습니다');
  }
}

/** 첨부를 놓을 수 있는 곳: 목록의 다른 메모, 옆에 열어 둔 메모의 본문, 왼쪽 메뉴의 Drive, 클립보드 */
function spotFor(noteId: string, x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  const row = el?.closest<HTMLElement>('.list-pane article[data-id]');
  if (row) return row.dataset.id === noteId ? null : `into:${row.dataset.id}`;
  const t = el?.closest<HTMLElement>('[data-drop]')?.dataset.drop;
  return t === 'drive' || t === 'shelf' || (t?.startsWith('body:') && t !== `body:${noteId}`) ? t : null;
}

/** 손가락과 펜으로 첨부를 길게 눌러 끈다 */
export function carryPress(e: React.PointerEvent, c: Carry | null) {
  if (!c || e.pointerType === 'mouse') return;
  pressStart(e, {
    kind: 'file', ids: () => [c.a.id], label: () => labelOf(c),
    where: (x, y) => spotFor(c.noteId, x, y),
    accepts: () => true,
    onDrop: (t, _ids, at) => void land(c, t, at.x, at.y)
  });
}

/* ---------- 바탕 화면으로 ---------- */
/** 끌기 시작할 때는 기다릴 틈이 없으므로 커서를 올렸을 때 미리 만들어 둔 주소. 크롬과 엣지만 이것을 파일로 받아 준다. */
const ready = new Map<string, string>();
/** 커서만 올려도 받아 둘 수 있는 크기. 더 큰 파일은 메모에서 한 번 열면 이 기기에 남는다. */
const FETCH_MAX = 30 * 1024 * 1024;
let hover: ReturnType<typeof setTimeout> | undefined;
export function prepare(a?: Attachment) {
  clearTimeout(hover);
  if (!a || a.mime === PAPER || ready.has(a.id) || (a.enc && !getState().unlocked)) return;
  hover = setTimeout(() => void fetchFor(a).catch(quietly('끌 파일 받아 두기')), 200);
}
/** @param asked 실제로 끌었다. 커서만 올렸을 때는 저절로 받는 기준에 맞는 것만 받는다 */
async function fetchFor(a: Attachment, asked = false) {
  // 처음 로그인해 글을 받는 동안에는 파일을 먼저 받지 않는다
  if (getState().first) return;
  if (!asked && !(await hasFile(a.id)) && (a.size > FETCH_MAX || !hovers(a))) return;
  const blob = await readAttachment(a).catch(() => null);
  if (!blob || ready.has(a.id)) return;
  ready.set(a.id, URL.createObjectURL(blob));
  for (const [id, url] of ready) {
    if (ready.size <= 4) break;
    ready.delete(id);
    URL.revokeObjectURL(url);
  }
}

/* ---------- 바깥에서 온 파일 ---------- */
/** 폴더는 브라우저가 파일로 주지 않으므로 뺀다 */
export function filesIn(d: DataTransfer): File[] {
  const dirs = new Set([...d.items].flatMap((x) => { const e = x.kind === 'file' ? x.webkitGetAsEntry?.() : null; return e?.isDirectory ? [e.name] : []; }));
  const list = [...d.files].filter((f) => !dirs.has(f.name));
  if (dirs.size) toast('폴더는 넣을 수 없습니다. 안의 파일을 골라 끌어 놓으세요');
  return list;
}

/** 놓을 자리와 그 테두리. null이면 받지 않는 곳, undefined면 그 화면이 스스로 받는다 */
function outsideAt(x: number, y: number): { over: string; el: Element; text: string } | null | undefined {
  const at = document.elementFromPoint(x, y);
  if (at?.closest('.main.drive') && !at.closest('.modal')) return undefined;
  const ed = at?.closest<HTMLElement>('.editor[data-note], .bar-note');
  const id = ed?.dataset.note ?? (ed && document.querySelector<HTMLElement>('.editor[data-note]')?.dataset.note);
  if (id) {
    const no = whyNot(findNote(id));
    const el = document.querySelector(`.editor[data-note="${CSS.escape(id)}"]`)!;
    return { over: no ? '' : `attach:${id}`, el, text: no || '놓으면 이 메모에 붙입니다' };
  }
  if (document.querySelector('.modal, .settings, .sheet, .versions, .pageview')) return null;
  const row = at?.closest<HTMLElement>('[data-drop^="folder:"]');
  const folder = row?.dataset.drop!.slice(7);
  const name = getState().meta.folders.find((f) => f.id === folder)?.name;
  const el = row ?? document.querySelector('.list-pane') ?? document.querySelector('.main');
  return el && { over: `new:${folder ?? ''}`, el, text: `놓으면 ‘${name ?? hands.place()}’에 새 메모로 넣습니다` };
}

export function installCarry() {
  let mine: Carry | null = null;
  let outside = false;
  /** 파일을 아직 받지 못한 채 끌고 있다. 창 밖으로 나가면 true */
  let late: boolean | null = null;
  let wants: Attachment | null = null;
  const end = () => {
    if (mine || outside) putDrag(null);
    mine = null;
    outside = false;
  };
  const fromOutside = (e: DragEvent) => !mine && !!e.dataTransfer?.types.includes('Files');

  // 손가락으로 길게 눌러 끄는 중에 브라우저의 끌기가 끼어들지 않게 한다
  window.addEventListener('dragstart', (e) => { if (holding()) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  window.addEventListener('dragstart', (e) => {
    const el = (e.target as Element).closest?.<HTMLElement>('[data-att]');
    const box = el?.closest<HTMLElement>('.editor[data-note]');
    const n = box && findNote(box.dataset.note!);
    const a = n?.attachments.find((x) => x.id === el!.dataset.att);
    if (!n || !a || e.defaultPrevented) return;
    const url = ready.get(a.id);
    late = url || a.mime === PAPER ? null : false;
    wants = a;
    if (url) e.dataTransfer?.setData('DownloadURL', `${a.mime || 'application/octet-stream'}:${a.name.replace(/[\\/:*?"<>|]/g, '_')}:${url}`);
    if (!n.readOnly && !n.trashed) mine = { noteId: n.id, a };
  });
  window.addEventListener('dragover', (e) => {
    const { clientX: x, clientY: y } = e;
    if (late) late = false;
    if (mine) {
      const over = spotFor(mine.noteId, x, y);
      putDrag({ kind: 'file', ids: [mine.a.id], label: labelOf(mine), x, y, over, native: true });
      if (!over) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer!.dropEffect = 'move';
      return;
    }
    if (!fromOutside(e)) return;
    const t = outsideAt(x, y);
    if (t === undefined) return end();
    e.preventDefault();
    outside = true;
    e.dataTransfer!.dropEffect = t?.over ? 'copy' : 'none';
    const b = t?.el.getBoundingClientRect();
    putDrag(t && b ? { kind: 'outside', ids: [], label: t.text, x, y, over: t.over || null, native: true, box: { left: b.left, top: b.top, width: b.width, height: b.height } } : null);
  }, true);
  window.addEventListener('drop', (e) => {
    const { clientX: x, clientY: y } = e;
    if (mine) {
      const c = mine;
      const t = spotFor(c.noteId, x, y);
      end();
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      // 편집기가 끌기를 마무리한 다음에 옮긴다
      setTimeout(() => void land(c, t, x, y), 80);
      return;
    }
    if (!fromOutside(e)) return;
    const t = outsideAt(x, y);
    end();
    if (t === undefined) return;
    e.preventDefault();
    if (!t?.over) return;
    // 본문 위에 놓으면 편집기가 놓은 자리에 넣는다
    if (t.over.startsWith('attach:') && (e.target as Element).closest?.('.ProseMirror')) return;
    e.stopPropagation();
    const files = filesIn(e.dataTransfer!);
    if (!files.length) return;
    if (t.over.startsWith('attach:')) void editors.get(t.over.slice(7))?.files(files);
    else hands.files(files, t.over.slice(4) || undefined);
  }, true);
  window.addEventListener('dragend', () => {
    if (late) {
      toast('파일을 아직 받지 못해 바탕 화면에 저장하지 못했습니다. 지금 받으니 잠시 뒤 다시 끌어 주세요');
      if (wants) void fetchFor(wants, true).catch(quietly('끌 파일 받아 두기'));
    }
    late = null;
    end();
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget) return;
    if (late === false) late = true;
    if (mine) putDrag(null); else end();
  });
  // 끌던 것이 화면에서 사라지면 끝났다는 신호가 오지 않는다. 커서가 다시 움직이면 끝난 것이다.
  window.addEventListener('pointermove', () => { if (mine || outside) end(); });
}
