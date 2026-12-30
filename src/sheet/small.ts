/* 사진의 작은 그림. 원본을 받지 않은 기기의 목록과 메모에서 대신 보인다 */
const WIDE = 360;
/** 메모와 함께 동기화되므로 작게 둔다(data URL의 글자 수) */
const MOST = 20_000;

export interface Small { small: string; px?: [number, number] }
/** 읽지 못하는 형식이면 small이 빈 글자다 */
export async function smallOf(b: Blob): Promise<Small> {
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(b);
  } catch {
    return { small: '' };
  }
  const { width: w, height: h } = img;
  const k = Math.min(1, WIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  let small = '';
  for (const q of [0.62, 0.45, 0.3, 0.15]) {
    small = c.toDataURL('image/webp', q);
    if (small.length <= MOST) break;
  }
  c.width = c.height = 0;
  return { small, px: [w, h] };
}
