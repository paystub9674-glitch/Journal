import { Tally, tallyOf } from '../core/backup';
import { isNative, Saver } from '../core/native';
import { saveBlob } from './files';

/** 저장할 자리 하나. 큰 파일을 메모리에 다 올리지 않고 나눠 쓴다. */
export interface Target {
  sink: WritableStream<Uint8Array>;
  /** 다 쓴 다음 저장된 파일을 다시 읽어 쓴 것과 같은지 본다. 다시 읽을 수 없는 방식이면 checked가 false다. */
  finish(): Promise<{ size: number; checked: boolean }>;
}

interface Picker { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }
const CHUNK = 1 << 20;
const b64 = (u: Uint8Array) => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const damaged = () => new Error('저장된 파일이 쓴 것과 다릅니다. 저장 공간을 확인하고 다시 해 주세요');

const ZIP = 'application/zip';

/**
 * 어디에 저장할지 묻는다. 단추를 누른 바로 그때 불러야 한다. 고르지 않으면 null
 * @param down 휴대폰에서 묻지 않고 다운로드 폴더에 저장한다
 */
export async function pickTarget(name: string, mime = ZIP, down = false): Promise<Target | null> {
  const tally = new Tally();
  if (isNative) {
    if (!(await Saver.start({ name, mime, down })).ok) return null;
    let hold: Uint8Array[] = [];
    let held = 0;
    const flush = async () => {
      const all = new Uint8Array(held);
      let at = 0;
      for (const u of hold) { all.set(u, at); at += u.length; }
      hold = [];
      held = 0;
      if (all.length) await Saver.write({ data: b64(all) });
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
        abort: async () => void (await Saver.end({ cancel: true }))
      }),
      async finish() {
        const r = await Saver.end({});
        if (r.size !== tally.size || r.crc !== tally.crc) throw damaged();
        return { size: r.size, checked: true };
      }
    };
  }

  const pick = (window as Picker).showSaveFilePicker;
  if (pick) {
    let handle: FileSystemFileHandle;
    try {
      handle = await pick.call(window, { suggestedName: name, ...(mime === ZIP && { types: [{ description: '압축 파일', accept: { [ZIP]: ['.zip'] } }] }) });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
    const out = await handle.createWritable();
    return {
      sink: new WritableStream({
        async write(u) {
          tally.add(u);
          await out.write(u as Uint8Array<ArrayBuffer>);
        },
        close: () => out.close(),
        // 다 쓰지 않으면 고른 자리의 파일은 바뀌지 않는다
        abort: (e) => out.abort(e)
      }),
      async finish() {
        const got = await tallyOf(await handle.getFile());
        if (got.size !== tally.size || got.crc !== tally.crc) throw damaged();
        return { size: got.size, checked: true };
      }
    };
  }

  // 저장할 자리를 고를 수 없는 브라우저는 다 만든 다음 내려받는다
  let parts: Blob[] = [];
  return {
    sink: new WritableStream({
      write(u) {
        tally.add(u);
        parts.push(new Blob([u as Uint8Array<ArrayBuffer>]));
        if (parts.length > 64) parts = [new Blob(parts)];
      },
      abort: () => void (parts = [])
    }),
    async finish() {
      await saveBlob(new Blob(parts, { type: mime }), name);
      return { size: tally.size, checked: false };
    }
  };
}

/**
 * 파일 하나를 고른 자리에 저장한다. 휴대폰은 저장할 자리를 묻고, PC는 브라우저의 다운로드로 받는다.
 * @returns 저장할 것을 만드는 함수를 받아 저장까지 하는 함수. 자리를 고르지 않으면 null
 */
export async function saveAs(name: string, mime: string, down = false): Promise<((make: () => Promise<Blob>) => Promise<void>) | null> {
  if (!isNative) return async (make) => saveBlob(new Blob([await make()], { type: mime }), name);
  const to = await pickTarget(name, mime, down);
  return to && (async (make) => {
    let blob: Blob;
    try {
      blob = await make();
    } catch (e) {
      await to.sink.abort(e).catch(() => {});
      throw e;
    }
    await blob.stream().pipeTo(to.sink);
    await to.finish();
  });
}
