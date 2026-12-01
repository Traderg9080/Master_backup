$ErrorActionPreference = "Stop"

# Run this script from the extracted backend patch folder inside the backend project root.
$ProjectRoot = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$PackageJson = Join-Path $ProjectRoot "package.json"

if (-not (Test-Path -LiteralPath $PackageJson)) {
    throw "package.json not found. Extract this ZIP into your backend project root, then run this script again."
}

$RelativePath = "src\modules\user\market-data\user-market-data.service.ts"
$Target = Join-Path $ProjectRoot $RelativePath
$Patch = Join-Path $PSScriptRoot $RelativePath

if (-not (Test-Path -LiteralPath $Target)) {
    throw "Backend target file not found: $Target"
}
if (-not (Test-Path -LiteralPath $Patch)) {
    throw "Updated source file not found in extracted patch: $Patch"
}

$Current = Get-Content -LiteralPath $Target -Raw
if ($Current -notmatch "async function fxSeries\(code: string, range: string\)") {
    throw "Expected fxSeries function was not found. No files changed."
}

$BackupFolder = Join-Path $ProjectRoot (".patch-backups\fx-chart-history-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Path $BackupFolder -Force | Out-Null
Copy-Item -LiteralPath $Target -Destination (Join-Path $BackupFolder "user-market-data.service.ts") -Force

Copy-Item -LiteralPath $Patch -Destination $Target -Force

$Installed = Get-Content -LiteralPath $Target -Raw
if ($Installed -notmatch "Admin-synced FX pair history" -or
    $Installed -notmatch "marketPriceHistory\.findMany") {
    Copy-Item -LiteralPath (Join-Path $BackupFolder "user-market-data.service.ts") -Destination $Target -Force
    throw "Post-install verification failed. Original file restored."
}

Write-Host ""
Write-Host "FX chart history patch installed." -ForegroundColor Green
Write-Host "Backup: $BackupFolder" -ForegroundColor Cyan
Write-Host "Only this file was changed: $RelativePath" -ForegroundColor Yellow
Write-Host ""
Write-Host "Run backend typecheck from this folder:" -ForegroundColor Cyan
Write-Host "npm.cmd run typecheck"
