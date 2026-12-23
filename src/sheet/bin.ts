/** 따로 묶어 둔 큰 자료를 읽는다. 파일 하나짜리 PC판에서는 글자로 들어 있다. */
export async function loadBin(src: string): Promise<Uint8Array<ArrayBuffer>> {
  if (src.startsWith('data:')) {
    const s = atob(src.slice(src.indexOf(',') + 1));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  const r = await fetch(src);
  if (!r.ok) throw new Error('도면을 읽는 데 필요한 파일을 받지 못했습니다. 인터넷 연결을 확인해 주세요');
  return new Uint8Array(await r.arrayBuffer());
}
