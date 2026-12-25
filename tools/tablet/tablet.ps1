<#
PC에 USB로 연결한 태블릿이나 휴대폰에서 Journal을 점검한다. adb만 있으면 된다(scrcpy에 들어 있다).

  tablet.cmd check                     연결, 버전, 권한, 알람, 위젯, 바로가기를 살핀다. 기기를 건드리지 않는다.
  tablet.cmd try                       빠른 노트, 공유, 눕히기와 세우기를 직접 해 본다. '[점검]' 노트가 생긴다.
  tablet.cmd install <APK 파일>        새 버전을 덮어 설치한다. 노트는 그대로 있다.
  tablet.cmd ui [글]                   화면에 보이는 것의 이름과 자리
  tablet.cmd tap <이름 | x y>          누르기
  tablet.cmd hold <이름 | x y>         길게 누르기
  tablet.cmd drag <이름> <이름>        길게 눌러 끌어다 놓기. 자리는 x,y로도 적는다.
  tablet.cmd type <영문>               글자 넣기. 한글은 share를 쓴다.
  tablet.cmd key <back | home | 번호>  키 누르기
  tablet.cmd share <글>                다른 앱에서 공유한 것처럼 새 노트 만들기
  tablet.cmd quick                     빠른 노트 열기
  tablet.cmd open                      Journal 열기
  tablet.cmd turn <landscape | portrait | auto>   눕히기, 세우기, 원래대로
  tablet.cmd shot <이름>               화면을 tablet-check 폴더에 저장
  tablet.cmd log                       앱이 멈춘 기록과 경고

기기가 여러 대면 뒤에 -Device <번호>를 붙인다. 앱을 지우거나 자료를 비우는 명령은 일부러 넣지 않았다.
#>
param(
  [Parameter(Position = 0)][string]$Do = 'help',
  [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Rest = @(),
  [string]$Device = ''
)
$ErrorActionPreference = 'Continue'
$App = 'app.journal.personal'
$Tmp = '/data/local/tmp'
$Root = Split-Path (Split-Path $PSScriptRoot)
$Out = Join-Path $Root 'tablet-check'
# 윈도우 PowerShell은 adb가 보낸 한글을 다른 글자표로 읽는다
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

function Stop-With([string]$Text) { Write-Host $Text; exit 1 }

# ---------- adb ----------
function Find-Adb {
  if ($env:ADB) { return $env:ADB }
  # 다른 판의 adb를 부르면 scrcpy의 연결이 끊어지므로 지금 돌고 있는 것을 먼저 쓴다
  foreach ($n in 'adb', 'scrcpy') {
    foreach ($p in @(Get-Process $n -ErrorAction SilentlyContinue)) {
      if (-not $p.Path) { continue }
      $f = Join-Path (Split-Path $p.Path) 'adb.exe'
      if (Test-Path $f) { return $f }
    }
  }
  $c = Get-Command adb -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $places = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe", "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Genymobile.scrcpy*\*\adb.exe",
    "$env:USERPROFILE\Downloads\scrcpy*\adb.exe", "$env:USERPROFILE\Downloads\scrcpy*\*\adb.exe", "$env:USERPROFILE\Desktop\scrcpy*\adb.exe", 'C:\scrcpy*\adb.exe', 'C:\platform-tools\adb.exe'
  foreach ($p in $places) {
    $f = Get-Item $p -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($f) { return $f.FullName }
  }
  Stop-With 'adb를 찾지 못했습니다. scrcpy를 켜 둔 채로 다시 하거나, 환경 변수 ADB에 adb.exe의 경로를 적어 주세요.'
}
$Adb = Find-Adb
function Adb { @(& $Adb -s $script:Device @args 2>&1 | ForEach-Object { "$_" }) }
# 기기 안의 셸에 한 줄로 넘긴다. 따옴표는 작은따옴표만 쓴다. 큰따옴표는 윈도우 PowerShell이 빠뜨린다.
function Sh([string]$Line) { Adb shell $Line }
function Quote([string]$Text) { "'" + $Text.Replace("'", "'\''") + "'" }

function Connect-Device {
  $list = @(& $Adb devices 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -match '^(\S+)\s+(device|unauthorized|offline)$' })
  if ($script:Device) { $list = @($list | Where-Object { $_.StartsWith("$($script:Device)`t") -or $_.StartsWith("$($script:Device) ") }) }
  if (-not $list) { Stop-With '연결된 기기가 없습니다. USB 케이블과 USB 디버깅을 확인해 주세요.' }
  if ($list.Count -gt 1) { Stop-With ("기기가 여러 대입니다. 뒤에 -Device 번호를 붙여 주세요.`n" + ($list -join "`n")) }
  $id, $state = $list[0] -split '\s+'
  if ($state -eq 'unauthorized') { Stop-With '기기 화면에 뜬 USB 디버깅 허용을 눌러 주세요.' }
  if ($state -ne 'device') { Stop-With '기기가 응답하지 않습니다. 케이블을 다시 꽂아 주세요.' }
  $script:Device = $id
}

