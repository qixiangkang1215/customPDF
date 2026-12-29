@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
echo Waiting for API logs... Press Ctrl+C to stop.
powershell.exe -NoProfile -Command "$file = 'server/logs/api-' + (Get-Date -Format yyyy-MM-dd) + '.log'; while (!(Test-Path -LiteralPath $file)) { Start-Sleep -Seconds 1 }; Get-Content -LiteralPath $file -Encoding UTF8 -Tail 40 -Wait"
