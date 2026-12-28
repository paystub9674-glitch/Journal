/*
 * 저장소(IndexedDB)와 똑같이 쓰는 메모리. 고른 폴더만 연 화면(room/)은 이 컴퓨터에 아무것도 남기지 않으려고 이것을 쓴다.
 * 창을 닫거나 새로 고치면 모두 사라진다. db.ts가 쓰는 것만 있다.
 * 트랜잭션은 온 차례대로 하나씩 하고, 할 일이 남지 않으면 저절로 끝난다. 그래서 읽고 고쳐 쓰는 사이에 다른 것이 끼어들지 못한다.
 */
/** 저장소마다 이름표로 쓰는 칸. null이면 따로 적는다 */
const KEYS = { notes: 'id', files: 'id', kv: null, wiki: 'key', versions: 'key', drive: 'key', turns: null } as const;
type Name = keyof typeof KEYS;
type Query = string | IDBKeyRange | undefined;

/** 화면이 가려져 있어도 늦춰지지 않게 타이머를 쓰지 않는다 */
const later = (() => {
  const { port1, port2 } = new MessageChannel();
  const jobs: (() => void)[] = [];
  port1.onmessage = () => jobs.shift()!();
  // 시험할 때 Node가 이것 때문에 끝나지 않는 일이 없게 한다
  (port1 as { unref?: () => void }).unref?.();
  return (fn: () => void) => { jobs.push(fn); port2.postMessage(0); };
})();

const fits = (q: Query, k: string) => q === undefined || (typeof q === 'string' ? q === k : q.includes(k));

export function memoryBase() {
  const all = new Map<Name, Map<string, unknown>>((Object.keys(KEYS) as Name[]).map((n) => [n, new Map()]));
  let last: Promise<void> = Promise.resolve();

  function transaction(names: Name | Name[], _mode?: string, _o?: unknown) {
    const turn = last;
    let free!: () => void;
    last = new Promise((f) => (free = f));
    let end!: () => void;
    const done = new Promise<void>((f) => (end = f));
    let [busy, over] = [0, false];
    // 방금 끝난 일을 기다리던 쪽이 다음 일을 시킬 틈을 준 다음에 끝낸다
    const rest = () => later(() => {
      if (busy || over) return;
      over = true;
      free();
      end();
    });
    void turn.then(rest);
    const act = async <T>(fn: () => T): Promise<T> => {
      if (over) throw new DOMException('끝난 트랜잭션입니다', 'TransactionInactiveError');
      busy++;
      try {
        await turn;
        return fn();
      } finally {
        busy--;
        rest();
      }
    };
    const objectStore = (name: Name) => {
      const rows = all.get(name)!;
      /** 꺼낸 것을 고쳐도 둔 것이 바뀌지 않는다 */
      const read = (k: string) => structuredClone(rows.get(k));
      const list = (q: Query) => [...rows.keys()].filter((k) => fits(q, k)).sort((a, b) => (a < b ? -1 : 1));
      const put = (v: unknown, key?: string) => act(() => {
        const k = KEYS[name] === null ? key! : ((v as Record<string, unknown>)[KEYS[name]] as string);
        rows.set(k, structuredClone(v));
        return k;
      });
      const cursorAt = (keys: string[], i: number): unknown => {
        while (i < keys.length && !rows.has(keys[i])) i++;
        if (i >= keys.length) return null;
        const key = keys[i];
        return {
          key,
          primaryKey: key,
          value: read(key),
          update: (v: unknown) => act(() => { rows.set(key, structuredClone(v)); return key; }),
          delete: () => act(() => void rows.delete(key)),
          continue: () => act(() => cursorAt(keys, i + 1))
        };
      };
      return {
        get: (k: string) => act(() => read(k)),
        getKey: (k: string) => act(() => (rows.has(k) ? k : undefined)),
        getAll: (q?: Query) => act(() => list(q).map(read)),
        getAllKeys: (q?: Query) => act(() => list(q)),
        count: (q?: Query) => act(() => list(q).length),
        put,
        delete: (q: Query) => act(() => list(q).forEach((k) => rows.delete(k))),
        clear: () => act(() => rows.clear()),
        openCursor: (q?: Query) => act(() => cursorAt(list(q), 0))
      };
    };
    return { objectStore, store: objectStore(Array.isArray(names) ? names[0] : names), done, commit() {}, abort() {} };
  }
  type Store = ReturnType<ReturnType<typeof transaction>['objectStore']>;
  const one = <K extends keyof Store>(what: K) => (name: Name, ...a: Parameters<Store[K]>) => (transaction(name).store[what] as (...x: unknown[]) => unknown)(...a);
  return {
    transaction,
    get: one('get'), getKey: one('getKey'), getAll: one('getAll'), getAllKeys: one('getAllKeys'), count: one('count'),
    put: one('put'), delete: one('delete'), clear: one('clear'),
    close() {}
  };
}