# ---------- 화면 ----------
function Get-Size {
  $m = [regex]::Match(((Sh 'dumpsys window displays') -join "`n"), 'cur=(\d+)x(\d+)')
  if (-not $m.Success) { Stop-With '화면 크기를 읽지 못했습니다.' }
  [pscustomobject]@{ W = [int]$m.Groups[1].Value; H = [int]$m.Groups[2].Value }
}

# 화면에 보이는 것. 움직이는 것이 있으면 읽지 못할 때가 있어 몇 번 다시 한다.
function Get-Ui {
  $f = Join-Path ([IO.Path]::GetTempPath()) "journal-ui-$PID.xml"
  for ($i = 0; $i -lt 4; $i++) {
    $r = (Sh "uiautomator dump $Tmp/journal-ui.xml") -join ' '
    if ($r -match 'dumped to') {
      $null = Adb pull "$Tmp/journal-ui.xml" $f
      $null = Sh "rm -f $Tmp/journal-ui.xml"
      try { $x = [xml][IO.File]::ReadAllText($f, [Text.Encoding]::UTF8) } catch { $x = $null }
      Remove-Item $f -ErrorAction SilentlyContinue
      if ($x) { break }
    }
    Start-Sleep -Milliseconds 700
  }
  if (-not $x) { return @() }
  foreach ($n in $x.SelectNodes('//node')) {
    $name = @($n.GetAttribute('content-desc'), $n.GetAttribute('text'), $n.GetAttribute('hint')) | Where-Object { $_ } | Select-Object -First 1
    $b = [regex]::Match($n.GetAttribute('bounds'), '\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]')
    if (-not $name -or -not $b.Success) { continue }
    $l, $t, $r, $d = 1..4 | ForEach-Object { [int]$b.Groups[$_].Value }
    if ($r -le $l -or $d -le $t) { continue }
    [pscustomobject]@{ Name = $name; Kind = $n.GetAttribute('class') -replace '.*\.', ''; X = [int](($l + $r) / 2); Y = [int](($t + $d) / 2); W = $r - $l; H = $d - $t; Clickable = $n.GetAttribute('clickable') -eq 'true' }
  }
}
# 이름이 꼭 같은 것, 누를 수 있는 것, 작은 것 차례로 고른다
function Find-Ui([string]$Name) {
  $all = @(Get-Ui | Where-Object { $_.Name.Contains($Name) })
  $all | Sort-Object @{ E = { $_.Name -ne $Name } }, @{ E = { -not $_.Clickable } }, @{ E = { $_.W * $_.H } } | Select-Object -First 1
}
function Wait-Ui([string]$Name, [int]$Seconds = 8) {
  $until = (Get-Date).AddSeconds($Seconds)
  do {
    $u = Find-Ui $Name
    if ($u) { return $u }
    Start-Sleep -Milliseconds 400
  } while ((Get-Date) -lt $until)
}
function Get-Spot([string]$At) {
  if ($At -match '^(\d+),(\d+)$') { return [pscustomobject]@{ X = [int]$Matches[1]; Y = [int]$Matches[2] } }
  $u = Find-Ui $At
  if (-not $u) { Stop-With "화면에서 '$At'을(를) 찾지 못했습니다. ui로 이름을 확인하거나 shot으로 화면을 보고 x,y로 적어 주세요." }
  $u
}
function Get-Args-Spot { if ($Rest.Count -eq 2 -and "$Rest" -match '^\d+ \d+$') { Get-Spot ($Rest -join ',') } else { Get-Spot ($Rest -join ' ') } }

