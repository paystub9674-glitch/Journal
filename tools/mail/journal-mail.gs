/*
 * Journal 메일 받기 (구글 Apps Script)
 *
 * 회사 메일에서 이 Gmail로 전달된 메일에 PDF가 있으면 드롭박스의 한 폴더에 놓는다. Journal이 열릴 때 가져가 Inbox의 메모로 만들고 지운다.
 * 메일은 읽기만 한다. 고치거나 지우거나 보내는 권한은 없고, 드롭박스에서는 그 폴더 하나에만 쓴다.
 *
 * 위쪽의 함수 고르는 칸에서 골라 실행한다.
 *   preview   지난 30일의 PDF 메일 가운데 어느 것이 메모가 될지 보여 준다. 아무것도 올리지 않는다
 *   install   지금부터 오는 메일을 받기 시작한다
 *   stop      그만 받는다
 *
 * 아래 두 값은 Journal의 설정에서 '스크립트 복사'를 누를 때 채워진다. 이 파일을 다른 사람과 나누지 않는다.
 */
const COMPANY = '';
const DROPBOX = '';

/** 확인하는 시각. [시작, 끝] */
const WEEKDAY = [8, 18];
const HOLIDAY = [8, 15];
/** 확인하는 간격(분). 1, 5, 10, 15, 30만 된다 */
const EVERY = 5;

const DAY = 86400000;
/** 한 번에 이만큼만 일하고 나머지는 다음에 한다. 구글은 6분이 넘으면 멈춘다 */
const WORK = 4 * 60000;
/** 이만큼 해도 PDF를 옮기지 못하면 메일의 글과 PDF의 이름만 보낸다 */
const TRIES = 3;
const TZ = 'Asia/Seoul';
const HOLIDAYS = 'https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics';

function install() {
  ready_();
  token_();
  Gmail.Users.getProfile('me');
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('since')) p.setProperty('since', String(Date.now()));
  clear_();
  ScriptApp.newTrigger('check').timeBased().everyMinutes(EVERY).create();
  console.log('설치했습니다. 지금부터 오는 메일을 평일 ' + WEEKDAY.join('~') + '시, 토·일·공휴일 ' + HOLIDAY.join('~') + '시에 ' + EVERY + '분마다 확인합니다.');
}

function stop() {
  clear_();
  PropertiesService.getScriptProperties().deleteAllProperties();
  console.log('그만 받습니다. 다시 받으려면 install을 실행하세요. 그 사이에 온 메일은 받지 않습니다.');
}

function preview() {
  ready_();
  const list = find_(Date.now() - 30 * DAY, 100);
  let n = 0;
  for (const id of list) {
    const m = get_(id);
    const pdfs = parts_(m).pdfs;
    if (!pdfs.length) continue;
    console.log((mine_(m) ? 'O 메모가 됨   ' : 'X 받지 않음  ') + Utilities.formatDate(new Date(Number(m.internalDate)), TZ, 'MM-dd HH:mm') + '  ' + head_(m, 'Subject') + '  [' + pdfs.map((x) => x.filename).join(', ') + ']');
    if (++n >= 30) break;
  }
  console.log(n ? '회사에서 온 메일에 O가 붙어 있으면 install을 실행하세요.' : '지난 30일 동안 온 PDF 메일이 없습니다.');
}

/** 5분마다 구글이 부른다 */
function check() {
  const now = Date.now();
  if (!open_(new Date(now))) return;
  const lock = LockService.getScriptLock();
  // 앞의 것이 아직 일하고 있으면 다음에 한다
  if (!lock.tryLock(0)) return;
  const p = PropertiesService.getScriptProperties();
  try {
    run_(now);
    p.deleteProperty('bad');
  } catch (e) {
    // 구글이나 드롭박스가 잠깐 답하지 않는 일은 흔하다. 30분 넘게 이어질 때만 실패로 끝내 구글이 메일로 알리게 한다
    const n = Number(p.getProperty('bad') || 0) + 1;
    p.setProperty('bad', String(n));
    if (n * EVERY > 30) throw e;
    console.warn('다음에 다시 합니다: ' + e.message);
  } finally {
    lock.releaseLock();
  }
}

