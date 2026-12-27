/* 메모마다 있는 주소 */
import { useState, useEffect } from 'react';
import { readAddress, showAddress, noteAt, forgetWanted } from '../../core/address';
import { toast, type State } from '../../core/store';

/**
 * 주소창의 주소와 열어 둔 메모를 맞춘다. 주소로 찾아온 메모를 아직 열지 못했으면 그 주소를 그대로 둔다.
 * @param facing 마지막으로 만진 메모
 * @param link 메모에 적힌 메모 주소를 눌렀을 때 여는 방법
 * @param open 주소로 찾아왔을 때 여는 방법
 */
export function useAddress(facing: string | null, { shown: notes, ready, auth, sync, first }: State, link: { current: (id: string) => void }, open: (id: string) => void) {
  const [want, setWant] = useState(readAddress);
  useEffect(() => { if (!want) showAddress(facing); }, [facing, want]);
  useEffect(() => {
    const come = () => setWant(readAddress());
    // 메모에 적힌 메모 주소는 새 탭이 아니라 이 화면에서 연다
    const follow = (e: MouseEvent) => {
      const id = noteAt((e.target as Element).closest?.<HTMLAnchorElement>('a[href]')?.href ?? '');
      if (!id || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      link.current(id);
    };
    window.addEventListener('hashchange', come);
    window.addEventListener('click', follow, true);
    return () => { window.removeEventListener('hashchange', come); window.removeEventListener('click', follow, true); };
  }, [link]);
  const settled = sync.status !== 'busy' && !first;
  useEffect(() => {
    if (!want || !ready) return;
    const done = () => { forgetWanted(); setWant(null); };
    if (notes.some((n) => n.id === want)) {
      open(want);
      return done();
    }
    // 드롭박스에 연결하기 전이면 연결할 때까지 기다린다. 다른 기기에서 방금 쓴 메모일 수 있어 동기화가 끝난 뒤에 판단한다.
    if (!auth) return toast('드롭박스에 로그인하면 이 주소의 메모를 엽니다');
    if (settled && sync.at) {
      done();
      toast('이 주소의 메모가 없습니다. 완전히 지운 메모일 수 있습니다');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, ready, auth, settled, sync.at, notes]);
}