function Save-Shot([string]$Name) {
  if (-not (Test-Path $Out)) { $null = New-Item -ItemType Directory $Out }
  $f = Join-Path $Out ((($Name -replace '[\\/:*?"<>|\s]+', '-').Trim('-')) + '.png')
  $null = Sh "screencap -p $Tmp/journal-shot.png"
  $null = Adb pull "$Tmp/journal-shot.png" $f
  $null = Sh "rm -f $Tmp/journal-shot.png"
  if (-not (Test-Path $f)) { Write-Host '화면을 저장하지 못했습니다.'; return }
  Write-Host "저장: $f"
}

# 처음 바꿀 때의 설정을 기기에 적어 두고, auto에서 그대로 되돌린다
function Set-Turn([string]$To) {
  $keep = "$Tmp/journal-turn"
  if ($To -eq 'auto') {
    $was = (Sh "cat $keep") -join ' '
    if ($was -match '^([01]) ([0-3])$') {
      $null = Sh "settings put system user_rotation $($Matches[2]); settings put system accelerometer_rotation $($Matches[1]); rm -f $keep"
    }
    return $true
  }
  $a = (Sh 'settings get system accelerometer_rotation') -join ''; $u = (Sh 'settings get system user_rotation') -join ''
  if ($a -notmatch '^[01]$') { $a = '1' }
  if ($u -notmatch '^[0-3]$') { $u = '0' }
  $null = Sh "[ -f $keep ] || echo $a $u > $keep"
  # 태블릿마다 똑바로 선 방향이 달라 둘 다 해 본다
  foreach ($r in 0, 1) {
    $s = Get-Size
    if (($s.W -gt $s.H) -eq ($To -eq 'landscape')) { return $true }
    $null = Sh "settings put system accelerometer_rotation 0; settings put system user_rotation $r"
    Start-Sleep -Milliseconds 1500
  }
  $s = Get-Size
  ($s.W -gt $s.H) -eq ($To -eq 'landscape')
}

function Open-App { $null = Sh "am start -n $App/.MainActivity"; Start-Sleep -Milliseconds 1500 }
function Open-Quick { $null = Sh "am start -n $App/.QuickNote -a android.intent.action.MAIN"; Start-Sleep -Milliseconds 1200 }
function Send-Share([string]$Text) { $null = Sh "am start -n $App/.ShareActivity -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT $(Quote $Text)"; Start-Sleep -Milliseconds 1200 }
# 적힌 버전이 있으면 멈춘 기록 가운데 이 앱의 것만 고른다
function Get-Crash {
  $lines = @(Sh 'logcat -b crash -d -v time -t 800')
  $at = @(0..($lines.Count - 1) | Where-Object { $lines.Count -and $lines[$_] -match "Process: $([regex]::Escape($App))" })
  foreach ($i in $at) { $lines[[Math]::Max(0, $i - 1)..[Math]::Min($lines.Count - 1, $i + 12)] }
}

