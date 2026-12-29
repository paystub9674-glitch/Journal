/* 상주 기기의 백업. 데이터 열쇠로 만든 암호로 잠가 고른 폴더에 두고, 새것이 제대로 저장된 것을 확인한 뒤 오래된 것을 지운다 */
import { mask, report } from '../core/errors';
import { backupKey, loadSafe } from '../core/keys';
import { Resident } from '../core/native';
import { isOffline } from '../core/net';
import { pour } from '../core/pour';
import { backupName, editOwn, KEEP } from '../core/resident';
import { saveBackup } from '../core/store';

/** SD카드에 흔히 쓰는 방식(FAT32)은 4GB가 넘는 파일을 담지 못한다 */
const FAT = 4 * 1024 ** 3 - 32 * 1024 ** 2;

/** @returns 만들었으면 true. 도중에 Wi-Fi가 끊겨 그만둔 것은 실패로 세지 않는다 */
export async function backup(signal: AbortSignal): Promise<boolean> {
  const safe = await loadSafe();
  if (!safe) return false;
  const at = Date.now();
  let wrote = 0;
  let beat = 0;
  const alive = () => {
    if (Date.now() - beat < 5000) return;
    beat = Date.now();
    void Resident.alive();
  };
  try {
    const { card } = await Resident.folder();
    const name = backupName(at);
    await Resident.open({ name });
    const target = pour({
      write: (o) => { wrote += o.data.length * 0.75; return Resident.write(o); },
      check: Resident.check,
      cancel: Resident.cancel
    });
    const made = await saveBackup({ password: backupKey(safe.raw), vault: safe.vault, sink: target.sink, history: true, on: alive, signal });
    const { size } = await target.finish();
    await Resident.keep({ name, keep: KEEP });
    await editOwn((o) => ({ ...o, backup: { at, size, card, missing: made.missing.length }, tried: at, fails: undefined, why: undefined }));
    return true;
  } catch (e) {
    await Resident.cancel().catch(() => {});
    if (signal.aborted || isOffline(e)) return false;
    const { message, code } = e as Error & { code?: string };
    // 우리가 적어 둔 말이 아니면 프로그램의 잘못일 수 있으므로 오류 메모에도 남긴다
    if (!/[가-힣]/.test(message)) report(e, '상주 기기의 백업');
    const why = wrote >= FAT ? '백업이 4GB를 넘어 이 SD카드의 저장 방식(FAT32)에 담을 수 없습니다. SD카드를 exFAT로 포맷하거나 기기 안의 폴더를 골라 주세요' : `${mask(message)}${code ? `(${code})` : ''}`;
    await editOwn((o) => ({ ...o, tried: at, fails: (o.fails ?? 0) + 1, why }));
    return false;
  }
}
