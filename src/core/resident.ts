import { kvGet, kvUpdate } from './db';
import { DbxError, type Dropbox } from './dropbox';
import type { BackupPlace, Thaws } from './native';
import { fixBeacon, fixOwn, readJson } from './shape';
import { newer } from './version';

/*
 * 상주 기기. 24시간 켜 둔 안드로이드 기기 한 대를 정해 두면, 앱을 닫아 두어도 Wi-Fi에 연결된 동안
 * 동기화, 암호화 백업, 웹 썸네일 받기, 이상 감시를 맡는다. 일하는 곳은 src/resident, 켜 두는 일은 Resident*.java다.
 * 다른 기기는 드롭박스의 /Journal/resident.json을 보고 잘 돌고 있는지 안다.
 */
export const BEACON = '/journal/resident.json';
/** 알림 메모에 적는 보낸 곳 */
export const SOURCE = 'Journal 상주 기기';
/** 남겨 두는 백업의 수 */
export const KEEP = 4;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** 백업 주기로 고를 수 있는 것. 날 수로 적고 0은 하지 않는 것이다 */
export const CYCLES: [number, string][] = [[1, '매일'], [3, '3일마다'], [7, '일주일마다'], [14, '2주마다'], [30, '한 달마다'], [0, '하지 않음']];
export const cycleName = (days: number) => CYCLES.find(([d]) => d === days)?.[1] ?? `${days}일마다`;

/** 만든 백업 */
export interface Kept {
  at: number;
  size: number;
  /** SD카드에 두었는지 */
  card: boolean;
  /** 받지 못해 넣지 못한 파일의 수 */
  missing: number;
}
/** 이 기기가 상주 기기로 일하면서 적어 두는 것. 이 기기에만 있다(kv 'resident') */
export interface Own {
  /** 상주 기기로 정한 때 */
  since: number;
  /** 백업 주기 */
  days: number;
  backup?: Kept;
  /** 마지막으로 백업을 해 본 때와, 이어서 실패한 수와 까닭 */
  tried?: number;
  fails?: number;
  why?: string;
  /** 마지막으로 동기화를 마친 때 */
  synced?: number;
  /** 마지막으로 이상을 살핀 때와, 드롭박스의 첨부까지 살핀 때 */
  watched?: number;
  looked?: number;
  /** 지난번에 드롭박스에서 찾지 못한 첨부 */
  lost?: string[];
  /** 문제마다 마지막으로 알린 때 */
  told?: Record<string, number>;
  /** 드롭박스에 소식을 올린 때와 그 내용 */
  sent?: number;
  mark?: string;
  /** 대신 상주 기기가 된 기기의 이름. 그래서 이 기기는 그만두었다 */
  other?: string;
}
const first = (): Own => ({ since: 0, days: 7 });
export const readOwn = async (): Promise<Own> => fixOwn(await kvGet('resident')) ?? first();
export const editOwn = (fn: (o: Own) => Own) => kvUpdate<Own>('resident', first(), (o) => fn(fixOwn(o) ?? first()));

/* ---------- 백업할 때 ---------- */
/** 실패하면 이만큼 지나 다시 해 본다 */
const AGAIN = [HOUR, 3 * HOUR, 12 * HOUR];
/** 새벽에는 이만큼 먼저 해도 된다. 할 때마다 조금씩 늦어지지 않게 한다 */
const EARLY = 6 * HOUR;
/** 때가 되면 새벽 1시에서 6시 사이에 하고, 그러지 못한 채 하루가 넘게 밀리면 아무 때나 한다. 폴더를 고르고 처음이면 바로 한다. */
export function backupDue(o: Own, now: number, hour = new Date(now).getHours()): boolean {
  if (!o.days) return false;
  if (o.fails && now - (o.tried ?? 0) < AGAIN[Math.min(o.fails, AGAIN.length) - 1]) return false;
  // 기기의 시계가 뒤로 갔으면 적어 둔 때를 믿지 않는다
  if (!o.backup || o.backup.at > now + DAY) return true;
  const over = now - o.backup.at - o.days * DAY;
  return over >= DAY || (over >= -EARLY && hour >= 1 && hour < 6);
}
export const backupName = (at: number) => {
  const d = new Date(at);
  return `Journal-auto-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.zip`;
};

