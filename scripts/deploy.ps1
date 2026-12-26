param(
  [switch]$WithBackend,
  [switch]$SkipBuild,
  [switch]$DryRun,
  [string]$HostAlias = "arm-a1"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$FrontendDir = Join-Path $RepoRoot "frontend"
$DistDir = Join-Path $FrontendDir "dist"
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) "trn-deploy"
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

Write-Host "==> TaiwanRoadNetwork deploy ($HostAlias)" -ForegroundColor Cyan

if (-not $SkipBuild) {
  Write-Host "==> Building frontend..."
  Push-Location $FrontendDir
  npm.cmd run build
  if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Frontend build failed." }
  Pop-Location
}

if (-not (Test-Path (Join-Path $DistDir "index.html"))) {
  throw "Missing $DistDir\index.html. Run without -SkipBuild first."
}

$TarPath = Join-Path $TempDir "dist.tar.gz"
if (Test-Path $TarPath) { Remove-Item $TarPath -Force }
tar -czf $TarPath -C $DistDir .
if ($LASTEXITCODE -ne 0) { throw "Failed to archive frontend/dist." }

$BackendFiles = @()
if ($WithBackend) {
  $BackendFiles = @(
    @{ Local = (Join-Path $RepoRoot "backend\app\main.py"); Remote = "/srv/trn/app/backend/app/main.py" },
    @{ Local = (Join-Path $RepoRoot "backend\app\ratelimit.py"); Remote = "/srv/trn/app/backend/app/ratelimit.py" },
    @{ Local = (Join-Path $RepoRoot "backend\app\service.py"); Remote = "/srv/trn/app/backend/app/service.py" },
    @{ Local = (Join-Path $RepoRoot "backend\app\rooms.py"); Remote = "/srv/trn/app/backend/app/rooms.py" },
    @{ Local = (Join-Path $RepoRoot "backend\app\places\rank.py"); Remote = "/srv/trn/app/backend/app/places/rank.py" },
    @{ Local = (Join-Path $RepoRoot "backend\app\places\google_place_id.py"); Remote = "/srv/trn/app/backend/app/places/google_place_id.py" },
    @{ Local = (Join-Path $RepoRoot "backend\app\places\google_text_search.py"); Remote = "/srv/trn/app/backend/app/places/google_text_search.py" }
  )
}

if ($DryRun) {
  Write-Host "DRY RUN: would upload $TarPath -> /srv/trn/www/"
  if ($WithBackend) {
    foreach ($f in $BackendFiles) { Write-Host "DRY RUN: would upload $($f.Local) -> $($f.Remote)" }
  }
  exit 0
}

$RemoteScript = @"
set -euo pipefail
"@

$ScpArgs = @("-q", $TarPath)
if ($WithBackend) {
  $i = 0
  foreach ($f in $BackendFiles) {
    $stageName = "deploy_be_${i}_$(Split-Path -Leaf $f.Local)"
    $copyPath = Join-Path $TempDir $stageName
    Copy-Item $f.Local $copyPath -Force
    $ScpArgs += $copyPath
    $RemoteScript += "`nsudo install -o trn -g trn -m 644 /tmp/$stageName $($f.Remote)`nrm -f /tmp/$stageName"
    $i++
  }
}

$RemoteScript += @"

rm -rf /tmp/deploy_www && mkdir -p /tmp/deploy_www
tar -xzf /tmp/dist.tar.gz -C /tmp/deploy_www
sudo rsync -a --delete /tmp/deploy_www/ /srv/trn/www/
rm -rf /tmp/deploy_www /tmp/dist.tar.gz
"@

if ($WithBackend) {
  $RemoteScript += @"

sudo systemctl restart trn-backend trn-rooms
for i in `$(seq 1 25); do
  if curl -fsS http://127.0.0.1:8000/api/graph/status >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8001/rooms/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
"@
}

$RemoteScript += @"

sudo systemctl is-active trn-backend trn-rooms caddy
curl -fsS https://meet.tommypan.com/ | grep -oE 'index-[A-Za-z0-9_-]+\.(js|css)'
echo DEPLOY_OK
"@

$ScriptPath = Join-Path $TempDir "deploy.sh"
[IO.File]::WriteAllText($ScriptPath, $RemoteScript.Replace("`r`n", "`n"), (New-Object System.Text.UTF8Encoding $false))
$ScpArgs += $ScriptPath
$ScpArgs += "${HostAlias}:/tmp/"

Write-Host "==> Uploading to $HostAlias..."
& scp @ScpArgs
if ($LASTEXITCODE -ne 0) { throw "scp failed." }

Write-Host "==> Applying on $HostAlias..."
ssh $HostAlias "bash /tmp/deploy.sh && rm -f /tmp/deploy.sh"
if ($LASTEXITCODE -ne 0) { throw "Remote deploy failed." }

Write-Host "==> Deploy complete!" -ForegroundColor Green
