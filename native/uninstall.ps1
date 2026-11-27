# 브릿지 실행기(com.krs.krx_help) 등록 해제 — install.ps1 이 건 Chrome · Edge 키를 지운다. 만든 파일(krx-help-host.cmd · com.krs.krx_help.json)은 남긴다(다시 install 하면 덮어씀).
$ErrorActionPreference = 'Stop'
$hostName = 'com.krs.krx_help'
$removed = 0
foreach ($k in @("HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName", "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$hostName")) {
  if (Test-Path $k) { Remove-Item -Path $k -Force; Write-Host "등록 해제: $k" -ForegroundColor Green; $removed++ }
}
if ($removed -eq 0) { Write-Host '등록되어 있지 않습니다.' }
