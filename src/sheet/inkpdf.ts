import type { PDFContentStream, PDFDict, PDFObject, PDFRef } from 'pdf-lib';
import { fixInk, readJson } from '../core/shape';
import { around, labeled, lay, layPlan, spotOf, type Doc, type Lib, type Spot } from './export';
import { boxOf, emptyInk, inkBounds, inkOn, trails, wholeOf, type InkDoc, type Stroke } from './ink';
import { bare, planLook, planOn, toPt } from './over';

/*
 * PDF 파일 안에 필기를 넣고 뺀다.
 * 필기는 쪽마다 하나의 주석(Ink)으로 넣는다. 원래 내용은 건드리지 않으므로 다른 프로그램에서도 필기가 그대로 보이고 지울 수도 있다.
 * 주석에 획의 원본도 함께 넣어 두어, 이 앱에서 다시 열면 이어서 쓰고 지울 수 있다.
 */
const MARK = 'JournalInk';
/** 제도한 것은 주석을 따로 둔다. 제도를 모르는 예전 앱에서 필기를 고쳐 저장해도 없어지지 않는다. */
const PLAN = 'JournalPlan';
interface Kept { v: 1; strokes: Stroke[]; scale?: number }
/** scale은 쪽의 축척 */
interface KeptPlan { v: 1; plan: InkDoc; scale?: number }

/** 파일 안에 이 글자가 그대로 들어 있는지. 압축된 부분은 보지 못한다. */
function holds(b: Uint8Array, word: string): boolean {
  const w = new TextEncoder().encode(word);
  for (let i = b.indexOf(w[0]); i >= 0; i = b.indexOf(w[0], i + 1)) {
    let k = 1;
    while (k < w.length && b[i + k] === w[k]) k++;
    if (k === w.length) return true;
  }
  return false;
}

export interface Peeled {
  /** 이 앱의 필기를 뺀 파일 */
  blob: Blob;
  ink: InkDoc;
  /** 보호된 문서라 고쳐 저장할 수 없다 */
  shut: boolean;
  /** 전자서명이 들어 있다. 고쳐 저장하면 서명이 깨진다. */
  signed: boolean;
}

export async function peelInk(blob: Blob): Promise<Peeled> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const out: Peeled = { blob, ink: emptyInk(), shut: holds(bytes, '/Encrypt'), signed: holds(bytes, '/ByteRange') };
  if (out.shut || ![MARK, PLAN].some((m) => holds(bytes, `/${m}`))) return out;
  const lib = await import('pdf-lib');
  const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false });
  const gone: PDFObject[] = [];
  doc.getPages().forEach((page, i) => {
    const annots = page.node.Annots();
    for (let k = (annots?.size() ?? 0) - 1; k >= 0; k--) {
      const ref = annots!.get(k);
      const a = doc.context.lookup(ref);
      const mark = [MARK, PLAN].map((m) => lib.PDFName.of(m)).find((m) => a instanceof lib.PDFDict && a.has(m));
      const data = mark && doc.context.lookup((a as PDFDict).get(mark));
      if (!(data instanceof lib.PDFRawStream)) continue;
      // 다른 프로그램이 고치다 깨뜨린 필기는 꺼내지 않는다. 문서에는 그림으로 남아 있다.
      const kept = readJson(new TextDecoder().decode(lib.decodePDFRawStream(data).decode()), (v): InkDoc => {
        const { strokes = [], scale, plan } = v as Partial<Kept & KeptPlan>;
        return fixInk({ v: 1, pages: { [i]: strokes }, scale: { [i]: scale }, ...(plan && { plans: { [i]: plan } }) });
      });
      // 같은 쪽의 제도가 둘이면(파일을 합친 것) 하나만 꺼내고 나머지는 그림으로 둔다
      if (!kept || (kept.plans && out.ink.plans?.[i])) continue;
      if (kept.pages[i].length) out.ink.pages[i] = [...kept.pages[i], ...(out.ink.pages[i] ?? [])];
      if (kept.plans) out.ink.plans = { ...out.ink.plans, ...kept.plans };
      if (kept.scale?.[i]) out.ink.scale = { ...out.ink.scale, [i]: kept.scale[i] };
      annots!.remove(k);
      gone.push(ref, (a as PDFDict).get(mark!)!, (a as PDFDict).lookupMaybe(lib.PDFName.of('AP'), lib.PDFDict)?.get(lib.PDFName.of('N')) ?? lib.PDFNull);
    }
  });
  drop(lib, doc.context, gone);
  out.blob = new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
  return out;
}

type Context = Doc['context'];
function refsIn(lib: Lib, o: PDFObject | undefined, out: Set<PDFRef>) {
  if (o instanceof lib.PDFRef) out.add(o);
  else if (o instanceof lib.PDFArray) o.asArray().forEach((x) => refsIn(lib, x, out));
  else if (o instanceof lib.PDFDict) o.entries().forEach(([k, v]) => k !== lib.PDFName.of('P') && refsIn(lib, v, out));
  else if (o instanceof lib.PDFStream) refsIn(lib, o.dict, out);
}
/** 뺀 주석에 딸린 것을 파일에서 지운다. 다른 곳에서도 쓰는 것은 남긴다. */
function drop(lib: Lib, ctx: Context, roots: PDFObject[]) {
  const set = new Set<PDFRef>();
  const walk = (refs: Set<PDFRef>) => refs.forEach((r) => {
    if (set.has(r)) return;
    set.add(r);
    const next = new Set<PDFRef>();
    refsIn(lib, ctx.lookup(r), next);
    walk(next);
  });
  const first = new Set<PDFRef>();
  roots.forEach((r) => refsIn(lib, r, first));
  walk(first);
  for (let more = true; more;) {
    more = false;
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      if (set.has(ref)) continue;
      const used = new Set<PDFRef>();
      refsIn(lib, o, used);
      for (const r of used) if (set.delete(r)) more = true;
    }
  }
  set.forEach((r) => ctx.delete(r));
}

