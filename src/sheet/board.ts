import { uid } from '../core/model';
import { buzz } from '../ui/haptic';
import { dimEnds, given, redim, sameSpan, type DimKind, type DimStyle } from './dims';
import { carried } from './area';
import { alignDims, offDims, type Aligned } from './align';
import { CirclePen, type CircleInfo } from './circle';
import { AT_END, LinePen, readWay, type Halt, type LineInfo } from './draft';
import { edgeWalls, regrow, tieOf } from './gaps';
import { lengthOf as inMm, sizeDims } from './infer';
import { dimsOf, fieldOf, fixDims, hitDim, tied, type Field } from './field';
import type { Clash } from './fit';
import { AREA_ALPHA, boxOf, enclosed, erase, hitStroke, inkBounds, lastUsed, paintInk, paintLabel, paintPattern, place, roomOf, spanOf, tidy, trails, type Box, type InkDoc, type Pattern, type Stroke } from './ink';
import { CAD_INKS, isPlan, MM, modeOf, PAPER, PER, seen, SHEET, tall, type Look, type Mode, type Tone } from './look';
import { Pad, type PadInfo } from './pad';
import { areaOf, BLUE, crossed, labels, lengthOf, stroke, type V } from './measure';
import { Feeler, isExact, tiltOf, wayOfPen, type Nib } from './nibs';
import { mirrored, twinOf, waysOf, type Twin } from './mirror';
import { cycle, hitOpen, isOpen, LEAST, mirror, openEnds, openStroke, paperScale, reopen, seatOn, stretch, turn, usual, USUAL, type DoorKind, type OpenAt, type OpenKind } from './opens';
import { guides, hold, roundsOf, SNAPS, snapTo, spotAt, spotsOf, TRACK, type Ray, type Snaps, type Spot as Pin, type Track } from './osnap';
import { hitRoom, RoomPad, type RoomInfo } from './rooms';
import { WetPencil } from './pencil';
import { GAP as BONE, Spine } from './ribbon';
import { drag, outline, recognize, type Geo } from './shapes';
import { artOf, backOf, besideSym, CORNER, corners, flipped, frameOf, hitSym, inSym, isSym, leans, lapOf, refit, resit, rowOf, seatSym, spun, SIZE, sized, sizeOf, symFills, symOf, symStroke, symTexts, together, turned, type Art, type Frame, type Side, type Sym, type SymAt, type SymItem } from './symbols';
import { Stamps } from './stamps';
import { crossings, fillet, sweep, type Cut, type CutOptions } from './trim';
import { paintUnder, underBox, underWalls, type Under } from './under';
import { Survey, type SurveyInfo, type SurveyKind } from './survey';
import { Steady, type Tune } from './tune';
import type { Catch, PageSource, Spot } from './source';
import { planOn, rescale, toPt } from './over';
import type { Hit } from './seek';
import { cover, dist, hitWall, join, linked, onWall, TOUCH, wallsIn, type Wall } from './walls';

/** measure는 도면의 축척으로 재는 것이고, dim은 종이의 벽에 적는 치수다. line은 제도펜이고, trim, extend, fillet은 벽을 자르고 늘이고 모서리로 잇는다. door, window, room, sym은 종이에 문과 창, 방 이름, 블록을 놓는다. */
export type Tool = 'hand' | 'line' | 'pen' | 'mark' | 'erase' | 'lasso' | 'measure' | 'dim' | 'door' | 'window' | 'room' | 'sym' | 'trim' | 'extend' | 'fillet' | 'circle' | SurveyKind;
/** 자주 쓰는 펜 하나 */
export interface FavPen { nib: Nib | null; ink: string; size: number }
export interface PenSettings {
  tool: Tool;
  /** 새 펜의 종류. null이면 예전부터 있던 펜이다. */
  nib: Nib | null;
  favs: FavPen[];
  ink: string;
  size: number;
  markInk: string;
  markSize: number;
  eraser: number;
  /** 지우개가 획을 통째로 지운다 */
  whole: boolean;
  /** 손가락으로도 쓴다 */
  finger: boolean;
  /** 펜을 떼지 않고 기다리면 반듯한 도형으로 바꾼다 */
  snap: boolean;
  /** 잴 때 길이가 아니라 면적을 잰다 */
  area: boolean;
  /** 반듯하게 바꾸기까지 멈추어 기다리는 시간(ms) */
  hold: number;
  /** 새 종이의 치수선 모양과 글자 높이 */
  dim: DimKind;
  dimSize: number;
  /** 놓을 문의 종류 */
  door: DoorKind;
  /** 문과 창의 종류마다 마지막에 고른 너비(mm) */
  wide: Record<OpenKind, number>;
  /** 스케치의 도구줄을 오른쪽에 둔다 */
  right: boolean;
  /** 놓을 블록의 이름표. 최근에 쓴 것은 core/symbols.ts에 있다 */
  sym: string;
  /** 블록을 늘어놓을 때 하나 걸러 하나씩 거울에 비춘 모습으로 놓는다 */
  mirror: boolean;
  /** 복사할 때 마지막에 적은 거리(mm) */
  apart: number | null;
  /** OSNAP과 객체 추적 */
  snaps: Snaps;
  track: Track;
  /** Trim과 Extend의 경계 */
  cut: CutOptions;
  /** Fillet의 반지름(mm). 0이면 뾰족한 모서리로 잇는다. */
  round: number;
  /** 둥근 모서리만 더하고 원래 선은 자르지 않는다 */
  roundOnly: boolean;
  /** 원을 반지름이 아니라 지름으로 적는다 */
  dia: boolean;
}
export const PEN_DEFAULTS: PenSettings = { tool: 'hand', nib: null, favs: [], ink: '#1d2321', size: 2.5, markInk: '#ffd400', markSize: 16, eraser: 14, whole: true, finger: false, snap: true, area: false, hold: 400, dim: 'tick', dimSize: 16, door: 'swing', wide: USUAL, right: false, sym: '', mirror: true, apart: null, snaps: SNAPS, track: TRACK, cut: { edge: false, body: false }, round: 0, roundOnly: false, dia: false };
/** 제도를 처음 쓸 때의 설정. 필기의 설정과 따로 기억한다. */
export const PLAN_DEFAULTS: PenSettings = { ...PEN_DEFAULTS, tool: 'line', ink: CAD_INKS[0] };
/** 제도에서만 쓰는 도구 */
export const PLAN_TOOLS: readonly Tool[] = ['line', 'circle', 'door', 'window', 'room', 'sym', 'dim', 'trim', 'extend', 'fillet', 'dist', 'space'];
/** 제도에서 재는 도구 */
const surveyOf = (t: Tool): SurveyKind | null => (t === 'dist' || t === 'space' ? t : null);
/** 이미 그린 벽을 고치는 도구 */
const EDITS: readonly Tool[] = ['trim', 'extend', 'fillet'];

export interface BoardInfo {
  page: number;
  pages: number;
  zoom: number;
  undo: boolean;
  redo: boolean;
  /** 적은 값과 그린 길이가 다른 치수의 수. 제도에서만 센다. */
  off: number;
}
/** 재고 있는 것 */
export interface GaugeInfo {
  page: number;
  points: number;
  /** 축척을 모르면 null. 아래 값들은 mm다. */
  scale: number | null;
  length: number;
  /** 마지막 점에서 첫 점까지. 둘레를 셈할 때 더한다. */
  closing: number;
  area: number;
  crossed: boolean;
  /** 눈으로 짚어 잰 것이면 화면 한 점의 길이(mm). 도면 좌표로 쟀으면 0 */
  rough: number;
}
/** 올가미로 고른 것 */
export interface PickInfo {
  count: number;
  /** 글자로 바꿀 수 있는 펜 획이 있는지 */
  words: boolean;
  /** 손가락으로 길게 눌러 고른 벽: 이어진 것까지 골랐으면 true, 하나만이면 false. 이어진 것이 없으면 null */
  linked: boolean | null;
  /** 치수 하나만 골랐는지 */
  dim: boolean;
  /** 문이나 창 하나만 골랐으면 그 종류 */
  open: OpenKind | null;
  /** 그 너비(mm). 실제 크기로 그리는 제도에서만 안다. */
  wide: number | null;
  /** 고른 것이 모두 블록이면 그 수 */
  syms: number;
  /** 치수에 맞춰 크기를 바꿀 수 있는 블록이 있는지 */
  fit: boolean;
  /** 블록으로 담을 그림이 있는지 */
  art: boolean;
}
export const NO_PICK: PickInfo = { count: 0, words: false, linked: null, dim: false, open: null, wide: null, syms: 0, fit: false, art: false };
export interface Hooks {
  pad: (i: PadInfo | null) => void;
  room: (i: RoomInfo | null) => void;
  line: (i: LineInfo | null) => void;
  circle: (i: CircleInfo | null) => void;
  /** 고른 것을 옮기려고 끌기를 기다리는지 */
  carry: (on: boolean) => void;
  /** 벽이 없는 데에 문이나 창을 놓으려 했다 */
  noWall: () => void;
  /** 놓을 블록을 고르지 않은 채로 빈 곳을 눌렀다 */
  noSym: () => void;
  /** 거리를 정해 복사하는 중: 거리를 적는 중(ask), 복사할 쪽을 고르는 중(aim), 끝났으면 null */
  twin: (step: 'ask' | 'aim' | null) => void;
  /** 서랍에 적어 둔, 벽에 댈 쪽 */
  back: (id: string) => Side | undefined;
  /** 벽에 붙은 블록을 돌렸다. 다음부터 그 쪽을 벽에 댄다. */
  turned: (id: string, back: Side) => void;
  /** 할 수 없는 까닭을 알린다 */
  say: (text: string) => void;
  /** 제도에서 재고 있는 값 */
  survey: (i: SurveyInfo | null) => void;
  /** Fillet에서 첫 선을 골랐는지, 방금 벽을 자르거나 이었는지 */
  cut: (half: boolean, done?: boolean) => void;
  /** 종이에 블록을 놓았다 */
  placed: (id: string) => void;
  pick: (i: PickInfo) => void;
  info: (i: BoardInfo) => void;
  gauge: (i: GaugeInfo) => void;
  changed: () => void;
  /** 지우거나 고르려 한 것이 제도로 그린 것(plan)이거나 필기로 쓴 것(note)뿐이라 여기서는 고칠 수 없다 */
  other: (where: 'plan' | 'note') => void;
  /** 축척을 맞추려고 대 본 블록대로라면 1pt가 몇 mm인지. 치웠으면 null */
  trial: (mm: number | null) => void;
  /** 손 도구일 때 펜이 닿으면 쓰기 도구로 바꾼다 */
  tool: (t: Tool) => void;
}

/** 축척을 맞추려고 도면에 겹쳐 보이는 블록의 색 */
const TRIAL = '#d6249f';
/** 제도펜으로 긋는 선. 어두운 바탕에서도 또렷하다. */
const SKY = '#4aa8ff';
/** 잘라 낼 선 */
const RED = '#ff453a';
/** 점 위에 이만큼(ms) 머물면 그 점을 잡아 두고 거기서 뻗는 선을 따라간다 */
const DWELL = 350;
/** 쪽의 폭을 모두 이 값으로 맞춰 세로로 잇는다 */
const W = 1000;
const GAP = 14;
/** 올가미로 고른 것의 모서리를 잡는 거리(px) */
const GRIP = 9;
const GRIP_TOUCH = 22;
/** 멈춘 손도 조금은 떨리므로 이 안의 움직임은 멈춘 것으로 본다 */
const HOLD_PX = 8;
const PALM_MS = 500;
/** 펜 끝이 갈 자리를 이만큼(ms) 앞질러 그린다. 길면 선이 펜에 붙지만 빗나간 선이 그려졌다 사라진다. */
const AHEAD = 20;
/** 보이는 쪽의 획이 이보다 많으면 움직이는 동안은 간단히 칠한다 */
const MANY = 400;

/** 점을 다시 잡거나 찍을 때 이만큼 가까우면 같은 자리로 본다(px) */
const CATCH_PX = 13;
const TOUCH_PX = 24;
const PRESS_MS = 320;
/** 종이에서 손가락 하나로: 이만큼 움직이면 옮기는 것, 이만큼 누르고 있으면 고르는 것이다 */
const SLOP = 9;
const LONG_MS = 480;
/** 손가락 여러 개로 톡 두드린 것으로 보는 시간 */
const TAP_MS = 380;
/** 이보다 넓게 닿은 것은 손바닥이다 */
const PALM_PX = 60;
/** 벽과 모서리에 달라붙는 거리와, 손가락과 펜으로 짚은 것으로 보는 거리(px) */
const JOIN_PX = 16;
const FINGER_PX = 24;
const PEN_PX = 16;
/** 문과 창은 벽에서 이만큼(px) 떨어진 데를 눌러도 그 벽에 놓인다. 옮기는 중에는 더 멀어도 된다. */
const SEAT_PX = 34;
const SLIDE_PX = 90;
/** 블록은 벽과 옆의 블록에 이만큼(px) 가까우면 달라붙는다 */
const SYM_PX = 20;
/** 밑 도면에서 블록과 벽이 달라붙을 선과, 면적의 둘레를 맞출 선의 가장 짧은 길이(종이 1은 10 mm) */
const [NEAR_SEG, FAR_SEG] = [15, 50];
/** 블록의 손잡이. 작은 블록도 HOLD_BOX보다 좁게는 두르지 않고, 돌리는 손잡이와 줄 손잡이는 그 밖으로 이만큼 나와 있다. */
const HOLD_BOX = 56;
const HOLD_OUT = 30;
/** 필기에서 종이 밖을 이만큼(화면에 대한 비율)까지 끌 수 있고, 손을 떼면 되돌린다 */
const BEYOND = 0.12;
/** 제도에서 볼 수 있는 가장 먼 곳(쪽 좌표). 3 km 남짓이라 끝이 없는 것과 같다. */
const FAR = 300_000;
/** 제도에서 가장 크게 확대하면 종이 1이 이만큼(px)이다 */
const CLOSE = 14;
/** 제도의 모눈 간격(쪽 좌표). 1 m, 5 m, 10 m … */
const GRID = [100, 500, 1000, 5000, 10_000];
/** 이만큼 기울어진 것까지는 가로세로로 맞춘다 */
const LEVEL = (1.2 * Math.PI) / 180;

/** 점 하나를 찍거나 옮기는 중. on이 아니면 화면을 옮기려는 것일 수도 있다. */
interface Aim { pointer: number; index: number; from: { x: number; y: number }; at: { x: number; y: number }; on: boolean; touch: boolean; timer?: ReturnType<typeof setTimeout> }

/** 문이나 창을 새로 놓거나(new), 벽을 따라 옮기거나(move), 한쪽 끝(a, b)을 끌어 너비를 바꾸는 중 */
interface Slide {
  pointer: number;
  touch: boolean;
  how: 'new' | 'move' | 'a' | 'b';
  from: { x: number; y: number };
  k: OpenKind;
  /** 이미 놓여 있던 것 */
  o: OpenAt | null;
  /** 새로 놓을 때 처음 누른 벽, 옮길 때 지금 놓여 있는 벽 */
  wall: Wall | null;
  /** 손을 떼면 놓일 모습 */
  now: Stroke | null;
  moved: boolean;
  /** 길게 눌렀다 */
  held: boolean;
  /** 옮긴 뒤에도 고른 채로 둔다 */
  keep: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** 블록을 새로 놓거나(new), 옮기거나(move), 모서리를 끌거나(size), 돌리거나(turn), 줄지어 놓는(row) 중 */
interface Put {
  pointer: number;
  touch: boolean;
  how: 'new' | 'move' | 'size' | 'turn' | 'row';
  from: { x: number; y: number };
  /** 이미 놓여 있던 것 */
  o: SymAt | null;
  y: Sym;
  /** 시작할 때의 자리 */
  base: Frame;
  back: Side;
  corner: number;
  /** 줄 손잡이를 끌지 않고 눌렀을 때 하나 더 놓을 쪽 */
  way: V;
  /** 손을 떼면 놓일 모습. 줄지어 놓을 때는 더 놓을 것들이다. */
  now: Stroke[];
  /** 달라붙은 데가 바뀌면 떨림으로 알린다 */
  stuck: string;
  label: string;
  moved: boolean;
  held: boolean;
}
/** 블록의 손잡이. 숫자는 모서리의 번호 */
type Hold = number | 'turn' | 'row0' | 'row1' | 'row2' | 'row3' | 'in';

interface Slot { s: number; y: number; h: number; pw: number; ph: number }
interface Part extends Spot { c: HTMLCanvasElement }
interface Live {
  pointer: number;
  pen: boolean;
  page: number;
  s: Stroke;
  /** 지우개면 지우기 전의 쪽들 */
  rub: Map<number, readonly Stroke[]> | null;
  /** 새 펜의 굵기를 정한다 */
  feel: Feeler | null;
  /** 떨림 거르개. 손떨림을 맞춘 새 펜에만 있다. */
  calm: Steady | null;
  /** 만년필과 볼펜, 연필의 뼈대를 만든다 */
  spine: Spine | null;
  /** 연필로 길게 문지를 때 지나간 데를 다시 칠하지 않는다 */
  wet: WetPencil | null;
  start: number;
  still: { x: number; y: number };
  timer?: ReturnType<typeof setTimeout>;
  geo?: { base: Geo; from: [number, number] };
  /** 지우기 시작할 때의 문과 창. 첫 쪽의 좌표다. */
  gaps?: readonly OpenAt[];
  /** 끝을 붙일 벽들과 달라붙은 자리. 그 쪽의 좌표다. */
  walls?: Wall[];
  marks?: V[];
  last: [number, number];
  ahead: number[];
  /** 지우개가 여기서 고칠 수 없는 것(필기 위의 제도, 제도 밑의 필기)을 지나갔다 */
  other?: boolean;
}

/** 여러 쪽을 한 번에 고칠 수 있다. 되돌리기도 한 번에 된다. */
type Change = { page: number; before: readonly Stroke[]; after: readonly Stroke[] }[];
/** 올가미로 고른 획들. 자리는 page의 쪽 좌표로 잰다. */
interface Picked { page: number; ids: Map<number, Set<string>>; /** 기준 쪽의 좌표로 옮긴 획 */ list: Stroke[]; box: Box; /** 옮기거나 늘리는 중인 정도 */ k: number; dx: number; dy: number }
/** 올가미를 그리거나, 고른 것을 옮기거나, 모서리를 끌어 크기를 바꾸는 중 */
type Loop = { pointer: number; from: { x: number; y: number }; /** 이만큼 움직일 때까지는 그대로 둔다 */ slop?: number } & ({ k: 'draw'; page: number; pts: V[]; /** 끌지 않고 뗐을 때 블록 서랍을 연다 */ ask?: boolean } | { k: 'move'; at: V } | { k: 'size'; fixed: V; span: number });
/** 복사해 둔 획. 다른 메모의 필기에도 붙일 수 있다. */
let clip: { list: Stroke[]; box: Box; wide: number } | null = null;

/** 도면·종이를 보여 주고 필기를 받는 판. 화면 틀(React)과 떨어져 스스로 그린다. */
export class Board {
  private base = document.createElement('canvas');
  private top = document.createElement('canvas');
  private wet = document.createElement('canvas');
  /** 이 기기에서 맞춘 필압과 손떨림 */
  tune: Tune | null = null;
  private slots: Slot[] = [];
  private v = { k: 1, x: 0, y: 0 };
  private fitted = { k: 0, x: 0, y: 0 };
  private vw = 0;
  private vh = 0;
  private low = new Map<number, Spot & { c: HTMLCanvasElement }>();
  private lowBusy = new Set<number>();
  private hi = new Map<number, Part>();
  private hiJob: AbortController | null = null;
  private hiTimer?: ReturnType<typeof setTimeout>;
  private frame = 0;
  /** 화면을 옮기거나 지우는 중. 획이 많으면 그동안은 가장자리를 부드럽게 칠하지 않는다. */
  private rush = false;
  private readonly stamps = new Stamps();
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; cx: number; cy: number; k: number; x: number; y: number } | null = null;
  private trail: { x: number; y: number; t: number }[] = [];
  private fling = 0;
  private live: Live | null = null;
  private penAt = 0;
  private tapAt = { t: 0, x: 0, y: 0 };
  private past: Change[] = [];
  private picked: Picked | null = null;
  private loop: Loop | null = null;
  private lastPick = '';
  /** 폭을 화면에 가득 채웠는지 */
  private wide = false;
  private future: typeof this.past = [];
  /** 종이의 치수를 적는 숫자판. 좌표는 첫 쪽의 좌표다. */
  readonly pad: Pad;
  /** 방 이름을 고르는 창 */
  readonly rooms: RoomPad;
  /** 제도펜 */
  readonly lines: LinePen;
  /** 제도의 원 */
  readonly circle: CirclePen;
  private ring: { pointer: number; touch: boolean; from: { x: number; y: number }; moved: boolean; way: V } | null = null;
  /** 어디를 잡고 끌어도 고른 것이 옮겨진다. 단축키로 옮길 때 쓴다 */
  private carrying = false;
  /** 둘러싸지 않고 하나를 눌러도 고른다 */
  choosing = false;
  /** 제도에서 거리와 면적을 재는 일 */
  readonly survey: Survey;
  private surveying: { pointer: number; touch: boolean } | null = null;
  /** 제도펜으로 긋는 중. near면 끝점에서부터 그은 것이라 펜 끝까지가 길이다. drawn이면 뚜렷이 그어서 그은 방향을 따른다. */
  private rule: { pointer: number; touch: boolean; from: { x: number; y: number }; near: boolean; fresh: boolean; moved: boolean; drawn: boolean; halt: Halt | null } | null = null;
  /** 긋기 전에 미리 보이는 다음 선 */
  private hover: V | null = null;
  /** 종이가 제도의 크기로 그려진 것인지(look.ts) */
  private sized = false;
  private offs: number | null = null;
  /** 화면에 맞출 때 그린 것이 아니라 A4 테두리에 맞추었다 */
  private framed = false;
  private field: Field | null = null;
  /** 종이가 차지하는 왼쪽, 위, 오른쪽 끝(판 좌표) */
  private room: [number, number, number] = [0, 0, W];
  /** 종이를 손가락 하나로 만지는 중. way가 없으면 아직 옮기는 것인지 모른다. */
  private pan: { from: { x: number; y: number }; way: 'free' | 'down' | null } | null = null;
  private long?: ReturnType<typeof setTimeout>;
  private tapping?: ReturnType<typeof setTimeout>;
  /** 두세 손가락으로 두드리는 중인지 */
  private multi: { t: number; most: number; moved: boolean; palm: boolean } | null = null;
  /** 치수 도구로 두 점 사이를 긋는 중 */
  private ends: { pointer: number; touch: boolean; from: { x: number; y: number }; a: V; to: V | null } | null = null;
  private mark: { at: V; k: Catch['k'] | null; rays?: Ray[] } | null = null;
  /** 달라붙을 수 있는 점들. 종이가 바뀌면 다시 찾는다. */
  private pins: { of: Field; all: Pin[] } | null = null;
  /** 머물러 잡아 둔 점들과, 지금 머물고 있는 점 */
  private kept: Pin[] = [];
  private rest0: { pin: Pin; timer: ReturnType<typeof setTimeout> } | null = null;
  /** 벽을 자르거나 늘이거나 잇는 중. 지나온 자리와 그 결과가 든다. */
  private snip: { pointer: number; touch: boolean; from: { x: number; y: number }; last: V; spots: V[]; drawn: boolean } | null = null;
  /** 떼면 바뀔 모습 */
  private cut: Cut | null = null;
  /** Fillet에서 먼저 고른 벽과 짚은 자리 */
  private leg: { w: Wall; p: V } | null = null;
  /** 치수선을 끌어 옮기는 중 */
  private lift: { pointer: number; page: number; s: Stroke; from: { x: number; y: number }; now: Stroke | null } | null = null;
  /** 문이나 창을 놓거나 옮기는 중 */
  private slide: Slide | null = null;
  /** 누르기 전에 미리 보이는 문이나 창 */
  private ghost: Stroke | null = null;
  /** 서랍에서 골라 둔 블록 */
  symbol: SymItem | null = null;
  private laying: Put | null = null;
  /** 거리를 정해 복사하는 중. 거리를 적으면 네 쪽에 놓일 모습이 든다. */
  private twin: { all: Twin[] | null; ways: V[]; on: { pointer: number; touch: boolean } | null; way: number | null } | null = null;
  /** 마지막으로 돌리거나 뒤집은 블록. 같은 블록을 이어서 놓으면 그 방향으로 놓는다. */
  private way: { id: string; a: number; flip: boolean } | null = null;
  /** 방 이름을 놓으려고 누른 자리 */
  private naming: { pointer: number; touch: boolean; from: { x: number; y: number } } | null = null;
  /** 길게 눌러 고른 벽 */
  private held: { id: string; page: number; all: boolean } | null = null;
  /** 축척을 맞추려고 PDF에 대 보는 블록. f는 쪽의 좌표다. */
  private trial: { page: number; s: SymItem; f: Frame; hold: { pointer: number; how: 'move' | number; from: V; base: Frame } | null } | null = null;
  /** 도면에서 찾아낸 블록들 */
  private hits: { page: number; list: Stroke[] } | null = null;
  private gone = new AbortController();
  private ro: ResizeObserver;
  /** 판의 크기를 마지막으로 잰 때의 창 크기 */
  private win = '';
  /** 방금 재기를 켜거나 껐다. 한눈에 보던 도면은 바뀐 높이에 다시 맞추어 가리는 곳이 없게 한다. */
  private turned = false;
  private lastInfo = '';
  /** 재려고 찍은 점들과, 다음 점이 놓일 자리 */
  private spots: { page: number; pts: V[] } = { page: 0, pts: [] };
  private next: { page: number; xy: V; k: Catch['k'] | null } | null = null;
  private aim: Aim | null = null;
  private lastGauge = '';