# ---------- 결과 ----------
$script:Bad = 0
function Say([string]$State, [string]$What, [string]$More = '') {
  if ($State -eq '실패') { $script:Bad++ }
  Write-Host ("{0}  {1}{2}" -f $State, $What, $(if ($More) { " - $More" } else { '' }))
}
function Check([bool]$Ok, [string]$What, [string]$More = '') { if ($Ok) { Say '통과' $What } else { Say '실패' $What $More } }
function Look([bool]$Ok, [string]$What, [string]$Fix) { if ($Ok) { Say '통과' $What } else { Say '확인' $What $Fix } }

function Invoke-Check {
  $model = (Sh 'getprop ro.product.model') -join ''; $os = (Sh 'getprop ro.build.version.release') -join ''; $s = Get-Size
  Write-Host "$model, 안드로이드 $os, 화면 $($s.W) x $($s.H)"
  $p = (Sh "dumpsys package $App") -join "`n"
  $v = [regex]::Match($p, 'versionName=(\S+)').Groups[1].Value
  if (-not $v) { Say '실패' 'Journal이 설치되어 있다' 'install로 APK를 설치합니다'; return }
  $want = [regex]::Match([IO.File]::ReadAllText((Join-Path $Root 'android/app/build.gradle')), 'versionName "([^"]+)"').Groups[1].Value
  Check ($v -eq $want) "설치된 버전 $v" "소스는 $want 입니다"
  Look ($p -match 'POST_NOTIFICATIONS: granted=true' -or [int]($os -replace '\D.*') -lt 13) '알림을 보낼 수 있다' '앱 정보 > 알림에서 허용'
  Look ($p -match 'WRITE_CALENDAR: granted=true') '휴대폰 캘린더를 읽고 고칠 수 있다' '설정 > 캘린더 함께 보기에서 휴대폰 캘린더 연결'
  Look (((Sh 'dumpsys deviceidle whitelist') -join "`n") -match [regex]::Escape($App)) '배터리 최적화에서 빠져 있다' '설정의 알림에서 켜기'
  Look (((Sh 'settings get secure enabled_notification_listeners') -join '') -match [regex]::Escape($App)) '결제 알림을 읽을 수 있다' '결제 알림을 쓰는 기기에서만 필요'
  $alarms = @(Sh 'dumpsys alarm' | Where-Object { $_ -match "(RTC_WAKEUP|RTC|ELAPSED\w*) .*$([regex]::Escape($App))" }).Count
  Look ($alarms -gt 0) "맡겨 둔 알람 $alarms 개" '앞으로 울릴 알림이 없으면 정상'
  $launch = (Sh "cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER $App") -join "`n"
  Check ($launch -match 'MainActivity' -and $launch -match 'QuickNote') '앱 목록에 Journal과 빠른 노트가 있다' $launch
  # 기기마다 적는 모양이 달라 찾지 못해도 잘못된 것이라고 할 수 없다
  $short = ((Sh "cmd shortcut get-shortcuts --flags 1 $App") + (Sh 'dumpsys shortcut')) -join "`n"
  Look ($short -match '\bid=quick\b' -or $short -match '\.QuickActivity\b') '아이콘을 길게 누르면 빠른 노트가 나온다' '홈 화면에서 Journal 아이콘을 길게 눌러 봅니다'
  $w = @(Sh 'dumpsys appwidget' | Where-Object { $_ -match "provider=.*$([regex]::Escape($App))" }).Count
  Look ($w -gt 0) "홈 화면에 놓은 위젯 $w 개" '위젯을 쓰지 않으면 정상'
  $c = @(Get-Crash)
  Check (-not $c) '최근에 앱이 멈춘 기록이 없다' ("`n" + (($c | Select-Object -First 14) -join "`n"))
}

