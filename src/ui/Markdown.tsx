import { marked, type Token, type Tokens } from 'marked';
import { Fragment, useMemo, type ReactNode } from 'react';

export interface MdHandlers {
  /** 업무위키 안의 다른 문서 */
  openDoc?: (href: string) => void;
  /** 근거로 달린 '날짜 기록번호' */
  openRecord?: (id: string) => void;
  checks?: { on: (text: string) => boolean; toggle: (text: string) => void };
}

const EVIDENCE = /(\d{4}-\d\d-\d\d [a-z0-9]{4})(?![a-z0-9])/g;

/** 문서에 든 HTML은 실행하지 않고 글자로 보여 준다. 화면은 모두 React 요소로 만든다. */
export function Markdown({ text, on = {} }: { text: string; on?: MdHandlers }) {
  const tokens = useMemo(() => marked.lexer(text), [text]);
  return <div className="md">{blocks(tokens, on)}</div>;
}

function plain(s: string, on: MdHandlers): ReactNode {
  const t = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return t.split(/(\(근거[^)]*\)|확인 필요)/).map((part, i) => {
    if (part === '확인 필요') return <span className="todo" key={i}>{part}</span>;
    if (!part.startsWith('(근거') || !on.openRecord) return part;
    return (
      <span className="evidence" key={i}>
        {part.split(EVIDENCE).map((x, k) => (k % 2 ? <button type="button" key={k} onClick={() => on.openRecord!(x)}>{x}</button> : x))}
      </span>
    );
  });
}

function inline(tokens: Token[] | undefined, on: MdHandlers): ReactNode {
  return tokens?.map((t, i) => {
    switch (t.type) {
      case 'strong': return <b key={i}>{inline(t.tokens, on)}</b>;
      case 'em': return <i key={i}>{inline(t.tokens, on)}</i>;
      case 'del': return <s key={i}>{inline(t.tokens, on)}</s>;
      case 'codespan': return <code key={i}>{t.text}</code>;
      case 'br': return <br key={i} />;
      case 'link': {
        const href = (t as Tokens.Link).href;
        if (/^https?:/i.test(href)) return <a key={i} href={href} target="_blank" rel="noopener noreferrer">{inline(t.tokens, on)}</a>;
        if (/\.md$/i.test(href.split('#')[0]) && on.openDoc) return <button type="button" className="doc-link" key={i} onClick={() => on.openDoc!(href)}>{inline(t.tokens, on)}</button>;
        return <Fragment key={i}>{inline(t.tokens, on)}</Fragment>;
      }
      case 'image': return <span key={i}>[그림: {t.text}]</span>;
      case 'text': return <Fragment key={i}>{t.tokens ? inline(t.tokens, on) : plain(t.text, on)}</Fragment>;
      default: return <Fragment key={i}>{plain(t.type === 'escape' ? t.text : t.raw, on)}</Fragment>;
    }
  });
}

const question = (t: Token) => t.type === 'paragraph' && /^\*\*Q\./.test(t.raw);

function blocks(tokens: Token[], on: MdHandlers): ReactNode[] {
  const out: ReactNode[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (question(t)) {
      // 답은 다음 질문이나 제목이 나올 때까지다. 스스로 떠올려 본 뒤 펼친다.
      const answer: Token[] = [];
      while (i + 1 < tokens.length && !question(tokens[i + 1]) && !['heading', 'hr'].includes(tokens[i + 1].type)) answer.push(tokens[++i]);
      out.push(<details className="qa" key={i}><summary>{inline((t as Tokens.Paragraph).tokens, on)}</summary>{blocks(answer, on)}</details>);
      continue;
    }
    out.push(block(t, i, on));
  }
  return out;
}

function block(t: Token, k: number, on: MdHandlers): ReactNode {
  switch (t.type) {
    case 'heading': {
      const H = `h${Math.min(t.depth, 4)}` as 'h1';
      return <H key={k}>{inline(t.tokens, on)}</H>;
    }
    case 'paragraph': return <p key={k}>{inline(t.tokens, on)}</p>;
    case 'text': return <Fragment key={k}>{t.tokens ? inline(t.tokens, on) : plain(t.text, on)}</Fragment>;
    case 'blockquote': return <blockquote key={k}>{blocks(t.tokens ?? [], on)}</blockquote>;
    case 'code': return <pre key={k}>{t.text}</pre>;
    case 'hr': return <hr key={k} />;
    case 'list': {
      const l = t as Tokens.List;
      const items = l.items.map((it, i) => {
        const kids = it.tokens.filter((x) => x.type !== 'checkbox');
        if (!it.task) return <li key={i}>{blocks(kids, on)}</li>;
        const text = it.text.trim();
        const done = on.checks ? on.checks.on(text) : !!it.checked;
        return (
          <li key={i} className={`check${done ? ' done' : ''}`}>
            <label><input type="checkbox" checked={done} disabled={!on.checks} onChange={() => on.checks?.toggle(text)} /><span>{blocks(kids, on)}</span></label>
          </li>
        );
      });
      return l.ordered ? <ol key={k} start={Number(l.start) || 1}>{items}</ol> : <ul key={k}>{items}</ul>;
    }
    case 'table': {
      const x = t as Tokens.Table;
      return (
        <div className="table-wrap" key={k}>
          <table>
            <thead><tr>{x.header.map((c, i) => <th key={i}>{inline(c.tokens, on)}</th>)}</tr></thead>
            <tbody>{x.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{inline(c.tokens, on)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    case 'space': case 'def': case 'checkbox': return null;
    default: return <p key={k}>{plain(t.raw, on)}</p>;
  }
}

/** 문서에 있는 점검 항목 */
export function checkItems(text: string): string[] {
  const out: string[] = [];
  void marked.walkTokens(marked.lexer(text), (t) => {
    if (t.type === 'list_item' && (t as Tokens.ListItem).task) out.push((t as Tokens.ListItem).text.trim());
  });
  return out;
}