  constructor(private root: HTMLElement, private src: PageSource, readonly doc: InkDoc, public o: PenSettings, private readOnly: boolean, private hook: Hooks) {
    for (const c of [this.base, this.top]) {
      c.className = 'board-layer';
      root.append(c);
    }
    this.top.style.touchAction = 'none';
    this.wide = src.kind === 'paper';
    this.sized = this.paper && isPlan(doc);
    this.layout();
    this.pad = new Pad({
      pages: () => doc.pages, field: () => this.fieldNow(), high: () => this.slots[0].ph, style: () => this.dimStyle, as: (s) => this.as(s), widen: (o, mm) => this.widen(o, mm), grow: (a, b, mm) => this.growTo(a, b, mm),
      commit: (d) => this.commit([...d].map(([page, after]) => ({ page, before: doc.pages[page] ?? [], after }))),
      changed: (i) => { this.measureRoom(); this.redraw(); this.drawLive(); hook.pad(i); }
    });
    this.rooms = new RoomPad({
      pages: () => doc.pages, high: () => this.slots[0].ph,
      commit: (d) => this.commit([...d].map(([page, after]) => ({ page, before: doc.pages[page] ?? [], after }))),
      changed: (i) => { this.measureRoom(); this.redraw(); this.drawLive(); hook.room(i); }
    });
    this.lines = new LinePen({
      pages: () => doc.pages, field: () => this.fieldNow(), high: () => this.slots[0].ph, style: () => this.dimStyle, pen: () => ({ c: this.o.ink, w: this.o.size }),
      commit: (d) => this.commit([...d].map(([page, after]) => ({ page, before: doc.pages[page] ?? [], after }))),
      changed: (i) => { this.redraw(); this.drawLive(); hook.line(i); },
      snapping: () => this.o.snaps.on,
      halts: (a, u, p, first) => {
        const x = this.around0(p);
        // 시작점은 머물지 않아도 늘 잡아 둔 것으로 본다. 방을 닫으려면 거기로 돌아와야 한다.
        return guides(a, u, p, this.reachOf(CATCH_PX), first ? { ...x, held: [...x.held, { at: first, k: 'end', out: [] }] } : x);
      }
    });
    this.circle = new CirclePen({
      pages: () => doc.pages, high: () => this.slots[0].ph, pen: () => ({ c: this.o.ink, w: this.o.size }), dia: () => this.o.dia,
      commit: (d) => this.commit([...d].map(([page, after]) => ({ page, before: doc.pages[page] ?? [], after: [...after] }))),
      changed: (i) => { this.redraw(); this.drawLive(); hook.circle(i); }
    });
    this.survey = new Survey({
      field: () => this.fieldNow(), pages: () => doc.pages, high: () => this.slots[0].ph, style: () => this.dimStyle, reach: (px) => this.reachOf(px),
      snap: (p, prev) => (this.mark = snapTo(p, this.reachOf(CATCH_PX), { ...this.around0(p), prev })),
      beneath: (b) => (this.o.snaps.bare ? [] : underWalls(doc.under, b, FAR_SEG, 1500)),
      commit: (d) => this.commit([...d].map(([page, after]) => ({ page, before: doc.pages[page] ?? [], after }))),
      say: (t) => hook.say(t), held: () => buzz('drop'), changed: (i) => { this.drawLive(); this.tell(this.visible()); hook.survey(i); }
    });
    this.measureRoom();
    const signal = this.gone.signal;
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void) => this.top.addEventListener(k, f, { signal, passive: false });
    on('pointerdown', this.down);
    on('pointermove', this.move);
    on('pointerup', this.up);
    on('pointercancel', this.cancel);
    on('wheel', this.wheel);
    on('pointerleave', () => { if (!this.aim && this.next) { this.next = null; this.drawLive(); } if (this.mark && !this.ends) { this.mark = null; this.drawLive(); } if (this.cut && !this.snip) { this.cut = null; this.drawLive(); } if (this.ghost || this.hover) { this.ghost = this.hover = null; this.drawLive(); } });
    on('contextmenu', (e) => {
      e.preventDefault();
      if (this.paper && !readOnly && (e as PointerEvent).pointerType === 'mouse') this.hold(this.at(e), null);
    });
    // 일부 안드로이드에서 펜으로 쓸 때 화면이 끌리는 것을 막는다
    on('touchstart', (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
    this.resize();
    this.top.style.cursor = this.idle;
  }

  /** 도구나 굵기를 바꾼다 */
  use(o: PenSettings) {
    const was = this.o;
    this.o = o;
    if (was.tool === o.tool && was.area === o.area) { if (was.snaps !== o.snaps || was.track !== o.track) { this.letGo(); this.drawLive(); } if (was.dia !== o.dia) { this.circle.tell(); this.drawLive(); } return; }
    this.top.style.cursor = this.idle;
    if (was.tool !== o.tool) this.unpick();
    if (was.tool !== o.tool) this.mark = this.ghost = this.hover = this.cut = null;
    if (was.tool !== o.tool && this.leg) { this.leg = null; this.hook.cut(false); }
    if (was.tool !== o.tool || was.snaps !== o.snaps || was.track !== o.track) this.letGo();
    if (was.tool !== o.tool) { this.lines.close(); this.circle.close(); }
    if (was.tool !== o.tool && (surveyOf(was.tool) || surveyOf(o.tool))) { this.survey.start(surveyOf(o.tool)); if (surveyOf(o.tool)) this.shut(); }
    // 치수 도구를 고르느라 누른 것이면 열어 둔 숫자판은 그대로 둔다
    if (was.tool !== o.tool && o.tool !== 'dim' && o.tool !== 'hand') this.pad.close();
    if (was.tool !== o.tool && o.tool !== 'room' && o.tool !== 'hand') this.rooms.close();
    this.turned = was.tool !== o.tool && (was.tool === 'measure' || o.tool === 'measure');
    if (this.turned) setTimeout(() => (this.turned = false), 300);
    if (was.tool !== o.tool) this.gaugeClear();
    else this.spotsChanged();
  }

  destroy() {
    this.stamps.drop();
    this.gone.abort();
    this.ro.disconnect();
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.fling);
    clearTimeout(this.hiTimer);
    clearTimeout(this.live?.timer);
    clearTimeout(this.aim?.timer);
    clearTimeout(this.slide?.timer);
    clearTimeout(this.long);
    clearTimeout(this.tapping);
    clearTimeout(this.later);
    this.hiJob?.abort();
    this.base.remove();
    this.top.remove();
  }

  /* ---------- 자리 ---------- */
  private layout() {
    let y = 0;
    this.slots = this.src.pages.map((p) => {
      const s = W / p.w;
      const r = { s, y, h: p.h * s, pw: p.w, ph: p.h };
      y += r.h + this.gap;
      return r;
    });
  }
  /** 이 종이가 놓인 PDF의 쪽 */
  private get on() {
    return this.src.on;
  }
  /** 종이는 쪽 사이가 벌어지지 않고 이어진다 */
  private get paper() {
    return this.src.kind === 'paper';
  }
  /** 제도로 보고 있다. 어두운 바탕이고 어느 쪽으로도 끝이 없다. */
  get plan() {
    return this.paper && modeOf(this.doc) === 'plan';
  }
  /** 제도로 쓴 종이의 색과 굵기. 필기로 바꿔 보아도 선과 글자가 배율에 따라 보인다. */
  private get look(): Look | undefined {
    return this.sized ? { px: 1 / (this.v.k * this.slots[0].s), tone: this.plan && !this.on ? 'dark' : 'light' } : undefined;
  }
  /** 치수와 방 이름이 화면에 보이는 모습. 숨은 것은 null */
  private as(s: Stroke): Stroke | null {
    const { look } = this;
    return look ? seen(s, look, this.pad.id) : s;
  }
  private get gap() {
    return this.paper ? 0 : GAP;
  }
  /** 보고 있는 데보다 늘 한 화면 넘게 아래가 비어 있게 종이를 잇는다 */
  private stretch() {
    if (!this.paper || !this.vh || this.on) return;
    const need = Math.ceil((this.v.y + (this.vh / this.v.k) * (this.plan ? 1 : 2)) / this.slots[0].h) + 1;
    if (need > this.slots.length) this.setPages(need);
  }
  private get tall() {
    const l = this.slots[this.slots.length - 1];
    return l.y + l.h;
  }
  private get flow() {
    if (this.on) return this.on.src.pages.length > 1;
    return this.src.kind === 'paper' || this.slots.length > 1;
  }
  private get measuring() {
    return this.o.tool === 'measure';
  }
  private get idle() {
    return this.measuring || ['line', 'circle', 'lasso', 'dim', 'door', 'window', 'room', 'sym'].includes(this.o.tool) ? 'crosshair' : '';
  }
  private get cad() {
    return this.src.kind === 'dwg' || this.src.kind === 'dxf';
  }

  private resize() {
    const first = !this.vw;
    // 창은 그대로인데 아래 칸(잰 값 등)이 바뀌어 판의 높이만 달라졌으면, 보고 있던 것을 조금도 움직이지 않는다
    const win = `${innerWidth} ${innerHeight}`;
    const still = !first && win === this.win && this.root.clientWidth === this.vw && (this.flow || !this.turned);
    this.turned = false;
    this.win = win;
    // 맞춰 둔 채로 창 크기만 바뀌었으면 새 크기에 다시 맞춘다
    const whole = first || (this.v.k === this.fitted.k && this.v.x === this.fitted.x && ((this.paper && !this.plan) || this.v.y === this.fitted.y));
    const mid = { x: this.v.x + this.vw / 2 / this.v.k, y: this.v.y + this.vh / 2 / this.v.k };
    this.vw = this.root.clientWidth;
    this.vh = this.root.clientHeight;
    if (!this.vw || !this.vh) return;
    const dpr = this.dpr;
    // clientWidth는 반올림한 값이라 실제 화면의 점보다 한 점 많을 수 있다. 그러면 필기가 줄어 보이며 번진다.
    const { width: wide, height: high } = getComputedStyle(this.root);
    for (const c of [this.base, this.top]) {
      c.width = Math.round(parseFloat(wide) * dpr);
      c.height = Math.round(parseFloat(high) * dpr);
    }
    if (still) this.moved(true);
    else if (whole) this.fit(!first);
    else {
      this.v.x = mid.x - this.vw / 2 / this.v.k;
      this.v.y = mid.y - this.vh / 2 / this.v.k;
      this.moved();
    }
  }
  /** 화소가 촘촘해서 가장자리를 부드럽게 칠해도 흐려 보이지 않는 화면 */
  private get fine() {
    return this.dpr >= 1.5;
  }
  /** 필기를 어떻게 칠할지. 옮기는 동안 연필은 늘 한 겹으로 칠하고, 획이 많으면 다른 펜도 부드럽게 칠하지 않는다. */
  private get how() {
    const many = this.rush && this.visible().reduce((n, i) => n + (this.doc.pages[i]?.length ?? 0), 0) > MANY;
    return { soft: this.fine && !many, quick: this.rush };
  }
  private get dpr() {
    return Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  }

  private homeBox(): Box {
    const h = this.src.home;
    const s = this.slots[0].s;
    return h ? [h[0] * s, h[1] * s, h[2] * s, h[3] * s] : [0, 0, W, this.slots[0].h];
  }
  /** 정한 축척으로 인쇄할 때 A4를 눕힌 자리(판 좌표) */
  private frameBox(): Box {
    const k = ((this.doc.per ?? PER) / MM) * this.slots[0].s;
    return [0, 0, SHEET[0] * k, SHEET[1] * k];
  }
  /** 그 자리가 다 보이는 배율. 가장자리는 pad(px)만큼 비운다. */
  private boxK(b: Box, pad: number) {
    return Math.min((this.vw - pad * 2) / Math.max(1, b[2] - b[0]), (this.vh - pad * 2) / Math.max(1, b[3] - b[1]));
  }
  private fitK() {
    const pad = 12;
    if (this.on) return this.boxK([0, 0, W, this.tall], pad);
    if (this.plan) return this.boxK(this.frameBox(), 16);
    if (this.paper) return this.vw / (this.room[2] - this.room[0]);
    if (this.wide) return this.vw / W;
    if (this.flow) {
      const wide = this.slots[0].h < W;
      return Math.min((this.vw - (this.vw > 700 ? 2 * pad : 0)) / W, wide ? 1.6 : 1.05);
    }
    const [x0, y0, x1, y1] = this.homeBox();
    return Math.min((this.vw - pad) / (x1 - x0), (this.vh - pad) / (y1 - y0));
  }
  /** @param keep 이어진 쪽에서 보던 자리를 지킨다 */
  fit(keep = false) {
    if (this.on) {
      const k = this.fitK();
      this.v = { k, x: W / 2 - this.vw / 2 / k, y: this.tall / 2 - this.vh / 2 / k };
      this.moved();
      this.fitted = { ...this.v };
      return;
    }
    if (this.plan) {
      // 치수선은 벽 바깥에 놓이므로 넉넉히 비운다
      const ink = this.framed ? null : this.inkBox();
      const b = ink ?? this.frameBox();
      const k = Math.min(this.boxK(b, ink ? Math.min(64, this.vw * 0.12) : 16), (CLOSE / 4) / this.slots[0].s);
      this.v = { k, x: (b[0] + b[2]) / 2 - this.vw / 2 / k, y: (b[1] + b[3]) / 2 - this.vh / 2 / k };
      this.moved();
      this.fitted = { ...this.v };
      return;
    }
    const k = this.fitK();
    const mid = this.v.y + this.vh / 2 / this.v.k;
    const [x0, y0, x1, y1] = this.paper ? [this.room[0], 0, this.room[2], 0] : this.flow ? [0, 0, W, 0] : this.homeBox();
    const top = this.paper ? Math.min(0, keep ? this.room[1] : 0) : -8 / k;
    this.v = { k, x: (x0 + x1) / 2 - this.vw / 2 / k, y: this.flow ? (keep ? Math.max(top, mid - this.vh / 2 / k) : top) : (y0 + y1) / 2 - this.vh / 2 / k };
    this.moved();
    this.fitted = { ...this.v };
  }
  /** 좌우 여백 없이 화면에 가득 채운다. 한 장뿐인 문서와 사진은 다시 누르면 전체가 보인다. 캐드 도면은 늘 전체를 보인다. 제도는 그린 것 전체와 A4 테두리를 오간다. */
  fill() {
    if (this.on) return this.fit();
    if (this.plan) {
      this.framed = this.v.k === this.fitted.k && this.v.x === this.fitted.x && this.v.y === this.fitted.y && !this.framed;
      return this.fit();
    }
    const full = this.wide && this.v.k === this.fitted.k;
    const still = this.v.k === this.fitted.k;
    if (this.paper && still && this.v.x === this.fitted.x && this.wholeInk()) return;
    this.wide = !this.cad && (this.flow || !full);
    this.fit(true);
    if (this.paper) this.seek(still);
  }
  /** 그린 것 전체가 보이게 한다. 이미 다 보이거나 하나도 보이지 않으면 그대로 둔다. */
  private wholeInk(): boolean {
    const b = this.inkBox();
    if (!b) return false;
    const [w, h] = [this.vw / this.v.k, this.vh / this.v.k];
    const { x, y } = this.v;
    const inside = b[0] >= x - 1 && b[2] <= x + w + 1 && b[1] >= y - 1 && b[3] <= y + h + 1;
    if (inside || b[2] < x || b[0] > x + w || b[3] < y || b[1] > y + h) return false;
    const pad = 28;
    const k = Math.min((this.vw - pad * 2) / Math.max(1, b[2] - b[0]), (this.vh - pad * 2) / Math.max(1, b[3] - b[1]), this.fitK());
    this.v = { k, x: (b[0] + b[2]) / 2 - this.vw / 2 / k, y: (b[1] + b[3]) / 2 - this.vh / 2 / k };
    this.moved();
    return true;
  }
  /** 그린 것이 차지하는 자리(판 좌표) */
  private inkBox(): Box | null {
    const b = inkBounds(this.doc);
    const { s } = this.slots[0];
    return b && [b[0] * s, b[1] * s, b[2] * s, b[3] * s];
  }
  /**
   * 필기가 하나도 보이지 않는 곳이면 가장 가까운 필기가 있는 자리로 옮긴다.
   * 필기 바로 아래의 빈자리에 쓰려던 것일 수 있으므로, 이미 맞춰져 있을 때(close)가 아니면 한 화면 넘게 떨어졌을 때만 옮긴다.
   */
  private seek(close: boolean) {
    const h = this.vh / this.v.k;
    const [top, end] = [this.v.y, this.v.y + h];
    let near: [number, number] | null = null;
    let least = Infinity;
    for (const [i, { y, s: k }] of this.slots.entries())
      for (const s of this.doc.pages[i] ?? []) {
        const b = boxOf(s);
        const [y0, y1] = [b[1] * k + y, b[3] * k + y];
        const d = Math.max(0, y0 - end, top - y1);
        if (d < least) [least, near] = [d, [y0, y1]];
      }
    if (!near || !least || (!close && least < h)) return;
    // 가장 가까운 줄이 화면 가운데에 오게 한다
    this.v.y = Math.max(this.room[1], (near[0] + near[1]) / 2 - h / 2);
    this.moved();
    this.fitted = { ...this.v };
  }
  zoomBy(f: number, cx = this.vw / 2, cy = this.vh / 2) {
    const fit = this.fitK();
    // 큰 축척의 상세도는 종이 1이 커서, 쪽을 기준으로도 넉넉히 확대되게 한다
    const most = this.on ? Math.max(CLOSE / this.slots[0].s, fit * 16) : this.plan ? CLOSE / this.slots[0].s : fit * (this.cad ? 2000 : 16);
    const k = Math.min(Math.max(this.v.k * f, fit * (this.cad ? 0.1 : this.plan && !this.on ? 0.12 : 0.5)), most);
    this.v.x += cx / this.v.k - cx / k;
    this.v.y += cy / this.v.k - cy / k;
    this.v.k = k;
    this.moved();
  }
  goPage(i: number) {
    const s = this.slots[Math.max(0, Math.min(this.slots.length - 1, i))];
    this.v.y = this.paper ? s.y : s.y - 8 / this.v.k;
    this.moved();
  }

