import { useEffect, useMemo, useState } from 'react';
import { kvGet, kvSet } from '../core/db';
import { nameOf, uploadDrive } from '../core/drive';
import { josa } from '../core/josa';
import { isNative } from '../core/native';
import { toast, useStore } from '../core/store';
import { saveBlob } from '../ui/files';
import { Backdrop } from '../ui/Modal';
import { MoveBox } from '../ui/MoveBox';
import { dimText } from './dims';
import { totals, type Clash } from './fit';
import type { InkDoc } from './ink';
import { checkCad, toDxf } from './todxf';

/** 지난번에 저장한 드롭박스 폴더. 기기마다 따로 기억한다. */
const DIR = 'cad:dir';

/** 어긋난 까닭을 풀어 적은 것 */
function reason(c: Clash): string {
  const [one, two] = totals(c);
  if (c.k === 'slant') return `비스듬한 벽의 길이가 이어진 치수와 ${dimText(c.gap)} mm 어긋납니다`;
  if (c.k === 'over') return c.gap ? `안에 적은 치수가 전체보다 ${dimText(c.gap)} mm 깁니다` : '이대로면 한 칸의 길이가 0이 됩니다';
  return `${c.one.length > 1 || c.two.length > 1 ? `더한 값 ${dimText(one)} ↔ ${dimText(two)}, ` : ''}${dimText(c.gap)} mm 어긋납니다`;
}

/** 맞지 않는 치수들. 숫자를 누르면 그 치수로 간다. */
const Clashes = ({ list, fix }: { list: readonly Clash[]; fix?: (id: string) => void }) => (
  <ul>
    {list.map((c) => (
      <li key={[...c.one, ...c.two].map((d) => d.id).join()}>
        <div className="cad-sum">
          {[c.one, c.two].map((l, side) => l.map((d, i) => (
            <span key={d.id}>{i ? <i>+</i> : side ? <i>↔</i> : null}<button type="button" className="btn ghost" disabled={!fix} onClick={() => fix?.(d.id)}>{dimText(d.v)}</button></span>
          )))}
        </div>
        <p>{reason(c)}</p>
      </li>
    ))}
  </ul>
);
/** 치수에 맞추려는데 치수가 서로 맞지 않을 때 */
export const ClashNote = ({ list, fix, close }: { list: readonly Clash[]; fix: (id: string) => void; close: () => void }) => (
  <Backdrop close={close}>
    <div className="ask-save cad-send" role="dialog" aria-label="맞지 않는 치수">
      <h2>맞지 않는 치수가 {list.length > 1 ? `${list.length}곳 ` : ''}있습니다</h2>
      <p className="dim">숫자를 누르면 그 자리로 가서 고칠 수 있습니다. 모두 맞아야 치수에 맞출 수 있습니다.</p>
      <Clashes list={list} fix={fix} />
      <button type="button" className="btn ghost" data-close onClick={close}>닫기</button>
    </div>
  </Backdrop>
);

/**
 * 스케치를 AutoCAD 파일로 보낸다. 치수가 서로 맞지 않으면 어디가 얼마나 어긋나는지 보이고, 고칠 때까지 맞춘 도면은 만들지 않는다.
 * @param fix 그 치수로 가서 고친다. 보기만 하는 종이면 없다.
 */