/* ---------- 드롭박스에 올리는 소식 ---------- */
export interface Beacon {
  v: 1;
  device: string;
  name: string;
  app: string;
  /** 상주 기기로 정한 때. 둘이면 나중에 정한 쪽이 맡는다 */
  since: number;
  /** 이 소식을 올린 때 */
  at: number;
  synced?: number;
  days: number;
  backup?: Kept;
  /** 백업이 이어서 실패한 수 */
  fails?: number;
  /** 소식이 끊겼다고 Inbox에 적은 때 */
  told?: number;
}
/** 소식을 올리는 간격과, 이만큼 끊기면 문제로 보는 때 */
export const BEAT = 6 * HOUR;
export const SILENT = 3 * DAY;

export async function readBeacon(dbx: Dropbox): Promise<{ beacon: Beacon; rev: string } | null> {
  try {
    const { blob, rev } = await dbx.download(BEACON);
    const beacon = readJson(await blob.text(), fixBeacon);
    return beacon && { beacon, rev };
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return null;
    throw e;
  }
}

/* ---------- 이상 감시 ---------- */
/** Inbox에 메모로 적을 문제. 제목이 같으면 메모 하나에 모이므로 제목에는 수를 넣지 않는다. 위에는 사용자에게 하는 말, 아래에는 Claude가 까닭을 찾아 고칠 때 쓸 것을 적는다 */
export interface Trouble {
  key: string;
  title: string;
  plain: string;
  /** 메모의 제목이나 글, 파일 이름을 넣지 않는다 */
  detail: string[];
}
/** 살핀 것 */
export interface Facts {
  now: number;
  app: string;
  /** 어떤 기기인지 */
  agent: string;
  own: Own;
  place: BackupPlace;
  sync: { status: string; message: string; at: number | null };
  /** 드롭박스를 암호화해 두었는데 이 기기에 열쇠가 없다 */
  need: boolean;
  /** 건너뛴 파일 */
  bad: { path: string; at: number; why: string }[];
  /** 두 번 이어서 드롭박스에서 찾지 못한 첨부의 수와, 그것을 쓰는 메모의 수 */
  lost: { files: number; notes: number };
  /** 지난번에 살핀 뒤로 없어진 메모. 기기마다 몇 개를 지웠는지 */
  gone: { count: number; since: number; by: { name: string; count: number }[] };
  /** 드롭박스에서 한꺼번에 없어져 지울지 묻고 있는 메모의 수 */
  held: number;
  /** 화면 뒤에서 얼어 스스로 되살린 일 */
  thaws: Thaws;
  /** 이 기기보다 옛 버전을 쓰는 기기 */
  old: { name: string; app: string; seen: number }[];
}
/** 짧은 때에 이만큼 넘게 없어지면 알린다 */
export const MANY = 10;
/** 하루에 이만큼 넘게 얼면 알린다 */
export const OFTEN = 5;
/** 같은 문제는 이만큼 지나야 다시 알린다 */
const WEEK = 7 * DAY;

