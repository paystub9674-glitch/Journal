import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '../core/model';
import { isNative } from '../core/native';
import { readAttachment, toast, useStore } from '../core/store';

/** 목록에 보일 것을 받는 줄. 한 번에 넷까지만 받고, 방금 보인 것부터 한다. 그 사이 지나친 것은 받지 않는다. */
const queue: { run: () => Promise<unknown>; live: () => boolean }[] = [];
let going = 0;
function next() {
  while (going < 4 && queue.length) {
    const job = queue.pop()!;
    if (!job.live()) continue;
    going++;
    void job.run().catch(() => {}).finally(() => {
      going--;
      next();
    });
  }
}
/** 화면에 보이는 동안만 차례를 기다린다. 처음 연결해 글을 받는 동안에는 시작하지 않는다. */
export function useInTurn(run: (() => Promise<unknown>) | null, key: string | undefined) {
  const box = useRef<HTMLSpanElement>(null);
  const wait = useStore((x) => !!x.first);
  const synced = useStore((x) => x.sync.at);
  const [seen, setSeen] = useState(false);
  const on = !!run && !wait;
  useEffect(() => {
    if (!on || !box.current) return;
    const io = new IntersectionObserver((e) => setSeen(e.at(-1)!.isIntersecting), { root: box.current.closest('.notes'), rootMargin: '600px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, [on, key]);
  useEffect(() => {
    if (!on || !seen) return;
    let live = true;
    queue.push({ run: run!, live: () => live });
    next();
    return () => void (live = false);
    // 받지 못한 것은 다음 동기화가 끝난 뒤 다시 시도한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, seen, key, synced]);
  return box;
}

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
    r.onerror = () => no(r.error ?? new Error('파일을 읽지 못했습니다'));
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

/** 화면에 보이는 사진을 다른 프로그램에 붙여 넣을 수 있게 복사한다. 클립보드는 PNG만 받는다. */
export async function copyPicture(url: string) {
  const png = async () => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('사진을 복사하지 못했습니다'))), 'image/png'));
  };
  try {
    // 그림을 만드는 동안 누른 일로 쳐 주는 시간이 지나지 않게 먼저 맡긴다
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
    toast('사진을 복사했습니다');
  } catch {
    toast('사진을 복사하지 못했습니다');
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