  /** 종이 안에서 볼 수 있는 자리. 화면이 종이보다 넓으면 lo와 hi 사이 어디든 종이가 다 보인다. */
  private inside(): { lo: number; hi: number; top: number } {
    const [x0, top, x1] = this.room;
    const w = this.vw / this.v.k;
    return { lo: Math.min(x0, x1 - w), hi: Math.max(x0, x1 - w), top };
  }
  /** 필기에서 종이 밖으로 벗어난 것은 되돌린다. 제도는 끝이 없으므로 그대로 둔다. */
  private rest() {
    if (!this.paper || this.plan) return;
    const { lo, hi, top } = this.inside();
    const w = this.vw / this.v.k;
    const { x, y } = this.v;
    const dx = (this.room[2] - this.room[0] <= w + 0.01 ? (lo + hi) / 2 : Math.min(Math.max(x, lo), hi)) - x;
    const dy = Math.max(0, top - y);
    if (Math.abs(dx) * this.v.k < 0.01 && Math.abs(dy) * this.v.k < 0.01) return;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - t0) / 170);
      const f = 1 - (1 - t) ** 3;
      this.v.x = t < 1 ? x + dx * f : x + dx;
      this.v.y = t < 1 ? y + dy * f : y + dy;
      this.moved();
      if (t < 1) this.fling = requestAnimationFrame(step);
    };
    this.fling = requestAnimationFrame(step);
  }
  /** 화면 밖으로 완전히 나가지 않게 붙들고 다시 그린다. @param pin 자리를 바꾸지 않고 다시 그리기만 한다 @param from 종이에서 여기보다 더 밖으로는 나가지 않는다 */
  private moved(pin = false, from?: { x: number; y: number }) {
    this.stretch();
    const { k } = this.v;
    const [w, h] = [this.vw / k, this.vh / k];
    const T = this.tall;
    if (this.cad && !pin) {
      this.v.x = Math.min(Math.max(this.v.x, -w * 0.8), W - w * 0.2);
      this.v.y = Math.min(Math.max(this.v.y, -h * 0.8), T - h * 0.2);
    } else if (this.on) {
      // 쪽 바깥에도 치수를 적을 수 있게 하되, 화면의 가운데는 늘 쪽 안에 있다
      this.v.x = Math.min(Math.max(this.v.x, -w / 2), W - w / 2);
      this.v.y = Math.min(Math.max(this.v.y, -h / 2), T - h / 2);
    } else if (this.plan) {
      this.v.x = Math.min(Math.max(this.v.x, -FAR), FAR - w);
      this.v.y = Math.min(Math.max(this.v.y, -FAR), FAR - h);
    } else if (this.paper && !pin) {
      const { lo, hi, top } = this.inside();
      this.v.x = Math.min(Math.max(this.v.x, from ? Math.min(lo, from.x) : lo - w * BEYOND), from ? Math.max(hi, from.x) : hi + w * BEYOND);
      this.v.y = Math.max(this.v.y, from ? Math.min(top, from.y) : top - h * BEYOND);
    } else if (!pin) {
      this.v.x = W <= w + 0.01 ? (W - w) / 2 : Math.min(Math.max(this.v.x, -w * 0.1), W - w * 0.9);
      this.v.y = !this.flow && T <= h ? (T - h) / 2 : Math.min(Math.max(this.v.y, -Math.min(h * 0.1, 60 / k)), Math.max(-8 / k, T - h * 0.7));
    }
    this.hiJob?.abort();
    this.hiJob = null;
    // 끄는 동안 다시 그리기 시작하면 화면이 끊기므로 손을 떼거나 한참 멈출 때까지 기다린다
    this.settle(this.touches.size ? 450 : 140);
    this.rush = true;
    this.redraw();
  }
  private settle(ms: number) {
    clearTimeout(this.hiTimer);
    this.hiTimer = setTimeout(() => {
      this.clean();
      void this.sharpen();
    }, ms);
  }
  /** 다 움직였으면 거칠게 칠해 둔 획을 다시 칠한다 */
  private clean() {
    if (!this.rush) return;
    const rough = (this.fine && !this.how.soft) || Object.values(this.doc.pages).some((l) => l.some((s) => s.b === 'pencil'));
    this.rush = false;
    if (rough) this.redraw();
  }

  private visible(): number[] {
    const y0 = this.v.y;
    const y1 = y0 + this.vh / this.v.k;
    return this.slots.flatMap((s, i) => (s.y < y1 && s.y + s.h > y0 ? [i] : []));
  }

  /* ---------- 그리기 ---------- */
  redraw = () => {
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  };

  /** 새로 쓴 획만 덧그린다. 획이 많은 쪽에서도 펜을 뗄 때마다 멈칫하지 않는다. */
  private stamp(page: number, s: Stroke) {
    const g = this.base.getContext('2d')!;
    const z = this.v.k * this.dpr;
    const { s: f, y, h } = this.slots[page];
    const [X, Y] = [-this.v.x * z, (y - this.v.y) * z];
    // 제도는 끝이 없고, 필기는 종이의 폭까지다
    const far = this.vw / this.v.k + 1;
    const [x0, y0, x1] = this.plan ? [this.v.x - 1, this.v.y - 1, this.v.x + far] : this.paper ? this.room : [0, 0, W];
    const [left, top] = [X + x0 * z, this.paper ? Math.max(0, (y0 - this.v.y) * z) : Y];
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath();
    g.rect(left, top, (x1 - x0) * z, this.paper ? this.base.height - top : h * z);
    g.clip();
    g.setTransform(f * z, 0, 0, f * z, X, Y);
    paintInk(g, [s], undefined, { soft: this.fine, look: this.look });
    g.restore();
  }

  private draw() {
    if (!this.vw) return;
    const g = this.base.getContext('2d')!;
    const how = this.how;
    const dpr = this.dpr;
    const { k, x, y } = this.v;
    const seen = this.visible();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.base.width, this.base.height);
    if (this.paper) this.drawPaper(g, seen, how);
    else for (const i of seen) {
      const s = this.slots[i];
      const K = s.s * k * dpr;
      const [X, Y] = [-x * k * dpr, (s.y - y) * k * dpr];
      g.save();
      this.drawPrint(g, i, s);
      g.setTransform(K, 0, 0, K, X, Y);
      const view: Box = [-X / K, -Y / K, (this.base.width - X) / K, (this.base.height - Y) / K];
      paintInk(g, this.doc.pages[i] ?? [], view, { skip: this.moving(i), ...how });
      // 제도로 그린 것도 함께 보인다. 고치는 것은 제도에서 한다.
      const p = planOn(this.doc, i);
      if (p) {
        const f = toPt(p, s.pw);
        g.scale(f, f);
        paintInk(g, p.pages[0], view.map((n) => n / f) as Box, { ...how, look: { px: 1 / (this.v.k * s.s * f), tone: 'light' }, stamps: this.stamps });
      }
      g.restore();
    }
    if (!this.paper || this.on) void this.fillLow(this.on ? [this.on.page] : seen);
    this.tell(seen);
    if (this.measuring) {
      this.drawLive();
      this.tellGauge();
    } else if (this.picked || this.pad.open || this.rooms.open || this.lines.open || this.circle.open || this.slide || this.laying || this.ghost || this.trial || this.hits || this.o.tool === 'dim') this.drawLive();
  }
  /** 그림으로 보이는 쪽(PDF, 도면, 사진)을 그려 둔 그림으로 칠하고, 그 뒤에 그릴 것을 쪽 안으로 가둔다 */
  private drawPrint(g: CanvasRenderingContext2D, i: number, s: { s: number; y: number; h: number }) {
    const dpr = this.dpr;
    const { k, x, y } = this.v;
    const K = s.s * k * dpr;
    const [X, Y] = [-x * k * dpr, (s.y - y) * k * dpr];
    const [pw, ph] = [W * k * dpr, s.h * k * dpr];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath();
    g.rect(X, Y, pw, ph);
    g.fillStyle = '#fff';
    g.fill();
    g.clip();
    g.imageSmoothingQuality = 'medium';
    const low = this.low.get(i);
    if (low) g.drawImage(low.c, X + low.x * K, Y + low.y * K, (low.c.width * K) / low.k, (low.c.height * K) / low.k);
    const hi = this.hi.get(i);
    // 멀리서 본 그림이 아니면 선명한 조각을 덮어 그린다
    if (hi && hi.k > (low?.k ?? 0)) {
      const f = K / hi.k;
      const same = Math.abs(f - 1) < 1e-6;
      const [hx, hy] = [X + hi.x * K, Y + hi.y * K];
      g.drawImage(hi.c, same ? Math.round(hx) : hx, same ? Math.round(hy) : hy, hi.c.width * f, hi.c.height * f);
    }
  }
  /** 종이는 그림을 만들어 두지 않고 바로 그린다. 쪽 경계에 걸친 획과 무늬가 끊기지 않는다. */
  private drawPaper(g: CanvasRenderingContext2D, seen: number[], how: { soft: boolean; quick: boolean }) {
    const { k, x, y } = this.v;
    const dpr = this.dpr;
    const { s, pw, ph } = this.slots[0];
    const K = s * k * dpr;
    const X = -x * k * dpr;
    const Y = (i: number) => (i * ph * s - y) * k * dpr;
    const [x0, y0, x1] = this.room;
    if (this.on) this.drawOn(g, how);
    else if (this.plan) this.drawPlan(g);
    else {
      const [left, top, right] = [(x0 - x) * k * dpr, Math.max(0, (y0 - y) * k * dpr), (x1 - x) * k * dpr];
      g.save();
      g.beginPath();
      g.rect(left, top, right - left, this.base.height - top);
      g.fillStyle = '#fff';
      g.fill();
      g.clip();
      const last = seen[seen.length - 1] ?? -1;
      for (let i = Math.floor(Math.max(y0, Math.min(y, 0)) / (ph * s)); i <= last; i++) {
        if (Y(i + 1) < 0) continue;
        g.setTransform(K, 0, 0, K, X, Y(i));
        paintPattern(g, this.doc.bg ?? 'blank', pw, ph, i === 0 && !y0, x0 / s, x1 / s);
      }
      this.drawUnder(g, 'light');
    }
    const { look } = this;
    const pages = this.shown();
    const used = Object.keys(pages).map(Number).sort((a, b) => a - b).filter((i) => pages[i]?.length);
    // 벽이 다른 쪽에서 시작했어도 문과 창이 그 위에 놓이게 맨 나중에 그린다
    const holes = used.filter((i) => pages[i].some(isOpen));
    const layers = holes.length ? [...used.map((i) => [i, pages[i].filter((q) => !isOpen(q))] as const), ...holes.map((i) => [i, pages[i].filter(isOpen)] as const)] : used.map((i) => [i, pages[i]] as const);
    for (const [i, list] of layers) {
      const view: Box = [-X / K, -Y(i) / K, (this.base.width - X) / K, (this.base.height - Y(i)) / K];
      const [t, e] = spanOf(list);
      // 치수선은 멀리서 볼수록 벽에서 떨어져 보인다
      const more = look ? look.px * 90 : 0;
      if (e + more < view[1] || t - more > view[3]) continue;
      g.setTransform(K, 0, 0, K, X, Y(i));
      paintInk(g, list, view, { skip: this.moving(i), ...how, look, keep: this.pad.id, stamps: this.stamps });
    }
    if (!this.plan) g.restore();
  }
  /** PDF의 쪽과 거기에 필기로 쓴 것을 바탕으로 깐다. 쪽의 폭은 필기로 볼 때와 같아 보던 자리가 이어진다. */
  private drawOn(g: CanvasRenderingContext2D, how: { soft: boolean; quick: boolean }) {
    const { page, ink } = this.on!;
    const s = this.printAt;
    g.save();
    this.drawPrint(g, page, s);
    const K = s.s * this.v.k * this.dpr;
    g.setTransform(K, 0, 0, K, -this.v.x * this.v.k * this.dpr, -this.v.y * this.v.k * this.dpr);
    paintInk(g, ink.pages[page] ?? [], undefined, how);
    g.restore();
  }
  /** PDF의 쪽이 놓인 자리와, 쪽의 1pt가 판에서 얼마인지 */
  private get printAt() {
    const { page, src } = this.on!;
    return { s: W / src.pages[page].w, y: 0, h: this.slots[0].h };
  }
  /** 제도의 바탕: 모눈과, 정한 축척으로 인쇄할 때의 A4 테두리 */
  private drawPlan(g: CanvasRenderingContext2D) {
    const d = this.dpr;
    const [w, h] = [this.base.width, this.base.height];
    const z = this.v.k * d;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = PAPER.dark;
    g.fillRect(0, 0, w, h);
    if (this.doc.bg && this.doc.bg !== 'blank') {
      const { s } = this.slots[0];
      const step = (GRID.find((n) => n * s * this.v.k >= 22) ?? GRID[GRID.length - 1]) * s;
      g.lineWidth = d;
      for (const [every, c] of [[step, '#2c353f'], [step * 5, '#3a4551']] as const) {
        g.beginPath();
        for (let i = Math.ceil(this.v.x / every); (i * every - this.v.x) * z < w; i++) { const X = Math.round((i * every - this.v.x) * z) + 0.5; g.moveTo(X, 0); g.lineTo(X, h); }
        for (let i = Math.ceil(this.v.y / every); (i * every - this.v.y) * z < h; i++) { const Y = Math.round((i * every - this.v.y) * z) + 0.5; g.moveTo(0, Y); g.lineTo(w, Y); }
        g.strokeStyle = c;
        g.stroke();
      }
    }
    // 밑에 깐 도면은 A4보다 훨씬 커서 테두리가 어수선하기만 하다
    if (this.drawUnder(g, 'dark')) return;
    const [x0, y0, x1, y1] = this.frameBox();
    const [L, T, R, B] = [(x0 - this.v.x) * z, (y0 - this.v.y) * z, (x1 - this.v.x) * z, (y1 - this.v.y) * z];
    g.setLineDash([7 * d, 6 * d]);
    g.lineWidth = 1.2 * d;
    g.strokeStyle = g.fillStyle = '#7d8995';
    g.strokeRect(L, T, R - L, B - T);
    g.setLineDash([]);
    g.font = `${12 * d}px sans-serif`;
    g.textAlign = 'end';
    // 테두리의 아래가 화면 밖이면 안쪽에 적는다
    g.fillText(`A4 1/${this.doc.per ?? PER}`, R - 2 * d, B + 15 * d < h ? B + 14 * d : B - 6 * d);
    g.textAlign = 'start';
  }
  /** 밑 도면을 화면보다 조금 넓게 그려 둔 그림(sharp)과, 쪽 전체를 작게 그린 그림(whole) */
  private sheets: { of: Under; tone: Tone; whole: HTMLCanvasElement; sharp: HTMLCanvasElement | null; k: number; at: Box; cost: number } | null = null;
  private later?: ReturnType<typeof setTimeout>;
  /**
   * 밑 도면을 그린다. 선이 많으면 그리는 데 오래 걸리므로 그려 둔 그림을 옮기거나 늘려 보이다가, 손을 멈추면 다시 그린다.
   * @returns 깔린 도면이 있는지
   */
  private drawUnder(g: CanvasRenderingContext2D, tone: Tone): boolean {
    const u = this.doc.under;
    const box = underBox(u);
    if (!u || !box) return false;
    const { s } = this.slots[0];
    /** 종이 1이 캔버스의 몇 점인지 */
    const K = s * this.v.k * this.dpr;
    const view: Box = [this.v.x / s, this.v.y / s, (this.v.x + this.vw / this.v.k) / s, (this.v.y + this.vh / this.v.k) / s];
    const picture = (b: Box, k: number) => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil((b[2] - b[0]) * k));
      c.height = Math.max(1, Math.ceil((b[3] - b[1]) * k));
      const q = c.getContext('2d')!;
      q.setTransform(k, 0, 0, k, -b[0] * k, -b[1] * k);
      paintUnder(q, u, this.dpr / k, tone, b);
      return c;
    };
    if (this.sheets?.of !== u || this.sheets.tone !== tone) {
      const k = 1800 / Math.max(box[2] - box[0], box[3] - box[1]);
      this.sheets = { of: u, tone, whole: picture(box, k), sharp: null, k: 0, at: box, cost: 0 };
    }
    const p = this.sheets;
    const shown: Box = [Math.max(view[0], box[0]), Math.max(view[1], box[1]), Math.min(view[2], box[2]), Math.min(view[3], box[3])];
    if (shown[0] >= shown[2] || shown[1] >= shown[3]) return true;
    const covers = p.sharp && p.at[0] <= shown[0] + 0.01 && p.at[1] <= shown[1] + 0.01 && p.at[2] >= shown[2] - 0.01 && p.at[3] >= shown[3] - 0.01;
    const same = covers && Math.abs(p.k / K - 1) < 1e-6;
    if (!same && (!p.sharp || p.cost < 14 || this.fresher)) {
      this.fresher = false;
      const [mx, my] = [(view[2] - view[0]) * 0.25, (view[3] - view[1]) * 0.25];
      const at: Box = [Math.max(box[0], view[0] - mx), Math.max(box[1], view[1] - my), Math.min(box[2], view[2] + mx), Math.min(box[3], view[3] + my)];
      // 화면의 점에 맞추어 옮겨 그릴 때 흐려지지 않게 한다
      [at[0], at[1]] = [Math.floor(at[0] * K) / K, Math.floor(at[1] * K) / K];
      const t = performance.now();
      if (p.sharp) p.sharp.width = p.sharp.height = 0;
      Object.assign(p, { sharp: picture(at, K), k: K, at });
      p.cost = performance.now() - t;
    } else if (!same) {
      clearTimeout(this.later);
      this.later = setTimeout(() => { this.fresher = true; this.redraw(); }, 110);
    }
    const put = (c: HTMLCanvasElement, b: Box, k: number) => {
      const [X, Y] = [(b[0] - view[0]) * K, (b[1] - view[1]) * K];
      const f = K / k;
      const flat = Math.abs(f - 1) < 1e-6;
      g.drawImage(c, flat ? Math.round(X) : X, flat ? Math.round(Y) : Y, c.width * f, c.height * f);
    };
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingQuality = 'medium';
    if (p.sharp && (same || covers || p.cost < 14 || !p.whole)) put(p.sharp, p.at, p.k);
    else put(p.whole, box, 1800 / Math.max(box[2] - box[0], box[3] - box[1]));
    return true;
  }
  /** 손을 멈춰 밑 도면을 새로 그릴 때가 되었다 */
  private fresher = false;
  /** 밑 도면을 깔거나 바꾸거나 뺀다(null) */
  setUnder(u: Under | null, look = false) {
    if (u) this.doc.under = u; else delete this.doc.under;
    clearTimeout(this.later);
    this.sheets = null;
    this.setPages(Math.max(this.slots.length, lastUsed(this.doc) + 2));
    this.measureRoom();
    this.hook.changed();
    if (look) { this.framed = false; this.fit(); }
    this.redraw();
    this.drawLive();
  }
  /** 바탕에 놓인 PDF의 선들. 저장할 것이 아니므로 고친 것으로 치지 않는다. */
  trace(u: Under) {
    this.doc.under = u;
    this.redraw();
    this.drawLive();
  }
  /** 적는 중인 치수까지 넣은 쪽들 */
  private shown(): Record<number, readonly Stroke[]> {
    const d = this.pad.preview ?? this.rooms.preview;
    return d ? { ...this.doc.pages, ...Object.fromEntries(d) } : this.doc.pages;
  }
  /** 종이가 차지하는 자리를 다시 잰다 */
  private measureRoom() {
    if (!this.paper) return;
    const k = this.slots[0].s;
    const [x0, y0, x1] = roomOf({ ...this.doc, pages: this.shown() as Record<number, Stroke[]> });
    // 제도로 그린 것을 필기로 볼 때는 A4 테두리의 폭을 종이의 폭으로 삼는다
    this.room = [x0 * k, y0 * k, Math.max(W, x1 * k, this.sized ? this.frameBox()[2] : 0)];
  }

  private tell(seen: number[]) {
    const mid = this.v.y + this.vh / 2 / this.v.k;
    const page = seen.find((i) => this.slots[i].y + this.slots[i].h + this.gap > mid) ?? seen[seen.length - 1] ?? 0;
    const info: BoardInfo = { page: this.on?.page ?? page, pages: this.on?.src.pages.length ?? (this.paper ? 1 : this.slots.length), zoom: Math.round((this.v.k / this.fitK()) * 100), undo: !!this.past.length || !!this.spots.pts.length || this.survey?.busy || this.pad.typing || this.rooms.typing || this.lines.open, redo: !!this.future.length, off: this.plan ? (this.offs ??= offDims(this.fieldNow().dims)) : 0 };
    const key = JSON.stringify(info);
    if (key !== this.lastInfo) this.hook.info(info);
    this.lastInfo = key;
  }

  /** 옮기거나 확대하는 동안 보여 줄 쪽 전체 그림 */
  private async fillLow(seen: number[]) {
    const src = this.on?.src ?? this.src;
    for (const i of this.on ? seen : [...seen, (seen[seen.length - 1] ?? 0) + 1, (seen[0] ?? 0) - 1]) {
      const p = src.pages[i];
      if (!p || this.low.has(i) || this.lowBusy.size) continue;
      this.lowBusy.add(i);
      // 멀리 떨어진 객체가 있는 도면은 처음 볼 자리만 그려야 옮길 때 흐려지지 않는다
      const [x0, y0, x1, y1] = src.home ?? [0, 0, p.w, p.h];
      const [w, h] = [x1 - x0, y1 - y0];
      const k = Math.min(Math.sqrt((this.cad ? 3_000_000 : 1_600_000) / (w * h)), (this.cad ? 2400 : 1600) / Math.max(w, h));
      const at: Spot = { k, x: x0, y: y0 };
      const c = canvas(w * k, h * k);
      try {
        await src.render(i, c, at, 1, this.gone.signal);
        this.low.set(i, { ...at, c });
        for (const old of [...this.low.keys()].filter((n) => !seen.includes(n)))
          if (this.low.size > 14) this.low.delete(old);
      } catch {
        // 한 쪽을 못 그려도 다른 쪽과 필기는 볼 수 있게 빈 쪽으로 둔다
        if (!this.gone.signal.aborted) this.low.set(i, { k: 1e-9, x: 0, y: 0, c: canvas(1, 1) });
      }
      this.lowBusy.delete(i);
      if (!this.gone.signal.aborted) this.redraw();
      return;
    }
  }

  /** 멈춘 자리를 화면 해상도로 다시 그린다 */
  private async sharpen() {
    if (this.paper && !this.on) return;
    const src = this.on?.src ?? this.src;
    const job = (this.hiJob = new AbortController());
    const dpr = this.dpr;
    const { k, x, y } = this.v;
    const seen = this.on ? [this.on.page] : this.visible();
    for (const i of [...this.hi.keys()]) if (!seen.includes(i)) this.hi.delete(i);
    for (const i of seen) {
      const s = this.on ? this.printAt : this.slots[i];
      const K = s.s * k * dpr;
      const [X, Y] = [-x * k * dpr, (s.y - y) * k * dpr];
      const x0 = Math.max(0, Math.floor(X));
      const y0 = Math.max(0, Math.floor(Y));
      const w = Math.min(this.base.width, Math.ceil(X + W * k * dpr)) - x0;
      const h = Math.min(this.base.height, Math.ceil(Y + s.h * k * dpr)) - y0;
      if (w < 1 || h < 1) continue;
      const at: Spot = { k: K, x: (x0 - X) / K, y: (y0 - Y) / K };
      const old = this.hi.get(i);
      if (old && old.k === at.k && old.x === at.x && old.y === at.y && old.c.width === w && old.c.height === h) continue;
      const c = canvas(w, h);
      try {
        await src.render(i, c, at, dpr, job.signal);
      } catch {
        if (job.signal.aborted) return;
        continue;
      }
      if (job.signal.aborted || this.gone.signal.aborted) return;
      this.hi.set(i, { ...at, c });
      this.redraw();
    }
  }

  private drawLive() {
    const g = this.top.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.top.width, this.top.height);
    const l = this.live;
    if (!l) {
      if (this.trial || this.hits) this.drawTrial(g);
      if (this.measuring) return this.drawGauge(g);
      this.drawPick(g);
      return this.drawDim(g);
    }
    const s = this.slots[l.page];
    const K = s.s * this.v.k * this.dpr;
    g.setTransform(K, 0, 0, K, -this.v.x * this.v.k * this.dpr, (s.y - this.v.y) * this.v.k * this.dpr);
    if (l.rub) {
      g.beginPath();
      g.arc(l.last[0], l.last[1], this.rubR(l.page), 0, 7);
      g.fillStyle = 'rgb(255 255 255 / 0.5)';
      g.fill();
      g.lineWidth = 1.5 / K;
      g.strokeStyle = '#636363';
      g.stroke();
    } else if (l.wet && !l.geo) {
      if (this.wet.width !== this.top.width || this.wet.height !== this.top.height) Object.assign(this.wet, { width: this.top.width, height: this.top.height });
      l.wet.paint(g, this.wet, l.s, l.ahead);
    } else paintInk(g, [{ ...l.s, p: l.ahead.length && !l.geo ? [...l.s.p, ...l.ahead] : l.s.p }], undefined, { live: true, soft: this.fine, look: this.look });
    if (l.marks?.length) {
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      for (const m of l.marks) catchMark(g, ...this.toScreen(l.page, m), 'end');
    }
  }

  /* ---------- 입력 ---------- */
  private at(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const b = this.top.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  private toPage(page: number, p: { x: number; y: number }): [number, number] {
    const s = this.slots[page];
    const y = (this.v.y + p.y / this.v.k - s.y) / s.s;
    const x = (this.v.x + p.x / this.v.k) / s.s;
    // 제도는 어느 쪽으로도 끝이 없고, 필기는 아래로만 끝이 없다
    if (this.plan && !this.on) return [x, y];
    if (this.paper && !this.on) return [Math.min(Math.max(x, this.room[0] / s.s), this.room[2] / s.s), Math.max(y, (this.room[1] - s.y) / s.s)];
    return [Math.min(Math.max(x, 0), s.pw), Math.min(Math.max(y, 0), s.ph)];
  }
  private pageAt(p: { y: number }) {
    const y = this.v.y + p.y / this.v.k;
    const i = this.slots.findIndex((s) => y < s.y + s.h + this.gap / 2);
    return i < 0 ? this.slots.length - 1 : i;
  }
  private rubR(page: number) {
    return this.o.eraser / (this.v.k * this.slots[page].s);
  }

  private down = (e: PointerEvent) => {
    e.preventDefault();
    const p = this.at(e);
    const pen = e.pointerType === 'pen';
    cancelAnimationFrame(this.fling);
    try {
      this.top.setPointerCapture(e.pointerId);
    } catch { /* 시험에서 만든 입력은 붙잡을 수 없다 */ }
    // 종이에서는 마우스 오른쪽 단추가 길게 누르기를 대신한다
    if (this.paper && e.pointerType === 'mouse' && e.button === 2) return;
    if (pen) {
      this.penAt = performance.now();
      this.touches.clear();
      this.pinch = null;
      this.calmTouch();
    } else if (e.pointerType === 'touch') {
      // 펜으로 쓰는 동안 닿은 손바닥은 무시한다
      if (this.live?.pen || performance.now() - this.penAt < PALM_MS) return;
      this.touches.set(e.pointerId, p);
      if (this.paper) {
        const palm = Math.max(e.width || 0, e.height || 0) > PALM_PX;
        if (this.touches.size === 1) this.multi = { t: e.timeStamp, most: 1, moved: false, palm };
        else if (this.multi) Object.assign(this.multi, { most: Math.max(this.multi.most, this.touches.size), palm: this.multi.palm || palm });
      }
      if (this.touches.size === 2) {
        this.drop();
        this.dropAim();
        this.dropLoop();
        this.dropEnds();
        this.dropLift();
        this.dropSlide();
        this.dropPut();
        this.dropRule();
        this.dropSnip();
        this.dropSurvey();
        this.naming = null;
        if (this.trial) this.trial.hold = null;
        if (this.twin) this.twin.on = this.twin.way = null;
        clearTimeout(this.long);
        clearTimeout(this.tapping);
        this.pan = null;
        this.startPinch();
        return;
      }
      if (this.touches.size > 2) return;
    }
    if (this.live || this.loop || this.ends || this.lift || this.slide || this.laying || this.naming || this.rule || this.ring || this.snip || this.surveying || this.trial?.hold) return;
    if (this.trial && (pen || e.button === 0) && this.trialDown(e, p)) return;
    if (this.measuring && (pen || e.button === 0) && !this.aim) return this.aimDown(e, p);
    if (this.twin?.all) {
      this.twin.on = { pointer: e.pointerId, touch: e.pointerType === 'touch' };
      return this.twinMove(p);
    }
    if (this.carrying && this.picked && !this.readOnly && (pen || e.button === 0)) return this.loopDown(e, p);
    const write = !this.readOnly && !this.trial && (pen || (e.button === 0 && this.o.tool !== 'hand' && (e.pointerType === 'mouse' || this.o.finger)));
    if (!write) {
      // 고른 것은 손가락으로도 끌 수 있다
      if (e.pointerType === 'touch' && !this.readOnly && this.picked && this.grab(p, true) !== null) return this.loopDown(e, p);
      this.touches.set(e.pointerId, p);
      this.trail = [{ ...p, t: e.timeStamp }];
      if (this.paper) {
        this.pan = { from: p, way: null };
        clearTimeout(this.long);
        if (e.pointerType === 'touch' && !this.readOnly && !this.multi?.palm) this.long = setTimeout(() => this.hold(p, e.pointerId), LONG_MS);
      } else this.top.style.cursor = 'grabbing';
      return;
    }
    const wipe = pen && (e.buttons & 34) > 0;
    if (this.o.tool === 'line' && !wipe) return this.ruleDown(e, p);
    if (this.o.tool === 'circle' && !wipe) return this.ringDown(e, p);
    if (EDITS.includes(this.o.tool) && !wipe) return this.snipDown(e, p);
    if (this.survey.k && !wipe) {
      this.unpick();
      this.surveying = { pointer: e.pointerId, touch: e.pointerType === 'touch' };
      return this.survey.down(this.onPaper(p));
    }
    if (this.o.tool === 'dim' && !wipe) {
      this.rooms.close();
      return this.dimDown(e, p);
    }
    if (this.o.tool === 'room' && !wipe) {
      this.pad.close();
      this.unpick();
      this.naming = { pointer: e.pointerId, touch: e.pointerType === 'touch', from: p };
      return;
    }
    this.shut();
    if ((this.o.tool === 'door' || this.o.tool === 'window') && !wipe) return this.slideDown(e, p, this.o.tool === 'door' ? this.o.door : 'window');
    if (this.o.tool === 'sym' && !wipe) return this.putDown(e, p);
    if (this.o.tool === 'lasso' && !wipe) return this.loopDown(e, p);
    this.unpick();
    if (pen && this.o.tool === 'hand') this.hook.tool('pen');
    const tool = this.o.tool === 'hand' ? 'pen' : this.o.tool;
    const page = this.pageAt(p);
    const xy = this.toPage(page, p);
    const unit = 1 / (this.v.k * this.slots[page].s);
    const mark = tool === 'mark';
    // 도면과 제도는 크기가 제각각이라 화면에서 보이는 굵기로, 문서와 필기는 종이에 대한 굵기로 쓴다
    const w = (mark ? this.o.markSize : this.o.size) * (this.cad || this.sized ? unit : this.slots[page].pw / 800);
    const rub = tool === 'erase' || wipe;
    const nib = tool === 'pen' ? this.o.nib : null;
    const feel = nib && !rub ? new Feeler(nib, pen, this.tune) : null;
    const calm = feel && pen ? Steady.of(this.tune) : null;
    calm?.next(p.x, p.y, e.timeStamp);
    this.live = {
      pointer: e.pointerId, pen, page, last: xy, ahead: [],
      rub: rub ? new Map() : null, feel, calm, spine: feel && isExact(nib) ? new Spine(BONE * unit) : null, wet: nib === 'pencil' && !rub ? new WetPencil() : null,
      start: e.timeStamp, still: p,
      s: { id: uid(), t: mark ? 'mark' : 'pen', c: mark ? this.o.markInk : this.o.ink, w, p: [...xy, this.press(feel, e)], ...(nib ? { b: nib } : {}), ...(isExact(nib) ? { v: 2 } : {}), at: Date.now(), ms: 0 }
    };
    if (rub) this.rub(xy);
    else this.armHold();
    this.drawLive();
  };

  /** 필압 자리에 적을 값. 새 펜은 그때그때 정한 굵기를 적는다. */
  private press(feel: Feeler | null, e: PointerEvent) {
    const f = this.force(e);
    if (!feel) return f;
    const p = this.at(e);
    return feel.next(p.x, p.y, e.timeStamp, f, tiltOf(e), wayOfPen(e));
  }
  private grow(l: Live, [x, y]: [number, number], r: number) {
    l.feel?.settle(l.s.p);
    if (l.spine) l.spine.add(l.s.p, x, y, r);
    else l.s.p.push(x, y, r);
  }
  private force = (e: PointerEvent) => (e.pointerType === 'pen' ? Math.min(1, e.pressure || 0.05) : 0.5);

  private move = (e: PointerEvent) => {
    if (e.pointerType === 'pen') {
      this.penAt = performance.now();
      this.calmTouch();
    }
    const l = this.live;
    const p = this.at(e);
    if (l && l.pointer === e.pointerId) {
      const evs = e.getCoalescedEvents?.() ?? [];
      const list = evs.length ? evs : [e];
      if (l.rub) {
        for (const x of list) this.rub(this.toPage(l.page, this.at(x)));
        this.redraw();
      } else if (l.geo) {
        l.last = this.toPage(l.page, p);
        this.shape(l, drag(l.geo.base, l.geo.from, l.last));
      } else {
        for (const x of list) {
          const q = this.at(x);
          this.grow(l, this.toPage(l.page, l.calm?.next(q.x, q.y, x.timeStamp) ?? q), this.press(l.feel, x));
        }
        l.s = { ...l.s };
        l.last = this.toPage(l.page, p);
        l.ahead = (l.pen ? (e.getPredictedEvents?.() ?? []) : []).filter((x) => x.timeStamp - e.timeStamp <= AHEAD).flatMap((x) => [...this.toPage(l.page, this.at(x)), l.feel ? l.feel.now : this.force(x) || 0.3]);
        // 거르느라 조금 뒤처진 선을 펜 끝까지 이어 보인다
        if (l.calm) l.ahead.unshift(...l.last, l.feel!.now);
        if (Math.hypot(p.x - l.still.x, p.y - l.still.y) > HOLD_PX) {
          l.still = p;
          this.armHold();
        }
      }
      this.drawLive();
      return;
    }
    if (this.trial?.hold?.pointer === e.pointerId) return this.trialMove(p);
    if (this.loop?.pointer === e.pointerId) return this.loopMove(p);
    if (this.measuring && this.aimMove(e, p)) return;
    if (this.ends?.pointer === e.pointerId) return this.dimMove(p);
    if (this.lift?.pointer === e.pointerId) return this.liftMove(p);
    if (this.slide?.pointer === e.pointerId) return this.slideMove(p);
    if (this.laying?.pointer === e.pointerId) return this.putMove(p);
    if (this.naming?.pointer === e.pointerId) return;
    if (this.twin?.on?.pointer === e.pointerId) return this.twinMove(p);
    if (this.rule?.pointer === e.pointerId) return this.ruleMove(p);
    if (this.ring?.pointer === e.pointerId) return this.ringMove(p);
    if (this.snip?.pointer === e.pointerId) return this.snipMove(p);
    if (this.surveying?.pointer === e.pointerId) { this.dwell(p); return this.survey.move(this.onPaper(p)); }
    const was = this.touches.get(e.pointerId);
    if (!was && this.twin?.all) return e.pointerType === 'touch' ? undefined : this.twinMove(p);
    if (!was) {
      // 누르지 않고 지나갈 때 어디에 달라붙을지 미리 보인다
      if ((this.o.tool === 'dim' || (this.o.tool === 'circle' && !this.circle.open)) && !this.readOnly && e.pointerType !== 'touch') {
        this.dwell(p);
        this.mark = this.nearWall(p);
        this.drawLive();
      }
      if (this.o.tool === 'line' && !this.readOnly && e.pointerType !== 'touch' && !this.lines.asking) {
        this.dwell(p);
        this.mark = this.lines.open ? null : this.nearWall(p);
        this.hover = this.lines.open ? this.onPaper(p) : null;
        this.drawLive();
      }
      if (this.survey.k && !this.readOnly && e.pointerType !== 'touch') {
        this.dwell(p);
        this.mark = this.nearWall(p);
        this.survey.hover(this.onPaper(p));
        this.drawLive();
      }
      if (EDITS.includes(this.o.tool) && !this.readOnly && e.pointerType !== 'touch') {
        this.cut = this.tryCut([this.onPaper(p)], PEN_PX);
        this.drawLive();
      }
      if ((this.o.tool === 'door' || this.o.tool === 'window') && !this.readOnly && e.pointerType !== 'touch') {
        const at = this.onPaper(p);
        this.ghost = hitOpen(this.fieldNow().opens, at, this.reachOf(PEN_PX)) ? null : this.lay(at, this.o.tool === 'door' ? this.o.door : 'window');
        this.drawLive();
      }
      if (this.o.tool === 'sym' && this.symbol && !this.readOnly && e.pointerType !== 'touch') {
        const at = this.onPaper(p);
        const over = (this.oneSym && this.grab(p, false) !== null) || hitSym(this.fieldNow().syms, at, 0);
        this.ghost = over ? null : symStroke(symOf(this.symbol), this.seat(this.fresh(this.symbol), at, this.symbol, this.backFor(this.symbol)).f);
        this.drawLive();
      }
      return;
    }
    this.touches.set(e.pointerId, p);
    if (this.pinch) return this.doPinch();
    if (this.touches.size !== 1) return;
    if (this.pan && !this.pan.way) {
      const [dx, dy] = [Math.abs(p.x - this.pan.from.x), Math.abs(p.y - this.pan.from.y)];
      if (Math.hypot(dx, dy) < SLOP) return;
      clearTimeout(this.long);
      if (this.multi) this.multi.moved = true;
      // 폭을 맞춰 두고 위아래로 넘길 때는 조금 비스듬해도 옆으로 밀리지 않는다
      this.pan.way = !this.plan && this.v.k === this.fitted.k && this.v.x === this.fitted.x && dx < dy * 1.6 ? 'down' : 'free';
      this.top.style.cursor = 'grabbing';
      this.trail = [{ ...p, t: e.timeStamp }];
      return;
    }
    if (this.pan?.way === 'down') was.x = p.x;
    this.v.x -= (p.x - was.x) / this.v.k;
    this.v.y -= (p.y - was.y) / this.v.k;
    this.trail = [...this.trail.filter((t) => e.timeStamp - t.t < 90), { ...p, t: e.timeStamp }];
    this.moved();
  };
  /** 펜이 가까이 오면 손가락으로 하려던 일은 그만둔다. 손바닥이 먼저 닿았을 때가 많다. */
  private calmTouch() {
    clearTimeout(this.long);
    clearTimeout(this.tapping);
    this.multi = null;
    this.pan = null;
    if (this.lift) this.dropLift();
    if (this.slide?.touch) this.dropSlide();
    if (this.laying?.touch) this.dropPut();
    if (this.naming?.touch) this.naming = null;
    if (this.twin?.on?.touch) this.twin.on = this.twin.way = null;
    if (this.rule?.touch) this.dropRule();
    if (this.ring?.touch) this.dropRing();
    if (this.snip?.touch) this.dropSnip();
    if (this.surveying?.touch) this.dropSurvey();
  }

  private up = (e: PointerEvent) => {
    const l = this.live;
    if (l && l.pointer === e.pointerId) {
      clearTimeout(l.timer);
      this.live = null;
      if (e.pointerType === 'touch') this.touches.delete(e.pointerId);
      if (l.pen) this.penAt = performance.now();
      // 손가락으로 쓰는 중에도 벽이나 치수를 톡 두드리면 숫자판을 연다
      if (this.paper && e.type === 'pointerup' && e.pointerType === 'touch' && !l.rub && !this.multi?.palm && e.timeStamp - l.start < 260 && Math.hypot(this.at(e).x - l.still.x, this.at(e).y - l.still.y) < SLOP && this.poke(this.onPaper(this.at(e)), this.reachOf(FINGER_PX))) {
        this.draw();
        this.drawLive();
        return;
      }
      if (l.rub) {
        if (!l.rub.size && l.other) this.hook.other(this.on ? 'note' : 'plan');
        if (l.rub.size) this.commit([...l.rub].map(([page, before]) => ({ page, before, after: this.doc.pages[page] ?? [] })));
      } else {
        if (l.calm && !l.geo) this.grow(l, l.last, l.feel!.now);
        const unit = 1 / (this.v.k * this.slots[l.page].s);
        const before = this.doc.pages[l.page] ?? [];
        const s: Stroke = { ...l.s, ms: Math.round(e.timeStamp - l.start), p: tidy(l.s.p, unit * 0.5) };
        // 종이가 넓어졌거나, 벽을 덮는 문과 창이 있거나, 치수가 함께 바뀌었으면 새 획만 덧그려서는 맞지 않는다
        const [ready, n, room] = [!this.frame, this.slots.length, this.room.join()];
        this.commit([{ page: l.page, before, after: [...before, s] }]);
        const alone = this.past[this.past.length - 1].length === 1 && !Object.values(this.doc.pages).some((list) => list.some((q) => isOpen(q) || q.d));
        if (ready && n === this.slots.length && room === this.room.join() && alone && !this.picked) {
          cancelAnimationFrame(this.frame);
          this.frame = 0;
          this.stamp(l.page, s);
          // 모두 다시 그리지 않으므로 되돌리기 단추가 켜지게 따로 알린다
          this.tell(this.visible());
          this.drawLive();
          return;
        }
      }
      this.rush = false;
      this.draw();
      this.drawLive();
      return;
    }
    if (this.trial?.hold?.pointer === e.pointerId) {
      this.trial.hold = null;
      this.touches.delete(e.pointerId);
      return;
    }
    if (this.loop?.pointer === e.pointerId) return this.loopUp(e);
    if (this.aim?.pointer === e.pointerId) return this.aimUp(e);
    if (this.ends?.pointer === e.pointerId) return this.dimUp(e);
    if (this.lift?.pointer === e.pointerId) return this.liftUp(e);
    if (this.slide?.pointer === e.pointerId) return this.slideUp(e);
    if (this.laying?.pointer === e.pointerId) return this.putDone(e);
    if (this.naming?.pointer === e.pointerId) return this.putUp(e);
    if (this.twin?.on?.pointer === e.pointerId) return this.twinUp(e);
    if (this.rule?.pointer === e.pointerId) return this.ruleUp(e);
    if (this.ring?.pointer === e.pointerId) return this.ringUp(e);
    if (this.snip?.pointer === e.pointerId) return this.snipUp(e);
    if (this.surveying?.pointer === e.pointerId) {
      this.surveying = null;
      this.touches.delete(e.pointerId);
      if (e.pointerType === 'pen') this.penAt = performance.now();
      this.letGo();
      this.survey.up(this.onPaper(this.at(e)));
      this.mark = null;
      return this.drawLive();
    }
    clearTimeout(this.long);
    const was = this.touches.get(e.pointerId);
    this.touches.delete(e.pointerId);
    this.top.style.cursor = this.idle;
    // 움직인 뒤라면(moved가 작업을 비워 둔다) 손을 떼자마자 선명하게 그린다
    if (was && !this.hiJob) this.settle(100);
    if (this.multi && this.multi.most > 1) return this.multiUp(e);
    if (this.pinch) {
      this.pinch = null;
      this.trail = [];
      return;
    }
    if (!was) return;
    this.release(e, was);
    this.pan = null;
    this.multi = null;
  };
  /** 종이에서 두 손가락으로 톡 두드리면 되돌리고, 세 손가락이면 다시 실행한다 */
  private multiUp(e: PointerEvent) {
    if (this.touches.size > 1) return this.startPinch();
    this.pinch = null;
    this.trail = [];
    if (this.touches.size) return;
    const { most, moved, palm, t } = this.multi!;
    this.multi = null;
    this.pan = null;
    if (moved || palm || most > 3 || this.readOnly || e.type !== 'pointerup' || e.timeStamp - t > TAP_MS) return this.rest();
    if (most === 2 ? this.past.length || this.pad.typing || this.rooms.typing || this.lines.open || this.circle.open : this.future.length) buzz('back');
    if (most === 2) this.undo();
    else this.redo();
  }
  private cancel = (e: PointerEvent) => {
    // 쓰던 펜 획은 살리고, 손가락 획은 두 손가락 조작의 시작이었을 수 있으므로 버린다
    if (this.live?.pointer === e.pointerId && !this.live.pen) this.drop();
    if (this.aim?.pointer === e.pointerId) this.dropAim();
    if (this.loop?.pointer === e.pointerId) this.dropLoop();
    if (this.ends?.pointer === e.pointerId) this.dropEnds();
    if (this.lift?.pointer === e.pointerId) this.dropLift();
    if (this.slide?.pointer === e.pointerId) this.dropSlide();
    if (this.laying?.pointer === e.pointerId) this.dropPut();
    if (this.naming?.pointer === e.pointerId) this.naming = null;
    if (this.rule?.pointer === e.pointerId) this.dropRule();
    if (this.ring?.pointer === e.pointerId) this.dropRing();
    if (this.snip?.pointer === e.pointerId) this.dropSnip();
    if (this.surveying?.pointer === e.pointerId) this.dropSurvey();
    this.trail = [];
    this.up(e);
  };

  private release(e: PointerEvent, at: { x: number; y: number }) {
    const way = this.pan?.way;
    if (this.pan && !way) {
      if (e.type === 'pointerup' && !this.multi?.palm) this.tap(e, at);
      return;
    }
    const a = this.trail[0];
    const b = this.trail[this.trail.length - 1];
    const dt = b && a ? b.t - a.t : 0;
    if (dt < 10 || e.timeStamp - b.t > 60) {
      if (!this.paper && e.pointerType === 'touch' && e.type === 'pointerup' && this.trail.length < 3) this.tap(e, at);
      return this.rest();
    }
    let [vx, vy] = [way === 'down' ? 0 : (b.x - a.x) / dt, (b.y - a.y) / dt];
    if (e.pointerType !== 'touch' || Math.hypot(vx, vy) < 0.25) return this.rest();
    let t = performance.now();
    const step = (now: number) => {
      const d = Math.min(now - t, 40);
      t = now;
      const from = { ...this.v };
      this.v.x -= (vx * d) / this.v.k;
      this.v.y -= (vy * d) / this.v.k;
      const f = Math.exp(-d / 260);
      [vx, vy] = [vx * f, vy * f];
      this.moved(false, from);
      if (Math.hypot(vx, vy) > 0.03) this.fling = requestAnimationFrame(step);
      else this.rest();
    };
    this.fling = requestAnimationFrame(step);
  }
  /** 짚은 자리의 방 이름 */
  private tagAt(at: V) {
    return hitRoom(this.fieldNow().rooms, at, this.reachOf(4), (s) => this.as(s));
  }
  /** 짚은 자리의 블록. 벽에 붙은 블록의 안쪽을 짚었으면 벽보다 블록이 먼저다. */
  private symAt(at: V, r: number): SymAt | null {
    const { syms, dims } = this.fieldNow();
    if (!syms.length || hitDim(dims, at, Math.min(r, this.reachOf(6)), (s) => this.as(s))) return null;
    return hitSym(syms, at, 0) ?? (this.pad.hits(at, r) ? null : hitSym(syms, at, r / 2));
  }
  /**
   * 짚은 자리의 방 이름이나 벽, 문, 치수를 고치는 창을 열거나, 블록을 고른다. 없으면 열려 있던 것을 닫는다.
   * @param had 이미 골라 둔 블록들. 다른 블록을 짚으면 함께 고른다.
   */
  private poke(at: V, r: number, had: readonly string[] = []): boolean {
    this.lines.close();
    this.circle.close();
    const tag = this.tagAt(at);
    if (tag) {
      this.pad.close();
      this.rooms.start(at, tag);
      return true;
    }
    this.rooms.close();
    const sym = this.symAt(at, r);
    if (!sym) return this.pad.tap(at, r);
    this.pad.close();
    this.pickSyms([...had, sym.s.id]);
    return true;
  }
  /** 숫자판이나 방 이름 창을 닫는다. 적던 것은 남긴다. */
  shut() {
    this.pad.close();
    this.rooms.close();
    this.lines.close();
    this.circle.close();
  }
  /** 종이의 벽이나 치수를 두드리면 숫자판을 연다. 빈 곳을 손가락으로 두 번 두드리면 확대하고, 확대된 상태면 처음으로 돌아간다. */
  private tap(e: PointerEvent, p: { x: number; y: number }) {
    if (this.paper && !this.readOnly && this.survey.k) {
      const at = this.onPaper(p);
      this.survey.down(at, FINGER_PX);
      this.survey.up(at);
      this.mark = null;
      return this.drawLive();
    }
    if (this.paper && !this.readOnly && EDITS.includes(this.o.tool)) return this.cutAt([this.onPaper(p)], e.pointerType === 'touch' ? FINGER_PX : PEN_PX);
    if (this.paper && !this.readOnly) {
      clearTimeout(this.tapping);
      const at = this.onPaper(p);
      const r = this.reachOf(e.pointerType === 'touch' ? FINGER_PX : PEN_PX);
      if (this.tagAt(at) || this.symAt(at, r) || this.pad.hits(at, r)) {
        this.tapAt.t = 0;
        const had = this.pickedSyms.map((o) => o.s.id);
        this.unpick();
        // 쓰려던 손의 손바닥이 펜보다 먼저 닿은 것일 수 있어 잠깐 기다린다
        if (e.pointerType === 'touch') this.tapping = setTimeout(() => this.poke(at, r, had), 140);
        else this.poke(at, r, had);
        return;
      }
      if (this.pad.open || this.rooms.open || this.picked) {
        this.shut();
        return this.unpick();
      }
    }
    if (e.pointerType !== 'touch') return;
    if (e.timeStamp - this.tapAt.t < 320 && Math.hypot(p.x - this.tapAt.x, p.y - this.tapAt.y) < 30) {
      this.tapAt.t = 0;
      if (this.plan ? this.v.k > this.fitted.k * 1.05 : this.v.k > this.fitK() * 1.3) this.fit(true);
      else this.zoomBy(2.5, p.x, p.y);
    } else this.tapAt = { t: e.timeStamp, ...p };
  }

  /* ---------- 보던 자리와 되돌리기 이어 가기 ---------- */
  /** 필기와 제도를 오갈 때, 보던 자리와 이미 그려 둔 그림을 이어받는다. page는 그 판에서 보던 PDF의 쪽 */
  carry(from: Board, page: number) {
    this.low = from.low;
    this.hi = from.hi;
    const [was, now] = [from, this].map((b) => (b.on ? 0 : b.slots[page].y));
    this.v = { ...from.v, y: from.v.y - was + now };
    this.fitted = { ...from.fitted, y: from.fitted.y - was + now };
    this.moved();
  }
  /** 되돌리기 기록 */
  get story(): readonly [Change[], Change[]] {
    return [this.past, this.future];
  }
  set story([past, future]: readonly [Change[], Change[]]) {
    [this.past, this.future] = [past, future];
    this.tell(this.visible());
  }

  /* ---------- 블록으로 축척 맞추기 ---------- */
  /** 도면에서 찾아낸 블록을 그 자리에 겹쳐 보인다 */
  showHits(page: number, list: readonly Hit[] | null, of: (id: string) => SymItem | undefined) {
    this.hits = list && { page, list: list.flatMap((h) => { const s = of(h.id); return s ? [symStroke(symOf(s), h.at, { c: TRIAL })] : []; }) };
    this.drawLive();
  }
  /** 보고 있는 자리의 가운데에 블록을 놓는다. mm는 어림한 축척(1pt가 몇 mm인지) */
  tryBlock(page: number, s: SymItem | null, mm?: number) {
    if (!s?.mm) this.trial = null;
    else {
      const old = this.trial;
      const u = 1 / (this.v.k * this.slots[page].s);
      // 어림한 축척이 없으면 끌기 좋은 크기로 놓는다. 다른 블록으로 바꾸면 맞춰 둔 축척을 지킨다.
      const k = old ? (old.f.w / old.s.w) * (s.mm / old.s.mm!) : mm ? s.mm / SIZE / mm : (Math.min(this.vw, this.vh) * 0.32 * u) / Math.max(s.w, s.h);
      const c: V = old?.f.c ?? this.free(page, { x: this.vw / 2, y: this.vh * 0.42 });
      this.trial = { page, s, f: { c, a: old?.f.a ?? 0, w: s.w * k, h: s.h * k, flip: old?.f.flip ?? false }, hold: null };
    }
    this.hook.trial(this.trialScale);
    this.drawLive();
  }
  get trialScale(): number | null {
    return this.trial && (this.trial.s.mm! * this.trial.s.w) / SIZE / this.trial.f.w;
  }
  trialTurn(how: 'turn' | 'flip') {
    if (!this.trial) return;
    const { f } = this.trial;
    this.trial.f = how === 'turn' ? { ...f, a: (f.a + Math.PI / 2) % (2 * Math.PI) } : { ...f, flip: !f.flip };
    this.drawLive();
  }
  private trialDown(e: PointerEvent, p: { x: number; y: number }): boolean {
    const t = this.trial!;
    const reach = e.pointerType === 'touch' ? GRIP_TOUCH : GRIP + 4;
    const at = corners(t.f).map((c) => this.toScreen(t.page, c));
    let [how, least]: ['move' | number | null, number] = [null, reach];
    at.forEach(([x, y], i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < least) [least, how] = [d, i]; });
    const from = this.free(t.page, p);
    if (how === null && inSym(t.f, from, 6 / (this.v.k * this.slots[t.page].s))) how = 'move';
    if (how === null) return false;
    t.hold = { pointer: e.pointerId, how, from, base: t.f };
    this.touches.set(e.pointerId, p);
    return true;
  }
  /** 모서리를 끌면 맞은편 모서리를 둔 채 가로세로 함께 커진다. 도면의 선 끝에 가까우면 달라붙는다. */
  private trialMove(p: { x: number; y: number }) {
    const t = this.trial!;
    const { how, from, base } = t.hold!;
    if (this.touches.has(t.hold!.pointer)) this.touches.set(t.hold!.pointer, p);
    const at = this.free(t.page, p);
    const r = CATCH_PX / (this.v.k * this.slots[t.page].s);
    const near = (q: V) => this.src.snap?.(q[0], q[1], r, undefined, t.page);
    if (how === 'move') {
      let d: V = [at[0] - from[0], at[1] - from[1]];
      let least = r;
      for (const c of corners(base)) {
        const q: V = [c[0] + at[0] - from[0], c[1] + at[1] - from[1]];
        const s = near(q);
        const gap = s ? Math.hypot(s.x - q[0], s.y - q[1]) : Infinity;
        if (s && gap < least) [least, d] = [gap, [s.x - c[0], s.y - c[1]]];
      }
      t.f = { ...base, c: [base.c[0] + d[0], base.c[1] + d[1]] };
    } else {
      const all = corners(base);
      const [a, b] = [all[(how + 2) % 4], all[how]];
      const to = near(at);
      const q: V = to ? [to.x, to.y] : at;
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const k = Math.max(0.02, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy));
      t.f = { ...base, w: base.w * k, h: base.h * k, c: [a[0] + (base.c[0] - a[0]) * k, a[1] + (base.c[1] - a[1]) * k] };
      this.hook.trial(this.trialScale);
    }
    this.drawLive();
  }
  private drawTrial(g: CanvasRenderingContext2D) {
    const d = this.dpr;
    const paint = (page: number, list: Stroke[]) => {
      const s = this.slots[page];
      const K = s.s * this.v.k * d;
      g.setTransform(K, 0, 0, K, -this.v.x * this.v.k * d, (s.y - this.v.y) * this.v.k * d);
      paintInk(g, list, undefined, { soft: this.fine, look: { px: d / K / 1.35, tone: 'light' } });
    };
    if (this.hits) paint(this.hits.page, this.hits.list);
    const t = this.trial;
    if (!t) return;
    paint(t.page, [symStroke(symOf(t.s), t.f, { c: TRIAL })]);
    g.setTransform(d, 0, 0, d, 0, 0);
    const at = corners(t.f).map((c) => this.toScreen(t.page, c));
    g.beginPath();
    at.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.lineWidth = 1;
    g.strokeStyle = BLUE;
    g.setLineDash([5, 4]);
    g.stroke();
    g.setLineDash([]);
    g.lineWidth = 2;
    for (const [x, y] of at) {
      g.beginPath();
      g.arc(x, y, 6.5, 0, 7);
      g.fillStyle = '#fff';
      g.fill();
      g.stroke();
    }
  }

  /* ---------- 재기 ---------- */
  /** 쪽 좌표 1이 실제로 몇 mm인지. 모르면 null */
  scaleOf(page: number): number | null {
    return this.doc.scale?.[page] ?? (this.src.unit ? this.src.unit.mm[this.src.unit.unit] : null);
  }
  setScale(mm: number, pages: number[]) {
    this.doc.scale = { ...this.doc.scale, ...Object.fromEntries(pages.map((p) => [p, mm])) };
    // 이미 제도로 그려 둔 것은 PDF의 같은 자리에 남긴다
    for (const i of pages) if (this.doc.plans?.[i]) rescale(this.doc.plans[i], this.slots[i].pw, this.slots[i].ph, mm);
    if (!this.readOnly) this.hook.changed();
    this.tellGauge();
    this.drawLive();
  }
  /** 도면은 좌표를 그대로 읽으므로 달라붙은 점의 값이 정확하다 */
  private roughness(page: number, scale: number) {
    return this.cad ? 0 : scale / (this.v.k * this.slots[page].s);
  }
  get points() {
    return this.spots.pts.length;
  }
  gaugeClear() {
    this.spots = { page: 0, pts: [] };
    this.next = null;
    this.dropAim();
    this.spotsChanged();
  }
  gaugeBack() {
    this.spots.pts.pop();
    this.spotsChanged();
  }
  private spotsChanged() {
    this.tellGauge();
    this.drawLive();
    this.tell(this.visible());
  }
  /** 잰 것을 치수선으로 남긴다 */
  gaugeKeep(): boolean {
    const { page, pts } = this.spots;
    const scale = this.scaleOf(page);
    if (this.readOnly || !scale || pts.length < (this.o.area ? 3 : 2) || (this.o.area && crossed(pts))) return false;
    const before = this.doc.pages[page] ?? [];
    const unit = 1 / (this.v.k * this.slots[page].s);
    this.commit([{ page, before, after: [...before, stroke(pts, this.o.area, scale, unit, this.roughness(page, scale))] }]);
    this.gaugeClear();
    return true;
  }
  /** 축척을 맞추려고 찍은 두 점 사이가 실제로 mm이다 */
  calibrate(mm: number, all: boolean): boolean {
    const { page, pts } = this.spots;
    const n = lengthOf(pts.slice(0, 2));
    if (pts.length < 2 || !n || !(mm > 0)) return false;
    this.setScale(mm / n, all ? this.slots.map((_, i) => i) : [page]);
    this.gaugeClear();
    return true;
  }
  private tellGauge() {
    const { pts } = this.spots;
    const page = pts.length ? this.spots.page : this.pageAt({ y: this.vh / 2 });
    const scale = this.scaleOf(page);
    const k = scale ?? 0;
    const info: GaugeInfo = {
      page, points: pts.length, scale, length: lengthOf(pts) * k,
      closing: pts.length > 2 ? lengthOf([pts[pts.length - 1], pts[0]]) * k : 0, area: pts.length > 2 ? areaOf(pts) * k * k : 0,
      crossed: crossed(pts), rough: scale ? this.roughness(page, scale) : 0
    };
    const key = JSON.stringify(info);
    if (key !== this.lastGauge) this.hook.gauge(info);
    this.lastGauge = key;
  }

  private toScreen(page: number, [x, y]: V): V {
    const s = this.slots[page];
    return [(x * s.s - this.v.x) * this.v.k, (y * s.s + s.y - this.v.y) * this.v.k];
  }
  /** 다음 점이 놓일 자리. 선 끝이나 교점에 달라붙고, 없으면 앞 점과 가로세로를 맞춘다. */
  private catchAt(p: { x: number; y: number }, page: number, index: number, straight: boolean, reach = CATCH_PX): { page: number; xy: V; k: Catch['k'] | null } {
    const xy = this.toPage(page, p);
    const { pts } = this.spots;
    const prev = pts.length && this.spots.page === page ? pts[index < 0 ? pts.length - 1 : index - 1] : undefined;
    const c = straight ? null : this.src.snap?.(xy[0], xy[1], reach / (this.v.k * this.slots[page].s), prev, page);
    if (c && c.k !== 'near') return { page, xy: [c.x, c.y], k: c.k };
    if (prev) {
      const r = Math.atan2(xy[1] - prev[1], xy[0] - prev[0]);
      const step = straight ? Math.PI / 4 : Math.PI / 2;
      const to = Math.round(r / step) * step;
      if (straight || (!c && Math.abs(r - to) < LEVEL)) {
        const l = Math.hypot(xy[0] - prev[0], xy[1] - prev[1]) * Math.cos(r - to);
        return { page, xy: [prev[0] + Math.cos(to) * l, prev[1] + Math.sin(to) * l], k: null };
      }
    }
    return c ? { page, xy: [c.x, c.y], k: c.k } : { page, xy, k: null };
  }

  private aimDown(e: PointerEvent, p: { x: number; y: number }) {
    // 도구 단추에 남은 초점을 거둬 Enter로 남길 수 있게 한다
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const page = this.pageAt(p);
    const touch = e.pointerType === 'touch';
    const near = touch ? TOUCH_PX : CATCH_PX;
    let index = -1;
    let gap = near;
    if (page === this.spots.page)
      this.spots.pts.forEach((q, i) => {
        const [x, y] = this.toScreen(page, q);
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < gap) [gap, index] = [d, i];
      });
    // 이미 찍은 점을 잡았거나 펜이면 바로 자리를 잡는다. 아니면 화면을 옮기려는 것인지 지켜본다.
    const a: Aim = { pointer: e.pointerId, index, from: p, at: p, on: e.pointerType === 'pen', touch };
    this.aim = a;
    if (!a.on) {
      this.touches.set(e.pointerId, p);
      this.trail = [{ ...p, t: e.timeStamp }];
      if (touch) a.timer = setTimeout(() => {
        if (this.aim !== a || a.on) return;
        a.on = true;
        this.touches.delete(a.pointer);
        this.aimAt(a, false);
      }, PRESS_MS);
    } else this.aimAt(a, e.shiftKey);
  }
  /** @returns 화면을 옮기는 손짓이 아니면 true */
  private aimMove(e: PointerEvent, p: { x: number; y: number }): boolean {
    const a = this.aim;
    if (!a) {
      if (e.pointerType === 'touch' || this.touches.size) return false;
      this.next = this.catchAt(p, this.pageAt(p), -1, e.shiftKey);
      this.drawLive();
      return true;
    }
    if (a.pointer !== e.pointerId) return false;
    a.at = p;
    if (!a.on) {
      if (Math.hypot(p.x - a.from.x, p.y - a.from.y) < 6) return true;
      clearTimeout(a.timer);
      if (a.index < 0) {
        this.aim = null;
        this.next = null;
        this.top.style.cursor = 'grabbing';
        return false;
      }
      a.on = true;
      this.touches.delete(a.pointer);
    }
    this.aimAt(a, e.shiftKey);
    return true;
  }
  private aimAt(a: Aim, straight: boolean) {
    const page = a.index < 0 ? this.pageAt(a.at) : this.spots.page;
    this.next = this.catchAt(a.at, page, a.index, straight);
    if (a.index >= 0) this.spots.pts[a.index] = this.next.xy;
    this.drawLive();
    if (a.index >= 0) this.tellGauge();
  }
  private aimUp(e: PointerEvent) {
    const a = this.aim!;
    clearTimeout(a.timer);
    this.touches.delete(a.pointer);
    this.trail = [];
    // 찍어 둔 점을 누르기만 한 것이면 그대로 둔다
    if (a.index < 0) {
      const page = this.pageAt(a.at);
      const { xy } = this.catchAt(a.at, page, -1, e.shiftKey, a.touch && !a.on ? TOUCH_PX : CATCH_PX);
      if (this.spots.page !== page) this.spots = { page, pts: [] };
      const last = this.spots.pts[this.spots.pts.length - 1];
      if (!last || Math.hypot(last[0] - xy[0], last[1] - xy[1]) > 0) this.spots.pts.push(xy);
    }
    this.aim = null;
    this.next = null;
    this.top.style.cursor = this.idle;
    this.spotsChanged();
  }
  private dropAim() {
    clearTimeout(this.aim?.timer);
    this.aim = null;
    this.next = null;
  }

  private drawGauge(g: CanvasRenderingContext2D) {
    const { page, pts } = this.spots;
    const aim = this.aim;
    const next = this.next;
    // 이미 있는 점을 옮길 때는 이어질 점이 따로 없다
    const end = pts[pts.length - 1];
    const more = next && !(aim && aim.index >= 0) && end && next.page === page && (next.xy[0] !== end[0] || next.xy[1] !== end[1]);
    const all = more ? [...pts, next.xy] : pts;
    const area = this.o.area;
    const P = all.map((q) => this.toScreen(page, q));
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const path = (close: boolean) => {
      g.beginPath();
      P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (close) g.closePath();
    };
    if (P.length > 1) {
      if (area && P.length > 2) {
        path(true);
        g.globalAlpha = AREA_ALPHA;
        g.fillStyle = BLUE;
        g.fill();
        g.globalAlpha = 1;
      }
      for (const [w, c] of [[5, 'rgb(255 255 255 / 0.75)'], [2, BLUE]] as const) {
        path(area && P.length > 2);
        g.lineWidth = w;
        g.strokeStyle = c;
        g.stroke();
      }
      const scale = this.scaleOf(page);
      if (scale) {
        const s = this.slots[page].s * this.v.k;
        for (const l of labels(all, area, scale, 14 / s, this.roughness(page, scale))) {
          const [x, y] = this.toScreen(page, [l.x, l.y]);
          paintLabel(g, { ...l, x, y, h: l.h * s }, BLUE);
        }
      }
    }
    const held = aim && aim.index >= 0 && aim.on ? aim.index : -1;
    pts.forEach((q, i) => {
      if (i === held) return;
      const [x, y] = this.toScreen(page, q);
      g.beginPath();
      g.arc(x, y, 4.5, 0, 7);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = BLUE;
      g.stroke();
    });
    if (!next) return;
    const [x, y] = this.toScreen(next.page, next.xy);
    if (aim?.on && aim.touch) this.drawLens(g, aim.at, [x, y]);
    catchMark(g, x, y, next.k);
  }
  /** 손가락에 가린 자리를 옆에 크게 보여 준다 */
  private drawLens(g: CanvasRenderingContext2D, finger: { x: number; y: number }, [x, y]: V) {
    const R = 62;
    const Z = 2.4;
    const cx = Math.min(Math.max(finger.x, R + 8), this.vw - R - 8);
    const cy = finger.y > R * 2 + 60 ? finger.y - R - 52 : finger.y + R + 60;
    g.save();
    g.beginPath();
    g.arc(cx, cy, R, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.save();
    g.clip();
    g.imageSmoothingEnabled = false;
    const d = this.dpr;
    const half = R / Z;
    g.drawImage(this.base, (x - half) * d, (y - half) * d, half * 2 * d, half * 2 * d, cx - R, cy - R, R * 2, R * 2);
    g.restore();
    g.lineWidth = 2.5;
    g.strokeStyle = '#636363';
    g.stroke();
    g.beginPath();
    g.moveTo(cx - 16, cy);
    g.lineTo(cx + 16, cy);
    g.moveTo(cx, cy - 16);
    g.lineTo(cx, cy + 16);
    g.lineWidth = 1.5;
    g.strokeStyle = BLUE;
    g.stroke();
    g.restore();
  }

  private startPinch() {
    const [a, b] = [...this.touches.values()];
    this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, ...this.v };
  }
  private doPinch() {
    const q = this.pinch!;
    const [a, b] = [...this.touches.values()];
    if (!a || !b) return;
    if (this.multi && !this.multi.moved) {
      // 톡 두드리는 손가락도 조금은 미끄러지므로 뚜렷이 움직일 때까지 화면을 그대로 둔다
      if (Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - q.d) < SLOP * 1.4 && Math.hypot((a.x + b.x) / 2 - q.cx, (a.y + b.y) / 2 - q.cy) < SLOP) return;
      this.multi.moved = true;
      return this.startPinch();
    }
    this.v = { k: q.k, x: q.x - ((a.x + b.x) / 2 - q.cx) / q.k, y: q.y - ((a.y + b.y) / 2 - q.cy) / q.k };
    this.zoomBy(Math.hypot(a.x - b.x, a.y - b.y) / q.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.live || this.loop) return;
    const u = e.deltaMode === 1 ? 32 : 1;
    const p = this.at(e);
    if (e.ctrlKey || e.metaKey || !this.flow) return this.zoomBy(Math.exp(-e.deltaY * u * (e.ctrlKey && Math.abs(e.deltaY) < 40 ? 0.01 : 0.0015)), p.x, p.y);
    const from = { ...this.v };
    this.v.x += ((e.shiftKey ? e.deltaY : e.deltaX) * u) / this.v.k;
    this.v.y += ((e.shiftKey ? 0 : e.deltaY) * u) / this.v.k;
    this.moved(false, from);
  };

  /* ---------- 쓰기 ---------- */
  private drop() {
    clearTimeout(this.live?.timer);
    const l = this.live;
    for (const [page, before] of l?.rub ?? []) this.doc.pages[page] = before as Stroke[];
    this.field = null;
    this.live = null;
    this.drawLive();
    this.redraw();
  }
  private armHold() {
    const l = this.live!;
    clearTimeout(l.timer);
    if (!this.o.snap) return;
    l.timer = setTimeout(() => {
      if (this.live !== l || l.geo) return;
      const b = boxOf({ ...l.s, w: 0 });
      if (Math.hypot(b[2] - b[0], b[3] - b[1]) * this.v.k * this.slots[l.page].s < 20) return;
      const pts: number[][] = [];
      for (let i = 0; i < l.s.p.length; i += 3) pts.push([l.s.p[i], l.s.p[i + 1]]);
      const g = recognize(pts, HOLD_PX / (this.v.k * this.slots[l.page].s));
      if (!g) return;
      l.geo = { base: g, from: l.last };
      this.shape(l, g);
      this.drawLive();
    }, this.o.hold);
  }
  private shape(l: Live, g: Geo) {
    if (this.paper && l.s.t === 'pen' && (this.o.snaps.on || !this.sized)) {
      const { s, ph } = this.slots[l.page];
      l.walls ??= Object.entries(this.doc.pages).flatMap(([i, list]) => wallsIn(list, +i, (+i - l.page) * ph));
      const [pts, dy, r] = [outline(g), l.page * ph, this.reachOf(JOIN_PX)];
      const more = this.sized ? this.beneath([Math.min(...pts.map((p) => p[0])) - r, Math.min(...pts.map((p) => p[1])) + dy - r, Math.max(...pts.map((p) => p[0])) + r, Math.max(...pts.map((p) => p[1])) + dy + r], NEAR_SEG) : [];
      const to = join(g, more.length ? [...l.walls, ...more.map((w): Wall => ({ ...w, a: [w.a[0], w.a[1] - dy], b: [w.b[0], w.b[1] - dy] }))] : l.walls, this.sized ? JOIN_PX / (this.v.k * s) : Math.min(22, Math.max(5, JOIN_PX / (this.v.k * s))));
      g = to.g;
      if (to.marks.length && !l.marks?.length) buzz('back');
      l.marks = to.marks.map((m) => m.at);
    }
    // 제도의 반듯한 선은 배율과 상관없이 늘 같은 굵기로 보인다
    l.s = { ...l.s, ...(this.sized && l.s.t === 'pen' && { w: this.o.size }), g, p: outline(g).flatMap(([x, y]) => [x, y, 0.5]) };
  }
  private rub(to: [number, number]) {
    const l = this.live!;
    const r = this.rubR(l.page);
    l.gaps ??= this.paper ? this.fieldNow().opens : [];
    const n = Math.max(1, Math.min(60, Math.ceil(Math.hypot(to[0] - l.last[0], to[1] - l.last[1]) / r)));
    for (const [i, dy] of this.around(l.page, Math.min(l.last[1], to[1]) - r, Math.max(l.last[1], to[1]) + r)) {
      const before = this.doc.pages[i];
      let list = before as readonly Stroke[];
      const up = this.paper ? i * this.slots[0].ph : 0;
      const gaps = l.gaps.map(({ a, b }) => ({ a: [a[0], a[1] - up] as V, b: [b[0], b[1] - up] as V }));
      for (let q = 1; q <= n; q++) list = erase(list, l.last[0] + ((to[0] - l.last[0]) * q) / n, l.last[1] + ((to[1] - l.last[1]) * q) / n - dy, r, this.o.whole, gaps, (s) => this.as(s));
      if (list === before) continue;
      if (!l.rub!.has(i)) l.rub!.set(i, before);
      this.doc.pages[i] = list as Stroke[];
      this.field = null;
    }
    if (!l.other && !l.rub!.size) {
      const { list, f } = this.others(l.page);
      l.other = !!hitStroke(list, to[0] * f, to[1] * f, r * f);
    }
    l.last = to;
    this.rush = true;
    this.redraw();
  }
  /** 보이지만 여기서는 고칠 수 없는 획들과, 이 쪽의 좌표에 곱하면 그 획들의 좌표가 되는 값 */
  private others(page: number): { list: readonly Stroke[]; f: number } {
    if (this.on) return { list: this.on.ink.pages[this.on.page] ?? [], f: toPt(this.doc, this.on.src.pages[this.on.page].w) };
    const p = this.paper ? null : planOn(this.doc, page);
    return p ? { list: p.pages[0], f: 1 / toPt(p, this.slots[page].pw) } : { list: [], f: 1 };
  }
  /** page의 쪽 좌표로 y0에서 y1 사이에 닿는 획이 있는 쪽들과, 그 쪽이 page보다 얼마나 아래에 있는지. 종이가 아니면 그 쪽뿐이다. */
  private around(page: number, y0: number, y1: number): [number, number][] {
    if (!this.paper) return this.doc.pages[page]?.length ? [[page, 0]] : [];
    const h = this.slots[0].ph;
    return Object.keys(this.doc.pages).map(Number).sort((a, b) => a - b).flatMap((i): [number, number][] => {
      if (!this.doc.pages[i]?.length) return [];
      const dy = (i - page) * h;
      const [a, b] = spanOf(this.doc.pages[i]);
      return a + dy <= y1 && b + dy >= y0 ? [[i, dy]] : [];
    });
  }

  private commit(c: Change) {
    if (this.paper) c = this.withDims(c);
    this.past.push(c);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.put(c.map(({ page, after }) => [page, after]));
  }
  /** 벽이 바뀌면 거기에 적은 치수도 같은 한 번에 맞춘다 */
  private withDims(c: Change): Change {
    const before: Record<number, readonly Stroke[]> = { ...this.doc.pages };
    for (const x of c) before[x.page] = x.before;
    if (!Object.values(before).some(tied) && !c.some((x) => tied(x.after))) return c;
    const out = fixDims(before, new Map(c.map((x) => [x.page, x.after])), this.slots[0].ph);
    return [...out].map(([page, after]) => ({ page, before: before[page] ?? [], after }));
  }
  private put(list: [number, readonly Stroke[]][]) {
    for (const [page, l] of list) {
      if (l.length) this.doc.pages[page] = l as Stroke[];
      else delete this.doc.pages[page];
    }
    this.reread();
    this.hook.changed();
    this.redraw();
  }
  /** 그린 것이 바뀌었으니 거기서 셈해 둔 것을 버린다 */
  private reread() {
    this.field = this.offs = this.cut = null;
    if (this.leg) { this.leg = null; this.hook.cut(false); }
    this.letGo();
    if (this.paper) {
      this.sized = isPlan(this.doc);
      this.setPages(Math.max(this.slots.length, lastUsed(this.doc) + 2));
      this.measureRoom();
    }
  }
  /** 긋거나 끌고 있는 중인지. 이때는 문서를 바꿔 끼우지 않는다. */
  get busy(): boolean {
    return this.touches.size > 0 || !!(this.live || this.loop || this.ends || this.lift || this.slide || this.laying || this.rule || this.ring || this.snip || this.surveying || this.naming);
  }
  /** 다른 창이나 다른 기기에서 고친 것으로 문서가 바뀌었다. 고친 것으로 치지 않고, 바뀌기 전의 것인 되돌리기는 비운다. */
  renew(paper: boolean) {
    this.past = [];
    this.future = [];
    this.reread();
    // 종이의 무늬가 바뀌었으면 바탕부터 다시 그린다
    if (paper) { this.low.clear(); this.hi.clear(); }
    this.tellGauge();
    this.moved();
    this.drawLive();
    this.redraw();
    this.tell(this.visible());
  }
  private setPages(n: number) {
    this.doc.n = this.on ? 1 : n;
    this.layout();
  }
  undo = () => {
    if (this.spots.pts.length) return this.gaugeBack();
    if (this.survey.undo()) return;
    // 적던 숫자가 있으면 그것부터 지운다
    if (this.pad.typing) return this.pad.clear();
    if (this.rooms.typing) return this.rooms.clear();
    // 이어 긋던 중이면 긋던 선을 버리고, 이미 놓은 선이면 되돌린 뒤 그 앞의 점에서 다시 잇는다
    if (this.lines.asking) return this.lines.drop();
    if (this.circle.asking) return this.circle.drop();
    if (this.lines.open && this.step(this.past, this.future, 'before', true)) return this.lines.undone();
    this.step(this.past, this.future, 'before');
  };
  redo = () => void this.step(this.future, this.past, 'after');
  /** @param going 이어 긋던 제도펜을 그대로 둔다. 놓은 선이 있을 때만 된다. @returns 바꾼 것이 있는지 */
  private step(from: typeof this.past, to: typeof this.past, side: 'before' | 'after', going = false): boolean {
    if (this.live || this.loop || this.ends || this.lift || this.slide || this.laying || this.rule || this.ring || this.snip || this.surveying || !from.length || (going && !this.lines.lines)) return false;
    // 숫자판을 닫으면서 남긴 것이 있으면 그것이 되돌릴 것이 된다
    if (!going) this.shut();
    const x = from.pop();
    if (!x) return false;
    this.unpick();
    to.push(x);
    this.put(x.map((c) => [c.page, c[side]]));
    if (this.paper) this.showChange(x);
    else if (!x.some((c) => this.visible().includes(c.page))) this.goPage(x[0].page);
    return true;
  }
  /** 되돌리거나 다시 실행한 데가 보이지 않으면 거기로 간다 */
  private showChange(c: Change) {
    const { s, ph } = this.slots[0];
    let b: Box | null = null;
    for (const { page, before, after } of c)
      for (const [list, other] of [[before, after], [after, before]])
        for (const x of list) {
          if (other.includes(x)) continue;
          const [x0, y0, x1, y1] = boxOf(x);
          const o: Box = [x0 * s, (y0 + page * ph) * s, x1 * s, (y1 + page * ph) * s];
          b = b ? [Math.min(b[0], o[0]), Math.min(b[1], o[1]), Math.max(b[2], o[2]), Math.max(b[3], o[3])] : o;
        }
    if (!b) return;
    const [w, h] = [this.vw / this.v.k, this.vh / this.v.k];
    if (b[2] > this.v.x && b[0] < this.v.x + w && b[3] > this.v.y && b[1] < this.v.y + h) return;
    this.reveal(b);
  }
  /** 그 자리(판 좌표)가 보이게 가장 조금만 옮긴다. side는 화면 가장자리에서 가려진 만큼(px) */
  private reveal(b: Box, side: { left?: number; right?: number; bottom?: number } = {}) {
    const { k } = this.v;
    const pad = 16;
    const fit = (at: number, from: number, to: number, a: number, z: number) => {
      const [lo, hi] = [at + a / k, at + z / k];
      if (to - from > hi - lo) return (from + to) / 2 - (a + z) / 2 / k;
      return from < lo ? from - a / k : to > hi ? to - z / k : at;
    };
    const x = fit(this.v.x, b[0], b[2], pad + (side.left ?? 0), this.vw - pad - (side.right ?? 0));
    const y = fit(this.v.y, b[1], b[3], pad, this.vh - pad - (side.bottom ?? 0));
    if (Math.abs(x - this.v.x) * k < 1 && Math.abs(y - this.v.y) * k < 1) return;
    cancelAnimationFrame(this.fling);
    Object.assign(this.v, { x, y });
    this.moved();
  }
  /** 그 쪽의 필기를 모두 지운다. 종이는 쪽이 따로 없으므로 전부 지운다. */
  clearPage(page: number) {
    this.shut();
    this.unpick();
    const pages = this.paper ? Object.keys(this.doc.pages).map(Number) : [page];
    const c = pages.flatMap((i) => (this.doc.pages[i]?.length ? [{ page: i, before: this.doc.pages[i], after: [] }] : []));
    if (c.length) this.commit(c);
  }

  /* ---------- 종이의 벽과 치수 ---------- */
  private fieldNow(): Field {
    return (this.field ??= fieldOf(this.doc.pages, this.slots[0].ph));
  }
  /** 화면의 자리를 첫 쪽의 좌표로 */
  private onPaper(p: { x: number; y: number }): V {
    return this.free(0, p);
  }
  private reachOf(px: number) {
    return px / (this.v.k * this.slots[0].s);
  }
  /** 이 종이에서 쓰는 치수선의 모양. 이미 적은 것이 있으면 그 모양을 따른다. */
  get dimStyle(): DimStyle {
    for (const list of Object.values(this.doc.pages)) for (const s of list) if (s.d) return { k: s.d.k, h: s.n![0].h };
    return { k: this.o.dim, h: this.o.dimSize };
  }
  /** 숫자판에서 재고 있는 벽이 화면에서 차지하는 자리 */
  padBox(): Box | null {
    const at = this.rooms.spot;
    if (this.twin && this.picked) { const [a, b] = this.pickScreen(); return [...a, ...b]; }
    const c = this.circle.ring;
    const t = this.pad.span ?? this.lines.span ?? (c && { a: [c.at[0] - c.r, c.at[1] - c.r] as V, b: [c.at[0] + c.r, c.at[1] + c.r] as V }) ?? (at && { a: [at[0] - 50, at[1] - 22] as V, b: [at[0] + 50, at[1] + 22] as V });
    if (!t) return null;
    const [a, b] = [this.toScreen(0, t.a), this.toScreen(0, t.b)];
    const r = 30;
    return [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r];
  }
  /** 재고 있는 벽이 숫자판에 가리지 않고 보이게 한다 */
  showPad(side: { left?: number; right?: number; bottom?: number }) {
    const b = this.padBox();
    if (!b) return;
    const at = (x: number, y: number): V => [x / this.v.k + this.v.x, y / this.v.k + this.v.y];
    this.reveal([...at(b[0], b[1]), ...at(b[2], b[3])], side);
  }

  /** 치수 도구로 짚은 자리가 달라붙을 곳 */
  private nearWall(p: { x: number; y: number }, prev?: V) {
    const at = this.onPaper(p);
    return snapTo(at, this.reachOf(CATCH_PX), { ...this.around0(at), prev });
  }
  /** 달라붙을 점과 벽, 잡아 둔 점과 설정 */
  private around0(p: V) {
    const field = this.fieldNow();
    if (this.pins?.of !== field) this.pins = { of: field, all: spotsOf(field, roundsOf(this.doc.pages, this.slots[0].ph)) };
    const own = [...field.walls, ...edgeWalls(field.syms)];
    const r = this.reachOf(CATCH_PX) * 1.5;
    const more = this.beneath([p[0] - r, p[1] - r, p[0] + r, p[1] + r]);
    return {
      spots: more.length ? [...this.pins.all, ...spotsOf({ walls: [...more, ...own.filter((w) => onWall(p, w).d < r)], opens: [], syms: [] })] : this.pins.all,
      held: this.kept, walls: more.length ? [...own, ...more] : own, snaps: this.o.snaps, track: this.o.track
    };
  }
  /** 네모 안을 지나는 밑 도면의 선. 달라붙지 않게 했으면 없다. */
  private beneath(b: Box, least = 0): Wall[] {
    const { snaps } = this.o;
    return snaps.on && !snaps.bare ? underWalls(this.doc.under, b, least) : [];
  }
  /** 블록을 붙일 벽. 밑 도면의 선에도 붙고, 이때는 선의 굵기만큼 띄우지 않고 실제 자리에 꼭 맞춘다. */
  private wallsFor(f: Frame, at: V = f.c): Wall[] {
    const { walls } = this.fieldNow();
    const r = Math.hypot(f.w, f.h) / 2 + this.reachOf(SYM_PX) + 4;
    const more = this.beneath([at[0] - r, at[1] - r, at[0] + r, at[1] + r], NEAR_SEG);
    return this.doc.under && !this.doc.under.off ? [...walls.map((w) => ({ ...w, w: 0 })), ...more] : walls;
  }
  /** 펜이 점 위에 잠깐 머물면 그 점을 잡는다. 펜을 대지 않고 띄워 두어도 된다. */
  private dwell(p: { x: number; y: number }) {
    const { snaps, track } = this.o;
    const pin = track.on || snaps.ext ? spotAt(this.onPaper(p), this.reachOf(CATCH_PX), this.around0(this.onPaper(p)).spots, snaps) : null;
    const from = this.lines.from ?? this.circle.at;
    if (pin && this.rest0 && dist(pin.at, this.rest0.pin.at) < TOUCH) return;
    clearTimeout(this.rest0?.timer);
    this.rest0 = pin && !(from && dist(from, pin.at) < TOUCH) ? { pin, timer: setTimeout(() => { this.kept = hold(this.kept, pin); buzz('back'); this.drawLive(); }, DWELL) } : null;
  }
  private letGo() {
    clearTimeout(this.rest0?.timer);
    this.rest0 = null;
    this.kept = [];
  }
  private dimDown(e: PointerEvent, p: { x: number; y: number }) {
    this.unpick();
    this.ends = { pointer: e.pointerId, touch: e.pointerType === 'touch', from: p, a: this.nearWall(p).at, to: null };
    this.mark = null;
  }
  private dimMove(p: { x: number; y: number }) {
    const l = this.ends!;
    if (!l.to && Math.hypot(p.x - l.from.x, p.y - l.from.y) < SLOP) return;
    if (!l.to) this.pad.close();
    this.dwell(p);
    this.mark = this.nearWall(p, l.a);
    l.to = this.mark.at;
    this.drawLive();
  }
  private dimUp(e: PointerEvent) {
    const l = this.ends!;
    this.ends = this.mark = null;
    this.letGo();
    if (e.pointerType === 'pen') this.penAt = performance.now();
    this.touches.delete(e.pointerId);
    const [at, r] = [this.onPaper(l.from), this.reachOf(l.touch ? FINGER_PX : PEN_PX)];
    if (!l.to) this.bodyAt(at, r) || this.pad.tap(at, r);
    else if (dist(l.a, l.to) > this.reachOf(SLOP)) this.pad.between(l.a, l.to);
    this.drawLive();
  }
  /** 짚은 블록의 가로와 세로를 적는다. 이미 적었으면 지운다. */
  private bodyAt(at: V, r: number): boolean {
    const field = this.fieldNow();
    const dim = hitDim(field.dims, at, Math.min(r, this.reachOf(6)), (s) => this.as(s));
    if (dim && dim.s.d!.by !== 'exact') return false;
    const t = dim && tieOf(dim.s, field);
    const o = t?.k === 'own' ? field.syms.find((q) => q.s.id === t.id) : this.symAt(at, r);
    if (!o) return false;
    this.pad.close();
    const own = field.dims.filter(({ s }) => { const q = tieOf(s, field); return q?.k === 'own' && q.id === o.s.id; });
    const gone = own.filter(({ s }) => !given(s));
    const h = this.slots[0].ph;
    const pages = new Map<number, readonly Stroke[]>();
    const now = (page: number) => pages.get(page) ?? this.doc.pages[page] ?? [];
    if (gone.length) for (const { page, s } of gone) pages.set(page, now(page).filter((q) => q.id !== s.id));
    else for (const s of sizeDims(o, field, this.dimStyle)) {
      const e = dimEnds(s);
      if (own.some((q) => Math.abs(dimEnds(q.s).n[0] * e.n[0] + dimEnds(q.s).n[1] * e.n[1]) > 0.99)) continue;
      const page = Math.max(0, Math.floor((e.a[1] + e.b[1]) / 2 / h));
      pages.set(page, [...now(page), page ? place(s, 1, 0, -page * h) : s]);
    }
    if (pages.size) this.commit([...pages].map(([page, after]) => ({ page, before: this.doc.pages[page] ?? [], after })));
    return true;
  }
  /** 크기가 자유로운 블록을 적은 크기로 바꾼 것 */
  private growTo(a: V, b: V, mm: number) {
    if (!this.sized) return null;
    const { syms, walls } = this.fieldNow();
    for (const o of syms) { const to = regrow(o, a, b, mm, walls); if (to) return { page: o.page, ...to }; }
    return null;
  }
  /** 마지막으로 바꾼 것. 그 뒤로 더 그리지 않았는지 볼 때 쓴다. */
  get last(): unknown {
    return this.past[this.past.length - 1];
  }
  /** 노란 치수가 있는지 */
  get guessed() {
    return this.fieldNow().dims.some(({ s }) => s.d!.by === 'guess');
  }
  /** 노란 치수를 모두 지운다 */
  dropGuessed() {
    this.shut();
    this.commit(Object.entries(this.doc.pages).filter(([, l]) => l.some((s) => s.d?.by === 'guess')).map(([page, before]) => ({ page: +page, before, after: before.filter((s) => s.d?.by !== 'guess') })));
  }
  private dropEnds() {
    if (!this.ends) return;
    this.ends = this.mark = null;
    this.drawLive();
  }

  /** 길게 누른 자리의 것을 고른다. 벽이면 이어진 것까지 고르고, 손을 떼지 않고 끌면 옮긴다. */
  private hold(p: { x: number; y: number }, pointer: number | null) {
    const at = this.onPaper(p);
    const r = this.reachOf(pointer === null ? PEN_PX : FINGER_PX);
    const { walls, dims, opens } = this.fieldNow();
    const tag = this.tagAt(at);
    const y = tag ? null : this.symAt(at, r);
    const w = tag || y ? null : hitWall(walls, at, r);
    const far = w ? onWall(at, w).d : r;
    const o = tag || y ? null : hitOpen(opens, at, Math.min(r, far + 1));
    const d = tag || y ? null : hitDim(dims, at, o ? Math.min(o.d, far) : far, (s) => this.as(s));
    const other = tag ? { page: tag.page, id: tag.s.id } : w || d || o || y ? null : this.strokeAt(at, r);
    if (!w && !d && !o && !y && !other) return;
    this.shut();
    this.unpick();
    if (pointer !== null) {
      this.touches.delete(pointer);
      this.pan = null;
      buzz('lift');
    }
    if (d) {
      if (pointer === null) return this.pick(d.page, new Map([[d.page, new Set([d.s.id])]]));
      this.lift = { pointer, page: d.page, s: d.s, from: p, now: null };
      return;
    }
    if (y) {
      if (pointer === null) return this.pickSyms([y.s.id]);
      this.putFrom({ pointer, touch: true, from: p }, y, 'move', true);
      return;
    }
    if (o) {
      if (pointer === null) return this.pick(o.o.page, new Map([[o.o.page, new Set([o.o.s.id])]]));
      this.slideFrom({ pointer, touch: true, from: p }, o.o, 'move', true);
      return;
    }
    if (w) {
      this.held = { id: w.id, page: w.page, all: true };
      this.pickLinked(linked(w.id, walls).length > 1 ? true : null);
    } else this.pick(other!.page, new Map([[other!.page, new Set([other!.id])]]));
    if (pointer !== null && this.picked) this.loop = { pointer, from: p, slop: SLOP, k: 'move', at: this.free(this.picked.page, p) };
  }
  private strokeAt(at: V, r: number): { page: number; id: string } | null {
    const h = this.slots[0].ph;
    for (const [i, list] of Object.entries(this.doc.pages)) {
      const s = hitStroke(list, at[0], at[1] - +i * h, r);
      if (s) return { page: +i, id: s.id };
    }
    return null;
  }
  /** 길게 눌러 고른 벽에서 이어진 것까지 고를지, 그 하나만 고를지 */
  pickLinked(all: boolean | null) {
    const h = this.held;
    if (!h) return;
    const { walls } = this.fieldNow();
    const ids = new Map<number, Set<string>>();
    for (const id of all === false ? [h.id] : linked(h.id, walls)) {
      const { page } = walls.find((w) => w.id === id)!;
      ids.set(page, (ids.get(page) ?? new Set()).add(id));
    }
    this.pick(h.page, ids);
    if (all === null) return;
    this.held = { ...h, all };
    this.pickChanged();
  }
  /** 고른 치수의 값을 고친다 */
  pickValue() {
    const q = this.picked;
    const [s] = this.strokes;
    if (!q || !s?.d) return;
    this.editDim(s.id);
  }

  /** 그 치수로 가서 숫자판을 연다 */
  editDim(id: string) {
    this.unpick();
    return this.pad.edit(id);
  }

  /** 치수선을 끌면 벽에서 멀어지거나 반대쪽으로 넘어간다 */
  private liftMove(p: { x: number; y: number }) {
    const l = this.lift!;
    if (!l.now && Math.hypot(p.x - l.from.x, p.y - l.from.y) < SLOP) return;
    const at = this.onPaper(p);
    const { a, n } = dimEnds(l.s);
    const o = (at[0] - a[0]) * n[0] + (at[1] - a[1]) * n[1];
    const { look } = this;
    const h = look ? tall(l.s.n![0].h, look) : l.s.n![0].h;
    const least = l.s.d!.o ? h * 0.65 : 0;
    l.now = redim(l.s, { o: Math.abs(o) < least ? (o < 0 ? -least : least) : o, m: 1 });
    this.redraw();
    this.drawLive();
  }
  private liftUp(e: PointerEvent) {
    const l = this.lift!;
    this.lift = null;
    this.touches.delete(e.pointerId);
    if (!l.now) return this.pick(l.page, new Map([[l.page, new Set([l.s.id])]]));
    const before = this.doc.pages[l.page] ?? [];
    const to = place(l.now, 1, 0, -l.page * this.slots[0].ph);
    this.commit([{ page: l.page, before, after: before.map((s) => (s.id === to.id ? to : s)) }]);
    this.drawLive();
  }
  private dropLift() {
    if (!this.lift) return;
    this.lift = null;
    this.redraw();
    this.drawLive();
  }

  /* ---------- 제도펜 ---------- */
  private ruleDown(e: PointerEvent, p: { x: number; y: number }) {
    this.pad.close();
    this.rooms.close();
    this.unpick();
    this.mark = this.hover = null;
    // 길이를 적어 둔 선은 놓고, 적지 않은 선은 방향을 다시 긋는 것으로 본다
    if (this.lines.asking && this.lines.typing) this.lines.next();
    const fresh = !this.lines.open;
    if (fresh) this.lines.start(this.nearWall(p).at);
    const [x, y] = this.toScreen(0, this.lines.from!);
    this.rule = { pointer: e.pointerId, touch: e.pointerType === 'touch', from: p, near: fresh || Math.hypot(x - p.x, y - p.y) < AT_END, fresh, moved: false, drawn: false, halt: null };
    if (fresh) this.letGo();
    this.drawLive();
  }
  /** 펜이 가리키거나 그은 방향(to)과, 길이를 잴 벡터(v). 끝점에서 시작했거나 가리킨 것이면 펜 끝까지이고, 다른 데서 그었으면 그은 만큼이다. */
  private ruleWay(p: { x: number; y: number }): { v: V; to: V } {
    const l = this.rule!;
    const r = readWay(l.fresh ? null : this.toScreen(0, this.lines.from!), [l.from.x, l.from.y], [p.x, p.y], l.drawn);
    l.drawn = r.drawn;
    const [at, from] = [this.onPaper(p), l.near || !r.drawn ? this.lines.from! : this.onPaper(l.from)];
    return { v: [at[0] - from[0], at[1] - from[1]], to: r.to };
  }
  private ruleMove(p: { x: number; y: number }) {
    const l = this.rule!;
    if (!l.moved && Math.hypot(p.x - l.from.x, p.y - l.from.y) < SLOP) return;
    l.moved = true;
    const { v, to } = this.ruleWay(p);
    this.dwell(p);
    const halt = this.lines.aim(v, this.reachOf(CATCH_PX), false, to);
    if (halt && !l.halt) buzz('back');
    l.halt = halt;
    this.drawLive();
  }
  private ruleUp(e: PointerEvent) {
    const l = this.rule!;
    const p = this.at(e);
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    const { v, to } = this.ruleWay(p);
    this.rule = null;
    // 시작점만 찍었으면 다음에 누르거나 긋는 쪽으로 이어진다
    if (l.moved || (!l.fresh && Math.hypot(...v) > this.reachOf(SLOP))) {
      this.lines.aim(v, this.reachOf(CATCH_PX), true, to);
      this.letGo();
      buzz('drop');
    }
    this.drawLive();
  }
  private dropRule() {
    if (!this.rule) return;
    const { fresh } = this.rule;
    this.rule = null;
    this.lines.drop();
    if (fresh) this.lines.drop();
    this.drawLive();
  }
  /** 놓은 선의 끝에서 다음 선을 그을 자리가 보이게 한다 */
  lineNext() {
    this.lines.next();
    const p = this.lines.from;
    if (!p) return;
    const { s } = this.slots[0];
    const r = 60 / this.v.k;
    this.reveal([p[0] * s - r, p[1] * s - r, p[0] * s + r, p[1] * s + r]);
  }
  /** 이어 긋는 중인 점과 선, 길이 */
  private drawRule(g: CanvasRenderingContext2D) {
    const { lines } = this;
    const from = lines.from;
    if (!from) return;
    const d = this.dpr;
    g.setTransform(d, 0, 0, d, 0, 0);
    let to = lines.span?.b ?? null;
    let long = lines.long;
    const guess = !to && this.hover;
    let halt = this.rule?.halt ?? null;
    if (guess) {
      const v: V = [guess[0] - from[0], guess[1] - from[1]];
      if (Math.hypot(...v) > this.reachOf(SLOP * 2)) {
        const { way: u, mm, stop } = lines.peek(v, this.reachOf(CATCH_PX));
        to = [from[0] + (u[0] * mm) / MM, from[1] + (u[1] * mm) / MM];
        [long, halt] = [mm, stop];
      }
    }
    if (to && halt?.from) {
      this.drawRays(g, [{ from: halt.from, to }]);
      catchMark(g, ...this.toScreen(0, halt.from), halt.k ?? 'end');
    }
    const [ax, ay] = this.toScreen(0, from);
    if (to) {
      const [bx, by] = this.toScreen(0, to);
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.lineWidth = guess ? 2 : 3.5;
      g.setLineDash(guess ? [7, 7] : []);
      g.strokeStyle = SKY;
      g.stroke();
      g.setLineDash([]);
      // 글은 선의 옆에, 화면 안에 놓는다
      const [mx, my] = [(Math.max(0, Math.min(this.vw, ax)) + Math.max(0, Math.min(this.vw, bx))) / 2, (Math.max(0, Math.min(this.vh, ay)) + Math.max(0, Math.min(this.vh, by))) / 2];
      const flat = Math.abs(by - ay) < Math.abs(bx - ax);
      this.bubble(g, long.toLocaleString('ko-KR'), flat ? mx : mx + 44, flat ? my - 26 : my);
      g.setTransform(d, 0, 0, d, 0, 0);
    }
    for (const [q, r] of [[lines.first!, 4], [from, 6]] as const) {
      const [x, y] = this.toScreen(0, q);
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2.5;
      g.strokeStyle = SKY;
      g.stroke();
    }
  }

  /* ---------- 원 ---------- */
  private ringDown(e: PointerEvent, p: { x: number; y: number }) {
    this.pad.close();
    this.rooms.close();
    this.unpick();
    // 적던 원은 놓고 새 원을 시작한다
    this.circle.start(this.nearWall(p).at);
    this.mark = null;
    this.ring = { pointer: e.pointerId, touch: e.pointerType === 'touch', from: p, moved: false, way: [1, 0] };
    this.letGo();
    this.drawLive();
  }
  /** 가운데에서 펜까지. 점에 달라붙으면 그 점을 지나는 원이다 */
  private ringTo(p: { x: number; y: number }, done: boolean) {
    const at = this.onPaper(p);
    const near = snapTo(at, this.reachOf(CATCH_PX), { ...this.around0(at), prev: this.circle.at! });
    const [x, y] = [near.at[0] - this.circle.at![0], near.at[1] - this.circle.at![1]];
    const l = Math.hypot(x, y);
    if (l) this.ring!.way = [x / l, y / l];
    if (near.k && !this.mark?.k) buzz('back');
    this.mark = near.k && !done ? near : null;
    this.circle.aim(near.at, !!near.k, done);
  }
  private ringMove(p: { x: number; y: number }) {
    const l = this.ring!;
    if (!l.moved && Math.hypot(p.x - l.from.x, p.y - l.from.y) < SLOP) return;
    l.moved = true;
    this.dwell(p);
    this.ringTo(p, false);
    this.drawLive();
  }
  private ringUp(e: PointerEvent) {
    const l = this.ring!;
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    // 끌지 않고 누르기만 한 것은 원이 아니다
    if (l.moved) {
      this.ringTo(this.at(e), true);
      buzz('drop');
    } else this.circle.drop();
    this.ringWay = l.way;
    this.ring = null;
    this.letGo();
    this.drawLive();
  }
  private dropRing() {
    if (!this.ring) return;
    this.ring = this.mark = null;
    this.circle.drop();
    this.drawLive();
  }
  /** 크기를 적는 동안 반지름을 그려 둘 쪽 */
  private ringWay: V = [1, 0];
  private drawRing(g: CanvasRenderingContext2D) {
    const { at, ring, asking } = this.circle;
    if (!at) return;
    const d = this.dpr;
    g.setTransform(d, 0, 0, d, 0, 0);
    const [x, y] = this.toScreen(0, at);
    g.strokeStyle = SKY;
    if (ring) {
      const way = this.ring?.way ?? this.ringWay;
      const [ex, ey] = this.toScreen(0, [at[0] + way[0] * ring.r, at[1] + way[1] * ring.r]);
      const back: V = this.o.dia ? [2 * x - ex, 2 * y - ey] : [x, y];
      g.beginPath();
      g.arc(x, y, Math.hypot(ex - x, ey - y), 0, 7);
      g.lineWidth = 3;
      g.stroke();
      g.beginPath();
      g.moveTo(...back);
      g.lineTo(ex, ey);
      g.lineWidth = 1.6;
      g.setLineDash([6, 5]);
      g.stroke();
      g.setLineDash([]);
      if (!asking) this.bubble(g, `${this.o.dia ? 'Ø' : 'R'} ${(this.circle.mm * (this.o.dia ? 2 : 1)).toLocaleString('ko-KR')}`, (x + ex) / 2, (y + ey) / 2 - 26);
      g.setTransform(d, 0, 0, d, 0, 0);
    }
    g.beginPath();
    g.arc(x, y, 5, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = SKY;
    g.stroke();
  }

  /* ---------- 문과 창 ---------- */
  /** 짚은 자리의 벽에 새로 놓을 문이나 창. from이 있으면 거기서부터 그은 만큼 */
  private lay(at: V, k: OpenKind, wall = hitWall(this.fieldNow().walls, at, this.reachOf(SEAT_PX)), from?: V): Stroke | null {
    const { walls, opens, dims } = this.fieldNow();
    const seat = wall && seatOn(wall, at, walls, opens, { k, long: this.sized ? this.o.wide[k] / MM : usual(k, dims), from });
    return seat && openStroke(k, seat);
  }
  private slideDown(e: PointerEvent, p: { x: number; y: number }, k: OpenKind) {
    const touch = e.pointerType === 'touch';
    const one = this.oneOpen;
    const on = one && this.grab(p, touch);
    this.ghost = null;
    const base = { pointer: e.pointerId, touch, from: p };
    if (one && on !== null) return this.slideFrom(base, one, on === 'a' || on === 'b' ? on : 'move', false);
    this.unpick();
    const at = this.onPaper(p);
    const hit = hitOpen(this.fieldNow().opens, at, this.reachOf(touch ? FINGER_PX : PEN_PX));
    if (hit) return this.slideFrom(base, hit.o, 'move', false);
    const wall = hitWall(this.fieldNow().walls, at, this.reachOf(SEAT_PX));
    this.slide = { ...base, how: 'new', k, o: null, wall, now: this.lay(at, k, wall), moved: false, held: false, keep: false };
    this.drawLive();
  }
  /** 이미 놓여 있는 것을 잡는다. 누르고 있으면 옮기거나 뒤집으려는 것이다. */
  private slideFrom(at: Pick<Slide, 'pointer' | 'touch' | 'from'>, o: OpenAt, how: Slide['how'], held: boolean) {
    const { walls } = this.fieldNow();
    const l: Slide = { ...at, how, k: o.s.o!.k, o, wall: walls.find((w) => cover(o.a, o.b, [w]) > 0.3) ?? null, now: held ? o.s : null, moved: false, held, keep: held || !!this.picked };
    this.slide = l;
    if (!held) l.timer = setTimeout(() => {
      if (this.slide !== l || l.moved) return;
      l.held = l.keep = true;
      l.now = o.s;
      buzz('lift');
      this.redraw();
      this.drawLive();
    }, LONG_MS);
    this.redraw();
    this.drawLive();
  }
  private slideMove(p: { x: number; y: number }) {
    const l = this.slide!;
    if (!l.moved && Math.hypot(p.x - l.from.x, p.y - l.from.y) < SLOP) return;
    l.moved = true;
    clearTimeout(l.timer);
    const at = this.onPaper(p);
    const from = this.onPaper(l.from);
    const { walls, opens } = this.fieldNow();
    if (l.how === 'new') l.now = l.wall ? this.lay(at, l.k, l.wall, from) : this.lay(at, l.k);
    else if (l.how !== 'move') {
      if (l.wall) l.now = reopen(l.o!.s, stretch(l.wall, l.o!, l.how, at, walls, opens));
    } else {
      const o = l.o!;
      // 문의 어디를 잡았든 잡은 데가 손끝을 따라온다
      const to: V = [at[0] + (o.a[0] + o.b[0]) / 2 - from[0], at[1] + (o.a[1] + o.b[1]) / 2 - from[1]];
      // 모서리 가까이에서 옆 벽으로 넘어가지 않게, 놓여 있던 벽에서 뚜렷이 멀어져야 다른 벽으로 간다
      const wall = l.wall && onWall(to, l.wall).d < this.reachOf(SEAT_PX) ? l.wall : hitWall(walls, to, this.reachOf(SLIDE_PX)) ?? l.wall;
      const seat = wall && seatOn(wall, to, walls, opens.filter((x) => x.s.id !== o.s.id), { k: l.k, long: dist(o.a, o.b), keep: { a: o.a, b: o.b, s: o.s.o!.s, w: wall.w } });
      if (seat) {
        l.now = reopen(o.s, seat);
        l.wall = wall;
      }
    }
    this.redraw();
    this.drawLive();
  }
  private slideUp(e: PointerEvent) {
    const l = this.slide!;
    clearTimeout(l.timer);
    this.slide = null;
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    if (!l.o) {
      if (l.now) this.swap(null, l.now);
      else this.hook.noWall();
    } else if (l.moved || l.held) {
      const to = l.moved ? l.now : cycle(l.o.s);
      if (to && to !== l.o.s) this.swap(l.o, to);
      if (l.keep) this.pickOne(l.o.s.id);
    } else {
      this.unpick();
      this.pad.tap([(l.o.a[0] + l.o.b[0]) / 2, (l.o.a[1] + l.o.b[1]) / 2], this.reachOf(4));
    }
    this.redraw();
    this.drawLive();
  }
  private dropSlide() {
    if (!this.slide) return;
    clearTimeout(this.slide.timer);
    this.slide = null;
    this.redraw();
    this.drawLive();
  }
  /** 문이나 창을 새로 놓거나 바꾼다. s는 첫 쪽의 좌표다. */
  private swap(o: OpenAt | null, s: Stroke) {
    const h = this.slots[0].ph;
    const page = Math.max(0, Math.floor(s.p[1] / h));
    const to = page ? place(s, 1, 0, -page * h) : s;
    const list = this.doc.pages[page] ?? [];
    const c: Change = o?.page === page ? [{ page, before: list, after: list.map((x) => (x.id === s.id ? to : x)) }]
      : [{ page, before: list, after: [...list, to] }, ...(o ? [{ page: o.page, before: this.doc.pages[o.page] ?? [], after: (this.doc.pages[o.page] ?? []).filter((x) => x.id !== s.id) }] : [])];
    this.commit(c);
    buzz('drop');
  }
  private pickOne(id: string) {
    const o = this.fieldNow().opens.find((x) => x.s.id === id);
    if (o) this.pick(o.page, new Map([[o.page, new Set([id])]]));
  }
  /** 문이나 창 하나만 골랐으면 그것 */
  private get oneOpen(): OpenAt | null {
    const l = this.strokes;
    return l.length === 1 && isOpen(l[0]) ? this.fieldNow().opens.find((o) => o.s.id === l[0].id) ?? null : null;
  }
  /** 고른 문의 경첩을 반대쪽으로 옮기거나, 벽 반대쪽으로 열리게 한다 */
  pickFlip(how: 'mirror' | 'turn') {
    this.change((s) => (isOpen(s) ? (how === 'mirror' ? mirror(s) : turn(s)) : s));
  }
  pickKind(k: OpenKind) {
    this.change((s) => (isOpen(s) ? reopen(s, { k }) : s));
  }
  /** 문이나 창의 너비(mm) */
  private wideOf(s: Stroke) {
    const { a, b } = openEnds(s);
    return Math.round(dist(a, b) * MM);
  }
  /** 그 너비로 다시 놓은 것. 옆의 모서리나 다른 문에 걸리면 거기까지만 넓어진다. */
  private widen(o: OpenAt, mm: number): Stroke | null {
    const { walls, opens } = this.fieldNow();
    const wall = walls.find((w) => cover(o.a, o.b, [w]) > 0.3);
    if (!this.sized || !wall || mm / MM < LEAST) return null;
    const seat = seatOn(wall, [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], walls, opens.filter((x) => x.s.id !== o.s.id), { k: o.s.o!.k, long: mm / MM, keep: { a: o.a, b: o.b, s: o.s.o!.s, w: wall.w } });
    return seat && reopen(o.s, seat);
  }
  /** 고른 문이나 창을 그 너비로 바꾼다. 적어 둔 너비가 있으면 함께 고친다. */
  pickWide(mm: number) {
    const o = this.oneOpen;
    if (!o) return;
    const { id } = o.s;
    const dim = this.fieldNow().dims.find((d) => sameSpan(d.s, o.a, o.b));
    if (dim) {
      this.pad.tap([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], this.reachOf(4));
      this.pad.enter(mm);
    } else {
      const to = this.widen(o, mm);
      if (to) this.swap(o, to);
    }
    this.pickOne(id);
  }
  /** 고른 문이나 창의 너비를 적는다 */
  pickWidth() {
    const o = this.oneOpen;
    if (!o) return;
    this.unpick();
    this.pad.tap([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], this.reachOf(4));
  }

  /* ---------- 블록 ---------- */
  /** 벽에 댈 쪽. 서랍에 적어 둔 것이 있으면 그것을 쓴다. */
  private backFor(y: Sym): Side {
    return this.hook.back(y.id) ?? backOf(y);
  }
  /** 종이 1이 몇 mm인지. 제도에서는 정해져 있고, 아니면 적은 치수로 어림한다. */
  private get scale() {
    return this.sized ? MM : paperScale(this.fieldNow().dims);
  }
  /** 새로 놓을 블록의 크기와 방향 */
  private fresh(it: SymItem): Frame {
    const { scale } = this;
    const { syms } = this.fieldNow();
    let same: SymAt | undefined;
    // 치수로 어림할 수 없으면 같은 블록을 마지막에 놓은 크기를 따른다
    if (!it.mm || !scale || it.free) for (const o of syms) if (o.s.y.id === it.id && (!same || o.s.at >= same.s.at)) same = o;
    const f = same && frameOf(same.s);
    const [w, h] = f ? [f.w, f.h] : sizeOf(it, scale, this.sized ? this.doc.per ?? PER : undefined);
    const way = this.way?.id === it.id ? this.way : null;
    const lap = lapOf(it);
    return { c: [0, 0], a: way?.a ?? 0, w, h, flip: way?.flip ?? false, ...(lap && { lap }) };
  }
  /** at에 놓일 자리. 벽이나 옆의 블록에 달라붙는다. */
  private seat(f: Frame, at: V, y: Sym, back: Side, but?: string): { f: Frame; stuck: string } {
    const { syms } = this.fieldNow();
    const near = Math.max(f.w, f.h) * 1.5 + 60;
    const others = syms.filter((o) => o.s.id !== but).map((o) => frameOf(o.s)).filter((o) => dist(o.c, at) < near + Math.max(o.w, o.h));
    const reach = this.reachOf(SYM_PX);
    const on = seatSym(f, at, back, this.wallsFor(f, at), others, reach, y.free);
    if (on.wall) return { f: on.f, stuck: `${on.wall.id}${on.tight ? '+' : ''}` };
    const by = besideSym(on.f, others, reach / 2);
    return by ? { f: by, stuck: '=' } : { f: on.f, stuck: '' };
  }
  private putDown(e: PointerEvent, p: { x: number; y: number }) {
    const touch = e.pointerType === 'touch';
    const base = { pointer: e.pointerId, touch, from: p };
    const at = this.onPaper(p);
    const hit = hitSym(this.fieldNow().syms, at, 0);
    const one = this.oneSym;
    let on = one && (this.grab(p, touch) as Hold | null);
    // 고른 블록에 바짝 붙은 다른 블록을 누른 것이면 그 블록이 먼저다
    if (on === 'in' && hit && hit.s.id !== one!.s.id && !inSym(frameOf(one!.s), at)) on = null;
    this.ghost = null;
    if (one && on !== null) return this.putFrom(base, one, on, false);
    const had = new Set(this.pickedSyms.map((o) => o.s.id));
    // 여럿을 골라 두었으면 함께 옮긴다
    if (!one && this.picked && this.grab(p, touch) !== null && (!hit || had.has(hit.s.id))) return this.loopDown(e, p);
    if (hit) return this.putFrom(base, hit, 'move', false);
    this.unpick();
    const it = this.symbol;
    if (!it || had.size > 1) {
      // 빈 곳을 누르면 서랍을 열고, 끌면 두른 것을 고른다. 여럿을 골라 둔 뒤면 고른 것만 놓는다.
      const page = this.pageAt(p);
      this.loop = { pointer: e.pointerId, from: p, slop: SLOP, k: 'draw', page, pts: [this.toPage(page, p)], ask: !it && had.size < 2 };
      return;
    }
    const f = this.fresh(it);
    const back = this.backFor(it);
    const y = symOf(it);
    const s = this.seat(f, at, y, back);
    this.laying = { ...base, how: 'new', o: null, y, base: f, back, corner: 0, way: [0, 0], now: [symStroke(y, s.f)], stuck: s.stuck, label: '', moved: false, held: false };
    this.drawLive();
  }
  /** 이미 놓여 있는 블록을 잡는다 */
  private putFrom(at: Pick<Put, 'pointer' | 'touch' | 'from'>, o: SymAt, on: Hold | 'move', held: boolean) {
    const f = frameOf(o.s);
    const lean = leans(f, this.wallsFor(f));
    const how = on === 'move' || on === 'in' ? 'move' : on === 'turn' ? 'turn' : typeof on === 'number' ? 'size' : 'row';
    const [dx, dy] = how === 'row' ? this.symHolds(o.s).rows.find((r) => r.on === on)!.d : [0, 0];
    const way: V = [Math.cos(f.a) * dx * f.w - Math.sin(f.a) * dy * f.h, Math.sin(f.a) * dx * f.w + Math.cos(f.a) * dy * f.h];
    this.laying = { ...at, how, o, y: o.s.y, base: f, back: lean?.side ?? this.backFor(o.s.y), corner: typeof on === 'number' ? on : 0, way, now: held ? [o.s] : [], stuck: lean ? lean.wall.id : '', label: '', moved: false, held };
    this.redraw();
    this.drawLive();
  }
  private putMove(p: { x: number; y: number }) {
    const l = this.laying!;
    if (!l.moved && Math.hypot(p.x - l.from.x, p.y - l.from.y) < (l.how === 'new' ? SLOP / 2 : SLOP)) return;
    l.moved = true;
    const [at, from] = [this.onPaper(p), this.onPaper(l.from)];
    const f = l.base;
    let stuck = '';
    if (l.how === 'row') {
      const { list, cols, rows } = rowOf(f, [at[0] - from[0], at[1] - from[1]], this.o.mirror);
      l.now = list.map((x) => symStroke(l.y, x, { c: l.o!.s.c }));
      l.label = !list.length ? '' : cols > 1 && rows > 1 ? `${cols} × ${rows} = ${cols * rows}개` : `${cols * rows}개`;
      stuck = l.label;
    } else {
      let to: Frame;
      if (l.how === 'turn') {
        const turn = Math.atan2(at[1] - f.c[1], at[0] - f.c[0]) - Math.atan2(from[1] - f.c[1], from[0] - f.c[0]);
        to = turned(f, f.a + turn, this.wallsFor(f));
        stuck = to.a.toFixed(3);
        // 캐드처럼 반시계 방향으로 잰 각도
        l.label = `${(360 - Math.round((to.a * 180) / Math.PI)) % 360}°`;
      } else if (l.how === 'size') {
        // 잡은 자리와 모서리의 차이만큼은 빼서, 손을 대자마자 크기가 튀지 않게 한다
        const c = corners(f)[l.corner];
        to = sized(f, l.corner, [c[0] + at[0] - from[0], c[1] + at[1] - from[1]], leans(f, this.wallsFor(f))?.side ?? null, !!l.y.free);
        const { scale } = this;
        const mm = (n: number) => (Math.round((n * scale!) / 10) * 10).toLocaleString();
        l.label = scale && (l.y.mm || l.y.free || this.sized) ? `${this.sized ? '' : '약 '}${mm(to.w)} × ${mm(to.h)}` : '';
      } else {
        // 블록의 어디를 잡았든 잡은 데가 손끝을 따라온다
        const s = this.seat(f, l.o ? [f.c[0] + at[0] - from[0], f.c[1] + at[1] - from[1]] : at, l.y, l.back, l.o?.s.id);
        to = s.f;
        stuck = s.stuck;
      }
      l.now = [l.o ? resit(l.o.s, to) : symStroke(l.y, to, { id: l.now[0].id })];
    }
    if (stuck && stuck !== l.stuck) buzz('back');
    l.stuck = stuck;
    this.redraw();
    this.drawLive();
  }
  private putDone(e: PointerEvent) {
    const l = this.laying!;
    this.laying = null;
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    const ids = l.now.map((s) => s.id);
    if (!l.o) {
      this.putSyms(l.now);
      // 하나를 놓고 나면 다음 것은 서랍에서 다시 고른다
      this.symbol = null;
      this.hook.placed(l.y.id);
      this.pickSyms(ids);
    } else if (l.how === 'row' && !l.moved) {
      // 화살표를 누르기만 하면 그쪽에 하나를 더 놓고, 그것을 골라 이어서 놓을 수 있게 한다
      const [f] = rowOf(l.base, l.way, this.o.mirror).list;
      const s = symStroke(l.y, f, { c: l.o.s.c });
      this.putSyms([s]);
      this.pickSyms([s.id]);
    } else if (l.moved && l.now.length) {
      this.putSyms(l.now);
      if (l.how === 'turn') this.keepWay(l.now[0]);
      this.pickSyms(l.how === 'row' ? [l.o.s.id, ...ids] : ids);
    } else this.pickAlso(l.o.s.id);
    this.redraw();
    this.drawLive();
  }
  /** 블록을 누르면 골라 둔 블록에 더하고, 여럿 가운데 하나를 다시 누르면 그것만 뺀다 */
  private pickAlso(id: string) {
    const had = this.pickedSyms.map((o) => o.s.id);
    this.pickSyms(!had.includes(id) ? [...had, id] : had.length > 1 ? had.filter((x) => x !== id) : had);
  }
  private dropPut() {
    if (!this.laying) return;
    this.laying = null;
    this.redraw();
    this.drawLive();
  }
  private keepWay(s: Stroke) {
    if (!isSym(s)) return;
    const f = frameOf(s);
    this.way = { id: s.y.id, a: f.a, flip: f.flip };
  }
  /** 블록들을 새로 놓거나 자리를 바꾼다. 좌표는 첫 쪽의 좌표이고, 되돌리기 한 번에 모두 돌아간다. */
  private putSyms(list: readonly Stroke[]) {
    const h = this.slots[0].ph;
    const next = new Map<number, Stroke[]>();
    const at = (i: number) => next.get(i) ?? next.set(i, [...(this.doc.pages[i] ?? [])]).get(i)!;
    if (!list.length) return;
    const had = new Map(this.fieldNow().syms.map((o) => [o.s.id, o.page]));
    for (const s of list) {
      const page = Math.max(0, Math.floor(s.p[1] / h));
      const to = page ? place(s, 1, 0, -page * h) : s;
      const was = had.get(s.id);
      if (was === page) {
        const l = at(page);
        l[l.findIndex((x) => x.id === s.id)] = to;
        continue;
      }
      if (was !== undefined) next.set(was, at(was).filter((x) => x.id !== s.id));
      at(page).push(to);
    }
    this.commit([...next].map(([page, after]) => ({ page, before: this.doc.pages[page] ?? [], after })));
    buzz('drop');
  }
  private pickSyms(ids: readonly string[]) {
    const by = new Map<number, Set<string>>();
    for (const [i, list] of Object.entries(this.doc.pages)) for (const s of list) if (ids.includes(s.id)) by.set(+i, (by.get(+i) ?? new Set()).add(s.id));
    this.unpick();
    if (by.size) this.pick([...by.keys()][0], by);
  }
  /** 고른 블록들. 첫 쪽의 좌표다. */
  private get pickedSyms(): SymAt[] {
    const ids = new Set(this.strokes.filter(isSym).map((s) => s.id));
    return ids.size ? this.fieldNow().syms.filter((o) => ids.has(o.s.id)) : [];
  }
  /** 블록 하나만 골랐으면 그것 */
  private get oneSym(): SymAt | null {
    return this.strokes.length === 1 ? this.pickedSyms[0] ?? null : null;
  }
  /** 고른 블록을 45도 돌리거나 좌우로 뒤집는다 */
  symTurn(how: 'turn' | 'flip') {
    const list = this.pickedSyms;
    if (!list.length) return;
    const { walls } = this.fieldNow();
    let to: Frame[];
    if (list.length > 1) to = together(list.map((o) => frameOf(o.s)), how);
    else if (how === 'flip') to = [flipped(frameOf(list[0].s), walls)];
    else {
      const r = spun(frameOf(list[0].s), walls);
      to = [r.f];
      if (r.back !== null) this.hook.turned(list[0].s.y.id, r.back);
    }
    const out = list.map((o, i) => resit(o.s, to[i]));
    this.putSyms(out);
    if (out.length === 1) this.keepWay(out[0]);
    this.pickSyms(out.map((s) => s.id));
  }
  /**
   * 블록을 적은 치수에 맞는 크기로 바꾼다. all이면 고른 것만이 아니라 종이의 블록 모두
   * @returns 바뀐 수와 아직 맞지 않는 다른 블록의 수. 어림할 치수가 없으면 null
   */
  symFit(all: boolean): { n: number; rest: number } | null {
    const { scale } = this;
    if (!scale) return null;
    const { syms, walls } = this.fieldNow();
    const ids = this.pickedSyms.map((o) => o.s.id);
    // 줄지어 놓은 것은 하나만 바꾸면 사이가 벌어지므로 맞붙은 것까지 함께 바꾼다
    const to = refit(syms, scale, walls, all ? undefined : new Set(ids));
    if (to.size) {
      this.putSyms(syms.filter((o) => to.has(o.s.id)).map((o) => resit(o.s, to.get(o.s.id)!)));
      this.pickSyms(ids);
    }
    return { n: to.size, rest: refit(this.fieldNow().syms, scale, walls).size };
  }
  /** 크기를 맞출 수 있는 블록이 종이에 있는지 */
  get anySym() {
    return this.paper && this.fieldNow().syms.some((o) => o.s.y.mm && !o.s.y.free);
  }
  /** 고른 그림을 블록의 모양으로. u는 긴 변이 종이에서 차지하는 길이, guess는 적은 치수로 어림한 실제 가로 길이(mm) */
  pickArt(): { art: Art; u: number; guess: number | null } | null {
    const [lines, fills, texts]: [number[][], number[][], ReturnType<typeof symTexts>] = [[], [], []];
    for (const s of this.strokes) {
      if (s.d || s.r || s.n || s.t !== 'pen') continue;
      if (s.x) {
        const [x0, y0, x1, y1] = boxOf(s);
        texts.push({ s: s.x.s, x: (x0 + x1) / 2, y: (y0 + y1) / 2, h: s.x.h, a: 0 });
        continue;
      }
      lines.push(...trails(s).map((t) => t.flatMap(([x, y]) => [x, y])));
      if (!isSym(s)) continue;
      fills.push(...symFills(s).map((t) => t.flat()));
      texts.push(...symTexts(s));
    }
    const made = artOf(lines, fills, texts);
    if (!made) return null;
    const { scale } = this;
    return { art: made.art, u: +(SIZE / made.k).toFixed(1), guess: scale && Math.round((made.art.w / made.k) * scale / 10) * 10 };
  }

  /** 블록을 두른 네모와 손잡이가 놓이는 화면의 자리. rows는 그쪽으로 늘어놓는 손잡이이고 d는 블록에서 본 쪽이다. */
  private symHolds(o: Stroke & { y: Sym }): { box: [V, V, V, V]; turn: V; turnFrom: V; rows: { on: Hold; d: V; at: V; from: V; a: number }[] } {
    const f = frameOf(o);
    const { s } = this.slots[0];
    const k = s * this.v.k;
    const [w, h] = [Math.max(HOLD_BOX, f.w * k + 14), Math.max(HOLD_BOX, f.h * k + 14)];
    const c = this.toScreen(0, f.c);
    const [u, v] = [Math.cos(f.a), Math.sin(f.a)];
    const at = (x: number, y: number): V => [c[0] + u * x - v * y, c[1] + v * x + u * y];
    // 벽에 붙은 블록은 벽 쪽으로 늘어놓지 않고, 돌리는 손잡이도 벽의 반대쪽 모서리에 둔다
    const lean = leans(f, this.wallsFor(f));
    const back = lean?.side ?? this.backFor(o.y);
    const out: V = [[0, 1], [f.flip ? 1 : -1, 0], [0, -1], [f.flip ? -1 : 1, 0]][back] as V;
    const side: V = [out[1], -out[0]];
    const corner: V = [out[0] + side[0], out[1] + side[1]];
    const far = (d: V, more = 0): V => at(d[0] * (w / 2 + more), d[1] * (h / 2 + more));
    const ways: V[] = [side, [-side[0], -side[1]], out, ...(lean ? [] : [[-out[0], -out[1]] as V])];
    return {
      box: CORNER.map(([x, y]) => at((x * w) / 2, (y * h) / 2)) as [V, V, V, V],
      turn: far(corner, HOLD_OUT * 0.86), turnFrom: far(corner),
      rows: ways.map((d, i) => ({ on: `row${i}` as Hold, d, at: far(d, HOLD_OUT), from: far(d), a: f.a + Math.atan2(d[1], d[0]) }))
    };
  }
  private grabSym(o: SymAt, p: { x: number; y: number }, touch: boolean): Hold | null {
    const h = this.symHolds(o.s);
    const near = touch ? GRIP_TOUCH : GRIP + 6;
    const by = ([x, y]: V) => Math.hypot(x - p.x, y - p.y);
    const all: [Hold, number][] = [...h.box.map((q, i): [Hold, number] => [i, by(q)]), ['turn', by(h.turn)], ...h.rows.map((r): [Hold, number] => [r.on, by(r.at)])];
    const [on, d] = all.sort((a, b) => a[1] - b[1])[0];
    if (d <= near) return on;
    return inSym(frameOf(o.s), this.onPaper(p), this.reachOf(7)) ? 'in' : null;
  }
  private drawSymHolds(g: CanvasRenderingContext2D, o: Stroke & { y: Sym }, line: (path: () => void) => void) {
    const h = this.symHolds(o);
    const path = (...l: V[]) => l.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    line(() => { path(...h.box); g.closePath(); });
    if (this.laying) return;
    line(() => { path(h.turnFrom, h.turn); for (const r of h.rows) path(r.from, r.at); });
    const dot = ([x, y]: V, r: number, fill: string) => {
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fillStyle = fill;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = fill === BLUE ? '#fff' : BLUE;
      g.stroke();
    };
    for (const q of h.box) dot(q, 6, '#fff');
    // 돌리는 손잡이에는 도는 화살표, 줄 손잡이에는 바깥쪽 화살표를 그린다
    dot(h.turn, 12, BLUE);
    for (const r of h.rows) dot(r.at, 12, BLUE);
    g.strokeStyle = g.fillStyle = '#fff';
    g.lineWidth = 1.8;
    const [tx, ty] = h.turn;
    g.beginPath();
    g.arc(tx, ty, 5, -0.5, 4.2);
    g.stroke();
    g.beginPath();
    path([tx + 1.4, ty - 5.2], [tx + 7.4, ty - 5.4], [tx + 4.8, ty + 0.4]);
    g.fill();
    for (const r of h.rows) arrow(g, r.at, r.a);
  }

  /* ---------- 거리를 정해 복사하기 ---------- */
  /** 고른 것을 얼마나 떨어뜨려 복사할지 묻는다. 고른 것이 없으면 false */
  twinAsk(): boolean {
    if (!this.picked) return false;
    this.pad.close();
    this.twin = { all: null, ways: waysOf(this.sheetStrokes), on: null, way: null };
    this.hook.twin('ask');
    this.drawLive();
    return true;
  }
  /** 거리를 정하고, 복사할 쪽을 누르기를 기다린다. mm는 마주 보는 변 사이의 빈 거리다. */
  twinAim(mm: number) {
    const t = this.twin;
    if (!t) return;
    const list = this.sheetStrokes;
    const all = t.ways.map((d) => twinOf(list, d, mm / MM, mm, this.dimStyle));
    if (all.some((x) => !x)) return this.twinStop();
    t.all = all as Twin[];
    this.hook.twin('aim');
    this.drawLive();
  }
  twinStop() {
    if (!this.twin) return;
    this.twin = null;
    this.hook.twin(null);
    this.redraw();
    this.drawLive();
  }
  /** 고른 획들. 첫 쪽의 좌표다. */
  private get sheetStrokes(): Stroke[] {
    const dy = (this.picked?.page ?? 0) * this.slots[0].ph;
    return dy ? this.strokes.map((s) => place(s, 1, 0, dy)) : this.strokes;
  }
  /** 고른 것의 가운데에서 보아 펜이 있는 쪽 */
  private twinMove(p: { x: number; y: number }) {
    const t = this.twin!;
    const [a, b] = this.pickScreen();
    const [x, y] = [p.x - (a[0] + b[0]) / 2, p.y - (a[1] + b[1]) / 2];
    const by = t.ways.map((d) => d[0] * x + d[1] * y);
    const way = Math.hypot(x, y) < SLOP ? null : by.indexOf(Math.max(...by));
    if (way !== t.way && way !== null && t.on) buzz('back');
    t.way = way;
    this.drawLive();
  }
  private twinUp(e: PointerEvent) {
    const t = this.twin!;
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    t.on = null;
    if (e.type !== 'pointerup' || t.way === null) {
      t.way = null;
      return this.drawLive();
    }
    const { list, dim } = t.all![t.way];
    this.putSyms([...list, ...(dim ? [dim] : [])]);
    this.pickSyms(list.map((s) => s.id));
    this.redraw();
    this.drawLive();
  }
  /** 고른 것의 네 쪽에 복사할 쪽을 고르는 화살표를 둔다 */
  private drawTwin(g: CanvasRenderingContext2D) {
    const t = this.twin;
    if (!t?.all) return;
    t.all.forEach(({ edge }, i) => {
      const [x, y] = this.toScreen(0, edge);
      const [u, v] = t.ways[i];
      const on = t.way === i;
      const at: V = [Math.min(this.vw - 30, Math.max(30, x + u * 40)), Math.min(this.vh - 30, Math.max(30, y + v * 40))];
      g.beginPath();
      g.arc(at[0], at[1], 21, 0, 7);
      g.fillStyle = on ? BLUE : 'rgb(255 255 255 / 0.94)';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = on ? '#fff' : BLUE;
      g.stroke();
      g.strokeStyle = on ? '#fff' : BLUE;
      g.lineWidth = 2.6;
      arrow(g, at, Math.atan2(v, u), 1.7);
    });
  }

  /** 누른 자리에 방 이름을 적는다. 이미 적은 이름을 누르면 고친다. */
  private putUp(e: PointerEvent) {
    const { from } = this.naming!;
    const p = this.at(e);
    this.naming = null;
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    if (e.type !== 'pointerup' || Math.hypot(p.x - from.x, p.y - from.y) > SLOP * 2) return;
    const at = this.onPaper(from);
    this.rooms.start(at, this.tagAt(at));
  }

  /** 재고 있는 벽, 끌고 있는 치수선, 달라붙을 자리 */
  private drawDim(g: CanvasRenderingContext2D) {
    if (!this.paper) return;
    const d = this.dpr;
    const line = (a: V, b: V, w: number, c: string) => {
      g.setTransform(d, 0, 0, d, 0, 0);
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(...this.toScreen(0, a));
      g.lineTo(...this.toScreen(0, b));
      g.lineWidth = w;
      g.strokeStyle = c;
      g.stroke();
    };
    const t = this.pad.span;
    if (t) line(t.a, t.b, 11, 'rgb(10 124 255 / 0.32)');
    const spot = this.rooms.spot;
    if (spot) {
      // 적힌 글을 두르고, 아직 없으면 놓일 자리를 보인다
      const own = fieldOf(this.shown(), this.slots[0].ph).rooms.find((o) => o.s.id === this.rooms.id);
      const f = this.sized ? this.look!.px : 1;
      const b = own ? boxOf(this.as(own.s) ?? own.s) : [spot[0] - 34 * f, spot[1] - 14 * f, spot[0] + 34 * f, spot[1] + 14 * f];
      const [x0, y0] = this.toScreen(0, [b[0], b[1]]);
      const [x1, y1] = this.toScreen(0, [b[2], b[3]]);
      g.setTransform(d, 0, 0, d, 0, 0);
      g.beginPath();
      g.roundRect(x0 - 7, y0 - 5, x1 - x0 + 14, y1 - y0 + 10, 8);
      g.fillStyle = 'rgb(10 124 255 / 0.1)';
      g.fill();
      g.setLineDash([6, 5]);
      g.lineWidth = 1.6;
      g.strokeStyle = BLUE;
      g.stroke();
      g.setLineDash([]);
    }
    this.drawRule(g);
    this.drawRing(g);
    const one = this.lift?.now ?? this.slide?.now ?? this.ghost;
    const twin = this.twin?.all && this.twin.way !== null ? this.twin.all[this.twin.way] : null;
    const all = this.laying?.now ?? (one ? [one] : twin ? [...twin.list, ...(twin.dim ? [twin.dim] : [])] : []);
    if (all.length) {
      const { s, y } = this.slots[0];
      const K = s * this.v.k * d;
      g.setTransform(K, 0, 0, K, -this.v.x * this.v.k * d, (y - this.v.y) * this.v.k * d);
      if (one && one === this.ghost && !this.laying) g.globalAlpha = 0.6;
      paintInk(g, all.map((now) => ({ ...now, c: BLUE })), undefined, { look: this.look, keep: this.lift?.s.id });
      g.globalAlpha = 1;
    }
    if (this.sized && this.slide?.now && this.slide.how !== 'move') {
      // 끌어서 넓히는 동안의 너비
      const { a, b } = openEnds(this.slide.now);
      const [x, y] = this.toScreen(0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      this.bubble(g, this.wideOf(this.slide.now).toLocaleString('ko-KR'), x, y - 44);
    }
    if (this.laying?.label) {
      const f = frameOf(this.laying.how === 'row' ? this.laying.now[this.laying.now.length - 1] : this.laying.now[0]);
      const top = Math.min(...corners(f).map((c) => this.toScreen(0, c)[1]));
      const [x] = this.toScreen(0, f.c);
      this.bubble(g, this.laying.label, x, top - 26);
    }
    const l = this.ends;
    if (l?.to) {
      line(l.a, l.to, 5, 'rgb(255 255 255 / 0.8)');
      line(l.a, l.to, 2, BLUE);
      catchMark(g, ...this.toScreen(0, l.a), 'end');
    }
    this.drawCut(g);
    this.drawSurvey(g);
    g.setTransform(d, 0, 0, d, 0, 0);
    // 잡아 둔 점에는 AutoCAD처럼 작은 십자를 둔다
    for (const { at } of this.kept) {
      const [x, y] = this.toScreen(0, at);
      g.beginPath();
      g.moveTo(x - 6, y);
      g.lineTo(x + 6, y);
      g.moveTo(x, y - 6);
      g.lineTo(x, y + 6);
      for (const [w, c] of [[4, 'rgb(0 0 0 / 0.55)'], [2, SKY]] as const) { g.lineWidth = w; g.strokeStyle = c; g.stroke(); }
    }
    if (this.mark?.rays?.length) this.drawRays(g, this.mark.rays);
    if (this.mark?.k) catchMark(g, ...this.toScreen(0, this.mark.at), this.mark.k);
  }
  /** 잡아 둔 점에서 따라온 자리까지의 점선 */
  private drawRays(g: CanvasRenderingContext2D, rays: readonly Ray[]) {
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.beginPath();
    for (const { from, to } of rays) {
      g.moveTo(...this.toScreen(0, from));
      g.lineTo(...this.toScreen(0, to));
    }
    g.setLineDash([3, 5]);
    g.lineWidth = 1.6;
    g.strokeStyle = SKY;
    g.stroke();
    g.setLineDash([]);
  }

  /* ---------- Trim, Extend, Fillet ---------- */
  /** 그 자리들을 누르거나 지나갔을 때의 결과. 할 것이 없거나 할 수 없으면 null이고, 떼었을 때(say)는 까닭을 알린다. */
  private tryCut(spots: readonly V[], px: number, say = false): Cut | null {
    const [pages, h, r] = [this.doc.pages, this.slots[0].ph, this.reachOf(px)];
    const t = this.o.tool;
    if (t === 'fillet') {
      const w = this.leg && hitWall(this.fieldNow().walls, spots[spots.length - 1], r);
      if (!w) return null;
      const c = fillet(pages, h, this.leg!, { w, p: spots[spots.length - 1] }, this.o.round / MM, this.o.roundOnly);
      if ('why' in c) { if (say) this.hook.say(c.why); return null; }
      return c;
    }
    const c = sweep(t as 'trim' | 'extend', pages, h, spots, r, this.o.cut);
    if (c && 'why' in c) { if (say) this.hook.say(c.why); return null; }
    return c;
  }
  private cutAt(spots: readonly V[], px: number) {
    this.shut();
    this.unpick();
    let c: Cut | null = null;
    if (this.o.tool === 'fillet' && !this.leg) {
      const p = spots[spots.length - 1];
      const w = hitWall(this.fieldNow().walls, p, this.reachOf(px));
      this.leg = w && { w, p };
      if (w) buzz('back');
    } else {
      c = this.tryCut(spots, px, true);
      if (c) {
        this.commit([...c.draft].map(([page, after]) => ({ page, before: this.doc.pages[page] ?? [], after })));
        buzz('drop');
      } else if (this.leg && !hitWall(this.fieldNow().walls, spots[spots.length - 1], this.reachOf(px))) this.leg = null;
    }
    this.cut = null;
    this.hook.cut(!!this.leg, !!c);
    this.drawLive();
  }
  private snipDown(e: PointerEvent, p: { x: number; y: number }) {
    const at = this.onPaper(p);
    this.snip = { pointer: e.pointerId, touch: e.pointerType === 'touch', from: p, last: at, spots: [at], drawn: false };
    this.cut = this.tryCut([at], PEN_PX);
    this.drawLive();
  }
  /** 그으면 지나간 벽을 모두 자르거나 늘인다 */
  private snipMove(p: { x: number; y: number }) {
    const l = this.snip!;
    if (!l.drawn && Math.hypot(p.x - l.from.x, p.y - l.from.y) < SLOP) return;
    l.drawn = true;
    const at = this.onPaper(p);
    if (this.o.tool === 'fillet') l.spots = [at];
    else l.spots.push(...crossings(l.last, at, this.fieldNow().walls));
    l.last = at;
    this.cut = this.tryCut(l.spots, PEN_PX);
    this.drawLive();
  }
  private snipUp(e: PointerEvent) {
    const l = this.snip!;
    this.snip = null;
    this.touches.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penAt = performance.now();
    this.cutAt(l.spots, l.touch ? FINGER_PX : PEN_PX);
  }
  private dropSurvey() {
    if (!this.surveying) return;
    this.surveying = this.mark = null;
    this.survey.drop();
  }
  /** 재고 있는 선과 둘레. 뺄 곳은 빨갛다. */
  private drawSurvey(g: CanvasRenderingContext2D) {
    const { survey } = this;
    if (!survey.k) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const path = (v: readonly V[], close: boolean) => {
      g.beginPath();
      v.forEach((q, i) => (i ? g.lineTo(...this.toScreen(0, q)) : g.moveTo(...this.toScreen(0, q))));
      if (close) g.closePath();
    };
    const dots = (v: readonly V[], c: string) => {
      for (const q of v) {
        g.beginPath();
        g.arc(...this.toScreen(0, q), 4.5, 0, 7);
        g.fillStyle = '#fff';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = c;
        g.stroke();
      }
    };
    if (survey.k === 'dist') {
      const [a, b = survey.next] = survey.ends;
      if (!a) return;
      if (b) {
        path([a, b], false);
        g.lineWidth = 3;
        g.setLineDash(survey.ends.length > 1 ? [] : [7, 7]);
        g.strokeStyle = SKY;
        g.stroke();
        g.setLineDash([]);
        const [[ax, ay], [bx, by]] = [this.toScreen(0, a), this.toScreen(0, b)];
        const flat = Math.abs(by - ay) < Math.abs(bx - ax);
        this.bubble(g, inMm(a, b).toLocaleString('ko-KR'), (ax + bx) / 2 + (flat ? 0 : 44), (ay + by) / 2 - (flat ? 26 : 0));
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      }
      return dots(survey.ends, SKY);
    }
    const rings = survey.rings;
    rings.forEach(({ p, out }) => {
      const c = out ? RED : SKY;
      path(p, true);
      g.globalAlpha = 0.2;
      g.fillStyle = c;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = 2.5;
      g.strokeStyle = c;
      g.stroke();
      // 모서리를 끌어 고칠 수 있다. 동그라미처럼 점이 많은 것은 점을 보이지 않는다.
      if (p !== survey.path && p.length < 25) dots(p, c);
    });
    if (rings.length === survey.loops.length && survey.open.length) {
      path([...survey.open, ...(survey.next ? [survey.next] : [])], false);
      g.lineWidth = 2.5;
      g.strokeStyle = survey.excluding ? RED : SKY;
      g.stroke();
      dots(survey.open, survey.excluding ? RED : SKY);
    }
  }
  private dropSnip() {
    if (!this.snip) return;
    this.snip = this.cut = null;
    this.drawLive();
  }
  /** 잘려 나갈 선은 빨갛게, 새로 이어질 선은 파랗게 미리 보인다 */
  private drawCut(g: CanvasRenderingContext2D) {
    if (!this.cut && !this.leg) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.lineCap = 'round';
    const path = (v: readonly V[], w: number, c: string, dash: number[] = []) => {
      g.beginPath();
      v.forEach((q, i) => (i ? g.lineTo(...this.toScreen(0, q)) : g.moveTo(...this.toScreen(0, q))));
      g.setLineDash(dash);
      g.lineWidth = w;
      g.strokeStyle = c;
      g.stroke();
      g.setLineDash([]);
    };
    if (this.leg) path([this.leg.w.a, this.leg.w.b], 11, 'rgb(74 168 255 / 0.4)');
    for (const { a, b } of this.cut?.gone ?? []) { path([a, b], 7, 'rgb(20 22 24 / 0.85)'); path([a, b], 3.5, RED, [2, 8]); }
    for (const v of this.cut?.more ?? []) path(v, 3.5, SKY, [2, 8]);
  }

  /** 끄는 동안 개수나 크기를 알리는 글 */
  private bubble(g: CanvasRenderingContext2D, text: string, x: number, y: number) {
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.font = '600 15px sans-serif';
    const w = g.measureText(text).width + 22;
    const cx = Math.min(Math.max(x, w / 2 + 6), this.vw - w / 2 - 6);
    const cy = Math.max(20, y);
    g.beginPath();
    g.roundRect(cx - w / 2, cy - 15, w, 30, 15);
    g.fillStyle = BLUE;
    g.fill();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, cx, cy + 1);
    g.textAlign = 'start';
    g.textBaseline = 'alphabetic';
  }

  /* ---------- 올가미 ---------- */
  /** 옮기는 동안 원래 자리에는 그리지 않을 획 */
  private moving(page: number): ReadonlySet<string> | undefined {
    if (this.lift?.now && this.lift.page === page) return new Set([this.lift.s.id]);
    if (this.slide?.now && this.slide.o?.page === page) return new Set([this.slide.o.s.id]);
    if (this.laying?.now.length && this.laying.how !== 'row' && this.laying.o?.page === page) return new Set([this.laying.o.s.id]);
    const q = this.picked;
    return q && (q.k !== 1 || q.dx || q.dy) ? q.ids.get(page) : undefined;
  }
  /** 고른 획과, 그 획이 든 쪽이 기준 쪽보다 얼마나 아래인지 */
  private chosen(): { page: number; dy: number; s: Stroke }[] {
    const q = this.picked;
    if (!q) return [];
    const h = this.slots[q.page].ph;
    return [...q.ids].flatMap(([page, ids]) => (this.doc.pages[page] ?? []).filter((s) => ids.has(s.id)).map((s) => ({ page, dy: (page - q.page) * h, s })));
  }
  /** 고른 획을 기준 쪽의 좌표로 */
  get strokes(): Stroke[] {
    return this.picked?.list ?? [];
  }
  private pick(page: number, ids: Map<number, Set<string>>) {
    this.held = null;
    this.twinStop();
    if (this.paper) {
      // 벽에 적은 치수는 벽을 따라다닌다
      const all = new Set([...ids.values()].flatMap((x) => [...x]));
      for (const d of dimsOf(this.fieldNow(), all)) ids.set(d.page, (ids.get(d.page) ?? new Set()).add(d.s.id));
    }
    this.picked = { page, ids, list: [], box: [0, 0, 0, 0], k: 1, dx: 0, dy: 0 };
    const l = (this.picked.list = this.chosen().map(({ s, dy }) => (dy ? place(s, 1, 0, dy) : s)));
    if (!l.length) this.picked = null;
    else {
      // 굵기의 세 배로 넉넉히 잡은 여유를 줄여 획에 가깝게 두른다
      this.picked.box = l.map((own): Box => { const s = this.as(own) ?? own; const b = boxOf(s); const r = s.x ? 0 : s.w * 2; return [b[0] + r, b[1] + r, b[2] - r, b[3] - r]; })
        .reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
    }
    this.pickChanged();
  }
  private pickChanged() {
    const l = this.strokes;
    const info: PickInfo = { count: l.length, words: l.some((s) => s.t === 'pen' && !s.g && !s.x), linked: this.held?.all ?? null, dim: l.length === 1 && !!l[0].d, open: l.length === 1 && isOpen(l[0]) ? l[0].o.k : null, wide: this.sized && l.length === 1 && isOpen(l[0]) ? this.wideOf(l[0]) : null,
      syms: l.length && l.every(isSym) ? l.length : 0, fit: l.some((s) => isSym(s) && !!s.y.mm && !s.y.free), art: this.paper && l.some((s) => !s.d && !s.r && !s.n && s.t === 'pen')
    };
    const key = JSON.stringify(info);
    if (key !== this.lastPick) this.hook.pick(info);
    this.lastPick = key;
    this.redraw();
    this.drawLive();
  }
  unpick() {
    if (!this.picked && !this.loop) return;
    this.twinStop();
    this.picked = this.loop = this.held = null;
    if (this.carrying) this.carryNext(false);
    this.pickChanged();
  }
  private pickBox(): Box {
    const { box: b, k, dx, dy } = this.picked!;
    return [b[0] * k + dx, b[1] * k + dy, b[2] * k + dx, b[3] * k + dy];
  }
  /** 도면에서 잰 치수는 늘리면 값이 틀리므로 크기를 바꾸지 않는다. 손으로 적은 치수는 그림과 상관없는 값이다. */
  private get sizable() {
    return !this.strokes.some((s) => s.n && !s.d) && !this.strokes.every((s) => s.d) && !(this.strokes.length === 1 && isOpen(this.strokes[0]));
  }
  /** 고른 것의 화면 자리. 가는 획도 잡을 수 있게 조금 넓힌다. */
  private pickScreen(): [V, V] {
    const [x0, y0, x1, y1] = this.pickBox();
    const a = this.toScreen(this.picked!.page, [x0, y0]);
    const b = this.toScreen(this.picked!.page, [x1, y1]);
    return [[a[0] - 8, a[1] - 8], [b[0] + 8, b[1] + 8]];
  }
  /** 닿은 자리가 모서리면 그 모서리의 번호, 문이나 창의 한쪽 끝이면 'a'나 'b', 안쪽이면 'in', 밖이면 null */
  private grab(p: { x: number; y: number }, touch: boolean): Hold | 'a' | 'b' | null {
    if (!this.picked) return null;
    const sym = this.oneSym;
    if (sym) return this.grabSym(sym, p, touch);
    const [a, b] = this.pickScreen();
    const near = touch ? GRIP_TOUCH : GRIP + 4;
    const one = this.oneOpen;
    if (one) {
      const [x, y] = [this.toScreen(0, one.a), this.toScreen(0, one.b)];
      // 좁은 문에서는 가운데를 잡아 옮길 데를 남긴다
      const r = Math.min(near, Math.hypot(x[0] - y[0], x[1] - y[1]) * 0.33);
      for (const [end, at] of [['a', x], ['b', y]] as const) if (Math.hypot(at[0] - p.x, at[1] - p.y) <= r) return end;
    }
    if (this.sizable) {
      const i = ([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]] as V[]).findIndex(([x, y]) => Math.hypot(x - p.x, y - p.y) <= near);
      if (i >= 0) return i;
    }
    return p.x >= a[0] && p.x <= b[0] && p.y >= a[1] && p.y <= b[1] ? 'in' : null;
  }
  private loopDown(e: PointerEvent, p: { x: number; y: number }) {
    const on = this.carrying ? 'in' : this.grab(p, e.pointerType === 'touch');
    if (this.carrying) this.carryNext(false);
    const base = { pointer: e.pointerId, from: p, slop: e.pointerType === 'touch' || this.pickedSyms.length ? SLOP : 0 };
    const one = this.oneOpen;
    const sym = this.oneSym;
    if (sym && on !== null) return this.putFrom({ pointer: e.pointerId, touch: e.pointerType === 'touch', from: p }, sym, on as Hold, false);
    if (one && on !== null) return this.slideFrom({ pointer: e.pointerId, touch: e.pointerType === 'touch', from: p }, one, on === 'a' || on === 'b' ? on : 'move', false);
    if (on === null) {
      this.unpick();
      const page = this.pageAt(p);
      this.loop = { ...base, k: 'draw', page, pts: [this.toPage(page, p)] };
    } else if (on === 'in') this.loop = { ...base, k: 'move', at: this.free(this.picked!.page, p) };
    else {
      const b = this.picked!.box;
      const fixed: V = [on === 0 || on === 3 ? b[2] : b[0], on === 0 || on === 1 ? b[3] : b[1]];
      this.loop = { ...base, k: 'size', fixed, span: Math.hypot(b[2] - b[0], b[3] - b[1]) };
    }
    this.drawLive();
  }
  /** 쪽 밖으로도 나가는 쪽 좌표 */
  private free(page: number, p: { x: number; y: number }): V {
    const s = this.slots[page];
    return [(this.v.x + p.x / this.v.k) / s.s, (this.v.y + p.y / this.v.k - s.y) / s.s];
  }
  private loopMove(p: { x: number; y: number }) {
    const l = this.loop!;
    const q = this.picked;
    if (l.slop && Math.hypot(p.x - l.from.x, p.y - l.from.y) < l.slop) return;
    if (l.slop) {
      l.slop = 0;
      if (l.k === 'move' && q) l.at = this.free(q.page, p);
    }
    if (l.k === 'draw') l.pts.push(this.toPage(l.page, p));
    else if (q) {
      const at = this.free(q.page, p);
      const { pw, ph } = this.slots[q.page];
      const b = q.box;
      if (l.k === 'move' && this.paper) [q.dx, q.dy] = [at[0] - l.at[0], at[1] - l.at[1]];
      else if (l.k === 'move') {
        // 가운데가 종이를 벗어나지 않게 한다
        const [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
        q.dx = Math.min(Math.max(cx + at[0] - l.at[0], 0), pw) - cx;
        q.dy = Math.min(Math.max(cy + at[1] - l.at[1], 0), ph) - cy;
      } else if (l.span) {
        const far: V = [l.fixed[0] === b[0] ? b[2] : b[0], l.fixed[1] === b[1] ? b[3] : b[1]];
        // 대각선 쪽으로 얼마나 끌었는지로 크기를 정한다
        const dot = (at[0] - l.fixed[0]) * (far[0] - l.fixed[0]) + (at[1] - l.fixed[1]) * (far[1] - l.fixed[1]);
        q.k = Math.min(12, Math.max(0.15, dot / l.span ** 2));
        q.dx = l.fixed[0] * (1 - q.k);
        q.dy = l.fixed[1] * (1 - q.k);
      }
      this.redraw();
    }
    this.drawLive();
  }
  private loopUp(e: PointerEvent) {
    const l = this.loop!;
    const p = this.at(e);
    this.loop = null;
    if (l.k === 'draw') {
      const ids = new Map<number, Set<string>>();
      const ys = l.pts.map((q) => q[1]);
      if (Math.hypot(p.x - l.from.x, p.y - l.from.y) > 6 || l.pts.length > 6)
        for (const [i, dy] of this.around(l.page, Math.min(...ys), Math.max(...ys))) {
          const poly = l.pts.map(([x, y]) => [x, y - dy]);
          const got = this.doc.pages[i].filter((own) => { const s = this.as(own); return s && enclosed(s, poly); });
          if (got.length) ids.set(i, new Set(got.map((s) => s.id)));
        }
      if (!ids.size && l.pts.length > 6) {
        const { list, f } = this.others(l.page);
        const poly = l.pts.map(([x, y]) => [x * f, y * f]);
        if (list.some((s) => enclosed(s, poly))) this.hook.other(this.on ? 'note' : 'plan');
      }
      this.pick(l.page, ids);
      if (this.choosing && !this.picked && l.pts.length < 7 && e.type === 'pointerup') {
        this.hold(l.from, null);
        if (this.held) this.pickLinked(false);
      }
      if (l.ask && l.pts.length < 2 && e.type === 'pointerup') this.hook.noSym();
      return;
    }
    const q = this.picked;
    if (!q) return;
    const { k, dx, dy } = q;
    if (k === 1 && !dx && !dy) {
      // 여럿을 골라 둔 데를 끌지 않고 누르면 그 블록을 더하거나 뺀다
      const hit = l.k === 'move' && this.pickedSyms.length ? hitSym(this.fieldNow().syms, this.onPaper(l.from), 0) : null;
      if (hit && e.type === 'pointerup') this.pickAlso(hit.s.id);
      return this.drawLive();
    }
    // 제도의 반듯한 선은 늘려도 굵어지지 않는다
    this.change((s) => (this.sized && s.g ? { ...place(s, k, dx, dy), w: s.w } : place(s, k, dx, dy)));
  }
  private dropLoop() {
    if (!this.loop) return;
    this.loop = null;
    if (this.picked) Object.assign(this.picked, { k: 1, dx: 0, dy: 0 });
    this.redraw();
    this.drawLive();
  }
  /** 고른 획을 바꾼다. f는 기준 쪽의 좌표로 받은 획을 바꿔 돌려준다. null이면 지운다. */
  private change(f: (s: Stroke) => Stroke | null, more: Stroke[] = []) {
    const q = this.picked;
    if (!q) return;
    const h = this.slots[q.page].ph;
    const next = new Map<number, Stroke[]>();
    const at = (i: number) => next.get(i) ?? next.set(i, [...(this.doc.pages[i] ?? [])]).get(i)!;
    const ids = new Map<number, Set<string>>();
    const mark = (i: number, id: string) => ids.set(i, (ids.get(i) ?? new Set()).add(id));
    /** 기준 쪽의 좌표로 된 획이 시작하는 쪽 */
    const home = (s: Stroke) => (this.paper ? Math.max(0, q.page + Math.floor(s.p[1] / h)) : q.page);
    const settle = (s: Stroke, i: number) => (i === q.page ? s : place(s, 1, 0, (q.page - i) * h));
    for (const { page, dy, s } of this.chosen()) {
      const list = at(page);
      const j = list.findIndex((x) => x.id === s.id);
      const out = f(dy ? place(s, 1, 0, dy) : s);
      const to = out ? home(out) : page;
      // 같은 쪽에 남으면 겹친 차례를 지킨다
      if (out && to === page) list[j] = settle(out, to);
      else {
        list.splice(j, 1);
        if (out) at(to).push(settle(out, to));
      }
      if (out) mark(to, out.id);
    }
    if (more.length) ids.clear();
    for (const s of more) {
      const to = home(s);
      at(to).push(settle(s, to));
      mark(to, s.id);
    }
    // 새로 고르기 전에 옮기던 값을 비워야 옮긴 자리에 한 번 더 옮겨 그리지 않는다
    Object.assign(q, { k: 1, dx: 0, dy: 0 });
    const held = more.length ? null : this.held;
    this.commit([...next].map(([page, after]) => ({ page, before: this.doc.pages[page] ?? [], after })));
    this.pick(q.page, ids);
    if (held && this.picked) {
      this.held = held;
      this.pickChanged();
    }
  }
  pickDelete() {
    this.change(() => null);
  }
  /** 고른 것 전체를 시계 방향으로 90도 돌리거나 좌우로 뒤집는다. 문과 창만 골랐으면 벽을 벗어나므로 돌리지 않는다. @returns 바꾸었는지 */
  pickSpin(how: 'turn' | 'flip'): boolean {
    const list = this.sheetStrokes;
    if (!list.length || (how === 'turn' && list.every(isOpen))) return false;
    this.shut();
    // 치수는 돌리면 놓이는 쪽이 바뀌므로 가운데를 정할 때 빼야, 네 번 돌렸을 때 제자리로 온다
    const solid = list.filter((s) => !s.d);
    const b = (solid.length ? solid : list).map((s) => boxOf(s));
    const mid: V = [(Math.min(...b.map((q) => q[0])) + Math.max(...b.map((q) => q[2]))) / 2, (Math.min(...b.map((q) => q[1])) + Math.max(...b.map((q) => q[3]))) / 2];
    // 거울에 두 번 비추면 두 거울 사이의 두 배만큼 돌아간다
    const once = mirrored(list, mid, [1, 0]);
    const out = how === 'flip' ? once : mirrored(once, mid, [Math.SQRT1_2, Math.SQRT1_2]);
    const to = new Map(list.map((s, i) => [s.id, { ...out[i], id: s.id }]));
    const up = this.picked!.page * this.slots[0].ph;
    this.change((s) => { const x = to.get(s.id)!; return up ? place(x, 1, 0, -up) : x; });
    return true;
  }
  /** 다음에 끄는 만큼 고른 것을 옮긴다. 어디를 잡아도 된다 */
  carryNext(on: boolean) {
    this.carrying = on && !!this.picked;
    this.top.style.cursor = this.carrying ? 'move' : this.idle;
    this.hook.carry(this.carrying);
  }
  pickColor(c: string) {
    this.change((s) => ({ ...s, c }));
  }
  /** 고른 획을 담아 둔다. 다른 메모의 필기에도 붙일 수 있다. */
  pickCopy() {
    const q = this.picked;
    // 면적의 둘레는 첫 쪽의 좌표로 적혀 있어 그 쪽의 좌표로 바꾸어 담는다
    if (q) clip = { list: this.strokes.map((s) => carried(s, ([x, y]) => [x, y - q.page * this.slots[0].ph])), box: q.box, wide: this.slots[q.page].pw };
    return !!q;
  }
  /** 고른 것을 바로 옆에 하나 더 만들고, 만든 것을 고른다 */
  pickTwin() {
    if (!this.pickCopy()) return;
    const d = 24 / (this.v.k * this.slots[this.picked!.page].s);
    const up = this.picked!.page * this.slots[0].ph;
    this.change((s) => s, clip!.list.map((s) => ({ ...carried(place(s, 1, d, d), ([x, y]) => [x + d, y + d + up]), id: uid() })));
  }
  get canPaste() {
    return !!clip;
  }
  /** 담아 둔 획을 보고 있는 자리 가운데에 붙인다 */
  paste() {
    if (!clip || this.readOnly) return;
    const mid = { x: this.vw / 2, y: this.vh / 2 };
    const page = this.pageAt(mid);
    const [x, y] = this.toPage(page, mid);
    this.shut();
    const k = this.cad ? 1 : this.slots[page].pw / clip.wide;
    const [a, b] = [(clip.box[0] + clip.box[2]) / 2, (clip.box[1] + clip.box[3]) / 2];
    this.picked = { page, ids: new Map(), list: [], box: [0, 0, 0, 0], k: 1, dx: 0, dy: 0 };
    this.change((s) => s, clip.list.map((s) => ({ ...carried(place(s, s.n && !s.d ? 1 : k, x - a * (s.n && !s.d ? 1 : k), y - b * (s.n && !s.d ? 1 : k)), ([p, q]) => [p * k + x - a * k, q * k + y - b * k + page * this.slots[0].ph]), id: uid() })));
  }
  /** 고른 펜 획을 그 자리의 글자로 바꾼다 */
  pickText(text: string) {
    const q = this.picked;
    const from = this.strokes.filter((s) => s.t === 'pen' && !s.g && !s.x);
    const words = text.trim();
    if (!q || !from.length || !words) return;
    const b = from.map(boxOf).reduce((m, c) => [Math.min(m[0], c[0]), Math.min(m[1], c[1]), Math.max(m[2], c[2]), Math.max(m[3], c[3])]);
    const pad = Math.max(...from.map((s) => s.w)) * 3;
    const one: Stroke = { id: uid(), t: 'pen', c: from[0].c, w: from[0].w, p: [b[0] + pad, b[1] + pad, 0.5], x: { s: words, h: 100 }, at: Date.now(), ms: 0 };
    // 쓴 글씨가 차지하던 폭과 높이에 맞춘다
    const t = boxOf(one);
    const h = 100 * Math.min((b[2] - b[0] - pad * 2) / (t[2] - t[0]), (b[3] - b[1] - pad * 2) / (t[3] - t[1]));
    const least = 14 / (this.v.k * this.slots[q.page].s);
    const gone = new Set(from.map((s) => s.id));
    this.change((s) => (gone.has(s.id) ? null : s), [{ ...one, x: { s: words, h: Math.max(h, least) } }]);
  }
  private drawPick(g: CanvasRenderingContext2D) {
    const l = this.loop;
    const q = this.picked;
    const d = this.dpr;
    if (q && (q.k !== 1 || q.dx || q.dy)) {
      const s = this.slots[q.page];
      const K = s.s * this.v.k * d;
      g.setTransform(K * q.k, 0, 0, K * q.k, (-this.v.x * this.v.k + q.dx * s.s * this.v.k) * d, ((s.y - this.v.y) * this.v.k + q.dy * s.s * this.v.k) * d);
      const { look } = this;
      paintInk(g, this.strokes, undefined, { soft: this.fine, look: look && { ...look, px: look.px / q.k } });
    }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const line = (path: () => void) => {
      for (const [w, c, dash] of [[4, 'rgb(255 255 255 / 0.8)', []], [1.6, BLUE, [6, 5]]] as [number, string, number[]][]) {
        g.beginPath();
        path();
        g.setLineDash(dash);
        g.lineWidth = w;
        g.strokeStyle = c;
        g.stroke();
      }
      g.setLineDash([]);
    };
    if (l?.k === 'draw') line(() => l.pts.forEach((pt, i) => { const [x, y] = this.toScreen(l.page, pt); if (i) g.lineTo(x, y); else g.moveTo(x, y); }));
    if (!q) return;
    const sym = this.twin ? null : this.oneSym;
    if (sym) return this.laying ? undefined : this.drawSymHolds(g, sym.s, line);
    const [a, b] = this.pickScreen();
    line(() => g.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]));
    if (this.twin) return this.drawTwin(g);
    const one = this.slide?.now ? null : this.oneOpen;
    if (!this.sizable && !one) return;
    for (const [x, y] of one ? [this.toScreen(0, one.a), this.toScreen(0, one.b)] : [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]) {
      g.beginPath();
      g.arc(x, y, 6, 0, 7);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = BLUE;
      g.stroke();
    }
  }
  /** 필기와 제도를 오간다. 그린 것은 그대로이고 보던 자리도 지킨다. */
  setMode(mode: Mode) {
    if (!this.paper || mode === modeOf(this.doc)) return;
    this.shut();
    this.unpick();
    const { x, y } = this.v;
    this.doc.mode = mode;
    if (mode === 'plan') this.doc.per ??= PER;
    else {
      // 글만 쓴 종이를 잠깐 제도로 바꿔 본 것이면 원래의 A4 폭으로 돌아간다
      const b = inkBounds(this.doc);
      const w = this.doc.size![0];
      const plain = !Object.values(this.doc.pages).some((l) => l.some((s) => s.d || s.o || s.r || s.y));
      if (plain && (!b || (b[0] >= -1 && b[1] >= -1 && b[2] <= w + 1))) delete this.doc.per;
    }
    this.sized = isPlan(this.doc);
    this.framed = false;
    this.offs = null;
    this.measureRoom();
    if (inkBounds(this.doc)) {
      this.fitted = { k: 0, x: 0, y: 0 };
      this.moved(false, { x, y });
      this.rest();
    } else this.fit();
    this.drawLive();
    this.hook.changed();
  }
  /** 출력 축척. A4 테두리의 크기만 바뀌고 그린 것은 그대로다. */
  setPer(per: number) {
    const still = this.framed && this.v.k === this.fitted.k;
    this.doc.per = per;
    if (still || !inkBounds(this.doc)) this.fit();
    this.hook.changed();
    this.moved();
  }
  /** 그린 것을 적은 치수에 맞춘다. @returns 서로 맞지 않는 치수가 있으면 그것들이고, 기준으로 삼을 것이 없으면 null */
  align(): Aligned | { clash: Clash[] } | null {
    this.shut();
    this.unpick();
    const to = alignDims(this.doc.pages, this.slots[0].ph, this.dimStyle);
    if (!to || 'clash' in to || !to.draft.size) return to;
    this.commit([...to.draft].map(([page, after]) => ({ page, before: this.doc.pages[page] ?? [], after })));
    this.framed = false;
    this.fit();
    return to;
  }

  setPattern(bg: Pattern) {
    this.doc.bg = bg;
    this.low.clear();
    this.hi.clear();
    this.hook.changed();
    this.moved();
  }
}

