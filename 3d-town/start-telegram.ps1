# Starts 3D-Town ("Мій Харків") in Telegram Mini App mode using 3d-town/.env (no secrets stored here).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $root '.env'
if (-not (Test-Path $envFile)) {
    Write-Error "Missing $envFile"
    exit 1
}
Get-Content $envFile -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith('#')) { return }
    $idx = $line.IndexOf('=')
    if ($idx -lt 1) { return }
    $name = $line.Substring(0, $idx).Trim()
    $val = $line.Substring($idx + 1).Trim()
    [System.Environment]::SetEnvironmentVariable($name, $val, 'Process')
}
Set-Location (Join-Path $root 'backend')
python server.py
