$ErrorActionPreference = "Stop"

$appRoot = Split-Path -Parent $PSScriptRoot
$venv = Join-Path $appRoot ".venv"
$python = Join-Path $venv "Scripts\python.exe"

if (-not (Test-Path -LiteralPath $python)) {
    Write-Host "创建 Python 虚拟环境：$venv"
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3 -m venv $venv
    }
    else {
        & python -m venv $venv
    }
}

Write-Host "安装后端依赖…"
& $python -m pip install --disable-pip-version-check -q -r (Join-Path $appRoot "backend\requirements.txt")

Write-Host "安装前端依赖…"
Push-Location (Join-Path $appRoot "frontend")
try {
    & npm install --no-audit --no-fund
    Write-Host "构建前端…"
    & npm run build
}
finally {
    Pop-Location
}

Write-Host "完成。运行 scripts\start.ps1 启动服务。"
