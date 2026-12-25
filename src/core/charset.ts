/*
 * 글 파일의 글자 방식을 알아내고, 고친 다음 같은 방식으로 되돌려 쓴다.
 * 윈도우에서 만든 옛 한글 파일(CP949)을 UTF-8로 바꿔 저장하면 오토캐드나 엑셀에서 글자가 깨지기 때문이다.
 */
export type Charset = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'cp949';
export interface TextFile { text: string; charset: Charset; /** 줄이 CR LF로 끝나는지 */ crlf: boolean }

const starts = (b: Uint8Array, ...x: number[]) => x.every((n, i) => b[i] === n);

/** @returns 글이 아니면 null */
export function readText(b: Uint8Array): TextFile | null {
  const got = (charset: Charset, raw: string): TextFile => {
    const crlf = raw.split('\r\n').length - 1;
    return { charset, text: raw.replace(/\r\n?/g, '\n'), crlf: crlf > 0 && crlf * 2 >= raw.split('\n').length - 1 };
  };
  if (starts(b, 0xef, 0xbb, 0xbf)) return got('utf-8-bom', new TextDecoder().decode(b));
  if (starts(b, 0xff, 0xfe)) return got('utf-16le', new TextDecoder('utf-16le').decode(b));
  if (starts(b, 0xfe, 0xff)) return got('utf-16be', new TextDecoder('utf-16be').decode(b));
  if (b.subarray(0, 65536).includes(0)) return null;
  for (const [charset, label] of [['utf-8', 'utf-8'], ['cp949', 'euc-kr']] as const)
    try {
      return got(charset, new TextDecoder(label, { fatal: true }).decode(b));
    } catch {
      /* 다음 방식으로 */
    }
  return null;
}

let table: Map<string, number> | null = null;
/** 브라우저는 CP949를 읽을 줄만 알고 쓸 줄은 모르므로, 모든 자리를 읽어 거꾸로 찾는 표를 만든다 */
function korean() {
  if (table) return table;
  table = new Map();
  const d = new TextDecoder('euc-kr');
  for (let a = 0x81; a <= 0xfe; a++) {
    const row = new Uint8Array((0xfe - 0x41 + 1) * 3);
    for (let i = 0, c = 0x41; c <= 0xfe; c++) { row[i++] = a; row[i++] = c; row[i++] = 10; }
    d.decode(row).split('\n').forEach((s, i) => { if (s.length === 1 && s !== '\ufffd' && !table!.has(s)) table!.set(s, (a << 8) | (0x41 + i)); });
  }
  return table;
}

/** @returns charset은 실제로 쓴 방식. CP949에 없는 글자가 있으면 글자를 잃지 않게 UTF-8로 쓴다. */
export function writeText(f: TextFile): { bytes: Uint8Array<ArrayBuffer>; charset: Charset } {
  const text = f.crlf ? f.text.replace(/\n/g, '\r\n') : f.text;
  if (f.charset === 'cp949') {
    const t = korean();
    const out: number[] = [];
    let ok = true;
    for (const c of text) {
      const n = c.charCodeAt(0);
      if (n < 0x80 && c.length === 1) out.push(n);
      else {
        const k = t.get(c);
        if (k === undefined) { ok = false; break; }
        out.push(k >> 8, k & 255);
      }
    }
    if (ok) return { bytes: Uint8Array.from(out), charset: 'cp949' };
  }
  if (f.charset === 'utf-16le' || f.charset === 'utf-16be') {
    const v = new DataView(new ArrayBuffer(text.length * 2 + 2));
    const little = f.charset === 'utf-16le';
    v.setUint16(0, 0xfeff, little);
    for (let i = 0; i < text.length; i++) v.setUint16(i * 2 + 2, text.charCodeAt(i), little);
    return { bytes: new Uint8Array(v.buffer), charset: f.charset };
  }
  const bom = f.charset !== 'utf-8';
  return { bytes: new TextEncoder().encode((bom ? '\ufeff' : '') + text), charset: bom ? 'utf-8-bom' : 'utf-8' };
}
