[CmdletBinding()]
param(
  [string]$XBearerToken,
  [switch]$NonInteractiveLauncher,
  [switch]$ShowCodex
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$persistentRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'CodexReset\data'
$databasePath = Join-Path $persistentRoot 'codex-reset.db'
$legacyDataRoot = Join-Path $projectRoot '.data'
New-Item -ItemType Directory -Path $persistentRoot -Force | Out-Null
if (-not (Test-Path -LiteralPath $databasePath)) {
  foreach ($legacyName in @('codex-reset.db', 'codex-reset.db-wal', 'codex-reset.db-shm', 'codex-reset.db.x-token.dpapi')) {
    $legacyPath = Join-Path $legacyDataRoot $legacyName
    if (Test-Path -LiteralPath $legacyPath) {
      Copy-Item -LiteralPath $legacyPath -Destination (Join-Path $persistentRoot $legacyName) -Force
    }
  }
}
$compatibility = Get-Content -Raw (Join-Path $projectRoot 'config\compatibility.json') | ConvertFrom-Json
$codexPackage = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1

function Get-CodexMainProcess {
  @(Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and $_.CommandLine -notmatch '--type='
  })
}

$debugArgument = "--remote-debugging-port=$($compatibility.debugPort)"
if ($ShowCodex) {
  if (@(Get-CodexMainProcess).Count -gt 0) { exit 0 }
  if (-not $codexPackage) { throw 'Codex is not installed.' }
  $manifest = Get-AppxPackageManifest -Package $codexPackage
  $application = @($manifest.Package.Applications.Application | Where-Object {
    $_.Executable -like '*ChatGPT.exe'
  }) | Select-Object -First 1
  if (-not $application) {
    throw 'The Codex MSIX application entry could not be found.'
  }
  $appUserModelId = "$($codexPackage.PackageFamilyName)!$($application.Id)"
  $activatorSource = Join-Path $projectRoot 'scripts\MsixActivator.cs'
  Add-Type -Path $activatorSource
  $activationArguments = "$debugArgument --remote-debugging-address=127.0.0.1"
  $activatedProcessId = [CodexReset.MsixActivator]::Activate($appUserModelId, $activationArguments)
  Write-Host "Codex activated through MSIX (PID $activatedProcessId)."
  exit 0
}

$bundledNode = Join-Path $projectRoot 'runtime\node.exe'
$nodeExecutable = if (Test-Path -LiteralPath $bundledNode) {
  $bundledNode
} else {
  (Get-Command node -ErrorAction SilentlyContinue).Source
}
if (-not $nodeExecutable) {
  throw 'Node.js 24 or newer is required.'
}
$nodeVersion = (& $nodeExecutable -p "Number(process.versions.node.split('.')[0])")
if ([int]$nodeVersion -lt 24) {
  throw 'The detected Node.js version is older than 24.'
}

if ($XBearerToken) { $env:X_BEARER_TOKEN = $XBearerToken }
$env:CODEX_DEBUG_PORT = [string]$compatibility.debugPort
$installedVersion = if ($codexPackage) { $codexPackage.Version.ToString() } else { '' }
$embedDisabled = $env:CODEX_RESET_DISABLE_EMBED -eq '1'
$env:CODEX_RESET_ALLOW_EMBED = if (-not $embedDisabled -and $installedVersion -in $compatibility.codexPackageVersions) { '1' } else { '0' }

Push-Location $projectRoot
try {
  & $nodeExecutable 'src\cli\import-seed.ts' $databasePath
  & $nodeExecutable 'src\cli\embed.ts' $databasePath
} finally {
  Pop-Location
}
