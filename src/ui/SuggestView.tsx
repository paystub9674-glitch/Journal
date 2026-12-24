import { CalendarPlus, FolderInput, Link2, Lightbulb } from 'lucide-react';
import { useMemo } from 'react';
import type { JSONContent } from '@tiptap/core';
import { nameOf } from '../core/calendar';
import { dayOf } from '../core/dates';
import { docText } from '../core/model';
import { addNote, answer, ensureFolder, linkNotes, moveToFolder, toast, useStore } from '../core/store';
import { openSuggestions, readSuggestions, type Suggestion, type SuggestKind } from '../core/suggest';
import { isPending } from '../core/wiki';
import { takeTodo } from './CalendarView';
import { TidyBar } from './Wiki';

const KIND: Record<SuggestKind, { name: string; icon: typeof Link2 }> = {
  todo: { name: '할 일', icon: CalendarPlus },
  link: { name: '서로 이어진 메모', icon: Link2 },
  pattern: { name: '되풀이되는 일', icon: Lightbulb },
  move: { name: '폴더 정리', icon: FolderInput }
};
const ORDER: SuggestKind[] = ['todo', 'pattern', 'link', 'move'];

export function useSuggestions(): Suggestion[] {
  const files = useStore((s) => s.wiki.files);
  const notes = useStore((s) => s.notes);
  const meta = useStore((s) => s.meta);
  return useMemo(() => openSuggestions(readSuggestions(files, notes).items, notes, meta), [files, notes, meta]);
}

export function SuggestView({ openNote, openSettings }: { openNote: (id: string) => void; openSettings: () => void }) {
  const all = useSuggestions();
  const notes = useStore((s) => s.notes);
  const files = useStore((s) => s.wiki.files);
  const found = useStore((s) => s.wiki.found);
  const waiting = files.filter((f) => isPending(f.path)).length;

  const accept = async (s: Suggestion) => {
    if (s.kind === 'todo') return takeTodo({ note: { id: s.notes[0] }, suggestion: s });
    if (s.kind === 'link') {
      await linkNotes(s.notes);
      toast('메모를 서로 이었습니다. 메모를 열면 아래에 나옵니다');
    } else if (s.kind === 'move') await moveToFolder(s.notes, await ensureFolder(s.folder!));
    else {
      const p = (t: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
      const content: JSONContent = { type: 'doc', content: [p(s.text || s.title)] };
      const n = await addNote({ title: s.title, content, text: docText(content), related: s.notes });
      await linkNotes([n.id, ...s.notes]);
      toast('메모로 남겼습니다', { label: '열기', run: () => openNote(n.id) });
    }
    await answer(s.id);
  };
  const yes: Record<SuggestKind, string> = { todo: '캘린더에 올리기', link: '서로 잇기', pattern: '메모로 남기기', move: '옮기기' };
  return (
    <main className="main">
      <div className="list-pane">
        <div className="head"><h1>제안</h1><span className="count">{all.length || ''}</span></div>
        <div className="notes list suggest">
          {found && <TidyBar count={waiting} openSettings={openSettings} suggest />}
          {ORDER.map((k) => {
            const list = all.filter((s) => s.kind === k);
            const I = KIND[k].icon;
            return list.length > 0 && (
              <section key={k}>
                <h2><I size={15} /> {KIND[k].name} {list.length}</h2>
                {list.map((s) => (
                  <article key={s.id} className="suggestion">
                    {s.kind === 'todo' && <b>{dayOf(s.date!).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })}{s.time && ` ${s.time}`}</b>}
                    {s.kind === 'move' && <b>‘{s.folder!.replaceAll('/', ' / ')}’ 폴더로 옮기기</b>}
                    {s.title && <b>{s.title}</b>}
                    {s.text && <p>{s.text}</p>}
                    <div className="chips">
                      {s.notes.map((id) => {
                        const n = notes.find((x) => x.id === id);
                        return n && <button type="button" className="chip" key={id} onClick={() => openNote(id)}>{nameOf(n)}</button>;
                      })}
                    </div>
                    <div className="field-row end">
                      <button type="button" className="btn ghost quiet" onClick={() => void answer(s.id)}>{s.kind === 'pattern' ? '확인했음' : '아니요'}</button>
                      <button type="button" className="btn" onClick={() => void accept(s)}>{yes[s.kind]}</button>
                    </div>
                  </article>
                ))}
              </section>
            );
          })}
          {!all.length && <p className="empty">{found ? '새 제안이 없습니다. 정해 둔 때에 정리하면서 Claude가 메모 사이의 연관과 되풀이되는 일, 할 일을 찾아 여기에 올립니다' : '드롭박스의 업무위키에 연결하면 Claude가 메모를 정리하면서 찾은 제안이 여기에 올라옵니다'}</p>}
        </div>
      </div>
    </main>
  );
}