export function CadSend({ ink, name, locked, fix, close }: { ink: InkDoc; name: string; locked: boolean; fix?: (id: string) => void; close: () => void }) {
  const checked = useMemo(() => checkCad(ink), [ink]);
  const { fit, ok, loose, size, scale } = checked;
  const linked = useStore((x) => !!x.auth);
  const safe = useStore((x) => x.safe);
  const [raw, setRaw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dir, setDir] = useState<string | null | undefined>();
  const [choosing, setChoosing] = useState(false);
  useEffect(() => void kvGet<string>(DIR).then((d) => setDir(d ?? null), () => setDir(null)), []);

  const file = `${name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim() || '스케치'}${ok ? '' : '_원본'}.dxf`;
  const make = () => new Blob([toDxf(ink, name, checked)], { type: 'image/vnd.dxf' });
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
      close();
    } catch (e) {
      toast(e instanceof TypeError ? '인터넷에 연결되어 있어야 드롭박스에 저장할 수 있습니다' : e instanceof Error ? e.message : '도면을 만들지 못했습니다');
      setBusy(false);
    }
  };
  const share = () => run(() => saveBlob(make(), file));
  const drop = (to: string) => run(async () => {
    const at = await uploadDrive(to, new File([make()], file, { type: 'image/vnd.dxf' }));
    await kvSet(DIR, to);
    toast(`드롭박스 ‘${nameOf(to) || 'Drive'}’에 ‘${at.name}’${josa(at.name, '로')} 저장했습니다`);
  });

  if (choosing) return <MoveBox name={file} save={dir ?? ''} close={() => setChoosing(false)} done={(to) => { setChoosing(false); setDir(to); void drop(to); }} />;

  if (fit?.clash.length && !raw) return (
    <Backdrop close={close}>
      <div className="ask-save cad-send" role="dialog" aria-label="맞지 않는 치수">
        <h2>맞지 않는 치수가 {fit.clash.length > 1 ? `${fit.clash.length}곳 ` : ''}있습니다</h2>
        <p className="dim">{fix ? '숫자를 누르면 그 자리로 가서 고칠 수 있습니다. ' : ''}모두 맞아야 치수대로 맞춘 도면을 만듭니다.</p>
        <Clashes list={fit.clash} fix={fix} />
        <button type="button" className="btn ghost" onClick={() => setRaw(true)}>그린 모양(원본)만 보내기</button>
        <button type="button" className="btn ghost" data-close onClick={close}>닫기</button>
      </div>
    </Backdrop>
  );
  return (
    <Backdrop close={busy ? () => {} : close}>
      <div className="ask-save cad-send" role="dialog" aria-label="AutoCAD로 보내기">
        <h2>AutoCAD로 보내기</h2>
        {ok ? (
          <>
            <p>{size[0] ? `치수대로 맞춘 도면(${size.map((n) => dimText(ink.under ? Math.round(n) : n)).join(' × ')})과 현장에서 그린 모양` : '밑 도면의 크기에 맞춰 그린 것'}을 파일 하나에 담습니다. A3에 1/{scale}로 출력하면 글자가 2.5 mm입니다.</p>
            {ink.under && !ink.under.off && <p className="dim">밑에 깐 PDF의 선과 글자는 ‘밑도면’과 ‘밑도면_글자’ 레이어에 따로 들어갑니다. 필요 없으면 레이어를 끄면 됩니다.</p>}
            {loose > 0 && <p className="dim">벽 {loose}개는 치수가 모자라 그린 비율로 어림합니다. ‘벽_어림’ 레이어에 점선으로 들어갑니다.</p>}
          </>
        ) : <p>{fit ? '치수가 맞지 않아 현장에서 그린 모양만 담습니다.' : '벽에 적은 치수가 없어 그린 모양만 담습니다.'} 크기는 어림한 것이니 재어 쓰지 마세요.</p>}
        {locked && <p className="dim">잠근 메모입니다. 보낸 파일은 잠기지 않습니다.</p>}
        <button type="button" className="btn" disabled={busy} onClick={() => void share()}>{busy ? '보내는 중…' : isNative ? '공유' : '이 기기에 저장'}</button>
        {/* QR로 로그인한 PC는 암호화한 폴더만 볼 수 있어 다른 폴더에 저장하지 못한다 */}
        {!safe.lite && (
          <>
            <button type="button" className="btn ghost" disabled={busy || !linked || dir === undefined} onClick={() => (dir === null ? setChoosing(true) : void drop(dir!))}>드롭박스{dir ? ` ‘${nameOf(dir)}’` : ''}에 저장</button>
            {!linked ? <p className="dim">드롭박스를 연결하면 드롭박스에 바로 저장할 수 있습니다.</p>
              : dir !== null && dir !== undefined && <button type="button" className="btn ghost" disabled={busy} onClick={() => setChoosing(true)}>드롭박스의 다른 폴더에 저장</button>}
            {safe.on && <p className="dim">드롭박스에 저장하는 도면은 암호화하지 않습니다.</p>}
          </>
        )}
        <button type="button" className="btn ghost" data-close disabled={busy} onClick={close}>취소</button>
      </div>
    </Backdrop>
  );
}
