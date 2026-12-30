import { BellPlus, FolderInput, Link2, Lightbulb, MessageCircleQuestion } from 'lucide-react';
import { useMemo } from 'react';
import type { JSONContent } from '@tiptap/core';
import { morningOf, onceAt } from '../core/bells';
import { nameOf } from '../core/calendar';
import { dayOf } from '../core/dates';
import { markdownDoc } from '../core/fromMarkdown';
import { docText, type Asked, type Note } from '../core/model';
import { acceptAsked, addNote, answer, askedList, clearAsked, denyAsked, ensureFolder, isLight, linkNotes, moveToFolder, setReminder, toast, undoAsked, useStore } from '../core/store';
import { openSuggestions, readSuggestions, type Suggestion, type SuggestKind } from '../core/suggest';
import { isPending } from '../core/wiki';
import { formatWhen } from '../core/reminders';
import { ensureNotifications } from './notify';
import { TidyBar } from './Wiki';

const KIND: Record<SuggestKind, { name: string; icon: typeof Link2 }> = {
  bell: { name: '리마인더', icon: BellPlus },
  link: { name: '서로 이어진 메모', icon: Link2 },
  pattern: { name: '되풀이되는 일', icon: Lightbulb },
  move: { name: '폴더 정리', icon: FolderInput }
};
const ORDER: SuggestKind[] = ['bell', 'pattern', 'link', 'move'];

export function useSuggestions(): Suggestion[] {
  const files = useStore((s) => s.wiki.files);
  const notes = useStore((s) => s.shown);
  const meta = useStore((s) => s.meta);
  return useMemo(() => openSuggestions(readSuggestions(files, notes).items, notes, meta), [files, notes, meta]);
}

/** AI에게 시킨 일. 있던 메모를 바꾸는 것은 여기에서 확인해야 바뀐다. */
function AskedCard({ note, a, openNote }: { note: Note; a: Asked; openNote: (id: string) => void }) {
  const w = a.want;
  const body = w?.body === undefined ? '' : docText(markdownDoc(w.body));
  const yes = w?.trash ? '지우기' : w?.append ? '덧붙이기' : w?.folder ? '옮기기' : w?.archive ? '보관하기' : w?.bell ? (w.bell.at ? '알림 맞추기' : '알림 끄기') : w?.ledger ? '가계부에 적기' : '바꾸기';
  return (
    <article className="suggestion asked" data-id={note.id}>
      <b>{a.what}</b>
      {a.why && <p className="dim">{a.why}</p>}
      <div className="chips"><button type="button" className="chip" onClick={() => openNote(note.id)}>{nameOf(note)}</button></div>
      {w && (w.title !== undefined || w.body !== undefined) && (
        <div className="compare">
          {w.title !== undefined && w.title !== note.title && <><div><h3>지금 제목</h3><p>{note.title || '(없음)'}</p></div><div><h3>바꿀 제목</h3><p>{w.title}</p></div></>}
          {w.body !== undefined && (w.append ? <div className="whole"><h3>뒤에 덧붙일 글</h3><p>{body}</p></div> : <><div><h3>지금 글</h3><p>{note.text || '(없음)'}</p></div><div><h3>바꿀 글</h3><p>{body || '(없음)'}</p></div></>)}
        </div>
      )}
      <div className="field-row end">
        {w ? (
          <>
            <button type="button" className="btn ghost quiet" onClick={() => void denyAsked(note.id, a.id)}>{w.ledger ? '적지 않기' : '그대로 두기'}</button>
            <button type="button" className={w.trash ? 'btn danger' : 'btn'} onClick={() => void acceptAsked(note.id, a.id).catch((e: Error) => toast(e.message))}>{yes}</button>
          </>
        ) : (
          <>
            {a.undo && <button type="button" className="btn ghost" onClick={() => void undoAsked(note.id, a.id).then(() => toast('되돌렸습니다'))}>되돌리기</button>}
            <button type="button" className="btn ghost quiet" onClick={() => void clearAsked(note.id, a.id)}>확인</button>
          </>
        )}
      </div>
    </article>
  );
}

export function SuggestView({ openNote, openSettings }: { openNote: (id: string) => void; openSettings: () => void }) {
  const all = useSuggestions();
  const notes = useStore((s) => s.shown);
  const files = useStore((s) => s.wiki.files);
  const found = useStore((s) => s.wiki.found);
  const waiting = files.filter((f) => isPending(f.path)).length;
  const asked = useMemo(() => askedList(notes), [notes]);
  const want = asked.filter((x) => x.a.want);
  const did = asked.filter((x) => !x.a.want);
  const light = want.filter((x) => isLight(x.a));
  const allLight = async () => {
    let n = 0;
    try {
      for (const x of light) { await acceptAsked(x.note.id, x.a.id, true); n++; }
      toast(`${n}건을 받아들였습니다`);
    } catch (e) {
      toast(`${n}건을 받아들이고 멈췄습니다. ${(e as Error).message}`);
    }
  };

  const accept = async (s: Suggestion) => {
    if (s.kind === 'bell') {
      const at = morningOf(s.date!, s.time);
      if (at === null) return toast('이미 지난 때라 리마인더를 걸지 않았습니다');
      await setReminder(s.notes[0], onceAt(at));
      void ensureNotifications();
      toast(`${formatWhen(at)}에 리마인더를 걸었습니다`);
    } else if (s.kind === 'link') {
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
  const yes: Record<SuggestKind, string> = { bell: '리마인더 걸기', link: '서로 잇기', pattern: '메모로 남기기', move: '옮기기' };
  return (
    <main className="main suggest">
      <div className="list-pane">
        <div className="head"><h1>Proposal</h1><span className="count">{all.length + want.length || ''}</span></div>
        <div className="notes list suggest">
          {want.length > 0 && <section><h2><MessageCircleQuestion size={15} /> AI가 바꾸려는 것 {want.length}</h2>{light.length > 1 && <div className="field-row"><button type="button" className="btn ghost" onClick={() => void allLight()}>글을 고치거나 지우지 않는 {light.length}건 모두 받아들이기</button></div>}{want.map((x) => <AskedCard key={x.a.id} {...x} openNote={openNote} />)}</section>}
          {did.length > 0 && <section><h2><MessageCircleQuestion size={15} /> AI가 한 일 {did.length}</h2>{did.map((x) => <AskedCard key={x.a.id} {...x} openNote={openNote} />)}</section>}
          {found && <TidyBar count={waiting} openSettings={openSettings} suggest />}
          {ORDER.map((k) => {
            const list = all.filter((s) => s.kind === k);
            const I = KIND[k].icon;
            return list.length > 0 && (
              <section key={k}>
                <h2><I size={15} /> {KIND[k].name} {list.length}</h2>
                {list.map((s) => (
                  <article key={s.id} className="suggestion">
                    {s.kind === 'bell' && <b>{dayOf(s.date!).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })}{s.time && ` ${s.time}`}</b>}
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
          {!all.length && !asked.length && <p className="empty">{found ? '새 제안이 없습니다. 정해 둔 때에 정리하면서 Claude가 메모 사이의 연관과 되풀이되는 일, 날짜가 정해진 일을 찾아 여기에 올립니다' : '드롭박스의 업무위키에 연결하면 Claude가 메모를 정리하면서 찾은 제안이 여기에 올라옵니다'}</p>}
        </div>
      </div>
    </main>
  );
}