function Invoke-Try {
  $stamp = Get-Date -Format 'MMddHHmmss'
  Open-App
  if (Find-Ui '비밀번호로 열기') { Stop-With '앱이 잠겨 있습니다. 태블릿에서 지문으로 연 다음 다시 해 주세요.' }
  Look ([bool](Wait-Ui 'Search' 10)) 'Journal이 열린다' '첫 화면에서 Search를 찾지 못했습니다. shot으로 확인'

  # 빠른 노트는 다른 앱 위에 떠야 하므로 홈 화면에서 부른다
  $null = Sh 'input keyevent KEYCODE_HOME'; Start-Sleep -Milliseconds 800
  Open-Quick
  $save = Wait-Ui 'Inbox에 저장' 6
  Check ([bool]$save) '빠른 노트 입력창이 뜬다'
  if ($save) {
    Check (((Sh 'dumpsys input_method') -join "`n") -match 'mInputShown=true') '자판이 저절로 뜬다'
    $null = Sh "input text 'quick-$stamp'"; Start-Sleep -Milliseconds 600
    Save-Shot '01-quick'
    $save = Find-Ui 'Inbox에 저장'
    $null = Sh "input tap $($save.X) $($save.Y)"; Start-Sleep -Milliseconds 1200
    $top = (Sh 'dumpsys activity activities') -join "`n"
    Check ($top -notmatch "(topResumedActivity|mResumedActivity)[^\n]*$([regex]::Escape($App))") '저장하면 쓰던 화면으로 돌아간다'
  }
  Send-Share "[점검] 공유 $stamp"
  Open-App
  Check ([bool](Wait-Ui "quick-$stamp" 12)) '빠른 노트가 Inbox에 있다' 'Inbox가 아닌 화면이 열려 있으면 Inbox를 누르고 ui로 확인'
  $note = Wait-Ui "[점검] 공유 $stamp" 12
  Check ([bool]$note) '공유한 글이 Inbox에 있다'

  $s = Get-Size
  $began = $s.W -gt $s.H
  Check (Set-Turn 'portrait') '세운다' '화면이 돌아가지 않습니다'
  Start-Sleep -Milliseconds 800; Save-Shot '02-portrait'
  $before = @(Get-Ui | ForEach-Object Name)
  Check (Set-Turn 'landscape') '눕힌다' '화면이 돌아가지 않습니다'
  Start-Sleep -Milliseconds 800
  $note = Find-Ui "[점검] 공유 $stamp"
  if ($note) {
    $null = Sh "input tap $($note.X) $($note.Y)"; Start-Sleep -Milliseconds 1500
    $s = Get-Size; $title = Find-Ui '제목'
    # 제목 칸은 노트 자리의 양쪽 여백을 뺀 폭이다
    if ($title) { Check ($title.W -ge $s.W * 0.29) "노트가 화면의 3분의 1을 차지한다($([int]($title.W * 100 / $s.W))%, 여백 빼고)" 'shot으로 폭을 확인' }
    else { Say '확인' '노트의 폭' '제목 칸을 읽지 못했습니다. 03-landscape 그림에서 확인' }
    Look ([bool](Find-Ui "quick-$stamp")) '눕히면 목록과 노트가 함께 보인다' '03-landscape 그림에서 확인'
  } else { Say '확인' '눕힌 화면의 노트' '노트를 찾지 못했습니다. 03-landscape 그림에서 확인' }
  Save-Shot '03-landscape'
  $null = Set-Turn 'portrait'
  Start-Sleep -Milliseconds 1200; Save-Shot '04-portrait-again'
  $after = @(Get-Ui | ForEach-Object Name)
  Look (@($before | Where-Object { $after -notcontains $_ }).Count -le $before.Count * 0.2) '다시 세우면 처음 보기로 돌아온다' '02와 04 그림을 견주어 확인'
  $null = Set-Turn 'auto'
  $c = @(Get-Crash | Where-Object { $_ })
  Check (-not $c) '해 보는 동안 앱이 멈추지 않았다' ("`n" + (($c | Select-Object -First 14) -join "`n"))
  Write-Host "만든 노트 두 개(quick-$stamp, [점검] 공유 $stamp)는 앱에서 지워 주세요."
}

