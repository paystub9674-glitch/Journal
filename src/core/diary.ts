import { knownOf, learner, shopKey } from './learn';
import { diaryTitle, type Ledger, type Note } from './model';

/* 일기와 가계부. 둘 다 보통 메모이고 diary나 ledger 값이 붙어 있을 뿐이라 찾기, 동기화, 이전 버전이 그대로 된다. */

export const diaryId = (date: string) => `diary-${date}`;
/** 하루에 하나. 지운 일기는 되살리지 않고 새로 쓴다. */
export const diaryOf = (notes: Note[], date: string) => notes.filter((n) => n.diary === date && !n.trashed).sort((a, b) => Number(b.id === diaryId(date)) - Number(a.id === diaryId(date)) || a.createdAt - b.createdAt)[0];
export function newDiary(notes: Note[], date: string): Partial<Note> {
  const taken = new Set(notes.map((n) => n.id));
  let id = diaryId(date);
  for (let k = 2; taken.has(id); k++) id = `${diaryId(date)}-${k}`;
  return { id, diary: date, title: diaryTitle(date) };
}

/* ---------- 가계부 ---------- */
export const LEDGER_KIND: Record<Ledger['kind'], string> = { out: '지출', in: '수입', cancel: '취소' };
/** 내 계좌끼리 옮긴 돈은 쓴 돈도 번 돈도 아니다 */
export const MOVED = '내 계좌 이동';
export const CATEGORIES = ['식비', '카페·간식', '장보기', '교통', '주유·차량', '쇼핑', '주거·통신', '의료', '문화·여가', '교육', '경조사', '금융·보험', '업무', '이체', MOVED, '기타'];
export const INCOMES = ['급여', '환급', '이자·배당', '받은 돈', MOVED, '기타 수입'];

const RULES: [RegExp, string][] = [
  [/스타벅스|투썸|이디야|메가엠지씨|메가커피|컴포즈|빽다방|커피|카페|coffee|cafe|베이커리|파리바게|뚜레쥬르|던킨|배스킨|제과|디저트|공차/i, '카페·간식'],
  [/gs25|씨유|\bcu\b|세븐일레븐|이마트24|미니스톱|편의점/i, '카페·간식'],
  [/이마트|홈플러스|롯데마트|코스트코|하나로|트레이더스|마트|슈퍼|정육|청과|오아시스|마켓컬리|컬리|노브랜드/i, '장보기'],
  [/주유|충전소|칼텍스|s-?oil|에쓰오일|오일뱅크|sk에너지|세차|정비|타이어|주차|하이패스|통행료|도로공사|오토/i, '주유·차량'],
  [/택시|카카오t|카카오모빌|코레일|철도|ktx|srt|버스|지하철|교통|항공|대한항공|아시아나|제주항공|진에어|티머니|캐시비|쏘카|그린카|렌터카/i, '교통'],
  [/배달의민족|배민|요기요|쿠팡이츠|식당|김밥|분식|치킨|피자|버거|맥도날드|롯데리아|맘스터치|국밥|갈비|고기|횟집|초밥|스시|반점|중화|국수|냉면|족발|보쌈|한식|일식|뷔페|식품|푸드|주점|호프|포차|이자카야|구내|도시락|본죽|순대|곱창|삼겹/i, '식비'],
  [/병원|의원|치과|한의원|약국|안과|피부과|내과|외과|이비인후|정형|검진|메디/i, '의료'],
  [/skt|sk텔레콤|kt\b|케이티|lg\s?유플|유플러스|통신|관리비|전기|한전|한국전력|가스|수도|월세|임대|인터넷|아파트/i, '주거·통신'],
  [/보험|생명|화재|손해|대출|이자|카드대금|캐피탈|증권|수수료|세금|국세|지방세|위택스|홈택스/i, '금융·보험'],
  [/cgv|메가박스|롯데시네마|영화|넷플릭스|netflix|유튜브|youtube|멜론|지니|스포티파이|spotify|디즈니|티빙|웨이브|왓챠|스팀|steam|게임|노래|헬스|피트니스|골프|볼링|수영|호텔|모텔|리조트|펜션|야놀자|여기어때|에어비앤비|airbnb|티켓|인터파크|예스24/i, '문화·여가'],
  [/학원|교육|학교|대학|교재|서점|교보문고|알라딘|인강|클래스/i, '교육'],
  [/축의|부의|조의|화환|꽃집|플라워/i, '경조사'],
  [/쿠팡|네이버페이|11번가|지마켓|gmarket|옥션|위메프|티몬|무신사|올리브영|다이소|백화점|아울렛|유니클로|자라|나이키|아디다스|쇼핑|몰\b|알리|aliexpress|temu|테무|amazon|아마존|apple|애플|삼성전자|하이마트|전자랜드|이케아|ikea|ssg|롯데온/i, '쇼핑']
];

export function guessCategory(l: Pick<Ledger, 'kind' | 'shop' | 'transfer'>): string {
  if (l.kind === 'in') return /급여|월급|상여/.test(l.shop) ? '급여' : /이자|배당/.test(l.shop) ? '이자·배당' : /환급|환불/.test(l.shop) ? '환급' : '받은 돈';
  if (l.transfer && !/카드|보험|통신|한전|관리비/.test(l.shop)) return '이체';
  return RULES.find(([re]) => re.test(l.shop))?.[1] ?? '기타';
}