function run_(now) {
  const p = PropertiesService.getScriptProperties();
  const all = p.getProperties();
  const since = Number(all.since);
  if (!since) return;
  // 며칠 멈춰 있었으면 마지막으로 잘된 때의 하루 전부터 다시 본다
  const from = Math.max(since, Math.min(now - 3 * DAY, Number(all.ok || since) - DAY));
  const done = new Set();
  for (const k of Object.keys(all)) if (k.startsWith('d:')) all[k].split(',').forEach((id) => done.add(id));
  let today = 'd:' + Utilities.formatDate(new Date(now), TZ, 'yyyy-MM-dd');
  const mark = (id) => {
    done.add(id);
    // 한 칸에는 9KB까지만 적을 수 있다
    while (all[today] && all[today].length > 8000) today += '+';
    all[today] = all[today] ? all[today] + ',' + id : id;
    p.setProperty(today, all[today]);
    if (all['f:' + id]) p.deleteProperty('f:' + id);
  };

  let left = false;
  let broken = null;
  let auth = '';
  // 먼저 온 것부터
  for (const id of find_(from, 2000).reverse()) {
    if (done.has(id)) continue;
    if (Date.now() - now > WORK) { left = true; break; }
    const m = get_(id);
    // after는 초 단위로만 견주고, 설치하기 전에 온 메일은 받지 않는다
    if (Number(m.internalDate) < since || !mine_(m) || !parts_(m).pdfs.length) { mark(id); continue; }
    const tries = Number(all['f:' + id] || 0);
    try {
      auth = auth || token_();
      put_(m, auth, tries >= TRIES);
      mark(id);
      console.log('보냈습니다: ' + head_(m, 'Subject'));
    } catch (e) {
      left = true;
      // 드롭박스 연결이 끊겼거나 꽉 찼으면 다른 메일도 마찬가지다. 고칠 때까지 메일은 Gmail에 있고, 고치면 이어서 한다
      if (e.stop) throw e;
      if (tries > TRIES) { broken = e; continue; }
      p.setProperty('f:' + id, String(tries + 1));
      console.warn('다음에 다시 합니다: ' + e.message);
    }
  }
  if (broken) throw broken;
  if (!left) p.setProperty('ok', String(now));
  const old = 'd:' + Utilities.formatDate(new Date(from - 2 * DAY), TZ, 'yyyy-MM-dd');
  for (const k of Object.keys(all)) if (k.startsWith('d:') && k < old) p.deleteProperty(k);
}

/* ---------- 언제 ---------- */
/** 끝나는 시각 직전에 온 메일도 받게, 끝난 뒤 한 번 더 본다 */
function open_(d) {
  const [day, h, m, date] = Utilities.formatDate(d, TZ, 'u H m yyyyMMdd').split(' ');
  const at = Number(h) * 60 + Number(m);
  const within = (r) => at >= r[0] * 60 && at < r[1] * 60 + EVERY;
  const [a, b] = [within(WEEKDAY), within(HOLIDAY)];
  // 어느 쪽이든 같으면 공휴일인지 알 필요가 없다
  if (a === b) return a;
  return Number(day) >= 6 || holidays_().includes(date) ? b : a;
}

/** 구글의 한국 공휴일 캘린더. 일주일에 한 번 받아 두고, 받지 못하면 전에 받은 것을 쓴다 */
function holidays_() {
  const p = PropertiesService.getScriptProperties();
  let had = { at: 0, days: [] };
  try { had = JSON.parse(p.getProperty('holidays')) || had; } catch (e) { /* 다시 받는다 */ }
  if (Date.now() - had.at < 7 * DAY) return had.days;
  let days = had.days;
  let got = false;
  try {
    const r = UrlFetchApp.fetch(HOLIDAYS, { muteHttpExceptions: true });
    if ((got = r.getResponseCode() === 200)) days = rest_(r.getContentText('UTF-8'), Utilities.formatDate(new Date(), TZ, 'yyyyMMdd'));
  } catch (e) {
    console.warn('공휴일을 받지 못했습니다: ' + e.message);
  }
  p.setProperty('holidays', JSON.stringify({ at: Date.now() - (got ? 0 : 6 * DAY), days: days }));
  return days;
}
/** 어버이날처럼 쉬지 않는 기념일은 설명에 '기념일'이라고 적혀 있다 */
function rest_(ics, today) {
  const out = [];
  for (const e of ics.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1)) {
    const day = (/^DTSTART[^:\n]*:(\d{8})/m.exec(e) || [])[1];
    if (day && day >= today && !/기념일|observance/i.test((/^DESCRIPTION:(.*)$/m.exec(e) || [])[1] || '')) out.push(day);
  }
  return out.sort().slice(0, 200);
}