if ($Do -in 'help', '-h', '/?') { Get-Content $PSCommandPath -Encoding UTF8 | Select-Object -Skip 1 | ForEach-Object { if ($_ -eq '#>') { exit 0 }; $_ } }
Connect-Device
switch ($Do) {
  'check' { Invoke-Check }
  'try' { Invoke-Try }
  'install' {
    if (-not $Rest -or -not (Test-Path $Rest[0])) { Stop-With '설치할 APK 파일의 경로를 적어 주세요.' }
    $r = (Adb install -r $Rest[0]) -join "`n"
    if ($r -match 'Success') { Write-Host '설치했습니다.' }
    elseif ($r -match 'UPDATE_INCOMPATIBLE') { Stop-With "서명이 다른 APK입니다. 앱을 지우면 아직 올리지 않은 노트가 사라지므로 지우지 말고, 원래 열쇠로 만든 APK를 쓰세요.`n$r" }
    else { Stop-With "설치하지 못했습니다.`n$r" }
  }
  'ui' { Get-Ui | Where-Object { -not $Rest -or $_.Name.Contains($Rest -join ' ') } | ForEach-Object { '{0},{1}  {2}x{3}  {4}  {5}' -f $_.X, $_.Y, $_.W, $_.H, $_.Kind, $_.Name.Replace("`n", ' / ') } }
  'tap' { $p = Get-Args-Spot; $null = Sh "input tap $($p.X) $($p.Y)" }
  'hold' { $p = Get-Args-Spot; $null = Sh "input swipe $($p.X) $($p.Y) $($p.X) $($p.Y) 900" }
  'drag' {
    if ($Rest.Count -ne 2) { Stop-With '끌 것과 놓을 곳을 하나씩 적어 주세요. 빈칸이 있으면 따옴표로 묶습니다.' }
    $a = Get-Spot $Rest[0]; $b = Get-Spot $Rest[1]
    $steps = 1..8 | ForEach-Object { "input motionevent MOVE $([int]($a.X + ($b.X - $a.X) * $_ / 8)) $([int]($a.Y + ($b.Y - $a.Y) * $_ / 8))" }
    $null = Sh ("input motionevent DOWN $($a.X) $($a.Y); sleep 0.8; " + ($steps -join '; ') + "; sleep 0.9; input motionevent UP $($b.X) $($b.Y)")
  }
  'type' { $null = Sh "input text $(Quote (($Rest -join ' ').Replace(' ', '%s')))" }
  'key' { $k = "$($Rest[0])".ToUpper(); $null = Sh "input keyevent $(if ($k -match '^\d+$') { $k } else { "KEYCODE_$k" })" }
  'share' { Send-Share ($Rest -join ' ') }
  'quick' { Open-Quick }
  'open' { Open-App }
  'turn' {
    if (-not $Rest -or $Rest[0] -notin 'landscape', 'portrait', 'auto') { Stop-With 'landscape, portrait, auto 가운데 하나를 적어 주세요.' }
    if (-not (Set-Turn $Rest[0])) { Stop-With '화면이 돌아가지 않았습니다.' }
  }
  'shot' { Save-Shot $(if ($Rest) { $Rest -join ' ' } else { Get-Date -Format 'HHmmss' }) }
  'log' {
    $c = @(Get-Crash); if ($c) { $c } else { '앱이 멈춘 기록이 없습니다.' }
    $id = ((Sh "pidof $App") -join '').Trim()
    if ($id) { Sh "logcat -d -v time --pid=$id *:W" | Select-Object -Last 60 }
  }
  default { Stop-With "모르는 명령입니다: $Do. tablet.cmd help로 볼 수 있습니다." }
}
if ($script:Bad) { Write-Host "실패 $($script:Bad)건"; exit 1 }
exit 0
