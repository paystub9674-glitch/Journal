import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Download, FileText, PenLine, X } from 'lucide-react';
import { createContext, useContext } from 'react';
import type { Attachment } from '../core/model';
import { openAttachment, useAttachmentUrl } from '../ui/files';

export interface EditorCtx {
  attachments: Attachment[];
  editDrawing: (pos: number, strokesId: string) => void;
  zoom: (a: Attachment) => void;
}
export const EditorContext = createContext<EditorCtx>({ attachments: [], editDrawing: () => {}, zoom: () => {} });

export function PhotoView({ node, deleteNode, getPos, selected, editor }: NodeViewProps) {
  const ctx = useContext(EditorContext);
  const a = ctx.attachments.find((x) => x.id === node.attrs.attId);
  const { url, error } = useAttachmentUrl(a);
  const strokesId: string | null = node.attrs.strokesId;
  return (
    <NodeViewWrapper className={`photo${selected ? ' selected' : ''}`} data-drag-handle>
      {url ? (
        <img src={url} alt={strokesId ? '그림' : (a?.name ?? '사진')} onClick={() => a && ctx.zoom(a)} />
      ) : (
        <div className="photo-wait">{error ?? '사진을 불러오는 중…'}</div>
      )}
      {editor.isEditable && (
        <div className="photo-tools" contentEditable={false}>
          {strokesId && (
            <button type="button" onClick={() => ctx.editDrawing(getPos() ?? 0, strokesId)} aria-label="그림 고치기" title="그림 고치기">
              <PenLine size={16} />
            </button>
          )}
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

export function FileChipView({ node, deleteNode, selected, editor }: NodeViewProps) {
  const ctx = useContext(EditorContext);
  const a = ctx.attachments.find((x) => x.id === node.attrs.attId);
  return (
    <NodeViewWrapper className={`file-chip${selected ? ' selected' : ''}`} data-drag-handle>
      <FileText size={18} />
      <span className="file-name">{a?.name ?? node.attrs.name}</span>
      {a && <span className="file-size">{fileSize(a.size)}</span>}
      {a && (
        <button type="button" onClick={() => void openAttachment(a)} aria-label="파일 열기" title="파일 열기">
          <Download size={16} />
        </button>
      )}
      {editor.isEditable && (
        <button type="button" onClick={deleteNode} aria-label="빼기" title="빼기">
          <X size={16} />
        </button>
      )}
    </NodeViewWrapper>
  );
}