/* ---------- 메일 ---------- */
/** 나중에 온 것부터 돌려준다. 스팸과 휴지통은 처음부터 빠진다 */
function find_(from, max) {
  const ids = [];
  let pageToken;
  do {
    const r = Gmail.Users.Messages.list('me', { q: 'has:attachment -in:sent -in:drafts -category:promotions after:' + Math.floor(from / 1000), maxResults: 100, pageToken: pageToken });
    (r.messages || []).forEach((m) => ids.push(m.id));
    pageToken = r.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids;
}
function get_(id) {
  return Gmail.Users.Messages.get('me', id, { format: 'full' });
}
const heads_ = (m) => (m.payload && m.payload.headers) || [];
function head_(m, name) {
  const h = heads_(m).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}
/** 전달된 메일에는 받는 사람이나 거쳐 온 길에 회사 주소가 남는다 */
function mine_(m) {
  const it = COMPANY.trim().toLowerCase();
  return heads_(m).some((h) => /^(to|cc|from|sender|reply-to|return-path|delivered-to|received|resent-.+|x-(original-to|forwarded-.+|ms-exchange-.+|envelope-.+))$/i.test(h.name) && h.value.toLowerCase().includes(it));
}
/** 본문과 첨부를 나눈다. 첨부로 붙은 메일 안의 PDF도 찾지만, 그 메일의 글은 본문으로 보지 않는다 */
function parts_(m) {
  const out = { pdfs: [], others: [], text: null, html: null };
  const walk = (x, inner) => {
    const type = (x.mimeType || '').toLowerCase();
    if (x.filename) {
      if (/\.pdf$/i.test(x.filename) || type === 'application/pdf') out.pdfs.push(x);
      else out.others.push(x);
    } else if (!inner && type === 'text/plain') out.text = out.text || x;
    else if (!inner && type === 'text/html') out.html = out.html || x;
    (x.parts || []).forEach((y) => walk(y, inner || type === 'message/rfc822'));
  };
  if (m.payload) walk(m.payload, false);
  return out;
}
function bytes_(m, x) {
  const b = x.body || {};
  const d = b.attachmentId ? Gmail.Users.Messages.Attachments.get('me', m.id, b.attachmentId).data : b.data;
  // 구글은 이미 푼 것을 주기도 하고 글자로 주기도 한다
  return typeof d === 'string' ? Utilities.base64DecodeWebSafe(d) : d || [];
}
function text_(m, x, max) {
  if (!x) return '';
  const b = Utilities.newBlob(bytes_(m, x));
  let s = b.getDataAsString('UTF-8');
  const type = ((x.headers || []).find((h) => h.name.toLowerCase() === 'content-type') || {}).value || '';
  const set = (/charset="?([\w-]+)/i.exec(type) || [])[1];
  if (s.includes('\ufffd') && set && !/^utf-?8$/i.test(set)) {
    try { s = b.getDataAsString(/^ks_?c|^euc-?kr/i.test(set) ? 'EUC-KR' : set); } catch (e) { /* 모르는 글자 부호면 그대로 둔다 */ }
  }
  return s.slice(0, max);
}

/* ---------- 드롭박스 ---------- */
/** PDF를 먼저 놓고 mail.json을 마지막에 놓는다. Journal은 mail.json이 있는 것만 가져가므로 도중에 끊겨도 반쪽이 들어가지 않는다 */
function put_(m, auth, bare) {
  const x = parts_(m);
  const pdfs = [];
  if (!bare) x.pdfs.forEach((f, i) => {
    const b = bytes_(m, f);
    if (!b.length) throw new Error('PDF가 비어 있습니다');
    upload_(auth, '/' + m.id + '/' + i + '.pdf', b);
    pdfs.push({ name: f.filename || '이름 없음.pdf', size: b.length });
  });
  const inline = (f) => (f.headers || []).some((h) => /^content-disposition$/i.test(h.name) && /^\s*inline/i.test(h.value)) || (f.headers || []).some((h) => /^content-id$/i.test(h.name) && /^image\//i.test(f.mimeType || ''));
  upload_(auth, '/' + m.id + '/mail.json', Utilities.newBlob(JSON.stringify({
    v: 1, id: m.id, at: Number(m.internalDate), subject: head_(m, 'Subject'), from: head_(m, 'From'),
    text: text_(m, x.text, 200000), html: text_(m, x.html, 500000),
    pdfs: pdfs, lost: bare ? x.pdfs.map((f) => f.filename || '이름 없음.pdf') : [],
    others: x.others.map((f) => ({ name: f.filename, inline: inline(f) }))
  })).getBytes());
}
function fetch_(url, o) {
  for (let i = 0; ; i++) {
    let r = null;
    try {
      r = UrlFetchApp.fetch(url, Object.assign({ method: 'post', muteHttpExceptions: true }, o));
    } catch (e) {
      if (i >= 2) throw e;
    }
    const code = r ? r.getResponseCode() : 0;
    if (code === 200) return r;
    if (code && code !== 429 && code < 500) {
      const e = new Error('드롭박스 오류 ' + code + ': ' + r.getContentText().slice(0, 300));
      e.stop = code === 400 || code === 401 || /insufficient_space/.test(e.message);
      throw e;
    }
    if (i >= 2) throw new Error('드롭박스가 답하지 않습니다 (' + code + ')');
    Utilities.sleep(2000 * (i + 1));
  }
}
function token_() {
  const [key, refresh] = DROPBOX.split(':');
  return JSON.parse(fetch_('https://api.dropboxapi.com/oauth2/token', { payload: { grant_type: 'refresh_token', refresh_token: refresh, client_id: key } }).getContentText()).access_token;
}
function upload_(auth, path, bytes) {
  fetch_('https://content.dropboxapi.com/2/files/upload', {
    contentType: 'application/octet-stream',
    headers: { Authorization: 'Bearer ' + auth, 'Dropbox-API-Arg': JSON.stringify({ path: path, mode: 'overwrite', mute: true }) },
    payload: bytes
  });
}

function ready_() {
  if (!COMPANY.trim() || !DROPBOX.includes(':')) throw new Error("Journal의 설정에서 '스크립트 복사'를 눌러 받은 것을 통째로 붙여 넣어 주세요");
}
function clear_() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'check').forEach((t) => ScriptApp.deleteTrigger(t));
}
