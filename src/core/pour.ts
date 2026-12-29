import { Tally } from './backup';

/** 저장할 자리 하나. 큰 파일을 메모리에 다 올리지 않고 나눠 쓴다. */
export interface Target {
  sink: WritableStream<Uint8Array>;
  /** 다 쓴 다음 저장된 파일을 다시 읽어 쓴 것과 같은지 본다. 다시 읽을 수 없는 방식이면 checked가 false다. */
  finish(): Promise<{ size: number; checked: boolean }>;
}
const CHUNK = 1 << 20;
const b64 = (u: Uint8Array) => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const damaged = () => new Error('저장된 파일이 쓴 것과 다릅니다. 저장 공간을 확인하고 다시 해 주세요');

/** 안드로이드가 열어 둔 파일에 나눠 쓴다(SaverPlugin.java, BackupFolder.java) */
export function pour(disk: { write(o: { data: string }): Promise<void>; check(): Promise<{ size: number; crc: number }>; cancel(): Promise<void> }): Target {
  const tally = new Tally();
  let hold: Uint8Array[] = [];
  let held = 0;
  const flush = async () => {
    const all = new Uint8Array(held);
    let at = 0;
    for (const u of hold) { all.set(u, at); at += u.length; }
    hold = [];
    held = 0;
    if (all.length) await disk.write({ data: b64(all) });
  };
  return {
    sink: new WritableStream({
      async write(u) {
        tally.add(u);
        hold.push(u.slice());
        held += u.length;
        if (held >= CHUNK) await flush();
      },
      close: flush,
      abort: () => disk.cancel()
    }),
    async finish() {
      const r = await disk.check();
      if (r.size !== tally.size || r.crc !== tally.crc) throw damaged();
      return { size: r.size, checked: true };
    }
  };
}