/** 적지 않은 칸을 전에 적은 것에서 채운 내역 */
export interface Filled {
  shop: string;
  item: string;
  /** 물품을 앱이 채웠다 */
  auto: boolean;
  picks: string[];
  category: string;
}
/** 거래처와 물품은 learn.ts가 채운다. 분류는 직접 고른 것을 거래처와 물품이 모두 같은 곳, 거래처가 같은 곳, 물품이 같은 곳의 차례로 따르고 가장 나중에 고친 것을 쓴다. */
export function filler(notes: Note[]): (l: Ledger) => Filled {
  const rows = notes.filter(isLedger);
  const learn = learner(rows.filter((n) => n.ledger.item || n.ledger.read).map(knownOf));
  const chosen = new Map<string, string>();
  const keys = (l: Ledger, shop: string, item: string) => {
    const [side, s, i] = [l.kind === 'in' ? 'in' : 'out', shopKey(shop), item.replace(/\s+/g, '').toLowerCase()];
    return [s && i && `${side}|${s}|${i}`, s && `${side}|${s}|`, i && `${side}||${i}`].filter(Boolean);
  };
  for (const { ledger: l } of rows.filter((n) => n.ledger.category).sort((a, b) => a.editedAt - b.editedAt))
    for (const k of keys(l, learn(l).shop, l.item ?? '')) chosen.set(k, l.category!);
  const memo = new WeakMap<Ledger, Filled>();
  return (l) => {
    const had = memo.get(l);
    if (had) return had;
    const { shop, item: guess, picks } = learn(l);
    const item = l.item ?? guess;
    const known = keys(l, shop, item).map((k) => chosen.get(k)).find(Boolean);
    const out = { shop, item, auto: l.item === undefined && !!guess, picks, category: l.category || known || guessCategory({ ...l, shop }) };
    memo.set(l, out);
    return out;
  };
}
/** 물품을 적어야 하는 결제. 앱이 채운 것과 비워 두기로 한 것은 뺀다. */
/** 산 것이 있는데 아직 적지 않은 내역. 돈을 옮긴 것은 산 것이 아니다. */
export const needsItem = (l: Ledger, f: Filled) => l.kind === 'out' && l.item === undefined && !f.item && !l.transfer && f.category !== MOVED && f.category !== '이체';

const comma = (n: number, digits = 0) => n.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 2) });
export const money = (n: number, cur?: string) => (cur ? `${cur} ${comma(n, 2)}` : `${comma(n)}원`);
/** 들어온 돈과 취소는 +, 쓴 돈은 -로 적는다 */
export const signed = (l: Ledger) => `${l.kind === 'out' ? '-' : '+'}${money(l.amount, l.cur)}`;
export const ledgerTitle = (l: Ledger) => `${l.shop || LEDGER_KIND[l.kind]} ${l.kind === 'cancel' ? '취소 ' : ''}${money(l.amount, l.cur)}`;
/** 업무 기록과 Claude가 읽을 자료에 넣는 한 줄 */
export const ledgerLine = (l: Ledger, category = l.category || guessCategory(l)) =>
  `가계부: ${[`${l.date}${l.time ? ` ${l.time}` : ''}`, LEDGER_KIND[l.kind], money(l.amount, l.cur), l.shop, l.item && `물품 ${l.item}`, category, l.method].filter(Boolean).join(', ')}`;

export type LedgerNote = Note & { ledger: Ledger };
export const isLedger = (n: Note): n is LedgerNote => !!n.ledger && !n.trashed && !n.locked;
/** 그달의 내역을 새것부터 */
export const monthLedger = (notes: Note[], month: string): LedgerNote[] =>
  notes.filter(isLedger).filter((n) => n.ledger.date.startsWith(month)).sort((a, b) => b.ledger.date.localeCompare(a.ledger.date) || (b.ledger.time ?? '').localeCompare(a.ledger.time ?? '') || b.createdAt - a.createdAt);

export interface Totals {
  out: number;
  in: number;
  /** 쓴 돈이 많은 분류부터 */
  by: [string, number][];
  /** 외화는 원화와 더할 수 없어 따로 모은다 */
  foreign: [string, number][];
}
export function totals(list: Note[], fill: (l: Ledger) => Filled): Totals {
  const [by, foreign] = [new Map<string, number>(), new Map<string, number>()];
  let [out, income] = [0, 0];
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  for (const { ledger: l } of list) {
    if (!l) continue;
    const c = fill(l).category;
    if (c === MOVED) continue;
    if (l.cur) {
      if (l.kind !== 'in') add(foreign, l.cur, l.kind === 'out' ? l.amount : -l.amount);
    } else if (l.kind === 'in') income += l.amount;
    else {
      const n = l.kind === 'out' ? l.amount : -l.amount;
      out += n;
      add(by, c, n);
    }
  }
  return { out, in: income, by: [...by].filter(([, n]) => n).sort((a, b) => b[1] - a[1]), foreign: [...foreign].filter(([, n]) => n) };
}

/** 엑셀이 수식으로 읽을 수 있는 글자로 시작하면 앞에 작은따옴표를 붙인다. 알림에서 온 글이 섞이기 때문이다. */
const cell = (v: string | number | undefined) => {
  const s = typeof v === 'number' ? String(v) : (v ?? '').replace(/\s+/g, ' ').trim();
  const safe = typeof v !== 'number' && /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** 날짜가 이른 것부터. 엑셀이 한글을 제대로 읽도록 앞에 BOM을 붙인다. */
export function ledgerCsv(list: Note[], fill: (l: Ledger) => Filled): string {
  const rows = [...list].reverse().flatMap((n) => {
    const l = n.ledger;
    if (!l) return [];
    const f = fill(l);
    return [[l.date, l.time, LEDGER_KIND[l.kind], l.kind === 'out' ? l.amount : -l.amount, l.cur ?? 'KRW', f.shop, f.item, f.category, l.method, n.text]];
  });
  return `\ufeff${[['날짜', '시각', '구분', '금액(쓴 돈은 +)', '통화', '거래처', '구매 물품', '분류', '수단', '메모'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
