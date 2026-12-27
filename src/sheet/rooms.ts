import { uid } from '../core/model';
import { dimText } from './dims';
import { areaLine, type Area } from './area';
import type { As, Draft, Field } from './field';
import { boxOf, place, type Stroke } from './ink';
import { dist, type V } from './walls';

/** 방 이름과 천장 높이, 면적. 이 기능이 없는 옛 앱에서는 x에 적힌 두 줄짜리 글로 보인다. */
export interface RoomTag {
  /** 이름. 펜으로 쓴 방이면 비어 있다. */
  n: string;
  /** 천장 높이(mm). 적지 않았으면 0 */
  c: number;
  /** 잰 면적 */
  m?: Area;
}
/** 고를 수 있는 방 이름. 여기 없는 이름은 펜으로 쓴다. */
export const ROOMS = ['사무실', '회의실', '임원실', '탕비실', '창고', '서버실', '라운지', '접견실'];
const HIGH = 18;
const INK = '#1d2321';

export const roomText = ({ n, c, m }: RoomTag) => [n, c ? `CH ${dimText(c)}` : '', m ? areaLine(m.v) : ''].filter(Boolean).join('\n');
/** 가운데가 at에 오도록 놓은 방 이름 */
export function roomStroke(at: V, r: RoomTag, more: Partial<Stroke> = {}): Stroke {
  const s: Stroke = { id: uid(), t: 'pen', c: INK, w: 1.5, at: Date.now(), ms: 0, ...more, p: [0, 0, 0.5], x: { s: roomText(r), h: more.x?.h ?? HIGH }, r };
  const b = boxOf(s);
  return { ...s, p: [+(at[0] - b[2] / 2).toFixed(2), +(at[1] - b[3] / 2).toFixed(2), 0.5] };
}
const middle = (s: Stroke): V => {
  const b = boxOf(s);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
};

/** 짚은 자리의 방 이름 */
export function hitRoom(rooms: Field['rooms'], [x, y]: V, r: number, as: As = (s) => s): Field['rooms'][number] | null {
  return rooms.map((o) => {
    const b = boxOf(as(o.s) ?? o.s);
    return { o, d: dist([x, y], [Math.min(b[2], Math.max(b[0], x)), Math.min(b[3], Math.max(b[1], y))]) };
  }).filter((q) => q.d < r).sort((a, b) => a.d - b.d)[0]?.o ?? null;
}

/** 방 이름을 고르는 창에 보일 것 */
export interface RoomInfo {
  /** 다른 방으로 바뀔 때마다 달라진다 */
  n: number;
  name: string;
  /** 천장 높이 */
  text: string;
  /** 잰 면적. 없으면 비어 있다. */
  area: string;
  has: boolean;
}
interface Host {
  pages: () => Record<number, readonly Stroke[]>;
  high: () => number;
  commit: (d: Draft) => void;
  changed: (i: RoomInfo | null) => void;
}

/** 방 이름을 고르고 천장 높이를 적는 일. 좌표는 모두 첫 쪽의 좌표다. */
export class RoomPad {
  private at: { p: V; id: string; old: { page: number; s: Stroke } | null } | null = null;
  private now: RoomTag = { n: '', c: 0 };
  /** 높이를 고치려고 처음 누른 숫자는 전의 값을 지우고 새로 적는다 */
  private fresh = true;
  private n = 0;
  /** 고르는 중인 것을 넣어 본 모습. 닫으면 이대로 남는다. */
  preview: Draft | null = null;

  constructor(private host: Host) {}

  get open() {
    return !!this.at;
  }
  /** 아직 남기지 않은 것이 있는지 */
  get typing() {
    return !!this.preview;
  }
  /** 적고 있는 획 */
  get id(): string | null {
    return this.at?.id ?? null;
  }
  /** 이름이 놓일 자리 */
  get spot(): V | null {
    return this.at?.p ?? null;
  }

  /** 빈 자리면 새로 적고, 이미 적은 이름이면 고친다 */
  start(p: V, old: { page: number; s: Stroke } | null) {
    this.save();
    this.at = { p: old ? middle(old.s) : p, id: old?.s.id ?? uid(), old };
    this.now = { ...(old?.s.r ?? { n: '', c: 0 }) };
    this.fresh = true;
    this.n++;
    this.tell();
  }
  /** 한 번 더 누르면 뺀다 */
  name(n: string) {
    this.now.n = this.now.n === n ? '' : n;
    this.write();
  }
  key(d: string) {
    const was = this.fresh || !this.now.c ? '' : String(this.now.c);
    this.fresh = false;
    this.now.c = +(was + d).slice(0, 5);
    this.write();
  }
  back() {
    this.now.c = this.fresh ? 0 : Math.floor(this.now.c / 10);
    this.fresh = false;
    this.write();
  }
  /** 적어 둔 면적을 뺀다 */
  bare() {
    delete this.now.m;
    this.write();
  }
  /** 고르던 것을 버리고 닫는다 */
  clear() {
    this.preview = this.at = null;
    this.tell();
  }
  private write() {
    const t = this.at;
    if (!t) return;
    const h = this.host.high();
    const pages = this.host.pages();
    const page = t.old?.page ?? Math.max(0, Math.floor(t.p[1] / h));
    const list = pages[page] ?? [];
    const s = roomText(this.now) ? roomStroke(t.p, { ...this.now }, { id: t.id, ...(t.old ? { c: t.old.s.c, w: t.old.s.w, at: t.old.s.at, x: t.old.s.x } : {}) }) : null;
    const to = s && page ? place(s, 1, 0, -page * h) : s;
    // 모두 비우면 적어 둔 이름을 지운다
    const after = t.old ? list.flatMap((x) => (x.id === t.id ? (to ? [to] : []) : [x])) : to ? [...list, to] : list;
    this.preview = t.old || to ? new Map([[page, after]]) : null;
    this.tell();
  }

  save() {
    const d = this.preview;
    this.preview = null;
    if (d) this.host.commit(d);
  }
  close() {
    if (!this.at) return;
    this.save();
    this.at = null;
    this.tell();
  }
  /** 적어 둔 이름을 지운다 */
  drop() {
    const t = this.at;
    this.at = this.preview = null;
    if (t?.old) this.host.commit(new Map([[t.old.page, (this.host.pages()[t.old.page] ?? []).filter((s) => s.id !== t.id)]]));
    this.tell();
  }
  private tell() {
    this.host.changed(this.at ? { n: this.n, name: this.now.n, text: this.now.c ? dimText(this.now.c) : '', area: this.now.m ? areaLine(this.now.m.v) : '', has: !!this.at.old } : null);
  }
}
