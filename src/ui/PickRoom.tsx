/* QR을 띄운 화면에 무엇을 열어 줄지 고른다. 휴대폰의 '로그인 허용'에 나온다 */
import { useMemo } from 'react';
import { sizeText } from '../core/drive';
import { isRoot, noteFiles, type Note } from '../core/model';
import { fits, insideOf } from '../core/room/bridge';
import { useStore } from '../core/store';
import { flatFolders } from './menus';

/** 무엇을 열어 줄지 */
export interface Choice { whole: boolean; folders: string[]; files: boolean }

/** 고른 폴더에서 건네게 될 메모의 수와 파일의 크기 */
function useAmount({ folders, files }: Pick<Choice, 'folders' | 'files'>): { notes: number; bytes: number } {
  const all = useStore((s) => s.notes);
  const meta = useStore((s) => s.meta);
  return useMemo(() => {
    const inside = insideOf(meta.folders, folders);
    const list = all.filter((n) => fits(n, inside, false));
    return { notes: list.length, bytes: files ? bytesOf(list) : 0 };
  }, [all, meta.folders, folders, files]);
}
const bytesOf = (list: Note[]) => {
  const seen = new Set<string>();
  let n = 0;
  for (const x of list) {
    const used = new Set(noteFiles(x));
    for (const a of x.attachments) if (used.has(a.id) && !seen.has(a.id)) { seen.add(a.id); n += a.size; }
  }
  return n;
};

export function PickRoom({ value, set }: { value: Choice; set: (p: Choice) => void }) {
  const meta = useStore((s) => s.meta);
  const list = useMemo(() => flatFolders(meta.folders), [meta.folders]);
  const inside = useMemo(() => insideOf(meta.folders, value.folders), [meta.folders, value.folders]);
  const { notes, bytes } = useAmount({ ...value, files: true });
  const turn = (id: string, on: boolean) => {
    // 바깥 폴더를 고르면 그 안에서 따로 고른 것은 뺀다
    const next = on ? [...value.folders, id] : value.folders.filter((x) => x !== id);
    set({ ...value, folders: next.filter((x) => !insideOf(meta.folders, next.filter((y) => y !== x)).has(x)) });
  };
  return (
    <div className="pick-room">
      <div className="seg" role="group" aria-label="무엇을 열지">
        {([[false, '고른 폴더만'], [true, '모든 메모']] as const).map(([whole, label]) => (
          <button type="button" key={label} className={value.whole === whole ? 'on' : ''} aria-pressed={value.whole === whole} onClick={() => set({ ...value, whole })}>{label}</button>
        ))}
      </div>
      {value.whole ? <p className="dim">나만 쓰는 PC에서만 고르세요. 암호화한 메모가 모두 그 브라우저에 저장되고, 로그아웃할 때까지 그대로 있습니다.</p> : (
        <>
          <p className="dim">고른 폴더의 메모만 엽니다. 나머지는 제목도 볼 수 없습니다. 그 PC에 저장하지 않고, 창을 닫거나 8시간이 지나면 로그아웃됩니다.</p>
          <div className="pick-list" role="group" aria-label="열 폴더">
            {list.map(({ f, depth }) => {
              const over = inside.has(f.id) && !value.folders.includes(f.id);
              return (
                <label className={`check-row${isRoot(f.id) ? ' root' : ''}`} key={f.id} style={{ paddingLeft: Math.min(depth, 6) * 16 }}>
                  <input type="checkbox" checked={inside.has(f.id)} disabled={over} onChange={(e) => turn(f.id, e.target.checked)} /><span className="grow">{f.name}</span>
                </label>
              );
            })}
          </div>
          <label className="check-row"><input type="checkbox" checked={value.files} onChange={(e) => set({ ...value, files: e.target.checked })} /><span className="grow">사진과 파일도 보내기{bytes > 0 && ` (${sizeText(bytes)})`}</span></label>
          {value.folders.length > 0 && <p><b>메모 {notes.toLocaleString()}개</b>를 엽니다. 이 안의 메모는 열지 않은 것도 그 PC에서 볼 수 있습니다. 잠겨진 메모와 일기는 보내지 않습니다.</p>}
        </>
      )}
    </div>
  );
}