/** 달라붙은 자리의 표시. 캐드의 객체 스냅과 같은 모양이다. */
function catchMark(g: CanvasRenderingContext2D, x: number, y: number, k: Catch['k'] | null) {
  const r = 6.5;
  g.beginPath();
  if (k === 'end') g.rect(x - r, y - r, r * 2, r * 2);
  else if (k === 'mid') {
    g.moveTo(x, y - r);
    g.lineTo(x + r, y + r * 0.8);
    g.lineTo(x - r, y + r * 0.8);
    g.closePath();
  } else if (k === 'cross') {
    g.moveTo(x - r, y - r);
    g.lineTo(x + r, y + r);
    g.moveTo(x + r, y - r);
    g.lineTo(x - r, y + r);
  } else if (k === 'perp') {
    g.moveTo(x - r, y - r);
    g.lineTo(x - r, y + r);
    g.lineTo(x + r, y + r);
    g.moveTo(x - r, y);
    g.lineTo(x, y);
    g.lineTo(x, y + r);
  } else if (k === 'center') g.arc(x, y, r, 0, 7);
  else if (k === 'track') {
    g.moveTo(x - 4.5, y - 4.5);
    g.lineTo(x + 4.5, y + 4.5);
    g.moveTo(x + 4.5, y - 4.5);
    g.lineTo(x - 4.5, y + 4.5);
  } else if (k === 'near') {
    g.moveTo(x - r, y - r);
    g.lineTo(x + r, y - r);
    g.lineTo(x - r, y + r);
    g.lineTo(x + r, y + r);
    g.closePath();
  } else g.arc(x, y, 3.5, 0, 7);
  g.lineWidth = 4.5;
  g.strokeStyle = 'rgb(255 255 255 / 0.85)';
  g.stroke();
  g.lineWidth = 2;
  g.strokeStyle = BLUE;
  g.stroke();
}

/** 그쪽을 가리키는 화살표. 지금의 선 색으로 그린다. */
function arrow(g: CanvasRenderingContext2D, [x, y]: V, a: number, k = 1) {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.beginPath();
  g.moveTo(-5 * k, 0);
  g.lineTo(5 * k, 0);
  g.moveTo(1.2 * k, -4 * k);
  g.lineTo(5 * k, 0);
  g.lineTo(1.2 * k, 4 * k);
  g.stroke();
  g.restore();
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
