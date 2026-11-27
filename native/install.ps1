<#
  브릿지 실행기(네이티브 메시징 호스트 com.krs.krx_help) 등록 — 한 번만. 패널 제목 줄의 [서버 실행] 아이콘이 이것으로 Help 서버를 창 없이 띄운다 (native/host.js).
  하는 일: 이 PC 의 node 경로를 넣은 native/krx-help-host.cmd 와 호스트 매니페스트 native/com.krs.krx_help.json 을 만들고(둘 다 git 제외 — PC 마다 다름),
           HKCU 의 Chrome · Edge NativeMessagingHosts 키에 건다. 관리자 권한 필요 없음.
  확장 ID: -ExtensionId 로 주거나, 없으면 help-server/.state.json 의 origin(서버가 처음 받은 확장)을 쓴다.

  사용법 (확장 ID 는 chrome://extensions 또는 [서버 실행] 아이콘이 복사해 주는 명령에 들어 있음):
    powershell -NoProfile -ExecutionPolicy Bypass -File native\install.ps1 [-ExtensionId <32글자>]
  지우기: native\uninstall.ps1
#>
param([string]$ExtensionId = '')

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$hostName = 'com.krs.krx_help'

if (-not $ExtensionId) {
  $state = Join-Path $root 'help-server\.state.json'
  if (Test-Path $state) {
    try { $o = (Get-Content $state -Raw -Encoding UTF8 | ConvertFrom-Json).origin } catch { $o = '' }
    if ($o -match '^chrome-extension://([a-p]{32})/?$') { $ExtensionId = $Matches[1]; Write-Host "확장 ID: $ExtensionId (help-server/.state.json)" }
  }
}
if ($ExtensionId -cnotmatch '^[a-p]{32}$') {
  throw "확장 ID 가 필요합니다 (a~p 32글자) — chrome://extensions 에서 이 확장의 ID 를 복사해 -ExtensionId 로 주세요. 받은 값: '$ExtensionId'"
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'node 가 PATH 에 없습니다 — Node.js 22 이상을 설치하세요 (https://nodejs.org)' }
$ver = (& $node --version)
Write-Host "Node: $node ($ver)"

# Chrome 이 띄우는 실행 파일 — node 를 절대 경로로 (Chrome 의 PATH 에 node 가 없을 수 있음)
$cmdPath = Join-Path $here 'krx-help-host.cmd'
$cmd = "@echo off`r`n`"$node`" `"%~dp0host.js`" %*`r`n"
[System.IO.File]::WriteAllText($cmdPath, $cmd, (New-Object System.Text.UTF8Encoding($false)))

$manifest = [ordered]@{
  name            = $hostName
  description     = 'KR eClass + R&D ERP - Help server launcher'
  path            = $cmdPath
  type            = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$manifestPath = Join-Path $here "$hostName.json"
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))

$keys = @(
  @{ Label = 'Chrome'; Key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName" }
  @{ Label = 'Edge';   Key = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$hostName" }
)
foreach ($k in $keys) {
  if (-not (Test-Path $k.Key)) { New-Item -Path $k.Key -Force | Out-Null }
  Set-ItemProperty -Path $k.Key -Name '(default)' -Value $manifestPath
  Write-Host "등록: $($k.Label)  $($k.Key)"
}

Write-Host ''
Write-Host '브릿지 실행기 등록 완료' -ForegroundColor Green
Write-Host "  호스트     : $hostName"
Write-Host "  매니페스트 : $manifestPath"
Write-Host "  확장 ID    : $ExtensionId"
Write-Host '이제 패널 제목 줄의 [서버 실행] 아이콘으로 Help 서버를 띄울 수 있습니다 (Chrome 을 다시 열 필요 없음).'
