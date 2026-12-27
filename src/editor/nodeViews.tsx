import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Download, FileText, PenLine, Ruler, X } from 'lucide-react';
import { createContext, useContext } from 'react';
import type { Attachment, Derived } from '../core/model';
import { sheetKind } from '../sheet/kind';
import { carryPress, prepare } from '../ui/carry';
import { clickSuppressed } from '../ui/dnd';
import { openAttachment, useAttachmentUrl } from '../ui/files';

export interface EditorCtx {
  noteId: string;
  attachments: Attachment[];
  derived: Record<string, Derived>;
  /** 고칠 수 없는 메모인지 */
  fixed: boolean;
  /** 1.0에서 그린 그림을 종이로 바꿔 연다 */
  editDrawing: (pos: number, strokesId: string) => void;
  open: (a: Attachment) => void;
}
export const EditorContext = createContext<EditorCtx>({ noteId: '', attachments: [], derived: {}, fixed: false, editDrawing: () => {}, open: () => {} });

/** 첨부를 끌어 다른 메모나 Drive로 옮기고, 마우스로는 바탕 화면에 저장할 수 있게 한다 */
const grip = (ctx: EditorCtx, a: Attachment | undefined, old = false) => ({
  'data-att': old ? undefined : a?.id,
  draggable: a && !old ? true : undefined,
  onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') void prepare(a); },
  onPointerLeave: () => prepare(),
  onPointerDown: (e: React.PointerEvent) => carryPress(e, a && !old && !ctx.fixed ? { noteId: ctx.noteId, a } : null)
});

export function PhotoView({ node, deleteNode, getPos, selected }: NodeViewProps) {
  const ctx = useContext(EditorContext);
  const a = ctx.attachments.find((x) => x.id === node.attrs.attId);
  const { url, error } = useAttachmentUrl(a);
  const strokesId: string | null = node.attrs.strokesId as string | null;
  // 사진 위에 쓴 것이 있으면 함께 그려 둔 그림을 보여 준다
  const inked = a?.ink ? ctx.derived[a.id]?.thumb : '';
  const open = () => clickSuppressed() ? undefined : (strokesId && !ctx.fixed ? ctx.editDrawing(getPos() ?? 0, strokesId) : a && ctx.open(a));
  return (
    <NodeViewWrapper className={`photo${selected ? ' selected' : ''}`} data-drag-handle {...grip(ctx, a, !!strokesId)}>
      {url ? (
        <img src={inked || url} alt={strokesId ? '그림' : (a?.name ?? '사진')} onClick={open} />
      ) : (
        <div className="photo-wait">{error ?? '사진을 불러오는 중…'}</div>
      )}
      {!ctx.fixed && (
        <div className="photo-tools" contentEditable={false}>
          <button type="button" onClick={open} aria-label={strokesId ? '그림 고치기' : '사진에 쓰기'} title={strokesId ? '그림 고치기' : '사진에 쓰기'}>
            <PenLine size={16} />
          </button>
          <button type="button" onClick={deleteNode} aria-label="빼기" title="빼기">
            <X size={16} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const fileSize = (n: number) =>
  n < 1024 ? `${n}B` : n < 1048576 ? `${Math.round(n / 1024)}KB` : `${(n / 1048576).toFixed(1)}MB`;

export function FileChipView({ node, deleteNode, selected }: NodeViewProps) {
  const ctx = useContext(EditorContext);
  const a = ctx.attachments.find((x) => x.id === node.attrs.attId);
  return (
    <NodeViewWrapper className={`file-chip${selected ? ' selected' : ''}`} data-drag-handle {...grip(ctx, a)}>
      <FileText size={18} />
      {a && sheetKind(a) ? (
        <button type="button" className="file-name wide" data-drag-ok onClick={() => ctx.open(a)}>{a.name}</button>
      ) : (
        <span className="file-name">{a?.name ?? node.attrs.name}</span>
      )}
      {a && <span className="file-size">{fileSize(a.size)}</span>}
      {a && (
        <button type="button" onClick={() => void openAttachment(a)} aria-label="파일 열기" title="파일 열기">
          <Download size={16} />
        </button>
      )}
      {!ctx.fixed && (
        <button type="button" onClick={deleteNode} aria-label="빼기" title="빼기">
          <X size={16} />
        </button>
      )}
    </NodeViewWrapper>
  );
}

export function SheetBox({ node, deleteNode, selected }: NodeViewProps) {
  const ctx = useContext(EditorContext);
  const a = ctx.attachments.find((x) => x.id === node.attrs.attId);
  const kind = a && sheetKind(a);
  const d = a && ctx.derived[a.id];
  const paper = kind === 'paper';
  const label = paper ? '스케치' : (a?.name ?? (node.attrs.name as string | undefined));
  return (
    <NodeViewWrapper className={`sheet-box${selected ? ' selected' : ''}`} data-drag-handle {...grip(ctx, a)}>
      <button type="button" className="sheet-open" data-drag-ok onClick={() => a && !clickSuppressed() && ctx.open(a)} aria-label={`${label} 열기`} disabled={!a}>
        {d?.thumb ? <img src={d.thumb} alt="" draggable={false} /> : (
          <span className="sheet-blank">
            {kind === 'dwg' || kind === 'dxf' ? <Ruler size={30} /> : paper ? <PenLine size={30} /> : <FileText size={30} />}
            {!a ? '첨부를 받는 중…' : a.enc ? '눌러서 열기' : d?.thumb === '' ? '미리보기를 만들지 못했습니다' : d?.later ? '미리보기를 받는 중…' : '미리보기를 만드는 중…'}
          </span>
        )}
      </button>
      <div className="sheet-foot" contentEditable={false}>
        <span className="file-name">{label}</span>
        {(d?.pages ?? 1) > 1 && <span className="file-size">{d!.pages}쪽</span>}
        {a && !paper && <span className="file-size">{fileSize(a.size)}</span>}
        <span className="grow" />
        {a && !paper && <button type="button" onClick={() => void openAttachment(a)} aria-label="원본 파일 저장" title="원본 파일 저장"><Download size={16} /></button>}
        {!ctx.fixed && <button type="button" onClick={deleteNode} aria-label="빼기" title="빼기"><X size={16} /></button>}
      </div>
    </NodeViewWrapper>
  );
}