const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (t: number | null | undefined) => {
  if (!t) return '없음';
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const placeName = (p: Pick<BackupPlace, 'card'>) => (p.card ? 'SD카드' : '기기 안');

export function troubles(f: Facts): Trouble[] {
  const out: Trouble[] = [];
  const { own, place, sync } = f;
  const add = (key: string, title: string, plain: string, look: string, ...detail: string[]) =>
    out.push({
      key, title, plain,
      detail: [
        '아래는 Claude에게 그대로 전달하면 되는 내용입니다.',
        `문제: ${key}`,
        `살핀 때: ${clock(f.now)}`,
        `버전: Journal ${f.app}`,
        `기기: ${f.agent}`,
        ...detail,
        `동기화: ${sync.status}${sync.message ? ` (${sync.message})` : ''}, 마지막으로 마친 때 ${clock(own.synced)}`,
        `백업: 주기 ${own.days}일, 마지막 ${clock(own.backup?.at)}${own.backup ? ` ${own.backup.size}바이트` : ''}, 이어서 실패한 수 ${own.fails ?? 0}`,
        `볼 곳: ${look}`
      ]
    });

  if (own.days && place.path && !place.ok)
    add('folder', '백업을 둘 폴더를 열 수 없습니다',
      `${place.card ? 'SD카드가 빠졌거나 폴더가 지워진 것 같습니다. SD카드를 다시 끼우거나, ' : '폴더가 지워졌거나 접근 허락이 풀린 것 같습니다. '}상주 기기에서 Setting > 상주 기기의 ‘폴더 고르기’로 폴더를 다시 골라 주세요. 그때까지 백업은 쉽니다.`,
      'android/app/src/main/java/app/journal/personal/BackupFolder.java', `폴더: ${placeName(place)}, 쓸 수 없음`);
  else if (own.days && place.path && (own.fails ?? 0) >= 2)
    add('backup', '백업하지 못했습니다',
      `백업을 ${own.fails}번 이어서 만들지 못했습니다. ${own.why ? `까닭: ${own.why}. ` : ''}${place.card ? 'SD카드' : '기기'}의 남은 공간을 먼저 확인해 주세요. 전에 만든 백업은 그대로 있고, 계속 다시 해 봅니다.`,
      'src/resident/backup.ts, src/core/backup.ts, src/core/pour.ts, android/app/src/main/java/app/journal/personal/BackupFolder.java',
      `폴더: ${placeName(place)}, 쓸 수 있음, 남아 있는 백업 ${place.files.length}개`, `까닭: ${own.why ?? '모름'}`, `마지막으로 해 본 때: ${clock(own.tried)}`);
  if (own.backup?.missing)
    add('missing', '백업에 넣지 못한 파일이 있습니다',
      `마지막 백업에 첨부나 이전 버전 ${own.backup.missing}개가 빠졌습니다. 이 기기에도 드롭박스에도 없어 받지 못한 것입니다. 메모의 글은 모두 들어 있습니다.`,
      'src/core/backup.ts의 makeBackup(missing), src/core/sync/notes.ts', `빠진 수: ${own.backup.missing}`);

  if (sync.status === 'lost')
    add('auth', '드롭박스 연결이 끊어졌습니다', '상주 기기의 드롭박스 로그인이 풀렸습니다. 그 기기에서 Journal을 열고 Setting > 동기화에서 다시 연결해 주세요. 다시 연결할 때까지 동기화와 백업이 멈춥니다.', 'src/core/dropbox.ts의 AuthLostError');
  else if (f.need || sync.status === 'locked')
    add('key', '복구 열쇠를 넣어야 합니다', '드롭박스를 암호화한 열쇠가 상주 기기에 없습니다. 그 기기에서 Journal을 열고 복구 열쇠를 넣어 주세요.', 'src/core/safe.ts, src/core/store/safe.ts');
  else if (sync.status === 'error' && own.synced && f.now - own.synced > DAY)
    add('sync', '하루 넘게 동기화하지 못했습니다', `상주 기기가 Wi-Fi에 연결되어 있는데도 하루 넘게 동기화를 마치지 못했습니다. ${sync.message}`, 'src/core/store/sync.ts, src/core/sync/round.ts');

  const stuck = f.bad.filter((b) => f.now - b.at > DAY);
  if (stuck.length)
    add('bad', '동기화하지 못하는 파일이 있습니다', `파일 ${stuck.length}개를 하루 넘게 읽지 못했습니다. 이 파일만 건너뛰고 나머지는 모두 동기화하고 있습니다. Setting > 동기화의 ‘건너뛴 파일’에서 어느 메모인지 볼 수 있고, 드롭박스 웹사이트의 버전 기록에서 이전 것으로 되돌릴 수 있습니다.`, 'src/core/sync/bad.ts, src/core/sync/notes.ts, src/core/safe.ts',
      ...stuck.slice(0, 20).map((b) => `${b.path} · ${clock(b.at)}부터 · ${b.why}`));

  if (f.lost.files)
    add('lost', '드롭박스에 없는 첨부가 있습니다', `메모 ${f.lost.notes}개에 붙은 사진이나 파일 ${f.lost.files}개가 드롭박스에 없습니다. 드롭박스 웹사이트의 ‘삭제된 파일’에서 되살릴 수 있는지 확인해 주세요. 백업을 만들어 두었으면 백업에서 되살릴 수도 있습니다.`, 'src/core/sync/notes.ts, src/core/store/history.ts의 sweepVersions', `없는 첨부: ${f.lost.files}개, 쓰는 메모: ${f.lost.notes}개`);

  if (f.held)
    add('held', '메모가 한꺼번에 없어지려 해서 멈췄습니다', `드롭박스에서 메모 파일 ${f.held}개가 지웠다는 기록 없이 사라졌습니다. 지우지 않고 그대로 두었습니다. 아무 기기에서나 Journal을 열고 남길지 지울지 정해 주세요. 정하기 전까지 다른 메모는 계속 동기화합니다.`,
      'src/core/sync/held.ts', `없어지려 하는 메모: ${f.held}개`);

  if (f.gone.count > MANY)
    add('gone', '메모가 한꺼번에 없어졌습니다', `${clock(f.gone.since)}부터 ${clock(f.now)} 사이에 메모 ${f.gone.count}개가 지워졌습니다. 직접 지웠으면 이 메모는 그냥 두어도 됩니다. 지운 기억이 없으면 Deleted에서 되살리고, 거기에 없으면 Setting > 찾기와 복구의 ‘사라진 메모 찾기’를 써 주세요.`, 'src/core/log.ts, src/core/sync/gone.ts',
      `없어진 메모: ${f.gone.count}개`, ...f.gone.by.map((b) => `지운 기기: ${b.name} ${b.count}개`));

  if (f.thaws.count > OFTEN)
    add('frozen', '상주 기기가 자주 멈춥니다', `지난 하루 동안 화면 뒤에서 ${f.thaws.count}번 멈춰 스스로 다시 시작했습니다. 메모와 백업에는 문제가 없습니다. 그 기기의 설정 앱 위쪽의 돋보기에서 ‘절전 예외 앱’을 찾아 Journal을 넣어 주세요.`,
      'android/app/src/main/java/app/journal/personal/ResidentService.java의 sure, Pulse.java', `지난 하루에 되살린 수: ${f.thaws.count}, 마지막 ${clock(f.thaws.last)}`);

  if (f.old.length)
    add('old', '옛 버전을 쓰는 기기가 있습니다', `${f.old.map((d) => `${d.name}(${d.app || '8.0 이하'})`).join(', ')}에서 옛 버전의 Journal을 쓰고 있습니다. 옛 버전은 지운 메모를 30일 만에 완전히 지우는 등 지금과 다르게 움직입니다. 그 기기에서 웹은 새로 고침, 앱은 새 APK 설치를 해 주세요. 이제 쓰지 않는 기기이면 그냥 두어도 됩니다.`, 'src/core/log.ts의 readLogs',
      ...f.old.map((d) => `옛 버전: ${d.app || '적혀 있지 않음'}, 마지막으로 쓴 때 ${clock(d.seen)}`));
  return out;
}
/** 최근에 알린 것은 뺀다 */
export const untold = (list: Trouble[], told: Own['told'], now: number) => list.filter((t) => now - (told?.[t.key] ?? 0) >= WEEK || (told?.[t.key] ?? 0) > now);

/** 이 버전의 큰 번호보다 낮은 버전을 최근 두 주 안에 쓴 기기 */
export const oldOnes = (logs: { name: string; app?: string; seen?: number }[], app: string, now: number): Facts['old'] => {
  const from = `${app.split('.')[0]}.0.0`;
  return logs.filter((l) => now - (l.seen ?? 0) < 14 * DAY && (!l.app || newer(from, l.app))).map((l) => ({ name: l.name, app: l.app ?? '', seen: l.seen ?? 0 }));
};
