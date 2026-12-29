import { uid } from '../core/model';
import type { Draft } from './field';
import { place, type Stroke } from './ink';
import { MM } from './look';
import { outline } from './shapes';
import type { V } from './walls';

/*
 * 제도의 원. 가운데에서 바깥으로 끌고 반지름이나 지름을 적는다. 적지 않으면 끈 만큼 놓인다.
 * 좌표는 모두 첫 쪽의 좌표이고, 종이 1은 MM밀리미터다.
 */

/** 적지 않고 끈 만큼 둘 때 끊는 단위(mm) */
const ROUND = 10;
const f3 = (n: number) => +n.toFixed(3);
const comma = (n: number) => n.toLocaleString('ko-KR');

export interface CircleInfo {
  /** 원이 바뀔 때마다 달라진다 */
  n: number;
  text: string;
  typed: boolean;
  /** 끈 길이. 지름으로 적는 중이면 지름이다 */
  drawn: string;
  /** 반지름이 아니라 지름을 적는다 */
  dia: boolean;
}
interface Host {
  pages: () => Record<number, readonly Stroke[]>;
  /** 쪽 하나의 높이 */
  high: () => number;
  pen: () => { c: string; w: number };
  /** 지름으로 적는지 */
  dia: () => boolean;
  commit: (d: Draft) => void;
  changed: (i: CircleInfo | null) => void;
}

export class CirclePen {
  /** 원의 가운데 */
  at: V | null = null;
  /** 끈 반지름(mm) */
  private drawn = 0;
  private typed = '';
  private moving = false;
  private n = 0;

  constructor(private host: Host) {}

  /** 그리는 중인지 */
  get open() {
    return !!this.at;
  }
  /** 크기를 적는 중인지 */
  get asking() {
    return !!this.at && !this.moving;
  }
  /** 반지름(mm). 적은 것이 있으면 그것이다 */
  get mm() {
    return this.typed ? +this.typed / (this.host.dia() ? 2 : 1) : this.drawn;
  }
  /** 놓일 원 */
  get ring(): { at: V; r: number } | null {
    return this.at && this.mm > 0 ? { at: this.at, r: this.mm / MM } : null;
  }

  start(p: V) {
    this.close();
    this.at = [f3(p[0]), f3(p[1])];
    this.drawn = 0;
    this.moving = true;
  }
  /**
   * @param p 펜의 자리
   * @param exact 달라붙은 자리라 그 점을 지나게 한다
   * @param done 펜을 뗐다. 숫자를 적을 차례다
   */
  aim(p: V, exact: boolean, done: boolean) {
    const mm = Math.hypot(p[0] - this.at![0], p[1] - this.at![1]) * MM;
    this.drawn = exact ? Math.round(mm) : Math.max(ROUND, Math.round(mm / ROUND) * ROUND);
    this.moving = !done;
    if (!done) return;
    this.n++;
    this.tell();
  }
  key(d: string) {
    if (this.asking) this.type((this.typed + d).replace(/^0+/, '').slice(0, 6));
  }
  back() {
    if (this.asking) this.type(this.typed.slice(0, -1));
  }
  private type(s: string) {
    this.typed = s;
    this.tell();
  }
  /** 원을 놓는다 */
  close() {
    const c = this.asking ? this.ring : null;
    if (!this.at) return;
    this.end();
    if (!c) return;
    const g: Stroke['g'] = { k: 'ellipse', p: [...c.at, f3(c.r), f3(c.r), 0] };
    const pages = this.host.pages();
    const h = this.host.high();
    const page = Math.max(0, Math.floor(c.at[1] / h));
    const s: Stroke = { id: uid(), t: 'pen', ...this.host.pen(), p: outline(g).flatMap(([x, y]) => [x, y, 0.5]), g, at: Date.now(), ms: 0 };
    this.host.commit(new Map([[page, [...(pages[page] ?? []), page ? place(s, 1, 0, -page * h) : s]]]));
  }
  /** 그리던 원을 버린다 */
  drop() {
    if (this.at) this.end();
  }
  private end() {
    this.at = null;
    this.typed = '';
    this.moving = false;
    this.host.changed(null);
  }
  /** 적는 창을 고친다. 반지름과 지름을 바꾸었을 때도 부른다 */
  tell() {
    if (this.asking) this.host.changed({ n: this.n, text: this.typed && comma(+this.typed), typed: !!this.typed, drawn: comma(this.drawn * (this.host.dia() ? 2 : 1)), dia: this.host.dia() });
  }
}