/** 필기를 넣은 PDF를 만든다. clean은 peelInk가 돌려준, 이 앱의 필기가 없는 파일이다. */
export async function layInk(clean: Blob, ink: InkDoc, pages: number): Promise<Blob> {
  const lib = await import('pdf-lib');
  const { PDFDocument, PDFName, PDFString, PDFHexString, PDFObjectCopier } = lib;
  const doc = await PDFDocument.load(await clean.arrayBuffer(), { updateMetadata: false }).catch(() => null);
  if (!doc || doc.getPageCount() !== pages) throw new Error('이 PDF에는 필기를 넣을 수 없습니다. 위쪽 ⋯의 ‘필기를 얹어 PDF로 저장’을 쓰세요');
  // 필기는 빈 문서에 먼저 그린 다음 그 그림만 옮겨 담는다
  const over = await PDFDocument.create();
  const font = [ink, ...Object.values(ink.plans ?? {})].some(labeled) ? await over.embedFont(lib.StandardFonts.HelveticaBold) : null;
  const drawn: { page: ReturnType<Doc['getPage']>; sheet: ReturnType<Doc['addPage']>; list: readonly Stroke[]; map: Spot; box: readonly number[]; mark: string; name: string; kept: Kept | KeptPlan }[] = [];
  for (const [i, page] of doc.getPages().entries()) {
    const map = spotOf(page);
    const crop = page.getCropBox();
    const blank = () => { const s = over.addPage(); s.setMediaBox(crop.x, crop.y, crop.width, crop.height); return s; };
    const scale = ink.scale?.[i] && { scale: ink.scale[i] };
    const list = inkOn(ink, i);
    if (list.length) {
      const sheet = blank();
      await lay(lib, over, sheet, list, map, font);
      drawn.push({ page, sheet, list, map, box: list.map(boxOf).reduce(around), mark: MARK, name: `journal-ink-${i}`, kept: { v: 1, strokes: list, ...scale } });
    }
    const plan = planOn(bare(ink), i);
    if (plan) {
      const wide = page.getRotation().angle % 180 ? crop.height : crop.width;
      const f = toPt(plan, wide);
      const sheet = blank();
      await layPlan(lib, over, sheet, plan, wide, map, font);
      drawn.push({ page, sheet, list: wholeOf(plan), map: (x, y) => map(x * f, y * f), box: inkBounds(plan, planLook(plan))!, mark: PLAN, name: `journal-plan-${i}`, kept: { v: 1, plan, ...scale } });
    }
  }
  await over.flush();
  const copier = PDFObjectCopier.for(over.context, doc.context);
  const now = PDFString.fromDate(new Date());
  for (const { page, list, map, sheet, box, mark, name, kept } of drawn) {
    const [x0, y0, x1, y1] = box;
    const [a, b] = [map(x0, y0), map(x1, y1)];
    const rect = [Math.min(a[0], b[0]) - 3, Math.min(a[1], b[1]) - 3, Math.max(a[0], b[0]) + 3, Math.max(a[1], b[1]) + 3].map((n) => Math.round(n * 100) / 100);
    const { Contents, Resources } = sheet.node.normalizedEntries();
    const ops: Uint8Array[] = [];
    for (let k = 0; k < Contents!.size(); k++) ops.push((Contents!.lookup(k) as PDFContentStream).getUnencodedContents(), Uint8Array.of(10));
    const look = doc.context.flateStream(lib.mergeIntoTypedArray(...ops), { Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: rect, Resources: copier.copy(Resources) });
    const annot = doc.context.obj({
      Type: 'Annot', Subtype: 'Ink', Rect: rect, F: 4, C: [0, 0, 0],
      InkList: list.flatMap(trails).map((t) => t.flatMap(([x, y]) => map(x, y).map((n) => Math.round(n * 10) / 10))),
      AP: { N: doc.context.register(look) }
    }) as PDFDict;
    annot.set(PDFName.of('T'), PDFHexString.fromText('Journal'));
    annot.set(PDFName.of('Contents'), PDFHexString.fromText(mark === PLAN ? '제도' : '필기'));
    annot.set(PDFName.of('NM'), PDFString.of(name));
    annot.set(PDFName.of('M'), now);
    annot.set(PDFName.of('P'), page.ref);
    annot.set(PDFName.of(mark), doc.context.register(doc.context.flateStream(new TextEncoder().encode(JSON.stringify(kept)), { Type: mark })));
    // 라이브러리의 addAnnot은 부를 때마다 쪽의 원래 내용을 한 겹씩 더 감싸므로 직접 넣는다
    const ref = doc.context.register(annot);
    const annots = page.node.Annots();
    if (annots) annots.push(ref);
    else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
  }
  return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}
