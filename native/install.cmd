@echo off
rem 브릿지 실행기(com.krs.krx_help) 등록 — 더블클릭용. 내용은 install.ps1 (확장 ID 를 인수로 줄 수 있음: install.cmd <ID>)
if "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -ExtensionId %1
)
pause
