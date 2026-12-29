import type { Editor } from '@tiptap/core';
import { cleanUrl, urlsAt } from '../core/urls';

/** 본문에서 주소가 있는 자리. text면 주소를 그대로 적은 것이고, 아니면 글자에 걸어 둔 링크다. */
export interface Spot { from: number; to: number; text: boolean }

export function spotsOf(ed: Editor, url: string): Spot[] {
  const out: Spot[] = [];
  ed.state.doc.descendants((n, pos, parent) => {
    if (!n.isText) return;
    const text = n.text!;
    const href = n.marks.find((m) => m.type.name === 'link')?.attrs.href as string | undefined;
    if (href === undefined) {
      for (const u of urlsAt(text)) if (cleanUrl(u.raw) === url) out.push({ from: pos + u.from, to: pos + u.to, text: true });
      return;
    }
    if (cleanUrl(href) !== url) return;
    const last = out.at(-1);
    // 굵은 글씨처럼 서식이 갈라져 있어도 이어진 링크는 하나로 본다
    if (last?.to === pos && ed.state.doc.resolve(last.from).parent === parent) last.to = pos + n.nodeSize;
    else out.push({ from: pos, to: pos + n.nodeSize, text: false });
  });
  return out.map((s) => {
    if (s.text) return s;
    const said = ed.state.doc.textBetween(s.from, s.to).trim();
    return { ...s, text: cleanUrl(said) === url || cleanUrl(`https://${said}`) === url || cleanUrl(`http://${said}`) === url };
  });
}

/** 적힌 주소는 글자까지 지우고, 글자에 걸어 둔 링크는 글자를 남기고 링크만 푼다. 주소만 있던 줄은 줄도 지운다. */
export function dropUrls(ed: Editor, urls: string[]) {
  const { tr } = ed.state;
  const link = ed.schema.marks.link;
  for (const s of urls.flatMap((u) => spotsOf(ed, u)).sort((a, b) => b.from - a.from)) {
    if (!s.text) {
      tr.removeMark(s.from, s.to, link);
      continue;
    }
    const at = tr.doc.resolve(s.from);
    const alone = at.depth === 1 && tr.doc.childCount > 1 && !at.parent.textContent.replace(tr.doc.textBetween(s.from, s.to), '').trim();
    if (alone && at.parent.childCount === tr.doc.slice(s.from, s.to).content.childCount) tr.delete(at.before(), at.after());
    else tr.delete(s.from, s.to);
  }
  if (tr.docChanged) ed.view.dispatch(tr);
}
