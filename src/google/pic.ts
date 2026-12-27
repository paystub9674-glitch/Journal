import type { Pic } from './docx';

/** 문서에 넣을 때의 긴 변. 원본은 '첨부' 폴더에 따로 둔다. */
const LONG = 2000;
const HEAVY = 3e6;

const drawn = (w: number, h: number, paint: (g: CanvasRenderingContext2D) => void, type: 'image/png' | 'image/jpeg') => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  // 투명한 곳이 검게 나오지 않게 한다
  if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
  g.imageSmoothingQuality = 'high';
  paint(g);
  return new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.9)).finally(() => { c.width = c.height = 0; });
};

/** 그림 파일을 문서에 넣을 수 있는 것으로 바꾼다. 휴대폰으로 찍은 사진은 돌려 놓는다. @returns 그림이 아니거나 그릴 수 없으면 null */
export async function picOf(b: Blob): Promise<Pic | null> {
  const img = await createImageBitmap(b).catch(() => null);
  if (!img) return null;
  try {
    const k = Math.min(1, LONG / Math.max(img.width, img.height));
    const [w, h] = [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))];
    const as = async (x: Blob, type: Pic['type']): Promise<Pic> => ({ data: new Uint8Array(await x.arrayBuffer()), type, w, h });
    // 움직이는 그림은 다시 그리면 멈춘다
    if (b.type === 'image/gif') return as(b, 'gif');
    const png = b.type === 'image/png';
    if (png && k === 1 && b.size <= HEAVY) return as(b, 'png');
    const paint = (g: CanvasRenderingContext2D) => g.drawImage(img, 0, 0, w, h);
    const flat = png ? await drawn(w, h, paint, 'image/png') : null;
    if (flat && flat.size <= HEAVY) return as(flat, 'png');
    const small = await drawn(w, h, paint, 'image/jpeg');
    return small && as(small, 'jpeg');
  } finally {
    img.close();
  }
}
