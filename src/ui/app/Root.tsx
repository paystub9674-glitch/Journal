/* 로그인 화면과 Journal 가운데 무엇을 보일지 */
import { useState, useEffect, useRef } from 'react';
import { Broken } from '../Broken';
import { readIn } from '../../core/address';
import { inMemory } from '../../core/db';
import { SOLO } from '../../core/lock';
import { isNative } from '../../core/native';
import { useStore, setPairHandler } from '../../core/store';
import { setBars } from '../bars';
import { LetIn } from '../LetIn';
import { RoomLine, RoomOver, useOver } from '../Room';
import { OpenApp, SignIn } from '../SignIn';
import { Journal } from './Journal';
import { Toasts } from './Toasts';

/** 처음 여는 기기면 로그인 화면을, 아니면 Journal을 보인다 */
export function App() {
  const theme = useStore((s) => s.settings.theme);
  const ready = useStore((s) => s.ready);
  const broken = useStore((s) => s.broken);
  const auth = useStore((s) => !!s.auth);
  const used = useStore((s) => s.notes.length > 0);
  /** 로그인하는 중이라 아직 복구 열쇠를 받지 못했거나, 받아야 하는지 모른다 */
  const half = useStore((s) => s.safe.guest && !!s.auth && (!!s.safe.need || (s.sync.status === 'busy' && !s.first && !s.notes.length)));
  // 8.7까지는 로그인하지 않고도 쓸 수 있었다. 그렇게 쓰던 기기는 그대로 둔다
  const [solo] = useState(() => !!localStorage.getItem(SOLO));
  /** 휴대폰의 카메라로 찍은 QR의 주소를 브라우저가 열었다 */
  const [ask, setAsk] = useState(readIn);
  /** 휴대폰의 카메라로 찍은 다른 기기의 로그인 QR */
  const [asker, setAsker] = useState<string | null>(null);
  useEffect(() => { setPairHandler(setAsker); }, []);
  useEffect(() => {
    const f = () => setAsk(readIn());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const f = () => {
      const look = theme !== 'system' ? theme : dark.matches ? 'dark' : 'light';
      document.documentElement.dataset.theme = look;
      // 잠금 화면은 설정을 읽기 전에 나오므로 따로 적어 둔다
      if (!isNative && !inMemory()) localStorage.setItem('look', look);
      setBars(look);
    };
    f();
    dark.addEventListener('change', f);
    return () => dark.removeEventListener('change', f);
  }, [theme]);
  // 한 번 Journal을 보인 뒤에는, 마지막 메모를 지우거나 설정에서 로그인해도 로그인 화면으로 돌아가지 않는다
  const inside = useRef(false);
  if (solo || used || (auth && !half)) inside.current = true;
  /** 1차 로그인한 화면의 시간이 끝났다 */
  const over = useOver();
  // 앱을 알림이나 위젯에서 열었을 때 그 일을 놓치지 않게 휴대폰에서는 먼저 Journal을 그린다
  const page = broken ? <Broken {...broken} />
    : over ? <RoomOver />
    : ask ? <OpenApp ask={ask} close={() => setAsk(null)} />
    : inside.current || (isNative && !ready) ? <Journal asker={asker} answered={() => setAsker(null)} />
    : ready && <SignIn />;
  return <>{page}{asker && ready && !inside.current && <LetIn text={asker} close={() => setAsker(null)} />}{!over && <RoomLine />}<Toasts key={over ? 'over' : 'in'} /></>;
}
