<#
내가 만든 프로그램의 알림을 Journal의 Inbox에 고정한 메모로 보낸다. 윈도우에 들어 있는 PowerShell만 있으면 된다.

  journal-alert.cmd -Connect                                처음 한 번, 드롭박스 연결
  journal-alert.cmd -Connect -Show                          다른 곳(GitHub 등)에 넣을 연결 값을 만들어 보여 줌
  journal-alert.cmd "백업 실패" "디스크가 가득 참" -Source 백업
  journal-alert.cmd "백업 실패" -Log C:\backup\log.txt -Source 백업     기록 파일의 끝부분을 함께 보냄

드롭박스에는 '쓰기' 권한만 받는다. 이 연결로는 메모를 읽을 수 없다.
파이썬 판(journal_alert.py)과 연결을 함께 쓰므로 어느 쪽에서든 한 번만 연결하면 된다.
#>
param(
  [Parameter(Position = 0)][string]$Title,
  [Parameter(Position = 1)][string]$Body = '',
  [string]$Source = '',
  [string]$Log = '',
  [switch]$Connect,
  [switch]$Show
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Api = 'https://api.dropboxapi.com'
$Content = 'https://content.dropboxapi.com'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Base = Join-Path $env:LOCALAPPDATA 'JournalAlert'
$ConnectionFile = Join-Path $Base 'connection.json'
$Outbox = Join-Path $Base 'outbox'
$Utf8 = New-Object Text.UTF8Encoding $false

function Protect([string]$Text) {
  Add-Type -AssemblyName System.Security
  [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($Utf8.GetBytes($Text), $null, 'CurrentUser'))
}
function Unprotect([string]$Text) {
  Add-Type -AssemblyName System.Security
  $Utf8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($Text), $null, 'CurrentUser'))
}
function Get-Token([hashtable]$Form) {
  Invoke-RestMethod -Method Post -Uri "$Api/oauth2/token" -Body $Form -TimeoutSec 20
}
function Get-Connection {
  if ($env:JOURNAL_ALERT_KEY) {
    $k, $t = $env:JOURNAL_ALERT_KEY.Trim() -split ':', 2
    return @{ Key = $k; Refresh = $t }
  }
  if (-not (Test-Path -LiteralPath $ConnectionFile)) { return $null }
  $c = [IO.File]::ReadAllText($ConnectionFile, $Utf8) | ConvertFrom-Json
  @{ Key = $c.app_key; Refresh = (Unprotect $c.token) }
}
# 연결하지 않았어도 드롭박스 프로그램이 Journal 폴더를 이 컴퓨터에 맞춰 두고 있으면 거기에 적으면 된다
function Get-DesktopFolder {
  foreach ($root in $env:LOCALAPPDATA, $env:APPDATA) {
    if (-not $root) { continue }
    $info = Join-Path $root 'Dropbox\info.json'
    if (-not (Test-Path -LiteralPath $info)) { continue }
    $accounts = [IO.File]::ReadAllText($info, $Utf8) | ConvertFrom-Json
    foreach ($p in $accounts.PSObject.Properties) {
      $folder = Join-Path $p.Value.path 'Journal'
      if (Test-Path -LiteralPath $folder -PathType Container) { return Join-Path $folder 'alerts' }
    }
  }
}
function Send-Waiting {
  $files = @(Get-ChildItem -LiteralPath $Outbox -Filter '*.json' | Sort-Object Name | Select-Object -Last 200)
  $c = Get-Connection
  if ($c) {
    $access = (Get-Token @{ grant_type = 'refresh_token'; refresh_token = $c.Refresh; client_id = $c.Key }).access_token
  } else {
    $folder = Get-DesktopFolder
    if (-not $folder) { throw '아직 연결하지 않았습니다. 먼저 journal-alert.cmd -Connect를 실행해 주세요' }
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
  }
  foreach ($f in $files) {
    $bytes = [IO.File]::ReadAllBytes($f.FullName)
    if ($c) {
      $arg = @{ path = "/Journal/alerts/$($f.Name)"; mode = 'add'; autorename = $true; mute = $true } | ConvertTo-Json -Compress
      Invoke-RestMethod -Method Post -Uri "$Content/2/files/upload" -ContentType 'application/octet-stream' -Body $bytes -TimeoutSec 20 `
        -Headers @{ Authorization = "Bearer $access"; 'Dropbox-API-Arg' = $arg } | Out-Null
    } else {
      # 다 적은 다음에 이름을 바꿔야 반만 적힌 파일이 올라가지 않는다
      $part = Join-Path $folder "$($f.Name).tmp"
      [IO.File]::WriteAllBytes($part, $bytes)
      Move-Item -LiteralPath $part -Destination (Join-Path $folder $f.Name) -Force
    }
    Remove-Item -LiteralPath $f.FullName -ErrorAction SilentlyContinue
  }
}
function Send-Alert([string]$Title, [string]$Body, [string]$Source) {
  # 오류는 대개 끝에 원인이 있으므로 앞을 줄인다
  if ($Body.Length -gt 20000) { $Body = "(앞은 줄임)`n" + $Body.Substring($Body.Length - 19980) }
  $now = [DateTime]::UtcNow
  $json = @{ source = $Source; title = $Title; body = $Body; time = $now.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture) } | ConvertTo-Json -Compress
  New-Item -ItemType Directory -Force -Path $Outbox | Out-Null
  $name = '{0}-{1}.json' -f $now.ToString('yyyyMMddTHHmmssffffff', [Globalization.CultureInfo]::InvariantCulture), [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $part = Join-Path $Outbox "$name.tmp"
  [IO.File]::WriteAllText($part, $json, $Utf8)
  Move-Item -LiteralPath $part -Destination (Join-Path $Outbox $name)
  Send-Waiting
}
# 기록 파일은 UTF-8이 아닌 옛 한글 부호(CP949)일 때도 많다
function Read-Log([string]$Path) {
  $stream = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
  try {
    $size = [Math]::Min($stream.Length, 60000)
    [void]$stream.Seek(-$size, 'End')
    $bytes = New-Object byte[] $size
    [void]$stream.Read($bytes, 0, $size)
  } finally { $stream.Dispose() }
  # 앞의 두 바이트로 UTF-16을 알아본다. 큰 파일에서 끝부분만 읽었으면 글자 중간에서 잘렸을 수 있어 첫 줄을 버린다.
  if ($size -ge 2 -and ($bytes[1] -eq 0 -or ($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE))) { return [Text.Encoding]::Unicode.GetString($bytes).TrimStart([char]0xFEFF) }
  $from = 0
  if ($size -eq 60000) { $from = [Math]::Max(0, [Array]::IndexOf($bytes, [byte]10) + 1) }
  try { (New-Object Text.UTF8Encoding $false, $true).GetString($bytes, $from, $size - $from).TrimStart([char]0xFEFF) }
  catch { [Text.Encoding]::GetEncoding(949).GetString($bytes, $from, $size - $from) }
}
function Connect-Dropbox {
  Write-Host "Journal 설정의 '프로그램 알림 받기'에서 앱 키를 복사해 붙여 넣으세요."
  $key = (Read-Host '앱 키').Trim()
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $raw = New-Object byte[] 48
  $rng.GetBytes($raw)
  $url64 = { param($b) [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_') }
  $verifier = & $url64 $raw
  $challenge = & $url64 ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes($verifier)))
  $url = "https://www.dropbox.com/oauth2/authorize?client_id=$([Uri]::EscapeDataString($key))&response_type=code&code_challenge=$challenge&code_challenge_method=S256&token_access_type=offline&scope=files.content.write"
  Write-Host "`n브라우저에서 '허용'을 누르고, 나온 코드를 붙여 넣으세요.`n열리지 않으면 이 주소를 여세요: $url`n"
  try { Start-Process $url } catch { }
  $got = Get-Token @{ grant_type = 'authorization_code'; code = (Read-Host '코드').Trim(); client_id = $key; code_verifier = $verifier }
  if ("$($got.scope)" -split ' ' -contains 'files.content.read') { Write-Host '주의: 읽기 권한까지 함께 받았습니다. 이 연결을 다른 사람과 나누지 마세요.' }
  if ($Show) {
    Write-Host "`n아래 한 줄이 비밀값입니다. 쓸 곳의 JOURNAL_ALERT_KEY에 넣으세요. 이 컴퓨터에는 저장하지 않았습니다.`n$($key):$($got.refresh_token)"
    return
  }
  New-Item -ItemType Directory -Force -Path $Base | Out-Null
  [IO.File]::WriteAllText($ConnectionFile, (@{ app_key = $key; token = (Protect $got.refresh_token) } | ConvertTo-Json -Compress), $Utf8)
  Write-Host '연결했습니다. 시험 알림을 보냅니다…'
  Send-Alert '알림 연결됨' '이 컴퓨터의 프로그램이 이제 Journal로 알림을 보낼 수 있습니다.' 'Journal 알림'
}

try {
  if ($Connect) { Connect-Dropbox }
  elseif (-not $Title) { Write-Host '쓰는 법: journal-alert.cmd "제목" "내용" -Source 이름   (처음 한 번은 journal-alert.cmd -Connect)'; exit 2 }
  else {
    if ($Log) { $Body = ("$Body`n`n" + (Read-Log $Log)).Trim() }
    Send-Alert $Title $Body $Source
  }
} catch {
  # 보내지 못한 알림은 outbox에 남아 다음에 함께 간다
  [Console]::Error.WriteLine("Journal 알림을 보내지 못했습니다: $($_.Exception.Message)")
  exit 1
}
