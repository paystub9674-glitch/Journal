#!/usr/bin/env node
// tools/tablet 시험에 쓰는 가짜 adb. 기기의 상태를 FAKE_ADB 파일에 두고, 받은 명령을 log에 남긴다.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
const file = process.env.FAKE_ADB;
const d = JSON.parse(readFileSync(file, 'utf8'));
let [...a] = process.argv.slice(2);
const say = (s) => process.stdout.write(`${s}\n`);
if (a[0] === '-s') a = a.slice(2);
d.log.push(a.join(' '));
const APP = 'app.journal.personal';
const wide = () => (d.rot === 1) !== d.lying;
const node = (name, x, y, w, h, o = {}) => `<node text="${o.text ? name : ''}" content-desc="${o.text ? '' : name}" class="android.${o.kind ?? 'view.View'}" clickable="${o.click ?? true}" bounds="[${x},${y}][${x + w},${y + h}]" />`;
function ui() {
  const out = [];
  if (d.front === 'quick') out.push(node('Inbox에 저장', 300, 1500, 700, 90, { text: true, kind: 'widget.TextView' }));
  if (d.front === 'app') {
    const W = wide() ? 2560 : 1600;
    out.push(node('Search', 300, 20, 600, 60, { kind: 'widget.EditText' }));
    d.notes.forEach((n, i) => out.push(node(n, wide() ? 700 : 340, 120 + i * 100, 500, 90)));
    if (wide() && d.open) out.push(node('제목', 2560 - d.pane, 120, d.pane - 40, 60, { kind: 'widget.EditText' }));
    out.push(node('화면 너머', W + 10, 0, 0, 0));
  }
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${out.join('')}</hierarchy>`;
}
function shell(line) {
  for (const c of line.split(';').map((x) => x.trim())) {
    let m;
    if (c === 'dumpsys window displays') say(`    init=1600x2560 320dpi cur=${wide() ? '2560x1600' : '1600x2560'} app=1600x2560`);
    else if (c.startsWith('getprop ro.product')) say('SM-X716N');
    else if (c.startsWith('getprop')) say('15');
    else if (c.startsWith('dumpsys package')) say(d.version ? `    versionName=${d.version}\n      android.permission.POST_NOTIFICATIONS: granted=true, flags=[ USER_SET ]` : 'Unable to find package');
    else if (c.startsWith('dumpsys deviceidle')) say(`user,${APP},10321`);
    else if (c.startsWith('settings get secure')) say('null');
    else if (c === 'dumpsys alarm') say(`    RTC_WAKEUP #3: Alarm{1a2b type 0 when 1 ${APP}}`);
    else if (c.startsWith('cmd package query')) say(`${APP}/.MainActivity\n${APP}/.QuickNote`);
    else if (c === 'dumpsys shortcut') say(`  Package: ${APP}  UID: 10321\n      ShortcutInfo {id=quick, flags=0x9}`);
    else if (c === 'dumpsys appwidget') say('Providers:');
    else if (c.startsWith('logcat -b crash')) say(d.crash ? `E/AndroidRuntime: FATAL EXCEPTION: main\nE/AndroidRuntime: Process: ${APP}, PID: 1\nE/AndroidRuntime: java.lang.Boom` : '--------- beginning of crash\nE/AndroidRuntime: Process: other.app, PID: 2');
    else if (c === 'dumpsys input_method') say(`mInputShown=${d.front === 'quick'}`);
    else if (c === 'dumpsys activity activities') say(`  topResumedActivity=ActivityRecord{1 u0 ${d.front === 'app' ? `${APP}/.MainActivity` : 'com.sec.android.app.launcher/.Home'} t1}`);
    else if (c.includes('.MainActivity')) d.front = 'app';
    else if (c.includes('.QuickNote')) d.front = 'quick';
    else if ((m = /EXTRA|extra\.TEXT '(.*)'$/.exec(c))) d.notes.unshift(m[1]);
    else if (c.includes('KEYCODE_HOME')) d.front = 'home';
    else if ((m = /^input text '(.*)'$/.exec(c))) d.typed = m[1].replaceAll('%s', ' ');
    else if (/^input tap/.test(c)) {
      if (d.front === 'quick') { d.notes.unshift(d.typed); d.front = 'home'; } else if (d.front === 'app') d.open = true;
    } else if (c === 'settings get system accelerometer_rotation') say(String(d.auto));
    else if (c === 'settings get system user_rotation') say(String(d.rot));
    else if ((m = /user_rotation (\d)$/.exec(c))) d.rot = Number(m[1]);
    else if ((m = /accelerometer_rotation (\d)$/.exec(c))) d.auto = Number(m[1]);
    else if ((m = /^\[ -f \S+ \] \|\| echo (.*) >/.exec(c))) d.keep ??= m[1].trim();
    else if (c.startsWith('cat ')) say(d.keep ?? 'cat: No such file or directory');
    else if (c.startsWith('rm ') && c.includes('journal-turn')) delete d.keep;
    else if (c.startsWith('uiautomator')) {
      if (d.busy > 0) { d.busy--; say('ERROR: could not get idle state.'); } else { d.ui = ui(); say('UI hierchary dumped to: /data/local/tmp/journal-ui.xml'); }
    }
  }
}
if (a[0] === 'devices') say(`List of devices attached\n${d.devices.join('\n')}\n`);
else if (a[0] === 'shell') shell(a.slice(1).join(' '));
else if (a[0] === 'pull') a[1].endsWith('.xml') ? writeFileSync(a[2], d.ui) : copyFileSync('public/icon-192.png', a[2]);
else if (a[0] === 'install') say(d.signed ? 'Performing Streamed Install\nSuccess' : 'adb: failed to install x.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]');
writeFileSync(file, JSON.stringify(d));
