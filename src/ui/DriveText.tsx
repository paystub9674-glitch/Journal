import { ArrowLeft, Copy, Download, MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { readText, writeText, type TextFile } from '../core/charset';
import { kvDrop, kvGet } from '../core/db';
import { putNow } from '../core/draft';
import { draftOf, isMarkdown, saveBeside, saveDrive, why, type DriveDraft, type DriveItem } from '../core/drive';
import { josa } from '../core/josa';
import { toast } from '../core/store';
import { AskSave } from './AskSave';
import { Markdown } from './Markdown';
import { PopButton } from './Popover';
import { isOffline } from '../core/net';

/** 드롭박스의 글 파일을 보고 고친다. 글자 방식과 줄 끝은 원래 파일의 것을 지킨다. */
export function DriveText({ item, blob, rev, fixed, close, download }: { item: DriveItem; blob: Blob; rev: string; /** 보기만 한다 */ fixed: boolean; close: () => void; download: () => void }) {
  const [file, setFile] = useState<{ text: string; rev: string } | null>(null);
  const [text, setText] = useState('');
  const [plain, setPlain] = useState(!isMarkdown(item.name));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useRef<Omit<TextFile, 'text'>>({ charset: 'utf-8', crlf: false });
  const key = draftOf(item.path);
  useEffect(() => {
    void (async () => {
      const got = readText(new Uint8Array(await blob.arrayBuffer()))!;
      const draft = fixed ? null : await kvGet<DriveDraft>(key);
      form.current = got;
      setFile({ text: got.text, rev });
      const kept = draft && draft.text !== got.text ? draft.text : null;
      setText(kept ?? got.text);
      if (kept === null) return;
      setPlain(true);
      toast(draft!.of === rev ? '저장하지 않고 닫힌 글을 되살렸습니다' : '저장하지 않고 닫힌 글을 되살렸습니다. 그 사이 드롭박스의 파일이 바뀌었으니 따로 저장하세요');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirty = !!file && text !== file.text;
  const edit = (v: string) => {
    setText(v);
    void putNow(key, { of: file!.rev, text: v } satisfies DriveDraft);
  };
  const save = async (beside: boolean, leave: boolean) => {
    if (busy || !file) return;
    setBusy(true);
    try {
      const { bytes, charset } = writeText({ ...form.current, text });
      const body = new Blob([bytes], { type: 'text/plain' });
      const r = beside ? { item: await saveBeside(item.path, body, '_고침'), beside: false } : await saveDrive(item.path, body, file.rev);
      const lost = charset !== form.current.charset ? '. 원래 글자 방식(CP949)에 없는 글자가 있어 UTF-8로 저장했습니다' : '';
      await kvDrop(key);
      toast((beside ? `‘${r.item.name}’${josa(r.item.name, '로')} 따로 저장했습니다` : r.beside ? `그 사이 다른 곳에서 파일이 바뀌어 ‘${r.item.name}’${josa(r.item.name, '로')} 따로 저장했습니다` : '드롭박스에 저장했습니다') + lost);
      if (leave || beside || r.beside) return close();
      form.current = { ...form.current, charset };
      setFile({ text, rev: r.item.rev });
      setAsking(false);
    } catch (e) {
      toast(isOffline(e) ? '인터넷에 연결되어 있어야 저장할 수 있습니다. 쓴 것은 이 기기에 남아 있습니다' : why(e));
    } finally {
      setBusy(false);
    }
  };
  const leave = () => {
    if (dirty) return setAsking(true);
    void kvDrop(key);
    close();
  };
  const latest = useRef(save);
  latest.current = save;
  const can = useRef(false);
  can.current = dirty && !fixed;
  useEffect(() => {
    // 앱의 단축키는 뒤에 있는 메모의 것이므로 여기까지 온 것은 넘기지 않는다
    const f = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.code !== 'KeyS') return;
      e.preventDefault();
      e.stopPropagation();
      if (can.current) void latest.current(false, false);
    };
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, []);

  return (
    <div className="sheet drive-text" role="dialog" aria-label={`${item.name} 보기`}>
      <div className="sheet-bar">
        <button type="button" className="icon" onClick={leave} aria-label="닫기" title="닫기"><ArrowLeft size={20} /></button>
        <b className="sheet-name"><span>{item.name}</span></b>
        <div className="sheet-side">
          {isMarkdown(item.name) && !fixed && <button type="button" className="btn ghost" onClick={() => setPlain(!plain)}>{plain ? '보기' : '고치기'}</button>}
          {!fixed && plain && <button type="button" className="btn" disabled={!dirty || busy} onClick={() => void save(false, false)} title="저장 (Ctrl+S)">{busy ? '저장하는 중…' : '저장'}</button>}
          <PopButton label="더 보기" icon={<MoreHorizontal size={20} />}>
            {(shut) => (
              <div className="menu">
                {!fixed && dirty && <button type="button" className="menu-item" onClick={() => { shut(); void save(true, true); }}><Copy size={17} /> 원본을 두고 따로 저장</button>}
                <button type="button" className="menu-item" onClick={() => { shut(); void navigator.clipboard.writeText(text).then(() => toast('글을 복사했습니다')); }}><Copy size={17} /> 글 모두 복사</button>
                <button type="button" className="menu-item" onClick={() => { shut(); download(); }}><Download size={17} /> 원본 파일 저장</button>
              </div>
            )}
          </PopButton>
        </div>
      </div>
      {!file ? <p className="board-note">여는 중…</p>
        : plain ? <textarea value={text} readOnly={fixed} onChange={(e) => edit(e.target.value)} aria-label="글 내용" spellCheck={false} autoComplete="off" autoCapitalize="off" />
        : <div className="doc-scroll"><Markdown text={text} /></div>}
      {asking && <AskSave name={item.name} busy={busy} save={(beside) => void save(beside, true)} close={() => setAsking(false)} drop={() => { void kvDrop(key); close(); }} />}
    </div>
  );
}
