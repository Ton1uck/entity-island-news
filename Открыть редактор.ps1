$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Не найден Node.js' }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw 'Не найден GitHub CLI (gh)' }
try { $null = Invoke-RestMethod 'http://127.0.0.1:17388/api/session' -TimeoutSec 2 }
catch {
    Start-Process node -ArgumentList 'editor-server.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
    Start-Sleep -Seconds 1
}
Start-Process 'http://127.0.0.1:17388'
