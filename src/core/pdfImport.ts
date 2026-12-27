import { allRecs, putFile } from './db';
import { newNote, type Attachment, type Note } from './model';
import { addFolder, addNotes, getState } from './store';

export const SAMSUNG = '삼성 노트';

export interface PdfImportResult {
  added: number;
  skipped: number;
  bad: string[];
}

/** 같은 파일을 두 번 골라도 겹치지 않도록 내용으로 id를 정한다 */
async function idOf(bytes: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return `sheet-${[...new Uint8Array(h).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** PDF 하나를 메모 하나로 만들어 '삼성 노트' 폴더에 넣는다. 제목은 파일 이름이다. */
export async function importPdfs(files: File[], onStep: (s: string) => void): Promise<PdfImportResult> {
  const res: PdfImportResult = { added: 0, skipped: 0, bad: [] };
  const have = new Set((await allRecs()).map((r) => r.id));
  const notes: Note[] = [];
  let folderId = getState().meta.folders.find((f) => f.name === SAMSUNG)?.id;
  for (const [i, f] of files.entries()) {
    onStep(`옮기는 중… ${i + 1} / ${files.length}`);
    // 고른 뒤에 지웠거나 클라우드에서 아직 받지 않은 파일은 읽히지 않는다
    const bytes = await f.arrayBuffer().catch(() => null);
    // 규격상 앞쪽 1024바이트 안에 표시가 있으면 PDF다
    if (!bytes || !new TextDecoder('latin1').decode(bytes.slice(0, 1024)).includes('%PDF-')) {
      res.bad.push(f.name);
      continue;
    }
    const id = await idOf(bytes);
    if (have.has(id)) {
      res.skipped++;
      continue;
    }
    have.add(id);
    folderId ??= await addFolder(SAMSUNG, null);
    const att: Attachment = { id: `${id}.pdf`, name: f.name, mime: 'application/pdf', size: bytes.byteLength };
    await putFile({ id: att.id, blob: new Blob([bytes], { type: att.mime }), uploaded: false });
    const at = f.lastModified || Date.now();
    notes.push(
      newNote({
        id,
        title: f.name.replace(/\.pdf$/i, '').trim(),
        content: { type: 'doc', content: [{ type: 'sheet', attrs: { attId: att.id, name: att.name } }, { type: 'paragraph' }] },
        text: att.name,
        folderId,
        attachments: [att],
        // 타자로 친 글자가 있어도 손글씨는 그림으로 들어 있으므로 휴대폰에서 한 번 더 읽는다
        derived: { [att.id]: { scan: true, at: Date.now() } },
        createdAt: at,
        editedAt: at
      })
    );
  }
  res.added = notes.length;
  if (notes.length) {
    onStep('저장하는 중…');
    await addNotes(notes);
  }
  return res;
}
