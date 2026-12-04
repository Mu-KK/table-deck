param(
    [string]$HostName = "127.0.0.1",
    [int]$Port = 8020
)

$ErrorActionPreference = "Stop"

$appRoot = Split-Path -Parent $PSScriptRoot
$python = Join-Path $appRoot ".venv\Scripts\python.exe"
$dist = Join-Path $appRoot "frontend\dist\index.html"

if (-not (Test-Path -LiteralPath $python) -or -not (Test-Path -LiteralPath $dist)) {
    & (Join-Path $PSScriptRoot "setup.ps1")
}

$backend = Join-Path $appRoot "backend"
Push-Location $backend
try {
    & $python run.py --host $HostName --port $Port
}
finally {
    Pop-Location
}
