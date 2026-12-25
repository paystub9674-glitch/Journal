import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { useEffect, useState } from 'react';
import type { Attachment } from '../core/model';
import { isNative } from '../core/native';
import { readAttachment, toast, useStore } from '../core/store';

export function useAttachmentUrl(a: Attachment | undefined): { url: string | null; error: string | null } {
  const [s, setS] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  const unlocked = useStore((x) => x.unlocked);
  const synced = useStore((x) => x.sync.at);
  const id = a?.id;
  // 받지 못한 사진은 다음 동기화가 끝난 뒤 다시 시도한다
  const retry = s.error ? synced : 0;
  useEffect(() => {
    if (!a || (a.enc && !unlocked)) return setS({ url: null, error: null });
    let url: string | null = null;
    let live = true;
    readAttachment(a).then(
      (b) => {
        if (live) setS({ url: (url = URL.createObjectURL(b)), error: null });
      },
      (e: Error) => live && setS({ url: null, error: e.message })
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unlocked, retry]);
  return s;
}

export const toBase64 = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok((r.result as string).split(',')[1]);
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });

/** 웹에서는 내려받고, 휴대폰에서는 다른 앱으로 열거나 저장할 수 있게 공유 창을 띄운다 */
export async function saveBlob(blob: Blob, name: string) {
  const clean = name.replace(/[\\/:*?"<>|]/g, '_');
  if (isNative) {
    const { uri } = await Filesystem.writeFile({ path: `open/${Date.now().toString(36)}/${clean}`, data: await toBase64(blob), directory: Directory.Cache, recursive: true });
    await Share.share({ title: name, files: [uri] }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = clean;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** 글을 다른 앱으로 보낸다. 공유 창이 없는 브라우저에서는 복사해 둔다. */
export async function shareText(title: string, text: string) {
  if (isNative) return void (await Share.share({ title, text }).catch(() => {}));
  if (navigator.share && matchMedia('(pointer: coarse)').matches) return void (await navigator.share({ title, text }).catch(() => {}));
  await navigator.clipboard.writeText(text);
  toast('내용을 복사했습니다');
}

export async function openAttachment(a: Attachment) {
  try {
    await saveBlob(await readAttachment(a), a.name);
  } catch (e) {
    toast(e instanceof Error ? e.message : '파일을 열지 못했습니다');
  }
}

export function pickFiles(accept: string): Promise<File[]> {
  return new Promise((ok) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = true;
    if (accept) i.accept = accept;
    i.onchange = () => ok([...(i.files ?? [])]);
    i.oncancel = () => ok([]);
    i.click();
  });
}
