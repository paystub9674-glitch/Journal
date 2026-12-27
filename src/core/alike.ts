/*
 * 메모와 일정 가운데 비슷한 것 찾기. 이 기기 안에서만 셈하고 아무 데도 보내지 않는다.
 * 우리말은 낱말 끝에 토씨가 붙으므로(회의가, 회의록) 두 글자씩 잘라 견준다. 드물게 나오는 토막이 같을수록, 제목에서 같을수록 높게 친다.
 */
export interface Words { title: string; body?: string }

/** 앞부분만 견준다. 긴 메모가 많아도 바로 뜬다. */
const MOST = 1500;
/** 어디에나 나와서 비슷한지를 말해 주지 않는 토막 */
const COMMON = new Set('니다 습니 합니 입니 에서 으로 하는 하고 있는 있습 없습 까지 부터 에게 이다 었다 았다 한다 된다 하기 해서 에는 에도 들이 들을 그리 리고 그래 래서 https http www com co kr the and for you of to in is on at'.split(' '));

/** 글을 토막으로. 로마자는 낱말째로, 숫자는 네 자리부터(연도나 번호) 센다. */
function* bits(s: string): Generator<string> {
  for (const [w] of s.slice(0, MOST).normalize('NFC').toLowerCase().matchAll(/[a-z][a-z0-9]*|\d+|[가-힣]+|[\p{L}]+/gu)) {
    if (/^[a-z]/.test(w)) { if (w.length > 1 && !COMMON.has(w)) yield w; }
    else if (/^\d/.test(w)) { if (w.length > 3) yield w; }
    else for (let i = 0; i + 2 <= w.length; i++) {
      const g = w.slice(i, i + 2);
      if (!COMMON.has(g)) yield g;
    }
  }
}

/**
 * 비슷한 것을 비슷한 차례로. 닮은 데가 없으면 비어 있다.
 * @param near 같은 만큼 비슷할 때 앞세울 정도(0~1). 가까운 날의 일정을 위로 올린다
 */
export function alike<T>(of: Words, list: T[], words: (x: T) => Words, most = 6, near: (x: T) => number = () => 0): T[] {
  const want = new Map<string, number>();
  for (const g of bits(of.body ?? '')) want.set(g, 1);
  for (const g of bits(of.title)) want.set(g, 3);
  if (!want.size || !list.length) return [];
  const df = new Map<string, number>();
  const found = list.map((x) => {
    const { title, body } = words(x);
    const got = new Map<string, number>();
    let size = 0;
    for (const [s, w] of [[title, 3], [body ?? '', 1]] as const)
      for (const g of bits(s)) {
        size++;
        if (want.has(g)) got.set(g, (got.get(g) ?? 0) + w);
      }
    for (const g of got.keys()) df.set(g, (df.get(g) ?? 0) + 1);
    return { x, got, size };
  });
  const avg = found.reduce((n, f) => n + f.size, 0) / found.length || 1;
  const rare = (g: string) => Math.log(1 + (list.length - df.get(g)! + 0.5) / (df.get(g)! + 0.5));
  const scored = found
    .map(({ x, got, size }) => {
      let score = 0;
      let title = false;
      for (const [g, n] of got) {
        score += want.get(g)! * rare(g) * ((n * 2.2) / (n + 1.2 * (0.4 + 0.6 * (size / avg))));
        title ||= want.get(g)! > 1 || n >= 3;
      }
      // 본문끼리 두어 토막 같은 것은 우연이다
      return { x, score: title || got.size > 3 ? score * (1 + 0.3 * near(x)) : 0 };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  // 가장 비슷한 것에 견주어 한참 못한 것은 뺀다
  return scored.filter((r) => r.score >= scored[0].score * 0.25).slice(0, most).map((r) => r.x);
}
